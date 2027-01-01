package cn.tianshu.pocket;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.graphics.Insets;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.text.InputFilter;
import android.text.InputType;
import android.text.TextUtils;
import android.view.Gravity;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowManager;
import android.view.inputmethod.EditorInfo;
import android.view.inputmethod.InputMethodManager;
import android.webkit.CookieManager;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebStorage;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.EditText;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;
import java.io.ByteArrayInputStream;
import java.io.File;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** Native pairing and navigation shell. No native objects are exposed to web documents. */
public final class MainActivity extends Activity {
    private static final int INK=0xff19253a, MUTED=0xff596b85, BG=0xfff4f6f9, PAPER=0xffffffff;
    private static final int BLUE=0xff2856ac, RULE=0xffdce3ed, GREEN=0xff057760;
    private static final int FILL=-1, WRAP=-2, ASK_ALERTS=17, PICK_MACHINE=82;
    private final java.util.Map<String,InlineComputer> computers=new java.util.LinkedHashMap<>();
    private InlineComputer selected;
    private LinearLayout shell;
    private android.widget.FrameLayout stage;
    private InlineDraft hostDraft;
    private PocketHome dashboard;
    private LinearLayout topBar;
    private boolean inEditor;
    void returnHomeAfterFailure(){if(!closed&&dashboard!=null)homeScreen();}
    void toastHome(String text){toast(text);}
    private void homeScreen(){
        if(!Link.isPaired(this)||closed)return;
        if(dashboard==null){
            try{dashboard=new PocketHome(this);}
            catch(java.io.IOException failure){toast("首页资源未就绪，请检查安装包。");return;}
            stage.addView(dashboard.view,FILL,FILL);
            dashboard.view.setElevation(dp(10));
        }
        root.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS);
        if(selected!=null)selected.pane.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS);
        inEditor=false;
        pendingHostPage=null;
        hostDraft.pause();
        if(selected!=null)selected.pause();
        topBar.setVisibility(View.GONE);
        dashboard.show();
        homeTheme();
    }
    private void leaveHome(){
        if(dashboard!=null)dashboard.hide();
        root.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_AUTO);
        for(InlineComputer peer:computers.values())peer.pane.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_AUTO);
        topBar.setVisibility(View.VISIBLE);
    }
    void applyMode(WebView v){
        if(v==null||dashboard==null||closed)return;
        String m=dashboard.mode();
        if(!m.matches("light|dark|system"))return;
        v.evaluateJavascript("if(typeof window.__pocketAppearance==='function')window.__pocketAppearance('"+m+"')",null);
    }
    void homeTheme(){
        if(dashboard==null)return;
        boolean night="dark".equals(dashboard.mode())||("system".equals(dashboard.mode())&&
            (getResources().getConfiguration().uiMode&48)==32);
        int color=night?0xff101622:PAPER;
        shell.setBackgroundColor(color);
        getWindow().setStatusBarColor(color);
        getWindow().setNavigationBarColor(color);
        getWindow().getDecorView().setSystemUiVisibility(night?0:View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR|View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
        topBar.setBackgroundColor(color);
        for(int i=0;i<topBar.getChildCount();i++)if(topBar.getChildAt(i) instanceof TextView)
            ((TextView)topBar.getChildAt(i)).setTextColor(night?0xffb0ceff:BLUE);
        applyMode(full);applyMode(tasks);
        for(InlineComputer peer:computers.values())peer.applyMode();
    }
    void homeTools(String op){
        if("manage".equals(op))startActivityForResult(new Intent(this,MachinesActivity.class),PICK_MACHINE);
        if("watch".equals(op))watch();
        if("about".equals(op))About.show(this);
        if("update".equals(op))checkOrStartApkUpdate();
    }
    void goToThread(WebView v,String local,String path){
        v.evaluateJavascript("typeof window.__pocketNavigate==='function'&&window.__pocketNavigate("+org.json.JSONObject.quote(path)+")",ok->{
            if(!closed&&!"true".equals(ok)&&selected!=null&&selected.pane==v.getParent())v.loadUrl(local+path);
        });
    }
    void homeOpen(Machine m,String path){
        if(m!=null&&Machine.indexOf(MachinesActivity.choices(this),m.origin)<0){toast("电脑列表已变化");return;}
        leaveHome();inEditor=true;
        if(m==null)hostPage(path);
        else{
            selectComputer(m.origin,MainActivity.SCHEDULES.equals(path),path);
        }
        updateBar();
    }
    private boolean fullPresented,tasksFromList;
    private TextView tasksButton;
    private boolean hostConnected,secureBeforePeer;
    private static final String HOST="随行主机";

    private Pipe pipe;
    private static final ExecutorService worker=Executors.newSingleThreadExecutor();
    private LinearLayout root;
    private String origin, pending;
    static final String START_CHAT="/?pocketStart=1", SCHEDULES="/settings/scheduled-tasks";
    // Only explicit, built-in destinations are queued. No prompts or credentials.
    private String pendingHostPage;
    private boolean busy, closed;
    private WebView web,desk,full,tasks;
    private ProgressBar progress;
    private int navigation,fullFloor;
    private String failedDesk,failedFull,failedTasks;
    private WebView retriedView;
    private String retriedUrl;
    private int retriedNavigation;
    private boolean resumed,probeAgain,resetRoute;
    private boolean reconnecting;
    private int missed;
    private long lastCrash;
    private final Runnable retryConnect=()->{
        if(!closed&&resumed&&selected==null&&!busy&&web==null&&reconnecting){
            if(Link.isPaired(this))connect(null,null,null,null);
            else{reconnecting=false;pairPage("电脑授权已结束，请重新扫码。");}
        }
    };
    private final Runnable repeatProbe=()->probe(web,true);
    private final Runnable warm=()->{
        if(!closed&&resumed&&selected==null&&desk!=null&&web==desk&&full==null&&Link.isPaired(this)&&desk.getUrl()!=null&&"/pocket/".equals(Uri.parse(desk.getUrl()).getPath())){
            full=createView();full.loadUrl(origin+"/rooms/");
        }
    };
    private TextView warning,updateBanner,home,brandTitle;
    private boolean pendingActivity,downloadingUpdate,pendingInstallPermission;
    private ConnectivityManager.NetworkCallback networks;
    private final SharedPreferences.OnSharedPreferenceChangeListener watchChange=(prefs,key)->{
        updateBar();
        if (web!=null&&!Link.isPaired(this))lostSession();
    };

    private final Runnable recheck=new Runnable(){
        @Override public void run(){
            if(closed||selected!=null||web==null)return;
            if(!Link.isPaired(MainActivity.this)){lostSession();return;}
            probe(web,false);root.postDelayed(this,20000);
        }
    };
    private void lostSession(){
        if(closed||web==null)return;
        forgetHostStorage();dropWeb();pending=null;pendingActivity=false;origin=null;
        WatchService.stopWatching(this);
        Link.forget(this);
        ApkProvider.updateFile(this).delete();
        getSystemService(NotificationManager.class).cancelAll();
        pairPage("电脑授权已结束，请重新扫码。");
    }
    @Override protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        getWindow().setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE);
        shell=column();
        shell.setBackgroundColor(PAPER);
        createBar();
        stage=new android.widget.FrameLayout(this);
        shell.addView(stage,new LinearLayout.LayoutParams(FILL,0,1));
        hostDraft=new InlineDraft(this,stage);
        root=column();
        stage.addView(root,FILL,FILL);
        root.setBackgroundColor(BG);
        getWindow().getDecorView().setSystemUiVisibility(
                View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
        if (Build.VERSION.SDK_INT>=30) {
            getWindow().setDecorFitsSystemWindows(false);
            shell.setOnApplyWindowInsetsListener((view,insets)->{
                Insets i=insets.getInsets(WindowInsets.Type.systemBars()|WindowInsets.Type.displayCutout()|WindowInsets.Type.ime());
                view.setPadding(i.left,i.top,i.right,i.bottom);
                return WindowInsets.CONSUMED;
            });
        }
        getWindow().setStatusBarColor(BG);
        getWindow().setNavigationBarColor(BG);
        setContentView(shell);
        if (Build.VERSION.SDK_INT>=33) getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT, this::back);
        Link.prefs(this).registerOnSharedPreferenceChangeListener(watchChange);
        watchNetworks();
        if (Link.isPaired(this)) {
            if(!consumeNotification(getIntent()))homeScreen();
            connect(null,null,null,null);
        } else {
            if(Link.prefs(this).contains("sealed")){
                Link.forget(this);
            }
            pairPage(null);
        }
        updateBar();
    }
    private void forgetHostStorage(){
        if(origin!=null)WebStorage.getInstance().deleteOrigin(origin);
        // Pipe.close() expires this listener's nonce. Independent peers share the cookie jar.
    }
    private void createBar(){
        LinearLayout bar=row();topBar=bar;
        bar.setPadding(dp(6),0,dp(4),0);
        bar.setBackgroundColor(PAPER);
        brandTitle=tap(HOST+" ▾",v->chooseMachine());
        brandTitle.setEllipsize(TextUtils.TruncateAt.END);
        brandTitle.setGravity(Gravity.START|Gravity.CENTER_VERTICAL);
        brandTitle.setPadding(dp(10),0,dp(4),0);
        brandTitle.setTextSize(16);
        brandTitle.addOnLayoutChangeListener((v,l,t,r,b,ol,ot,or,ob)->{
            if(r-l!=or-ol)updateBar();
        });
        bar.addView(brandTitle,new LinearLayout.LayoutParams(0,FILL,1));
        home=tap("历史",v->{
            if(dashboard!=null&&Link.isPaired(this)){homeScreen();return;}
            if(web!=null&&web==desk)returnToChat();else hostPage(null);
        });
        bar.addView(home,WRAP,FILL);
        tasksButton=tap("定时任务",v->{
            if(selected!=null)selected.show(!selected.scheduled());
            else if(web!=null&&web==tasks)returnFromTasks();
            else hostPage(SCHEDULES);
        });
        bar.addView(tasksButton,WRAP,FILL);
        TextView menu=tap("•••",this::more);
        menu.setContentDescription("更多");
        bar.addView(menu,dp(46),FILL);
        shell.addView(bar,FILL,dp(50));
        updateBar();
    }
    private String hostRoute(){
        if(!Link.isPaired(this))return "未配对";
        if(!hostConnected||pipe==null)return busy?"连接中":"未连接";
        if(selected!=null)return "已配对";
        return Link.isDirect(this,pipe.remote)?"直连":"中转";
    }
    private void updateBar(){
        if(closed||brandTitle==null)return;
        boolean host=selected==null;
        String name=host?HOST:selected.machine.name;
        String route=host?hostRoute():selected.route();
        float room=brandTitle.getWidth()-brandTitle.getPaddingLeft()-brandTitle.getPaddingRight()
                -brandTitle.getPaint().measureText(" ▾")-dp(2);
        CharSequence visible=room>0?TextUtils.ellipsize(name,brandTitle.getPaint(),room,TextUtils.TruncateAt.END):name;
        brandTitle.setText(visible+" ▾");
        brandTitle.setContentDescription(name+"，"+route+"，切换电脑");
        boolean paired=Link.isPaired(this);
        home.setVisibility(host&&paired?View.VISIBLE:View.GONE);
        home.setText(web!=null&&web==desk?(fullPresented?"回对话":"新对话"):"历史");
        tasksButton.setVisibility(dashboard==null&&(!host||paired)?View.VISIBLE:View.GONE);
        if(dashboard!=null&&paired){home.setText("返回列表");home.setVisibility(View.VISIBLE);}
        boolean schedule=host?web!=null&&web==tasks:selected.scheduled();
        tasksButton.setText(schedule?(host&&tasksFromList?"回列表":"回对话"):"定时任务");
    }
    private void chooseMachine(){
        if(isFinishing()||closed)return;
        android.widget.PopupMenu choices=new android.widget.PopupMenu(this,brandTitle);
        android.view.Menu menu=choices.getMenu();
        menu.add((selected==null?"✓  ":"")+HOST+"  ·  "+hostRoute()).setOnMenuItemClickListener(item->{
            if(dashboard!=null&&inEditor){
                if(selected!=null)dashboard.chooseForDraft(null,selected.scheduled());
                return true;
            }
            selectHost();
            if(web==null&&!busy&&Link.isPaired(this))connect(null,null,null,null);
            return true;
        });
        ArrayList<Machine> list=MachinesActivity.choices(this);
        for(Machine option:list){
            boolean active=selected!=null&&selected.machine.origin.equals(option.origin);
            String label=option.name;
            // Never route by a label: a local alias can collide with a directory suggestion.
            for(Machine other:list)if((other!=option&&other.name.equalsIgnoreCase(label))||HOST.equalsIgnoreCase(label)){
                label+=" ("+Uri.parse(option.origin).getHost()+")";break;
            }
            String state=active?selected.route():RemoteLink.paired(this,option)?"已配对":"待授权";
            menu.add((active?"✓  ":"")+label+"  ·  "+state).setOnMenuItemClickListener(item->{
                if(dashboard!=null&&inEditor){
                    if(!active)dashboard.chooseForDraft(option,selected==null?web==tasks:selected.scheduled());
                }else selectComputer(option.origin,null);
                return true;
            });
        }
        if(list.isEmpty())menu.add(Link.isPaired(this)?"暂无其他电脑":"配对后可同步电脑").setEnabled(false);
        choices.show();
    }
    private void more(View anchor){
        android.widget.PopupMenu popup=new android.widget.PopupMenu(this,anchor);
        android.view.Menu menu=popup.getMenu();
        InlineDraft draft=selected==null?hostDraft:selected.draft;
        if(draft.hasStored())menu.add("查看暂存文字").setOnMenuItemClickListener(i->{draft.review();return true;});
        if(selected!=null){
            menu.add("重新连接当前电脑").setOnMenuItemClickListener(i->{if(selected!=null)selected.retry();return true;});
            if(Link.isPaired(this))menu.add("主机历史").setOnMenuItemClickListener(i->{hostPage(null);return true;});
        }else if(web!=null){
            menu.add("重新检查线路").setOnMenuItemClickListener(i->{reconnect();return true;});
            menu.add("刷新当前页面").setOnMenuItemClickListener(i->{confirmRefresh();return true;});
        }
        menu.add("管理电脑").setOnMenuItemClickListener(i->{
            startActivityForResult(new Intent(this,MachinesActivity.class),PICK_MACHINE);
            return true;
        });
        menu.add("扫码配对").setOnMenuItemClickListener(i->{
            startActivityForResult(new Intent(this,ScannerActivity.class),81);
            return true;
        });
        if(Link.isPaired(this)){
            menu.add("主机任务提醒 · "+(watching()?"已开启":WatchService.wanted(this)?"已暂停":"已关闭"))
                    .setOnMenuItemClickListener(i->{watch();return true;});
            if(web!=null){
                Link.ApkUpdate upd=Link.availableUpdate(this);
                menu.add(upd==null?"检查随行更新":"立即更新随行（"+upd.versionName+"）")
                        .setOnMenuItemClickListener(i->{checkOrStartApkUpdate();return true;});
            }
            if(selected==null&&!busy)menu.add("清除主机配对…").setOnMenuItemClickListener(i->{confirmForget();return true;});
        }
        menu.add("关于天枢随行").setOnMenuItemClickListener(i->{About.show(this);return true;});
        popup.show();
    }
    private void confirmRefresh(){
        WebView target=web;
        new AlertDialog.Builder(this).setTitle("刷新当前页面？")
            .setMessage("未发送的内容可能丢失。已发出的操作不会自动重发，请先核对任务进度。")
            .setNegativeButton("取消",null).setPositiveButton("刷新",(d,i)->{
                if(selected==null&&target!=null&&web==target&&web.getUrl()!=null&&web.getUrl().startsWith(origin+"/")){
                    navigation++;
                    if(web==desk)failedDesk=null;else if(web==tasks)failedTasks=null;else failedFull=null;
                    web.reload();
                }
            }).show();
    }
    private void selectHost(){
        if(selected==null)return;
        selected.pause();
        selected.pane.setVisibility(View.GONE);
        selected=null;
        if(!secureBeforePeer)getWindow().clearFlags(WindowManager.LayoutParams.FLAG_SECURE);
        root.setVisibility(View.VISIBLE);
        if(web!=null&&resumed){
            web.onResume();web.requestFocus();
            if(web==full)hostDraft.resume();
            root.removeCallbacks(recheck);root.post(recheck);
            autoWatch();
        }
        updateBar();
    }
    private void hostPage(String path){
        selectHost();
        pending=null;pendingActivity=false;
        pendingHostPage=path;
        if(!Link.isPaired(this)){
            if(!busy)pairPage("请先扫描主机上的随行配对码。");
        }else if(web!=null)openHostPage();
        else if(!busy)connect(null,null,null,null);
    }
    private void returnFromTasks(){
        if(tasksFromList)openDesk();else returnToChat();
    }
    private void returnToChat(){
        if(fullPresented&&full!=null&&failedFull==null){
            navigation++;
            display(full);
        }else hostPage(START_CHAT);
    }
    private void selectComputer(String endpoint,Boolean schedule){selectComputer(endpoint,schedule,null);}
    private void selectComputer(String endpoint,Boolean schedule,String requested){
        ArrayList<Machine> available=MachinesActivity.choices(this);
        int pos=Machine.indexOf(available,endpoint);
        if(pos<0){toast("电脑列表已更新，请重新选择。");return;}
        Machine target=available.get(pos);
        InlineComputer next=computers.get(endpoint);
        if(next==null){
            next=new InlineComputer(this,target,stage,this::updateBar);
            computers.put(endpoint,next);
            stage.addView(next.pane,FILL,FILL);
        }
        next.rename(target);
        if(next!=selected){
            getSystemService(InputMethodManager.class).hideSoftInputFromWindow(shell.getWindowToken(),0);
            if(selected!=null){
                selected.pause();
                selected.pane.setVisibility(View.GONE);
            }else{
                secureBeforePeer=(getWindow().getAttributes().flags&WindowManager.LayoutParams.FLAG_SECURE)!=0;
                getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
                hostDraft.pause();
                if(web!=null)web.onPause();
                root.setVisibility(View.GONE);
                root.removeCallbacks(recheck);
                root.removeCallbacks(warm);
                root.removeCallbacks(repeatProbe);
                root.removeCallbacks(retryConnect);
            }
            selected=next;
            selected.pane.setVisibility(View.VISIBLE);
        }
        if(requested!=null)next.openPath(requested);else if(schedule!=null)next.show(schedule);
        if(resumed)next.resume();
        updateBar();
    }
    private boolean consumeNotification(Intent intent) {
        boolean recent=intent.getBooleanExtra("recentActivity",false);
        intent.removeExtra("recentActivity");
        String id=intent.getStringExtra("threadId");
        intent.removeExtra("threadId");
        String validId=id!=null && id.length()>0 && id.length()<=512 ? id : null;
        if (validId==null && !recent) return false;
        pendingHostPage=null;
        pending=validId;
        pendingActivity=recent && validId==null;
        return true;
    }
    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        if(!Link.isPaired(this)){pendingActivity=false;return;}
        if(!consumeNotification(intent))return;
        leaveHome();inEditor=true;
        selectHost();
        if (web!=null) openDesk();
        else if (!busy) connect(null,null,null,null);
    }

    private int dp(int n) { return Math.round(n*getResources().getDisplayMetrics().density); }
    private LinearLayout column() {
        LinearLayout v=new LinearLayout(this);
        v.setOrientation(LinearLayout.VERTICAL);
        return v;
    }
    private LinearLayout row() {
        LinearLayout v=new LinearLayout(this);
        v.setGravity(Gravity.CENTER_VERTICAL);
        return v;
    }
    private LinearLayout.LayoutParams grow() { return new LinearLayout.LayoutParams(0,WRAP,1); }
    private GradientDrawable box(int color,int radius,int stroke) {
        GradientDrawable d=new GradientDrawable();
        d.setCornerRadius(dp(radius));
        d.setColor(color);
        if(stroke!=0) d.setStroke(dp(1),stroke);
        return d;
    }
    private TextView label(String value,int sp,int color,boolean bold) {
        TextView t=new TextView(this);
        t.setText(value);
        t.setTextSize(sp);
        t.setTextColor(color);
        t.setIncludeFontPadding(false);
        if (bold) t.setTypeface(Typeface.DEFAULT,Typeface.BOLD);
        t.setLineSpacing(dp(3),1);
        return t;
    }
    private TextView tap(String title,View.OnClickListener click) {
        TextView t=label(title,14,BLUE,true);
        t.setGravity(Gravity.CENTER);
        t.setMinHeight(dp(44));
        t.setMinWidth(dp(42));
        t.setSingleLine(true);
        t.setFocusable(true);
        t.setPadding(dp(6),0,dp(6),0);
        t.setOnClickListener(click);
        t.setAccessibilityDelegate(new View.AccessibilityDelegate(){
            @Override public void onInitializeAccessibilityNodeInfo(View v,android.view.accessibility.AccessibilityNodeInfo info) {
                super.onInitializeAccessibilityNodeInfo(v,info);
                info.setClassName("android.widget.Button");
            }
        });
        t.setBackgroundResource(android.R.drawable.list_selector_background);
        return t;
    }
    private TextView mainButton(String text,View.OnClickListener click) {
        TextView t=tap(text,click);
        t.setTextColor(PAPER);
        t.setTextSize(16);
        t.setMinHeight(dp(52));
        t.setBackground(box(BLUE,15,0));
        return t;
    }
    private void add(LinearLayout parent, View child,int top) {
        LinearLayout.LayoutParams lp=new LinearLayout.LayoutParams(FILL,WRAP);
        lp.topMargin=dp(top);
        parent.addView(child,lp);
    }
    private LinearLayout page(String title,String sub) {
        root.removeAllViews();
        ScrollView scroll=new ScrollView(this);
        scroll.setFillViewport(true);
        LinearLayout page=column();
        page.setGravity(Gravity.CENTER);
        page.setPadding(dp(20),dp(30),dp(20),dp(30));
        page.setFocusableInTouchMode(true);
        page.requestFocus();
        LinearLayout inner=column();
        int width=Math.min(getResources().getDisplayMetrics().widthPixels-dp(40),dp(470));
        page.addView(inner,Math.max(dp(225),width),WRAP);
        scroll.addView(page,FILL,WRAP);
        root.addView(scroll,FILL,FILL);
        LinearLayout brand=row();
        ImageView icon=new ImageView(this);
        icon.setImageResource(R.drawable.ic_launcher);
        brand.addView(icon,dp(54),dp(54));
        LinearLayout name=column();
        name.setPadding(dp(13),0,0,0);
        add(name,label("天枢随行",23,INK,true),0);
        add(name,label("移动工作台",13,MUTED,false),3);
        brand.addView(name,grow());
        brand.addView(tap("关于",v->About.show(this)));
        add(inner,brand,0);
        updateBar();
        add(inner,label(title,25,INK,true),26);
        add(inner,label(sub,14,MUTED,false),9);
        return inner;
    }
    private String issue(Exception ex, String fallback) {
        String msg=ex.getMessage();
        if (msg==null || msg.length()>145) return fallback;
        // Link's localized messages only. Never echo server responses, credentials or URLs.
        if ((ex.getClass()==Exception.class || ex.getClass()==java.io.IOException.class)
                && msg.replace("HTTPS","").matches("[一-龥。，（）、 ]+")) return msg;
        return fallback;
    }
    private void pairPage(String error) {
        leaveHome();inEditor=false;
        pendingHostPage=null;
        reconnecting=false;root.removeCallbacks(retryConnect);
        LinearLayout page=page("连接随行工作台","首次配对时，请将手机和电脑连到同一局域网。");
        LinearLayout guide=column();
        guide.setPadding(dp(18),dp(17),dp(18),dp(17));
        guide.setBackground(box(PAPER,19,RULE));
        add(page,guide,21);
        add(guide,label("01    打开电脑天枢的「手机连接」",16,INK,true),0);
        add(guide,label("选择配对二维码，下载安装用的二维码不能用于配对。",14,MUTED,false),7);
        add(guide,label("02    扫码进入工作台",16,INK,true),20);
        add(guide,label("首页会合并已授权电脑的对话。新建时可选电脑和项目，也可以直接开始临时会话。",14,MUTED,false),7);
        if(error!=null)add(page,label(error,14,0xffa82e39,false),14);
        add(page,mainButton("扫描电脑二维码",v->startActivityForResult(new Intent(this,ScannerActivity.class),81)),22);
        add(page,label("只扫描自己电脑的配对码。配对后可查看项目、发起任务和审批。所有对话及协作室默认提醒，首次使用请允许通知。",13,MUTED,false),13);
    }
    @Override protected void onActivityResult(int request,int result,Intent data) {
        super.onActivityResult(request,result,data);
        if(request==PICK_MACHINE&&result!=MachinesActivity.PAIR_HOST){
            if(result==MachinesActivity.DESK&&dashboard!=null){homeScreen();return;}
            if(result==MachinesActivity.PEER||result==MachinesActivity.PEER_SCHEDULES||result==MachinesActivity.NEW_CHAT||result==MachinesActivity.SCHEDULES){leaveHome();inEditor=true;}
            if(result==MachinesActivity.PEER||result==MachinesActivity.PEER_SCHEDULES){
                if(data!=null)selectComputer(data.getStringExtra("origin"),result==MachinesActivity.PEER_SCHEDULES);
            }else if(result==MachinesActivity.NEW_CHAT){selectHost();returnToChat();}
            else if(result==MachinesActivity.SCHEDULES)hostPage(SCHEDULES);
            else if(result==MachinesActivity.DESK)hostPage(null);
            return;
        }
        if(request!=PICK_MACHINE&&(request!=81||result!=RESULT_OK))return;
        if(data==null)return;
        try{
            String qr=ScannerActivity.takeQr(data);
            if(qr==null||qr.length()>4000||!qr.startsWith("ts1:"))throw new Exception();
            if(RemoteActivity.accepts(qr)){
                RemoteActivity.pair(this,qr);
                return;
            }
            if(busy||Link.isPaired(this)){
                toast("随行主机已连接或正在连接，未更换配对。");
                return;
            }
            org.json.JSONObject obj=new org.json.JSONObject(qr.substring(4));
            if(!Machine.canPairHost(obj.getString("direct")))throw new Exception();
            long remain=obj.getLong("until")-System.currentTimeMillis();
            if(remain<=0||remain>20*60*1000){pairPage("二维码已过期，请在电脑上刷新后再扫。");return;}
            String host=obj.getString("direct");
            selectHost();
            pendingHostPage=null;
            connect(host,obj.getString("relay"),obj.getString("code"),obj.getString("cert"));
        }catch(Exception | StackOverflowError error){
            if(busy||Link.isPaired(this))toast("二维码无效，未更换配对。");
            else pairPage("二维码无效，请扫描电脑上天枢随行生成的新二维码。");
        }
    }
    private void connect(String host,String relay,String code,String cert) {
        if (closed||busy) return;
        busy=true;
        root.removeCallbacks(retryConnect);
        if(code!=null)reconnecting=false;
        getSystemService(InputMethodManager.class).hideSoftInputFromWindow(root.getWindowToken(),0);
        dropWeb();
        if(!reconnecting){
            LinearLayout wait=page(code==null?"正在连接电脑":"正在安全配对","优先尝试直连，暂不可用时自动切换线路。");
            add(wait,new ProgressBar(this),24);
        }
        worker.execute(()->{
            try {
                if (code!=null) Link.pair(getApplicationContext(),host,relay,code,cert);
                String url=Link.connect(getApplicationContext());
                Pipe next=new Pipe(getApplicationContext(),url,()->runOnUiThread(()->probe(web,false)));
                runOnUiThread(()->{
                    if(closed||isFinishing()||!Link.isPaired(this)){
                        next.close();busy=false;
                        if(!closed&&!isFinishing())pairPage("电脑授权已结束，请重新扫码。");
                        return;
                    }
                    busy=false;
                    reconnecting=false;
                    hostConnected=true;
                    pipe=next;
                    origin=pipe.local;
                    pipe.start();
                    if(code!=null&&!inEditor)homeScreen();
                    showWeb();
                });
            } catch(Exception ex) {
                runOnUiThread(()->{
                    if(closed||isFinishing())return;
                    busy=false;
                    if (!Link.isPaired(this)) {
                        pending=null;
                        if (code!=null) pairPage(issue(ex,"配对失败。请确认手机和电脑已连到同一局域网，再扫描电脑上的二维码。"));
                        else pairPage("电脑授权已失效，请重新扫码。");
                        return;
                    }
                    reconnecting=true;
                    if(resumed&&selected==null)root.postDelayed(retryConnect,9000);
                    LinearLayout p=page("正在尝试恢复连接",issue(ex,"请确认电脑没有休眠，且天枢随行正在运行。若配对已失效，请重新扫码。"));
                    add(p,mainButton("立即重试",v->connect(null,null,null,null)),24);
                    add(p,tap("清除本机配对",v->confirmForget()),8);
                });
            }
        });
    }
    private void confirmForget() {
        new AlertDialog.Builder(this).setTitle("清除本机配对？")
            .setMessage("这会停止主机提醒并清除手机上的主机授权。其他电脑的独立配对保留。电脑上的任务会继续。\n\n如需重新扫码，请先在电脑「手机连接」中选择「解除手机授权」。仅清除本机配对不会撤销电脑端授权。")
            .setNegativeButton("取消",null).setPositiveButton("清除本机配对",(dialog,id)->{

                reconnecting=false;root.removeCallbacks(retryConnect);
                WatchService.stopWatching(this);
                getSystemService(NotificationManager.class).cancelAll();
                forgetHostStorage();
                dropWeb();
                Link.forget(this);
                ApkProvider.updateFile(this).delete();
                pending=null;pendingActivity=false;
                origin=null;
                pairPage(null);
            }).show();
    }
    private void reconnect() {
        if(web==null)return;
        warn("正在检查直连和中转，请稍候…");
        resetRoute=true;
        Link.networkChanged();
        probe(web,true);
    }
    private void disposeView(WebView view){
        if(view==null)return;
        root.removeView(view);
        view.stopLoading();
        view.destroy();
    }
    private void dropWeb() {
        root.removeCallbacks(recheck);
        root.removeCallbacks(warm);
        root.removeCallbacks(repeatProbe);
        navigation++;
        if(pipe!=null){pipe.close();pipe=null;}
        web=null;
        hostConnected=false;
        updateBar();
        warning=updateBanner=null;
        downloadingUpdate=false;
        pendingInstallPermission=false;
        hostDraft.leave();
        fullPresented=false;
        disposeView(desk);disposeView(full);disposeView(tasks);
        desk=null;full=null;tasks=null;
        failedDesk=failedFull=failedTasks=null;
        retriedView=null;retriedUrl=null;
    }
    private boolean atDesk(String url){
        return url!=null&&url.startsWith(origin+"/pocket/")&&"/pocket/".equals(Uri.parse(url).getPath());
    }
    private void display(WebView target){
        if(target!=full)hostDraft.pause();
        if(web!=target&&web!=null){web.onPause();web.setVisibility(View.GONE);}
        web=target;
        updateBar();
        target.setVisibility(View.VISIBLE);
        progress.setProgress(target.getProgress());
        progress.setVisibility(target.getProgress()<100?View.VISIBLE:View.INVISIBLE);
        if(resumed&&selected==null){
            target.onResume();target.requestFocus();
            if(target==full)hostDraft.resume();
        }
    }
    private void openHostPage(){
        String path=pendingHostPage;
        pendingHostPage=null;
        if(path==null){openDesk();return;}
        if(SCHEDULES.equals(path)){
            navigation++;
            if(web==null||web!=tasks)tasksFromList=web==null||web==desk;
            if(tasks==null)tasks=createView();
            display(tasks);
            if(tasks.getUrl()==null||failedTasks!=null){
                failedTasks=null;
                tasks.loadUrl(origin+SCHEDULES);
            }
            return;
        }
        if(web==null)display(desk);
        openFull(path);
    }
    private void openDesk() {
        pendingHostPage=null;
        if(desk==null)return;
        int key=++navigation;
        String id=pending;
        boolean recent=pendingActivity&&id==null;
        pending=null;pendingActivity=false;
        display(desk);
        String url=origin+"/pocket/"+(recent?"?activity=recent":id==null?"":"?threadId="+Uri.encode(id));
        String current=desk.getUrl();
        if(!atDesk(current)||failedDesk!=null){
            failedDesk=null;
            desk.loadUrl(url);
            return;
        }
        String value=id==null?"null":org.json.JSONObject.quote(id);
        desk.evaluateJavascript("typeof window.__pocketResume==='function'&&window.__pocketResume("+value+","+recent+")",ok->{
            if(key==navigation&&web==desk&&desk!=null&&(id!=null||recent)&&!"true".equals(ok))desk.loadUrl(url);
        });
    }
    private void openFull(String path) {
        if(web==null||!path.startsWith("/")||path.startsWith("//")||path.indexOf('\\')>=0)return;
        root.removeCallbacks(warm);
        int key=++navigation;
        fullPresented=true;
        if(path.startsWith(START_CHAT)){
            boolean reuse=full!=null&&failedFull==null;
            if(full==null)full=createView();
            failedFull=null;
            display(full);
            fullFloor=Math.max(0,full.copyBackForwardList().getCurrentIndex()+(reuse?0:1));
            hostDraft.prepareFor(path);
            hostDraft.bind(full,origin,reuse);
            if(selected!=null||!resumed)hostDraft.pause();
            return;
        }
        hostDraft.leave();
        if(full==null||failedFull!=null||path.contains("?")){
            if(full==null)full=createView();
            failedFull=null;
            display(full);
            fullFloor=Math.max(0,full.copyBackForwardList().getCurrentIndex()+1);
            full.loadUrl(origin+path);
            return;
        }
        // A quick Back while the router is starting must not reopen the previous session.
        fullFloor=Math.max(0,full.copyBackForwardList().getCurrentIndex());
        display(full);
        // Booting the desktop shell can take several seconds on mobile. Wait for the
        // router to mount instead of starting another shell or losing the selection.
        navigate(path,key,android.os.SystemClock.elapsedRealtime()+12000);
    }
    private void navigate(String path,int key,long deadline){
        if(key!=navigation||full==null||web!=full||closed)return;
        String arg=org.json.JSONObject.quote(path);
        int before=full.copyBackForwardList().getCurrentIndex();
        full.evaluateJavascript("typeof window.__pocketNavigate==='function'&&window.__pocketNavigate("+arg+")",ok->{
            if(key!=navigation||full==null||web!=full||closed)return;
            if("true".equals(ok)){
                fullFloor=Math.max(0,before);
            }else if(failedFull==null&&android.os.SystemClock.elapsedRealtime()<deadline){
                root.postDelayed(()->navigate(path,key,deadline),160);
            }else{
                failedFull=null;fullFloor=Math.max(0,before+1);
                full.loadUrl(origin+path);
            }
        });
    }
    private void showWeb() {
        root.removeAllViews();
        updateBar();
        warning=tap("",v->reconnect());
        warning.setSingleLine(false);
        warning.setTextSize(13);
        warning.setTextColor(0xff8a4d04);
        warning.setBackgroundColor(0xfffff3df);
        warning.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        warning.setVisibility(View.GONE);
        root.addView(warning,FILL,WRAP);
        updateBanner=tap("",v->startApkUpdate());
        updateBanner.setSingleLine(false);
        updateBanner.setTextSize(13);
        updateBanner.setTextColor(GREEN);
        updateBanner.setBackgroundColor(0xffe6f4ef);
        updateBanner.setPadding(dp(12),dp(8),dp(12),dp(8));
        updateBanner.setVisibility(View.GONE);
        root.addView(updateBanner,FILL,WRAP);
        refreshUpdateBanner();
        progress=new ProgressBar(this,null,android.R.attr.progressBarStyleHorizontal);
        root.addView(progress,FILL,dp(2));
        desk=createView();
        if(selected==null)root.postDelayed(recheck,20000);
        openHostPage();
        autoWatch();
    }
    private WebView createView(){
        WebView web=new WebView(this);
        web.setVisibility(View.GONE);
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
        s.setGeolocationEnabled(false);
        s.setDomStorageEnabled(true);
        s.setJavaScriptEnabled(true);
        s.setCacheMode(WebSettings.LOAD_DEFAULT);
        CookieManager.getInstance().setAcceptThirdPartyCookies(web,false);
        web.setDownloadListener((url,agent,disposition,mime,len)->toast("请在工作台的“查看成果”中打开预览。"));
        web.setWebChromeClient(new WebChromeClient(){
            @Override public boolean onShowFileChooser(WebView view,android.webkit.ValueCallback<Uri[]> callback,FileChooserParams params){
                if(view==MainActivity.this.web)toast("随行暂不支持从手机添加附件，请在电脑端添加。");
                callback.onReceiveValue(null);
                return true;
            }
            @Override public void onProgressChanged(WebView v,int value) {
                if(v!=MainActivity.this.web)return;
                progress.setProgress(value);
                progress.setVisibility(value<100?View.VISIBLE:View.INVISIBLE);
            }
        });
        web.setWebViewClient(new LocalClient(origin));
        return web;
    }
    private final class LocalClient extends WebViewClient {
        private final String trusted;
        LocalClient(String url){trusted=url;}
        private boolean allowed(Uri u) {
            return "http".equals(u.getScheme()) && u.getUserInfo()==null &&
                   trusted.equalsIgnoreCase("http://"+u.getEncodedAuthority());
        }
        private boolean localData(Uri u) {
            return "data".equals(u.getScheme()) || "blob".equals(u.getScheme())
                    || "about:srcdoc".equals(u.toString()) || "about:blank".equals(u.toString());
        }
        @Override public boolean shouldOverrideUrlLoading(WebView w,WebResourceRequest req) {
            Uri u=req.getUrl();
            if(!req.isForMainFrame()&&localData(u)) return false;
            if(!allowed(u)) {
                if(req.isForMainFrame()) toast("已拦截外部链接。");
                return true;
            }
            if("/pocket/about".equals(u.getPath())){
                if(w==desk&&w==web&&req.isForMainFrame()&&req.hasGesture()&&"GET".equals(req.getMethod())&&atDesk(w.getUrl()))
                    About.show(MainActivity.this);
                return true;
            }
            if("/pocket/route".equals(u.getPath())){
                if(req.isForMainFrame())probe(web,false);
                return true;
            }
            if("/pocket/reconnect".equals(u.getPath())) {
                if(req.isForMainFrame())probe(web,true);
                return true;
            }
            if(req.isForMainFrame()&&"GET".equals(req.getMethod())){
                if(w==desk&&!u.getEncodedPath().startsWith("/pocket/")){
                    if(web==desk&&u.toString().startsWith(trusted+"/")){
                        String path=u.toString().substring(trusted.length());
                        openFull("/".equals(path)?START_CHAT:path);
                    }
                    return true;
                }
                if(w==full&&"/pocket/".equals(u.getPath())){
                    if(web==full)openDesk();
                    return true;
                }
            }
            return false;
        }
        @Override public void onPageStarted(WebView w,String url,android.graphics.Bitmap icon) {
            if(w==retriedView&&!java.util.Objects.equals(url,retriedUrl))retriedView=null;
            if(w==desk&&!java.util.Objects.equals(url,failedDesk))failedDesk=null;
            if(w==full&&!java.util.Objects.equals(url,failedFull))failedFull=null;
            if(w==tasks&&!java.util.Objects.equals(url,failedTasks))failedTasks=null;
        }
        @Override public void onPageFinished(WebView w,String url) {
            if(url!=null&&url.startsWith(trusted+"/"))applyMode(w);
            if(w!=desk&&w!=full&&w!=tasks)return;
            if(w==desk&&atDesk(url)&&atDesk(w.getUrl()))
                w.evaluateJavascript("window.__pocketCanShowAbout=true",null);
            if(selected==null&&w==desk&&failedDesk==null&&url!=null&&url.startsWith(trusted+"/pocket/")&&full==null){
                root.removeCallbacks(warm);root.postDelayed(warm,1200);
            }
        }
        @Override public boolean onRenderProcessGone(WebView gone,android.webkit.RenderProcessGoneDetail detail) {
            boolean active=web==gone;
            if(gone==desk)desk=null;
            if(gone==full){hostDraft.leave();full=null;fullPresented=false;}
            if(gone==tasks)tasks=null;
            if(active)web=null;
            root.removeView(gone);gone.destroy();
            if(active&&!closed){
                long now=android.os.SystemClock.elapsedRealtime();
                if(lastCrash!=0&&now-lastCrash<15000){
                    dropWeb();
                    LinearLayout p=page("页面暂不可用","请稍后重试，或检查手机系统的网页组件是否有更新。");
                    add(p,mainButton("重新打开",v->connect(null,null,null,null)),20);
                }else{
                    lastCrash=now;
                    root.post(()->{if(!closed&&pipe!=null&&web==null){if(desk==null)desk=createView();openDesk();}});
                }
            }else if(!closed&&desk==null&&pipe!=null&&web!=null)desk=createView();
            return true;
        }
        @Override public WebResourceResponse shouldInterceptRequest(WebView w,WebResourceRequest req) {
            if(allowed(req.getUrl()) || (!req.isForMainFrame()&&localData(req.getUrl())))return null;
            return new WebResourceResponse("text/plain","utf-8",403,"Blocked",null,new ByteArrayInputStream(new byte[0]));
        }
        @Override public void onReceivedError(WebView w, WebResourceRequest req, WebResourceError e) {
            if(!req.isForMainFrame()||!"GET".equals(req.getMethod())||!allowed(req.getUrl()))return;
            failedRead(w,req,"页面连接中断，正在自动恢复",false);
        }
        private void failedRead(WebView w,WebResourceRequest req,String message,boolean force){
            // Only a failed top-level GET is eligible. Never replay a form or a background request.
            if(!"GET".equals(req.getMethod()))return;
            String url=req.getUrl().toString();
            if(w==retriedView&&navigation==retriedNavigation&&url.equals(retriedUrl)){
                if(w==web)toast("页面暂时无法打开，请稍后刷新。");
                return;
            }
            if(w==desk)failedDesk=url;
            if(w==full){failedFull=url;hostDraft.problem(message);}
            if(w==tasks)failedTasks=url;
            if(w==web){warn(message);probe(w,force);}
        }
        @Override public void onReceivedHttpError(WebView w, WebResourceRequest req, WebResourceResponse res) {
            if(!req.isForMainFrame()||!allowed(req.getUrl()))return;
            int code=res.getStatusCode();
            if(code==401)failedRead(w,req,"正在恢复连接",true);
            else if(code==403&&w==web){
                if(w==full)hostDraft.problem("当前内容无访问权限。");
                toast("当前内容无访问权限");
            }
            else if(code>=500)failedRead(w,req,"电脑暂时不可用，正在重试",false);
        }
        @Override public void onFormResubmission(WebView view,android.os.Message cancel,android.os.Message resend) {
            cancel.sendToTarget();
        }
    }
    private boolean choosing;
    private long lastProbe;
    private void probe(WebView view,boolean force){
        if (selected!=null||view==null||view!=web||busy||closed||!resumed||!Link.isPaired(this))return;
        if(choosing){probeAgain|=force;return;}
        long now=android.os.SystemClock.elapsedRealtime();
        if(!force&&lastProbe>0&&now-lastProbe<3000){
            root.removeCallbacks(repeatProbe);
            root.postDelayed(repeatProbe,3100-(now-lastProbe));
            return;
        }
        choosing=true;
        lastProbe=now;
        root.removeCallbacks(repeatProbe);
        Pipe checking=pipe;
        long beforeAccess=Link.accessVersion();
        worker.execute(()->{
            String result=null;
            String issue=null;
            try{result=Link.connect(getApplicationContext());}catch(Exception problem){issue=problem.getMessage();}
            final String reason=issue!=null && (issue.startsWith("直连")||issue.startsWith("已连到随行"))?issue:"连接中断，正在重试";
            final String chosen=result;
            final boolean accessChanged=Link.accessVersion()!=beforeAccess;
            runOnUiThread(()->{
                choosing=false;
                if(closed||web==null||busy||checking!=pipe||selected!=null)return;
                if(!Link.isPaired(this)){lostSession();return;}
                if(probeAgain){probeAgain=false;probe(web,true);return;}
                hostConnected=chosen!=null;
                updateBar();
                if(chosen==null){
                    warn(reason+" · 点此重试");
                    missed=Math.min(missed+1,3);
                    if(resumed)root.postDelayed(repeatProbe,2000L<<missed);
                    return;
                }
                boolean changed=!chosen.equalsIgnoreCase(pipe.remote);
                pipe.reroute(chosen,resetRoute||missed>0);
                resetRoute=false;missed=0;
                boolean direct=Link.isDirect(this,chosen);
                updateBar();
                if(changed&&resumed)toast(direct?"已改用直连":"已切换至中转");
                warning.setVisibility(View.GONE);
                refreshUpdateBanner();
                String failed=web==desk?failedDesk:web==tasks?failedTasks:failedFull;
                if(web==desk)failedDesk=null;else if(web==tasks)failedTasks=null;else failedFull=null;
                if(failed!=null&&failed.equals(web.getUrl())){
                    retriedView=web;retriedUrl=failed;retriedNavigation=navigation;
                    web.reload();
                }else if((changed||accessChanged)&&web==desk){
                    desk.evaluateJavascript("typeof window.__pocketResume==='function'&&window.__pocketResume(null)",null);
                }
            });
        });
    }
    private void watchNetworks() {
        ConnectivityManager manager=getSystemService(ConnectivityManager.class);
        networks=new ConnectivityManager.NetworkCallback(){
            private Network current;
            private boolean first=true;
            @Override public void onAvailable(Network next) {
                if(!first&&!next.equals(current)){
                    Link.networkChanged();
                    runOnUiThread(()->{
                        if(closed)return;
                        resetRoute=true;
                        for(InlineComputer peer:computers.values())peer.networkChanged(true);
                        if(selected!=null)return;
                        if(web!=null){warn("网络已恢复，正在检查线路");probe(web,true);}
                        else if(reconnecting){root.removeCallbacks(retryConnect);root.post(retryConnect);}
                    });
                }
                current=next;first=false;
            }
            @Override public void onLost(Network network) {
                if(network.equals(current)){
                    current=null;
                    runOnUiThread(()->{
                        if(closed)return;
                        hostConnected=false;
                        for(InlineComputer peer:computers.values())peer.networkChanged(false);
                        updateBar();
                        warn("网络连接中断，恢复后将自动重连");
                    });
                }
            }
        };
        try {manager.registerDefaultNetworkCallback(networks);}
        catch(RuntimeException e) { networks=null; }
    }
    private void warn(String text) {
        if (warning==null || closed) return;
        warning.setText(text);
        warning.setVisibility(View.VISIBLE);
    }
    private void toast(String text) { Toast.makeText(this,text,Toast.LENGTH_SHORT).show(); }
    private void refreshUpdateBanner() {
        if (updateBanner==null || closed) return;
        if (downloadingUpdate) {
            updateBanner.setVisibility(View.VISIBLE);
            return;
        }
        Link.ApkUpdate upd=Link.availableUpdate(this);
        if (upd!=null) {
            updateBanner.setText("发现随行新版 "+upd.versionName+" · 点此立即更新");
            updateBanner.setVisibility(View.VISIBLE);
        } else {
            updateBanner.setVisibility(View.GONE);
        }
    }
    private void checkOrStartApkUpdate() {
        if (downloadingUpdate || closed) return;
        if (Link.availableUpdate(this)!=null) {
            startApkUpdate();
            return;
        }
        toast("正在检查随行更新…");
        worker.execute(()->{
            try {
                Link.connect(getApplicationContext());
                runOnUiThread(()->{
                    if (closed || isFinishing()) return;
                    refreshUpdateBanner();
                    if (Link.availableUpdate(this)!=null) startApkUpdate();
                    else toast("当前已是最新版本");
                });
            } catch (Exception ex) {
                runOnUiThread(()->{
                    if (!closed && !isFinishing()) toast(issue(ex,"检查更新失败，请确认电脑已连接。"));
                });
            }
        });
    }
    private void startApkUpdate() {
        if (downloadingUpdate || closed || !Link.isPaired(this)) return;
        Link.ApkUpdate upd=Link.availableUpdate(this);
        if (upd==null) {
            refreshUpdateBanner();
            toast("当前已是最新版本");
            return;
        }
        downloadingUpdate=true;
        if (updateBanner!=null) {
            updateBanner.setText("正在下载随行 "+upd.versionName+"（0%）…");
            updateBanner.setVisibility(View.VISIBLE);
        }
        final String preferred=pipe!=null ? pipe.remote : null;
        worker.execute(()->{
            try {
                Link.downloadApk(getApplicationContext(), upd, preferred, pct->runOnUiThread(()->{
                    if (!closed && downloadingUpdate && updateBanner!=null) {
                        updateBanner.setText("正在下载随行 "+upd.versionName+"（"+pct+"%）…");
                    }
                }));
                runOnUiThread(()->{
                    downloadingUpdate=false;
                    if (closed || isFinishing()) return;
                    refreshUpdateBanner();
                    launchApkInstaller();
                });
            } catch (Exception ex) {
                runOnUiThread(()->{
                    downloadingUpdate=false;
                    if (closed || isFinishing()) return;
                    refreshUpdateBanner();
                    if (!Link.isPaired(this)) {
                        lostSession();
                        return;
                    }
                    toast(issue(ex,"下载更新失败，请稍后重试。"));
                });
            }
        });
    }
    private void launchApkInstaller() {
        File apk=ApkProvider.updateFile(this);
        if (!apk.isFile()) {
            toast("更新安装包不存在，请重新下载。");
            return;
        }
        if (!getPackageManager().canRequestPackageInstalls()) {
            pendingInstallPermission=true;
            new AlertDialog.Builder(this).setTitle("允许安装应用更新")
                .setMessage("请在系统设置中开启「天枢随行」的安装未知应用权限，返回后将自动继续安装。")
                .setNegativeButton("取消",(d,i)->pendingInstallPermission=false)
                .setPositiveButton("前往设置",(d,i)->{
                    try {
                        startActivity(new Intent(
                            Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                            Uri.parse("package:"+getPackageName())
                        ));
                    } catch (RuntimeException unavailable) {
                        pendingInstallPermission=false;
                        toast("请从系统设置中允许天枢随行安装应用。");
                    }
                }).show();
            return;
        }
        pendingInstallPermission=false;
        Intent intent=new Intent(Intent.ACTION_VIEW);
        intent.setDataAndType(ApkProvider.UPDATE_URI,"application/vnd.android.package-archive");
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            startActivity(intent);
        } catch (RuntimeException unavailable) {
            toast("无法打开系统安装器，请检查系统设置。");
        }
    }
    private boolean permissionPending;
    private boolean notificationsAvailable(){
        NotificationManager nm=getSystemService(NotificationManager.class);
        NotificationChannel channel=nm.getNotificationChannel("pocket-alerts");
        return nm.areNotificationsEnabled() && (channel==null||channel.getImportance()!=NotificationManager.IMPORTANCE_NONE);
    }
    private boolean watching() {return WatchService.isActive()&&notificationsAvailable();}
    private void watch() {
        boolean on=watching();
        boolean wanted=WatchService.wanted(this);
        String status=on?"已开启全局提醒。":!wanted?"已关闭全局提醒。":
                notificationsAvailable()?"监看已暂停，可尝试恢复。":"系统通知未开启，提醒已暂停。";
        AlertDialog.Builder dialog=new AlertDialog.Builder(this).setTitle("所有对话和协作室的提醒")
            .setMessage(status+"\n\n任务完成、失败、等你回复或审批时，手机会提醒你。通知隐藏项目名称和消息正文。\n\n电脑需保持唤醒并开启手机连接。系统省电限制或后台运行时限可能暂停提醒。")
            .setNegativeButton("取消",null);
        if(!on)dialog.setPositiveButton(wanted?"恢复提醒":"开启全局提醒",(d,i)->{
            WatchService.setWanted(this,true);
            startWatch(true);
        });
        if(wanted||on)dialog.setNeutralButton("关闭全局提醒",(d,i)->{
            WatchService.setWanted(this,false);
        });
        dialog.show();
    }
    private void autoWatch(){
        if(selected!=null||!resumed||closed||!Link.isPaired(this)||!WatchService.wanted(this))return;
        startWatch(false);
    }
    private void startWatch(boolean manual) {
        if(!resumed||!Link.isPaired(this)||isFinishing()||permissionPending||watching())return;
        SharedPreferences prefs=Link.prefs(this);
        if(Build.VERSION.SDK_INT>=33&&checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)!=PackageManager.PERMISSION_GRANTED
                &&(!prefs.getBoolean("askedNotifications",false)||(manual&&shouldShowRequestPermissionRationale(Manifest.permission.POST_NOTIFICATIONS)))){
            permissionPending=true;
            prefs.edit().putBoolean("askedNotifications",true).apply();
            requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS},ASK_ALERTS);
            return;
        }
        if(!notificationsAvailable()){
            if(!manual)return;
            new AlertDialog.Builder(this).setTitle("需要允许通知")
                .setMessage("请在系统设置中允许天枢随行发送任务提醒，返回后会自动开始监看。")
                .setNegativeButton("取消",null).setPositiveButton("通知设置",(d,i)->{
                    try {startActivity(new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE,getPackageName()));}
                    catch(RuntimeException unavailable){toast("请从系统设置打开应用通知。");}
                }).show();
            return;
        }
        try {startForegroundService(new Intent(this,WatchService.class));}
        catch(RuntimeException e) {toast("暂时无法启动全局提醒，请检查后台运行权限。");}
    }
    @Override public void onRequestPermissionsResult(int code,String[] permissions,int[] grants) {
        super.onRequestPermissionsResult(code,permissions,grants);
        if(code==ASK_ALERTS) {
            permissionPending=false;
            if(grants.length>0&&grants[0]==PackageManager.PERMISSION_GRANTED)autoWatch();
            else toast("全局提醒暂未开启，可在更多中再次设置。");
        }
    }
    // An in-app control must never send the user to the launcher, even during a transition.
    private void navigateUp(){
        if(web==null)return;
        if(web==full){
            navigation++; // cancel any pending warm navigation
            if(failedFull==null&&full.canGoBack()&&full.copyBackForwardList().getCurrentIndex()>fullFloor)
                full.goBack();
            else openDesk();
            return;
        }
        String url=desk.getUrl();
        if(url==null||atDesk(url))return;
        // A preview may replace itself with the list. Skip duplicate list entries on the way home.
        boolean list="/pocket/artifacts".equals(Uri.parse(url).getPath());
        android.webkit.WebBackForwardList history=desk.copyBackForwardList();
        for(int i=history.getCurrentIndex()-1;i>=0;i--){
            String previous=history.getItemAtIndex(i).getUrl();
            if(atDesk(previous)||(!list&&previous!=null&&previous.startsWith(origin+"/pocket/artifacts?"))){
                navigation++;failedDesk=null;
                desk.goBackOrForward(i-history.getCurrentIndex());
                return;
            }
        }
        openDesk();
    }
    private void back() {
        if(dashboard!=null&&dashboard.visible()){dashboard.back();return;}
        if(inEditor&&Link.isPaired(this)){homeScreen();return;}
        if(selected!=null){
            if(!selected.back())moveTaskToBack(true);
            return;
        }
        if(web!=null&&web==tasks){returnFromTasks();return;}
        if(web!=null&&web==full&&hostDraft.visible()){openDesk();return;}
        if(web==null){moveTaskToBack(true);return;}
        if(web==full||!atDesk(web.getUrl())){navigateUp();return;}
        int key=navigation;
        WebView target=web;
        target.evaluateJavascript("typeof window.__pocketBack==='function' && window.__pocketBack()",handled->{
            if("false".equals(handled)&&key==navigation&&resumed&&selected==null&&web==target&&atDesk(target.getUrl()))
                moveTaskToBack(true);
        });
    }
    @Override public void onBackPressed(){back();}
    @Override protected void onResume() {
        super.onResume();
        resumed=true;
        updateBar();
        if(dashboard!=null&&dashboard.visible()&&Link.isPaired(this)){dashboard.show();homeTheme();return;}
        if(selected!=null){
            for(Machine current:MachinesActivity.choices(this))selected.rename(current);
            selected.resume();
            updateBar();
        }else if(web!=null){
            if(!Link.isPaired(this))lostSession();
            else{
                web.onResume();root.removeCallbacks(recheck);root.post(recheck);
                if(web==full)hostDraft.resume();
                if(full==null&&web==desk&&desk.getProgress()==100)root.postDelayed(warm,1200);
            }
        }else if(reconnecting)root.post(retryConnect);
        autoWatch();
        refreshUpdateBanner();
        if (pendingInstallPermission && getPackageManager().canRequestPackageInstalls()) {
            pendingInstallPermission=false;
            root.post(this::launchApkInstaller);
        }
    }
    @Override protected void onPause() {
        resumed=false;
        if(dashboard!=null)dashboard.suspend();
        root.removeCallbacks(recheck);
        root.removeCallbacks(retryConnect);
        root.removeCallbacks(repeatProbe);
        root.removeCallbacks(warm);
        hostDraft.pause();
        if(selected!=null)selected.pause();
        else if(web!=null)web.onPause();
        super.onPause();
    }
    @Override protected void onDestroy() {
        closed=true;
        if(dashboard!=null){stage.removeView(dashboard.view);dashboard.close();}
        Link.prefs(this).unregisterOnSharedPreferenceChangeListener(watchChange);
        if(networks!=null) {
            try{getSystemService(ConnectivityManager.class).unregisterNetworkCallback(networks);}
            catch(RuntimeException ignored){}
        }
        for(InlineComputer peer:computers.values())peer.close();
        computers.clear();
        hostDraft.close();
        dropWeb();
        super.onDestroy();
    }
}
