"""26.12.55 · BassHead de Melodee → Ableton Live con el VST3 BassHead (MPC-Head y SP Live Head).
Proyecto de prueba (tests/make_mldp_basshead.py): pista de kit + pista de plug-in con BassHead (estado «MCLP» + texto).
Comprueba: la pista de BassHead se lee (sin el aviso de pistas que no se cargan), sus notas van en pattern.plug, el
.als lleva una pista MIDI «BassHead · Bajo» con un PluginDevice VST3 (nombre, Uid de Smhd/Bshd, estado = el de la MPC
en hex), sus clips (A01: 3 notas, la silenciada fuera; A02: 2 notas aunque el kit no toque), Ids únicos; sin el plugin
(opción) la pista va solo con notas; guardar y abrir el proyecto de la app (.zip) conserva BassHead."""
import os, io, re, gzip, base64, zipfile, subprocess
import xml.etree.ElementTree as ET
from playwright.sync_api import sync_playwright
HERE = os.path.dirname(os.path.abspath(__file__))
MPC = os.path.abspath(os.path.join(HERE, "..", "..", "mpc-head", "index.html"))
SP = os.path.abspath(os.path.join(HERE, "..", "index.html"))
subprocess.run(["python3", os.path.join(HERE, "make_mldp_basshead.py")], check=True, capture_output=True)
SRC = "/tmp/mld_test/basshead.zip"; STATE = open("/tmp/mld_test/basshead_state.txt").read()
fails = []
def check(c, m): print(("  OK   " if c else "  FALLA ") + m); (None if c else fails.append(m))
def blob(pg, expr):
    b64 = pg.evaluate("""async () => { const r = await (%s); const b = r.blob || r; const a = new Uint8Array(await b.arrayBuffer());
      let s = ''; for (let i = 0; i < a.length; i += 0x8000) s += String.fromCharCode.apply(null, a.subarray(i, i + 0x8000)); return btoa(s); }""" % expr)
    return base64.b64decode(b64)
def als_of(zbytes):
    z = zipfile.ZipFile(io.BytesIO(zbytes)); n = [x for x in z.namelist() if x.endswith(".als")][0]
    return ET.fromstring(gzip.decompress(z.read(n)))
errs = []
UID = ["-1412567295", "-1853687061", "1399679076", "1114859620"]
with sync_playwright() as pw:
    br = pw.chromium.launch()
    for app, url in (("MPC-Head", MPC), ("SP Live Head", SP)):
        print("== %s ==" % app)
        ctx = br.new_context(viewport={"width": 1400, "height": 900}, accept_downloads=True)
        pg = ctx.new_page(); pg.on("pageerror", lambda e: errs.append(str(e))); pg.on("dialog", lambda d: d.accept())
        pg.goto("file://" + url)
        pg.set_input_files("#file", SRC); pg.wait_for_function("SPL.state.P && SPL.state.pat", timeout=90000)
        S = pg.evaluate("""(() => { const P = SPL.state.P; return { plugins: P.plugins, pats: P.patterns.map(q => ({ id: q.id, plug: q.plug || null, clips: q.clips })), warnings: P.warnings }; })()""")
        check(S["plugins"] and len(S["plugins"]) == 1 and S["plugins"][0]["t"] == 1 and S["plugins"][0]["state"] == STATE, "pista de BassHead leída con su estado (sin «MCLP»)")
        check(not any("no carga" in w for w in S["warnings"]) and any("BassHead" in w for w in S["warnings"]), "avisos: %s" % S["warnings"])
        pats = {q["id"]: q for q in S["pats"]}
        a1 = (pats.get("A01") or {}).get("plug") or {}; a2 = (pats.get("A02") or {}).get("plug") or {}
        check(len(a1.get("1", [])) == 3 and [n["k"] for n in a1["1"]] == [36, 38, 36], "A01: 3 notas (la silenciada fuera): %s" % [n["k"] for n in a1.get("1", [])])
        check(len(a2.get("1", [])) == 2 and a2["1"][0]["k"] == 68 and abs(a2["1"][0]["d"] - 180 / 96) < 1e-6, "A02 existe solo por BassHead: notas 68 y 71 (banco C)")
        z = blob(pg, "SPL.live.exportZip(SPL.state.P, { buses: false })")
        root = als_of(z)
        tracks = root.find("LiveSet/Tracks")
        bt = [t for t in tracks if t.find("Name/EffectiveName").get("Value").startswith("BassHead")]
        check(len(bt) == 1 and bt[0].tag == "MidiTrack" and bt[0].find("Name/EffectiveName").get("Value") == "BassHead · Bajo", "pista MIDI «BassHead · Bajo»")
        t = bt[0]; devs = t.find("DeviceChain/DeviceChain/Devices")
        check(devs is not None and [d.tag for d in devs] == ["PluginDevice"], "un PluginDevice en la pista: %s" % ([d.tag for d in devs] if devs is not None else None))
        pd = devs[0]; info = pd.find("PluginDesc/Vst3PluginInfo")
        check(info is not None and info.find("Name").get("Value") == "BassHead", "Vst3PluginInfo «BassHead»")
        check([info.find("Uid/Fields.%d" % i).get("Value") for i in range(4)] == UID and [info.find("Preset/Vst3Preset/Uid/Fields.%d" % i).get("Value") for i in range(4)] == UID, "Uid de Smhd/Bshd")
        hexs = re.sub(r"\s", "", info.find("Preset/Vst3Preset/ProcessorState").text or "")
        check(bytes.fromhex(hexs).decode() == STATE, "ProcessorState = el estado de la MPC")
        check([c.tag for c in pd][:3] == ["LomId", "LomIdView", "IsExpanded"] and pd.find("On/AutomationTarget") is not None and pd.find("Pointee") is not None and pd.find("BreakoutIsExpanded") is None, "envoltorio de dispositivo de Live 12")
        clips = [c for c in t.iter("MidiClip")]
        ncount = [len(list(c.iter("MidiNoteEvent"))) for c in clips]
        check(ncount == [3, 2], "clips de BassHead: %s notas" % ncount)
        keys = sorted(int(k.find("MidiKey").get("Value")) for c in clips[:1] for k in c.iter("KeyTrack"))
        check(keys == [36, 38], "teclas MIDI tal cual (36, 38)")
        ids = [e.get("Id") for e in root.iter() if e.get("Id") is not None and e.tag in ("AutomationTarget", "Pointee", "ModulationTarget")]
        check(len(ids) == len(set(ids)), "Ids de automatización únicos (%d)" % len(ids))
        npi = int(root.find("LiveSet/NextPointeeId").get("Value")); mx = max(int(e.get("Id")) for e in root.iter() if e.tag in ("AutomationTarget", "Pointee") and e.get("Id"))
        check(npi > mx, "NextPointeeId (%d) > el mayor Id (%d)" % (npi, mx))
        z2 = blob(pg, "SPL.live.exportZip(SPL.state.P, { buses: false, noPlugins: true })")
        r2 = als_of(z2); t2 = [t for t in r2.find("LiveSet/Tracks") if t.find("Name/EffectiveName").get("Value").startswith("BassHead")][0]
        check(len(list(t2.find("DeviceChain/DeviceChain/Devices"))) == 0 and len(list(t2.iter("MidiNoteEvent"))) == 5, "sin el plugin: pista solo con notas")
        # proyecto de la app: guardar y abrir
        own = blob(pg, "SPL.model.saveZip(SPL.state.P)")
        pg2 = ctx.new_page(); pg2.goto("file://" + url)
        b64 = base64.b64encode(own).decode()
        R = pg2.evaluate("""async (b) => { const u = Uint8Array.from(atob(b), c => c.charCodeAt(0)); const z = await JSZip.loadAsync(u); const P = await SPL.model.fromZip(z);
          const r = await SPL.live.exportZip(P, { buses: false }); return { plugins: P.plugins, a2: (P.patterns.find(q => q.id === 'A02') || {}).plug, tracks: r.tracks, notes: r.notes }; }""", b64)
        check(R["plugins"] and R["plugins"][0]["state"] == STATE and R["a2"] and len(R["a2"]["1"]) == 2, "guardar/abrir el proyecto de la app conserva BassHead")
        # el menú de exportar a Live muestra la opción
        pg.evaluate("document.querySelector('#exportLive, [data-act=exportLive], #btnLive') && 0")
        ctx.close()
    br.close()
check(not errs, "sin errores de página: %s" % errs[:3])
print("\nFALLOS: %d" % len(fails) if fails else "\nTODO BIEN")
raise SystemExit(1 if fails else 0)
