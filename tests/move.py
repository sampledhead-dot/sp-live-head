"""26.12.97 · Exportar a Ableton Move (js/move.js + SH.move) en SP Live Head y MPC-Head, desde la ventana de la app.
Proyecto sintético con de todo: ONE SHOT, GATE, LOOP, reverse, ping-pong, ATTACK/RELEASE, STRETCH, tono, panorama, grupos de silencio,
un canal de 20 pads, un pad cromático y 10 patrones con dos tempos. Escribe en /tmp/move_test/ el .ablbundle de cada app y el WAV
del primer patrón tal como suena en la app, para compararlo con el Move (MoveLab)."""
import os, io, json, zipfile, base64
from playwright.sync_api import sync_playwright
HERE = os.path.dirname(os.path.abspath(__file__)); OUT = "/tmp/move_test"; os.makedirs(OUT, exist_ok=True)
APPS = (("sp", "SP Live Head", os.path.join(HERE, "..", "index.html")), ("mpc", "MPC-Head", os.path.join(HERE, "..", "..", "mpc-head", "index.html")))
fails = []
def check(c, m): print(("  OK   " if c else "  FALLA ") + m); (None if c else fails.append(m))
MAKE = """async () => { const M = SPL.model, P = M.newProject('Prueba Move'), sr = 44100; P.patterns = []; let r = 7; const rnd = () => (r = r * 16807 % 2147483647) / 1073741824 - 1;
  const tone = (f, s, k) => { const n = Math.round(s * sr), a = new Float32Array(n), b = new Float32Array(n); for (let i = 0; i < n; i++) { const t = i / sr; a[i] = .6 * Math.sin(2 * Math.PI * f * t) * Math.exp(-t * k); b[i] = a[i] * .9; } return [a, b]; };
  const noise = (s, k) => { const n = Math.round(s * sr), a = new Float32Array(n); for (let i = 0; i < n; i++) a[i] = .5 * rnd() * Math.exp(-i / sr * k); return [a, a.slice()]; };
  const add = (id, ch, o) => { const p = M.newPad(P, id); M.setPadAudio(p, { channels: ch, sampleRate: sr, numberOfChannels: 2 }, id + ' son'); Object.assign(p, o || {}); if (!p.end) p.end = p.frames; return p; };
  add('A01', tone(55, .5, 7)); add('A02', noise(.3, 14), { pan: -20 }); add('A03', noise(.1, 50), { mute: 1, level: M.dbLevel(-6) }); add('A04', noise(.6, 5), { mute: 1, level: M.dbLevel(-6) });
  add('B01', tone(220, 1.2, 1), { gate: true }); add('B02', tone(330, .4, 6), { reverse: true, pitch: 3, fine: 20 }); add('B05', tone(440, 1, 0), { attack: 10, release: 20 }); add('B06', tone(110, .5, 0), { loop: true, gate: true, level: M.dbLevel(-9) });
  add('C01', noise(1, 6), { stretch: { beats: 2 } }); add('D01', tone(261.63, .8, 2), { chromatic: true });
  for (let i = 1; i <= 16; i++) add('E' + String(i).padStart(2, '0'), tone(300 + i * 40, .2, 9), { group: 'Muchos' }); for (let i = 1; i <= 4; i++) add('F0' + i, tone(100 + i * 40, .2, 9), { group: 'Muchos' });
  const k = id => M.padNote(P.padById[id].index);
  for (let q = 1; q <= 10; q++) { const id = 'A' + String(q).padStart(2, '0'); M.newPattern(P, id, null); const pat = P.patterns.find(x => x.id === id); pat.beats = 8; pat.bpm = q === 9 ? 140 : 96;
    const C = pat.clips = { A: [], B: [], C: [], E: [], F: [], D01: [] };
    for (let b = 0; b < 8; b++) { if (b % 2 === 0) C.A.push({ t: b, d: .5, v: 120, k: k('A01') }); else C.A.push({ t: b, d: .5, v: 100, k: k('A02') }); C.A.push({ t: b, d: .2, v: 90, k: k('A03') }); C.A.push({ t: b + .5, d: .2, v: 60 + b * 6, k: k('A04') }); }
    C.B.push({ t: 0, d: 1, v: 100, k: k('B01') }, { t: 2, d: .3, v: 100, k: k('B02') }, { t: 3, d: .5, v: 100, k: k('B05') }, { t: 5, d: 2, v: 110, k: k('B06') }); C.C.push({ t: 4, d: 1, v: 100, k: k('C01') });
    C.D01.push({ t: 0, d: .5, v: 90, k: 60 }, { t: 1, d: .5, v: 90, k: 63 }, { t: 6, d: 1, v: 90, k: 67 }); if (q === 2) { C.E.push({ t: 0, d: .5, v: 90, k: k('E01') }); C.F.push({ t: 1, d: .5, v: 90, k: k('F02') }); } }
  M.tracks(P); await SPL.ui.loadProject(P); await SPL.audio.prepareAll(P); return P.pads.length + ' pads, ' + P.patterns.length + ' patrones'; }"""
with sync_playwright() as pw:
    br = pw.chromium.launch(args=["--autoplay-policy=no-user-gesture-required"])
    for key, app, path in APPS:
        print("== %s ==" % app)
        ctx = br.new_context(viewport={"width": 412, "height": 915} if key == "mpc" else {"width": 1400, "height": 900}, accept_downloads=True); pg = ctx.new_page(); errs = []
        pg.on("pageerror", lambda e: errs.append(str(e))); pg.goto("file://" + os.path.abspath(path)); pg.wait_for_timeout(500)
        print("  ", pg.evaluate(MAKE))
        pg.evaluate("SPL.ui.exportMove()"); pg.wait_for_selector("#move-go")
        s = pg.inner_text("#move-sum"); check(pg.is_checked("#move-pack"), "propone juntar pads (hay más de 4 pistas): «%s»" % s)
        pg.screenshot(path=OUT + "/ventana_%s.png" % key)
        w = pg.evaluate("[document.querySelector('.modal-box').scrollWidth, document.querySelector('.modal-box').clientWidth]"); check(w[0] <= w[1] + 1, "la ventana no se sale por los lados %s" % w)
        pats = pg.locator(".checklist").nth(0).locator("input"); check(sum(pats.nth(i).is_checked() for i in range(pats.count())) == 8, "8 patrones marcados de 10")
        pats.nth(9).click(); check(not pats.nth(9).is_checked(), "no deja marcar un noveno")
        for pack in (True, False):
            if pg.locator("#move-go").count() == 0: pg.evaluate("SPL.ui.exportMove()"); pg.wait_for_selector("#move-go")
            pg.set_checked("#move-pack", pack)
            with pg.expect_download(timeout=120000) as d: pg.click("#move-go")
            f = "%s/%s_%s.ablbundle" % (OUT, key, "junto" if pack else "bancos"); d.value.save_as(f); z = zipfile.ZipFile(f); S = json.loads(z.read("Song.abl"))
            check(d.value.suggested_filename == "Prueba Move.ablbundle" and z.namelist()[-2:] == ["Song.abl", "BundleInfo.json"], "%s: %d archivos, tempo %s" % (d.value.suggested_filename, len(z.namelist()), S["tempo"]))
            info = [(t["devices"][0]["name"], [c["clip"]["name"] for c in t["clipSlots"] if c["clip"]], sum(len(c["clip"]["notes"]) for c in t["clipSlots"] if c["clip"])) for t in S["tracks"]]
            for i in info: print("      ", i)
            check(len(S["tracks"]) == 4 and S["tempo"] == 96 and [x["name"] for x in S["scenes"]][0] == "A01", "4 pistas, tempo 96, escenas con el nombre del patrón")
            check(sum(bool(c["clip"] and c["clip"]["isPlaying"]) for t in S["tracks"] for c in t["clipSlots"]) >= 2, "arranca con el primer patrón")
            pg.wait_for_timeout(200)
        print("  ", pg.inner_text("#status") if pg.locator("#status").count() else "")
        b = pg.evaluate("""async () => { const P = SPL.state.P, b = await SPL.audio.renderPattern(P, P.patterns[0], 1, 0, true), u = new Uint8Array(await SPL.audio.encodeWav(b).arrayBuffer()); let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(s); }""")
        open("%s/%s_app.wav" % (OUT, key), "wb").write(base64.b64decode(b)); check(not errs, "sin errores de página %s" % errs[:3]); ctx.close()
    br.close()
print("FALLOS: %d" % len(fails) if fails else "TODO BIEN"); raise SystemExit(1 if fails else 0)
