package cn.tianshu.pocket;

import android.content.Context;
import android.content.SharedPreferences;
import android.os.SystemClock;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.security.MessageDigest;
import java.util.Base64;
import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import javax.net.ssl.SSLSocket;
import javax.net.ssl.SSLSocketFactory;
import org.json.JSONArray;
import org.json.JSONObject;

/** A peer has its own pinned CA and Android Keystore key on either route. */
final class RemoteLink {
    private static final String STORE="pocket-remote-links-v1", PROVIDER="AndroidKeyStore";
    private static final String SECRET="[A-Za-z0-9_-]{43}";
    final String site;
    final SSLSocketFactory factory;
    private final String token;
    private volatile String access;
    private volatile long refreshed,issued;
    final PeerTransport transport;

    private RemoteLink(String site,SSLSocketFactory factory,String token,PeerTransport transport){
        this.transport=transport;
        this.site=site;
        this.factory=factory;
        this.token=token;
    }

    static final class Ticket {
        final Machine machine;
        final String cert,code;
        final long until;
        Ticket(Machine machine,String cert,String code,long until){
            this.machine=machine;
            this.cert=cert;
            this.code=code;
            this.until=until;
        }
        boolean fresh(){
            long now=System.currentTimeMillis();
            return until>now&&until-now<=30*60_000L;
        }
    }

    private static Ticket parse(JSONObject obj,boolean fromHost){
        if(obj==null||!"".equals(obj.opt("relay"))||!(obj.opt("direct") instanceof String)
                ||!(obj.opt("code") instanceof String)||!(obj.opt("cert") instanceof String)
                ||!(obj.opt("until") instanceof Number))return null;
        String address=obj.optString("direct","");
        String name=obj.optString("name","");
        if(!fromHost&&!obj.has("name"))name="私网电脑";
        Machine machine=Machine.fromPocketOrigin(name,address);
        if(machine==null||!address.equals(machine.pocketOrigin())||!name.equals(machine.name))return null;
        if(!fromHost&&!obj.has("name")){
            String ip=address.substring(8,address.lastIndexOf(':'));
            machine=Machine.parse("私网电脑 "+ip,machine.origin);
        }
        String code=obj.optString("code",""),cert=obj.optString("cert","");
        if(machine==null||!code.matches("[A-Za-z0-9_-]{32}")||cert.isEmpty()||cert.length()>16384)return null;
        Ticket value=new Ticket(machine,cert,code,obj.optLong("until",0));
        return value.fresh()?value:null;
    }

    static Ticket scan(String qr){
        if(qr==null||qr.length()>4000||!qr.startsWith("ts1:"))return null;
        try{return parse(new JSONObject(qr.substring(4)),false);}
        catch(Exception|StackOverflowError invalid){return null;}
    }

    // The host can issue short-lived invitations only via its pinned native resume call.
    // A directory suggestion by itself is never an invitation. All maps use Link.class.
    private static final Map<String,Ticket> fleet=new HashMap<>();
    private static final Map<String,String> attempted=new HashMap<>();
    private static final Map<String,Long> retryAt=new HashMap<>();
    private static final ExecutorService pairing=Executors.newFixedThreadPool(2);
    // Serialize QR, background and visible exchanges for the same IP without blocking the host.
    private static final Object[] guards={new Object(),new Object(),new Object(),new Object(),
            new Object(),new Object(),new Object(),new Object()};

    static void resetFleet(){
        synchronized(Link.class){
            fleet.clear();
            attempted.clear();
            retryAt.clear();
        }
    }

    static void receiveFleet(Context context,long revision,Object value){
        synchronized(Link.class){
            if(revision!=Link.revision())return;
            fleet.clear();
            if(!(value instanceof JSONArray))return;
            JSONArray rows=(JSONArray)value;
            if(rows.length()>Machine.LIMIT)return;
            Map<String,Ticket> next=new HashMap<>();
            for(int i=0;i<rows.length();i++){
                Ticket ticket=parse(rows.optJSONObject(i),true);
                if(ticket==null)continue;
                if(next.put(ticket.machine.pocketOrigin(),ticket)!=null)return;
            }
            Context app=context.getApplicationContext();
            long now=SystemClock.elapsedRealtime();
            for(Map.Entry<String,Ticket> entry:next.entrySet()){
                String site=entry.getKey();
                Ticket ticket=entry.getValue();
                Machine machine=ticket.machine;
                if(paired(app,machine)||used(ticket))continue;
                fleet.put(site,ticket);
                if(now<retryAt.getOrDefault(site,0L))continue;
                retryAt.put(site,now+60_000L);
                pairing.execute(()->{
                    try{open(app,machine,null,revision,false);}
                    catch(Exception ignored){ /* A tap retries a missing route without replaying a POST. */ }
                });
            }
        }
    }

    private static String fingerprint(Ticket ticket){
        try{
            byte[] digest=MessageDigest.getInstance("SHA-256").digest(ticket.code.getBytes(StandardCharsets.US_ASCII));
            return Base64.getEncoder().encodeToString(digest);
        }catch(Exception impossible){throw new IllegalStateException();}
    }
    private static boolean used(Ticket ticket){
        return fingerprint(ticket).equals(attempted.get(ticket.machine.pocketOrigin()));
    }
    private static Ticket pending(Context app,String site,long revision){
        synchronized(Link.class){
            Ticket value=fleet.get(site);
            if(revision!=Link.revision()||!Link.isPaired(app)||value==null||!value.fresh()||used(value))return null;
            return value;
        }
    }

    static SharedPreferences storage(Context context){
        return context.getSharedPreferences(STORE,Context.MODE_PRIVATE);
    }
    static boolean paired(Context context,Machine machine){
        String site=machine==null?null:machine.pocketOrigin();
        return site!=null&&storage(context).contains(site);
    }

    private static SecretKey key(String site,boolean create)throws Exception{
        String alias="cn.tianshu.pocket.remote.v1."+site.substring(8,site.lastIndexOf(':'));
        KeyStore store=KeyStore.getInstance(PROVIDER);
        store.load(null);
        SecretKey key=(SecretKey)store.getKey(alias,null);
        if(key!=null)return key;
        if(!create)throw new IOException();
        KeyGenerator generator=KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES,PROVIDER);
        generator.init(new KeyGenParameterSpec.Builder(alias,KeyProperties.PURPOSE_ENCRYPT|KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).setKeySize(256).build());
        return generator.generateKey();
    }

    private static RemoteLink restore(Context context,String site)throws Exception{
        String[] record=storage(context).getString(site,"").split("[.]",-1);
        if(record.length!=2)throw new IOException();
        Cipher cipher=Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE,key(site,false),
                new GCMParameterSpec(128,Base64.getDecoder().decode(record[0])));
        cipher.updateAAD(site.getBytes(StandardCharsets.UTF_8));
        byte[] plain=cipher.doFinal(Base64.getDecoder().decode(record[1]));
        JSONObject saved=new JSONObject(new String(plain,StandardCharsets.UTF_8));
        String token=saved.getString("token");
        if(!token.matches(SECRET))throw new IOException();
        SSLSocketFactory tls=Link.trust(saved.getString("cert"));
        return new RemoteLink(site,tls,token,new PeerTransport(context,site,tls));
    }

    static final class Missing extends Exception {
        Missing(){super("未收到当前电脑的有效授权。请让主机在线，确认已为这台手机开启共享。");}
        Missing(String message){super(message);}
    }

    static RemoteLink open(Context app,Machine machine,Ticket scanned)throws Exception{
        return open(app,machine,scanned,Link.revision(),true);
    }

    private static RemoteLink open(Context app,Machine machine,Ticket scanned,long revision,boolean foreground)throws Exception{
        String site=machine.pocketOrigin();
        if(site==null)throw new IOException();
        synchronized(guards[site.hashCode()&7]){
            if(scanned==null&&paired(app,machine))return foreground?restore(app,site):null;
            Ticket ticket=scanned;
            if(ticket==null){
                ticket=pending(app,site,revision);
                if(ticket==null&&foreground&&revision==Link.revision()&&Link.isPaired(app)){
                    try{Link.syncMachines(app);}catch(Exception unavailable){
                        throw new Missing("当前电脑还没完成授权。请先连接随行主机，再点这里重试。");
                    }
                    ticket=pending(app,site,revision);
                }
            }
            if(ticket==null&&scanned==null){
                synchronized(Link.class){
                    if(attempted.containsKey(site))
                        throw new Missing("上次授权尚未确认，等待主机发出新邀请。请保持主机在线，稍后重试。");
                }
            }
            if(ticket==null||!site.equals(ticket.machine.pocketOrigin())||!ticket.fresh())throw new Missing();
            SSLSocketFactory tls=Link.trust(ticket.cert);
            Cipher cipher=Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.ENCRYPT_MODE,key(site,true));
            cipher.updateAAD(site.getBytes(StandardCharsets.UTF_8));
            PeerTransport transport=new PeerTransport(app,site,tls);
            JSONObject response;
            // Establish both the route and the peer identity before consuming the ticket.
            SSLSocket channel=transport.connect();
            try{
                if(scanned==null){
                    synchronized(Link.class){
                        Ticket current=pending(app,site,revision);
                        if(current==null||!ticket.cert.equals(current.cert))throw new Missing();
                        ticket=current;
                        fleet.remove(site);
                        attempted.put(site,fingerprint(ticket));
                    }
                }
                if(!ticket.fresh())throw new Missing();
                String body=new JSONObject().put("protocol",4).put("code",ticket.code).toString();
                response=PeerHttp.nativeCall(channel,site,null,body);
            }finally{
                // A shutdown error must not discard a complete one-use response.
                try{channel.close();}catch(IOException ignored){}
            }
            String token=response.optString("token","");
            if(response.optInt("protocol")!=4||!token.matches(SECRET))throw new IOException();
            byte[] plain=new JSONObject().put("token",token).put("cert",ticket.cert).toString().getBytes(StandardCharsets.UTF_8);
            String sealed=Base64.getEncoder().encodeToString(cipher.getIV())+"."
                    +Base64.getEncoder().encodeToString(cipher.doFinal(plain));
            synchronized(Link.class){
                if(scanned==null&&(revision!=Link.revision()||!Link.isPaired(app)))throw new Missing();
                if(!storage(app).edit().putString(site,sealed).commit())throw new IOException();
                fleet.remove(site);
            }
            MachinesActivity.remember(app,machine);
            return new RemoteLink(site,tls,token,transport);
        }
    }

    // A status refresh must not consume an invitation, start pairing or fetch user content.
    static String checkSavedRoute(Context app,Machine machine)throws Exception{
        String site=machine.pocketOrigin();
        if(site==null||!paired(app,machine))throw new Missing();
        RemoteLink link=restore(app,site);
        link.refresh();
        if(!paired(app,machine))throw new Missing();
        return link.routeLabel();
    }
    String routeLabel(){return viaHost()?"经主机":"直连";}
    static String failureLabel(Exception error){
        if(error instanceof Link.Expired)return "授权失效";
        if(error instanceof Missing)return "待授权";
        return "暂未连接";
    }

    JSONObject summary()throws Exception{
        try(SSLSocket channel=transport.connect()){
            JSONObject body=PeerHttp.nativeCall(channel,site,token,null,true);
            body.remove("access");
            return body;
        }
    }
    boolean viaHost(){return transport.viaHost();}

    synchronized void refresh()throws Exception{
        JSONObject data;
        try(SSLSocket channel=transport.connect()){
            data=PeerHttp.nativeCall(channel,site,token,null);
        }
        String next=data.optString("access","");
        if(!next.matches(SECRET))throw new IOException();
        if(!next.equals(access))issued=SystemClock.elapsedRealtime();
        access=next;
        refreshed=SystemClock.elapsedRealtime();
    }
    // The gateway rotates access only in its last five minutes. Poll inside that window.
    boolean needsRefresh(){return SystemClock.elapsedRealtime()-refreshed>=3*60_000L;}
    String access()throws IOException{
        String value=access;
        if(value==null||SystemClock.elapsedRealtime()-issued>=30*60_000L)throw new IOException();
        return value;
    }
}
