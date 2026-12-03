/* SP Live Head — control MIDI desde la SP-404MK2 (Web MIDI).
 * Medido con la máquina del usuario (doc «SampledHeadApp_SP404MK2_MIDI_medido.md»): los pads mandan Note On con velocidad
 * y Note Off al soltar; notas 12–91 (canal 1 = bancos A–E, canal 2 = F–J); dentro del banco o = (nota − 12) mod 16,
 * fila desde abajo r = ⌊o/4⌋, columna c = o mod 4, pad = (3 − r)·4 + c + 1. Play/Stop llegan como MIDI Start/Stop
 * (0xFA/0xFC) si la SP tiene MIDI Sync Out activado.
 * Con la app: tocar un pad de la SP suena el pad de la app (GATE corta al soltar), lo elige en pantalla y, con «Grabar»
 * y la reproducción en marcha, escribe la nota en el patrón (cuantizada a la rejilla si se elige).
 * Android: el WebView no tiene Web MIDI; ahí la SP se usa por USB para proyectos y archivos (manda sobre el MIDI).
 */
(function () {
  'use strict';
  var SPL = window.SPL, M = SPL.model;
  var MI = SPL.midi = { access: null, input: null, rec: false, quant: true, follow: true, onPad: null, onTransport: null, lastMsg: '' };
  var held = {};

  MI.supported = function () { return !!(navigator.requestMIDIAccess); };
  MI.padFromNote = function (note, channel) {        // canal 0-based
    if (note < 12 || note > 91) return null;
    var b = Math.floor((note - 12) / 16) + (channel === 1 ? 5 : 0), o = (note - 12) % 16, r = Math.floor(o / 4), c = o % 4;
    if (channel > 1 || b > 9) return null;
    return M.padLabel(M.BANKS[b], (3 - r) * 4 + c);
  };
  MI.noteFromPad = function (id) {                    // inverso (pruebas y envío)
    var b = M.BANKS.indexOf(id[0]), i = Number(id.slice(1)) - 1, r = 3 - Math.floor(i / 4), c = i % 4;
    return { note: 12 + (b % 5) * 16 + r * 4 + c, channel: b >= 5 ? 1 : 0 };
  };

  MI.init = async function () {
    if (!MI.supported()) throw new Error('Este navegador no tiene Web MIDI' + (window.SHUsb ? ' (el WebView de Android no lo trae).' : '. Usa Chrome o Edge, o el programa SampledHead.'));
    if (!MI.access) { MI.access = await navigator.requestMIDIAccess({ sysex: false }); MI.access.onstatechange = function () { MI.autoPick(); if (MI.onList) MI.onList(); }; }
    MI.autoPick();
    return MI.inputs();
  };
  MI.inputs = function () { var a = []; if (MI.access) MI.access.inputs.forEach(function (i) { a.push(i); }); return a; };
  MI.autoPick = function () {
    if (MI.input && MI.input.state === 'connected') return;
    var l = MI.inputs(), sp = l.filter(function (i) { return /SP-?404/i.test(i.name || ''); })[0];
    var saved = null; try { saved = localStorage.getItem('splive.midiIn'); } catch (e) { }
    var pick = sp || l.filter(function (i) { return i.id === saved || i.name === saved; })[0];
    if (pick) MI.select(pick.id);
  };
  MI.select = function (id) {
    if (MI.input) MI.input.onmidimessage = null;
    MI.input = null;
    MI.inputs().forEach(function (i) { if (i.id === id) MI.input = i; });
    if (MI.input) { MI.input.onmidimessage = function (e) { MI.handle(e.data); }; try { localStorage.setItem('splive.midiIn', MI.input.name); } catch (e) { } SPL.step('MIDI: entrada ' + MI.input.name); }
    if (MI.onList) MI.onList();
  };
  var dup = { k: '', t: 0 };
  MI.handle = function (d) {
    var st = d[0] & 0xF0, ch = d[0] & 0x0F;
    if (d[0] === 0xFA || d[0] === 0xFB) { if (MI.onTransport) MI.onTransport('start'); return; }
    if (d[0] === 0xFC) { if (MI.onTransport) MI.onTransport('stop'); return; }
    if (st !== 0x90 && st !== 0x80) return;
    var key = d[0] + ':' + d[1] + ':' + d[2], now = performance.now();
    if (key === dup.k && now - dup.t < 4) return;           // la SP manda cada mensaje por sus 2 puertos
    dup = { k: key, t: now };
    var id = MI.padFromNote(d[1], ch);
    if (!id) return;
    var on = st === 0x90 && d[2] > 0;
    MI.lastMsg = (on ? 'Nota ' : 'Suelta ') + d[1] + ' canal ' + (ch + 1) + ' → pad ' + id;
    if (on) held[id] = now; else delete held[id];
    if (MI.onPad) MI.onPad(id, on, d[2]);
  };
})();
