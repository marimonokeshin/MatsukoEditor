// @ts-nocheck
/* ================================================================
   右クリックメニュー（すべてのページ）。タイムライン・ビン・トラックの見出しは drag.ts が受け持ち、
   それ以外（素材・シーン・仮編集・エフェクト・キーフレーム・録音・テイク・台本の行・書き出しキュー・プレビュー・文字の欄・ページの空いた所）をここで出す。
   ブラウザや WebView の標準のメニュー（再読み込みなど）は出さない
   ================================================================ */
import { ACT } from './actions';
import { S } from './state';
import { C, M, P } from './project';
import { E } from './engine';
import { HOST } from './desktop';
import { closeMenu, openCx, toast } from './menus';
import { draw, go } from './render';
import { changed, mark } from './store';
import { fxClip } from './pages/fx';
import { moveBefore, moveLast } from './deco';
import { links, linksOfRow } from './scriptLink';
import { RC } from './recorder';
import { canPreview, openPlayer } from './mediaPlayer';
import { splittable } from './titleSplit';

var TXT = null;
var UNDO = [['元に戻す', 'undo'], ['やり直し', 'redo']];
function playItem() { return [E.playing ? '停止' : '再生', 'play']; }
function canUse(m) { return !!m && ((m.url && !m.loading) || (m.sample && m.k !== '音声' && m.k !== 'テイク')); }

/** 素材（メディアページの一覧・編集ページの素材） */
function mediaItems(id) {
  var m = M(id); if (!m) return null;
  var o = (m.k === '映像' || m.k === '音声' || m.k === 'テイク' ? [['再生', 'mPlay@' + id, 'Space', '', !canPreview(m)], '-'] : []).concat([['タイムラインに追加', 'addtl@' + id, '', '', !canUse(m)]]);
  if (m.k === '映像' || m.k === '音声') o.push(['カットページのソースで開く', 'cxSrc@' + id]);
  if (S.page !== 'media') o.push(['メディアページで見る', 'cxMedia@' + id]);
  if (HOST && m.missing) o.push(['リンクし直す…', 'relink@' + id]);
  o.push('-', ['削除', 'mdel@' + id]);
  return o;
}

/** 文字の欄：切り取り・コピー・貼り付け・すべて選択 */
function textItems(el) {
  TXT = el;
  var ro = el.readOnly || el.disabled, has = el.selectionStart !== el.selectionEnd && el.selectionStart != null || (el.isContentEditable && String(getSelection()));
  return [['切り取り', 'cxTxt@cut', 'Ctrl+X', '', ro || !has], ['コピー', 'cxTxt@copy', 'Ctrl+C', '', !has], ['貼り付け', 'cxTxt@paste', 'Ctrl+V', '', ro], '-', ['すべて選択', 'cxTxt@all', 'Ctrl+A']];
}

/** エフェクトコントロールの欄 */
function fxSecItems(sec) {
  var key = sec.dataset.fxu, x = sec.querySelector('.fxx'), o = [];
  if (sec.hasAttribute('data-fxdrag')) {
    var L = fxList(), i = L.indexOf(key);
    o.push(['一番上へ', 'cxFxMv@' + key + '|top', '', '', i <= 0], ['1 つ上へ', 'cxFxMv@' + key + '|up', '', '', i <= 0], ['1 つ下へ', 'cxFxMv@' + key + '|down', '', '', i < 0 || i >= L.length - 1], ['一番下へ', 'cxFxMv@' + key + '|bottom', '', '', i < 0 || i >= L.length - 1]);
  }
  if (x) { if (o.length) o.push('-'); o.push(['エフェクトを削除', 'fxOff@' + x.dataset.v]); }
  return o.length ? o : null;
}
function fxList() { return [].map.call(document.querySelectorAll('[data-fxu][data-fxdrag]'), function (s) { return s.dataset.fxu; }); }

/** キーフレームの列 */
export function kfItems() {
  var c = fxClip(), dis = !c;
  return [['キーフレームを追加／削除', 'kfToggle', '', '', dis], ['前のキーフレームへ', 'kfPrev', '', '', dis], ['次のキーフレームへ', 'kfNext', '', '', dis], '-',
    ['リニア', 'kfEase@linear', '', '', dis], ['ベジェ', 'kfEase@ease', '', '', dis], ['停止', 'kfEase@hold', '', '', dis], ['イン', 'kfEase@in', '', '', dis], ['アウト', 'kfEase@out', '', '', dis], '-',
    ['選んだキーフレームをコピー', 'copy', 'Ctrl+C', '', !(S.kfSel || []).length], ['選んだキーフレームを切り取り', 'cut2', 'Ctrl+X', '', !(S.kfSel || []).length], ['キーフレームを貼り付け', 'paste', 'Ctrl+V', '', dis || !S.kfClip], '-',
    ['このプロパティのキーフレームをすべて削除', 'kfClear', '', '', dis]];
}

/** プレビュー */
function monitorItems() {
  if (S.page === 'cut') return [playItem(), '-', ['イン点を設定', 'setIn'], ['アウト点を設定', 'setOut'], '-', ['インサート', 'cutIns'], ['上書き', 'cutOvr']];
  var st = C(S.sel[0]), tpl = st && st.type === 'title' && st.st !== 'credit' && (S.page === 'edit' || S.page === 'fx') ? ['-', ['テンプレートを作成', 'tplNew@' + st.id]].concat(splittable(st) && !st.link ? [['文字ごとに分ける', 'tSplit@' + st.id]] : []) : [];
  var fo = ['-', ['現在のフレームを画像で書き出す…', 'frameOut']];
  if (S.page === 'fx') return [playItem(), '-', ['イン点を設定', 'pin'], ['アウト点を設定', 'pout'], ['イン・アウトを消去', 'pclear', '', '', P.pin == null && P.pout == null], '-', ['テロップを追加', 'addTitle'], ['図形を追加', 'shapeAdd@rect'], '-'].concat(kfItems().slice(0, 3), tpl, fo);
  if (S.page === 'edit') return [playItem(), '-', ['イン点を設定', 'pin'], ['アウト点を設定', 'pout'], ['イン・アウトを消去', 'pclear', '', '', P.pin == null && P.pout == null], '-', ['テロップを追加', 'addTitle'], ['図形を追加', 'shapeAdd@rect']].concat(tpl, fo);
  return [playItem()];
}

/** ページの空いた所 */
function pageItems(pg) {
  var p = pg || S.page;
  if (p === 'media') return [['ファイルを読み込む…', 'imp'], ['ビンを追加', 'binAdd'], '-'].concat(UNDO);
  if (p === 'cut') return monitorItems().concat(['-'], UNDO);
  if (p === 'edit') return UNDO.concat(['-', ['貼り付け', 'paste', '', '', !S.clipboard], ['すべて選択', 'selAll'], '-', ['テロップを追加', 'addTitle'], ['図形を追加', 'shapeAdd@rect'], '-', ['映像トラックを追加', 'addV'], ['音声トラックを追加', 'addA']]);
  if (p === 'fx') return UNDO.concat(['-'], kfItems().slice(0, 3));
  if (p === 'audio') return [[RC.on || RC.count ? '録音を止める' : '録音を始める', 'recGo'], '-'].concat(UNDO);
  if (p === 'script') return [['台本を読み込む…', 'scrPick'], '-'].concat(UNDO);
  if (p === 'export') return [['キューに追加', 'qadd'], ['書き出し', 'xrun'], '-'].concat(UNDO);
  return UNDO;
}

/** 右クリックされた所に合うメニュー（なければ null） */
function itemsFor(t) {
  var q = function (s) { return t.closest(s); }, el;
  /* 文字の欄 */
  el = q('input,textarea,[contenteditable="true"]');
  if (el && (el.tagName === 'TEXTAREA' || el.isContentEditable || /^(text|search|url|email|number|tel|password|)$/.test(el.type || ''))) return textItems(el);
  /* 開いているメニュー・ダイアログの中は出さない */
  if (q('.dd,#cx,.dlg,.cpkpop')) return [];
  /* 素材 */
  el = q('[data-a="mrow"],[data-am],[data-a="addtl"]');
  if (el) { var mid = el.dataset.am || el.dataset.v; if (S.page === 'media' && S.media !== mid) { S.media = mid; draw(); } return mediaItems(mid); }
  /* カットページ：ソース・シーン・仮編集 */
  el = q('[data-a="csrc"]');
  if (el) { var sm = M(el.dataset.v); return [['ソースで開く', 'csrc@' + el.dataset.v], ['タイムラインに追加', 'addtl@' + el.dataset.v, '', '', !canUse(sm)], '-', ['選んでいるシーンに割り当てる', 'cxAssign@' + el.dataset.v, '', '', !S.scene]]; }
  el = q('[data-a="scene"]');
  if (el) { if (S.scene !== el.dataset.v) ACT.scene(el.dataset.v); return [['選んでいるソースを割り当てる', 'sceneAssign', '', '', !S.src], ['割り当てを解除', 'sceneUnassign']]; }
  el = q('[data-rc]');
  if (el) { if (S.sel.indexOf(el.dataset.rc) < 0) ACT.rsel(el.dataset.rc); return [['複製', 'dup', 'Ctrl+D'], ['コピー', 'copy', 'Ctrl+C'], '-', ['削除', 'delSel', 'Delete'], ['削除して詰める', 'rdel', 'Shift+Delete'], '-', ['編集ページで見る', 'go:edit']]; }
  /* 編集ページ：テロップ・図形・ツール */
  el = q('[data-a="tLook"]');
  if (el) return [['選んでいるテロップに適用', 'tLook@' + el.dataset.v, '', '', !S.sel.some(function (id) { var c = C(id); return c && c.type === 'title'; })], ['この形でテロップを追加', 'cxTitle@' + el.dataset.v]];
  el = q('[data-a="tMine"]');
  if (el) return [['使う', 'tMine@' + el.dataset.v], '-', ['名前を変更…', 'tplRen@' + el.dataset.v], ['削除', 'tplDel@' + el.dataset.v]];
  el = q('[data-a="shapeAdd"]');
  if (el) return [['再生ヘッドの位置に追加', 'shapeAdd@' + el.dataset.v]];
  /* エフェクト */
  el = q('[data-a="fxApply"]');
  if (el) return [['選んでいるクリップに適用', 'fxApply@' + el.dataset.v, '', '', !fxClip()]];
  el = q('[data-fxu]');
  if (el) { var fs = fxSecItems(el); if (fs) return fs; }
  if (q('[data-kfarea]')) { var ka = q('[data-kfarea]'); if (ka.dataset.kfarea && S.kfProp !== ka.dataset.kfarea) { S.kfProp = ka.dataset.kfarea; draw(); } return kfItems(); }
  /* 録音・テイク */
  el = q('[data-a="recRow"]');
  if (el) return [['この行を録音する', 'recRow@' + el.dataset.v], [RC.on || RC.count ? '録音を止める' : '録音を始める', 'recGo']];
  el = q('[data-a="takeSel"]');
  if (el) { var tk = el.dataset.v; if (S.takeSel !== tk) ACT.takeSel(tk); return [['試聴', 'takePlay@' + tk], ['採用', 'takeAdopt@' + tk], ['タイムラインに配置', 'takePlace@' + tk], '-', ['削除', 'takeDel@' + tk]]; }
  /* 台本の行 */
  el = q('[data-srow]');
  if (el) { var rid = el.dataset.srow; return [['この行のクリップへ', 'scrRow@' + rid, '', '', !linksOfRow(rid).length], ['選んでいるクリップと紐づける', 'scrLink@' + rid, '', '', !S.sel.length], '-', ['紐づけをすべて解除', 'cxUnlinkRow@' + rid, '', '', !linksOfRow(rid).length]]; }
  /* 書き出しキュー */
  el = q('[data-qrow]');
  if (el) {
    var j = S.queue.filter(function (x) { return x.id === el.dataset.qrow; })[0]; if (!j) return null;
    if (j.st === 'done') return [['再生', 'xview@' + j.id]].concat(HOST ? [] : [['保存', 'xsave@' + j.id]], ['-', ['一覧から消す', 'xdel@' + j.id]]);
    if (j.st === 'wait') return [['取り消し', 'xdel@' + j.id]];
    if (j.st === 'err') return [['一覧から消す', 'xdel@' + j.id]];
    return (HOST ? [] : [[j.st === 'pause' ? '再開' : '一時停止', 'xpause@' + j.id]]).concat([['中止', 'xcancel@' + j.id]]);
  }
  /* プレビュー */
  if (q('canvas[data-prog],canvas[data-progtop],canvas[data-trov],[data-srcbox],[data-scrub],video,.mon')) return monitorItems();
  /* エフェクトページのタイムラインは、編集ページと同じ */
  if (S.page === 'fx' && q('[data-tlwrap],.tlbar,.tlfoot')) return pageItems('edit');
  return pageItems();
}

export function init() {
  addEventListener('contextmenu', function (e) {
    if (e.defaultPrevented) return;
    e.preventDefault(); closeMenu();
    var t = e.target.nodeType === 1 ? e.target : e.target.parentElement; if (!t || !t.closest) return;
    var L = itemsFor(t); if (L && L.length) openCx(e.clientX, e.clientY, L);
  });
  /* メニューの外を押したら閉じる（タイムラインなど、押した所の処理が click を止めても閉じるように、押した瞬間に見る） */
  addEventListener('pointerdown', function (e) {
    var cx = document.getElementById('cx'), dd = document.getElementById('dd'); if (cx.hidden && dd.hidden) return;
    var t = e.target; if (t && t.closest && t.closest('#cx,.dd,[data-menu]')) return;
    closeMenu();
  }, true);
  addEventListener('blur', function () { closeMenu(); });
  addEventListener('wheel', function (e) { if (!(e.target.closest && e.target.closest('#cx,.dd'))) { var c = document.getElementById('cx'); if (!c.hidden) closeMenu(); } }, { capture: true, passive: true });
  Object.assign(ACT, {
    mPlay: function (v) { openPlayer(v, false); },
    mKey: function (v) { openPlayer(v, true); },
    cxSrc: function (v) { go('cut'); ACT.csrc(v); },
    cxMedia: function (v) { S.media = v; go('media'); },
    cxAssign: function (v) { ACT.csrc(v); ACT.sceneAssign(); },
    cxTitle: function (v) { ACT.addTitle(); ACT.tLook(v); },
    cxUnlinkRow: function (v) { mark(); P.links = links().filter(function (l) { return l.rowId !== v; }); changed(); },
    cxFxMv: function (v) {
      var a = v.split('|'), key = a[0], c = fxClip(), L = fxList(), i = L.indexOf(key); if (!c || i < 0) return;
      mark();
      if (a[1] === 'top') moveBefore(c, key, L[0]);
      else if (a[1] === 'up') moveBefore(c, key, L[i - 1]);
      else if (a[1] === 'down') { if (L[i + 2]) moveBefore(c, key, L[i + 2]); else moveLast(c, key); }
      else moveLast(c, key);
      changed();
    },
    cxTxt: function (v) {
      var el = TXT; if (!el) return; el.focus();
      if (v === 'all') { if (el.select) el.select(); else document.execCommand('selectAll'); return; }
      if (v === 'paste') {
        var put = function (s) { el.focus(); if (!document.execCommand('insertText', false, s)) { var a = el.selectionStart, b = el.selectionEnd; el.value = el.value.slice(0, a) + s + el.value.slice(b); el.selectionStart = el.selectionEnd = a + s.length; el.dispatchEvent(new Event('input', { bubbles: true })); } };
        if (navigator.clipboard && navigator.clipboard.readText) navigator.clipboard.readText().then(put).catch(function () { toast('貼り付けは Ctrl+V を使ってください'); });
        else toast('貼り付けは Ctrl+V を使ってください');
        return;
      }
      var s = el.value != null ? el.value.slice(el.selectionStart, el.selectionEnd) : String(getSelection());
      var done = function () { if (v === 'cut') document.execCommand('delete'); };
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(s).then(done).catch(function () { document.execCommand(v); });
      else document.execCommand(v);
    },
  });
}
