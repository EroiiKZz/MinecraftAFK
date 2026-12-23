#!/usr/bin/env bash
# Pilote le client sur Ubuntu. deploy.sh l'installe comme commande : afk restart, afk logs…
set -euo pipefail
cd "$(dirname "$(readlink -f "$0")")"
SERVICE=minecraftafk

state () {
  if systemctl is-active --quiet "$SERVICE"; then
    echo "✓ Le client tourne : http://$(ip -4 route get 1.1.1.1 | grep -oP 'src \K\S+'):$(node -p 'require("./config.json").webPort ?? 3000')"
  else
    echo "✗ Le client est arrêté. Pour le lancer : afk start"
  fi
}

case "${1:-status}" in
  start|restart)
    sudo systemctl "$1" "$SERVICE"
    sleep 3 # un plantage au démarrage se voit tout de suite
    state
    systemctl is-active --quiet "$SERVICE" || { sudo journalctl -u "$SERVICE" -n 20 --no-pager; exit 1; } ;;
  stop) sudo systemctl stop "$SERVICE"; state ;;
  status) state ;;
  logs) sudo journalctl -u "$SERVICE" -n 50 -f ;;
  update) exec ./deploy.sh ;;
  *)
    echo "afk            état et adresse de la page"
    echo "afk restart    redémarre le client"
    echo "afk start      le lance"
    echo "afk stop       l'arrête (il repartira au prochain démarrage du serveur)"
    echo "afk logs       messages en direct, Ctrl+C pour sortir"
    echo "afk update     git pull, installation et redémarrage" ;;
esac
