// @ts-nocheck
/* ================================================================
   スマホ（縦の画面）：ブラウザ版だけ
   - 画面を縮めずに等倍で出す（fit.ts）
   - どのページも「左のパネル・まん中・右のパネル」の 3 つ。1 つずつ切り替えて出す（上に切り替えの帯）
   - 上の帯：ホーム（ほかのページでは ‹ で編集へ戻る）・プロジェクト名・☰（ページとメニューバーの中身）・書き出し
   - 編集ページ：プレビュー → 再生 → タイムライン → 下の道具バー。素材とインスペクタは下から出るシート
   - ほかのページ：左・まん中・右のパネルを上のタブで 1 つずつ切り替える
   ================================================================ */
import { S } from './state';
import { h } from './util';
import { C } from './project';

/* ページごとのパネルの名前（左・まん中・右） */
var NAMES = {
  media: ['ビン', '素材', '詳細'],
  cut: ['素材', 'ソース', '情報'],
  edit: ['素材', 'タイムライン', 'インスペクタ'],
  fx: ['エフェクト', 'プレビュー', 'コントロール'],
  audio: ['トラック', 'タイムライン', 'ミキサー'],
  export: ['プリセット', 'プレビュー', '設定'],
};

export var PHONE = false;
/* 縦の画面で、幅が小さいとき（デスクトップ版は使わない） */
export function phoneNow(host) { return !host && innerWidth <= 600 && innerHeight > innerWidth; }
export function setPhone(v) { PHONE = v; document.documentElement.classList.toggle('phone', v); }

/* 今のページで出すパネル（0：左、1：まん中、2：右）。はじめはまん中 */
export function phonePane() { var o = S.phPane || {}; return o[S.page] != null ? o[S.page] : 1; }
export function setPhonePane(i) { S.phPane = Object.assign({}, S.phPane || {}, { [S.page]: +i }); }

/* draw のあと：パネルを 1 つだけ出し、切り替えの帯を付ける */
export function phoneLayout() {
  if (!PHONE) return;
  var pg = document.getElementById('page');
  pg.classList.remove('ph-edit');
  var ps = [].filter.call(pg.children, function (e) { return e.classList.contains('pn') || e.classList.contains('pc'); });
  if (S.page === 'edit' && ps.length) return editLayout(pg, ps);
  if (ps.length < 2) return;
  var names = NAMES[S.page] || [], cur = Math.min(phonePane(), ps.length - 1);
  /* 左のパネルがないページ（1 つ目がまん中）でも、名前は左・まん中・右の順で合わせる */
  var off = ps[0].classList.contains('pc') ? 1 : 0;
  ps.forEach(function (e, i) { e.classList.toggle('ph-off', i !== cur); });
  var bar = document.createElement('div');
  bar.id = 'phb'; bar.setAttribute('role', 'tablist'); bar.setAttribute('aria-label', 'パネル');
  bar.innerHTML = ps.map(function (e, i) {
    var nm = names[i + off] || ((e.querySelector('.ph .t') || {}).textContent) || 'パネル';
    return '<button role="tab" data-a="phPane" data-v="' + i + '" aria-selected="' + (i === cur) + '">' + h(nm) + '</button>';
  }).join('');
  pg.insertBefore(bar, pg.firstChild);
}

/* ---------- アイコン（スマホの帯と道具バー） ---------- */
var IC = {
  home: '<path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
  back: '<path d="M15 5l-7 7 7 7"/>',
  menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
  undo: '<path d="M9 14L4 9l5-5"/><path d="M4 9h10a6 6 0 0 1 0 12h-3"/>',
  redo: '<path d="M15 14l5-5-5-5"/><path d="M20 9H10a6 6 0 0 0 0 12h3"/>',
  media: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 15l5-5 5 5 3-3 5 5"/>',
  text: '<path d="M5 6V4h14v2M12 4v16M9 20h6"/>',
  shape: '<circle cx="8" cy="8" r="4"/><rect x="11" y="11" width="10" height="10" rx="1"/>',
  trans: '<rect x="2" y="6" width="9" height="12" rx="1"/><rect x="13" y="6" width="9" height="12" rx="1"/><path d="M9 12h6"/>',
  fx: '<path d="M12 3l2 5 5 2-5 2-2 5-2-5-5-2 5-2z"/><path d="M19 15l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8z"/>',
  audio: '<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>',
  cut: '<circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M20 4L8.1 15.9M14.5 14.5L20 20M8.1 8.1L12 12"/>',
  bin: '<path d="M3 6a1 1 0 0 1 1-1h5l2 2h9a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z"/>',
  doc: '<path d="M6 3h9l4 4v14H6z"/><path d="M9 11h7M9 15h7M9 7h4"/>',
  imp: '<path d="M12 4v12M7 11l5 5 5-5"/><path d="M4 16v4h16v-4"/>',
  split: '<path d="M12 3v18"/><path d="M8 7H4v10h4M16 7h4v10h-4"/>',
  trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>',
  dup: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3"/>',
  copy: '<rect x="9" y="9" width="11" height="11" rx="1.5"/><path d="M5 15V5a1 1 0 0 1 1-1h9"/>',
  paste: '<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4V2.5h6V4M9 10h6M9 14h6"/>',
  adj: '<path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
};
export function phIc(n, sz) { sz = sz || 20; return '<svg width="' + sz + '" height="' + sz + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (IC[n] || '') + '</svg>'; }
function ib(act, v, icon, name) { return '<button class="phi" data-a="' + act + '"' + (v != null ? ' data-v="' + v + '"' : '') + ' title="' + name + '" aria-label="' + name + '">' + phIc(icon) + '</button>'; }

/* ---------- 上の帯 ---------- */
/* o：{ portal, name, saved, title（ページの名前）, bare（プロジェクトのないページ） } */
export function phoneHead(o) {
  var edit = S.page === 'edit';
  var left = edit ? '<a class="phi" href="' + o.portal + '" title="Yahibo Studio Portal" aria-label="Yahibo Studio Portal">' + phIc('home') + '</a>'
    : ib('go', 'edit', 'back', '編集に戻る');
  var mid = edit ? '<button class="pjn" data-a="projRename" title="プロジェクト名を変更" aria-label="プロジェクト名を変更">' + h(o.name) + '</button>' + (o.bare ? '' : '<span class="t-ok" data-saved>● ' + h(o.saved) + '</span>')
    : '<span class="phti">' + h(o.title) + '</span>';
  return left + mid + ib('phMenu', null, 'menu', 'メニュー') + (S.page === 'export' ? '' : '<button class="phx" data-a="go" data-v="export">書き出し</button>');
}

/* ---------- 下の道具バー（編集ページ） ---------- */
function tool(act, v, icon, name, cls) { return '<button class="pht' + (cls ? ' ' + cls : '') + '" data-a="' + act + '"' + (v != null ? ' data-v="' + v + '"' : '') + ' aria-label="' + name + '">' + phIc(icon, 22) + '<span>' + name + '</span></button>'; }
function toolbar() {
  var sh = S.phSheet, et = S.etab || 'assets', sel = (S.sel || []).filter(function (id) { return !!C(id); }).length;
  if (sel) return '<button class="phbk" data-a="phDesel" title="選択を解除" aria-label="選択を解除">' + phIc('back') + '</button>' +
    tool('split', null, 'split', '分割') + tool('phSheet', 'r', 'adj', '調整', sh === 'r' ? 'on' : '') + tool('dup', null, 'dup', '複製') +
    tool('copy', null, 'copy', 'コピー') + tool('paste', null, 'paste', '貼り付け') + tool('go', 'fx', 'fx', 'エフェクト') + tool('delSel', null, 'trash', '削除', 'dn');
  var on = function (k) { return sh === 'l' && et === k ? 'on' : ''; };
  return tool('phTool', 'assets', 'media', '素材', on('assets')) + tool('phTool', 'text', 'text', 'テキスト', on('text')) + tool('phTool', 'shape', 'shape', '図形', on('shape')) +
    tool('phTool', 'trans', 'trans', 'トランジション', on('trans')) + tool('imp', null, 'imp', '読み込み') + tool('phSheet', 'r', 'adj', 'インスペクタ', sh === 'r' ? 'on' : '') +
    tool('paste', null, 'paste', '貼り付け') + tool('go', 'fx', 'fx', 'エフェクト') + tool('go', 'audio', 'audio', 'オーディオ') + tool('go', 'cut', 'cut', 'カット') +
    tool('go', 'media', 'bin', 'メディア') + tool('go', 'script', 'doc', '台本');
}

/* 編集ページ：まん中（プレビューとタイムライン）を出し、左（素材）と右（インスペクタ）はシートで出す */
function editLayout(pg, ps) {
  var l = ps.filter(function (e) { return e.classList.contains('l'); })[0], c = ps.filter(function (e) { return e.classList.contains('pc'); })[0],
    r = ps.filter(function (e) { return e.classList.contains('r'); })[0], sh = S.phSheet;
  if (sh !== 'l' && sh !== 'r') sh = null;
  pg.classList.add('ph-edit');
  [l, r].forEach(function (e) { if (e) e.classList.add('ph-off'); });
  var open = sh === 'l' ? l : sh === 'r' ? r : null;
  if (open) {
    open.classList.remove('ph-off'); open.classList.add('ph-sheet');
    var hd = document.createElement('div'); hd.className = 'phsh';
    hd.innerHTML = '<span class="grab" aria-hidden="true"></span><b>' + (sh === 'l' ? '素材' : '調整') + '</b>' + ib('phSheet', '', 'close', '閉じる');
    open.insertBefore(hd, open.firstChild);
    var dim = document.createElement('div'); dim.id = 'phdim'; dim.dataset.a = 'phSheet'; dim.dataset.v = '';
    pg.appendChild(dim);
  }
  /* 再生の列に「元に戻す・やり直し」を足す */
  var mid = c && c.querySelector('.tp .mid');
  if (mid) mid.insertAdjacentHTML('afterbegin', ib('undo', null, 'undo', '元に戻す') + ib('redo', null, 'redo', 'やり直し') + '<span class="vsep"></span>');
  var tb = document.createElement('div'); tb.id = 'phtb'; tb.setAttribute('role', 'toolbar'); tb.setAttribute('aria-label', '道具');
  tb.innerHTML = toolbar();
  pg.appendChild(tb);
}

/* ☰ を押したとき、メニューがもう開いていたか（押した時点でメニューは閉じるので、押す前に覚えておく） */
var WAS = false;
export function phMenuWas() { var w = WAS; WAS = false; return w; }
addEventListener('pointerdown', function (e) {
  var d = document.getElementById('dd');
  WAS = !!(e.target.closest && e.target.closest('[data-a="phMenu"]') && d && !d.hidden && d.classList.contains('phm'));
}, true);
