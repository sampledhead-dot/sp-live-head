"""Abrir proyectos de SP-404MK2 (zip y carpeta) en la app y compararlos con lo que genera el conversor de Python."""
import sys, os, io, gzip, json, subprocess, tempfile, shutil, zipfile, glob
import xml.etree.ElementTree as ET
from playwright.sync_api import sync_playwright

ROOT = os.environ.get("SH_INDEX") or os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "index.html"))
SCR = "/home/claude/scripts"
TPL = "/home/claude/work/live_demo/demo ableton sh Project/demo ableton sh.als"
SRC = "/tmp/spin"
VALID = SCR + "/als_validate.py"
fails = []


def check(c, m):
    print(("  OK   " if c else "  FALLA ") + m)
    if not c:
        fails.append(m)


def summarize(root):
    ls = root.find("LiveSet")
    scenes = [(s.find("Name").get("Value").replace(".0 BPM", " BPM"), round(float(s.find("Tempo").get("Value")), 3), s.find("TimeSignatureId").get("Value")) for s in ls.find("Scenes")]
    tracks = []
    for tr in ls.find("Tracks"):
        nm = tr.find("Name/EffectiveName").get("Value")
        pads = []
        for br in tr.iter("DrumBranch"):
            sim = br.find(".//OriginalSimpler")
            pads.append((br.find("Name/EffectiveName").get("Value"), br.find("BranchInfo/ReceivingNote").get("Value"),
                         sim.find("Globals/PlaybackMode").get("Value"), sim.find("VolumeAndPan/OneShotEnvelope/SustainMode/Manual").get("Value"),
                         sim.find("Player/LoopModulators/LoopOn/Manual").get("Value"), sim.find("Player/Reverse/Manual").get("Value"),
                         br.find(".//MultiSamplePart/SampleEnd").get("Value")))
        clips = []
        for si, slot in enumerate(tr.findall("DeviceChain/MainSequencer/ClipSlotList/ClipSlot")):
            clip = slot.find("ClipSlot/Value/MidiClip")
            if clip is None:
                continue
            notes = []
            for kt in clip.find("Notes/KeyTracks"):
                key = int(kt.find("MidiKey").get("Value"))
                for n in kt.find("Notes"):
                    notes.append((key, round(float(n.get("Time")), 4), round(float(n.get("Duration")), 4), int(n.get("Velocity"))))
            L = float(clip.find("Loop/LoopEnd").get("Value"))
            # la app recorta las notas al final del clip y exige 0,01 de duración mínima: se normaliza para comparar
            notes = sorted((k, t, round(min(max(d, 0.01), L - t), 3), v) for k, t, d, v in notes)
            clips.append((si, clip.find("Name").get("Value").replace(".0 BPM", " BPM"), clip.find("Loop/LoopEnd").get("Value"), notes))
        tracks.append((nm, pads, clips))
    return scenes, tracks, ls.find("NextPointeeId").get("Value")


def alsroot(zbytes):
    z = zipfile.ZipFile(io.BytesIO(zbytes))
    n = [x for x in z.namelist() if x.endswith(".als") and "Backup" not in x][0]
    return ET.fromstring(gzip.decompress(z.read(n))), z


def validate(zbytes):
    d = tempfile.mkdtemp()
    try:
        zipfile.ZipFile(io.BytesIO(zbytes)).extractall(d)
        a = [os.path.join(dp, f) for dp, _, fs in os.walk(d) for f in fs if f.endswith(".als")][0]
        r = subprocess.run(["python3", "-I", VALID, a], capture_output=True, text=True)
        return r.returncode == 0 and "FALLO" not in r.stdout, r.stdout[-300:]
    finally:
        shutil.rmtree(d, ignore_errors=True)


def python_ref(folder, name):
    out = tempfile.mkdtemp()
    dec = os.path.join(out, "dec")
    subprocess.run(["python3", "-I", SCR + "/sp404_decode.py", folder, dec], check=True, capture_output=True)
    xmlp = os.path.join(out, "tpl.xml")
    open(xmlp, "wb").write(gzip.open(TPL).read())
    subprocess.run(["python3", "-I", SCR + "/sp404_to_als.py", dec, xmlp, os.path.join(out, "o"), "--nombre", name], check=True, capture_output=True)
    prj = glob.glob(os.path.join(out, "o", "*Project"))[0]
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        for dp, _, fs in os.walk(prj):
            for f in fs:
                full = os.path.join(dp, f)
                z.write(full, os.path.relpath(full, os.path.dirname(prj)))
    shutil.rmtree(out, ignore_errors=True)
    return buf.getvalue()


with sync_playwright() as p:
    br = p.chromium.launch(args=["--autoplay-policy=no-user-gesture-required"])
    errs = []
    for d in sorted(os.listdir(SRC)):
        folder = os.path.join(SRC, d, os.listdir(os.path.join(SRC, d))[0])
        print("== %s ==" % d)
        pg = br.new_page(viewport={"width": 1500, "height": 900})
        pg.on("pageerror", lambda e: errs.append(str(e)))
        pg.on("console", lambda m: errs.append(m.text) if m.type == "error" else None)
        pg.goto("file://" + ROOT)
        zpath = "/tmp/%s.zip" % d
        with zipfile.ZipFile(zpath, "w", zipfile.ZIP_DEFLATED) as z:      # zip con la carpeta dentro (como se exporta)
            for dp, _, fs in os.walk(folder):
                for f in fs:
                    full = os.path.join(dp, f)
                    z.write(full, os.path.join(os.path.basename(folder), os.path.relpath(full, folder)))
        pg.set_input_files("#file", zpath)
        pg.wait_for_function("SPL.state.P && SPL.state.pat && !document.querySelector('#editor').hidden", timeout=60000)
        info = pg.evaluate("() => ({sp: SPL.state.P.origin === 'SP-404MK2', pads: SPL.state.P.pads.length, pats: SPL.state.P.patterns.map(p => p.id), tr: SPL.state.P.tracks.length, w: SPL.state.P.warnings.length, bad: SPL.state.P.pads.filter(p => p.bufErr).length})")
        print("  ", info)
        check(info["sp"] and info["bad"] == 0, "se abre como proyecto de SP-404MK2 y todas las muestras suenan")
        # guardar en formato Ableton y comparar con el conversor de Python
        b64 = pg.evaluate("""async () => { const r = await SPL.live.exportZip(SPL.state.P); const b = new Uint8Array(await r.blob.arrayBuffer()); let s = ''; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000)); return btoa(s); }""")
        import base64
        js_zip = base64.b64decode(b64)
        ok, msg = validate(js_zip)
        check(ok, "el .als guardado por la app pasa el validador independiente %s" % ("" if ok else msg))
        ref = python_ref(folder, "SP404 " + os.path.basename(folder).replace("PROJECT_", ""))
        a = summarize(alsroot(js_zip)[0]); b = summarize(alsroot(ref)[0])
        # LOOP sin GATE (enganche de la SP): la app convierte cada par de toques en una nota larga; el conversor de Python no.
        latch = pg.evaluate("SPL.state.P.pads.filter(p => p.loop && !p.gate).map(p => p.chromatic ? [p.id, -1] : ['Banco ' + p.bank, SPL.model.padNote(p.index)])")
        if latch:
            print("     pads LOOP sin GATE:", latch)
            fixed = []
            for (nm, pads, clips) in b[1]:
                keys = [k for (t, k) in latch if (nm == t or nm.startswith(t + " "))]
                nc = []
                for (si, cname, le, notes) in clips:
                    L = float(le); keep = [n for n in notes if keys and not (n[0] in keys or -1 in keys)]
                    lat = sorted([n for n in notes if keys and (n[0] in keys or -1 in keys)], key=lambda n: n[1])
                    for i in range(0, len(lat), 2):
                        on = lat[i]; off = lat[i + 1] if i + 1 < len(lat) else None
                        d = (off[1] if off else L) - on[1]
                        keep.append((on[0], on[1], round(min(max(d, 0.01), L - on[1]), 3), on[3]))
                    nc.append((si, cname, le, sorted(keep) if keys else notes))
                fixed.append((nm, pads, nc))
            b = (b[0], fixed, b[2])
        check(a[0] == b[0], "escenas iguales al conversor de Python (%d)" % len(a[0]))
        check([t[0] for t in a[1]] == [t[0] for t in b[1]], "mismas pistas: %s" % [t[0] for t in a[1]])
        check([t[1] for t in a[1]] == [t[1] for t in b[1]], "mismos pads y modos (gate/loop/reverse/recorte)")
        same = [t[2] for t in a[1]] == [t[2] for t in b[1]]
        check(same, "mismas notas en todos los clips (%d notas)" % sum(len(c[3]) for t in a[1] for c in t[2]))
        if not same:
            for ta, tb in zip(a[1], b[1]):
                if ta[2] != tb[2]:
                    print("    difiere en", ta[0], len(ta[2]), len(tb[2]))
                    break
        wavs_js = sorted(n for n in zipfile.ZipFile(io.BytesIO(js_zip)).namelist() if n.endswith(".wav"))
        wavs_py = sorted(n for n in zipfile.ZipFile(io.BytesIO(ref)).namelist() if n.endswith(".wav"))
        check([os.path.basename(x) for x in wavs_js] == [os.path.basename(x) for x in wavs_py], "mismos WAV (%d)" % len(wavs_js))
        zj, zp = zipfile.ZipFile(io.BytesIO(js_zip)), zipfile.ZipFile(io.BytesIO(ref))
        bj = {os.path.basename(n): zj.read(n) for n in wavs_js}; bp = {os.path.basename(n): zp.read(n) for n in wavs_py}
        check(all(bj[k] == bp[k] for k in bj), "los WAV son idénticos byte a byte")
        pg.close()
        # carpeta (como al elegir una carpeta o arrastrarla)
        if d == "PROJECT_demo_sh_3":
            pg = br.new_page(viewport={"width": 1500, "height": 900})
            pg.on("pageerror", lambda e: errs.append(str(e)))
            pg.goto("file://" + ROOT)
            files = [os.path.join(dp, f) for dp, _, fs in os.walk(folder) for f in fs]
            pg.set_input_files("#folder", folder)
            pg.wait_for_function("SPL.state.P && SPL.state.pat", timeout=60000)
            n2 = pg.evaluate("() => [SPL.state.P.origin, SPL.state.P.patterns.length, SPL.state.P.pads.length]")
            check(n2[1] == len(info["pats"]) and n2[2] == info["pads"], "abrir la carpeta da lo mismo que el zip %s" % n2)
            pg.screenshot(path="/tmp/shot_sp.png")
            pg.close()
    check(not errs, "sin errores de consola/página: %s" % errs[:3])
    br.close()
print("\nRESULTADO:", "TODO OK" if not fails else "%d FALLO(S): %s" % (len(fails), fails))
sys.exit(1 if fails else 0)
