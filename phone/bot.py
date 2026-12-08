#!/usr/bin/env python3
"""Bot de Telegram del celular: estado, encender/apagar/suspender la PC. Solo responde a su dueno."""
import datetime, fcntl, hashlib, http.client, json, os, shutil, socket, ssl, subprocess, sys, threading, time, urllib.request

DIR = os.path.dirname(os.path.abspath(__file__))   # la carpeta donde esta el bot (config, token, logs)
with open(os.path.join(DIR, "config.json")) as f:
    CFG = json.load(f)
with open(os.path.join(DIR, "token")) as f:
    TOKEN = f.read().strip()
try:
    with open(os.path.join(DIR, "webhook_token")) as f:
        WEBHOOK = f.read().strip()
except OSError:
    WEBHOOK = ""
API = "https://api.telegram.org/bot%s/" % TOKEN
OWNER = int(CFG["owner_id"])
STARTED = time.time()
wake_active = False
last_wake = 0.0


def log(*a):
    msg = " ".join(str(x) for x in a).replace(TOKEN, "***")
    if WEBHOOK:
        msg = msg.replace(WEBHOOK, "***")
    print(datetime.datetime.now().strftime("%F %T"), msg, flush=True)


def api(method, timeout=0, **params):
    if timeout:
        params["timeout"] = timeout
    req = urllib.request.Request(API + method, data=json.dumps(params).encode(),
                                 headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=timeout + 20) as r:
        return json.load(r)


def send(text, markup=None):
    try:
        params = {"chat_id": OWNER, "text": text}
        if markup:
            params["reply_markup"] = markup
        api("sendMessage", **params)
    except Exception as e:
        log("send error:", e)


def fmt_dur(sec):
    d, r = divmod(int(sec), 86400)
    h, r = divmod(r, 3600)
    m = r // 60
    return ("%dd " % d if d else "") + ("%dh " % h if (h or d) else "") + "%dm" % m


def pc_state():
    """2 = agente PhoneBox responde, 1 = solo responde a ping, 0 = sin respuesta."""
    try:
        with socket.create_connection((CFG["pc_ip"], int(CFG["pc_check_port"])), timeout=2):
            return 2
    except OSError:
        pass
    if shutil.which("ping"):
        try:
            r = subprocess.run(["ping", "-c", "1", "-W", "2", CFG["pc_ip"]],
                               capture_output=True, timeout=6)
            if r.returncode == 0:
                return 1
        except Exception:
            pass
    return 0


PC_TXT = {2: "encendida y con PhoneBox activo",
          1: "responde, pero PhoneBox no esta activo (pantalla de inicio de sesion, o arranco Ubuntu?)",
          0: "sin respuesta (apagada, suspendida o sin red)"}


def magic_packet(mac):
    raw = bytes.fromhex(mac.replace(":", "").replace("-", ""))
    return b"\xff" * 6 + raw * 16


def wake():
    pkt = magic_packet(CFG["pc_mac"])
    sent = []
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    s.setsockopt(socket.SOL_SOCKET, socket.SO_BROADCAST, 1)
    for addr in CFG["broadcast"]:
        for port in (9, 7):
            try:
                s.sendto(pkt, (addr, port))
                sent.append("%s:%d" % (addr, port))
            except OSError as e:
                log("wake error", addr, port, e)
    s.close()
    return sent


def push_value(key, value, ttl=10):
    """Manda un valor al webhook de PhoneBox en la PC (HTTPS, clave Bearer, certificado fijado)."""
    if not WEBHOOK:
        raise RuntimeError("falta la clave de webhook")
    ctx = ssl.create_default_context()
    ctx.check_hostname = False
    ctx.verify_mode = ssl.CERT_NONE
    conn = http.client.HTTPSConnection(CFG["pc_ip"], int(CFG.get("pc_webhook_port", 8766)),
                                       timeout=8, context=ctx)
    try:
        conn.connect()
        der = conn.sock.getpeercert(binary_form=True)
        if hashlib.sha256(der).hexdigest() != CFG["pc_cert_sha256"].lower():
            raise RuntimeError("el certificado de la PC no coincide con el guardado")
        conn.request("POST", "/api/push/%s?ttl=%d" % (key, ttl), body=str(value),
                     headers={"Authorization": "Bearer " + WEBHOOK, "Content-Type": "text/plain"})
        r = conn.getresponse()
        r.read()
        return r.status
    finally:
        conn.close()


def _reset(key):
    try:
        push_value(key, "0", 10)
    except Exception as e:
        log("reset error:", key, e)


def trigger(key):
    """Flanco 0 -> 1 para que la regla de PhoneBox actue una sola vez; luego vuelve a 0 (y expira solo)."""
    push_value(key, "0", 10)
    time.sleep(1)
    status = push_value(key, "1", 10)
    threading.Timer(6, _reset, args=(key,)).start()
    return status


def meminfo():
    out = {}
    with open("/proc/meminfo") as f:
        for line in f:
            k, v = line.split(":")
            out[k] = int(v.split()[0])
    return out


def battery():
    if not shutil.which("termux-battery-status"):
        return None
    try:
        r = subprocess.run(["termux-battery-status"], capture_output=True, text=True, timeout=6)
        return json.loads(r.stdout)
    except Exception:
        return None


def status_text():
    mi = meminfo()
    total, avail = mi["MemTotal"] / 1024, mi["MemAvailable"] / 1024
    du = shutil.disk_usage(os.path.expanduser("~"))
    up = time.clock_gettime(time.CLOCK_BOOTTIME)
    lines = ["Celular (servidor)",
             "Encendido hace %s" % fmt_dur(up),
             "RAM: %d MB libres de %d MB (%d%%)" % (avail, total, avail * 100 / total),
             "Disco: %.1f GB libres de %.1f GB (%d%%)" % (du.free / 2**30, du.total / 2**30, du.free * 100 / du.total)]
    try:
        l1, l5, l15 = os.getloadavg()
        lines.append("Carga: %.2f %.2f %.2f" % (l1, l5, l15))
    except (OSError, AttributeError):
        pass
    b = battery()
    if b:
        lines.append("Bateria: %s%% (%s)" % (b.get("percentage"), b.get("status")))
    lines.append("Bot activo hace %s" % fmt_dur(time.time() - STARTED))
    lines.append("PC: %s" % PC_TXT[pc_state()])
    return "\n".join(lines)


def watch_wake():
    global wake_active
    t0 = time.time()
    try:
        while time.time() - t0 < 300:
            time.sleep(5)
            if pc_state() == 2:
                send("La PC encendio y PhoneBox esta activo (%ds)." % (time.time() - t0))
                return
        st = pc_state()
        if st == 1:
            send("La PC encendio pero PhoneBox no se activo en 5 minutos "
                 "(pantalla de inicio de sesion, o arranco Ubuntu?).")
        else:
            send("La PC no respondio en 5 minutos. Revisa: Wake-on-LAN en la BIOS, "
                 "inicio rapido de Windows, o la placa de red.")
    finally:
        wake_active = False


ACTIONS = {
    "apagar": ("bot_apagar", "Apagar la PC", "Apagado en 60 segundos. Usa /cancelar para detenerlo."),
    "suspender": ("bot_suspender", "Suspender la PC", "Orden de suspender enviada."),
}


def ask_confirm(action):
    if pc_state() != 2:
        send("No puedo hacerlo ahora: la PC esta %s." % PC_TXT[pc_state()])
        return
    label = ACTIONS[action][1]
    send("%s?" % label, markup={"inline_keyboard": [[
        {"text": "Si, confirmar", "callback_data": "ok:%s:%d" % (action, int(time.time()))},
        {"text": "No", "callback_data": "no"}]]})


def run_action(action):
    key, label, done = ACTIONS[action]
    try:
        trigger(key)
        log("accion enviada:", action)
        send(done)
    except Exception as e:
        log("accion error:", action, e)
        send("No pude enviar la orden a la PC: %s" % e)


def handle_callback(cq):
    frm = cq.get("from", {}).get("id")
    if frm != OWNER:
        log("callback ignorado de id", frm)
        return
    msg = cq.get("message") or {}
    if msg.get("chat", {}).get("id") != OWNER:
        return
    try:
        api("answerCallbackQuery", callback_query_id=cq["id"])
        api("editMessageReplyMarkup", chat_id=OWNER, message_id=msg["message_id"],
            reply_markup={"inline_keyboard": []})
    except Exception as e:
        log("callback api error:", e)
    parts = (cq.get("data") or "").split(":")
    if parts[0] != "ok" or len(parts) != 3 or parts[1] not in ACTIONS:
        send("Cancelado.")
        return
    try:
        age = time.time() - int(parts[2])
    except ValueError:
        return
    if age > 60:
        send("La confirmacion vencio. Escribi el comando de nuevo.")
        return
    run_action(parts[1])


def handle(msg):
    global wake_active, last_wake
    if not msg:
        return
    frm = msg.get("from", {}).get("id")
    if frm != OWNER or msg.get("chat", {}).get("type") != "private":
        log("mensaje ignorado de id", frm)
        return
    text = (msg.get("text") or "").strip()
    if not text:
        return
    cmd = text.split()[0].split("@")[0].lower()
    if cmd in ("/start", "/ayuda", "/help"):
        send("Comandos:\n/estado - estado del celular y de la PC\n/pc - la PC esta prendida?\n"
             "/prender - enciende la PC (Wake-on-LAN)\n/apagar - apaga la PC (60 s, con confirmacion)\n"
             "/suspender - suspende la PC (con confirmacion)\n/cancelar - cancela un apagado en curso\n/ram - libera la memoria en cache de la PC")
    elif cmd == "/estado":
        send(status_text())
    elif cmd == "/pc":
        send("PC: %s" % PC_TXT[pc_state()])
    elif cmd in ("/prender", "/wake"):
        if time.time() - last_wake < 30:
            send("Espera unos segundos antes de repetir /prender.")
            return
        if pc_state() == 2:
            send("La PC ya esta encendida y con PhoneBox activo.")
            return
        sent = wake()
        last_wake = time.time()
        log("wake enviado:", ", ".join(sent), "| estado previo:", PC_TXT[st] if (st := pc_state()) is not None else "?")
        send("Paquete de encendido enviado (%d envios). Espero hasta 3 minutos." % len(sent))
        if not wake_active:
            wake_active = True
            threading.Thread(target=watch_wake, daemon=True).start()
    elif cmd == "/apagar":
        ask_confirm("apagar")
    elif cmd == "/suspender":
        ask_confirm("suspender")
    elif cmd == "/ram":
        if pc_state() != 2:
            send("No puedo hacerlo ahora: la PC esta %s." % PC_TXT[pc_state()])
        else:
            try:
                trigger("bot_ram")
                log("ram enviado")
                send("Orden enviada: liberando la memoria en cache (lista standby) de la PC.")
            except Exception as e:
                log("ram error:", e)
                send("No pude enviar la orden a la PC: %s" % e)
    elif cmd == "/cancelar":
        try:
            trigger("bot_cancelar")
            log("cancelar enviado")
            send("Orden de cancelar enviada. Si habia un apagado en curso, se detiene.")
        except Exception as e:
            log("cancelar error:", e)
            send("No pude enviar la orden a la PC: %s" % e)
    else:
        send("No entiendo ese comando. Usa /ayuda.")


def monitor():
    confirmed, cand, cnt = None, None, 0
    disk_alert = mem_alert = bat_alert = False
    while True:
        try:
            du = shutil.disk_usage(os.path.expanduser("~"))
            free_pct = du.free * 100 / du.total
            if free_pct < CFG["disk_alert_free_pct"] and not disk_alert:
                disk_alert = True
                send("Alerta: queda poco disco en el celular (%d%% libre)." % free_pct)
            elif free_pct >= CFG["disk_alert_free_pct"] + 3:
                disk_alert = False
            mi = meminfo()
            avail_pct = mi["MemAvailable"] * 100 / mi["MemTotal"]
            if avail_pct < CFG["mem_alert_avail_pct"] and not mem_alert:
                mem_alert = True
                send("Alerta: poca RAM disponible en el celular (%d%%)." % avail_pct)
            elif avail_pct >= CFG["mem_alert_avail_pct"] + 5:
                mem_alert = False
            b = battery()
            if b and b.get("percentage") is not None:
                pct = b["percentage"]
                if pct <= 20 and b.get("status") != "CHARGING" and not bat_alert:
                    bat_alert = True
                    send("Alerta: bateria del celular al %d%% y sin cargar." % pct)
                elif pct >= 30 or b.get("status") == "CHARGING":
                    bat_alert = False
            if CFG.get("notify_pc_state"):
                st = pc_state()
                if confirmed is None:
                    confirmed = st
                elif st != confirmed:
                    cnt = cnt + 1 if st == cand else 1
                    cand = st
                    need = 6 if (st == 1 and confirmed == 0) else 2
                    if cnt >= need:
                        confirmed, cnt = st, 0
                        if not wake_active:
                            send("PC: %s" % PC_TXT[st])
                else:
                    cand, cnt = None, 0
        except Exception as e:
            log("monitor error:", e)
        time.sleep(60)


def main():
    if "--test" in sys.argv:
        print(status_text())
        print("magic packet bytes:", len(magic_packet(CFG["pc_mac"])))
        return
    if "--push" in sys.argv:
        key = sys.argv[sys.argv.index("--push") + 1]
        print("push", key, "->", trigger(key))
        return
    lock = open(os.path.join(DIR, "bot.lock"), "w")
    try:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError:
        log("ya hay otra instancia, salgo")
        return
    log("bot iniciado")
    try:
        api("setMyCommands", commands=[
            {"command": "estado", "description": "Estado del celular y de la PC"},
            {"command": "pc", "description": "La PC esta prendida?"},
            {"command": "prender", "description": "Encender la PC (Wake-on-LAN)"},
            {"command": "apagar", "description": "Apagar la PC (con confirmacion)"},
            {"command": "suspender", "description": "Suspender la PC (con confirmacion)"},
            {"command": "cancelar", "description": "Cancelar un apagado en curso"},
            {"command": "ram", "description": "Liberar RAM en cache de la PC"},
            {"command": "ayuda", "description": "Lista de comandos"}])
    except Exception as e:
        log("setMyCommands error:", e)
    stamp = os.path.join(DIR, "last_start")
    try:
        last = float(open(stamp).read())
    except Exception:
        last = 0.0
    if time.time() - last > 300:
        send("Bot iniciado. Usa /ayuda.")
    with open(stamp, "w") as f:
        f.write(str(time.time()))
    threading.Thread(target=monitor, daemon=True).start()
    offset = None
    while True:
        try:
            params = {"allowed_updates": ["message", "callback_query"]}
            if offset:
                params["offset"] = offset
            res = api("getUpdates", timeout=30, **params)
            for u in res.get("result", []):
                offset = u["update_id"] + 1
                try:
                    if "callback_query" in u:
                        handle_callback(u["callback_query"])
                    else:
                        handle(u.get("message"))
                except Exception as e:
                    log("handle error:", e)
        except Exception as e:
            log("poll error:", e)
            time.sleep(5)


if __name__ == "__main__":
    main()
