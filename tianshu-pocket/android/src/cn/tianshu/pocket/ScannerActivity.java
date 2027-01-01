package cn.tianshu.pocket;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.ImageFormat;
import android.graphics.Insets;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.SurfaceTexture;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.hardware.Camera;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.HandlerThread;
import android.provider.Settings;
import android.view.Gravity;
import android.view.Surface;
import android.view.TextureView;
import android.view.View;
import android.view.WindowInsets;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import com.google.zxing.BinaryBitmap;
import com.google.zxing.DecodeHintType;
import com.google.zxing.LuminanceSource;
import com.google.zxing.PlanarYUVLuminanceSource;
import com.google.zxing.RGBLuminanceSource;
import com.google.zxing.ReaderException;
import com.google.zxing.common.HybridBinarizer;
import com.google.zxing.qrcode.QRCodeReader;
import java.io.InputStream;
import java.util.EnumMap;
import java.util.List;
import org.json.JSONObject;

/** Local-only QR reader. Camera callbacks and decoding share a serial worker. */
@SuppressWarnings("deprecation")
public final class ScannerActivity extends Activity implements TextureView.SurfaceTextureListener {
    private static final int CAMERA=41, PHOTO=42, FILL=-1, WRAP=-2;
    private static final int BASE=0xff101c30, WHITE=0xffffffff, MUTED=0xffc1d1e9;
    static final String WEB_ONLY="web-only", WEB_SCAN="web-scan";
    static final String REMOTE_ONLY="remote-only";
    private static final String NATIVE_SCAN="native-scan";
    private boolean webOnly,remoteOnly;
    // Native pairing material never goes into an Intent or the saved state.
    private static String pendingQr;
    private static int nativeReceipt;
    private static long validUntil;

    static Intent qrResult(String qr) {
        int id=++nativeReceipt;
        pendingQr=qr;
        validUntil=android.os.SystemClock.elapsedRealtime()+30000;
        new Handler(android.os.Looper.getMainLooper()).postDelayed(()->{
            if(nativeReceipt==id)pendingQr=null;
        },30000);
        return new Intent().putExtra(NATIVE_SCAN,id);
    }

    static String takeQr(Intent data) {
        int id=data==null?0:data.getIntExtra(NATIVE_SCAN,0);
        if(id==0||id!=nativeReceipt)return null;
        String value=pendingQr;
        pendingQr=null;
        return android.os.SystemClock.elapsedRealtime()<validUntil?value:null;
    }
    private String aim;
    // Do not put the web pairing fragment into result extras, saved state or a clipboard.
    // The two private activities exchange only an expiring in-process receipt.
    private static Machine.Scan pending;
    private static int receipt;
    static Machine.Scan take(int id) {
        if(id==0||id!=receipt)return null;
        Machine.Scan value=pending;
        pending=null;
        return value;
    }
    private static int deposit(Machine.Scan scan) {
        if(pending!=null)pending.discard();
        pending=scan;
        final int id=++receipt;
        new Handler(android.os.Looper.getMainLooper()).postDelayed(()->{
            Machine.Scan expired=take(id);
            if(expired!=null)expired.discard();
        },30000);
        return id;
    }
    private final HandlerThread worker=new HandlerThread("PocketScanner");
    private Handler io;
    private TextureView preview;
    private FrameLayout finder;
    private TextView status, retry, album;
    private SurfaceTexture surface;
    private boolean resumed, asked, asking, choosing, decoding, finished, destroyed;
    private volatile int epoch;
    private boolean running;
    private int displayW,displayH;
    private String imageResult;

    // Access only from worker.
    private Camera camera;
    private int previewW,previewH,frames;
    private boolean focusOnce;
    private final EnumMap<DecodeHintType,Object> hints=new EnumMap<>(DecodeHintType.class);

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        webOnly=getIntent().getBooleanExtra(WEB_ONLY,false);
        remoteOnly=getIntent().getBooleanExtra(REMOTE_ONLY,false);
        aim=webOnly?"扫描网页配对码或私网网址二维码"
                :remoteOnly?"请扫描这台电脑的随行配对码":"请扫描电脑上的随行配对码";
        getWindow().addFlags(android.view.WindowManager.LayoutParams.FLAG_SECURE);
        setResult(RESULT_CANCELED);
        worker.start();
        io=new Handler(worker.getLooper());
        hints.put(DecodeHintType.TRY_HARDER,Boolean.TRUE);
        hints.put(DecodeHintType.CHARACTER_SET,"UTF-8");
        asked=state!=null&&state.getBoolean("asked");
        choosing=state!=null&&state.getBoolean("choosing");
        getWindow().setStatusBarColor(BASE);
        getWindow().setNavigationBarColor(BASE);
        LinearLayout root=new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(BASE);
        if(Build.VERSION.SDK_INT>=30) {
            getWindow().setDecorFitsSystemWindows(false);
            root.setOnApplyWindowInsetsListener((view,insets)->{
                Insets i=insets.getInsets(WindowInsets.Type.systemBars()|WindowInsets.Type.displayCutout());
                view.setPadding(i.left,i.top,i.right,i.bottom);
                return WindowInsets.CONSUMED;
            });
        }
        LinearLayout header=new LinearLayout(this);
        header.setGravity(Gravity.CENTER_VERTICAL);
        TextView cancel=text("取消",15,WHITE,false);
        cancel.setOnClickListener(v->finish());
        header.addView(cancel,dp(72),FILL);
        header.addView(text(webOnly?"网页配对":"扫码配对",19,WHITE,true),new LinearLayout.LayoutParams(0,FILL,1));
        header.addView(new View(this),dp(72),FILL);
        root.addView(header,FILL,dp(58));
        status=text(aim,15,MUTED,false);
        status.setPadding(dp(16),dp(8),dp(16),dp(17));
        status.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        root.addView(status,FILL,WRAP);
        finder=new FrameLayout(this);
        finder.setBackgroundColor(0xff0b1423);
        preview=new TextureView(this);
        preview.setSurfaceTextureListener(this);
        finder.addView(preview,new FrameLayout.LayoutParams(FILL,FILL,Gravity.CENTER));
        finder.addView(new Guide(),FILL,FILL);
        retry=text("允许使用相机",15,WHITE,true);
        retry.setBackground(pill(0xff2c5eb4));
        retry.setVisibility(View.GONE);
        retry.setOnClickListener(v->retry());
        finder.addView(retry,new FrameLayout.LayoutParams(dp(160),dp(48),Gravity.CENTER));
        finder.addOnLayoutChangeListener((v,l,t,r,b,ol,ot,or,ob)->resize());
        finder.setOnClickListener(v->{
            int id=epoch;
            if(running)io.post(()->focus(id));
        });
        finder.setContentDescription("扫描区域，轻点重新对焦");
        root.addView(finder,new LinearLayout.LayoutParams(FILL,0,1));
        album=text("从相册选择二维码",16,WHITE,true);
        album.setBackground(pill(0xff284364));
        album.setOnClickListener(v->selectImage());
        LinearLayout.LayoutParams lp=new LinearLayout.LayoutParams(FILL,dp(50));
        lp.setMargins(dp(24),dp(19),dp(24),0);
        root.addView(album,lp);
        TextView foot=text("只扫描自己电脑生成的配对二维码",13,MUTED,false);
        foot.setPadding(dp(12),dp(12),dp(12),dp(19));
        root.addView(foot,FILL,WRAP);
        setContentView(root);
    }

    private int dp(int value){return Math.round(value*getResources().getDisplayMetrics().density);}
    private TextView text(String value,int size,int color,boolean bold) {
        TextView t=new TextView(this);
        t.setText(value);
        t.setTextSize(size);
        t.setGravity(Gravity.CENTER);
        t.setTextColor(color);
        if(bold)t.setTypeface(Typeface.DEFAULT,Typeface.BOLD);
        return t;
    }
    private GradientDrawable pill(int color) {
        GradientDrawable bg=new GradientDrawable();
        bg.setColor(color);
        bg.setCornerRadius(dp(15));
        return bg;
    }
    private final class Guide extends View {
        private final Paint paint=new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Path path=new Path();
        Guide(){super(ScannerActivity.this);}
        @Override protected void onDraw(Canvas canvas) {
            int w=getWidth(),h=getHeight();
            float side=Math.min(w,h)*.78f,left=(w-side)/2,top=(h-side)/2;
            paint.setStyle(Paint.Style.FILL);
            paint.setColor(0x8c040d1b);
            canvas.drawRect(0,0,w,top,paint);
            canvas.drawRect(0,top+side,w,h,paint);
            canvas.drawRect(0,top,left,top+side,paint);
            canvas.drawRect(left+side,top,w,top+side,paint);
            paint.setStyle(Paint.Style.STROKE);
            paint.setStrokeWidth(dp(3));
            paint.setStrokeCap(Paint.Cap.ROUND);
            paint.setColor(0xff98d3ff);
            path.reset();
            path.moveTo(left,top+dp(26));
            path.lineTo(left,top+dp(9));
            path.quadTo(left,top,left+dp(9),top);
            path.lineTo(left+dp(26),top);
            canvas.save();
            for(int i=0;i<4;i++){
                canvas.drawPath(path,paint);
                canvas.rotate(90,w*.5f,h*.5f);
            }
            canvas.restore();
        }
    }

    private boolean allowed(){return checkSelfPermission(Manifest.permission.CAMERA)==PackageManager.PERMISSION_GRANTED;}
    private void requestCamera() {
        if(asking)return;
        asking=true;
        asked=true;
        requestPermissions(new String[]{Manifest.permission.CAMERA},CAMERA);
    }
    private void retry() {
        if(allowed()) { maybeStart(); return; }
        if(!asked||shouldShowRequestPermissionRationale(Manifest.permission.CAMERA)) {requestCamera();return;}
        try {
            startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,Uri.parse("package:"+getPackageName())));
        } catch(RuntimeException e) {status.setText("请在系统设置中允许相机权限，或从相册选图。");}
    }
    @Override public void onRequestPermissionsResult(int request,String[] names,int[] results) {
        super.onRequestPermissionsResult(request,names,results);
        if(request==CAMERA){asking=false;maybeStart();}
    }
    @Override protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        out.putBoolean("asked",asked);
        out.putBoolean("choosing",choosing);
    }
    @Override protected void onResume() {
        super.onResume();
        resumed=true;
        if(imageResult!=null) {deliver(imageResult);return;}
        maybeStart();
    }
    @Override protected void onPause() {
        resumed=false;
        stop();
        super.onPause();
    }
    @Override protected void onDestroy() {
        destroyed=true;
        stop();
        worker.quitSafely();
        super.onDestroy();
    }
    @Override public void onSurfaceTextureAvailable(SurfaceTexture texture,int w,int h) {
        surface=texture;
        maybeStart();
    }
    @Override public void onSurfaceTextureSizeChanged(SurfaceTexture texture,int w,int h) {}
    @Override public void onSurfaceTextureUpdated(SurfaceTexture texture) {}
    @Override public boolean onSurfaceTextureDestroyed(SurfaceTexture texture) {
        surface=null;
        stop();
        // The worker releases the camera first, then its drawing surface.
        if(!destroyed&&io.post(texture::release))return false;
        return true;
    }
    private void resize() {
        int w=finder.getWidth(), h=finder.getHeight();
        if(displayW<=0||displayH<=0||w<=0||h<=0)return;
        float scale=Math.max(w/(float)displayW,h/(float)displayH);
        preview.setLayoutParams(new FrameLayout.LayoutParams(
                Math.round(displayW*scale),Math.round(displayH*scale),Gravity.CENTER));
    }
    private void maybeStart() {
        if(!resumed||destroyed||isFinishing()||finished||running||asking||choosing||decoding)return;
        if(!allowed()){
            if(!asked){requestCamera();return;}
            status.setText("请允许使用相机，或从相册选择二维码。");
            retry.setText("允许使用相机");
            retry.setVisibility(View.VISIBLE);
            return;
        }
        if(surface==null)return;
        retry.setVisibility(View.GONE);
        running=true;
        int id=++epoch;
        int rotation=getWindowManager().getDefaultDisplay().getRotation();
        int degrees=rotation==Surface.ROTATION_90?90:rotation==Surface.ROTATION_180?180:
                rotation==Surface.ROTATION_270?270:0;
        SurfaceTexture target=surface;
        if(!status.getText().toString().startsWith("图片"))status.setText(aim);
        io.post(()->open(id,target,degrees));
    }
    private void stop() {
        epoch++;
        running=false;
        if(io!=null&&worker.isAlive())io.post(this::release);
    }
    private void release() {
        Camera c=camera;
        camera=null;
        if(c==null)return;
        try{c.setPreviewCallback(null);}catch(RuntimeException ignored){}
        try{c.stopPreview();}catch(RuntimeException ignored){}
        try{c.release();}catch(RuntimeException ignored){}
    }
    private void fail(int id) {
        if(id!=epoch)return;
        release();
        runOnUiThread(()->{
            if(id!=epoch||destroyed)return;
            running=false;
            status.setText("相机暂时不可用，可重试或从相册选择图片。");
            retry.setText("重试相机");
            retry.setVisibility(View.VISIBLE);
        });
    }

    private void open(int id, SurfaceTexture target,int degrees) {
        if(id!=epoch)return;
        try {
            int count=Camera.getNumberOfCameras();
            if(count==0){fail(id);return;}
            Camera.CameraInfo info=new Camera.CameraInfo();
            int index=0;
            for(int i=0;i<count;i++){
                Camera.getCameraInfo(i,info);
                if(info.facing==Camera.CameraInfo.CAMERA_FACING_BACK){index=i;break;}
            }
            Camera.getCameraInfo(index,info);
            camera=Camera.open(index);
            if(id!=epoch){release();return;}
            int angle=info.facing==Camera.CameraInfo.CAMERA_FACING_FRONT?
                    (360-(info.orientation+degrees)%360)%360:(info.orientation-degrees+360)%360;
            camera.setDisplayOrientation(angle);
            Camera.Parameters p=camera.getParameters();
            Camera.Size best=null;
            double score=Double.MAX_VALUE;
            for(Camera.Size size:p.getSupportedPreviewSizes()){
                int longer=Math.max(size.width,size.height),shorter=Math.min(size.width,size.height);
                double cost=Math.abs(longer-1280)+Math.abs(shorter-960);
                if(cost<score){score=cost;best=size;}
            }
            if(best!=null)p.setPreviewSize(best.width,best.height);
            p.setPreviewFormat(ImageFormat.NV21);
            List<String> modes=p.getSupportedFocusModes();
            if(modes!=null){
                for(String mode:new String[]{Camera.Parameters.FOCUS_MODE_CONTINUOUS_PICTURE,
                        Camera.Parameters.FOCUS_MODE_CONTINUOUS_VIDEO,Camera.Parameters.FOCUS_MODE_AUTO}){
                    if(modes.contains(mode)){p.setFocusMode(mode);break;}
                }
            }
            camera.setParameters(p);
            Camera.Parameters actual=camera.getParameters();
            focusOnce=Camera.Parameters.FOCUS_MODE_AUTO.equals(actual.getFocusMode());
            Camera.Size size=actual.getPreviewSize();
            previewW=size.width;
            previewH=size.height;
            int w=angle%180==0?size.width:size.height, h=angle%180==0?size.height:size.width;
            runOnUiThread(()->{
                if(id!=epoch||destroyed)return;
                displayW=w;
                displayH=h;
                resize();
            });
            camera.setErrorCallback((error,c)->{if(c==camera)fail(id);});
            camera.setPreviewTexture(target);
            camera.startPreview();
            frames=0;
            if(focusOnce)focus(id);
            next(id);
        }catch(Exception e){fail(id);}
    }
    private void focus(int id) {
        if(id!=epoch||camera==null)return;
        try {
            camera.cancelAutoFocus();
            camera.autoFocus((ok,c)->{
                if(c!=camera||id!=epoch||focusOnce)return;
                // A manual focus request locks continuous mode until explicitly cancelled.
                io.postDelayed(()->{
                    if(id==epoch&&c==camera)try{c.cancelAutoFocus();}catch(RuntimeException ignored){}
                },900);
            });
        }catch(RuntimeException ignored){}
    }
    private void next(int id) {
        if(id!=epoch||camera==null)return;
        try {
            camera.setOneShotPreviewCallback((bytes,c)->{
                if(id!=epoch||c!=camera)return;
                frames++;
                String qr=null;
                if(bytes!=null&&bytes.length>=previewW*previewH){
                    // ZXing finds QR orientation from the three finder patterns. Use the raw Y
                    // plane, centred on the guide, with regular full-frame scans for off-axis shots.
                    int side=Math.min(previewW,previewH);
                    int w=frames%4==0?previewW:side,h=frames%4==0?previewH:side;
                    LuminanceSource source=new PlanarYUVLuminanceSource(bytes,previewW,previewH,
                            (previewW-w)/2,(previewH-h)/2,w,h,false);
                    qr=read(source,frames%3==0);
                }
                if(qr!=null&&valid(qr)) {
                    String value=qr;
                    runOnUiThread(()->{if(resumed&&id==epoch)deliver(value);});
                    return;
                }
                if(qr!=null)runOnUiThread(()->{
                    if(id==epoch)status.setText(webOnly?"请使用网页配对码。":remoteOnly?"请使用该电脑的独立随行配对码。":"请使用随行配对码。旧网页码请从「更多」打开。");
                });
                if(focusOnce&&frames%12==0)focus(id);
                if(id==epoch)io.postDelayed(()->next(id),120);
            });
        }catch(RuntimeException e){fail(id);}
    }

    private String read(LuminanceSource source,boolean invertedToo) {
        QRCodeReader reader=new QRCodeReader();
        for(int pass=0;pass<(invertedToo?2:1);pass++){
            try{
                LuminanceSource image=pass==0?source:source.invert();
                return reader.decode(new BinaryBitmap(new HybridBinarizer(image)),hints).getText();
            }catch(ReaderException | RuntimeException ignored) {}
            finally{reader.reset();}
        }
        return null;
    }
    private boolean valid(String qr) {
        if(qr==null||qr.length()>4000)return false;
        if(!qr.startsWith("ts1:"))return webOnly&&Machine.scan(qr)!=null;
        if(webOnly)return false;
        String body=qr.substring(4).trim();
        if(!body.startsWith("{")||!body.endsWith("}"))return false;
        try {
            JSONObject obj=new JSONObject(body);
            if(RemoteActivity.accepts(qr))return true;
            return !remoteOnly&&Machine.canPairHost(obj.optString("direct",""));
        }catch(Exception | StackOverflowError ignored){return false;}
    }
    private void deliver(String qr) {
        if(finished||destroyed||isFinishing())return;
        finished=true;
        imageResult=null;
        stop();
        Machine.Scan web=Machine.scan(qr);
        if(web!=null)setResult(RESULT_OK,new Intent().putExtra(WEB_SCAN,deposit(web)));
        else if(!webOnly&&qr.startsWith("ts1:"))setResult(RESULT_OK,qrResult(qr));
        finish();
    }

    private void selectImage() {
        if(choosing||decoding||finished)return;
        choosing=true;
        stop();
        try {
            Intent intent=new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                    .setType("image/*").addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            startActivityForResult(intent,PHOTO);
        }catch(RuntimeException e) {
            choosing=false;
            maybeStart();
            status.setText("图片选择器不可用，请使用相机扫描电脑上的二维码。");
        }
    }
    @Override protected void onActivityResult(int request,int result,Intent data) {
        super.onActivityResult(request,result,data);
        if(request!=PHOTO)return;
        choosing=false;
        Uri uri=data==null?null:data.getData();
        if(result!=RESULT_OK||uri==null||!"content".equals(uri.getScheme())){maybeStart();return;}
        decoding=true;
        retry.setVisibility(View.GONE);
        album.setEnabled(false);
        status.setText("正在识别图片中的二维码…");
        io.post(()->{
            String qr=readImage(uri);
            runOnUiThread(()->{
                if(destroyed||isFinishing()||finished)return;
                decoding=false;
                album.setEnabled(true);
                if(valid(qr)){
                    if(resumed)deliver(qr);else imageResult=qr;
                }else{
                    maybeStart();
                    status.setText(webOnly?"图片中未找到受支持的私网网页二维码。":"图片中未找到配对二维码，请选择包含完整、清晰二维码的图片。");
                }
            });
        });
    }
    private String readImage(Uri uri) {
        Bitmap bitmap=null;
        try {
            BitmapFactory.Options options=new BitmapFactory.Options();
            options.inJustDecodeBounds=true;
            try(InputStream input=getContentResolver().openInputStream(uri)){
                BitmapFactory.decodeStream(input,null,options);
            }
            int w=options.outWidth,h=options.outHeight;
            if(w<21||h<21||w>50000||h>50000)return null;
            int sample=1;
            while((long)(w/sample)*(h/sample)>4000000L||Math.max(w,h)/sample>3200)sample*=2;
            options.inJustDecodeBounds=false;
            options.inSampleSize=sample;
            options.inPreferredConfig=Bitmap.Config.ARGB_8888;
            try(InputStream input=getContentResolver().openInputStream(uri)){
                bitmap=BitmapFactory.decodeStream(input,null,options);
            }
            if(bitmap==null)return null;
            w=bitmap.getWidth(); h=bitmap.getHeight();
            if((long)w*h>5000000L)return null;
            int[] pixels=new int[w*h];
            bitmap.getPixels(pixels,0,w,0,0,w,h);
            return read(new RGBLuminanceSource(w,h,pixels),true);
        }catch(Exception | OutOfMemoryError ignored){
            return null;
        }finally{
            if(bitmap!=null)bitmap.recycle();
        }
    }
}
