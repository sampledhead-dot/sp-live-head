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
    # pantalla CHROMATIC MODE de la SP del usuario (foto 04-12-2026), con el 0 en el pad 5: la escala sube desde abajo a la izquierda
    SP = ["+4", "+5", "+6", "+7", "0", "+1", "+2", "+3", "-4", "-3", "-2", "-1", "-8", "-7", "-6", "-5"]
    check(labels == SP, "pads como en la SP (fila de arriba +4…+7, pad 5 = 0, pad 13 = −8): %s" % labels)
    pg.select_option(".chrom-zero", "9")
    l9 = pg.eval_on_selector_all("#pad-grid .pad .kbig", "e => e.map(x => x.textContent)")
    check(l9[8] == "0" and l9[12] == "-4" and l9[3] == "+11", "0 en el pad 9: pad 13 = −4, pad 4 = +11: %s" % l9)
    pg.select_option(".chrom-zero", "5")
    check(pg.evaluate("localStorage.getItem('splive.chromZero')") == "5", "el pad del 0 se recuerda")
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
    check(ks == [60, 63, 55], "grabado en la pista cromática de B01: teclas %s (pad 5 = 0, pad 8 = +3, pad 16 = −5)" % ks)
    print("== 16 VELOCITY ==")
    pg.click("#pad-mode button:has-text('PADS')"); pg.evaluate("SPL.ui.selectPad('B02')")
    pg.click("#pad-mode button:has-text('16 VELOCITY')")
    vl = pg.eval_on_selector_all("#pad-grid .pad .kbig", "e => e.map(x => x.textContent)")
    # pantalla 16 VELOCITY de la SP del usuario (foto 04-12-2026)
    check(vl == ["90", "100", "110", "127", "50", "60", "70", "80", "20", "25", "30", "40", "1", "5", "10", "15"], "pads como en la SP (arriba 90…127, abajo 1…15): %s" % vl)
    pg.evaluate("SPL.state.rec = true"); pg.click("#btn-play"); pg.wait_for_timeout(300)
    # por MIDI (reparto B): el pad 4 de la SP (nota 27) y el 13 (nota 12)
    pg.evaluate("SPL.midi.setNoteMode('B'); SPL.midi.handle(new Uint8Array([0x90, 27, 100])); setTimeout(() => SPL.midi.handle(new Uint8Array([0x80, 27, 0])), 80)")
    pg.wait_for_timeout(200)
    pg.evaluate("SPL.midi.handle(new Uint8Array([0x90, 12, 100])); setTimeout(() => SPL.midi.handle(new Uint8Array([0x80, 12, 0])), 80)")
    pg.wait_for_timeout(250); pg.click("#btn-play"); pg.evaluate("SPL.state.rec = false")
    vs = pg.evaluate("(SPL.state.pat.clips['B'] || []).map(n => [n.k, n.v])")
    check(vs == [[pg.evaluate("SPL.model.padNote(1)"), 127], [pg.evaluate("SPL.model.padNote(1)"), 1]], "por MIDI se graba B02 con velocidad 127 (pad 4) y 1 (pad 13): %s" % vs)
    print("== Live y SP ==")
    b64 = pg.evaluate("""async () => { const r = await SPL.live.exportZip(SPL.state.P); const a = new Uint8Array(await r.blob.arrayBuffer());
       let s = ''; for (let i = 0; i < a.length; i += 32768) s += String.fromCharCode.apply(null, a.subarray(i, i + 32768)); return btoa(s); }""")
    z = zipfile.ZipFile(io.BytesIO(base64.b64decode(b64))); x = gzip.decompress(z.read([n for n in z.namelist() if n.endswith(".als")][0])).decode()
    i = x.find('<EffectiveName Value="Banco B"'); j = x.find('<EffectiveName Value="B01 snd1 (cromático)"')
    check(i > 0 and j > 0 and len(re.findall(r'<ReceivingNote Value="\d+"', x[i:j])) == 2, "Live: «Banco B» (Drum Rack con B02 y B03) + pista cromática de B01")
    ptn = pg.evaluate("Array.from(SPL.sp.patternToPtn(SPL.state.P, SPL.state.pat).bytes)")
    ev = [(ptn[k + 1], ptn[k + 3], ptn[k + 4]) for k in range(0, len(ptn) - 16, 8) if 0x2F <= ptn[k + 1] <= 0x7E]
    check(sorted(e[1] for e in ev if e[0] == 0x2F + 16) == [136, 141, 144] and sorted(e[2] for e in ev if e[0] == 0x2F + 17) == [1, 127],
          "para la SP: B01 con teclas b3 136/141/144 (tono original = 141) y B02 con velocidades 127/1")
    r9 = pg.evaluate("() => { localStorage.setItem('splive.chromZero', '9'); const b = Array.from(SPL.sp.patternToPtn(SPL.state.P, SPL.state.pat).bytes); localStorage.setItem('splive.chromZero', '5');" +
                     " const o = []; for (let k = 0; k < b.length - 16; k += 8) if (b[k + 1] === 0x2F + 16) o.push(b[k + 3]); return o.sort((x, y) => x - y); }")
    check(r9 == [132, 137, 140], "con el 0 en el pad 9 el tono original es b3 = 137 (como «demo sh 2»): %s" % r9)
    w = pg.evaluate("""async () => { const z = new JSZip(); const mk = v => JSON.stringify({ app: 'SP Live Head', format: 2, version: v, name: 'x', origin: 'SP-404MK2',
      pads: [{ id: 'B01', chromatic: true }], patterns: [{ id: 'A01', bpm: 90, tsNum: 4, tsDen: 4, beats: 4, clips: { B01: [{ t: 0, d: 1, v: 100, k: 64 }] } }] });
      z.file('project.json', mk('26.12.19')); const a = await SPL.model.fromZip(z); const z2 = new JSZip(); z2.file('project.json', mk('26.12.20')); const b = await SPL.model.fromZip(z2);
      return [a.warnings.join(' '), b.warnings.join(' ')]; }""")
    check("4 semitonos" in w[0] and "4 semitonos" not in w[1], "un proyecto leído de la SP con la 26.12.19 avisa de las teclas antiguas; con la 26.12.20 no")
    check(not errs, "sin errores %s" % errs[:2])
    br.close()
print("RESULTADO:", "TODO OK" if not fails else "%d FALLAS" % len(fails))
sys.exit(1 if fails else 0)
