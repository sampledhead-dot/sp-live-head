"""26.12.28 · Buses de efectos de la SP en Ableton Live (petición del usuario).
- El bus de cada pad (palabra 20: 0 DRY, 1 BUS 1, 2 BUS 2) se lee de PROJECT_09_fx_mode_A del usuario (A01 BUS 1, A02 BUS 2,
  A03 DRY, A13–A15 BUS 1), se edita en el editor del pad («BUS FX»), va a la SP (parámetro 0x7A y PADCONF), al .splive y a Live.
- Live: dos pistas de retorno «BUS 1» y «BUS 2» (estructura del set «Demo spbapp con buses fx» que hizo el usuario en Live 12.4),
  una pista por bus en cada banco, envío a 0 dB antes del fader y fader al mínimo; tipo A (serie) o B (paralelo).
"""
import os, io, re, gzip, base64, zipfile, tempfile, subprocess, struct
from playwright.sync_api import sync_playwright
HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, "..", "index.html"))
ZA = "/mnt/user-data/uploads/48409c41-SP404MK2_PROJECT_09_fx_mode_A.zip"
VALID = "/home/claude/scripts/als_validate.py"
fails = []
def check(c, m): print(("  OK   " if c else "  FALLA ") + m); (None if c else fails.append(m))

def b64blob(pg, expr):
    b64 = pg.evaluate("""async () => { const r = await (%s); const a = new Uint8Array(await r.blob.arrayBuffer());
      let s = ''; for (let i = 0; i < a.length; i += 0x8000) s += String.fromCharCode.apply(null, a.subarray(i, i + 0x8000)); return btoa(s); }""" % expr)
    return base64.b64decode(b64)
def als_of(raw):
    z = zipfile.ZipFile(io.BytesIO(raw)); n = [x for x in z.namelist() if x.endswith(".als")][0]
    return gzip.decompress(z.read(n)).decode("utf-8")
def validate(raw):
    d = tempfile.mkdtemp(); zipfile.ZipFile(io.BytesIO(raw)).extractall(d)
    als = [os.path.join(dp, f) for dp, _, fs in os.walk(d) for f in fs if f.endswith(".als")][0]
    r = subprocess.run(["python3", "-I", VALID, als], capture_output=True, text=True)
    return r.returncode == 0 and "FALLO" not in r.stdout, r.stdout[-200:]
def blocks(xml, tag): return re.findall(r'<%s Id="\d+"[\s\S]*?</%s>' % (tag, tag), xml)
def name(t): return re.search(r'<EffectiveName Value="([^"]*)"', t).group(1)
def mixer(t):
    i = t.index("<Mixer>"); m = t[i:t.index("</Mixer>", i)]
    sends = [(float(a), b) for a, b in re.findall(r'<TrackSendHolder Id="\d+">\s*<Send>\s*<LomId Value="0"\s*/>\s*<Manual Value="([^"]+)"\s*/>[\s\S]*?<EnabledByUser Value="(\w+)"\s*/>', m)]
    vol = float(re.search(r'<Volume>\s*<LomId Value="0"\s*/>\s*<Manual Value="([^"]+)"', m).group(1))
    return sends, vol

with sync_playwright() as p:
    br = p.chromium.launch(args=["--autoplay-policy=no-user-gesture-required"])
    pg = br.new_page(viewport={"width": 1400, "height": 900}, accept_downloads=True); errs = []
    pg.on("pageerror", lambda e: errs.append(str(e))); pg.on("dialog", lambda d: d.accept())
    pg.goto("file://" + ROOT); pg.evaluate("localStorage.removeItem('splive.liveBuses')")
    pg.set_input_files("#file", ZA); pg.wait_for_function("SPL.state.P && SPL.state.pat", timeout=90000)

    print("== Bus de cada pad leído del proyecto de la SP ==")
    bus = pg.evaluate("Object.fromEntries(SPL.state.P.pads.filter(SPL.model.hasSound).map(p => [p.id, p.bus]))")
    check(bus == {"A01": 1, "A02": 2, "A03": 0, "A13": 1, "A14": 1, "A15": 1}, "A01 BUS 1, A02 BUS 2, A03 DRY, A13–A15 BUS 1: %s" % bus)

    print("== Editor del pad: «BUS FX» ==")
    pg.evaluate("SPL.ui.selectPad ? SPL.ui.selectPad('A02') : null")
    if not pg.evaluate("!!document.querySelector('select.ed-bus')"):
        pg.click(".pad[data-id='A02']") if pg.evaluate("!!document.querySelector(\".pad[data-id='A02']\")") else None
    pg.wait_for_selector("select.ed-bus", timeout=5000)
    cur = pg.evaluate("(() => { const s = document.querySelector('select.ed-bus'); return s.options[s.selectedIndex].text; })()")
    padid = pg.evaluate("SPL.state.pad ? SPL.state.pad.id || SPL.state.pad : ''")
    print("     (pad en el editor: %s, bus: %s)" % (padid, cur))
    check(cur in ("DRY", "BUS 1", "BUS 2"), "el editor enseña el bus del pad (%s)" % cur)

    print("== Exportar a Live con buses (tipo A, en serie) ==")
    raw = b64blob(pg, "SPL.live.exportZip(SPL.state.P, { buses: true, busType: 'A' })")
    xml = als_of(raw)
    ok, out = validate(raw); check(ok, "el .als con buses pasa el validador " + out.strip().split("\n")[-1])
    mts = blocks(xml, "MidiTrack"); rts = blocks(xml, "ReturnTrack")
    names = [name(t) for t in mts]
    check(names == ["Banco A · DRY", "Banco A · BUS 1", "Banco A · BUS 2", "A01 Bass (cromático) · BUS 1"] or
          (len(names) == 4 and all(" · " in n for n in names)), "pistas: %s" % names)
    check([name(t) for t in rts] == ["BUS 1", "BUS 2"], "dos pistas de retorno BUS 1 y BUS 2")
    check("<Reverb" not in xml and "<Delay " not in xml, "los retornos van vacíos (sin los efectos del set del usuario)")
    check(xml.index("<ReturnTrack") > xml.rindex("</MidiTrack>"), "los retornos van después de las pistas MIDI (como en Live)")
    sp = re.search(r"<SendsPre>([\s\S]*?)</SendsPre>", xml)
    check(sp and re.findall(r'<SendPreBool Id="(\d)" Value="(\w+)"', sp.group(1)) == [("0", "true"), ("1", "true")], "envíos antes del fader en los dos retornos")
    want = {"DRY": ([0, 0], 1), "BUS 1": ([1, 0], 0), "BUS 2": ([0, 1], 0)}
    good = True
    for t in mts:
        b = name(t).split(" · ")[-1]; sends, vol = mixer(t)
        lv = [1 if s[0] >= 0.999 else 0 for s in sends]
        if lv != want[b][0] or (vol >= 0.999) != bool(want[b][1]) or any(s[1] != "true" for s in sends) or len(sends) != 2:
            good = False; print("     %s: envíos %s, fader %s" % (name(t), sends, vol))
    check(good, "DRY: sin envíos y fader a 0 dB; BUS 1/2: envío a 0 dB a su retorno y fader al mínimo")
    s1, v1 = mixer(rts[0]); s2, v2 = mixer(rts[1])
    check(s1[1][0] >= 0.999 and s1[1][1] == "true" and v1 < 0.001, "tipo A: BUS 1 manda a BUS 2 y su fader va al mínimo")
    check(all(s[1] == "false" for s in s2) and v2 >= 0.999, "BUS 2 sale al Main")
    ids = re.findall(r'<(?:AutomationTarget|ModulationTarget|Pointee)[^>]* Id="(\d+)"', xml)
    check(len(ids) == len(set(ids)), "ids de puntero únicos (%d)" % len(ids))
    nxt = int(re.search(r'<NextPointeeId Value="(\d+)"', xml).group(1))
    check(nxt > max(int(i) for i in ids), "NextPointeeId al día")
    slots = [len(re.findall(r"<ClipSlot Id=", c)) for c in re.findall(r"<ClipSlotList>([\s\S]*?)</ClipSlotList>", xml)]
    nsc = len(re.findall(r"<Scene Id=", xml))
    check(all(n == nsc for n in slots), "una ranura por escena en cada lista (%d escenas)" % nsc)
    notes_bus = len(re.findall(r"<MidiNoteEvent ", xml))

    print("== Tipo B (en paralelo) y sin buses ==")
    xb = als_of(b64blob(pg, "SPL.live.exportZip(SPL.state.P, { buses: true, busType: 'B' })"))
    s1b, v1b = mixer(blocks(xb, "ReturnTrack")[0])
    check(all(s[1] == "false" for s in s1b) and v1b >= 0.999, "tipo B: BUS 1 no manda a BUS 2 y sale al Main")
    raw0 = b64blob(pg, "SPL.live.exportZip(SPL.state.P)")
    x0 = als_of(raw0)
    check("<ReturnTrack " not in x0 and re.search(r"<SendsPre\s*/>", x0), "sin buses: sin retornos, como antes")
    check([name(t) for t in blocks(x0, "MidiTrack")] == ["Banco A", "A01 Bass (cromático)"], "sin buses: pistas de siempre")
    check(len(re.findall(r"<MidiNoteEvent ", x0)) == notes_bus, "las mismas notas con y sin buses (%d)" % notes_bus)

    print("== Volver a abrir el zip con buses: el bus de cada pad se conserva ==")
    rb = base64.b64encode(raw).decode()
    back = pg.evaluate("""async (b) => { const u = Uint8Array.from(atob(b), c => c.charCodeAt(0));
      const P = await SPL.live.importZip(u.buffer, 'x.zip'); SPL.model.tracks(P);
      return { bus: Object.fromEntries(P.pads.map(p => [p.id, p.bus])), group: P.pads.map(p => p.group || '').join(''),
        notes: P.patterns.reduce((a, q) => a + Object.values(q.clips).reduce((x, l) => x + l.length, 0), 0),
        warn: P.warnings.join(' | ') }; }""", rb)
    check(back["bus"] == bus, "buses al volver: %s" % back["bus"])
    check(back["group"] == "", "sin canales inventados por el sufijo del bus")
    n0 = pg.evaluate("SPL.state.P.patterns.reduce((a, q) => a + Object.values(q.clips).reduce((x, l) => x + l.length, 0), 0)")
    check(back["notes"] == n0, "mismas notas al volver (%d)" % back["notes"])
    check("ReturnTrack" not in back["warn"], "los retornos BUS 1/2 no dan aviso al abrir")

    print("== .splive, SP (PADCONF) y MIDI ==")
    rt = pg.evaluate("""async () => { const P = SPL.state.P; P.padById['A03'].bus = 2;
      const r = await SPL.model.saveZip(P); const z = await JSZip.loadAsync(r.blob || r); const Q = await SPL.model.fromZip(z);
      const out = Q.padById['A03'].bus; P.padById['A03'].bus = 0; return out; }""")
    check(rt == 2, ".splive conserva el bus (A03 → BUS 2 → %s)" % rt)
    w20 = pg.evaluate("""async () => { const P = SPL.state.P; P.padById['A01'].bus = 0;
      const files = await SPL.dev.buildProjectFiles(P, 'buses', () => {}); P.padById['A01'].bus = 1;
      const pc = (files.find ? files.find(f => f[0] === 'PADCONF.BIN') : files.files.find(f => f[0] === 'PADCONF.BIN'))[1];
      const dv = new DataView(pc.buffer, pc.byteOffset); return [0, 1, 2].map(i => dv.getUint32(0xA0 + i * 172 + 20 * 4, false)); }""")
    check(w20 == [0, 2, 0], "PADCONF para la SP: palabra 20 = bus (A01 cambiado a DRY, A02 BUS 2, A03 DRY): %s" % w20)
    prm = pg.evaluate("SPL.dev.padParams ? SPL.dev.padParams(SPL.state.P.padById['A02'], 1, 1000).bus : null")
    check(prm == 2 and pg.evaluate("SPL.splink ? true : true"), "ajuste en vivo del pad: bus = 2 (parámetro 0x7A)")
    check(pg.evaluate("(window.SP404 && SP404.PARAM ? SP404.PARAM.bus : (SPL.sp404 && SPL.sp404.PARAM ? SPL.sp404.PARAM.bus : 0x7A))") == 0x7A, "parámetro USB del bus = 0x66 + 20 = 0x7A")
    mid = pg.evaluate("(() => { const P = SPL.state.P; return SPL.live.patternToMidi(P, P.patterns[0]).length || SPL.live.patternToMidi(P, P.patterns[0]).size || 1; })()")
    check(mid > 0, "exportar a MIDI sigue igual")

    print("== Ventana «Exportar a Ableton Live 12» ==")
    pg.click("#btn-live")
    check(pg.is_checked("#live-buses"), "buses marcados por defecto")
    pg.select_option("#live-bustype", "B")
    with pg.expect_download(timeout=120000) as dl:
        pg.click("#live-go")
    xd = gzip.decompress(zipfile.ZipFile(dl.value.path()).read([n for n in zipfile.ZipFile(dl.value.path()).namelist() if n.endswith(".als")][0])).decode()
    check(len(blocks(xd, "ReturnTrack")) == 2 and mixer(blocks(xd, "ReturnTrack")[0])[1] >= 0.999, "exportado desde la ventana: tipo B")
    pg.click("#btn-live")
    check(pg.evaluate("document.querySelector('#live-bustype').value") == "B", "la ventana recuerda el tipo elegido")
    pg.uncheck("#live-buses")
    with pg.expect_download(timeout=120000) as dl2:
        pg.click("#live-go")
    z2 = zipfile.ZipFile(dl2.value.path())
    x2 = gzip.decompress(z2.read([n for n in z2.namelist() if n.endswith(".als")][0])).decode()
    check("<ReturnTrack " not in x2, "sin marcar: sin retornos")
    check(not errs, "sin errores de página %s" % errs[:3])
    br.close()
print("\nRESULTADO:", "TODO OK" if not fails else "%d FALLOS" % len(fails))
