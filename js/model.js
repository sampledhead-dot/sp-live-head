/* SP Live Head — modelo del proyecto (v2): pads con su muestra y sus ajustes (como en la SP-404MK2), patrones y pistas.
 *
 *  P = { v:2, name, origin, pads:[Pad], padById:{}, patterns:[Pattern], tracks:[Track], warnings:[] }
 *  Pad = { id:'A13', bank:'A', index:12, name, wav:'A13_nombre.wav', data:Uint8Array (WAV 16 bit), sr, ch, frames,
 *          start, end, loopTop (fotogramas; end exclusivo), gate, loop (interruptores de la SP: ninguno = ONE SHOT, por defecto), reverse, level 0–127, pan −50…50,
 *          pitch −12…12, fine −100…100, mute 0–10 (grupo de silencio), chromatic (se toca en una pista cromática) }
 *  Pattern = { id:'A02', bpm, tsNum, tsDen, beats, clips:{ claveDePista: [{t,d,v,k}] }, plug?:{ pistaDeMelodee: [{t,d,v,k}] } }
 *  P.plugins = [{ t, name, plugin:'BassHead', state }]: pistas de BassHead de un proyecto de Melodee (van a Live con su VST3)
 *  Track (derivada) = { idx:'A' (banco, Drum Rack) | 'B01' (pad cromático), kind:'drum'|'chrom', bank, padId, name, css }
 *  Notas: en pistas de banco k = nota del pad (36–51, pad 13 = 36); en pistas cromáticas k = 60 + semitonos.
 */
(function () {
  'use strict';
  var SPL = window.SPL;
  var M = SPL.model = {};
  var BANKS = M.BANKS = SPL.BANKS.slice();     // los de la máquina (SP A–J, MPC A–H)
  var COLORS = ['#ff8a3d', '#f2c14e', '#7bd389', '#4fc3f7', '#b39ddb', '#f48fb1', '#ffb74d', '#aed581', '#80cbc4', '#e57373'];

  var MCH = M.MACHINE = SPL.MACHINE || { padOrder: 'top', tempo: 'bank', muteMax: 10, feat: {} };
  var BOTTOM = MCH.padOrder === 'bottom';      // MPC: pad 1 abajo a la izquierda, nota 36 + pad (padNoteMap por defecto)
  M.padLabel = function (bank, i) { return bank + String(i + 1).padStart(2, '0'); };
  M.padNote = BOTTOM ? function (i) { return 36 + i; } : function (i) { return 36 + 4 * (3 - Math.floor(i / 4)) + (i % 4); };          // SP: pad 13 (índice 12) = 36
  M.padIndexFromNote = BOTTOM ? function (n) { var x = n - 36; return x < 0 || x > 15 ? -1 : x; } : function (n) { var x = n - 36; if (x < 0 || x > 15) return -1; return (3 - Math.floor(x / 4)) * 4 + (x % 4); };
  /* pad que va en la casilla p de la rejilla 4×4 (de arriba a la izquierda, por filas) */
  M.padAt = BOTTOM ? function (p) { return (3 - Math.floor(p / 4)) * 4 + (p % 4); } : function (p) { return p; };
  /* nombre del banco de pads (MPC: «KIT 2 · A» si el proyecto tiene varias pistas de kit) */
  M.bankName = function (P, b) { return (P && P.bankLabels && P.bankLabels[b]) || 'Banco ' + b; };
  /* nivel del pad → ganancia y dB relativos al valor por defecto (SP: 0–127, 127 = por defecto; MPC: escala de la MPC,
     100 = 0 dB, 127 = +6 dB, 1 = −74 dB, como Melodee model/sampler.h) */
  M.LEVEL_DEF = MCH.levelDefault || 127;
  M.levelDb = MCH.levelScale === 'mpc'
    ? function (lv) { lv = lv == null ? 100 : lv; if (lv <= 0) return -Infinity; return lv <= 100 ? 37 * Math.log10(lv / 100) : 6 * (Math.min(lv, 127) - 100) / 27; }
    : function (lv) { lv = lv == null ? 127 : lv; return lv <= 0 ? -Infinity : 20 * Math.log10(lv / 127); };
  M.dbLevel = MCH.levelScale === 'mpc'
    ? function (db) { if (!isFinite(db) || db < -74) return 0; return db >= 0 ? Math.min(127, Math.round(100 + db / 6 * 27)) : Math.max(1, Math.round(100 * Math.pow(10, db / 37))); }
    : function (db) { return !isFinite(db) ? 0 : Math.max(0, Math.min(127, Math.round(127 * Math.pow(10, db / 20)))); };
  /* las dos escalas, para convertir proyectos de una máquina a otra */
  M.SCALES = {
    sp: { db: function (lv) { return lv <= 0 ? -Infinity : 20 * Math.log10(lv / 127); }, level: function (db) { return !isFinite(db) ? 0 : Math.max(0, Math.min(127, Math.round(127 * Math.pow(10, db / 20)))); } },
    mpc: { db: function (lv) { if (lv <= 0) return -Infinity; return lv <= 100 ? 37 * Math.log10(lv / 100) : 6 * (Math.min(lv, 127) - 100) / 27; },
      level: function (db) { if (!isFinite(db) || db < -74) return 0; return db >= 0 ? Math.min(127, Math.round(100 + db / 6 * 27)) : Math.max(1, Math.round(100 * Math.pow(10, db / 37))); } }
  };
  M.SCALE_ID = MCH.levelScale === 'mpc' ? 'mpc' : 'sp';
  M.levelGain = function (lv) { var d = M.levelDb(lv); return isFinite(d) ? Math.pow(10, d / 20) : 0; };
  M.beatsPerBar = function (p) { return p.tsNum * 4 / p.tsDen; };
  M.cmpId = function (a, b) { return a < b ? -1 : a > b ? 1 : 0; };
  /* Color propio del pad (0xRRGGBB, como Melodee y la MPC; sin él, el de siempre). */
  M.colorHex = function (c) { return c == null || c === '' || !(c >= 0) ? '' : '#' + ('00000' + (Number(c) & 0xFFFFFF).toString(16)).slice(-6); };
  M.colorFromHex = function (h) { var m = /^#?([0-9a-f]{6})$/i.exec(String(h || '')); return m ? parseInt(m[1], 16) : null; };
  M.cleanName = function (s) { s = String(s || '').replace(/[\\\/:*?"<>|]+/g, '_').replace(/^[ ._]+|[ ._]+$/g, ''); return s.slice(0, 40) || 'sin_nombre'; };

  M.newProject = function (name) {
    var P = { v: 2, name: name || 'Proyecto nuevo', origin: 'nuevo', pads: [], padById: {}, patterns: [], tracks: [], warnings: [],
      tempo: { banks: [90, 90, 90, 90, 90, 90, 90, 90, 90, 90], project: 90, sel: 'bank' } };
    M.newPattern(P, 'A01', null);
    M.tracks(P);
    return P;
  };

  /* Ajustes de la SP que la app usa además de los básicos (nombres de la app de Roland 4.05 y manual v5.50 p. 161):
     palabra 15 Play Mode 0 Forward, 1 Reverse, 2 Fwd Ping-Pong, 3 Rev Ping-Pong · 22 ATTACK 0–127 (127 = 3 s de fundido de entrada)
     · 23 HOLD 1–100 % (parte de la muestra que suena; los fundidos van dentro) · 24 RELEASE 0–127 (127 = 3 s de fundido de salida;
     con GATE, empieza al soltar). Comprobado con PROJECT_09 del usuario (A01: ATTACK 17 → palabra 22, RELEASE 12 → palabra 24). */
  M.ENV_SEC = 3;
  M.spExtras = function (pad, w) {
    if (!w) return pad;
    var pm = w[15] >>> 0; pad.reverse = pm === 1 || pm === 3; pad.pingpong = pm === 2 || pm === 3;
    var a = w[22] >>> 0, h = w[23] >>> 0, r = w[24] >>> 0;
    pad.attack = a <= 127 ? a : 0; pad.hold = h >= 1 && h <= 100 ? h : 100; pad.release = r <= 127 ? r : 0;
    var bu = w[20] >>> 0; pad.bus = bu <= 2 ? bu : 1;          // BUS FX Assign: 0 DRY, 1 BUS 1, 2 BUS 2 (PROJECT_09_fx del usuario)
    return pad;
  };
  M.BUS_NAMES = ['DRY', 'BUS 1', 'BUS 2'];
  M.busOf = function (pad) { var b = pad && pad.bus; return b === 0 || b === 2 ? b : 1; };
  M.playMode = function (pad) { return (pad.reverse ? 1 : 0) + (pad.pingpong ? 2 : 0); };
  M.envSec = function (v) { return SPL.clamp(v | 0, 0, 127) / 127 * M.ENV_SEC; };
  M.newPad = function (P, id) {
    var bank = id[0], index = Number(id.slice(1)) - 1;
    var pad = { id: id, bank: bank, index: index, name: '', wav: null, data: null, sr: 48000, ch: 2, frames: 0,
      start: 0, end: 0, loopTop: 0, gate: false, loop: false, reverse: false, pingpong: false, attack: 0, hold: 100, release: 0, bus: 1, vinyl: true, level: M.LEVEL_DEF, pan: 0, pitch: 0, fine: 0, mute: 0, chromatic: false,
      buf: null, revBuf: null, bufErr: null };
    P.pads.push(pad); P.padById[id] = pad;
    P.pads.sort(function (a, b) { return M.cmpId(a.id, b.id); });
    return pad;
  };
  M.removePad = function (P, id) {
    var pad = P.padById[id]; if (!pad) return;
    delete P.padById[id];
    P.pads = P.pads.filter(function (p) { return p !== pad; });
  };
  M.hasSound = function (pad) { return !!(pad && pad.data && pad.frames > 0); };
  /* Disparo como en la SP: GATE y LOOP son interruptores independientes.
     ninguno = ONE SHOT (suena entera) · GATE = mientras se pulsa · GATE+LOOP = en bucle mientras se pulsa ·
     solo LOOP = en bucle hasta volver a pulsar el pad (enganche) */
  /* Tono del pad en la SP (SparkyMK2 + proyectos del usuario):
     - VINYL encendido (campo 17 = 1, lo normal): el PITCH que enseña la SP sale de la velocidad del campo 16
       (parámetro 0x76, Time Stretch, 5000–15000) = 10000·2^(semitonos/12): 5000 = −12,00, 12599 = +4,00. Cambia tono y duración, como un vinilo.
     - VINYL apagado: Pitch Coarse = campo 13 (0x73, −12…12) y Pitch Fine = campo 14 (0x74, −100…100); el campo 16 es entonces
       el Time Stretch (duración sin tono), que la app no aplica. */
  M.pitchFromSp = function (w) {
    var vinyl = w[17] !== 0, st;
    if (vinyl) { var sp = w[16] >>> 0; st = sp > 0 && sp < 1000000 ? 12 * Math.log2(sp / 10000) : 0; }
    else st = ((w[13] | 0) || 0) + ((w[14] | 0) || 0) / 100;
    st = Math.max(-24, Math.min(24, Math.round(st * 100) / 100));
    var p = Math.round(st);
    return { pitch: p, fine: Math.round((st - p) * 100), vinyl: vinyl, stretch: vinyl ? 10000 : (w[16] >>> 0) };
  };
  M.SPEED_MIN = 5000; M.SPEED_MAX = 15000;
  M.spSpeed = function (pad) { return Math.round(10000 * Math.pow(2, ((pad.pitch || 0) + (pad.fine || 0) / 100) / 12)); };
  M.isOneShot = function (p) { return !p.gate && !p.loop; };
  M.isLatch = function (p) { return !!p.loop && !p.gate; };
  M.modeLabel = function (p) { var g = MCH.gateLabel || 'GATE'; return p.gate && p.loop ? g + ' + LOOP' : p.gate ? g : p.loop ? 'LOOP' : 'ONE SHOT'; };
  M.modeLetter = function (p) { var g = (MCH.gateLabel || 'GATE')[0]; return p.gate && p.loop ? g + 'L' : p.gate ? g : p.loop ? 'L' : 'O'; };

  // notas iguales y solapadas en la misma tecla (la SP y la MPC las permiten; Live no)
  M.cleanNotes = function (list, L) {
    var per = {}, out = [];
    list.forEach(function (n) { (per[n.k] = per[n.k] || []).push(n); });
    Object.keys(per).forEach(function (k) {
      var a = per[k].sort(function (x, y) { return x.t - y.t; }), keep = [];
      a.forEach(function (n) {
        var last = keep[keep.length - 1];
        if (last && Math.abs(n.t - last.t) < 1e-6) return;
        if (last && last.t + last.d > n.t - 0.0005) last.d = Math.max(n.t - last.t - 0.0005, 0.01);
        keep.push(n);
      });
      keep.forEach(function (n) { n.d = Math.max(0.01, Math.min(n.d, L - n.t)); out.push(n); });
    });
    return out.sort(function (x, y) { return x.t - y.t || x.k - y.k; });
  };

  /* ---------- un proyecto de la otra máquina → esta (al abrir) ----------
     SP Live Head abre proyectos de la MPC Sample y MPC-Head los de la SP-404MK2. El lector deja P.levelScale ('sp' | 'mpc');
     aquí se pasan los niveles a la escala de esta máquina (por dB), los grupos de silencio a su rango, los bancos de pads y de
     patrones a los suyos (la MPC Sample solo tiene A–H: los de I y J van a bancos libres o, si no caben, se quitan con aviso)
     y el tempo a su forma (SP: por banco; MPC: por secuencia). */
  /* ---- orden de los pads de cada máquina (petición del usuario, 26.12.60): SP-404MK2 y Koala ponen el pad 1 arriba a la
     izquierda; la MPC Sample y Melodee, abajo. Al pasar de una a otra, cada pad va al MISMO SITIO de la rejilla (la fila de
     arriba sigue arriba) aunque cambie su número: pad 1 de la SP ⇄ pad 13 de la MPC. P.padOrder = orden de la máquina de la
     que vienen los números de los pads ('top' | 'bottom'); sin él, el de esta app. */
  M.flipIndex = function (i) { return (3 - Math.floor(i / 4)) * 4 + (i % 4); };
  function flipLabel(id) { var n = Number(String(id).slice(1)) - 1; return /^[A-J]\d\d$/.test(id) && n >= 0 && n < 16 ? M.padLabel(id[0], M.flipIndex(n)) : id; }
  // cambia P: cada pad a la fila simétrica de su banco; las notas de los bancos lo siguen (notesToo) o ya van por sitio
  function flipPads(P, notesToo) {
    P.pads.forEach(function (p) { p.index = M.flipIndex(p.index); p.id = M.padLabel(p.bank, p.index); });
    P.padById = {}; P.pads.forEach(function (p) { P.padById[p.id] = p; });
    P.patterns.forEach(function (pt) {
      var nc = {};
      Object.keys(pt.clips).forEach(function (k) {
        if (k.length === 1) nc[k] = !notesToo ? pt.clips[k] : pt.clips[k].map(function (n) {
          var i = M.padIndexFromNote(n.k); return i < 0 ? n : Object.assign({}, n, { k: M.padNote(M.flipIndex(i)) });
        });
        else nc[flipLabel(k)] = pt.clips[k];                         // pista cromática de un pad
      });
      pt.clips = nc;
    });
    if (P.mpc && P.mpc.current) P.mpc.current = flipLabel(P.mpc.current);
  }
  /* Copia de P con los números de pad de la máquina `order` (para escribir el proyecto de la otra máquina). P no cambia. */
  M.inOrder = function (P, order) {
    if ((P.padOrder || MCH.padOrder || 'top') === order) return P;
    var Q = Object.assign({}, P, {
      pads: P.pads.map(function (p) { return Object.assign({}, p); }),
      patterns: P.patterns.map(function (pt) { return Object.assign({}, pt, { clips: Object.assign({}, pt.clips) }); }),
      mpc: P.mpc ? Object.assign({}, P.mpc) : P.mpc
    });
    flipPads(Q, true); Q.padOrder = order;
    return Q;
  };
  M.fitMachine = function (P) {
    var W = P.warnings = P.warnings || [];
    var here = MCH.padOrder || 'top', from = P.padOrder || here;
    if (from !== here) {
      flipPads(P, !P.notesByPlace);
      W.push('Pads en el mismo sitio que en ' + (P.origin || 'la otra máquina') + ' (la fila de arriba sigue arriba): en la ' + (MCH.name || 'máquina') +
        ' el pad 1 está ' + (here === 'bottom' ? 'abajo' : 'arriba') + ' a la izquierda, así que cambian los números (pad 1 ⇄ pad 13).');
    }
    P.padOrder = here; delete P.notesByPlace;
    var src = P.levelScale || M.SCALE_ID, dst = M.SCALE_ID;
    if (src !== dst && M.SCALES[src]) P.pads.forEach(function (pad) { if (pad.level != null) pad.level = M.SCALES[dst].level(M.SCALES[src].db(pad.level)); });
    P.levelScale = dst;
    var mm = MCH.muteMax || 10, mc = 0;
    P.pads.forEach(function (pad) { if ((pad.mute | 0) > mm) { pad.mute = 0; mc++; } });
    if (mc) W.push(mc + ' pad(s) tenían un grupo de silencio mayor que ' + mm + ' (el máximo de la ' + (MCH.name || 'máquina') + '): se ha quitado.');
    // bancos de pads
    var allowed = BANKS, moved = [], lostPads = 0, lostNotes = 0;
    var badPadBanks = []; P.pads.forEach(function (p) { if (allowed.indexOf(p.bank) < 0 && badPadBanks.indexOf(p.bank) < 0) badPadBanks.push(p.bank); });
    badPadBanks.sort();
    var freePad = allowed.filter(function (b) { return !P.pads.some(function (p) { return p.bank === b; }) && !P.patterns.some(function (pt) { return (pt.clips[b] || []).length; }); });
    var bankMap = {};
    badPadBanks.forEach(function (b) { var nb = freePad.shift(); bankMap[b] = nb || null; if (nb) moved.push('pads ' + b + ' → ' + nb); });
    if (badPadBanks.length) {
      var keep = [];
      P.pads.forEach(function (p) {
        if (allowed.indexOf(p.bank) >= 0) { keep.push(p); return; }
        var nb = bankMap[p.bank]; if (!nb) { lostPads++; return; }
        var old = p.id; p.bank = nb; p.id = M.padLabel(nb, p.index); keep.push(p);
        P.patterns.forEach(function (pt) { if (pt.clips[old]) { pt.clips[p.id] = pt.clips[old]; delete pt.clips[old]; } });
      });
      P.pads = keep; P.padById = {}; keep.forEach(function (p) { P.padById[p.id] = p; });
      P.patterns.forEach(function (pt) {
        Object.keys(pt.clips).forEach(function (k) {
          if (k.length !== 1 || allowed.indexOf(k) >= 0) { if (k.length > 1 && !P.padById[k]) { lostNotes += pt.clips[k].length; delete pt.clips[k]; } return; }
          var nb = bankMap[k]; if (nb) { pt.clips[nb] = (pt.clips[nb] || []).concat(pt.clips[k]); } else lostNotes += pt.clips[k].length;
          delete pt.clips[k];
        });
      });
    }
    // bancos de patrones
    var badPat = P.patterns.filter(function (pt) { return allowed.indexOf(pt.id[0]) < 0; }), lostPats = 0;
    if (badPat.length) {
      var used = {}; P.patterns.forEach(function (pt) { used[pt.id[0]] = 1; });
      var freeP = allowed.filter(function (b) { return !used[b]; }), pmap = {};
      badPat.forEach(function (pt) {
        var b = pt.id[0]; if (!(b in pmap)) { pmap[b] = freeP.shift() || null; if (pmap[b]) moved.push('patrones ' + b + ' → ' + pmap[b]); }
        if (!pmap[b]) { lostPats++; pt._drop = true; return; }
        var nid = pmap[b] + pt.id.slice(1);
        if (P.tempo && P.tempo.pats && P.tempo.pats[pt.id]) { P.tempo.pats[nid] = P.tempo.pats[pt.id]; delete P.tempo.pats[pt.id]; }
        pt.id = nid;
      });
      P.patterns = P.patterns.filter(function (pt) { return !pt._drop; });
      P.patterns.sort(function (a, b) { return M.cmpId(a.id, b.id); });
    }
    if (moved.length) W.push('La ' + (MCH.name || 'máquina') + ' solo tiene los bancos ' + allowed[0] + '–' + allowed[allowed.length - 1] + ': ' + moved.join(', ') + '.');
    if (lostPads || lostPats) W.push('No caben en los bancos ' + allowed[0] + '–' + allowed[allowed.length - 1] + ': ' + (lostPads ? lostPads + ' pad(s)' : '') + (lostPads && lostPats ? ' y ' : '') + (lostPats ? lostPats + ' patrón(es)' : '') + ' (se han quitado' + (lostNotes ? ', con ' + lostNotes + ' nota(s)' : '') + ').');
    if (P.bankLabels) Object.keys(P.bankLabels).forEach(function (b) { if (allowed.indexOf(b) < 0) delete P.bankLabels[b]; });
    // tempo
    if (P.tempo) {
      if (M.PER_PATTERN) {
        if (!P.tempo.pats) { P.tempo.pats = {}; P.patterns.forEach(function (pt) { if (pt.bpm > 0) P.tempo.pats[pt.id] = pt.bpm; }); }
      } else if (P.tempo.pats) {
        var diff = [];
        BANKS.forEach(function (b, bi) {
          var ps = P.patterns.filter(function (pt) { return pt.id[0] === b; }); if (!ps.length) return;
          var t0 = P.tempo.pats[ps[0].id] || ps[0].bpm; P.tempo.banks[bi] = t0;
          if (ps.some(function (pt) { return Math.abs((P.tempo.pats[pt.id] || pt.bpm) - t0) > 0.005; })) diff.push(b);
        });
        if (diff.length) W.push('En la SP el tempo es del banco de patrones: los bancos ' + diff.join(', ') + ' tenían secuencias con tempos distintos y toman el de la primera.');
        delete P.tempo.pats;
        if (P.tempo.sel !== 'project') P.patterns.forEach(function (pt) { pt.bpm = P.tempo.banks[M.bankOf(pt.id)]; });
      }
    }
    if (MCH.tsGlobal && P.patterns.length > 1) {
      var ts = P.patterns.map(function (pt) { return pt.tsNum + '/' + pt.tsDen; }).filter(function (v, i, a) { return a.indexOf(v) === i; });
      if (ts.length > 1) W.push('En la ' + MCH.name + ' todas las secuencias tienen el mismo compás; este proyecto tiene varios (' + ts.join(', ') + '): se conservan, pero al cambiar el compás en la app cambia en todas.');
    }
    P.warnings = W.filter(function (w, i) { return W.indexOf(w) === i; });   // dos llamadas no repiten avisos
    return P;
  };

  // ---------- pistas derivadas ----------
  M.trackKeyForPad = function (pad) { return pad.chromatic ? pad.id : pad.bank; };
  M.tracks = function (P) {
    var T = [], banks = {};
    P.pads.forEach(function (p) { if (M.hasSound(p) && !p.chromatic) banks[p.bank] = 1; });
    // también los bancos con notas (aunque falte la muestra) para no perderlas de vista
    P.patterns.forEach(function (pat) { Object.keys(pat.clips).forEach(function (k) { if (k.length === 1 && pat.clips[k].length) banks[k] = 1; }); });
    BANKS.forEach(function (b, bi) { if (banks[b]) T.push({ idx: b, kind: 'drum', bank: b, padId: null, name: M.bankName(P, b), css: COLORS[bi] }); });
    P.pads.forEach(function (p, i) {
      if (p.chromatic) T.push({ idx: p.id, kind: 'chrom', bank: p.bank, padId: p.id, name: p.id + ' ' + (p.name || '') + ' (cromático)', css: COLORS[(BANKS.indexOf(p.bank) + 5) % 10] });
    });
    P.tracks = T;
    return T;
  };
  M.trackByIdx = function (P, idx) { for (var i = 0; i < P.tracks.length; i++) if (P.tracks[i].idx === idx) return P.tracks[i]; return null; };

  // ---------- patrones ----------
  M.patternById = function (P, id) { for (var i = 0; i < P.patterns.length; i++) if (P.patterns[i].id === id) return P.patterns[i]; return null; };
  /* ---------- tempo (como en la SP, manual v5.50 p. 89–91) ----------
     Cada banco A–J tiene su tempo, común a todos sus patrones (y base del BPM SYNC de sus muestras); los bancos que comparten
     botón (A/F, B/G…) tienen cada uno el suyo. TEMPO SEL = «PROJECT»: todos los patrones van al tempo del proyecto.
     P.tempo = { banks: [10 BPM], project: BPM, sel: 'bank' | 'project' }. pat.bpm es siempre el tempo efectivo de su banco. */
  M.TEMPO_MIN = 40; M.TEMPO_MAX = 200;
  /* CHROMATIC de la SP: semitonos del pad i (0–15, pad 1 = arriba a la izquierda) con el 0 en el pad «zero» (1–16, 5 por defecto).
     La escala sube desde abajo a la izquierda: pad 13 = 0.º, 14, 15, 16, 9, 10 … 4 = 15.º (pantalla de la SP, foto del usuario). */
  M.chromPos = BOTTOM ? function (i) { return i; } : function (i) { return (3 - Math.floor(i / 4)) * 4 + (i % 4); };   // MPC: pad 1 = el más grave
  M.chromKey = function (i, zero) { return M.chromPos(i) - M.chromPos(((zero || 5) - 1) | 0); };
  M.bankOf = function (id) { return BANKS.indexOf(String(id)[0]); };
  M.PER_PATTERN = MCH.tempo === 'pattern';      // MPC: cada secuencia tiene su tempo (o el del proyecto: Master Tempo)
  M.tempoOf = function (P, bank) {
    var T = M.ensureTempo(P);
    if (T.sel === 'project') return T.project;
    if (M.PER_PATTERN) {
      var pid = typeof bank === 'string' && bank.length > 1 ? bank : null;
      if (pid && T.pats && T.pats[pid] > 0) return T.pats[pid];
      var pt = pid ? M.patternById(P, pid) : null; if (pt && pt.bpm > 0) return pt.bpm;
      var b0 = typeof bank === 'number' ? bank : M.bankOf(bank);
      return T.banks[b0] || T.project || 90;
    }
    var b = typeof bank === 'number' ? bank : M.bankOf(bank);
    return T.sel === 'project' ? T.project : (T.banks[b] || 90);
  };
  /* Crea P.tempo si falta (proyectos de antes o de Live): cada banco toma el tempo de su primer patrón; si sus patrones
     tenían tempos distintos, se igualan (en la SP no puede ser) y se avisa */
  M.ensureTempo = function (P, quiet) {
    if (P.tempo && P.tempo.banks && P.tempo.banks.length === 10) return P.tempo;
    var src = P.spInfo && P.spInfo.tempos, banks = [];
    for (var b = 0; b < 10; b++) banks.push(src && src[b] ? src[b] : 90);
    var seen = {};
    P.patterns.slice().sort(function (x, y) { return M.cmpId(x.id, y.id); }).forEach(function (pat) {
      var b = M.bankOf(pat.id); if (b < 0 || seen[b]) return; seen[b] = 1; if (pat.bpm > 0) banks[b] = pat.bpm;
    });
    P.tempo = { banks: banks, project: (P.spInfo && P.spInfo.project) || banks[0] || 90, sel: (P.spInfo && P.spInfo.sel) || 'bank' };
    if (M.PER_PATTERN) {        // cada patrón conserva su tempo
      P.tempo.pats = {}; P.patterns.forEach(function (pt) { if (pt.bpm > 0) P.tempo.pats[pt.id] = pt.bpm; });
      return P.tempo;
    }
    var fixed = M.syncTempos(P);
    if (fixed.length && !quiet) (P.warnings = P.warnings || []).push('En la SP-404MK2 todos los patrones de un banco van al mismo tempo: ' +
      fixed.map(function (f) { return f.id + ' ' + SPL.fmtBpm(f.from) + ' → ' + SPL.fmtBpm(f.to); }).join(', ') + ' BPM (el del primer patrón de su banco).');
    return P.tempo;
  };
  /* Pone a cada patrón el tempo de su banco (o el del proyecto). Devuelve los que cambiaron. */
  M.syncTempos = function (P) {
    var out = [];
    if (M.PER_PATTERN && P.tempo && P.tempo.sel !== 'project') {
      P.tempo.pats = P.tempo.pats || {};
      P.patterns.forEach(function (pat) { if (P.tempo.pats[pat.id] > 0) pat.bpm = P.tempo.pats[pat.id]; else if (pat.bpm > 0) P.tempo.pats[pat.id] = pat.bpm; });
      return out;
    }
    P.patterns.forEach(function (pat) {
      var t = M.tempoOf(P, pat.id);
      if (!(Math.abs((pat.bpm || 0) - t) < 0.005)) { out.push({ id: pat.id, from: pat.bpm, to: t }); pat.bpm = t; }
    });
    return out;
  };
  /* Cambia el tempo del banco del patrón (o el del proyecto con TEMPO SEL = PROJECT): todos sus patrones lo siguen */
  M.setTempo = function (P, bank, bpm) {
    var T = M.ensureTempo(P), b = typeof bank === 'number' ? bank : M.bankOf(bank);
    bpm = Math.round(Math.max(M.TEMPO_MIN, Math.min(M.TEMPO_MAX, bpm)) * 100) / 100;
    if (M.PER_PATTERN && T.sel !== 'project') {      // MPC: solo esa secuencia
      var one = typeof bank === 'string' && bank.length > 1 ? M.patternById(P, bank) : null;
      if (one) { T.pats = T.pats || {}; T.pats[one.id] = bpm; one.bpm = bpm; return [one]; }
    }
    if (T.sel === 'project') T.project = bpm; else T.banks[b] = bpm;
    M.syncTempos(P);
    return P.patterns.filter(function (p) { return T.sel === 'project' || M.bankOf(p.id) === b; });
  };
  M.setTempoSel = function (P, sel) {
    var T = M.ensureTempo(P);
    if (M.PER_PATTERN && T.sel === 'project' && sel !== 'project') { T.sel = 'bank'; P.patterns.forEach(function (pt) { pt.bpm = (T.pats && T.pats[pt.id]) || T.project; }); return; }
    T.sel = sel === 'project' ? 'project' : 'bank'; M.syncTempos(P);
    if (M.PER_PATTERN && T.sel === 'project') P.patterns.forEach(function (pt) { pt.bpm = T.project; });
  };

  M.newPattern = function (P, id, tpl) {
    var p = { id: id, bpm: (P.tempo || P.spInfo) ? M.tempoOf(P, id) : (tpl ? tpl.bpm : 90), tsNum: tpl ? tpl.tsNum : 4, tsDen: tpl ? tpl.tsDen : 4, beats: 0, clips: {}, isNew: true };
    p.beats = M.beatsPerBar(p) * 2;
    P.patterns.push(p);
    P.patterns.sort(function (a, b) { return M.cmpId(a.id, b.id); });
    return p;
  };
  M.deletePattern = function (P, pat) { P.patterns = P.patterns.filter(function (p) { return p !== pat; }); };

  // ---------- pad cromático ⇄ banco: se pasan sus notas de una pista a otra ----------
  M.setChromatic = function (P, pad, on) {
    if (!!pad.chromatic === !!on) return;
    var note = M.padNote(pad.index);
    P.patterns.forEach(function (pat) {
      if (on) {
        var src = pat.clips[pad.bank] || [], keep = [], moved = [];
        src.forEach(function (n) { if (n.k === note) moved.push({ t: n.t, d: n.d, v: n.v, k: 60 }); else keep.push(n); });
        pat.clips[pad.bank] = keep;
        if (moved.length) pat.clips[pad.id] = (pat.clips[pad.id] || []).concat(moved);
      } else {
        var ch = pat.clips[pad.id] || [];
        if (ch.length) pat.clips[pad.bank] = (pat.clips[pad.bank] || []).concat(ch.map(function (n) { return { t: n.t, d: n.d, v: n.v, k: note }; }));
        delete pat.clips[pad.id];
      }
    });
    pad.chromatic = !!on;
    M.tracks(P);
  };

  // Mover o intercambiar dos pads (como «arrastrar un pad a otro» en la SP): también se mueven sus notas.
  /* Duplicar un pad en otro (vacío o no): copia la muestra y los ajustes; las notas no se copian */
  M.duplicatePad = function (P, fromId, toId) {
    var a = P.padById[fromId]; if (!a || fromId === toId) return null;
    if (P.padById[toId]) M.removePad(P, toId);
    var b = M.newPad(P, toId);
    PADKEYS.forEach(function (k) { if (k !== 'id' && k !== 'wav' && k !== 'chromatic' && a[k] !== undefined) b[k] = a[k]; });
    b.data = a.data ? a.data.slice() : null; b.spRaw = a.spRaw ? a.spRaw.slice() : null;
    b.wav = toId + '_' + M.cleanName(b.name || toId) + '.wav';
    M.tracks(P);
    return b;
  };
  /* ---------- canales para Ableton ----------
     Cada pad puede ir a un canal (pad.group: «Baterías», «Bajo», «Samples» u otro nombre). Al exportar a Live, cada canal es una pista
     con su instrumento y sus notas; los pads sin canal siguen en «Banco X». P.groupOpts[nombre].split = una pista por pad. */
  M.GROUPS = ['Baterías', 'Bajo', 'Samples'];
  M.groupNames = function (P) {
    var out = M.GROUPS.slice();
    P.pads.forEach(function (p) { if (p.group && out.indexOf(p.group) < 0) out.push(p.group); });
    Object.keys(P.groupOpts || {}).forEach(function (g) { if (out.indexOf(g) < 0) out.push(g); });
    return out;
  };
  M.cleanGroup = function (g) { return String(g || '').replace(/[\u0000-\u001f"<>·]/g, '').replace(/\s+/g, ' ').trim().slice(0, 32); };
  /* Pistas de Live: [{ name, kind: 'drum' | 'chrom', pads: [...], group }], en el orden del primer pad.
     drum: Drum Rack; con canal, cada pad su nota desde 36 (C1) en orden de pad; sin canal («Banco X»), la nota de la rejilla de la SP.
     chrom: un pad tocado en cromático, pista Sampler (nota 60 = tono del pad). */
  M.liveTracks = function (P, opts) {
    var buses = !!(opts && opts.buses);
    var pads = P.pads.filter(M.hasSound).slice().sort(function (a, b) { return M.cmpId(a.id, b.id); });
    var groups = {}, order = [], out = [];
    pads.forEach(function (p) {
      var g = M.cleanGroup(p.group), key = g ? 'g:' + g : 'b:' + p.bank;
      if (!groups[key]) { groups[key] = { key: key, group: g, bank: g ? null : p.bank, pads: [] }; order.push(groups[key]); }
      groups[key].pads.push(p);
    });
    if (buses) {     // buses de efectos de la SP: los pads de un canal o banco van a una pista por bus (DRY, BUS 1, BUS 2)
      var res = [];
      order.forEach(function (G) {
        var by = {};
        G.pads.forEach(function (p) { (by[M.busOf(p)] = by[M.busOf(p)] || []).push(p); });
        var ks = Object.keys(by).map(Number).sort();
        if (!ks.length) { G.bus = 0; res.push(G); return; }
        ks.forEach(function (b) { res.push({ key: G.key + ':' + b, group: G.group, bank: G.bank, pads: by[b], bus: b, gfirst: G.pads[0].id }); });
      });
      order = res;
      order.forEach(function (G) { groups[G.key] = G; });
    }
    // bancos con notas de pads sin muestra (p. ej. tras «Borrar»): siguen en su pista «Banco X», como antes
    P.patterns.forEach(function (pat) {
      Object.keys(pat.clips).forEach(function (b) {
        if (b.length !== 1 || groups['b:' + b]) return;
        var orphan = (pat.clips[b] || []).some(function (n) { var i = M.padIndexFromNote(n.k), q = i >= 0 && P.padById[M.padLabel(b, i)]; return !(q && M.hasSound(q)); });
        if (orphan && !order.some(function (G) { return G.key.indexOf('b:' + b) === 0; })) { groups['b:' + b] = { key: 'b:' + b, group: '', bank: b, pads: [], bus: 0 }; order.push(groups['b:' + b]); }
      });
    });
    order.forEach(function (G) {
      var n0 = out.length, sfx = buses ? ' · ' + M.BUS_NAMES[G.bus | 0] : '';
      var drums = G.pads.filter(function (p) { return !p.chromatic; }), chrom = G.pads.filter(function (p) { return p.chromatic; });
      var split = G.group && P.groupOpts && P.groupOpts[G.group] && P.groupOpts[G.group].split;
      function nm(p) { return p.id + ' ' + String(p.name || '').replace(/["·]/g, '').trim().slice(0, 24); }
      if (G.group) {
        if (split) drums.forEach(function (p) { out.push({ name: G.group + ' · ' + nm(p), kind: 'drum', pads: [p], group: G.group, noteOf: function () { return 36; }, first: p.id }); });
        else if (drums.length) out.push({ name: G.group, kind: 'drum', pads: drums, group: G.group, noteOf: (function (list) { return function (p) { return 36 + list.indexOf(p); }; })(drums), first: drums[0].id });
        chrom.forEach(function (p) { out.push({ name: G.group + ' · ' + nm(p), kind: 'chrom', pads: [p], group: G.group, first: p.id }); });
      } else {
        if (drums.length || !G.pads.length) out.push({ name: 'Banco ' + G.bank, kind: 'drum', pads: drums, group: '', bank: G.bank, noteOf: function (p) { return M.padNote(p.index); }, first: drums.length ? drums[0].id : G.bank + '01' });
        chrom.forEach(function (p) { out.push({ name: nm(p) + ' (cromático)', kind: 'chrom', pads: [p], group: '', first: p.id }); });
      }
      for (var q = n0; q < out.length; q++) { out[q].bus = buses ? (G.bus | 0) : null; out[q].gfirst = G.gfirst || out[q].first; if (sfx) out[q].name += sfx; }
    });
    // primero los canales (en el orden de su primer pad); después, como siempre, los bancos y luego los pads cromáticos sin canal
    function rank(T) { return T.group ? 0 : T.kind === 'drum' ? 1 : 2; }
    out.sort(function (a, b) { return rank(a) - rank(b) || (buses && a.kind === 'drum' && b.kind === 'drum' ? M.cmpId(a.gfirst, b.gfirst) || (a.bus | 0) - (b.bus | 0) : 0) || M.cmpId(a.first, b.first) || (a.bus | 0) - (b.bus | 0); });
    var seen = {};      // las notas de pads sin muestra de un banco van solo a su primera pista «Banco X»
    out.forEach(function (T) { if (T.bank && T.kind === 'drum') { T.orphans = !seen[T.bank]; seen[T.bank] = true; } });
    return out;
  };

  /* Notas de un pad en todos los patrones (las de su pista de banco con su nota, o su pista cromática) */
  M.padNotes = function (P, id) {
    var pad = P.padById[id], k = M.padNote(Number(id.slice(1)) - 1), out = [];
    P.patterns.forEach(function (pat) {
      var l = pad && pad.chromatic ? (pat.clips[id] || []) : (pat.clips[id[0]] || []).filter(function (n) { return n.k === k; });
      if (l.length) out.push({ pat: pat, notes: l });
    });
    return out;
  };
  /* Copiar un pad en otro: muestra y ajustes (también CHROMATIC y canal) y, si se pide, también su secuencia
     (sus notas se duplican en el pad nuevo, en todos los patrones) */
  M.copyPad = function (P, fromId, toId, withNotes) {
    var a = P.padById[fromId]; if (!a || fromId === toId) return null;
    var src = withNotes ? M.padNotes(P, fromId) : [];
    var b = M.duplicatePad(P, fromId, toId); if (!b) return null;
    b.chromatic = !!a.chromatic;
    src.forEach(function (x) {
      var pat = x.pat, copy = x.notes.map(function (n) { var c = { t: n.t, d: n.d, v: n.v, k: n.k }; if (n.x) c.x = n.x; if (n.b3) c.b3 = n.b3; return c; });
      if (b.chromatic) pat.clips[toId] = (pat.clips[toId] || []).concat(copy);
      else { var k = M.padNote(b.index); pat.clips[b.bank] = (pat.clips[b.bank] || []).concat(copy.map(function (n) { n.k = k; return n; })); }
    });
    M.tracks(P);
    return b;
  };
  /* Mover (o intercambiar) un pad. withNotes (por defecto sí): sus notas van con él; si no, se quedan en el hueco de antes */
  M.movePad = function (P, fromId, toId, exchange, withNotes) {
    var a = P.padById[fromId], b = P.padById[toId];
    if (!a || fromId === toId) return;
    if (withNotes === false) {
      function relabel0(pad, id) { delete P.padById[pad.id]; pad.id = id; pad.bank = id[0]; pad.index = Number(id.slice(1)) - 1; P.padById[id] = pad; }
      if (b && !exchange) M.removePad(P, toId);
      if (b && exchange) relabel0(b, '__tmp');
      relabel0(a, toId);
      if (b && exchange) relabel0(b, fromId);
      P.pads.sort(function (x, y) { return M.cmpId(x.id, y.id); });
      M.tracks(P);
      return;
    }
    function noteOf(id) { return M.padNote(Number(id.slice(1)) - 1); }
    function relabel(pad, id) { delete P.padById[pad.id]; pad.id = id; pad.bank = id[0]; pad.index = Number(id.slice(1)) - 1; P.padById[id] = pad; }
    // notas: se sacan las de los dos pads y se vuelven a poner cambiadas
    P.patterns.forEach(function (pat) {
      var na = [], nb = [];
      [[fromId, na], [toId, nb]].forEach(function (x) {
        var id = x[0], pad = P.padById[id];
        if (pad && pad.chromatic) { (pat.clips[id] || []).forEach(function (n) { x[1].push(n); }); delete pat.clips[id]; }
        else {
          var k = noteOf(id), list = pat.clips[id[0]] || [];
          pat.clips[id[0]] = list.filter(function (n) { if (n.k === k) { x[1].push(n); return false; } return true; });
        }
      });
      function put(notes, id, chrom) {
        if (!notes.length) return;
        if (chrom) pat.clips[id] = (pat.clips[id] || []).concat(notes);
        else { var k = noteOf(id); pat.clips[id[0]] = (pat.clips[id[0]] || []).concat(notes.map(function (n) { return { t: n.t, d: n.d, v: n.v, k: k }; })); }
      }
      put(na, toId, a.chromatic);
      if (b && exchange) put(nb, fromId, b.chromatic);
    });
    if (b && !exchange) M.removePad(P, toId);
    if (b && exchange) { relabel(b, '__tmp'); }
    relabel(a, toId);
    if (b && exchange) relabel(b, fromId);
    P.pads.sort(function (x, y) { return M.cmpId(x.id, y.id); });
    M.tracks(P);
  };

  // ---------- WAV ----------
  M.parseWav = function (u8) {
    var dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    function str(o) { return String.fromCharCode(u8[o], u8[o + 1], u8[o + 2], u8[o + 3]); }
    if (u8.length < 44 || str(0) !== 'RIFF' || str(8) !== 'WAVE') return null;
    var o = 12, fmt = null, data = null;
    while (o + 8 <= u8.length) {
      var id = str(o), n = dv.getUint32(o + 4, true);
      if (id === 'fmt ') fmt = { format: dv.getUint16(o + 8, true), ch: dv.getUint16(o + 10, true), sr: dv.getUint32(o + 12, true), bits: dv.getUint16(o + 22, true) };
      else if (id === 'data') { data = { at: o + 8, n: Math.min(n, u8.length - o - 8) }; break; }
      o += 8 + n + (n & 1);
    }
    if (!fmt || !data) return null;
    return { sr: fmt.sr, ch: fmt.ch, bits: fmt.bits, format: fmt.format, frames: Math.floor(data.n / (fmt.ch * fmt.bits / 8)), dataAt: data.at };
  };
  // canales Float32 → WAV PCM 16 bit
  M.encodeWav16 = function (chans, sr) {
    var nc = chans.length, n = chans[0].length, out = new Uint8Array(44 + n * nc * 2), dv = new DataView(out.buffer);
    function s(o, t) { for (var i = 0; i < t.length; i++) out[o + i] = t.charCodeAt(i); }
    s(0, 'RIFF'); dv.setUint32(4, 36 + n * nc * 2, true); s(8, 'WAVE'); s(12, 'fmt ');
    dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, nc, true); dv.setUint32(24, sr, true);
    dv.setUint32(28, sr * nc * 2, true); dv.setUint16(32, nc * 2, true); dv.setUint16(34, 16, true); s(36, 'data'); dv.setUint32(40, n * nc * 2, true);
    var o = 44;
    for (var i = 0; i < n; i++) for (var c = 0; c < nc; c++) { var v = chans[c][i]; v = v > 1 ? 1 : v < -1 ? -1 : v || 0; dv.setInt16(o, Math.round(v < 0 ? v * 32768 : v * 32767), true); o += 2; }
    return out;
  };
  // decodifica a la frecuencia original (sin remuestrear) → AudioBuffer
  M.decode = async function (u8, sr) {
    var info = M.parseWav(u8);
    var rate = (info && info.sr) || sr || 48000;
    var ctx = new OfflineAudioContext(1, 1, rate);
    var ab = u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength);
    return await ctx.decodeAudioData(ab);
  };

  /* Pone una muestra en un pad desde un AudioBuffer (o {channels:[Float32Array], sampleRate}). Máximo 2 canales. */
  M.setPadAudio = function (pad, buf, name) {
    var nc = Math.min(2, buf.numberOfChannels || buf.channels.length), chans = [];
    for (var c = 0; c < nc; c++) chans.push(buf.getChannelData ? buf.getChannelData(c) : buf.channels[c]);
    var sr = buf.sampleRate;
    pad.data = M.encodeWav16(chans, sr);
    pad.sr = sr; pad.ch = nc; pad.frames = chans[0].length;
    pad.start = 0; pad.end = pad.frames; pad.loopTop = 0;
    if (name != null) pad.name = String(name).slice(0, 23);
    pad.wav = pad.id + '_' + M.cleanName(pad.name || pad.id) + '.wav';
    pad.buf = null; pad.revBuf = null; pad.bufErr = null;
  };
  /* Cargar un archivo de audio cualquiera (WAV, AIFF, MP3, FLAC… lo que decodifique el navegador) en un pad */
  M.loadFileIntoPad = async function (P, id, file) {
    var ab = await file.arrayBuffer();
    var ctx = new OfflineAudioContext(1, 1, 48000);
    var info = M.parseWav(new Uint8Array(ab));
    if (info && info.sr) ctx = new OfflineAudioContext(1, 1, info.sr);       // WAV: se conserva su frecuencia
    var buf = await ctx.decodeAudioData(ab.slice(0));
    if (!buf.length) throw new Error('El archivo no tiene audio');
    var pad = P.padById[id] || M.newPad(P, id);
    M.setPadAudio(pad, buf, String(file.name || 'muestra').replace(/\.[^.]+$/, ''));
    M.tracks(P);
    return pad;
  };

  // ---------- operaciones de muestra (las mismas que la SP: recortar y normalizar) ----------
  M.truncate = function (pad) {
    var b = pad.buf; if (!b) throw new Error('La muestra aún no está cargada');
    var s = Math.max(0, pad.start | 0), e = Math.min(pad.frames, pad.end | 0); if (!(e > s)) throw new Error('El inicio y el final no dejan nada');
    var chans = []; for (var c = 0; c < b.numberOfChannels && c < 2; c++) chans.push(b.getChannelData(c).slice(s, e));
    var lt = Math.max(0, (pad.loopTop | 0) - s);
    pad.data = M.encodeWav16(chans, pad.sr); pad.frames = e - s; pad.start = 0; pad.end = pad.frames; pad.loopTop = Math.min(lt, pad.frames - 1);
    pad.buf = null; pad.revBuf = null;
  };
  M.normalize = function (pad) {
    var b = pad.buf; if (!b) throw new Error('La muestra aún no está cargada');
    var peak = 0, chans = [];
    for (var c = 0; c < b.numberOfChannels && c < 2; c++) { var d = b.getChannelData(c); for (var i = 0; i < d.length; i++) { var a = Math.abs(d[i]); if (a > peak) peak = a; } }
    if (!(peak > 1e-6)) throw new Error('La muestra está en silencio');
    var g = 0.999 / peak;
    for (var c2 = 0; c2 < b.numberOfChannels && c2 < 2; c2++) { var src = b.getChannelData(c2), o = new Float32Array(src.length); for (var j = 0; j < src.length; j++) o[j] = src[j] * g; chans.push(o); }
    pad.data = M.encodeWav16(chans, pad.sr); pad.buf = null; pad.revBuf = null;
    return 20 * Math.log10(g);
  };
  M.clearPad = function (P, pad) {          // borrar la muestra (el pad queda vacío)
    pad.data = null; pad.frames = 0; pad.buf = null; pad.revBuf = null; pad.wav = null; pad.name = '';
    if (pad.chromatic) M.setChromatic(P, pad, false);
    M.removePad(P, pad.id); M.tracks(P);
  };

  // ---------- archivo propio de la app (.splive = zip con project.json + samples/*.wav) ----------
  var PADKEYS = ['id', 'name', 'wav', 'sr', 'ch', 'frames', 'start', 'end', 'loopTop', 'gate', 'loop', 'reverse', 'pingpong', 'attack', 'hold', 'release', 'bus', 'vinyl', 'group', 'level', 'pan', 'pitch', 'fine', 'mute', 'chromatic', 'spRaw', 'color', 'stretch', 'bpm', 'key'];
  M.toJSON = function (P) {
    return {
      app: SPL.app, machine: SPL.MACHINE.id, padOrder: SPL.MACHINE.padOrder || 'top', format: 2, version: SPL.version, saved: new Date().toISOString(), name: P.name, origin: P.origin || '',
      warnings: P.warnings || [],
      pads: P.pads.filter(M.hasSound).map(function (p) { var o = {}; PADKEYS.forEach(function (k) { o[k] = p[k]; }); return o; }),
      patterns: P.patterns.map(function (p) { var o = { id: p.id, bpm: p.bpm, tsNum: p.tsNum, tsDen: p.tsDen, beats: p.beats, clips: p.clips }; if (p.plug) o.plug = p.plug; return o; }),
      plugins: P.plugins && P.plugins.length ? P.plugins : undefined,
      groupOpts: P.groupOpts || {},
      tempo: M.ensureTempo(P), bankLabels: P.bankLabels || undefined, mpc: P.mpc || undefined
    };
  };
  M.saveZip = async function (P) {
    var z = new JSZip(), j = M.toJSON(P), used = {};
    P.pads.filter(M.hasSound).forEach(function (p, i) {
      var nm = p.wav || (p.id + '.wav'); if (used[nm]) nm = p.id + '_' + i + '.wav'; used[nm] = 1; j.pads[i].wav = nm;
      z.file('samples/' + nm, p.data);
    });
    if (P.pictures && SPL.screens) SPL.screens.NAMES.forEach(function (n) { z.file('pictures/' + n + '.bmp', SPL.screens.encode(P.pictures[n])); });
    z.file('project.json', JSON.stringify(j, null, 1));
    return await z.generateAsync({ type: 'blob', compression: 'DEFLATE', compressionOptions: { level: 3 }, mimeType: 'application/zip' });
  };
  M.isNativeZip = function (zip) { return !!zip.file('project.json'); };
  M.fromZip = async function (zip) {
    var j = JSON.parse(await zip.file('project.json').async('string'));
    if (j.app !== 'SP Live Head' && j.app !== 'MPC-Head') throw new Error('Este project.json no es de SP Live Head ni de MPC-Head.');
    var P = { v: 2, name: j.name || 'Proyecto', origin: j.origin || '', pads: [], padById: {}, patterns: [], tracks: [], warnings: j.warnings || [] };
    // escala de los niveles: la de la app que lo guardó (MPC-Head = MPC; SP Live Head y los antiguos = SP)
    P.levelScale = j.machine === 'mpc' || (!j.machine && j.app === 'MPC-Head') ? 'mpc' : 'sp';
    // números de pad de la app que lo guardó (MPC-Head = pad 1 abajo); sus notas ya van por sitio (nota 36 = abajo a la izquierda)
    P.padOrder = j.padOrder || (P.levelScale === 'mpc' ? 'bottom' : 'top'); P.notesByPlace = true;
    for (var i = 0; i < (j.pads || []).length; i++) {
      var q = j.pads[i], pad = M.newPad(P, q.id);
      PADKEYS.forEach(function (k) { if (q[k] !== undefined) pad[k] = q[k]; });
      if (q.mode && q.gate === undefined) { pad.gate = q.mode === 'gate'; pad.loop = q.mode === 'loop'; }   // primeros .splive de prueba
      var f = zip.file('samples/' + q.wav);
      if (f) pad.data = await f.async('uint8array'); else { pad.bufErr = 'Falta ' + q.wav; P.warnings.push('Falta la muestra ' + q.wav + ' del pad ' + q.id); }
    }
    (j.patterns || []).forEach(function (q) { var o = { id: q.id, bpm: q.bpm, tsNum: q.tsNum, tsDen: q.tsDen, beats: q.beats, clips: q.clips || {} }; if (q.plug) o.plug = q.plug; P.patterns.push(o); });
    if (j.plugins) P.plugins = j.plugins;   // pistas de BassHead (de Melodee): sus notas van en pattern.plug
    P.groupOpts = j.groupOpts || {};
    // Hasta la 26.12.19 las teclas de CHROMATIC leídas de la SP salían 4 semitonos altas (b3 − 137 en vez de b3 − 141)
    (function () {
      var v = String(j.version || '0').split('.').map(Number), old = (v[0] || 0) * 1e4 + (v[1] || 0) * 100 + (v[2] || 0) < 261220;
      var ch = (j.pads || []).filter(function (q) { return q.chromatic; }).map(function (q) { return q.id; });
      if (old && j.origin === 'SP-404MK2' && ch.length && (j.patterns || []).some(function (q) { return ch.some(function (id) { return q.clips && q.clips[id] && q.clips[id].length; }); }))
        P.warnings.push('Proyecto leído de la SP con una versión anterior a la 26.12.20: las notas de ' + ch.join(', ') + ' (CHROMATIC) pueden estar 4 semitonos más altas de lo que suena en la SP. Para tenerlas bien, vuelve a abrirlo desde la SP o desde su zip.');
    })();
    if (j.tempo && j.tempo.banks) { P.tempo = { banks: j.tempo.banks.slice(0, 10), project: j.tempo.project || 90, sel: j.tempo.sel === 'project' ? 'project' : 'bank' }; if (j.tempo.pats) P.tempo.pats = j.tempo.pats; }
    if (j.bankLabels) P.bankLabels = j.bankLabels;
    if (j.mpc) P.mpc = j.mpc;
    if (SPL.screens && zip.file('pictures/startup_1.bmp')) {           // pantallas de la SP (26.12.77)
      try { var pic = {}; for (var pi = 0; pi < SPL.screens.NAMES.length; pi++) { var pf = zip.file('pictures/' + SPL.screens.NAMES[pi] + '.bmp'); pic[SPL.screens.NAMES[pi]] = pf ? SPL.screens.decode(await pf.async('uint8array')) : new Uint8Array(8192); } P.pictures = pic; }
      catch (e) { P.warnings.push('Las pantallas guardadas no se pueden leer: ' + e.message); }
    }
    M.ensureTempo(P);
    P.patterns.sort(function (a, b) { return M.cmpId(a.id, b.id); });
    if (!P.patterns.length) M.newPattern(P, 'A01', null);
    M.tracks(P);
    return P;
  };
})();
