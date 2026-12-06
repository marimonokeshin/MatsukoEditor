// @ts-nocheck
/* ================================================================
   多言語対応（i18n）の画面の側：選んだ言語が日本語でなければ、画面に出た文字を辞書で訳す。
   - 辞書は src/locales/<言語>.json（日本語の文字 → 訳）。訳の仕組みは core/i18n.ts
   - 画面のコードは日本語のまま書く。描いたあとの文字（テキスト・title・aria-label・placeholder）を、
     MutationObserver で見つけて訳す（draw・トースト・右クリックメニュー・ダイアログのどれでも同じ）
   - 入力欄の値・文字を書ける場所・data-noi18n のついた要素の中（クリップの名前・台本など、使う人が書いたもの）は訳さない
   - 言語を変えたら、ページを読み込み直す（訳した文字を日本語に戻す仕組みは持たない）
   - 訳す文字の一覧は scripts/i18n-extract.mjs で作る（docs/i18n.md）
   ================================================================ */
import { hasJa, makeTranslator } from '../core/i18n';
import en from '../locales/en.json';

/** 選べる言語：[値, 名前, 辞書] */
export var LANGS = [['ja', '日本語', null], ['en', 'English', en]];
export var I18N = { lang: 'ja', t: null };

var ATTRS = ['title', 'aria-label', 'placeholder'];
var BUSY = false;

function skip(el) {
  for (var e = el; e && e.nodeType === 1; e = e.parentNode) {
    var n = e.nodeName;
    if (n === 'SCRIPT' || n === 'STYLE' || n === 'TEXTAREA' || e.isContentEditable || e.hasAttribute('data-noi18n')) return true;
  }
  return false;
}
function doText(n) {
  var v = n.nodeValue; if (!v || !hasJa(v) || skip(n.parentNode)) return;
  var w = I18N.t(v); if (w !== v) n.nodeValue = w;
}
function doEl(el) {
  if (skip(el)) return;
  for (var i = 0; i < ATTRS.length; i++) {
    var v = el.getAttribute(ATTRS[i]); if (!v || !hasJa(v)) continue;
    var w = I18N.t(v); if (w !== v) el.setAttribute(ATTRS[i], w);
  }
  /* select の中の option（ui/spectrum.ts の見た目も、option の文字から作る） */
  if (el.nodeName === 'OPTION' || el.nodeName === 'OPTGROUP') { var l = el.getAttribute('label'); if (l && hasJa(l)) el.setAttribute('label', I18N.t(l)); }
}
/** 要素の中を全部訳す */
export function translateTree(root) {
  if (!I18N.t || !root) return;
  BUSY = true;
  try {
    if (root.nodeType === 3) { doText(root); return; }
    if (root.nodeType !== 1 && root.nodeType !== 9) return;
    if (root.nodeType === 1) doEl(root);
    var tw = document.createTreeWalker(root, 5 /* 要素とテキスト */), n;
    while ((n = tw.nextNode())) { if (n.nodeType === 3) doText(n); else doEl(n); }
  } finally { BUSY = false; }
}
/** 文字を訳す（画面のコードから、canvas に描く文字などに使う） */
export function t(s) { return I18N.t ? I18N.t(s) : s; }

/** 言語を決めて、訳し始める（main.ts が最初に呼ぶ） */
export function init() {
  var lang = 'ja';
  try { lang = JSON.parse(localStorage.getItem('matsuko.pref') || '{}').lang || 'ja'; } catch (e) {}
  var L = LANGS.filter(function (x) { return x[0] === lang; })[0];
  I18N.lang = L ? lang : 'ja';
  document.documentElement.lang = I18N.lang;
  if (!L || !L[2]) return;
  I18N.t = makeTranslator(L[2]);
  translateTree(document.body);
  new MutationObserver(function (ms) {
    if (BUSY) return;
    ms.forEach(function (m) {
      if (m.type === 'childList') [].forEach.call(m.addedNodes, translateTree);
      else if (m.type === 'characterData') translateTree(m.target);
      else if (m.type === 'attributes') translateTree(m.target.nodeType === 1 && m.target);
    });
  }).observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATTRS });
}
