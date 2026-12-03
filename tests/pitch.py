"""Tono de los pads leído de la SP (campo 16 = velocidad) y exportado a Live (TransposeKey/Fine).
Proyectos del usuario: PROJECT_04 (A01–A09 a −12,00) y demo sh 3 (B01 a +4,00)."""
import os, sys, io, zipfile, gzip, re
from playwright.sync_api import sync_playwright
R = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "index.html"))
fails = []
def check(c, m): print(("OK   " if c else "FALLA ") + m); (None if c else fails.append(m))
with sync_playwright() as p:
    b = p.chromium.launch(); pg = b.new_page(); errs = []
    pg.on("pageerror", lambda e: errs.append(str(e)))
    for z, exp in [("/tmp/PROJECT_04_sp.zip", {"A01": -12, "A05": -12, "A09": -12, "A10": 0, "A16": 0}),
                   ("/tmp/PROJECT_demo_sh_3.zip", {"B01": 4})]:
        pg.goto("file://" + R); pg.set_input_files("#file", z); pg.wait_for_function("SPL.state.P && SPL.state.pat", timeout=90000)
        got = pg.evaluate("ids => ids.map(i => { const p = SPL.state.P.padById[i]; return p ? [p.pitch, p.fine] : null; })", list(exp))
        for (k, v), g in zip(exp.items(), got):
            check(g == [v, 0], "%s: tono %s (esperado %+d,00)" % (k, g, v))
        sp = pg.evaluate("[SPL.model.spSpeed({pitch:-12,fine:0}), SPL.model.spSpeed({pitch:4,fine:0}), SPL.model.spSpeed({pitch:0,fine:0})]")
        check(sp == [5000, 12599, 10000], "tono → velocidad de la SP %s" % sp)
        b64 = pg.evaluate("""async () => { const r = await SPL.live.exportZip(SPL.state.P); const a = new Uint8Array(await r.blob.arrayBuffer());
          let s = ''; for (let i = 0; i < a.length; i += 32768) s += String.fromCharCode.apply(null, a.subarray(i, i + 32768)); return btoa(s); }""")
        import base64
        zf = zipfile.ZipFile(io.BytesIO(base64.b64decode(b64)))
        als = [n for n in zf.namelist() if n.endswith(".als")][0]
        xml = gzip.decompress(zf.read(als)).decode("utf-8", "replace")
        keys = re.findall(r'<TransposeKey>\s*<LomId Value="0"\s*/>\s*<Manual Value="(-?\d+)"', xml)
        want = min(exp.values())
        check(str(want) in keys, "Live: TransposeKey %+d presente (%s…)" % (want, sorted(set(keys))))
    check(not errs, "sin errores de página %s" % errs[:2])
    b.close()
print("RESULTADO:", "TODO OK" if not fails else "%d FALLAS" % len(fails))
sys.exit(1 if fails else 0)
