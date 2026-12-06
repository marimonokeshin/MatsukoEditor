// @ts-nocheck
// 左右のパネルの幅を、内側の端をつかんでドラッグで変える（編集ページ・エフェクトページ）。
// 幅は localStorage（matsuko.panels）に覚え、端をダブルクリックすると元の幅に戻す。
import { draw } from './render';
import { SCALE } from './fit';
import { redrawProg } from './engine';

/* 覚えている幅と、元の幅（px） */
export var PW, PW_DEF;
var DRAG = null, LAST = null;

/* パネルの幅：変えていなければ元の幅 */
export function pw(k) { return PW[k] || PW_DEF[k]; }
/** パネルの幅（今の画面の広さに収まるように。小さくした画面で、広げたパネルが真ん中を押しつぶさないように） */
export function pwc(k) { return clamp(k, pw(k)); }

/* つかむところ。side は l（左のパネル。右の端をつかむ）か r（右のパネル。左の端をつかむ） */
export function splitter(k, side) {
  return '<div class="split ' + side + '" data-split="' + k + '" role="separator" aria-orientation="vertical" aria-label="パネルの幅" title="ドラッグで幅を変える（ダブルクリックで元に戻す）"></div>';
}

/** パネルをたたむ・開く（k：audC など。1 でたたむ） */
export function setPw(k, v) { if (v) PW[k] = v; else delete PW[k]; save(); }

/* プレビューの高さ（上下の境目をドラッグ）。k は editP・fxP。覚えるのは元の高さとの差（px） */
export function pvd(k) { return PW[k] || 0; }
/** 高さが変わる部品の高さ（base：元の高さ px） */
export function pvh(k, base, fixed) { return 'data-pvh="' + k + '" data-pvb="' + base + '"' + (fixed ? ' data-pvx="0"' : '') + ' style="height:' + pvCss(base, pvd(k), fixed); }
/* 高さ：元の高さ＋差。fixed でなければ、ウインドウが広い分（--xh）も足す */
function pvCss(base, d, fixed) { return fixed ? Math.max(40, base + d) + 'px' : 'calc(' + base + 'px + var(--xh,0px)*.5 + ' + d + 'px)'; }
/** プレビューの下の境目（つかむところ） */
export function vsplitter(k) {
  return '<div class="split v" data-split="' + k + '" role="separator" aria-orientation="horizontal" aria-label="プレビューの高さ" title="ドラッグで高さを変える（ダブルクリックで元に戻す）"></div>';
}
/* ドラッグ中：高さを変え、プレビューの幅も縦横の比から計算して決め（Safari は aspect-ratio の幅を高さの変化に合わせて計算し直さないことがある）、
   次の描画のときに絵と選択の枠（redrawProg）を描き直す */
var PV_RAF = 0;
function setPv(k, d) {
  PW[k] = d;
  [].forEach.call(document.querySelectorAll('[data-pvh="' + k + '"]'), function (el) { el.style.height = pvCss(+el.dataset.pvb, d, el.dataset.pvx === '0'); });
  [].forEach.call(document.querySelectorAll('canvas[data-prog][data-pvh="' + k + '"]'), function (c) {
    var box = c.parentElement, ar = c.width / Math.max(1, c.height), hh = c.getBoundingClientRect().height / SCALE, bw = box.clientWidth;
    c.style.width = Math.max(1, Math.min(bw, hh * ar)) + 'px';
  });
  if (!PV_RAF) PV_RAF = requestAnimationFrame(function () { PV_RAF = 0; redrawProg(); });
}

/* 狭すぎ・広すぎにしない：左のパネルは 240px、右のパネルは 280px から（タブや数値の欄が切れないように）、
   画面の幅の 36%（最大 560px）まで */
function clamp(k, w) {
  var app = document.getElementById('app'), aw = app ? app.clientWidth : 1180, min = /L$/.test(k) ? 240 : 280;
  return Math.round(Math.max(min, Math.min(w, Math.max(min, Math.min(560, aw * 0.36)))));
}
function save() { try { localStorage.setItem('matsuko.panels', JSON.stringify(PW)); } catch (e) {} }

export function init() {
  PW_DEF = { editL: 250, editR: 320, fxL: 260, fxR: 320, editP: 0, fxP: 0, fxS: 0, audL: 280, audR: 300, audC: 0 };
  PW = {};
  try {
    var o = JSON.parse(localStorage.getItem('matsuko.panels') || '{}');
    Object.keys(PW_DEF).forEach(function (k) { if (typeof o[k] === 'number') PW[k] = o[k]; });
  } catch (e) {}
  document.addEventListener('pointerdown', function (e) {
    var h = e.target.closest && e.target.closest('[data-split]');
    if (!h || e.button !== 0) return;
    e.preventDefault(); e.stopPropagation();
    var pn = h.parentElement, now = Date.now();
    /* 同じ端を素早く2回押したら、元の幅に戻す（ダブルクリック） */
    if (LAST && LAST.k === h.dataset.split && now - LAST.t < 400) { LAST = null; delete PW[h.dataset.split]; save(); draw(); return; }
    LAST = { k: h.dataset.split, t: now };
    if (h.classList.contains('v')) {
      /* 上下：プレビューは 150px 縮めるまで、下（タイムライン）は 200px 残るまで */
      var pc = h.closest('.pc'), rest = pc ? (pc.getBoundingClientRect().bottom - h.getBoundingClientRect().bottom) / SCALE : 300, d0 = pvd(h.dataset.split);
      /* タイムラインとキーフレームの境目（fxS）は、どちらも 60px 残るまで */
      var fx = h.dataset.split === 'fxS', base = fx ? +(h.parentElement.dataset.pvb || 200) : 0;
      DRAG = { k: h.dataset.split, v: true, y: e.clientY, d0: d0, lo: fx ? 60 - base : -150, hi: d0 + Math.max(0, rest - (fx ? 60 : 200)), h: h };
    } else
    DRAG = { k: h.dataset.split, x: e.clientX, w: pn.getBoundingClientRect().width / SCALE, pn: pn, h: h, left: h.classList.contains('l') };
    h.classList.add('on'); document.body.classList.add('resizing');
  }, true);
  document.addEventListener('pointermove', function (e) {
    if (!DRAG) return;
    if (DRAG.v) { var dy = (e.clientY - DRAG.y) / SCALE; if (Math.abs(dy) > 2) DRAG.moved = true; setPv(DRAG.k, Math.round(Math.max(DRAG.lo, Math.min(DRAG.hi, DRAG.d0 + dy)))); return; }
    var dx = (e.clientX - DRAG.x) / SCALE, w = clamp(DRAG.k, DRAG.w + (DRAG.left ? dx : -dx));
    if (Math.abs(dx) > 2) DRAG.moved = true;
    DRAG.pn.style.width = w + 'px'; PW[DRAG.k] = w;
  }, true);
  function end() {
    if (!DRAG) return;
    var moved = DRAG.moved;
    DRAG.h.classList.remove('on'); DRAG = null; document.body.classList.remove('resizing');
    if (moved) { LAST = null; save(); draw(); } /* 幅を変えたときだけ、タイムラインなどを新しい幅で描き直す */
  }
  document.addEventListener('pointerup', end, true);
  document.addEventListener('pointercancel', end, true);
}
