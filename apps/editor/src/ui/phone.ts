// @ts-nocheck
/* ================================================================
   スマホ（縦の画面）：ブラウザ版だけ
   - 画面を縮めずに等倍で出す（fit.ts）
   - どのページも「左のパネル・まん中・右のパネル」の 3 つ。1 つずつ切り替えて出す（上に切り替えの帯）
   - アプリ名の帯は 1 行（ホーム・プロジェクト名）、メニューバーはその下で横にスクロール
   ================================================================ */
import { S } from './state';
import { h } from './util';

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
  var ps = [].filter.call(pg.children, function (e) { return e.classList.contains('pn') || e.classList.contains('pc'); });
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
