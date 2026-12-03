"""MIDI desde la SP-404MK2 con un Web MIDI simulado: reparto de notas medido (pad 13 = nota 12, pad 1 = 24, B1 = 40,
canal 2 = F–J), tocar y soltar (GATE), mensajes duplicados de los 2 puertos, grabar en el patrón y Start/Stop."""
import os, sys
from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.environ.get("SH_INDEX") or os.path.abspath(os.path.join(HERE, "..", "index.html"))
fails = []


def check(c, m):
    print(("  OK   " if c else "  FALLA ") + m)
    if not c:
        fails.append(m)


INIT = """
(function(){ var inp = { id: 'sp1', name: 'SP-404MKII', state: 'connected', onmidimessage: null };
  var acc = { inputs: new Map([['sp1', inp]]), outputs: new Map(), onstatechange: null };
  navigator.requestMIDIAccess = function () { return Promise.resolve(acc); };
  window.__midi = function (a) { if (inp.onmidimessage) inp.onmidimessage({ data: new Uint8Array(a) }); }; })();
"""

with sync_playwright() as p:
    br = p.chromium.launch(args=["--autoplay-policy=no-user-gesture-required"])
    pg = br.new_page(viewport={"width": 1500, "height": 950}); errs = []
    pg.on("pageerror", lambda e: errs.append(str(e)))
    pg.on("console", lambda m: errs.append(m.text) if m.type == "error" else None)
    pg.add_init_script(INIT)
    pg.goto("file://" + ROOT)
    print("== Reparto de notas (medido con la SP del usuario) ==")
    m = pg.evaluate("[SPL.midi.padFromNote(12,0), SPL.midi.padFromNote(24,0), SPL.midi.padFromNote(15,0), SPL.midi.padFromNote(40,0), SPL.midi.padFromNote(12,1), SPL.midi.padFromNote(91,0), SPL.midi.padFromNote(11,0)]")
    check(m == ["A13", "A01", "A16", "B01", "F13", "E04", None], "notas → pads %s" % m)
    inv = pg.evaluate("['A13','B01','J04','F01'].map(id => { const r = SPL.midi.noteFromPad(id); return SPL.midi.padFromNote(r.note, r.channel); })")
    check(inv == ["A13", "B01", "J04", "F01"], "ida y vuelta pad → nota → pad")
    pg.set_input_files("#file", "/tmp/PROJECT_demo_sh.zip")
    pg.wait_for_function("SPL.state.P && SPL.state.pat && !document.querySelector('#editor').hidden", timeout=60000)
    pg.click("#btn-midi")
    pg.wait_for_function("SPL.midi.input && SPL.midi.input.name === 'SP-404MKII'", timeout=5000)
    check(True, "la entrada de la SP se elige sola (por su nombre)")
    print("== Tocar ==")
    pg.evaluate("SPL.ui.selectPad('C01')")
    pg.evaluate("__midi([0x90, 12, 100]); __midi([0x90, 12, 100])")      # duplicado (2 puertos)
    pg.wait_for_timeout(60)
    st = pg.evaluate("[SPL.state.padId, SPL.audio.previewPos(SPL.state.P.padById['A13']) >= 0, SPL.midi.lastMsg]")
    check(st[0] == "A13" and st[1], "Note On de la nota 12 suena A13 y lo elige en pantalla %s" % st)
    pg.wait_for_timeout(300)
    check(pg.inner_text("#modal-body .note").startswith("Nota 12 canal 1 → pad A13"), "la ventana MIDI enseña lo último que llega")
    pg.evaluate("__midi([0x80, 12, 0])"); pg.wait_for_timeout(120)
    check(pg.evaluate("SPL.audio.previewPos(SPL.state.P.padById['A13'])") < 0, "Note Off: A13 (GATE) deja de sonar")
    pg.click("#modal-foot button:has-text('Cerrar')")
    print("== Grabar ==")
    pg.evaluate("SPL.ui.selectPad('A13')")
    n0 = pg.evaluate("(SPL.state.pat.clips.A || []).length")
    pg.click("#btn-rec")
    pg.evaluate("__midi([0xFA])"); pg.wait_for_timeout(200)
    check(pg.evaluate("SPL.audio.player.playing"), "MIDI Start (0xFA) arranca la reproducción")
    pg.evaluate("__midi([0x90, 13, 90])"); pg.wait_for_timeout(400); pg.evaluate("__midi([0x80, 13, 0])")
    rec = pg.evaluate("(() => { const l = SPL.state.pat.clips.A; const n = l[l.length - 1]; return [l.length, n.k, n.v, Math.round(n.d * 100) / 100, Math.abs(n.t / 0.25 - Math.round(n.t / 0.25)) < 1e-9]; })()")
    check(rec[0] == n0 + 1 and rec[1] == 37 and rec[2] == 90 and rec[3] >= 0.25 and rec[4], "con ● Grabar se escribe la nota de A14 (37), velocidad 90, largo y cuantizada %s" % rec)
    pg.keyboard.press("Control+z")
    check(pg.evaluate("(SPL.state.pat.clips.A || []).length") == n0, "Ctrl+Z quita la nota grabada")
    pg.evaluate("__midi([0xFC])"); pg.wait_for_timeout(100)
    check(not pg.evaluate("SPL.audio.player.playing"), "MIDI Stop (0xFC) para")
    check(not errs, "sin errores de consola/página: %s" % errs[:3])
    br.close()
print("\nRESULTADO:", "TODO OK" if not fails else "%d FALLO(S): %s" % (len(fails), fails))
sys.exit(1 if fails else 0)
