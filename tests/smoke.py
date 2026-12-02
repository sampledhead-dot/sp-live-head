import sys, json, time
from playwright.sync_api import sync_playwright
ROOT = "/home/claude/sp-live-head/www/index.html"
ZIP = sys.argv[1] if len(sys.argv) > 1 else "/home/claude/test_zips/SP404 demo 3 v12.zip"
with sync_playwright() as p:
    b = p.chromium.launch(args=["--autoplay-policy=no-user-gesture-required"])
    pg = b.new_page(viewport={"width": 1500, "height": 900})
    errs = []
    pg.on("pageerror", lambda e: errs.append(str(e)))
    pg.on("console", lambda m: errs.append("console." + m.type + ": " + m.text) if m.type == "error" else None)
    pg.goto("file://" + ROOT)
    pg.set_input_files("#file", ZIP)
    pg.wait_for_function("document.querySelector('#editor') && !document.querySelector('#editor').hidden", timeout=30000)
    pg.wait_for_timeout(500)
    info = pg.evaluate("""() => { const S = SH.state, P = S.P; return {
      name: P.name, tracks: P.tracks.map(t => [t.idx, t.name, t.kind, t.bank, t.padId]),
      pads: P.pads.map(p => [p.id, p.name, p.mode, p.reverse, p.chromatic, !!p.buf, p.bufErr]),
      pats: P.patterns.map(q => [q.id, q.bpm, q.tsNum + '/' + q.tsDen, q.beats, Object.keys(q.clips).map(k => q.clips[k].length)]),
      warnings: P.warnings, sel: S.pat && S.pat.id } }""")
    print(json.dumps(info, ensure_ascii=False, indent=1))
    pg.screenshot(path="/tmp/shot1.png")
    print("ERRS", errs)
    b.close()
