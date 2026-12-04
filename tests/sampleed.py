"""Editor de muestra (como en la SP): marcadores S/E/L con el ratón, recortar, normalizar, deshacer, mover/intercambiar
(con sus notas), cromático, borrar; y que los ajustes del pad (inicio/fin, nivel, panorama, tono, grupo de silencio)
suenan en el render y viajan a Ableton Live 12 (exportar → importar)."""
import os, sys, io, gzip, zipfile, subprocess, tempfile
import xml.etree.ElementTree as ET
from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.environ.get("SH_INDEX") or os.path.abspath(os.path.join(HERE, "..", "index.html"))
ZIP = "/tmp/PROJECT_demo_sh.zip"
VALID = "/home/claude/scripts/als_validate.py"
fails = []


def check(c, m):
    print(("  OK   " if c else "  FALLA ") + m)
    if not c:
        fails.append(m)


with sync_playwright() as p:
    br = p.chromium.launch(args=["--autoplay-policy=no-user-gesture-required"])
    ctx = br.new_context(viewport={"width": 1500, "height": 950}, accept_downloads=True)
    pg = ctx.new_page(); errs = []
    pg.on("pageerror", lambda e: errs.append(str(e)))
    pg.on("console", lambda m: errs.append(m.text) if m.type == "error" else None)
    pg.on("dialog", lambda d: d.accept())
    pg.goto("file://" + ROOT)
    pg.set_input_files("#file", ZIP)
    pg.wait_for_function("SPL.state.P && SPL.state.pat && !document.querySelector('#editor').hidden", timeout=60000)

    print("== Marcadores con el ratón ==")
    pg.evaluate("SPL.ui.selectPad('C02')")
    pg.wait_for_selector("#pad-editor .wave canvas")
    pg.wait_for_function("SPL.state.P.padById['C02'].buf", timeout=10000)
    pg.wait_for_timeout(300)
    box = pg.eval_on_selector("#pad-editor .wave canvas", "c => { const r = c.getBoundingClientRect(); return {x: r.left, y: r.top, w: r.width, h: r.height}; }")
    fr = pg.evaluate("SPL.state.P.padById['C02'].frames")
    # arrastrar S del principio al 25 % y E del final al 75 %
    pg.mouse.move(box["x"] + 2, box["y"] + box["h"] / 2); pg.mouse.down(); pg.mouse.move(box["x"] + box["w"] * 0.25, box["y"] + box["h"] / 2, steps=5); pg.mouse.up()
    pg.mouse.move(box["x"] + box["w"] - 2, box["y"] + box["h"] / 2); pg.mouse.down(); pg.mouse.move(box["x"] + box["w"] * 0.75, box["y"] + box["h"] / 2, steps=5); pg.mouse.up()
    se = pg.evaluate("(() => { const p = SPL.state.P.padById['C02']; return [p.start, p.end]; })()")
    check(abs(se[0] - fr * 0.25) < fr * 0.02 and abs(se[1] - fr * 0.75) < fr * 0.02, "S y E arrastrados al 25 %% y 75 %% (%s de %d)" % (se, fr))
    check(pg.evaluate("SPL.modified"), "editar marcadores marca el proyecto como modificado")

    print("== Recortar, normalizar, deshacer ==")
    pg.click("#pad-editor button:has-text('Recortar')")
    pg.wait_for_function("SPL.state.P.padById['C02'].buf && SPL.state.P.padById['C02'].start === 0", timeout=10000)
    t = pg.evaluate("(() => { const p = SPL.state.P.padById['C02']; return [p.frames, p.start, p.end, p.buf.length]; })()")
    check(t[0] == se[1] - se[0] and t[1] == 0 and t[2] == t[0] and t[3] == t[0], "RECORTAR deja solo S–E (%s)" % t)
    pk0 = pg.evaluate("(() => { const d = SPL.state.P.padById['C02'].buf.getChannelData(0); let m = 0; for (const x of d) m = Math.max(m, Math.abs(x)); return m; })()")
    pg.click("#pad-editor button:has-text('Normalizar')")
    pg.wait_for_function("SPL.state.P.padById['C02'].buf", timeout=10000); pg.wait_for_timeout(200)
    pk1 = pg.evaluate("(() => { const p = SPL.state.P.padById['C02'], b = p.buf; let m = 0; for (let c = 0; c < b.numberOfChannels; c++) for (const x of b.getChannelData(c)) m = Math.max(m, Math.abs(x)); return m; })()")
    check(pk1 > 0.98 and pk1 >= pk0, "NORMALIZAR lleva el pico a ~0 dBFS (%.3f → %.3f)" % (pk0, pk1))
    pg.click("#pad-editor button:has-text('Deshacer')"); pg.wait_for_timeout(300)
    pg.click("#pad-editor button:has-text('Deshacer')"); pg.wait_for_function("SPL.state.P.padById['C02'].buf", timeout=10000)
    back = pg.evaluate("(() => { const p = SPL.state.P.padById['C02']; return [p.frames, p.start, p.end]; })()")
    check(back == [fr, se[0], se[1]], "DESHACER dos veces vuelve a la muestra original con sus marcadores %s" % back)

    print("== Ajustes del pad en el sonido ==")
    R = pg.evaluate("""async () => {
      const P = SPL.state.P, pad = P.padById['C04'], k = SPL.model.padNote(pad.index), mk = n => ({ id: 'ZZ1', bpm: 60, tsNum: 4, tsDen: 4, beats: 8, clips: { C: n } });
      const one = [{ t: 0, d: 4, v: 127, k }], rms = (ab, ch) => { const d = ab.getChannelData(ch); let e = 0; for (const x of d) e += x * x; return Math.sqrt(e / d.length); };
      const len = ab => { const d = ab.getChannelData(0); let last = 0; for (let i = 0; i < d.length; i++) if (Math.abs(d[i]) > 0.003) last = i; return last / ab.sampleRate; };
      Object.assign(pad, { gate: false, loop: false, reverse: false, level: 127, pan: 0, pitch: 0, fine: 0, start: 0, end: pad.frames });
      const base = await SPL.audio.renderPattern(P, mk(one), 1, 0.5, true);
      pad.level = 64; const half = await SPL.audio.renderPattern(P, mk(one), 1, 0.5, true); pad.level = 127;
      pad.pan = -50; const left = await SPL.audio.renderPattern(P, mk(one), 1, 0.5, true); pad.pan = 0;
      pad.pitch = 12; const oct = await SPL.audio.renderPattern(P, mk(one), 1, 0.5, true); pad.pitch = 0;
      pad.end = Math.floor(pad.frames / 2); const cut = await SPL.audio.renderPattern(P, mk(one), 1, 0.5, true); pad.end = pad.frames;
      // grupo de silencio: C05 corta a C04 si están en el mismo grupo
      const p5 = P.padById['C05'], k5 = SPL.model.padNote(p5.index), two = [{ t: 0, d: 4, v: 127, k }, { t: 0.05, d: 4, v: 1, k: k5 }];
      Object.assign(p5, { gate: false, loop: false, level: 1 });
      const free = await SPL.audio.renderPattern(P, mk(two), 1, 0.5, true);
      pad.mute = 3; p5.mute = 3; const choked = await SPL.audio.renderPattern(P, mk(two), 1, 0.5, true); pad.mute = 0; p5.mute = 0; p5.level = 127;
      return { sec: pad.frames / pad.sr, base: [rms(base, 0), rms(base, 1), len(base)], half: rms(half, 0), left: [rms(left, 0), rms(left, 1)], oct: len(oct), cut: len(cut), free: len(free), choked: len(choked) };
    }""")
    print("    ", {k: (round(v, 3) if isinstance(v, float) else [round(x, 3) for x in v]) for k, v in R.items()})
    check(abs(R["half"] / R["base"][0] - 64 / 127) < 0.03, "LEVEL 64 = mitad de amplitud (%.3f)" % (R["half"] / R["base"][0]))
    check(R["left"][1] < R["left"][0] * 0.05, "PAN L50: el canal derecho queda en silencio")
    check(abs(R["oct"] / R["base"][2] - 0.5) < 0.05, "PITCH +12 dura la mitad (%.2f → %.2f s)" % (R["base"][2], R["oct"]))
    check(abs(R["cut"] / R["base"][2] - 0.5) < 0.05, "END a la mitad: suena la mitad (%.2f s)" % R["cut"])
    check(R["choked"] < 0.15 and R["free"] > R["base"][2] * 0.9, "MUTE GROUP: el segundo pad corta al primero (%.2f s frente a %.2f s)" % (R["choked"], R["free"]))

    print("== Mover / intercambiar, cromático, borrar ==")
    before = pg.evaluate("""(() => { const P = SPL.state.P, n13 = SPL.model.padNote(12); return P.patterns.reduce((a, p) => a + (p.clips.A || []).filter(n => n.k === n13).length, 0); })()""")
    pg.evaluate("SPL.ui.selectPad('A13')")
    pg.click("#pad-editor button:has-text('Copiar / mover')")
    pg.click("#modal-body .cm-mode button:has-text('Mover')")
    pg.select_option("#modal-body select.cm-dest", "A16")
    pg.click("#modal-foot button:has-text('Mover')")
    after = pg.evaluate("""(() => { const P = SPL.state.P, n13 = SPL.model.padNote(12), n16 = SPL.model.padNote(15);
      return [P.padById['A13'] ? 'A13' : null, P.padById['A16'] && P.padById['A16'].name, P.patterns.reduce((a, p) => a + (p.clips.A || []).filter(n => n.k === n13).length, 0), P.patterns.reduce((a, p) => a + (p.clips.A || []).filter(n => n.k === n16).length, 0)]; })()""")
    check(after == [None, "Kik Bow1", 0, before], "mover A13 → A16 lleva la muestra y sus %d notas %s" % (before, after))
    pg.evaluate("SPL.ui.selectPad('A16')")
    pg.click("#pad-editor button:has-text('Copiar / mover')")
    pg.click("#modal-body .cm-mode button:has-text('Mover')")
    pg.select_option("#modal-body select.cm-dest", "A14")
    pg.click("#modal-foot button:has-text('Mover')")
    sw = pg.evaluate("(() => { const P = SPL.state.P; return [P.padById['A14'].name, P.padById['A16'].name]; })()")
    check(sw == ["Kik Bow1", "60_Hat_01"], "intercambiar A16 ⇄ A14 %s" % sw)
    pg.evaluate("SPL.ui.selectPad('A15')")
    pg.check("#pad-editor .ed-checks label:has-text(\"Tocar cromático\") input")
    ch = pg.evaluate("(() => { const P = SPL.state.P; return [P.padById['A15'].chromatic, P.tracks.map(t => t.idx), P.patterns.reduce((a, p) => a + (p.clips.A15 || []).length, 0), SPL.state.trackIdx]; })()")
    check(ch[0] and "A15" in ch[1] and ch[2] > 0 and ch[3] == "A15", "«Tocar cromático» pasa A15 y sus notas a su propia pista %s" % ch[:4])
    pg.uncheck("#pad-editor .ed-checks label:has-text(\"Tocar cromático\") input")
    check(pg.evaluate("!SPL.state.P.padById['A15'].chromatic && !SPL.state.P.tracks.some(t => t.idx === 'A15')"), "y vuelve a su banco al quitarlo")
    pg.evaluate("SPL.ui.selectPad('C16')")
    pg.click("#pad-editor button:has-text('Borrar')")
    check(pg.evaluate("!SPL.state.P.padById['C16']"), "BORRAR vacía el pad")

    print("== Los ajustes viajan a Live 12 y vuelven ==")
    pg.evaluate("""() => { const P = SPL.state.P, a = P.padById['C03'], b = P.padById['B01'];
      Object.assign(a, { level: 90, pan: -20, pitch: 5, fine: 30, mute: 2, gate: true, loop: true, start: 1000, end: a.frames - 500, loopTop: 4000, reverse: true });
      Object.assign(b, { level: 110, pan: 25, pitch: -2, fine: -40 }); }""")
    out = pg.evaluate("""async () => { const r = await SPL.live.exportZip(SPL.state.P); const b = new Uint8Array(await r.blob.arrayBuffer());
      let s = ''; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000)); return btoa(s); }""")
    import base64
    data = base64.b64decode(out)
    tmp = tempfile.mkdtemp(); zipfile.ZipFile(io.BytesIO(data)).extractall(tmp)
    als = [os.path.join(dp, f) for dp, _, fs in os.walk(tmp) for f in fs if f.endswith(".als")][0]
    rr = subprocess.run(["python3", "-I", VALID, als], capture_output=True, text=True)
    check(rr.returncode == 0 and "FALLO" not in rr.stdout, "el .als con los ajustes pasa el validador")
    root = ET.fromstring(gzip.open(als).read())
    br3 = [b for b in root.iter("DrumBranch") if b.find("Name/EffectiveName").get("Value").startswith("C03")][0]
    sim = br3.find(".//OriginalSimpler")
    v = lambda e, path: e.find(path).get("Value")
    got = [v(sim, "VolumeAndPan/Volume/Manual"), v(sim, "VolumeAndPan/Panorama/Manual"), v(sim, "Pitch/TransposeKey/Manual"), v(sim, "Pitch/TransposeFine/Manual"),
           v(br3, "BranchInfo/ChokeGroup"), v(sim, "Player/Reverse/Manual"), v(sim, "Player/LoopModulators/LoopOn/Manual"), v(br3, ".//MultiSamplePart/SampleStart"), v(br3, ".//MultiSamplePart/SustainLoop/Start")]
    print("    C03 en Live:", got)
    check(abs(float(got[0]) - (-12 + 20 * __import__("math").log10(90 / 127))) < 0.01 and float(got[1]) == -0.4 and got[2] == "5" and got[3] == "30" and got[4] == "2" and got[5] == "true" and got[6] == "true" and got[7] == "1000" and got[8] == "4000",
          "C03: volumen, panorama, tono, fino, choke, reverse, loop, inicio y punto de bucle en el Simpler")
    open("/tmp/vuelta.zip", "wb").write(data)
    pg2 = ctx.new_page(); pg2.goto("file://" + ROOT)
    pg2.set_input_files("#file", "/tmp/vuelta.zip")
    pg2.wait_for_function("SPL.state.P && SPL.state.pat && !document.querySelector('#editor').hidden", timeout=60000)
    a2 = pg2.evaluate("(() => { const a = SPL.state.P.padById['C03'], b = SPL.state.P.padById['B01']; return [a.level, a.pan, a.pitch, a.fine, a.mute, a.gate && a.loop, a.start, a.loopTop, a.reverse, b.level, b.pan, b.pitch, b.fine, b.chromatic]; })()")
    check(a2 == [90, -20, 5, 30, 2, True, 1000, 4000, True, 110, 25, -2, -40, True], "al volver a abrir el zip de Live, los ajustes son los mismos %s" % a2)
    n1 = pg.evaluate("SPL.edit.countNotes ? SPL.state.P.patterns.map(p => SPL.edit.countNotes(p)) : []")
    n2 = pg2.evaluate("SPL.state.P.patterns.map(p => SPL.edit.countNotes(p))")
    check(n1 == n2, "mismas notas por patrón tras la ida y vuelta %s" % n2)
    pg.screenshot(path="/tmp/v2_editor.png")
    check(not errs, "sin errores de consola/página: %s" % errs[:3])
    br.close()
print("\nRESULTADO:", "TODO OK" if not fails else "%d FALLO(S): %s" % (len(fails), fails))
sys.exit(1 if fails else 0)
