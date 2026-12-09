"""Pruebas del bot del celular (phone/bot.py). Se ejecutan con: python -m unittest discover -s tests -v

El bot lee config.json y token al importarse, así que se copia a una carpeta temporal con datos falsos.
Corre en Linux/Termux y en Windows (el bot usa fcntl o msvcrt segun el sistema).
"""
import datetime
import importlib.util
import json
import os
import shutil
import subprocess
import tempfile
import time
import unittest
from unittest import mock

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
bot = None
_tmp = None


def setUpModule():
    global bot, _tmp
    _tmp = tempfile.mkdtemp()
    shutil.copy(os.path.join(ROOT, "phone", "bot.py"), _tmp)
    shutil.copy(os.path.join(ROOT, "phone", "config.example.json"), os.path.join(_tmp, "config.json"))
    with open(os.path.join(_tmp, "token"), "w") as f:
        f.write("123:FAKE")
    spec = importlib.util.spec_from_file_location("phone_bot", os.path.join(_tmp, "bot.py"))
    bot = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(bot)


def tearDownModule():
    shutil.rmtree(_tmp, ignore_errors=True)


# "ahora" fijo: martes 8/12/2026 17:16 (hora local)
NOW = datetime.datetime(2026, 12, 8, 17, 16, 0).timestamp()


def cuando(texto):
    ts, txt, rep = bot.parse_remind(texto, NOW)
    return datetime.datetime.fromtimestamp(ts), txt, rep


class WakeOnLan(unittest.TestCase):
    def test_magic_packet_formato(self):
        pkt = bot.magic_packet("AA:BB:CC:DD:EE:FF")
        mac = bytes.fromhex("AABBCCDDEEFF")
        self.assertEqual(len(pkt), 102)
        self.assertEqual(pkt[:6], b"\xff" * 6)
        self.assertEqual(pkt[6:], mac * 16)

    def test_acepta_guiones(self):
        self.assertEqual(bot.magic_packet("aa-bb-cc-dd-ee-ff"), bot.magic_packet("AA:BB:CC:DD:EE:FF"))


class ParseRemind(unittest.TestCase):
    def test_hora_de_hoy(self):
        d, txt, rep = cuando("17:30 llamar al banco")
        self.assertEqual((d.day, d.hour, d.minute), (8, 17, 30))
        self.assertEqual(txt, "llamar al banco")
        self.assertIsNone(rep)

    def test_hora_pasada_va_a_manana(self):
        d, _, _ = cuando("9:00 temprano")
        self.assertEqual((d.day, d.hour), (9, 9))

    def test_formatos_de_hora(self):
        self.assertEqual(cuando("17.30 x")[0].minute, 30)
        self.assertEqual(cuando("17:30hs x")[1], "x")

    def test_en_duracion(self):
        for frase, minutos in [("en 45m a", 45), ("en 1h30m a", 90), ("en 2 horas a", 120),
                               ("en 20 minutos a", 20), ("en 3 dias a", 3 * 24 * 60)]:
            with self.subTest(frase):
                ts, _, _ = bot.parse_remind(frase, NOW)
                self.assertAlmostEqual((ts - NOW) / 60, minutos, delta=1)

    def test_manana(self):
        for frase in ("manana 9:00 pagar", "mañana 9:00 pagar"):
            with self.subTest(frase):
                d, txt, _ = cuando(frase)
                self.assertEqual((d.day, d.hour), (9, 9))
                self.assertEqual(txt, "pagar")

    def test_fecha(self):
        d, _, _ = cuando("25/12 20:00 cena")
        self.assertEqual((d.month, d.day, d.hour), (12, 25, 20))

    def test_diario(self):
        for frase in ("todos los dias 8:00 x", "todos los días 8:00 x", "diario 8:00 x"):
            with self.subTest(frase):
                d, _, rep = cuando(frase)
                self.assertEqual(rep, "daily")
                self.assertEqual((d.day, d.hour), (9, 8))

    def test_entradas_invalidas(self):
        for frase in ("25:00 x", "10:75 x", "31/02 10:00 x", "en 0m x", "sin hora", ""):
            with self.subTest(frase):
                with self.assertRaises(ValueError):
                    bot.parse_remind(frase, NOW)


class LenguajeNatural(unittest.TestCase):
    """Frases normales -> formato de /recordar (sin modelo de IA). "Ahora" fijo: martes 8/12/2026 17:16."""

    CASOS = [
        ("hace un recordatorio para 11/12 a las 10 am para inscripciones de finales", "11/12 10:00 inscripciones de finales"),
        ("Hacé un recordatorio para el 11/12 a las 10 am para inscripciones de finales", "11/12 10:00 inscripciones de finales"),
        ("recordame mañana a las 9 pagar la luz", "manana 09:00 pagar la luz"),
        ("recordame mañana a las 10 de la mañana ir al banco", "manana 10:00 ir al banco"),
        ("avisame en 2 horas que saque la ropa", "en 120m saque la ropa"),
        ("avisame dentro de 30 minutos de llamar a Pedro", "en 30m llamar a Pedro"),
        ("recordame en media hora tomar agua", "en 30m tomar agua"),
        ("recordame el viernes a las 8 de la noche cena con Ana", "11/12 20:00 cena con Ana"),
        ("recordame todos los días a las 8 tomar la pastilla", "todos los dias 08:00 tomar la pastilla"),
        ("recordame llamar a mamá a las 17:30", "17:30 llamar a mamá"),
        ("recordame que tengo que pagar el alquiler el 15 a las 9 am", "15/12 09:00 tengo que pagar el alquiler"),
        ("recordame pasado mañana a las 7 pm gimnasio", "10/12 19:00 gimnasio"),
        ("recordame a las 12 de la noche apagar todo", "00:00 apagar todo"),
        ("recordame al mediodia comer", "12:00 comer"),
        ("Crea un recordatorio para el viernes 11/12 a las 10 am para inscripción de finales", "11/12 10:00 inscripción de finales"),
        ("hace un recordatorio para el 11/12 a las 10 am para inscripción de finales y avisame un rato antes", "antes=30 11/12 10:00 inscripción de finales"),
        # dos horas en la misma frase: dos recordatorios con el mismo texto (separados por REM_SEP)
        ("recordame el 11/12 a las 15:30 y repetí a las 16:00 inscripción de finales", "11/12 15:30 inscripción de finales\x1f11/12 16:00 inscripción de finales"),
        ("recordame el 11/12 a las 15:30 inscripción de finales y repetilo a las 16:00", "11/12 15:30 inscripción de finales\x1f11/12 16:00 inscripción de finales"),
        ("recordame mañana a las 15:30 y a las 16:00 llamar al banco", "manana 15:30 llamar al banco\x1fmanana 16:00 llamar al banco"),
        ("recordame el 11/12 a las 15:30 y repetí a las 16:00 inscripción de finales y avisame un rato antes", "antes=30 11/12 15:30 inscripción de finales\x1f11/12 16:00 inscripción de finales"),
        ("recordame mañana a las 9 pagar la luz, avisame 1 hora antes", "antes=60 manana 09:00 pagar la luz"),
        ("recordame el viernes a las 10 am inscripción de finales con 15 minutos de anticipación", "antes=15 11/12 10:00 inscripción de finales"),
        ("recordame mañana a las 9 reunion y avisame media hora antes", "antes=30 manana 09:00 reunion"),
    ]

    def test_frases_validas(self):
        for frase, esperado in self.CASOS:
            with self.subTest(frase):
                self.assertEqual(bot.natural_remind(frase, NOW), esperado)

    def test_ejemplo_del_usuario_queda_el_viernes_a_las_10(self):
        canon = bot.natural_remind("hace un recordatorio para 11/12 a las 10 am para inscripciones de finales", NOW)
        d, txt, rep = cuando(canon)
        self.assertEqual((d.month, d.day, d.hour, d.minute), (12, 11, 10, 0))
        self.assertEqual(txt, "inscripciones de finales")

    def test_lo_que_no_es_un_recordatorio_se_ignora(self):
        self.assertIsNone(bot.natural_remind("hola como estas", NOW))
        self.assertIsNone(bot.natural_remind("que hora es", NOW))

    def test_faltan_datos_o_son_imposibles(self):
        for frase in ("recordame algo", "recordame a las 10 pm", "recordame hoy a las 9 am algo",
                      "recordame el 31/02 a las 10 am algo", "recordame a las 25:00 algo"):
            with self.subTest(frase):
                with self.assertRaises(ValueError):
                    bot.natural_remind(frase, NOW)


class RecordarDesdeAfuera(unittest.TestCase):
    """`bot.py --recordar`: lo usa el bot de la PC por SSH. Codigos: 0 creado, 2 no se pudo, 3 no era un recordatorio."""

    def setUp(self):
        self.dir = tempfile.mkdtemp()
        p = mock.patch.object(bot, "REM_FILE", os.path.join(self.dir, "r.json"))
        p.start()
        self.addCleanup(p.stop)
        p2 = mock.patch.object(bot, "REM_LOG", os.path.join(self.dir, "r.log"))
        p2.start()
        self.addCleanup(p2.stop)
        p3 = mock.patch.object(bot, "HEARTBEAT", os.path.join(self.dir, "heartbeat"))
        p3.start()
        self.addCleanup(p3.stop)
        self.addCleanup(shutil.rmtree, self.dir, True)

    def _corre(self, frase):
        import io
        class FakeStdin:
            buffer = io.BytesIO(frase.encode("utf-8"))
        salida = io.StringIO()
        with mock.patch.object(bot.sys, "stdin", FakeStdin), mock.patch("sys.stdout", salida):
            codigo = bot.recordar_desde_afuera()
        return codigo, salida.getvalue()

    def test_crea_y_responde(self):
        codigo, salida = self._corre("recordame en 2 horas sacar la ropa")
        self.assertEqual(codigo, 0)
        self.assertIn("Listo (#1)", salida)
        self.assertEqual([r["text"] for r in bot.rem_load()], ["sacar la ropa"])

    def test_formato_de_comando(self):
        codigo, _ = self._corre("/recordar en 1h reunion")
        self.assertEqual(codigo, 0)

    def test_falta_la_hora_es_error_con_explicacion(self):
        codigo, salida = self._corre("recordame pagar la luz")
        self.assertEqual(codigo, 2)
        self.assertIn("No entendi a que hora", salida)
        self.assertEqual(bot.rem_load(), [])

    def test_preguntas_y_charla_no_son_recordatorios(self):
        for frase in ("explicame que es un recordatorio", "hola, que tal", "como configuro un recordatorio en android?"):
            with self.subTest(frase):
                self.assertEqual(self._corre(frase)[0], 3)
        self.assertEqual(bot.rem_load(), [])

    def test_no_pierde_recordatorios_si_se_crean_varios(self):
        for i in range(5):
            self.assertEqual(self._corre("recordame en %d horas tarea %d" % (i + 1, i))[0], 0)
        self.assertEqual(len(bot.rem_load()), 5)


class Recordatorios(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.mkdtemp()
        p = mock.patch.object(bot, "REM_FILE", os.path.join(self.dir, "r.json"))
        p.start()
        self.addCleanup(p.stop)
        p2 = mock.patch.object(bot, "REM_LOG", os.path.join(self.dir, "r.log"))
        p2.start()
        self.addCleanup(p2.stop)
        p3 = mock.patch.object(bot, "HEARTBEAT", os.path.join(self.dir, "heartbeat"))
        p3.start()
        self.addCleanup(p3.stop)
        self.addCleanup(shutil.rmtree, self.dir, True)
        self.enviados = []

    def _corre_un_ciclo(self, api):
        class Fin(Exception):
            pass
        with mock.patch.object(bot, "api", api), mock.patch.object(bot.time, "sleep", side_effect=Fin):
            try:
                bot.reminders_loop()
            except Fin:
                pass

    def test_guardar_y_cargar(self):
        items = [{"id": 1, "ts": 1.0, "text": "a", "repeat": None}]
        bot.rem_save(items)
        self.assertEqual(bot.rem_load(), items)
        self.assertEqual([f for f in os.listdir(self.dir) if f != "r.json"], [])  # sin temporales

    def _historial(self):
        with open(bot.REM_LOG, encoding="utf-8") as f:
            return f.read()

    def test_una_frase_con_dos_horas_crea_dos_recordatorios(self):
        canon = bot.natural_remind("recordame el 11/12 a las 15:30 y repetí a las 16:00 inscripción de finales")
        ok, msg = bot.crear_recordatorios(canon)
        self.assertTrue(ok)
        items = bot.rem_load()
        self.assertEqual([(r["id"], r["text"]) for r in items], [(1, "inscripción de finales"), (2, "inscripción de finales")])
        self.assertEqual([time.strftime("%H:%M", time.localtime(r["ts"])) for r in items], ["15:30", "16:00"])
        self.assertIn("#1", msg)
        self.assertIn("#2", msg)

    def test_el_texto_queda_en_el_historial_y_se_borra_al_terminar(self):
        bot.crear_recordatorio("en 5m pagar la luz")
        bot.crear_recordatorio("en 6m llamar a Ana")
        log = self._historial()
        self.assertIn("\u00abpagar la luz\u00bb", log)
        self.assertIn("\u00abllamar a Ana\u00bb", log)
        # el #1 vence y se envia: su texto sale del historial, el del #2 (pendiente) se queda
        items = bot.rem_load()
        items[0]["ts"] = time.time() - 10
        bot.rem_save(items)
        self._corre_un_ciclo(lambda m, **p: self.enviados.append(p.get("text")))
        log = self._historial()
        self.assertNotIn("pagar la luz", log)
        self.assertIn("#1 enviado: \u00abborrado\u00bb", log)
        self.assertIn("\u00abllamar a Ana\u00bb", log)

    def test_olvidar_tambien_borra_el_texto_del_historial(self):
        bot.crear_recordatorio("en 5m cosa secreta")
        with mock.patch.object(bot, "send"):
            bot.cmd_olvidar("1")
        log = self._historial()
        self.assertNotIn("cosa secreta", log)
        self.assertIn("#1 borrado", log)

    def test_un_id_reusado_no_borra_el_texto_de_otro(self):
        bot.crear_recordatorio("en 5m primero")
        with mock.patch.object(bot, "send"):
            bot.cmd_olvidar("1")                      # el #1 termina
        bot.crear_recordatorio("en 6m segundo")       # vuelve a ser el #1
        log = self._historial()
        self.assertIn("\u00absegundo\u00bb", log)

    def test_el_ciclo_escribe_el_latido(self):
        # el bot de la PC lee este archivo por SSH para saber si el bot del celular sigue vivo
        self._corre_un_ciclo(lambda m, **p: None)
        with open(bot.HEARTBEAT) as f:
            self.assertLess(abs(time.time() - float(f.read())), 5)

    def test_archivo_inexistente_es_lista_vacia(self):
        self.assertEqual(bot.rem_load(), [])

    def test_envia_y_borra_los_vencidos(self):
        now = time.time()
        bot.rem_save([{"id": 1, "ts": now - 600, "text": "atrasado", "repeat": None},
                      {"id": 3, "ts": now + 3600, "text": "futuro", "repeat": None}])
        self._corre_un_ciclo(lambda m, **p: self.enviados.append(p.get("text")))
        self.assertEqual(len(self.enviados), 1)
        self.assertIn("atrasado", self.enviados[0])
        self.assertIn("Era para", self.enviados[0])          # avisa que llegó tarde
        self.assertEqual([r["id"] for r in bot.rem_load()], [3])

    def test_diario_se_reprograma(self):
        now = time.time()
        bot.rem_save([{"id": 2, "ts": now - 10, "text": "diario", "repeat": "daily"}])
        self._corre_un_ciclo(lambda m, **p: self.enviados.append(p.get("text")))
        quedan = bot.rem_load()
        self.assertEqual(len(quedan), 1)
        self.assertGreater(quedan[0]["ts"], now)

    def test_si_falla_la_red_no_se_pierde(self):
        bot.rem_save([{"id": 7, "ts": time.time() - 5, "text": "sin red", "repeat": None}])

        def falla(m, **p):
            raise OSError("sin red")
        self._corre_un_ciclo(falla)
        self.assertEqual([r["id"] for r in bot.rem_load()], [7])

    def test_comandos(self):
        mensajes = []
        with mock.patch.object(bot, "send", lambda t, markup=None: mensajes.append(t)):
            bot.cmd_recordar("en 1h algo")
            self.assertEqual(len(bot.rem_load()), 1)
            bot.cmd_recordar("25:00 mal")                     # no debe guardar nada
            self.assertEqual(len(bot.rem_load()), 1)
            bot.cmd_olvidar("99")
            bot.cmd_olvidar("abc")
            self.assertEqual(len(bot.rem_load()), 1)
            bot.cmd_olvidar("1")
            self.assertEqual(bot.rem_load(), [])

    def _items(self):
        now = time.time()
        bot.rem_save([{"id": 1, "ts": now + 3600, "text": "uno", "repeat": None},
                      {"id": 2, "ts": now + 7200, "text": "dos", "repeat": None},
                      {"id": 3, "ts": now + 9000, "text": "tres", "repeat": "daily"}])
        return bot.rem_load()

    def _callback(self, data):
        enviados = []
        cq = {"id": "q", "from": {"id": bot.OWNER}, "message": {"chat": {"id": bot.OWNER}, "message_id": 1}, "data": data}
        with mock.patch.object(bot, "api", lambda m, **p: None), \
             mock.patch.object(bot, "send", lambda t, markup=None: enviados.append((t, markup))):
            bot.handle_callback(cq)
        return enviados

    def test_la_lista_tiene_un_boton_por_recordatorio(self):
        items = self._items()
        enviados = []
        with mock.patch.object(bot, "send", lambda t, markup=None: enviados.append((t, markup))):
            bot.cmd_recordatorios()
        filas = enviados[0][1]["inline_keyboard"]
        self.assertEqual(len(filas), len(items) + 1)                        # uno por recordatorio + "borrar todos / cerrar"
        self.assertEqual(filas[0][0]["callback_data"], "r1:1:%d" % int(items[0]["ts"]))
        self.assertLessEqual(max(len(b["callback_data"].encode()) for f in filas for b in f), 64)   # limite de Telegram

    def test_boton_borra_solo_ese_y_muestra_la_lista_de_nuevo(self):
        items = self._items()
        enviados = self._callback("r1:2:%d" % int(items[1]["ts"]))
        self.assertEqual([r["id"] for r in bot.rem_load()], [1, 3])
        self.assertIn("borrado", enviados[0][0])
        self.assertIn("pendientes", enviados[1][0])                         # vuelve a mostrar la lista

    def test_boton_viejo_no_borra_otro_recordatorio_con_el_mismo_id(self):
        items = self._items()
        enviados = self._callback("r1:2:%d" % (int(items[1]["ts"]) + 999))  # misma id, otra hora
        self.assertEqual(len(bot.rem_load()), 3)
        self.assertIn("ya no existe", enviados[0][0])

    def test_borrar_todos_pide_confirmacion(self):
        self._items()
        enviados = self._callback("rall")
        self.assertEqual(len(bot.rem_load()), 3)                            # todavia no borro nada
        self.assertIn("Seguro", enviados[0][0])
        confirmar = enviados[0][1]["inline_keyboard"][0][0]["callback_data"]
        enviados = self._callback(confirmar)
        self.assertEqual(bot.rem_load(), [])
        self.assertIn("Borre 3", enviados[0][0])

    def test_confirmacion_de_borrar_todos_vence(self):
        self._items()
        self._callback("rallok:%d" % (int(time.time()) - 500))
        self.assertEqual(len(bot.rem_load()), 3)

    def test_callback_de_otra_persona_se_ignora(self):
        self._items()
        cq = {"id": "q", "from": {"id": bot.OWNER + 1}, "message": {"chat": {"id": bot.OWNER}, "message_id": 1}, "data": "rallok:%d" % int(time.time())}
        with mock.patch.object(bot, "api", lambda m, **p: None), mock.patch.object(bot, "send", lambda t, markup=None: None):
            bot.handle_callback(cq)
        self.assertEqual(len(bot.rem_load()), 3)

    def test_aviso_previo_se_envia_una_sola_vez(self):
        now = time.time()
        bot.rem_save([{"id": 1, "ts": now + 20 * 60, "text": "inscripcion", "repeat": None, "pre": 30, "pre_sent": False}])
        self._corre_un_ciclo(lambda m, **p: self.enviados.append(p.get("text")))
        self.assertEqual(len(self.enviados), 1)
        self.assertIn("Falta poco", self.enviados[0])
        self.assertIn("inscripcion", self.enviados[0])
        self.assertTrue(bot.rem_load()[0]["pre_sent"])                      # el recordatorio sigue pendiente
        self._corre_un_ciclo(lambda m, **p: self.enviados.append(p.get("text")))
        self.assertEqual(len(self.enviados), 1)                             # no se repite

    def test_aviso_previo_no_antes_de_tiempo(self):
        now = time.time()
        bot.rem_save([{"id": 1, "ts": now + 3 * 3600, "text": "x", "repeat": None, "pre": 30, "pre_sent": False}])
        self._corre_un_ciclo(lambda m, **p: self.enviados.append(p.get("text")))
        self.assertEqual(self.enviados, [])

    def test_aviso_previo_si_falla_la_red_se_reintenta(self):
        now = time.time()
        bot.rem_save([{"id": 1, "ts": now + 20 * 60, "text": "x", "repeat": None, "pre": 30, "pre_sent": False}])

        def falla(m, **p):
            raise OSError("sin red")
        self._corre_un_ciclo(falla)
        self.assertFalse(bot.rem_load()[0]["pre_sent"])
        self._corre_un_ciclo(lambda m, **p: self.enviados.append(p.get("text")))
        self.assertEqual(len(self.enviados), 1)

    def test_si_el_bot_estaba_apagado_no_manda_aviso_previo_viejo(self):
        now = time.time()
        bot.rem_save([{"id": 1, "ts": now - 60, "text": "x", "repeat": None, "pre": 30, "pre_sent": False}])
        self._corre_un_ciclo(lambda m, **p: self.enviados.append(p.get("text")))
        self.assertEqual(len(self.enviados), 1)
        self.assertTrue(self.enviados[0].startswith("Recordatorio:"))       # solo el recordatorio, sin "Falta poco"

    def test_diario_con_aviso_previo_lo_rearma(self):
        now = time.time()
        bot.rem_save([{"id": 1, "ts": now - 5, "text": "d", "repeat": "daily", "pre": 30, "pre_sent": True}])
        self._corre_un_ciclo(lambda m, **p: self.enviados.append(p.get("text")))
        self.assertFalse(bot.rem_load()[0]["pre_sent"])

    def test_crear_con_aviso_previo(self):
        ok, msg = bot.crear_recordatorio("antes=30 en 3h inscripcion")
        self.assertTrue(ok)
        self.assertIn("Aviso previo", msg)
        self.assertEqual(bot.rem_load()[0]["pre"], 30)

    def test_aviso_previo_que_ya_paso_se_descarta_y_avisa(self):
        ok, msg = bot.crear_recordatorio("antes=60 en 10m algo")
        self.assertTrue(ok)
        self.assertIn("solo te aviso a la hora", msg)
        self.assertNotIn("pre", bot.rem_load()[0])

    def test_tope_de_recordatorios(self):
        bot.rem_save([{"id": i, "ts": time.time() + 3600, "text": "x", "repeat": None}
                      for i in range(1, bot.REM_MAX + 1)])
        with mock.patch.object(bot, "send", lambda t, markup=None: None):
            bot.cmd_recordar("en 1h uno mas")
        self.assertEqual(len(bot.rem_load()), bot.REM_MAX)


class Config(unittest.TestCase):
    def test_ejemplo_de_config_es_json_valido_con_campos_clave(self):
        with open(os.path.join(ROOT, "phone", "config.example.json")) as f:
            cfg = json.load(f)
        for clave in ("owner_id", "pc_mac", "pc_ip", "pc_cert_sha256"):
            self.assertIn(clave, cfg)


class ServidorLinux(unittest.TestCase):
    """Archivos para usar una PC vieja como servidor (no se prueban en hardware real, solo su forma)."""

    def test_nombre_por_defecto_es_celular(self):
        self.assertEqual(bot.SRV, "Celular")
        self.assertEqual(bot.EL_SRV, "el celular")

    def test_config_de_ejemplo_del_servidor(self):
        with open(os.path.join(ROOT, "server-linux", "config.example.json")) as f:
            cfg = json.load(f)
        self.assertEqual(cfg["server_name"], "Servidor")
        for clave in ("owner_id", "pc_mac", "pc_ip", "pc_cert_sha256"):
            self.assertIn(clave, cfg)

    def test_unidad_systemd(self):
        with open(os.path.join(ROOT, "server-linux", "phonebot.service")) as f:
            txt = f.read()
        for esperado in ("[Unit]", "[Service]", "[Install]", "Restart=always", "User=__USER__",
                         "ExecStart=/usr/bin/python3 __DIR__/bot.py", "WantedBy=multi-user.target"):
            self.assertIn(esperado, txt)

    def test_install_sh_tiene_sintaxis_valida(self):
        try:
            ok = shutil.which("bash") and subprocess.run(["bash", "-c", "true"], capture_output=True).returncode == 0
        except OSError:
            ok = False
        if not ok:
            self.skipTest("no hay un bash que funcione")
        r = subprocess.run(["bash", "-n", os.path.join(ROOT, "server-linux", "install.sh")], capture_output=True, text=True)
        self.assertEqual(r.returncode, 0, r.stderr)

    def test_install_sh_no_pone_secretos_en_la_linea_de_comandos(self):
        with open(os.path.join(ROOT, "server-linux", "install.sh")) as f:
            txt = f.read()
        self.assertIn("read -rs", txt)
        self.assertIn("chmod 600", txt)

    def test_config_de_ejemplo_de_windows(self):
        with open(os.path.join(ROOT, "server-windows", "config.example.json")) as f:
            cfg = json.load(f)
        self.assertEqual(cfg["server_name"], "Servidor")
        self.assertEqual(cfg["log_file"], "bot.log")

    def test_install_ps1_existe_y_no_pone_secretos_en_claro(self):
        with open(os.path.join(ROOT, "server-windows", "install.ps1"), encoding="utf-8") as f:
            txt = f.read()
        self.assertIn("-AsSecureString", txt)       # los tokens se piden sin mostrarlos
        self.assertIn("icacls", txt)                # y el archivo queda legible solo para el usuario
        self.assertIn("Register-ScheduledTask", txt)

    def test_log_se_guarda_en_archivo_con_rotacion(self):
        d = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, d, True)
        with mock.patch.dict(bot.CFG, {"log_file": "x.log"}), mock.patch.object(bot, "DIR", d):
            bot.log("hola", "mundo")
            with open(os.path.join(d, "x.log"), encoding="utf-8") as f:
                self.assertIn("hola mundo", f.read())
            with open(os.path.join(d, "x.log"), "w") as f:
                f.write("x" * 1048577)
            bot.log("nuevo")
            self.assertTrue(os.path.exists(os.path.join(d, "x.log.1")))
            with open(os.path.join(d, "x.log"), encoding="utf-8") as f:
                self.assertIn("nuevo", f.read())

    def test_ram_y_arranque_del_sistema_son_razonables(self):
        mi = bot.meminfo()
        self.assertGreater(mi["MemTotal"], 0)
        self.assertGreaterEqual(mi["MemTotal"], mi["MemAvailable"])
        self.assertGreater(bot.boot_seconds(), 0)


def _archivos(carpetas, ext):
    for c in carpetas:
        for nombre in sorted(os.listdir(os.path.join(ROOT, c))):
            if nombre.endswith(ext):
                yield os.path.join(ROOT, c, nombre)


class ScriptsSintaxis(unittest.TestCase):
    """Todos los scripts del repo (no solo install.sh) tienen sintaxis valida y los finales de linea correctos."""

    def test_scripts_sh_sin_crlf(self):
        """Un .sh con CRLF falla en Termux/Linux ("/bin/sh^M: bad interpreter")."""
        for ruta in _archivos(["phone", "server-linux"], ".sh"):
            with open(ruta, "rb") as f:
                self.assertNotIn(b"\r\n", f.read(), os.path.basename(ruta))

    def test_scripts_sh_con_sintaxis_valida(self):
        try:
            ok = shutil.which("bash") and subprocess.run(["bash", "-c", "true"], capture_output=True).returncode == 0
        except OSError:
            ok = False
        if not ok:
            self.skipTest("no hay un bash que funcione")
        for ruta in _archivos(["phone", "server-linux"], ".sh"):
            r = subprocess.run(["bash", "-n", ruta], capture_output=True, text=True)
            self.assertEqual(r.returncode, 0, "%s: %s" % (os.path.basename(ruta), r.stderr))

    def test_scripts_ps1_con_sintaxis_valida(self):
        ps = shutil.which("pwsh") or shutil.which("powershell")
        if not ps:
            self.skipTest("no hay PowerShell")
        for ruta in _archivos(["pc", "server-windows"], ".ps1"):
            codigo = ("$e=$null;[void][System.Management.Automation.Language.Parser]::ParseFile($env:RUTA_PS1,[ref]$null,[ref]$e);"
                      "if($e){$e|%{$_.Message};exit 1}")
            r = subprocess.run([ps, "-NoProfile", "-Command", codigo],
                               capture_output=True, text=True, env=dict(os.environ, RUTA_PS1=ruta))
            self.assertEqual(r.returncode, 0, "%s: %s" % (os.path.basename(ruta), r.stdout + r.stderr))


if __name__ == "__main__":
    unittest.main()
