// @ts-nocheck
/* 波形の画面（docs/audio-plan.md の段階 4）：オーディオページの真ん中の「波形」。選んだ音声クリップを大きく表示して編集する。
   - 波形（左右別。薄いのが元の音、濃いのが編集した結果）か、スペクトログラム
   - エンベロープ（黄色の線）：線の近くをクリックで点を追加、点をドラッグで移動、ダブルクリックで削除
   - フェード（上の角の四角）：左右にドラッグ。曲線は上の欄で選ぶ
   - 範囲：ドラッグで選び、無音化・削除。クリックだけなら再生ヘッドを移す
   - ノーマライズ・逆再生・チャンネル・クロスフェード（前のクリップと）
   どれも元のファイルは変えない（クリップの設定。計算は core/clipAudio.ts） */
import { C, M, P, T, cEnd, cLen, fades, gainFrac, gainFromFrac } from './project';
import { S } from './state';
import { A, h, tc, waveOf } from './util';
import { changed, mark, HIST } from './store';
import { draw } from './render';
import { E, setProg, sync } from './engine';
import { HOST } from './desktop';
import { bufFor } from './audioBuf';
import { toast } from './menus';
import { hasSpeed, mediaAt } from '../core/speed';
import { CH_MODES, FADE_CURVES, curve, envDb } from '../core/clipAudio';
import { spectrogram } from '../core/spectro';
import { waveColumns } from '../core/waveform';
import { uid } from '../core/model';
import { prevAudioClip, xfLen, xfMap } from './clipEdit';
import { waveOpt } from './pages/edit';

/* 範囲の選択（クリップの頭からの秒）と、選んでいるエンベロープの点 */
var WE = { cid: null, sel: null, pt: -1 };
var XA_LIST = [0, 0.1, 0.25, 0.5, 1, 2];
var COLS = 1600, BINS = 160;

/** 編集する音声クリップ：選んでいる中の音声トラックのクリップ。映像クリップだけなら、リンクした音声 */
export function wClip() {
  var L = S.sel.map(C).filter(Boolean), ok = function (c) { var t = T(c.tr), m = M(c.m); return c.type === 'media' && t && t.kind === 'a' && m && m.k !== '画像'; };
  var c = L.filter(ok)[0];
  if (!c) { var v = L.filter(function (x) { return x.link; })[0]; if (v) c = P.clips.filter(function (x) { return x.link === v.link && ok(x); })[0]; }
  if (!c) return null;
  if (WE.cid !== c.id) { WE.cid = c.id; WE.sel = null; WE.pt = -1; }
  return c;
}

function b2(label, act, v, on, dis, title) { return '<button class="b s' + (on ? ' on' : '') + '"' + A(act, v) + (dis ? ' disabled' : '') + (title ? ' title="' + h(title) + '"' : '') + '>' + label + '</button>'; }
function sel2(k, cur, list, label, dis) {
  return '<select class="inp wesel" data-in="' + k + '" aria-label="' + h(label) + '"' + (dis ? ' disabled' : '') + '>' + list.map(function (x) { return '<option value="' + x[0] + '"' + (String(x[0]) === String(cur) ? ' selected' : '') + '>' + label + '：' + x[1] + '</option>'; }).join('') + '</select>';
}
function secs(v) { return (Math.round(v * 100) / 100).toFixed(2) + ' 秒'; }

/** 真ん中の「波形」 */
export function waveView() {
  var c = wClip();
  if (!c) return '<div class="wed"><div class="wedem mu">音声クリップが選ばれていません</div></div>';
  var m = M(c.m), L = cLen(c), a = mediaAt(c, c.in), b = mediaAt(c, c.out), spec = !!S.weSpec, sp = hasSpeed(c) || !!c.sa, pv = prevAudioClip(c), hs = WE.sel && WE.sel[1] - WE.sel[0] > 1e-3;
  var xa = +c.xa || 0, xaL = XA_LIST.map(function (v) { return [v, v ? v + ' 秒' : 'なし']; });
  if (xa && XA_LIST.indexOf(xa) < 0) xaL.push([xa, xa + ' 秒']);
  var xr = pv && xa ? xfLen(c) : 0;
  var bar = '<div class="wedbar">' +
    '<span class="wednm" title="' + h(m.n) + '">' + h(m.n) + '</span>' +
    '<span class="seg">' + b2('波形', 'weSpec', '0', !spec) + b2('スペクトログラム', 'weSpec', '1', spec) + '</span>' +
    '<span class="vsep"></span>' + b2('ノーマライズ', 'weNorm') + b2('逆再生', 'weRev', '', !!c.rev, sp && !c.rev, sp ? '速度を変えたクリップは逆再生できません' : '') +
    sel2('weCh', c.ch || '', CH_MODES, 'チャンネル') +
    '<span class="vsep"></span>' + sel2('weFic', c.fic || 'lin', FADE_CURVES, 'フェードイン') + sel2('weFoc', c.foc || 'lin', FADE_CURVES, 'フェードアウト') +
    sel2('weXa', xa, xaL, 'クロスフェード', !pv) + (pv && xa && Math.abs(xr - xa) > 1e-3 ? '<span class="mu">（' + secs(xr) + '）</span>' : '') +
    '<span class="vsep"></span>' + b2('無音化', 'weSil', '', false, !hs) + b2('範囲を削除', 'weCut', '', false, !hs) +
    b2('無音化を解除', 'weUnsil', '', false, !(c.sil && c.sil.length)) + b2('エンベロープを削除', 'weEnvClr', '', false, !(c.env && c.env.length)) +
    '<span class="grow"></span><span class="mu" data-wesel>' + selText(c) + '</span></div>';
  var o = waveOpt(c), raw = { split: true, ch: c.ch, rev: c.rev, gain: Math.pow(10, (c.vol || 0) / 20) };
  var body = spec ? '<canvas class="wespec" data-wspec width="' + COLS + '" height="' + BINS + '"></canvas><span class="wespm mu" data-wspm></span>' :
    '<div class="wewv raw">' + waveOf(m, a, b, COLS, '#5a7591', raw) + '</div><div class="wewv">' + waveOf(m, a, b, COLS, '#a9d6f5', Object.assign({ split: true }, o)) + '</div>';
  setTimeout(after, 0);
  return '<div class="wed">' + bar + '<div class="wedrl" data-werl></div><div class="wedst" data-wed="' + c.id + '" data-len="' + L + '">' + body +
    '<svg class="wedov" data-wov aria-hidden="true"></svg><span class="wedph" data-wph></span></div></div>';
}
function selText(c) { var s = WE.sel; return s && s[1] - s[0] > 1e-3 ? '選択 ' + tc(c.start + s[0]) + '〜' + tc(c.start + s[1]) + '（' + secs(s[1] - s[0]) + '）' : ''; }

/* ---- 重ねる線・範囲（画面の px で描く） ---- */
function stage() { return document.querySelector('[data-wed]'); }
function geo() { var st = stage(); if (!st) return null; var c = C(st.dataset.wed); if (!c) return null; return { st: st, c: c, W: st.clientWidth, H: st.clientHeight, L: cLen(c) }; }
function yOf(g, db) { return gainFrac(db) * g.H; }
function envPts(c) { return c.env || []; }
export function paintOverlay() {
  var g = geo(); if (!g) return;
  var c = g.c, W = g.W, H = g.H, L = g.L, px = W / Math.max(1e-6, L), o = '';
  var X = function (s) { return (s * px).toFixed(1); };
  /* 無音化の範囲 */
  (c.sil || []).forEach(function (r) { var a = Math.max(0, Math.min(r[0], r[1]) - c.in), b = Math.min(L, Math.max(r[0], r[1]) - c.in); if (b > a) o += '<rect x="' + X(a) + '" y="0" width="' + ((b - a) * px).toFixed(1) + '" height="' + H + '" fill="url(#wehat)"/>'; });
  /* クロスフェード（頭・終わり） */
  var xm = xfMap()[c.id];
  if (xm && xm.xh > 0) o += '<rect x="0" y="0" width="' + X(xm.xh) + '" height="' + H + '" fill="rgba(255,255,255,.08)"/><text x="4" y="' + (H - 6) + '" class="wetx">クロスフェード</text>';
  if (xm && xm.xt > 0) o += '<rect x="' + X(L - xm.xt) + '" y="0" width="' + X(xm.xt) + '" height="' + H + '" fill="rgba(255,255,255,.08)"/>';
  /* フェードの曲線と、つまみ */
  var f = fades(c), y0 = yOf(g, 0), cv = function (k, a, b, inv) { var p = []; for (var i = 0; i <= 40; i++) { var u = i / 40, s = a + (b - a) * u, gk = curve(k, inv ? 1 - u : u); p.push(X(s) + ',' + (H - gk * (H - y0)).toFixed(1)); } return p.join(' '); };
  if (f[0] > 0 && !(xm && xm.xh > 0)) o += '<polyline points="' + cv(c.fic, 0, f[0]) + '" fill="none" stroke="#fff" stroke-width="1.4"/>';
  if (f[1] > 0 && !(xm && xm.xt > 0)) o += '<polyline points="' + cv(c.foc, L - f[1], L, true) + '" fill="none" stroke="#fff" stroke-width="1.4"/>';
  o += '<rect class="wefh" x="' + Math.max(0, f[0] * px - 6).toFixed(1) + '" y="0" width="12" height="12"/><rect class="wefh" x="' + Math.min(W - 12, (L - f[1]) * px - 6).toFixed(1) + '" y="0" width="12" height="12"/>';
  /* 選んだ範囲 */
  if (WE.sel && WE.sel[1] > WE.sel[0]) o += '<rect x="' + X(WE.sel[0]) + '" y="0" width="' + ((WE.sel[1] - WE.sel[0]) * px).toFixed(1) + '" height="' + H + '" fill="rgba(10,132,255,.22)" stroke="#0a84ff" stroke-width="1"/>';
  /* エンベロープ：点がなければ 0 dB の線だけ */
  var E2 = envPts(c), pts = [];
  if (!E2.length) pts = ['0,' + y0.toFixed(1), W + ',' + y0.toFixed(1)];
  else { pts.push('0,' + yOf(g, envDb(E2, c.in)).toFixed(1)); E2.forEach(function (k) { pts.push(X(k.t - c.in) + ',' + yOf(g, k.v).toFixed(1)); }); pts.push(W + ',' + yOf(g, envDb(E2, c.in + L)).toFixed(1)); }
  o += '<polyline points="' + pts.join(' ') + '" fill="none" stroke="#ffd60a" stroke-width="2"' + (E2.length ? '' : ' stroke-opacity=".55"') + '/>';
  E2.forEach(function (k, i) { o += '<circle cx="' + X(k.t - c.in) + '" cy="' + yOf(g, k.v).toFixed(1) + '" r="' + (i === WE.pt ? 5.5 : 4) + '" fill="' + (i === WE.pt ? '#fff' : '#ffd60a') + '" stroke="#1a1a1a" stroke-width="1"/>'; });
  var sv = g.st.querySelector('[data-wov]');
  sv.setAttribute('viewBox', '0 0 ' + W + ' ' + H); sv.setAttribute('width', W); sv.setAttribute('height', H);
  sv.innerHTML = '<defs><pattern id="wehat" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="6" height="6" fill="rgba(0,0,0,.45)"/><line x1="0" y1="0" x2="0" y2="6" stroke="rgba(255,255,255,.25)" stroke-width="2"/></pattern></defs>' + o;
  /* 目盛り */
  var rl = document.querySelector('[data-werl]');
  if (rl) { var step = [0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 30, 60, 120, 300].filter(function (v) { return v * px >= 90; })[0] || 600, r = '';
    for (var t = 0; t <= L + 1e-9; t += step) r += '<span style="left:' + X(t) + 'px">' + tc(c.start + t) + '</span>';
    rl.innerHTML = r; }
  var s2 = document.querySelector('[data-wesel]'); if (s2) s2.textContent = selText(c);
  playhead();
}
function playhead() {
  var g = geo(); if (!g) return; var ph = g.st.querySelector('[data-wph]'); if (!ph) return;
  var s = S.t.edit - g.c.start; ph.style.display = s >= 0 && s <= g.L ? '' : 'none'; ph.style.left = (s / Math.max(1e-6, g.L) * g.W).toFixed(1) + 'px';
}
var RAF = 0, RO = null;
function loop() { RAF = 0; if (!stage()) return; playhead(); RAF = requestAnimationFrame(loop); }
function after() {
  var st = stage(); if (!st) return;
  paintOverlay(); paintSpec();
  if (!RAF) RAF = requestAnimationFrame(loop);
  if (!RO && typeof ResizeObserver !== 'undefined') RO = new ResizeObserver(function () { paintOverlay(); });
  if (RO) { RO.disconnect(); RO.observe(st); }
}

/* ---- スペクトログラム ---- */
var SPEC = { key: '', img: null, busy: '' }, LUT = null;
function lut() {
  if (LUT) return LUT;
  var stops = [[0, 0, 0, 4], [.25, 59, 15, 112], [.5, 140, 41, 129], [.7, 222, 73, 104], [.85, 254, 159, 109], [1, 252, 253, 191]];
  LUT = new Uint8Array(256 * 3);
  for (var i = 0; i < 256; i++) { var u = i / 255, j = 1; while (j < stops.length - 1 && stops[j][0] < u) j++; var A0 = stops[j - 1], B0 = stops[j], k = (u - A0[0]) / (B0[0] - A0[0]);
    for (var q = 0; q < 3; q++) LUT[i * 3 + q] = Math.round(A0[q + 1] + (B0[q + 1] - A0[q + 1]) * k); }
  return LUT;
}
function putSpec(cv, data, rev) {
  var ctx = cv.getContext('2d'), im = ctx.createImageData(COLS, BINS), d = im.data, T3 = lut();
  for (var x = 0; x < COLS; x++) { var sx = rev ? COLS - 1 - x : x; for (var k = 0; k < BINS; k++) { var v = data[sx * BINS + k], p = ((BINS - 1 - k) * COLS + x) * 4; d[p] = T3[v * 3]; d[p + 1] = T3[v * 3 + 1]; d[p + 2] = T3[v * 3 + 2]; d[p + 3] = 255; } }
  ctx.putImageData(im, 0, 0);
}
function paintSpec() {
  var cv = document.querySelector('[data-wspec]'); if (!cv) return;
  var c = C(stage().dataset.wed), m = c && M(c.m); if (!m) return;
  var a = mediaAt(c, c.in), b = mediaAt(c, c.out), key = m.id + '|' + a.toFixed(4) + '|' + b.toFixed(4), msg = document.querySelector('[data-wspm]');
  if (SPEC.key === key && SPEC.img) { putSpec(cv, SPEC.img, c.rev); if (msg) msg.textContent = ''; return; }
  if (SPEC.busy === key) return;
  var done = function (u8) { SPEC.busy = ''; if (!u8) { if (msg) msg.textContent = '読み込み中…'; setTimeout(function () { if (document.querySelector('[data-wspec]')) paintSpec(); }, 800); return; } SPEC.key = key; SPEC.img = u8; var cv2 = document.querySelector('[data-wspec]'); if (cv2) putSpec(cv2, u8, c.rev); if (msg) msg.textContent = ''; };
  if (msg) msg.textContent = '計算中…';
  SPEC.busy = key;
  if (HOST) {
    if (!m.path || !HOST.audio.spec) { done(null); return; }
    HOST.audio.spec(m.path, a, b, COLS, BINS).then(function (buf) { done(new Uint8Array(buf)); }, function () { done(null); });
    return;
  }
  var ab = bufFor(m); if (!ab) { done(null); return; }
  setTimeout(function () {
    var L0 = ab.getChannelData(0), R0 = ab.numberOfChannels > 1 ? ab.getChannelData(1) : L0, n = L0.length;
    done(spectrogram(function (i) { return i < 0 || i >= n ? 0 : (L0[i] + R0[i]) * 0.5; }, ab.sampleRate, a, b, COLS, BINS));
  }, 10);
}

/* ---- マウス ---- */
var MD = null;
function hit(g, x, y) {
  var c = g.c, px = g.W / Math.max(1e-6, g.L), f = fades(c), E2 = envPts(c);
  if (y < 16) { if (Math.abs(x - f[0] * px) < 9) return { k: 'fin' }; if (Math.abs(x - (g.L - f[1]) * px) < 9) return { k: 'fout' }; }
  for (var i = 0; i < E2.length; i++) { var dx = x - (E2[i].t - c.in) * px, dy = y - yOf(g, E2[i].v); if (dx * dx + dy * dy < 64) return { k: 'pt', i: i }; }
  var ly = yOf(g, E2.length ? envDb(E2, c.in + x / px) : 0);
  if (Math.abs(y - ly) < 6) return { k: 'line' };
  return { k: 'sel' };
}
/* 画面全体を縮めて表示していることがあるので、要素の px に直す */
function pos(g, e) { var r = g.st.getBoundingClientRect(), kx = g.W / Math.max(1, r.width), ky = g.H / Math.max(1, r.height); return { x: Math.max(0, Math.min(g.W, (e.clientX - r.left) * kx)), y: Math.max(0, Math.min(g.H, (e.clientY - r.top) * ky)) }; }
function onDown(e) {
  if (e.button !== 0) return;
  var st = e.target.closest && e.target.closest('[data-wed]'); if (!st) return;
  var g = geo(); if (!g) return; e.preventDefault();
  var p = pos(g, e), q = hit(g, p.x, p.y), c = g.c, px = g.W / g.L;
  if (e.detail === 2 && q.k === 'pt') { mark(); c.env.splice(q.i, 1); if (!c.env.length) delete c.env; WE.pt = -1; changed(); return; }
  if (q.k === 'line') {
    mark(); var t = Math.round((c.in + p.x / px) * 1000) / 1000, v = Math.round(envDb(c.env, t) * 10) / 10;
    c.env = (c.env || []).concat([{ t: t, v: v }]).sort(function (a, b) { return a.t - b.t; });
    q = { k: 'pt', i: c.env.findIndex(function (k) { return k.t === t; }), added: true };
  } else if (q.k === 'pt' || q.k === 'fin' || q.k === 'fout') mark();
  if (q.k === 'pt') WE.pt = q.i;
  MD = { q: q, g: g, x0: p.x, y0: p.y, moved: !!q.added, v0: q.k === 'fin' ? f0(c)[0] : q.k === 'fout' ? f0(c)[1] : 0 };
  if (q.k === 'sel') { WE.pt = -1; }
  paintOverlay();
}
function f0(c) { return fades(c); }
function onMove(e) {
  if (!MD) return;
  var g = MD.g, c = g.c, p = pos(g, e), px = g.W / g.L, q = MD.q;
  if (!MD.moved && Math.abs(p.x - MD.x0) + Math.abs(p.y - MD.y0) < 3) return;
  MD.moved = true;
  if (q.k === 'pt') {
    var L2 = c.env, k = L2[q.i], lo = q.i > 0 ? L2[q.i - 1].t + 0.001 : c.in, hi = q.i < L2.length - 1 ? L2[q.i + 1].t - 0.001 : c.in + g.L;
    k.t = Math.round(Math.max(lo, Math.min(hi, c.in + p.x / px)) * 1000) / 1000;
    k.v = Math.round(Math.max(-60, Math.min(15, gainFromFrac(p.y / g.H))) * 10) / 10;
  } else if (q.k === 'fin' || q.k === 'fout') {
    var f = fades(c), dt = (p.x - MD.x0) / px;
    if (q.k === 'fin') c.fin = Math.round(Math.max(0, Math.min(g.L - f[1], MD.v0 + dt)) * 100) / 100;
    else c.fout = Math.round(Math.max(0, Math.min(g.L - f[0], MD.v0 - dt)) * 100) / 100;
  } else if (q.k === 'sel') {
    var a = Math.min(MD.x0, p.x) / px, b = Math.max(MD.x0, p.x) / px; WE.sel = [Math.round(a * 1000) / 1000, Math.round(b * 1000) / 1000];
  }
  paintOverlay();
  if (q.k !== 'sel' && E.playing) sync(S.t.edit, true);
}
function onUp() {
  if (!MD) return; var d = MD; MD = null; var c = d.g.c;
  if (d.q.k === 'sel') {
    if (!d.moved) { WE.sel = null; setProg(c.start + d.x0 / (d.g.W / d.g.L)); }
    draw(); return;
  }
  if (!d.moved) { HIST.pop(); paintOverlay(); return; }
  if (!c.fin) delete c.fin; if (!c.fout) delete c.fout;
  changed(); sync(S.t.edit, E.playing);
}
function onKey(e) {
  if (S.page !== 'audio' || S.audView !== 'wv') return;
  var ae = document.activeElement; if (ae && /^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName)) return;
  var c = wClip(); if (!c) return;
  if ((e.key === 'Delete' || e.key === 'Backspace') && WE.pt >= 0 && c.env && c.env[WE.pt]) { e.preventDefault(); e.stopImmediatePropagation(); mark(); c.env.splice(WE.pt, 1); if (!c.env.length) delete c.env; WE.pt = -1; changed(); return; }
  if (e.key === 'Escape' && (WE.sel || WE.pt >= 0)) { e.preventDefault(); e.stopImmediatePropagation(); WE.sel = null; WE.pt = -1; draw(); }
}
function onChange(e) {
  var k = e.target.dataset && e.target.dataset.in; if (!k || k.slice(0, 2) !== 'we') return;
  var c = wClip(), v = e.target.value; if (!c) return;
  mark();
  if (k === 'weCh') { if (v) c.ch = v; else delete c.ch; }
  else if (k === 'weFic') { if (v && v !== 'lin') c.fic = v; else delete c.fic; }
  else if (k === 'weFoc') { if (v && v !== 'lin') c.foc = v; else delete c.foc; }
  else if (k === 'weXa') { var n = +v; if (n > 0) c.xa = n; else delete c.xa; }
  changed(); sync(S.t.edit, E.playing);
}

/* ---- ボタン ---- */
function peakOf(c) {
  var m = M(c.m), a = mediaAt(c, c.in), b = mediaAt(c, c.out);
  if (m && m.wf && m.wf.d) { var w = waveColumns(m.wf, a, b, 4000, 1), p = 0; for (var i = 0; i < w.max.length; i++) p = Math.max(p, w.max[i], -w.min[i]); return p; }
  var ab = !HOST && bufFor(m); if (!ab) return null;
  var p2 = 0, i0 = Math.max(0, Math.floor(a * ab.sampleRate)), i1 = Math.min(ab.length, Math.ceil(b * ab.sampleRate));
  for (var ch = 0; ch < ab.numberOfChannels; ch++) { var d = ab.getChannelData(ch); for (var j = i0; j < i1; j++) { var v = d[j] < 0 ? -d[j] : d[j]; if (v > p2) p2 = v; } }
  return p2;
}
function mergeSil(L) {
  L = L.map(function (r) { return [Math.min(r[0], r[1]), Math.max(r[0], r[1])]; }).sort(function (a, b) { return a[0] - b[0]; });
  var o = [];
  L.forEach(function (r) { var l = o[o.length - 1]; if (l && r[0] <= l[1] + 1e-4) l[1] = Math.max(l[1], r[1]); else o.push(r.slice()); });
  return o;
}
export function weActs() {
  return {
    weSpec: function (v) { S.weSpec = v === '1'; draw(); },
    weNorm: function () {
      var c = wClip(); if (!c) return; var p = peakOf(c);
      if (p == null) return toast(M(c.m) && M(c.m).file ? '音を読み込んでいます' : '見本の素材はノーマライズできません');
      if (!(p > 1e-5)) return toast('音がありません');
      var me = (c.env || []).reduce(function (a, k) { return Math.max(a, k.v); }, c.env && c.env.length ? -60 : 0);
      var v = Math.round(Math.max(-60, Math.min(15, -1 - 20 * Math.log10(p) - me)) * 10) / 10;
      mark(); if (v) c.vol = v; else delete c.vol; changed(); sync(S.t.edit, E.playing);
      toast('ノーマライズしました（' + (v > 0 ? '+' : '') + v.toFixed(1) + ' dB）');
    },
    weRev: function () { var c = wClip(); if (!c) return; if (!c.rev && (hasSpeed(c) || c.sa)) return; mark(); if (c.rev) delete c.rev; else c.rev = 1; changed(); sync(S.t.edit, E.playing); },
    weSil: function () {
      var c = wClip(), s = WE.sel; if (!c || !s) return; mark();
      c.sil = mergeSil((c.sil || []).concat([[Math.round((c.in + s[0]) * 1000) / 1000, Math.round((c.in + s[1]) * 1000) / 1000]]));
      WE.sel = null; changed(); sync(S.t.edit, E.playing);
    },
    weUnsil: function () {
      var c = wClip(); if (!c || !c.sil) return; mark(); var s = WE.sel;
      if (s && s[1] - s[0] > 1e-3) { var a = c.in + s[0], b = c.in + s[1]; c.sil = c.sil.filter(function (r) { return Math.max(r[0], r[1]) <= a || Math.min(r[0], r[1]) >= b; }); }
      else c.sil = [];
      if (!c.sil.length) delete c.sil; changed(); sync(S.t.edit, E.playing);
    },
    weEnvClr: function () { var c = wClip(); if (!c || !c.env) return; mark(); delete c.env; WE.pt = -1; changed(); sync(S.t.edit, E.playing); },
    /* 範囲を削除：クリップを分けて、後ろをクリップの中で詰める（つなぎ目は短いクロスフェード） */
    weCut: function () {
      var c = wClip(), s = WE.sel; if (!c || !s) return; var L = cLen(c), a = Math.max(0, s[0]), b = Math.min(L, s[1]);
      if (b - a < 1e-3) return; if (a < 1e-3 && b > L - 1e-3) return toast('クリップ全体は削除できません');
      mark();
      if (a < 1e-3) { c.in += b; delete c.fin; delete c.xa; }
      else if (b > L - 1e-3) { c.out = c.in + a; delete c.fout; }
      else {
        var c2 = JSON.parse(JSON.stringify(c)); c2.id = uid('c'); c2.in = c.in + b; c2.start = c.start + a; delete c2.link; delete c2.fin; c2.xa = 0.02;
        c.out = c.in + a; delete c.fout;
        P.clips.push(c2);
      }
      WE.sel = null; changed(); sync(S.t.edit, E.playing);
    },
  };
}

/** 読み込んだときの準備（mixer.ts の init から） */
export function initWave() {
  document.addEventListener('mousedown', onDown);
  document.addEventListener('mousemove', onMove);
  document.addEventListener('mouseup', onUp);
  document.addEventListener('keydown', onKey, true);
  document.addEventListener('change', onChange);
}
