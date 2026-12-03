"""Grabar en directo sin retraso: el sonido sale antes que el trabajo de pantalla, la nota se apunta en el pulso que se oía
(descontando el retraso de salida del audio y el ajuste manual) y grabar no redibuja la pantalla nota a nota."""
import os, sys
from playwright.sync_api import sync_playwright
ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "index.html"))
fails = []
def check(c, m): print(("  OK   " if c else "  FALLA ") + m); (None if c else fails.append(m))
with sync_playwright() as p:
    br = p.chromium.launch(args=["--autoplay-policy=no-user-gesture-required"])
    ctx = br.new_context(viewport={"width": 412, "height": 860}, is_mobile=True, has_touch=True); pg = ctx.new_page(); errs = []
    pg.on("pageerror", lambda e: errs.append(str(e)))
    pg.goto("file://" + ROOT); pg.set_input_files("#file", "/tmp/PROJECT_demo_sh.zip"); pg.wait_for_function("SPL.state.P && SPL.state.pat", timeout=60000)
    cdp = ctx.new_cdp_session(pg); cdp.send("Emulation.setCPUThrottlingRate", {"rate": 6})
    pg.evaluate("""() => { const P = SPL.state.P; P.padById['A13'].gate = true; P.padById['A14'].reverse = true;
      window.__log = []; const ps = SPL.audio.previewStart; SPL.audio.previewStart = function () { __log.push(['snd', performance.now()]); return ps.apply(this, arguments); };
      const ch = SPL.ui.changed; SPL.ui.changed = function () { __log.push(['ui', performance.now()]); return ch.apply(this, arguments); }; }""")
    print("== El sonido sale antes que la pantalla ==")
    d = pg.evaluate("""async () => { const out = []; for (const id of ['A13', 'A14', 'A15', 'A13']) { const t = document.querySelector('#pad-grid .pad[data-id="' + id + '"]'), t0 = performance.now();
        t.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); const snd = __log.filter(x => x[0] === 'snd').pop(); out.push(snd[1] - t0);
        await new Promise(r => setTimeout(r, 120)); window.dispatchEvent(new PointerEvent('pointerup')); await new Promise(r => setTimeout(r, 200)); } return out; }""")
    check(max(d) < 15, "con la CPU 6 veces más lenta, el sonido arranca en %s ms (cambiando de pad)" % [round(x, 1) for x in d])
    print("== La nota va donde se oía ==")
    pg.evaluate("""() => { SPL.state.pat.clips = {}; SPL.ui.changed(); SPL.midi.quant = false; SPL.state.rec = true; }""")
    pg.click("#btn-play"); pg.wait_for_timeout(600)
    # retraso de salida simulado: lo que suena es 150 ms anterior a currentTime
    pg.evaluate("""() => { const AC = SPL.audio.ensure(); AC.getOutputTimestamp = () => ({ contextTime: AC.currentTime - 0.15, performanceTime: performance.now() }); __log = []; }""")
    r = pg.evaluate("""async () => { const PL = SPL.audio.player, t = document.querySelector('#pad-grid .pad[data-id="A15"]');
        const pos = PL.position(); t.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); await new Promise(r => setTimeout(r, 60));
        window.dispatchEvent(new PointerEvent('pointerup')); const n = (SPL.state.pat.clips['A'] || []).slice(-1)[0];
        return { pos: pos, t: n && n.t, bpm: PL.bpm, ui: __log.filter(x => x[0] === 'ui').length }; }""")
    exp = r["pos"] - 0.15 * r["bpm"] / 60
    check(r["t"] is not None and abs(r["t"] - exp) < 0.03, "nota en %.3f pulsos; se oía %.3f (posición %.3f − 150 ms de salida)" % (r["t"] or -1, exp, r["pos"]))
    check(r["ui"] == 0, "grabar no redibuja toda la pantalla nota a nota")
    pg.evaluate("SPL.audio.player.recOffsetMs = 50")
    r2 = pg.evaluate("""async () => { const PL = SPL.audio.player, t = document.querySelector('#pad-grid .pad[data-id="A13"]');
        const pos = PL.position(); t.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); await new Promise(r => setTimeout(r, 60));
        window.dispatchEvent(new PointerEvent('pointerup')); const n = (SPL.state.pat.clips['A'] || []).slice(-1)[0]; return { pos: pos, t: n.t, bpm: PL.bpm }; }""")
    exp2 = r2["pos"] - 0.20 * r2["bpm"] / 60
    check(abs(r2["t"] - exp2) < 0.03, "con «Ajuste grabación» 50 ms la nota va 50 ms antes (%.3f, esperado %.3f)" % (r2["t"], exp2))
    pg.click("#btn-play"); pg.evaluate("SPL.state.rec = false"); pg.wait_for_timeout(700)
    check(pg.evaluate("__log.filter(x => x[0] === 'ui').length") >= 1, "al parar, la pantalla se pone al día")
    check(pg.evaluate("(SPL.state.pat.clips['A'] || []).length") == 2, "2 notas grabadas")
    check(not errs, "sin errores %s" % errs[:2])
    br.close()
print("RESULTADO:", "TODO OK" if not fails else "%d FALLAS" % len(fails))
sys.exit(1 if fails else 0)
