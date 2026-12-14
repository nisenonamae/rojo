#!/bin/zsh
# 籠城：Mac の抜け道を塞ぐ設定（一度だけ動かす）
#  1. Chrome の拡張機能が籠城の終わる時刻を書けるようにする（ネイティブメッセージング）
#  2. 1時間ごとの取り込みと、合図での取り込みを、籠城中は止まる mac-pull.sh に切り替える
set -e
REPO="$HOME/apps/rojo"
EXT="$(cd "$REPO/extension" && pwd -P)"
ID=$(/usr/bin/python3 -c "import hashlib,sys;h=hashlib.sha256(sys.argv[1].encode()).hexdigest()[:32];print(''.join(chr(ord('a')+int(c,16)) for c in h))" "$EXT")
HOSTDIR="$HOME/Library/Application Support/Google/Chrome/NativeMessagingHosts"
mkdir -p "$HOSTDIR" "$HOME/.rojo"
chmod +x "$REPO/tools/rojo-host.py" "$REPO/tools/mac-pull.sh" "$REPO/tools/mac-listen.sh"
cat > "$HOSTDIR/com.nisenonamae.rojo.json" <<JSON
{
  "name": "com.nisenonamae.rojo",
  "description": "rojo lock recorder",
  "path": "$REPO/tools/rojo-host.py",
  "type": "stdio",
  "allowed_origins": ["chrome-extension://$ID/"]
}
JSON

UID_=$(id -u)
P1="$HOME/Library/LaunchAgents/com.nisenonamae.rojo-pull.plist"
if [ -f "$P1" ]; then
  /usr/libexec/PlistBuddy -c "Delete :Program" "$P1" 2>/dev/null || true
  /usr/libexec/PlistBuddy -c "Delete :ProgramArguments" "$P1" 2>/dev/null || true
  /usr/libexec/PlistBuddy -c "Add :ProgramArguments array" -c "Add :ProgramArguments:0 string /bin/zsh" -c "Add :ProgramArguments:1 string $REPO/tools/mac-pull.sh" "$P1"
  launchctl bootout gui/$UID_ "$P1" 2>/dev/null || true
  launchctl bootstrap gui/$UID_ "$P1"
fi
launchctl kickstart -k gui/$UID_/com.nisenonamae.rojo-listen 2>/dev/null || true

echo "拡張機能のID: $ID"
echo "完了。籠城の拡張機能が次に読み込み直されたあとから、籠城中は新しいファイルを取ってこなくなります。"
