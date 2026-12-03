"""Seguir a la SP por USB (como la app de Roland): el pad que se toca en la SP se elige en la app (aviso 7D + sondeo 7E),
también en el móvil; MIDI con los repartos de notas A y B y monitor; tono según Vinyl."""
import os, sys
from playwright.sync_api import sync_playwright
HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, "..", "index.html"))
fails = []
def check(c, m): print(("  OK   " if c else "  FALLA ") + m); (None if c else fails.append(m))
INIT = open(os.path.join(HERE, "sim404.js")).read() + "\n;installFakeShUsb(function(sim){ window.__simReady = true; });\n"
with sync_playwright() as p:
    br = p.chromium.launch(args=["--autoplay-policy=no-user-gesture-required"])
    for mobile in (False, True):
        ctx = br.new_context(viewport={"width": 412, "height": 860} if mobile else {"width": 1400, "height": 900}, is_mobile=mobile, has_touch=mobile)
        pg = ctx.new_page(); errs = []
        pg.on("pageerror", lambda e: errs.append(str(e)))
        pg.add_init_script(INIT)
        pg.goto("file://" + ROOT)
        pg.set_input_files("#file", "/tmp/PROJECT_demo_sh_3.zip"); pg.wait_for_function("SPL.state.P && SPL.state.pat", timeout=90000)
        print("== %s ==" % ("móvil" if mobile else "ordenador"))
        pg.evaluate("""() => { window.__hits = []; const f = SPL.ui.onSpFollow; SPL.dev.onFollow = (id, hit) => { __hits.push([id, hit, Date.now()]); f(id, hit); };
          window.__snd = 0; const ps = SPL.audio.previewStart; SPL.audio.previewStart = function () { __snd++; return ps.apply(this, arguments); }; }""")
        pg.evaluate("SPL.dev.follow.on = true; SPL.dev.follow.sound = false; SPL.dev.connect()")
        pg.wait_for_function("SPL.dev.connected() && SPL.dev.info", timeout=15000)
        if mobile: pg.evaluate("SPL.ui.view('pats')")
        pg.wait_for_timeout(400); pg.evaluate("__hits = []")
        # golpe con aviso 7D
        pg.evaluate("__sim.hit(2, 4)"); pg.wait_for_function("SPL.state.padId === 'C05'", timeout=3000)
        check(pg.evaluate("SPL.state.padBank") == "C", "golpe en C05 de la SP → la app pasa al banco C y elige C05")
        pg.wait_for_timeout(100)
        check(pg.evaluate("!!document.querySelector('#pad-grid .pad.hit[data-id=\"C05\"]') || __hits.some(h => h[0]==='C05' && h[1])"), "el pad se marca como tocado")
        if mobile: check(pg.evaluate("SPL.state.view") == "pads", "en el móvil cambia a la pestaña Pads (estaba en Patrones)")
        # el mismo pad otra vez
        pg.wait_for_timeout(400); n0 = pg.evaluate("__hits.filter(h => h[1]).length")
        pg.evaluate("__sim.hit(2, 4)"); pg.wait_for_timeout(500)
        n1 = pg.evaluate("__hits.filter(h => h[1]).length")
        check(n1 == n0 + 1, "repetir el mismo pad cuenta un golpe más (%d → %d)" % (n0, n1))
        # sin aviso: solo por el sondeo
        pg.wait_for_timeout(300)
        pg.evaluate("__sim.hit(0, 0, false)"); pg.wait_for_function("SPL.state.padId === 'A01'", timeout=3000)
        t = pg.evaluate("(() => { const h = __hits.filter(h => h[0] === 'A01')[0]; return h ? h[1] : null; })()")
        check(t is True, "sin aviso 7D, el sondeo también detecta el golpe en A01")
        # que suene en la app
        pg.evaluate("SPL.dev.follow.sound = true; __snd = 0"); pg.wait_for_timeout(300)
        pg.evaluate("__sim.hit(1, 0)"); pg.wait_for_timeout(400)
        check(pg.evaluate("__snd") >= 1 and pg.evaluate("SPL.state.padId") == "B01", "con «Que suene también en la app», B01 suena aquí")
        # apagar el seguimiento
        pg.evaluate("SPL.dev.follow.on = false"); pg.evaluate("__sim.hit(3, 7)"); pg.wait_for_timeout(500)
        check(pg.evaluate("SPL.state.padId") == "B01", "con el seguimiento apagado la app no cambia de pad")
        check(not errs, "sin errores %s" % errs[:2])
        if not mobile:
            print("== MIDI y tono ==")
            r = pg.evaluate("""() => { const MI = SPL.midi, out = [];
              MI.setNoteMode('B'); out.push(MI.padFromNote(24, 0), MI.padFromNote(40, 0), MI.padFromNote(24, 1));
              MI.setNoteMode('A'); out.push(MI.padFromNote(48, 0), MI.padFromNote(36, 2), MI.padFromNote(51, 9));
              MI.setNoteMode('auto'); out.push(MI.padFromNote(24, 0)); out.push(MI.padFromNote(48, 3)); out.push(MI.padFromNote(48, 0));
              MI.handle(new Uint8Array([0x90, 24, 100])); out.push(MI.log[MI.log.length - 1]);
              MI.setNoteMode('auto'); return out; }""")
            check(r[:3] == ["A01", "B01", "F01"], "reparto B (12–91, canales 1–2): %s" % r[:3])
            check(r[3:6] == ["A01", "C13", "J04"], "reparto A (canal por banco, 36–51): %s" % r[3:6])
            check(r[6:9] == ["A01", "D01", "A01"], "automático: B hasta que llega un canal 3–10, luego A: %s" % r[6:9])
            check(r[9] == "90 18 64", "monitor MIDI: %s" % r[9])
            t = pg.evaluate("""() => { const M = SPL.model, w = new Array(43).fill(0);
              w[17] = 0; w[13] = -5; w[14] = 30; w[16] = 12000; const a = M.pitchFromSp(w);
              w[17] = 1; w[16] = 5000; const b = M.pitchFromSp(w);
              const c = SPL.dev.toneParams({ id: 'A01', pitch: -5, fine: 30, vinyl: false });
              const d = SPL.dev.toneParams({ id: 'A01', pitch: 4, fine: 0, vinyl: true });
              const e = SPL.dev.toneParams({ id: 'A01', pitch: 12, fine: 0, vinyl: true });
              return [a.pitch, a.fine, a.vinyl, b.pitch, b.fine, c.pitch, c.fine, c.speed, d.speed, e.speed]; }""")
            check(t[:3] == [-5, 30, False], "Vinyl apagado: tono = Pitch Coarse/Fine (campos 13/14): %s" % t[:3])
            check(t[3:5] == [-12, 0], "Vinyl encendido: tono de la velocidad (5000 = −12): %s" % t[3:5])
            check(t[5:8] == [-5, 30, None], "enviar con Vinyl apagado: Pitch Coarse/Fine")
            check(t[8] == 12599 and t[9] == 15000, "enviar con Vinyl: velocidad (+4 = 12599; +12 se limita a 15000): %s" % t[8:])
        ctx.close()
    br.close()
print("RESULTADO:", "TODO OK" if not fails else "%d FALLAS" % len(fails))
sys.exit(1 if fails else 0)
