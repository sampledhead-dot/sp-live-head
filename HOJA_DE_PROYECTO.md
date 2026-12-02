# SP Live Head — Hoja de proyecto

## Descripción
App para **abrir un proyecto de la SP-404MK2** (carpeta `PROJECT_xxx` con `PADCONF.BIN`, `PTN/`, `SMPL/`, o su .zip; también abre los zip de Ableton Live ya convertidos), editarlo con un secuenciador limitado a lo que puede hacer la SP-404MK2, **guardarlo dentro de la app** (biblioteca «Mis proyectos»), **exportar escenas a audio (WAV / MP3, eligiendo cuáles)** y **exportar a Ableton Live 12** (.zip con .als + samples). Objetivo: Mac, Windows y Android (de momento web + Electron). Más adelante: interconexión con otras apps de Sampled Head (pendiente de probar).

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
- `core.js` (informe de error, registro, utilidades) · `sp404.js` (decodificador de proyectos SP: PADCONF/PTN/SMP → WAV + modelo, y generador de Live; port de `sp404_decode.py` + `sp404_to_als.py`) · `template.js` (plantilla de Live 12 embebida: el `demo ableton sh.als` del usuario, gzip+base64) · `als.js` (zip/gzip/XML ↔ modelo, guardado) · `library.js` (biblioteca en IndexedDB: cada proyecto = zip de Live + datos de la lista) · `export.js` (escenas → WAV/MP3; MP3 con lamejs/LAME) · `audio.js` (Web Audio, reproductor con lookahead, render sin conexión, WAV) · `edit.js` (deshacer, cuantizar, swing, compases) · `roll.js` (piano roll en canvas) · `ui.js` (interfaz).
- JSZip 3.10.1 en `www/vendor/`. gzip con CompressionStream/DecompressionStream.
- Guardado: se aplica el modelo sobre el XML original; solo se tocan notas, clips, escenas, modos de pad y tempo principal. Todo lo demás se conserva.
- Swing: deformación del tiempo por pares de rejilla (50 % = recto). Cuantizar redondea el inicio de las notas a la rejilla.
- Electron: `main.js` carga `www/index.html`. Mac Intel / macOS 12: compilar con Electron 43 (`dist:mac-intel`). Windows: Electron 45.

## Reglas permanentes
1. **Live necesita ≥ 2 escenas**: con una sola, Live 12.4 se cierra (segfault). Se añade una escena de relleno "(vacía)" al guardar y se ignora al abrir.
2. Todas las ClipSlotList con un hueco por escena; ids de puntero únicos (Pointee, AutomationTarget, ModulationTarget, ControllerTargets); actualizar NextPointeeId.
3. Cromático en ONE SHOT: al guardar, las notas se alargan a la duración de la muestra al tono.
4. Un proyecto de la SP se convierte primero a un zip de Live en memoria (igual que el conversor de Python) y se abre con el mismo código que un zip de Live: así abrir y guardar comparten una sola vía.
5. Verificación: `tests/sp_import.py` compara la salida de la app con la del conversor de Python (escenas, pistas, pads, modos, notas, WAV byte a byte). Las únicas diferencias admitidas: la app recorta las notas al final del clip y exige 0,01 de duración mínima.
6. MP3: codificador LAME (lamejs, LGPL, `www/vendor/lame.min.js` + licencia). Mantener la mención a lame.sourceforge.net.
7. Entrega: zip numerado `sp-live-head-vN.zip` + versión standalone; versión en el pie; informe de error `.txt` automático.

## Límites conocidos (v1.1.0)
- Zips de Ableton: solo se entienden los que genera el conversor (pistas no reconocidas se avisan y se conservan). Proyectos de la SP: Roll Set (eventos 0x8D) no se convierten (aviso); tono cromático por confirmar (cero en el pad 5).
- La biblioteca guarda en el equipo (IndexedDB del navegador/Electron); no hay sincronización ni copia en la nube.
- No carga muestras nuevas ni crea pads nuevos; no edita efectos, volúmenes ni automatizaciones.
- Un archivo guardado por la app NO se ha abierto todavía en Ableton Live real (sí pasa el validador independiente).
- Audio probado solo en Chromium sin pantalla (render sin conexión); no probado en Electron, Mac, Windows ni Android.
- Android: sin compilar todavía.
- MP3 y WAV de escenas: renderizado sin efectos (los efectos de la SP no existen en la app).

## Plan para la siguiente versión (v2) — pedido del usuario, 2-dic-2026
**Se hace DESPUÉS de que el usuario pruebe la v1.1.0** (abrir carpeta o zip de la SP → editar → guardar en la app / exportar audio → exportar y abrir en Live).
Objetivo: conectar la SP-404MK2 por USB para (a) control MIDI desde la SP, (b) abrir directamente sus proyectos sin pasar por SD ni por el conversor y (c) administrar sus archivos. **Prioridad: Android**, porque el usuario cree que no existe ninguna app de Android que se conecte a la Roland para ver sus proyectos y gestionar sus archivos. Después Mac y Windows.

Ya tenemos (documentos del proyecto):
- `SP404MK2_conexion_USB_SparkyMK2.md`: protocolo USB de ficheros (CDC-ACM 0582:02E7, 921600 8N1; memoria interna `/SP404REMOTE//` y tarjeta), ya implementado en TonoPad v15 y en el APK (`window.SHUsb`, puerto serie USB en Android; Web Serial en escritorio; WebUSB en Chrome Android). Sin probar con la SP real.
- `SampledHeadApp_SP404MK2_MIDI_medido.md`: MIDI medido (pads con Note On/Off, notas 12–91 canal 1 = bancos A–E, canal 2 = F–J; perillas CC 16–18, CC 80–82).
- `SP404MK2_formato_proyecto.md` y `SP404MK2_decodificador.py`: lectura de proyectos y patrones; el conversor a Live.

Ideas para v2 (sin decidir):
1. **Control MIDI desde la SP**: los 16 pads tocan los pads del banco activo en la app (Web MIDI; en el APK hará falta puente nativo); perillas CC 16–18 a parámetros; Note Off = GATE. Posible grabación de notas en el patrón abierto.
2. **Abrir proyectos por USB**: leer del `/SP404REMOTE//` los proyectos (patrones, ajustes de pad) y las muestras, y pasarlos al mismo modelo que hoy sale del zip de Live (decodificador SP → modelo en JS, sin Python).
3. **Administrar archivos**: lista de proyectos y muestras, bajar/subir, renombrar. Siempre con confirmación antes de escribir o borrar, y sin tocar bancos protegidos (mismas reglas que TonoPad).
4. **Edición de los archivos de audio (muestras)**, como hacen la app oficial de Roland y la no oficial que ya estudiamos: lo mismo que se puede hacer en la propia SP-404MK2 (recortar inicio/fin, punto de bucle, modo del pad, etc.), pero más cómodo con el ratón o con el dedo en la pantalla del móvil. Sin funciones que la Roland no tenga. Detalle por decidir cuando toque (consultar los documentos y los repos de las dos apps).
5. Guardar de vuelta en la SP solo si se comprueba que es seguro; si no, exportar a zip de Live.

**Prioridad si hay conflicto:** si el control MIDI y la gestión de proyectos/archivos NO son compatibles a la vez por el mismo cable USB, **manda la gestión de proyectos y archivos** (incluida la edición de audio); el control MIDI pasa a segundo plano (por ejemplo, un modo aparte o solo en otra conexión).

A comprobar con la máquina antes de prometer nada:
- Si la SP deja usar a la vez el puerto de ficheros (serie) y el MIDI por el mismo cable USB, y cómo lo ve Android (permisos USB, un solo cliente a la vez).
- Si el formato de proyecto leído por USB coincide con el de la tarjeta SD (el decodificador se hizo con archivos de la SD).
- Rendimiento y estabilidad en el móvil del usuario; firmware de su SP: 5.50.

## Historial de versiones
- **1.1.0** — Abre proyectos de la SP-404MK2 directamente (carpeta o zip; arrastrar y soltar también); biblioteca «Mis proyectos» (guardar / reabrir / borrar, Ctrl+S); exportar audio de las escenas elegidas a WAV o MP3 (suelto, en zip o unido); «Exportar a Ableton Live 12». Probado con 4 proyectos SP contra el conversor de Python.
- **1.0.0** — Primera versión: abrir zip, ver bancos/pads/patrones, piano roll (dibujar/mover/alargar/borrar, velocidad), modos de pad, tempo/compás/compases/rejilla/cuantizar/swing, reproducir, exportar WAV, guardar zip Ableton, informe de error, Electron.
