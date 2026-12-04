/* SP Live Head — operaciones de edición sobre los patrones (con deshacer / rehacer) */
(function () {
  'use strict';
  var SPL = window.SPL;
  var E = SPL.edit = {};
  var undo = [], redo = [];

  function snap(pat) {
    return JSON.stringify({ clips: pat.clips, beats: pat.beats, tsNum: pat.tsNum, tsDen: pat.tsDen });   // el tempo es del banco: no va en deshacer
  }
  function restore(pat, s) {
    var o = JSON.parse(s);
    pat.clips = o.clips; pat.beats = o.beats; pat.tsNum = o.tsNum; pat.tsDen = o.tsDen;
  }
  E.snapshot = snap;
  E.restore = restore;
  E.commit = function (pat, before) {            // se llama tras un cambio; before = snap(pat) anterior
    if (snap(pat) === before) return false;
    undo.push({ pat: pat, s: before });
    if (undo.length > 80) undo.shift();
    redo = [];
    SPL.modified = true;
    return true;
  };
  E.reset = function () { undo = []; redo = []; };
  E.canUndo = function () { return undo.length > 0; };
  E.canRedo = function () { return redo.length > 0; };
  E.undo = function () {
    var u = undo.pop(); if (!u) return null;
    redo.push({ pat: u.pat, s: snap(u.pat) });
    restore(u.pat, u.s); SPL.modified = true;
    return u.pat;
  };
  E.redo = function () {
    var u = redo.pop(); if (!u) return null;
    undo.push({ pat: u.pat, s: snap(u.pat) });
    restore(u.pat, u.s); SPL.modified = true;
    return u.pat;
  };

  E.forEachNote = function (pat, fn) {
    Object.keys(pat.clips).forEach(function (ti) { pat.clips[ti].forEach(function (n) { fn(n, ti); }); });
  };

  // cuantizar los inicios de todas las notas del patrón a la rejilla g (en negras)
  E.quantize = function (pat, g) {
    if (!(g > 0)) return 0;
    var cnt = 0, L = pat.beats;
    E.forEachNote(pat, function (n) {
      var t = Math.round(n.t / g) * g;
      if (t >= L - 1e-6) t = 0;
      if (Math.abs(t - n.t) > 1e-6) cnt++;
      n.t = t;
    });
    return cnt;
  };

  E.applySwing = function (pat, g, pct) {
    E.forEachNote(pat, function (n) { n.t = SPL.audio.swingTime(n.t, g, pct); });
  };

  E.beatsPerBar = function (pat) { return pat.tsNum * 4 / pat.tsDen; };
  E.bars = function (pat) { return pat.beats / E.beatsPerBar(pat); };

  E.setBars = function (pat, bars) {
    var nb = Math.max(1, Math.round(bars)) * E.beatsPerBar(pat);
    pat.beats = nb;
    Object.keys(pat.clips).forEach(function (ti) {
      pat.clips[ti] = pat.clips[ti].filter(function (n) { return n.t < nb - 1e-6; });
      pat.clips[ti].forEach(function (n) { n.d = Math.min(n.d, nb - n.t); });
    });
  };

  E.setTimeSig = function (pat, num, den) {
    var bars = E.bars(pat);
    pat.tsNum = num; pat.tsDen = den;
    E.setBars(pat, bars);
  };

  E.double = function (pat) {
    var L = pat.beats;
    Object.keys(pat.clips).forEach(function (ti) {
      var add = pat.clips[ti].map(function (n) { return { t: n.t + L, d: n.d, v: n.v, k: n.k }; });
      pat.clips[ti] = pat.clips[ti].concat(add);
    });
    pat.beats = L * 2;
  };

  E.clearTrack = function (pat, ti) { pat.clips[ti] = []; };
  E.clearPattern = function (pat) { Object.keys(pat.clips).forEach(function (ti) { pat.clips[ti] = []; }); };

  E.copyInto = function (src, dst) {
    dst.clips = JSON.parse(JSON.stringify(src.clips));
    dst.beats = src.beats; dst.bpm = src.bpm; dst.tsNum = src.tsNum; dst.tsDen = src.tsDen;
  };

  E.countNotes = function (pat) {
    var n = 0;
    Object.keys(pat.clips).forEach(function (ti) { n += pat.clips[ti].length; });
    return n;
  };

  E.GRIDS = [
    { id: '4', label: '1/4', beats: 1 }, { id: '8', label: '1/8', beats: 0.5 }, { id: '16', label: '1/16', beats: 0.25 },
    { id: '32', label: '1/32', beats: 0.125 }, { id: '8t', label: '1/8 tresillo', beats: 1 / 3 }, { id: '16t', label: '1/16 tresillo', beats: 1 / 6 },
    { id: 'free', label: 'Libre', beats: 0 }
  ];
  E.gridBeats = function (id) { for (var i = 0; i < E.GRIDS.length; i++) if (E.GRIDS[i].id === id) return E.GRIDS[i].beats; return 0.25; };
})();
