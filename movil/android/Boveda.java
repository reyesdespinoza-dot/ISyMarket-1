package mx.isymarket.caja.demo;

import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import java.security.KeyStore;
import java.security.SecureRandom;
import java.util.Base64;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import static java.nio.charset.StandardCharsets.UTF_8;

/** Only ciphertext and the nonce are persisted. A missing key never silently replaces a seller. */
final class Boveda {
    private static final String ALIAS="ism.practica.aes.v1";
    private final SharedPreferences prefs;
    Boveda(SharedPreferences p){prefs=p;}

    private SecretKey key() throws Exception {
        KeyStore store=KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        if(store.containsAlias(ALIAS))return (SecretKey)store.getKey(ALIAS,null);
        if(prefs.contains("firma")||prefs.contains("sesion"))throw new IllegalStateException();
        KeyGenerator gen=KeyGenerator.getInstance("AES","AndroidKeyStore");
        gen.init(new KeyGenParameterSpec.Builder(ALIAS,KeyProperties.PURPOSE_ENCRYPT|KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256).build());
        return gen.generateKey();
    }
    private byte[] read(String name) throws Exception {
        String saved=prefs.getString(name,null);
        if(saved==null)return null;
        String[] parts=saved.split(":");
        Cipher c=Cipher.getInstance("AES/GCM/NoPadding");
        c.init(Cipher.DECRYPT_MODE,key(),new GCMParameterSpec(128,Base64.getDecoder().decode(parts[0])));
        c.updateAAD(Firma.bytes(name));
        return c.doFinal(Base64.getDecoder().decode(parts[1]));
    }
    private void save(String name,byte[] secret) throws Exception {
        Cipher c=Cipher.getInstance("AES/GCM/NoPadding");
        c.init(Cipher.ENCRYPT_MODE,key());
        c.updateAAD(Firma.bytes(name));
        String data=Base64.getEncoder().encodeToString(c.getIV())+":"+Base64.getEncoder().encodeToString(c.doFinal(secret));
        if(!prefs.edit().putString(name,data).commit())throw new IllegalStateException();
    }
    synchronized Firma signer() throws Exception {
        byte[] seed=read("firma");
        if(seed==null){
            seed=new byte[32];
            new SecureRandom().nextBytes(seed);
            save("firma",seed);
        }
        return new Firma(seed);
    }
    synchronized String session() throws Exception {
        byte[] data=read("sesion");
        return data==null?null:new String(data,UTF_8);
    }
    synchronized void link(String token) throws Exception {
        if(!token.matches("ism_[A-Za-z0-9_-]{43}"))throw new IllegalArgumentException();
        save("sesion",Firma.bytes(token));
    }
    synchronized void clear(){
        prefs.edit().remove("sesion").remove("active").commit();
    }
}
