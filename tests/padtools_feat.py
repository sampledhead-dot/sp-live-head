"""Herramientas de pads 26.12.77 (pantallas de la SP, BPM y tonalidad, trocear, fundidos, MULTIPAD, bounce, MAPA, teclado, ⇱ WAV).
Uso: python3 tests/padtools_feat.py [sp-live-head|mpc-head]"""
import base64, io, zipfile, sys, json, os
from playwright.sync_api import sync_playwright
app = sys.argv[1] if len(sys.argv) > 1 else 'sp-live-head'
ok = True
def check(c, m):
    global ok; ok &= bool(c); print(('  OK   ' if c else '  FALLA ') + m)
def b64blob(pg, expr):
    return base64.b64decode(pg.evaluate("""async () => { const r = await (%s); const b = r.blob || r; const u = new Uint8Array(await b.arrayBuffer()); let s=''; for (let i=0;i<u.length;i+=0x8000) s+=String.fromCharCode.apply(null,u.subarray(i,i+0x8000)); return btoa(s); }""" % expr))
with sync_playwright() as pw:
    br = pw.chromium.launch(); errs = []
    ctx = br.new_context(viewport={"width": 1300, "height": 950}, accept_downloads=True); pg = ctx.new_page()
    pg.on('pageerror', lambda e: errs.append(str(e))); pg.on('dialog', lambda d: d.accept())
    pg.goto(f'file:///home/claude/{app}/index.html')
    sp = app == 'sp-live-head'
    pg.set_input_files('#file', '/tmp/PROJECT_demo_sh.zip'); pg.wait_for_function('SPL.state.P && SPL.state.pat', timeout=90000)
    pics = pg.evaluate("SPL.state.P.pictures ? Object.keys(SPL.state.P.pictures).map(k => k + ':' + SPL.state.P.pictures[k].reduce((a,b)=>a+b,0)) : null")
    check(pics and len(pics) == 6 and all(int(p.split(':')[1]) > 50 for p in pics), "pantallas leídas del proyecto de la SP: %s" % pics)
    # pantallas: dibujar, texto y guardar
    if sp:
        pg.evaluate("SPL.screens.dialog(SPL.ui)"); pg.wait_for_selector('.scr-big')
        bb = pg.locator('.scr-big').bounding_box(); pg.locator('.scr-th').nth(0).click()
        pg.click(".scr-tools button:text('Borrar')"); pg.mouse.move(bb['x'] + 10, bb['y'] + 10); pg.mouse.down(); pg.mouse.move(bb['x'] + 200, bb['y'] + 10); pg.mouse.up()
        pg.click('#scr-ok'); pg.wait_for_timeout(200)
        s1 = pg.evaluate("[...SPL.state.P.pictures.startup_1].reduce((a,b)=>a+b,0)")
        check(40 < s1 < 80, "dibujar una línea en «Arranque 1» (%d puntos)" % s1)
        z = zipfile.ZipFile(io.BytesIO(b64blob(pg, "SPL.spfile.exportZip(SPL.state.P)")))
        pn = [n for n in z.namelist() if '/PICTURE/' in n and not n.endswith('/')]
        check(len(pn) == 6 and all(len(z.read(n)) == 1086 for n in pn), "el proyecto de la SP lleva las 6 pantallas: %s" % [n.split('/')[-1] for n in pn])
        sv = b64blob(pg, "SPL.model.saveZip(SPL.state.P)")
        back = pg.evaluate("""async (b) => { const u = Uint8Array.from(atob(b), c => c.charCodeAt(0)); const P = await SPL.model.fromZip(await JSZip.loadAsync(u)); return [...P.pictures.startup_1].reduce((a,b)=>a+b,0); }""", base64.b64encode(sv).decode())
        check(back == s1, "las pantallas se guardan en el .splive y vuelven (%s)" % back)
        png = pg.evaluate("SPL.screens.png(SPL.state.P.pictures).then(b => b.size)")
        check(png > 1000, "PNG de las pantallas (%d bytes)" % png)
        pg.evaluate("SPL.screens.libSave('Prueba', SPL.state.P.pictures)"); check(pg.evaluate("SPL.screens.libList().length") == 1, "biblioteca de pantallas")
        bmp = pg.evaluate("Array.from(SPL.screens.encode(SPL.screens.decode(SPL.screens.encode(SPL.state.P.pictures.screen_saver_2))))")
        orig = z.read([n for n in pn if 'screen_saver_2' in n][0])
        check(bytes(bmp) == orig, "BMP escrito = formato de la SP (1086 B, ida y vuelta)")
    # BPM y tonalidad al cargar
    pg.evaluate("SPL.ui.selectPad('J01')")
    with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'loop100.wav'), 'rb') as f: wav = base64.b64encode(f.read()).decode()
    pg.evaluate("""async (b) => { const u = Uint8Array.from(atob(b), c => c.charCodeAt(0)); await SPL.ui.loadIntoSelectedPad(new File([u], 'loop100.wav', {type:'audio/wav'})); }""", wav)
    pid = pg.evaluate("SPL.state.padId")
    r = pg.evaluate("(p => [p.bpm, p.key])(SPL.state.P.padById[SPL.state.padId])")
    check(r[0] and abs(r[0] - 100) < 0.6 and r[1] in ('Am', 'C'), "BPM y tonalidad detectados al cargar: %s (esperado 100 · Am)" % r)
    check(pg.locator('#pad-grid .pad[data-id="%s"] .pbk' % pid).count() == 1, "se ven en el pad")
    # trocear por golpes en 8
    pg.click("#pad-editor button:text('Trocear')"); pg.wait_for_selector('#chop-ok')
    pg.click(".seg button[data-v='8']"); pg.click(".seg button[data-v='hits']")
    nk = pg.locator('.chop-keys button').count(); pg.click('#chop-ok'); pg.wait_for_timeout(300)
    sl = pg.evaluate("SPL.state.P.pads.filter(p => /loop100 \\d/.test(p.name)).map(p => [p.id, p.start, p.end])")
    check(nk == 8 and len(sl) == 8 and all(sl[i][2] <= sl[i+1][1] + 1 for i in range(7)), "trocear en 8 por golpes → 8 pads seguidos: %s" % [s[0] for s in sl])
    onsets = [round(s[1] / 44100 / 0.3) for s in sl]
    check(onsets == list(range(8)), "cada trozo empieza en su golpe (corcheas a 100 BPM): %s" % onsets)
    # fundidos
    pg.evaluate("SPL.ui.selectPad('%s')" % pid)
    pg.click("#pad-editor button:text('Fundidos')"); pg.fill('.fade-in', '500'); pg.click('#fade-ok'); pg.wait_for_timeout(500)
    f0 = pg.evaluate("(async p => { await SPL.audio.preparePad(SPL.state.P, p); const d = p.buf.getChannelData(0); let a=0,b=0; for (let i=0;i<2000;i++) a=Math.max(a,Math.abs(d[i])); for (let i=30000;i<32000;i++) b=Math.max(b,Math.abs(d[i])); return [a,b]; })(SPL.state.P.padById[SPL.state.padId])")
    check(f0[0] < 0.1 * f0[1] + 0.01, "fundido de entrada aplicado: %s" % f0)
    # multipad
    pg.click("#pad-editor button:text('MULTIPAD')"); pg.wait_for_selector('#mp-ok'); bank = pg.evaluate("document.querySelector('.mp-bank').value"); pg.click('#mp-ok'); pg.wait_for_timeout(300)
    mp = pg.evaluate("SPL.BANKS && Array.from({length:16},(_, i) => { const p = SPL.state.P.padById[SPL.padLabel('%s', i)]; return p ? p.pitch : null; })" % bank)
    check(sorted(x for x in mp if x is not None) == list(range(-8, 8)), "MULTIPAD (tono) en el banco %s: %s" % (bank, mp))
    # bounce
    n0 = pg.evaluate("SPL.state.P.pads.filter(SPL.model.hasSound).length")
    pg.evaluate("SPL.padTools.bounceDialog(SPL.ui, () => {})"); pg.wait_for_selector('#bn-ok'); pg.select_option('.bn-tail', '0'); pg.click('#bn-ok')
    pg.wait_for_function("SPL.state.P.pads.filter(SPL.model.hasSound).length > %d" % n0, timeout=60000)
    bp = pg.evaluate("(p => [p.name, p.frames / p.sr, SPL.state.pat.beats * 60 / SPL.state.pat.bpm])(SPL.state.P.pads.filter(p => /^Bounce/.test(p.name))[0])")
    check(abs(bp[1] - bp[2]) < 0.05, "bounce del patrón en un pad: %s (%.2f s = el patrón)" % (bp[0], bp[1]))
    # mapa
    pg.evaluate("SPL.padTools.mapDialog(SPL.ui)"); pg.wait_for_selector('.map-grid')
    check(pg.locator('.map-bank').count() == (10 if sp else 8) and 'MB' in pg.inner_text('.map-info'), "MAPA: %d bancos · %s" % (pg.locator('.map-bank').count(), pg.inner_text('.map-info')))
    a0 = pg.evaluate("SPL.state.P.pads.filter(SPL.model.hasSound)[0].id")
    a = pg.locator('.map-pad[data-id="%s"]' % a0).bounding_box(); b = pg.locator('.map-pad[data-id="B16"]').bounding_box()
    pg.mouse.move(a['x'] + 5, a['y'] + 5); pg.mouse.down()
    for i in range(1, 9): pg.mouse.move(a['x'] + 5 + (b['x'] - a['x']) * i / 8, a['y'] + 5 + (b['y'] - a['y']) * i / 8)
    pg.mouse.up(); pg.wait_for_timeout(300)
    check(pg.evaluate("document.querySelector('.cm-dest') && document.querySelector('.cm-dest').value") == 'B16', "arrastrar en el MAPA de %s a B16 → mover/copiar" % a0)
    pg.keyboard.press('Escape'); pg.evaluate("document.getElementById('modal').hidden = true")
    # teclado
    pg.evaluate("SPL.state.keyPads = true; SPL.state.padBank = 'A'")
    k = pg.evaluate("[SPL.ui.keyPad('1'), SPL.ui.keyPad('v')]")
    check(k == (['A01', 'A16'] if sp else ['A13', 'A04']), "teclado: 1 = pad de arriba a la izquierda, V = abajo a la derecha: %s" % k)
    pg.keyboard.down('q'); pg.wait_for_timeout(80); pg.keyboard.up('q')
    pg.evaluate("SPL.ui.selectPad(SPL.state.P.pads.filter(SPL.model.hasSound)[0].id)")
    check(pg.locator('.wav-out').count() == 1, "botón ⇱ WAV para sacar la muestra")
    check(not errs, "sin errores: %s" % errs[:3])
    print('RESULTADO:', 'TODO OK' if ok else 'FALLOS'); br.close()
