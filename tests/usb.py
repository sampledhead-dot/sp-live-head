"""SP-404MK2 por USB con una SP simulada (tests/sim404.js, según SparkyMK2) y un SHUsb falso como el del APK:
conectar, lista de proyectos, abrir el proyecto actual (pads en vivo) y otro (PADCONF), comparar con abrir el zip,
gestor de archivos (memoria y SD: listar, subir, renombrar, descargar, carpeta, borrar), enviar y traer pads, copia zip."""
import os, sys, io, json, base64, zipfile
from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.environ.get("SH_INDEX") or os.path.abspath(os.path.join(HERE, "..", "index.html"))
P1 = "/tmp/spin/PROJECT_demo_sh/PROJECT_demo sh"
P2 = "/tmp/spin/PROJECT_demo_sh_3/PROJECT_demo sh 3"
fails = []


def check(c, m):
    print(("  OK   " if c else "  FALLA ") + m)
    if not c:
        fails.append(m)


def files_of(folder, proj):
    out = {}
    for dp, _, fs in os.walk(folder):
        for f in fs:
            full = os.path.join(dp, f)
            rel = os.path.relpath(full, folder).replace(os.sep, "/")
            out["/SP404REMOTE///ROLAND/SP-404MKII/PROJECT_%02d/%s" % (proj, rel)] = base64.b64encode(open(full, "rb").read()).decode()
    return out


def zip_of(folder, path):
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as z:
        for dp, _, fs in os.walk(folder):
            for f in fs:
                full = os.path.join(dp, f)
                z.write(full, os.path.join(os.path.basename(folder), os.path.relpath(full, folder)))
    return path


F = files_of(P1, 3)
F.update(files_of(P2, 5))
INIT = open(os.path.join(HERE, "sim404.js")).read() + """
;(function(){ var F = %s; function d(s){var b=atob(s),u=new Uint8Array(b.length);for(var i=0;i<b.length;i++)u[i]=b.charCodeAt(i);return u;}
installFakeShUsb(function(sim){ Object.keys(F).forEach(function(k){ sim.addFile(k, d(F[k])); });
  sim.loadPadconf(sim.fs['/SP404REMOTE///ROLAND/SP-404MKII/PROJECT_03/PADCONF.BIN']);
  sim.names[4] = 'demo sh 3';
  sim.addFile('/IMPORT/viejo.wav', new Uint8Array([82,73,70,70,0,0,0,0]));
  window.__simReady = true; }); })();
""" % json.dumps(F)


def model_json(pg):
    return pg.evaluate("""() => { const j = SPL.model.toJSON(SPL.state.P); delete j.saved; delete j.version; delete j.name; delete j.warnings;
      j.pads.forEach(p => { delete p.wav; }); return JSON.stringify(j); }""")


with sync_playwright() as p:
    br = p.chromium.launch(args=["--autoplay-policy=no-user-gesture-required"])
    ctx = br.new_context(viewport={"width": 1500, "height": 950}, accept_downloads=True)
    errs = []
    # referencia: abrir los zips
    ref = {}
    for key, folder in (("p3", P1), ("p5", P2)):
        pg = ctx.new_page()
        pg.goto("file://" + ROOT)
        pg.set_input_files("#file", zip_of(folder, "/tmp/usb_%s.zip" % key))
        pg.wait_for_function("SPL.state.P && SPL.state.pat && !document.querySelector('#editor').hidden", timeout=60000)
        ref[key] = model_json(pg)
        pg.close()

    pg = ctx.new_page()
    pg.on("pageerror", lambda e: errs.append(str(e)))
    pg.on("console", lambda m: errs.append(m.text) if m.type == "error" else None)
    pg.on("dialog", lambda d: d.accept())
    pg.add_init_script(INIT)
    pg.goto("file://" + ROOT)
    print("== Conectar ==")
    check(pg.evaluate("SPL.dev.available()") == "apk", "con el SHUsb del APK, la app usa el USB del teléfono")
    pg.evaluate("SPL.dev.follow.project = false")     # aquí se prueba abrir otro proyecto SIN cambiar la SP (lo otro, en livesp.py)
    pg.click("#btn-usb2")
    pg.click("#modal-body button:has-text('Conectar')")
    pg.wait_for_function("SPL.dev.connected() && SPL.dev.info", timeout=15000)
    pg.wait_for_selector("#modal-body .projitem")
    head = pg.inner_text("#modal-body .devhead")
    check("proyecto actual 3" in head and "demo sh" in head, "cabecera: «%s»" % head.replace("\n", " ")[:90])
    names = pg.eval_on_selector_all("#modal-body .projitem b", "els => els.map(e => e.textContent)")
    check(len(names) == 16 and names[2].endswith("demo sh") and names[4].endswith("demo sh 3"), "lista los 16 proyectos de la SP: %s…" % names[:5])

    print("== Abrir el proyecto actual (pads leídos en vivo) ==")
    pg.click("#modal-body .projitem:nth-child(3) button:has-text('Abrir en la app')")
    pg.wait_for_function("SPL.state.P && SPL.state.P.fromDevice && !document.querySelector('#editor').hidden", timeout=60000)
    got = model_json(pg)
    check(got == ref["p3"], "el proyecto 3 abierto por USB es idéntico al abierto desde su zip (pads, ajustes, muestras, patrones)")
    log = pg.evaluate("__sim.log.filter(x => x.indexOf('c5 9e') === 0).length")
    check(log >= 160, "se leyeron los 160 pads en vivo (%d peticiones 9E)" % log)
    check(pg.is_visible("#dev-badge") and "proyecto 3" in pg.inner_text("#dev-badge"), "en la app se ve «SP conectada»")

    print("== Abrir otro proyecto (desde su PADCONF.BIN) ==")
    pg.click("#btn-usb")
    pg.wait_for_selector("#modal-body .projitem")
    pg.click("#modal-body .projitem:nth-child(5) button:has-text('Abrir en la app')")
    pg.wait_for_function("SPL.state.P && SPL.state.P.fromDevice && SPL.state.P.fromDevice.project === 5", timeout=60000)
    check(model_json(pg) == ref["p5"], "el proyecto 5 abierto por USB es idéntico al de su zip")
    check(pg.evaluate("SPL.state.P.name") == "demo sh 3", "nombre del proyecto tomado de la SP")

    print("== Archivos ==")
    pg.click("#btn-usb")
    pg.click("#modal-body .seg button:has-text('Archivos')")
    pg.wait_for_selector("#modal-body .fileitem")
    root_items = pg.eval_on_selector_all("#modal-body .fileitem .fname", "els => els.map(e => e.textContent)")
    check(any("ROLAND" in x for x in root_items), "memoria interna: %s" % root_items)
    pg.click("#modal-body .fileitem .fname:has-text('ROLAND')")
    pg.wait_for_selector("#modal-body .fileitem .fname:has-text('SP-404MKII')")
    pg.click("#modal-body .fileitem .fname:has-text('SP-404MKII')")
    pg.wait_for_selector("#modal-body .fileitem .fname:has-text('PROJECT_03')")
    pg.click("#modal-body .fileitem .fname:has-text('PROJECT_03')")
    pg.wait_for_selector("#modal-body .fileitem .fname:has-text('PADCONF.BIN')")
    sizes = pg.eval_on_selector_all("#modal-body .fileitem", "els => els.map(e => e.textContent)")
    check(any("PADCONF.BIN" in x and "KB" in x for x in sizes), "carpeta de un proyecto con tamaños: %s" % [s[:30] for s in sizes][:4])
    with pg.expect_download() as dl:
        pg.click("#modal-body .fileitem:has-text('PADCONF.BIN') button[title=Descargar]")
    data = open(dl.value.path(), "rb").read()
    check(data == open(os.path.join(P1, "PADCONF.BIN"), "rb").read(), "descargar PADCONF.BIN da el archivo exacto (%d bytes)" % len(data))
    # tarjeta SD
    pg.click("#modal-body .seg button:has-text('Tarjeta SD')")
    pg.wait_for_selector("#modal-body .fileitem .fname:has-text('IMPORT')")
    sd = pg.eval_on_selector_all("#modal-body .fileitem .fname", "els => els.map(e => e.textContent)")
    check(all(any(n in x for x in sd) for n in ("IMPORT", "EXPORT", "BKUP")) and not any("SP404REMOTE" in x for x in sd), "tarjeta SD: %s" % sd)
    pg.click("#modal-body .fileitem .fname:has-text('IMPORT')")
    pg.wait_for_selector("#modal-body .fileitem .fname:has-text('viejo.wav')")
    open("/tmp/subir.wav", "wb").write(b"RIFF" + bytes(range(200)) * 50)
    pg.set_input_files("#modal-body input[type=file]", "/tmp/subir.wav")
    pg.wait_for_selector("#modal-body .fileitem .fname:has-text('subir.wav')", timeout=15000)
    sub = pg.evaluate("Array.from(__sim.fs['/IMPORT/subir.wav']||[]).length")
    check(sub == 4 + 200 * 50, "subir un archivo a SD:IMPORT (%d bytes en la SP)" % sub)
    pg.click("#modal-body .fileitem:has-text('subir.wav') button[title=Renombrar]")
    pg.fill(".modal.ask input", "renombrado.wav"); pg.click(".modal.ask #ask-ok")
    pg.wait_for_selector("#modal-body .fileitem .fname:has-text('renombrado.wav')", timeout=10000)
    check(pg.evaluate("!!__sim.fs['/IMPORT/renombrado.wav'] && !__sim.fs['/IMPORT/subir.wav']"), "renombrar en la SP (la ventana de la SP sigue abierta)")
    pg.click("#modal-body button:has-text('＋ Carpeta')")
    pg.fill(".modal.ask input", "Mis loops"); pg.click(".modal.ask #ask-ok")
    pg.wait_for_selector("#modal-body .fileitem .fname:has-text('Mis loops')", timeout=10000)
    check(pg.evaluate("__sim.dirs.has('/IMPORT/Mis loops')"), "crear una carpeta")
    pg.click("#modal-body .fileitem:has-text('renombrado.wav') button[title=Borrar]")
    pg.click("#modal-body .fileitem:has-text('renombrado.wav') button[title=Borrar]")
    pg.wait_for_function("!document.querySelector('#modal-body').textContent.includes('renombrado.wav')", timeout=10000)
    check(pg.evaluate("!__sim.fs['/IMPORT/renombrado.wav']"), "borrar un archivo (pide confirmación con un segundo toque)")
    pg.click("#modal-body .fileitem:has-text('Mis loops') button[title=Borrar]")
    pg.click("#modal-body .fileitem:has-text('Mis loops') button[title=Borrar]")
    pg.wait_for_function("!document.querySelector('#modal-body').textContent.includes('Mis loops')", timeout=10000)
    check(pg.evaluate("!__sim.dirs.has('/IMPORT/Mis loops')"), "borrar una carpeta vacía")
    pg.click("#modal-foot button:has-text('Cerrar')")

    print("== Enviar y traer pads ==")
    pg.evaluate("SPL.ui.selectPad('C04')")
    pg.wait_for_selector("#pad-editor button:has-text('Enviar a la SP')")
    pg.evaluate("""() => { const p = SPL.state.P.padById['C04']; p.level = 100; p.pitch = -3; p.pan = 10; p.gate = true; p.loop = false; p.reverse = true; }""")
    pg.click("#pad-editor button:has-text('Enviar a la SP')")
    pg.wait_for_function("document.getElementById('status').textContent.includes('enviado a la SP')", timeout=30000)
    info = pg.evaluate("""() => { const s = __sim, path = '/SP404REMOTE///' + TP.sp404.smpPath(3, 35), f = s.fs[path];
      const pr = k => s.params[k + '@35']; return { size: f ? f.length : 0, sr: f ? new DataView(f.buffer).getUint32(8) : 0, level: pr('69'), gate: pr('6a'), loop: pr('6b'), pitch: pr('76'), play: pr('75'), bal: pr('78'), flags: pr('70'),
        name: String.fromCharCode.apply(null, s.pads[35].slice(175, 199)).replace(/\\0.*$/, '').trim() }; }""")
    print("    ", info)
    check(info["size"] > 512 and info["sr"] == 48000, "la muestra llega a la SP como .SMP de 48 kHz en BANK3-04")
    check(info["level"] == 100 and info["gate"] == 1 and info["loop"] == 0 and info["pitch"] == 8409 and info["play"] == 1 and info["bal"] == 74 and info["flags"] == 0, "ajustes del pad enviados (level, gate, tono como velocidad 8409 = −3 st, reverse, balance)")
    # traer un pad que solo está en la SP
    pg.evaluate("""() => { const s = __sim, n = 24000, L = new Float32Array(n); for (let i = 0; i < n; i++) L[i] = 0.4 * Math.sin(i / 9);
      const smp = TP.sp404.smpFromFloat(L, L), pad = 16 * 4 + 4; s.fs['/SP404REMOTE///' + TP.sp404.smpPath(3, pad)] = smp;
      const dv = new DataView(s.pads[pad].buffer); dv.setUint32(3, smp.length, true); dv.setUint32(7, 512, true); dv.setUint32(11, 512 + 12000 * 4, true);
      dv.setUint32(3 + 3 * 4, 90, true); dv.setUint32(3 + 4 * 4, 0, true); dv.setUint32(3 + 5 * 4, 0x7FFFFFFF, true); 'SINE'.split('').forEach((c, i) => s.pads[pad][175 + i] = c.charCodeAt(0)); }""")
    pg.evaluate("SPL.ui.selectPad('E05')")
    pg.wait_for_selector("#pad-editor button:has-text('Traer de la SP')")
    pg.click("#pad-editor button:has-text('Traer de la SP')")
    pg.wait_for_function("SPL.state.P.padById['E05'] && SPL.state.P.padById['E05'].buf", timeout=20000)
    e5 = pg.evaluate("(() => { const p = SPL.state.P.padById['E05']; return [p.name, p.frames, p.end, p.level, p.gate, p.loop]; })()")
    check(e5 == ["SINE", 24000, 12000, 90, False, True], "traer un pad de la SP con su muestra y ajustes: %s" % e5)

    print("== Copia del proyecto ==")
    pg.click("#btn-usb")
    pg.wait_for_selector("#modal-body .projitem")
    with pg.expect_download(timeout=60000) as dl2:
        pg.click("#modal-body .projitem:nth-child(3) button:has-text('Copia (zip)')")
    z = zipfile.ZipFile(dl2.value.path())
    nm = z.namelist()
    check(any(n.endswith("PROJECT_03/PADCONF.BIN") for n in nm) and sum(1 for n in nm if "/SMPL/" in n) >= 20, "copia zip del proyecto (%d archivos, %s)" % (len(nm), dl2.value.suggested_filename))
    pg.click("#modal-body button:has-text('Desconectar')")
    pg.wait_for_function("!SPL.dev.connected()", timeout=10000)
    try: pg.wait_for_function("__sim.log.includes('c5 3a')", timeout=5000)
    except Exception: pass
    check(pg.evaluate("__sim.log.includes('c5 3a')"), "al desconectar se envía MKII EXIT (3A)")
    pg.screenshot(path="/tmp/v2_usb.png")
    check(not errs, "sin errores de consola/página: %s" % errs[:3])
    br.close()
print("\nRESULTADO:", "TODO OK" if not fails else "%d FALLO(S): %s" % (len(fails), fails))
sys.exit(1 if fails else 0)
