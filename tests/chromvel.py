"""Modos de tocar como en la SP: CHROMATIC y 16 VELOCITY (en pantalla y por MIDI), grabar en el patrón, banco mezclado
(un pad cromático + pads normales) en Live, y el patrón llega a la SP con las teclas (b3) y velocidades."""
import os, sys, io, zipfile, gzip, re, base64
from playwright.sync_api import sync_playwright
ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "index.html"))
fails = []
def check(c, m): print(("  OK   " if c else "  FALLA ") + m); (None if c else fails.append(m))
with sync_playwright() as p:
    br = p.chromium.launch(args=["--autoplay-policy=no-user-gesture-required"]); pg = br.new_page(); errs = []
    pg.on("pageerror", lambda e: errs.append(str(e))); pg.on("dialog", lambda d: d.accept())
    pg.goto("file://" + ROOT)
    pg.evaluate("""async () => { const M = SPL.model, P = M.newProject('Escalas'); await SPL.ui.loadProject(P);
      const mk = (f) => { const n = 24000, L = new Float32Array(n); for (let i = 0; i < n; i++) L[i] = 0.4 * Math.sin(i * f / 40) * Math.exp(-i / 9000); return new File([M.encodeWav16([L], 48000)], 'snd' + f + '.wav', { type: 'audio/wav' }); };
      await SPL.ui.loadManyIntoPads('B01', [mk(1), mk(2), mk(3)]); SPL.ui.selectPad('B01'); }""")
    pg.wait_for_function("SPL.state.P.pads.filter(SPL.model.hasSound).length === 3")
    print("== CHROMATIC ==")
    pg.click("#pad-mode button:has-text('CHROMATIC')")
    labels = pg.eval_on_selector_all("#pad-grid .pad .kbig", "e => e.map(x => x.textContent)")
    check(labels[:6] == ["-4", "-3", "-2", "-1", "0", "+1"] and labels[15] == "+11", "pads: −4 … 0 (pad 5) … +11: %s" % labels)
    check(pg.evaluate("SPL.state.P.padById['B01'].chromatic") and pg.evaluate("SPL.state.P.tracks.map(t => t.name)") == ["Banco B", "B01 snd1 (cromático)"],
          "B01 pasa a cromático con su pista; B02 y B03 siguen en «Banco B»: %s" % pg.evaluate("SPL.state.P.tracks.map(t => t.name)"))
    pg.click("#pad-mode button:text-is('Oct +')"); pg.click("#pad-mode button:text-is('−')")
    check(pg.eval_on_selector("#pad-grid .pad:nth-child(5) .kbig", "e => e.textContent") == "+11", "Oct + y − : el pad 5 pasa a +11")
    pg.click("#pad-mode button:text-is('Oct −')"); pg.click("#pad-mode button:text-is('+')")
    # grabar tocando en pantalla mientras suena
    pg.evaluate("SPL.state.pat.clips = {}; SPL.state.rec = true; SPL.audio.player.start ? 0 : 0")
    pg.click("#btn-play"); pg.wait_for_timeout(300)
    for n in (5, 8, 16):
        pg.dispatch_event("#pad-grid .pad:nth-child(%d)" % n, "pointerdown"); pg.wait_for_timeout(120)
        pg.evaluate("window.dispatchEvent(new PointerEvent('pointerup'))"); pg.wait_for_timeout(150)
    pg.click("#btn-play"); pg.evaluate("SPL.state.rec = false")
    ks = pg.evaluate("(SPL.state.pat.clips['B01'] || []).map(n => n.k)")
    check(ks == [60, 63, 71], "grabado en la pista cromática de B01: teclas %s (0, +3, +11)" % ks)
    print("== 16 VELOCITY ==")
    pg.click("#pad-mode button:has-text('PADS')"); pg.evaluate("SPL.ui.selectPad('B02')")
    pg.click("#pad-mode button:has-text('16 VELOCITY')")
    vl = pg.eval_on_selector_all("#pad-grid .pad .kbig", "e => e.map(x => x.textContent)")
    check(vl[0] == "127" and vl[15] == "1" and len(vl) == 16, "pads: 127 … 1: %s" % vl[:4])
    pg.evaluate("SPL.state.rec = true"); pg.click("#btn-play"); pg.wait_for_timeout(300)
    # por MIDI (reparto B): el pad 4 de la SP (nota 27) y el 13 (nota 12)
    pg.evaluate("SPL.midi.setNoteMode('B'); SPL.midi.handle(new Uint8Array([0x90, 27, 100])); setTimeout(() => SPL.midi.handle(new Uint8Array([0x80, 27, 0])), 80)")
    pg.wait_for_timeout(200)
    pg.evaluate("SPL.midi.handle(new Uint8Array([0x90, 12, 100])); setTimeout(() => SPL.midi.handle(new Uint8Array([0x80, 12, 0])), 80)")
    pg.wait_for_timeout(250); pg.click("#btn-play"); pg.evaluate("SPL.state.rec = false")
    vs = pg.evaluate("(SPL.state.pat.clips['B'] || []).map(n => [n.k, n.v])")
    check(vs == [[pg.evaluate("SPL.model.padNote(1)"), 90], [pg.evaluate("SPL.model.padNote(1)"), 15]], "por MIDI se graba B02 con velocidad 90 (pad 4) y 15 (pad 13): %s" % vs)
    print("== Live y SP ==")
    b64 = pg.evaluate("""async () => { const r = await SPL.live.exportZip(SPL.state.P); const a = new Uint8Array(await r.blob.arrayBuffer());
       let s = ''; for (let i = 0; i < a.length; i += 32768) s += String.fromCharCode.apply(null, a.subarray(i, i + 32768)); return btoa(s); }""")
    z = zipfile.ZipFile(io.BytesIO(base64.b64decode(b64))); x = gzip.decompress(z.read([n for n in z.namelist() if n.endswith(".als")][0])).decode()
    i = x.find('<EffectiveName Value="Banco B"'); j = x.find('<EffectiveName Value="B01 snd1 (cromático)"')
    check(i > 0 and j > 0 and len(re.findall(r'<ReceivingNote Value="\d+"', x[i:j])) == 2, "Live: «Banco B» (Drum Rack con B02 y B03) + pista cromática de B01")
    ptn = pg.evaluate("Array.from(SPL.sp.patternToPtn(SPL.state.P, SPL.state.pat).bytes)")
    ev = [(ptn[k + 1], ptn[k + 3], ptn[k + 4]) for k in range(0, len(ptn) - 16, 8) if 0x2F <= ptn[k + 1] <= 0x7E]
    check(sorted(e[1] for e in ev if e[0] == 0x2F + 16) == [137, 140, 148] and sorted(e[2] for e in ev if e[0] == 0x2F + 17) == [15, 90],
          "para la SP: B01 con teclas b3 137/140/148 y B02 con velocidades 90/15")
    check(not errs, "sin errores %s" % errs[:2])
    br.close()
print("RESULTADO:", "TODO OK" if not fails else "%d FALLAS" % len(fails))
sys.exit(1 if fails else 0)
