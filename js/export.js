/* SP Live Head — exportar escenas a audio (WAV 16 bit o MP3) */
(function () {
  'use strict';
  var SPL = window.SPL;
  var X = SPL.exp = {};

  function tick() { return new Promise(function (r) { setTimeout(r, 0); }); }

  X.safeName = function (s) { return String(s).replace(/[\\\/:*?"<>|]+/g, '_').replace(/^[ ._]+|[ ._]+$/g, '').slice(0, 80) || 'proyecto'; };

  // MP3 con lamejs (LAME, LGPL)
  X.encodeMp3 = async function (ab, kbps) {
    if (!window.lamejs) throw new Error('No se cargó el codificador MP3.');
    var ch = Math.min(2, ab.numberOfChannels), sr = ab.sampleRate, n = ab.length;
    var enc = new lamejs.Mp3Encoder(ch, sr, kbps), parts = [];
    function toInt16(f) { var o = new Int16Array(f.length); for (var i = 0; i < f.length; i++) { var v = Math.max(-1, Math.min(1, f[i])); o[i] = v < 0 ? v * 32768 : v * 32767; } return o; }
    var L = toInt16(ab.getChannelData(0)), R = ch > 1 ? toInt16(ab.getChannelData(1)) : null;
    var BS = 1152 * 20;
    for (var i = 0, k = 0; i < n; i += BS, k++) {
      var l = L.subarray(i, i + BS), buf = ch > 1 ? enc.encodeBuffer(l, R.subarray(i, i + BS)) : enc.encodeBuffer(l);
      if (buf.length) parts.push(new Uint8Array(buf));
      if (k % 10 === 9) await tick();
    }
    var end = enc.flush();
    if (end.length) parts.push(new Uint8Array(end));
    return new Blob(parts, { type: 'audio/mpeg' });
  };

  X.concat = function (bufs) {
    var sr = bufs[0].sampleRate, ch = bufs[0].numberOfChannels, len = 0;
    bufs.forEach(function (b) { len += b.length; });
    var out = new AudioBuffer({ length: len, numberOfChannels: ch, sampleRate: sr }), o = 0;
    bufs.forEach(function (b) {
      for (var c = 0; c < ch; c++) out.getChannelData(c).set(b.getChannelData(c), o);
      o += b.length;
    });
    return out;
  };

  /* opts: { ids: [idsDePatrón], format: 'wav'|'mp3', kbps, loops, tail, join, onProgress(i, n, id) }
   * Devuelve { files: [{ name, blob }], zip: Blob|null } */
  X.exportScenes = async function (P, opts) {
    var pats = opts.ids.map(function (id) { return SPL.model.patternById(P, id); }).filter(Boolean);
    if (!pats.length) throw new Error('No hay ninguna escena elegida.');
    var ext = opts.format === 'mp3' ? 'mp3' : 'wav', base = X.safeName(P.projName || P.name);
    var bufs = [];
    for (var i = 0; i < pats.length; i++) {
      if (opts.onProgress) opts.onProgress(i, pats.length, pats[i].id);
      await tick();
      bufs.push(await SPL.audio.renderPattern(P, pats[i], opts.loops || 1, opts.tail == null ? 1.5 : opts.tail));
    }
    async function enc(ab) { return ext === 'mp3' ? X.encodeMp3(ab, opts.kbps || 192) : SPL.audio.encodeWav(ab); }
    var files = [];
    if (opts.join && bufs.length > 1) {
      if (opts.onProgress) opts.onProgress(pats.length, pats.length, 'codificando');
      files.push({ name: base + ' - ' + pats[0].id + '-' + pats[pats.length - 1].id + '.' + ext, blob: await enc(X.concat(bufs)) });
    } else {
      for (var j = 0; j < pats.length; j++) {
        if (opts.onProgress) opts.onProgress(j, pats.length, 'codificando ' + pats[j].id);
        files.push({ name: base + ' - ' + pats[j].id + ' ' + SPL.fmtBpm(pats[j].bpm) + ' BPM.' + ext, blob: await enc(bufs[j]) });
      }
    }
    var zip = null;
    if (files.length > 1) {
      var z = new JSZip();
      files.forEach(function (f) { z.file(f.name, f.blob); });
      zip = await z.generateAsync({ type: 'blob', compression: 'STORE' });
    }
    return { files: files, zip: zip, zipName: base + ' - audio ' + ext.toUpperCase() + '.zip' };
  };
})();
