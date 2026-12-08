#!/data/data/com.termux/files/usr/bin/sh
# Vigilante: mantiene sshd y el bot de Telegram vivos.
DIR="$HOME/phonebot"
LOG="$HOME/logs/phonebot.log"
mkdir -p "$HOME/logs"
termux-wake-lock
while true; do
  pgrep -x sshd >/dev/null 2>&1 || sshd
  if ! pgrep -f "phonebot/bot.py" >/dev/null 2>&1; then
    nohup python "$DIR/bot.py" >> "$LOG" 2>&1 &
  fi
  if [ -f "$LOG" ] && [ "$(wc -c < "$LOG")" -gt 1048576 ]; then mv -f "$LOG" "$LOG.1"; fi
  sleep 20
done
