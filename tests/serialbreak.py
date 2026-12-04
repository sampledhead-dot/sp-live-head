"""26.12.22 · Informe del usuario (Mac, programa de escritorio, Web Serial): al cambiar de proyecto en la SP, la app empezó a leerlo y
«Se ha cortado la conexión: Break received». BreakError no cierra el puerto: la app debe seguir conectada, coger otro lector y
reintentar lo que se cortó. Puerto Web Serial falso + SP simulada (tests/sim404.js)."""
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
F = files_of(P1, 7); F.update(files_of(P1, 8))
INIT = open(os.path.join(HERE, "sim404.js")).read() + """
;(function(){ var F = %s; function d(s){var b=atob(s),u=new Uint8Array(b.length);for(var i=0;i<b.length;i++)u[i]=b.charCodeAt(i);return u;}
installFakeSerial(function(sim){ Object.keys(F).forEach(function(k){ sim.addFile(k, d(F[k])); }); sim.project = 7; sim.reloadProject(); sim.names[6] = 'siete'; sim.names[7] = 'ocho'; }); })();
""" % json.dumps(F)
with sync_playwright() as p:
    br = p.chromium.launch(args=["--autoplay-policy=no-user-gesture-required"])
    pg = br.new_page(viewport={"width": 1360, "height": 872}); errs = []
    pg.on("pageerror", lambda e: errs.append(str(e))); pg.on("dialog", lambda d: d.accept())
    pg.add_init_script(INIT); pg.goto("file://" + ROOT)
    check(pg.evaluate("SPL.dev.available()") in ("serial", True) or pg.evaluate("!!navigator.serial"), "transporte: Web Serial (como el programa de Mac)")
    pg.evaluate("SPL.dev.follow.on = true; SPL.dev.follow.project = true; SPL.dev.follow.edit = true; SPL.dev.connect()")
    pg.wait_for_function("SPL.dev.connected() && SPL.dev.info", timeout=15000)
    check(pg.evaluate("SPL.dev.kind") == "Web Serial", "conectada por %s, proyecto 8" % pg.evaluate("SPL.dev.kind"))
    print("== Break a mitad de una lectura ==")
    # la SP cambia al proyecto 7 (como en el informe) y manda «Break» mientras la app baja el PADCONF
    pg.evaluate("__sim.breakNext = 30000; __sim.project = 6; __sim.reloadProject()")
    pg.wait_for_function("SPL.state.P && SPL.state.P.fromDevice && SPL.state.P.fromDevice.project === 7", timeout=60000)
    pg.wait_for_timeout(500)
    check(pg.evaluate("__sim.breaks") == 1, "la SP mandó un Break a mitad de la lectura")
    check(pg.evaluate("SPL.dev.connected()"), "la conexión sigue abierta (antes: «Se ha cortado la conexión: Break received»)")
    r = pg.evaluate("[SPL.state.P.pads.filter(SPL.model.hasSound).length, SPL.state.P.patterns.length]")
    check(r[0] > 0 and r[1] == 9, "el proyecto 7 se abrió entero: %d pads con muestra, %d patrones" % tuple(r))
    steps = pg.evaluate("SPL.steps.join(' | ')")
    check("aviso en la línea USB (BreakError" in steps and "reintento" in steps, "el informe anota el Break y el reintento")
    print("== Trozos de 64 B y bytes perdidos a mitad de una muestra (informe del Mac: 22 muestras perdidas y casi 2 minutos) ==")
    pg.evaluate("window.__h1 = SPL.state.P.pads.map(p => { const d = p.data; if (!d) return 0; const u = new Uint8Array(d.buffer || d); let h = 0; for (let i = 0; i < u.length; i++) h = (h * 31 + u[i]) | 0; return u.length + \":\" + h; }); SPL.state.P = null; __sim.chunk = 64; __sim.dropAt = 400000")
    t0 = pg.evaluate("Date.now()")
    pg.evaluate("(async () => { const P = await SPL.dev.openProject(7); await SPL.ui.loadProject(P); window.__done = Date.now(); })().catch(e => { window.__err = String(e); })")
    pg.wait_for_function("window.__done || window.__err", timeout=120000)
    r = pg.evaluate("[window.__err || '', SPL.state.P.pads.filter(SPL.model.hasSound).length, SPL.state.P.patterns.length, (SPL.state.P.warnings || []).length, __sim.drops || 0, window.__done]")
    print("     %.1f s" % ((r[5] - t0) / 1000.0))
    check(not r[0] and r[1] == 20 and r[2] == 9 and r[4] == 1, "con trozos de 64 B y 100 bytes perdidos: 20 muestras y 9 patrones, sin perder ninguna (%s)" % r[:5])
    bad = pg.evaluate("(() => { const h2 = SPL.state.P.pads.map(p => { const d = p.data; if (!d) return 0; const u = new Uint8Array(d.buffer || d); let h = 0; for (let i = 0; i < u.length; i++) h = (h * 31 + u[i]) | 0; return u.length + \":\" + h; }); return h2.map((x, i) => x === __h1[i] ? 1 : [i, __h1[i], x]).filter(x => x !== 1); })()")
    check(not bad, "cada muestra llega byte a byte igual que la primera vez (antes se quedaba corta sin avisar): %s" % bad)
    steps = pg.evaluate("SPL.steps.join(' | ')")
    check("se repite una parte" in steps, "el informe anota la parte repetida")
    check((r[5] - t0) / 1000.0 < 20, "y en poco tiempo (%.1f s; la espera de una lectura perdida son 5 s)" % ((r[5] - t0) / 1000.0))
    print("== Como el Mac del usuario: se pierden mensajes enteros cuando la SP manda 128 KB seguidos (informes 19:59 y 20:01) ==")
    pg.evaluate("SPL.dev.d.readStep = 0x5000; __sim.chunk = 64; __sim.lossEvery = 5; __sim.lost = 0; window.__done = 0; window.__err = ''")
    t0 = pg.evaluate("Date.now()")
    pg.evaluate("(async () => { const P = await SPL.dev.openProject(7); await SPL.ui.loadProject(P); window.__done = Date.now(); })().catch(e => { window.__err = String(e); })")
    pg.wait_for_function("window.__done || window.__err", timeout=120000)
    r = pg.evaluate("[window.__err || '', SPL.state.P.pads.filter(SPL.model.hasSound).length, SPL.state.P.patterns.length, __sim.lost, window.__done, SPL.dev.d.readStep]")
    bad = pg.evaluate("(() => { const h2 = SPL.state.P.pads.map(p => { const d = p.data; if (!d) return 0; const u = new Uint8Array(d.buffer || d); let h = 0; for (let i = 0; i < u.length; i++) h = (h * 31 + u[i]) | 0; return u.length + \":\" + h; }); return h2.map((x, i) => x === __h1[i] ? 1 : [i, __h1[i], x]).filter(x => x !== 1); })()")
    check(not r[0] and r[1] == 20 and r[2] == 9 and not bad, "en el Mac se lee en trozos de un mensaje: 20 muestras idénticas y 9 patrones (%s)" % r[:4])
    check(r[5] == 0x5000 and r[3] == 0, "no se ha perdido nada porque la SP ya no manda ráfagas (trozos de %d B, perdidos %d)" % (r[5], r[3]))
    check((r[4] - t0) / 1000.0 < 10, "rápido: %.1f s" % ((r[4] - t0) / 1000.0))
    print("== Peor todavía: también se pierden mensajes sueltos de 4 KB o más → la app baja a trozos de 1 KB ==")
    pg.evaluate("SPL.dev.d.readStep = 0x5000; __sim.lossEvery = 4; __sim.lossMin = 0x1000; __sim.lossSingle = true; __sim.lost = 0; window.__done = 0; window.__err = ''")
    t0 = pg.evaluate("Date.now()")
    pg.evaluate("(async () => { const P = await SPL.dev.openProject(7); await SPL.ui.loadProject(P); window.__done = Date.now(); })().catch(e => { window.__err = String(e); })")
    pg.wait_for_function("window.__done || window.__err", timeout=180000)
    r = pg.evaluate("[window.__err || '', SPL.state.P.pads.filter(SPL.model.hasSound).length, SPL.state.P.patterns.length, __sim.lost, window.__done, SPL.dev.d.readStep, (SPL.state.P.warnings || []).filter(w => /Muestra/.test(w)).length]")
    bad = pg.evaluate("(() => { const h2 = SPL.state.P.pads.map(p => { const d = p.data; if (!d) return 0; const u = new Uint8Array(d.buffer || d); let h = 0; for (let i = 0; i < u.length; i++) h = (h * 31 + u[i]) | 0; return u.length + \":\" + h; }); return h2.map((x, i) => x === __h1[i] ? 1 : [i, __h1[i], x]).filter(x => x !== 1); })()")
    print("     %.1f s, perdidos %d" % ((r[4] - t0) / 1000.0, r[3]))
    check(not r[0] and r[1] == 20 and r[2] == 9 and not bad and r[6] == 0, "con mensajes perdidos: 20 muestras idénticas, 9 patrones, ningún aviso de muestra (%s)" % r[:4])
    check(r[3] >= 1 and r[5] == 0x400, "se perdieron %d mensajes y la app bajó a trozos de %d B" % (r[3], r[5]))
    pg.evaluate("__sim.lossEvery = 0; __sim.lossSingle = false; SPL.dev.d.readStep = 0x5000")
    pg.evaluate("__sim.chunk = 0")
    print("== Break suelto (sin nada en curso) ==")
    pg.evaluate("__sim.breakNext = 0")
    pg.evaluate("__sim.hit(0, 3)"); pg.wait_for_timeout(800)
    pg.evaluate("__sim.hit(1, 4)"); pg.wait_for_timeout(800)
    check(pg.evaluate("SPL.dev.connected()") and pg.evaluate("SPL.state.padId") == "B05", "después de otro Break se sigue a la SP: B05 elegido")
    check(pg.evaluate("__sim.breaks") == 2, "segundo Break recibido")
    print("== Desconectar de verdad ==")
    pg.evaluate("SPL.dev.disconnect ? SPL.dev.disconnect() : SPL.dev.d.close()"); pg.wait_for_timeout(500)
    check(not pg.evaluate("SPL.dev.connected()"), "desconectar sigue funcionando")
    check(not errs, "sin errores de página: %s" % errs[:3])
    br.close()
print("\nRESULTADO:", "TODO OK" if not fails else "%d FALLOS" % len(fails))
sys.exit(1 if fails else 0)
