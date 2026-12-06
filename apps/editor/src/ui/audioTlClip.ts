// @ts-nocheck
/* オーディオページの音声タイムライン（docs/audio-timeline-plan.md の段階 C）：クリップの操作と道具。
   - 選択の道具：名前の帯をドラッグで移動（つながった映像もいっしょ）、端をドラッグで長さ、上の角のつまみでフェード
   - 重ねて置くとクロスフェード（計算は core/clipMove.ts）
   - エンベロープの道具：点の追加・移動・削除（ダブルクリック・Delete）
   - 分割の道具：クリックした所で分ける。無音化の道具：ドラッグした範囲を無音化
   範囲の選択は audioTlInput.ts、描画は audioTl.ts */
import { C, P, T, cEnd, cLen, fades, gainFrac, gainFromFrac, srcMax, srcMin } from './project';
import { S } from './state';
import { HIST, changed, mark } from './store';
import { draw } from './render';
import { E, setProg, sync } from './engine';
import { toast } from './menus';
import { SCALE } from './fit';
import { ctx, linked, locked } from './editOps';
import { nextStart, prevEnd } from './pointer';
import { HB, aTracks, atl, paintAtl, paintTrack, tAt, trH, trackAtY, xOf, yAt } from './audioTl';
import { settleMoved } from '../core/clipMove';
import { ENV_MAX, ENV_MIN, silenceRange, splitRange } from '../core/rangeEdit';

var CD = null, RAF = 0;
var TOOLS = ['sel', 'env', 'split', 'sil'];
export function tool() { var t = atl().tool; return TOOLS.indexOf(t) >= 0 ? t : 'sel'; }

/* スナップ：動かすクリップ（skip）以外の端・再生位置・0 に、8px 以内なら合わせる。ずらす量を返す */
function snapBy(times, skip) {
  if (!S.snap) return 0;
  var a = atl(), lim = 8 / a.pps, best = null, pts = [0, S.t.edit];
  P.clips.forEach(function (c) { if (!skip[c.id]) pts.push(c.start, cEnd(c)); });
  times.forEach(function (t) { pts.forEach(function (p) { var d = p - t; if (Math.abs(d) <= lim && (best == null || Math.abs(d) < Math.abs(best))) best = d; }); });
  return best || 0;
}
function snapOne(t) { return t + snapBy([t], {}); }
function repaint() { if (RAF) return; RAF = requestAnimationFrame(function () { RAF = 0; paintAtl(); }); }
function resync() { sync(S.t.edit, E.playing); }

/* エンベロープの y（レーンの px）と dB */
function envGeo(c) { var tr = T(c.tr), H = trH(tr), wh = H - HB - 1; return { wh: wh, y: function (db) { return HB + gainFrac(db) * wh; } }; }
function envHit(c, e) {
  var g = envGeo(c), y = yAt(e, c.tr).y, L = c.env || [];
  for (var i = 0; i < L.length; i++) {
    var dx = xOf(c.start + L[i].t - c.in) - xOf(tAt(e)), dy = y - g.y((c.vol || 0) + L[i].v);
    if (dx * dx + dy * dy < 64) return i;
  }
  return -1;
}
function envVal(c, e) { var g = envGeo(c), y = yAt(e, c.tr).y; return Math.round(Math.max(ENV_MIN, Math.min(ENV_MAX, gainFromFrac((y - HB) / g.wh) - (c.vol || 0))) * 10) / 10; }
function envSet(c, i, e) {
  var L = c.env, k = L[i], lo = i > 0 ? L[i - 1].t + 0.001 : c.in, hi = i < L.length - 1 ? L[i + 1].t - 0.001 : c.out;
  k.t = Math.round(Math.max(lo, Math.min(hi, c.in + tAt(e) - c.start)) * 1000) / 1000;
  k.v = envVal(c, e);
}
/** 選んだエンベロープの点（Delete で削除） */
export function envPt() { var q = atl().envPt, c = q && C(q.cid); return c && c.env && c.env[q.i] ? q : null; }
function delEnv(c, i) {
  mark(); c.env.splice(i, 1); if (!c.env.length) delete c.env;
  atl().envPt = null; changed(); resync();
}

/* 動かすクリップ：選んでいるクリップ（複数のとき）か、押したクリップ。つながったクリップ（Alt で別々） */
function group(c, alone) {
  var base = S.sel.indexOf(c.id) >= 0 && S.sel.length > 1 ? S.sel.map(C).filter(Boolean) : [c], out = [];
  base.forEach(function (x) { [x].concat(alone ? [] : linked(x)).forEach(function (y) { if (out.indexOf(y) < 0 && !locked(y)) out.push(y); }); });
  if (out.indexOf(c) > 0) { out.splice(out.indexOf(c), 1); out.unshift(c); }
  return out;
}

/** レーンでボタンを押したとき（audioTlInput.ts の onDown から）。受け持ったら true */
export function clipDown(e, ln) {
  var tg = e.target, tid = ln.dataset.atlln, tr = T(tid), tl = tool();
  if (!tr || tr.lock) return false;
  var ce = tg.closest('[data-atlc]'), c = ce && C(ce.dataset.atlc);
  if (c && locked(c)) c = null;
  /* 無音化の道具：ドラッグした範囲（このトラックだけ） */
  if (tl === 'sil') { e.preventDefault(); CD = { k: 'sil', tid: tid, x0: e.clientX, anchor: snapOne(Math.max(0, tAt(e))), moved: false }; return true; }
  if (!c) return false;
  var ed = tg.closest('[data-atled]'), fh = tg.closest('[data-atlfh]'), band = tg.closest('.atl-ch');
  if (tl === 'split') {
    e.preventDefault(); var t = snapOne(tAt(e)), tids = [c].concat(e.altKey ? [] : linked(c)).map(function (x) { return x.tr; });
    mark(); var made = splitRange(ctx(), tids, t, t);
    if (!made.length) { HIST.pop(); toast('ここでは分けられません'); return true; }
    S.sel = [c.id]; changed(); resync(); return true;
  }
  if (fh) {
    e.preventDefault(); mark(); var f = fades(c);
    CD = { k: 'fade', side: fh.dataset.atlfh, cid: c.id, t0: tAt(e), v0: fh.dataset.atlfh === 'in' ? f[0] : f[1], moved: false };
    S.sel = [c.id]; return true;
  }
  if (ed) {
    e.preventDefault(); mark(); var g = group(c, e.altKey);
    CD = { k: 'trim', side: ed.dataset.atled, ids: g.map(function (x) { return x.id; }), t0: tAt(e), base: JSON.stringify(P.clips), moved: false };
    S.sel = [c.id]; return true;
  }
  if (band) {
    e.preventDefault(); mark(); var g2 = group(c, e.altKey);
    CD = { k: 'move', cid: c.id, tid: tid, ids: g2.map(function (x) { return x.id; }), t0: tAt(e), x0: e.clientX, y0: e.clientY, at: Math.max(0, tAt(e)), base: JSON.stringify(P.clips), moved: false };
    return true;
  }
  if (tl === 'env') {
    e.preventDefault(); var i = envHit(c, e), added = false;
    if (i >= 0 && e.detail === 2) { delEnv(c, i); return true; }
    mark();
    if (i < 0) {
      var t2 = Math.round((c.in + tAt(e) - c.start) * 1000) / 1000;
      c.env = (c.env || []).concat([{ t: t2, v: envVal(c, e) }]).sort(function (a, b) { return a.t - b.t; });
      i = c.env.findIndex(function (k) { return k.t === t2; }); added = true;
    }
    atl().envPt = { cid: c.id, i: i }; S.sel = [c.id];
    CD = { k: 'env', cid: c.id, i: i, x0: e.clientX, y0: e.clientY, moved: false, added: added };
    paintTrack(c.tr); return true;
  }
  return false;
}

function onMove(e) {
  var d = CD; if (!d) return;
  if (d.k === 'sil') {
    if (!d.moved && Math.abs(e.clientX - d.x0) / SCALE < 3) return; d.moved = true;
    var t = snapOne(Math.max(0, tAt(e)));
    atl().sel = { a: Math.min(d.anchor, t), b: Math.max(d.anchor, t), tr: [d.tid], v: false }; paintAtl(); return;
  }
  if (d.k === 'env') {
    var c = C(d.cid); if (!c || !c.env) return;
    if (!d.moved && Math.abs(e.clientX - d.x0) + Math.abs(e.clientY - d.y0) < 2 * SCALE) return; d.moved = true;
    envSet(c, d.i, e); paintTrack(c.tr); return;
  }
  if (d.k === 'fade') {
    var fc = C(d.cid); if (!fc) return; var dt = tAt(e) - d.t0; if (!d.moved && Math.abs(dt) * atl().pps < 2) return; d.moved = true;
    var f = fades(fc), L = cLen(fc);
    if (d.side === 'in') fc.fin = Math.round(Math.max(0, Math.min(L - f[1], d.v0 + dt)) * 100) / 100;
    else fc.fout = Math.round(Math.max(0, Math.min(L - f[0], d.v0 - dt)) * 100) / 100;
    paintTrack(fc.tr); return;
  }
  var dt2 = tAt(e) - d.t0;
  if (!d.moved && Math.abs(dt2) * atl().pps < 3 && (d.k !== 'move' || Math.abs(e.clientY - d.y0) / SCALE < 4)) return;
  d.moved = true;
  P.clips = JSON.parse(d.base);
  var G = d.ids.map(C).filter(Boolean), skip = {}; G.forEach(function (x) { skip[x.id] = 1; });
  if (d.k === 'move') {
    var mn = Math.min.apply(null, G.map(function (x) { return x.start; }));
    if (mn + dt2 < 0) dt2 = -mn;
    var sd = snapBy([].concat.apply([], G.map(function (x) { return [x.start + dt2, cEnd(x) + dt2]; })), skip);
    if (mn + dt2 + sd >= 0) dt2 += sd;
    /* 上下：音声トラックの間で動かす（ロックしたトラックへは動かさない） */
    var L2 = aTracks(), i0 = L2.indexOf(T(d.tid)), i1 = L2.indexOf(T(trackAtY(e.clientY) || d.tid)), dj = i0 >= 0 && i1 >= 0 ? i1 - i0 : 0;
    G.forEach(function (x) { var k = L2.indexOf(T(x.tr)); if (k < 0) return; if (k + dj < 0) dj = -k; if (k + dj > L2.length - 1) dj = L2.length - 1 - k; });
    if (G.some(function (x) { var k = L2.indexOf(T(x.tr)); return k >= 0 && L2[k + dj].lock; })) dj = 0;
    G.forEach(function (x) { x.start += dt2; var k = L2.indexOf(T(x.tr)); if (k >= 0) x.tr = L2[k + dj].id; });
  } else {
    var c0 = G[0], lo = -1e9, hi = 1e9;
    G.forEach(function (x) {
      if (d.side === 'l') { lo = Math.max(lo, -x.start, srcMin(x) - x.in, prevEnd(x) - x.start); hi = Math.min(hi, cLen(x) - 0.05); }
      else { lo = Math.max(lo, 0.05 - cLen(x)); hi = Math.min(hi, srcMax(x) - x.out, nextStart(x) - cEnd(x)); }
    });
    var edge = d.side === 'l' ? c0.start : cEnd(c0), sd2 = snapBy([edge + dt2], skip);
    if (dt2 + sd2 >= lo && dt2 + sd2 <= hi) dt2 += sd2;
    dt2 = Math.max(lo, Math.min(hi, dt2));
    G.forEach(function (x) { if (d.side === 'l') { x.in += dt2; x.start += dt2; } else x.out += dt2; });
  }
  repaint();
}

function onUp(e) {
  var d = CD; CD = null; if (!d) return;
  if (d.k === 'sil') {
    var s = atl().sel; atl().sel = null;
    if (!d.moved || !s || s.b - s.a < 1e-3) { paintAtl(); setProg(d.anchor); return; }
    mark(); if (!silenceRange(P, [d.tid], s.a, s.b)) { HIST.pop(); paintAtl(); return toast('範囲に音声クリップがありません'); }
    changed(); resync(); return;
  }
  if (d.k === 'env') {
    if (!d.moved && !d.added) { HIST.pop(); draw(); return; }
    changed(); resync(); return;
  }
  if (!d.moved) {
    HIST.pop();
    if (d.k === 'move') {
      /* クリックだけ：再生位置を移し、クリップを選ぶ（範囲は解除） */
      atl().sel = null; atl().gainPop = false; S.sel = [d.cid]; S.mxSel = d.tid; S.fxSel = null; S.audRt = 'tr'; setProg(d.at);
    }
    draw(); return;
  }
  if (d.k === 'fade') { var fc = C(d.cid); if (fc) { if (!fc.fin) delete fc.fin; if (!fc.fout) delete fc.fout; } changed(); resync(); return; }
  if (d.k === 'move') {
    var n = settleMoved(ctx(), d.ids);
    S.sel = d.ids.filter(function (id) { return C(id); });
    changed(); resync();
    if (n) toast('クロスフェードにしました');
    return;
  }
  changed(); resync();
}

/* エンベロープの点：Delete で削除、Esc で選びを解除 */
function onKey(e) {
  if (S.page !== 'audio' || S.audView === 'pv') return;
  var ae = document.activeElement; if (ae && (/^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName) || ae.isContentEditable)) return;
  if (e.key === 'Escape' && CD) {
    e.preventDefault(); e.stopImmediatePropagation(); var d = CD; CD = null;
    if (d.k === 'sil') { atl().sel = null; paintAtl(); return; }
    if (d.base) P.clips = JSON.parse(d.base);
    HIST.pop(); draw(); return;
  }
  var q = envPt(); if (!q) return;
  if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); e.stopImmediatePropagation(); delEnv(C(q.cid), q.i); return; }
  if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); atl().envPt = null; paintTrack(C(q.cid).tr); }
}

export function toolActs() {
  return {
    atlTool: function (v) { if (TOOLS.indexOf(v) < 0) return; atl().tool = v; if (v !== 'env') atl().envPt = null; draw(); },
  };
}
export function initClip() {
  document.addEventListener('pointermove', function (e) { if (CD) onMove(e); });
  document.addEventListener('pointerup', onUp);
  document.addEventListener('pointercancel', onUp);
  document.addEventListener('keydown', onKey, true);
}
/** マウスで動かしている最中か（ほかのドラッグと重ねない） */
export function clipBusy() { return !!CD; }
