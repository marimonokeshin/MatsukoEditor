// @ts-nocheck
/* ================================================================
   色を選ぶメニュー（Adobe Spectrum の ColorArea・ColorSlider・ColorField 風）：色見本のボタン（data-cpk）を押すと開く。
   - 色の範囲（横＝鮮やかさ、縦＝明るさ）と色相のスライダー。つまみを動かしている間は、拡大した色（ルーペ）を出す
   - 16 進数と R・G・B の欄、スポイト、よく使う色・最近使った色
   - スポイト：EyeDropper が使える環境（Chrome・Edge・Windows のデスクトップ版）は画面のどこからでも取る。
     使えない環境は、プレビューの上を押して取る
   動かしている間もプレビューに反映し、元に戻すの記録は開いてから最初に変えたときの 1 回だけ。閉じたら画面全体を描き直す
   ================================================================ */
import { hostById } from './deco';
import { redrawProg } from './engine';
import { changed, mark, saveP } from './store';
import { toast } from './menus';
import { HOST } from './desktop';

var PRESET = ['#ffffff', '#d9d9d9', '#8c8c8c', '#404040', '#000000', '#ff3b30', '#ff9500', '#ffcc00', '#34c759', '#00c7be', '#30b0ff', '#007aff', '#5856d6', '#af52de', '#ff2d55', '#a2845e'];
var POP = null;
var DROP = '<svg width="16" height="16" viewBox="0 0 18 18" aria-hidden="true" fill="currentColor"><path d="M15.7 2.3a2.5 2.5 0 0 0-3.5 0l-2 2-.9-.9a.8.8 0 0 0-1.1 1.1l.6.6-6.1 6.1a1.6 1.6 0 0 0-.4.8L2 14.6l-.7.7a.8.8 0 0 0 1.1 1.1l.7-.7 2.6-.3a1.6 1.6 0 0 0 .8-.4l6.1-6.1.6.6a.8.8 0 0 0 1.1-1.1l-.9-.9 2-2a2.5 2.5 0 0 0 .3-3.2zM5.4 13.7l-1.8.2.2-1.8 6-6 1.6 1.6z"/></svg>';

function hexToRgb(hex) { var m = /^#?([0-9a-f]{6})$/i.exec(hex || ''), v = m ? parseInt(m[1], 16) : 0xffffff; return [v >> 16 & 255, v >> 8 & 255, v & 255]; }
function rgbToHex(r, g, b) { return '#' + [r, g, b].map(function (x) { return ('0' + Math.max(0, Math.min(255, Math.round(x))).toString(16)).slice(-2); }).join(''); }
/** EyeDropper の値：#rrggbb のほか、rgb(r, g, b)・rgba(...) で返る環境もある */
function toHex(v) {
  v = String(v || '').trim();
  if (/^#[0-9a-f]{6}/i.test(v)) return v.slice(0, 7).toLowerCase();
  if (/^#[0-9a-f]{3}$/i.test(v)) return ('#' + v[1] + v[1] + v[2] + v[2] + v[3] + v[3]).toLowerCase();
  var m = /rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/i.exec(v);
  return m ? rgbToHex(+m[1], +m[2], +m[3]) : '#ffffff';
}
function hexToHsv(hex) {
  var c = hexToRgb(hex), r = c[0] / 255, g = c[1] / 255, b = c[2] / 255, mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn, hh = 0;
  if (d) hh = mx === r ? ((g - b) / d + 6) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [hh * 60, mx ? d / mx : 0, mx];
}
function hsvToHex(hh, s, v) {
  var f = function (n) { var k = (n + hh / 60) % 6; return v - v * s * Math.max(0, Math.min(k, 4 - k, 1)); };
  return rgbToHex(f(5) * 255, f(3) * 255, f(1) * 255);
}
function recent() { try { return JSON.parse(localStorage.getItem('matsuko.recentColors') || '[]'); } catch (e) { return []; } }
function remember(hex) { try { var L = recent().filter(function (x) { return x !== hex; }); L.unshift(hex); localStorage.setItem('matsuko.recentColors', JSON.stringify(L.slice(0, 8))); } catch (e) {} }

export function closePicker() {
  if (!POP) return;
  var p = POP; POP = null; stopPreviewPick(); p.el.remove();
  removeEventListener('pointerdown', p.out, true); removeEventListener('keydown', p.key, true);
  if (p.dirty) { remember(p.hex); changed(); }
}

/* ---------- スポイト（EyeDropper がないとき）：プレビューを押して、その場所の色を取る ---------- */
var PICK = null;
function stopPreviewPick() { if (!PICK) return; removeEventListener('pointerdown', PICK, true); PICK = null; document.body.classList.remove('cpkpicking'); redrawProg(); }
function previewPick(done) {
  stopPreviewPick(); document.body.classList.add('cpkpicking'); redrawProg();
  PICK = function (e) {
    var cv = e.target.closest && e.target.closest('canvas[data-prog],canvas[data-progtop],canvas[data-trov]');
    if (!cv) { if (!(e.target.closest && e.target.closest('.cpkpop'))) stopPreviewPick(); return; }
    e.preventDefault(); e.stopPropagation();
    var base = cv.hasAttribute('data-prog') ? cv : cv.parentElement.querySelector('canvas[data-prog]'), top = base.nextElementSibling && base.nextElementSibling.hasAttribute('data-progtop') ? base.nextElementSibling : null;
    var at = function (c) { var r = c.getBoundingClientRect(), x = Math.floor((e.clientX - r.left) / r.width * c.width), y = Math.floor((e.clientY - r.top) / r.height * c.height); if (x < 0 || y < 0 || x >= c.width || y >= c.height) return null; return c.getContext('2d').getImageData(x, y, 1, 1).data; };
    var b = at(base) || [0, 0, 0, 255], t = top && at(top), a = t ? t[3] / 255 : 0;
    var px = [b[0] * (1 - a) + (t ? t[0] : 0) * a, b[1] * (1 - a) + (t ? t[1] : 0) * a, b[2] * (1 - a) + (t ? t[2] : 0) * a];
    stopPreviewPick(); done(rgbToHex(px[0], px[1], px[2]));
  };
  addEventListener('pointerdown', PICK, true);
}

export function openPicker(btn) {
  closePicker();
  var host = hostById(btn.dataset.cid), key = btn.dataset.k || ''; if (!host && !btn._set) { report('色を付けるものが見つかりません（' + (btn.dataset.cid || '') + '）'); return; }
  /* 鍵に '.' があれば中の値（look.fill など）。ボタンに _get・_set があれば、それで読み書きする（文字の一部の色など） */
  var path = key.split('.'), get = btn._get || function () { var o = host; for (var i = 0; i < path.length; i++) { if (o == null) return null; o = o[path[i]]; } return o; };
  var set = btn._set || function (v) { var o = host; for (var i = 0; i < path.length - 1; i++) { if (o[path[i]] == null || typeof o[path[i]] !== 'object') o[path[i]] = {}; o = o[path[i]]; } o[path[path.length - 1]] = v; };
  var hex = String(get() || btn.dataset.v || '#ffffff').toLowerCase(), hsv = hexToHsv(hex);
  var el = document.createElement('div'); el.className = 'cpkpop'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', '色を選ぶ');
  var sw = function (c) { return '<button class="cpksw" style="--c:' + c + '" data-c="' + c + '" aria-label="' + c + '" title="' + c + '"></button>'; };
  el.innerHTML =
    '<div class="cpkarea" role="slider" aria-label="鮮やかさと明るさ" tabindex="0"><div class="cpkh cpkah"><i></i></div></div>' +
    '<div class="cpkslider" role="slider" aria-label="色相" tabindex="0"><div class="cpkh cpksh"><i></i></div></div>' +
    '<div class="cpkfields"><label class="cpkf cpkfhex"><span>16 進数</span><input class="cpkin" data-f="hex" maxlength="7" spellcheck="false"></label>' +
    '<label class="cpkf"><span>R</span><input class="cpkin" data-f="r" inputmode="numeric"></label><label class="cpkf"><span>G</span><input class="cpkin" data-f="g" inputmode="numeric"></label><label class="cpkf"><span>B</span><input class="cpkin" data-f="b" inputmode="numeric"></label>' +
    '<button class="cpkdrop" aria-label="スポイト" title="スポイト">' + DROP + '</button></div>' +
    '<div class="cpkcap">スウォッチ</div><div class="cpkgrid">' + PRESET.map(sw).join('') + '</div>' +
    (recent().length ? '<div class="cpkcap">最近使った色</div><div class="cpkgrid">' + recent().map(sw).join('') + '</div>' : '');
  document.body.appendChild(el);
  var r = btn.getBoundingClientRect(), w = el.offsetWidth, hgt = el.offsetHeight;
  el.style.left = Math.max(8, Math.min(innerWidth - w - 8, r.left)) + 'px';
  el.style.top = (r.bottom + hgt + 8 < innerHeight ? r.bottom + 6 : Math.max(8, r.top - hgt - 6)) + 'px';
  var area = el.querySelector('.cpkarea'), slider = el.querySelector('.cpkslider'), ah = el.querySelector('.cpkah'), sh = el.querySelector('.cpksh'), ins = el.querySelectorAll('.cpkin');
  var p = POP = { el: el, hex: hex, dirty: false };
  function paint() {
    area.style.setProperty('--hue', 'hsl(' + hsv[0] + ',100%,50%)');
    ah.style.left = hsv[1] * 100 + '%'; ah.style.top = (1 - hsv[2]) * 100 + '%'; ah.style.setProperty('--c', p.hex);
    sh.style.left = hsv[0] / 360 * 100 + '%'; sh.style.setProperty('--c', 'hsl(' + hsv[0] + ',100%,50%)');
    var rgb = hexToRgb(p.hex);
    ins.forEach(function (i) { if (document.activeElement === i) return; var f = i.dataset.f; i.value = f === 'hex' ? p.hex : rgb['rgb'.indexOf(f)]; });
  }
  function apply(h2, keepHsv) {
    h2 = h2.toLowerCase(); if (!keepHsv) hsv = hexToHsv(h2);
    if (h2 !== p.hex || !p.dirty) {
      if (!p.dirty) { mark(); p.dirty = true; }
      p.hex = h2; set(h2); btn.style.background = h2; btn.dataset.v = h2;
      redrawProg(); saveP();
    }
    paint();
  }
  function drag(target, handle, fn) {
    target.addEventListener('pointerdown', function (e) {
      if (e.button !== 0) return;
      e.preventDefault(); target.focus(); var rr = target.getBoundingClientRect(), id = e.pointerId; handle.classList.add('drag');
      /* つまみを押さえている間は、ウインドウの外やほかの部品の上に出ても、この部品が動きを受ける（タッチ・ペンでも途切れない） */
      try { target.setPointerCapture(id); } catch (x) {}
      var mv = function (ev) { if (ev.pointerId !== id) return; fn(Math.max(0, Math.min(1, (ev.clientX - rr.left) / rr.width)), Math.max(0, Math.min(1, (ev.clientY - rr.top) / rr.height))); };
      var up = function (ev) { if (ev.pointerId !== id) return; handle.classList.remove('drag'); target.removeEventListener('pointermove', mv); target.removeEventListener('pointerup', up); target.removeEventListener('pointercancel', up); target.removeEventListener('lostpointercapture', up); try { target.releasePointerCapture(id); } catch (x) {} };
      mv(e); target.addEventListener('pointermove', mv); target.addEventListener('pointerup', up); target.addEventListener('pointercancel', up); target.addEventListener('lostpointercapture', up);
    });
  }
  drag(area, ah, function (x, y) { hsv[1] = x; hsv[2] = 1 - y; apply(hsvToHex(hsv[0], hsv[1], hsv[2]), true); });
  drag(slider, sh, function (x) { hsv[0] = x * 359.9; apply(hsvToHex(hsv[0], hsv[1], hsv[2]), true); });
  /* 矢印キーでも動かせる（Spectrum の ColorArea・ColorSlider と同じ） */
  area.addEventListener('keydown', function (e) { var d = e.shiftKey ? 0.1 : 0.01, m = { ArrowLeft: [-d, 0], ArrowRight: [d, 0], ArrowUp: [0, d], ArrowDown: [0, -d] }[e.key]; if (!m) return; e.preventDefault(); hsv[1] = Math.max(0, Math.min(1, hsv[1] + m[0])); hsv[2] = Math.max(0, Math.min(1, hsv[2] + m[1])); apply(hsvToHex(hsv[0], hsv[1], hsv[2]), true); });
  slider.addEventListener('keydown', function (e) { var d = e.shiftKey ? 10 : 1, m = { ArrowLeft: -d, ArrowRight: d, ArrowDown: -d, ArrowUp: d }[e.key]; if (m == null) return; e.preventDefault(); hsv[0] = (hsv[0] + m + 360) % 360; apply(hsvToHex(hsv[0], hsv[1], hsv[2]), true); });
  el.addEventListener('click', function (e) {
    var b = e.target.closest('.cpksw'); if (b) return apply(b.dataset.c);
    if (e.target.closest('.cpkdrop')) {
      var fallback = function () { toast('プレビュー上をクリックすると、その色を取得します'); previewPick(function (c) { if (POP === p) apply(c); }); };
      /* EyeDropper が使えない・断られたとき（埋め込みの画面や WebView で許されていないなど）は、プレビューから取る。Esc で取りやめたときは何もしない */
      /* デスクトップ版（WebView）では EyeDropper があっても開かない・返ってこないことがあるので、いつもプレビューから取る */
      var ed = null; try { ed = window.EyeDropper && !HOST ? new EyeDropper() : null; } catch (x) { ed = null; }
      if (!ed) return fallback();
      var pr; try { pr = ed.open(); } catch (x) { return fallback(); }
      pr.then(function (res) { if (POP === p && res && res.sRGBHex) apply(toHex(res.sRGBHex)); }).catch(function (err) { if (POP === p && !(err && err.name === 'AbortError')) fallback(); });
    }
  });
  ins.forEach(function (i) {
    i.addEventListener('input', function () {
      var f = i.dataset.f;
      if (f === 'hex') { var v = i.value.trim(); if (v[0] !== '#') v = '#' + v; if (/^#[0-9a-f]{6}$/i.test(v)) apply(v); return; }
      var rgb = hexToRgb(p.hex), n = parseInt(i.value, 10); if (isNaN(n)) return; rgb['rgb'.indexOf(f)] = Math.max(0, Math.min(255, n)); apply(rgbToHex(rgb[0], rgb[1], rgb[2]));
    });
    i.addEventListener('blur', paint);
  });
  p.out = function (e) { if (PICK) return; var ob = e.target.closest && e.target.closest('[data-cpk]'); if (!el.contains(e.target) && e.target !== btn && !(ob && keyOf(ob) === keyOf(btn))) closePicker(); };
  p.key = function (e) { if (e.key === 'Escape' || (e.key === 'Enter' && !e.target.closest('.cpkarea,.cpkslider'))) { e.preventDefault(); e.stopPropagation(); if (PICK) stopPreviewPick(); else closePicker(); } };
  addEventListener('pointerdown', p.out, true); addEventListener('keydown', p.key, true);
  paint();
}

function report(msg) {
  toast('カラーピッカーを開けませんでした：' + msg);
  try { if (HOST && HOST.log) HOST.log.write('error', 'color picker: ' + msg); } catch (x) {}
}

/* 開く前に呼ぶもの（canvasEdit.ts：文字の一部を選んでいるときは、その部分の色を読み書きする） */
var BEFORE = [];
export function beforeOpen(f) { BEFORE.push(f); }
function keyOf(b) { return (b.dataset.cid || '') + '|' + (b.dataset.k || ''); }
/* 色見本を押して離したら開く。押してから離すまでに画面が描き直されて、ボタンが新しくなっても開けるよう、
   ボタンそのものではなく「何の色か（data-cid と data-k）」で同じボタンかを見る。キーボードで押したときは click で開く */
var PRESS = null, HANDLED = 0;
function toggle(b) {
  if (POP && POP.btn && keyOf(POP.btn) === keyOf(b)) return closePicker();
  BEFORE.forEach(function (f) { try { f({ target: b }); } catch (x) {} });
  try { openPicker(b); } catch (err) { report(err && err.message ? err.message : String(err)); if (POP && POP.el && !POP.el.isConnected) POP = null; return; }
  if (POP) POP.btn = b;
}
export function init() {
  document.addEventListener('pointerdown', function (e) { var b = e.button === 0 && e.target.closest && e.target.closest('[data-cpk]'); PRESS = b ? keyOf(b) : null; }, true);
  addEventListener('pointerup', function (e) {
    var k = PRESS; PRESS = null; if (!k || e.button !== 0) return;
    var el = document.elementFromPoint(e.clientX, e.clientY), b = el && el.closest && el.closest('[data-cpk]');
    if (!b || keyOf(b) !== k) return;
    HANDLED = Date.now(); toggle(b);
  }, true);
  document.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('[data-cpk]'); if (!b) return;
    e.preventDefault(); if (e.detail && Date.now() - HANDLED < 800) return;
    toggle(b);
  });
}
