"""26.12.15 · Copiar o mover pad (con o sin su secuencia), canales para Ableton (agrupar pads en pistas) y nombres.
Ejemplo del usuario: A1–A3 batería, A4 bajo cromático, A5–A8 guitarras, A9–A10 trompeta."""
import os, sys, io, zipfile, gzip, re, base64
from playwright.sync_api import sync_playwright
ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "index.html"))
fails = []
def check(c, m): print(("  OK   " if c else "  FALLA ") + m); (None if c else fails.append(m))
with sync_playwright() as p:
    br = p.chromium.launch(args=["--autoplay-policy=no-user-gesture-required"]); pg = br.new_page(viewport={"width": 412, "height": 860}); errs = []
    pg.on("pageerror", lambda e: errs.append(str(e))); pg.on("dialog", lambda d: d.accept())
    pg.goto("file://" + ROOT)
    pg.evaluate("""async () => { const M = SPL.model, P = M.newProject('Canales'); await SPL.ui.loadProject(P);
      const mk = (f) => { const n = 12000, L = new Float32Array(n); for (let i = 0; i < n; i++) L[i] = 0.4 * Math.sin(i * f / 40) * Math.exp(-i / 4000); return new File([M.encodeWav16([L], 48000)], 's' + f + '.wav', { type: 'audio/wav' }); };
      const fs = []; for (let i = 1; i <= 10; i++) fs.push(mk(i));
      await SPL.ui.loadManyIntoPads('A01', fs); }""")
    pg.wait_for_function("SPL.state.P.pads.filter(SPL.model.hasSound).length === 10")
    # secuencia: un golpe por pad A01..A10 y el bajo (A04) cromático con 3 teclas
    pg.evaluate("""() => { const M = SPL.model, P = SPL.state.P, pat = P.patterns[0];
      ['kick', 'snare', 'hat', 'bass', 'gtr1', 'gtr2', 'gtr3', 'gtr4', 'tp1', 'tp2'].forEach((n, i) => P.pads[i].name = n);
      pat.clips = { A: [] };
      for (let i = 0; i < 10; i++) if (i !== 3) pat.clips.A.push({ t: i * 0.5, d: 0.25, v: 100, k: M.padNote(i) });
      M.setChromatic(P, P.padById['A04'], true);
      pat.clips['A04'] = [{ t: 0, d: 1, v: 90, k: 60 }, { t: 1, d: 1, v: 90, k: 63 }, { t: 2, d: 1, v: 90, k: 67 }];
      M.tracks(P); SPL.ui.fullRefresh(); }""")

    print("== Copiar / mover pad ==")
    pg.evaluate("SPL.ui.selectPad('A01')")
    check(pg.locator("button:has-text('Copiar / mover…')").count() == 1 and pg.locator("button:has-text('⇄ Mover…')").count() == 0, "el editor tiene un solo botón «Copiar / mover…»")
    pg.click("button:has-text('Copiar / mover…')")
    check(pg.locator(".cm-seq").count() == 1 and "1 nota en 1 patrón" in pg.inner_text("#modal-body"), "A01 tiene secuencia: ofrece duplicarla (1 nota en 1 patrón)")
    check(not pg.is_checked(".cm-seq"), "al copiar, duplicar la secuencia empieza desmarcado")
    pg.select_option(".cm-dest", "B01"); pg.check(".cm-seq"); pg.click("#cm-ok")
    r = pg.evaluate("""() => { const P = SPL.state.P, pat = P.patterns[0]; return { b: !!P.padById['B01'], a: !!P.padById['A01'], bn: (pat.clips.B || []).map(n => [n.t, n.k]), an: pat.clips.A.filter(n => n.k === 48).length, nm: P.padById['B01'].name }; }""")
    check(r["a"] and r["b"] and r["nm"] == "kick", "copiar: A01 sigue y B01 tiene su muestra y nombre (%s)" % r["nm"])
    check(r["bn"] == [[0, 48]] and r["an"] == 1, "copiar con secuencia: la nota se duplica en B01 (nota del pad 1) y sigue en A01: %s" % r["bn"])
    # mover sin secuencia
    pg.evaluate("SPL.ui.selectPad('B01')"); pg.click("button:has-text('Copiar / mover…')")
    pg.click("#modal-body button:has-text('Mover')")
    check(pg.is_checked(".cm-seq") and pg.inner_text("#cm-ok") == "Mover", "al mover, mover la secuencia empieza marcado y el botón dice «Mover»")
    pg.evaluate("() => { window.__lm = []; const o = SPL.dev.liveMove; SPL.dev.liveMove = function (P, a, b, x) { window.__lm.push(a + '>' + b); return o.apply(this, arguments); }; }")
    pg.select_option(".cm-dest", "B05"); pg.uncheck(".cm-seq"); pg.click("#cm-ok")
    check(pg.evaluate("window.__lm") == ["B01>B05"], "a la SP se manda mover B01 → B05 (antes salía B05 → B05): %s" % pg.evaluate("window.__lm"))
    r = pg.evaluate("""() => { const P = SPL.state.P, pat = P.patterns[0]; return { b1: !!P.padById['B01'], b5: !!P.padById['B05'], ks: (pat.clips.B || []).map(n => n.k) }; }""")
    check(not r["b1"] and r["b5"] and r["ks"] == [48], "mover sin secuencia: la muestra va a B05 y la nota se queda en B01: %s" % r["ks"])
    # mover con secuencia
    pg.evaluate("SPL.ui.copyMovePadDialog(SPL.state.P.padById['B05'], 'move')")
    pg.select_option(".cm-dest", "B09")
    check(pg.locator(".cm-seq").count() == 0 or not pg.is_visible(".cm-seq"), "B05 no tiene notas propias: no pregunta por la secuencia")
    pg.click("#cm-ok")
    # cromático: copiar A04 con secuencia → la copia también es cromática con sus teclas
    pg.evaluate("SPL.ui.copyMovePadDialog(SPL.state.P.padById['A04'], 'copy')")
    pg.select_option(".cm-dest", "C04"); pg.check(".cm-seq"); pg.click("#cm-ok")
    r = pg.evaluate("""() => { const P = SPL.state.P, pat = P.patterns[0]; return { c: P.padById['C04'].chromatic, ks: (pat.clips['C04'] || []).map(n => n.k) }; }""")
    check(r["c"] and r["ks"] == [60, 63, 67], "copiar un pad cromático con secuencia: C04 cromático con las teclas %s" % r["ks"])
    pg.evaluate("""() => { const M = SPL.model, P = SPL.state.P; ['B09', 'C04'].forEach(id => M.removePad(P, id)); P.patterns[0].clips.B = []; delete P.patterns[0].clips['C04']; M.tracks(P); SPL.ui.fullRefresh(); }""")

    print("== Canales para Ableton ==")
    pg.evaluate("SPL.ui.selectPad('A01')")
    check(pg.locator(".ed-head .grp-sel").count() == 1, "el editor del pad tiene el selector de canal")
    opts = pg.eval_on_selector_all(".ed-head .grp-sel option", "e => e.map(x => x.textContent)")
    check(opts[:4] == ["Sin canal (Banco A)", "Baterías", "Bajo", "Samples"] and opts[-1] == "Otro…", "opciones: %s" % opts)
    pg.select_option(".ed-head .grp-sel", "Baterías")
    check(pg.evaluate("SPL.state.P.padById['A01'].group") == "Baterías", "A01 → Baterías")
    # «Otro…» con nombre propio
    pg.evaluate("SPL.ui.selectPad('A05')")
    pg.select_option(".ed-head .grp-sel", "__other"); pg.fill(".modal.ask input", "Guitarras"); pg.click("#ask-ok"); pg.wait_for_timeout(100)
    check(pg.evaluate("SPL.state.P.padById['A05'].group") == "Guitarras", "«Otro…» → canal «Guitarras»")
    # ventana de canales y nombres
    pg.evaluate("SPL.ui.channelsDialog()")
    rows = pg.locator(".chan-row").count()
    check(rows == 10, "la ventana lista los 10 pads (%d)" % rows)
    sels = pg.locator(".chan-row select")
    for i, g in [(1, "Baterías"), (2, "Baterías"), (3, "Bajo"), (5, "Guitarras"), (6, "Guitarras"), (7, "Guitarras"), (8, "Samples"), (9, "Samples")]:
        sels.nth(i).select_option(g)
    pg.locator(".chan-row .chan-name").nth(8).fill("Trompeta 1"); pg.locator(".chan-row .chan-name").nth(8).dispatch_event("change")
    prev = pg.inner_text(".chan-prev")
    print(prev)
    check("Baterías — Drum Rack · A01→C1, A02→C#1, A03→D1" in prev, "vista previa: Baterías con A01–A03 en C1, C#1, D1")
    check("Bajo · A04" in prev and "Sampler" in prev, "vista previa: el bajo cromático en su Sampler")
    check(pg.evaluate("SPL.state.P.padById['A09'].name") == "Trompeta 1", "nombre cambiado desde la ventana")
    pg.click("#modal-foot button:has-text('Hecho')")

    def export():
        b64 = pg.evaluate("""async () => { const r = await SPL.live.exportZip(SPL.state.P); const a = new Uint8Array(await r.blob.arrayBuffer());
          let s = ''; for (let i = 0; i < a.length; i += 0x8000) s += String.fromCharCode.apply(null, a.subarray(i, i + 0x8000)); return btoa(s); }""")
        z = zipfile.ZipFile(io.BytesIO(base64.b64decode(b64)))
        als = [n for n in z.namelist() if n.endswith(".als")][0]
        return b64, gzip.decompress(z.read(als)).decode("utf-8")
    b64, xml = export()
    tracks = re.findall(r'<MidiTrack Id="\d+"[\s\S]*?</MidiTrack>', xml)
    names = [re.search(r'<EffectiveName Value="([^"]*)"', t).group(1) for t in tracks]
    check(names == ["Baterías", "Bajo · A04 bass", "Guitarras", "Samples"], "pistas de Live: %s" % names)
    drums = tracks[0]
    rn = [128 - int(x) for x in re.findall(r'<ReceivingNote Value="(\d+)"', drums)]
    keys = sorted(set(int(k) for k in re.findall(r'<MidiKey Value="(\d+)"', drums)))
    check(rn == [36, 37, 38] and keys == [36, 37, 38], "Baterías: ramas en 36–38 y notas MIDI 36–38 (%s / %s)" % (rn, keys))
    gk = sorted(set(int(k) for k in re.findall(r'<MidiKey Value="(\d+)"', tracks[2])))
    check(gk == [36, 37, 38, 39], "Guitarras: 4 pads, notas 36–39: %s" % gk)
    bk = [int(k) for k in re.findall(r'<MidiKey Value="(\d+)"', tracks[1])]
    check(sorted(bk) == [60, 63, 67], "Bajo: Sampler con las teclas del cromático: %s" % bk)
    # volver a abrir el zip en la app: mismos pads, canales y notas
    r = pg.evaluate("""async (b64) => { const s = atob(b64), u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i);
      const P = await SPL.live.importZip(u.buffer, 'Canales Project.zip'), pat = P.patterns[0];
      return { g: P.pads.map(p => p.id + ':' + (p.group || '') + (p.chromatic ? '*' : '')), a: (pat.clips.A || []).map(n => n.k).sort((x, y) => x - y), b: (pat.clips['A04'] || []).map(n => n.k) }; }""", b64)
    print("   ", r["g"])
    check(r["g"] == ["A01:Baterías", "A02:Baterías", "A03:Baterías", "A04:Bajo*", "A05:Guitarras", "A06:Guitarras", "A07:Guitarras", "A08:Guitarras", "A09:Samples", "A10:Samples"], "importar el zip: cada pad vuelve a su sitio y su canal")
    exp = sorted([36 + 4 * (3 - i // 4) + (i % 4) for i in range(10) if i != 3])
    check(r["a"] == exp and r["b"] == [60, 63, 67], "importar el zip: las notas vuelven a la nota de cada pad en la rejilla")
    # una pista por pad
    pg.evaluate("SPL.ui.channelsDialog()")
    pg.click(".chan-opts label:has-text('Baterías') input")
    pg.screenshot(path="/tmp/channels_dlg.png")
    prev = pg.inner_text(".chan-prev"); pg.click("#modal-foot button:has-text('Hecho')")
    b64, xml = export()
    names = [re.search(r'<EffectiveName Value="([^"]*)"', t).group(1) for t in re.findall(r'<MidiTrack Id="\d+"[\s\S]*?</MidiTrack>', xml)]
    check(names[:3] == ["Baterías · A01 kick", "Baterías · A02 snare", "Baterías · A03 hat"], "una pista por pad: %s" % names[:3])
    r = pg.evaluate("""async (b64) => { const s = atob(b64), u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i);
      const P = await SPL.live.importZip(u.buffer, 'x.zip'); return { g: P.pads.slice(0, 3).map(p => p.group), o: P.groupOpts, a: (P.patterns[0].clips.A || []).length }; }""", b64)
    check(r["g"] == ["Baterías"] * 3 and r["o"].get("Baterías", {}).get("split") and r["a"] == 9, "importar: vuelve con «una pista por pad» y las 9 notas: %s" % r)
    # sin canales: igual que antes (Banco A)
    pg.evaluate("SPL.state.P.pads.forEach(p => p.group = ''); SPL.state.P.groupOpts = {}")
    b64, xml = export()
    names = [re.search(r'<EffectiveName Value="([^"]*)"', t).group(1) for t in re.findall(r'<MidiTrack Id="\d+"[\s\S]*?</MidiTrack>', xml)]
    check(names == ["Banco A", "A04 bass (cromático)"], "sin canales, como antes: %s" % names)
    # el canal se guarda en el proyecto (.splive)
    pg.evaluate("SPL.state.P.padById['A01'].group = 'Baterías'; SPL.state.P.groupOpts = { 'Baterías': { split: true } }")
    r = pg.evaluate("""async () => { const b = await SPL.model.saveZip(SPL.state.P); const z = await JSZip.loadAsync(b instanceof Blob ? await b.arrayBuffer() : b); const P = await SPL.model.fromZip(z); return [P.padById['A01'].group, P.groupOpts]; }""")
    check(r[0] == "Baterías" and r[1].get("Baterías", {}).get("split"), "el canal y sus opciones se guardan en el proyecto: %s" % r)
    pg.screenshot(path="/tmp/channels_mobile.png")
    check(not errs, "sin errores de página: %s" % errs[:3])
    br.close()
print("\nRESULTADO:", "TODO OK" if not fails else "%d FALLOS" % len(fails))
sys.exit(1 if fails else 0)
