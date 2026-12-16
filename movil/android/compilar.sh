#!/usr/bin/env bash
set -eu
# Solo para ensayos. Firma de depuración local. Una carpeta por compilación.
cd "$(dirname "$0")/.."
sdk="${ANDROID_HOME:-$HOME/Android/Sdk}"
tools="$sdk/build-tools/35.0.0"
jar="$sdk/platforms/android-35/android.jar"
key="$HOME/.android/debug.keystore"
test -r "$key" || { echo 'Se requiere la llave de depuración local de Android Studio.'; exit 1; }
mkdir -p ../data/caja-movil
out=$(mktemp -d "$PWD/../data/caja-movil/build-XXXXXX")
mkdir -p "$out"/{assets,classes,dex,res/drawable}
cp android/LICENCIAS.txt cliente.html publicar.js centro.js centro.css respaldo.css respaldo.js negocio.js vitrina.js horno.jpg cuernito.jpg pan.jpg galleta.jpg rol.jpg index.html caja.js codia.js movil.css manifest.webmanifest "$out/assets/"
cp ../src/web/{codia.svg,icon-192.png,icon-512.png,font-inter.woff2,font-fraunces.woff2,voz.js,qr.js,ISyMarket_02_Alcancia.mp3} "$out/assets/"
cp ../src/web/icon-192.png "$out/res/drawable/icon.png"
"$tools/aapt2" compile --dir "$out/res" -o "$out/res.zip"
"$tools/aapt2" link -I "$jar" --manifest android/AndroidManifest.xml -A "$out/assets" "$out/res.zip" -o "$out/base.apk"
deps="${ISM_ANDROID_CACHE:-$PWD/../data/caja-movil/android-deps}"
mkdir -p "$deps"
libs=()
while read -r digest artifact; do
    file="$deps/${artifact##*/}"
    if ! test -e "$file"; then
        curl --proto '=https' -fsSL --retry 2 "https://repo.maven.apache.org/maven2/$artifact" -o "$out/download"
        echo "$digest  $out/download" | sha256sum -c -
        cp "$out/download" "$file"
    fi
    echo "$digest  $file" | sha256sum -c -
    libs+=("$file")
done <android/deps.sha256
# Build the RFC 8032 signer alone. Keep the Android Keystore and WebView bridge out of the shrinker.
java -Xmx1500m -cp "$tools/lib/d8.jar" com.android.tools.r8.R8 --release --classfile --no-data-resources --lib "$jar" \
    --pg-conf android/ed25519.pro --output "$out/signer.jar" "${libs[0]}"
libs[0]="$out/signer.jar"
classpath=$(IFS=:; echo "${libs[*]}")
javac --release 11 -cp "$jar:$classpath" -d "$out/classes" android/*.java
"$tools/d8" --lib "$jar" --min-api 26 --output "$out/dex" "$out"/classes/mx/isymarket/caja/demo/*.class "${libs[@]}"
(cd "$out/dex"; zip -q -0 ../base.apk classes.dex)
"$tools/zipalign" -p 4 "$out/base.apk" "$out/aligned.apk"
apk="$out/ISyMarket-Practica.apk"
"$tools/apksigner" sign --ks "$key" --ks-pass pass:android --key-pass pass:android --out "$apk" "$out/aligned.apk"
"$tools/apksigner" verify --verbose "$apk"
sha256sum "$apk"
