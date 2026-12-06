// @ts-nocheck
/* 内蔵エフェクトの計算（ブラウザ版）。Rust の crates/matsuko-audio/src/fx.rs と同じ計算。
   fxFactory は外の名前を使わない（AudioWorklet の中へ文字列にして渡す）。
   spec：{id, kind, p: {項目: 値}, key: ダッキングのきっかけがあるか} */
export function fxFactory(SR) {
  var db2 = function (d) { return Math.pow(10, d / 20); };
  var linDb = function (x) { return 20 * Math.log10(x + 1e-9); };
  var coef = function (ms) { return ms <= 0 ? 0 : Math.exp(-1 / (ms * 0.001 * SR)); };
  var R2 = Math.SQRT1_2;

  function bqCoefs(t, f, g, q) {
    var w = 2 * Math.PI * Math.min(Math.max(f, 10), SR * 0.49) / SR, s = Math.sin(w), c = Math.cos(w);
    var a = Math.pow(10, g / 40), al = s / (2 * Math.max(q, 0.05)), sa = 2 * Math.sqrt(a) * (s / 2 * Math.SQRT2), k;
    if (t === 'hp') k = [(1 + c) / 2, -(1 + c), (1 + c) / 2, 1 + al, -2 * c, 1 - al];
    else if (t === 'lp') k = [(1 - c) / 2, 1 - c, (1 - c) / 2, 1 + al, -2 * c, 1 - al];
    else if (t === 'peak') k = [1 + al * a, -2 * c, 1 - al * a, 1 + al / a, -2 * c, 1 - al / a];
    else if (t === 'ls') k = [a * ((a + 1) - (a - 1) * c + sa), 2 * a * ((a - 1) - (a + 1) * c), a * ((a + 1) - (a - 1) * c - sa), (a + 1) + (a - 1) * c + sa, -2 * ((a - 1) + (a + 1) * c), (a + 1) + (a - 1) * c - sa];
    else k = [a * ((a + 1) + (a - 1) * c + sa), -2 * a * ((a - 1) + (a + 1) * c), a * ((a + 1) + (a - 1) * c - sa), (a + 1) - (a - 1) * c + sa, 2 * ((a - 1) - (a + 1) * c), (a + 1) - (a - 1) * c - sa];
    return [k[0] / k[3], k[1] / k[3], k[2] / k[3], k[4] / k[3], k[5] / k[3]];
  }
  function Bq() { this.k = [1, 0, 0, 0, 0]; this.z = [0, 0, 0, 0]; this.on = false; }
  Bq.prototype.set = function (t, f, g, q) { this.k = bqCoefs(t, f, g, q); this.on = true; };
  Bq.prototype.run = function (ch, x) { var k = this.k, z = this.z, i = ch * 2, y = k[0] * x + z[i]; z[i] = k[1] * x - k[3] * y + z[i + 1]; z[i + 1] = k[2] * x - k[4] * y; return y; };
  Bq.prototype.reset = function () { this.z = [0, 0, 0, 0]; };

  var make = {
    eq: function () {
      var f = [new Bq(), new Bq(), new Bq(), new Bq(), new Bq(), new Bq()];
      return {
        set: function (p) {
          var b = [[p.lc > 0, 'hp', p.lc, 0, R2], [Math.abs(p.lsg) > 0.01, 'ls', p.lsf, p.lsg, 1], [Math.abs(p.p1g) > 0.01, 'peak', p.p1f, p.p1g, p.p1q], [Math.abs(p.p2g) > 0.01, 'peak', p.p2f, p.p2g, p.p2q], [Math.abs(p.hsg) > 0.01, 'hs', p.hsf, p.hsg, 1], [p.hc > 0, 'lp', p.hc, 0, R2]];
          b.forEach(function (x, i) { if (x[0]) f[i].set(x[1], x[2], x[3], x[4]); else f[i].on = false; });
        },
        run: function (L, R, n) { for (var j = 0; j < 6; j++) { var b = f[j]; if (!b.on) continue; for (var i = 0; i < n; i++) { L[i] = b.run(0, L[i]); R[i] = b.run(1, R[i]); } } },
        reset: function () { f.forEach(function (b) { b.reset(); }); },
      };
    },
    comp: function () {
      var th, ra, kn, at, re, mu, env = 0;
      function curve(x) { var d = x - th, y; if (2 * d < -kn) y = x; else if (kn > 0 && 2 * Math.abs(d) <= kn) y = x + (1 / ra - 1) * Math.pow(d + kn / 2, 2) / (2 * kn); else y = th + d / ra; return Math.min(0, y - x); }
      return {
        set: function (p) { th = p.th; ra = p.ra; kn = p.kn; at = coef(p.at); re = coef(p.re); mu = p.mu; },
        run: function (L, R, n) { for (var i = 0; i < n; i++) { var gr = curve(linDb(Math.max(Math.abs(L[i]), Math.abs(R[i])))), c = gr < env ? at : re; env = c * env + (1 - c) * gr; var g = Math.pow(10, (env + mu) / 20); L[i] *= g; R[i] *= g; } },
        reset: function () { env = 0; },
      };
    },
    lim: function () {
      var gn, ce, re, g = 1;
      return {
        set: function (p) { gn = db2(p.gn); ce = db2(p.ce); re = coef(p.re); },
        run: function (L, R, n) { for (var i = 0; i < n; i++) { var l = L[i] * gn, r = R[i] * gn, pk = Math.max(Math.abs(l), Math.abs(r)), need = pk > ce ? ce / pk : 1; g = need < g ? need : re * g + (1 - re) * need; L[i] = l * g; R[i] = r * g; } },
        reset: function () { g = 1; },
      };
    },
    gate: function () {
      var th, floor, at, re, hold, det = 0, cnt = 0, g = 0, dr = coef(10);
      return {
        set: function (p) { th = db2(p.th); floor = db2(-p.rg); at = coef(p.at); re = coef(p.re); hold = Math.floor(p.ho * 0.001 * SR); },
        run: function (L, R, n) {
          for (var i = 0; i < n; i++) {
            var lv = Math.max(Math.abs(L[i]), Math.abs(R[i])), t; det = lv > det ? lv : dr * det;
            if (det > th) { cnt = hold; t = 1; } else if (cnt > 0) { cnt--; t = 1; } else t = floor;
            var c = t > g ? at : re; g = c * g + (1 - c) * t; L[i] *= g; R[i] *= g;
          }
        },
        reset: function () { det = 0; cnt = 0; g = 0; },
      };
    },
    dess: function () {
      var hp = new Bq(), sh = new Bq(), f, th, am, at = coef(1), re = coef(60), env = 0, k = 0;
      return {
        set: function (p) { f = p.f; hp.set('hp', f, 0, R2); th = p.th; am = p.am; sh.set('hs', f, 0, 1); },
        run: function (L, R, n) {
          for (var i = 0; i < n; i++) {
            var hl = hp.run(0, L[i]), hr = hp.run(1, R[i]), lv = Math.max(Math.abs(hl), Math.abs(hr)), c = lv > env ? at : re; env = c * env + (1 - c) * lv;
            if (k === 0) { var red = Math.min(am, Math.max(0, linDb(env) - th)); sh.set('hs', f, -red, 1); k = 32; }
            k--; L[i] = sh.run(0, L[i]); R[i] = sh.run(1, R[i]);
          }
        },
        reset: function () { hp.reset(); sh.reset(); env = 0; k = 0; },
      };
    },
    rev: function () {
      var CB = [1116, 1188, 1277, 1356, 1422, 1491, 1557, 1617], AP = [556, 441, 341, 225], sc = function (x) { return Math.round(x * SR / 44100); };
      var ch = [0, 1].map(function (c) { return { c: CB.map(function (x) { return { b: new Float32Array(sc(x + c * 23)), i: 0, s: 0 }; }), a: AP.map(function (x) { return { b: new Float32Array(sc(x + c * 23)), i: 0 }; }) }; });
      var fb, d1, w1, w2, mx, o = [0, 0];
      return {
        set: function (p) { fb = p.sz / 100 * 0.28 + 0.7; d1 = p.dp / 100 * 0.4; var w = p.w / 100; mx = p.mx / 100 * 3; w1 = w / 2 + 0.5; w2 = (1 - w) / 2; },
        run: function (L, R, n) {
          for (var i = 0; i < n; i++) {
            var inp = (L[i] + R[i]) * 0.015;
            for (var q = 0; q < 2; q++) {
              var acc = 0, C = ch[q].c, A = ch[q].a, j;
              for (j = 0; j < 8; j++) { var cb = C[j], y = cb.b[cb.i]; cb.s = y * (1 - d1) + cb.s * d1; cb.b[cb.i] = inp + cb.s * fb; if (++cb.i >= cb.b.length) cb.i = 0; acc += y; }
              for (j = 0; j < 4; j++) { var ap = A[j], bb = ap.b[ap.i]; ap.b[ap.i] = acc + bb * 0.5; if (++ap.i >= ap.b.length) ap.i = 0; acc = bb - acc; }
              o[q] = acc;
            }
            L[i] += (o[0] * w1 + o[1] * w2) * mx; R[i] += (o[1] * w1 + o[0] * w2) * mx;
          }
        },
        reset: function () { ch.forEach(function (x) { x.c.forEach(function (c) { c.b.fill(0); c.s = 0; }); x.a.forEach(function (a) { a.b.fill(0); }); }); },
      };
    },
    dly: function () {
      var N = SR * 2 + 1, b = [new Float32Array(N), new Float32Array(N)], i = 0, d = 1, fb = 0, mx = 0;
      return {
        set: function (p) { d = Math.min(Math.max(Math.round(p.tm * 0.001 * SR), 1), SR * 2); fb = p.fb / 100; mx = p.mx / 100; },
        run: function (L, R, n) { for (var k = 0; k < n; k++) { var j = (i + N - d) % N, a = b[0][j], c = b[1][j]; b[0][i] = L[k] + a * fb; b[1][i] = R[k] + c * fb; L[k] += a * mx; R[k] += c * mx; if (++i >= N) i = 0; } },
        reset: function () { b[0].fill(0); b[1].fill(0); },
      };
    },
    duck: function () {
      var am, th, at, re, det = 0, g = 0, dr = coef(50);
      return {
        set: function (p) { am = p.am; th = db2(p.th); at = coef(p.at); re = coef(p.re); },
        run: function (L, R, n, KL, KR) {
          for (var i = 0; i < n; i++) {
            var lv = KL ? Math.max(Math.abs(KL[i]), Math.abs(KR[i])) : 0; det = lv > det ? lv : dr * det;
            var t = det > th ? am : 0, c = t < g ? at : re; g = c * g + (1 - c) * t; var x = Math.pow(10, g / 20); L[i] *= x; R[i] *= x;
          }
        },
        reset: function () { det = 0; g = 0; },
      };
    },
  };
  var TAILS = { rev: 1, dly: 1 };

  /* エフェクトの列。同じ id・種類のものは状態を引き継ぐ */
  function Chain() { this.fx = []; }
  Chain.prototype.update = function (specs) {
    var old = this.fx, out = [];
    specs.forEach(function (s) {
      if (!make[s.kind]) return;
      var i = -1; for (var j = 0; j < old.length; j++) if (old[j].id === s.id && old[j].kind === s.kind) { i = j; break; }
      var f = i >= 0 ? old.splice(i, 1)[0] : { id: s.id, kind: s.kind, d: make[s.kind](), sig: '' };
      var sig = JSON.stringify(s.p); if (sig !== f.sig) { f.d.set(s.p); f.sig = sig; }
      f.key = !!s.key; out.push(f);
    });
    this.fx = out;
  };
  Chain.prototype.reset = function () { this.fx.forEach(function (f) { f.d.reset(); }); };
  Chain.prototype.tails = function () { return this.fx.some(function (f) { return TAILS[f.kind]; }); };
  /** L・R（Float32Array）を書き換える。KL・KR はダッキングのきっかけの音（なければ null） */
  Chain.prototype.run = function (L, R, n, KL, KR) { this.fx.forEach(function (f) { f.d.run(L, R, n, f.key ? KL : null, f.key ? KR : null); }); };

  return { Chain: Chain, bqCoefs: bqCoefs };
}

/* AudioWorklet の中で動かすもの（fxFactory を文字列にして前に付ける） */
export function workletMain(factory) {
  registerProcessor('matsuko-fx', class extends AudioWorkletProcessor {
    constructor() {
      super();
      var F = factory(sampleRate);
      this.c = new F.Chain();
      this.L = new Float32Array(128); this.R = new Float32Array(128);
      var me = this;
      this.port.onmessage = function (e) { var d = e.data; if (d.specs) me.c.update(d.specs); if (d.reset) me.c.reset(); };
    }
    process(inputs, outputs) {
      var inp = inputs[0], key = inputs[1], out = outputs[0], n = out[0] ? out[0].length : 128;
      if (this.L.length < n) { this.L = new Float32Array(n); this.R = new Float32Array(n); }
      var L = this.L, R = this.R;
      if (inp && inp.length) { L.set(inp[0]); R.set(inp[1] || inp[0]); } else { L.fill(0); R.fill(0); }
      var KL = key && key.length ? key[0] : null, KR = key && key.length ? (key[1] || key[0]) : null;
      this.c.run(L, R, n, KL, KR);
      out[0].set(L.subarray(0, n)); if (out[1]) out[1].set(R.subarray(0, n));
      return true;
    }
  });
}

/** AudioWorklet のモジュールの中身 */
export function workletSource() {
  return '(' + workletMain.toString() + ')(' + fxFactory.toString() + ');';
}

/** EQ の周波数特性（dB）。画面の線を描く */
export function eqResponse(p, freqs, sr = 48000) {
  var F = fxFactory(sr || 48000), out = freqs.map(function () { return 0; });
  var b = [[p.lc > 0, 'hp', p.lc, 0, Math.SQRT1_2], [Math.abs(p.lsg) > 0.01, 'ls', p.lsf, p.lsg, 1], [Math.abs(p.p1g) > 0.01, 'peak', p.p1f, p.p1g, p.p1q], [Math.abs(p.p2g) > 0.01, 'peak', p.p2f, p.p2g, p.p2q], [Math.abs(p.hsg) > 0.01, 'hs', p.hsf, p.hsg, 1], [p.hc > 0, 'lp', p.hc, 0, Math.SQRT1_2]];
  b.forEach(function (x) {
    if (!x[0]) return;
    var k = F.bqCoefs(x[1], x[2], x[3], x[4]);
    freqs.forEach(function (f, i) {
      var w = 2 * Math.PI * f / (sr || 48000), c1 = Math.cos(w), s1 = Math.sin(w), c2 = Math.cos(2 * w), s2 = Math.sin(2 * w);
      var nr = k[0] + k[1] * c1 + k[2] * c2, ni = -(k[1] * s1 + k[2] * s2), dr = 1 + k[3] * c1 + k[4] * c2, di = -(k[3] * s1 + k[4] * s2);
      out[i] += 10 * Math.log10((nr * nr + ni * ni) / (dr * dr + di * di));
    });
  });
  return out;
}
