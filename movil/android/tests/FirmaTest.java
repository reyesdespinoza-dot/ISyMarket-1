package mx.isymarket.caja.demo;

import java.security.*;
import java.security.spec.X509EncodedKeySpec;
import java.util.*;

public final class FirmaTest {
    private static void verify(Firma f,String msg,String signature) throws Exception {
        String prefix="302a300506032b6570032100";
        byte[] raw=Base64.getDecoder().decode(f.writer());
        byte[] header=HexFormat.of().parseHex(prefix);
        byte[] bytes=Arrays.copyOf(header,header.length+raw.length);
        System.arraycopy(raw,0,bytes,header.length,raw.length);
        Signature verifier=Signature.getInstance("Ed25519");
        verifier.initVerify(KeyFactory.getInstance("Ed25519").generatePublic(new X509EncodedKeySpec(bytes)));
        verifier.update(Firma.bytes(msg));
        if(!verifier.verify(Base64.getDecoder().decode(signature)))throw new AssertionError("protocol mismatch");
        verifier.update(Firma.bytes(msg+"!"));
        if(verifier.verify(Base64.getDecoder().decode(signature)))throw new AssertionError("tamper");
    }
    public static void main(String[] args)throws Exception{
        byte[] seed=new byte[32];
        new SecureRandom().nextBytes(seed);
        Firma f=new Firma(seed);
        String body="{\"name\":\"Café\"}";
        String digest=HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(Firma.bytes(body)));
        verify(f,"ISyMarket/shop/1\ncuenta\n3\n"+digest,f.backup("cuenta",3,body));
        Map<String,String> p=f.control(Firma.bytes(body)),live=f.live("miga");
        verify(f,"ISyMarket/permanente/1\n"+p.get("X-Date")+"\n"+p.get("X-Nonce")+"\n"+digest,p.get("X-Signature"));
        verify(f,"ISyMarket/v1\nmiga\n"+live.get("X-Date")+"\n"+live.get("X-Nonce"),live.get("X-Signature"));
        System.out.println("OK · Ed25519 copia, permanente, en vivo y rechazo de mensajes modificados");
    }
}
