"""Pruebas de audio (render sin conexión) e interacción con el ratón en el piano roll (navegador sin pantalla)."""
import sys, os, json
from playwright.sync_api import sync_playwright

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "index.html")
ZIP = sys.argv[1] if len(sys.argv) > 1 else "/home/claude/test_zips/SP404 demo 3 v12.zip"
fails = []


def check(c, m):
    print(("  OK   " if c else "  FALLA ") + m)
    if not c:
        fails.append(m)


with sync_playwright() as p:
    br = p.chromium.launch(args=["--autoplay-policy=no-user-gesture-required"])
    pg = br.new_page(viewport={"width": 1500, "height": 900})
    errs = []
    pg.on("pageerror", lambda e: errs.append(str(e)))
    pg.on("console", lambda m: errs.append(m.text) if m.type == "error" else None)
    pg.goto("file://" + os.path.abspath(ROOT))
    pg.set_input_files("#file", ZIP)
    pg.wait_for_function("SPL.state.P && SPL.state.pat && !document.querySelector('#editor').hidden", timeout=30000)
    pg.wait_for_timeout(300)

    print("== Audio (render sin conexión) ==")
    R = pg.evaluate("""async () => {
      const P = SPL.state.P, pat = SPL.state.pat;
      const stats = (ab) => { const d = ab.getChannelData(0), sr = ab.sampleRate; let peak = 0, first = -1, last = -1, nan = 0;
        for (let i = 0; i < d.length; i++) { const a = Math.abs(d[i]); if (a !== a) nan++; if (a > peak) peak = a; if (a > 0.004) { if (first < 0) first = i; last = i; } }
        return {peak, first: first / sr, last: last / sr, nan, len: d.length / sr}; };
      const energy = (ab, t0, t1) => { const d = ab.getChannelData(0), sr = ab.sampleRate; let e = 0; for (let i = Math.floor(t0 * sr); i < Math.min(d.length, Math.floor(t1 * sr)); i++) e += d[i] * d[i]; return e; };
      const mk = (notes) => ({ id: 'ZZ1', bpm: 75, tsNum: 4, tsDen: 4, beats: 16, clips: notes });
      const out = {};
      // patrón completo
      const full = await SPL.audio.renderPattern(P, pat, 1, 1);
      out.full = stats(full);
      const firstNote = Math.min.apply(null, [].concat.apply([], Object.keys(pat.clips).map(k => pat.clips[k].map(n => n.t)))) * 60 / pat.bpm;
      out.firstNote = firstNote;
      const note = (pad) => SPL.model.padNote(pad.index);
      const A13 = P.padById['A13'], C04 = P.padById['C04'], C16 = P.padById['C16'], B01 = P.padById['B01'];
      // gate vs one-shot (A13: 0.83 s de muestra; nota de 0.05 negras = 0.04 s)
      const g = (mode) => { A13.gate = mode === 'gate'; A13.loop = false; return mk({A: [{t: 0, d: 0.05, v: 127, k: note(A13)}], C: [], B01: []}); };
      const gate = await SPL.audio.renderPattern(P, g('gate'), 1, 1.5);
      const shot = await SPL.audio.renderPattern(P, g('oneshot'), 1, 1.5);
      out.gate = {late: energy(gate, 0.15, 1.5), early: energy(gate, 0, 0.04)};
      out.shot = {late: energy(shot, 0.15, 1.5), early: energy(shot, 0, 0.04)};
      // reverse: energía del principio vs final de la muestra
      const sec = C04.buf.duration;
      const rv = (rev) => { C04.reverse = rev; C04.gate = false; C04.loop = false; return mk({A: [], C: [{t: 0, d: 0.5, v: 127, k: note(C04)}], B01: []}); };
      const fw = await SPL.audio.renderPattern(P, rv(false), 1, 1, true), bw = await SPL.audio.renderPattern(P, rv(true), 1, 1, true);
      const n = Math.round(sec * fw.sampleRate), a = fw.getChannelData(0), b = bw.getChannelData(0);
      let ab = 0, aa = 0, bb = 0, same = 0;
      for (let i = 0; i < n; i++) { const x = a[n - 1 - i], y = b[i]; ab += x * y; aa += x * x; bb += y * y; same += a[i] * b[i]; }
      out.rev = {sec, corr: ab / Math.sqrt(aa * bb), corrSame: same / Math.sqrt(aa * bb)};
      C04.reverse = false;
      // loop: C16 con nota larga suena más que su muestra
      C16.reverse = false; C16.gate = true; C16.loop = true;
      const lp = await SPL.audio.renderPattern(P, mk({A: [], C: [{t: 0, d: 4, v: 127, k: note(C16)}], B01: []}), 1, 0.5);
      out.loop = {sample: C16.buf.duration, stats: stats(lp), dur: 4 * 60 / 75};
      C16.gate = true; C16.loop = false;
      const gt = await SPL.audio.renderPattern(P, mk({A: [], C: [{t: 0, d: 4, v: 127, k: note(C16)}], B01: []}), 1, 0.5);
      out.gateLong = {stats: stats(gt)};
      // cromático: una octava arriba dura la mitad (one-shot)
      // LOOP sin GATE (enganche): un toque arranca el bucle y el siguiente lo para
      C16.gate = false; C16.loop = true;
      const lt2 = await SPL.audio.renderPattern(P, mk({A: [], C: [{t: 0, d: 0.05, v: 127, k: note(C16)}, {t: 2, d: 0.05, v: 127, k: note(C16)}], B01: []}), 1, 0.5);
      const lt1 = await SPL.audio.renderPattern(P, mk({A: [], C: [{t: 0, d: 0.05, v: 127, k: note(C16)}], B01: []}), 1, 1.0);
      out.latch = {two: stats(lt2).last, one: stats(lt1).last, stopAt: 2 * 60 / 75, len1: lt1.duration};
      C16.gate = true; C16.loop = false;
      B01.gate = false; B01.loop = false; B01.reverse = false;
      const c0 = await SPL.audio.renderPattern(P, mk({A: [], C: [], B01: [{t: 0, d: 4, v: 127, k: 60}]}), 1, 0.5);
      const c12 = await SPL.audio.renderPattern(P, mk({A: [], C: [], B01: [{t: 0, d: 4, v: 127, k: 72}]}), 1, 0.5);
      out.chrom = {a: stats(c0), b: stats(c12), sample: B01.buf.duration};
      return out; }""")
    f = R["full"]
    check(f["nan"] == 0 and 0.05 < f["peak"] <= 1.0, "render del patrón sin NaN y con nivel razonable (pico %.2f)" % f["peak"])
    check(abs(f["first"] - R["firstNote"]) < 0.01, "primer sonido a %.3f s, primera nota a %.3f s" % (f["first"], R["firstNote"]))
    check(R["gate"]["late"] < R["gate"]["early"] * 0.01 and R["shot"]["late"] > R["shot"]["early"] * 0.01, "GATE corta con la nota; ONE SHOT suena entera (gate tarde=%.4g, one-shot tarde=%.4g)" % (R["gate"]["late"], R["shot"]["late"]))
    r = R["rev"]
    check(r["corr"] > 0.99 and r["corrSame"] < 0.9, "REVERSE: el render es la muestra al revés (correlación invertida %.3f, directa %.3f)" % (r["corr"], r["corrSame"]))
    check(R["loop"]["stats"]["last"] > R["loop"]["sample"] * 3 and R["loop"]["stats"]["last"] > R["loop"]["dur"] * 0.9, "LOOP sigue sonando mientras dura la nota (%.2f s, muestra %.2f s, nota %.2f s)" % (R["loop"]["stats"]["last"], R["loop"]["sample"], R["loop"]["dur"]))
    check(R["gateLong"]["stats"]["last"] <= R["loop"]["sample"] + 0.1, "sin loop (gate) la muestra termina en su duración (%.2f s)" % R["gateLong"]["stats"]["last"])
    la = R["latch"]
    check(abs(la["two"] - la["stopAt"]) < 0.06, "LOOP sin GATE: el segundo toque para el bucle (%.2f s, esperado %.2f s)" % (la["two"], la["stopAt"]))
    check(la["one"] > la["len1"] - 0.05, "LOOP sin GATE con un solo toque sigue sonando hasta el final (%.2f s de %.2f s)" % (la["one"], la["len1"]))
    ca, cb = R["chrom"]["a"], R["chrom"]["b"]
    check(0.4 < (cb["last"] / ca["last"]) < 0.6, "cromático +12 semitonos dura la mitad (%.2f s → %.2f s)" % (ca["last"], cb["last"]))

    print("== Interacción con el ratón ==")
    pg.evaluate("() => { SPL.audio.player.swing = 50; }")
    # patrón nuevo A03 vacío
    pg.click("#pat-grid .slot:nth-child(3)")
    pg.wait_for_timeout(200)
    check(pg.evaluate("() => SPL.state.pat.id") == "A03", "clic en un hueco libre crea y abre el patrón A03")
    pg.click("#track-tabs .ttab:nth-child(1)")
    pg.wait_for_timeout(150)

    def geom():
        return pg.evaluate("() => { const g = SPL.roll.geom(), r = g.canvas.getBoundingClientRect(); return {L: g.LABEL_W, R: g.RULER_H, rowH: g.rowH, ppb: g.ppb, x0: r.left, y0: r.top, n: g.n, vel: g.VEL_H, pad: g.PAD_Y}; }")

    def X(g, beat): return g["x0"] + g["L"] + beat * g["ppb"]
    def Y(g, row): return g["y0"] + g["R"] + row * g["rowH"] + g["rowH"] / 2

    g = geom()
    notes = lambda: pg.evaluate("() => (SPL.state.pat.clips['A']||[]).map(n => [Math.round(n.t * 1000) / 1000, Math.round(n.d * 1000) / 1000, n.v, n.k])")
    pg.mouse.click(X(g, 1.02), Y(g, 12))                       # crear en el pad 13 (fila 12), beat 1
    n = notes()
    check(len(n) == 1 and abs(n[0][0] - 1.0) < 1e-6 and abs(n[0][1] - 0.25) < 1e-6 and n[0][3] == 36, "clic crea nota en el pad 13 (nota 36) con la rejilla 1/16: %s" % n)
    g = geom()
    # alargar: arrastrar el borde derecho 1 negra
    xe = X(g, 1.25)
    pg.mouse.move(xe - 3, Y(g, 12)); pg.mouse.down(); pg.mouse.move(xe + g["ppb"] - 3, Y(g, 12), steps=6); pg.mouse.up()
    n = notes()
    check(abs(n[0][1] - 1.25) < 0.01, "arrastrar el borde derecho alarga la nota a 1.25 (%s)" % n[0][1])
    # mover: del beat 1 al 3 y de la fila 12 a la 13
    pg.mouse.move(X(g, 1.3), Y(g, 12)); pg.mouse.down(); pg.mouse.move(X(g, 3.3), Y(g, 13), steps=8); pg.mouse.up()
    n = notes()
    check(abs(n[0][0] - 3.0) < 0.01 and n[0][3] == 37, "arrastrar mueve la nota a beat 3 y al pad 14 (nota 37): %s" % n)
    # segunda nota + selección múltiple + Supr
    pg.mouse.click(X(g, 5.02), Y(g, 14))
    pg.keyboard.down("Shift"); pg.mouse.click(X(g, 3.1), Y(g, 13)); pg.keyboard.up("Shift")
    sel = pg.evaluate("() => SPL.state.sel.size")
    check(sel == 2, "Mayús+clic suma a la selección (%d)" % sel)
    pg.keyboard.press("Delete")
    check(len(notes()) == 0, "Supr borra las seleccionadas")
    pg.keyboard.press("Control+z")
    check(len(notes()) == 2, "Ctrl+Z recupera las 2 notas")
    # velocidad: arrastrar en el carril
    vy = g["y0"] + g["R"] + g["n"] * g["rowH"] + g["pad"]
    pg.mouse.click(X(g, 3.0) + 2, vy + (g["vel"] - 10) * 0.75)
    v = notes()
    check(any(x[2] < 60 for x in v), "clic en el carril de velocidad cambia la velocidad: %s" % [x[2] for x in v])
    # borrar con la herramienta
    pg.click("#tool-erase")
    pg.mouse.click(X(g, 3.05), Y(g, 13))
    check(len(notes()) == 1, "herramienta Borrar quita una nota")
    pg.click("#tool-draw")

    print("== Ajustes de transporte, pads y reproducción ==")
    pg.fill("#bpm", "100"); pg.press("#bpm", "Enter")
    check(pg.evaluate("() => SPL.state.pat.bpm") == 100, "el campo Tempo cambia el BPM del patrón")
    pg.select_option("#ts", "3/4")
    check(pg.evaluate("() => [SPL.state.pat.tsNum, SPL.state.pat.beats]") == [3, 6], "compás 3/4 con 2 compases = 6 negras")
    pg.fill("#bars", "4"); pg.press("#bars", "Enter")
    check(pg.evaluate("() => SPL.state.pat.beats") == 12, "4 compases de 3/4 = 12 negras")
    pg.click("#btn-double")
    check(pg.evaluate("() => SPL.state.pat.beats") == 24, "×2 duplica el largo")
    # modos del pad desde el inspector
    pg.click("#pad-tabs .tab:nth-child(3)")                       # banco C
    pg.wait_for_timeout(100)
    pg.dispatch_event("#pad-grid .pad:nth-child(1)", "pointerdown")
    pg.dispatch_event("body", "pointerup")
    pg.click("#pad-editor .seg button:nth-child(3)")           # LOOP
    pg.check("#pad-editor .ed-checks input >> nth=0")
    flags = pg.evaluate("() => [SPL.state.P.padById['C01'].loop, SPL.state.P.padById['C01'].reverse, SPL.modified]")
    check(flags == [True, True, True], "el editor enciende LOOP y REVERSE en C01 %s" % flags)
    # reproducir
    pg.click("#btn-play")
    pg.wait_for_timeout(900)
    playing = pg.evaluate("() => [SPL.audio.player.playing, SPL.audio.player.position(), SPL.audio.context().state]")
    check(playing[0] and playing[1] > 0.1, "reproduce y el cursor avanza (%s)" % playing)
    pg.screenshot(path="/tmp/shot_play.png")
    pg.keyboard.press("Space")
    check(not pg.evaluate("() => SPL.audio.player.playing"), "Espacio para la reproducción")
    pg.screenshot(path="/tmp/shot2.png")
    check(not errs, "sin errores de consola/página: %s" % errs[:3])
    br.close()
print("\nRESULTADO:", "TODO OK" if not fails else "%d FALLO(S): %s" % (len(fails), fails))
sys.exit(1 if fails else 0)
