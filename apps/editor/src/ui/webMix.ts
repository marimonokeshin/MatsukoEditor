// @ts-nocheck
/* ブラウザ版のミキサー（Web Audio）。音声エンジン（Rust）と同じつなぎ方：
   クリップの音 → トラック（音量・パン・オートメーション）→ 出力先のバス（なければマスター）。センドはフェーダーの後から。
   バス（音量・パン・ミュート）→ マスター（E.master。音量）→ マスターのエフェクト → E.out。メーターは AnalyserNode で測る。
   エフェクト（段階 3）は core/fxdsp.ts（Rust と同じ計算）を AudioWorklet で動かす（使えなければ ScriptProcessor）。
   トラック・バスはフェーダーの前、マスターはフェーダーの後。ダッキングのきっかけは、そのトラックのフェーダーの後の音 */
import { E } from './engine';
import { P } from './project';
import { dbGain, panGains, stripGains } from '../core/mix';
import { fxSpecs } from '../core/fx';
import { fxFactory, workletSource } from '../core/fxdsp';

var G = { tracks: {}, buses: {}, sig: '', master: null, lufs: null, wk: '', mfx: null };

/* ---- エフェクトの node ---- */
/** AudioWorklet を読み込む（audioInit から）。読めたら、つなぎ直す */
export function fxInit() {
  var ctx = E.ctx; if (!ctx || G.wk) return;
  if (!ctx.audioWorklet || typeof AudioWorkletNode === 'undefined') { G.wk = 'sp'; return; }
  G.wk = 'loading';
  var src = workletSource(), urls = [];
  try { urls.push(URL.createObjectURL(new Blob([src], { type: 'application/javascript' }))); } catch (e) {}
  urls.push('data:application/javascript;charset=utf-8,' + encodeURIComponent(src));
  var tryAt = function (i) {
    if (i >= urls.length) { G.wk = 'sp'; G.sig = ''; return; }
    ctx.audioWorklet.addModule(urls[i]).then(function () { G.wk = 'ok'; G.sig = ''; }).catch(function () { tryAt(i + 1); });
  };
  tryAt(0);
}
/* {main: 入り口, key: きっかけの入り口, out, set(specs), reset()} */
function fxNode(ctx) {
  if (G.wk === 'ok') {
    var n = new AudioWorkletNode(ctx, 'matsuko-fx', { numberOfInputs: 2, numberOfOutputs: 1, outputChannelCount: [2], channelCount: 2, channelCountMode: 'explicit', channelInterpretation: 'speakers' });
    return { main: function (src) { src.connect(n, 0, 0); }, key: function (src) { src.connect(n, 0, 1); }, out: n, set: function (sp) { n.port.postMessage({ specs: sp }); }, reset: function () { n.port.postMessage({ reset: true }); }, kill: function () { try { n.disconnect(); } catch (e) {} } };
  }
  /* 予備：ScriptProcessor（入力 4 チャンネル：本線の左右・きっかけの左右） */
  var F = fxFactory(ctx.sampleRate), c = new F.Chain(), mg = ctx.createChannelMerger(4), sp = ctx.createScriptProcessor(1024, 4, 2), sa = ctx.createChannelSplitter(2), sb = ctx.createChannelSplitter(2), hasKey = false;
  sa.connect(mg, 0, 0); sa.connect(mg, 1, 1); sb.connect(mg, 0, 2); sb.connect(mg, 1, 3); mg.connect(sp);
  sp.onaudioprocess = function (e) {
    var ib = e.inputBuffer, ob = e.outputBuffer, n = ob.length, L = ob.getChannelData(0), R = ob.getChannelData(1);
    L.set(ib.getChannelData(0)); R.set(ib.getChannelData(1));
    c.run(L, R, n, hasKey ? ib.getChannelData(2) : null, hasKey ? ib.getChannelData(3) : null);
  };
  return { main: function (src) { src.connect(sa); }, key: function (src) { src.connect(sb); hasKey = true; }, out: sp, set: function (s) { c.update(s); }, reset: function () { c.reset(); }, kill: function () { try { sp.disconnect(); } catch (e) {} sp.onaudioprocess = null; } };
}

/* 音量・パンをかけるチャンネル：in → 左右に分けて掛ける → out。左右それぞれのメーター */
function strip(ctx) {
  var s = { in: ctx.createGain(), sp: ctx.createChannelSplitter(2), l: ctx.createGain(), r: ctx.createGain(), mg: ctx.createChannelMerger(2), out: ctx.createGain(), al: ctx.createAnalyser(), ar: ctx.createAnalyser(), sends: [], fx: null, fsig: '' };
  s.in.channelCount = 2; s.in.channelCountMode = 'explicit'; s.in.channelInterpretation = 'speakers';
  s.in.connect(s.sp); s.sp.connect(s.l, 0); s.sp.connect(s.r, 1); s.l.connect(s.mg, 0, 0); s.r.connect(s.mg, 0, 1); s.mg.connect(s.out);
  s.al.fftSize = s.ar.fftSize = 2048; s.l.connect(s.al); s.r.connect(s.ar);
  return s;
}
function setLR(s, lr, smooth) {
  var t = E.ctx.currentTime;
  [[s.l, lr[0]], [s.r, lr[1]]].forEach(function (x) { var g = x[0].gain; if (smooth) { try { g.setTargetAtTime(x[1], t, 0.02); return; } catch (e) {} } g.cancelScheduledValues && g.cancelScheduledValues(t); g.value = x[1]; });
}

/* エフェクトの有無を入れ替える：in → (fx) → 左右に分ける */
function setFx(s, on, keys) {
  var ctx = E.ctx, k = JSON.stringify([on, keys || [], G.wk]);
  if (k === s.wsig) return;
  s.wsig = k;
  try { s.in.disconnect(); } catch (e) {}
  if (s.fx) { s.fx.kill(); s.fx = null; s.fsig = ''; }
  if (on && G.wk && G.wk !== 'loading') { s.fx = fxNode(ctx); s.fx.main(s.in); s.fx.out.connect(s.sp); }
  else s.in.connect(s.sp);
}
function ids() { return P.tracks.filter(function (t) { return t.kind === 'a'; }).map(function (t) { return t.id; }); }

/* つなぎ方（トラック・バスの増減、出力先、センド、エフェクトの有無・ダッキングのきっかけ）が変わったら、つなぎ直す */
function wire() {
  var ctx = E.ctx; if (!ctx) return;
  var tr = P.tracks.filter(function (t) { return t.kind === 'a'; }), bs = P.buses || [], I = ids();
  var hasFx = function (x, self) { return fxSpecs(x.fx, I, self).length > 0; };
  var duckKeys = function (t) { return fxSpecs(t.fx, I, t.id).filter(function (f) { return f.key; }).map(function (f, i) { return (t.fx || []).filter(function (x) { return x.id === f.id; })[0].key; }); };
  var sig = JSON.stringify([G.wk, tr.map(function (t) { return [t.id, t.out || '', (t.sends || []).map(function (x) { return x.b; }), hasFx(t, t.id), duckKeys(t)]; }), bs.map(function (b) { return [b.id, hasFx(b)]; }), hasFx(P.master || {})]);
  if (sig === G.sig) return;
  G.sig = sig;
  /* マスターのエフェクト：E.master → (fx) → E.out */
  try { E.master.disconnect(E.out); } catch (e) {}
  if (G.mfx) { try { E.master.disconnect(G.mfx.out); } catch (e) {} G.mfx.kill(); G.mfx = null; G.msig = ''; }
  if (hasFx(P.master || {}) && G.wk && G.wk !== 'loading') { G.mfx = fxNode(ctx); G.mfx.main(E.master); G.mfx.out.connect(E.out); }
  else E.master.connect(E.out);
  bs.forEach(function (b) { if (!G.buses[b.id]) G.buses[b.id] = strip(ctx); setFx(G.buses[b.id], hasFx(b)); });
  Object.keys(G.buses).forEach(function (id) { var s = G.buses[id]; try { s.out.disconnect(); } catch (e) {} if (bs.some(function (b) { return b.id === id; })) s.out.connect(E.master); });
  tr.forEach(function (t) {
    var s = G.tracks[t.id] = G.tracks[t.id] || strip(ctx);
    setFx(s, hasFx(t, t.id), duckKeys(t));
    try { s.out.disconnect(); } catch (e) {}
    s.sends.forEach(function (g) { try { g.disconnect(); } catch (e) {} });
    var dst = t.out && G.buses[t.out] ? G.buses[t.out].in : E.master;
    s.out.connect(dst);
    s.sends = (t.sends || []).filter(function (x) { return G.buses[x.b]; }).map(function (x) { var g = ctx.createGain(); g.gain.value = dbGain(x.v); s.out.connect(g); g.connect(G.buses[x.b].in); g._b = x.b; return g; });
  });
  /* ダッキング：きっかけのトラックの、フェーダーの後の音 */
  tr.forEach(function (t) { var s = G.tracks[t.id]; if (!s.fx) return; duckKeys(t).forEach(function (k) { if (G.tracks[k]) s.fx.key(G.tracks[k].out); }); });
}

/** トラックの入り口（クリップの音をつなぐ所）。なければマスター */
export function trackIn(id) {
  if (!E.ctx) return null;
  wire();
  var s = G.tracks[id];
  return s ? s.in : E.master;
}

/** 時刻 t の音量・パン（オートメーション）を、トラック・バス・マスターに入れる */
export function mixAt(t, smooth) {
  if (!E.ctx) return;
  wire();
  var I = ids(), spec = function (s, x, self) { if (!s || !s.fx) return; var sp = fxSpecs(x.fx, I, self), j = JSON.stringify(sp); if (j !== s.fsig) { s.fsig = j; s.fx.set(sp); } };
  P.tracks.forEach(function (tr) { spec(G.tracks[tr.id], tr, tr.id); });
  (P.buses || []).forEach(function (b) { spec(G.buses[b.id], b); });
  if (G.mfx) { var mj = JSON.stringify(fxSpecs((P.master || {}).fx, I)); if (mj !== G.msig) { G.msig = mj; G.mfx.set(fxSpecs((P.master || {}).fx, I)); } }
  P.tracks.forEach(function (tr) { var s = G.tracks[tr.id]; if (!s) return; setLR(s, stripGains(tr, t), smooth);
    (tr.sends || []).forEach(function (x, i) { var g = s.sends.filter(function (n) { return n._b === x.b; })[0]; if (g) g.gain.value = dbGain(x.v); }); });
  (P.buses || []).forEach(function (b) { var s = G.buses[b.id]; if (!s) return; var p = panGains(b.pan), v = b.mute ? 0 : dbGain(b.vol); setLR(s, [v * p[0], v * p[1]], smooth); });
  var mv = dbGain(P.master && P.master.vol);
  if (E.master.gain.value !== mv) { try { E.master.gain.setTargetAtTime(mv, E.ctx.currentTime, 0.02); } catch (e) { E.master.gain.value = mv; } }
}

/* ---- メーター ---- */
var BUF = new Float32Array(2048);
function pk(an) { an.getFloatTimeDomainData(BUF); var m = 0; for (var i = 0; i < BUF.length; i++) { var a = Math.abs(BUF[i]); if (a > m) m = a; } return m; }
/* マスター：左右のピークと、K 特性（近似）をかけたラウドネス */
function masterMeters() {
  var ctx = E.ctx;
  if (!G.master) {
    var sp = ctx.createChannelSplitter(2), al = ctx.createAnalyser(), ar = ctx.createAnalyser();
    al.fftSize = ar.fftSize = 2048; E.out.connect(sp); sp.connect(al, 0); sp.connect(ar, 1);
    var hs = ctx.createBiquadFilter(), hp = ctx.createBiquadFilter(), ks = ctx.createChannelSplitter(2), kl = ctx.createAnalyser(), kr = ctx.createAnalyser();
    hs.type = 'highshelf'; hs.frequency.value = 1500; hs.gain.value = 4; hp.type = 'highpass'; hp.frequency.value = 38; hp.Q.value = 0.5;
    hs.channelCount = 2; hs.channelCountMode = 'explicit'; hp.channelCount = 2; hp.channelCountMode = 'explicit';
    kl.fftSize = kr.fftSize = 16384; E.out.connect(hs); hs.connect(hp); hp.connect(ks); ks.connect(kl, 0); ks.connect(kr, 1);
    G.master = { al: al, ar: ar, kl: kl, kr: kr, kb: new Float32Array(16384) };
  }
  return G.master;
}
function ms(an, b) { an.getFloatTimeDomainData(b); var s = 0; for (var i = 0; i < b.length; i++)s += b[i] * b[i]; return s / b.length; }
var lufs = function (m) { return m > 0 ? -0.691 + 10 * Math.log10(m) : null; };

/** 再生を始めたとき：ラウドネスを測り直す */
export function webMeterReset() {
  G.lufs = { hist: [], gated: [], last: 0 };
  /* 再生を始めたとき：エフェクトの残響を消す */
  Object.keys(G.tracks).concat(Object.keys(G.buses)).forEach(function (id) { var s = G.tracks[id] || G.buses[id]; if (s.fx) s.fx.reset(); });
  if (G.mfx) G.mfx.reset();
}

/** メーター：{peaks: {id・master: [左, 右]}, m, s, i}（音声エンジンの audio_meters と同じ形） */
export function webMeters() {
  if (!E.ctx) return null;
  wire();
  var out = { peaks: {} }, mm = masterMeters();
  Object.keys(G.tracks).concat(Object.keys(G.buses)).forEach(function (id) { var s = G.tracks[id] || G.buses[id]; out.peaks[id] = [pk(s.al), pk(s.ar)]; });
  out.peaks.master = [pk(mm.al), pk(mm.ar)];
  var L = G.lufs = G.lufs || { hist: [], gated: [], last: 0 }, now = performance.now();
  var m = ms(mm.kl, mm.kb) + ms(mm.kr, mm.kb);
  if (now - L.last >= 100) { L.last = now; L.hist.push(m); if (L.hist.length > 30) L.hist.shift(); if (lufs(m) != null && lufs(m) > -70) L.gated.push(m); }
  var avg = function (a) { return a.length ? a.reduce(function (x, y) { return x + y; }, 0) / a.length : 0; };
  var g = L.gated, rel = lufs(avg(g)), ok = rel == null ? [] : g.filter(function (x) { return lufs(x) > rel - 10; });
  var r1 = function (v) { return v == null ? null : Math.round(v * 10) / 10; };
  out.m = r1(lufs(m)); out.s = r1(lufs(avg(L.hist))); out.i = r1(lufs(avg(ok)));
  return out;
}
