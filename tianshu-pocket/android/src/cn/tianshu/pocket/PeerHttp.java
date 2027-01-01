package cn.tianshu.pocket;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.EOFException;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.Socket;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;
import org.json.JSONObject;

/** Small HTTP/1.1 client for the pinned peer's native endpoints and fixed-length bundles. */
final class PeerHttp {
    private PeerHttp(){}
    static void write(OutputStream out,String text)throws IOException{
        out.write(text.getBytes(StandardCharsets.US_ASCII));
        out.flush();
    }
    private static String line(InputStream in)throws IOException{
        ByteArrayOutputStream bytes=new ByteArrayOutputStream();
        while(bytes.size()<8192){
            int c=in.read();
            if(c==-1)throw new EOFException();
            if(c=='\r'){
                if(in.read()!='\n')throw new IOException();
                return bytes.toString("US-ASCII");
            }
            if((c<32&&c!='\t')||c>=127)throw new IOException();
            bytes.write(c);
        }
        throw new IOException();
    }
    static final class Response {
        final int status;
        final Map<String,String> fields=new HashMap<>();
        Response(InputStream in)throws IOException{
            String first=line(in);
            if(!first.matches("HTTP/1[.]1 [1-5][0-9]{2}( .*)?"))throw new IOException();
            status=Integer.parseInt(first.substring(9,12));
            int size=0;
            while(true){
                String row=line(in);
                if(row.isEmpty())break;
                size+=row.length()+2;
                int colon=row.indexOf(':');
                if(size>32768||colon<1)throw new IOException();
                String key=row.substring(0,colon).toLowerCase(Locale.ROOT);
                if(!key.matches("[a-z0-9-]+"))throw new IOException();
                if(fields.put(key,row.substring(colon+1).trim())!=null)throw new IOException();
            }
            if(fields.containsKey("transfer-encoding")&&fields.containsKey("content-length"))throw new IOException();
        }
        String get(String key){return fields.getOrDefault(key,"");}
        int length(int limit)throws IOException{
            String raw=get("content-length");
            if(!raw.matches("[0-9]{1,9}"))throw new IOException();
            int n=Integer.parseInt(raw);
            if(n>limit)throw new IOException();
            return n;
        }
    }
    static void copy(InputStream input,OutputStream output,int length)throws IOException{
        byte[] buf=new byte[Math.min(length,32768)];
        while(length>0){
            int n=input.read(buf,0,Math.min(length,buf.length));
            if(n<0)throw new EOFException();
            output.write(buf,0,n);
            length-=n;
        }
    }
    private static byte[] jsonBody(InputStream input,Response reply,int limit)throws IOException{
        ByteArrayOutputStream bytes=new ByteArrayOutputStream();
        if("chunked".equalsIgnoreCase(reply.get("transfer-encoding"))){
            while(true){
                String header=line(input);
                if(!header.matches("[a-fA-F0-9]{1,6}"))throw new IOException();
                int count=Integer.parseInt(header,16);
                if(bytes.size()+count>limit)throw new IOException();
                copy(input,bytes,count);
                if(!line(input).isEmpty())throw new IOException();
                if(count==0)break;
            }
        }else if(!reply.fields.containsKey("transfer-encoding"))copy(input,bytes,reply.length(limit));
        else throw new IOException();
        return bytes.toByteArray();
    }
    // No redirect following or automatic retry, particularly after a one-use POST.
    static JSONObject nativeCall(Socket tls,String site,String token,String body)throws Exception{
        return nativeCall(tls,site,token,body,false);
    }
    static JSONObject nativeCall(Socket tls,String site,String token,String body,boolean summary)throws Exception{
        boolean pair=body!=null;
        if(pair!=(token==null)||(!pair&&!token.matches("[A-Za-z0-9_-]{43}")))throw new IOException();
        tls.setSoTimeout(pair?38_000:14_000);
        StringBuilder request=new StringBuilder(pair?"POST /pocket/pair":"GET /pocket/resume")
                .append(" HTTP/1.1\r\nHost: ").append(new URL(site).getAuthority())
                .append("\r\nAccept: application/json\r\nCache-Control: no-store\r\nConnection: close\r\n");
        if(summary&&!pair)request.append("X-Pocket-Summary: 1\r\n");
        if(pair)request.append("Content-Type: application/json; charset=utf-8\r\nContent-Length: ")
                .append(body.getBytes(StandardCharsets.US_ASCII).length).append("\r\n\r\n").append(body);
        else request.append("Authorization: Bearer ").append(token).append("\r\n\r\n");
        write(tls.getOutputStream(),request.toString());
        InputStream in=new BufferedInputStream(tls.getInputStream());
        Response reply=new Response(in);
        if(!pair&&reply.status==401)throw new Link.Expired();
        if(reply.status!=200||!reply.get("content-type").split(";",2)[0].trim().equalsIgnoreCase("application/json"))
            throw new IOException();
        JSONObject data=new JSONObject(new String(jsonBody(in,reply,summary&&!pair?8388608:16384),StandardCharsets.UTF_8));
        if(!pair&&data.optJSONArray("threads")==null)throw new IOException();
        return data;
    }
}
