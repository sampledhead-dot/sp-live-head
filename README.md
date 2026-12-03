# SP Live Head

Secuenciador sencillo al estilo **Roland SP-404MK2**: abre un proyecto de la SP-404MK2 (carpeta o zip), lo edita, lo guarda en la app, exporta escenas a WAV/MP3 y exporta a Ableton Live 12.

- 10 bancos de pads (A–J) × 16 pads · 10 bancos de patrones × 16 huecos.
- Pistas tipo Drum Rack (un banco) o cromáticas (un pad tocado como Simpler).
- Edición: dibujar, mover, alargar y borrar notas; velocidad; ONE SHOT / GATE / LOOP y REVERSE por pad; tempo, compás, compases, rejilla, cuantizar y swing; reproducir; exportar WAV.

## Usar
- **En línea (GitHub Pages):** https://sampledhead-dot.github.io/sp-live-head/ (abre `www/index.html`).
- **Navegador:** abrir `www/index.html` (o el archivo `sp-live-head-v1-standalone.html`).
- **Escritorio:** `npm install && npm start` (Electron).
- **Compilar:** `npm run dist:win` · `npm run dist:mac-intel` (Mac con macOS 12) · `npm run dist:mac-arm`. También por GitHub Actions (`.github/workflows/build.yml`).
- **Pruebas:** `python3 tests/roundtrip.py` y `python3 tests/audio_ui.py` (Playwright + Chromium).

Más detalle en `HOJA_DE_PROYECTO.md`.
