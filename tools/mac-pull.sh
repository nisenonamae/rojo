#!/bin/zsh
# 籠城：新しいファイルを取ってくる。ただし籠城中（~/.rojo/lock-until がまだ先）は取ってこない
LOCK="$HOME/.rojo/lock-until"
if [ -f "$LOCK" ]; then
  until=$(cat "$LOCK" 2>/dev/null)
  now=$(( $(date +%s) * 1000 ))
  if [[ "$until" == <-> ]] && (( until > now )); then
    echo "$(date '+%F %T') 籠城中なので取ってこない" >> /tmp/rojo-pull.log
    exit 0
  fi
fi
/usr/bin/git -C "$HOME/apps/rojo" pull --ff-only >> /tmp/rojo-pull.log 2>&1
