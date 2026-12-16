package mx.isymarket.caja.demo;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.nfc.NfcAdapter;
import android.os.Bundle;
import android.net.Uri;
import android.content.ActivityNotFoundException;
import java.util.Collections;
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import android.webkit.*;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.util.ArrayList;
import org.json.JSONObject;

public final class Caja extends Activity {
    private static final String LOCAL="https://appassets.androidplatform.net/";
    private WebView web;
    private SpeechRecognizer speech;
    private String active;
    private Pantalla screen;
    private Cuenta cuenta;
    private MenuWifi wifi;
    private EnVivo vivo;
    private Permanente permanente;
    private ValueCallback<Uri[]> picker;
    private boolean pendingOrders;
    private static final String INDEX=LOCAL+"index.html";
    private void orders(Intent intent){
        if(Intent.ACTION_VIEW.equals(intent.getAction())&&"isymarket-caja://pedidos".equals(intent.getDataString()))
            pendingOrders=true;
        if(pendingOrders&&screen.ready){
            pendingOrders=false;
            screen.emit("abrirPedidos");
            permanente.resume();
        }
    }
    @Override protected void onNewIntent(Intent intent){super.onNewIntent(intent);orders(intent);}

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        web=new WebView(this);
        screen=new Pantalla(this,web);
        cuenta=new Cuenta(screen);
        permanente=new Permanente(screen);
        wifi=new MenuWifi(screen);
        vivo=new EnVivo(screen);
        web.setBackgroundColor(Color.rgb(7,62,53));
        // WebView ignores its own padding for fixed HTML controls on Android 15.
        android.widget.FrameLayout viewport=new android.widget.FrameLayout(this);
        viewport.setBackgroundColor(Color.rgb(7,62,53));
        viewport.addView(web);
        viewport.setOnApplyWindowInsetsListener((v,insets)->{
            v.setPadding(insets.getSystemWindowInsetLeft(),insets.getSystemWindowInsetTop(),
                insets.getSystemWindowInsetRight(),insets.getSystemWindowInsetBottom());
            return insets.consumeSystemWindowInsets();
        });
        WebSettings prefs=web.getSettings();
        prefs.setJavaScriptEnabled(true);
        prefs.setDomStorageEnabled(true);
        prefs.setAllowFileAccess(false);
        prefs.setAllowContentAccess(false);
        prefs.setBlockNetworkLoads(true);
        web.setWebChromeClient(new WebChromeClient(){
            @Override public boolean onShowFileChooser(WebView v,ValueCallback<Uri[]> callback,FileChooserParams params){
                if(!INDEX.equals(v.getUrl())||picker!=null)return false;
                picker=callback;
                Intent open=new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("image/*");
                try{startActivityForResult(open,18);}
                catch(ActivityNotFoundException e){picker=null;callback.onReceiveValue(null);}
                return true;
            }
        });
        web.setWebViewClient(new WebViewClient(){
            @Override public void onPageFinished(WebView view,String url){
                if(INDEX.equals(url)){
                    screen.ready=true;
                    orders(getIntent());
                    permanente.resume();
                }
            }
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest r){ return true; }
            @Override public WebResourceResponse shouldInterceptRequest(WebView view,WebResourceRequest r){
                String uri=r.getUrl().toString();
                if(uri.startsWith(LOCAL) && r.getMethod().equals("GET")){
                    String file=uri.substring(LOCAL.length());
                    if(file.matches("[A-Za-z0-9_-]+\\.[a-z0-9]+")){
                        String type=file.endsWith(".js")?"text/javascript":file.endsWith(".css")?"text/css":
                            file.endsWith(".svg")?"image/svg+xml":file.endsWith(".jpg")?"image/jpeg":file.endsWith(".png")?"image/png":
                            file.endsWith(".woff2")?"font/woff2":file.endsWith(".mp3")?"audio/mpeg":
                            file.endsWith(".webmanifest")?"application/manifest+json":"text/html";
                        try{
                            WebResourceResponse response=new WebResourceResponse(type,null,getAssets().open(file));
                            if(file.equals("index.html"))response.setResponseHeaders(Collections.singletonMap(
                                "Content-Security-Policy","default-src 'self'; connect-src 'none'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'"));
                            return response;
                        }
                        catch(IOException ignored){}
                    }
                }
                return new WebResourceResponse("text/plain","UTF-8",404,"Not Found",null,new ByteArrayInputStream(new byte[0]));
            }
        });
        web.addJavascriptInterface(new Bridge(),"CajaAndroid");
        setContentView(viewport);
        web.loadUrl(LOCAL+"index.html");
    }

    private final class Bridge {
        private void post(Runnable action){
            screen.ui(()->{if(INDEX.equals(web.getUrl()))action.run();});
        }
        @JavascriptInterface public void cuenta(String action){post(()->cuenta.account(action));}
        @JavascriptInterface public void respaldo(String action,String body){post(()->cuenta.backup(action,body));}
        @JavascriptInterface public void tienda(String menu){post(()->wifi.start(menu));}
        @JavascriptInterface public void vivo(String slug,String menu){post(()->vivo.start(slug,menu));}
        @JavascriptInterface public void permanente(String action,String menu){post(()->permanente.run(action,menu));}
        @JavascriptInterface public void avisos(String action){post(()->permanente.run(action,""));}
        @JavascriptInterface public String nfc(){
            NfcAdapter a=NfcAdapter.getDefaultAdapter(Caja.this);
            return a==null?"none":a.isEnabled()?"on":"off";
        }
        @JavascriptInterface public void cancel(){runOnUiThread(Caja.this::stopVoice);}
        @JavascriptInterface public void listen(String id){
            if(id==null||!id.matches("[0-9]{1,10}"))return;
            runOnUiThread(()->{
                stopVoice();
                active=id;
                if(checkSelfPermission(Manifest.permission.RECORD_AUDIO)==PackageManager.PERMISSION_GRANTED)startVoice();
                else requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO},7);
            });
        }
    }
    @Override public void onRequestPermissionsResult(int code,String[] names,int[] results){
        super.onRequestPermissionsResult(code,names,results);
        if(code!=7||active==null)return;
        if(results.length==1 && results[0]==PackageManager.PERMISSION_GRANTED)startVoice();
        else deliver(null,"error");
    }
    private void stopVoice(){
        active=null;
        if(speech!=null){
            SpeechRecognizer old=speech;
            speech=null;
            old.cancel();
            old.destroy();
        }
    }
    private void deliver(Bundle result,String stage){
        if(active==null)return;
        ArrayList<String> values=result==null?null:result.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
        String text=values==null||values.isEmpty()?"":values.get(0);
        web.evaluateJavascript("window.dictado && window.dictado("+JSONObject.quote(active)+","+
            JSONObject.quote(text)+","+JSONObject.quote(stage)+")",null);
        if(!stage.equals("partial"))stopVoice();
    }
    private void startVoice(){
        if(!SpeechRecognizer.isRecognitionAvailable(this)){ deliver(null,"error"); return; }
        try{
            final SpeechRecognizer current=SpeechRecognizer.createSpeechRecognizer(this);
            speech=current;
            current.setRecognitionListener(new RecognitionListener(){
                public void onPartialResults(Bundle b){if(speech==current)deliver(b,"partial");}
                public void onResults(Bundle b){if(speech==current)deliver(b,"final");}
                public void onError(int n){if(speech==current)deliver(null,"error");}
                public void onReadyForSpeech(Bundle b){}
                public void onBeginningOfSpeech(){}
                public void onRmsChanged(float n){}
                public void onBufferReceived(byte[] a){}
                public void onEndOfSpeech(){}
                public void onEvent(int n,Bundle b){}
            });
            Intent i=new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
            i.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL,RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
            i.putExtra(RecognizerIntent.EXTRA_LANGUAGE,"es-MX");
            i.putExtra(RecognizerIntent.EXTRA_MAX_RESULTS,1);
            i.putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS,true);
            current.startListening(i);
        }catch(RuntimeException e){deliver(null,"error");}
    }
    @Override protected void onActivityResult(int request,int result,Intent data){
        super.onActivityResult(request,result,data);
        if(request!=18||picker==null)return;
        Uri uri=data!=null&&result==RESULT_OK?data.getData():null;
        ValueCallback<Uri[]> callback=picker;
        picker=null;
        boolean ok=false;
        try{
            if(uri!=null&&"content".equals(uri.getScheme())){
                String type=getContentResolver().getType(uri);
                ok=type!=null&&type.startsWith("image/");
            }
        }catch(SecurityException ignored){}
        callback.onReceiveValue(ok?new Uri[]{uri}:null);
    }
    @Override protected void onStart(){super.onStart();screen.visible=true;permanente.resume();}
    @Override protected void onStop(){
        screen.visible=false;stopVoice();wifi.stop();vivo.stop("");permanente.pause();super.onStop();
    }
    @Override protected void onDestroy(){
        screen.destroyed=true;stopVoice();wifi.close();vivo.close();permanente.close();cuenta.close();
        if(picker!=null)picker.onReceiveValue(null);
        web.removeJavascriptInterface("CajaAndroid");web.destroy();super.onDestroy();
    }
    @Override public void onBackPressed(){
        web.evaluateJavascript("window.cerrarModal && window.cerrarModal()",r->{if(!"true".equals(r))finish();});
    }
}
