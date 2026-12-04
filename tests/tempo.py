"""26.12.16 · Tempo como en la SP-404MK2 (manual v5.50, p. 89–91): cada banco A–J con su tempo, común a todos sus patrones;
A y F (mismo botón) con tempos propios; TEMPO SEL = PROJECT; leer, editar, copiar, guardar (.splive), Live, enviar y guardar en
la SP, y tempo cambiado en la propia SP. SP simulada (tests/sim404.js)."""
import os, sys, io, json, base64, zipfile, gzip, re, struct, shutil
from playwright.sync_api import sync_playwright
HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, "..", "index.html"))
P1 = "/tmp/spin/PROJECT_demo_sh/PROJECT_demo sh"
fails = []
def check(c, m): print(("  OK   " if c else "  FALLA ") + m); (None if c else fails.append(m))
def files_of(folder, proj):
    out = {}
    for dp, _, fs in os.walk(folder):
        for f in fs:
            full = os.path.join(dp, f); rel = os.path.relpath(full, folder).replace(os.sep, "/")
            out["/SP404REMOTE///ROLAND/SP-404MKII/PROJECT_%02d/%s" % (proj, rel)] = base64.b64encode(open(full, "rb").read()).decode()
    return out
# copia del demo con TEMPO SEL = PROJECT (bit 16 de la palabra 0) y tempo del proyecto 100
SELP = "/tmp/tempo_sel/PROJECT_demo sh"
shutil.rmtree("/tmp/tempo_sel", ignore_errors=True); shutil.copytree(P1, SELP)
pc = bytearray(open(SELP + "/PADCONF.BIN", "rb").read()); struct.pack_into(">I", pc, 0x10, (1 << 16) | 10000); open(SELP + "/PADCONF.BIN", "wb").write(pc)
shutil.make_archive("/tmp/tempo_sel_zip", "zip", "/tmp/tempo_sel")
F = files_of(P1, 3)
INIT = open(os.path.join(HERE, "sim404.js")).read() + """
;(function(){ var F = %s; function d(s){var b=atob(s),u=new Uint8Array(b.length);for(var i=0;i<b.length;i++)u[i]=b.charCodeAt(i);return u;}
installFakeShUsb(function(sim){ Object.keys(F).forEach(function(k){ sim.addFile(k, d(F[k])); }); sim.reloadProject(); sim.names[2] = 'demo sh'; window.__simReady = true; }); })();
""" % json.dumps(F)
def selTempo(pg, v):
    if not pg.is_visible("#tempo-sel"): pg.click("#btn-tmore")
    pg.select_option("#tempo-sel", v)
def tempos(pg): return pg.evaluate("Object.fromEntries(SPL.state.P.patterns.map(p => [p.id, p.bpm]))")
def scenes(pg):
    b64 = pg.evaluate("""async () => { const r = await SPL.live.exportZip(SPL.state.P); const a = new Uint8Array(await r.blob.arrayBuffer());
      let s = ''; for (let i = 0; i < a.length; i += 0x8000) s += String.fromCharCode.apply(null, a.subarray(i, i + 0x8000)); return btoa(s); }""")
    z = zipfile.ZipFile(io.BytesIO(base64.b64decode(b64))); xml = gzip.decompress(z.read([n for n in z.namelist() if n.endswith(".als")][0])).decode()
    out = {}
    for sc in re.findall(r'<Scene Id="\d+">[\s\S]*?</Scene>', xml):
        nm = re.search(r'<Name Value="([^"]*)"', sc).group(1); t = float(re.search(r'<Tempo Value="([^"]*)"', sc).group(1))
        if nm != "(vacia)": out[nm[:3]] = round(t, 2)
    return out, b64
with sync_playwright() as p:
    br = p.chromium.launch(args=["--autoplay-policy=no-user-gesture-required"])
    ctx = br.new_context(viewport={"width": 412, "height": 860}, accept_downloads=True)
    pg = ctx.new_page(); errs = []
    pg.on("pageerror", lambda e: errs.append(str(e))); pg.on("dialog", lambda d: d.accept())
    pg.add_init_script(INIT)
    pg.goto("file://" + ROOT)
    print("== Leer el proyecto de la SP (demo: A 75,3 · B 90 · C 90,6 · F 90) ==")
    pg.set_input_files("#file", "/mnt/user-data/uploads/6cfbf003-PROJECT_demo_sh.zip")
    pg.wait_for_function("SPL.state.P && SPL.state.pat", timeout=60000)
    T = pg.evaluate("SPL.state.P.tempo")
    check([round(x, 2) for x in T["banks"]] == [75.3, 90, 90.6, 90, 90, 90, 90, 90, 90, 90] and T["sel"] == "bank" and T["project"] == 90, "10 tempos de banco, proyecto 90, TEMPO SEL = banco: %s" % T)
    t = tempos(pg)
    check(all(abs(v - 75.3) < 0.01 for k, v in t.items() if k[0] == "A") and t["B01"] == 90 and abs(t["C01"] - 90.6) < 0.01, "patrones al tempo de su banco: %s" % t)
    print("== Editar el tempo: es del banco ==")
    pg.evaluate("SPL.ui.view && SPL.ui.view('pats')")
    check("banco A" in pg.inner_text("#bpm-scope"), "el campo dice de qué banco es: «%s»" % pg.inner_text("#bpm-scope"))
    check("Banco A: 75.3 BPM" in pg.inner_text("#pat-tempo"), "línea bajo los bancos de patrones: «%s»" % pg.inner_text("#pat-tempo"))
    pg.fill("#bpm", "80"); pg.press("#bpm", "Enter")
    t = tempos(pg)
    check(all(v == 80 for k, v in t.items() if k[0] == "A") and t["B01"] == 90 and abs(t["C01"] - 90.6) < 0.01, "80 en A01 → los 7 patrones de A a 80; B y C igual: %s" % t)
    check(pg.evaluate("SPL.state.P.tempo.banks[5]") == 90, "F (mismo botón que A) mantiene su tempo: 90")
    # deshacer una edición de notas no devuelve el tempo viejo
    pg.evaluate("""() => { const P = SPL.state.P, pat = SPL.state.pat, b = SPL.edit.snapshot(pat); pat.clips.A = (pat.clips.A || []).slice(1); SPL.edit.commit(pat, b); document.getElementById('btn-undo').click(); }""")
    check(pg.evaluate("SPL.state.pat.bpm") == 80, "deshacer notas no cambia el tempo del banco")
    sc, _ = scenes(pg)
    check(sc.get("A01") == 80 and sc.get("A07") == 80 and sc.get("B01") == 90 and sc.get("C01") == 90.6, "Live: cada escena al tempo de su banco %s" % sc)
    print("== Copiar un patrón a otro banco ==")
    r = pg.evaluate("""() => { const M = SPL.model, P = SPL.state.P, src = M.patternById(P, 'A01');
      const a = M.newPattern(P, 'F01', src); SPL.edit.copyInto(src, a); a.bpm = M.tempoOf(P, 'F'); return [a.bpm, P.tempo.banks[5]]; }""")
    check(r == [90, 90], "un patrón nuevo en F toma el tempo de F: %s" % r)
    pg.evaluate("() => { const M = SPL.model, P = SPL.state.P; M.deletePattern(P, M.patternById(P, 'F01')); }")
    # duplicar con el botón cuando el banco A está lleno → va al siguiente banco libre; aquí: en un banco vacío toma el tempo del patrón
    pg.evaluate("""() => { const M = SPL.model, P = SPL.state.P; for (let i = 8; i <= 16; i++) { const id = 'A' + String(i).padStart(2, '0'); if (!M.patternById(P, id)) M.newPattern(P, id, null); } SPL.ui.fullRefresh(); }""")
    pg.evaluate("() => { const P = SPL.state.P; P.patterns.filter(p => p.id[0] === 'B').forEach(p => SPL.model.deletePattern(P, p)); }")
    pg.evaluate("SPL.ui.selectPattern(SPL.model.patternById(SPL.state.P, 'A01'))")
    pg.evaluate("document.getElementById('btn-pat-dup').click()")
    r = pg.evaluate("[SPL.state.pat.id, SPL.state.pat.bpm, SPL.state.P.tempo.banks[1]]")
    check(r == ["B01", 80, 80], "duplicar A01 en el banco B vacío: el banco B pasa a 80 (suena igual): %s" % r)
    pg.evaluate("SPL.ui.selectPattern(SPL.model.patternById(SPL.state.P, 'C01'))")
    pg.evaluate("document.getElementById('btn-pat-dup').click()")
    r = pg.evaluate("[SPL.state.pat.id, SPL.state.pat.bpm]")
    check(r[0][0] == "C" and abs(r[1] - 90.6) < 0.01, "duplicar dentro de C: mismo tempo de C %s" % r)
    print("== Guardar en la app (.splive) ==")
    r = pg.evaluate("""async () => { const b = await SPL.model.saveZip(SPL.state.P); const z = await JSZip.loadAsync(await b.arrayBuffer()); const P = await SPL.model.fromZip(z); return [P.tempo, P.patterns.find(p => p.id === 'A03').bpm]; }""")
    check(r[0]["banks"][0] == 80 and r[0]["banks"][1] == 80 and r[1] == 80, "el .splive guarda los 10 tempos: %s" % r[0]["banks"])
    r = pg.evaluate("""async () => { const P = SPL.model.newProject('x'); P.tempo = undefined; P.patterns = [{ id: 'A01', bpm: 100, tsNum: 4, tsDen: 4, beats: 8, clips: {} }, { id: 'A02', bpm: 120, tsNum: 4, tsDen: 4, beats: 8, clips: {} }, { id: 'F01', bpm: 70, tsNum: 4, tsDen: 4, beats: 8, clips: {} }];
      P.warnings = []; SPL.model.ensureTempo(P); return [P.patterns.map(p => p.bpm), P.tempo.banks[0], P.tempo.banks[5], P.warnings.join(' ')]; }""")
    check(r[0] == [100, 100, 70] and r[1] == 100 and r[2] == 70 and "A02 120 → 100" in r[3], "proyecto antiguo con tempos distintos en un banco: se igualan con aviso; F con el suyo: %s" % r)
    pg.fill("#bpm", "88"); pg.evaluate("SPL.ui.selectPattern(SPL.model.patternById(SPL.state.P, 'A01'))"); pg.evaluate("document.getElementById('bpm').blur()")
    check(pg.evaluate("SPL.state.P.tempo.banks[2]") > 90.5, "escribir en el campo y cambiar de patrón sin confirmar no cambia otro banco (C sigue en 90,6)")
    print("== TEMPO SEL = PROJECT ==")
    selTempo(pg, "project")
    t = tempos(pg)
    check(all(v == 90 for v in t.values()), "con PROJECT todos los patrones al tempo del proyecto (90)")
    pg.fill("#bpm", "95"); pg.press("#bpm", "Enter")
    t = tempos(pg)
    check(all(v == 95 for v in t.values()) and pg.evaluate("SPL.state.P.tempo.project") == 95 and pg.evaluate("SPL.state.P.tempo.banks[0]") == 80, "cambiar el tempo cambia el del proyecto (95); los de banco se guardan (A 80)")
    check("proyecto" in pg.inner_text("#bpm-scope"), "el campo dice «proyecto»")
    selTempo(pg, "bank")
    check(pg.evaluate("SPL.model.patternById(SPL.state.P, 'A01').bpm") == 80 and pg.evaluate("SPL.model.patternById(SPL.state.P, 'C01').bpm") > 90.5, "volver a «cada banco»: A 80, C 90,6")
    # archivo de la SP con TEMPO SEL = PROJECT
    pg.set_input_files("#file", "/tmp/tempo_sel_zip.zip")
    pg.wait_for_function("SPL.state.P && SPL.state.P.tempo && SPL.state.P.tempo.sel === 'project'", timeout=60000)
    t = tempos(pg)
    check(all(v == 100 for v in t.values()) and "TEMPO SEL" in " ".join(pg.evaluate("SPL.state.P.warnings")), "proyecto de la SP con TEMPO SEL = PROJECT (100): todos a 100 y aviso")
    sc, _ = scenes(pg)
    check(set(sc.values()) == {100.0}, "Live: todas las escenas a 100 %s" % sc)
    print("== Proyecto para la SP generado por la app ==")
    r = pg.evaluate("""async () => { const P = SPL.state.P; P.tempo.sel = 'bank'; P.tempo.banks[5] = 123.4; SPL.model.syncTempos(P); const b = await SPL.dev.buildProjectFiles(P, 'T');
      const pc = b.files.find(f => f[0] === 'PADCONF.BIN')[1], dv = new DataView(pc.buffer, pc.byteOffset); const w = i => dv.getUint32(0x10 + i * 4, false);
      return { w0: w(0), banks: [0,1,2,5].map(k => ((w(12 + k) >>> 1) & 0xFFFF) / 100) }; }""")
    check(r["w0"] == 10000 and r["banks"] == [75.3, 90, 90.6, 123.4], "PADCONF: proyecto 100 con TEMPO SEL = banco y A 75,3 · B 90 · C 90,6 · F 123,4: %s" % r)
    r = pg.evaluate("""async () => { const P = SPL.state.P; P.tempo.sel = 'project'; const b = await SPL.dev.buildProjectFiles(P, 'T');
      const pc = b.files.find(f => f[0] === 'PADCONF.BIN')[1]; return new DataView(pc.buffer, pc.byteOffset).getUint32(0x10, false); }""")
    check(r == (1 << 16) | 10000, "PADCONF con TEMPO SEL = PROJECT: bit 16 puesto (%x)" % r)

    print("== SP por USB ==")
    pg2 = ctx.new_page(); pg2.on("pageerror", lambda e: errs.append(str(e))); pg2.on("dialog", lambda d: d.accept())
    pg2.add_init_script(INIT); pg2.goto("file://" + ROOT)
    pg2.evaluate("SPL.dev.follow.on = true; SPL.dev.follow.project = true; SPL.dev.follow.edit = true; SPL.dev.connect()")
    pg2.wait_for_function("SPL.dev.connected() && SPL.dev.info", timeout=15000)
    pg2.evaluate("(async () => { const P = await SPL.dev.openProject(3); await SPL.ui.loadProject(P); })()")
    pg2.wait_for_function("SPL.state.P && SPL.state.P.fromDevice", timeout=60000); pg2.wait_for_timeout(300)
    check(abs(pg2.evaluate("SPL.state.P.tempo.banks[0]") - 75.3) < 0.01 and pg2.evaluate("SPL.state.P.tempo.project") == 90, "abierto por USB: A 75,3 y proyecto 90")
    pg2.fill("#bpm", "82"); pg2.press("#bpm", "Enter"); pg2.evaluate("SPL.dev.liveIdle()"); pg2.wait_for_timeout(300)
    check(pg2.evaluate("(__sim.settings[12] >>> 1) & 0xFFFF") == 8200 and pg2.evaluate("(__sim.settings[17] >>> 1) & 0xFFFF") == 9000, "en la SP: banco A 82, banco F sigue en 90")
    selTempo(pg2, "project"); pg2.wait_for_timeout(300)
    check(pg2.evaluate("(__sim.settings[0] >>> 16) & 1") == 1, "TEMPO SEL = PROJECT mandado a la SP (parámetro 0B)")
    pg2.fill("#bpm", "97"); pg2.press("#bpm", "Enter"); pg2.wait_for_timeout(300)
    check(pg2.evaluate("__sim.settings[0] & 0xFFFF") == 9700, "tempo del proyecto 97 en la SP (parámetro 0A)")
    selTempo(pg2, "bank"); pg2.wait_for_timeout(300)
    # tempo cambiado en la propia SP (banco C a 101): llega con el aviso 7D de un golpe de pad
    pg2.evaluate("""() => { const s = __sim; s.settings[14] = (10100 << 1); const a = new Uint8Array(147); a[0] = 0x7D; a[1] = s.project;
      const le = v => [v & 255, v >>> 8 & 255, v >>> 16 & 255, v >>> 24 & 255]; for (let w = 0; w < 28; w++) a.set(le(s.settings[w] >>> 0), 3 + w * 4); s.out(5, a); }""")
    pg2.wait_for_timeout(500)
    check(pg2.evaluate("SPL.model.patternById(SPL.state.P, 'C01').bpm") == 101 and pg2.evaluate("SPL.state.P.tempo.banks[2]") == 101, "tempo del banco C cambiado en la SP → la app lo sigue (101)")
    # guardar en la SP: los tempos van al PADCONF
    pg2.evaluate("() => { SPL.state.P.tempo.banks[5] = 111; }")
    plan = pg2.evaluate("SPL.dev.planSave(SPL.state.P)")
    check(plan["tempos"] == {"5": 111} or plan["tempos"] == {5: 111}, "plan de guardar: solo el tempo de F (111): %s" % plan["tempos"])
    pg2.evaluate("(async () => { await SPL.dev.saveToSp(SPL.state.P, null, { fast: false }); window.__saved = 1; })()")
    pg2.wait_for_function("window.__saved", timeout=60000)
    r = pg2.evaluate("""(() => { const f = Object.keys(__sim.fs).find(k => /PROJECT_03\\/PADCONF.BIN$/.test(k)); const u = __sim.fs[f], dv = new DataView(u.buffer, u.byteOffset);
      return [0,2,5].map(k => ((dv.getUint32(0x40 + 4 * k, false) >>> 1) & 0xFFFF) / 100).concat([dv.getUint32(0x10, false) & 0x1FFFF]); })()""")
    check(r[:3] == [82, 101, 111], "guardado en la SP: A 82 · C 101 · F 111 en PADCONF: %s" % r)
    pg.screenshot(path="/tmp/tempo_mobile.png")
    check(not errs, "sin errores de página: %s" % errs[:3])
    br.close()
print("\nRESULTADO:", "TODO OK" if not fails else "%d FALLOS" % len(fails))
sys.exit(1 if fails else 0)
