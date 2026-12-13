#!/bin/zsh
# 籠城：Mac の見張り役。更新の合図（pull / all）が来たら、すぐ git pull する
# launchd（com.nisenonamae.rojo-listen）がずっと動かしておく
REPO="$HOME/apps/rojo"
TOPIC="https://ntfy.sh/rojo-231d2d30e49a/raw"
while true; do
  /usr/bin/curl -sN "$TOPIC" | while read -r line; do
    case "$line" in
      pull|all) /usr/bin/git -C "$REPO" pull --ff-only >> /tmp/rojo-pull.log 2>&1 ;;
    esac
  done
  sleep 5
done
