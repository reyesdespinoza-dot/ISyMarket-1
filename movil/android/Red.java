package mx.isymarket.caja.demo;

import java.io.*;
import java.net.URL;
import java.util.Map;
import javax.net.ssl.HttpsURLConnection;
import org.json.JSONObject;
import static java.nio.charset.StandardCharsets.UTF_8;

final class Red {
    static final String CENTRAL="https://isymarket-cuentas-practica.danielbaanksyy.workers.dev";
    private static final String CONTROL="https://isymarket-permanente.danielbaanksyy.workers.dev/control";
    static final String PUBLIC="https://hornodemiga.netlify.app/";
    static final class Status extends IOException {
        final int code;
        Status(int code){this.code=code;}
    }
    static JSONObject account(String action,String token,JSONObject body) throws Exception {
        if(!action.matches("pair|me|logout|shop/read|shop/save"))throw new IllegalArgumentException();
        if(token==null&&!action.equals("pair"))throw new Status(401);
        return post(CENTRAL+"/"+action,token,Firma.bytes(body.toString()),null);
    }
    static JSONObject control(Firma signer,JSONObject payload) throws Exception {
        byte[] body=Firma.bytes(payload.toString());
        return post(CONTROL,null,body,signer.control(body));
    }
    private static JSONObject post(String url,String token,byte[] body,Map<String,String> signature) throws Exception {
        HttpsURLConnection req=(HttpsURLConnection)new URL(url).openConnection();
        try {
            req.setConnectTimeout(15000);
            req.setReadTimeout(25000);
            req.setInstanceFollowRedirects(false);
            req.setUseCaches(false);
            req.setRequestMethod("POST");
            req.setDoOutput(true);
            req.setFixedLengthStreamingMode(body.length);
            req.setRequestProperty("Content-Type","application/json");
            if(token!=null)req.setRequestProperty("Authorization","Bearer "+token);
            if(signature!=null)signature.forEach(req::setRequestProperty);
            try(OutputStream stream=req.getOutputStream()){stream.write(body);}
            int code=req.getResponseCode();
            if(code!=200)throw new Status(code);
            try(InputStream stream=req.getInputStream()){
                ByteArrayOutputStream result=new ByteArrayOutputStream();
                byte[] chunk=new byte[8192];
                for(int n;(n=stream.read(chunk))!=-1;){
                    if(result.size()+n>2500000)throw new IOException();
                    result.write(chunk,0,n);
                }
                return new JSONObject(new String(result.toByteArray(),UTF_8));
            }
        } finally {req.disconnect();}
    }
}
