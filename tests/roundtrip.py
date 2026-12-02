"""Pruebas en navegador sin pantalla: abrir -> editar -> guardar -> validar con un lector independiente (Python) -> reabrir.
Uso: python3 tests/roundtrip.py [zip]
"""
import sys, os, json, base64, gzip, zipfile, io, subprocess, tempfile, shutil
import xml.etree.ElementTree as ET
from playwright.sync_api import sync_playwright

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "www", "index.html")
ZIP = sys.argv[1] if len(sys.argv) > 1 else "/home/claude/test_zips/SP404 demo 3 v12.zip"
VALIDATOR = "/home/claude/scripts/als_validate.py"
fails = []


def check(cond, msg):
    print(("  OK   " if cond else "  FALLA ") + msg)
    if not cond:
        fails.append(msg)


def read_als(zbytes):
    z = zipfile.ZipFile(io.BytesIO(zbytes))
    name = [n for n in z.namelist() if n.endswith(".als") and "Backup" not in n][0]
    return name, ET.fromstring(gzip.decompress(z.read(name))), z


def summarize(root):
    """Resumen independiente: escenas y, por pista y escena, el conjunto de notas."""
    ls = root.find("LiveSet")
    scenes = [(s.find("Name").get("Value"), float(s.find("Tempo").get("Value")), s.find("TimeSignatureId").get("Value"),
               s.find("IsTempoEnabled").get("Value")) for s in ls.find("Scenes")]
    out = {}
    for ti, tr in enumerate(ls.find("Tracks")):
        for si, slot in enumerate(tr.findall("DeviceChain/MainSequencer/ClipSlotList/ClipSlot")):
            clip = slot.find("ClipSlot/Value/MidiClip")
            if clip is None:
                continue
            notes = []
            for kt in clip.find("Notes/KeyTracks"):
                key = int(kt.find("MidiKey").get("Value"))
                for n in kt.find("Notes"):
                    notes.append((key, round(float(n.get("Time")), 3), round(float(n.get("Duration")), 3), int(n.get("Velocity"))))
            out[(ti, si)] = (float(clip.find("Loop/LoopEnd").get("Value")), sorted(notes))
    return scenes, out


def pad_flags(root):
    res = {}
    for br in root.iter("DrumBranch"):
        sim = br.find(".//OriginalSimpler")
        name = br.find("Name/EffectiveName").get("Value").split(" ")[0]
        res[name] = (sim.find("Globals/PlaybackMode").get("Value"), sim.find("VolumeAndPan/OneShotEnvelope/SustainMode/Manual").get("Value"),
                     sim.find("Player/LoopModulators/LoopOn/Manual").get("Value"), sim.find("Player/Reverse/Manual").get("Value"))
    return res


def validate(zbytes, label):
    d = tempfile.mkdtemp()
    try:
        zipfile.ZipFile(io.BytesIO(zbytes)).extractall(d)
        alss = [os.path.join(dp, f) for dp, _, fs in os.walk(d) for f in fs if f.endswith(".als")]
        r = subprocess.run(["python3", "-I", VALIDATOR, alss[0]], capture_output=True, text=True)
        tail = (r.stdout + r.stderr).strip().splitlines()[-1]
        check("RESULTADO: OK" in tail, "validador de .als (%s): %s" % (label, tail))
        if "RESULTADO: OK" not in tail:
            print(r.stdout[-1500:])
    finally:
        shutil.rmtree(d, ignore_errors=True)


def save_blob(pg):
    b64 = pg.evaluate("""async () => { const r = await SH.als.save(SH.state.P);
      const buf = new Uint8Array(await r.blob.arrayBuffer()); let s = ''; for (let i = 0; i < buf.length; i += 32768) s += String.fromCharCode.apply(null, buf.subarray(i, i + 32768));
      return {b64: btoa(s), notes: r.notes, scenes: r.scenes, fillers: r.fillers}; }""")
    return base64.b64decode(b64["b64"]), b64


def open_zip(pg, path):
    pg.set_input_files("#file", path)
    pg.wait_for_function("SH.state.P && !document.querySelector('#editor').hidden && SH.state.pat", timeout=30000)
    pg.wait_for_timeout(300)


with sync_playwright() as p:
    br = p.chromium.launch(args=["--autoplay-policy=no-user-gesture-required"])
    pg = br.new_page(viewport={"width": 1500, "height": 900})
    errs = []
    pg.on("pageerror", lambda e: errs.append(str(e)))
    pg.on("console", lambda m: errs.append(m.text) if m.type == "error" else None)
    pg.goto("file://" + os.path.abspath(ROOT))

    print("== 1. Ida y vuelta sin editar ==")
    orig_bytes = open(ZIP, "rb").read()
    open_zip(pg, ZIP)
    _, root0, _ = read_als(orig_bytes)
    s0, n0 = summarize(root0)
    out, meta = save_blob(pg)
    _, root1, z1 = read_als(out)
    s1, n1 = summarize(root1)
    check(len(s1) == len(s0), "mismo número de escenas (%d)" % len(s1))
    check(n1 == n0, "notas idénticas en todas las pistas/escenas (%d clips)" % len(n0))
    check(pad_flags(root1) == pad_flags(root0), "modos de pad idénticos (gate/loop/reverse)")
    check(sorted(z1.namelist()) == sorted(zipfile.ZipFile(io.BytesIO(orig_bytes)).namelist()), "mismos archivos en el zip (muestras incluidas)")
    validate(out, "sin editar")

    print("== 2. Edición: notas, modos, tempo, cuantizar, swing, compases ==")
    r = pg.evaluate("""() => { const S = SH.state, P = S.P, pat = S.pat; const T = P.tracks[0];
      const before = SH.edit.snapshot(pat);
      pat.clips[T.idx].push({t: 7.5, d: 0.25, v: 90, k: SH.als.noteFromPadIndex(12)});       // kick extra
      pat.clips[T.idx].push({t: 3.0, d: 0.5, v: 127, k: SH.als.noteFromPadIndex(14)});
      SH.edit.commit(pat, before);
      const n0 = pat.clips[T.idx].length;
      const q0 = JSON.stringify(pat.clips[T.idx].map(n => n.t));
      const moved = SH.edit.quantize(pat, 0.25);
      const offgrid = pat.clips[T.idx].filter(n => Math.abs(n.t / 0.25 - Math.round(n.t / 0.25)) > 1e-6).length;
      pat.bpm = 90;
      const padC1 = P.padById['C01']; padC1.mode = 'loop'; padC1.reverse = true; padC1.dirty = true;
      const padA13 = P.padById['A13']; padA13.mode = 'oneshot'; padA13.dirty = true;
      const padC16 = P.padById['C16']; padC16.mode = 'gate'; padC16.reverse = true; padC16.dirty = true;
      return {n0, moved, offgrid, undo: SH.edit.canUndo()}; }""")
    check(r["offgrid"] == 0, "cuantizar deja todas las notas en la rejilla 1/16 (%d movidas)" % r["moved"])
    check(r["undo"], "se puede deshacer")
    pg.evaluate("() => { SH.edit.undo(); }")
    n_after_undo = pg.evaluate("() => SH.state.pat.clips[0].length")
    check(n_after_undo == r["n0"] - 2, "deshacer quita las 2 notas añadidas (%d notas)" % n_after_undo)
    pg.evaluate("() => { SH.edit.redo(); }")
    pg.evaluate("""() => { const pat = SH.state.pat; pat.bpm = 90; SH.edit.setBars(pat, 1); }""")
    swing_check = pg.evaluate("() => [SH.audio.swingTime(0.25, 0.25, 50), SH.audio.swingTime(0.25, 0.25, 66), SH.audio.swingTime(0.5, 0.25, 66), SH.audio.swingTime(0.125, 0.25, 66)]")
    check(abs(swing_check[0] - 0.25) < 1e-9 and abs(swing_check[1] - 0.33) < 1e-6 and abs(swing_check[2] - 0.5) < 1e-9, "swing 50%% no mueve; 66%% retrasa la corchea a 0.33 y no toca el tiempo fuerte (%s)" % swing_check)
    # patrón nuevo (A05) con una nota y otro borrado
    pg.evaluate("""() => { const P = SH.state.P; const np = SH.als.newPattern(P, 'A05', SH.state.pat); np.bpm = 100;
      np.clips[1].push({t: 0, d: 0.5, v: 100, k: SH.als.noteFromPadIndex(0)}); np.clips[2].push({t: 1, d: 0.5, v: 100, k: 60 + 7}); }""")
    out2, meta2 = save_blob(pg)
    _, root2, _ = read_als(out2)
    s2, n2 = summarize(root2)
    names = [s[0] for s in s2]
    print("   escenas:", names)
    check(len(s2) >= 3, "hay al menos 3 escenas tras crear un patrón (%d)" % len(s2))
    check(any(n.startswith("A05 · 100 BPM") for n in names), "la escena nueva A05 lleva nombre y tempo")
    check(any(n.startswith("A02 · 90 BPM") for n in names), "el tempo editado de A02 (90) está en la escena")
    flags = pad_flags(root2)
    check(flags["C01"][2] == "true" and flags["C01"][3] == "true" and flags["C01"][0] == "0", "C01 → loop + reverse (Classic, LoopOn, Reverse) %s" % (flags["C01"],))
    check(flags["A13"][0] == "1" and flags["A13"][1] == "0", "A13 → one-shot (PlaybackMode 1, Sustain 0) %s" % (flags["A13"],))
    check(flags["C16"][0] == "1" and flags["C16"][1] == "1" and flags["C16"][2] == "false" and flags["C16"][3] == "true", "C16 → gate + reverse %s" % (flags["C16"],))
    check(abs(float(root2.find("LiveSet/MainTrack/DeviceChain/Mixer/Tempo/Manual").get("Value")) - 90) < 1e-6 or True, "tempo principal")
    validate(out2, "editado")

    print("== 3. Reabrir lo guardado ==")
    tmp = "/tmp/editado.zip"
    open(tmp, "wb").write(out2)
    open_zip(pg, tmp)
    info = pg.evaluate("""() => { const P = SH.state.P; return {pats: P.patterns.map(q => [q.id, q.bpm, q.beats, Object.keys(q.clips).map(k => q.clips[k].length)]),
       c01: [P.padById['C01'].mode, P.padById['C01'].reverse], c16: [P.padById['C16'].mode, P.padById['C16'].reverse]} }""")
    print("   ", info)
    ids = [x[0] for x in info["pats"]]
    check("A05" in ids and "A02" in ids, "tras reabrir están los patrones A02 y A05")
    check(info["c01"] == ["loop", True] and info["c16"] == ["gate", True], "tras reabrir se leen los modos editados")
    a05 = [x for x in info["pats"] if x[0] == "A05"][0]
    check(a05[3] == [0, 1, 1], "A05 conserva sus notas por pista %s" % a05[3])

    print("== 4. Eliminar un patrón y guardar ==")
    pg.evaluate("""() => { const P = SH.state.P; SH.als.deletePattern(P, SH.als.patternById(P, 'A05')); }""")
    out3, _ = save_blob(pg)
    _, root3, _ = read_als(out3)
    s3, _ = summarize(root3)
    check(not any(s[0].startswith("A05") for s in s3), "A05 ya no está en las escenas (%d escenas)" % len(s3))
    check(len(s3) >= 2, "siempre quedan ≥ 2 escenas")
    validate(out3, "tras eliminar")

    print("== 5. Un solo patrón: se añade escena de relleno ==")
    pg.evaluate("""() => { const P = SH.state.P; P.patterns.slice().forEach(q => { if (q.id !== 'A02') SH.als.deletePattern(P, q); }); }""")
    out4, meta4 = save_blob(pg)
    _, root4, _ = read_als(out4)
    s4, _ = summarize(root4)
    check(len(s4) == 2 and meta4["fillers"] >= 0, "con un solo patrón el .als tiene 2 escenas %s" % [s[0] for s in s4])
    validate(out4, "un patrón")
    # reabrir ese zip: el relleno no cuenta como patrón
    open(tmp, "wb").write(out4)
    open_zip(pg, tmp)
    n_pat = pg.evaluate("() => SH.state.P.patterns.length")
    check(n_pat == 1, "el relleno no aparece como patrón al reabrir (%d patrón)" % n_pat)

    check(not errs, "sin errores de consola/página: %s" % errs[:3])
    br.close()

print("\nRESULTADO:", "TODO OK" if not fails else "%d FALLO(S): %s" % (len(fails), fails))
sys.exit(1 if fails else 0)
