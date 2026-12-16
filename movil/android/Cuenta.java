package mx.isymarket.caja.demo;

import android.app.AlertDialog;
import android.text.InputFilter;
import android.text.InputType;
import android.view.WindowManager;
import android.widget.EditText;
import java.io.IOException;
import java.util.concurrent.*;
import org.json.JSONObject;

final class Cuenta {
    private final Pantalla screen;
    private final ExecutorService serial=Executors.newSingleThreadExecutor();
    private volatile String id="",email="";
    private volatile boolean busy,refreshing;
    private boolean dialogOpen;
    Cuenta(Pantalla screen){this.screen=screen;}
    void close(){serial.shutdownNow();}
    private boolean active(){return !id.isEmpty()&&id.equals(screen.prefs.getString("active",""));}
    private void report(String note){
        screen.emit("cuentaEstado",null,screen.prefs.contains("sesion"),note);
    }
    private void forget(){
        id="";email="";
        screen.vault.clear();
    }
    void account(String action){
        if(action.equals("me")){
            if(!refreshing)load("me","");
            return;
        }
        if(!screen.visible||dialogOpen)return;
        if(action.equals("logout")){
            if(!screen.prefs.contains("sesion"))return;
            show(screen.dialog("¿Cerrar sesión?","La tienda y los pedidos siguen aquí. Se detendrá la copia privada.")
                .setPositiveButton("Cerrar sesión",(d,i)->load("logout","")));
        }else if(action.equals("pair")&&!screen.prefs.contains("sesion")){
            EditText input=new EditText(screen.activity);
            input.setHint("8 dígitos");
            input.setInputType(InputType.TYPE_CLASS_NUMBER|InputType.TYPE_NUMBER_VARIATION_PASSWORD);
            input.setFilters(new InputFilter[]{new InputFilter.LengthFilter(8)});
            input.setImportantForAutofill(android.view.View.IMPORTANT_FOR_AUTOFILL_NO);
            AlertDialog dialog=show(screen.dialog("Vincular con la web",
                "En tu cuenta de práctica toca «Vincular mi iPhone». Ese código también funciona en Android. Usa solo tu propio código.")
                .setView(input).setNeutralButton("Abrir cuenta web",(d,i)->screen.open(Red.CENTRAL+"/"))
                .setPositiveButton("Vincular",null));
            dialog.getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
            dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(v->{
                String code=input.getText().toString();
                if(!code.matches("[0-9]{8}")){input.setError("Completa los ocho dígitos");return;}
                input.setText("");
                dialog.dismiss();
                load("pair",code);
            });
        }
    }
    private AlertDialog show(AlertDialog.Builder b){
        dialogOpen=true;
        AlertDialog d=b.create();
        d.setOnDismissListener(x->dialogOpen=false);
        d.show();
        return d;
    }
    private void load(String action,String code){
        boolean check=action.equals("me"),logout=action.equals("logout");
        if(check)refreshing=true;
        serial.execute(()->{
            try{
                String token=screen.vault.session();
                if(logout){
                    forget();
                    report("Sesión quitada de este teléfono.");
                    if(token!=null)Red.account("logout",token,new JSONObject());
                    return;
                }
                if(check&&token==null){report("");return;}
                if(!check&&token!=null)return;
                JSONObject body=new JSONObject();
                if(!check)body.put("code",code);
                JSONObject result;
                try{result=Red.account(action,token,body);}
                catch(IOException e){
                    if(!check||e instanceof Red.Status)throw e;
                    report("Conexión lenta. Consultando tu perfil otra vez…");
                    Thread.sleep(800);
                    result=Red.account(action,token,body);
                }
                JSONObject user=result.getJSONObject("user");
                String next=user.getString("id"), address=user.getString("email");
                JSONObject publicUser=new JSONObject().put("name",user.getString("name")).put("email",address);
                if(!check){
                    screen.prefs.edit().remove("active").commit();
                    screen.vault.link(result.getString("token"));
                }
                email=address;
                id=next;
                screen.emit("cuentaEstado",publicUser,true,"");
                state("",null);
            }catch(Red.Status e){
                if(e.code==401&&check)forget();
                report(e.code==429?"Espera dos minutos antes de volver a intentarlo.":
                    logout?"Sesión local cerrada. Comprueba tus sesiones desde la web.":
                    check?"Vuelve a vincular tu cuenta.":"Revisa el código o genera uno nuevo.");
            }catch(Exception e){
                if(logout)forget();
                report(logout?"Cerrada aquí. Revoca las sesiones en la web.":"No pudimos conectar. Revisa internet y actualiza tu perfil.");
            }finally{if(check)refreshing=false;}
        });
    }
    private void state(String note,JSONObject data){
        screen.emit("respaldoEstado",active(),busy,note,data);
    }
    void backup(String action,String shop){
        String account=id;
        if(account.isEmpty()||busy||!screen.visible)return;
        if(action.equals("read")){send(account,null,false);return;}
        if(shop.isEmpty()||Firma.bytes(shop).length>1600000){
            state("La copia supera 1.6 MB. Reduce el tamaño de las fotos.",null);return;
        }
        if(action.equals("auto")){
            if(active())send(account,shop,true);
            return;
        }
        if(!action.equals("manage")||dialogOpen)return;
        boolean enabled=active();
        AlertDialog.Builder dialog=screen.dialog(enabled?"Copia privada":"¿Sincronizar con esta cuenta?",
            email+"\n\nSe guardarán el catálogo, las fotos y los pedidos de práctica mientras usas la app. Solo el teléfono que creó la copia puede actualizarla. Tus ventas y pagos quedan fuera.")
            .setPositiveButton(enabled?"Actualizar ahora":"Activar y guardar",(d,i)->send(account,shop,false));
        if(enabled)dialog.setNeutralButton("Pausar sincronización",(d,i)->{
            if(account.equals(id)){
                screen.prefs.edit().remove("active").apply();
                state("En pausa. Se conserva la última copia.",null);
            }
        });
        show(dialog);
    }
    private void send(String account,String shop,boolean automatic){
        if(!account.equals(id)||busy||screen.destroyed)return;
        busy=true;
        serial.execute(()->{
            String note="No se pudo conectar. Vuelve a intentarlo en Cuenta.";
            JSONObject data=null;
            boolean announce=false;
            try{
                if(!account.equals(id)||screen.destroyed||automatic&&!active())return;
                String digest=shop==null?"":Firma.hash(Firma.bytes(shop));
                if(automatic&&digest.equals(screen.prefs.getString("hash."+id,"")))return;
                announce=true;
                state(shop==null?"Consultando…":"Guardando copia…",null);
                String token=screen.vault.session();
                if(shop==null){
                    data=Red.account("shop/read",token,new JSONObject().put("id",id));
                    note=active()?"Sincronización activada.":"";
                }else{
                    Firma signer=screen.vault.signer();
                    long version=screen.prefs.getLong("v."+id,0);
                    JSONObject request=new JSONObject().put("shop",shop).put("writer",signer.writer())
                        .put("signature",signer.backup(id,version,shop)).put("version",version);
                    long next=Red.account("shop/save",token,request).getLong("version");
                    if(!screen.prefs.edit().putString("active",id).putLong("v."+id,next)
                        .putString("hash."+id,digest).commit())throw new IOException();
                    note="Copia guardada en tu cuenta.";
                }
            }catch(Red.Status e){
                if(e.code==401){forget();report("Sesión vencida. Vuelve a vincular.");}
                else if(e.code==409)note="Otro teléfono creó la copia o existe una versión más reciente. Puedes consultarla en Ver mi copia.";
                else if(e.code==422||e.code==413)note="Revisa el menú, los pedidos y el tamaño de las fotos.";
                else if(e.code==429)note="Espera dos minutos y vuelve a intentar.";
            }catch(Exception e){note="No se pudo completar la copia. Comprueba la conexión y vuelve a intentarlo.";}
            finally{
                busy=false;
                if(announce&&account.equals(id))state(note,screen.visible?data:null);
            }
        });
    }
}
