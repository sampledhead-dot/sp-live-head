"""26.12.18 · Cambiar el nombre de los proyectos: en «Mis proyectos» (sin abrirlos), el proyecto abierto (☰ o tocando su nombre)
y los proyectos de la SP por USB (la SP solo renombra el proyecto que tiene abierto: comando 35). SP simulada (tests/sim404.js)."""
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
F = files_of(P1, 3); F.update(files_of(P1, 5))
INIT = open(os.path.join(HERE, "sim404.js")).read() + """
;(function(){ var F = %s; function d(s){var b=atob(s),u=new Uint8Array(b.length);for(var i=0;i<b.length;i++)u[i]=b.charCodeAt(i);return u;}
installFakeShUsb(function(sim){ Object.keys(F).forEach(function(k){ sim.addFile(k, d(F[k])); }); sim.reloadProject(); sim.names[2] = 'demo sh'; sim.names[4] = 'otro'; window.__simReady = true; }); })();
""" % json.dumps(F)
def ask(pg, text):
    pg.wait_for_selector(".modal.ask input"); pg.fill(".modal.ask input", text); pg.click("#ask-ok"); pg.wait_for_timeout(200)
with sync_playwright() as p:
    br = p.chromium.launch(args=["--autoplay-policy=no-user-gesture-required"])
    errs = []
    for vw, label in [((1280, 860), "ordenador"), ((390, 844), "móvil")]:
        print("== %s ==" % label)
        ctx = br.new_context(viewport={"width": vw[0], "height": vw[1]})
        pg = ctx.new_page(); pg.on("pageerror", lambda e: errs.append(str(e))); pg.on("dialog", lambda d: d.accept())
        pg.add_init_script(INIT); pg.goto("file://" + ROOT)
        # dos proyectos guardados en la app
        pg.evaluate("""async () => { const M = SPL.model; for (const n of ['Beat lento', 'Primero']) { const P = M.newProject(n); const b = await M.saveZip(P);
          await SPL.lib.put({ id: 'id_' + n.replace(/ /g, '_'), kind: 'splive', name: n, savedAt: Date.now(), size: b.size, origin: 'nuevo', patterns: 1, pads: 0, blob: b }); } }""")
        pg.evaluate("""async () => { const rec = await SPL.lib.get('id_Primero'); const P = await SPL.model.fromZip(await JSZip.loadAsync(await rec.blob.arrayBuffer())); P.libId = rec.id; P.libName = rec.name; P.name = rec.name; await SPL.ui.loadProject(P); }""")
        print("-- «Mis proyectos» --")
        pg.evaluate("SPL.ui.libraryDialog()")
        pg.wait_for_selector(".projitem .lib-rn")
        n = pg.locator(".projitem .lib-rn").count()
        check(n == 2, "cada proyecto guardado tiene «✎ Nombre» (%d)" % n)
        # renombrar el que NO está abierto
        item = pg.locator(".projitem", has_text="Beat lento")
        item.locator(".lib-rn").click(); ask(pg, "Beat lento 2 (final)")
        names = pg.evaluate("SPL.lib.list().then(l => l.map(r => r.name).sort())")
        check(names == ["Beat lento 2 (final)", "Primero"], "renombrado sin abrirlo: %s" % names)
        check(pg.locator(".projitem", has_text="Beat lento 2 (final)").count() == 1, "la lista se actualiza")
        check(pg.evaluate("SPL.state.P.name") == "Primero", "el proyecto abierto no cambia")
        # renombrar el que está abierto
        pg.locator(".projitem", has_text="Primero").locator(".lib-rn").click(); ask(pg, "Canción del verano")
        r = pg.evaluate("[SPL.state.P.name, SPL.state.P.libName, document.getElementById('proj-name').textContent]")
        check(r[0] == "Canción del verano" and r[1] == "Canción del verano" and r[2].startswith("Canción del verano"), "el abierto también cambia aquí (con acentos): %s" % r)
        check(pg.input_value("#modal-body input[placeholder='Nombre del proyecto']") == "Canción del verano", "el campo «Guardar como» se actualiza")
        pg.click("#modal-foot button:has-text('Cerrar')")
        # al volver a abrirlo sale con el nombre nuevo y sus datos
        pg.evaluate("""async () => { const rec = await SPL.lib.get('id_Beat_lento'); const P = await SPL.model.fromZip(await JSZip.loadAsync(await rec.blob.arrayBuffer())); window.__ok = !!P; }""")
        r = pg.evaluate("SPL.lib.get('id_Beat_lento').then(r => [r.name, r.blob.size > 0, r.kind])")
        check(r == ["Beat lento 2 (final)", True, "splive"], "el proyecto guardado conserva su contenido: %s" % r)
        print("-- proyecto abierto (☰ o tocando su nombre) --")
        if label == "ordenador":
            pg.click("#proj-name")
        else:
            pg.evaluate("SPL.ui.renameProjectDialog()")
        pg.wait_for_selector(".rn-name")
        check(pg.input_value(".rn-name") == "Canción del verano" and "Mis proyectos" in pg.inner_text("#modal-body"), "el diálogo trae el nombre y avisa de «Mis proyectos»")
        pg.fill(".rn-name", "Verano 2027"); pg.click("#rn-ok"); pg.wait_for_timeout(300)
        r = pg.evaluate("Promise.all([SPL.state.P.name, SPL.lib.get('id_Primero').then(r => r.name)])")
        check(r == ["Verano 2027", "Verano 2027"], "cambia en la app y en «Mis proyectos»: %s" % r)
        # proyecto nuevo sin guardar: cambia el nombre y queda pendiente de guardar
        pg.evaluate("""async () => { await SPL.ui.loadProject(SPL.model.newProject('Sin guardar')); SPL.modified = false; }""")
        pg.evaluate("SPL.ui.renameProjectDialog()"); pg.fill(".rn-name", "Idea 1"); pg.click("#rn-ok"); pg.wait_for_timeout(200)
        check(pg.evaluate("[SPL.state.P.name, SPL.modified]") == ["Idea 1", True], "proyecto sin guardar: nombre nuevo y marcado para guardar")
        pg.evaluate("SPL.ui.renameProjectDialog()"); pg.fill(".rn-name", "   "); pg.click("#rn-ok"); pg.wait_for_timeout(200)
        check(pg.evaluate("SPL.state.P.name") == "Idea 1", "un nombre vacío no se acepta")
        if label == "móvil":
            pg.screenshot(path="/tmp/rename_mobile.png")
            ctx.close(); continue
        print("-- SP por USB --")
        pg.evaluate("SPL.dev.follow.on = true; SPL.dev.follow.project = true; SPL.dev.follow.edit = true; SPL.dev.connect()")
        pg.wait_for_function("SPL.dev.connected() && SPL.dev.info", timeout=15000)
        pg.evaluate("(async () => { const P = await SPL.dev.openProject(3); await SPL.ui.loadProject(P); })()")
        pg.wait_for_function("SPL.state.P && SPL.state.P.fromDevice", timeout=60000); pg.wait_for_timeout(300)
        pg.evaluate("SPL.ui.renameProjectDialog()")
        check(pg.locator(".rn-sp").count() == 1 and pg.is_checked(".rn-sp"), "abierto desde la SP: ofrece cambiarlo también en la SP")
        pg.fill(".rn-name", "Canción ñoña 2"); pg.click("#rn-ok"); pg.wait_for_timeout(600)
        r = pg.evaluate("""(() => { const f = Object.keys(__sim.fs).find(k => /PROJECT_03\\/PADCONF.BIN$/.test(k)); const u = __sim.fs[f]; return [__sim.names[2], String.fromCharCode.apply(null, Array.from(u.slice(0x80, 0x80 + 32))).trim(), SPL.dev.info.names[2], SPL.state.P.name]; })()""")
        check(r[0] == "Cancion nona 2" and r[1] == "Cancion nona 2" and r[2] == "Cancion nona 2" and r[3] == "Canción ñoña 2", "en la SP sin acentos (comando 35 y PADCONF), en la app con acentos: %s" % r)
        # ventana de la SP: renombrar otro proyecto (la SP cambia a él) y el hueco vacío no se puede
        pg.evaluate("SPL.dev.follow.project = false; SPL.dev.dialog(SPL.ui)")
        pg.wait_for_selector(".projitem .rn"); pg.wait_for_timeout(800)
        check(pg.locator(".projitem").nth(0).locator(".rn").is_disabled(), "hueco vacío (1): «✎ Nombre» desactivado")
        pg.locator(".projitem").nth(4).locator(".rn").click()
        pg.wait_for_selector(".modal.ask input")
        check("se cambiará la SP al proyecto 5" in pg.inner_text(".modal.ask"), "avisa de que la SP cambiará al proyecto 5")
        ask(pg, "Segunda cancion"); pg.wait_for_timeout(800)
        r = pg.evaluate("[__sim.project, __sim.names[4], __sim.names[2]]")
        check(r == [4, "Segunda cancion", "Cancion nona 2"], "la SP pasó al proyecto 5 y solo cambió su nombre: %s" % r)
        check("Segunda cancion" in pg.inner_text(".projlist"), "la lista de la SP enseña el nombre nuevo")
        r = pg.evaluate("__sim.log.filter(x => /^NOMBRE/.test(x))")
        check(r == ["NOMBRE 3 Cancion nona 2", "NOMBRE 5 Segunda cancion"], "órdenes de nombre a la SP: %s" % r)
        ctx.close()
    check(not errs, "sin errores de página: %s" % errs[:3])
    br.close()
print("\nRESULTADO:", "TODO OK" if not fails else "%d FALLOS" % len(fails))
sys.exit(1 if fails else 0)
