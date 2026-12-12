// @ts-nocheck
/* 台本の連携：サーバーの Scenario Writer のプロジェクト（チームのプロジェクト）から台本を取り込む（docs/suite-plan.md の S7）
   - ブラウザ版：Yahibo Studio のサイト（/editor/）で、同じログイン（localStorage の ysw.team）を使う
   - デスクトップ版：Portal でログインしたアカウント（localStorage の yahibo.acct）で、サイトの API を使う
   - 読むだけ。サーバーの中身は変えない（GET /api/projects と GET /api/p/<id>/sync だけ）
   - 紐づけたプロジェクトは、プロジェクトの設定の script.team（id）と script.teamName に持つ
   - 監視：台本のページを開いているあいだ、1 分ごとに変わったか調べて、変わっていれば「取り込む」を目立たせる */
import { S } from './state';
import { P } from './project';
import { HOST } from './desktop';
import { toast } from './menus';
import { draw } from './render';
import { btn, h, A } from './util';
import { importText, scriptSettings, setScriptSetting } from './scriptLink';

const SITE = 'https://yahibostudio.pages.dev';
const SECS = ['plan', 'scenes', 'rows', 'cards', 'memos', 'cast', 'link'];

function who() {
  var t = null;
  try { t = JSON.parse(localStorage.getItem(HOST ? 'yahibo.acct' : 'ysw.team') || 'null'); } catch (e) { }
  return t && t.pid && t.tok ? t : null;
}
function base() {
  if (HOST) return SITE;
  /* サイトの /editor/ のときだけ（HTML のファイルを直接開いたときなどは使えない） */
  return /^https?:$/.test(location.protocol) && /\/editor\//.test(location.pathname) ? location.origin : '';
}
/** チームのプロジェクトから取り込めるか */
export function teamOk() { return !!(base() && who()); }

function api(path) {
  var t = who();
  if (!t) return Promise.reject(new Error('ログインしていません'));
  return fetch(base() + '/api/' + path, { headers: { 'x-pid': t.pid, 'x-tok': t.tok }, cache: 'no-store' }).then(function (r) {
    return r.json().catch(function () { return {}; }).then(function (j) { if (!r.ok) throw new Error(j.error || ('HTTP ' + r.status)); return j; });
  });
}

/* ---------- プロジェクトを選ぶ ---------- */
function dlg(body, btns) {
  var d = document.getElementById('dlg');
  d.innerHTML = '<div class="dlg" role="dialog" aria-modal="true" aria-labelledby="dlgT" style="width:520px"><h2 id="dlgT">チームのプロジェクトから取り込む</h2>' + body +
    '<div class="row" style="gap:8px;justify-content:flex-end;flex-wrap:wrap">' + btns + '</div></div>';
  d.hidden = false; var b = d.querySelector('.pri'); if (b) b.focus();
}
var LIST = [];
export function teamPick() {
  if (!teamOk()) return toast(HOST ? 'Yahibo Studio Portal でログインしてください' : 'Yahibo Studio にログインしてください');
  dlg('<p class="mu">読み込んでいます…</p>', btn('閉じる', 'dlgNo', '', 'sec'));
  api('projects').then(function (j) {
    LIST = (j.projects || []).filter(function (p) { return p && p.id; });
    var cur = scriptSettings().team;
    dlg(LIST.length ? '<div class="odl">' + LIST.map(function (p, i) {
      return '<div class="odr"><div class="odn"><b title="' + h(p.name || p.id) + '">' + h(p.name || '無題のプロジェクト') + '</b><span class="mu">' + h((p.roles || []).join('・')) + (p.id === cur ? '・紐づけ中' : '') + '</span></div>' +
        btn('取り込む', 'teamGet', String(i), p.id === cur ? 'pri' : 'sec') + '</div>';
    }).join('') + '</div>' : '<p class="mu">チームのプロジェクトがありません</p>', btn('閉じる', 'dlgNo', '', LIST.length ? 'sec' : 'pri'));
  }).catch(function (e) { dlg('<p class="t-er">' + h(e.message) + '</p>', btn('閉じる', 'dlgNo', '', 'pri')); });
}
export function teamGet(i) {
  var p = LIST[+i]; if (!p) return;
  document.getElementById('dlg').hidden = true;
  setScriptSetting('team', p.id);
  setScriptSetting('teamName', p.name || '');
  /* ファイルの紐づけ（デスクトップ版）は、チームのプロジェクトに切り替える */
  setScriptSetting('path'); setScriptSetting('name', p.name || '');
  teamImport();
}

/* ---------- 読む ---------- */
var VER = {};
function fetchSnap(id) {
  return api('p/' + encodeURIComponent(id) + '/sync?since=0').then(function (j) {
    if (!j.member && !j.guest) throw new Error('このプロジェクトのメンバーではありません');
    var o = { app: 'Yahibo Scenario Writer', v: 1 };
    (j.docs || []).forEach(function (d) {
      var m = /^sections\/([a-z]+)$/.exec(d.path || '');
      if (!m || SECS.indexOf(m[1]) < 0 || !d.data || typeof d.data.j !== 'string') return;
      try { o[m[1]] = JSON.parse(d.data.j); } catch (e) { }
    });
    if (!Array.isArray(o.rows) || !Array.isArray(o.scenes)) throw new Error('台本がまだありません');
    VER[id] = j.ver || 0;
    return o;
  });
}
/** 紐づけてあるチームのプロジェクトから、台本を読み直す */
export function teamImport() {
  var st = scriptSettings();
  if (!st.team) return teamPick();
  if (!teamOk()) return toast(HOST ? 'Yahibo Studio Portal でログインしてください' : 'Yahibo Studio にログインしてください');
  toast('チームのプロジェクトを読み込んでいます…');
  fetchSnap(st.team).then(function (o) {
    S.scrNotice = false;
    importText(JSON.stringify(o), st.teamName || 'チームのプロジェクト');
  }).catch(function (e) { toast('読み込めませんでした：' + e.message); });
}
export function teamOff() { setScriptSetting('team'); setScriptSetting('teamName'); draw(); }

/* ---------- 監視：1 分ごとに、台本の部分が変わったか調べる ---------- */
var timer = null;
function check() {
  var st = scriptSettings();
  if (!st.team || !teamOk() || document.hidden || S.page !== 'script' || S.scrNotice || !(st.team in VER)) return;
  api('p/' + encodeURIComponent(st.team) + '/sync?since=' + VER[st.team]).then(function (j) {
    var ch = (j.docs || []).some(function (d) { return /^sections\/(plan|scenes|rows|cards)$/.test(d.path || ''); });
    VER[st.team] = Math.max(VER[st.team], j.ver || 0);
    if (ch && !S.scrNotice) { S.scrNotice = true; toast('チームのプロジェクトの台本が更新されました'); draw(); }
  }).catch(function () { });
}
export function teamWatch() { if (!timer) timer = setInterval(check, 60000); }
export function teamBadge() {
  var st = scriptSettings();
  return st.team ? '<span class="chip c-mu" title="チームのプロジェクト">' + h(st.teamName || st.team) + '</span><button class="x" aria-label="チームのプロジェクトの紐づけを解除" title="チームのプロジェクトの紐づけを解除"' + A('teamOff') + '>×</button>' : '';
}
