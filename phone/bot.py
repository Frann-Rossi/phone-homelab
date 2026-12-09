#!/usr/bin/env python3
"""Bot de Telegram del servidor (celular o PC vieja): estado, encender/apagar/suspender la PC. Solo responde a su dueno."""
import contextlib, datetime, hashlib, http.client, io, json, os, re, shutil, socket, ssl, subprocess, sys, threading, time, urllib.request

IS_WIN = os.name == "nt"
if IS_WIN:
    import ctypes, msvcrt
else:
    import fcntl


def bloquear_archivo(f, esperar=True):
    """Candado exclusivo sobre un archivo abierto (entre procesos). Sin esperar, lanza OSError si otro lo tiene."""
    if not IS_WIN:
        fcntl.flock(f, fcntl.LOCK_EX if esperar else fcntl.LOCK_EX | fcntl.LOCK_NB)
        return
    for _ in range(100 if esperar else 1):
        try:
            msvcrt.locking(f.fileno(), msvcrt.LK_NBLCK, 1)
            return
        except OSError:
            if not esperar:
                raise
            time.sleep(0.1)


def desbloquear_archivo(f):
    if IS_WIN:
        msvcrt.locking(f.fileno(), msvcrt.LK_UNLCK, 1)
    else:
        fcntl.flock(f, fcntl.LOCK_UN)


try:                                   # Windows redirige a archivo con cp1252: que un caracter raro no tire el bot
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
except Exception:
    pass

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
# como se llama el equipo que hace de servidor (celular, "Servidor" si es una PC vieja...); opcional en config.json
SRV = str(CFG.get("server_name", "Celular"))
EL_SRV = "el " + SRV.lower()
STARTED = time.time()
wake_active = False
last_wake = 0.0


def log(*a):
    msg = " ".join(str(x) for x in a).replace(TOKEN, "***")
    if WEBHOOK:
        msg = msg.replace(WEBHOOK, "***")
    line = datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S") + " " + msg
    print(line, flush=True)
    if CFG.get("log_file"):             # opcional (Windows, sin consola): ademas del print, se guarda en un archivo con rotacion
        try:
            path = os.path.join(DIR, CFG["log_file"])
            if os.path.exists(path) and os.path.getsize(path) > 1048576:
                os.replace(path, path + ".1")
            with open(path, "a", encoding="utf-8") as f:
                f.write(line + "\n")
        except OSError:
            pass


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
            if IS_WIN:      # en Windows "-n" cuenta paquetes y "-w" esta en milisegundos; ademas devuelve 0 aunque el router conteste "inalcanzable"
                r = subprocess.run(["ping", "-n", "1", "-w", "2000", CFG["pc_ip"]], capture_output=True, timeout=6,
                                   creationflags=subprocess.CREATE_NO_WINDOW)
                if r.returncode == 0 and b"TTL=" in r.stdout.upper():
                    return 1
            else:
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


if IS_WIN:
    class MEMSTAT(ctypes.Structure):      # estructura que exige GlobalMemoryStatusEx de Windows
        _fields_ = [("dwLength", ctypes.c_ulong), ("dwMemoryLoad", ctypes.c_ulong),
                    ("ullTotalPhys", ctypes.c_ulonglong), ("ullAvailPhys", ctypes.c_ulonglong),
                    ("ullTotalPageFile", ctypes.c_ulonglong), ("ullAvailPageFile", ctypes.c_ulonglong),
                    ("ullTotalVirtual", ctypes.c_ulonglong), ("ullAvailVirtual", ctypes.c_ulonglong),
                    ("ullAvailExtendedVirtual", ctypes.c_ulonglong)]


def meminfo():
    """RAM en kB: {"MemTotal", "MemAvailable"} (Linux/Android desde /proc; Windows con la API del sistema)."""
    if IS_WIN:
        m = MEMSTAT()
        m.dwLength = ctypes.sizeof(m)
        ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(m))
        return {"MemTotal": m.ullTotalPhys // 1024, "MemAvailable": m.ullAvailPhys // 1024}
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


def boot_seconds():
    """Segundos desde que arranco el equipo."""
    if IS_WIN:
        ctypes.windll.kernel32.GetTickCount64.restype = ctypes.c_ulonglong
        return ctypes.windll.kernel32.GetTickCount64() / 1000.0
    return time.clock_gettime(time.CLOCK_BOOTTIME)


def status_text():
    mi = meminfo()
    total, avail = mi["MemTotal"] / 1024, mi["MemAvailable"] / 1024
    du = shutil.disk_usage(os.path.expanduser("~"))
    up = boot_seconds()
    lines = [SRV if "servidor" in SRV.lower() else SRV + " (servidor)",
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
    if parts[0] == "r1" and len(parts) == 3 and parts[1].isdigit() and parts[2].isdigit():     # borrar un recordatorio
        n = borrar_recordatorios(int(parts[1]), int(parts[2]))
        send("Recordatorio borrado." if n else "Ese recordatorio ya no existe (o cambio de hora).")
        cmd_recordatorios()
        return
    if parts[0] == "rall":                                                                       # borrar todos: pide confirmacion
        with REM_LOCK:
            n = len(rem_load())
        if not n:
            send("No hay recordatorios pendientes.")
            return
        send("Seguro que queres borrar los %d recordatorios? No se puede deshacer." % n, markup={"inline_keyboard": [[
            {"text": "Si, borrar los %d" % n, "callback_data": "rallok:%d" % int(time.time())},
            {"text": "No", "callback_data": "no"}]]})
        return
    if parts[0] == "rallok" and len(parts) == 2 and parts[1].isdigit():
        if time.time() - int(parts[1]) > 120:
            send("La confirmacion vencio. Mira /recordatorios de nuevo.")
            return
        send("Borre %d recordatorio(s)." % borrar_recordatorios())
        return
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


# ---------------------------------------------------------------- recordatorios
# /recordar HH:MM texto | en 45m texto | manana HH:MM texto | todos los dias HH:MM texto | DD/MM HH:MM texto
# Se guardan en recordatorios.json (sobreviven a reinicios). No usan ningun modelo: no gastan tokens.
REM_FILE = os.path.join(DIR, "recordatorios.json")
class _RemLock:
    """Candado de recordatorios.json: entre hilos y tambien entre procesos (el modo --recordar corre aparte del bot)."""
    def __init__(self):
        self._t = threading.Lock()
        self._f = None

    def __enter__(self):
        self._t.acquire()
        try:
            self._f = open(REM_FILE + ".lock", "w")
            bloquear_archivo(self._f)
        except Exception:
            self._t.release()
            raise

    def __exit__(self, *a):
        try:
            desbloquear_archivo(self._f)
        except OSError:
            pass
        finally:
            self._f.close()
            self._t.release()


REM_LOCK = _RemLock()
REM_MAX = 50
HEARTBEAT = os.path.join(DIR, "heartbeat")      # la hora de la ultima vez que el bot dio senales: el bot de la PC la consulta por SSH
REM_LOG = os.path.join(DIR, "recordatorios.log")


def rem_log(r, evento):
    """Historial de recordatorios CON su texto, en un archivo aparte (el log de consola no lleva textos).
    Se llama con REM_LOCK tomado. El texto se borra cuando el recordatorio termina (rem_log_olvidar)."""
    try:
        with open(REM_LOG, "a", encoding="utf-8") as f:
            f.write("%s #%s %s: «%s»\n" % (time.strftime("%Y-%m-%d %H:%M:%S"), r["id"], evento, r["text"]))
    except OSError:
        pass


def rem_log_fin(r, evento):
    rem_log(r, evento)
    rem_log_olvidar(r)


def rem_log_olvidar(r):
    """Termino el recordatorio (enviado o borrado): su texto se quita del historial; queda solo el evento. Con REM_LOCK tomado."""
    marca = "«%s»" % r["text"]
    try:
        with open(REM_LOG, encoding="utf-8") as f:
            lineas = f.read().split("\n")
        nuevas = [l.replace(marca, "«borrado»") if re.match(r"^\S+ \S+ #%s " % r["id"], l) else l for l in lineas]
        tmp = REM_LOG + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            f.write("\n".join(nuevas))
        os.replace(tmp, REM_LOG)
    except OSError:
        pass

DIAS = ["lun", "mar", "mie", "jue", "vie", "sab", "dom"]
REM_USO = ("Uso:\n/recordar 17:30 llamar al banco\n/recordar en 45m sacar la ropa\n/recordar en 1h30m reunion\n"
           "/recordar manana 9:00 pagar la luz\n/recordar 25/12 20:00 cena\n/recordar todos los dias 8:00 tomar la pastilla\n\n"
           "/recordatorios - ver los pendientes\n/olvidar N - borrar el numero N (o /olvidar todos)")


def rem_load():
    try:
        with open(REM_FILE) as f:
            data = json.load(f)
        return data if isinstance(data, list) else []
    except (OSError, ValueError):
        return []


def rem_save(items):
    tmp = REM_FILE + ".tmp"
    with open(tmp, "w") as f:
        json.dump(items, f)
    os.replace(tmp, REM_FILE)


def rem_when(ts):
    t = time.localtime(ts)
    return "%s %02d/%02d %02d:%02d" % (DIAS[t.tm_wday], t.tm_mday, t.tm_mon, t.tm_hour, t.tm_min)


def minutos_de(cantidad, unidad):
    """Minutos de "2" + "horas", "30" + "min", "un" + "dia", "media" + "hora". La unidad se reconoce por su inicial (m, h, d)."""
    n = {"un": 1, "una": 1, "media": 0.5}.get(cantidad) or int(cantidad)
    return int(n * (1 if unidad[0] == "m" else 60 if unidad[0] == "h" else 1440))


def hora_del_dia(nowdt, h, mi, dias=0):
    """Fecha y hora de "dentro de `dias` dias a las h:mi"."""
    return (nowdt + datetime.timedelta(days=dias)).replace(hour=h, minute=mi, second=0, microsecond=0)


def hoy_o_manana(nowdt, now, h, mi):
    """h:mi de hoy; si ya paso, la de manana."""
    dt = hora_del_dia(nowdt, h, mi)
    return dt if dt.timestamp() > now else dt + datetime.timedelta(days=1)


def parse_remind(arg, now=None):
    """Devuelve (timestamp, texto, repeticion). Lanza ValueError con un mensaje si no se entiende."""
    now = time.time() if now is None else now
    a = " ".join(arg.split())
    nowdt = datetime.datetime.fromtimestamp(now)

    def hm(h, m):
        h, m = int(h), int(m)
        if h > 23 or m > 59:
            raise ValueError("Esa hora no existe: %02d:%02d" % (h, m))
        return h, m

    m = re.match(r"^en\s+((?:\d+\s*(?:minutos?|min|m|horas?|hs|h|dias?|d)(?![a-z])\s*)+)(.+)$", a, re.I)
    if m:
        secs = 60 * sum(minutos_de(n, u.lower()) for n, u in
                        re.findall(r"(\d+)\s*(minutos?|min|m|horas?|hs|h|dias?|d)(?![a-z])", m.group(1), re.I))
        if secs < 60 or secs > 365 * 86400:
            raise ValueError("El plazo tiene que estar entre 1 minuto y 1 anio.")
        return now + secs, m.group(2).strip(), None

    m = re.match(r"^(?:todos los d[ií]as|diario)\s+(\d{1,2})[:.](\d{2})\s*(?:hs?)?\s+(.+)$", a, re.I)
    if m:
        h, mi = hm(m.group(1), m.group(2))
        return hoy_o_manana(nowdt, now, h, mi).timestamp(), m.group(3).strip(), "daily"

    m = re.match(r"^ma[nñ]ana\s+(\d{1,2})[:.](\d{2})\s*(?:hs?)?\s+(.+)$", a, re.I)
    if m:
        h, mi = hm(m.group(1), m.group(2))
        return hora_del_dia(nowdt, h, mi, dias=1).timestamp(), m.group(3).strip(), None

    m = re.match(r"^(\d{1,2})/(\d{1,2})\s+(\d{1,2})[:.](\d{2})\s*(?:hs?)?\s+(.+)$", a, re.I)
    if m:
        h, mi = hm(m.group(3), m.group(4))
        try:
            dt = datetime.datetime(nowdt.year, int(m.group(2)), int(m.group(1)), h, mi)
            if dt.timestamp() <= now:
                dt = dt.replace(year=nowdt.year + 1)
        except ValueError:
            raise ValueError("Esa fecha no existe: %s/%s" % (m.group(1), m.group(2)))
        return dt.timestamp(), m.group(5).strip(), None

    m = re.match(r"^(\d{1,2})[:.](\d{2})\s*(?:hs?)?\s+(.+)$", a, re.I)
    if m:
        h, mi = hm(m.group(1), m.group(2))
        return hoy_o_manana(nowdt, now, h, mi).timestamp(), m.group(3).strip(), None

    raise ValueError("No entendi la hora.\n\n" + REM_USO)


_ACC = str.maketrans("áéíóúüñÁÉÍÓÚÜÑ", "aeiouunAEIOUUN")      # 1 caracter -> 1 caracter: las posiciones coinciden con el texto original
_DIAS_SEM = ("lunes", "martes", "miercoles", "jueves", "viernes", "sabado", "domingo")
_ARRIBA = {"hace", "haceme", "hacer", "hacerme", "hazme", "crea", "creame", "crear", "arma", "armame", "armar", "programa", "programame",
           "agrega", "agregame", "agregar", "pone", "poneme", "poner", "quiero", "quisiera", "necesito", "podes", "puedes", "por", "favor",
           "un", "una", "que", "de", "del", "al", "para", "a", "me", "te", "nuevo", "nueva", "y", "si", "el", "la"}
_ABAJO = {"para", "de", "a", "el", "la", "que", "y", "en", "por", "me", "te"}


def _aviso_previo(take):
    """Aviso previo: "avisame un rato antes" (30 min) o "1 hora antes" / "con 15 minutos de anticipacion". Devuelve minutos o None."""
    if take(r"\b(?:y\s+)?(?:avisame\s+|avisarme\s+)?(?:un\s+rato|un\s+poco)\s+antes\b"):
        return 30
    m = take(r"\b(?:y\s+)?(?:avisame\s+|avisarme\s+)?(?:con\s+)?(\d+|un|una|media)\s*(minutos?|mins?|horas?|hs|dias?)\s+(?:antes|de\s+anticipacion)\b")
    if not m:
        return None
    pre = minutos_de(m.group(1), m.group(2))
    if not 1 <= pre <= 7 * 1440:
        raise ValueError("El aviso previo tiene que estar entre 1 minuto y 7 dias.")
    return pre


def _fecha_natural(take, nowdt):
    """Fecha dicha en palabras: ("manana",) | ("hoy",) | (dia, mes) | None."""
    def dia_mas(n):
        d = nowdt + datetime.timedelta(days=n)
        return (d.day, d.month)
    sem = take(r"\b(?:el\s+|este\s+|proximo\s+)?(lunes|martes|miercoles|jueves|viernes|sabado|domingo)\b")   # "el viernes 11/12": se quita igual
    m = take(r"\b(\d{1,2})/(\d{1,2})(?:/\d{2,4})?\b")
    if m:
        return (int(m.group(1)), int(m.group(2)))
    if take(r"\bpasado\s+manana\b"):
        return dia_mas(2)
    if take(r"\bmanana\b"):
        return ("manana",)
    if take(r"\bhoy\b"):
        return ("hoy",)
    if sem:
        return dia_mas((_DIAS_SEM.index(sem.group(1)) - nowdt.weekday()) % 7 or 7)
    m = take(r"\bel\s+(\d{1,2})\b(?![:/.\d]|\s*(?:am|pm|hs?)\b)")      # "el 15": dia del mes
    if m:
        d = int(m.group(1))
        return (d, nowdt.month if d >= nowdt.day else (nowdt.month % 12) + 1)
    return None


def _hora_natural(take, periodo):
    """Hora dicha en palabras ("a las 10 am", "22:30", "mediodia"). Devuelve (h, mi) en 24 h o None."""
    marca = ""
    m = take(r"\b(?:a\s+las?\s+|a\s+la\s+)?(\d{1,2})[:.](\d{2})\s*(am|pm|hs?|horas)?\b")
    if m:
        h, mi, marca = int(m.group(1)), int(m.group(2)), m.group(3) or ""
    else:
        m = take(r"\ba\s+las?\s+(\d{1,2})\s*(am|pm|hs?|horas)?\b") or take(r"\b(\d{1,2})\s*(am|pm)\b")
        if m:
            h, mi, marca = int(m.group(1)), 0, m.group(2) or ""
        elif take(r"\bmediodia\b"):
            h, mi = 12, 0
        elif take(r"\bmedianoche\b"):
            h, mi = 0, 0
        else:
            return None
    return _a_24h(h, mi, marca, periodo)


def _a_24h(h, mi, marca, periodo):
    if (marca == "pm" or periodo in ("tarde", "noche")) and h < 12:
        h += 12
    elif periodo == "noche" and h == 12:
        h = 0
    elif marca == "am" and h == 12:
        h = 0
    return h, mi


def _segunda_hora(take, periodo):
    """Segunda hora del mismo pedido ("a las 15:30 y repeti a las 16:00" / "... y a las 16:00"): es otro recordatorio con el mismo texto.
    Devuelve (h, mi) o None."""
    m = take(r"\b(?:y\s+)?(?:que\s+)?(?:se\s+)?(?:(?:repet|repit|vuelv|volv)\w*(?:\s+(?:el|lo|la))?|de\s+nuevo|otra\s+vez|y)\s+a\s+las?\s+(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm|hs?|horas)?\b")
    if not m:
        return None
    h, mi = int(m.group(1)), int(m.group(2) or 0)
    if h > 23 or mi > 59:
        raise ValueError("Esa hora no existe: %02d:%02d" % (h, mi))
    return _a_24h(h, mi, m.group(3) or "", periodo)


def _cuerpo_del_recordatorio(st):
    """Lo que queda de la frase sin las palabras de pedido ("hace un recordatorio para...") ni conectores sueltos."""
    toks, ntoks = st["o"].split(), st["n"].split()
    while toks and ntoks[0].strip(",.:;") in _ARRIBA:
        toks.pop(0), ntoks.pop(0)
    while toks and ntoks[-1].strip(",.:;") in _ABAJO:
        toks.pop(), ntoks.pop()
    return " ".join(toks).strip(" ,.:;-")


REM_SEP = "\x1f"          # separa varios recordatorios que salen de una misma frase


def natural_remind(text, now=None):
    """Convierte una frase normal ("hace un recordatorio para 11/12 a las 10 am para inscripciones") en el formato de /recordar.
    Devuelve None si el mensaje no pide un recordatorio; lanza ValueError si lo pide pero falta la hora o el motivo.
    Sin modelo de IA: son reglas de texto (fecha, hora, "en 2 horas", dias de la semana, "todos los dias")."""
    now = time.time() if now is None else now
    nowdt = datetime.datetime.fromtimestamp(now)
    st = {"o": " ".join(text.replace(REM_SEP, " ").split())}
    st["n"] = st["o"].translate(_ACC).lower()

    def take(pat):
        m = re.search(pat, st["n"])
        if m:
            st["o"] = st["o"][:m.start()] + " " + st["o"][m.end():]
            st["n"] = st["n"][:m.start()] + " " + st["n"][m.end():]
        return m

    if not take(r"\b(?:recordatorios?|recordame|recordarme|recordarnos|recuerdame|recuerdeme|recordar|recuerda|avisame|avisarme|agendame|anotame)\b"):
        return None
    uso = "Ejemplo: recordame manana a las 10 am inscripciones de finales"
    periodo = take(r"\b(?:de|por|en)\s+la\s+(manana|tarde|noche|madrugada)\b")
    periodo = periodo.group(1) if periodo else ""
    diario = bool(take(r"\b(?:todos\s+los\s+dias|cada\s+dia|diariamente|diario)\b"))
    pre = _aviso_previo(take)

    hora2 = _segunda_hora(take, periodo)
    rel = take(r"\b(?:en|dentro\s+de)\s+(\d+|un|una|media)\s*(minutos?|mins?|horas?|hs|dias?)\b")
    mins, fecha, hora = None, None, None
    if rel:
        if hora2:
            raise ValueError("Con \"en X tiempo\" no puedo repetir a otra hora. Pedime dos recordatorios.")
        mins = minutos_de(rel.group(1), rel.group(2))
    else:
        fecha = _fecha_natural(take, nowdt)
        hora = _hora_natural(take, periodo)
        if hora is None:
            raise ValueError("No entendi a que hora quieres el recordatorio.\n" + uso)

    cuerpo = _cuerpo_del_recordatorio(st)
    if not cuerpo:
        raise ValueError("Que quieres que te recuerde?\n" + uso)

    def canon_de(h, mi):
        hhmm = "%02d:%02d" % (h, mi)
        if diario:
            canon = "todos los dias %s %s" % (hhmm, cuerpo)
        elif fecha and fecha[0] == "manana":
            canon = "manana %s %s" % (hhmm, cuerpo)
        elif fecha and fecha[0] == "hoy":
            if nowdt.replace(hour=min(h, 23), minute=min(mi, 59), second=0, microsecond=0).timestamp() <= now:
                raise ValueError("Esa hora de hoy ya paso.\n" + uso)
            canon = "%s %s" % (hhmm, cuerpo)
        elif fecha:
            canon = "%02d/%02d %s %s" % (fecha[0], fecha[1], hhmm, cuerpo)
        else:
            canon = "%s %s" % (hhmm, cuerpo)
        parse_remind(canon, now)        # valida (hora o fecha imposibles) antes de devolverlo
        return canon

    if mins is not None:
        canons = ["en %dm %s" % (mins, cuerpo)]
        parse_remind(canons[0], now)
    else:
        canons = [canon_de(*hora)] + ([canon_de(*hora2)] if hora2 else [])
    if pre:
        canons[0] = "antes=%d " % pre + canons[0]          # el aviso previo es solo del primero
    return REM_SEP.join(canons)


def crear_recordatorio(arg):
    """Crea un recordatorio a partir del formato de /recordar. Devuelve (creado, mensaje para el usuario)."""
    if not arg:
        return False, REM_USO
    pre = 0
    m = re.match(r"^antes=(\d{1,5})\s+(.+)$", arg)             # aviso previo: "antes=30 11/12 10:00 texto"
    if m:
        pre, arg = int(m.group(1)), m.group(2)
    try:
        ts, texto, rep = parse_remind(arg)
    except ValueError as e:
        return False, str(e)
    texto = texto[:300]
    aviso_pasado = bool(pre) and ts - pre * 60 <= time.time()
    if aviso_pasado:
        pre = 0
    with REM_LOCK:
        items = rem_load()
        if len(items) >= REM_MAX:
            return False, "Ya hay %d recordatorios. Borra alguno con /olvidar N." % len(items)
        nid = max([r["id"] for r in items] + [0]) + 1
        item = {"id": nid, "ts": ts, "text": texto, "repeat": rep}
        if pre:
            item["pre"], item["pre_sent"] = pre, False
        items.append(item)
        rem_save(items)
        rem_log(item, "creado para %s%s" % (rem_when(ts), " (diario)" if rep else ""))
    log("recordatorio #%d creado para %s%s%s" % (nid, rem_when(ts), " (diario)" if rep else "", " con aviso previo de %d min" % pre if pre else ""))
    nota = ""
    if pre:
        nota = "\nAviso previo: %s (%d min antes)" % (rem_when(ts - pre * 60), pre)
    elif aviso_pasado:
        nota = "\n(El aviso previo ya habria pasado: solo te aviso a la hora.)"
    return True, "Listo (#%d): te aviso %s%s:\n%s%s" % (nid, rem_when(ts), ", todos los dias" if rep else "", texto, nota)


def crear_recordatorios(arg):
    """Como crear_recordatorio, pero acepta varios (separados por REM_SEP). Devuelve (todos_ok, mensaje)."""
    res = [crear_recordatorio(a) for a in arg.split(REM_SEP)]
    return all(ok for ok, _ in res), "\n\n".join(m for _, m in res)


def cmd_recordar(arg):
    send(crear_recordatorios(arg)[1])


def recordar_desde_afuera():
    """Modo `bot.py --recordar`: lee una frase por stdin y crea el recordatorio (lo usa el bot de la PC por SSH).
    Imprime el mensaje para el usuario. Codigo de salida: 0 creado, 2 no se pudo (el mensaje explica por que), 3 la frase no pedia un recordatorio."""
    frase = sys.stdin.buffer.read().decode("utf-8", "replace").strip()[:1000]
    if "?" in frase or re.match(r"^\W*(que|como|cual|cuales|cuando|donde|por que|explic|decime|dime|contame)", frase.translate(_ACC).lower()):
        return 3                                             # es una pregunta: que la responda el modelo
    try:
        if frase.lower().startswith("/recordar"):
            canon = frase[len("/recordar"):].strip()
        else:
            canon = natural_remind(frase)
    except ValueError as e:
        print(e)
        return 2
    if canon is None:
        return 3
    with contextlib.redirect_stdout(io.StringIO()):        # el log del bot no debe mezclarse con la respuesta
        ok, msg = crear_recordatorios(canon)
    print(msg)
    return 0 if ok else 2


def cmd_recordatorios():
    with REM_LOCK:
        items = sorted(rem_load(), key=lambda r: r["ts"])
    if not items:
        send("No hay recordatorios pendientes.")
        return
    # un boton por recordatorio para borrarlo; el dato lleva id y hora para que un boton viejo no borre otro recordatorio
    botones = [[{"text": ("\U0001F5D1 #%d %s %s" % (r["id"], rem_when(r["ts"]), r["text"]))[:60],
                 "callback_data": "r1:%d:%d" % (r["id"], int(r["ts"]))}] for r in items]
    botones.append([{"text": "Borrar todos (%d)" % len(items), "callback_data": "rall"}, {"text": "Cerrar", "callback_data": "no"}])
    send("Recordatorios pendientes (toca uno para borrarlo):\n" + "\n".join(
        "#%d  %s%s - %s%s" % (r["id"], rem_when(r["ts"]), " (diario)" if r.get("repeat") else "", r["text"],
                               " [aviso %d min antes]" % r["pre"] if r.get("pre") else "") for r in items),
        markup={"inline_keyboard": botones})


def borrar_recordatorios(id_=None, ts=None):
    """Borra uno (si coincide id y hora) o todos (id_ None). Devuelve cuantos borro."""
    with REM_LOCK:
        items = rem_load()
        if id_ is None:
            keep = []
        else:
            keep = [r for r in items if not (r["id"] == id_ and int(r["ts"]) == ts)]
        rem_save(keep)
    return len(items) - len(keep)


def cmd_olvidar(arg):
    arg = arg.strip().lower()
    with REM_LOCK:
        items = rem_load()
        if arg in ("todos", "todo"):
            n = len(items)
            for r in items:
                rem_log_fin(r, "borrado")
            rem_save([])
            send("Borre %d recordatorio(s)." % n)
            return
        if not arg.isdigit():
            send("Uso: /olvidar N (el numero que muestra /recordatorios) o /olvidar todos")
            return
        keep = [r for r in items if r["id"] != int(arg)]
        if len(keep) == len(items):
            send("No hay un recordatorio #%s. Mira /recordatorios." % arg)
            return
        for r in items:
            if r["id"] == int(arg):
                rem_log_fin(r, "borrado")
        rem_save(keep)
    send("Borrado el recordatorio #%s." % arg)


def _marcar_previo_enviado(r):
    with REM_LOCK:
        items = rem_load()
        for x in items:
            if x["id"] == r["id"] and x["ts"] == r["ts"]:
                x["pre_sent"] = True
                rem_log(x, "aviso previo enviado")
        rem_save(items)


def _enviar_previos(now):
    """Aviso previo ("falta poco"): una sola vez por recordatorio."""
    with REM_LOCK:
        previos = [dict(r) for r in rem_load()
                   if r.get("pre") and not r.get("pre_sent") and r["ts"] - r["pre"] * 60 <= now < r["ts"]]
    for r in previos:
        try:
            api("sendMessage", chat_id=OWNER, text="Falta poco (%s): %s\n(Es para %s)" % (fmt_dur(r["ts"] - now), r["text"], rem_when(r["ts"])))
        except Exception as e:
            log("aviso previo #%s: no se pudo enviar, reintento (%s)" % (r["id"], e))
            continue
        _marcar_previo_enviado(r)
        log("aviso previo #%s enviado" % r["id"])


def _reprogramar_o_borrar(r):
    """Recien despues de avisar: el diario pasa al proximo dia, el resto se borra."""
    with REM_LOCK:
        items = rem_load()
        for x in list(items):
            if x["id"] != r["id"]:
                continue
            rem_log(x, "enviado")
            if x.get("repeat") == "daily":
                dt = datetime.datetime.fromtimestamp(x["ts"])
                while dt.timestamp() <= time.time():
                    dt += datetime.timedelta(days=1)
                x["ts"] = dt.timestamp()
                x["pre_sent"] = False            # el aviso previo vuelve a valer para el dia siguiente
            else:
                items.remove(x)
                rem_log_olvidar(x)           # termino: su texto sale del historial
        rem_save(items)


def _enviar_vencidos(now):
    with REM_LOCK:
        vencidos = [dict(r) for r in rem_load() if r["ts"] <= now]
    for r in vencidos:
        msg = "Recordatorio: %s" % r["text"]
        if now - r["ts"] > 300:
            msg += "\n(Era para %s; el bot estaba apagado o sin red.)" % rem_when(r["ts"])
        try:
            api("sendMessage", chat_id=OWNER, text=msg)
        except Exception as e:
            log("recordatorio #%s: no se pudo enviar, reintento (%s)" % (r["id"], e))
            continue
        _reprogramar_o_borrar(r)
        log("recordatorio #%s enviado" % r["id"])


def latido():
    """Marca que el bot sigue vivo (cada 15 s). Si esto deja de actualizarse, el bot de la PC avisa por Telegram."""
    try:
        with open(HEARTBEAT, "w") as f:
            f.write("%.0f" % time.time())
    except OSError:
        pass


def reminders_loop():
    while True:
        latido()
        try:
            now = time.time()
            _enviar_previos(now)
            _enviar_vencidos(now)
        except Exception as e:
            log("reminders_loop error:", e)
        time.sleep(15)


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
    if not text.startswith("/"):        # frase normal: si pide un recordatorio, se crea (sin modelo de IA)
        try:
            canon = natural_remind(text)
        except ValueError as e:
            send(str(e))
            return
        if canon:
            cmd_recordar(canon)
            return
    cmd = text.split()[0].split("@")[0].lower()
    if cmd in ("/start", "/ayuda", "/help"):
        send("Comandos:\n/estado - estado de " + EL_SRV + " y de la PC\n/pc - la PC esta prendida?\n"
             "/prender - enciende la PC (Wake-on-LAN)\n/apagar - apaga la PC (60 s, con confirmacion)\n"
             "/suspender - suspende la PC (con confirmacion)\n/cancelar - cancela un apagado en curso\n/ram - libera la memoria en cache de la PC\n"
             "/recordar - te avisa algo a una hora (ej: /recordar 17:30 llamar). Tambien podes escribir normal: recordame el 11/12 a las 10 am inscripciones\n/recordatorios - ver los pendientes\n/olvidar N - borrar uno")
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
    elif cmd == "/recordar":
        cmd_recordar(text.partition(" ")[2])
    elif cmd == "/recordatorios":
        cmd_recordatorios()
    elif cmd == "/olvidar":
        cmd_olvidar(text.partition(" ")[2])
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
                send("Alerta: queda poco disco en %s (%d%% libre)." % (EL_SRV, free_pct))
            elif free_pct >= CFG["disk_alert_free_pct"] + 3:
                disk_alert = False
            mi = meminfo()
            avail_pct = mi["MemAvailable"] * 100 / mi["MemTotal"]
            if avail_pct < CFG["mem_alert_avail_pct"] and not mem_alert:
                mem_alert = True
                send("Alerta: poca RAM disponible en %s (%d%%)." % (EL_SRV, avail_pct))
            elif avail_pct >= CFG["mem_alert_avail_pct"] + 5:
                mem_alert = False
            b = battery()
            if b and b.get("percentage") is not None:
                pct = b["percentage"]
                if pct <= 20 and b.get("status") != "CHARGING" and not bat_alert:
                    bat_alert = True
                    send("Alerta: bateria de %s al %d%% y sin cargar." % (EL_SRV, pct))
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
    if "--recordar" in sys.argv:
        sys.exit(recordar_desde_afuera())
    if "--push" in sys.argv:
        key = sys.argv[sys.argv.index("--push") + 1]
        print("push", key, "->", trigger(key))
        return
    lock = open(os.path.join(DIR, "bot.lock"), "w")
    try:                                # una sola instancia a la vez
        bloquear_archivo(lock, esperar=False)
    except OSError:
        log("ya hay otra instancia, salgo")
        return
    log("bot iniciado")
    try:
        api("setMyCommands", commands=[
            {"command": "estado", "description": "Estado del servidor y de la PC"},
            {"command": "pc", "description": "La PC esta prendida?"},
            {"command": "prender", "description": "Encender la PC (Wake-on-LAN)"},
            {"command": "apagar", "description": "Apagar la PC (con confirmacion)"},
            {"command": "suspender", "description": "Suspender la PC (con confirmacion)"},
            {"command": "cancelar", "description": "Cancelar un apagado en curso"},
            {"command": "ram", "description": "Liberar RAM en cache de la PC"},
            {"command": "recordar", "description": "Avisarme algo a una hora"},
            {"command": "recordatorios", "description": "Ver recordatorios pendientes"},
            {"command": "olvidar", "description": "Borrar un recordatorio"},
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
    threading.Thread(target=reminders_loop, daemon=True).start()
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
