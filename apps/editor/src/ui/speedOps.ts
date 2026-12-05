// @ts-nocheck
/* ================================================================
   再生速度（映像・音声のクリップ）の操作。計算は core/speed.ts
   リンクしている映像と音声は、一緒に変える
   ================================================================ */
import { P, M, cEnd } from './project';
import { S } from './state';
import { primary } from './editOps';
import { anchorHead, clipAt, mediaAt, rateAt, setConstSpeed } from '../core/speed';
import { setValue } from '../core/keyframes';

/** 再生速度を変えられるクリップ（映像・音声・テイク） */
export function speedable(c) { var m = c && c.type === 'media' && M(c.m); return !!(m && (m.k === '映像' || m.k === '音声' || m.k === 'テイク')); }
function group(c) { return c.link ? P.clips.filter(function (x) { return x.link === c.link && speedable(x); }) : [c]; }

/** 速さを v（%）にする。キーフレームがあれば再生ヘッドの位置のキーフレームの値、なければクリップ全体の速さ（長さも変わる） */
export function setSpeed(c, v) {
  var x = c, L = group(c), ids = {};
  L.forEach(function (y) { ids[y.id] = 1; });
  if (x.kf && x.kf.spd && x.kf.spd.length) { anchorHead(x); setValue(x, 'spd', S.t.edit, v); clampEnd(x); mirrorSpeed(x); return; }
  var r1 = rateAt(x, x.in), r2 = Math.max(0.1, Math.min(10, v / 100)), a = x.in;
  /* 長さの上限：同じトラックの次のクリップまで（リンクしたクリップのトラックも）、素材の終わりまで */
  var lim = Infinity;
  L.forEach(function (y) {
    var nx = P.clips.filter(function (z) { return z.tr === y.tr && !ids[z.id] && z.start >= cEnd(y) - 1e-6; }).reduce(function (s0, z) { return Math.min(s0, z.start); }, Infinity);
    lim = Math.min(lim, nx - y.start);
  });
  var m = M(x.m);
  if (m && m.d) lim = Math.min(lim, Math.max(0.05, (m.d - mediaAt(x, a)) / r2));
  setConstSpeed(x, v, lim);
  /* 追跡の点（クリップの秒）も、同じ絵に付いたままにする */
  var k = r1 / r2;
  if (x.track && x.track.pts) x.track.pts = x.track.pts.map(function (q) { var r = q.slice(); r[0] = +(a + (q[0] - a) * k).toFixed(4); return r; });
  mirrorSpeed(x, k);
}
function sig(c) { return JSON.stringify([c.spd, c.sa, c.kf && c.kf.spd]); }
/**
 * リンクしている映像と音声の速さをそろえる（c の速さを、ほかのクリップに写す）。
 * k：一定の速さを変えたときの長さの倍率（ほかのクリップのキーフレームの時刻も同じ倍率にする）
 */
export function mirrorSpeed(c, k) {
  if (!c || !c.link || !speedable(c)) return;
  var s0 = sig(c);
  group(c).forEach(function (x) {
    if (x === c || sig(x) === s0) return;
    if (k && x.kf) Object.keys(x.kf).forEach(function (p) { if (p !== 'spd' && x.kf[p]) x.kf[p] = x.kf[p].map(function (q) { return Object.assign({}, q, { t: +(x.in + (q.t - x.in) * k).toFixed(4) }); }); });
    if (c.spd != null) x.spd = c.spd; else delete x.spd;
    if (c.sa) x.sa = [c.sa[0] + (x.in - c.in), c.sa[1] + (x.in - c.in)]; else delete x.sa;
    if (c.kf && c.kf.spd) { x.kf = x.kf || {}; x.kf.spd = c.kf.spd.map(function (q) { return Object.assign({}, q, { t: q.t + (x.in - c.in) }); }); }
    else if (x.kf) { delete x.kf.spd; if (!Object.keys(x.kf).length) delete x.kf; }
    x.out = x.in + (c.out - c.in);
  });
}
/** 編集のたび（store.ts の changed）：選んでいるクリップの速さを、リンクしたクリップに写す */
export function mirrorSel() { var c = primary(); if (c && speedable(c)) { clampEnd(c); mirrorSpeed(c); } }
/** 速くして素材の終わりを越えたら、クリップの終わりを素材の終わりにする */
export function clampEnd(c) {
  var m = M(c.m); if (!m || !m.d || !(c.kf && c.kf.spd || c.spd)) return;
  if (mediaAt(c, c.out) > m.d + 0.01) c.out = +Math.max(c.in + 0.05, clipAt(c, m.d)).toFixed(6);
}
/** 速さのキーフレームを変える前に呼ぶ（頭の絵を動かさない） */
export function speedKfPrep(c, p) { if (p === 'spd' && c) group(c).forEach(anchorHead); }

