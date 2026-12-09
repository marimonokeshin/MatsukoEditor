#!/bin/bash
# Mac：Scenario Writer.app と Yahibo Studio Portal.app（起動用の小さなアプリ）を作り、3 つを入れた dmg を作り直す
# （docs/suite-plan.md の段階 S2）。CI で tauri build のあとに動かす
# 使い方：scripts/mac-suite.sh <ターゲット（aarch64-apple-darwin など）>
set -euo pipefail
here="$(cd "$(dirname "$0")/.." && pwd)"
tauri="$here/src-tauri"
bundle="$here/../../target/$1/release/bundle"
main="$bundle/macos/Matsuko Editor.app"
[ -d "$main" ] || { echo "Matsuko Editor.app がありません：$main"; exit 1; }
ver="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$main/Contents/Info.plist")"
work="$(mktemp -d)"
src="$work/src"; mkdir -p "$src"
cp -R "$main" "$src/"

make_app() { # 名前 引数 id（アイコンは icons/引数/icon.icns）
  local a="$src/$1.app"
  mkdir -p "$a/Contents/MacOS" "$a/Contents/Resources"
  sed "s/@APP@/$2/" "$tauri/macos/launcher.sh" > "$a/Contents/MacOS/launcher"
  chmod +x "$a/Contents/MacOS/launcher"
  cp "$tauri/icons/$2/icon.icns" "$a/Contents/Resources/icon.icns"
  cat > "$a/Contents/Info.plist" <<PL
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleName</key><string>$1</string>
<key>CFBundleDisplayName</key><string>$1</string>
<key>CFBundleIdentifier</key><string>$3</string>
<key>CFBundleExecutable</key><string>launcher</string>
<key>CFBundleIconFile</key><string>icon</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleShortVersionString</key><string>$ver</string>
<key>CFBundleVersion</key><string>$ver</string>
<key>LSMinimumSystemVersion</key><string>11.0</string>
</dict></plist>
PL
  # 署名（証明書があればそれで、なければ ad-hoc）
  codesign --force --sign "${APPLE_SIGNING_IDENTITY:--}" "$a"
}
make_app "Scenario Writer" scenario jp.yahibo.scenario-writer
make_app "Yahibo Studio Portal" portal jp.yahibo.portal

dmg="$(ls "$bundle"/dmg/*.dmg | head -n 1)"
rm -f "$dmg"
command -v create-dmg >/dev/null || brew install create-dmg
create-dmg \
  --volname "Matsuko Editor" \
  --background "$tauri/installer/dmg-background-suite.png" \
  --window-size 660 460 \
  --icon-size 80 \
  --icon "Matsuko Editor.app" 180 135 \
  --icon "Scenario Writer.app" 180 255 \
  --icon "Yahibo Studio Portal.app" 180 375 \
  --hide-extension "Matsuko Editor.app" \
  --hide-extension "Scenario Writer.app" \
  --hide-extension "Yahibo Studio Portal.app" \
  --app-drop-link 480 255 \
  "$dmg" "$src"
echo "mac-suite: $dmg"
