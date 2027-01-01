package cn.tianshu.pocket;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Context;
import android.content.Intent;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.text.TextUtils;
import android.view.Gravity;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowManager;
import android.webkit.CookieManager;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;
import android.widget.Toast;
import java.io.ByteArrayInputStream;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONObject;

/** Private peer workspace. Intents carry only a shortcut and an expiring scan receipt. */
public final class RemoteActivity extends Activity {
    private static final int SCAN=84,FILL=-1,WRAP=-2;
    private static final int INK=0xff172640,BLUE=0xff204ea3,BG=0xfff2f5fa;
    private final Handler main=new Handler(Looper.getMainLooper());
    private final ExecutorService worker=Executors.newSingleThreadExecutor();
    private final Runnable tick=this::refresh;
    private Machine target;
    private boolean scheduled,busy,visible,renewing;
    private int generation;
    private LinearLayout root;
    private TextView status,retry,scan;
    private ProgressBar progress;
    private WebView web;
    private Pipe pipe;
    private RemoteLink link;

    static boolean supports(Machine machine){
        return machine!=null&&machine.pocketOrigin()!=null;
    }
    static boolean paired(Context context,Machine machine){
        return RemoteLink.paired(context,machine);
    }
    static boolean accepts(String qr){
        if(qr==null||!qr.startsWith("ts1:")||qr.length()>4000)return false;
        try{
            JSONObject obj=new JSONObject(qr.substring(4));
            // Malformed peer codes must not enter the host pairing branch.
            return obj.optString("direct","").contains(":43774")||obj.optString("relay","").contains(":43774");
        }catch(Exception|StackOverflowError invalid){return qr.contains(":43774");}
    }
    static Machine machine(String qr){
        RemoteLink.Ticket ticket=RemoteLink.scan(qr);
        return ticket==null?null:ticket.machine;
    }
    static void pair(Activity source,String qr){
        Machine target=machine(qr);
        if(target==null){
            Toast.makeText(source,"电脑配对码无效或已过期，请重新获取。",Toast.LENGTH_LONG).show();
            return;
        }
        launch(source,target,false,ScannerActivity.qrResult(qr).putExtra("confirm",true));
    }
    static void open(Activity source,Machine machine,boolean scheduled){
        if(supports(machine))launch(source,machine,scheduled,new Intent());
    }
    private static void launch(Activity source,Machine machine,boolean scheduled,Intent intent){
        source.startActivity(intent.setClass(source,RemoteActivity.class)
                .putExtra("name",machine.name).putExtra("origin",machine.origin).putExtra("scheduled",scheduled));
    }

    @Override protected void onCreate(Bundle state){
        super.onCreate(state);
        Intent input=getIntent();
        target=Machine.parse(input.getStringExtra("name"),input.getStringExtra("origin"));
        if(!supports(target)){finish();return;}
        scheduled=input.getBooleanExtra("scheduled",false);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        getWindow().setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE);
        getWindow().setStatusBarColor(BG);
        getWindow().setNavigationBarColor(BG);
        getWindow().getDecorView().setSystemUiVisibility(
                View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR|View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
        root=new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(BG);
        if(Build.VERSION.SDK_INT>=30){
            getWindow().setDecorFitsSystemWindows(false);
            root.setOnApplyWindowInsetsListener((v,insets)->{
                Insets i=insets.getInsets(WindowInsets.Type.systemBars()|WindowInsets.Type.displayCutout()|WindowInsets.Type.ime());
                v.setPadding(i.left,i.top,i.right,i.bottom);
                return WindowInsets.CONSUMED;
            });
        }
        LinearLayout bar=new LinearLayout(this);
        bar.addView(button("‹ 选电脑",v->finish()),WRAP,FILL);
        TextView title=text(target.name,16,INK);
        title.setSingleLine(true);
        title.setEllipsize(TextUtils.TruncateAt.END);
        title.setGravity(Gravity.CENTER);
        bar.addView(title,new LinearLayout.LayoutParams(0,FILL,1));
        retry=button("重连",v->reconnect());
        bar.addView(retry,WRAP,FILL);
        scan=button("扫码",v->startActivityForResult(new Intent(this,ScannerActivity.class)
                .putExtra(ScannerActivity.REMOTE_ONLY,true),SCAN));
        scan.setContentDescription("单独扫描这台电脑的随行配对码");
        bar.addView(scan,WRAP,FILL);
        root.addView(bar,FILL,dp(50));
        progress=new ProgressBar(this,null,android.R.attr.progressBarStyleHorizontal);
        progress.setVisibility(View.INVISIBLE);
        root.addView(progress,FILL,dp(3));
        status=text("",15,INK);
        status.setPadding(dp(16),dp(14),dp(16),dp(14));
        status.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        root.addView(status,FILL,WRAP);
        setContentView(root);
        if(input.getBooleanExtra("confirm",false)){
            input.removeExtra("confirm");
            confirm(ScannerActivity.takeQr(input));
        }else connect(null);
    }
    private int dp(int n){return Math.round(n*getResources().getDisplayMetrics().density);}
    private TextView text(String label,int size,int color){
        TextView view=new TextView(this);
        view.setText(label);
        view.setTextColor(color);
        view.setTextSize(size);
        return view;
    }
    private TextView button(String label,View.OnClickListener click){
        TextView view=text(label,15,BLUE);
        view.setGravity(Gravity.CENTER);
        view.setPadding(dp(10),0,dp(10),0);
        view.setMinWidth(dp(48));
        view.setOnClickListener(click);
        return view;
    }
    private void notice(String message){
        status.setText(message);
        status.setVisibility(message.isEmpty()?View.GONE:View.VISIBLE);
    }
    private void loading(boolean value){
        busy=value;
        retry.setEnabled(!value);
        scan.setEnabled(!value);
        progress.setIndeterminate(value);
        progress.setVisibility(value?View.VISIBLE:View.INVISIBLE);
    }
    private boolean current(int id){
        return id==generation&&!isFinishing()&&!isDestroyed();
    }
    @Override protected void onActivityResult(int request,int result,Intent data){
        super.onActivityResult(request,result,data);
        if(request==SCAN&&result==RESULT_OK)confirm(ScannerActivity.takeQr(data));
    }
    private void confirm(String qr){
        RemoteLink.Ticket ticket=RemoteLink.scan(qr);
        if(ticket==null||!target.origin.equals(ticket.machine.origin)){
            notice("二维码已过期或不属于这台电脑，未更改配对。请核对电脑后重新扫描。");
            return;
        }
        new AlertDialog.Builder(this).setTitle("确认配对「"+target.name+"」？")
                .setMessage(target.pocketOrigin()+"\n仅使用来自自己电脑的配对码。成功后只更新这台电脑的授权。")
                .setNegativeButton("取消",(d,i)->{if(web==null)finish();})
                .setPositiveButton("确认配对",(d,i)->connect(ticket))
                .setOnCancelListener(d->{if(web==null)finish();}).show();
    }
    private void reconnect(){
        if(busy)return;
        if(web==null){connect(null);return;}
        new AlertDialog.Builder(this).setTitle("重新连接「"+target.name+"」？")
                .setMessage("将重新打开页面，未发送的内容可能丢失。已发出的任务不会重发。")
                .setNegativeButton("取消",null).setPositiveButton("重连",(d,i)->connect(null)).show();
    }

    private void connect(RemoteLink.Ticket ticket){
        if(busy||isFinishing())return;
        int id=++generation;
        release();
        loading(true);
        notice(ticket!=null?"正在配对…":paired(this,target)?"正在连接"+target.name+"…":"正在从主机同步这台电脑的授权…");
        Context app=getApplicationContext();
        worker.execute(()->{
            try{
                RemoteLink next=RemoteLink.open(app,target,ticket);
                next.refresh();
                Pipe channel=new Pipe(app,next,()->main.post(()->{
                    if(current(id)&&link==next)notice("连接暂时中断。请检查专用网络，恢复后可点「重连」。");
                }));
                main.post(()->{
                    if(!current(id)){channel.close();return;}
                    link=next;
                    pipe=channel;
                    loading(false);
                    notice("");
                    channel.start();
                    browser(channel.local);
                    schedule();
                });
            }catch(Exception error){
                String message=error instanceof Link.Expired?"这台电脑的授权已失效。请核对授权后重新扫码。"
                        :error instanceof RemoteLink.Missing?"暂未取得这台电脑的授权。请确认主机已配对且在线，接入专用网络后点「重连」。"
                        :"无法安全连接这台电脑。请检查专用网络、手机时间和电脑随行服务，再点「重连」。";
                main.post(()->{if(current(id)){loading(false);notice(message);}});
            }
        });
    }

    private void schedule(){
        main.removeCallbacks(tick);
        if(visible&&link!=null)main.postDelayed(tick,60_000);
    }
    private void refresh(){
        if(!visible||link==null||renewing)return;
        if(!link.needsRefresh()){schedule();return;}
        renewing=true;
        RemoteLink current=link;
        int id=generation;
        worker.execute(()->{
            try{current.refresh();}
            catch(Exception failure){
                main.post(()->{
                    if(!current(id)||current!=link)return;
                    if(failure instanceof Link.Expired){
                        ++generation;
                        release();
                        notice("这台电脑的授权已失效，请核对后重新扫码。");
                    }else notice("暂时无法续期，正在等待专用网络恢复。");
                });
            }finally{
                main.post(()->{if(current(id)&&current==link){renewing=false;schedule();}});
            }
        });
    }

    private void browser(String trusted){
        WebView.setWebContentsDebuggingEnabled(false);
        web=new WebView(this);
        web.setSaveEnabled(false);
        web.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS);
        root.addView(web,new LinearLayout.LayoutParams(FILL,0,1));
        WebSettings s=web.getSettings();
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setAllowFileAccessFromFileURLs(false);
        s.setAllowUniversalAccessFromFileURLs(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setJavaScriptCanOpenWindowsAutomatically(false);
        s.setSupportMultipleWindows(true);
        s.setGeolocationEnabled(false);
        s.setDomStorageEnabled(true);
        s.setJavaScriptEnabled(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(web,false);
        web.setDownloadListener((url,agent,disposition,mime,len)->notice("请在电脑上下载文件。"));
        web.setWebChromeClient(new WebChromeClient(){
            @Override public void onProgressChanged(WebView view,int percent){
                if(view!=web)return;
                progress.setProgress(percent);
                progress.setVisibility(percent==100?View.INVISIBLE:View.VISIBLE);
            }
            @Override public boolean onShowFileChooser(WebView view,android.webkit.ValueCallback<Uri[]> result,FileChooserParams params){
                result.onReceiveValue(null);
                return true;
            }
        });
        web.setWebViewClient(new WebViewClient(){
            private boolean allowed(Uri uri){
                return uri!=null&&"http".equals(uri.getScheme())&&uri.getUserInfo()==null
                        &&trusted.equals("http://"+uri.getEncodedAuthority())&&uri.toString().startsWith(trusted+"/");
            }
            @Override public boolean shouldOverrideUrlLoading(WebView view,WebResourceRequest request){
                return !allowed(request.getUrl());
            }
            @Override public WebResourceResponse shouldInterceptRequest(WebView view,WebResourceRequest request){
                if(allowed(request.getUrl()))return null;
                return new WebResourceResponse("text/plain","UTF-8",new ByteArrayInputStream(new byte[0]));
            }
            @Override public void onPageStarted(WebView view,String url,android.graphics.Bitmap icon){
                if(!allowed(Uri.parse(url)))view.stopLoading();
            }
            @Override public void onReceivedError(WebView view,WebResourceRequest request,WebResourceError error){
                if(view==web&&request.isForMainFrame())notice("页面加载失败，请检查专用网络后点「重连」。");
            }
            @Override public void onReceivedHttpError(WebView view,WebResourceRequest request,WebResourceResponse response){
                if(view==web&&request.isForMainFrame())notice("电脑未能打开页面，请检查授权和服务后点「重连」。");
            }
            @Override public boolean onRenderProcessGone(WebView view,RenderProcessGoneDetail detail){
                if(view==web){
                    ++generation;
                    release();
                    notice("页面已关闭，请点「重连」重新打开。");
                }
                return true;
            }
        });
        web.loadUrl(trusted+(scheduled?"/settings/scheduled-tasks":"/?pocketStart=1"));
    }

    private void release(){
        main.removeCallbacks(tick);
        renewing=false;
        link=null;
        if(pipe!=null){pipe.close();pipe=null;}
        if(web!=null){
            WebView previous=web;
            web=null;
            root.removeView(previous);
            previous.destroy();
        }
    }
    @Override protected void onStart(){super.onStart();visible=true;refresh();}
    @Override protected void onStop(){visible=false;main.removeCallbacks(tick);super.onStop();}
    @Override protected void onDestroy(){
        ++generation;
        release();
        worker.shutdownNow();
        super.onDestroy();
    }
}
