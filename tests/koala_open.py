"""26.12.56 · Proyectos de Koala Sampler (.koala) en SP Live Head y MPC-Head, y su conversión a proyectos de la SP-404MK2 y
de la MPC Sample con bancos y secuencias (petición del usuario, con su «SAMPLED HEAD IS BACK-1», Koala 2.0.33 Android).
- El del usuario (/tmp/koala/p.koala): 20 pads (A01–A16, B01–B04), 3 secuencias (2, 4 y 2 compases) a 80 BPM, colores, grupos.
- Uno de prueba (zip con el .koala dentro, y la carpeta descomprimida): nivel, pan, tono, REVERSE, LOOP con punto, NOTE ON,
  tono por nota (cromático), 3/4, notas con probabilidad y de pads vacíos.
- Conversión: a proyecto de la SP-404MK2 (SP Live Head) y de la MPC Sample (MPC-Head), que se vuelven a abrir con las mismas
  notas, tempo y pads."""
import gzip, re, os, io, json, base64, zipfile, tempfile, shutil, struct, math
from playwright.sync_api import sync_playwright
HERE = os.path.dirname(os.path.abspath(__file__))
SP = os.path.abspath(os.path.join(HERE, "..", "index.html"))
MPC = os.path.abspath(os.path.join(HERE, "..", "..", "mpc-head", "index.html"))
REAL = "/tmp/koala/p.koala"
OUT = "/tmp/koala_test"; shutil.rmtree(OUT, ignore_errors=True); os.makedirs(OUT)
fails = []
def check(c, m): print(("  OK   " if c else "  FALLA ") + m); (None if c else fails.append(m))

# ---- proyecto de prueba ----
def wav(frames, freq):
    data = b''.join(struct.pack('<h', int(9000 * math.sin(2 * math.pi * freq * i / 48000))) for i in range(frames))
    return b'RIFF' + struct.pack('<I', 36 + len(data)) + b'WAVEfmt ' + struct.pack('<IHHIIHH', 16, 1, 1, 48000, 96000, 2, 16) + b'data' + struct.pack('<I', len(data)) + data
def kpad(n, sid, frames, **kw):
    p = {"attack": 0.0, "bus": -1, "chokeGroup": 0, "end": frames - 1, "hasLoopPoint": "false", "label": "s%d.wav" % sid, "loopPoint": -1, "looping": "false",
         "muted": False, "oneshot": "true", "pad": str(n), "pan": 0.5, "pingpong": "false", "pitch": 0.0, "release": 0.0, "reverse": "false", "sampleId": sid,
         "start": 0, "stretching": False, "type": "sample", "vol": 1.0}
    p.update(kw); return p
def note(num, off, length=1024, vel=100.0, pitch=0.0, chance=1.0):
    return {"chance": chance, "length": length, "num": num, "pan": -1.0078740119934082, "pitch": pitch, "start": 0.0, "subPad": -1, "timeOffset": off, "vel": vel}
pads = [kpad(0, 1, 4800, vol=0.5, pan=0.0, chokeGroup=2, color="#47D604"), kpad(1, 2, 9600, pitch=-3.0, reverse="true"),
        kpad(2, 3, 9600, looping="true", hasLoopPoint="true", loopPoint=2400, oneshot="false"), kpad(17, 4, 4800, label="bajo.wav")]
seqs = [{"lastViewedPath": "", "noteSequence": {"pattern": {"notes": None, "numBars": 1}}, "parameterSequences": None} for _ in range(32)]
seqs[0]["noteSequence"]["pattern"] = {"numBars": 1, "notes": [note(0, 0), note(0, 4096), note(1, 8192, vel=64.0), note(2, 0, 4096 * 2), note(5, 0), note(0, 12288, chance=0.5)]}
seqs[17]["noteSequence"]["pattern"] = {"numBars": 2, "notes": [note(17, 0, pitch=0.0), note(17, 4096, pitch=5.0), note(17, 8192, pitch=-7.0), note(0, 3 * 4096)]}
sampler = {"pads": pads, "samples": [{"id": i, "metadata": {}} for i in range(1, 5)]}
seq = {"autoPlay": "off", "beatsPerBar": 3, "bpm": 96.5, "currSequenceId": 0, "quantizeDivision": 16, "quantizing": False, "seqSnap": "None", "sequences": seqs, "swing": 0.0}
song = {"name": "Prueba Koala", "version": "2.0.33 (2)", "platform": "Android"}
kb = io.BytesIO()
with zipfile.ZipFile(kb, "w") as z:
    z.writestr("song.json", json.dumps(song)); z.writestr("sequence.json", json.dumps(seq)); z.writestr("sampler/sampler.json", json.dumps(sampler))
    for i, fr, f in ((1, 4800, 60), (2, 9600, 220), (3, 9600, 330), (4, 4800, 110)): z.writestr("sampler/%d.wav" % i, wav(fr, f))
open(OUT + "/prueba.koala", "wb").write(kb.getvalue())
with zipfile.ZipFile(OUT + "/dentro.zip", "w") as z: z.writestr("Mis cosas/prueba.koala", kb.getvalue())
zipfile.ZipFile(io.BytesIO(kb.getvalue())).extractall(OUT + "/Prueba Koala")

SUM = """(() => { const P = SPL.state.P; return { name: P.name, origin: P.origin, pads: Object.fromEntries(P.pads.map(p => [p.id, { frames: p.frames, start: p.start, end: p.end, level: p.level,
  pan: p.pan, pitch: p.pitch, mute: p.mute, gate: p.gate, loop: p.loop, loopTop: p.loopTop, reverse: p.reverse, chromatic: !!p.chromatic, color: p.color, stretch: p.stretch ? p.stretch.beats : 0, sr: p.sr }])),
  pats: Object.fromEntries(P.patterns.map(q => [q.id, { bpm: q.bpm, ts: q.tsNum + '/' + q.tsDen, beats: q.beats, clips: q.clips }])), warnings: P.warnings }; })()"""
def blob(pg, expr):
    b64 = pg.evaluate("""async () => { const r = await (%s); const b = r.blob || r; const a = new Uint8Array(await b.arrayBuffer());
      let s = ''; for (let i = 0; i < a.length; i += 0x8000) s += String.fromCharCode.apply(null, a.subarray(i, i + 0x8000)); return btoa(s); }""" % expr)
    return base64.b64decode(b64)
errs = []
def openp(ctx, url, f, sel="#file"):
    pg = ctx.new_page(); pg.on("pageerror", lambda e: errs.append(str(e))); pg.on("dialog", lambda d: d.accept()); pg.goto("file://" + url)
    if sel == "#folder": pg.evaluate("() => { const i = document.getElementById('folder'); if (i) i.removeAttribute('webkitdirectory'); }")
    pg.set_input_files(sel, f); pg.wait_for_function("SPL.state.P && SPL.state.pat", timeout=120000); return pg, pg.evaluate(SUM)
def fl(i):
    n = int(i[1:]) - 1; return i[0] + "%02d" % ((3 - n // 4) * 4 + n % 4 + 1)
def notes(S, pid): return sum(len(v) for v in S["pats"][pid]["clips"].values())

with sync_playwright() as pw:
    br = pw.chromium.launch(args=["--autoplay-policy=no-user-gesture-required"])
    ctx = br.new_context(viewport={"width": 1400, "height": 900}, accept_downloads=True)

    print("== «SAMPLED HEAD IS BACK-1» del usuario ==")
    sp, S = openp(ctx, SP, REAL)
    check(S["name"] == "SAMPLED HEAD IS BACK-1" and S["origin"] == "Koala", "nombre del proyecto de Koala: %s" % S["name"])
    ids = sorted(S["pads"])
    check(len(ids) == 20 and ids[0] == "A01" and ids[-1] == "B04", "20 pads: A01–A16 y B01–B04")
    p = S["pads"]
    check(p["A01"]["frames"] == 2153364 and p["A01"]["gate"] and not p["B01"]["gate"], "A01 (la canción entera, 45 s) en NOTE ON/GATE; los demás ONE SHOT")
    check(p["A02"]["mute"] == 3 and p["A09"]["mute"] == 2 and p["A12"]["mute"] == 1 and p["B01"]["mute"] == 0, "grupos de corte 3, 2, 1 y ninguno")
    check(p["A14"]["end"] == 147287 and p["B01"]["level"] == 127, "fin = último fotograma + 1; volumen 1,0 = 0 dB (127 en la SP)")
    check(p["A12"]["color"] == 0x5874FF or any(v["color"] for v in p.values()), "colores de Koala en los pads")
    pa = S["pats"]
    check(sorted(pa) == ["A01", "A02", "A03"] and pa["A01"]["bpm"] == 80 and pa["A01"]["beats"] == 8 and pa["A02"]["beats"] == 16, "3 secuencias: 2, 4 y 2 compases a 80 BPM")
    check((notes(S, "A01"), notes(S, "A02"), notes(S, "A03")) == (29, 56, 14), "todas las notas: 29, 56 y 14")
    hats = sorted(n["t"] for n in pa["A01"]["clips"]["B"] if n["k"] == sp.evaluate("SPL.model.padNote(3)"))
    check(hats[:3] == [0.5, 1.0, 1.5], "charles cada corchea (4096 pulsos de Koala por negra): %s" % hats[:3])
    check(any("Stretch" in w for w in S["warnings"]), "avisa de los pads con Stretch")
    check((p["A09"]["stretch"], p["A10"]["stretch"], p["A11"]["stretch"], p["A01"]["stretch"]) == (8, 16, 8, 0), "STRETCH de Koala: A09 8, A10 16, A11 8 negras; los demás sin")
    r = sp.evaluate("""async () => { const P = SPL.state.P, pad = P.padById.A10; await SPL.audio.preparePad(P, pad); const v = SPL.stretch.voicePad(pad, 80);
       const v2 = SPL.stretch.voicePad(pad, 120); return { a: v.buf.length, b: v2.buf.length, sr: v.buf.sampleRate, pitch: v.pitch }; }""")
    check(r["a"] == round(16 * 60 / 80 * r["sr"]) and r["b"] == round(16 * 60 / 120 * r["sr"]), "al tocar se estira al tempo: 16 negras = 12 s a 80 BPM, 8 s a 120 (%s)" % r)
    sp.click("#pad-grid .pad:nth-child(10)") if sp.locator("#pad-grid .pad").count() >= 10 else None
    lv = blob(sp, "SPL.live.exportZip(SPL.state.P, {})")
    zl = zipfile.ZipFile(io.BytesIO(lv)); x = gzip.decompress(zl.read([n for n in zl.namelist() if n.endswith(".als")][0])).decode()
    open(OUT + "/koala_live.zip", "wb").write(lv); zl.extractall(OUT + "/koala_live"); al = os.path.join(OUT, "koala_live", [n for n in zl.namelist() if n.endswith(".als")][0])
    import subprocess; rr = subprocess.run(["python3", "/home/claude/scripts/als_validate.py", al], capture_output=True, text=True)
    check(rr.returncode == 0 and "FALLO" not in rr.stdout, "el .als con Warp pasa el validador %s" % rr.stdout[-80:])
    mk = [m for m in re.findall(r'<WarpMarker Id="1" SecTime="([^"]+)" BeatTime="([^"]+)"', x) if m[0] != "0.015625"]
    check(sorted(m[1] for m in mk) == ["16", "8", "8"], "a Ableton: Simpler con Warp y sus marcadores (8, 16 y 8 negras): %s" % mk)
    lb = sp.evaluate("""async (b) => { const u = Uint8Array.from(atob(b), c => c.charCodeAt(0)); const P = await SPL.live.importZip(u.buffer, 'x.zip');
       return P.pads.filter(p => p.stretch).map(p => p.id + ':' + p.stretch.beats).sort(); }""", base64.b64encode(lv).decode())
    check(lb == ["A09:8", "A10:16", "A11:8"], "y vuelve de Ableton con su STRETCH: %s" % lb)

    print("== → proyecto de la SP-404MK2 ==")
    raw = blob(sp, "SPL.spfile.exportZip(SPL.state.P)"); open(OUT + "/koala_sp.zip", "wb").write(raw)
    nn = zipfile.ZipFile(io.BytesIO(raw)).namelist()
    check(len([n for n in nn if n.endswith(".SMP")]) == 20 and len([n for n in nn if "/PTN/" in n and n.endswith(".BIN")]) == 3, "20 muestras .SMP y 3 patrones")
    sp2, S2 = openp(ctx, SP, OUT + "/koala_sp.zip")
    check(sorted(S2["pads"]) == ids and (notes(S2, "A01"), notes(S2, "A02"), notes(S2, "A03")) == (29, 56, 14) and S2["pats"]["A02"]["bpm"] == 80 and S2["pats"]["A02"]["beats"] == 16,
          "SP Live Head lo vuelve a abrir: mismos pads, notas, tempo y largo")
    check(S2["pads"]["A01"]["gate"] and S2["pads"]["A02"]["mute"] == 3, "GATE y grupos en la SP")
    q2 = S2["pads"]
    check(abs(q2["A10"]["frames"] - 12 * q2["A10"]["sr"]) <= 2 and abs(q2["A09"]["frames"] - 6 * q2["A09"]["sr"]) <= 2 and q2["A10"]["stretch"] == 0,
          "a la SP, consolidado: A10 dura 12 s y A09 6 s (16 y 8 negras a 80 BPM) — %s y %s fotogramas" % (q2["A10"]["frames"], q2["A09"]["frames"]))
    check(S["pads"]["A10"]["stretch"] == 16, "el proyecto abierto conserva su STRETCH (la consolidación es solo en la copia)")

    print("== → proyecto de la MPC Sample (MPC-Head) ==")
    mp, M1 = openp(ctx, MPC, REAL)
    check(M1["pads"]["B13"]["level"] == 100 and (notes(M1, "A01"), notes(M1, "A02")) == (29, 56), "MPC-Head: nivel 100 (0 dB) y las mismas notas")
    check(sorted(M1["pads"]) == sorted(fl(i) for i in ids) and all(M1["pads"][fl(k)]["frames"] == v["frames"] and M1["pads"][fl(k)]["color"] == v["color"] for k, v in p.items()),
          "MPC-Head: cada pad en el mismo sitio que en Koala (pad 1 de Koala = A13 de la MPC, arriba a la izquierda)")
    check(M1["pads"]["A13"]["gate"] and M1["pads"]["A14"]["mute"] == 3 and M1["pads"]["A06"]["stretch"] == 16, "A01 de Koala → A13 (NOTE ON), A02 → A14 (grupo 3), A10 → A06 (STRETCH 16)")
    hk = mp.evaluate("""(() => { const P = SPL.state.P, H = {}; P.patterns.forEach(q => Object.keys(q.clips).forEach(k => { if (k.length === 1) q.clips[k].forEach(n => { const i = SPL.model.padIndexFromNote(n.k); if (i >= 0) { const id = SPL.model.padLabel(k, i); H[id] = (H[id] || 0) + 1; } }); })); return H; })()""")
    hs = sp.evaluate("""(() => { const P = SPL.state.P, H = {}; P.patterns.forEach(q => Object.keys(q.clips).forEach(k => { if (k.length === 1) q.clips[k].forEach(n => { const i = SPL.model.padIndexFromNote(n.k); if (i >= 0) { const id = SPL.model.padLabel(k, i); H[id] = (H[id] || 0) + 1; } }); })); return H; })()""")
    check(hs and all(hk.get(fl(k)) == v for k, v in hs.items()), "y cada pad recibe sus golpes (la batería suena igual): %s" % list(hs.items())[:3])
    raw = blob(mp, "SPL.mpc.exportZip(SPL.state.P)"); open(OUT + "/koala_mpc.zip", "wb").write(raw)
    mp2, M2 = openp(ctx, MPC, OUT + "/koala_mpc.zip")
    check(sorted(M2["pads"]) == sorted(fl(i) for i in ids) and (notes(M2, "A01"), notes(M2, "A02"), notes(M2, "A03")) == (29, 56, 14) and M2["pats"]["A01"]["bpm"] == 80,
          "el .xpj se vuelve a abrir: mismos pads, notas y tempo")
    m2 = M2["pads"]
    check(all(m2[fl(k)]["color"] == (v["color"] if v["color"] is not None else 0x229ED0) for k, v in p.items()) and any(v["color"] for v in p.values()),
          "los colores de los pads llegan al .xpj de la MPC (programPads) y vuelven; los pads sin color, el azul de siempre: %s" % [(fl(k), v["color"], m2[fl(k)]["color"]) for k, v in list(p.items())[:3]])
    check(abs(m2["A06"]["end"] - m2["A06"]["start"] - 12 * m2["A06"]["sr"]) <= 2 and not m2["A06"]["stretch"], "a la MPC, consolidado: A10 de Koala (A06 de la MPC) dura 12 s (%s fotogramas)" % (m2["A06"]["end"] - m2["A06"]["start"]))
    mp3, M3 = openp(ctx, MPC, OUT + "/koala_sp.zip")
    check((notes(M3, "A01"), notes(M3, "A02")) == (29, 56) and sorted(M3["pads"]) == sorted(fl(i) for i in ids), "y el proyecto de la SP hecho con él también se abre en MPC-Head (pads en su sitio)")

    print("== proyecto de prueba (zip con el .koala dentro y la carpeta) ==")
    t1, T = openp(ctx, SP, OUT + "/dentro.zip")
    q = T["pads"]
    check(T["name"] == "Prueba Koala" and sorted(q) == ["A01", "A02", "A03", "B02"], "pads 0, 1, 2 y 17 (B02)")
    check(q["A01"]["level"] == t1.evaluate("SPL.model.dbLevel(20 * Math.log10(0.5))") and q["A01"]["pan"] == -50 and q["A01"]["mute"] == 2 and q["A01"]["color"] == 0x47D604,
          "volumen 0,5 (−6 dB), pan a la izquierda, grupo 2, color")
    check(q["A02"]["pitch"] == -3 and q["A02"]["reverse"] and q["A03"]["loop"] and q["A03"]["gate"] and q["A03"]["loopTop"] == 2400, "tono −3, REVERSE, LOOP con su punto y NOTE ON")
    a = T["pats"]["A01"]
    check(a["ts"] == "3/4" and a["beats"] == 3 and a["bpm"] == 96.5, "3/4 (beatsPerBar 3) a 96,5 BPM")
    na = sorted((n["t"], n["k"]) for n in a["clips"]["A"])
    check(len(na) == 5 and [n for n in na if n[0] == 0].count((0, na[0][1])) == 2, "A01: 5 notas (la del pad vacío fuera; la de 3 negras vuelve al principio en 3/4): %s" % na)
    b = T["pats"]["B02"]
    check(q["B02"]["chromatic"] and sorted(n["k"] for n in b["clips"]["B02"]) == [53, 60, 65] and b["beats"] == 6, "tono por nota: B02 cromático (0, +5, −7), 2 compases de 3/4")
    check(any("probabilidad" in w for w in T["warnings"]) and any("pads sin sonido" in w for w in T["warnings"]), "avisos: probabilidad y notas de pads vacíos")
    files = [os.path.join(dp, f) for dp, _, fs in os.walk(OUT + "/Prueba Koala") for f in fs]
    t2, T2 = openp(ctx, SP, files, "#folder")
    check(sorted(T2["pads"]) == sorted(q) and notes(T2, "A01") == 5, "la carpeta descomprimida se abre igual (SP Live Head)")
    check(not errs, "sin errores de página %s" % errs[:3])
    br.close()
print("\nRESULTADO:", "TODO OK" if not fails else "%d FALLOS" % len(fails))
