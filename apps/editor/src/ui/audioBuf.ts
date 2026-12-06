// @ts-nocheck
/* ================================================================
   ブラウザ版の音声の再生：前もって読み込む方式
   音声のクリップの素材を、あらかじめメモリにデコードしておき（AudioBuffer）、再生するときは Web Audio で音の時計に合わせて鳴らす。
   audio 要素で鳴らすと、iPad の Safari などで位置合わせのたびに音が途切れるため。
   - デコードは素材ごとに 1 回、1 つずつ順番に（メモリを一度に使いすぎない）
   - 大きすぎる素材（iPad・iPhone は 150MB・20 分まで、ほかは 400MB・60 分まで）や、デコードできない素材は、これまでどおり audio 要素で鳴らす
   - デスクトップ版は使わない（音声はアプリ側で鳴らすため）
   ================================================================ */
import { E, IOS } from './engine';
import { HOST } from './desktop';
import { trackIn } from './webMix';

var BUF = {};          // 素材 id|url → { st: 'wait' | 'ok' | 'fail', ab }
var Q = [], busy = false;

export function bufOn() { return !HOST; }
/** 素材のデコード済みの音（まだなら読み込みを始めて null） */
export function bufFor(m) {
  if (!bufOn() || !m || !m.url || m.loading) return null;
  var k = m.id + '|' + m.url, b = BUF[k];
  if (b) return b.st === 'ok' ? b.ab : null;
  if ((m.size || 0) > (IOS ? 150e6 : 400e6) || (m.d || 0) > (IOS ? 20 * 60 : 60 * 60) || (m.k === '映像' && m.noAudio)) { BUF[k] = { st: 'fail' }; return null; }
  BUF[k] = { st: 'wait' }; Q.push([k, m]); pump();
  return null;
}
function pump() {
  if (busy || !Q.length) return;
  busy = true;
  var q = Q.shift(), k = q[0], m = q[1];
  decodeNow(q[2] || m.url).then(function (ab) { BUF[k] = { st: 'ok', ab: ab }; if (q[3]) q[3](ab); })
    .catch(function (e) { BUF[k] = { st: 'fail' }; if (q[4]) q[4](e); })
    .then(function () { busy = false; pump(); });
}
/** ファイル（Blob）か URL の音声を、再生する速さ（音の時計と同じ）の 2ch にデコードする */
function decodeNow(src) {
  var AC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  if (!AC) return Promise.reject(new Error('skip'));
  return (typeof src === 'string' ? fetch(src).then(function (r) { return r.arrayBuffer(); }) : src.arrayBuffer()).then(function (buf) {
    var ac = new AC(2, 1, E.ctx ? E.ctx.sampleRate : 48000);
    return new Promise(function (res, rej) { var p = ac.decodeAudioData(buf, res, rej); if (p && p.then) p.then(res, rej); });
  });
}
/** 素材を読み込んだとき：デコードを 1 回だけにする（波形もここから作り、再生にもそのまま使う）。ほかのデコードと順番に 1 つずつ */
export function decodeForImport(m, file) {
  return new Promise(function (res, rej) {
    if ((file.size || 0) > (IOS ? 150e6 : 400e6)) return rej(new Error('skip'));
    var k = m.id + '|' + m.url;
    BUF[k] = { st: 'wait' };
    Q.unshift([k, m, file, res, rej]);
    pump();
  });
}

/** 再生中、時刻に合う位置でクリップの音を鳴らす（鳴っていればそのまま、音量だけ変える）。lt は素材の中の位置、lin は音量 */
export function bufPlay(c, ab, lt, lin) {
  var ctx = E.ctx; E.src = E.src || {};
  var s = E.src[c.id];
  /* 鳴らしている位置が大きくずれたら（クリップを動かした・切った など）、鳴らし直す */
  var ch = ab.numberOfChannels > 1 ? c.ch || '' : '';
  if (s && (s.ab !== ab || s.ch !== ch || Math.abs(s.off + (ctx.currentTime - s.c0) - lt) > 0.12)) { stopSrc(c.id); s = null; }
  if (!s) {
    if (lt >= ab.duration - 0.01) return;
    /* クロスフェードで頭より前から鳴らすときは、その分だけ遅らせて始める */
    var wait = lt < 0 ? -lt : 0;
    var n = ctx.createBufferSource(), g = ctx.createGain(), head = n, xs = [];
    n.buffer = ab; g.gain.value = lin;
    /* チャンネルの扱い（段階 4）：左右に分けて、つなぎ直す */
    if (ch) {
      var sp = ctx.createChannelSplitter(2), mg = ctx.createChannelMerger(2); n.connect(sp); xs.push(sp, mg);
      if (ch === 'mono') { var mx = ctx.createGain(); mx.gain.value = 0.5; sp.connect(mx, 0); sp.connect(mx, 1); mx.connect(mg, 0, 0); mx.connect(mg, 0, 1); xs.push(mx); }
      else { var L = ch === 'swap' || ch === 'r' ? 1 : 0, Rr = ch === 'swap' || ch === 'l' ? 0 : 1; sp.connect(mg, L, 0); sp.connect(mg, Rr, 1); }
      head = mg;
    }
    head.connect(g); g.connect(trackIn(c.tr) || E.master);
    var off = Math.max(0, lt);
    n.start(ctx.currentTime + wait, off);
    E.src[c.id] = { n: n, g: g, ab: ab, c0: ctx.currentTime + wait, off: off, ch: ch, xs: xs };
    return;
  }
  try { s.g.gain.setTargetAtTime(lin, ctx.currentTime, 0.015); } catch (x) { s.g.gain.value = lin; }
}
export function stopSrc(id) {
  var s = E.src && E.src[id]; if (!s) return;
  try { s.n.stop(); } catch (x) {}
  try { s.n.disconnect(); s.g.disconnect(); (s.xs || []).forEach(function (x) { x.disconnect(); }); } catch (x) {}
  delete E.src[id];
}
/** keep にないクリップの音を止める */
export function stopOtherSrc(keep) { if (!E.src) return; Object.keys(E.src).forEach(function (id) { if (!keep[id]) stopSrc(id); }); }
