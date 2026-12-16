"""26.12.34 · Convertir proyectos entre la SP-404MK2 y la MPC Sample (petición del usuario), en las dos apps.
- SP Live Head: abre el demo de la SP («PROJECT_demo sh»: 20 muestras, 9 patrones en A–C, B01 cromático, A07 en 3/4),
  lo exporta como proyecto de la MPC Sample (.xpj + «_[ProjectData]») y ese zip se abre en MPC-Head y en SP Live Head.
- MPC-Head: abre el proyecto de prueba de la MPC (tests/make_xpj.py de mpc-head), lo exporta como proyecto de la SP y ese
  zip se abre en SP Live Head; y abre directamente proyectos de la SP (bancos I–J a bancos libres A–H).
- Los niveles van por dB, el tempo por banco (SP) ⇄ por secuencia (MPC), la MPC solo tiene los bancos A–H, un compás."""
import os, io, re, gzip, json, base64, zipfile, subprocess
from playwright.sync_api import sync_playwright
HERE = os.path.dirname(os.path.abspath(__file__))
SP = os.path.abspath(os.path.join(HERE, "..", "index.html"))
MPC = os.path.abspath(os.path.join(HERE, "..", "..", "mpc-head", "index.html"))
DEMO = "/tmp/PROJECT_demo_sh.zip"
subprocess.run(["python3", os.path.join(HERE, "..", "..", "mpc-head", "tests", "make_xpj.py")], check=True, capture_output=True)
MDEMO = "/tmp/mpc_test/demo.zip"
fails = []
def check(c, m): print(("  OK   " if c else "  FALLA ") + m); (None if c else fails.append(m))
def blob(pg, expr):
    b64 = pg.evaluate("""async () => { const r = await (%s); const b = r.blob || r; const a = new Uint8Array(await b.arrayBuffer());
      let s = ''; for (let i = 0; i < a.length; i += 0x8000) s += String.fromCharCode.apply(null, a.subarray(i, i + 0x8000)); return btoa(s); }""" % expr)
    return base64.b64decode(b64)
def summary(pg):
    return pg.evaluate("""(() => { const P = SPL.state.P, H = {};
      P.patterns.forEach(q => Object.keys(q.clips).forEach(k => { if (k.length === 1) q.clips[k].forEach(n => { const i = SPL.model.padIndexFromNote(n.k); if (i >= 0) { const id = SPL.model.padLabel(k, i); H[id] = (H[id] || 0) + 1; } }); else H[k] = (H[k] || 0) + q.clips[k].length; }));
      return {
      pads: Object.fromEntries(P.pads.filter(SPL.model.hasSound).map(p => [p.id, { hits: H[p.id] || 0, name: p.name, frames: p.frames, level: p.level, pan: p.pan, pitch: p.pitch, fine: p.fine, gate: p.gate, loop: p.loop, reverse: p.reverse, mute: p.mute, chromatic: !!p.chromatic, start: p.start, end: p.end }])),
      pats: Object.fromEntries(P.patterns.map(q => [q.id, { bpm: q.bpm, ts: q.tsNum + '/' + q.tsDen, beats: q.beats, notes: Object.values(q.clips).reduce((a, l) => a + l.length, 0) }])),
      warnings: P.warnings, banks: SPL.BANKS.join('') }; })()""")
def fl(i):     # pad de la SP ⇄ pad de la MPC en el mismo sitio de la rejilla (fila de arriba = arriba)
    n = int(i[1:]) - 1; return i[0] + "%02d" % ((3 - n // 4) * 4 + n % 4 + 1)
def openp(ctx, url, f):
    pg = ctx.new_page(); errs = []
    pg.on("pageerror", lambda e: errs.append(str(e))); pg.on("dialog", lambda d: d.accept())
    pg.goto("file://" + url); pg.set_input_files("#file", f)
    pg.wait_for_function("SPL.state.P && SPL.state.pat", timeout=90000)
    return pg, errs
def save(raw, name):
    p = "/tmp/conv_" + name; open(p, "wb").write(raw); return p

with sync_playwright() as pw:
    br = pw.chromium.launch(args=["--autoplay-policy=no-user-gesture-required"])
    ctx = br.new_context(viewport={"width": 1400, "height": 900}, accept_downloads=True)
    allerr = []

    print("== SP Live Head: demo de la SP → proyecto de la MPC Sample ==")
    sp, e = openp(ctx, SP, DEMO); allerr += e
    S0 = summary(sp)
    raw = blob(sp, "SPL.mpc.exportZip(SPL.state.P)")
    mz = save(raw, "sp_a_mpc.zip")
    z = zipfile.ZipFile(io.BytesIO(raw)); names = z.namelist()
    xp = [n for n in names if n.endswith(".xpj")]
    wavs = [n for n in names if n.lower().endswith(".wav")]
    check(len(xp) == 1 and xp[0].count("/") == 1, "zip: una carpeta con el .xpj: %s" % xp)
    stem = xp[0].split("/")[1][:-4]
    check(len(wavs) == len(S0["pads"]) and all("/" + stem + "_[ProjectData]/" in "/" + w for w in wavs), "%d muestras en «%s_[ProjectData]»" % (len(wavs), stem))
    text = gzip.decompress(z.read(xp[0])).decode()
    head, js = text.split("\n", 5)[:5], text.split("\n", 5)[5]
    check(head == ["ACVS", "1.3.0.12", "SerialisableProjectData", "json", "Linux"], "cabecera del .xpj")
    d = json.loads(js)["data"]
    seqs = {s["key"]: s["value"] for s in d["sequences"]}
    check(sorted(seqs) == sorted(("ABCDEFGH".index(k[0]) * 16 + int(k[1:]) - 1) for k in S0["pats"]), "9 secuencias en los mismos sitios: %s" % sorted(seqs))
    check(abs(seqs[0]["bpm"] - 75.3) < 0.01 and seqs[16]["bpm"] == 90 and abs(seqs[32]["bpm"] - 90.6) < 0.01, "tempo de cada secuencia = el de su banco en la SP (A 75,3 · B 90 · C 90,6)")
    check(seqs[6]["timeSignatureTrack"]["timeSignatures"][0]["beatsPerBar"] == 3, "A07 en 3/4")
    kit = d["tracks"][0]; ins = kit["program"]["drum"]["instruments"]
    used = [i for i, x in enumerate(ins) if x.get("layersv") and x["layersv"][0].get("sampleFile")]
    nchrom = len(used) - len(S0["pads"])
    check(nchrom > 0, "pads + %d copia(s) afinadas del pad cromático (B01)" % nchrom)
    ev = sum(len(c["value"]["eventList"]["events"]) for s in seqs.values() for arr in s["trackClipMaps"] for c in (arr if isinstance(arr, list) else [arr]) if c["key"] == "KIT")
    total = sum(p["notes"] for p in S0["pats"].values())
    check(ev == total, "todas las notas: %d de %d" % (ev, total))
    check(all(isinstance(x["mixable"]["volume"], float) for x in ins if x.get("layersv")), "volúmenes como números de la MPC")

    print("== ese proyecto de la MPC en MPC-Head ==")
    mp, e = openp(ctx, MPC, mz); allerr += e
    S1 = summary(mp)
    check(S1["banks"] == "ABCDEFGH", "MPC-Head: bancos A–H")
    check({k: v["notes"] for k, v in S1["pats"].items()} == {k: v["notes"] for k, v in S0["pats"].items()}, "mismas notas en cada secuencia")
    check(all(abs(S1["pats"][k]["bpm"] - S0["pats"][k]["bpm"]) < 0.01 for k in S0["pats"]), "mismo tempo en cada secuencia")
    check(len(S1["pads"]) == len(S0["pads"]) + nchrom, "pads: %d (+%d afinados)" % (len(S1["pads"]), nchrom))
    a1 = [k for k, v in S0["pads"].items() if v["level"] == 127][0]
    check(S1["pads"][fl(a1)]["level"] == 100, "nivel 127 de la SP (0 dB) = 100 en la MPC (%s → %s, mismo sitio)" % (a1, fl(a1)))
    same = all(S1["pads"][fl(k)]["frames"] == v["frames"] and S1["pads"][fl(k)]["gate"] == v["gate"] and S1["pads"][fl(k)]["reverse"] == v["reverse"] and S1["pads"][fl(k)]["start"] == v["start"] and S1["pads"][fl(k)]["end"] == v["end"] for k, v in S0["pads"].items())
    check(same, "cada pad en el mismo sitio (A01 de la SP = A13 de la MPC): muestras, inicio/fin, GATE = NOTE ON y REVERSE iguales")
    check(all(S1["pads"][fl(k)]["hits"] == v["hits"] for k, v in S0["pads"].items() if not v["chromatic"]), "y cada pad recibe sus golpes: %s" % [(k, v["hits"], S1["pads"][fl(k)]["hits"]) for k, v in S0["pads"].items() if not v["chromatic"]][:4])

    print("== y en SP Live Head (abre proyectos de la MPC) ==")
    sp2, e = openp(ctx, SP, mz); allerr += e
    S2 = summary(sp2)
    check({k: v["notes"] for k, v in S2["pats"].items()} == {k: v["notes"] for k, v in S0["pats"].items()}, "SP Live Head abre el .xpj: mismas notas")
    check(sorted(k for k in S2["pads"] if k in S0["pads"]) == sorted(S0["pads"]) and all(S2["pads"][k]["hits"] == v["hits"] for k, v in S0["pads"].items() if not v["chromatic"]), "y vuelve a sus números de la SP con sus golpes (ida y vuelta)")
    check(S2["pads"][a1]["level"] == 127 and all(abs(S2["pats"][k]["bpm"] - S0["pats"][k]["bpm"]) < 0.01 for k in S0["pats"]), "vuelve a nivel 127 y al tempo de cada banco")

    print("== MPC-Head: proyecto de la MPC → proyecto de la SP-404MK2 ==")
    m2, e = openp(ctx, MPC, MDEMO); allerr += e
    M0 = summary(m2)
    raw = blob(m2, "SPL.spfile.exportZip(SPL.state.P)")
    spz = save(raw, "mpc_a_sp.zip")
    zz = zipfile.ZipFile(io.BytesIO(raw)); nn = zz.namelist()
    check("PROJECT_01/PADCONF.BIN" in nn and len(zz.read("PROJECT_01/PADCONF.BIN")) == 52000, "PROJECT_01/PADCONF.BIN de 52 000 B")
    check(len([n for n in nn if n.endswith(".SMP")]) == len(M0["pads"]) and len([n for n in nn if n.endswith(".BIN") and "/PTN/" in n]) == 2, "muestras .SMP y patrones PTN")
    s3, e = openp(ctx, SP, spz); allerr += e
    S3 = summary(s3)
    check(sorted(S3["pads"]) == sorted(fl(k) for k in M0["pads"]), "SP Live Head lee los mismos pads, cada uno en su sitio: %s" % sorted(S3["pads"]))
    check(all(S3["pads"][fl(k)]["hits"] == v["hits"] for k, v in M0["pads"].items()), "y cada pad con sus golpes")
    check({k: v["notes"] for k, v in S3["pats"].items()} == {k: v["notes"] for k, v in M0["pats"].items()}, "mismas notas: %s" % {k: v["notes"] for k, v in S3["pats"].items()})
    check(S3["pats"]["A01"]["bpm"] == 92 and S3["pats"]["B01"]["bpm"] == 120, "tempo de los bancos A (92) y B (120)")
    check(S3["pads"][fl("A01")]["level"] == 127 and S3["pads"][fl("B03")]["level"] == 127, "nivel 100 (0 dB) y 127 (+6 dB, el máximo de la SP) → 127")
    b3 = S3["pads"][fl("B03")]; check(b3["pitch"] == -5 and b3["mute"] == 3 and b3["loop"], "B03 de la MPC (B15 de la SP): tono −5, grupo 3, LOOP")
    check(S3["pads"][fl("A02")]["gate"] and S3["pads"][fl("A05")]["reverse"], "A02 NOTE ON → GATE, A05 REVERSE (en su sitio)")
    check(S3["pats"]["B01"]["ts"] == "3/4", "B01 en 3/4")

    print("== MPC-Head abre proyectos de la SP (y los bancos I–J) ==")
    m3, e = openp(ctx, MPC, DEMO); allerr += e
    S4 = summary(m3)
    check({k: v["notes"] for k, v in S4["pats"].items()} == {k: v["notes"] for k, v in S0["pats"].items()} and len(S4["pads"]) == len(S0["pads"]), "MPC-Head abre el demo de la SP con sus pads y notas")
    check(S4["pads"][fl(a1)]["level"] == 100 and all(S4["pads"][fl(k)]["hits"] == v["hits"] for k, v in S0["pads"].items()), "nivel 127 de la SP → 100 de la MPC; cada pad en su sitio con sus golpes")
    # un proyecto de la SP con pads y patrones en I y J
    raw = blob(sp, """(async () => { const P = SPL.state.P, M = SPL.model;
        const mv = (from, to) => { P.pads.filter(p => p.bank === from).forEach(p => { const o = p.id; p.bank = to; p.id = M.padLabel(to, p.index); delete P.padById[o]; P.padById[p.id] = p;
          P.patterns.forEach(q => { if (q.clips[o]) { q.clips[p.id] = q.clips[o]; delete q.clips[o]; } }); });
          P.patterns.forEach(q => { if (q.clips[from]) { q.clips[to] = q.clips[from]; delete q.clips[from]; } }); };
        mv('C', 'J'); P.patterns.filter(q => q.id[0] === 'C').forEach(q => { q.id = 'I' + q.id.slice(1); });
        M.ensureTempo(P).banks[8] = M.ensureTempo(P).banks[2]; M.syncTempos(P); M.tracks(P);
        return await SPL.spfile.exportZip(P); })()""")
    ij = save(raw, "sp_ij.zip")
    m4, e = openp(ctx, MPC, ij); allerr += e
    S5 = summary(m4)
    check(all(k[0] in "ABCDEFGH" for k in S5["pads"]) and all(k[0] in "ABCDEFGH" for k in S5["pats"]), "pads y patrones de I y J en bancos A–H")
    check(sum(v["notes"] for v in S5["pats"].values()) == total and len(S5["pads"]) == len(S0["pads"]), "sin perder pads ni notas")
    check(any("solo tiene los bancos A–H" in w for w in S5["warnings"]), "avisa de los bancos movidos: %s" % [w for w in S5["warnings"] if "A–H" in w][:1])
    m4.select_option("#ts", "3/4")
    check(len(set(v["ts"] for v in summary(m4)["pats"].values())) == 1, "en MPC-Head cambiar el compás lo cambia en todas las secuencias")

    print("== menú y ventana ==")
    check(not allerr, "sin errores de página %s" % allerr[:3])
    br.close()
print("\nRESULTADO:", "TODO OK" if not fails else "%d FALLOS" % len(fails))
