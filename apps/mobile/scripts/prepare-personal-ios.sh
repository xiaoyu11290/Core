#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

if [[ -d ios && ! -f ios/.xcode.env.personal ]]; then
  echo "已有其他 iOS 工程，请先将 apps/mobile/ios 移至别处再生成个人版。" >&2
  exit 1
fi
for tool in node pod xcodebuild; do
  if ! command -v "$tool" >/dev/null; then
    echo "缺少 $tool。请先准备 Node.js、CocoaPods 和 Xcode。" >&2
    exit 1
  fi
done
if [[ ! -x node_modules/.bin/expo ]]; then
  echo "请先在仓库根目录安装项目依赖。" >&2
  exit 1
fi

# Only infer the signing team when there is a single usable development identity.
team="${T3CODE_IOS_PERSONAL_TEAM_ID:-}"
if [[ -z "$team" && "$(security find-identity -v -p codesigning | grep -c '"Apple Development:')" == 1 ]]; then
  team="$(security find-certificate -c 'Apple Development' -p | openssl x509 -noout -subject -nameopt sep_multiline | sed -nE 's/^ *OU *= *([A-Z0-9]{10})$/\1/p')"
fi
export APP_VARIANT=production EXPO_PUBLIC_APP_LOCALE=zh-CN T3CODE_IOS_PERSONAL_TEAM=1
export T3CODE_IOS_PERSONAL_TEAM_ID="$team"
export T3CODE_IOS_PERSONAL_TEAM_BUNDLE_ID="${T3CODE_IOS_PERSONAL_TEAM_BUNDLE_ID:-app.coreworkbench.mobile.${team:-personal}}"
export T3CODE_MOBILE_VERSION="${T3CODE_MOBILE_VERSION:-1.3.0}"
export EXPO_PUBLIC_CORE_MOBILE=1
source scripts/personal-relay.sh
export T3CODE_IOS_BUILD_NUMBER="${T3CODE_IOS_BUILD_NUMBER:-130}"
export EXPO_NO_TELEMETRY=1 EXPO_NO_GIT_STATUS=1 EXPO_NO_TYPESCRIPT_SETUP=1

node_modules/.bin/expo prebuild --platform ios --no-install
cd ios

# Xcode launches both the Expo manifest and JS bundler outside the invoking shell.
{
  printf 'export NODE_BINARY=%q\n' "$(node -p 'process.execPath')"
  printf '%s\n' 'export PATH="$(dirname "$NODE_BINARY"):$PATH"'
  for name in APP_VARIANT EXPO_PUBLIC_APP_LOCALE T3CODE_IOS_PERSONAL_TEAM T3CODE_IOS_PERSONAL_TEAM_ID \
              T3CODE_IOS_PERSONAL_TEAM_BUNDLE_ID T3CODE_MOBILE_VERSION T3CODE_IOS_BUILD_NUMBER EXPO_PUBLIC_CORE_MOBILE EXPO_PUBLIC_CORE_RELAY_ORIGIN EXPO_PUBLIC_CORE_RELAY_UNTIL EXPO_NO_TELEMETRY EXPO_NO_TYPESCRIPT_SETUP; do
    printf 'export %s=%q\n' "$name" "${!name}"
  done
} > .xcode.env.personal
if ! grep -qF '.xcode.env.personal' .xcode.env.local 2>/dev/null; then
  printf '\n. "%s/.xcode.env.personal"\n' "$PWD" >> .xcode.env.local
fi

if [[ "$(plutil -convert json -o - Core/Core.entitlements)" != '{}' ]]; then
  echo "生成的应用包含额外签名权限，请检查 Core/Core.entitlements。" >&2
  exit 1
fi
pod install
scheme=Core.xcodeproj/xcshareddata/xcschemes/Core.xcscheme
/usr/bin/sed -i '' '/<LaunchAction/,/selectedDebuggerIdentifier/s/buildConfiguration = "Debug"/buildConfiguration = "Release"/' "$scheme"
/usr/bin/grep -A2 '<LaunchAction' "$scheme" | grep -q 'buildConfiguration = "Release"'
echo "请在 Xcode 打开 $PWD/Core.xcworkspace，选择 iPhone，按 ⌘R。"
