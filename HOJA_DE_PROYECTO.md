# SP Live Head — Hoja de proyecto

Familia de apps de **Sampled Head**. **Versión actual:** 26.12.10 (03-12-2026, versión común de todas las apps) ·
**Web:** https://sampledhead-dot.github.io/sp-live-head/ · **Repo:** sampledhead-dot/sp-live-head ·
**Windows / Mac / Android:** en SH-apps (app suelta «SP Live Head», id `splive`, y dentro de la plataforma SampledHead y de la app única de Android).

## Descripción
App para trabajar los proyectos de la **Roland SP-404MK2**:
- **Abrir**: carpeta `PROJECT_xx` de la tarjeta (`PADCONF.BIN`, `PTN/`, `SMPL/`) o su .zip, **la propia SP por USB** (también desde el móvil Android), proyectos guardados con la app (`.splive`) y los zip de Ableton Live que genera.
- **Editar como en la SP**: secuenciador limitado a la SP (10 bancos de pads × 16, 10 bancos de patrones × 16; pistas tipo Drum Rack por banco o un pad tocado cromático); notas (dibujar, mover, alargar, borrar, velocidad), tempo, compás, compases, rejilla, cuantizar y swing.
- **Editor de muestra del pad** (como la app oficial de Roland y SparkyMK2, pero con ratón o dedo): START / END / LOOP TOP arrastrables, ONE SHOT (por defecto) o GATE y LOOP como interruptores independientes, REVERSE, LEVEL, PAN, PITCH, FINE, MUTE GROUP, tocar cromático, RECORTAR, NORMALIZAR, borrar, mover/intercambiar pads (con sus notas), cargar audio (WAV, AIFF, MP3, FLAC…), deshacer.
- **SP-404MK2 por USB**, como la app de Roland: **seguir a la SP** (el pad que tocas o eliges en la SP se elige en la app, también en el móvil; opción de que suene también en la app); **cambiar de proyecto a la vez** (en la SP → la app lo abre; abrir uno en la app → la SP cambia); **editar en la SP** (con el proyecto actual de la SP abierto, los cambios de pads se guardan al momento: ajustes, nombre, cargar audio, duplicar, mover/intercambiar, borrar, recortar, normalizar, tempo del banco); **guardar los patrones en la SP** (duplicados, nuevos, editados o borrados; con copia de seguridad automática y restaurar); ver los 16 proyectos, abrir uno en la app (el actual con los pads leídos en vivo), copia de seguridad en zip, gestor de archivos de la memoria y de la tarjeta SD (listar, subir, bajar, renombrar, crear carpeta, borrar), enviar un pad de la app a la SP y traer un pad de la SP.
- **MIDI desde la SP** (Web MIDI): tocar los pads de la app con los de la SP (repartos de notas A y B, automático), grabar en el patrón, Start/Stop y monitor de mensajes.
- **Guardar** dentro de la app («Mis proyectos») o como archivo `.splive`; **exportar** escenas a WAV/MP3 (las que elijas) y **a Ableton Live 12**.
- **Otras apps** (sh-core): menú común ☰, «Enviar a…» (el pad elegido o el patrón como loop) y «Recibido» (se carga en pads libres); copia de datos `.shdatos`.

## Arquitectura
JS plano (scripts clásicos, espacio de nombres `window.SPL`; `window.SH` es de sh-core), sin servidor ni compilación. La web está en la raíz del repo (GitHub Pages).
| Archivo | Qué hace |
|---|---|
| `js/core.js` | `SPL`: versión, registro de pasos y consola, informe de error .txt, avisos |
| `js/model.js` | Modelo del proyecto v2: pads con muestra (WAV 16 bit) y ajustes SP, patrones, pistas derivadas; archivo `.splive` (zip con `project.json` + `samples/`); recortar, normalizar, mover/intercambiar, cromático |
| `js/sp404.js` | Proyecto de la SP (PADCONF/PTN/SMP) → modelo. Fuente: zip, carpeta o lista de archivos (USB) |
| `js/live.js` | Modelo → Ableton Live 12 (plantilla embebida en `js/template.js`) y zip de Live → modelo (con `js/als.js`) |
| `js/sp404link.js` | Conexión USB con la SP (copiado de TonoPad v15, GPL-3.0; protocolo de SparkyMK2) |
| `js/splink-ext.js` | Ampliación: carpetas, renombrar, borrar, escribir archivos, ajustes del proyecto, pads en vivo, operaciones de pad |
| `js/sp-device.js` | Ventana «SP-404MK2 por USB»: proyectos, archivos, enviar/traer pads, copia; seguir a la SP, cambiar de proyecto, editar en vivo, guardar patrones (restore), copias |
| `js/midi.js` | MIDI desde la SP (reparto de notas medido con la máquina del usuario) |
| `js/audio.js` | Web Audio: muestras a su frecuencia, disparo con ajustes del pad, reproductor, render, WAV |
| `js/sampleed.js` | Editor de muestra |
| `js/roll.js`, `js/edit.js` | Piano roll y edición de patrones (deshacer, cuantizar, swing) |
| `js/library.js` | Biblioteca IndexedDB `splivehead` (se abre sin versión fija) |
| `js/export.js` | Escenas → WAV/MP3 (lamejs) |
| `js/ui.js` | Interfaz, menú ☰ (sh-core), «Enviar a…»/«Recibido» |
| `sh-core.js` | Base común de Sampled Head (se edita solo en SH-apps y se reparte con `node sh-core/sync.js`) |
| `tests/` | Pruebas con Playwright + Chromium (ver abajo) |

## Correspondencias
- **Pads SP ⇄ Live**: pista «Banco X» (Drum Rack); pad p (0–15, pad 1 arriba a la izquierda) ↔ nota 36 + 4·(3 − fila) + columna; ReceivingNote = 128 − nota. Pad cromático: pista Sampler «B01 nombre (cromático)», nota 60 + semitonos.
- **Ajustes de pad** (campo n de PADCONF = parámetro 0x66+n): 1 Start, 2 End, 11 Loop Top (bytes: 512 + fotograma·2·canales), 3 Level, 4 Gate, 5 Loop (7FFFFFFF), 7 Mute Group, 15 Play Mode (1/3 = al revés), **tono**: con **Vinyl** (campo 17 = 1, lo normal) el PITCH sale del campo 16 = velocidad 10000·2^(semitonos/12) (parámetro 0x76, Time Stretch, 5000–15000: de −12 a +7,02; 5000 = −12,00, 12599 = +4,00); con Vinyl apagado, campos 13/14 = Pitch Coarse (−12…12) / Fine (−100…100) (0x73/0x74) y el 16 es Time Stretch (la app no lo aplica; aviso). 18 Balance (64 = centro).
- **En Live**: SampleStart/End, SustainLoop/Start = Loop Top, `VolumeAndPan/Volume` = −12 dB + 20·log10(level/127), `Panorama` = pan/50, `Pitch/TransposeKey`, `TransposeFine` (±50), `BranchInfo/ChokeGroup` = Mute Group, ONE SHOT = PlaybackMode 1, GATE = SustainMode 1, GATE + LOOP = Classic + LoopOn, LOOP sin GATE = Classic + LoopOn con cada par de toques convertido en una nota larga (Live no tiene enganche; si queda un toque suelto, la nota llega al final del clip), REVERSE = Player/Reverse. Al abrir un zip de Live, un bucle se lee como GATE + LOOP.
- **PTN**: b1 = 0x2F + pad dentro del grupo, b2 & 0x0F = grupo (0 = A–E, 1 = F–J), b3 = tecla cromática (137 = tono original, cero en el pad 5), b4 = velocidad, b6–7 = duración; 480 ppq; compás = ticks / (compases · 480).
- **Estado USB** (`FE 66 00` → `7E`): 1 proyecto, 3 banco, 5 pad elegido, 8–11 posición del pad que suena (FFFFFFFF = ninguno; vuelve a empezar en cada golpe), 12 modo (4 = menú). Cada golpe de pad con sesión abierta hace que la SP mande sola `7D` (ajustes del proyecto). La app sondea cada 160 ms mientras sigue a la SP y anota en el informe (paso «SP estado») los bytes que cambian, para descifrar lo que falta (¿patrón elegido?).
- **Escribir en la SP** (SparkyMK2 `03-parameters.md`): cambiar de proyecto `9A proj 00` → `1A status`. Pads en vivo: ajustes `01 id 00 pad valor`, nombre `02`, cargar (import_smp), borrar `91`, mover/intercambiar `95`, recortar `98`, normalizar `A3`, tempo de banco = global `21 + banco` (BPM × 100). **Patrones**: no hay orden para un patrón suelto; se usa la «Import to MKII» de Roland (SparkyMK2 `restore_project`): `FB` → `92 64 00 00 00 00 00` (**borra el proyecto actual**, respuesta `12 status`) → escribir todos los archivos (PADCONF, PICTURE, PTN con .CHN primero, SMPL) → `B1 proj 00` (respuesta `31`, luego `2C`) → `FC`. El PADCONF que se escribe lleva los pads y ajustes leídos en vivo (`9E` × 160 y `FD`), por si la tarjeta aún no tiene lo editado en vivo.
- **PTN escrito por la app** (`SPL.sp.writePtn`): cada registro lleva en b0 los ticks hasta el siguiente; huecos de más de 255 con registros de espera `0x80`; al final `00 8C …` y el pie. Ida y vuelta byte a byte con los 21 patrones del usuario. Los patrones sin tocar se copian tal cual; los editados se generan con sus Roll (`0x8D`) y marcas (`0x80` con b7 = FF) si la longitud no cambió; en las notas se conservan b3 (tecla) y los bits altos de b2.
- **USB**: CDC-ACM 0582:02E7, 921600 8N1; memoria interna `/SP404REMOTE//` (`ROLAND/SP-404MKII/PROJECT_NN/…`), tarjeta SD `/` (`IMPORT`, `EXPORT`, `BKUP`). Ver `SP404MK2_conexion_USB_SparkyMK2.md`.
- **MIDI**: reparto B (medido): notas 12–91 (canal 1 = A–E, canal 2 = F–J); o = (nota − 12) mod 16, pad = (3 − ⌊o/4⌋)·4 + o mod 4 + 1. Reparto A: canal 1–10 = banco A–J, nota 36 + T[pad − 1], T = 12 13 14 15 8 9 10 11 4 5 6 7 0 1 2 3. «Automático» = B hasta que llega una nota por los canales 3–10.

## Reglas permanentes
- **Tono del pad según Vinyl**: con Vinyl, campo 16 (velocidad); sin Vinyl, campos 13/14 (corrección con proyectos del usuario: PROJECT_04 A01–A09 a −12,00 y demo B01 a +4,00 salían a 0). Pruebas: `tests/pitch.py`, `tests/follow.py`.
- **Seguir a la SP por USB** (petición del usuario, como la app de Roland): activado por defecto; en el móvil cambia a la pestaña Pads salvo si la app está reproduciendo o grabando. «Que suene también en la app», apagado por defecto (la SP ya suena).
- **Móvil (≤ 900 px)**: una vista cada vez con las pestañas Pads · Patrones · Notas; no apilar todo en una página. En la rejilla, un dedo edita y dos dedos hacen zoom (pellizcar) y desplazan. Es la referencia de la regla común:
- **Móvil y zoom (regla de todas las apps de Sampled Head, desde 26.12.7)**: toda zona que se pueda ampliar (rejillas, piano roll, formas de onda, secuenciadores…) se amplía pellizcando con dos dedos y se desplaza con dos dedos; un dedo sigue editando. En el móvil (desde 360 px de ancho): una vista cada vez con pestañas grandes abajo, botones de ~44 px, textos de 12 px o más, etiquetas estrechas, lo poco usado tras «⋯ Más» y nada cortado. Probar con tamaños de móvil y gestos de dos dedos. Detalle en la hoja de SH-apps («Móvil y zoom — REGLA»).
0. **Modos de disparo como en la SP** (corrección del usuario): GATE y LOOP son dos interruptores independientes; con los dos apagados el pad es ONE SHOT, que es lo normal. ONE SHOT suena entero; GATE suena mientras se pulsa; GATE + LOOP suena en bucle mientras se pulsa; LOOP sin GATE suena en bucle hasta que se vuelve a tocar el pad. Al enviar a la SP: flag One Shot (32) solo con los dos apagados.
1. **Live necesita ≥ 2 escenas**: con una sola, Live 12.4 se cierra. Se añade una escena «(vacia)» y se ignora al abrir.
2. Ids de puntero únicos y NextPointeeId al día; una ranura por escena en cada ClipSlotList.
3. Abrir un proyecto de la SP y exportarlo a Live debe dar lo mismo que el conversor de Python (`tests/sp_import.py`).
4. **La gestión de proyectos y archivos manda sobre el MIDI** (decisión del usuario). Escribir en la SP (petición del usuario, 3-dic): pads al momento solo con el proyecto ACTUAL de la SP abierto en la app («Editar en la SP», se puede apagar); el proyecto entero solo con «Guardar en la SP», **siempre con copia de seguridad antes** (queda en «Mis proyectos» y en la ventana de la SP) y **restaurando la copia si algo falla** después de borrar. Nunca en bancos protegidos. Borrar siempre pide un segundo toque.
5. Sin funciones que la SP no tenga (sin efectos; el tono cambia la velocidad como el Simpler clásico).
6. Base IndexedDB sin versión fija (regla de las apps nuevas). Sin `prompt()` (no funciona en el programa de escritorio): `SPL.ui.ask`.
7. Versión común AA.MM.N: la sube `SH-apps/scripts/version.py` (`js/core.js` y el nombre de caché de `sw.js`).
8. Licencia GPL-3.0 (por `sp404link.js` de TonoPad / SparkyMK2). MP3: LAME (lamejs, LGPL), mantener el aviso.
9. Entrega: zip numerado + standalone (`node tools/build-standalone.js`) + informe .txt automático + esta hoja.

## Pruebas (`python3 tests/<archivo>.py`; necesitan los zips de prueba en /tmp y el conversor en /home/claude/scripts)
- `sp_import.py`: 4 proyectos de la SP abiertos (zip y carpeta) y exportados a Live = conversor de Python (escenas, pistas, pads, modos, 593 notas, WAV byte a byte) + validador.
- `features.py`: biblioteca (guardar, Ctrl+S, reabrir, borrar), audio WAV/MP3/unido, Live, `.splive`, proyecto nuevo + cargar WAV, compatibilidad v1.1.
- `audio_ui.py`: render (GATE, ONE SHOT, LOOP con y sin GATE, REVERSE, cromático) y ratón en el piano roll, transporte.
- `sampleed.py`: marcadores con el ratón, recortar, normalizar, deshacer, nivel/pan/tono/fin/grupo de silencio en el sonido, mover/intercambiar, cromático, borrar y los ajustes en Live (ida y vuelta).
- `usb.py`: SP simulada (`tests/sim404.js`) + SHUsb falso: conectar, proyectos, abrir (en vivo y desde PADCONF) = zip, archivos (memoria y SD), enviar/traer pad, copia, MKII EXIT.
- `midi.py`: reparto de notas, tocar/soltar, duplicados, grabar, Start/Stop.
- `pitch.py`: tono de los pads leído de la SP (PROJECT_04 del usuario en `/tmp/PROJECT_04_sp.zip` y el demo) y exportado a Live.
- `follow.py`: seguir a la SP (aviso 7D y sondeo, mismo pad dos veces, sin aviso, sonido, apagar; ordenador y móvil), repartos MIDI A/B/automático, monitor, tono con y sin Vinyl.
- `livesp.py`: editar en la SP (nivel, GATE, tono, nombre, duplicar exacto, mover, borrar, tempo), guardar patrones (plan, borrar/recargar, A01 idéntico, A08 nuevo, A06 borrado, copia, reabrir = lo editado, los 9 patrones reescritos por la app se leen igual), fallo a mitad → copia restaurada, cambiar de proyecto en los dos sentidos.
- `shcore.py`: menú ☰, enviar pad al Editor y patrón a CrazyHead, recibir, copia .shdatos.

## Límites conocidos (26.12.10)
- **USB y MIDI sin probar con la SP real** ni en un móvil: probado con una SP simulada que sigue la especificación de SparkyMK2 (verificada por ellos con el firmware 5.52; la SP del usuario tiene el 5.50).
- **Android**: el WebView no tiene Web MIDI (allí la SP se usa por USB para proyectos y archivos). Elegir carpeta no existe en Android: usar el zip o el USB.
- **Escribir en la SP sin probar con la máquina real**: todo está probado contra la SP simulada que sigue a SparkyMK2 (que sí lo verificó en su SP con el firmware 5.52). La primera vez, probar en un proyecto de prueba. «Guardar en la SP» vuelve a mandar todas las muestras (~2 MB/s).
- **Patrones al seguir a la SP**: el estado USB no dice (que sepamos) qué patrón está elegido ni si la SP está en la pantalla de patrones; por eso la app aún no cambia sola a Patrones. Los bytes que cambian se anotan en el informe para descifrarlo.
- **MIDI en la app de Android**: el WebView no trae Web MIDI; allí el seguimiento va por USB.
- Abrir un proyecto por USB baja las muestras a ~2 MB/s (un proyecto grande tarda).
- Roll Set (eventos 0x8D) no se convierte (aviso). Ping-pong de la SP se toca hacia delante o atrás. Time Stretch, BPM Sync, Vinyl, envolvente AHR, Groove y efectos de la SP no se usan.
- Tono: con Vinyl (lo normal) la SP cambia tono y duración a la vez, igual que la app y Live (Simpler clásico). Con Vinyl apagado la SP cambia solo el tono (y el Time Stretch solo la duración); la app y Live cambian las dos cosas. En pads tocados en cromático, el tono del pad se suma a la tecla (sin confirmar con la SP).
- `TransposeFine` en Live: ±50 cents (la SP llega a ±100: se recorta al exportar).
- No se ha abierto en Ableton Live real un archivo de esta versión (pasa el validador; la v1 sí se abrió).

## Historial de versiones
- **26.12.10** (03-12-2026) — Como la app de Roland (petición del usuario): **cambiar de proyecto a la vez** en la SP y en la app; **editar en la SP** al momento (ajustes de pad, nombre, cargar audio, **duplicar pad**, mover/intercambiar, borrar, recortar, normalizar, tempo del banco); **guardar los patrones en la SP** (botón «⬆ Guardar en la SP (n)» en Patrones y en ☰ → Exportar): copia de seguridad automática, borrar y volver a escribir el proyecto actual, recargar; si falla, se restaura la copia; restaurar copias desde la ventana de la SP. Escritor de PTN exacto. Ventana de la SP más legible en el móvil.
- **26.12.9** (03-12-2026) — **Seguir a la SP por USB** como la app de Roland: tocar (o elegir) un pad en la SP lo elige en la app, cambia de banco, lo marca y, en el móvil, pasa a la pestaña Pads; opción «Que suene también en la app». Detecta cada golpe por el aviso `7D` y por la posición del estado `7E` (sondeo cada 160 ms). **Tono según Vinyl** (con Vinyl, velocidad; sin Vinyl, Pitch Coarse/Fine, ver SparkyMK2). **MIDI**: repartos de notas A y B (automático) y monitor de mensajes. (Informe del usuario: por MIDI en el móvil solo respondían los patrones, no los pads.)
- **26.12.8** (03-12-2026) — **Tono de los pads arreglado**: la SP guarda el PITCH del pad como velocidad en el campo 16 de PADCONF (10000·2^(semitonos/12)); la app leía los campos 13/14, que siempre están a 0, y todos los pads salían a 0. Ahora se lee bien al abrir zip/carpeta y por USB, se envía a la SP como velocidad (0x76) y llega a Live (TransposeKey/Fine). (Informe del usuario: PROJECT_04 A01–A09 a −12,00 y B01 del demo a +4.)
- **26.12.7** (03-12-2026) — **Rejilla en el móvil**: columna de nombres estrecha (66 px en cromático, 104 px en bancos; 156 px en el ordenador) y **dos dedos** en la rejilla: pellizcar en horizontal = zoom de tiempo, en vertical = alto de las filas, arrastrar = desplazar. Si el primer dedo había creado o movido una nota, se deshace al poner el segundo. (Informe del usuario.)
- **26.12.6** (03-12-2026) — **Móvil**: en pantallas estrechas se ve una cosa cada vez, con pestañas abajo: **Pads** (bancos, pads y editor de muestra), **Patrones** y **Notas** (rejilla). Tocar otra vez el patrón elegido abre sus notas. Los ajustes poco usados del patrón (compás, compases, ×2, cuantizar, swing) quedan tras «⋯ Más»; las herramientas de la rejilla solo salen en Notas. (Informe del usuario: en Android solo se veían los pads.)
- **26.12.5** (03-12-2026) — **v2**: modelo propio (`.splive`), editor de muestra como en la SP, cargar audio en pads, SP-404MK2 por USB (proyectos, archivos, enviar/traer pads, copia), MIDI desde la SP, menú ☰ y «Enviar a…» (sh-core 1.8.0), estética e icono de Sampled Head, GATE y LOOP independientes (LOOP sin GATE = enganche hasta el siguiente toque), web en la raíz del repo, publicada en SH-apps (portal, Windows, Mac, Android y apps de todas). Pruebas: 7 archivos, todo OK.
- **1.1.0** (02-12-2026) — Abre proyectos de la SP directamente (carpeta o zip), «Mis proyectos», exportar audio de escenas (WAV/MP3), exportar a Live 12.
- **1.0.0** (02-12-2026) — Primera versión: abrir zip de Live, piano roll, modos de pad, tempo/cuantizar/swing, guardar zip de Live.
