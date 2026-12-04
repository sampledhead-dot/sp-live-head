"""26.12.26 · Lo sacado de la app de Roland 4.05:
- Guardar patrones en la SP «rápido» (sin borrar el proyecto): PTN/PTN000nn.BIN + «AC 00 00» (cargar) y «AF n» (borrar patrón);
  si la SP no lo acepta, el método completo de siempre.
- ENVELOPE (ATTACK/HOLD/RELEASE, palabras 22–24) y PING-PONG (Play Mode 2/3): leídos de PROJECT_09 del usuario (A01 con
  ATTACK 17 y RELEASE 12), en el sonido de la app, al guardar/enviar a la SP, en el .splive y en Ableton (fundidos de One-Shot).
SP simulada (tests/sim404.js)."""
import os, json, base64, io, zipfile, re
from playwright.sync_api import sync_playwright
HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, "..", "index.html"))
P1 = "/tmp/spin/PROJECT_demo_sh/PROJECT_demo sh"
Z9 = "/mnt/user-data/uploads/c9143962-SP404MK2_PROJECT_09_b.zip"     # el del usuario con la envolvente del A01
fails = []
def check(c, m): print(("  OK   " if c else "  FALLA ") + m); (None if c else fails.append(m))
def files_of(folder, proj):
    out = {}
    for dp, _, fs in os.walk(folder):
        for f in fs:
            full = os.path.join(dp, f); rel = os.path.relpath(full, folder).replace(os.sep, "/")
            out["/SP404REMOTE///ROLAND/SP-404MKII/PROJECT_%02d/%s" % (proj, rel)] = base64.b64encode(open(full, "rb").read()).decode()
    return out
F = files_of(P1, 3)
z9 = zipfile.ZipFile(Z9)
for n in z9.namelist():
    if n.endswith("/"): continue
    rel = n.split("PROJECT_09/", 1)[1]
    F["/SP404REMOTE///ROLAND/SP-404MKII/PROJECT_09/" + rel] = base64.b64encode(z9.read(n)).decode()
INIT = open(os.path.join(HERE, "sim404.js")).read() + """
;(function(){ var F = %s; function d(s){var b=atob(s),u=new Uint8Array(b.length);for(var i=0;i<b.length;i++)u[i]=b.charCodeAt(i);return u;}
installFakeShUsb(function(sim){ Object.keys(F).forEach(function(k){ sim.addFile(k, d(F[k])); }); sim.reloadProject(); sim.names[2] = 'demo sh'; sim.names[8] = 'nueve'; }); })();
""" % json.dumps(F)
PRE = "/SP404REMOTE///ROLAND/SP-404MKII/PROJECT_03/"
with sync_playwright() as p:
    br = p.chromium.launch(args=["--autoplay-policy=no-user-gesture-required"])
    pg = br.new_page(viewport={"width": 1400, "height": 900}); errs = []
    pg.on("pageerror", lambda e: errs.append(str(e))); pg.on("dialog", lambda d: d.accept())
    pg.add_init_script(INIT); pg.goto("file://" + ROOT)
    pg.evaluate("SPL.dev.follow.on = false; SPL.dev.connect()")
    pg.wait_for_function("SPL.dev.connected() && SPL.dev.info", timeout=15000)
    pg.evaluate("(async () => { const P = await SPL.dev.openProject(3); await SPL.ui.loadProject(P); window.__ok = 1; })()")
    pg.wait_for_function("window.__ok", timeout=60000)

    print("== Guardar patrones en la SP, rápido (como la app de Roland: sin borrar el proyecto) ==")
    pg.evaluate("""(() => { const P = SPL.state.P, M = SPL.model;
      const a01 = P.patterns.find(p => p.id === 'A01'), np = M.newPattern(P, 'A08', a01); SPL.edit.copyInto(a01, np);
      const a02 = P.patterns.find(p => p.id === 'A02'); const k = Object.keys(a02.clips)[0]; a02.clips[k][0].v = 33;
      M.deletePattern(P, P.patterns.find(p => p.id === 'A06')); window.__smpl0 = Object.keys(__sim.fs).filter(k => k.indexOf('%s' + 'SMPL/') === 0).length; })()""" % PRE)
    pg.click("#btn-pat-sp")
    check(pg.is_checked("#modal .chk input"), "en la ventana de guardar, «Rápido» viene marcado")
    pg.click("#modal-foot button:has-text('Guardar en la SP')")
    pg.wait_for_function("!document.querySelector('#modal') || document.querySelector('#modal').hidden", timeout=120000)
    lg = pg.evaluate("__sim.log.filter(x => /BORRADO|RECARGADO|CARGA PTN|BORRA PTN/.test(x)).join(',')")
    check(lg == "CARGA PTN,BORRA PTN 6", "la SP cargó los patrones escritos y borró el A06, sin borrar el proyecto (%s)" % lg)
    fsr = pg.evaluate("""(() => { const pre = '%s', f = __sim.fs, Q = SPL.sp, P = SPL.state.P;
      const a2 = Q.patternToPtn(P, P.patterns.find(p => p.id === 'A02')).bytes;
      return { p8: !!f[pre + 'PTN/PTN00008.BIN'], p6: !!f[pre + 'PTN/PTN00006.BIN'], a2: Array.from(f[pre + 'PTN/PTN00002.BIN']).join() === Array.from(a2).join(),
        smpl: Object.keys(f).filter(k => k.indexOf(pre + 'SMPL/') === 0).length }; })()""" % PRE)
    check(fsr["p8"] and not fsr["p6"] and fsr["a2"], "PTN00008 nuevo, PTN00006 borrado y PTN00002 = lo editado")
    check(fsr["smpl"] == pg.evaluate("__smpl0"), "las muestras no se han vuelto a mandar (%d)" % fsr["smpl"])
    steps = pg.evaluate("SPL.steps.join(' | ')")
    check("sin borrar el proyecto" in steps and "estado del patrón A02" in steps, "el informe anota la respuesta de la SP y el estado de los patrones")
    check(pg.evaluate("SPL.dev.planSave(SPL.state.P).write.length") == 0, "después de guardar no queda nada pendiente")
    check("rápido" in pg.inner_text("#status") if pg.query_selector("#status") else True, "el aviso dice que fue rápido")
    pg.evaluate("window.__P2 = null; (async () => { window.__P2 = await SPL.dev.openProject(3); })()")
    pg.wait_for_function("window.__P2", timeout=60000)
    rr = pg.evaluate("""(() => { const P = __P2, S = SPL.sp, g = id => P.patterns.find(p => p.id === id), a1 = g('A01'), a8 = g('A08'), a2 = g('A02'); const k = Object.keys(a2.clips)[0];
      return [!!a8 && S.patSig(a8) === S.patSig(a1), !g('A06'), a2.clips[k].some(n => n.v === 33)]; })()""")
    check(rr == [True, True, True], "reabierto: A08 = A01, sin A06 y A02 con velocidad 33")

    print("== Si la SP no acepta el rápido, se hace el método completo ==")
    pg.evaluate("__sim.acFail = true; __sim.log.length = 0")
    res = pg.evaluate("""(async () => { const P = SPL.state.P; const a3 = P.patterns.find(p => p.id === 'A03'); const k = Object.keys(a3.clips)[0]; a3.clips[k][0].v = 21;
      const r = await SPL.dev.saveToSp(P); return [!!r.fast, __sim.log.filter(x => /BORRADO|RECARGADO|CARGA PTN/.test(x)).join(',')]; })()""")
    check(res[0] is False and "BORRADO 3" in res[1] and "RECARGADO 3" in res[1], "rápido rechazado → completo (%s)" % res[1])
    check("guardado rápido no ha funcionado" in pg.evaluate("SPL.steps.join(' | ')"), "el informe lo anota")
    pg.evaluate("__sim.acFail = false")

    print("== ENVELOPE y PING-PONG (PROJECT_09 del usuario: A01 con ATTACK 17 y RELEASE 12) ==")
    pg.evaluate("window.__P9 = null; (async () => { window.__P9 = await SPL.dev.openProject(9); await SPL.ui.loadProject(__P9); })()")
    pg.wait_for_function("window.__P9 && SPL.state.P === window.__P9", timeout=60000)
    env = pg.evaluate("(() => { const a = SPL.state.P.padById['A01'], b = SPL.state.P.padById['A02']; return [a.attack, a.hold, a.release, b.attack, b.hold, b.release, a.pingpong]; })()")
    check(env == [17, 100, 12, 0, 100, 0, False], "leído de la SP: A01 ATTACK 17 · HOLD 100 · RELEASE 12; A02 sin envolvente (%s)" % env)
    # editor: deslizadores
    pg.evaluate("SPL.ui.selectPad ? SPL.ui.selectPad('A01') : null")
    labels = pg.evaluate("Array.from(document.querySelectorAll('.ed-row label')).map(l => l.textContent)")
    check(all(x in labels for x in ["ATTACK", "HOLD", "RELEASE"]), "el editor del pad enseña ATTACK, HOLD y RELEASE (%s)" % [x for x in labels if x in ("ATTACK", "HOLD", "RELEASE")])
    # sonido: render de una nota con y sin envolvente
    snd = pg.evaluate("""(async () => { const P = SPL.state.P, pad = P.padById['A01']; await SPL.audio.preparePad(P, pad);
      const c = new OfflineAudioContext(1, 48000 * 3, 48000); const g = c.createGain(); g.connect(c.destination);
      function rms(buf, a, b) { const d = buf.getChannelData(0); let s = 0, n = 0; for (let i = Math.floor(a * 48000); i < Math.floor(b * 48000) && i < d.length; i++) { s += d[i] * d[i]; n++; } return Math.sqrt(s / Math.max(1, n)); }
      const save = [pad.attack, pad.hold, pad.release];
      pad.attack = 0; pad.release = 0; pad.hold = 100; SPL.audio._playNote(c, g, {}, pad, 0, 0, null, 127, true); const r0 = await c.startRendering();
      const c2 = new OfflineAudioContext(1, 48000 * 3, 48000); const g2 = c2.createGain(); g2.connect(c2.destination);
      pad.attack = 127; pad.release = 0; pad.hold = 100; SPL.audio._playNote(c2, g2, {}, pad, 0, 0, null, 127, true); const r1 = await c2.startRendering();
      const c3 = new OfflineAudioContext(1, 48000 * 3, 48000); const g3 = c3.createGain(); g3.connect(c3.destination);
      pad.attack = 0; pad.release = 0; pad.hold = 50; SPL.audio._playNote(c3, g3, {}, pad, 0, 0, null, 127, true); const r2 = await c3.startRendering();
      [pad.attack, pad.hold, pad.release] = save; const len = (pad.end - pad.start) / pad.sr;
      return { len: len, a0: rms(r0, 0, 0.05), a1: rms(r1, 0, 0.05), h0: rms(r0, len * 0.6, len * 0.9), h1: rms(r2, len * 0.6, len * 0.9) }; })()""")
    check(snd["a1"] < snd["a0"] * 0.2, "ATTACK 127 (3 s): el principio suena mucho más bajo (%.4f frente a %.4f)" % (snd["a1"], snd["a0"]))
    check(snd["h1"] < 1e-4 and snd["h0"] > 1e-3, "HOLD 50 %%: la segunda mitad no suena (%.5f frente a %.5f)" % (snd["h1"], snd["h0"]))
    pp = pg.evaluate("""(async () => { const P = SPL.state.P, pad = P.padById['A01']; pad.pingpong = true; SPL.audio.invalidate(pad); await SPL.audio.preparePad(P, pad);
      const c = new OfflineAudioContext(1, 48000 * 1, 48000); SPL.audio._playNote(c, c.destination, {}, pad, 0, 0, null, 127, true); await c.startRendering();
      const ok = !!pad.ppBuf && pad.ppBuf.length === 2 * (pad.end - pad.start); const d = pad.ppBuf.getChannelData(0), n = pad.end - pad.start, s = pad.buf.getChannelData(0);
      const mirror = Math.abs(d[n] - s[pad.end - 1]) < 1e-6 && Math.abs(d[2 * n - 1] - s[pad.start]) < 1e-6; pad.pingpong = false; return [ok, mirror]; })()""")
    check(pp == [True, True], "PING-PONG: la muestra va de S a E y vuelve (%s)" % pp)
    # enviar a la SP / guardar: palabras 15 y 22–24
    wd = pg.evaluate("""(async () => { const P = SPL.state.P, pad = P.padById['A02']; pad.attack = 40; pad.hold = 80; pad.release = 90; pad.pingpong = true; pad.reverse = true;
      const prm = SPL.dev.padParams(pad, 1, pad.frames); const out = await SPL.dev.buildProjectFiles(P, 'nueve', () => {}); const pc = out.files.find(f => f[0] === 'PADCONF.BIN')[1];
      const dv = new DataView(pc.buffer, pc.byteOffset), at = 0xA0 + 1 * 172; const w = k => dv.getUint32(at + k * 4, false);
      const a1 = 0xA0; const w1 = k => dv.getUint32(a1 + k * 4, false);
      return [prm.attack, prm.hold, prm.release, prm.playMode, w(15), w(22), w(23), w(24), w1(22), w1(23), w1(24)]; })()""")
    check(wd == [40, 80, 90, 3, 3, 40, 80, 90, 17, 100, 12], "a la SP: ATTACK/HOLD/RELEASE (params 7C–7E) y Rev Ping-Pong (3) en PADCONF; A01 conserva 17/100/12 (%s)" % wd)
    sl = pg.evaluate("""(async () => { const P = SPL.state.P, b = await SPL.model.saveZip(P), Q = await SPL.model.fromZip(await JSZip.loadAsync(b)); const a = Q.padById['A02'], c = Q.padById['A01'];
      return [a.attack, a.hold, a.release, a.pingpong, a.reverse, c.attack, c.release]; })()""")
    check(sl == [40, 80, 90, True, True, 17, 12], ".splive guarda la envolvente y el ping-pong (%s)" % sl)
    # Ableton: fundidos de One-Shot
    lv = pg.evaluate("""(async () => { const P = SPL.state.P; const blob = (await SPL.live.exportZip(P)).blob; const z = await JSZip.loadAsync(blob);
      const n = Object.keys(z.files).find(k => /\\.als$/.test(k)); const xml = new TextDecoder().decode(await SPL.als.gunzip(await z.files[n].async('uint8array')));
      const fi = [...xml.matchAll(/<FadeInTime>[\\s\\S]*?<Manual Value="([^"]+)"/g)].map(m => Number(m[1])), fo = [...xml.matchAll(/<FadeOutTime>[\\s\\S]*?<Manual Value="([^"]+)"/g)].map(m => Number(m[1]));
      const P2 = await SPL.live.importZip(await blob.arrayBuffer(), 'x.zip'); return { fi: fi, fo: fo, back: [P2.padById['A01'].attack, P2.padById['A01'].release] }; })()""")
    a17 = round(17 / 127 * 3000, 1); r12 = round(12 / 127 * 3000, 1)
    check(any(abs(x - a17) < 1 for x in lv["fi"]) and any(abs(x - r12) < 1 for x in lv["fo"]), "Ableton: fundido de entrada %.0f ms y de salida %.0f ms en el Simpler del A01" % (a17, r12))
    check(lv["back"] == [17, 12], "y al volver a abrir el zip de Live, A01 vuelve con ATTACK 17 y RELEASE 12 (%s)" % lv["back"])
    print("== Editar la envolvente arrastrando sobre la onda (como en la pantalla de la SP) ==")
    pg.evaluate("(async () => { const P = await SPL.dev.openProject(9); await SPL.ui.loadProject(P); window.__ok9 = 1; })()")
    pg.wait_for_function("window.__ok9", timeout=60000)
    pg.evaluate("document.querySelectorAll('.pad').forEach(b => { if ((b.textContent || '').trim().startsWith('1') && b.textContent.includes('Bass')) b.click(); })")
    pg.wait_for_timeout(400)
    st = pg.evaluate("SPL.steps.filter(x => /en vivo w19/.test(x))")
    check(len(st) > 0, "el informe anota lo que la SP da en vivo para cada pad (%s)" % (st[:1]))
    pg.evaluate("document.querySelector('#pad-editor .wave canvas').scrollIntoView({ block: 'center' })"); pg.wait_for_timeout(200)
    geo = pg.evaluate("""(() => { const c = document.querySelector('#pad-editor .wave canvas'), r = c.getBoundingClientRect(), pad = SPL.state.P.padById[SPL.state.padId];
      return { id: pad.id, x: r.left, y: r.top, w: r.width, h: r.height, frames: pad.frames, start: pad.start, end: pad.end, sr: pad.sr, a: pad.attack, r: pad.release, hold: pad.hold }; })()""")
    X = lambda f: geo["x"] + f / geo["frames"] * geo["w"]
    fA = geo["start"] + geo["a"] / 127 * 3 * geo["sr"]
    pg.mouse.move(X(fA), geo["y"] + geo["h"] * 0.12); pg.mouse.down(); pg.mouse.move(X(geo["start"] + 0.75 * geo["sr"]), geo["y"] + geo["h"] * 0.12, steps=5); pg.mouse.up()
    span = geo["end"] - geo["start"]; fH = geo["start"] + span * geo["hold"] / 100
    pg.mouse.move(X(fH), geo["y"] + geo["h"] * 0.32); pg.mouse.down(); pg.mouse.move(X(geo["start"] + span * 0.6), geo["y"] + geo["h"] * 0.32, steps=5); pg.mouse.up()
    after = pg.evaluate("(() => { const p = SPL.state.P.padById['%s']; return [p.attack, p.hold, p.release, document.querySelectorAll('#pad-editor .ed-sl output')[4].textContent, p.start, p.end]; })()" % geo["id"])
    check(geo["id"] == "A01" and abs(after[0] - 32) <= 1 and abs(after[1] - 60) <= 1 and after[2] == geo["r"], "arrastrando A a 0,75 s y H al 60 %%: ATTACK %d, HOLD %d (RELEASE sin tocar) y el deslizador lo sigue («%s»)" % (after[0], after[1], after[3]))
    check(after[4] == geo["start"] and after[5] == geo["end"], "S y E no se mueven al arrastrar la envolvente")
    pg.evaluate("SPL.state.P.padById['A01'].release = 25; SPL.ui.selectPad('A01')"); pg.wait_for_timeout(300)
    pg.evaluate("document.querySelector('#pad-editor .wave canvas').scrollIntoView({ block: 'center' })")
    pg.locator("#pad-editor").screenshot(path="/tmp/env_editor.png")
    print("== Exportar un patrón a MIDI (.mid), como la app de Roland ==")
    mid = pg.evaluate("""(async () => { const P = await SPL.dev.openProject(3); await SPL.ui.loadProject(P); const pat = P.patterns.find(p => p.id === 'A01');
      const r = SPL.live.patternToMidi(P, pat); let n = 0; SPL.model.liveTracks(P).forEach(T => { n += SPL.live.trackNotes(P, T, pat).length; });
      return { b: Array.from(r.bytes), notes: r.notes, expected: n, bpm: pat.bpm, ts: pat.tsNum }; })()""")
    import mido
    mf = mido.MidiFile(file=io.BytesIO(bytes(mid["b"])))
    ons = sum(1 for t in mf.tracks for m in t if m.type == "note_on" and m.velocity > 0)
    tempo = [m.tempo for t in mf.tracks for m in t if m.type == "set_tempo"]
    ts = [m.numerator for t in mf.tracks for m in t if m.type == "time_signature"]
    check(mf.type == 1 and mf.ticks_per_beat == 480 and ons == mid["notes"] == mid["expected"] and mid["notes"] > 0, "SMF tipo 1, 480 ppq, %d notas (= las del .als)" % ons)
    check(tempo and abs(mido.tempo2bpm(tempo[0]) - mid["bpm"]) < 0.01 and ts == [mid["ts"]], "tempo %.2f BPM y compás %s/x" % (mido.tempo2bpm(tempo[0]) if tempo else 0, ts))
    check(not errs, "sin errores de página: %s" % errs[:3])
    br.close()
print("\nRESULTADO:", "TODO OK" if not fails else "%d FALLOS" % len(fails))
