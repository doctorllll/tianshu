package cn.tianshu.pocket;

import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.os.Build;
import android.os.SystemClock;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.Proxy;
import java.net.URI;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.security.MessageDigest;
import java.security.cert.CertificateFactory;
import java.security.cert.X509Certificate;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Base64;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorCompletionService;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.FutureTask;
import java.util.concurrent.TimeUnit;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import javax.net.ssl.HttpsURLConnection;
import javax.net.ssl.SSLContext;
import javax.net.ssl.SSLException;
import javax.net.ssl.SSLSocketFactory;
import javax.net.ssl.TrustManagerFactory;
import org.json.JSONException;
import org.json.JSONArray;
import org.json.JSONObject;

/** Shared by the foreground watcher and the browser. Network operations run on workers. */
final class Link {
    private static final String PROVIDER = "AndroidKeyStore";
    private static final String KEY = "cn.tianshu.pocket.link.v1";
    private static final String DIRECTORY = "trustedMachinesV1";
    private static final long MAX_APK_BYTES = 100L * 1024L * 1024L;
    private static String access;
    private static long accessVersion;
    private static ApkUpdate latestApk;

    static final class ApkUpdate {
        final long versionCode;
        final String versionName;
        final String sha256;
        final long size;
        ApkUpdate(long versionCode, String versionName, String sha256, long size) {
            this.versionCode = versionCode;
            this.versionName = versionName;
            this.sha256 = sha256;
            this.size = size;
        }
    }

    interface Progress {
        void onProgress(int percent);
    }

    private static ApkUpdate parseApk(JSONObject obj) {
        if (obj == null) return null;
        long code = obj.optLong("versionCode", 0);
        String name = obj.optString("versionName", "").trim();
        String sha = obj.optString("sha256", "").trim().toLowerCase(Locale.ROOT);
        long size = obj.optLong("size", 0);
        if (code <= 0 || !name.matches("[0-9A-Za-z._+-]{1,40}") || !sha.matches("[0-9a-f]{64}")
                || size <= 4 || size > MAX_APK_BYTES) {
            return null;
        }
        return new ApkUpdate(code, name, sha, size);
    }

    static long installedVersionCode(Context ctx) {
        try {
            PackageInfo info = ctx.getPackageManager().getPackageInfo(ctx.getPackageName(), 0);
            return Build.VERSION.SDK_INT >= 28 ? info.getLongVersionCode() : info.versionCode;
        } catch (Exception ignored) {
            return 0;
        }
    }

    static synchronized ApkUpdate availableUpdate(Context ctx) {
        if (latestApk == null || !isPaired(ctx)) return null;
        return latestApk.versionCode > installedVersionCode(ctx) ? latestApk : null;
    }
    static synchronized long revision(){ return generation; }
    static synchronized long accessVersion(){ return accessVersion; }
    static synchronized String access(long revision) throws IOException {
        if(revision!=generation || access==null)throw new IOException("请等待手机恢复连接");
        return access;
    }
    private static final long COOLDOWN = 45_000L;
    private static long probeAt, generation, networkVersion;
    private static String preferredDirect;
    private static String currentHost;
    private static long checkedAt;
    static synchronized long networkEpoch(){return networkVersion;}

    // A route can borrow the currently bound phone's short access, never its pairing token.
    static final class PeerHost {
        final String origin;
        final SSLSocketFactory tls;
        PeerHost(String origin,SSLSocketFactory tls){this.origin=origin;this.tls=tls;}
    }
    static PeerHost peerHost(Context context,long revision)throws Exception{
        synchronized(Link.class){
            if(revision!=generation||!isPaired(context))throw new IOException();
            if(currentHost!=null&&access!=null&&SystemClock.elapsedRealtime()-checkedAt<90_000)
                return new PeerHost(currentHost,factory(context));
        }
        check(context);
        synchronized(Link.class){
            if(revision!=generation||currentHost==null||access==null||!isPaired(context))throw new IOException();
            return new PeerHost(currentHost,factory(context));
        }
    }
    static synchronized void staleHost(PeerHost host,long revision){
        if(revision==generation&&host.origin.equals(currentHost))currentHost=null;
    }
    static boolean isDirect(Context ctx,String url) {return !url.equalsIgnoreCase(relay(ctx));}
    // The authenticated gateway can announce a changed DHCP lease. Never change what
    // binds the sealed token to the original QR, or add a remote/public destination.
    private static String announced(String address){
        try{
            if(!address.endsWith(":43773"))return null;
            String ip=new URI(origin(address,false)).getHost();
            if(ip==null||!ip.matches("(10[.]|192[.]168[.]|172[.](1[6-9]|2[0-9]|3[01])[.])[0-9.]+"))return null;
            if(!address.equals("https://"+ip+":43773"))return null;
            return address;
        }catch(Exception ignored){return null;}
    }

    private static final ExecutorService probes=Executors.newFixedThreadPool(4);
    private static FutureTask<Result> inFlight;
    private static long flightGeneration, flightNetwork;

    static synchronized void networkChanged() {
        probeAt=0;
        networkVersion++;
        currentHost=null;
    }

    private static SSLSocketFactory cachedFactory;
    private static String cachedCert;

    private Link() {}

    static SharedPreferences prefs(Context ctx) {
        return ctx.getSharedPreferences("pocket",Context.MODE_PRIVATE);
    }
    static String direct(Context ctx) { return prefs(ctx).getString("direct",""); }
    static String relay(Context ctx) { return prefs(ctx).getString("relay",""); }
    static boolean isPaired(Context ctx) {
        SharedPreferences p = prefs(ctx);
        return p.getBoolean("trustedV4",false) && p.contains("sealed") && p.contains("iv") && p.contains("cert")
                && !direct(ctx).isEmpty() && p.getLong("expires",0) > System.currentTimeMillis();
    }

    // Only HTTPS origins are accepted from the scanned pairing record.
    private static String origin(String input, boolean optional) throws Exception {
        String value = input == null ? "" : input.trim();
        if (optional && value.isEmpty()) return "";
        try {
            URI uri = new URI(value).parseServerAuthority();
            String host = uri.getHost();
            int port = uri.getPort();
            if ("https".equalsIgnoreCase(uri.getScheme()) && host != null && !host.endsWith(".")
                    && !host.contains("%") && uri.getRawUserInfo() == null
                    && uri.getRawQuery() == null && uri.getRawFragment() == null
                    && ("".equals(uri.getRawPath()) || "/".equals(uri.getRawPath()))
                    && port != 0 && port <= 65535 && !uri.getRawAuthority().endsWith(":")) {
                if (host.matches("[0-9.]+") && !host.matches("(?:0|[1-9][0-9]{0,2})(?:\\.(?:0|[1-9][0-9]{0,2})){3}"))
                    throw new IllegalArgumentException();
                return "https://" + host.toLowerCase(Locale.ROOT) + (port < 0 || port == 443 ? "" : ":"+port);
            }
        } catch (IllegalArgumentException | java.net.URISyntaxException invalid) {
            // Do not echo an invalid URL: it may contain credentials.
        }
        throw new Exception("二维码中的"+(optional ? "中转" : "直连")+"地址无效，请重新扫码。");
    }

    private static synchronized SecretKey key(boolean create) throws Exception {
        KeyStore store = KeyStore.getInstance(PROVIDER);
        store.load(null);
        SecretKey existing = (SecretKey)store.getKey(KEY,null);
        if (existing != null) return existing;
        if (!create) throw new Exception("手机密钥不可用，请重新配对。");
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES,PROVIDER);
        generator.init(new KeyGenParameterSpec.Builder(KEY,
                KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256).build());
        return generator.generateKey();
    }

    private static byte[] binding(String direct, String relay, long expires, String cert) {
        return (direct+"\n"+relay+"\n"+expires+"\n"+cert).getBytes(StandardCharsets.UTF_8);
    }

    static SSLSocketFactory trust(String encoded) throws Exception {
        try {
            if (encoded == null || encoded.isEmpty() || encoded.length() > 16384)
                throw new IllegalArgumentException();
            byte[] der = Base64.getDecoder().decode(encoded);
            X509Certificate ca = (X509Certificate)CertificateFactory.getInstance("X.509")
                    .generateCertificate(new ByteArrayInputStream(der));
            boolean[] usage = ca.getKeyUsage();
            if (!Arrays.equals(der,ca.getEncoded()) || ca.getBasicConstraints() < 0
                    || (usage != null && (usage.length <= 5 || !usage[5])))
                throw new IllegalArgumentException();
            ca.checkValidity();
            // Empty, app-private trust store. Never add the scanned CA to any global store.
            KeyStore roots = KeyStore.getInstance(KeyStore.getDefaultType());
            roots.load(null,null);
            roots.setCertificateEntry("paired-computer",ca);
            TrustManagerFactory managers = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm());
            managers.init(roots);
            SSLContext tls = SSLContext.getInstance("TLS");
            tls.init(null,managers.getTrustManagers(),null);
            return tls.getSocketFactory();
        } catch (Exception e) { throw new Exception("配对证书无效或已过期，请核对手机时间并重新扫码。"); }
    }

    static synchronized String token(Context ctx) throws Exception {
        if (!isPaired(ctx)) throw new Expired();
        SharedPreferences p = prefs(ctx);
        try {
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            byte[] iv = Base64.getDecoder().decode(p.getString("iv",""));
            cipher.init(Cipher.DECRYPT_MODE,key(false),new GCMParameterSpec(128,iv));
            cipher.updateAAD(binding(direct(ctx),relay(ctx),p.getLong("expires",0),p.getString("cert","")));
            return new String(cipher.doFinal(Base64.getDecoder().decode(p.getString("sealed",""))),StandardCharsets.UTF_8);
        } catch (Exception e) { throw new Exception("无法读取配对信息，请解锁手机或重新扫码。"); }
    }

    static synchronized SSLSocketFactory factory(Context ctx) throws Exception {
        if (!isPaired(ctx)) throw new Expired();
        String cert = prefs(ctx).getString("cert","");
        if (cachedFactory == null || !cert.equals(cachedCert)) {
            token(ctx); // Authenticate the stored CA alongside the paired addresses before trusting it.
            cachedFactory = trust(cert);
            cachedCert = cert;
        }
        return cachedFactory;
    }

    static synchronized void forget(Context ctx) {
        generation++; access=null; currentHost=null; RemoteLink.resetFleet(); accessVersion++;
        latestApk = null;
        probeAt = 0;
        preferredDirect=null;
        cachedFactory = null;
        cachedCert = null;
        prefs(ctx).edit().remove(DIRECTORY).remove("trustedV4").remove("sealed").remove("iv").remove("expires").remove("cert")
                .remove("direct").remove("relay").remove("eventCursor").putBoolean("watch",false).apply();
    }

    private static synchronized void ensureCurrent(long revision) throws Exception {
        if (revision != generation) throw new Exception("连接信息已更改，请重新连接。");
    }

    static void pair(Context ctx, String direct, String relay, String code, String cert) throws Exception {
        String d = origin(direct,false), r = origin(relay,true);
        if (d.equals(r)) throw new Exception("二维码中的直连和中转地址重复。");
        if (code == null || !code.matches("[A-Za-z0-9_-]{32}")) throw new Exception("二维码中的配对信息无效，请重新扫码。");
        final long revision;
        synchronized (Link.class) { revision = ++generation; currentHost=null; RemoteLink.resetFleet(); }
        SSLSocketFactory tls = trust(cert);
        Cipher cipher;
        try {
            cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.ENCRYPT_MODE,key(true));
        } catch (Exception e) { throw new Exception("手机安全存储不可用，请解锁手机后再试。"); }
        ensureCurrent(revision);
        // A code is one-use. Never send it via relay, redirect or retry the POST.
        JSONObject data = request(tls,d,null,new JSONObject().put("code",code).put("protocol",4).toString(),false);
        String token = data.optString("token","");
        if(data.optInt("protocol")!=4)throw new Exception("请更新电脑端随行服务，解除旧配对后再扫码。");
        // Pairing stays valid until explicitly revoked. Marker is authenticated with the sealed secret.
        long expires = Long.MAX_VALUE;
        if (!token.matches("[A-Za-z0-9_-]{43}"))
            throw new Exception("配对凭证无效，请重新配对。");
        String sealed, iv;
        try {
            cipher.updateAAD(binding(d,r,expires,cert));
            sealed = Base64.getEncoder().encodeToString(cipher.doFinal(token.getBytes(StandardCharsets.UTF_8)));
            iv = Base64.getEncoder().encodeToString(cipher.getIV());
        } catch (Exception e) { throw new Exception("手机无法加密配对信息，请重新配对。"); }
        synchronized (Link.class) {
            ensureCurrent(revision);
            generation++; access=null; currentHost=null; RemoteLink.resetFleet();
            probeAt = 0;
            preferredDirect=null;
            cachedFactory = tls;
            cachedCert = cert;
            if (!prefs(ctx).edit().remove(DIRECTORY).putBoolean("trustedV4",true).putString("direct",d).putString("relay",r).putLong("expires",expires)
                    .remove("eventCursor").putString("cert",cert).putString("iv",iv).putString("sealed",sealed).commit()) {
                forget(ctx);
                throw new Exception("手机无法保存配对信息，请检查存储空间。");
            }
        }
    }

    static synchronized String summaryRoute(Context c){return currentHost==null?"已连接":isDirect(c,currentHost)?"直连":"中转";}
    static JSONObject fetchStatus(Context ctx) throws Exception { return check(ctx).data; }
    static String connect(Context ctx) throws Exception { return check(ctx).origin; }
    static boolean syncMachines(Context ctx) throws Exception { return check(ctx).directoryAccepted; }
    static synchronized String directory(Context ctx) {
        return isPaired(ctx) ? prefs(ctx).getString(DIRECTORY,"") : "";
    }

    // Only an authenticated, certificate-pinned /pocket/resume can supply suggestions.
    // Never retain raw JSON, follow a URL or initiate a connection to a suggested peer.
    private static String readDirectory(Object value) {
        if(!(value instanceof JSONArray))return null;
        JSONArray array=(JSONArray)value;
        if(array.length()>Machine.LIMIT)return null;
        Object[][] rows=new Object[array.length()][2];
        for(int i=0;i<rows.length;i++){
            JSONObject row=array.optJSONObject(i);
            if(row==null||row.length()!=2)return null;
            rows[i][0]=row.opt("name");
            rows[i][1]=row.opt("origin");
        }
        return Machine.directory(rows);
    }

    private static final class Result {
        final JSONObject data;
        final String origin;
        boolean directoryAccepted;
        Result(JSONObject data, String origin) { this.data = data; this.origin = origin; }
    }
    static final class Expired extends Exception {
        Expired() { super("电脑授权已失效，请重新配对。"); }
    }

    private static Result check(Context ctx) throws Exception {
        // The foreground watcher and the visible app share any ongoing status probe.
        final FutureTask<Result> work;
        final long revision;
        synchronized (Link.class) {
            revision=generation;
            if(inFlight==null||inFlight.isDone()||revision!=flightGeneration||flightNetwork!=networkVersion) {
                flightGeneration=revision;
                flightNetwork=networkVersion;
                inFlight=new FutureTask<>(()->choose(ctx,revision));
            }
            work=inFlight;
        }
        work.run(); // FutureTask executes the request only on the first caller's worker.
        try {
            Result result=work.get();
            ensureCurrent(revision);
            return result;
        } catch(ExecutionException e) {
            if(e.getCause() instanceof Exception)throw (Exception)e.getCause();
            throw new IOException("连接暂时不可用。");
        }
    }

    private static Result choose(Context ctx,long revision) throws Exception {
        final String d,r,token;
        final SSLSocketFactory tls;
        final boolean relayFirst;
        final long version;
        synchronized (Link.class) {
            ensureCurrent(revision);
            if (!isPaired(ctx)) throw new Expired();
            version=networkVersion;
            d = preferredDirect==null?origin(direct(ctx),false):preferredDirect;
            r = origin(relay(ctx),true);
            relayFirst = !r.isEmpty() && SystemClock.elapsedRealtime() < probeAt;
            token = token(ctx);
            tls = factory(ctx);
        }
        String first=relayFirst?r:d, other=relayFirst?d:r;
        // Only the idempotent status read may race. Never retry pairing, an approval or a message.
        ExecutorCompletionService<Result> queue=new ExecutorCompletionService<>(probes);
        Future<Result> primary=queue.submit(()->new Result(request(tls,first,token,null,relayFirst),first));
        Future<Result> secondary=null;
        boolean desktopUnavailable=false;
        try {
            Future<Result> done=queue.poll(other.isEmpty()?16_000:600,TimeUnit.MILLISECONDS);
            for (int attempts=0; attempts<(other.isEmpty()?1:2); attempts++) {
                if (done==null) {
                    if (!other.isEmpty() && secondary==null)
                        secondary=queue.submit(()->new Result(request(tls,other,token,null,!relayFirst),other));
                    done=queue.poll(16,TimeUnit.SECONDS);
                    if(done==null)break;
                }
                try {
                    Result result=done.get();
                    synchronized(Link.class) {
                        ensureCurrent(revision);
                        if(!isPaired(ctx))throw new Expired();
                        String freshAccess=result.data.optString("access","");
                        if(!freshAccess.matches("[A-Za-z0-9_-]{43}"))throw new IOException("电脑未签发访问凭证");
                        result.data.remove("access");
                        latestApk = parseApk(result.data.optJSONObject("apk"));
                        result.data.remove("apk");
                        String directory=readDirectory(result.data.remove("machines"));
                        // Single-use invitations are native only, never part of watcher data.
                        Object fleet=result.data.remove("fleet");
                        if(!freshAccess.equals(access))accessVersion++;
                        access=freshAccess;
                        if(networkVersion==version) {
                            currentHost=result.origin;
                            checkedAt=SystemClock.elapsedRealtime();
                            RemoteLink.receiveFleet(ctx,revision,fleet);
                            if(directory!=null){
                                if(!directory.equals(prefs(ctx).getString(DIRECTORY,null)))
                                    prefs(ctx).edit().putString(DIRECTORY,directory).apply();
                                result.directoryAccepted=true;
                            }
                            if(result.origin.equals(d))probeAt=0;
                            else if(!relayFirst)probeAt=SystemClock.elapsedRealtime()+COOLDOWN;
                            String fresh=announced(result.data.optString("direct",""));
                            if(fresh!=null&&!fresh.equals(d)&&!fresh.equals(r)){
                                preferredDirect=fresh;probeAt=0;
                            }
                        }
                    }
                    return result;
                } catch (ExecutionException problem) {
                    Throwable cause=problem.getCause();
                    if(cause instanceof Expired) {
                        synchronized(Link.class){if(revision==generation)forget(ctx);}
                        throw (Expired)cause;
                    }
                    if(cause instanceof IOException && String.valueOf(cause.getMessage()).contains("电脑天枢"))desktopUnavailable=true;
                    if(!(cause instanceof IOException)) {
                        if(cause instanceof Exception)throw (Exception)cause;
                        break;
                    }
                    done=null;
                }
            }
            if(desktopUnavailable)throw new IOException("已连到随行服务，电脑天枢暂不可用");
            throw new IOException(other.isEmpty()?"直连暂不可用。请检查电脑网络和手机连接服务。":"直连和中转均不可达，请检查电脑是否唤醒及中转状态。");
        } finally {
            primary.cancel(true);
            if(secondary!=null)secondary.cancel(true);
        }
    }

    // Only IO failures on the read-only status endpoint may trigger an alternate route.
    private static JSONObject request(SSLSocketFactory tls, String host, String token, String body, boolean viaRelay) throws Exception {
        return request(tls,host,token,body,viaRelay,body==null);
    }

    static JSONObject request(SSLSocketFactory tls, String host, String token, String body,
                              boolean viaRelay, boolean includeFleet) throws Exception {
        boolean pairing = body != null;
        HttpsURLConnection conn = (HttpsURLConnection)new URL(host + (pairing ? "/pocket/pair" : "/pocket/resume")).openConnection(Proxy.NO_PROXY);
        try {
            // Keep Android's hostname verifier. Only the trust anchors change.
            conn.setSSLSocketFactory(tls);
            conn.setInstanceFollowRedirects(false);
            conn.setConnectTimeout(viaRelay ? 4800 : 2300);
            conn.setReadTimeout(pairing ? 38000 : 10000);
            conn.setUseCaches(false);
            conn.setRequestProperty("Accept","application/json");
            conn.setRequestProperty("Cache-Control","no-store");
            if (pairing) {
                byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
                conn.setRequestMethod("POST");
                conn.setRequestProperty("Content-Type","application/json; charset=utf-8");
                conn.setDoOutput(true);
                conn.setFixedLengthStreamingMode(bytes.length);
                try (OutputStream out = conn.getOutputStream()) { out.write(bytes); }
            } else {
                conn.setRequestMethod("GET");
                if(includeFleet)conn.setRequestProperty("X-Tianshu-Fleet","1");
                conn.setRequestProperty("Authorization","Bearer " + token);
            }
            int status = conn.getResponseCode();
            if (!pairing && status == 401) throw new Expired();
            if (pairing && status == 426) throw new Exception("请更新手机和电脑的随行版本后重新扫码。");
            if (pairing && status == 403) throw new Exception("请将手机和电脑连到同一局域网，再扫描电脑上的二维码。");
            if (pairing && (status == 400 || status == 401 || status == 410))
                throw new Exception("二维码不正确或已过期，请扫描电脑上新生成的二维码。");
            if (status == 429) throw new Exception("请求过于频繁，请稍后再试。");
            if (status == 403) throw new Exception("电脑拒绝访问，请检查授权。");
            if (status >= 300 && status < 400) throw new Exception("已阻止地址跳转，请确认二维码来自自己的电脑。");
            if (status == 503) throw new IOException("电脑天枢暂不可用，请确认桌面端已启动");
            if (status == 408 || status >= 500) throw new IOException("服务暂不可用");
            if (status < 200 || status >= 300) throw new Exception("连接请求未通过，请检查服务状态（"+status+"）。");
            String type = conn.getContentType();
            if (type == null || !"application/json".equalsIgnoreCase(type.split(";",2)[0].trim())) throw new JSONException("type");
            int limit = pairing ? 16384 : 8 * 1024 * 1024;
            ByteArrayOutputStream bytes = new ByteArrayOutputStream();
            try (InputStream in = conn.getInputStream()) {
                byte[] buffer = new byte[8192];
                int n;
                while ((n=in.read(buffer)) != -1) {
                    if (bytes.size() + n > limit) throw new Exception("电脑返回的数据过大。");
                    bytes.write(buffer,0,n);
                }
            }
            JSONObject json = new JSONObject(bytes.toString("UTF-8"));
            if (!pairing && json.optJSONArray("threads") == null) throw new JSONException("threads");
            return json;
        } catch (JSONException invalid) {
            throw new Exception("电脑返回的数据格式错误，请检查地址和服务版本。");
        } catch (SSLException invalidCertificate) {
            throw new IOException("证书或安全连接验证失败，请核对地址和手机时间");
        } catch (IOException unavailable) {
            if(!pairing && String.valueOf(unavailable.getMessage()).startsWith("电脑天枢"))throw unavailable;
            throw new IOException(pairing ? "配对未确认，请检查电脑服务，必要时重新扫码。" : "暂不可用");
        } finally {
            conn.disconnect();
        }
    }

    static File downloadApk(Context ctx, ApkUpdate update, String preferredOrigin, Progress progress) throws Exception {
        final String token;
        final SSLSocketFactory tls;
        final List<String> candidates = new ArrayList<>();
        final long revision;
        synchronized (Link.class) {
            revision = generation;
            if (!isPaired(ctx)) throw new Expired();
            token = token(ctx);
            tls = factory(ctx);
            if (preferredOrigin != null && !preferredOrigin.isEmpty()) candidates.add(preferredOrigin);
            String d = preferredDirect == null ? origin(direct(ctx), false) : preferredDirect;
            if (!d.isEmpty() && !candidates.contains(d)) candidates.add(d);
            String r = origin(relay(ctx), true);
            if (!r.isEmpty() && !candidates.contains(r)) candidates.add(r);
        }
        Exception lastError = null;
        for (String host : candidates) {
            ensureCurrent(revision);
            File part = new File(ctx.getCacheDir(), "update.apk.part");
            File dest = ApkProvider.updateFile(ctx);
            HttpsURLConnection conn = (HttpsURLConnection) new URL(host + "/pocket/apk").openConnection(Proxy.NO_PROXY);
            try {
                conn.setSSLSocketFactory(tls);
                conn.setInstanceFollowRedirects(false);
                conn.setConnectTimeout(isDirect(ctx, host) ? 3500 : 8000);
                conn.setReadTimeout(30000);
                conn.setUseCaches(false);
                conn.setRequestMethod("GET");
                conn.setRequestProperty("Authorization", "Bearer " + token);
                conn.setRequestProperty("Cache-Control", "no-store");
                int status = conn.getResponseCode();
                if (status == 401) {
                    synchronized (Link.class) { if (revision == generation) forget(ctx); }
                    throw new Expired();
                }
                if (status == 404) throw new Exception("电脑端暂未提供随行安装包。");
                if (status < 200 || status >= 300) throw new IOException("下载更新失败，请稍后重试。");

                MessageDigest digest = MessageDigest.getInstance("SHA-256");
                long written = 0;
                int lastPercent = -1;
                byte[] header = new byte[4];
                int headerRead = 0;
                try (InputStream in = conn.getInputStream(); FileOutputStream out = new FileOutputStream(part)) {
                    byte[] buffer = new byte[16384];
                    int n;
                    while ((n = in.read(buffer)) != -1) {
                        ensureCurrent(revision);
                        if (headerRead < 4) {
                            int copy = Math.min(4 - headerRead, n);
                            System.arraycopy(buffer, 0, header, headerRead, copy);
                            headerRead += copy;
                        }
                        written += n;
                        if (written > update.size) throw new Exception("安装包大小校验未通过，请稍后重试。");
                        out.write(buffer, 0, n);
                        digest.update(buffer, 0, n);
                        if (progress != null && update.size > 0) {
                            int pct = (int) Math.min(100L, (written * 100L) / update.size);
                            if (pct != lastPercent) {
                                lastPercent = pct;
                                progress.onProgress(pct);
                            }
                        }
                    }
                    out.getFD().sync();
                }
                if (written != update.size || headerRead < 4
                        || (header[0] & 0xff) != 0x50 || (header[1] & 0xff) != 0x4b
                        || (header[2] & 0xff) != 0x03 || (header[3] & 0xff) != 0x04) {
                    throw new Exception("安装包完整性校验未通过，请稍后重试。");
                }
                byte[] rawHash = digest.digest();
                StringBuilder hex = new StringBuilder(64);
                for (byte b : rawHash) hex.append(String.format(Locale.ROOT, "%02x", b & 0xff));
                if (!hex.toString().equals(update.sha256)) {
                    throw new Exception("安装包签名摘要校验未通过，已取消安装。");
                }
                if (dest.exists() && !dest.delete()) {
                    // Replace in place on filesystems where rename overwrites.
                }
                if (!part.renameTo(dest)) {
                    throw new IOException("无法保存更新安装包，请检查手机存储空间。");
                }
                return dest;
            } catch (Expired expired) {
                part.delete();
                throw expired;
            } catch (IOException io) {
                part.delete();
                lastError = io;
            } catch (Exception fatal) {
                part.delete();
                throw fatal;
            } finally {
                conn.disconnect();
            }
        }
        if (lastError != null) throw lastError;
        throw new IOException("下载更新失败，请检查网络连接。");
    }
}
