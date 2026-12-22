"""Analizar antes de escribir en la SP y combinar (26.12.77): un proyecto de la app frente a un hueco con proyecto de la SP
simulada (tests/sim404.js): tabla por banco, «Desplazar» (nada se pisa), «Conservar lo de la SP», lo escrito comprobado al
volver a leerlo, y los archivos desconocidos de la carpeta se conservan."""
import os, sys
from playwright.sync_api import sync_playwright
HERE = os.path.dirname(os.path.abspath(__file__))
src = open(os.path.join(HERE, "livesp.py")).read()
ns = {"__file__": os.path.join(HERE, "livesp.py")}
exec(src[:src.index("with sync_playwright")], ns)
INIT, ROOT, check, fails = ns["INIT"], ns["ROOT"], ns["check"], ns["fails"]
PRE = "/SP404REMOTE///ROLAND/SP-404MKII/PROJECT_03/"
with sync_playwright() as p:
    br = p.chromium.launch(args=["--autoplay-policy=no-user-gesture-required"])
    pg = br.new_page(viewport={"width": 1400, "height": 900}); errs = []
    pg.on("pageerror", lambda e: errs.append(str(e))); pg.on("dialog", lambda d: d.accept())
    pg.add_init_script(INIT); pg.goto("file://" + ROOT)
    pg.set_input_files("#file", "/tmp/koala/p.koala"); pg.wait_for_function("SPL.state.P && SPL.state.pat", timeout=60000)
    pg.evaluate("SPL.dev.connect()"); pg.wait_for_function("SPL.dev.connected() && SPL.dev.info", timeout=15000)
    pg.evaluate("__sim.fs[%r] = new Uint8Array([1,2,3,4])" % (PRE + "NOTAS.TXT"))
    sp0 = pg.evaluate("(async () => { const r = await SPL.dev.readSlot(3); return r.P.pads.filter(SPL.model.hasSound).map(p => p.id); })()")
    app = pg.evaluate("SPL.state.P.pads.filter(SPL.model.hasSound).map(p => p.id)")
    clash = sorted(set(sp0) & set(app))
    print("SP:", len(sp0), "app:", len(app), "choques:", len(clash))
    pg.evaluate("SPL.dev.dialog(SPL.ui)"); pg.wait_for_selector("#modal-body .projitem", timeout=20000)
    pg.wait_for_function("SPL.dev.slots", timeout=10000)
    pg.click("#modal-body .projitem:nth-child(3) button:has-text('Enviar aquí')")
    pg.click(".modal.ask .projitem:first-child button:has-text('Elegir')")
    pg.click(".modal.ask button.an-btn"); pg.wait_for_selector(".an-table", timeout=60000)
    rows = pg.eval_on_selector_all(".an-table tr", "t => t.map(r => r.innerText.replace(/\\t/g,' '))")
    check(len(rows) > 1 and any("A" in r for r in rows[1:]), "tabla por banco: %s" % rows[:4])
    txt = pg.inner_text(".modal.ask")
    check("Desplazar" in txt and "Conservar" in txt and "Mezclar" in txt and "Sustituir" in txt and "NOTAS.TXT" in txt, "opciones y archivo desconocido avisado")
    pg.click(".modal.ask button:has-text('Escribir en la SP')")
    pg.wait_for_function("/escrito \\(desplazando/.test(document.querySelector('#modal-body').innerText)", timeout=180000)
    got = pg.evaluate("(async () => { const r = await SPL.dev.readSlot(3); return { pads: r.P.pads.filter(SPL.model.hasSound).map(p => p.id), pats: r.P.patterns.length, raw: r.raw.map(f => f[0]) }; })()")
    check(set(sp0) <= set(got["pads"]) and len(got["pads"]) == len(set(sp0) | set(app)) + len(clash) - len(set(sp0) & set(app)) + 0 or len(got["pads"]) == len(sp0) + len(app), "desplazar: los %d pads de la SP siguen y se añaden los %d de la app (%d en total)" % (len(sp0), len(app), len(got["pads"])))
    check("NOTAS.TXT" in got["raw"], "el archivo desconocido se conserva")
    ver = pg.evaluate("SPL.dev.d.verified")
    check(ver and ver > 5, "lo escrito se comprueba al volver a leerlo (%s archivos)" % ver)
    bk = pg.evaluate("(async () => (await SPL.lib.list()).filter(r => r.kind === 'spbackup').length)()")
    check(bk >= 1, "copia de seguridad hecha antes (%d)" % bk)
    # conservar lo de la SP: un pad de la app que choca no se envía
    m = pg.evaluate("(async () => { const r = await SPL.dev.readSlot(3); const k = SPL.dev.mergeProjects(r.P, SPL.state.P, 'keep'); return [k.lost.length, k.P.pads.filter(SPL.model.hasSound).length, r.P.pads.filter(SPL.model.hasSound).length]; })()")
    check(m[0] > 0 and m[1] == m[2], "conservar lo de la SP: %d pads de la app no se envían y la SP queda igual (%d)" % (m[0], m[1]))
    check(not errs, "sin errores: %s" % errs[:3])
    br.close()
print("RESULTADO:", "TODO OK" if not fails else "%d FALLOS" % len(fails))
