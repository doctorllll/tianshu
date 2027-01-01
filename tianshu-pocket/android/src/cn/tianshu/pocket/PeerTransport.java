package cn.tianshu.pocket;

import android.content.Context;
import android.os.SystemClock;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.Proxy;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.cert.CertificateException;
import java.security.cert.X509Certificate;
import java.util.Collection;
import java.util.List;
import java.util.Base64;
import java.util.concurrent.Semaphore;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import javax.net.ssl.SSLParameters;
import javax.net.ssl.SSLSocket;
import javax.net.ssl.SSLSocketFactory;

/** Route selection completes before any peer HTTP bytes are sent. A host can relay
 * encrypted traffic for an approved peer, but cannot read or supply its pairing token. */
final class PeerTransport {
    private static final Semaphore channels=new Semaphore(10,true);
    private final Context app;
    private final long revision;
    private final URL peer;
    private final String peerId;
    private final SSLSocketFactory peerTls;
    private volatile boolean throughHost;
    private volatile long nextDirect,network;

    PeerTransport(Context app,String site,SSLSocketFactory tls)throws Exception{
        this.app=app.getApplicationContext();
        revision=Link.revision();
        Machine target=Machine.fromPocketOrigin("Peer",site);
        if(target==null||!site.equals(target.pocketOrigin()))throw new IOException();
        peer=new URL(site);
        peerId=Base64.getUrlEncoder().withoutPadding().encodeToString(
                MessageDigest.getInstance("SHA-256").digest(site.getBytes(StandardCharsets.UTF_8)));
        peerTls=tls;
    }
    boolean viaHost(){return throughHost;}

    SSLSocket connect()throws Exception{
        long epoch=Link.networkEpoch();
        boolean tryDirect=!throughHost||network!=epoch||SystemClock.elapsedRealtime()>=nextDirect;
        if(tryDirect){
            try{return direct();}
            catch(IOException unavailable){ /* No HTTP request has been sent. */ }
        }
        try{
            SSLSocket tls=secure(tunnel(),peer,peerTls);
            if(!throughHost||tryDirect){
                network=epoch;
                nextDirect=SystemClock.elapsedRealtime()+45_000;
            }
            throughHost=true;
            return tls;
        }catch(Exception unavailable){
            if(!tryDirect)return direct();
            throw new IOException("无法直连，也未能通过已配对主机连接。");
        }
    }

    private SSLSocket direct()throws IOException{
        SSLSocket tls=secure(tcp(peer,1850),peer,peerTls);
        throughHost=false;
        return tls;
    }
    private static Socket tcp(URL url,int timeout)throws IOException{
        Socket socket=new Socket(Proxy.NO_PROXY);
        try{
            socket.setTcpNoDelay(true);
            socket.setKeepAlive(true);
            socket.connect(new InetSocketAddress(url.getHost(),port(url)),timeout);
            return socket;
        }catch(IOException|RuntimeException failure){
            close(socket);
            throw failure;
        }
    }
    private static int port(URL url){return url.getPort()<0?443:url.getPort();}

    private static SSLSocket secure(Socket socket,URL origin,SSLSocketFactory tls)throws IOException{
        SSLSocket secured=null;
        try{
            secured=(SSLSocket)tls.createSocket(socket,origin.getHost(),port(origin),true);
            SSLParameters policy=secured.getSSLParameters();
            // Validate the logical DNS name or IP, including when the TCP hop is loopback.
            policy.setEndpointIdentificationAlgorithm("HTTPS");
            secured.setSSLParameters(policy);
            secured.setSoTimeout(9000);
            secured.startHandshake();
            String host=origin.getHost();
            if(host.matches("[0-9.]+"))verifyIp(secured,host);
            secured.setSoTimeout(45000);
            return secured;
        }catch(IOException|RuntimeException failure){
            close(secured);
            close(socket);
            throw failure;
        }
    }

    // Explicit IP SAN binding in addition to Android's HTTPS endpoint verification.
    // The relay's loopback socket address must never be substituted for the target IP.
    private static void verifyIp(SSLSocket secured,String ip)throws IOException{
        try{
            X509Certificate leaf=(X509Certificate)secured.getSession().getPeerCertificates()[0];
            Collection<List<?>> names=leaf.getSubjectAlternativeNames();
            if(names!=null)for(List<?> name:names){
                if(name.size()>=2&&Integer.valueOf(7).equals(name.get(0))&&ip.equals(name.get(1)))return;
            }
        }catch(CertificateException invalid){throw new IOException();}
        throw new IOException();
    }

    private Socket tunnel()throws Exception{
        Link.PeerHost host=Link.peerHost(app,revision);
        URL origin=new URL(host.origin);
        if(!channels.tryAcquire(5,TimeUnit.SECONDS))throw new IOException();
        SSLSocket outer=null;
        boolean transferred=false;
        try{
            outer=secure(tcp(origin,Link.isDirect(app,host.origin)?2500:5200),origin,host.tls);
            outer.setSoTimeout(10_000);
            // No Cookie, Origin, destination URL or long-lived secret is sent on this hop.
            PeerHttp.write(outer.getOutputStream(),
                    "GET /pocket/peer/"+peerId+" HTTP/1.1\r\nHost: "+origin.getAuthority()+
                    "\r\nConnection: Upgrade\r\nUpgrade: tianshu-peer-v1\r\nAuthorization: Bearer "+
                    Link.access(revision)+"\r\n\r\n");
            PeerHttp.Response reply=new PeerHttp.Response(outer.getInputStream());
            if(reply.status!=101||!"upgrade".equalsIgnoreCase(reply.get("connection"))
                    ||!"tianshu-peer-v1".equalsIgnoreCase(reply.get("upgrade"))
                    ||reply.fields.containsKey("content-length")||reply.fields.containsKey("transfer-encoding"))
                throw new IOException();
            if(revision!=Link.revision())throw new IOException();
            outer.setSoTimeout(0);
            Socket endpoint=relay(outer);
            transferred=true;
            return endpoint;
        }finally{
            if(!transferred){
                Link.staleHost(host,revision);
                close(outer);
                channels.release();
            }
        }
    }

    // On Android a TLS provider may operate on an underlying file descriptor. An
    // isolated, already-connected socket pair ensures the two TLS layers cannot
    // bypass one another. The listener is closed before any bytes are forwarded.
    private static Socket relay(SSLSocket outer)throws IOException{
        Socket local=new Socket(Proxy.NO_PROXY),bridge=null;
        try{
            try(ServerSocket listener=new ServerSocket(0,1,InetAddress.getByName("127.0.0.1"))){
                listener.setSoTimeout(1200);
                local.connect(listener.getLocalSocketAddress(),1200);
                bridge=listener.accept();
                if(!bridge.getRemoteSocketAddress().equals(local.getLocalSocketAddress())
                        ||!bridge.getLocalSocketAddress().equals(local.getRemoteSocketAddress()))
                    throw new IOException();
                local.setTcpNoDelay(true);
                bridge.setTcpNoDelay(true);
            }
            Relay relay=new Relay(outer,bridge);
            relay.start(outer,bridge);
            relay.start(bridge,outer);
            return local;
        }catch(IOException|RuntimeException failed){
            close(bridge);
            close(local);
            throw failed;
        }
    }
    private static void close(Socket s){
        if(s!=null)try{s.close();}catch(IOException ignored){}
    }

    private static final class Relay {
        final Socket outer,bridge;
        final AtomicBoolean done=new AtomicBoolean();
        Relay(Socket outer,Socket bridge){this.outer=outer;this.bridge=bridge;}
        void start(Socket from,Socket to){
            Thread thread=new Thread(()->{
                try{
                    InputStream in=from.getInputStream();
                    OutputStream out=to.getOutputStream();
                    byte[] buffer=new byte[16_384];
                    int count;
                    while((count=in.read(buffer))>=0){
                        out.write(buffer,0,count);
                        out.flush();
                    }
                }catch(IOException ignored){}
                finally{
                    if(done.compareAndSet(false,true)){
                        close(bridge);
                        close(outer);
                        channels.release();
                    }
                }
            },"pocket-peer");
            thread.setDaemon(true);
            thread.start();
        }
    }
}
