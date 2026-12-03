"""Cargar varios audios a la vez en pads seguidos: elegir varios en el gestor de archivos, una carpeta y arrastrar varios."""
import os, sys
from playwright.sync_api import sync_playwright
ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "index.html"))
fails = []
def check(c, m): print(("  OK   " if c else "  FALLA ") + m); (None if c else fails.append(m))
names = lambda pg: pg.evaluate("Object.fromEntries(SPL.state.P.pads.filter(SPL.model.hasSound).map(p => [p.id, p.name]))")
with sync_playwright() as p:
    b = p.chromium.launch(); pg = b.new_page(); errs = []
    pg.on("pageerror", lambda e: errs.append(str(e))); pg.on("dialog", lambda d: d.accept())
    pg.goto("file://" + ROOT)
    pg.evaluate("SPL.ui.loadProject(SPL.model.newProject('Varios'))"); pg.wait_for_function("SPL.state.P && SPL.state.pat")
    pg.evaluate("SPL.ui.selectPad('A15')")
    print("== Varios archivos (gestor de archivos) ==")
    with pg.expect_file_chooser() as fc: pg.click("#pad-editor button:has-text('Cargar audio')")
    check(fc.value.is_multiple(), "el selector deja elegir varios")
    fc.value.set_files(["/tmp/aud/10 caja.wav", "/tmp/aud/2 bombo.wav", "/tmp/aud/1 hat.wav"])
    pg.wait_for_function("SPL.state.P.pads.filter(SPL.model.hasSound).length === 3", timeout=20000)
    n = names(pg)
    check(n == {"A15": "1 hat", "A16": "2 bombo", "B01": "10 caja"}, "A15, A16 y B01 por orden de nombre (1, 2, 10): %s" % n)
    print("== Una carpeta ==")
    pg.evaluate("SPL.ui.selectPad('C01')")
    try:
        with pg.expect_file_chooser() as fc2: pg.click("#pad-editor button:has-text('Cargar carpeta')")
        fc2.value.set_files("/tmp/aud/kit")
        pg.wait_for_function("SPL.state.P.pads.filter(SPL.model.hasSound).length === 9", timeout=20000)
        n = names(pg)
        check([n.get("C0%d" % i) for i in range(1, 7)] == ["01", "02", "03", "04", "05", "06"], "carpeta (con subcarpeta, sin el .txt) → C01–C06: %s" % [n.get("C0%d" % i) for i in range(1, 7)])
    except Exception as e:
        check(False, "cargar carpeta: %s" % str(e)[:120])
    print("== Arrastrar varios encima de un pad (sustituye con aviso) ==")
    pg.evaluate("""async () => { const mk = (nm, f) => { const n = 2000, L = new Float32Array(n); for (let i = 0; i < n; i++) L[i] = 0.3 * Math.sin(i * f / 50);
        return new File([SPL.model.encodeWav16([L], 44100)], nm, { type: 'audio/wav' }); };
      const dt = new DataTransfer(); dt.items.add(mk('b.wav', 2)); dt.items.add(mk('a.wav', 1)); dt.items.add(mk('nota.txt', 1));
      const t = document.querySelector('#pad-grid .pad[data-id]'); SPL.ui.selectPad('A16');
      const tile = document.querySelector('#pad-grid .pad[data-id="A16"]'); tile.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true })); }""")
    pg.wait_for_function("SPL.state.P.padById['A16'] && SPL.state.P.padById['A16'].name === 'a' && SPL.state.P.padById['B01'] && SPL.state.P.padById['B01'].name === 'b'", timeout=20000)
    check(True, "soltar a.wav y b.wav en A16 → A16 = a, B01 = b (sustituye con aviso; el .txt se ignora)")
    check(not errs, "sin errores %s" % errs[:2])
    b.close()
print("RESULTADO:", "TODO OK" if not fails else "%d FALLAS" % len(fails))
sys.exit(1 if fails else 0)
