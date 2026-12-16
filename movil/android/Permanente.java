package mx.isymarket.caja.demo;

import android.content.*;
import android.os.PersistableBundle;
import java.util.concurrent.*;
import org.json.*;

final class Permanente {
    private final Pantalla screen;
    private final ExecutorService serial=Executors.newSingleThreadExecutor();
    private volatile boolean open,collecting;
    private String identity="";
    private final Runnable poll=new Runnable(){
        @Override public void run(){
            if(screen.destroyed||!screen.visible||!open)return;
            collect();
            screen.main.postDelayed(this,15000);
        }
    };
    Permanente(Pantalla screen){this.screen=screen;}
    void pause(){screen.main.removeCallbacks(poll);}
    void close(){pause();serial.shutdownNow();}
    void resume(){
        if(screen.ready&&screen.prefs.getBoolean("enrolled",false))run("consultar","");
    }
    private void alert(JSONObject info,String note,boolean done){
        JSONObject alerts=info.optJSONObject("alerts");
        screen.emit("avisosEstado",alerts==null?new JSONObject():alerts,note,done);
    }
    private void report(String error,boolean published){
        try{
            screen.emit("tiendaPermanente",new JSONObject().put("identity",error.isEmpty()?"":identity)
                .put("open",open).put("host","hornodemiga.netlify.app").put("error",error).put("published",published));
        }catch(JSONException ignored){}
    }
    private void copyCode(String code){
        if(!screen.visible||!code.matches("[0-9a-f]{24}")){
            alert(new JSONObject(),"Vuelve a solicitar el código en primer plano.",true);return;
        }
        ClipboardManager clipboard=screen.activity.getSystemService(ClipboardManager.class);
        ClipData clip=ClipData.newPlainText("Avisos ISyMarket",code);
        PersistableBundle extras=new PersistableBundle();
        extras.putBoolean("android.content.extra.IS_SENSITIVE",true);
        clip.getDescription().setExtras(extras);
        clipboard.setPrimaryClip(clip);
        alert(new JSONObject(),"Código copiado. Caduca en 10 minutos. Pégalo en Avisos.",true);
        screen.open(Red.PUBLIC+"avisos/");
    }
    void run(String action,String menu){
        if(action.equals("@share")){
            if(open)screen.share(Red.PUBLIC);
            return;
        }
        if(!action.matches("publicar|pausar|consultar|activarAvisos|quitarAvisos"))return;
        if(!screen.ready&&action.equals("consultar")&&!screen.prefs.getBoolean("enrolled",false))return;
        boolean alerts=action.endsWith("Avisos");
        serial.execute(()->{
            try{
                Firma signer=screen.vault.signer();
                identity=signer.identity();
                JSONObject info=Red.control(signer,new JSONObject().put("action","consultar"));
                if(!info.getString("host").equals("hornodemiga.netlify.app"))throw new Red.Status(403);
                screen.prefs.edit().putBoolean("enrolled",true).apply();
                if(!action.equals("consultar")){
                    if(!screen.visible||screen.destroyed)throw new IllegalStateException();
                    JSONObject body=new JSONObject().put("action",action).put("rev",info.getLong("rev"));
                    if(action.equals("publicar")){
                        if(Firma.bytes(menu).length>2400000)throw new Red.Status(422);
                        body.put("menu",new JSONObject(menu));
                    }
                    info=Red.control(signer,body);
                }
                open=info.getBoolean("open");
                alert(info,action.equals("quitarAvisos")?"Avisos desactivados.":"",action.equals("quitarAvisos"));
                if(action.equals("activarAvisos")){
                    String code=info.getString("code");
                    screen.ui(()->copyCode(code));
                }
                report("",action.equals("publicar"));
                screen.ui(()->{pause();if(open)poll.run();else collect();});
            }catch(Exception e){
                int status=e instanceof Red.Status?((Red.Status)e).code:0;
                if(status==403){
                    open=false;
                    screen.prefs.edit().remove("enrolled").apply();
                }
                String note=status==403?"Este Android aún no está autorizado para el enlace permanente. Puedes compartir por Wi-Fi.":
                    status==409?"El menú cambió. Actualiza antes de volver a publicar.":
                    status==422?"Revisa los productos y el tamaño de las fotos.":"Revisa tu conexión y toca Actualizar en Pedidos.";
                if(alerts)alert(new JSONObject(),note,true);
                report(note,false);
            }
        });
    }
    private void collect(){
        if(collecting||!screen.visible)return;
        collecting=true;
        screen.number("cursorPedidos",null,()->true,cursor->{
            if(!screen.visible||screen.destroyed){collecting=false;return;}
            serial.execute(()->{
                try{
                    JSONObject info=Red.control(screen.vault.signer(),new JSONObject().put("action","recibir").put("cursor",cursor));
                    alert(info,"",false);
                    if(open!=info.getBoolean("open")){open=info.getBoolean("open");report("",false);}
                    JSONArray orders=info.getJSONArray("orders");
                    screen.ui(()->adopt(orders,0,cursor));
                }catch(Exception e){
                    collecting=false;
                    report("Revisa la conexión y toca Actualizar en Pedidos.",false);
                }
            });
        });
    }
    private void adopt(JSONArray orders,int i,int cursor){
        if(!screen.visible||i>=orders.length()){collecting=false;return;}
        JSONObject row=orders.optJSONObject(i);
        if(row==null||row.optInt("seq")<=cursor){collecting=false;return;}
        screen.number("adoptarPedido",row.toString(),()->true,n->{
            if(n>0&&n==row.optInt("number"))adopt(orders,i+1,row.optInt("seq"));
            else{collecting=false;report("Hay pedidos en espera. Comprueba el espacio y actualiza.",false);}
        });
    }
}
