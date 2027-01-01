package cn.tianshu.pocket;

import android.app.AlertDialog;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.SystemClock;
import android.text.Editable;
import android.text.InputType;
import android.text.TextWatcher;
import android.view.Gravity;
import android.view.View;
import android.view.inputmethod.BaseInputConnection;
import android.view.inputmethod.EditorInfo;
import android.webkit.WebView;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import java.security.SecureRandom;
import java.util.Base64;
import org.json.JSONObject;

/** In-memory, per-computer input while the same WebView prepares an empty draft. No send action. */
final class InlineDraft {
    private static final int FILL=-1, WRAP=-2;
    private static final String INTRO="可以先写，编辑器就绪后会带入草稿，不会自动发送。";
    private final MainActivity activity;
    private final FrameLayout stage;
    private final LinearLayout cover;
    private final EditText input;
    private final TextView note,review;
    private final java.util.List<String> retained=new java.util.ArrayList<>();
    private final Runnable tick=this::poll;
    private final Runnable timeout=()->conflict("未能确认草稿状态。");
    private WebView target;
    private String request,origin,lockedPath,attempt;
    private long started,changedAt,entered;
    private int epoch;
    private boolean launch,blocked,checking;

    InlineDraft(MainActivity activity,FrameLayout stage){
        this.activity=activity;
        this.stage=stage;
        cover=new LinearLayout(activity);
        cover.setOrientation(LinearLayout.VERTICAL);
        cover.setGravity(Gravity.BOTTOM);
        cover.setBackgroundColor(0xffffffff);
        cover.setClickable(true);
        cover.setPadding(dp(16),dp(10),dp(16),dp(16));
        cover.setVisibility(View.GONE);
        cover.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS);
        cover.setElevation(dp(5));
        LinearLayout heading=new LinearLayout(activity);
        heading.setGravity(Gravity.CENTER_VERTICAL);
        TextView title=text("新对话",17,0xff18283e);
        title.setTypeface(Typeface.DEFAULT,Typeface.BOLD);
        heading.addView(title,new LinearLayout.LayoutParams(0,WRAP,1));
        review=text("查看页面",14,0xff2358ac);
        review.setMinHeight(dp(44));
        review.setGravity(Gravity.CENTER);
        review.setOnClickListener(v->leave());
        review.setVisibility(View.GONE);
        heading.addView(review);
        cover.addView(heading,FILL,WRAP);
        note=text(INTRO,13,0xff596b85);
        note.setPadding(0,dp(8),0,dp(12));
        note.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        cover.addView(note,FILL,WRAP);
        input=new EditText(activity);
        input.setSaveEnabled(false);
        input.setFreezesText(false);
        input.setInputType(InputType.TYPE_CLASS_TEXT|InputType.TYPE_TEXT_FLAG_MULTI_LINE);
        input.setImeOptions(EditorInfo.IME_ACTION_NONE|EditorInfo.IME_FLAG_NO_EXTRACT_UI
                |EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING);
        input.setMinLines(3);
        input.setMaxLines(7);
        input.setTextSize(16);
        input.setTextColor(0xff18283e);
        input.setHintTextColor(0xff707d90);
        input.setHint("输入消息…");
        input.setGravity(Gravity.START|Gravity.TOP);
        GradientDrawable box=new GradientDrawable();
        box.setColor(0xfff8fafc);
        box.setStroke(dp(1),0xffcbd5e1);
        box.setCornerRadius(dp(16));
        input.setBackground(box);
        input.setPadding(dp(16),dp(14),dp(16),dp(14));
        input.setOnFocusChangeListener((v,focus)->{if(focus)changedAt=now();});
        input.addTextChangedListener(new TextWatcher(){
            @Override public void beforeTextChanged(CharSequence s,int start,int count,int after){}
            @Override public void onTextChanged(CharSequence s,int start,int before,int count){}
            @Override public void afterTextChanged(Editable s){changedAt=now();}
        });
        cover.addView(input,FILL,WRAP);
    }
    private int dp(int value){return Math.round(value*activity.getResources().getDisplayMetrics().density);}
    private static long now(){return SystemClock.uptimeMillis();}
    private TextView text(String value,int size,int color){
        TextView view=new TextView(activity);
        view.setText(value);view.setTextSize(size);view.setTextColor(color);
        return view;
    }
    boolean canBind(){return pending()&&!blocked&&target==null;}
    boolean pending(){return request!=null;}
    private boolean hasText(){return input.length()!=0;}
    boolean hasStored(){return hasText()||!retained.isEmpty();}
    boolean visible(){return cover.getVisibility()==View.VISIBLE;}
    private String entry=MainActivity.START_CHAT;
    private boolean cold;
    private long dispatched;
    private boolean retried;
    void prepareFor(String path){
        if(pending()&&target!=null)leave();
        entry=path;
        prepare();
    }
    void prepare(){
        if(pending()&&blocked)leave();
        if(!pending()){
            byte[] bytes=new byte[24];
            new SecureRandom().nextBytes(bytes);
            request=Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
            blocked=false;attempt=null;lockedPath=null;entered=0;
            note.setText(INTRO);
            review.setVisibility(View.GONE);
        }
        resume();
    }
    void resume(){
        if(!pending()||visible())return;
        if(target!=null)started=now();
        if(cover.getParent()==null)stage.addView(cover,
                new FrameLayout.LayoutParams(FILL,FILL,Gravity.BOTTOM));
        cover.bringToFront();
        cover.setVisibility(View.VISIBLE);
        if(!blocked)post(0);
    }
    void pause(){
        epoch++;
        checking=false;
        cover.removeCallbacks(tick);
        cover.removeCallbacks(timeout);
        cover.setVisibility(View.GONE);
        if(input.hasFocus())input.clearFocus();
    }
    void bind(WebView view,String local,boolean reuse){
        if(!pending()||blocked)return;
        if(target!=null){
            if(view!=target||!local.equals(origin))conflict("连接已变化。");
            return;
        }
        target=view;origin=local;launch=true;started=now();cold=!reuse;dispatched=0;retried=false;
        // Always wait for router bootstrap. On a cold index load the desktop can
        // restore a previous thread before the explicit mobile request is handled.
        if(!reuse)target.loadUrl(local+"/rooms/");
        if(visible())post(50);
    }
    void problem(String message){
        if(pending())conflict(message);
    }
    void leave(){
        if(!pending())return;
        if(hasText()){
            retained.add(input.getText().toString());
            if(!activity.isFinishing()&&!activity.isDestroyed()&&visible())android.widget.Toast.makeText(
                    activity,"原文已保留，可在更多中查看暂存文字。",android.widget.Toast.LENGTH_LONG).show();
        }
        finish();
    }
    private void conflict(String message){
        if(!pending()||blocked)return;
        if(!hasText()&&attempt==null){
            boolean missed=entered==0&&!entry.equals(MainActivity.START_CHAT)&&visible();
            finish();
            if(missed){activity.toastHome(message);activity.returnHomeAfterFailure();}
            return;
        }
        blocked=true;checking=false;epoch++;
        cover.removeCallbacks(tick);
        cover.removeCallbacks(timeout);
        note.setText(message+" 原文保留在本机，未发送。请核对后手动处理，可从更多中查看暂存文字。");
        review.setVisibility(View.VISIBLE);
    }
    void review(){
        if(!hasStored())return;
        java.util.List<String> snapshots=new java.util.ArrayList<>(retained);
        if(hasText())snapshots.add(input.getText().toString());
        TextView preview=text(android.text.TextUtils.join("\n\n——\n\n",snapshots),16,0xff19253a);
        preview.setTextIsSelectable(true);
        preview.setPadding(dp(20),dp(12),dp(20),dp(12));
        preview.setSaveEnabled(false);
        preview.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO);
        android.widget.ScrollView scroll=new android.widget.ScrollView(activity);
        scroll.addView(preview);
        new AlertDialog.Builder(activity).setTitle("暂存文字 · 长按可复制").setView(scroll)
            .setNegativeButton("关闭",null).setPositiveButton("清空暂存…",(dialog,id)->
                new AlertDialog.Builder(activity).setTitle("确认清空本机暂存文字？")
                    .setMessage("不会删除编辑器内的草稿。")
                    .setNegativeButton("取消",null)
                    .setPositiveButton("清空暂存",(d,i)->{retained.clear();finish();}).show()).show();
    }
    private void finish(){
        pause();
        request=null;attempt=null;lockedPath=null;target=null;origin=null;
        input.setText("");
        if(cover.getParent()==stage)stage.removeView(cover);
    }
    void close(){retained.clear();finish();}
    private void post(long delay){
        cover.removeCallbacks(tick);
        if(visible()&&!blocked&&pending())cover.postDelayed(tick,delay);
    }
    private boolean live(int key,WebView view){
        return key==epoch&&!blocked&&pending()&&view!=null&&target==view&&visible()
                &&cover.isShown()&&view.isShown()&&!activity.isFinishing()&&!activity.isDestroyed();
    }
    private String path(){
        String url=target.getUrl();
        if(url==null||!url.startsWith(origin+"/"))return null;
        Uri uri=Uri.parse(url);
        return origin.equals("http://"+uri.getEncodedAuthority())?uri.getEncodedPath():null;
    }
    private boolean typing(){
        Editable value=input.getText();
        return now()-changedAt<650||BaseInputConnection.getComposingSpanStart(value)>=0
                ||BaseInputConnection.getComposingSpanEnd(value)>=0;
    }
    private static String quote(String s){
        return JSONObject.quote(s).replace("\u2028","\\u2028").replace("\u2029","\\u2029");
    }
    private void poll(){
        if(checking||!pending()||blocked||!visible()||target==null)return;
        if(!live(epoch,target)){post(120);return;}
        String path=path();
        long waiting=now()-started;
        if(waiting>4000&&(!launch&&entered!=0||entry.equals(MainActivity.START_CHAT)))review.setVisibility(View.VISIBLE);
        // An empty temporary field should never conceal a project's or provider's own controls.
        if(!typing()&&!hasText()&&attempt==null&&!launch
                &&((waiting>8000&&entry.equals(MainActivity.START_CHAT))||(entered!=0&&now()-entered>1400))){finish();return;}
        if(waiting>30000&&lockedPath==null&&!typing()){
            if(!entry.equals(MainActivity.START_CHAT)&&entered==0){
                activity.toastHome("编辑器没有进入新对话，已返回列表。");
                leave();activity.returnHomeAfterFailure();return;
            }
            conflict("编辑器暂未就绪。");return;
        }
        if(path==null){post(130);return;}
        if(lockedPath!=null&&!lockedPath.equals(path)){conflict("对话已切换。");return;}
        if(launch){
            evaluate(path,"if("+cold+"&&(document.readyState!=='complete'||!document.querySelector('[data-collab-hub-new],[data-slot=sidebar-inset]')))return 'loading';"
                    +"if(typeof window.__pocketStartDraft!=='function')return 'absent';"
                    +"if(window.__pocketVersion!==8&&"+(!entry.equals(MainActivity.START_CHAT))+")return 'absent';"
                    +"return window.__pocketStartDraft("+quote(request)+","+quote(entry.substring(MainActivity.START_CHAT.length()))+")===true?'started':'loading';",false);
            return;
        }
        if(!path.startsWith("/draft/")){
            // Router startup can replace a navigation before it mounts. Retry only
            // navigation, while the user still has the native cover; never replay text.
            if(!retried&&dispatched!=0&&entered==0&&!"/".equals(path)&&now()-dispatched>2200){
                byte[] bytes=new byte[24];new SecureRandom().nextBytes(bytes);
                request=Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
                retried=true;launch=true;
            }
            post(180);return;
        }
        if(entered==0)entered=now();
        evaluate(path,"if(typeof window.__pocketDraftState!=='function')return 'absent';"
                +"return window.__pocketDraftState("+quote(request)+");",false);
    }
    private void evaluate(String path,String source,boolean writing){
        int key=epoch;
        WebView page=target;
        checking=true;
        cover.removeCallbacks(timeout);
        cover.postDelayed(timeout,8000);
        String script="(()=>{try{if(window!==top||location.origin!=="+quote(origin)
            +"||location.pathname!=="+quote(path)+")return 'moved';"+source
            +"}catch(_){return 'failed';}})()";
        page.evaluateJavascript(script,result->{
            if(!live(key,page))return;
            checking=false;
            cover.removeCallbacks(timeout);
            if(writing){
                if(!"\"ok\"".equals(result))conflict("未确认文字已带入。");
                else post(80);
                return;
            }
            if(launch){
                if("\"started\"".equals(result)){launch=false;dispatched=now();}
                else if("\"absent\"".equals(result)&&now()-started>18000){
                    if(!entry.equals(MainActivity.START_CHAT)){activity.toastHome("电脑端随行未就绪，请稍后重试。");leave();activity.returnHomeAfterFailure();return;}
                    // Only a disposable warm shell may fall back to a full navigation.
                    if(!"/rooms/".equals(path)){conflict("当前编辑器不支持快速新建。");return;}
                    launch=false;
                    page.loadUrl(origin+entry+"&pocketRequest="+request);
                }
                post(150);return;
            }
            if(!path.equals(path())){
                if(lockedPath!=null)conflict("对话已变化。");else post(150);
                return;
            }
            if(attempt!=null){
                if(!"\"ok\"".equals(result)||!attempt.contentEquals(input.getText())||typing()){
                    conflict("请核对编辑器中的文字。");return;
                }
                finish();page.requestFocus();
                return;
            }
            if("\"loading\"".equals(result)||"\"moved\"".equals(result)
                    ||("\"absent\"".equals(result)&&now()-started<4500)){
                post(200);return;
            }
            if(typing()){post(200);return;}
            if(!hasText()){finish();return;}
            if(!"\"empty\"".equals(result)){conflict("编辑器已有内容或目标已变化。");return;}
            lockedPath=path;
            if(input.length()>32000){
                note.setText("文字超过 32,000 字符，请缩短后继续。");
                post(500);return;
            }
            attempt=input.getText().toString();
            String id=quote(request);
            // Only one write per request. The web side rechecks the project, live editor and empty draft.
            evaluate(path,"if(window.__pocketDraftState("+id+")!=='empty')return 'changed';"
                    +"return window.__pocketAdoptDraft("+id+","+quote(attempt)+");",true);
        });
    }
}
