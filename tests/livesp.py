"""Editar en la SP en vivo, guardar patrones en la SP (copia, borrar, escribir, recargar; restaurar si falla)
y cambiar de proyecto a la vez en la SP y en la app. SP simulada (tests/sim404.js)."""
import os, sys, json, base64
from playwright.sync_api import sync_playwright
HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, "..", "index.html"))
P1 = "/tmp/spin/PROJECT_demo_sh/PROJECT_demo sh"
P2 = "/tmp/spin/PROJECT_demo_sh_3/PROJECT_demo sh 3"
fails = []
def check(c, m): print(("  OK   " if c else "  FALLA ") + m); (None if c else fails.append(m))
def files_of(folder, proj):
    out = {}
    for dp, _, fs in os.walk(folder):
        for f in fs:
            full = os.path.join(dp, f); rel = os.path.relpath(full, folder).replace(os.sep, "/")
            out["/SP404REMOTE///ROLAND/SP-404MKII/PROJECT_%02d/%s" % (proj, rel)] = base64.b64encode(open(full, "rb").read()).decode()
    return out
F = files_of(P1, 3); F.update(files_of(P2, 5))
INIT = open(os.path.join(HERE, "sim404.js")).read() + """
;(function(){ var F = %s; function d(s){var b=atob(s),u=new Uint8Array(b.length);for(var i=0;i<b.length;i++)u[i]=b.charCodeAt(i);return u;}
installFakeShUsb(function(sim){ Object.keys(F).forEach(function(k){ sim.addFile(k, d(F[k])); }); sim.reloadProject(); sim.names[2] = 'demo sh'; sim.names[4] = 'demo sh 3'; window.__simReady = true; }); })();
""" % json.dumps(F)
PRE = "/SP404REMOTE///ROLAND/SP-404MKII/PROJECT_03/"
with sync_playwright() as p:
    br = p.chromium.launch(args=["--autoplay-policy=no-user-gesture-required"])
    ctx = br.new_context(viewport={"width": 1400, "height": 900}, accept_downloads=True)
    pg = ctx.new_page(); errs = []
    pg.on("pageerror", lambda e: errs.append(str(e)))
    pg.on("dialog", lambda d: d.accept())
    pg.add_init_script(INIT)
    pg.goto("file://" + ROOT)
    pg.evaluate("SPL.dev.follow.on = true; SPL.dev.follow.project = true; SPL.dev.follow.edit = true; SPL.dev.connect()")
    pg.wait_for_function("SPL.dev.connected() && SPL.dev.info", timeout=15000)
    print("== Abrir el proyecto actual de la SP ==")
    pg.evaluate("(async () => { const P = await SPL.dev.openProject(3); await SPL.ui.loadProject(P); })()")
    pg.wait_for_function("SPL.state.P && SPL.state.P.fromDevice && SPL.state.P.fromDevice.project === 3", timeout=60000)
    pg.wait_for_timeout(300)
    check(pg.evaluate("SPL.dev.liveTarget(SPL.state.P)"), "proyecto actual de la SP abierto → edición en vivo")
    check("Editando en la SP" in pg.inner_text("#dev-badge"), "indicador: «%s»" % pg.inner_text("#dev-badge"))
    sig0 = pg.evaluate("Object.fromEntries(SPL.state.P.patterns.map(p => [p.id, SPL.sp.patSig(p)]))")
    print("== Pads en vivo ==")
    pg.evaluate("""(async () => { const P = SPL.state.P, a = P.padById['A13'];
      a.level = 90; SPL.dev.livePad(P, a, 'level'); a.gate = true; a.loop = false; SPL.dev.livePad(P, a, 'mode');
      a.pitch = 4; a.fine = 0; a.vinyl = true; SPL.dev.livePad(P, a, 'pitch'); a.name = 'NUEVO'; SPL.dev.livePad(P, a, 'name');
      await new Promise(r => setTimeout(r, 400)); await SPL.dev.liveIdle(); })()""")
    r = pg.evaluate("""(() => { const s = __sim, b = s.pads[12], w = k => (b[3+k*4] | b[4+k*4]<<8 | b[5+k*4]<<16 | b[6+k*4]<<24) >>> 0;
      let nm = ''; for (let i = 175; i < 199 && b[i]; i++) nm += String.fromCharCode(b[i]); return [w(3), w(4), w(5), w(16), nm.trim(), s.params['70@12']]; })()""")
    check(r[:5] == [90, 1, 0, 12599, "NUEVO"], "A13 en la SP: nivel 90, GATE, sin LOOP, tono +4 (12599), nombre: %s" % r)
    check(r[5] is not None and (r[5] & 32) == 0, "al poner GATE se quita One Shot en los ajustes (%s)" % r[5])
    pg.evaluate("""(async () => { const P = SPL.state.P; M = SPL.model; const np = M.duplicatePad(P, 'A13', 'A16'); SPL.dev.liveDuplicate(P, 'A13', 'A16'); await SPL.dev.liveIdle(); })()""")
    same = pg.evaluate("""(() => { const a = __sim.fs['%sSMPL/BANK1-13.SMP'], b = __sim.fs['%sSMPL/BANK1-16.SMP']; if (!a || !b) return 'falta';
      if (a.length !== b.length) return 'tamaño'; for (let i = 512; i < a.length; i++) if (a[i] !== b[i]) return 'distinto ' + i; return 'igual'; })()""" % (PRE, PRE))
    check(same == "igual", "duplicar A13 → A16: el audio en la SP es una copia exacta (%s)" % same)
    pg.evaluate("(async () => { SPL.model.setTempo(SPL.state.P, 0, 80); SPL.dev.liveTempo(SPL.state.P, 0, 80); await SPL.dev.liveIdle(); })()")
    check(pg.evaluate("((__sim.settings[12] >>> 1) & 0xFFFF)") == 8000, "tempo del banco A a 80 en la SP")
    # como la interfaz: el cambio en la app y en la SP. Se borra un pad que no se usa en ningún patrón
    freePad = pg.evaluate("""(() => { const P = SPL.state.P; return P.pads.filter(p => SPL.model.hasSound(p) && p.id !== 'A13' && p.id !== 'A16' && !P.patterns.some(pt => {
        const c = pt.clips[p.chromatic ? p.id : p.bank] || []; return c.some(n => p.chromatic || n.k === SPL.model.padNote(p.index)); })).map(p => p.id)[0]; })()""")
    if not freePad:
        pg.evaluate("(async () => { const P = SPL.state.P; SPL.model.duplicatePad(P, 'A13', 'E05'); SPL.dev.liveDuplicate(P, 'A13', 'E05'); await SPL.dev.liveIdle(); })()")
        freePad = "E05"
    print("     pad sin notas para borrar:", freePad)
    pg.evaluate("(async (fp) => { const P = SPL.state.P; SPL.model.movePad(P, 'A16', 'D01', false); SPL.dev.liveMove(P, 'A16', 'D01', false); await SPL.dev.liveIdle(); SPL.model.clearPad(P, P.padById[fp]); SPL.dev.liveClear(P, fp); await SPL.dev.liveIdle(); window.__fp = fp; })", freePad)
    lg = pg.evaluate("__sim.log.filter(x => x === 'c5 95' || x === 'c5 91').join(',')")
    check("c5 95" in lg and "c5 91" in lg, "mover y borrar pads en la SP (%s)" % lg)

    print("== Guardar patrones en la SP ==")
    ptn1 = pg.evaluate("Array.from(__sim.fs['%sPTN/PTN00001.BIN'])" % PRE)
    pg.evaluate("""(() => { const P = SPL.state.P, M = SPL.model;
      const a01 = P.patterns.find(p => p.id === 'A01'), np = M.newPattern(P, 'A08', a01); SPL.edit.copyInto(a01, np);
      const a02 = P.patterns.find(p => p.id === 'A02'); const k = Object.keys(a02.clips)[0]; a02.clips[k][0].v = 33;
      M.deletePattern(P, P.patterns.find(p => p.id === 'A06')); SPL.ui.changed(); })()""")
    plan = pg.evaluate("SPL.dev.planSave(SPL.state.P)")
    check(plan["write"] == ["A02", "A08"] and plan["remove"] == ["A06"] and plan["tempos"] == {}, "plan: escribir %s, borrar %s, tempos %s" % (plan["write"], plan["remove"], plan["tempos"]))
    check("(3)" in pg.inner_text("#btn-pat-sp"), "botón «%s»" % pg.inner_text("#btn-pat-sp"))
    pg.click("#btn-pat-sp")
    pg.uncheck("#modal .chk input")      # método completo (el rápido se prueba en fastptn.py)
    pg.click("#modal-foot button:has-text('Guardar en la SP')")
    pg.wait_for_function("!document.querySelector('#modal') || document.querySelector('#modal').hidden", timeout=120000)
    lg = pg.evaluate("__sim.log.filter(x => /BORRADO|RECARGADO/.test(x)).join(',')")
    check(lg == "BORRADO 3,RECARGADO 3", "la SP borró y recargó el proyecto 3 (%s)" % lg)
    fsr = pg.evaluate("""(() => { const pre = '%s', f = __sim.fs; return { p8: !!f[pre + 'PTN/PTN00008.BIN'], p6: !!f[pre + 'PTN/PTN00006.BIN'],
       p1: Array.from(f[pre + 'PTN/PTN00001.BIN'] || []), smpl: Object.keys(f).filter(k => k.indexOf(pre + 'SMPL/') === 0).length,
       pic: Object.keys(f).filter(k => k.indexOf(pre + 'PICTURE/') === 0).length, pc: !!f[pre + 'PADCONF.BIN'] }; })()""" % PRE)
    check(fsr["p8"] and not fsr["p6"], "PTN00008 nuevo (A08) y PTN00006 (A06) borrado")
    check(fsr["p1"] == ptn1, "A01 sin tocar: el archivo queda idéntico")
    check(fsr["smpl"] >= 18 and fsr["pic"] == 6 and fsr["pc"], "muestras (%d), imágenes (%d) y PADCONF vuelven a estar" % (fsr["smpl"], fsr["pic"]))
    check(pg.evaluate("SPL.lib.list().then(l => l.filter(r => r.kind === 'spbackup').length)") >= 1, "copia de seguridad guardada en la app")
    check(pg.evaluate("SPL.dev.planSave(SPL.state.P).write.length") == 0, "después de guardar no queda nada pendiente")
    # volver a abrir lo que hay en la SP
    pg.evaluate("(async () => { const P = await SPL.dev.openProject(3); window.__P2 = P; })()")
    pg.wait_for_function("window.__P2", timeout=60000)
    rr = pg.evaluate("""(() => { const P = __P2, S = SPL.sp, g = id => P.patterns.find(p => p.id === id);
      const a8 = g('A08'), a1 = g('A01'), a2 = g('A02'); const k = Object.keys(a2.clips)[0];
      return { a8: a8 && S.patSig(a8) === S.patSig(Object.assign({}, a1)), a6: !!g('A06'), v: a2.clips[k].some(n => n.v === 33),
        a13: P.padById['A13'] && [P.padById['A13'].name, P.padById['A13'].level, P.padById['A13'].pitch], d01: !!P.padById['D01'], a15: !!P.padById[__fp],
        tempo: P.spInfo.tempos[0] }; })()""")
    check(rr["a8"], "reabierto: A08 tiene las mismas notas que A01")
    check(not rr["a6"] and rr["v"], "reabierto: A06 no está y A02 lleva la velocidad editada (33)")
    check(rr["a13"] == ["NUEVO", 90, 4] and rr["d01"] and not rr["a15"], "reabierto: pads editados en vivo se conservan %s" % rr["a13"])
    check(abs(rr["tempo"] - 80) < 0.01, "reabierto: tempo del banco A = %s" % rr["tempo"])
    # todos los patrones reescritos por la app (no copiados) deben volver a leerse igual
    pg.evaluate("(async () => { const P = SPL.state.P; P.patterns.forEach(p => { if (p.sp) p.sp.sig = 'forzar'; }); await SPL.dev.saveToSp(P, null, { fast: false }); const Q = await SPL.dev.openProject(3); window.__P3 = Q; })()")
    pg.wait_for_function("window.__P3", timeout=120000)
    diff = pg.evaluate("""(() => { const A = SPL.state.P, B = __P3, out = [];
      A.patterns.forEach(p => { const q = B.patterns.find(x => x.id === p.id); if (!q || SPL.sp.patSig(q) !== SPL.sp.patSig(p)) out.push(p.id); }); return out; })()""")
    check(diff == [], "los %d patrones escritos por la app se leen igual que en la app (distintos: %s)" % (pg.evaluate("SPL.state.P.patterns.length"), diff))

    print("== Si falla a mitad, se restaura la copia ==")
    before = pg.evaluate("Object.keys(__sim.fs).filter(k => k.indexOf('%s') === 0).sort().map(k => k + ':' + __sim.fs[k].length).join('|')" % PRE)
    err = pg.evaluate("""(async () => { const P = SPL.state.P; const a3 = P.patterns.find(p => p.id === 'A03'); const k = Object.keys(a3.clips)[0]; a3.clips[k][0].v = 11;
      __sim.failWrites = 6; try { await SPL.dev.saveToSp(P, null, { fast: false }); return 'sin error'; } catch (e) { return e.message; } })()""")
    after = pg.evaluate("Object.keys(__sim.fs).filter(k => k.indexOf('%s') === 0).sort().map(k => k + ':' + __sim.fs[k].length).join('|')" % PRE)
    check("restaurado la copia" in err, "error al escribir → «%s»" % err[:110])
    check(before == after, "la SP vuelve a tener exactamente los archivos de antes")

    print("== Cambiar de proyecto a la vez ==")
    pg.evaluate("SPL.modified = false; __sim.project = 4; __sim.reloadProject()")
    pg.wait_for_function("SPL.state.P && SPL.state.P.fromDevice && SPL.state.P.fromDevice.project === 5", timeout=60000)
    check(pg.evaluate("SPL.state.P.name") == "demo sh 3", "la SP pasa al proyecto 5 → la app lo abre sola («%s»)" % pg.evaluate("SPL.state.P.name"))
    pg.evaluate("window.__loads = 0; const lp = SPL.ui.loadProject; SPL.ui.loadProject = async function (P) { __loads++; return lp.apply(this, arguments); }; SPL.modified = false")
    pg.evaluate("SPL.dev.dialog(SPL.ui)")
    pg.wait_for_selector("#modal-body .projitem")
    pg.click("#modal-body .projitem:nth-child(3) button:has-text('Abrir en la app')")
    pg.wait_for_function("SPL.state.P && SPL.state.P.fromDevice && SPL.state.P.fromDevice.project === 3", timeout=60000)
    pg.wait_for_timeout(2500)
    check(pg.evaluate("__sim.project") == 2, "abrir el proyecto 3 desde la app cambia también la SP al 3")
    check(pg.evaluate("__loads") == 1, "se abre una sola vez (%d)" % pg.evaluate("__loads"))
    check(not errs, "sin errores %s" % errs[:3])
    br.close()
print("RESULTADO:", "TODO OK" if not fails else "%d FALLAS" % len(fails))
sys.exit(1 if fails else 0)
