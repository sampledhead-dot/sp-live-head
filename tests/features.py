"""Guardar dentro de la app (biblioteca), exportar escenas a WAV/MP3 y exportar a Ableton Live 12."""
import sys, os, io, zipfile, subprocess, tempfile, shutil, struct
from playwright.sync_api import sync_playwright

ROOT = os.environ.get("SH_INDEX") or os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "index.html"))
ZIP = "/tmp/PROJECT_demo_sh.zip"
VALID = "/home/claude/scripts/als_validate.py"
fails = []


def check(c, m):
    print(("  OK   " if c else "  FALLA ") + m)
    if not c:
        fails.append(m)


def read_dl(dl):
    path = dl.path()
    return dl.suggested_filename, open(path, "rb").read()


with sync_playwright() as p:
    br = p.chromium.launch(args=["--autoplay-policy=no-user-gesture-required"])
    ctx = br.new_context(viewport={"width": 1500, "height": 900}, accept_downloads=True)
    errs = []
    pg = ctx.new_page()
    pg.on("pageerror", lambda e: errs.append(str(e)))
    pg.on("console", lambda m: errs.append(m.text) if m.type == "error" else None)
    pg.goto("file://" + ROOT)
    pg.set_input_files("#file", ZIP)
    pg.wait_for_function("SPL.state.P && SPL.state.pat && !document.querySelector('#editor').hidden", timeout=60000)
    n_pats = pg.evaluate("() => SPL.state.P.patterns.length")
    print("== Guardar dentro de la app ==")
    check(n_pats == 9, "proyecto de la SP con 9 patrones abierto")
    # una edición reconocible: nota nueva en A03 pista 0 y pad C01 en LOOP
    pg.evaluate("""() => { const P = SPL.state.P, pat = P.patterns.find(p => p.id === 'A03'); SPL.state.pat = pat;
      pat.clips['A'].push({t: 7.5, d: 0.25, v: 99, k: 40}); P.padById['C01'].mode = 'loop'; P.padById['C01'].dirty = true; SPL.modified = true; }""")
    pg.click("#btn-lib")
    check(pg.is_visible("#modal"), "«Mis proyectos» abre la ventana")
    pg.fill("#modal-body input[type=text]", "Prueba demo")
    pg.click("#modal-body button.primary")
    pg.wait_for_function("document.querySelector('#modal').hidden", timeout=30000)
    rec = pg.evaluate("async () => { const l = await SPL.lib.list(); return l.map(r => [r.name, r.patterns, r.pads, r.origin, r.size]); }")
    check(len(rec) == 1 and rec[0][0] == "Prueba demo" and rec[0][1] == 9, "queda guardado en la biblioteca: %s" % rec)
    check(pg.evaluate("() => SPL.modified") is False, "tras guardar ya no está «modificado»")
    # guardar de nuevo con Ctrl+S sobrescribe el mismo
    pg.keyboard.press("Control+s"); pg.wait_for_timeout(1500)
    check(pg.evaluate("async () => (await SPL.lib.list()).length") == 1, "Ctrl+S sobrescribe, no duplica")

    # abrir en otra pestaña (recarga) y recuperar
    pg2 = ctx.new_page()
    pg2.on("pageerror", lambda e: errs.append(str(e)))
    pg2.goto("file://" + ROOT)
    pg2.click("#btn-lib")
    pg2.wait_for_selector(".projitem", timeout=10000)
    pg2.click(".projitem button:has-text('Abrir')")
    pg2.wait_for_function("SPL.state.P && SPL.state.pat && !document.querySelector('#editor').hidden", timeout=60000)
    d = pg2.evaluate("""() => { const P = SPL.state.P, a = P.patterns.find(p => p.id === 'A03'); return [P.name, P.patterns.length, P.padById['C01'].mode, a.clips['A'].some(n => n.k === 40 && Math.abs(n.t - 7.5) < 1e-6 && n.v === 99), P.pads.filter(p => p.bufErr).length]; }""")
    check(d[0] == "Prueba demo" and d[1] == 9, "reabrir desde la biblioteca: nombre y 9 patrones %s" % d[:2])
    check(d[2] == "loop" and d[3] is True, "se conservan las ediciones (nota nueva y C01 en LOOP)")
    check(d[4] == 0, "las muestras suenan tras reabrir")

    print("== Exportar audio ==")
    pg2.click("#btn-wav")
    check(pg2.is_visible("#modal") and pg2.locator(".checklist label").count() == 9, "el diálogo lista las 9 escenas")
    pg2.click("button:has-text('Ninguna')")
    check(pg2.is_disabled("#btn-do-export"), "sin escenas elegidas no se puede exportar")
    for pid in ("A02", "A03"):
        pg2.check(".checklist input[value=%s]" % pid)
    pg2.fill("#modal-body input[type=number] >> nth=1", "1")      # cola 1 s (la segunda casilla numérica)
    with pg2.expect_download(timeout=120000) as dl:
        pg2.click("#btn-do-export")
    name, data = read_dl(dl.value)
    z = zipfile.ZipFile(io.BytesIO(data))
    nm = z.namelist()
    check(name.endswith(".zip") and len(nm) == 2 and all(n.endswith(".wav") for n in nm), "2 escenas → zip con 2 WAV: %s" % nm)
    w = z.read(nm[0])
    sr, ch = struct.unpack("<IH", w[24:28][:4] + b"")[0] if False else (struct.unpack("<I", w[24:28])[0], struct.unpack("<H", w[22:24])[0])
    frames = (len(w) - 44) // (2 * ch)
    check(w[:4] == b"RIFF" and sr == 44100 and ch == 2, "WAV válido 44,1 kHz estéreo")
    # A02: 8 beats a 75.3 BPM = 6.375 s (+ 1 s de cola)
    pat_secs = {n.split(" - ")[1].split(" ")[0]: (len(z.read(n)) - 44) / 4 / 44100 for n in nm}
    print("     duraciones:", {k: round(v, 3) for k, v in pat_secs.items()})
    exp = pg2.evaluate("() => Object.fromEntries(['A02','A03'].map(id => { const p = SPL.state.P.patterns.find(x => x.id === id); return [id, p.beats * 60 / p.bpm + 1]; }))")
    check(all(abs(pat_secs[k] - exp[k]) < 0.01 for k in exp), "la duración de cada WAV = compases + cola %s" % {k: round(v, 3) for k, v in exp.items()})
    peak = max(abs(x) for x in struct.unpack("<%dh" % 20000, w[44 + 2 * 44100: 44 + 2 * 44100 + 40000]))
    check(peak > 500, "el WAV tiene sonido (pico %d)" % peak)

    # MP3 de una sola escena
    pg2.click("#btn-wav")
    pg2.click("button:has-text('Solo la actual')")
    pg2.select_option("#modal-body select >> nth=0", "mp3")
    cnt = pg2.evaluate("() => [...document.querySelectorAll('.checklist input')].filter(c => c.checked).length")
    check(cnt == 1, "«Solo la actual» marca una escena")
    with pg2.expect_download(timeout=120000) as dl2:
        pg2.click("#btn-do-export")
    name2, mp3 = read_dl(dl2.value)
    check(name2.endswith(".mp3"), "una escena → archivo suelto %s" % name2)
    check(mp3[:3] == b"ID3" or (mp3[0] == 0xFF and (mp3[1] & 0xE0) == 0xE0), "cabecera MP3 válida")
    tmp = tempfile.mkdtemp(); open(os.path.join(tmp, "a.mp3"), "wb").write(mp3)
    r = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration:stream=codec_name,sample_rate,channels,bit_rate", "-of", "default=nw=1", os.path.join(tmp, "a.mp3")], capture_output=True, text=True)
    print("     ffprobe:", r.stdout.replace("\n", " | ") or r.stderr[:100])
    if r.returncode == 0:
        dur = float([l for l in r.stdout.splitlines() if l.startswith("duration=")][0].split("=")[1])
        cur = pg2.evaluate("() => { const p = SPL.state.pat; return p.beats * 60 / p.bpm + 1.5; }")
        check(abs(dur - cur) < 0.15, "el MP3 dura %.2f s (esperado %.2f)" % (dur, cur))
    # unir varias en un solo WAV
    pg2.click("#btn-wav")
    pg2.click("button:has-text('Todas')")
    pg2.check("#modal-body label:has-text('Unir') input")
    with pg2.expect_download(timeout=180000) as dl3:
        pg2.click("#btn-do-export")
    name3, wj = read_dl(dl3.value)
    check(name3.endswith(".wav") and wj[:4] == b"RIFF", "unir las 9 escenas → un solo WAV (%s, %.1f s)" % (name3, (len(wj) - 44) / 4 / 44100))

    print("== Exportar a Ableton Live 12 ==")
    with pg2.expect_download(timeout=120000) as dl4:
        pg2.click("#btn-live")
    name4, lz = read_dl(dl4.value)
    check(name4.endswith(".zip"), "descarga %s" % name4)
    tmpd = tempfile.mkdtemp(); zipfile.ZipFile(io.BytesIO(lz)).extractall(tmpd)
    als = [os.path.join(dp, f) for dp, _, fs in os.walk(tmpd) for f in fs if f.endswith(".als")]
    rr = subprocess.run(["python3", "-I", VALID, als[0]], capture_output=True, text=True)
    check(rr.returncode == 0 and "FALLO" not in rr.stdout, "el .als exportado pasa el validador %s" % rr.stdout[-120:])
    check(any(n.endswith(".wav") for n in zipfile.ZipFile(io.BytesIO(lz)).namelist()), "el zip lleva las muestras")

    print("== Archivo del proyecto (.splive), proyecto nuevo y compatibilidad v1.1 ==")
    with pg2.expect_download(timeout=60000) as dl5:
        pg2.evaluate("() => { const it = [...document.querySelectorAll('.shm-it')]; return it.length; }")
        pg2.click("#btn-menu"); pg2.click(".shm summary:has-text('Proyecto')") if not pg2.is_visible(".shm-it:has-text('Descargar archivo')") else None
        pg2.click(".shm-it:has-text('Descargar archivo del proyecto')")
    name5, sp = read_dl(dl5.value)
    check(name5.endswith(".splive") and zipfile.ZipFile(io.BytesIO(sp)).read("project.json")[:1] == b"{", "menú ☰ → descargar .splive (%s, %d KB)" % (name5, len(sp) // 1024))
    pg3 = ctx.new_page(); pg3.on("pageerror", lambda e: errs.append(str(e))); pg3.on("dialog", lambda d: d.accept())
    pg3.goto("file://" + ROOT)
    open("/tmp/reabrir.splive", "wb").write(sp)
    pg3.set_input_files("#file", "/tmp/reabrir.splive")
    pg3.wait_for_function("SPL.state.P && SPL.state.pat && !document.querySelector('#editor').hidden", timeout=60000)
    same = pg3.evaluate("""() => { const P = SPL.state.P, a = P.patterns.find(p => p.id === 'A03'); return [P.patterns.length, P.padById['C01'].mode, a.clips['A'].some(n => n.k === 40 && Math.abs(n.t - 7.5) < 1e-6), P.pads.filter(p => p.buf).length]; }""")
    check(same == [9, "loop", True, 20], "abrir el .splive descargado recupera todo %s" % same)
    # proyecto nuevo + cargar un audio en un pad (WAV generado)
    import struct, math
    sr = 44100; n = sr // 2
    pcm = b"".join(struct.pack("<h", int(12000 * math.sin(2 * math.pi * 220 * i / sr))) for i in range(n))
    wav = b"RIFF" + struct.pack("<I", 36 + len(pcm)) + b"WAVEfmt " + struct.pack("<IHHIIHH", 16, 1, 1, sr, sr * 2, 2, 16) + b"data" + struct.pack("<I", len(pcm)) + pcm
    open("/tmp/la.wav", "wb").write(wav)
    pg3.click("#btn-menu"); pg3.wait_for_selector(".shm-ov.on")
    if not pg3.is_visible(".shm-it:has-text('Proyecto nuevo')"): pg3.click(".shm summary:has-text('Proyecto')")
    pg3.click(".shm-it:has-text('Proyecto nuevo')")
    pg3.wait_for_function("SPL.state.P && SPL.state.P.name === 'Proyecto nuevo'", timeout=10000)
    pg3.evaluate("SPL.ui.selectPad('B03')")
    pg3.wait_for_selector("#pad-editor button:has-text('Cargar audio')")
    with pg3.expect_file_chooser() as fc:
        pg3.click("#pad-editor button:has-text('Cargar audio')")
    fc.value.set_files("/tmp/la.wav")
    pg3.wait_for_function("SPL.state.P.padById['B03'] && SPL.state.P.padById['B03'].buf", timeout=10000)
    b3 = pg3.evaluate("(() => { const p = SPL.state.P.padById['B03']; return [p.name, p.frames, p.sr, p.ch, SPL.state.P.tracks.map(t => t.idx)]; })()")
    check(b3 == ["la", n, sr, 1, ["B"]], "proyecto nuevo + cargar un WAV en B03 (sin remuestrear) crea la pista Banco B %s" % b3)
    # biblioteca con un registro de la v1.1 (zip de Live, sin kind)
    pg3.evaluate("""async () => { const r = await SPL.live.exportZip(SPL.state.P); await SPL.lib.put({ id: 'viejo', name: 'De la v1.1', savedAt: Date.now(), size: r.blob.size, origin: 'Ableton Live', patterns: 1, pads: 1, blob: r.blob }); SPL.modified = false; }""")
    pg3.click("#btn-lib"); pg3.wait_for_selector(".projitem:has-text('De la v1.1')")
    pg3.click(".projitem:has-text('De la v1.1') button:has-text('Abrir')")
    pg3.wait_for_function("SPL.state.P && SPL.state.P.name === 'De la v1.1' && SPL.state.P.padById['B03']", timeout=20000)
    check(pg3.evaluate("SPL.state.P.padById['B03'].frames") == n, "un proyecto guardado con la v1.1 (zip de Live) se sigue abriendo")
    pg3.evaluate("SPL.lib.del('viejo')"); pg3.close()

    print("== Borrar de la biblioteca ==")
    pg2.click("#btn-lib")
    pg2.wait_for_selector(".projitem")
    pg2.click(".projitem button.danger"); pg2.click(".projitem button.danger")
    pg2.wait_for_timeout(600)
    check(pg2.evaluate("async () => (await SPL.lib.list()).length") == 0, "borrar (con confirmación) vacía la biblioteca")
    pg2.screenshot(path="/tmp/shot_lib.png")
    check(not errs, "sin errores de consola/página: %s" % errs[:3])
    br.close()
print("\nRESULTADO:", "TODO OK" if not fails else "%d FALLO(S): %s" % (len(fails), fails))
sys.exit(1 if fails else 0)
