package mx.isymarket.caja.demo;

import android.app.AlertDialog;
import android.content.*;
import android.net.Uri;
import android.os.*;
import android.webkit.WebView;
import org.json.JSONArray;
import java.util.function.BooleanSupplier;
import java.util.function.IntConsumer;

/** All method names are native constants. The WebView receives data, never credentials. */
final class Pantalla {
    final Caja activity;
    final WebView web;
    final Handler main=new Handler(Looper.getMainLooper());
    final SharedPreferences prefs;
    final Boveda vault;
    volatile boolean destroyed,visible;
    boolean ready;
    Pantalla(Caja activity,WebView web){
        this.activity=activity;
        this.web=web;
        prefs=activity.getSharedPreferences("ism.pilot",0);
        vault=new Boveda(prefs);
    }
    void ui(Runnable r){main.post(()->{if(!destroyed)r.run();});}
    void emit(String name,Object... args){
        String json=new JSONArray(java.util.Arrays.asList(args)).toString()
            .replace("\u2028","\\u2028").replace("\u2029","\\u2029");
        ui(()->web.evaluateJavascript("window."+name+"?.(..."+json+")",null));
    }
    void number(String method,String body,BooleanSupplier valid,IntConsumer done){
        String value=body==null?"":org.json.JSONObject.quote(body);
        ui(()->{
            if(!visible||!valid.getAsBoolean()){done.accept(0);return;}
            web.evaluateJavascript("window."+method+"?.("+value+")",r->{
                int n=0;
                try{n=Integer.parseInt(r);}catch(Exception ignored){}
                done.accept(n);
            });
        });
    }
    void open(String url){
        if(!visible)return;
        try{activity.startActivity(new Intent(Intent.ACTION_VIEW,Uri.parse(url)));}
        catch(ActivityNotFoundException e){android.widget.Toast.makeText(activity,"Abre el enlace desde tu navegador.",1).show();}
    }
    void share(String url){
        if(visible)activity.startActivity(Intent.createChooser(new Intent(Intent.ACTION_SEND)
            .setType("text/plain").putExtra(Intent.EXTRA_TEXT,url),"Compartir tienda"));
    }
    AlertDialog.Builder dialog(String title,String text){
        return new AlertDialog.Builder(activity).setTitle(title).setMessage(text).setNegativeButton("Cancelar",null);
    }
}
