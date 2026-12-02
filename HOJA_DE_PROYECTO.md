# SP Live Head — Hoja de proyecto

## Descripción
App para abrir el zip de Ableton Live 12 que genera el conversor SP-404MK2 → Live (`.als` + samples), editarlo con un secuenciador limitado a lo que puede hacer la SP-404MK2 y guardarlo de nuevo como zip de Ableton. Objetivo: Mac, Windows y Android (de momento web + Electron).

## Reglas de la SP-404MK2 que se respetan
- 10 bancos de samples (A–J) × 16 pads; 10 bancos de patrones × 16 huecos (A01–J16).
- Pad por pad: modo ONE SHOT / GATE / LOOP + REVERSE. Sin añadir funciones que la Roland no tenga.
- Pistas: Drum Rack (un banco por pista) o cromática (un pad tocado con tono, nota 60 = tono original).

## Correspondencia con Live (igual que el conversor)
- Pista por banco: "Banco X" (Drum Rack). Pad p (0–15, pad 1 arriba izquierda) ↔ nota = 36 + 4·(3 − fila) + columna; ReceivingNote = 128 − nota.
- Cromático: pista MultiSampler "B01 nombre (cromático)", nota = 60 + semitonos.
- Patrón = escena "A02 · 75.3 BPM[ · 3/4]"; clip "A02 75.3 BPM"; tempo principal = el de la primera escena.
- Modos en Simpler: ONE SHOT = PlaybackMode 1; GATE = one-shot + SustainMode 1; LOOP = Classic + LoopOn; REVERSE = Player/Reverse.
- Compás: TimeSignatureId = 99·log2(den) + (num − 1) (201 = 4/4, 200 = 3/4).

## Arquitectura
- JS plano (scripts clásicos, espacio global `window.SH`), sin servidor ni bundler; `www/` funciona desde `file://`.
- `core.js` (informe de error, registro, utilidades) · `als.js` (zip/gzip/XML ↔ modelo, guardado) · `audio.js` (Web Audio, reproductor con lookahead, render sin conexión, WAV) · `edit.js` (deshacer, cuantizar, swing, compases) · `roll.js` (piano roll en canvas) · `ui.js` (interfaz).
- JSZip 3.10.1 en `www/vendor/`. gzip con CompressionStream/DecompressionStream.
- Guardado: se aplica el modelo sobre el XML original; solo se tocan notas, clips, escenas, modos de pad y tempo principal. Todo lo demás se conserva.
- Swing: deformación del tiempo por pares de rejilla (50 % = recto). Cuantizar redondea el inicio de las notas a la rejilla.
- Electron: `main.js` carga `www/index.html`. Mac Intel / macOS 12: compilar con Electron 43 (`dist:mac-intel`). Windows: Electron 45.

## Reglas permanentes
1. **Live necesita ≥ 2 escenas**: con una sola, Live 12.4 se cierra (segfault). Se añade una escena de relleno "(vacía)" al guardar y se ignora al abrir.
2. Todas las ClipSlotList con un hueco por escena; ids de puntero únicos (Pointee, AutomationTarget, ModulationTarget, ControllerTargets); actualizar NextPointeeId.
3. Cromático en ONE SHOT: al guardar, las notas se alargan a la duración de la muestra al tono.
4. Entrega: zip numerado `sp-live-head-vN.zip` + versión standalone; versión en el pie; informe de error `.txt` automático.

## Límites conocidos (v1.0.0)
- Solo abre proyectos con la estructura que genera el conversor SP-404MK2 → Live (pistas no reconocidas se avisan y se conservan).
- No carga muestras nuevas ni crea pads nuevos; no edita efectos, volúmenes ni automatizaciones.
- Un archivo guardado por la app NO se ha abierto todavía en Ableton Live real (sí pasa el validador independiente).
- Audio probado solo en Chromium sin pantalla (render sin conexión); no probado en Electron, Mac, Windows ni Android.
- Android: sin compilar todavía.

## Historial de versiones
- **1.0.0** — Primera versión: abrir zip, ver bancos/pads/patrones, piano roll (dibujar/mover/alargar/borrar, velocidad), modos de pad, tempo/compás/compases/rejilla/cuantizar/swing, reproducir, exportar WAV, guardar zip Ableton, informe de error, Electron.
