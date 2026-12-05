// @ts-nocheck
/* ブラウザ版のミキサー（Web Audio）。音声エンジン（Rust）と同じつなぎ方：
   クリップの音 → トラック（音量・パン・オートメーション）→ 出力先のバス（なければマスター）。センドはフェーダーの後から。
   バス（音量・パン・ミュート）→ マスター（E.master。音量）。メーターは AnalyserNode で測る */
import { E } from './engine';
import { P } from './project';
import { dbGain, panGains, stripGains } from '../core/mix';

var G = { tracks: {}, buses: {}, sig: '', master: null, lufs: null };

/* 音量・パンをかけるチャンネル：in → 左右に分けて掛ける → out。左右それぞれのメーター */
function strip(ctx) {
  var s = { in: ctx.createGain(), sp: ctx.createChannelSplitter(2), l: ctx.createGain(), r: ctx.createGain(), mg: ctx.createChannelMerger(2), out: ctx.createGain(), al: ctx.createAnalyser(), ar: ctx.createAnalyser(), sends: [] };
  s.in.channelCount = 2; s.in.channelCountMode = 'explicit'; s.in.channelInterpretation = 'speakers';
  s.in.connect(s.sp); s.sp.connect(s.l, 0); s.sp.connect(s.r, 1); s.l.connect(s.mg, 0, 0); s.r.connect(s.mg, 0, 1); s.mg.connect(s.out);
  s.al.fftSize = s.ar.fftSize = 2048; s.l.connect(s.al); s.r.connect(s.ar);
  return s;
}
function setLR(s, lr, smooth) {
  var t = E.ctx.currentTime;
  [[s.l, lr[0]], [s.r, lr[1]]].forEach(function (x) { var g = x[0].gain; if (smooth) { try { g.setTargetAtTime(x[1], t, 0.02); return; } catch (e) {} } g.cancelScheduledValues && g.cancelScheduledValues(t); g.value = x[1]; });
}

/* つなぎ方（トラック・バスの増減、出力先、センド）が変わったら、つなぎ直す */
function wire() {
  var ctx = E.ctx; if (!ctx) return;
  var tr = P.tracks.filter(function (t) { return t.kind === 'a'; }), bs = P.buses || [];
  var sig = JSON.stringify([tr.map(function (t) { return [t.id, t.out || '', (t.sends || []).map(function (x) { return x.b; })]; }), bs.map(function (b) { return b.id; })]);
  if (sig === G.sig) return;
  G.sig = sig;
  bs.forEach(function (b) { if (!G.buses[b.id]) G.buses[b.id] = strip(ctx); });
  Object.keys(G.buses).forEach(function (id) { var s = G.buses[id]; try { s.out.disconnect(); } catch (e) {} if (bs.some(function (b) { return b.id === id; })) s.out.connect(E.master); });
  tr.forEach(function (t) {
    var s = G.tracks[t.id] = G.tracks[t.id] || strip(ctx);
    try { s.out.disconnect(); } catch (e) {}
    s.sends.forEach(function (g) { try { g.disconnect(); } catch (e) {} });
    var dst = t.out && G.buses[t.out] ? G.buses[t.out].in : E.master;
    s.out.connect(dst);
    s.sends = (t.sends || []).filter(function (x) { return G.buses[x.b]; }).map(function (x) { var g = ctx.createGain(); g.gain.value = dbGain(x.v); s.out.connect(g); g.connect(G.buses[x.b].in); g._b = x.b; return g; });
  });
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
    al.fftSize = ar.fftSize = 2048; E.master.connect(sp); sp.connect(al, 0); sp.connect(ar, 1);
    var hs = ctx.createBiquadFilter(), hp = ctx.createBiquadFilter(), ks = ctx.createChannelSplitter(2), kl = ctx.createAnalyser(), kr = ctx.createAnalyser();
    hs.type = 'highshelf'; hs.frequency.value = 1500; hs.gain.value = 4; hp.type = 'highpass'; hp.frequency.value = 38; hp.Q.value = 0.5;
    hs.channelCount = 2; hs.channelCountMode = 'explicit'; hp.channelCount = 2; hp.channelCountMode = 'explicit';
    kl.fftSize = kr.fftSize = 16384; E.master.connect(hs); hs.connect(hp); hp.connect(ks); ks.connect(kl, 0); ks.connect(kr, 1);
    G.master = { al: al, ar: ar, kl: kl, kr: kr, kb: new Float32Array(16384) };
  }
  return G.master;
}
function ms(an, b) { an.getFloatTimeDomainData(b); var s = 0; for (var i = 0; i < b.length; i++)s += b[i] * b[i]; return s / b.length; }
var lufs = function (m) { return m > 0 ? -0.691 + 10 * Math.log10(m) : null; };

/** 再生を始めたとき：ラウドネスを測り直す */
export function webMeterReset() { G.lufs = { hist: [], gated: [], last: 0 }; }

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
