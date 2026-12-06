// @ts-nocheck
/* オーディオページの音声タイムライン（docs/audio-timeline-plan.md の段階 D）：表示の部品。
   - 細かい波形：拡大して素材の波形（m.wf）では足りないとき、ブラウザ版は AudioBuffer、デスクトップ版は audio_peaks から（core/peaks.ts）
   - スペクトル：素材の時間で区切った画像（タイル）にして覚えておく。ブラウザ版は core/spectro.ts、デスクトップ版は audio_spec
   描くのは audioTl.ts の paintClip。でき上がったら onViewReady で渡された関数で描き直す */
import { HOST } from './desktop';
import { bufFor } from './audioBuf';
import { peaksFromF32, samplePeaks } from '../core/peaks';
import { spectrogram } from '../core/spectro';

var READY = null, RAF = 0;
/** 計算が終わったときに描き直す関数 */
export function onViewReady(fn) { READY = fn; }
function ready() { if (RAF || !READY) return; RAF = requestAnimationFrame(function () { RAF = 0; READY(); }); }
function keep(map, k, v, max) { map.delete(k); map.set(k, v); while (map.size > max) map.delete(map.keys().next().value); }

/* ---------------- 細かい波形 ---------------- */
var FINE = new Map(), INFL = 0;
function srcOf(ab) {
  var ch = Math.min(2, ab.numberOfChannels), d = [];
  for (var c = 0; c < ch; c++) d.push(ab.getChannelData(c));
  return { ch: ch, sr: ab.sampleRate, len: ab.length, get: function (c, i) { return d[c][i]; } };
}
/** 素材の a〜b 秒を n 列に。素材の波形で足りるとき・まだ読めないときは null（呼ぶ側が素材の波形を使う） */
export function fineCols(m, a, b, n) {
  var rate = m.wf && m.wf.d ? m.wf.r : m.peaks ? 10 : 0;
  if (!rate || (b - a) * rate >= n * 0.9) return null;
  if (HOST) {
    if (!m.path || !HOST.audio.peaks) return null;
    var k = m.id + '|' + a.toFixed(5) + '|' + b.toFixed(5) + '|' + n, v = FINE.get(k);
    if (v) return v === 'busy' ? null : v;
    if (INFL >= 4) return null;
    FINE.set(k, 'busy'); INFL++;
    HOST.audio.peaks(m.path, a, b, n).then(function (buf) { INFL--; keep(FINE, k, peaksFromF32(new Float32Array(buf), n), 120); ready(); }, function () { INFL--; FINE.delete(k); });
    return null;
  }
  var ab = bufFor(m); if (!ab) return null;
  return samplePeaks(srcOf(ab), a, b, n);
}

/* ---------------- スペクトル（タイル） ---------------- */
export var TILE = 256, BINS = 96;
var SPEC = new Map(), Q = [], RUN = false, LUT = null;
function lut() {
  if (LUT) return LUT;
  var stops = [[0, 0, 0, 4], [.25, 59, 15, 112], [.5, 140, 41, 129], [.7, 222, 73, 104], [.85, 254, 159, 109], [1, 252, 253, 191]];
  LUT = new Uint8Array(256 * 3);
  for (var i = 0; i < 256; i++) {
    var u = i / 255, j = 1; while (j < stops.length - 1 && stops[j][0] < u) j++;
    var A0 = stops[j - 1], B0 = stops[j], k = (u - A0[0]) / (B0[0] - A0[0]);
    for (var q = 0; q < 3; q++) LUT[i * 3 + q] = Math.round(A0[q + 1] + (B0[q + 1] - A0[q + 1]) * k);
  }
  return LUT;
}
function toCanvas(u8) {
  var cv = document.createElement('canvas'); cv.width = TILE; cv.height = BINS;
  var g = cv.getContext('2d'); if (!g) return null;
  var im = g.createImageData(TILE, BINS), d = im.data, T3 = lut();
  for (var x = 0; x < TILE; x++) for (var k = 0; k < BINS; k++) {
    var v = u8[x * BINS + k] || 0, p = ((BINS - 1 - k) * TILE + x) * 4;
    d[p] = T3[v * 3]; d[p + 1] = T3[v * 3 + 1]; d[p + 2] = T3[v * 3 + 2]; d[p + 3] = 255;
  }
  g.putImageData(im, 0, 0); return cv;
}
/** タイルの長さ（素材の秒）：1 秒あたりの px を 2 のべきにそろえて、TILE 列ぶん */
export function tileSec(pps) { var q = Math.pow(2, Math.round(Math.log(Math.max(1e-3, pps)) / Math.LN2)); return TILE / q; }
function pump() {
  if (RUN || !Q.length) return; RUN = true;
  var job = Q.shift(), done = function (u8) { RUN = false; if (u8) { keep(SPEC, job.k, toCanvas(u8), 160); ready(); } else SPEC.delete(job.k); setTimeout(pump, 0); };
  var a = job.i * job.s, b = a + job.s, m = job.m;
  if (HOST) {
    if (!m.path || !HOST.audio.spec) return done(null);
    HOST.audio.spec(m.path, a, b, TILE, BINS).then(function (buf) { done(new Uint8Array(buf)); }, function () { done(null); });
    return;
  }
  var ab = bufFor(m); if (!ab) return done(null);
  setTimeout(function () {
    var L0 = ab.getChannelData(0), R0 = ab.numberOfChannels > 1 ? ab.getChannelData(1) : L0, n = L0.length;
    done(spectrogram(function (i) { return i < 0 || i >= n ? 0 : (L0[i] + R0[i]) * 0.5; }, ab.sampleRate, a, b, TILE, BINS));
  }, 0);
}
/** 素材 m のタイル（長さ s 秒の i 番目）。まだなければ計算を頼んで null */
export function specTile(m, s, i) {
  var k = m.id + '|' + s + '|' + i, v = SPEC.get(k);
  if (v) return v === 'busy' ? null : v;
  if (!HOST && !bufFor(m)) return null;
  SPEC.set(k, 'busy'); Q.push({ k: k, m: m, s: s, i: i }); pump();
  return null;
}
/** 見えている素材の範囲 [ma, mb] を、canvas の x0〜x1・y〜y+hh に描く（逆再生は左右を逆に） */
export function paintSpec(g, m, ma, mb, x0, x1, y, hh, rev) {
  if (!(mb > ma) || x1 <= x0) return;
  var px = (x1 - x0) / (mb - ma), s = tileSec(px), k0 = Math.floor(ma / s), k1 = Math.floor(mb / s);
  g.save(); g.beginPath(); g.rect(x0, y, x1 - x0, hh); g.clip();
  g.fillStyle = '#000004'; g.fillRect(x0, y, x1 - x0, hh);
  g.imageSmoothingEnabled = true;
  for (var i = k0; i <= k1 && i - k0 < 200; i++) {
    var cv = specTile(m, s, i); if (!cv) continue;
    var ta = i * s, xa = rev ? x1 - (ta + s - ma) * px : x0 + (ta - ma) * px, w = s * px;
    if (rev) { g.save(); g.translate(xa + w, y); g.scale(-1, 1); g.drawImage(cv, 0, 0, w, hh); g.restore(); }
    else g.drawImage(cv, xa, y, w, hh);
  }
  g.restore();
}
