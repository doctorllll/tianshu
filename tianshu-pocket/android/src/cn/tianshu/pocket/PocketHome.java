package cn.tianshu.pocket;
import android.content.*;
import android.net.Uri;
import android.view.View;
import android.webkit.*;
import org.json.*;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.*;
import java.util.concurrent.*;

/** Signed local dashboard. Never navigate this WebView or expose ports to a machine's documents. */
final class PocketHome {
    private static final String LOCAL="https://pocket.invalid";
    private final MainActivity activity;
    private final SharedPreferences prefs;
    final WebView view;
    private WebMessagePort port;
    private final ExecutorService queue=Executors.newFixedThreadPool(4);
    private final Map<String,Integer> keys=new HashMap<>();
    private final Map<Integer,Entry> entries=new LinkedHashMap<>();
    private int seq;
    private long identity=-1;
    private boolean dead,front,ready;
    private final Runnable tick=this::refresh;
    private static final class Entry {
        final int key;final Machine device;
        boolean working;
        long checkedAt;
        long epoch;
        boolean fresh(){
            return snapshot!=null && epoch==Link.networkEpoch() &&
                    android.os.SystemClock.elapsedRealtime()-checkedAt<45_000;
        }
        String env="",route="连接中";
        JSONObject snapshot;
        Entry(int n,Machine m){key=n;device=m;}
    }
    PocketHome(MainActivity a)throws IOException{
        activity=a;
        prefs=a.getSharedPreferences("pocket-home-v1",0);
        view=new WebView(a);
        // Keep the local list and map on a single surface when changing tabs.
        view.setLayerType(View.LAYER_TYPE_SOFTWARE,null);
        view.setSaveEnabled(false);
        view.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS);
        WebSettings s=view.getSettings();
        s.setAllowFileAccess(false);s.setAllowContentAccess(false);
        s.setBlockNetworkLoads(true);s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(false);s.setSupportMultipleWindows(true);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        view.setWebViewClient(new WebViewClient(){
            @Override public boolean shouldOverrideUrlLoading(WebView v,WebResourceRequest r){return true;}
            @Override public WebResourceResponse shouldInterceptRequest(WebView v,WebResourceRequest r){
                return new WebResourceResponse("text/plain","UTF-8",new ByteArrayInputStream(new byte[0]));
            }
            @Override public void onPageFinished(WebView v,String url){
                if(dead||port!=null||!(LOCAL+"/").equals(url))return;
                WebMessagePort[] channel=v.createWebMessageChannel();
                port=channel[0];
                port.setWebMessageCallback(new WebMessagePort.WebMessageCallback(){
                    @Override public void onMessage(WebMessagePort sender,WebMessage msg){
                        if(dead||sender!=port||msg.getData()==null||msg.getData().length()>4096)return;
                        try{action(new JSONObject(msg.getData()));}catch(Exception stale){activity.toastHome("列表有变化，请刷新后重试。");}
                    }
                });
                view.postWebMessage(new WebMessage("init",new WebMessagePort[]{channel[1]}),Uri.parse(LOCAL));
            }
        });
        byte[] data;
        try(InputStream input=a.getAssets().open("home.html");ByteArrayOutputStream out=new ByteArrayOutputStream()){
            byte[] chunk=new byte[8192];int n;
            while((n=input.read(chunk))!=-1)out.write(chunk,0,n);
            data=out.toByteArray();
        }
        view.loadDataWithBaseURL(LOCAL+"/",new String(data,StandardCharsets.UTF_8),"text/html","UTF-8",null);
    }
    String mode(){return prefs.getString("mode","system");}
    void chooseForDraft(Machine m,boolean tasks){
        for(Entry e:entries.values()){
            if(m==null?e.device!=null:e.device==null||!e.device.origin.equals(m.origin))continue;
            if(e.snapshot!=null&&identity==Link.revision()){
                activity.homeOpen(e.device,tasks?MainActivity.SCHEDULES:MainActivity.START_CHAT+"&pocketEnv="+Uri.encode(e.env)+"&pocketKind=temp");
                return;
            }
        }
        activity.toastHome("这台电脑尚未连接，请在列表中刷新后再选。");
    }
    void show(){
        front=true;view.setVisibility(View.VISIBLE);view.bringToFront();view.onResume();view.requestFocus();refresh();
    }
    void suspend(){front=false;view.removeCallbacks(tick);view.onPause();}
    void hide(){suspend();view.setVisibility(View.GONE);}
    boolean visible(){return view.getVisibility()==View.VISIBLE;}
    void back(){view.evaluateJavascript("window.pocketBack&&window.pocketBack()",x->{if(front&&!"true".equals(x))activity.moveTaskToBack(true);});}
    void close(){dead=true;suspend();if(port!=null)port.close();queue.shutdownNow();view.destroy();}
    void refresh(){
        view.removeCallbacks(tick);
        if(dead||!front||!Link.isPaired(activity))return;
        if(identity!=Link.revision()){
            identity=Link.revision();entries.clear();keys.clear();entries.put(0,new Entry(0,null));
        }
        Set<Integer> current=new HashSet<>();current.add(0);
        for(Machine m:MachinesActivity.choices(activity)){
            if(m.pocketOrigin()==null)continue;
            int key=keys.computeIfAbsent(m.origin,k->++seq);
            current.add(key);
            entries.putIfAbsent(key,new Entry(key,m));
        }
        entries.keySet().retainAll(current);
        for(Entry e:entries.values())if(!e.working){
            e.working=true;
            final Context app=activity.getApplicationContext();
            long routeEpoch=Link.networkEpoch();
            queue.execute(()->{
                try{
                    JSONObject raw;String route;
                    if(e.device==null){raw=Link.fetchStatus(app);route=Link.summaryRoute(app);}
                    else{
                        RemoteLink link=RemoteLink.open(app,e.device,null);
                        raw=link.summary();route=link.routeLabel();
                    }
                    JSONObject safe=clean(raw);
                    view.post(()->accept(e,safe,route,routeEpoch));
                }catch(Exception ex){
                    String state=RemoteLink.failureLabel(ex);
                    view.post(()->accept(e,null,state,routeEpoch));
                }
            });
        }
        publish();
        view.postDelayed(tick,15000);
    }
    private void accept(Entry e,JSONObject data,String state,long routeEpoch){
        if(dead||entries.get(e.key)!=e||identity!=Link.revision())return;
        e.working=false;
        if(routeEpoch!=Link.networkEpoch()){if(front)refresh();return;}
        e.snapshot=data;e.route=state;
        e.checkedAt=android.os.SystemClock.elapsedRealtime();e.epoch=routeEpoch;
        e.env=data==null?"":data.optString("environmentId");
        publish();
        if(e.key==0&&data!=null&&front&&MachinesActivity.choices(activity).size()>entries.size()-1){
            view.removeCallbacks(tick);view.postDelayed(tick,1500);
        }
    }
    private static boolean valid(String v){
        return v!=null&&v.length()<=512&&v.matches("[A-Za-z0-9_~:-][A-Za-z0-9_~.:-]*");
    }
    private static JSONObject clean(JSONObject raw)throws JSONException{
        String env=raw.getString("environmentId");if(!valid(env))throw new JSONException("identity");
        JSONObject data=new JSONObject().put("environmentId",env);
        for(String list:new String[]{"projects","threads"}){
            JSONArray rows=raw.getJSONArray(list),out=new JSONArray();
            for(int i=0;i<rows.length();i++){
                JSONObject row=rows.getJSONObject(i);String id=row.optString("id","");
                if(!valid(id))continue;
                JSONObject safe=new JSONObject().put("id",id);
                for(String k:new String[]{"title","agent","model","phase","updatedAt","groupKind","roomId","projectId"}){
                    String value=row.optString(k,"");
                    if(!value.isEmpty()&&value.length()<=1024)safe.put(k,value);
                }
                if(list.equals("projects")&&row.optBoolean("scratch"))safe.put("scratch",true);
                out.put(safe);
            }
            data.put(list,out);
        }
        return data;
    }
    private static String digest(String value)throws Exception{
        return android.util.Base64.encodeToString(MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8)),android.util.Base64.NO_WRAP);
    }
    private static JSONObject find(JSONArray rows,String id)throws JSONException{
        for(int i=0;i<rows.length();i++)if(id.equals(rows.getJSONObject(i).getString("id")))return rows.getJSONObject(i);
        throw new JSONException("missing");
    }
    private void publish(){
        if(!front||!ready||port==null||dead)return;
        try{
            android.net.ConnectivityManager network=activity.getSystemService(android.net.ConnectivityManager.class);
            boolean connected=network!=null&&network.getActiveNetwork()!=null;
            JSONArray all=new JSONArray();
            for(Entry e:entries.values()){
                JSONObject host=new JSONObject().put("key",e.key).put("name",e.device==null?"主力 Mac":e.device.name)
                    .put("online",connected&&e.fresh()).put("checking",e.working)
                    .put("route",!connected?"手机断网":e.snapshot!=null&&!e.fresh()?"正在复核":e.route).put("env",e.env);
                if(e.snapshot!=null){
                    JSONArray pp=e.snapshot.getJSONArray("projects"),tt=e.snapshot.getJSONArray("threads"),output=new JSONArray();
                    Set<String> tmp=new HashSet<>();Map<String,String> names=new HashMap<>();
                    for(int i=0;i<pp.length();i++){
                        JSONObject p=pp.getJSONObject(i);String id=p.getString("id");
                        if(p.optBoolean("scratch"))tmp.add(id);else names.put(digest(e.env+"/"+id),id);
                    }
                    for(int i=0;i<tt.length();i++){
                        JSONObject t=tt.getJSONObject(i);
                        if(tmp.contains(t.optString("projectId"))){
                            t=new JSONObject(t.toString()).put("temp",true);
                            String p=names.get(prefs.getString(digest(e.env+"/t/"+t.getString("id")),""));
                            if(p!=null)t.put("projectId",p);
                        }
                        output.put(t);
                    }
                    host.put("projects",pp).put("threads",output);
                }
                all.put(host);
            }
            port.postMessage(new WebMessage(new JSONObject().put("mode",mode()).put("network",connected).put("hosts",all).toString()));
        }catch(Exception error){activity.toastHome("暂时无法显示列表，请刷新。");}
    }
    private void action(JSONObject request)throws Exception{
        String op=request.getString("action");
        if(op.equals("ready")){ready=true;publish();return;}
        if(!front||identity!=Link.revision()||!Link.isPaired(activity))return;
        if(op.equals("refresh")){refresh();activity.toastHome("正在检查连接");return;}
        if(op.matches("light|dark|system")){prefs.edit().putString("mode",op).apply();activity.homeTheme();return;}
        if(op.matches("about|manage|update|watch")){activity.homeTools(op);return;}
        Entry e=entries.get(request.getInt("d"));
        if(e==null||e.snapshot==null||!e.env.equals(request.getString("env")))throw new JSONException("stale");
        String path;
        if(op.equals("schedule"))path=MainActivity.SCHEDULES;
        else if(op.equals("read")||op.equals("assign")){
            JSONObject t=find(e.snapshot.getJSONArray("threads"),request.getString("id"));
            if(op.equals("assign")){
                if(!find(e.snapshot.getJSONArray("projects"),t.getString("projectId")).optBoolean("scratch"))return;
                String p=request.getString("p");
                if(find(e.snapshot.getJSONArray("projects"),p).optBoolean("scratch"))return;
                prefs.edit().putString(digest(e.env+"/t/"+t.getString("id")),digest(e.env+"/"+p)).apply();
                publish();activity.toastHome("已在本机移入项目，工作目录未改变");return;
            }
            String room=t.optString("roomId","");
            path=valid(room)?"/rooms/"+Uri.encode(room):"/"+Uri.encode(e.env)+"/"+Uri.encode(t.getString("id"));
        }else if(op.matches("temp|create|project")){
            path=MainActivity.START_CHAT+"&pocketEnv="+Uri.encode(e.env);
            if(op.equals("project")){
                String p=request.getString("p");
                if(find(e.snapshot.getJSONArray("projects"),p).optBoolean("scratch"))return;
                path+="&pocketProject="+Uri.encode(p);
            }else path+="&pocketKind="+op;
        }else return;
        activity.homeOpen(e.device,path);
    }
}
