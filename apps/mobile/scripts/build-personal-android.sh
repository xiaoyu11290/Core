#!/usr/bin/env bash
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
fail() { echo "$@" >&2; exit 1; }

[[ ! -d android || -f android/.core-personal ]] || fail "已有其他安卓工程，请先移走 apps/mobile/android，再生成个人版。"
export ANDROID_HOME="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-$HOME/Library/Android/sdk}}"
tools="$ANDROID_HOME/build-tools/37.0.0"
for tool in node java keytool openssl "$tools/aapt" "$tools/zipalign" "$tools/apksigner" node_modules/.bin/expo; do
  command -v "$tool" >/dev/null || fail "找不到 $tool，请先准备项目依赖、JDK 和 Android SDK。"
done

export NODE_ENV=production APP_VARIANT=production T3CODE_ANDROID_PERSONAL=1 T3CODE_IOS_PERSONAL_TEAM=0
export T3CODE_MOBILE_VERSION="${T3CODE_MOBILE_VERSION:-1.3.1}" T3CODE_MOBILE_VERSION_CODE="${T3CODE_MOBILE_VERSION_CODE:-134}"
export EXPO_PUBLIC_APP_LOCALE=zh-CN EXPO_PUBLIC_CORE_MOBILE=1
export EXPO_NO_TELEMETRY=1 EXPO_NO_TYPESCRIPT_SETUP=1 EXPO_NO_GIT_STATUS=1
if [[ "${CORE_ANDROID_PUBLIC:-0}" == "1" ]]; then
  export EXPO_PUBLIC_CORE_RELAY_ORIGIN="" EXPO_PUBLIC_CORE_RELAY_UNTIL=""
else
  source scripts/personal-relay.sh
fi

node_modules/.bin/expo prebuild --platform android --no-install
grep -q "applicationId 'app.coreworkbench.mobile'" android/app/build.gradle || fail "安卓应用标识不符。"
touch android/.core-personal
(
  cd android
  ./gradlew :app:assembleRelease --console=plain --max-workers=3 --no-parallel \
    -PreactNativeArchitectures=arm64-v8a -Pkotlin.compiler.execution.strategy=in-process \
    -Dorg.gradle.jvmargs="-Xmx4200m -XX:MaxMetaspaceSize=1024m -XX:ActiveProcessorCount=4 -Dfile.encoding=UTF-8"
)
file=android/app/build/outputs/apk/release/app-release-unsigned.apk
[[ -f "$file" ]] || fail "没有生成待签名的 APK。"
"$tools/aapt" dump badging "$file" | grep -F "package: name='app.coreworkbench.mobile' versionCode='$T3CODE_MOBILE_VERSION_CODE' versionName='$T3CODE_MOBILE_VERSION'" >/dev/null || fail "应用版本不符。"

dir="$HOME/Library/Application Support/Core-Android"
key="$dir/personal.p12"
pass="$dir/personal.password"
if [[ ! -d "$dir" ]]; then
  mkdir -m 700 -p "$dir"
  openssl rand -hex 32 >"$pass"
  keytool -genkeypair -alias core-personal -keyalg RSA -keysize 3072 -validity 10000 \
    -storetype PKCS12 -keystore "$key" -storepass:file "$pass" -dname "CN=Core Personal Android"
fi
[[ -s "$key" && -s "$pass" ]] || fail "个人签名文件缺失，请恢复 Core-Android 备份后再打包。"
out="$HOME/Downloads/Core-Android-$T3CODE_MOBILE_VERSION"
mkdir -p "$out"
staging="$(mktemp -d "$out/.sign.XXXXXXXX")"
trap 'rm -f "$staging/aligned.apk" "$staging/signed.apk"; rmdir "$staging"' EXIT
"$tools/zipalign" -P 16 4 "$file" "$staging/aligned.apk"
"$tools/apksigner" sign --ks "$key" --ks-key-alias core-personal --ks-pass "file:$pass" \
  --v4-signing-enabled false --out "$staging/signed.apk" "$staging/aligned.apk"
"$tools/apksigner" verify --verbose "$staging/signed.apk"
"$tools/zipalign" -c -P 16 4 "$staging/signed.apk"
apk="$out/Core-$T3CODE_MOBILE_VERSION-arm64-v8a.apk"
mv "$staging/signed.apk" "$apk"
echo "已生成并校验 $apk"
