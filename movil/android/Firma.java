package mx.isymarket.caja.demo;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;
import org.bouncycastle.math.ec.rfc8032.Ed25519;

/** The three protocols use different signed messages even when their device key is the same. */
final class Firma {
    private final byte[] seed;
    private final byte[] pub=new byte[32];

    Firma(byte[] seed) {
        if(seed.length!=32) throw new IllegalArgumentException();
        this.seed=seed;
        Ed25519.generatePublicKey(seed,0,pub,0);
    }
    static byte[] bytes(String s){return s.getBytes(StandardCharsets.UTF_8);}
    static String hash(byte[] data) {
        try {
            StringBuilder hex=new StringBuilder();
            for(byte b:MessageDigest.getInstance("SHA-256").digest(data))
                hex.append(Integer.toHexString((b & 255)+256).substring(1));
            return hex.toString();
        } catch(Exception impossible){throw new IllegalStateException(impossible);}
    }
    String identity(){return hash(pub).substring(0,32);}
    String writer(){return Base64.getEncoder().encodeToString(pub);}
    private String sign(String text) {
        byte[] msg=bytes(text),sig=new byte[64];
        Ed25519.sign(seed,0,msg,0,msg.length,sig,0);
        return Base64.getEncoder().encodeToString(sig);
    }
    String backup(String id,long version,String shop){
        return sign("ISyMarket/shop/1\n"+id+"\n"+version+"\n"+hash(bytes(shop)));
    }
    Map<String,String> control(byte[] payload){return headers(null,payload);}
    Map<String,String> live(String slug){return headers(slug,null);}
    private Map<String,String> headers(String slug,byte[] body) {
        String date=Long.toString(System.currentTimeMillis()/1000);
        String nonce=UUID.randomUUID().toString();
        String message=slug==null ?
          "ISyMarket/permanente/1\n"+date+"\n"+nonce+"\n"+hash(body) :
          "ISyMarket/v1\n"+slug+"\n"+date+"\n"+nonce;
        Map<String,String> h=new LinkedHashMap<>();
        h.put("X-Date",date);
        h.put("X-Nonce",nonce);
        h.put("X-Public",writer());
        h.put("X-Signature",sign(message));
        return h;
    }
}
