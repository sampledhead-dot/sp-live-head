/* Proyecto de la SP-404MK2 a partir del modelo de la app: PADCONF.BIN, SMPL/*.SMP y PTN/*.BIN. COMÚN a SP Live Head y
 * MPC-Head (se edita en sp-live-head): SP Live Head lo usa para enviar proyectos a la SP por USB y las dos apps para
 * «Exportar como proyecto de la SP-404MK2». La lectura está en sp404.js. md5/smpHeader/smpFromFloat: copia de
 * TonoPad sp404link.js (GPL-3.0, formato de SparkyMK2). */
(function () {
  'use strict';
  var SPL = window.SPL, M = SPL.model;
  var F = SPL.spfile = {};
  function md5(bytes) {
    var K = [], S = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21], i;
    for (i = 0; i < 64; i++) K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 4294967296) >>> 0;
    var n = bytes.length, len = ((n + 8) >> 6) + 1, w = new Uint32Array(len * 16);
    for (i = 0; i < n; i++) w[i >> 2] |= bytes[i] << ((i % 4) * 8);
    w[n >> 2] |= 0x80 << ((n % 4) * 8); w[len * 16 - 2] = (n * 8) >>> 0; w[len * 16 - 1] = Math.floor(n / 536870912);
    var a0 = 0x67452301, b0 = 0xefcdab89, c0 = 0x98badcfe, d0 = 0x10325476;
    for (var bl = 0; bl < len; bl++) {
      var A = a0, B = b0, C = c0, D = d0;
      for (i = 0; i < 64; i++) {
        var F, g;
        if (i < 16) { F = (B & C) | (~B & D); g = i; } else if (i < 32) { F = (D & B) | (~D & C); g = (5 * i + 1) % 16; }
        else if (i < 48) { F = B ^ C ^ D; g = (3 * i + 5) % 16; } else { F = C ^ (B | ~D); g = (7 * i) % 16; }
        var s = S[(i >> 4) * 4 + (i % 4)], t = (A + F + K[i] + w[bl * 16 + g]) >>> 0;
        A = D; D = C; C = B; B = (B + ((t << s) | (t >>> (32 - s)))) >>> 0;
      }
      a0 = (a0 + A) >>> 0; b0 = (b0 + B) >>> 0; c0 = (c0 + C) >>> 0; d0 = (d0 + D) >>> 0;
    }
    var out = new Uint8Array(16), v = [a0, b0, c0, d0];
    for (i = 0; i < 16; i++) out[i] = (v[i >> 2] >>> ((i % 4) * 8)) & 255;
    return out;
  }

  function smpHeader(pcmBytes, channels) {
    var h = new Uint8Array(512), dv = new DataView(h.buffer), seed = (Date.now() ^ 0x404) >>> 0;
    dv.setUint32(0, 0x52465756); dv.setUint32(4, pcmBytes + 504); dv.setUint32(8, 48000); dv.setUint32(12, channels); dv.setUint32(16, 16);
    h.set(md5(h.subarray(4, 20)), 0x20);
    for (var i = 0x30; i < 512; i++) { seed = (seed * 1103515245 + 12345) >>> 0; h[i] = seed >>> 24; }
    return h;
  }
  function smpFromFloat(L, R) {
    var n = L.length, out = new Uint8Array(512 + n * 4), dv = new DataView(out.buffer), seed = 7777;
    function tpdf() { seed = (seed * 1664525 + 1013904223) >>> 0; var a = seed / 4294967296; seed = (seed * 1664525 + 1013904223) >>> 0; return a - seed / 4294967296; }
    function q(v) { var x = Math.round(v * 32767 + tpdf()); return x > 32767 ? 32767 : x < -32768 ? -32768 : x; }
    out.set(smpHeader(n * 4, 2), 0);
    for (var i = 0, o = 512; i < n; i++, o += 4) { dv.setInt16(o, q(L[i])); dv.setInt16(o + 2, q(R ? R[i] : L[i])); }
    return out;
  }
  F.smpHeader = smpHeader; F.smpFromFloat = smpFromFloat;
  function padIndex(id) { return 'ABCDEFGHIJ'.indexOf(id[0]) * 16 + Number(id.slice(1)) - 1; }
  /* nivel del pad en la escala de la SP (0–127, 127 = por defecto), venga de la escala que venga */
  function spLevel(pad) { var lv = pad.level == null ? M.LEVEL_DEF : pad.level; return M.SCALE_ID === 'sp' ? SPL.clamp(lv, 0, 127) : M.SCALES.sp.level(M.SCALES[M.SCALE_ID].db(lv)); }
  async function to48k(pad) {
    if (!pad.buf) await SPL.audio.preparePad(null, pad);
    var b = pad.buf, L, R;
    if (b.sampleRate === 48000) { L = b.getChannelData(0); R = b.numberOfChannels > 1 ? b.getChannelData(1) : L; return { L: L, R: R, frames: b.length, ratio: 1 }; }
    var n = Math.max(1, Math.round(b.length * 48000 / b.sampleRate)), off = new OfflineAudioContext(2, n, 48000), src = off.createBufferSource();
    src.buffer = b; src.connect(off.destination); src.start(0);
    var r = await off.startRendering();
    return { L: r.getChannelData(0), R: r.getChannelData(1), frames: r.length, ratio: 48000 / b.sampleRate };
  }
  function orderFiles(files) {
    function rank(n) { return n === 'PADCONF.BIN' ? 0 : /^PICTURE\//.test(n) ? 1 : /\.CHN$/i.test(n) ? 2 : /^PTN\//.test(n) ? 3 : /^SMPL\//.test(n) ? 4 : 5; }
    return files.slice().sort(function (a, b) { return rank(a[0]) - rank(b[0]) || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0); });
  }
  F.orderFiles = orderFiles;

  /* ---------- un proyecto de la app → archivos de un proyecto de la SP (PADCONF, SMPL, PTN) ----------
     PADCONF.BIN (52 000 B, big-endian, versión 3), igual que los de la SP del usuario: cabecera fija, 28 ajustes en 0x10
     (tempo del proyecto, volúmenes, tempos de banco = BPM×100<<1), nombre en 0x80, 160 fichas de 43 palabras en 0xA0,
     160 nombres de 24 B en 0x6C20 (vacío = 23 espacios), 160 bloques de 128 B a FF en 0x7B20. PICTURE solo si el proyecto tiene pantallas propias (P.pictures, 26.12.77); si no, la SP pone las suyas. */
  var PC_HEAD = [0x52, 0x46, 0x50, 0x44, 0, 0, 0, 0xA0, 3, 0, 0, 0, 0, 0, 0x7A, 0x80];
  var PC_SET = [9000, 0, 0, 0x40, 0x40, 0x40, 0, 0x20, 0x20, 0x20, 0x20, 0x20];
  var PAD_DEF = { 3: 127, 4: 1, 6: 1, 9: 9000, 16: 10000, 17: 1, 18: 64, 20: 1, 21: 2, 23: 100 };
  function asciiName(s, n) { return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\x20-\x7e]/g, '').slice(0, n); }
  function wavToSmp(pad) {                      // muestra de 16 bit a 48 kHz: se pasa tal cual (sin volver a cuantizar)
    var w = M.parseWav(pad.data); if (!w || w.bits !== 16 || w.sr !== 48000 || w.format !== 1 || w.ch < 1 || w.ch > 2) return null;
    var pcm = pad.data.subarray(w.dataAt, w.dataAt + w.frames * w.ch * 2), n = pcm.length, out = new Uint8Array(512 + n);
    out.set(smpHeader(n, w.ch), 0);
    for (var i = 0; i < n; i += 2) { out[512 + i] = pcm[i + 1]; out[513 + i] = pcm[i]; }
    return { smp: out, ch: w.ch, frames: n / 2 / w.ch, ratio: 1 };
  }
  F.build = async function (P, name, prog) {
    prog = prog || function () { };
    var SW = []; if (SPL.stretch) P = await SPL.stretch.consolidate(P, SW);
    P = M.inOrder(P, 'top');                                                      // la SP: pad 1 arriba (cada pad en su sitio)     // STRETCH: la SP no estira; la muestra va ya estirada
    var Q = SPL.sp, pc = new Uint8Array(52000), dv = new DataView(pc.buffer), files = [];
    pc.set(PC_HEAD, 0);
    var T = M.ensureTempo(P), tempos = T.banks.slice(0, 10), b;
    PC_SET.forEach(function (v, i) { dv.setUint32(0x10 + i * 4, v, false); });
    dv.setUint32(0x10, ((Math.round(SPL.clamp(T.project, 40, 200) * 100) & 0xFFFF) | ((T.sel === 'project' ? 1 : 0) << 16)) >>> 0, false);
    for (b = 0; b < 10; b++) dv.setUint32(0x10 + (12 + b) * 4, (Math.round(SPL.clamp(tempos[b], 40, 200) * 100) & 0xFFFF) << 1, false);
    var nm = asciiName(name || P.name || 'SP LIVE HEAD', 31); for (var c = 0; c < 31; c++) pc[0x80 + c] = c < nm.length ? nm.charCodeAt(c) : 0x20;
    for (var i = 0; i < 160; i++) {
      Object.keys(PAD_DEF).forEach(function (k) { dv.setUint32(0xA0 + i * 172 + k * 4, PAD_DEF[k], false); });
      for (c = 0; c < 23; c++) pc[0x6C20 + i * 24 + c] = 0x20;
    }
    pc.fill(0xFF, 0x7B20, 0x7B20 + 160 * 128);
    var pads = P.pads.filter(M.hasSound);
    for (var j = 0; j < pads.length; j++) {
      var pad = pads[j], idx = padIndex(pad.id), at = 0xA0 + idx * 172;
      prog(j / Math.max(1, pads.length), 'Preparando muestra ' + pad.id + ' (' + (j + 1) + '/' + pads.length + ')');
      var cv = wavToSmp(pad);
      if (!cv) { var a = await to48k(pad); cv = { smp: smpFromFloat(a.L, a.R), ch: 2, frames: a.frames, ratio: a.ratio }; }
      var bpf = 2 * cv.ch, r = cv.ratio;
      var s0 = Math.round(pad.start * r), e0 = Math.min(cv.frames, Math.round(pad.end * r)), lt = Math.max(s0, Math.min(e0 - 1, Math.round(pad.loopTop * r)));
      var w = (pad.spRaw || []).slice(0, 43); for (var k = 0; k < 43; k++) if (w[k] == null) w[k] = PAD_DEF[k] || 0;
      w[0] = cv.smp.length; w[1] = 512 + s0 * bpf; w[2] = 512 + e0 * bpf; w[11] = 512 + lt * bpf;
      w[3] = spLevel(pad); w[4] = pad.gate ? 1 : 0; w[5] = pad.loop ? 0x7FFFFFFF : 0;
      w[7] = SPL.clamp(pad.mute | 0, 0, 10); w[18] = 64 + SPL.clamp(pad.pan || 0, -50, 50);
      if (pad.bpm >= 40 && pad.bpm <= 200) w[9] = Math.round(pad.bpm * 100);       // BPM de la muestra (para BPM SYNC)
      w[15] = M.playMode(pad); w[22] = SPL.clamp(pad.attack | 0, 0, 127); w[23] = SPL.clamp(pad.hold == null ? 100 : pad.hold | 0, 1, 100); w[24] = SPL.clamp(pad.release | 0, 0, 127); w[20] = M.busOf(pad);
      if (pad.vinyl === false) { w[17] = 0; w[13] = SPL.clamp(pad.pitch | 0, -12, 12) >>> 0; w[14] = SPL.clamp(pad.fine | 0, -100, 100) >>> 0; }
      else { w[17] = 1; w[13] = 0; w[14] = 0; w[16] = SPL.clamp(M.spSpeed(pad), M.SPEED_MIN, M.SPEED_MAX); }
      for (k = 0; k < 43; k++) dv.setUint32(at + k * 4, w[k] >>> 0, false);
      var pn = asciiName(pad.name || pad.id, 23); for (c = 0; c < 24; c++) pc[0x6C20 + idx * 24 + c] = c < pn.length ? pn.charCodeAt(c) : 0;
      files.push(['SMPL/BANK' + (Math.floor(idx / 16) + 1) + '-' + String(idx % 16 + 1).padStart(2, '0') + '.SMP', cv.smp]);
      pad.spRaw = w.slice(0, 25);
    }
    var lost = 0;
    P.patterns.forEach(function (pat) { var rr = Q.patternToPtn(P, pat); files.push([Q.patFile(pat.id), rr.bytes]); lost += rr.lostExtra; });
    files.unshift(['PADCONF.BIN', pc]);
    if (P.pictures && SPL.screens) SPL.screens.files(P.pictures).forEach(function (f) { files.push(f); });   // pantallas (26.12.77)
    return { files: orderFiles(files), tempos: tempos, lostExtra: lost, warnings: SW };
  };

  /* Por tempo de banco (la SP): en un proyecto de la MPC (tempo por secuencia) cada banco toma el de su primera secuencia */
  function spTempo(P) {
    var T = M.ensureTempo(P);
    if (!T.pats) return null;
    var keep = T.banks.slice(), diff = [];
    M.BANKS.forEach(function (b, bi) {
      var ps = P.patterns.filter(function (pt) { return pt.id[0] === b; }); if (!ps.length) return;
      T.banks[bi] = ps[0].bpm; if (ps.some(function (pt) { return Math.abs(pt.bpm - ps[0].bpm) > 0.005; })) diff.push(b);
    });
    return { keep: keep, diff: diff };
  }
  /* «Exportar como proyecto de la SP-404MK2»: zip con la carpeta PROJECT_01 (se abre en SP Live Head y se envía a la SP por USB) */
  F.exportZip = async function (P, prog) {
    var W = [], tt = spTempo(P), lostPads = 0;
    if (tt && tt.diff.length) W.push('En la SP el tempo es del banco: en ' + tt.diff.join(', ') + ' las secuencias tenían tempos distintos y el banco toma el de la primera.');
    try {
      var r = await F.build(P, P.name, prog);
      var z = new JSZip(), folder = 'PROJECT_01';
      r.files.forEach(function (f) { z.file(folder + '/' + f[0], f[1]); });
      if (r.lostExtra) W.push(r.lostExtra + ' evento(s) de Roll no se pueden escribir.');
      (r.warnings || []).forEach(function (w) { W.push(w); });
      var far = P.pads.filter(function (p) { return M.hasSound(p) && Math.abs((p.pitch | 0) + (p.fine | 0) / 100) > 12; }).length;
      if (far) W.push(far + ' pad(s) tienen un tono de más de 12 semitonos: en la SP se recorta (−12…+7).');
      var mm = P.pads.filter(function (p) { return (p.mute | 0) > 10; }).length;
      if (mm) W.push(mm + ' pad(s) con grupo de silencio mayor que 10: en la SP van al 10.');
      return { blob: await z.generateAsync({ type: 'blob', compression: 'STORE' }), name: M.cleanName(P.name) + ' (SP-404MK2).zip', files: r.files.length, warnings: W };
    } finally { if (tt) M.ensureTempo(P).banks = tt.keep; }
  };
})();
