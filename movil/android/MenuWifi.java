package mx.isymarket.caja.demo;

import android.net.*;
import java.io.*;
import java.net.*;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicLong;
import static java.nio.charset.StandardCharsets.US_ASCII;

/** Foreground only. Bind to the Wi-Fi interface, never all interfaces. */
final class MenuWifi {
    private static final Map<String,String> FILES=new HashMap<>();
    static {
        FILES.put("cliente.html","text/html; charset=utf-8");
        FILES.put("vitrina.js","text/javascript");
        for(String css:new String[]{"movil","centro"})FILES.put(css+".css","text/css");
        for(String font:new String[]{"inter","fraunces"})FILES.put("font-"+font+".woff2","font/woff2");
        for(String jpg:new String[]{"horno","cuernito","galleta","pan","rol"})FILES.put(jpg+".jpg","image/jpeg");
    }
    private final Pantalla screen;
    private final ThreadPoolExecutor workers=new ThreadPoolExecutor(4,4,10,TimeUnit.SECONDS,new ArrayBlockingQueue<>(12));
    private final AtomicLong last=new AtomicLong();
    private volatile ServerSocket server;
    MenuWifi(Pantalla screen){this.screen=screen;workers.allowCoreThreadTimeOut(true);}
    void stop(){
        ServerSocket old=server;server=null;
        if(old!=null){
            try{old.close();}catch(IOException ignored){}
            screen.emit("tiendaLocal","","");
        }
    }
    void close(){stop();workers.shutdownNow();}
    private InetAddress address() throws IOException {
        ConnectivityManager manager=screen.activity.getSystemService(ConnectivityManager.class);
        Network net=manager.getActiveNetwork();
        NetworkCapabilities cap=manager.getNetworkCapabilities(net);
        LinkProperties link=manager.getLinkProperties(net);
        if(cap!=null&&link!=null&&cap.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)
            &&!cap.hasTransport(NetworkCapabilities.TRANSPORT_VPN)){
            for(LinkAddress item:link.getLinkAddresses()){
                InetAddress ip=item.getAddress();
                if(ip instanceof Inet4Address&&ip.isSiteLocalAddress())return ip;
            }
        }
        throw new IOException();
    }
    void start(String menu){
        stop();
        if(menu.isEmpty())return;
        try{
            if(!screen.visible||Firma.bytes(menu).length>2500000)throw new IOException();
            InetAddress ip=address();
            ServerSocket socket=new ServerSocket(0,12,ip);
            server=socket;
            String host=ip.getHostAddress()+":"+socket.getLocalPort();
            String path="/"+UUID.randomUUID()+"/";
            screen.emit("tiendaLocal","http://"+host+path,"");
            new Thread(()->{
                try{
                    while(server==socket){
                        Socket peer=socket.accept();
                        try{workers.execute(()->handle(peer,socket,host,path,menu));}
                        catch(RejectedExecutionException e){peer.close();}
                    }
                }catch(IOException e){
                    screen.ui(()->{if(server==socket)stop();});
                }
            },"ISyMarket-WiFi").start();
        }catch(Exception e){screen.emit("tiendaLocal","","Conéctate a Wi-Fi y revisa los permisos de red local.");}
    }
    private static byte[] read(InputStream in,int size) throws IOException {
        byte[] b=new byte[size];
        new DataInputStream(in).readFully(b);
        return b;
    }
    private void handle(Socket peer,ServerSocket socket,String host,String prefix,String menu){
        try(Socket s=peer){
            if(server!=socket||!screen.visible||!s.getInetAddress().isSiteLocalAddress())return;
            s.setSoTimeout(3000);
            InputStream in=new BufferedInputStream(s.getInputStream());
            byte[] header=new byte[8192];
            int n=0;
            do{
                int next=in.read();
                if(next<0||n==header.length)return;
                header[n++]=(byte)next;
            }while(n<4||header[n-4]!=13||header[n-3]!=10||header[n-2]!=13||header[n-1]!=10);
            String[] lines=new String(header,0,n,US_ASCII).split("\r\n");
            String[] request=lines[0].split(" ");
            if(request.length!=3||!request[1].startsWith(prefix))return;
            Map<String,String> h=new HashMap<>();
            for(int i=1;i<lines.length;i++){
                int colon=lines[i].indexOf(':');
                if(colon<1||h.put(lines[i].substring(0,colon).toLowerCase(Locale.ROOT),lines[i].substring(colon+1).trim())!=null)return;
            }
            if(!host.equals(h.get("host"))||h.containsKey("transfer-encoding")||server!=socket||!screen.visible)return;
            String file=request[1].substring(prefix.length());
            if(request[0].equals("GET")){
                if(file.equals("menu.json")){send(s,"application/json",Firma.bytes(menu));return;}
                if(file.isEmpty())file="cliente.html";
                if(!FILES.containsKey(file))return;
                try(InputStream asset=screen.activity.getAssets().open(file)){
                    send(s,FILES.get(file),read(asset,asset.available()));
                }
            }else if(request[0].equals("POST")&&file.equals("pedido")&&("http://"+host).equals(h.get("origin"))
                &&"1".equals(h.get("x-mostrador"))&&"application/json".equals(h.get("content-type"))){
                int size=Integer.parseInt(h.get("content-length"));
                if(size<1||size>1024)return;
                String text=new String(read(in,size),java.nio.charset.StandardCharsets.UTF_8);
                long now=android.os.SystemClock.elapsedRealtime(),old=last.get();
                if(now-old<500||!last.compareAndSet(old,now))return;
                CompletableFuture<Integer> result=new CompletableFuture<>();
                screen.number("recibirPedido",text,()->server==socket,result::complete);
                int number=result.get(4,TimeUnit.SECONDS);
                if(number>0)send(s,"application/json",Firma.bytes("{\"number\":"+number+"}"));
            }
        }catch(Exception ignored){/* Close malformed or expired requests without retaining them. */}
    }
    private static void send(Socket socket,String type,byte[] body)throws IOException{
        OutputStream out=socket.getOutputStream();
        out.write(("HTTP/1.1 200 OK\r\nConnection: close\r\nContent-Type: "+type+"\r\nContent-Length: "+body.length+
            "\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\nReferrer-Policy: no-referrer\r\n"+
            "Content-Security-Policy: default-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'\r\n\r\n").getBytes(US_ASCII));
        out.write(body);out.flush();
    }
}
