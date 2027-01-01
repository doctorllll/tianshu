package cn.tianshu.pocket;

import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.Proxy;
import java.net.Socket;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** One private computer shortcut. No credentials, arbitrary paths, network names or redirects. */
final class Machine {
    static final int LIMIT=12;
    private static final Pattern ROOT=Pattern.compile(
            "(?i)(https?)://([0-9]{1,3})\\.([0-9]{1,3})\\.([0-9]{1,3})\\.([0-9]{1,3})(?::([1-9][0-9]{0,4}))?/?");
    private static final Pattern PAIR=Pattern.compile("([^/?#]+://[^/?#]+)/pair#token=([A-Za-z0-9_-]{1,512})");
    private static final Pattern NAME=Pattern.compile("[\\p{L}\\p{N} _().（）-]{1,26}");
    final String name, origin;
    final boolean encrypted;
    private final byte[] ip;
    private final int port;

    private Machine(String name,String origin,boolean encrypted,byte[] ip,int port) {
        this.name=name;
        this.origin=origin;
        this.encrypted=encrypted;
        this.ip=ip;
        this.port=port;
    }

    /** Only ASCII decimal literals in RFC 1918 or shared address space. Never resolve DNS. */
    static Machine parse(String name,String address) {
        if(name==null||address==null||address.length()>64)return null;
        name=name.trim();
        if(!NAME.matcher(name).matches()||!name.matches(".*[\\p{L}\\p{N}].*"))return null;
        Matcher m=ROOT.matcher(address);
        if(!m.matches())return null;
        int[] octet=new int[4];
        byte[] ip=new byte[4];
        for(int i=0;i<4;i++){
            String part=m.group(i+2);
            if(part.length()>1&&part.charAt(0)=='0')return null;
            octet[i]=Integer.parseInt(part);
            if(octet[i]>255)return null;
            ip[i]=(byte)octet[i];
        }
        int a=octet[0],b=octet[1];
        if(!(a==10||(a==172&&b>=16&&b<=31)||(a==192&&b==168)||(a==100&&b>=64&&b<=127)))return null;
        String scheme=m.group(1).toLowerCase(Locale.ROOT);
        boolean tls=scheme.equals("https");
        int standard=tls?443:80;
        int port=m.group(6)==null?standard:Integer.parseInt(m.group(6));
        if(port<1||port>65535)return null;
        String root=scheme+"://"+a+"."+b+"."+octet[2]+"."+octet[3]+(port==standard?"":":"+port);
        return new Machine(name,root,tls,ip,port);
    }

    // A directory URL identifies a machine only. The app always contacts its own
    // TLS port and authenticates that service separately from any old web session.
    String pocketOrigin(){
        if(encrypted||port!=43773)return null;
        return "https://"+origin.substring("http://".length(),origin.lastIndexOf(':'))+":43774";
    }

    static Machine fromPocketOrigin(String name,String address){
        Machine endpoint=parse(name,address);
        if(endpoint==null||!endpoint.encrypted||endpoint.port!=43774)return null;
        return parse(name,"http://"+endpoint.origin.substring("https://".length(),
                endpoint.origin.lastIndexOf(':'))+":43773");
    }

    static Machine savedRoot(String name,String address){
        Machine pocket=fromPocketOrigin(name,address);
        return pocket!=null?pocket:parse(name,address);
    }

    static boolean canPairHost(String address){
        Machine host=parse("Host",address);
        // Keep the existing host and its isolated test port separate from all peer QR codes.
        return host!=null&&host.encrypted&&(host.port==43773||host.port==43916);
    }

    String conversation(){return origin+"/";}
    String scheduled(){return origin+"/settings/scheduled-tasks";}

    /** Connect only. No HTTP bytes, pairing material, cookies or app traffic are sent. */
    boolean portResponds(){
        int checkPort=pocketOrigin()!=null?43774:port;
        try(Socket socket=new Socket(Proxy.NO_PROXY)){
            socket.connect(new InetSocketAddress(InetAddress.getByAddress(ip),checkPort),1650);
            return true;
        }catch(Exception unavailable){return false;}
    }

    /** Only an explicit confirmation may hand a scanned, one-use URL to an external browser. */
    static final class Scan {
        final Machine target;
        private String oneTime;
        private Scan(Machine target,String token){
            this.target=target;
            this.oneTime=token;
        }
        boolean pairs(){return oneTime!=null;}
        void discard(){oneTime=null;}
        String consume(){
            String token=oneTime;
            discard();
            return token==null?null:target.origin+"/pair#token="+token;
        }
    }

    static Scan scan(String raw){
        if(raw==null||raw.length()>600)return null;
        Matcher match=PAIR.matcher(raw);
        boolean paired=match.matches();
        Machine target=parse("电脑",paired?match.group(1):raw);
        return target==null?null:new Scan(target,paired?match.group(2):null);
    }

    static int indexOf(List<Machine> items,String origin){
        for(int i=0;i<items.size();i++)if(items.get(i).origin.equals(origin))return i;
        return -1;
    }

    // A paired computer can suggest roots, never pairing links, credentials or actions.
    // Invalid responses leave the last good directory untouched. An empty one is valid.
    static String directory(Object[][] rows){
        if(rows==null||rows.length>LIMIT)return null;
        ArrayList<Machine> found=new ArrayList<>();
        for(Object[] row:rows){
            if(row==null||row.length!=2||!(row[0] instanceof String)||!(row[1] instanceof String))return null;
            String label=(String)row[0];
            if(label.length()>26||!label.equals(label.trim()))return null;
            Machine entry=parse(label,(String)row[1]);
            if(entry==null||indexOf(found,entry.origin)>=0)return null;
            for(Machine previous:found)if(previous.name.equalsIgnoreCase(entry.name))return null;
            found.add(entry);
        }
        return encode(found);
    }

    // A directory refresh never edits or replaces a phone's own shortcuts.
    static ArrayList<Machine> suggestions(String directory,List<Machine> saved){
        ArrayList<Machine> result=new ArrayList<>();
        for(Machine entry:decode(directory)){
            Machine root=savedRoot(entry.name,entry.origin);
            if(root!=null&&indexOf(saved,root.origin)<0&&indexOf(result,root.origin)<0)result.add(root);
        }
        return result;
    }

    /** Tabs and line breaks are forbidden in both fields. Unknown or malformed rows stay inert. */
    static String encode(List<Machine> items){
        StringBuilder out=new StringBuilder();
        for(Machine machine:items)out.append(machine.name).append('\t').append(machine.origin).append('\n');
        return out.toString();
    }

    static ArrayList<Machine> decode(String data){
        ArrayList<Machine> items=new ArrayList<>();
        if(data==null||data.length()>4096)return items;
        for(String row:data.split("\n")){
            int split=row.indexOf('\t');
            if(split<1)continue;
            Machine machine=parse(row.substring(0,split),row.substring(split+1));
            if(machine!=null&&indexOf(items,machine.origin)<0)items.add(machine);
            if(items.size()==LIMIT)break;
        }
        return items;
    }
}
