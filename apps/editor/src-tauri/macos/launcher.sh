#!/bin/sh
# Scenario Writer.app・Yahibo Studio Portal.app の中身（docs/suite-plan.md の段階 S2）
# 同じフォルダーにある Matsuko Editor.app のプログラムを、--app=名前 を付けて起動する。
# Matsuko Editor がもう動いていれば、そちらに渡して、その窓を前に出す
here="$(cd "$(dirname "$0")/../../.." && pwd)"
app="$here/Matsuko Editor.app"
if [ ! -d "$app" ]; then
  app="$(mdfind "kMDItemCFBundleIdentifier == 'jp.yahibo.matsuko-editor'" 2>/dev/null | head -n 1)"
fi
if [ -z "$app" ] || [ ! -d "$app" ]; then
  osascript -e 'display alert "Matsuko Editor が見つかりません" message "Matsuko Editor.app を、このアプリと同じフォルダー（アプリケーション）に入れてください。"'
  exit 1
fi
bin="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleExecutable' "$app/Contents/Info.plist")"
exec "$app/Contents/MacOS/$bin" --app=@APP@
