// @ts-nocheck
/* オーディオページの音声タイムライン（docs/audio-timeline-plan.md の段階 A・B）：マウス・ホイール・ボタン。
   描画は audioTl.ts。クリップの操作と道具は audioTlClip.ts。オートメーションの点の編集は mixer.ts */
import { P, T } from './project';
import { initOps, laneMenu, mkMenu, mkRename, onPlayHead, onPlayStart, onSelField, sortMarks } from './audioTlOps';
import { S } from './state';
import { changed, mark, HIST } from './store';
import { draw } from './render';
import { E, progStop, setProg } from './engine';
import { ACT } from './actions';
import { SCALE } from './fit';
import { openCx } from './menus';
import { pw, setPw } from './panels';
import { naOn, naSync } from './nativeAudio';
import { mixAt } from './webMix';
import { moveFader, moveKnob, shiftProp } from './mixer';
import { MAX_AH, MAX_PPS, MIN_AH, MIX_H, aTracks, atl, paintSel, atlOnHead, fitPps, laneW, minPps, onHScroll, paintAtl, paintTrack, saveFmt, snapBy, tAt, trH, trackAtY, VZ } from './audioTl';
import { clipDown, initClip, toolActs } from './audioTlClip';
import { faderDb, stripVal } from '../core/mix';
import { TIME_FMTS } from '../core/timefmt';
import { wheelPx, wheelZoom } from './wheel';

var MD = null, MKC = null;

/** pps を変える（at の秒の位置を、画面の同じところに保つ） */
export function zoomAtl(p, at) {
  var a = atl(), W = laneW() || 800; p = Math.max(minPps(W), Math.min(MAX_PPS, p));
  if (at == null) { at = S.t.edit; var x0 = (at - a.t0) * a.pps; if (x0 < 0 || x0 > W) at = a.t0 + W / 2 / a.pps; }
  var x = (at - a.t0) * a.pps;
  a.pps = p; a.t0 = Math.max(0, at - x / p);
  paintAtl();
}

function inAtl(e) { return S.page === 'audio' && e.target.closest && e.target.closest('[data-atlv],[data-atlmxrs]'); }

function onDown(e) {
  if (e.button !== 0 || !inAtl(e)) return;
  var t = e.target, rs = t.closest('[data-atlrs]'), mr = t.closest('[data-atlmxrs]'), rul = t.closest('[data-atlrul],[data-atlvid]'), ln = t.closest('[data-atlln]');
  if (rs) {
    e.preventDefault(); var tr = T(rs.dataset.atlrs); if (!tr) return;
    mark(); MD = { k: 'h', tr: tr, y0: e.clientY, h0: trH(tr), moved: false }; document.body.classList.add('resizing'); return;
  }
  if (mr) {
    e.preventDefault(); var box = mr.parentElement;
    MD = { k: 'mx', y0: e.clientY, h0: box.getBoundingClientRect().height / SCALE, box: box, moved: false }; document.body.classList.add('resizing'); return;
  }
  var mk = t.closest('[data-atlmk]');
  if (mk) {
    e.preventDefault(); var i = +mk.dataset.atlmk; if (!P.marks || !P.marks[i]) return;
    /* ダブルクリック：1 回目で目盛りを描き直すので、時間と番号で見分ける */
    if (MKC && MKC.i === i && Date.now() - MKC.t < 450) { MKC = null; mkRename(i); return; }
    mark(); MD = { k: 'mk', i: i, x0: e.clientX, moved: false }; return;
  }
  if (rul && rul.dataset.atlrul != null) { e.preventDefault(); MD = { k: 'scrub' }; setProg(Math.max(0, tAt(e))); return; }
  var a = atl(), tt = snapT(Math.max(0, tAt(e)));
  if (rul) { e.preventDefault(); MD = { k: 'vsel', x0: e.clientX, anchor: tt, moved: false }; return; }
  if (ln) {
    if (t.closest('[data-alane]')) return;
    if (clipDown(e, ln)) return;
    e.preventDefault();
    var cb = t.closest('[data-atlc]'), tid = ln.dataset.atlln;
    MD = { k: 'lane', x0: e.clientX, id: cb ? cb.dataset.atlc : null, tid: tid, tid0: tid, anchor: tt, at: Math.max(0, tAt(e)), moved: false };
    /* Shift：今の範囲を、押したところまで伸ばす */
    if (e.shiftKey && a.sel) {
      var s = a.sel; MD.anchor = Math.abs(tt - s.a) < Math.abs(tt - s.b) ? s.b : s.a; MD.k = 'sel'; MD.moved = true; MD.v = s.v;
      var L = aTracks().map(function (x) { return x.id; }), ix = s.tr.map(function (x) { return L.indexOf(x); }).concat([L.indexOf(tid)]);
      MD.tid0 = L[Math.min.apply(null, ix)]; MD.tid = L[Math.max.apply(null, ix)];
      setSel(MD, tt, MD.tid);
    }
  }
}
/* スナップ（対象は道具の帯の select。audioTl.ts の snapBy） */
function snapT(t) { return t + snapBy([t]); }
function setSel(d, t, tid) {
  var L = aTracks().map(function (x) { return x.id; }), i0 = L.indexOf(d.tid0), i1 = L.indexOf(tid);
  if (i0 < 0) i0 = 0; if (i1 < 0) i1 = i0;
  var tr = d.k === 'vsel' ? L.slice() : L.slice(Math.min(i0, i1), Math.max(i0, i1) + 1);
  atl().sel = { a: Math.min(d.anchor, t), b: Math.max(d.anchor, t), tr: tr, v: d.k === 'vsel' || !!d.v };
  paintSel();
}
function onMove(e) {
  if (!MD) return;
  if (MD.k === 'scrub') { setProg(Math.max(0, tAt(e))); return; }
  if (MD.k === 'mk') {
    if (!MD.moved && Math.abs(e.clientX - MD.x0) / SCALE < 3) return; MD.moved = true;
    var m = P.marks[MD.i], t0 = Math.max(0, tAt(e)); if (!m) return;
    if (atl().snapTo !== 'mark') t0 += snapBy([t0]);
    m.t = Math.round(Math.max(0, t0) * 1000) / 1000; paintAtl(); return;
  }
  if (MD.k === 'lane' || MD.k === 'sel' || MD.k === 'vsel') {
    if (!MD.moved && Math.abs(e.clientX - MD.x0) / SCALE < 3) return;
    MD.moved = true; if (MD.k === 'lane') MD.k = 'sel';
    setSel(MD, snapT(Math.max(0, tAt(e))), MD.k === 'sel' ? trackAtY(e.clientY) || MD.tid0 : null); return;
  }
  var dy = (e.clientY - MD.y0) / SCALE; if (!MD.moved && Math.abs(dy) < 2) return; MD.moved = true;
  if (MD.k === 'h') {
    var v = Math.round(Math.max(MIN_AH, Math.min(MAX_AH, MD.h0 + dy)));
    MD.tr.ah = v; var row = document.querySelector('[data-atlrow="' + MD.tr.id + '"]'); if (row) row.style.height = (v + 1) + 'px';
    paintTrack(MD.tr.id); return;
  }
  if (MD.k === 'mx') { var H = Math.round(Math.max(240, Math.min(700, MD.h0 - dy))); MD.box.style.height = H + 'px'; MD.H = H; paintAtl(); }
}
function onUp() {
  if (!MD) return; var d = MD; MD = null; document.body.classList.remove('resizing');
  if (d.k === 'mk') { var m = P.marks && P.marks[d.i]; if (!d.moved) { HIST.pop(); MKC = { i: d.i, t: Date.now() }; if (m) setProg(m.t); return; } sortMarks(); changed(); return; }
  if (d.k === 'h') { if (!d.moved) { HIST.pop(); return; } if (d.tr.ah === 72) delete d.tr.ah; changed(); return; }
  if (d.k === 'mx' && d.moved) { setPw('audMixH', d.H); draw(); }
  if (d.k === 'sel' || d.k === 'vsel') {
    var s = atl().sel;
    if (d.moved && s && s.b - s.a > 1e-3) { atl().gainPop = false; setProg(s.a); draw(); return; }
    atl().sel = null; setProg(d.anchor); draw(); return;
  }
  if (d.k === 'lane') {
    /* クリックだけ：再生位置を移し、クリップを選ぶ（範囲は解除） */
    var had = !!atl().sel; atl().sel = null; atl().gainPop = false;
    var same = d.id ? S.sel.length === 1 && S.sel[0] === d.id : !S.sel.length;
    if (d.id) { S.sel = [d.id]; S.mxSel = d.tid; S.fxSel = null; S.audRt = 'tr'; } else S.sel = [];
    setProg(d.at);
    if (had || !same || S.mxSel !== d.tid) draw();
  }
}

/* ホイール：Ctrl（ピンチ）で拡大・縮小、横向き（Shift）で左右に動かす。縦はトラックのスクロール */
function onWheel(e) {
  if (S.page !== 'audio' || !e.target.closest || !e.target.closest('[data-atlv]')) return;
  var a = atl();
  if (e.ctrlKey || e.metaKey) { e.preventDefault(); zoomAtl(a.pps * wheelZoom(e), tAt(e)); return; }
  /* Alt：波形の縦の拡大 */
  if (e.altKey) { e.preventDefault(); var d0 = e.deltaY || e.deltaX; if (!d0) return; var i = VZ.indexOf(a.vz || 1); i = Math.max(0, Math.min(VZ.length - 1, i + (d0 < 0 ? 1 : -1))); if (VZ[i] !== a.vz) { a.vz = VZ[i]; saveFmt(); draw(); } return; }
  var dx = wheelPx(e, e.deltaX), dy = wheelPx(e, e.deltaY);
  if (e.shiftKey && !dx) { dx = dy; dy = 0; }
  if (Math.abs(dx) > Math.abs(dy)) { e.preventDefault(); a.t0 = Math.max(0, a.t0 + dx / a.pps); paintAtl(); }
}

/* ヘッダーの音量・パン：動かしている間は音だけ変え、離したら確定（元に戻すは 1 回ぶん） */
var SL = null;
function onInput(e) {
  var d = e.target.dataset; if (!d || (d.in !== 'atlVol' && d.in !== 'atlPan')) return;
  var tr = T(d.id); if (!tr) return;
  if (!SL) { mark(); SL = true; }
  var q = +e.target.value; e.target.style.setProperty('--p', q / 10 + '%');
  if (d.in === 'atlVol') { shiftProp(tr, 'vol', faderDb(q / 1000)); moveFader(tr.id, stripVal(tr, 'vol', S.t.edit)); }
  else { shiftProp(tr, 'pan', Math.round(q / 5 - 100)); moveKnob(tr.id, stripVal(tr, 'pan', S.t.edit)); }
  if (naOn()) naSync(); else mixAt(S.t.edit, E.playing);
}
function onChange(e) {
  var d = e.target.dataset; if (!d) return;
  if (d.in === 'atlSelA' || d.in === 'atlSelB' || d.in === 'atlSelL') { onSelField(d.in, e.target.value); return; }
  if (d.in === 'atlSnapTo') { atl().snapTo = e.target.value; saveFmt(); return; }
  if (d.in === 'atlView') { var tv = T(d.id); if (!tv) return; mark(); if (e.target.value === 'w') delete tv.view; else tv.view = e.target.value; changed(); return; }
  if (d.in === 'atlGainDb') { var v = parseFloat(e.target.value); if (isFinite(v)) atl().gainDb = v; return; }
  if (d.in !== 'atlVol' && d.in !== 'atlPan') return; if (SL) { SL = null; changed(); }
}
/* 音量の窓：Enter で変える */
function onKeyIn(e) {
  var d = e.target.dataset; if (e.key !== 'Enter' || !d) return;
  if (d.in === 'atlGainDb') { e.preventDefault(); ACT.atlGainGo(); }
  if (d.in === 'atlMkName') { e.preventDefault(); ACT.atlMkNameGo(d.i); }
}
/* 目盛りの右クリック：マーカーのメニュー */
function onCx(e) {
  if (S.page !== 'audio' || !e.target.closest) return;
  var ln = e.target.closest('[data-atlln]');
  if (ln && !e.target.closest('[data-alane]')) {
    e.preventDefault(); e.stopPropagation();
    var ce = e.target.closest('[data-atlc]');
    laneMenu(e.clientX, e.clientY, Math.max(0, tAt(e)), ln.dataset.atlln, ce ? ce.dataset.atlc : null); return;
  }
  if (!e.target.closest('[data-atlrul]')) return;
  e.preventDefault(); e.stopPropagation();
  var mk = e.target.closest('[data-atlmk]');
  mkMenu(e.clientX, e.clientY, mk ? +mk.dataset.atlmk : null, Math.max(0, tAt(e)));
}

/** 読み込んだときの準備（mixer.ts の init から） */
export function initAtl() {
  document.addEventListener('pointerdown', onDown);
  document.addEventListener('pointermove', function (e) { if (MD) onMove(e); });
  document.addEventListener('pointerup', onUp);
  document.addEventListener('pointercancel', onUp);
  document.addEventListener('wheel', onWheel, { passive: false });
  document.addEventListener('scroll', function (e) { var t = e.target; if (t && t.dataset && t.dataset.atlhs != null) onHScroll(t); }, true);
  document.addEventListener('input', onInput);
  document.addEventListener('change', onChange);
  document.addEventListener('keydown', onKeyIn);
  document.addEventListener('contextmenu', onCx, true);
  initClip();
  initOps();
  window.addEventListener('resize', function () { if (S.page === 'audio') paintAtl(); });
  E.onAtl = function (t, follow) {
    var a = atl();
    if (follow && !a.playing) { a.playing = true; a.from = a.from0 != null ? a.from0 : t; onPlayStart(t); }
    if (!follow && !E.playing) { a.playing = false; a.from0 = t; if (!a.ending) a.playEnd = null; }
    atlOnHead(t, follow);
    if (follow) onPlayHead(t);
  };
}
export function atlActs() {
  var o = {
    atlZin: function () { zoomAtl(atl().pps * 1.5); },
    atlZout: function () { zoomAtl(atl().pps / 1.5); },
    atlZfit: function () { var a = atl(); a.pps = fitPps(); a.t0 = 0; paintAtl(); },
    atlStop: function () { var a = atl(), from = a.from; if (E.playing) progStop(); if (from != null) setProg(from); },
    atlFmt: function () {
      var el = document.querySelector('[data-a="atlFmt"]'), r = el ? el.getBoundingClientRect() : { left: 200, bottom: 200 };
      openCx(r.left, r.bottom + 2, [{ h: '時間の表示' }].concat(TIME_FMTS.map(function (x) { return [x[1], 'atlFmtSet@' + x[0], '', atl().fmt === x[0]]; })));
    },
    atlFmtSet: function (v) { atl().fmt = v; saveFmt(); draw(); },
    atlVmenu: function () {
      var a = atl(), el = document.querySelector('[data-a="atlVmenu"]'), r = el ? el.getBoundingClientRect() : { left: 200, bottom: 200 };
      openCx(r.left, r.bottom + 2, [{ h: '波形の縦' }, ['直線', 'atlVset@lin', '', !a.wdb], ['dB', 'atlVset@db', '', !!a.wdb], '-', { h: '縦の拡大（Alt＋ホイール）' }].concat(VZ.map(function (z) { return [z + ' 倍', 'atlVz@' + z, '', (a.vz || 1) === z]; })));
    },
    atlVset: function (v) { atl().wdb = v === 'db'; saveFmt(); draw(); },
    atlVz: function (v) { var z = +v; if (VZ.indexOf(z) < 0) return; atl().vz = z; saveFmt(); draw(); },
    atlMix: function () { setPw('audMix', pw('audMix') ? 0 : 1); draw(); },
  };
  return Object.assign(o, toolActs());
}
