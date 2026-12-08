#!/usr/bin/env bash
# Instala el bot en una PC vieja con Linux (Debian/Ubuntu) como servicio de systemd.
# NO PROBADO en hardware real: revisalo antes de ejecutarlo y probalo en tu equipo.
# Uso:  bash server-linux/install.sh [carpeta]     (por defecto ~/phonebot)
set -eu

if [ "$(id -u)" -eq 0 ]; then
  echo "No lo ejecutes como root: usá tu usuario normal (pide sudo solo para instalar el servicio)." >&2
  exit 1
fi
command -v python3 >/dev/null || { echo "Falta python3: sudo apt install python3" >&2; exit 1; }
command -v systemctl >/dev/null || { echo "Este script necesita systemd." >&2; exit 1; }

REPO="$(cd "$(dirname "$0")/.." && pwd)"
DIR="${1:-$HOME/phonebot}"
mkdir -p "$DIR"
install -m 644 "$REPO/phone/bot.py" "$DIR/bot.py"

if [ ! -f "$DIR/config.json" ]; then
  cp "$REPO/server-linux/config.example.json" "$DIR/config.json"
  echo "Creé $DIR/config.json con valores de ejemplo."
  echo "Editalo (ID de Telegram, IP y MAC de la PC principal, huella del certificado) y volvé a ejecutar este script."
  exit 0
fi

# los secretos se piden sin mostrarlos y quedan con permisos 600 (nunca los pegues en un chat)
guardar() {
  if [ ! -s "$DIR/$1" ]; then
    printf '%s: ' "$2"
    read -rs T
    echo
    printf '%s' "$T" > "$DIR/$1"
    chmod 600 "$DIR/$1"
    unset T
  fi
}
guardar token "Token del bot (de @BotFather)"
guardar webhook_token "Token del webhook de PhoneBox"

UNIT=/etc/systemd/system/phonebot.service
sed -e "s|__USER__|$(id -un)|g" -e "s|__DIR__|$DIR|g" "$REPO/server-linux/phonebot.service" | sudo tee "$UNIT" > /dev/null
sudo systemctl daemon-reload
sudo systemctl enable --now phonebot

echo "Listo. Estado: systemctl status phonebot   |   Registro: journalctl -u phonebot -f"
