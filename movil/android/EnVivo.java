package mx.isymarket.caja.demo;

import android.view.WindowManager;
import java.net.URI;
import java.util.Map;
import java.util.concurrent.*;
import javax.net.ssl.SSLParameters;
import org.java_websocket.client.WebSocketClient;
import org.java_websocket.drafts.Draft_6455;
import org.java_websocket.handshake.ServerHandshake;
import org.json.JSONObject;

/** Ephemeral public menu. The relay is restricted to one enrolled device. */
final class EnVivo {
    private static final String HOST="isymarket-vivo.danielbaanksyy.workers.dev";
    private final Pantalla screen;
    private final ExecutorService serial=Executors.newSingleThreadExecutor();
    private WebSocketClient client;
    private String link="",identity="";
    private int attempt;
    EnVivo(Pantalla screen){this.screen=screen;}
    void close(){stop("");serial.shutdownNow();}
    void stop(String reason){
        attempt++;
        boolean notify=client!=null||!reason.isEmpty();
        if(client!=null)client.close();
        client=null;link="";
        screen.activity.getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        if(notify)screen.emit("enVivo","",reason,identity);
    }
    void start(String slug,String menu){
        if(slug.equals("@share")){if(!link.isEmpty())screen.share(link);return;}
        stop("");
        if(slug.isEmpty()){screen.emit("enVivo","","","");return;}
        if(!screen.visible||slug.length()<3||slug.length()>40||!slug.matches("[a-z0-9]+(-[a-z0-9]+)*")||Firma.bytes(menu).length>2500000){
            stop("Revisa el enlace y el tamaño del menú.");return;
        }
        int current=attempt;
        serial.execute(()->{
            try{
                Firma signer=screen.vault.signer();
                Map<String,String> headers=signer.live(slug);
                screen.ui(()->{
                    if(current!=attempt||!screen.visible)return;
                    identity=signer.identity();
                    connect(current,slug,headers,menu);
                });
            }catch(Exception e){screen.ui(()->{if(current==attempt)stop("No se pudo firmar la solicitud.");});}
        });
    }
    private void connect(int current,String slug,Map<String,String> headers,String menu){
        client=new WebSocketClient(URI.create("wss://"+HOST+"/"+slug+"/conexion"),new Draft_6455(),headers,12000){
            @Override protected void onSetSSLParameters(SSLParameters params){
                params.setEndpointIdentificationAlgorithm("HTTPS");
            }
            @Override public void onOpen(ServerHandshake response){}
            @Override public void onClose(int code,String text,boolean remote){failed();}
            @Override public void onError(Exception e){failed();}
            private void failed(){
                screen.ui(()->{if(current==attempt)stop("Revisa la conexión y la autorización de este teléfono.");});
            }
            private void answer(String value){
                if(current!=attempt||!isOpen())return;
                try{send(value);}catch(RuntimeException e){failed();}
            }
            @Override public void onMessage(String text){
                if(text.length()>4096)return;
                screen.ui(()->{
                    if(current!=attempt||!screen.visible)return;
                    try{
                        JSONObject packet=new JSONObject(text);
                        String type=packet.getString("type");
                        if(type.equals("ready")){
                            link="https://"+HOST+"/"+slug+"/";
                            screen.activity.getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                            screen.emit("enVivo",link,"",identity);
                            return;
                        }
                        String id=packet.getString("id");
                        if(link.isEmpty()||!id.matches("[A-Fa-f0-9-]{36}"))return;
                        if(type.equals("menu"))answer(id+"\n"+menu);
                        if(type.equals("order")){
                            String body=packet.getString("body");
                            if(Firma.bytes(body).length<=1024)
                                screen.number("recibirPedido",body,()->current==attempt,n->answer(id+"\n"+n));
                        }
                    }catch(Exception ignored){}
                });
            }
        };
        client.setConnectionLostTimeout(30);
        client.connect();
        screen.main.postDelayed(()->{
            if(current==attempt&&link.isEmpty())stop("No se pudo conectar. Prueba el menú por Wi-Fi.");
        },15000);
    }
}
