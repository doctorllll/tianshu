package cn.tianshu.pocket;

import com.google.zxing.BarcodeFormat;
import com.google.zxing.BinaryBitmap;
import com.google.zxing.RGBLuminanceSource;
import com.google.zxing.common.BitMatrix;
import com.google.zxing.common.HybridBinarizer;
import com.google.zxing.qrcode.QRCodeReader;
import com.google.zxing.qrcode.QRCodeWriter;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

/** JDK-only test. Uses synthetic inputs and a QR roundtrip in memory. Never opens a socket. */
public final class MachineTest {
    private static int assertions;

    private static void check(boolean ok,String invariant){
        assertions++;
        if(!ok)throw new AssertionError(invariant);
    }

    private static String readQr(String input) throws Exception {
        final int size=330;
        BitMatrix matrix=new QRCodeWriter().encode(input,BarcodeFormat.QR_CODE,size,size);
        int[] pixels=new int[size*size];
        for(int y=0;y<size;y++)for(int x=0;x<size;x++)
            pixels[y*size+x]=matrix.get(x,y)?0xff000000:0xffffffff;
        RGBLuminanceSource image=new RGBLuminanceSource(size,size,pixels);
        return new QRCodeReader().decode(new BinaryBitmap(new HybridBinarizer(image))).getText();
    }

    public static void main(String[] args) throws Exception {
        String base="http://10.214.55.7:43773";
        String another="https://172.23.0.56";
        String testKey="TestKey_0-testing";
        String pair=base+"/pair#token="+testKey;
        Machine a=Machine.parse("工作站 A",base);
        Machine b=Machine.parse("电脑 B",another+":443/");
        check(a!=null&&!a.encrypted&&a.origin.equals(base),"private origin");
        String pocket="https://10.214.55.7:43774";
        check(pocket.equals(a.pocketOrigin()),"existing directory target opens dedicated TLS service");
        check(Machine.savedRoot("A",pocket+"/").origin.equals(base),"TLS QR and saved root match");
        check(Machine.fromPocketOrigin("A",pocket).origin.equals(base),"peer QR roundtrip");
        check(Machine.suggestions(Machine.encode(Arrays.asList(Machine.parse("A",pocket))),
                Arrays.asList(a)).isEmpty(),"TLS address does not duplicate a saved computer");
        check(Machine.fromPocketOrigin("A",base)==null,"no cleartext peer pairing");
        check(Machine.fromPocketOrigin("A",pocket+"/pair#token=abc")==null,"no pairing URL as peer root");
        check(Machine.fromPocketOrigin("A","https://example.org:43774")==null,"no public relay as peer");
        check(b.pocketOrigin()==null,"no port guessing on other shortcuts");
        check(!Machine.canPairHost(pocket)&&!Machine.canPairHost(base),"peer cannot overwrite the host");
        check(Machine.canPairHost("https://10.214.55.7:43773"),"existing host kept");
        check(!Machine.canPairHost("https://10.214.55.7:43773?x=1"),"host must be an origin");
        check(!Machine.canPairHost("https://10.214.55.7:43774/"),"no peer accepted as host");
        check(b!=null&&b.encrypted&&b.origin.equals(another),"TLS normalization");
        check(Machine.parse("C","HTTP://192.168.1.5:80").origin.equals("http://192.168.1.5"),"canonical HTTP");
        check(Machine.parse("bad\ntext",base)==null&&Machine.parse("xx\tzz",base)==null,"label boundaries");
        check(Machine.parse("  ",base)==null&&Machine.parse("\u202Eincorrect",base)==null,"unsafe labels");
        check(Machine.parse("x",pair)==null&&Machine.scan(testKey)==null,"pairing is not a saved address");
        check(Machine.scan(null)==null&&Machine.parse("A",null)==null,"null");
        for(String good:new String[]{"10.255.0.8","172.16.12.4","172.31.1.3","192.168.2.1","100.64.2.1","100.127.1.5"}){
            check(Machine.scan("https://"+good+":65535/")!=null,"private range");
            check(Machine.scan("http://"+good+":1/pair#token=abc")!=null,"short token");
        }
        for(String bad:new String[]{
                "", "tel:123","file:///etc","//10.1.2.3/","https://example.org/","http://localhost:123",
                "http://192.169.1.1","http://172.15.1.1","http://172.32.1.1","http://100.128.2.4",
                "http://100.63.2.4","http://169.254.169.254","https://0.0.0.0","https://127.0.0.1",
                "http://10.1.2.3@foo","http://evil@10.1.2.3","http://10.1.2.3%20","http://10.0.0.1.",
                "http://010.1.1.1","http://10.01.1.1","http://10.111.1.333","http://10.1.2.3:65536",
                "https://10.1.2.3:099","http://10.1.2.3:0","http://10.2.2.2:","http://10.1.1",
                "http://167772161","http://0xa000001","http://[::1]","http://[::ffff:10.1.2.3]",
                "https://10.1.2.3.example.org/","https://10.1.2.3\\/evil","https://10.1.2.3%2F",
                "intent://10.1.2.3","ts1:{}","javascript:1","data:text/html,1",
                base+"\r\n"," "+base,base+"/../pair#token=a",base+"#token=a",base+"/pair?token=x",
                base+"/pair#token=",base+"/pair#token=x&next=abc",base+"/pair#token=%2F",base+"//",
                base+"/pair#token=ok#more",base+"/pair#token=a b",base+"/other",base+"/?q=x",
                base+"/pair#token="+new String(new char[513]).replace('\0','a')}){
            check(Machine.scan(bad)==null&&Machine.parse("bad",bad)==null,"unsafe source rejected");
        }

        Machine.Scan qr=Machine.scan(readQr(pair));
        check(qr!=null&&qr.pairs()&&qr.target.origin.equals(base),"QR roundtrip");
        check(!qr.toString().contains(testKey),"no secret stringification");
        check(qr.target.conversation().equals(base+"/"),"browser conversation bound to machine");
        check(qr.target.scheduled().equals(base+"/settings/scheduled-tasks"),"scheduled route");
        check(b.scheduled().equals(another+"/settings/scheduled-tasks"),"independent second origin");
        String rows=Machine.encode(Arrays.asList(a,b,qr.target));
        check(!rows.contains(testKey)&&!rows.contains("/pair")&&!rows.contains("#"),"token-free storage");
        List<Machine> result=Machine.decode(rows);
        check(result.size()==2&&Machine.indexOf(result,base)==0&&Machine.indexOf(result,another)==1,"deduplication");
        check(Machine.decode("unsafe\t"+pair+"\npublic\thttps://example.org\n").isEmpty(),"reject damaged preferences");
        check(qr.consume().equals(pair)&&qr.consume()==null&&!qr.pairs(),"single use");
        Machine.Scan aborted=Machine.scan(pair);
        aborted.discard();
        check(aborted.consume()==null,"cancellation");
        Machine.Scan origin=Machine.scan(readQr(base+"/"));
        check(!origin.pairs()&&origin.consume()==null,"plain root QR");
        check(Machine.scan(readQr("http://example.org/pair#token=synthetic"))==null,"public QR");
        StringBuilder many=new StringBuilder();
        for(int i=1;i<40;i++)many.append("Test ").append(i).append("\thttp://192.168.0.").append(i).append('\n');
        check(Machine.decode(many.toString()).size()==Machine.LIMIT,"bounded list");
        // Simulate the only fields accepted from a pinned /pocket/resume response.
        Object[] hostA={"测试设备 A",base+"/"};
        Object[] hostB={"测试设备 B",another};
        String known=Machine.directory(new Object[][]{hostA,hostB});
        check(known!=null&&Machine.decode(known).size()==2,"trusted directory with two roots");
        check(!known.contains("token")&&!known.contains("#")&&!known.contains("pair"),"offline cache holds no URL payload");
        ArrayList<Machine> saved=new ArrayList<>();
        saved.add(a);
        List<Machine> pending=Machine.suggestions(known,saved);
        check(pending.size()==1&&pending.get(0).origin.equals(another),"only new roots appear");
        check(saved.size()==1&&saved.get(0).name.equals("工作站 A"),"phone labels stay local");
        check(Machine.suggestions(known,Machine.decode(Machine.encode(saved))).size()==1,"offline restart");
        saved.add(b);
        check(Machine.suggestions(known,saved).isEmpty(),"accepted roots leave the suggestion list");
        check(Machine.suggestions("",saved).isEmpty()&&saved.size()==2,"empty sync preserves saved peers");
        check(Machine.directory(new Object[0][0]).equals(""),"valid empty list");
        check(Machine.directory(null)==null,"old host without a directory");
        check(Machine.directory(new Object[Machine.LIMIT+1][2])==null,"oversized list rejected");
        for(Object[] invalid:new Object[][]{
                null,{},{"测试设备 C"},{"C",another,"extra"},{"C",null},{42,another},{"C",true},
                {"测试设备 a",another},{"C",base},{"C",pair},{"C",base+"/settings/scheduled-tasks"},
                {"C","https://example.org:443/"},{"C","http://127.0.0.1/"},{"C","http://10.1.1.1:123?credential=example"},
                {"C","http://user:pass@10.1.1.1:123"},{"C","https://100.128.0.2/"},{"C",base+"#token=x"},
                {"C\tbad",another},{" C",another},{"C\n",another},{"C\u202Etext",another}
        }){
            check(Machine.directory(new Object[][]{hostA,invalid})==null,"invalid or ambiguous directory never replaces cache");
        }
        Object[][] full=new Object[Machine.LIMIT][2];
        for(int i=0;i<full.length;i++){
            full[i][0]="机器 "+i;
            full[i][1]="http://192.168.20."+(i+1)+":43773";
        }
        check(Machine.decode(Machine.directory(full)).size()==Machine.LIMIT,"allowed directory size");
        System.out.println("Machine and in-memory QR tests passed: "+assertions+" assertions");
    }
}
