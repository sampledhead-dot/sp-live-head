"""26.12.24 · Programa de Mac: la SP se lee con el puerto serie del proceso principal (shDesktop.spSerial), como la app de
Roland (hilo propio que vacía /dev/cu.usbmodem…), en vez de con Web Serial, que en el iMac del usuario perdía mensajes enteros.
Puerto nativo falso + SP simulada (tests/sim404.js): elección del puerto de la SP, abrir el proyecto 7 (= byte a byte), ráfagas
perdidas, la SP que cierra sola el archivo a los ~2,2 s (informe de las 20:19: después todo daba «0 de 1024 bytes»)
y vuelta a Web Serial si no hay puerto nativo."""
import os, json, base64, time
from playwright.sync_api import sync_playwright
HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, "..", "index.html"))
P1 = "/tmp/spin/PROJECT_demo_sh/PROJECT_demo sh"
fails = []
def check(c, m): print(("  OK   " if c else "  FALLA ") + m); (None if c else fails.append(m))
def files_of(folder, proj):
    out = {}
    for dp, _, fs in os.walk(folder):
        for f in fs:
            full = os.path.join(dp, f); rel = os.path.relpath(full, folder).replace(os.sep, "/")
            out["/SP404REMOTE///ROLAND/SP-404MKII/PROJECT_%02d/%s" % (proj, rel)] = base64.b64encode(open(full, "rb").read()).decode()
    return out
F = files_of(P1, 7); F.update(files_of(P1, 8))
SETUP = """function(sim){ Object.keys(F).forEach(function(k){ sim.addFile(k, d(F[k])); }); sim.project = 7; sim.reloadProject(); }"""
def init(native_none=False):
    return open(os.path.join(HERE, "sim404.js")).read() + """
;(function(){ var F = %s; function d(s){var b=atob(s),u=new Uint8Array(b.length);for(var i=0;i<b.length;i++)u[i]=b.charCodeAt(i);return u;}
var setup = %s; installFakeSerial(setup); installFakeNative(setup, { none: %s }); })();
""" % (json.dumps(F), SETUP, "true" if native_none else "false")
H = 'SPL.state.P.pads.map(p => { const d = p.data; if (!d) return 0; const u = new Uint8Array(d.buffer || d); let h = 0; for (let i = 0; i < u.length; i++) h = (h * 31 + u[i]) | 0; return u.length + ":" + h; })'
OPEN = "window.__done = 0; window.__err = ''; (async () => { const P = await SPL.dev.openProject(7); await SPL.ui.loadProject(P); window.__done = Date.now(); })().catch(e => { window.__err = String(e); })"
def open7(pg, timeout=120000):
    t0 = pg.evaluate("Date.now()"); pg.evaluate(OPEN)
    pg.wait_for_function("window.__done || window.__err", timeout=timeout)
    r = pg.evaluate("[window.__err || '', SPL.state.P ? SPL.state.P.pads.filter(SPL.model.hasSound).length : -1, SPL.state.P ? SPL.state.P.patterns.length : -1, window.__done]")
    return r, (r[3] - t0) / 1000.0 if r[3] else -1
with sync_playwright() as p:
    br = p.chromium.launch(args=["--autoplay-policy=no-user-gesture-required"])
    pg = br.new_page(viewport={"width": 1360, "height": 872}); errs = []
    pg.on("pageerror", lambda e: errs.append(str(e))); pg.on("dialog", lambda d: d.accept())
    pg.add_init_script(init()); pg.goto("file://" + ROOT)
    print("== Conectar en el programa de Mac ==")
    check(pg.evaluate("SPL.dev.available()") == "native", "transporte elegido: puerto nativo (antes que Web Serial)")
    pg.evaluate("SPL.dev.follow.on = false; SPL.dev.connect()")
    pg.wait_for_function("SPL.dev.connected() && SPL.dev.info", timeout=15000)
    check(pg.evaluate("SPL.dev.kind") == "Puerto serie nativo", "conectada por %s" % pg.evaluate("SPL.dev.kind"))
    check(pg.evaluate("window.__nativeOpened") == "/dev/cu.usbmodemSP4041", "abre el puerto que ioreg dice que es la SP, no el otro: %s" % pg.evaluate("window.__nativeOpened"))
    check(pg.evaluate("SPL.dev.d.readStep") == 0x20000, "lee a lo grande, como la app de Roland (%d B)" % pg.evaluate("SPL.dev.d.readStep"))
    print("== Abrir el proyecto 7 (trozos de 512 B, como lee la app de Roland) ==")
    pg.evaluate("__sim.chunk = 512")
    r, s = open7(pg)
    check(not r[0] and r[1] == 20 and r[2] == 9, "20 muestras y 9 patrones (%s) en %.1f s" % (r[:3], s))
    pg.evaluate("window.__h1 = " + H)
    print("== Ráfagas con mensajes perdidos y la SP cerrando el archivo a los 2,2 s ==")
    pg.evaluate("__sim.lossEvery = 5; __sim.lost = 0; __sim.handleIdle = 2200; __sim.idleClosed = 0")
    r, s = open7(pg)
    bad = pg.evaluate("(() => { const h2 = %s; return h2.map((x, i) => x === __h1[i] ? 1 : [i]).filter(x => x !== 1); })()" % H)
    check(not r[0] and r[1] == 20 and r[2] == 9 and not bad, "20 muestras idénticas y 9 patrones aunque se perdieron %d mensajes (%.1f s)" % (pg.evaluate("__sim.lost"), s))
    check(pg.evaluate("SPL.dev.d.readStep") == 0x5000, "tras perder mensajes en ráfaga baja a trozos de un mensaje (%d B)" % pg.evaluate("SPL.dev.d.readStep"))
    print("== Como el informe de las 20:19: la SP ya ha cerrado el archivo cuando se repite la parte ==")
    pg.evaluate("__sim.lossEvery = 25; __sim.lossMin = 0; __sim.lossSingle = true; __sim.lost = 0; __sim.handleIdle = 300; __sim.idleClosed = 0; SPL.dev.d.readStep = 0x5000")
    r, s = open7(pg)
    bad = pg.evaluate("(() => { const h2 = %s; return h2.map((x, i) => x === __h1[i] ? 1 : [i]).filter(x => x !== 1); })()" % H)
    ic = pg.evaluate("__sim.idleClosed")
    check(ic >= 1, "la SP cerró sola el archivo %d veces" % ic)
    check(not r[0] and r[1] == 20 and r[2] == 9 and not bad, "la app vuelve a abrir el archivo y sigue: 20 muestras idénticas, 9 patrones (%s, %.1f s)" % (r[:3], s))
    steps = pg.evaluate("SPL.steps.join(' | ')")
    check("0 de" not in steps.split("Leyendo PADCONF")[-1] or "se repite una parte" in steps, "el informe anota las partes repetidas")
    pg.evaluate("__sim.lossEvery = 0; __sim.handleIdle = 0")
    print("== Informe de las 21:30: abrir justo después de cambiar la SP de proyecto (la SP aún lo está cargando) ==")
    pg.evaluate("__sim.loadDelay = 2500; window.__done = 0; window.__err = ''; (async () => { await SPL.dev.selectProject(7); const P = await SPL.dev.openProject(7); await SPL.ui.loadProject(P); window.__done = Date.now(); })().catch(e => { window.__err = String(e); })")
    pg.wait_for_function("window.__done || window.__err", timeout=60000)
    r = pg.evaluate("[window.__err || '', SPL.state.P.pads.filter(SPL.model.hasSound).length, SPL.state.P.patterns.length, __sim.emptyReads || 0, SPL.state.P.fromDevice && SPL.state.P.fromDevice.project]")
    steps = pg.evaluate("SPL.steps.join(' | ')")
    check(r[3] > 0, "la SP devolvió pads vacíos mientras cargaba (%d lecturas)" % r[3])
    check(not r[0] and r[1] == 20 and r[2] == 9, "la app esperó y abrió el proyecto 7 entero: %d muestras, %d patrones (%s)" % (r[1], r[2], r[0]))
    check("aún está cargando" in steps and "proyecto cargado" in steps, "el informe dice que esperó a la SP")
    pg.evaluate("__sim.loadDelay = 0")
    check(not errs, "sin errores de página: %s" % errs[:3])
    pg.close()
    print("== Sin puerto nativo de la SP: vuelve a Web Serial ==")
    pg = br.new_page(viewport={"width": 1360, "height": 872}); errs = []
    pg.on("pageerror", lambda e: errs.append(str(e)))
    pg.add_init_script(init(native_none=True)); pg.goto("file://" + ROOT)
    pg.evaluate("SPL.dev.follow.on = false; SPL.dev.connect()")
    pg.wait_for_function("SPL.dev.connected() && SPL.dev.info", timeout=15000)
    check(pg.evaluate("SPL.dev.kind") == "Web Serial", "conectada por %s" % pg.evaluate("SPL.dev.kind"))
    r, s = open7(pg)
    check(not r[0] and r[1] == 20 and r[2] == 9, "proyecto 7 entero por Web Serial (%s)" % r[:3])
    check(not errs, "sin errores de página: %s" % errs[:3])
    br.close()
print("\nRESULTADO:", "TODO OK" if not fails else "%d FALLOS" % len(fails))
