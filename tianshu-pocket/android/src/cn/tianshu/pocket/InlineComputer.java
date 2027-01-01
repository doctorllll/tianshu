package cn.tianshu.pocket;

import android.content.Context;
import android.graphics.Bitmap;
import android.net.Uri;
import android.view.Gravity;
import android.view.View;
import android.webkit.CookieManager;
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
import java.io.ByteArrayInputStream;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** A single peer's content area, owned by MainActivity. Switching never navigates an existing draft. */
final class InlineComputer {
    private static final ExecutorService connections=Executors.newFixedThreadPool(3);
    private static final int FILL=-1, WRAP=-2;
    final LinearLayout pane;
    Machine machine;
    private final MainActivity activity;
    final InlineDraft draft;
    private boolean waitingForGrant,resumedGrant;
    private final android.content.SharedPreferences.OnSharedPreferenceChangeListener grants;
    private final TextView status;
    private final ProgressBar progress;
    private final Runnable changed;
    private final Runnable tick=()->refresh(false);
    private boolean active,closed,scheduled,working,offline,reset;
    private RemoteLink link;
    private Pipe pipe;
    private WebView chat,tasks;
    private boolean chatFailed,tasksFailed;
    private String nextPath;
    void openPath(String path){
        nextPath=path;
        draft.leave();
        show(MainActivity.SCHEDULES.equals(path));
        if(active&&pipe!=null)display();
    }
    private boolean newDraft(){
        return nextPath==null||nextPath.startsWith(MainActivity.START_CHAT);
    }
    void applyMode(){activity.applyMode(chat);activity.applyMode(tasks);}

    InlineComputer(MainActivity activity,Machine target,android.widget.FrameLayout stage,Runnable changed){
        this.activity=activity;
        this.machine=target;
        draft=new InlineDraft(activity,stage);
        this.changed=changed;
        pane=new LinearLayout(activity);
        pane.setOrientation(LinearLayout.VERTICAL);
        pane.setBackgroundColor(0xffffffff);
        pane.setVisibility(View.GONE);
        progress=new ProgressBar(activity,null,android.R.attr.progressBarStyleHorizontal);
        pane.addView(progress,FILL,dp(2));
        status=new TextView(activity);
        status.setTextSize(15);
        status.setTextColor(0xff2856ac);
        status.setBackgroundColor(0xfff2f6ff);
        status.setGravity(Gravity.CENTER);
        status.setPadding(dp(16),dp(16),dp(16),dp(16));
        status.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        status.setOnClickListener(v->retry());
        pane.addView(status,FILL,WRAP);
        grants=(prefs,key)->{
            if(key!=null&&key.equals(machine.pocketOrigin()))pane.post(this::resumeGrant);
        };
        RemoteLink.storage(activity).registerOnSharedPreferenceChangeListener(grants);
    }
    private void resumeGrant(){
        if(closed||working||!waitingForGrant||resumedGrant||!active||link!=null||!offline)return;
        if(!RemoteLink.paired(activity,machine))return;
        // Resume only with a stored credential. Never repeat a pairing POST.
        resumedGrant=true;
        connect();
    }
    private int dp(int size){return Math.round(size*pane.getResources().getDisplayMetrics().density);}
    private WebView current(){return scheduled?tasks:chat;}
    void rename(Machine value){
        if(machine.origin.equals(value.origin))machine=value;
    }
    boolean scheduled(){return scheduled;}
    String route(){
        if(offline)return "未连接";
        if(link==null)return working?"连接中":"待连接";
        return link.viaHost()?"经主机":"直连";
    }
    private boolean failed(){return scheduled?tasksFailed:chatFailed;}
    private void notice(String value,boolean retry){
        status.setText(value+(retry?"  轻点重试":""));
        status.setEnabled(retry);
        status.setVisibility(value.isEmpty()?View.GONE:View.VISIBLE);
        changed.run();
    }
    private void broken(String reason){
        offline=true;
        if(!scheduled)draft.problem(reason);
        progress.setVisibility(View.INVISIBLE);
        notice(reason,true);
    }
    private void updateProgress(){
        WebView page=current();
        int percent=page==null?0:page.getProgress();
        progress.setIndeterminate(page==null&&working);
        progress.setProgress(percent);
        progress.setVisibility(!offline&&(working||page!=null&&percent<100)?View.VISIBLE:View.INVISIBLE);
    }
    void resume(){
        if(closed)return;
        active=true;
        if(!scheduled){
            if(newDraft()&&chat==null&&!draft.pending()&&!offline)draft.prepare();
            else draft.resume();
        }
        if(link==null){connect();return;}
        if(current()!=null)current().onResume();
        if(offline||reset)retry();
        else{
            if(nextPath!=null||current()==null||current().getVisibility()!=View.VISIBLE)display();
            refresh(false);
        }
    }
    void pause(){
        active=false;
        draft.pause();
        pane.removeCallbacks(tick);
        if(current()!=null)current().onPause();
    }
    void show(boolean schedule){
        if(closed)return;
        if(scheduled!=schedule){
            WebView old=current();
            if(old!=null){old.onPause();old.setVisibility(View.GONE);}
            scheduled=schedule;
        }
        if(schedule)draft.pause();
        else if(active){
            if(newDraft()&&chat==null&&!draft.pending()&&!offline)draft.prepare();else draft.resume();
        }
        if(pipe!=null&&active)display();
        changed.run();
    }
    void networkChanged(boolean available){
        if(closed)return;
        reset=true;
        if(!available)broken("网络已断开。");
        else if(active)retry();
    }
    void retry(){
        if(closed||working||!active)return;
        if(link==null)connect();else refresh(true);
    }
    private void connect(){
        if(closed||working||!active||link!=null)return;
        working=true;
        waitingForGrant=false;
        offline=false;
        if(!scheduled&&newDraft()&&chat==null&&!draft.pending())draft.prepare();
        updateProgress();
        notice("正在连接"+machine.name+"…",false);
        Machine target=machine;
        Context app=activity.getApplicationContext();
        connections.execute(()->{
            try{
                RemoteLink next=RemoteLink.open(app,target,null);
                next.refresh();
                Pipe channel=new Pipe(app,next,()->activity.runOnUiThread(()->{
                    if(!closed&&link==next)broken("连接中断，请检查网络。");
                }));
                activity.runOnUiThread(()->{
                    if(closed){channel.close();return;}
                    working=false;
                    pipe=channel;
                    link=next;
                    offline=false;
                    pipe.start();
                    if(active){display();schedule();}
                });
            }catch(Exception error){
                activity.runOnUiThread(()->{
                    if(closed)return;
                    working=false;
                    waitingForGrant=error instanceof RemoteLink.Missing;
                    broken(error instanceof Link.Expired?"这台电脑的授权已失效，请在更多中重新配对。"
                            :waitingForGrant?error.getMessage()
                            :"暂时无法连接这台电脑，请检查专网或主机转接服务。");
                    resumeGrant();
                });
            }
        });
    }
    private void schedule(){
        pane.removeCallbacks(tick);
        if(active&&link!=null&&!closed)pane.postDelayed(tick,60_000);
    }
    private void refresh(boolean force){
        if(!active||working||closed||link==null)return;
        if(!force&&!offline&&!link.needsRefresh()){schedule();return;}
        final RemoteLink currentLink=link;
        final boolean wasRouted=link.viaHost();
        working=true;
        if(force)notice("正在重新连接…",false);
        connections.execute(()->{
            try{
                boolean changed;
                String before=null;
                try{before=currentLink.access();}catch(java.io.IOException expired){/* refresh below */}
                currentLink.refresh();
                changed=!currentLink.access().equals(before);
                activity.runOnUiThread(()->{
                    if(closed||currentLink!=link)return;
                    working=false;
                    if(force||offline||reset||changed||wasRouted!=link.viaHost())pipe.reroute(link.site,true);
                    offline=reset=false;
                    if(active)display();
                    schedule();
                });
            }catch(Exception error){
                activity.runOnUiThread(()->{
                    if(closed||currentLink!=link)return;
                    working=false;
                    if(error instanceof Link.Expired){
                        release();
                        broken("这台电脑的授权已失效，请在更多中重新配对。");
                    }else{
                        broken("暂时无法续期，请检查网络。");
                        schedule();
                    }
                });
            }
        });
    }
    private void display(){
        if(closed||pipe==null||!active)return;
        WebView view=current();
        boolean initial=view==null;
        if(initial){
            view=browser(pipe.local);
            if(scheduled)tasks=view;else chat=view;
        }
        view.setVisibility(View.VISIBLE);
        view.onResume();
        if(!offline){
            notice("",false);
            // Only a new page or a failed top-level GET of a fixed entry may be loaded.
            String path=nextPath;nextPath=null;
            if(path!=null&&!scheduled){
                chatFailed=false;
                if(path.startsWith(MainActivity.START_CHAT)){
                    draft.prepareFor(path);
                    draft.bind(view,pipe.local,!initial&&view.getUrl()!=null);
                }else{
                    draft.leave();
                    if(initial||path.contains("?"))view.loadUrl(pipe.local+path);
                    else activity.goToThread(view,pipe.local,path);
                }
            }else if(initial||failed()){
                if(scheduled)tasksFailed=false;else chatFailed=false;
                if(scheduled)view.loadUrl(pipe.local+MainActivity.SCHEDULES);
                else{
                    if(!draft.pending())draft.prepare();
                    if(draft.canBind())draft.bind(view,pipe.local,false);
                    else view.loadUrl(pipe.local+MainActivity.START_CHAT);
                }
            }
        }
        updateProgress();
    }
    boolean back(){
        WebView view=current();
        if(view!=null&&view.canGoBack()){view.goBack();return true;}
        if(scheduled){show(false);return true;}
        return false;
    }
    private WebView browser(String trusted){
        WebView web=new WebView(activity);
        web.setSaveEnabled(false);
        web.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS);
        pane.addView(web,new LinearLayout.LayoutParams(FILL,0,1));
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
        web.setDownloadListener((url,agent,disposition,mime,len)->{
            if(active&&current()==web)notice("请在电脑上下载文件。",false);
        });
        web.setWebChromeClient(new WebChromeClient(){
            @Override public void onProgressChanged(WebView view,int percent){
                if(!closed&&view==current())updateProgress();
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
                return new WebResourceResponse("text/plain","UTF-8",403,"Blocked",null,new ByteArrayInputStream(new byte[0]));
            }
            @Override public void onPageFinished(WebView v,String url){if(allowed(Uri.parse(url)))activity.applyMode(v);}
            @Override public void onPageStarted(WebView view,String url,Bitmap icon){
                if(!allowed(Uri.parse(url)))view.stopLoading();
            }
            @Override public void onFormResubmission(WebView view,android.os.Message cancel,android.os.Message resend){
                cancel.sendToTarget();
            }
            private void failure(WebView view,WebResourceRequest req){
                if(closed||!req.isForMainFrame()||!allowed(req.getUrl()))return;
                if("GET".equals(req.getMethod())){
                    if(view==tasks)tasksFailed=true;
                    if(view==chat)chatFailed=true;
                }
                if(view==current())broken("页面加载失败，请检查授权和连接。");
            }
            @Override public void onReceivedError(WebView view,WebResourceRequest req,WebResourceError error){
                failure(view,req);
            }
            @Override public void onReceivedHttpError(WebView view,WebResourceRequest req,WebResourceResponse reply){
                failure(view,req);
            }
            @Override public boolean onRenderProcessGone(WebView view,android.webkit.RenderProcessGoneDetail detail){
                boolean visible=view==current();
                if(view==chat){draft.leave();chat=null;}
                if(view==tasks)tasks=null;
                pane.removeView(view);
                view.destroy();
                if(!closed&&visible)broken("页面已关闭。");
                return true;
            }
        });
        return web;
    }
    private void dispose(WebView view){
        if(view==null)return;
        pane.removeView(view);
        view.stopLoading();
        view.destroy();
    }
    private void release(){
        pane.removeCallbacks(tick);
        draft.leave();
        link=null;
        if(pipe!=null){pipe.close();pipe=null;}
        dispose(chat);dispose(tasks);
        chat=tasks=null;
    }
    void close(){
        closed=true;
        RemoteLink.storage(activity).unregisterOnSharedPreferenceChangeListener(grants);
        draft.close();
        active=false;
        release();
    }
}
