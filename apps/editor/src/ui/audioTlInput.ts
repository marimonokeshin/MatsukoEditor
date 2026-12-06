// @ts-nocheck
/* オーディオページの音声タイムライン（docs/audio-timeline-plan.md の段階 A）：マウス・ホイール・ボタン。
   描画は audioTl.ts。オートメーションの点の編集は mixer.ts */
import { T } from './project';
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
import { MAX_AH, MAX_PPS, MIN_AH, MIX_H, atl, atlOnHead, fitPps, laneW, minPps, onHScroll, paintAtl, paintTrack, saveFmt, tAt, trH } from './audioTl';
import { faderDb, stripVal } from '../core/mix';
import { TIME_FMTS } from '../core/timefmt';
import { wheelPx, wheelZoom } from './wheel';

var MD = null;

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
  if (rul) { e.preventDefault(); MD = { k: 'scrub' }; setProg(Math.max(0, tAt(e))); return; }
  if (ln) {
    if (t.closest('[data-alane]')) return;
    e.preventDefault();
    var cb = t.closest('[data-atlc]'), id = cb ? cb.dataset.atlc : null, at = Math.max(0, tAt(e)), tid = ln.dataset.atlln;
    var same = id ? S.sel.length === 1 && S.sel[0] === id : !S.sel.length;
    if (id) { S.sel = [id]; S.mxSel = tid; S.fxSel = null; S.audRt = 'tr'; } else S.sel = [];
    setProg(at);
    if (!same || S.mxSel !== tid) draw();
  }
}
function onMove(e) {
  if (!MD) return;
  if (MD.k === 'scrub') { setProg(Math.max(0, tAt(e))); return; }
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
  if (d.k === 'h') { if (!d.moved) { HIST.pop(); return; } if (d.tr.ah === 72) delete d.tr.ah; changed(); return; }
  if (d.k === 'mx' && d.moved) { setPw('audMixH', d.H); draw(); }
}

/* ホイール：Ctrl（ピンチ）で拡大・縮小、横向き（Shift）で左右に動かす。縦はトラックのスクロール */
function onWheel(e) {
  if (S.page !== 'audio' || !e.target.closest || !e.target.closest('[data-atlv]')) return;
  var a = atl();
  if (e.ctrlKey || e.metaKey) { e.preventDefault(); zoomAtl(a.pps * wheelZoom(e), tAt(e)); return; }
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
function onChange(e) { var d = e.target.dataset; if (!d || (d.in !== 'atlVol' && d.in !== 'atlPan')) return; if (SL) { SL = null; changed(); } }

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
  window.addEventListener('resize', function () { if (S.page === 'audio') paintAtl(); });
  E.onAtl = function (t, follow) {
    var a = atl();
    if (follow && !a.playing) { a.playing = true; a.from = a.from0 != null ? a.from0 : t; }
    if (!follow && !E.playing) { a.playing = false; a.from0 = t; }
    atlOnHead(t, follow);
  };
}
export function atlActs() {
  return {
    atlZin: function () { zoomAtl(atl().pps * 1.5); },
    atlZout: function () { zoomAtl(atl().pps / 1.5); },
    atlZfit: function () { var a = atl(); a.pps = fitPps(); a.t0 = 0; paintAtl(); },
    atlStop: function () { var a = atl(), from = a.from; if (E.playing) progStop(); if (from != null) setProg(from); },
    atlFmt: function () {
      var el = document.querySelector('[data-a="atlFmt"]'), r = el ? el.getBoundingClientRect() : { left: 200, bottom: 200 };
      openCx(r.left, r.bottom + 2, [{ h: '時間の表示' }].concat(TIME_FMTS.map(function (x) { return [x[1], 'atlFmtSet@' + x[0], '', atl().fmt === x[0]]; })));
    },
    atlFmtSet: function (v) { atl().fmt = v; saveFmt(); draw(); },
    atlMix: function () { setPw('audMix', pw('audMix') ? 0 : 1); draw(); },
  };
}
