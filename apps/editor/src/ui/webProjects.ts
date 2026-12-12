// @ts-nocheck
/* ================================================================
   ブラウザ版：このブラウザに保存したプロジェクト（いくつでも）
   - 一覧は localStorage（core/webLib.ts）。中身はプロジェクトごとに別の IndexedDB のデータベース
   - 新規プロジェクト・プロジェクトを開く（一覧から／ファイルから）・削除
   - Yahibo Studio Portal の Web 版（同じサイトの /app/）も、この一覧を読んで並べる。?open=ID で開く
   ================================================================ */
import { parseLib, current, addEntry, select, removeEntry, touch, sorted } from '../core/webLib';
import { IDB, flushWeb } from './store';
import { C, M, P, setP, migrate, emptyProject } from './project';
import { S } from './state';
import { h, ic } from './util';
import { memReset, resetProject, toast, ask } from './menus';
import { draw, go } from './render';
import { clampProg, drawFrame, E } from './engine';
import { historyReset, historyTick } from './history';
import { nameDlg } from './myTemplates';

export var WEB_KEY = 'matsuko.web.projects';
export var LIB = null;
var lastThumb = 0;

function readLib() { var s = null; try { s = localStorage.getItem(WEB_KEY); } catch (e) {} LIB = parseLib(s); }
function writeLib() { try { localStorage.setItem(WEB_KEY, JSON.stringify(LIB)); } catch (e) {} }
function newId() { var c = 'abcdefghijkmnpqrstuvwxyz23456789', a = new Uint8Array(10), s = ''; crypto.getRandomValues(a); for (var i = 0; i < a.length; i++) s += c[a[i] % c.length]; return s; }

/* 開いているデータベースから、プロジェクトを読み込む */
export function loadWeb() {
  return IDB.get('kv', 'project').then(function (o) {
    if (!o || !o.media) { draw(); historyReset(); return; }
    return Promise.all(o.media.map(function (m) { if (!m.file) return null; return IDB.get('files', m.id).then(function (b) { if (b) m.url = URL.createObjectURL(b); }); })).then(function () {
      o.media = o.media.filter(function (m) { return !m.file || m.url; }); setP(migrate(o));
      var ids = {}; P.media.forEach(function (m) { ids[m.id] = 1; }); P.clips = P.clips.filter(function (c) { return !c.m || ids[c.m]; });
      if (!M(S.media)) S.media = P.media[0] ? P.media[0].id : null;
      if (!M(S.src)) S.src = (P.media.filter(function (m) { return m.k === '映像'; })[0] || {}).id || null;
      S.sel = S.sel.filter(function (id) { return !!C(id); }); S.pps = null; clampProg(); S.savedAt = null; draw(); historyReset(); historyTick('open');
    });
  });
}

/* 起動したとき：一覧を読み、開いているプロジェクト（?open=ID があればそれ）を開く */
export function webBoot() {
  readLib();
  try {
    var q = new URLSearchParams(location.search).get('open');
    if (q) { LIB = select(LIB, q); writeLib(); var u = new URL(location.href); u.searchParams.delete('open'); history.replaceState(null, '', u.pathname + u.search + u.hash); }
  } catch (e) {}
  /* ブラウザが容量の足りないときに勝手に消さないように頼む（断られても動く） */
  try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(function () {}); } catch (e) {}
  return IDB.open(current(LIB).db).then(function (ok) { if (ok) return loadWeb(); });
}

/* 保存したとき（store.ts の saveP）：一覧の名前・日時・サムネイルを新しくする */
export function webTouch() {
  if (!LIB) return;
  var th;
  if (Date.now() - lastThumb > 15000 && !E.playing) { th = grabThumb(); if (th) lastThumb = Date.now(); }
  LIB = touch(LIB, P.name || '', Date.now(), th); writeLib();
}
function grabThumb() {
  /* 映像・画像・テロップがなければ作らない（音だけなら黒い絵になるため） */
  if (!(P.clips || []).some(function (c) { var m = c.m && M(c.m); return c.type === 'title' || m && (m.k === '映像' || m.k === '画像'); })) return null;
  try {
    var W = 192, H = 108, cv = document.createElement('canvas'); cv.width = W; cv.height = H;
    drawFrame(cv.getContext('2d'), W, H, S.t.edit || 0, null);
    return cv.toDataURL('image/jpeg', 0.7);
  } catch (e) { return null; }
}

/* 別のプロジェクトに切り替える。fresh があれば、空のデータベースにその中身で始める */
function switchTo(nextLib, fresh) {
  return flushWeb().then(function () {
    memReset(); setP(emptyProject()); S.sel = []; S.t.edit = 0; S.t.cut = 0; S.bin = 'all'; S.pps = null; S.tlx = S.tly = 0;
    try { if (IDB.db) IDB.db.close(); } catch (e) {}
    IDB.db = null; LIB = nextLib; writeLib(); lastThumb = 0;
    return IDB.open(current(LIB).db);
  }).then(function (ok) {
    if (!ok) { toast('このブラウザに保存できません'); return; }
    S.savedAt = null;
    if (fresh) { resetProject(fresh); return; }
    return loadWeb();
  });
}

/* 新しいプロジェクトを作って開く（今のプロジェクトは一覧に残る） */
export function webCreate(name, np) {
  if (!LIB) readLib();
  np = np || emptyProject(); np.name = name;
  return switchTo(addEntry(LIB, newId(), name, Date.now()), np);
}
export function webNewDlg() { nameDlg('新規プロジェクト', '', '作成', function (name) { webCreate(name || '無題のプロジェクト').then(function () { go('media'); toast('プロジェクト「' + (name || '無題のプロジェクト') + '」を作成しました'); }); }, 80); }

export function webOpen(id) {
  if (!LIB) readLib();
  if (id === LIB.cur) { document.getElementById('dlg').hidden = true; return; }
  document.getElementById('dlg').hidden = true;
  switchTo(select(LIB, id)).then(function () { toast('「' + (P.name || '無題のプロジェクト') + '」を開きました'); });
}

export function webDelete(id) {
  if (!LIB) readLib();
  var e = LIB.list.filter(function (x) { return x.id === id; })[0]; if (!e || id === LIB.cur) return;
  ask('プロジェクトを削除', '「' + (e.name || '無題のプロジェクト') + '」と、このブラウザに保存した素材を削除します。', '削除', function () {
    LIB = removeEntry(LIB, id); writeLib();
    try { indexedDB.deleteDatabase(e.db); } catch (x) {}
    toast('「' + (e.name || '無題のプロジェクト') + '」を削除しました'); webOpenDlg();
  });
}

/** 今のプロジェクトの ID（チームで共有したプロジェクトを読み込み直すときに、前の写しを片付けるため：onedrive.ts） */
export function webCurId() { if (!LIB) readLib(); return LIB ? LIB.cur : ''; }
/** 確かめずに一覧と素材を削除する（読み込み直した前の写し。今のプロジェクトは削除しない） */
export function webDrop(id) {
  if (!LIB) readLib();
  var e = LIB.list.filter(function (x) { return x.id === id; })[0]; if (!e || id === LIB.cur) return;
  LIB = removeEntry(LIB, id); writeLib();
  try { indexedDB.deleteDatabase(e.db); } catch (x) {}
}

function when(t) {
  if (!t) return '—';
  var d = new Date(t), n = new Date(), p = function (x) { return ('0' + x).slice(-2); };
  return (d.toDateString() === n.toDateString() ? '今日 ' : (d.getMonth() + 1) + '月' + d.getDate() + '日 ') + p(d.getHours()) + ':' + p(d.getMinutes());
}

/* プロジェクトを開く：このブラウザに保存したもの（新しい順）と、ファイルから */
export function webOpenDlg() {
  if (!LIB) readLib();
  if (P.name !== undefined) LIB = touch(LIB, P.name || '', current(LIB).at || Date.now());
  var d = document.getElementById('dlg'), A = function (a, v) { return ' data-a="' + a + '"' + (v != null ? ' data-v="' + h(v) + '"' : ''); };
  /* 一度も保存していない空のもの（はじめから一覧にあるもの）は出さない */
  var rows = sorted(LIB).filter(function (e) { return e.at || e.id === LIB.cur; }).map(function (e) {
    var on = e.id === LIB.cur, nm = e.name || '無題のプロジェクト';
    return '<div class="wpl-r' + (on ? ' on' : '') + '"><button class="wpl-o"' + A('webOpen', e.id) + ' aria-label="' + h(nm) + ' を開く">' +
      '<span class="wpl-th"' + (e.thumb ? ' style="background-image:url(' + e.thumb + ')"' : '') + '></span>' +
      '<span class="wpl-t"><b>' + h(nm) + '</b><span class="mu">' + (on ? '開いています・' : '') + when(e.at) + '</span></span></button>' +
      (on ? '' : '<button class="ib"' + A('webDel', e.id) + ' aria-label="' + h(nm) + ' を削除" title="削除">' + ic('trash') + '</button>') + '</div>';
  }).join('');
  d.innerHTML = '<div class="dlg wpl" role="dialog" aria-modal="true" aria-labelledby="dlgT"><h2 id="dlgT">プロジェクトを開く</h2>' +
    '<div class="wpl-l">' + rows + '</div>' +
    '<div class="row" style="gap:8px;margin-top:14px"><button class="b sec"' + A('webFile') + '>ファイルから開く…</button><span class="grow"></span><button class="b sec"' + A('webNew') + '>新規プロジェクト…</button><button class="b pri"' + A('dlgNo') + '>閉じる</button></div></div>';
  d.hidden = false;
}

/* ファイル（.matsuko）を開くとき：新しいプロジェクトとして入れる（今のプロジェクトは一覧に残る） */
export function webFromFile(name, then) { return webCreate(name).then(then); }
