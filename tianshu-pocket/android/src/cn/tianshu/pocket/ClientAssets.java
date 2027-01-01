package cn.tianshu.pocket;

import android.content.Context;
import android.content.res.AssetManager;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.HashSet;
import java.util.Set;
import java.util.regex.Pattern;

/** Exact, read-only hits from the signed application, after Pipe authenticates a local GET. */
final class ClientAssets {
    private static final String ROOT="pocket-ui", PREFIX="/assets/";
    private static final Pattern NAME=Pattern.compile(
            "[A-Za-z0-9_][A-Za-z0-9_$.-]{0,150}-[A-Za-z0-9_-]{8}[.](?:js|css|woff2)");
    private static volatile Set<String> names;

    private ClientAssets(){}

    private static Set<String> index(AssetManager assets)throws IOException{
        Set<String> found=names;
        if(found==null){
            found=new HashSet<>();
            String[] files=assets.list(ROOT);
            if(files!=null)for(String file:files){
                if(NAME.matcher(file).matches()&&!file.contains(".."))found.add(file);
            }
            names=found;
        }
        return found;
    }

    static boolean serve(Context app,String path,OutputStream out)throws IOException{
        if(!path.startsWith(PREFIX))return false;
        String name=path.substring(PREFIX.length());
        if(!NAME.matcher(name).matches()||name.contains(".."))return false;
        InputStream stream;
        try{
            AssetManager assets=app.getAssets();
            if(!index(assets).contains(name))return false;
            stream=assets.open(ROOT+"/"+name,AssetManager.ACCESS_STREAMING);
        }catch(IOException missing){return false;}
        try(InputStream in=stream){
            // AssetInputStream reports the remaining uncompressed APK entry length.
            int length=in.available();
            if(length<=0||length>4*1024*1024)return false;
            String type=name.endsWith(".js")?"text/javascript; charset=utf-8"
                    :name.endsWith(".css")?"text/css; charset=utf-8":"font/woff2";
            PeerHttp.write(out,"HTTP/1.1 200 OK\r\nContent-Type: "+type+"\r\nContent-Length: "+length+
                    "\r\nX-Content-Type-Options: nosniff\r\nCross-Origin-Resource-Policy: same-origin"+
                    "\r\nCache-Control: private, no-store\r\nConnection: close\r\n\r\n");
            PeerHttp.copy(in,out,length);
            out.flush();
            return true;
        }
    }
}
