package cn.tianshu.pocket;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Insets;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.RippleDrawable;
import android.content.res.ColorStateList;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.text.InputFilter;
import android.text.InputType;
import android.text.TextUtils;
import android.view.Gravity;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowManager;
import android.view.accessibility.AccessibilityNodeInfo;
import android.view.inputmethod.EditorInfo;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** Pick a computer explicitly. Native pairing, reminders and browser sessions stay separate. */
public final class MachinesActivity extends Activity {
    static final int DESK=RESULT_FIRST_USER, NEW_CHAT=RESULT_FIRST_USER+1,
            SCHEDULES=RESULT_FIRST_USER+2, PAIR_HOST=RESULT_FIRST_USER+3,
            PEER=RESULT_FIRST_USER+4, PEER_SCHEDULES=RESULT_FIRST_USER+5;
    private static final int FILL=-1, WRAP=-2, REQUEST_SCAN=83;
    private static final int INK=0xff172640, DIM=0xff52657e, BLUE=0xff204ea3, GREEN=0xff006854,
            AMBER=0xff895218, BG=0xfff2f5fa, PAPER=0xffffffff, LINE=0xffdbe4ef, TINT=0xffe6eeff;
    private static final String STORE="pocket-web-machines", LIST="origins-v1";
    private final Handler main=new Handler(Looper.getMainLooper());
    private final ArrayList<TextView> badges=new ArrayList<>();
    private SharedPreferences storage;
    private ArrayList<Machine> items;
    private LinearLayout cards, suggestions;
    private TextView nativeHint, nativeOpen, syncHint, refresh;
    private LinearLayout nativeActions;
    private final SharedPreferences.OnSharedPreferenceChangeListener changed=(prefs,key)->{
        if(LIST.equals(key))main.post(()->{if(this.active&&!isFinishing()&&!isDestroyed())reload();});
    };
    private ExecutorService checks;
    private final ExecutorService directoryWorker=Executors.newSingleThreadExecutor();
    private boolean active, syncing, probing;
    private String syncState;
    private int generation;
    private Machine.Scan pending;
    private AlertDialog prompt;
    private final Runnable repeat=()->probeAll();
    private final Runnable forgetScan=()->{
        if(pending!=null){
            clearScan();
            if(prompt!=null)prompt.dismiss();
            toast("配对链接已从内存清除，请重新扫码。");
        }
    };

    // The host may authorize a computer while the picker is open. Keep an existing
    // local alias and store only the shortcut, never a ticket or a paired session.
    static synchronized void remember(Context context,Machine machine){
        if(machine==null||!RemoteActivity.supports(machine))return;
        SharedPreferences prefs=context.getSharedPreferences(STORE,MODE_PRIVATE);
        ArrayList<Machine> saved=Machine.decode(prefs.getString(LIST,""));
        if(saved.size()>=Machine.LIMIT||Machine.indexOf(saved,machine.origin)>=0)return;
        String label=machine.name;
        for(int suffix=1;;suffix++){
            boolean conflict=false;
            for(Machine known:saved)if(known.name.equalsIgnoreCase(label)){conflict=true;break;}
            if(!conflict)break;
            label="电脑 "+suffix;
        }
        Machine entry=Machine.parse(label,machine.origin);
        if(entry==null)return;
        saved.add(entry);
        prefs.edit().putString(LIST,Machine.encode(saved)).apply();
    }

    // One local alias per endpoint, followed by any additional trusted directory entries.
    static ArrayList<Machine> choices(Context context){
        String data=context.getSharedPreferences(STORE,MODE_PRIVATE).getString(LIST,"");
        ArrayList<Machine> list=new ArrayList<>();
        for(Machine row:Machine.decode(data)){
            Machine saved=Machine.savedRoot(row.name,row.origin);
            if(saved!=null&&saved.pocketOrigin()!=null&&Machine.indexOf(list,saved.origin)<0)list.add(saved);
        }
        for(Machine peer:Machine.suggestions(Link.directory(context),list)){
            if(peer.pocketOrigin()!=null)list.add(peer);
        }
        return list;
    }

    private void reload(){
        items=Machine.decode(storage.getString(LIST,""));
        render();
    }

    @Override protected void onCreate(Bundle state){
        super.onCreate(state);
        storage=getSharedPreferences(STORE,MODE_PRIVATE);
        storage.registerOnSharedPreferenceChangeListener(changed);
        items=Machine.decode(storage.getString(LIST,""));
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        getWindow().setStatusBarColor(BG);
        getWindow().setNavigationBarColor(BG);
        getWindow().getDecorView().setSystemUiVisibility(
                View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR|View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
        ScrollView scroll=new ScrollView(this);
        scroll.setBackgroundColor(BG);
        scroll.setFillViewport(true);
        LinearLayout frame=column();
        frame.setGravity(Gravity.CENTER_HORIZONTAL);
        if(Build.VERSION.SDK_INT>=30){
            getWindow().setDecorFitsSystemWindows(false);
            scroll.setOnApplyWindowInsetsListener((v,insets)->{
                Insets safe=insets.getInsets(WindowInsets.Type.systemBars()|WindowInsets.Type.displayCutout());
                v.setPadding(safe.left,safe.top,safe.right,safe.bottom);
                return WindowInsets.CONSUMED;
            });
        }
        LinearLayout body=column();
        body.setPadding(dp(18),dp(14),dp(18),dp(32));
        int width=getResources().getDisplayMetrics().widthPixels;
        frame.addView(body,width>dp(600)?dp(580):FILL,WRAP);
        scroll.addView(frame,FILL,WRAP);
        setContentView(scroll);

        LinearLayout head=row();
        TextView title=text("管理电脑",25,INK,true);
        if(Build.VERSION.SDK_INT>=28)title.setAccessibilityHeading(true);
        head.addView(title,flex());
        refresh=button("刷新",BLUE,TINT,v->{syncDirectory();probeAll();});
        refresh.setContentDescription("同步主机电脑列表，检查已保存电脑的连接");
        head.addView(refresh,WRAP,WRAP);
        add(body,head,4);
        add(body,text("直连可独立使用。经主机连接时，请保持主机在线。",14,DIM,false),3);

        LinearLayout nativeCard=panel();
        LinearLayout nativeTitle=row();
        nativeTitle.addView(text("随行主机",18,INK,true),flex());
        nativeOpen=button("工作台",BLUE,PAPER,v->{
            if(Link.isPaired(this)){setResult(DESK);finish();}else scan(false);
        });
        nativeTitle.addView(nativeOpen,WRAP,WRAP);
        add(nativeCard,nativeTitle,0);
        nativeHint=text("",13,DIM,false);
        add(nativeCard,nativeHint,1);
        nativeActions=actions("随行主机",scheduled->{setResult(scheduled?SCHEDULES:NEW_CHAT);finish();});
        add(nativeCard,nativeActions,12);
        add(body,nativeCard,13);

        cards=column();
        add(body,cards,0);
        suggestions=column();
        add(body,suggestions,0);
        syncHint=text("",13,DIM,false);
        syncHint.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        add(body,syncHint,15);
        LinearLayout controls=row();
        controls.addView(button("扫码配对",BLUE,TINT,v->scan(false)),flex());
        controls.addView(new View(this),dp(10),1);
        controls.addView(button("更多",BLUE,TINT,v->more()),flex());
        add(body,controls,12);
        add(body,text("可直连已授权的电脑，或经主机连接。任务留在所选电脑上，后台提醒来自随行主机。",13,DIM,false),13);
        render();
    }

    private interface Choose { void select(boolean scheduled); }
    private LinearLayout actions(String label,Choose choose){
        LinearLayout links=row();
        TextView chat=button("新对话",PAPER,BLUE,v->choose.select(false));
        chat.setContentDescription(label+" · 新对话");
        TextView schedule=button("定时任务",BLUE,TINT,v->choose.select(true));
        schedule.setContentDescription(label+" · 定时任务");
        links.addView(chat,flex());
        links.addView(new View(this),dp(9),1);
        links.addView(schedule,flex());
        return links;
    }

    private void renderDirectory(){
        boolean paired=Link.isPaired(this);
        nativeOpen.setText(paired?"工作台":"配对主机");
        nativeActions.setVisibility(paired?View.VISIBLE:View.GONE);
        nativeHint.setText(paired?"已配对 · 对话与提醒":"扫描主机随行码，同步你的电脑。");
        suggestions.removeAllViews();
        ArrayList<Machine> found=Machine.suggestions(Link.directory(this),items);
        for(Machine machine:found)add(suggestions,machineCard(machine,-1),12);
        String hint=!paired?"可随时配对主机，已保存的电脑仍可独立连接。"
                :syncing?"正在同步电脑…"
                :syncState==null?"显示上次同步的电脑。":syncState;
        syncHint.setText(hint);
        refreshState();
    }

    private void syncDirectory(){
        if(!active||syncing)return;
        if(!Link.isPaired(this)){syncState=null;renderDirectory();return;}
        long revision=Link.revision();
        syncing=true;
        renderDirectory();
        // Join the normal pinned resume check. Never interrupt one shared with the workspace.
        directoryWorker.execute(()->{
            String status;
            try{
                boolean accepted=Link.syncMachines(getApplicationContext());
                status=accepted?"已从随行主机同步。":"主机未提供新列表，仍可使用本机记录。";
            }catch(Exception unavailable){status="主机暂不可达，仍可使用本机记录。";}
            String result=status;
            main.post(()->{
                syncing=false;
                if(isFinishing()||isDestroyed())return;
                syncState=revision==Link.revision()?result:null;
                if(active)reload();
            });
        });
    }

    private LinearLayout machineCard(Machine machine,int index){
        boolean saved=index>=0;
        boolean supported=RemoteActivity.supports(machine);
        boolean paired=supported&&RemoteActivity.paired(this,machine);
        LinearLayout card=panel();
        LinearLayout top=row();
        TextView name=text(machine.name,18,INK,true);
        name.setMaxLines(2);
        name.setEllipsize(TextUtils.TruncateAt.END);
        top.addView(name,flex());
        TextView options=button("更多",BLUE,PAPER,v->more(machine,index));
        options.setContentDescription(machine.name+" · 更多");
        top.addView(options,WRAP,WRAP);
        add(card,top,0);
        LinearLayout line=row();
        TextView badge=text(saved?"检查中…":supported&&!paired?"待授权":"已同步",12,DIM,true);
        badge.setPadding(dp(7),dp(3),dp(7),dp(3));
        badge.setBackground(box(BG,9,0));
        if(saved)badges.add(badge);
        line.addView(badge);
        String endpoint=machine.pocketOrigin();
        String address=endpoint==null?machine.origin:endpoint.substring("https://".length());
        TextView info=text(address,13,DIM,false);
        info.setPadding(dp(7),0,0,0);
        info.setTextDirection(View.TEXT_DIRECTION_LTR);
        line.addView(info,flex());
        add(card,line,1);
        if(supported){
            if(!paired)add(card,text(Link.isPaired(this)
                    ?"打开时尝试自动授权。"
                    :"可通过主机同步授权，也可使用这台电脑的随行码。",13,DIM,false),5);
            add(card,actions(machine.name,scheduled->{
                if(!saved&&Machine.indexOf(Machine.suggestions(Link.directory(this),items),machine.origin)<0){
                    reload();toast("电脑列表已更新，请重新选择。");return;
                }
                setResult(scheduled?PEER_SCHEDULES:PEER,new Intent().putExtra("origin",machine.origin));
                finish();
            }),12);
        }else{
            add(card,text("旧网页地址。请从「更多」核对地址或使用网页入口。",13,AMBER,false),6);
        }
        return card;
    }

    private void render(){
        cards.removeAllViews();
        badges.clear();
        for(int i=0;i<items.size();i++)add(cards,machineCard(items.get(i),i),12);
        renderDirectory();
        if(active)probeAll();
    }

    private void more(){
        show(new AlertDialog.Builder(this).setTitle("添加电脑")
                .setItems(new String[]{"手动添加私网电脑","旧版网页配对（浏览器）"},(dialog,index)->{
                    if(index==0)edit(-1,null);
                    else scan(true);
                }).setNegativeButton("取消",null).create());
    }

    private void more(Machine machine,int index){
        String[] actions={index<0?"保存到手机":"编辑电脑","用浏览器打开网页","用浏览器打开定时任务"};
        show(new AlertDialog.Builder(this).setTitle(machine.name)
                .setItems(actions,(dialog,choice)->{
                    if(choice==0)edit(index,index<0?Machine.scan(machine.origin):null);
                    else openWeb(machine,choice==2,null);
                }).setNegativeButton("取消",null).create());
    }

    private void refreshState(){
        boolean busy=probing||syncing;
        refresh.setEnabled(!busy);
        refresh.setAlpha(busy?.65f:1f);
        refresh.setVisibility(items.isEmpty()&&!Link.isPaired(this)?View.GONE:View.VISIBLE);
    }

    private void probeAll(){
        if(!active)return;
        main.removeCallbacks(repeat);
        final int version=++generation;
        probing=!items.isEmpty();
        refreshState();
        if(!probing)return;
        int[] outstanding={items.size()};
        for(int i=0;i<items.size();i++){
            Machine machine=items.get(i);
            TextView badge=badges.get(i);
            badge.setText("检查中…");
            badge.setTextColor(DIM);
            badge.setBackground(box(BG,10,0));
            checks.execute(()->{
                if(Thread.currentThread().isInterrupted())return;
                String label;
                boolean connected;
                if(RemoteActivity.supports(machine)){
                    try{
                        label=RemoteLink.checkSavedRoute(getApplicationContext(),machine);
                        connected=true;
                    }catch(Exception error){
                        label=RemoteLink.failureLabel(error);
                        connected=false;
                    }
                }else{
                    // Web-only shortcuts have no app credentials or relay route.
                    connected=machine.portResponds();
                    if(!connected){
                        try{Thread.sleep(550);}
                        catch(InterruptedException stopped){Thread.currentThread().interrupt();return;}
                        connected=machine.portResponds();
                    }
                    label=connected?"网页端口可达":"网页端口未连通";
                }
                if(Thread.currentThread().isInterrupted())return;
                final String result=label;
                final boolean ok=connected;
                main.post(()->{
                    if(!active||version!=generation)return;
                    badge.setText((ok?"●  ":"○  ")+result);
                    badge.setTextColor(ok?GREEN:AMBER);
                    badge.setBackground(box(ok?0xffdef4ed:0xffffefd9,10,0));
                    if(--outstanding[0]==0){
                        probing=false;
                        refreshState();
                        main.postDelayed(repeat,30000);
                    }
                });
            });
        }
    }

    private void scan(boolean web){
        startActivityForResult(new Intent(this,ScannerActivity.class)
                .putExtra(ScannerActivity.WEB_ONLY,web),REQUEST_SCAN);
    }

    @Override protected void onActivityResult(int request,int result,Intent data){
        super.onActivityResult(request,result,data);
        if(request!=REQUEST_SCAN||result!=RESULT_OK||data==null)return;
        int web=data.getIntExtra(ScannerActivity.WEB_SCAN,0);
        if(web!=0){receive(web);return;}
        String qr=ScannerActivity.takeQr(data);
        if(qr==null){toast("扫码结果已失效，请重新扫描。");return;}
        if(RemoteActivity.accepts(qr)){
            RemoteActivity.pair(this,qr);
            return;
        }
        if(Link.isPaired(this)){
            toast("主机已配对。可在顶部切换电脑，或扫描其他电脑的随行码。");
            return;
        }
        setResult(PAIR_HOST,ScannerActivity.qrResult(qr));finish();
    }

    private void receive(int receipt){
        clearScan();
        Machine.Scan scan=ScannerActivity.take(receipt);
        if(scan==null){toast("扫码结果已失效，请重扫。");return;}
        int index=Machine.indexOf(items,scan.target.origin);
        if(index<0&&items.size()>=Machine.LIMIT){
            scan.discard();
            toast("已达到保存上限，请先整理电脑列表。");
            return;
        }
        if(scan.pairs()){
            pending=scan;
            main.postDelayed(forgetScan,90000);
        }
        edit(index,scan);
    }

    private void clearScan(){
        main.removeCallbacks(forgetScan);
        if(pending!=null)pending.discard();
        pending=null;
    }

    private void edit(int index,Machine.Scan scan){
        if(index<0&&items.size()>=Machine.LIMIT){
            toast("最多可保存 "+Machine.LIMIT+" 台电脑。");
            return;
        }
        boolean pairing=scan!=null&&scan.pairs();
        Machine old=index<0?null:items.get(index);
        LinearLayout form=column();
        form.setPadding(dp(22),dp(8),dp(22),0);
        add(form,text("电脑名称",14,DIM,true),8);
        EditText name=input("例如  AI 工作站",26);
        String initial=old==null?(scan==null?"":"电脑 "+(items.size()+1)):old.name;
        if(old==null&&scan!=null&&!pairing){
            for(Machine suggestion:Machine.suggestions(Link.directory(this),items)){
                if(suggestion.origin.equals(scan.target.origin))initial=suggestion.name;
            }
        }
        name.setText(initial);
        name.setSelectAllOnFocus(true);
        add(form,name,2);
        add(form,text("私网网址",14,DIM,true),10);
        EditText address=input("https://私网 IP:43774",64);
        address.setText(scan!=null?scan.target.origin:old==null?"":old.origin);
        address.setTextDirection(View.TEXT_DIRECTION_LTR);
        if(scan==null){
            // A typed address is only ever a root. A QR fragment never enters a text field.
            add(form,address,2);
            add(form,text("填写 EasyTier 私网地址，随行端口 43774。可沿用已保存的 43773 地址。配对链接请扫码。",13,DIM,false),6);
        }else{
            TextView target=text(scan.target.origin,16,INK,true);
            target.setTextDirection(View.TEXT_DIRECTION_LTR);
            add(form,target,6);
            add(form,text(pairing?"请核对电脑和端口。下一步确认浏览器，随行仅保存名称和根地址。":"请核对私网地址。这里只保存电脑快捷入口。",13,DIM,false),9);
        }
        if(old!=null&&scan==null)add(form,button("从列表移除",0xff993912,BG,v->remove(index)),16);
        TextView error=text("",13,0xffa3351c,false);
        error.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        add(form,error,8);
        ScrollView scroll=new ScrollView(this);
        scroll.addView(form,FILL,WRAP);
        AlertDialog dialog=new AlertDialog.Builder(this)
                .setTitle(pairing?"确认网页电脑":old!=null?"编辑电脑":"添加电脑")
                .setView(scroll)
                .setNegativeButton("取消",(d,which)->clearScan())
                .setPositiveButton(pairing?"下一步":"保存",null).create();
        dialog.setOnCancelListener(d->clearScan());
        show(dialog);
        dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(v->{
            String label=name.getText().toString().trim();
            Machine value=scan==null?Machine.savedRoot(label,address.getText().toString().trim())
                    :Machine.parse(label,scan.target.origin);
            if(value==null){
                error.setText("请输入电脑名称和有效的私网根地址，名称可用中英文、数字、空格及常用括号。");
                return;
            }
            int other=Machine.indexOf(items,value.origin);
            if(other>=0&&other!=index){error.setText("这台电脑已在列表中，请编辑已有条目。");return;}
            for(int i=0;i<items.size();i++){
                if(i!=index&&items.get(i).name.equalsIgnoreCase(label)){
                    error.setText("已有同名电脑，请换一个名称。");return;
                }
            }
            if(pairing){
                dialog.dismiss();
                openWeb(value,false,scan);
            }else{
                save(index,value);
                dialog.dismiss();
            }
        });
    }

    private void save(int index,Machine machine){
        synchronized(MachinesActivity.class){
            ArrayList<Machine> saved=Machine.decode(storage.getString(LIST,""));
            if(index<0){
                if(saved.size()>=Machine.LIMIT||Machine.indexOf(saved,machine.origin)>=0){
                    toast("电脑列表已更新，请重新选择。");return;
                }
                saved.add(machine);
            }else{
                if(index>=saved.size()||!saved.get(index).origin.equals(items.get(index).origin)){
                    toast("电脑列表已更新，请重新选择。");return;
                }
                saved.set(index,machine);
            }
            storage.edit().putString(LIST,Machine.encode(saved)).apply();
        }
        reload();
    }

    private void remove(int index){
        if(prompt!=null)prompt.dismiss();
        AlertDialog confirm=new AlertDialog.Builder(this)
                .setTitle("移除「"+items.get(index).name+"」？")
                .setMessage("仅移除快捷入口。已同步的电脑仍可能显示。现有任务和配对保留，撤销授权请在对应电脑上操作。")
                .setNegativeButton("取消",null)
                .setPositiveButton("移除",(d,which)->{
                    synchronized(MachinesActivity.class){
                        ArrayList<Machine> saved=Machine.decode(storage.getString(LIST,""));
                        int at=Machine.indexOf(saved,items.get(index).origin);
                        if(at>=0)saved.remove(at);
                        storage.edit().putString(LIST,Machine.encode(saved)).apply();
                    }
                    reload();
                }).create();
        show(confirm);
    }

    private void openWeb(Machine machine,boolean scheduled,Machine.Scan scan){
        List<BrowserTarget> choices;
        try{choices=BrowserTarget.available(getPackageManager(),machine.encrypted);}
        catch(RuntimeException error){choices=new ArrayList<>();}
        if(choices.isEmpty()){
            clearScan();
            toast("未找到可用浏览器，请在系统设置中指定默认浏览器。");
            return;
        }
        if(choices.size()==1){ready(choices.get(0),machine,scheduled,scan);return;}
        List<BrowserTarget> browsers=choices;
        String[] labels=new String[browsers.size()];
        for(int i=0;i<labels.length;i++){
            BrowserTarget browser=browsers.get(i);
            labels[i]=browser.label+"\n"+browser.component.getPackageName();
        }
        AlertDialog choose=new AlertDialog.Builder(this).setTitle("选择常用浏览器")
                .setItems(labels,(d,i)->ready(browsers.get(i),machine,scheduled,scan))
                .setNegativeButton("取消",(d,i)->clearScan()).create();
        choose.setOnCancelListener(d->clearScan());
        show(choose);
    }

    private void ready(BrowserTarget browser,Machine machine,boolean scheduled,Machine.Scan scan){
        if(scan==null){
            launch(browser,scheduled?machine.scheduled():machine.conversation());
            return;
        }
        if(scan!=pending||!scan.pairs()||!machine.origin.equals(scan.target.origin)){
            clearScan();toast("请重新扫码。");return;
        }
        String message=machine.name+"\n"+machine.origin+"\n\n"+browser.label+"\n"+browser.component.getPackageName()
                +"\n\n一次性配对链接将交给上述浏览器。请确认是自己的电脑和信任的浏览器。"
                +(machine.encrypted?"":"\n\n此地址使用 HTTP，请先确认已连接可信私网。");
        AlertDialog confirm=new AlertDialog.Builder(this).setTitle("在浏览器配对？")
                .setMessage(message).setNegativeButton("取消",(d,i)->clearScan())
                .setPositiveButton("保存并配对",(d,i)->{
                    if(pending!=scan||!scan.pairs()){toast("请重新扫码。");return;}
                    String link=scan.consume();
                    clearScan();
                    if(link==null)return;
                    save(Machine.indexOf(items,machine.origin),machine);
                    launch(browser,link);
                }).create();
        confirm.setOnCancelListener(d->clearScan());
        show(confirm);
    }

    private void launch(BrowserTarget browser,String url){
        try{startActivity(browser.open(url));}
        catch(RuntimeException unavailable){toast("浏览器打开失败，请确认默认浏览器后重试。");}
    }

    private void show(AlertDialog dialog){
        prompt=dialog;
        if(dialog.getWindow()!=null)dialog.getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        dialog.show();
    }

    @Override protected void onResume(){
        super.onResume();
        active=true;
        checks=Executors.newFixedThreadPool(3);
        reload();
        syncDirectory();
    }

    @Override protected void onPause(){
        active=false;probing=false;generation++;
        main.removeCallbacks(repeat);
        if(checks!=null)checks.shutdownNow();
        super.onPause();
    }
    @Override protected void onStop(){
        if(pending!=null){
            clearScan();
            if(prompt!=null)prompt.dismiss();
        }
        super.onStop();
    }
    @Override protected void onDestroy(){
        storage.unregisterOnSharedPreferenceChangeListener(changed);
        directoryWorker.shutdown();
        clearScan();
        if(prompt!=null)prompt.dismiss();
        main.removeCallbacksAndMessages(null);
        super.onDestroy();
    }

    private int dp(int n){return Math.round(getResources().getDisplayMetrics().density*n);}
    private LinearLayout column(){
        LinearLayout v=new LinearLayout(this);v.setOrientation(LinearLayout.VERTICAL);return v;
    }
    private LinearLayout row(){
        LinearLayout v=new LinearLayout(this);v.setGravity(Gravity.CENTER_VERTICAL);return v;
    }
    private LinearLayout panel(){
        LinearLayout card=column();
        card.setPadding(dp(16),dp(12),dp(16),dp(16));
        card.setBackground(box(PAPER,19,LINE));
        return card;
    }
    private LinearLayout.LayoutParams flex(){return new LinearLayout.LayoutParams(0,WRAP,1);}
    private void add(LinearLayout box,View child,int margin){
        LinearLayout.LayoutParams p=new LinearLayout.LayoutParams(FILL,WRAP);
        p.topMargin=dp(margin);
        box.addView(child,p);
    }
    private GradientDrawable box(int color,int radius,int stroke){
        GradientDrawable d=new GradientDrawable();
        d.setCornerRadius(dp(radius));
        d.setColor(color);
        if(stroke!=0)d.setStroke(Math.max(1,dp(1)),stroke);
        return d;
    }
    private TextView text(String label,int size,int color,boolean bold){
        TextView t=new TextView(this);
        t.setText(label);t.setTextSize(size);t.setTextColor(color);
        t.setLineSpacing(dp(2),1);
        if(bold)t.setTypeface(Typeface.DEFAULT,Typeface.BOLD);
        return t;
    }
    private void clickable(View v,View.OnClickListener onTap){
        v.setFocusable(true);v.setOnClickListener(onTap);
        v.setAccessibilityDelegate(new View.AccessibilityDelegate(){
            @Override public void onInitializeAccessibilityNodeInfo(View view,AccessibilityNodeInfo info){
                super.onInitializeAccessibilityNodeInfo(view,info);
                info.setClassName("android.widget.Button");
            }
        });
    }
    private TextView button(String title,int ink,int fill,View.OnClickListener click){
        TextView t=text(title,15,ink,true);
        t.setGravity(Gravity.CENTER);
        t.setMinHeight(dp(48));
        t.setMinWidth(dp(48));
        t.setPadding(dp(9),dp(8),dp(9),dp(8));
        t.setBackground(new RippleDrawable(ColorStateList.valueOf(0x292864c0),box(fill,13,0),null));
        clickable(t,click);
        return t;
    }
    private EditText input(String hint,int limit){
        EditText field=new EditText(this);
        field.setTextSize(16);
        field.setTextColor(INK);
        field.setHint(hint);
        field.setHintTextColor(DIM);
        field.setSingleLine(true);
        field.setMinHeight(dp(48));
        field.setSaveEnabled(false);
        field.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS);
        field.setInputType(InputType.TYPE_CLASS_TEXT|InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS);
        field.setImeOptions(EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING);
        field.setFilters(new InputFilter[]{new InputFilter.LengthFilter(limit)});
        return field;
    }
    private void toast(String value){Toast.makeText(this,value,Toast.LENGTH_LONG).show();}
}
