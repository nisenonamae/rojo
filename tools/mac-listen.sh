#!/bin/zsh
# 籠城：Mac の見張り役。更新の合図（pull / all）が来たら、すぐ取りに行く（籠城中は mac-pull.sh が止める）
# launchd（com.nisenonamae.rojo-listen）がずっと動かしておく
TOPIC="https://ntfy.sh/rojo-231d2d30e49a/raw"
while true; do
  /usr/bin/curl -sN "$TOPIC" | while read -r line; do
    case "$line" in
      pull|all) /bin/zsh "$HOME/apps/rojo/tools/mac-pull.sh" ;;
    esac
  done
  sleep 5
done
