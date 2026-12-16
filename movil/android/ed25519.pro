-dontobfuscate
-dontoptimize
-keep class org.bouncycastle.math.ec.rfc8032.Ed25519 {
    public static void generatePublicKey(byte[],int,byte[],int);
    public static void sign(byte[],int,byte[],int,int,byte[],int);
}
