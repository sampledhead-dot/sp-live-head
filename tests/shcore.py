"""Integración con las demás apps de Sampled Head (sh-core): menú común ☰, «Enviar a…» (pad y patrón como loop),
«Recibido» (se carga en un pad libre) y copia de datos .shdatos con la biblioteca de la app."""
import os, sys
from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.environ.get("SH_INDEX") or os.path.abspath(os.path.join(HERE, "..", "index.html"))
fails = []


def check(c, m):
    print(("  OK   " if c else "  FALLA ") + m)
    if not c:
        fails.append(m)


with sync_playwright() as p:
    br = p.chromium.launch(args=["--autoplay-policy=no-user-gesture-required"])
    pg = br.new_page(viewport={"width": 1500, "height": 950}); errs = []
    pg.on("pageerror", lambda e: errs.append(str(e)))
    pg.on("console", lambda m: errs.append(m.text) if m.type == "error" else None)
    pg.on("dialog", lambda d: d.accept())
    pg.goto("file://" + ROOT)
    check(pg.evaluate("SH.core") >= "1.8.0" and pg.evaluate("!!SH.app('splive')"), "sh-core %s con la app «splive»" % pg.evaluate("SH.core"))
    pg.set_input_files("#file", "/tmp/PROJECT_demo_sh.zip")
    pg.wait_for_function("SPL.state.P && SPL.state.pat && !document.querySelector('#editor').hidden", timeout=60000)
    print("== Menú ☰ ==")
    pg.click("#btn-menu")
    pg.wait_for_selector(".shm-ov.on")
    secs = pg.eval_on_selector_all(".shm details summary", "els => els.map(e => e.firstChild.nextSibling.firstChild.textContent)")
    check(secs == ["Proyecto", "Importar", "Exportar", "Otras apps", "Copia de tus datos", "Ayuda"], "secciones en el orden común: %s" % secs)
    pg.click(".shm summary:has-text('Otras apps')")
    print("== Enviar a otra app ==")
    pg.evaluate("SPL.ui.selectPad('C01')")
    pg.click(".shm-it:has-text('Enviar a otra app')")
    pg.wait_for_selector(".shc-sh .shc-row:has-text('SampledHead Editor')")
    pg.uncheck(".shc-sh .shc-chk input")
    pg.click(".shc-sh .shc-row:has-text('SampledHead Editor') button")
    pg.wait_for_function("document.querySelector('.shc-sh') === null || document.querySelector('.shc-sh').textContent.includes('Enviado')", timeout=10000)
    inbox = pg.evaluate("async () => (await SH.bridge.inbox('editor')).map(i => [i.name, i.kind, i.from, i.wav && i.wav.byteLength > 1000])")
    check(inbox and inbox[-1][1] == "pad" and inbox[-1][2] == "splive" and inbox[-1][3], "el pad C01 llega a la bandeja del Editor: %s" % inbox[-1:])
    pg.evaluate("SH.bridge.remove('editor', null)")
    # el patrón como loop
    pg.click("#btn-menu"); pg.wait_for_selector(".shm-ov.on")
    pg.click(".shm summary:has-text('Otras apps')") if not pg.is_visible(".shm-it:has-text('Enviar el patrón')") else None
    pg.click(".shm-it:has-text('Enviar el patrón')")
    pg.wait_for_selector(".shc-sh .shc-row:has-text('CrazyHead')")
    pg.uncheck(".shc-sh .shc-chk input")
    pg.click(".shc-sh .shc-row:has-text('CrazyHead') button")
    pg.wait_for_timeout(1500)
    lp = pg.evaluate("async () => (await SH.bridge.inbox('crazyhead')).map(i => [i.kind, Math.round(i.bpm * 10) / 10, Math.round(i.secs * 100) / 100])")
    exp = pg.evaluate("(() => { const p = SPL.state.pat; return [Math.round(p.bpm * 10) / 10, Math.round(p.beats * 60 / p.bpm * 100) / 100]; })()")
    check(lp and lp[-1] == ["loop", exp[0], exp[1]], "el patrón llega a CrazyHead como loop con su tempo y duración %s" % lp[-1:])
    print("== Recibido de otra app ==")
    pg.evaluate("""async () => { const n = 22050, b = new AudioBuffer({ length: n, numberOfChannels: 1, sampleRate: 44100 }), d = b.getChannelData(0);
      for (let i = 0; i < n; i++) d[i] = 0.3 * Math.sin(i / 7); await SH.bridge.send('splive', [{ name: 'Del Editor', kind: 'pad', audio: b }], 'editor');
      window.dispatchEvent(new Event('sh-bandeja')); }""")
    pg.wait_for_selector(".shc-sh:has-text('Recibido de otras apps')", timeout=10000)
    pg.evaluate("SPL.state.padBank = 'D'")
    pg.click(".shc-sh .shc-row:has-text('Del Editor') button")
    pg.wait_for_function("Object.values(SPL.state.P.padById).some(p => p.name === 'Del Editor' && p.buf)", timeout=10000)
    got = pg.evaluate("(() => { const p = Object.values(SPL.state.P.padById).find(p => p.name === 'Del Editor'); return [p.id, p.frames, p.sr]; })()")
    check(got[1] == 22050 and got[2] == 44100, "lo recibido se carga en un pad libre (%s)" % got)
    check(pg.evaluate("async () => (await SH.bridge.inbox('splive')).length") == 0, "y sale de la bandeja")
    print("== Copia de datos (.shdatos) ==")
    pg.evaluate("async () => { await SPL.lib.put({ id: 't1', kind: 'splive', name: 'Para la copia', savedAt: Date.now(), size: 3, origin: '', patterns: 1, pads: 0, blob: new Blob(['abc']) }); }")
    info = pg.evaluate("""async () => { const bl = await SH.backup.export('splive'); const u = new Uint8Array(await bl.arrayBuffer()); const n = new DataView(u.buffer).getUint32(6, true);
      const j = new TextDecoder().decode(u.subarray(10, 10 + n)); return [bl.size, j.includes('splivehead'), j.includes('Para la copia')]; }""")
    check(info[0] > 0 and info[1] and info[2], "la copia .shdatos lleva la biblioteca «splivehead» %s" % info)
    check(not errs, "sin errores de consola/página: %s" % errs[:3])
    br.close()
print("\nRESULTADO:", "TODO OK" if not fails else "%d FALLO(S): %s" % (len(fails), fails))
sys.exit(1 if fails else 0)
