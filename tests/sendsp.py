"""Enviar proyectos de la app a un hueco de la SP (vacío o sustituyendo con aviso y copia de seguridad).
SP simulada (tests/sim404.js). El proyecto generado por la app se comprueba también con el decodificador de Python."""
import os, sys, json, base64, subprocess, shutil, zipfile
from playwright.sync_api import sync_playwright
HERE = os.path.dirname(os.path.abspath(__file__))
src = open(os.path.join(HERE, "livesp.py")).read()
ns = {"__file__": os.path.join(HERE, "livesp.py")}
exec(src[:src.index("with sync_playwright")], ns)
INIT, ROOT, check, fails = ns["INIT"], ns["ROOT"], ns["check"], ns["fails"]
def proj(n): return "/SP404REMOTE///ROLAND/SP-404MKII/PROJECT_%02d/" % n
def dump(pg, n, out):
    files = pg.evaluate("(pre) => Object.keys(__sim.fs).filter(k => k.indexOf(pre) === 0).map(k => [k.slice(pre.length), btoa(String.fromCharCode.apply(null, Array.from(__sim.fs[k].slice(0, 1)).concat([])) )])", proj(n))
    shutil.rmtree(out, ignore_errors=True)
    names = pg.evaluate("(pre) => Object.keys(__sim.fs).filter(k => k.indexOf(pre) === 0).map(k => k.slice(pre.length))", proj(n))
    for nm in names:
        b64 = pg.evaluate("""(k) => { const u = __sim.fs[k]; let s = ''; for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode.apply(null, u.subarray(i, i + 32768)); return btoa(s); }""", proj(n) + nm)
        p = os.path.join(out, nm); os.makedirs(os.path.dirname(p), exist_ok=True); open(p, "wb").write(base64.b64decode(b64))
    return sorted(names)
with sync_playwright() as p:
    br = p.chromium.launch(args=["--autoplay-policy=no-user-gesture-required"])
    ctx = br.new_context(viewport={"width": 1400, "height": 900}, accept_downloads=True)
    pg = ctx.new_page(); errs = []
    pg.on("pageerror", lambda e: errs.append(str(e)))
    pg.on("dialog", lambda d: d.accept())
    pg.add_init_script(INIT)
    pg.goto("file://" + ROOT)
    pg.set_input_files("#file", "/tmp/PROJECT_demo_sh_3.zip"); pg.wait_for_function("SPL.state.P && SPL.state.pat", timeout=60000)
    pg.evaluate("SPL.dev.follow.project = true; SPL.dev.connect()")
    pg.wait_for_function("SPL.dev.connected() && SPL.dev.info", timeout=15000)
    ref = pg.evaluate("""(() => { const P = SPL.state.P; return { pads: P.pads.filter(SPL.model.hasSound).map(p => [p.id, p.name, p.level, p.gate, p.loop, p.reverse, p.pitch, p.fine, p.mute, p.pan, p.start, p.end]),
       sigs: Object.fromEntries(P.patterns.map(x => [x.id, SPL.sp.patSig(x)])), bpm: P.patterns.map(x => [x.id, x.bpm]) }; })()""")
    print("== Huecos vacíos ==")
    pg.evaluate("SPL.dev.dialog(SPL.ui)"); pg.wait_for_selector("#modal-body .projitem.empty", timeout=20000)
    empties = pg.eval_on_selector_all("#modal-body .projitem", "els => els.map((e, i) => e.classList.contains('empty') ? i + 1 : 0).filter(Boolean)")
    check(empties == [1, 2, 4, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16], "huecos vacíos de la SP: %s" % empties)
    print("== Enviar el proyecto abierto en la app a un hueco vacío (7) ==")
    pg.click("#modal-body .projitem:nth-child(7) button:has-text('Enviar aquí')")
    pg.click(".modal.ask .projitem:first-child button:has-text('Elegir')")
    txt = pg.inner_text(".modal.ask")
    check("está vacío" in txt, "aviso: hueco vacío")
    pg.click(".modal.ask button:has-text('Enviar')")
    pg.wait_for_function("/enviado al proyecto 7/.test(document.querySelector('#modal-body .devbox .note:last-of-type, #modal-body p.note') ? document.querySelector('#modal-body').innerText : '')", timeout=120000)
    check(pg.evaluate("__sim.project") == 6, "la SP pasa al proyecto 7")
    check(pg.evaluate("SPL.state.P.fromDevice && SPL.state.P.fromDevice.project") == 7 and pg.evaluate("SPL.dev.liveTarget(SPL.state.P)"), "la app queda enlazada al proyecto 7 (editar en la SP)")
    names = dump(pg, 7, "/tmp/gen7/PROJECT_07")
    check("PADCONF.BIN" in names and len([n for n in names if n.startswith("SMPL/")]) == len(ref["pads"]) and len([n for n in names if n.startswith("PTN/")]) == len(ref["sigs"]),
          "archivos en la SP: PADCONF + %d muestras + %d patrones" % (len([n for n in names if n.startswith("SMPL/")]), len([n for n in names if n.startswith("PTN/")])))
    # decodificador de Python independiente
    shutil.rmtree("/tmp/gen7_dec", ignore_errors=True)
    r = subprocess.run(["python3", "-I", "/home/claude/scripts/sp404_decode.py", "/tmp/gen7/PROJECT_07", "/tmp/gen7_dec"], capture_output=True, text=True)
    j = json.load(open("/tmp/gen7_dec/proyecto.json"))
    check(j["proyecto"] == "demo sh 3" and abs(j["bpm_por_banco"][0] - 75.3) < 0.01, "Python lee el PADCONF: nombre «%s», tempo A %s" % (j["proyecto"], j["bpm_por_banco"][0]))
    check(sorted(p["pad"] for p in j["pads"]) == sorted(x[0] for x in ref["pads"]) and all(p["audio"]["sr"] == 48000 for p in j["pads"]), "Python lee las %d muestras a 48 kHz" % len(j["pads"]))
    check(all(t["t_final"] == t["esperado"] for t in j["patrones"]), "Python: la duración de los patrones cuadra")
    # volver a abrir lo enviado
    pg.evaluate("(async () => { window.__R = await SPL.dev.openProject(7); })()"); pg.wait_for_function("window.__R", timeout=60000)
    got = pg.evaluate("""(() => { const P = __R; return { pads: P.pads.filter(SPL.model.hasSound).map(p => [p.id, p.name, p.level, p.gate, p.loop, p.reverse, p.pitch, p.fine, p.mute, p.pan, p.start, p.end]),
       sigs: Object.fromEntries(P.patterns.map(x => [x.id, SPL.sp.patSig(x)])), bpm: P.patterns.map(x => [x.id, x.bpm]) }; })()""")
    check(got["pads"] == ref["pads"], "reabierto: pads iguales (nombre, nivel, GATE/LOOP, reverse, tono, grupo, pan, S/E)" + ("" if got["pads"] == ref["pads"] else " %s vs %s" % (got["pads"][:2], ref["pads"][:2])))
    check(got["sigs"] == ref["sigs"] and got["bpm"] == ref["bpm"], "reabierto: patrones y tempos iguales")
    same = pg.evaluate("""(() => { const A = SPL.state.P, B = __R; return A.pads.filter(SPL.model.hasSound).every(p => { const q = B.padById[p.id], a = SPL.model.parseWav(p.data), b = SPL.model.parseWav(q.data);
       if (a.frames !== b.frames || a.ch !== b.ch) return false; for (let i = 0; i < a.frames * a.ch * 2; i++) if (p.data[a.dataAt + i] !== q.data[b.dataAt + i]) return false; return true; }); })()""")
    check(same, "reabierto: el audio de las muestras es idéntico (sin volver a cuantizar)")

    print("== Sustituir un proyecto con muestras (3) desde «Mis proyectos» ==")
    pg.evaluate("(async () => { await SPL.lib.put({ id: 'tst1', kind: 'splive', name: 'Mi demo', savedAt: Date.now(), size: 1, patterns: 1, pads: 1, blob: await SPL.model.saveZip(SPL.state.P) }); })()")
    pg.wait_for_timeout(300)
    orig3 = pg.evaluate("(pre) => Object.keys(__sim.fs).filter(k => k.indexOf(pre) === 0).sort().map(k => k + ':' + __sim.fs[k].length).join('|')", proj(3))
    pg.evaluate("SPL.dev.dialog(SPL.ui)"); pg.wait_for_selector("#modal-body .projitem.empty", timeout=20000)
    pg.click("#modal-body .projitem:nth-child(3) button:has-text('Enviar aquí')")
    pg.wait_for_selector(".modal.ask .projitem:has-text('Mi demo')")
    pg.click(".modal.ask .projitem:has-text('Mi demo') button")
    txt = pg.inner_text(".modal.ask")
    check("NO está vacío" in txt and "copia de seguridad" in txt, "aviso de sustituir: «%s»" % txt.split("\n")[1][:90])
    pg.click(".modal.ask button:has-text('Sustituir el proyecto 3')")
    check(pg.evaluate("__sim.log.filter(x => x === 'BORRADO 3').length") == 0, "el primer toque no borra nada (pide confirmar)")
    pg.click(".modal.ask button:has-text('Seguro')")
    pg.wait_for_function("/enviado al proyecto 3/.test(document.querySelector('#modal-body').innerText)", timeout=120000)
    check(pg.evaluate("__sim.log.filter(x => x === 'BORRADO 3').length") == 1, "la SP borró y reescribió el proyecto 3")
    n3 = pg.evaluate("(() => { const f = __sim.fs['%sPADCONF.BIN']; let s = ''; for (let i = 0x80; i < 0x9F && f[i] > 32; i++) s += String.fromCharCode(f[i]); return s; })()" % proj(3))
    check(n3 == "Mi", "el proyecto 3 de la SP es ahora «Mi demo» (%s…)" % n3)
    bks = pg.evaluate("SPL.lib.list().then(l => l.filter(r => r.kind === 'spbackup' && r.project === 3).length)")
    check(bks == 1, "copia de seguridad del proyecto 3 guardada antes de sustituir")
    print("== Restaurar esa copia ==")
    pg.evaluate("SPL.dev.dialog(SPL.ui)"); pg.wait_for_selector("#modal-body .devbackups button:has-text('Restaurar')", timeout=20000)
    pg.click("#modal-body .devbackups button:has-text('Restaurar')"); pg.click("#modal-body .devbackups button:has-text('Seguro')")
    pg.wait_for_function("/Copia restaurada/.test(document.querySelector('#modal-body').innerText)", timeout=120000)
    now3 = pg.evaluate("(pre) => Object.keys(__sim.fs).filter(k => k.indexOf(pre) === 0).sort().map(k => k + ':' + __sim.fs[k].length).join('|')", proj(3))
    check(now3 == orig3, "el proyecto 3 vuelve a ser el original (mismos archivos)")
    print("== Enviar una copia (zip de la SP) tal cual a un hueco vacío (8) ==")
    pg.evaluate("SPL.dev.dialog(SPL.ui)"); pg.wait_for_selector("#modal-body .projitem.empty", timeout=20000)
    pg.click("#modal-body .projitem:nth-child(8) button:has-text('Enviar aquí')")
    pg.wait_for_selector(".modal.ask .projitem:has-text('Copia SP')")
    pg.click(".modal.ask .projitem:has-text('Copia SP') button"); pg.click(".modal.ask button:has-text('Enviar')")
    pg.wait_for_function("/enviado al proyecto 8/.test(document.querySelector('#modal-body').innerText)", timeout=120000)
    eq = pg.evaluate("""(() => { const a = '%s', b = '%s', f = __sim.fs; const ka = Object.keys(f).filter(k => k.indexOf(a) === 0).map(k => k.slice(a.length)).sort();
       const kb = Object.keys(f).filter(k => k.indexOf(b) === 0).map(k => k.slice(b.length)).sort(); if (ka.join() !== kb.join()) return 'lista';
       for (const k of ka) { const x = f[a + k], y = f[b + k]; if (x.length !== y.length) return k; for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return k; } return 'igual'; })()""" % (proj(3), proj(8)))
    check(eq == "igual", "el proyecto 8 es una copia exacta byte a byte del 3 (%s)" % eq)
    print("== Enviar un archivo del dispositivo (zip de un proyecto de la SP) al 9 ==")
    pg.evaluate("SPL.dev.dialog(SPL.ui)"); pg.wait_for_selector("#modal-body .projitem.empty", timeout=20000)
    pg.click("#modal-body .projitem:nth-child(9) button:has-text('Enviar aquí')")
    with pg.expect_file_chooser() as fc:
        pg.click(".modal.ask .projitem:has-text('Un archivo') button")
    fc.value.set_files("/tmp/PROJECT_demo_sh.zip")
    pg.click(".modal.ask button:has-text('Enviar')")
    pg.wait_for_function("/enviado al proyecto 9/.test(document.querySelector('#modal-body').innerText)", timeout=120000)
    z = zipfile.ZipFile("/tmp/PROJECT_demo_sh.zip"); zf = {n.split("/", 1)[1]: z.read(n) for n in z.namelist() if not n.endswith("/") and "/" in n}
    got9 = {}
    for k in zf:
        got9[k] = pg.evaluate("(k) => { const u = __sim.fs[k]; return u ? Array.from(u.slice(0, 64)).join(',') + ':' + u.length : null; }", proj(9) + k)
    check(all(got9[k] == ",".join(str(b) for b in zf[k][:64]) + ":" + str(len(zf[k])) for k in zf), "el zip llega tal cual al proyecto 9 (%d archivos)" % len(zf))
    check(not errs, "sin errores %s" % errs[:3])
    br.close()
print("RESULTADO:", "TODO OK" if not fails else "%d FALLAS" % len(fails))
sys.exit(1 if fails else 0)
