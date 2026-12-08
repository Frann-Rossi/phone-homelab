#!/data/data/com.termux/files/usr/bin/sh
# Se ejecuta al arrancar el telefono (Termux:Boot)
LOG=$HOME/logs/boot.log
mkdir -p "$HOME/logs"
echo "$(date) [1] script iniciado (uid $(id -u))" >> "$LOG"
termux-wake-lock >> "$LOG" 2>&1
echo "$(date) [2] wake-lock listo" >> "$LOG"
sshd >> "$LOG" 2>&1
echo "$(date) [3] sshd lanzado rc=$?" >> "$LOG"
pgrep -f "phonebot/run.sh" >/dev/null 2>&1 || nohup sh "$HOME/phonebot/run.sh" >/dev/null 2>&1 &
echo "$(date) [4] vigilante del bot lanzado" >> "$LOG"
