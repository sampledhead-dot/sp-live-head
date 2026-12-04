"""26.12.19 · Informe del usuario desde el móvil (APK):
1) Seguir a la SP: los golpes se siguen también cuando la SP enseña una pantalla de ajustes (byte 12 = 4), y la ventana de la SP
   enseña en vivo lo que llega (pad, golpes, avisos 7D) y el informe lo anota.
2) Enviar un proyecto guardado en la app («Mis proyectos») o el abierto (☰) a un hueco de la SP: vacío o sustituyendo con aviso
   y copia antes. SP simulada (tests/sim404.js)."""
import os, sys, json, base64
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
F = files_of(P1, 3)
INIT = open(os.path.join(HERE, "sim404.js")).read() + """
;(function(){ var F = %s; function d(s){var b=atob(s),u=new Uint8Array(b.length);for(var i=0;i<b.length;i++)u[i]=b.charCodeAt(i);return u;}
installFakeShUsb(function(sim){ Object.keys(F).forEach(function(k){ sim.addFile(k, d(F[k])); }); sim.reloadProject(); sim.names[2] = 'demo sh'; window.__simReady = true; }); })();
""" % json.dumps(F)
def padconf_name(pg, n):
    return pg.evaluate("""(n) => { const f = Object.keys(__sim.fs).find(k => k.indexOf('PROJECT_' + String(n).padStart(2, '0') + '/PADCONF.BIN') >= 0); if (!f) return null;
      const u = __sim.fs[f]; return String.fromCharCode.apply(null, Array.from(u.slice(0x80, 0x80 + 31))).trim(); }""", n)
with sync_playwright() as p:
    br = p.chromium.launch(args=["--autoplay-policy=no-user-gesture-required"])
    ctx = br.new_context(viewport={"width": 392, "height": 785}, is_mobile=True, has_touch=True)
    pg = ctx.new_page(); errs = []
    pg.on("pageerror", lambda e: errs.append(str(e))); pg.on("dialog", lambda d: d.accept())
    pg.add_init_script(INIT); pg.goto("file://" + ROOT)
    # proyecto guardado en la app, abierto (como «Demo spbapp» del informe)
    pg.evaluate("""async () => { const M = SPL.model, P = M.newProject('Demo spbapp'); const n = 9600, L = new Float32Array(n); for (let i = 0; i < n; i++) L[i] = 0.3 * Math.sin(i / 9);
      for (const id of ['A01', 'A02', 'A05']) { const pad = M.ensurePad ? M.ensurePad(P, id) : null; }
      await SPL.ui.loadProject(P); await SPL.ui.loadManyIntoPads('A01', [1, 2, 3].map(k => new File([M.encodeWav16([L], 48000)], 'p' + k + '.wav', { type: 'audio/wav' })));
      const b = await M.saveZip(SPL.state.P); await SPL.lib.put({ id: 'demo1', kind: 'splive', name: 'Demo spbapp', savedAt: Date.now(), size: b.size, origin: 'nuevo', patterns: 1, pads: 3, blob: b });
      SPL.state.P.libId = 'demo1'; SPL.state.P.libName = 'Demo spbapp'; SPL.modified = false; }""")
    pg.wait_for_function("SPL.state.P.pads.filter(SPL.model.hasSound).length === 3")
    print("== Seguir a la SP ==")
    pg.evaluate("SPL.dev.follow.on = true; SPL.dev.follow.project = false; SPL.dev.follow.edit = true; SPL.dev.connect()")
    pg.wait_for_function("SPL.dev.connected() && SPL.dev.info", timeout=15000)
    pg.evaluate("SPL.dev.dialog(SPL.ui)"); pg.wait_for_selector(".devlive")
    pg.evaluate("__sim.hit(0, 1)"); pg.wait_for_timeout(500)
    check(pg.evaluate("SPL.state.padId") == "A02", "golpe en A02 en la SP → elegido en la app")
    # pantalla de ajustes en la SP (byte 12 = 4): antes se ignoraba
    pg.evaluate("__sim.mode = 4; __sim.hit(0, 4)"); pg.wait_for_timeout(500)
    check(pg.evaluate("SPL.state.padId") == "A05", "con la SP en una pantalla de ajustes, el golpe en A05 también se sigue")
    live = pg.inner_text(".devlive")
    print("    ", live)
    check("pad A05" in live and "pantalla de ajustes" in live and "golpes vistos" in live and "avisos 7D 2" in live, "la ventana de la SP enseña lo que llega de la SP")
    pg.evaluate("__sim.mode = 0; __sim.hit(1, 2, false)"); pg.wait_for_timeout(500)
    check(pg.evaluate("SPL.state.padId") == "B03", "golpe sin aviso 7D (solo por la posición): B03")
    rep = pg.evaluate("SPL.steps.join(' | ')"); print("    ", [x for x in rep.split(' | ') if 'SP:' in x][:6])
    check("SP: golpe en A02" in rep and "SP: golpe en A05" in rep, "el informe anota los golpes que llegan")
    pg.click("#modal-foot button:has-text('Cerrar')")
    print("== Enviar un proyecto de «Mis proyectos» a la SP ==")
    pg.evaluate("SPL.ui.libraryDialog()"); pg.wait_for_selector(".projitem .lib-sp")
    check(pg.locator(".projitem .lib-sp").count() == 1, "cada proyecto guardado tiene «⬆ A la SP»")
    pg.screenshot(path="/tmp/spsend_lib.png")
    pg.click(".projitem .lib-sp")
    pg.wait_for_selector(".sendbanner"); pg.wait_for_timeout(800)
    check("«Demo spbapp»" in pg.inner_text(".sendbanner"), "se abre la ventana de la SP para elegir hueco: %s" % pg.inner_text(".sendbanner").split("\n")[0])
    n = pg.locator(".projlist.sending .projitem").count()
    check(n == 16 and pg.locator(".projlist.sending .projitem button.send").count() == 16, "16 huecos, cada uno con «⬆ Enviar aquí»")
    check("Vacío" in pg.locator(".projlist.sending .projitem").nth(6).inner_text() and "sustituiría" in pg.locator(".projlist.sending .projitem").nth(2).inner_text(), "huecos vacíos marcados; el 3 se sustituiría")
    pg.screenshot(path="/tmp/spsend_slots.png")
    check(pg.locator(".devfollow").count() == 0, "al enviar no salen las casillas de seguir (más sitio para los huecos)")
    pg.locator(".projlist.sending .projitem").nth(6).locator("button.send").click()
    pg.wait_for_selector(".modal.ask .modal-foot button.primary")
    check("vacío" in pg.inner_text(".modal.ask"), "hueco 7 vacío: se envía sin borrar nada")
    pg.click(".modal.ask .modal-foot button.primary")
    pg.wait_for_function("__sim.project === 6 && Object.keys(__sim.fs).some(k => k.indexOf('PROJECT_07/PADCONF.BIN') >= 0)", timeout=60000)
    pg.wait_for_timeout(800)
    check(padconf_name(pg, 7) == "Demo spbapp", "«Demo spbapp» enviado al proyecto 7 de la SP (nombre en PADCONF: %s)" % padconf_name(pg, 7))
    smp = pg.evaluate("Object.keys(__sim.fs).filter(k => k.indexOf('PROJECT_07/SMPL/') >= 0).length")
    check(smp == 3, "con sus 3 muestras (%d)" % smp)
    print("== Sustituir un proyecto (☰ › Enviar el proyecto a la SP) ==")
    pg.evaluate("document.querySelectorAll('.modal:not([hidden]) .modal-foot button').forEach(b => { if (b.textContent === 'Cerrar') b.click(); })")
    pg.evaluate("SPL.ui.sendOpenToSp()"); pg.wait_for_selector(".sendbanner"); pg.wait_for_timeout(800)
    nb = pg.evaluate("Object.keys(__sim.fs).filter(k => k.indexOf('PROJECT_03/') >= 0).length")
    pg.locator(".projlist.sending .projitem").nth(2).locator("button.send").click()
    pg.wait_for_selector(".modal.ask .warnbox")
    check("NO está vacío" in pg.inner_text(".modal.ask .warnbox"), "el 3 tiene proyecto: aviso en rojo")
    btn = pg.locator(".modal.ask .modal-foot button.danger")
    btn.click(); pg.wait_for_timeout(200)
    check("Toca otra vez" in btn.inner_text() and pg.evaluate("__sim.project") == 6, "primer toque: pide confirmar y no toca la SP")
    btn.click()
    pg.wait_for_function("__sim.project === 2 && (() => { const f = Object.keys(__sim.fs).find(k => k.indexOf('PROJECT_03/PADCONF.BIN') >= 0); if (!f) return false; const u = __sim.fs[f]; return String.fromCharCode.apply(null, Array.from(u.slice(0x80, 0x80 + 11))) === 'Demo spbapp'; })()", timeout=60000)
    pg.wait_for_timeout(500)
    check(padconf_name(pg, 3) == "Demo spbapp", "segundo toque: el 3 sustituido por el proyecto abierto")
    bk = pg.evaluate("SPL.lib.list().then(l => l.filter(r => r.kind === 'spbackup').map(r => r.name))")
    check(len(bk) == 1 and "proyecto 3" in bk[0], "antes se hizo copia de seguridad del 3: %s" % bk)
    pg.evaluate("document.querySelectorAll('#modal-foot button').forEach(b => { if (b.textContent === 'Cerrar') b.click(); })")
    pg.click("#btn-menu"); pg.wait_for_timeout(300)
    check(pg.locator("text=Enviar el proyecto a la SP-404MK2…").count() >= 1, "☰ tiene «Enviar el proyecto a la SP-404MK2…»")
    check(not errs, "sin errores de página: %s" % errs[:3])
    br.close()
print("\nRESULTADO:", "TODO OK" if not fails else "%d FALLOS" % len(fails))
sys.exit(1 if fails else 0)
