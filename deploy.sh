#!/usr/bin/env bash
# Installe le client sur Ubuntu, ou le met à jour s'il l'est déjà : ./deploy.sh (sans sudo devant)
set -euo pipefail
cd "$(dirname "$(readlink -f "$0")")"

SERVICE=minecraftafk
UNIT=/etc/systemd/system/$SERVICE.service
VIAPROXY=3.5.1
VIAPROXY_SHA=d2e5a69bea90e3b5d9e1c8be182070f9af22b008d1ba2ddae998bd3961be660c

stop () { echo "✗ $*" >&2; exit 1; }

[ "$(id -u)" -ne 0 ] || stop "Lance ./deploy.sh avec ton utilisateur habituel, sans sudo : il le demandera quand il en a besoin."
[ -w . ] || stop "Ce dossier ne t'appartient pas. Lance : sudo chown -R $USER: '$PWD'"
command -v node >/dev/null || stop "Node.js est introuvable (il faut la version 22 ou plus)."
[ "$(node -p 'process.versions.node.split(".")[0]')" -ge 22 ] || stop "Node.js $(node -v) est trop ancien : il faut la version 22 ou plus."
command -v java >/dev/null || stop "Java est introuvable. Lance : sudo apt install openjdk-21-jre-headless"

# 1. Dernière version du code. Le script est relancé ensuite, au cas où la mise à jour l'a changé lui-même.
if [ "${1:-}" != --no-pull ]; then
  echo "→ Récupération du code (git pull)"
  git pull --ff-only || stop "git pull a échoué, rien n'a été changé."
  exec ./deploy.sh --no-pull
fi

# 2. Fichiers privés : ce dossier contiendra ton mot de passe Minecraft, personne d'autre (Nginx compris) ne doit le lire
chmod 700 .
if [ -f servers.json ]; then chmod 600 servers.json; fi
if [ ! -f config.json ]; then
  echo "→ Création de config.json (réseau local, port 3513)"
  printf '{\n  "webHost": "0.0.0.0",\n  "webPort": 3513,\n  "viaProxyPort": 35130\n}\n' > config.json
fi

# 3. Dépendances, puis tests avant de toucher au bot qui tourne
echo "→ Dépendances et tests"
npm ci --omit=dev --no-audit --no-fund --loglevel=error
npm test >/dev/null 2>&1 || stop "Les tests échouent : le bot n'a pas été redémarré. Détail avec : npm test"

if ! echo "$VIAPROXY_SHA  viaproxy/ViaProxy.jar" | sha256sum --check --status 2>/dev/null; then
  echo "→ Téléchargement de ViaProxy $VIAPROXY"
  mkdir -p viaproxy
  curl -fL --progress-bar -o viaproxy/ViaProxy.jar.tmp "https://github.com/ViaVersion/ViaProxy/releases/download/v$VIAPROXY/ViaProxy-$VIAPROXY.jar"
  echo "$VIAPROXY_SHA  viaproxy/ViaProxy.jar.tmp" | sha256sum --check --status || stop "ViaProxy mal téléchargé, relance le script."
  mv viaproxy/ViaProxy.jar.tmp viaproxy/ViaProxy.jar
fi

# 4. Service systemd : démarre avec la machine, relance le bot s'il plante
echo "→ Service $SERVICE"
sudo tee "$UNIT" >/dev/null <<UNIT
[Unit]
Description=Client Minecraft AFK
After=network-online.target
Wants=network-online.target

[Service]
User=$(id -un)
WorkingDirectory=$PWD
ExecStart="$(readlink -f "$(command -v node)")" server.js
Environment="PATH=$(dirname "$(readlink -f "$(command -v java)")"):/usr/local/bin:/usr/bin:/bin"
Environment=TZ=Europe/Brussels
Restart=always
RestartSec=10
UMask=0077
NoNewPrivileges=true
PrivateTmp=true

[Install]
WantedBy=multi-user.target
UNIT
sudo ln -sfn "$PWD/afk.sh" /usr/local/bin/afk # commande « afk », utilisable de partout
sudo systemctl daemon-reload
sudo systemctl enable --quiet "$SERVICE"
sudo systemctl restart "$SERVICE"

# 5. La page répond-elle ?
PORT=$(node -p 'require("./config.json").webPort ?? 3000')
for _ in $(seq 20); do
  sleep 1
  if systemctl is-active --quiet "$SERVICE" && curl -fs -o /dev/null "http://127.0.0.1:$PORT/"; then
    echo "✓ En route : http://$(ip -4 route get 1.1.1.1 | grep -oP 'src \K\S+'):$PORT"
    echo "  Ensuite : afk restart, afk stop, afk logs, afk update"
    exit 0
  fi
done
sudo journalctl -u "$SERVICE" -n 20 --no-pager
stop "Le service ne répond pas, voir les lignes ci-dessus."
