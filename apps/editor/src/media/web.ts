// @ts-nocheck
// Yahibo Media Browser の Web 版（docs/media-browser-plan.md の MB1）。サイトの /media/ に置く。
// - 素材サイトの登録・編集・削除、おすすめからの追加、種類での絞り込み
// - 自分の一覧：ログインしているときはサーバー（/api/media/sites）、していないときはこのブラウザの中（localStorage の ymb.sites）
// - チームのプロジェクトの一覧：/api/p/<id>/ の media/sites/<サイトの ID>（書けるのは管理者・企画担当。サーバーでも確かめる）
// - ログインは、同じサイトの Portal と同じ（localStorage の ysw.team）
// デスクトップ版（MB3。media.html）：
// - サーバーはサイト（yahibostudio.pages.dev）の API。ログインはデスクトップ版の Portal と同じ（localStorage の yahibo.acct）
// - 素材サイトは、アプリの中のタブ（Rust の mediabrowser.rs が作る子のウェブ）で開く。ダウンロードは保存の場所に置いて記録する
// - 「規約を保存」：開いているページの文と画面の画像を取る。文はサーバーへ、画像はこの PC の保存の場所へ
import './media.css';
import { KINDS, RECOMMENDED, cleanSite, filterSites, hasSite, hostOf, kindLabel, mark, newSiteId, siteData } from '../core/mediaSites';
import { diffCount, diffLines, foldSame, sideBySide, splitLines } from '../core/mediaTerms';
import { kindOfName, dayLabel, dupKey, findDups, sameAs, expState, termsOld, parseTags } from '../core/library';
import { parseLib, mergeLib, setLibMeta, hasMeta, relOf, folderName } from '../core/cloudLib';
import { CL, NAMES, cloudCfg, cloudOn, cloudUser, cloudExpired, cloudLogin, cloudLogout, cloudList, cloudBlob, cloudLibSave, cloudUpload, cloudDelete, gdPick, gdUseRoot } from './cloud';
import { convertFileSrc } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';

const T = window.__TAURI_INTERNALS__;
const DESK = !!T;
const SITE = 'https://yahibostudio.pages.dev/';
const API = DESK ? SITE + 'api/' : new URL('../api/', location.href).href;
const PORTAL = new URL('../app/', location.href).href;
const LKEY = 'ymb.sites';
const call = (cmd, args) => T.invoke(cmd, args || {});
/** 検索エンジン（アドレスの欄に言葉を入れたとき・新しいタブの検索） */
const ENGINES = [
  { id: 'google', name: 'Google', url: 'https://www.google.com/search?q=' },
  { id: 'bing', name: 'Bing', url: 'https://www.bing.com/search?q=' },
  { id: 'yahoo', name: 'Yahoo! JAPAN', url: 'https://search.yahoo.co.jp/search?p=' },
  { id: 'duck', name: 'DuckDuckGo', url: 'https://duckduckgo.com/?q=' },
];
const EDIT_ROLES = ['管理者', '企画担当'];

const st = {
  view: DESK ? 'home' : 'mine', // home・mine・m:<分類>・dest:<保存先>・dl・terms・プロジェクトの ID
  msel: '', // 選んだ素材
  allow: {}, // チームの「使ってよい素材」：プロジェクトの ID → [{ id, name, size, site, siteName, by, at }]
  lib: [], // ほかの保存先にある素材（mb_library）
  kind: 'all',
  q: '',
  sel: '',
  dlg: '', // add・edit・rec・del・menu
  form: null,
  rec: {},
  mine: [],
  projects: [],
  team: {}, // プロジェクトの ID → サイトの一覧
  acct: null,
  loading: true,
  // 規約の写し（MB2）
  latest: {}, // 持ち主（me・プロジェクトの ID）→ サイトの ID → { at, n, id, hash }
  copies: {}, // 持ち主|サイト → 写しの一覧（新しい順）
  texts: {}, // 写しの ID → 文
  chg: {}, // 持ち主|サイト → 新しい規約の hash（規約が変わったとき）
  tab: 'home',
  tabsList: [], // 比べるタブ：{ id, scope, site, a, b }
  fold: true,
  saving: '',
  // デスクトップ版（MB3）
  dls: [], // ダウンロードの記録（新しい順）
  conf: { dir: '', def: '' },
  pane: true, // サイトのタブの右のパネル
  err: '',
  busy: false,
  // クラウド（Web 版）：od・gd → 素材の一覧（null は読み込んでいない）
  cloud: { od: null, gd: null },
  cbusy: {},
  cprev: {}, // 素材の key → プレビューの URL
  up: { pv: 'od', site: '' }, // アップロードの画面
};

function h(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]); }
function ls(k, v) { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch (e) { return null; } }
function me() { let t = null; try { t = JSON.parse(ls(DESK ? 'yahibo.acct' : 'ysw.team') || 'null'); } catch (e) { } return t && t.pid && t.tok ? t : null; }
function logged() { const t = me(); return !!(t && /^(ms|ya)_/.test(t.pid)); }
async function api(path, body) {
  const t = me();
  const o = { method: body ? 'POST' : 'GET', headers: t ? { 'x-pid': t.pid, 'x-tok': t.tok } : {}, cache: 'no-store' };
  if (body) { o.headers['content-type'] = 'application/json'; o.body = JSON.stringify(body); }
  const r = await fetch(API + path, o);
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || 'HTTP ' + r.status);
  return j;
}
function toast(m) {
  let t = document.getElementById('toast');
  if (!t) { t = document.createElement('div'); t.id = 'toast'; t.setAttribute('role', 'status'); document.body.appendChild(t); }
  t.textContent = m; t.className = 'on'; clearTimeout(toast.h); toast.h = setTimeout(() => { t.className = ''; }, 2600);
}

/* ---------- データ ---------- */
function localSites() { let L = []; try { L = JSON.parse(ls(LKEY) || '[]'); } catch (e) { } return (Array.isArray(L) ? L : []).map((s) => cleanSite(s, s && s.id)).filter((s) => s && s.id); }
async function loadMine() {
  if (!logged()) { st.mine = localSites(); return; }
  const j = await api('media/sites');
  st.mine = (j.sites || []).map((x) => cleanSite(x.data, x.id)).filter(Boolean);
}
async function loadProjects() {
  if (!logged()) { st.projects = []; return; }
  const j = await api('projects');
  st.projects = (j.projects || []).filter((p) => p && p.id);
}
async function loadTeam(id) {
  const j = await api('p/' + encodeURIComponent(id) + '/sync?since=0');
  st.team[id] = (j.docs || []).map((d) => { const m = /^media\/sites\/([A-Za-z0-9_-]+)$/.exec(d.path || ''); return m && d.data ? cleanSite(d.data, m[1]) : null; }).filter(Boolean);
  st.allow[id] = (j.docs || []).map((d) => { const m = /^media\/allow\/([A-Za-z0-9_-]+)$/.exec(d.path || ''); const x = m && d.data; return x && typeof x.name === 'string' ? { id: m[1], name: x.name.slice(0, 200), size: +x.size || 0, site: String(x.site || ''), siteName: String(x.siteName || ''), by: String(x.by || ''), at: +x.at || 0 } : null; }).filter(Boolean);
}
async function loadAcct() {
  if (!logged()) { st.acct = null; return; }
  try { const j = await api('account'); st.acct = j.account || null; } catch (e) { st.acct = null; }
}
/* ---------- 規約の写し ---------- */
const isProj = (v) => st.projects.some((p) => p.id === v);
const scopeOf = () => (isProj(st.view) ? st.view : 'me');
const tkey = (sc, site) => sc + '|' + site;
function loadJson(k) { try { const o = JSON.parse(ls(k) || '{}'); return o && typeof o === 'object' ? o : {}; } catch (e) { return {}; } }
st.chg = loadJson('ymb.chg');
function saveChg() { ls('ymb.chg', JSON.stringify(st.chg)); }
async function loadLatest(sc) {
  if (!logged()) return;
  const j = await api('media/terms?scope=' + encodeURIComponent(sc));
  const o = {};
  (j.latest || []).forEach((r) => { o[r.site] = r; });
  st.latest[sc] = o;
}
async function loadCopies(sc, site) {
  const j = await api('media/terms?scope=' + encodeURIComponent(sc) + '&site=' + encodeURIComponent(site));
  st.copies[tkey(sc, site)] = j.copies || [];
}
async function loadText(sc, site, id) {
  if (st.texts[id] != null) return st.texts[id];
  const j = await api('media/terms/' + encodeURIComponent(id) + '?scope=' + encodeURIComponent(sc) + '&site=' + encodeURIComponent(site));
  st.texts[id] = j.copy ? j.copy.text : '';
  return st.texts[id];
}
/** サイトを選んだときに、規約が変わっていないかを確かめる（1 日に 1 回まで。保存はしない） */
async function checkTerms(sc, s) {
  const last = (st.latest[sc] || {})[s.id];
  if (!logged() || !s.terms || !last) return;
  const k = tkey(sc, s.id), chk = loadJson('ymb.chk');
  if (Date.now() - (chk[k] || 0) < 86400000) return;
  chk[k] = Date.now(); ls('ymb.chk', JSON.stringify(chk));
  try {
    const j = await api('media/terms/fetch', { scope: sc, site: s.id, url: s.terms, save: false });
    if (j.changed) st.chg[k] = j.hash; else delete st.chg[k];
    saveChg(); draw();
  } catch (e) { /* 確かめられないときは何も出さない */ }
}
function fmtAt(t) { const d = new Date(t), z = (n) => String(n).padStart(2, '0'); return d.getFullYear() + '/' + z(d.getMonth() + 1) + '/' + z(d.getDate()) + ' ' + z(d.getHours()) + ':' + z(d.getMinutes()); }
function fmtDay(t) { const d = new Date(t), z = (n) => String(n).padStart(2, '0'); return d.getFullYear() + '/' + z(d.getMonth() + 1) + '/' + z(d.getDate()); }
function openCompare(sc, site, a, b) {
  const id = 'c' + sc + site + a + b;
  if (!st.tabsList.find((t) => t.id === id)) st.tabsList.push({ id, scope: sc, site, a, b });
  st.tab = id; draw();
  Promise.all([a ? loadText(sc, site, a) : '', loadText(sc, site, b)]).then(draw, (e) => { st.err = e.message; draw(); });
}

function list() { return isProj(st.view) ? st.team[st.view] || [] : st.mine; }
function proj() { return st.projects.find((p) => p.id === st.view) || null; }
function canEdit() { if (!isProj(st.view)) return true; const p = proj(); return !!(p && (p.roles || []).some((r) => EDIT_ROLES.includes(r))); }
async function saveSite(s) {
  if (!isProj(st.view)) {
    if (logged()) await api('media/sites', { id: s.id, data: siteData(s) });
    const L = st.mine.filter((x) => x.id !== s.id).concat([s]); st.mine = L;
    if (!logged()) ls(LKEY, JSON.stringify(L));
    return;
  }
  const t = me();
  if (!s.by && t) { s.by = t.pid; s.byName = (st.acct && st.acct.name) || t.name || ''; }
  await api('p/' + encodeURIComponent(st.view) + '/write', { op: 'set', path: 'media/sites/' + s.id, data: siteData(s) });
  st.team[st.view] = list().filter((x) => x.id !== s.id).concat([s]);
}
async function delSite(id) {
  if (!isProj(st.view)) {
    if (logged()) await api('media/sites/delete', { id });
    st.mine = st.mine.filter((x) => x.id !== id);
    if (!logged()) ls(LKEY, JSON.stringify(st.mine));
    return;
  }
  await api('p/' + encodeURIComponent(st.view) + '/write', { op: 'delete', path: 'media/sites/' + id });
  st.team[st.view] = list().filter((x) => x.id !== id);
}

/* ---------- 画面 ---------- */
const I = {
  star: '<path d="m10 3 2.1 4.4 4.8.6-3.5 3.3.9 4.7L10 13.7 5.7 16l.9-4.7L3.1 8l4.8-.6z"/>',
  team: '<circle cx="7.5" cy="7" r="2.5"/><circle cx="13.5" cy="8" r="2"/><path d="M3 16c.5-2.8 2.3-4 4.5-4s4 1.2 4.5 4M12 12.2c2 0 3.5 1 4 3.3"/>',
  plus: '<path d="M10 4v12M4 10h12"/>',
  ext: '<path d="M11 4h5v5M16 4l-7 7M14 12v4H4V6h4"/>',
  x: '<path d="m5 5 10 10M15 5 5 15"/>',
  pane: '<rect x="3" y="4" width="14" height="12" rx="1.5"/><path d="M12 4v12"/>',
  srch: '<circle cx="9" cy="9" r="5"/><path d="m13 13 4 4"/>',
  back: '<path d="M12.5 4.5 7 10l5.5 5.5"/>',
  fwd: '<path d="M7.5 4.5 13 10l-5.5 5.5"/>',
  reload: '<path d="M15.5 10a5.5 5.5 0 1 1-1.6-3.9M16 3.5v3.5h-3.5"/>',
  down: '<path d="M10 3.5v9M6 9l4 4 4-4M4 16.5h12"/>',
  folder: '<path d="M3 5.5h5l1.5 2H17v8H3z"/>',
  play: '<path d="M7 5v10l8-5z"/>',
  house: '<path d="M3 9l7-6 7 6v8H12v-5H8v5H3z"/>',
  clock: '<circle cx="10" cy="10" r="6.5"/><path d="M10 6.5V10l2.5 1.5"/>',
  note: '<path d="M8 14.5V5l8-1.5V13"/><circle cx="6" cy="14.5" r="2"/><circle cx="14" cy="13" r="2"/>',
  bell: '<path d="M5.5 13.5V9a4.5 4.5 0 0 1 9 0v4.5l1.5 1.5h-12zM8.5 16.5h3"/>',
  image: '<rect x="3" y="4.5" width="14" height="11" rx="1.5"/><path d="m4 14 4-4 3 3 2-2 3 3"/>',
  warn: '<path d="M10 3.5 17 16H3zM10 8.5v3.5M10 14v.5"/>',
  grid: '<rect x="3.5" y="3.5" width="5" height="5"/><rect x="11.5" y="3.5" width="5" height="5"/><rect x="3.5" y="11.5" width="5" height="5"/><rect x="11.5" y="11.5" width="5" height="5"/>',
  pc: '<rect x="3" y="4" width="14" height="9" rx="1"/><path d="M7 16.5h6M10 13v3.5"/>',
  cloud: '<path d="M6 15.5h8.5a3 3 0 0 0 .3-6A4.5 4.5 0 0 0 6.2 8.6 3.5 3.5 0 0 0 6 15.5z"/>',
  doc: '<path d="M5.5 3h6l3 3v11h-9zM11.5 3v3h3M8 10h4.5M8 13h4.5"/>',
  send: '<path d="M3.5 10 16.5 4l-4 12.5-3-5.5z"/>',
  up: '<path d="M10 13.5v-9M6 8l4-4 4 4M4 16.5h12"/>',
  out: '<path d="M8 4H4v12h4M12 6.5 15.5 10 12 13.5M15.5 10H8"/>',
};
const svg = (k) => '<svg viewBox="0 0 20 20" aria-hidden="true">' + I[k] + '</svg>';
const ib = (a, v, k, name, cls) => '<button class="ib' + (cls ? ' ' + cls : '') + '" data-a="' + a + '"' + (v != null ? ' data-v="' + h(v) + '"' : '') + ' title="' + name + '" aria-label="' + name + '">' + svg(k) + '</button>';
const btn = (a, v, label, cls) => '<button class="btn' + (cls ? ' ' + cls : '') + '" data-a="' + a + '"' + (v != null ? ' data-v="' + h(v) + '"' : '') + '>' + label + '</button>';
const fv = (s) => '<span class="fv" aria-hidden="true">' + h(mark(s.name)) + '</span>';
const openLink = (url, label, cls, site) => DESK
  ? '<button class="btn' + (cls ? ' ' + cls : '') + '" data-a="web" data-v="' + h(url) + '"' + (site ? ' data-site="' + h(site) + '"' : '') + '>' + svg('ext') + label + '</button>'
  : '<a class="btn' + (cls ? ' ' + cls : '') + '" href="' + h(url) + '" target="_blank" rel="noopener noreferrer">' + svg('ext') + label + '</a>';
const loginBtn = (cls) => DESK ? '<button class="' + cls + '" data-a="portal">ログイン</button>' : '<a class="' + cls + '" href="' + PORTAL + '?login=1&amp;ret=' + encodeURIComponent('/media/') + '">ログイン</a>';

function tabs() {
  const t = me(), name = (st.acct && st.acct.name) || (t && t.name) || '';
  const acct = logged()
    ? '<button class="acct" data-a="menu" title="' + h(name || 'アカウント') + '" aria-label="' + h(name || 'アカウント') + '">' + h(mark(name || 'Y')) + '</button>'
    : loginBtn('btn sm');
  const tb = (id, label, x) => '<span class="tab' + (st.tab === id ? ' on' : '') + '"><button class="tl" data-a="tab" data-v="' + h(id) + '">' + h(label) + '</button>' + (x ? '<button class="tx" data-a="tabClose" data-v="' + h(id) + '" title="閉じる" aria-label="閉じる">' + svg('x') + '</button>' : '') + '</span>';
  const more = st.tabsList.map((t) => { if (t.web) return tb(t.id, (t.loading ? '… ' : '') + (t.title || hostOf(t.url) || '新しいタブ'), true); const s = siteIn(t.scope, t.site); return tb(t.id, (s ? s.name : '規約') + (t.a ? '：規約の比較' : '：規約の写し'), true); }).join('');
  const portal = DESK ? ib('portal', null, 'house', 'Yahibo Studio Portal', 'hm') : '<a class="ib hm" href="' + PORTAL + '" title="Yahibo Studio Portal" aria-label="Yahibo Studio Portal">' + svg('house') + '</a>';
  const q = '<label class="tsr hide-s">' + svg('srch') + '<input data-in="tq" type="search" placeholder="素材とサイトを検索" aria-label="素材とサイトを検索" value="' + h(st.q) + '"></label>';
  return '<header class="tabs" id="bar">' + portal + '<div class="tbs">' + tb('home', 'ホーム', false) + more + '</div>' + (DESK ? '<button class="btn sm nt" data-a="newTab">' + svg('plus') + '<span class="hide-s">新しいタブ</span></button>' : '') + '<span class="grow"></span>' + q + acct + '</header>';
}
function siteIn(sc, id) { return (sc === 'me' ? st.mine : st.team[sc] || []).find((x) => x.id === id) || null; }
function termsCell(s) {
  const sc = scopeOf(), l = (st.latest[sc] || {})[s.id];
  if (st.chg[tkey(sc, s.id)]) return '<span class="tag warn">規約が変わりました</span>';
  return l ? '<span class="mu">' + fmtDay(l.at) + '</span>' : '';
}
function nav() {
  const n = (v, icon, label, c, cls) => '<button class="nv' + (st.view === v ? ' on' : '') + (cls ? ' ' + cls : '') + '" data-a="view" data-v="' + h(v) + '">' + svg(icon) + '<span class="nl">' + h(label) + '</span>' + (c ? '<span class="c">' + c + '</span>' : '') + '</button>';
  const hd = (t, extra) => '<div class="nvh"><span>' + h(t) + '</span>' + (extra || '') + '</div>';
  const M = HASMAT() ? mats() : [], cnt = (c) => M.filter((x) => matIn(x, c)).length || '';
  let s = n('home', 'clock', '最近') + (HASMAT() ? n('star', 'star', 'スター付き', M.filter((x) => x.meta.star).length || '') : '');
  if (HASMAT()) {
    if (DESK) s += n('dl', 'down', 'ダウンロード', st.dls.filter((r) => r.state === 'doing').length ? '<b class="dot">' + st.dls.filter((r) => r.state === 'doing').length + '</b>' : '');
    s += hd('素材') + n('m:all', 'grid', 'すべての素材', M.length || '') + n('m:music', 'note', '音楽', cnt('music')) + n('m:se', 'bell', '効果音', cnt('se')) + n('m:visual', 'image', '画像・動画', cnt('visual')) + n('m:nc', 'warn', '要確認', cnt('nc'), cnt('nc') ? 'wn' : '') +
      (cols().length ? hd('コレクション') + cols().map((c) => n('col:' + c[0], 'folder', c[0], c[1])).join('') : '');
    if (!DESK) s += hd('クラウド') + ['od', 'gd'].filter(cloudOn).map((pv) => n('cloud:' + pv, 'cloud', NAMES[pv], st.cloud[pv] ? st.cloud[pv].length || '' : cloudUser(pv) ? '' : '<span class="mu">ログイン</span>')).join('');
    else s += hd('保存先') + n('dest:pc', 'pc', 'この PC') + (st.conf.dests || []).map((d) => n('dest:' + d.id, d.kind === 'team' || d.kind === 'folder' ? 'team' : 'cloud', d.name, d.on ? '' : '<span class="mu">オフ</span>')).join('') +
      '<button class="nva" data-a="view" data-v="dl">' + svg('plus') + '保存先を追加</button>';
  }
  if (logged()) s += hd('チームのプロジェクト') + (st.projects.length ? st.projects.map((p) => n(p.id, 'team', p.name || '無題のプロジェクト', st.team[p.id] ? st.team[p.id].length : '')).join('') : '<div class="nve">なし</div>');
  s += hd('素材サイト') + n('mine', 'star', '登録したサイト', st.mine.length || '') + (logged() ? n('terms', 'doc', '規約の写し') : '');
  return '<nav class="nav" aria-label="一覧">' + s + '</nav>';
}
/* ---------- 素材の整理（スター・タグ・コレクション・期限）：このパソコンの中（localStorage の ymb.meta。素材の場所ごと） ---------- */
let META = {};
try { META = JSON.parse(ls('ymb.meta') || '{}') || {}; } catch (e) { META = {}; }
/* 同期フォルダー（デスクトップ版）・クラウド（Web 版）の「Yahibo Media」の中の素材は、クラウドの整理の記録（core/cloudLib.ts）に書く。
   ほかの PC・ブラウザ版と同じスター・タグ・コレクション・期限が見える */
const CLIB = {}; // 同期フォルダーの場所（デスクトップ版）・od・gd（Web 版）→ 整理の記録
const libT = {};
function metaOfX(x) {
  const k = x.mk;
  if (k && CLIB[k.lib] && CLIB[k.lib].items[k.rel]) return CLIB[k.lib].items[k.rel];
  return META[x.path] || {};
}
function setMetaX(x, patch) {
  const k = x.mk;
  if (!k) { setMeta(x.path, patch); return; }
  const lib = CLIB[k.lib] || parseLib('');
  const base = lib.items[k.rel] ? {} : META[x.path] || {};
  CLIB[k.lib] = setLibMeta(lib, k.rel, Object.assign({}, base, patch), Date.now());
  if (META[x.path]) { delete META[x.path]; ls('ymb.meta', JSON.stringify(META)); }
  clearTimeout(libT[k.lib]); libT[k.lib] = setTimeout(() => saveLib(k.lib), 800);
}
async function saveLib(key) {
  try {
    if (DESK) {
      const cur = parseLib(await call('mb_cloud_lib', { root: key }));
      const m = mergeLib(cur, CLIB[key]);
      await call('mb_cloud_lib_set', { root: key, text: JSON.stringify(m) });
      CLIB[key] = m;
    } else CLIB[key] = await cloudLibSave(key, CLIB[key]);
  } catch (e) { const m = DESK ? String(e.message || e) : cloudErr(e, key); if (m !== 'cancel') toast('整理の記録を保存できませんでした：' + m); }
}
async function loadLibs() {
  if (!DESK) return;
  await Promise.all((st.conf.found || []).map(async (f) => { try { CLIB[f.path] = parseLib(await call('mb_cloud_lib', { root: f.path })); } catch (e) { } }));
}
function setMeta(path, patch) {
  const m = Object.assign({}, META[path], patch);
  Object.keys(m).forEach((k) => { const v = m[k]; if (v == null || v === '' || v === false || (Array.isArray(v) && !v.length)) delete m[k]; });
  if (Object.keys(m).length) META[path] = m; else delete META[path];
  ls('ymb.meta', JSON.stringify(META));
}
function cols() { const o = {}; mats().forEach((x) => { const c = x.meta.col; if (c) o[c] = (o[c] || 0) + 1; }); return Object.keys(o).sort().map((c) => [c, o[c]]); }
const HASMAT = () => DESK || cloudOn('od') || cloudOn('gd');
function hashKey(t) { let x = 2166136261; for (let i = 0; i < t.length; i++) { x ^= t.charCodeAt(i); x = Math.imul(x, 16777619); } return 'a' + (x >>> 0).toString(36); }
/** チームの「使ってよい素材」に入っているプロジェクト */
function allowIn(x) { const k = dupKey(x.name, x.size); return st.projects.filter((p) => (st.allow[p.id] || []).some((a) => dupKey(a.name, a.size) === k)); }
/* ---------- 素材（ダウンロードと、ほかの保存先にある素材） ---------- */
function siteAny(id) { if (!id) return null; return st.mine.find((x) => x.id === id) || Object.keys(st.team).map((k) => st.team[k].find((x) => x.id === id)).find(Boolean) || null; }
/** Web 版：クラウドの素材 */
function cloudMats() {
  const L = [];
  ['od', 'gd'].forEach((pv) => (st.cloud[pv] || []).forEach((c) => {
    const m = c.meta || {};
    L.push({ key: 'c:' + pv + ':' + c.id, name: c.name, path: 'c:' + pv + ':' + c.rel, at: m.at || c.mt, size: c.size, ctx: m.site || {}, page: m.page || '', url: m.url || '', where: [NAMES[pv]], copies: [], cloud: Object.assign({ pv }, c), thumb: c.thumb || '', mk: { lib: pv, rel: c.rel } });
  }));
  return L;
}
function mats() {
  if (!DESK) return finish(cloudMats());
  const L = st.dls.filter((r) => r.state === 'done').map((r) => ({ key: 'd:' + r.id, rec: r, name: r.name, path: r.path, at: r.at, size: r.size, ctx: r.ctx || {}, page: r.page, url: r.url, where: ['この PC'].concat((r.copies || []).filter((c) => c.state === 'done').map((c) => c.name)), copies: r.copies || [] }));
  const names = {}; L.forEach((x) => { names[x.name.toLowerCase() + '|' + x.size] = 1; });
  st.lib.forEach((x) => {
    if (names[x.name.toLowerCase() + '|' + x.size]) return;
    const m = x.meta || {}, d = (st.conf.dests || []).find((y) => y.id === x.dest);
    L.push({ key: 'f:' + x.path, name: x.name, path: x.path, at: m.at || x.mt, size: x.size, ctx: m.site || {}, page: m.page || '', url: m.url || '', where: [d ? d.name : ''], dest: x.dest, copies: [] });
  });
  const F = st.conf.found || [];
  L.forEach((x) => { for (const f of F) { const r = relOf(x.path, f.path); if (r) { x.mk = { lib: f.path, rel: r }; break; } } });
  return finish(L);
}
function finish(L) {
  const now = Date.now();
  L.forEach((x) => {
    x.kind = kindOfName(x.name); x.site = siteAny(x.ctx.site); x.meta = metaOfX(x);
    x.exp = expState(x.meta.exp || '', now);
    const l = x.ctx.site ? (st.latest[x.ctx.scope || 'me'] || {})[x.ctx.site] : null;
    x.old = l ? termsOld(l.at, now) : false;
    x.dup = 0;
  });
  findDups(L).forEach((g) => g.forEach((x) => { x.dup = g.length; }));
  return L.sort((a, b) => (b.at || 0) - (a.at || 0));
}
function catOf(x) {
  if (x.kind === '画像' || x.kind === '映像') return 'visual';
  if (x.kind !== '音声') return 'other';
  const k = x.site ? x.site.kinds || [] : [];
  return k.includes('se') && !k.includes('music') ? 'se' : 'music';
}
function noCred(x) { return !x.ctx || !x.ctx.name; }
function chgOf(x) { return !!(x.ctx.scope && x.ctx.site && st.chg[tkey(x.ctx.scope, x.ctx.site)]); }
/** 要確認：クレジット未設定・期限（過ぎた・近い）・規約が変わった・規約の写しが古い・重複 */
function needsCheck(x) { return noCred(x) || !!x.exp.st || chgOf(x) || x.old || x.dup > 1; }
function matIn(x, c) { return c === 'all' ? true : c === 'nc' ? needsCheck(x) : catOf(x) === c; }
function matState(x) {
  if (x.copies.some((c) => c.state === 'doing')) return ['up', (x.copies.find((c) => c.state === 'doing').name) + ' に保存中'];
  if (x.exp.st === 'past') return ['er', '期限切れ'];
  if (noCred(x)) return ['wn', 'クレジット未設定'];
  if (chgOf(x)) return ['wn', '規約が変わった'];
  if (x.exp.st === 'soon') return ['wn', '期限まで ' + Math.max(0, x.exp.days) + ' 日'];
  if (x.old) return ['wn', '規約の写しが古い'];
  if (x.dup > 1) return ['wn', '重複'];
  return ['ok', 'クレジットあり'];
}
const EXT = (n) => ((/\.([a-z0-9]+)$/i.exec(n) || [])[1] || '').toUpperCase().slice(0, 4);
function matTable(L) {
  if (!L.length) return '<div class="empty">' + (st.q ? '該当する素材はありません' : '素材はありません') + '</div>';
  return '<table class="tbl mt"><thead><tr><th class="c-nm">名前</th><th class="c-wf hide-s"><span class="vh">波形</span></th><th class="c-by">素材の元</th><th class="c-by hide-s">保存先</th><th class="c-by">ダウンロード</th><th class="c-t">状態</th><th class="c-sz hide-s">サイズ</th></tr></thead><tbody>' +
    L.map((x) => {
      const stt = matState(x);
      const au = x.kind === '音声', star = !!x.meta.star, tags = (x.meta.tags || []).concat(x.meta.col ? [x.meta.col] : []);
      return '<tr class="' + (st.msel === x.key ? 'sel' : '') + '" data-a="msel" data-v="' + h(x.key) + '"' + (au && DESK ? ' data-au="' + h(x.path) + '"' : '') + '><td class="c-nm">' +
        '<button class="sb' + (star ? ' on' : '') + '" data-a="matStar" data-v="' + h(x.key) + '" title="スター" aria-label="スター" aria-pressed="' + star + '">' + svg('star') + '</button>' +
        (x.thumb ? '<img class="thm" src="' + h(x.thumb) + '" alt="" loading="lazy" referrerpolicy="no-referrer">' : '<span class="ext k-' + catOf(x) + '">' + h(EXT(x.name) || '—') + '</span>') + '<span class="nmw"><b>' + h(x.name.replace(/\.[^.]+$/, '')) + '</b><span class="mu">' + h(x.kind) + (tags.length ? '</span><span class="tgs">' + tags.slice(0, 4).map((t) => '<span class="tg">' + h(t) + '</span>').join('') : '') + '</span></span></td>' +
        '<td class="c-wf hide-s">' + (au && DESK ? '<canvas class="wf" width="96" height="22" data-wf="' + h(x.path) + '" data-sz="' + (x.size || 0) + '"></canvas>' : '') + '</td>' +
        '<td class="c-by">' + h(x.ctx.name || '—') + '</td><td class="c-by hide-s">' + h(x.where.filter(Boolean).join('・')) + '</td><td class="c-by">' + h(whenOf(x.at)) + '</td>' +
        '<td class="c-t"><span class="st st-' + stt[0] + '">' + h(stt[1]) + '</span></td><td class="c-sz hide-s">' + h(fmtSize(x.size)) + '</td></tr>';
    }).join('') + '</tbody></table>';
}
function whenOf(at) { const d = dayLabel(at, Date.now()), t = new Date(at); return d === '今日' || d === '昨日' ? d + ' ' + String(t.getHours()).padStart(2, '0') + ':' + String(t.getMinutes()).padStart(2, '0') : (t.getMonth() + 1) + '/' + t.getDate(); }
function matQ(L) { const ws = st.q.trim().toLowerCase().split(/\s+/).filter(Boolean); return ws.length ? L.filter((x) => { const t = (x.name + ' ' + (x.ctx.name || '') + ' ' + (x.meta.tags || []).join(' ') + ' ' + (x.meta.col || '')).toLowerCase(); return ws.every((w) => t.includes(w)); }) : L; }
const CATS = { all: 'すべての素材', music: '音楽', se: '効果音', visual: '画像・動画', nc: '要確認' };
function matView() {
  const v = st.view; let L = mats(), title = '';
  if (v.startsWith('m:')) { L = L.filter((x) => matIn(x, v.slice(2))); title = CATS[v.slice(2)]; }
  else if (v === 'star') { L = L.filter((x) => x.meta.star); title = 'スター付き'; }
  else if (v.startsWith('col:')) { L = L.filter((x) => x.meta.col === v.slice(4)); title = v.slice(4); }
  else if (v.startsWith('cloud:')) return cloudView(v.slice(6));
  else if (v === 'dest:pc') { L = L.filter((x) => x.rec); title = 'この PC'; }
  else { const id = v.slice(5), d = (st.conf.dests || []).find((y) => y.id === id); L = L.filter((x) => x.dest === id || x.copies.some((c) => c.dest === id && c.state === 'done')); title = d ? d.name : '保存先'; }
  return '<main class="main"><div class="hd"><h1>' + h(title) + '</h1><span class="mu">' + matQ(L).length + ' 件</span><span class="grow"></span>' + ib('libReload', null, 'reload', '読み込み直す') + '</div>' + matTable(matQ(L)) + '</main>';
}
/** Web 版：OneDrive・Google ドライブの「Yahibo Media」 */
function cloudView(pv) {
  const nm = NAMES[pv] || '';
  if (!cloudOn(pv)) return '<main class="main"><div class="hd"><h1>' + h(nm) + '</h1></div><div class="empty">使えません</div></main>';
  if (!cloudUser(pv)) return '<main class="main"><div class="hd"><h1>' + h(nm) + '</h1></div><div class="empty"><b>' + h(nm) + 'の「Yahibo Media」</b><div class="row">' + btn('cLogin', pv, h(nm) + 'にログイン', 'pri') + '</div></div></main>';
  const L = matQ(mats().filter((x) => x.cloud && x.cloud.pv === pv)), u = cloudUser(pv);
  const tools = (pv === 'gd' ? btn('cPick', null, svg('folder') + '<span class="hide-s">Google ドライブから選ぶ…</span>') : '') + btn('cUp', pv, svg('up') + '<span>アップロード</span>', 'pri') + ib('cLoad', pv, 'reload', '読み込み直す') + ib('cOut', pv, 'out', 'ログインを解除');
  if (cloudExpired(pv)) return '<main class="main"><div class="hd"><h1>' + h(nm) + '</h1><span class="mu hide-s">' + h(u.email || u.name) + '</span></div><div class="empty"><b>ログインが切れました</b><div class="row">' + btn('cLogin', pv, '再ログイン', 'pri') + btn('cOut', pv, 'ログインを解除') + '</div></div></main>';
  const body = st.cbusy[pv] && !st.cloud[pv] ? '<div class="empty">読み込んでいます…</div>' : matTable(L);
  return '<main class="main"><div class="hd"><h1>' + h(nm) + '</h1><span class="mu hide-s">' + h(u.email || u.name) + '・' + L.length + ' 件</span><span class="grow"></span>' + tools + '</div>' + body + '</main>';
}
function homeView() {
  const sites = st.mine.slice(0, 8), M = HASMAT() ? mats() : [], nc = M.filter(needsCheck).length;
  const why = [['クレジット未設定', M.filter(noCred).length], ['期限', M.filter((x) => x.exp.st).length], ['規約', M.filter((x) => chgOf(x) || x.old).length], ['重複', M.filter((x) => x.dup > 1).length]].filter((y) => y[1]).map((y) => y[0] + ' ' + y[1]).join('・');
  const hero = '<div class="hero"><div class="hcard"><div class="hct"><b>素材サイトを<span>探して開く</span></b>' +
    (DESK ? btn('newTab', null, svg('plus') + 'サイトを開く', 'pri') : '') + '</div>' + (DESK ? '' : '<div class="wsrch">' + searchBox('wq', 'Web を検索、またはアドレスを入力') + '</div>') + '</div>' +
    (M.length && nc ? '<div class="hcard hwn"><b>確認が必要な素材が ' + nc + ' 件</b><span class="mu">' + h(why) + '</span><div>' + btn('view', 'm:nc', '素材を見る') + '</div></div>' : '') + '</div>';
  const cards = sites.length ? '<div class="scards">' + sites.map((x) => {
    const l = (st.latest.me || {})[x.id], chg = st.chg[tkey('me', x.id)], n = M.filter((m) => m.ctx.site === x.id).length;
    return '<button class="scard" data-a="tileGo" data-v="' + h(x.id) + '" data-scope="me" title="' + h(x.name) + '">' + fv(x) + '<span class="scn"><b>' + h(x.name) + '</b><span class="mu">' + (x.kinds || []).map(kindLabel).join('・') + '</span></span>' +
      '<span class="scm">' + (DESK ? '<span>' + n + ' 件</span>' : '') + (chg ? '<span class="t-wn">規約が変わった</span>' : l ? '<span class="mu">規約 ' + fmtDay(l.at) + '</span>' : x.terms ? '' : '<span class="mu">規約なし</span>') + '</span></button>';
  }).join('') + '</div>' : '<div class="empty"><b>素材サイトがありません</b><div class="row">' + btn('rec', null, 'おすすめから追加') + btn('add', null, svg('plus') + 'サイトを追加', 'pri') + '</div></div>';
  const recent = DESK || M.length ? '<section class="sec"><div class="sh"><h2>最近の素材</h2><span class="grow"></span>' + btn('view', 'm:all', 'すべて') + '</div>' + matTable(matQ(M).slice(0, 8)) + '</section>' : '';
  return '<main class="main"><section class="sec"><div class="sh"><h2>よく使う操作</h2></div>' + hero + '</section>' +
    '<section class="sec"><div class="sh"><h2>素材サイト</h2><span class="grow"></span>' + btn('view', 'mine', 'すべて') + '</div>' + cards + '</section>' + recent + '</main>';
}
function termsView() {
  const L = st.mine.filter((x) => x.terms);
  return '<main class="main"><div class="hd"><h1>規約の写し</h1></div>' + (L.length ? '<table class="tbl"><thead><tr><th class="c-nm">素材サイト</th><th class="c-t">最後の写し</th><th class="c-op"></th></tr></thead><tbody>' +
    L.map((x) => '<tr data-a="termsGo" data-v="' + h(x.id) + '"><td class="c-nm">' + fv(x) + '<span class="nmw"><b>' + h(x.name) + '</b><span class="mu">' + h(hostOf(x.terms)) + '</span></span></td><td class="c-t">' + termsCellOf('me', x) + '</td><td class="c-op">' + btn('termsGo', x.id, '開く', 'sm') + '</td></tr>').join('') + '</tbody></table>' : '<div class="empty">規約のページを登録したサイトはありません</div>') + '</main>';
}
function kvRow(k, v) { return '<div class="kvg"><span class="k">' + k + '</span><span class="v">' + v + '</span></div>'; }
function termsCellOf(sc, s) { const l = (st.latest[sc] || {})[s.id]; if (st.chg[tkey(sc, s.id)]) return '<span class="tag warn">規約が変わりました</span>'; return l ? '<span class="mu">' + fmtDay(l.at) + '</span>' : '<span class="mu">なし</span>'; }
function matPanel() {
  const x = mats().find((m) => m.key === st.msel);
  if (!x) return '';
  const stt = matState(x), s = x.site, l = x.ctx.tat ? x.ctx.tat : 0, chg = x.ctx.scope && x.ctx.site && st.chg[tkey(x.ctx.scope, x.ctx.site)];
  const kv = (k, v) => v ? '<span class="k">' + k + '</span><span class="v">' + v + '</span>' : '';
  const star = !!x.meta.star, au = x.kind === '音声' && DESK;
  const dups = x.dup > 1 ? mats().filter((m) => m !== x && dupKey(m.name, m.size) === dupKey(x.name, x.size)) : [];
  const teams = st.projects.filter((p) => canEditScope(p.id)), inT = allowIn(x);
  const allowRows = teams.length ? '<div class="fld"><span class="k mu">チームで使ってよい素材</span>' + teams.map((p) => '<label class="ck"><input type="checkbox" data-ch="mallow" value="' + h(p.id) + '"' + (inT.includes(p) ? ' checked' : '') + '> ' + h(p.name || '無題のプロジェクト') + '</label>').join('') + '</div>'
    : inT.length ? kvRow('チームで許可', h(inT.map((p) => p.name).join('・'))) : '';
  return '<aside class="rp" aria-label="素材の情報"><div class="rph">' + ib('msel', '', 'back', '戻る', 'only-s') + '<b>素材の情報</b><span class="grow"></span>' +
    '<button class="ib sb' + (star ? ' on' : '') + '" data-a="matStar" data-v="' + h(x.key) + '" title="スター" aria-label="スター" aria-pressed="' + star + '">' + svg('star') + '</button>' + ib('msel', '', 'x', '閉じる', 'hide-s') + '</div><div class="rpb">' +
    (x.cloud ? cloudPrev(x) : au ? '<div class="mprev k-' + catOf(x) + ' au"><canvas class="wf big" width="520" height="80" data-wf="' + h(x.path) + '" data-sz="' + (x.size || 0) + '"></canvas>' +
      '<button class="pl" data-a="matPlay" data-v="' + h(x.key) + '" title="再生" aria-label="再生">' + svg('play') + '</button></div>'
      : '<div class="mprev k-' + catOf(x) + '">' + svg(catOf(x) === 'visual' ? 'image' : catOf(x) === 'se' ? 'bell' : 'note') + '<span>' + h(EXT(x.name)) + '</span></div>') +
    '<div><div class="mnm">' + h(x.name) + '</div><div class="mu">' + h([x.kind, fmtSize(x.size)].filter(Boolean).join('・')) + '</div></div>' +
    '<div class="kvg">' + kv('素材の元', x.ctx.name ? h(x.ctx.name) : '<span class="t-wn">未設定</span>') + kv('ページ', x.page ? '<span class="lnk" title="' + h(x.page) + '">' + h(x.page.replace(/^https?:\/\//, '')) + '</span>' : '') +
    kv('クレジット', h(x.ctx.credit || (s && s.credit) || '')) + kv('規約の写し', (l ? h(fmtDay(l)) : '—') + (chg ? '・<span class="t-wn">変更あり</span>' : '')) +
    kv('保存先', h(x.where.filter(Boolean).join('・'))) + kv('状態', '<span class="st st-' + stt[0] + '">' + h(stt[1]) + '</span>') +
    (x.old ? kv('規約', '<span class="t-wn">写しが 90 日より前</span>') : '') +
    (dups.length ? kv('重複', h(dups.map((m) => m.name + '（' + m.where.filter(Boolean).join('・') + '）').join('、'))) : '') + '</div>' +
    '<div class="fld"><label class="k mu" for="mtg">タグ</label><input id="mtg" class="pin" data-ch="mtags" value="' + h((x.meta.tags || []).join('、')) + '"></div>' +
    '<div class="fld"><label class="k mu" for="mcl">コレクション</label><input id="mcl" class="pin" data-ch="mcol" list="mcols" value="' + h(x.meta.col || '') + '"><datalist id="mcols">' + cols().map((c) => '<option value="' + h(c[0]) + '">').join('') + '</datalist></div>' +
    '<div class="fld"><label class="k mu" for="mex">利用の期限</label><input id="mex" class="pin" type="date" data-ch="mexp" value="' + h(x.meta.exp || '') + '"></div>' +
    allowRows +
    (x.cloud ? '<div class="row">' + btn('cDl', x.key, svg('down') + 'ダウンロード', 'pri') + (s && s.terms ? openLink(s.terms, '規約のページ', '', s.id) : '') + btn('cDel', x.key, '削除', 'dng') + '</div>'
      : '<button class="btn pri wide" data-a="matSend" data-v="' + h(x.key) + '">' + svg('send') + 'Matsuko Editor に送る</button>' +
      '<div class="row">' + btn('matOpen', x.key, '開く') + btn('matShow', x.key, 'フォルダーで表示') + (s && s.terms ? btn('termsGo', s.id, '規約を見る') : '') + '</div>') +
    '</div></aside>';
}
function cloudPrev(x) {
  const u = st.cprev[x.key], c = catOf(x);
  if (u && x.kind === '画像') return '<div class="mprev cp"><img src="' + h(u) + '" alt=""></div>';
  if (u && x.kind === '映像') return '<div class="mprev cp"><video src="' + h(u) + '" controls preload="metadata"></video></div>';
  if (u && x.kind === '音声') return '<div class="mprev k-' + c + ' cp au"><audio src="' + h(u) + '" controls preload="metadata"></audio></div>';
  if (x.thumb) return '<div class="mprev cp"><img src="' + h(x.thumb) + '" alt="" referrerpolicy="no-referrer"></div>';
  return '<div class="mprev k-' + c + '">' + svg(c === 'visual' ? 'image' : c === 'se' ? 'bell' : 'note') + '<span>' + h(st.cprev[x.key] === '' ? '読み込んでいます…' : EXT(x.name)) + '</span></div>';
}
/** クラウドの素材を選んだら、プレビュー用に読み込む（60 MB まで） */
async function cloudPreview(x) {
  if (!x || !x.cloud || st.cprev[x.key] != null || (x.size || 0) > 60 * 1048576 || !/^(画像|映像|音声)$/.test(x.kind)) return;
  st.cprev[x.key] = '';
  try { const b = await cloudBlob(x.cloud.pv, x.cloud.id); st.cprev[x.key] = URL.createObjectURL(b); } catch (e) { delete st.cprev[x.key]; const m = cloudErr(e, x.cloud.pv); if (m !== 'cancel') toast(m); }
  draw();
}
/* ログインが切れたら、その場で「再ログイン」の窓を出す（押すとログインして、読み込み直す） */
function cloudErr(e, pv) {
  const m = String(e && e.message || e);
  if (m === 'popup') return 'ポップアップを許可してください';
  if (m !== 'LOGIN') return m;
  if (pv && !st.dlg) { st.relog = pv; st.dlg = 'relog'; draw(); }
  return 'cancel';
}
async function loadCloud(pv) {
  if (!cloudUser(pv)) return;
  st.cbusy[pv] = true; draw();
  try { const j = await cloudList(pv); st.cloud[pv] = j.items; CLIB[pv] = CLIB[pv] ? mergeLib(j.lib, CLIB[pv]) : j.lib; }
  catch (e) { const m = cloudErr(e, pv); if (m !== 'cancel') toast(NAMES[pv] + '：' + m); }
  st.cbusy[pv] = false; draw();
}
function table() {
  const L = filterSites(list(), st.kind, st.q), team = isProj(st.view), ed = canEdit();
  if (!list().length) return '<div class="empty"><b>素材サイトがありません</b>' + (ed ? '<div class="row">' + btn('rec', null, 'おすすめから追加') + btn('add', null, svg('plus') + 'サイトを追加', 'pri') + '</div>' : '') + '</div>';
  if (!L.length) return '<div class="empty">該当するサイトはありません</div>';
  return '<table class="tbl"><thead><tr><th class="c-nm">名前</th>' + '<th class="c-k">種類</th>' + (logged() ? '<th class="c-t">規約の写し</th>' : '') + (team ? '<th class="c-by">追加した人</th>' : '') + '<th class="c-op"></th></tr></thead><tbody>' +
    L.map((s) => '<tr class="' + (st.sel === s.id ? 'sel' : '') + '" data-a="sel" data-v="' + h(s.id) + '"><td class="c-nm">' + fv(s) + '<span class="nmw"><b>' + h(s.name) + '</b><span class="mu">' + h(hostOf(s.url)) + '</span></span></td>' +
      '<td class="c-k">' + s.kinds.map((k) => '<span class="tag">' + kindLabel(k) + '</span>').join('') + '</td>' +
      (logged() ? '<td class="c-t">' + termsCell(s) + '</td>' : '') +
      (team ? '<td class="c-by">' + h(s.byName || '') + '</td>' : '') +
      '<td class="c-op">' + openLink(s.url, '開く', '', s.id) + '</td></tr>').join('') + '</tbody></table>';
}
function main() {
  const p = proj(), ed = canEdit();
  const title = !p ? '登録したサイト' : p.name || 'プロジェクト';
  const flt = '<div class="flt" role="group" aria-label="種類で絞り込む">' + [{ id: 'all', label: 'すべて' }].concat(KINDS).map((k) => '<button class="fl' + (st.kind === k.id ? ' on' : '') + '" data-a="kind" data-v="' + k.id + '">' + k.label + '</button>').join('') +
    '<span class="grow"></span><label class="srch">' + svg('srch') + '<input data-in="q" type="search" placeholder="検索" aria-label="検索" value="' + h(st.q) + '"></label></div>';
  const web = DESK ? '' : '<div class="wsrch">' + searchBox('wq', 'Web を検索、またはアドレスを入力') + '</div>';
  return '<main class="main">' + web + '<div class="hd"><h1>' + h(title) + '</h1>' + (p ? '<span class="mu">プロジェクトの素材サイト</span>' : '') + '<span class="grow"></span>' +
    (ed ? btn('rec', null, 'おすすめから追加', 'hide-s') + btn('add', null, svg('plus') + '<span>サイトを追加</span>', 'pri') : '') + '</div>' +
    flt + (st.err ? '<p class="er">' + h(st.err) + '</p>' : '') + (st.loading ? '<div class="empty">読み込んでいます…</div>' : table()) + (p ? allowView(p, ed) : '') + '</main>';
}
/** プロジェクトの「使ってよい素材」 */
function allowView(p, ed) {
  const L = (st.allow[p.id] || []).slice().sort((a, b) => b.at - a.at);
  return '<section class="sec" style="margin-top:28px"><div class="sh"><h2>使ってよい素材</h2><span class="mu">' + L.length + ' 件</span></div>' +
    (L.length ? '<table class="tbl"><thead><tr><th class="c-nm">名前</th><th class="c-by">素材の元</th><th class="c-by hide-s">許可した人</th><th class="c-t">日付</th>' + (ed ? '<th class="c-op"></th>' : '') + '</tr></thead><tbody>' +
      L.map((a) => '<tr><td class="c-nm"><span class="nmw"><b>' + h(a.name) + '</b><span class="mu">' + h(fmtSize(a.size)) + '</span></span></td><td class="c-by">' + h(a.siteName || '—') + '</td><td class="c-by hide-s">' + h(a.by) + '</td><td class="c-t mu">' + h(fmtDay(a.at)) + '</td>' +
        (ed ? '<td class="c-op">' + ib('allowDel', a.id, 'x', '許可を解除') + '</td>' : '') + '</tr>').join('') + '</tbody></table>' : '<div class="empty" style="padding:20px">なし</div>') + '</section>';
}
function panel() {
  const s = list().find((x) => x.id === st.sel);
  if (!s) return '';
  const ed = canEdit();
  return '<aside class="rp" aria-label="サイトの情報"><div class="rph">' + ib('sel', '', 'back', '戻る', 'only-s') + '<b>' + h(s.name) + '</b><span class="grow"></span>' + ib('sel', '', 'x', '閉じる', 'hide-s') + '</div><div class="rpb">' +
    '<div class="row">' + openLink(s.url, 'サイトを開く', 'pri', s.id) + (s.terms ? openLink(s.terms, '規約のページ', '', s.id) : '') + '</div>' +
    '<div class="fld"><label>アドレス</label><div class="val">' + h(s.url) + '</div></div>' +
    (s.kinds.length ? '<div class="fld"><label>種類</label><div>' + s.kinds.map((k) => '<span class="tag">' + kindLabel(k) + '</span>').join('') + '</div></div>' : '') +
    (s.credit ? '<div class="fld"><label>クレジットの書き方</label><div class="val">' + h(s.credit) + '</div></div>' : '') +
    (s.memo ? '<div class="fld"><label>メモ</label><div class="val pre">' + h(s.memo) + '</div></div>' : '') +
    (s.byName ? '<div class="fld"><label>追加した人</label><div class="val">' + h(s.byName) + '</div></div>' : '') +
    termsBox(s, ed) +
    (ed ? '<div class="row">' + btn('edit', s.id, '編集') + btn('del', s.id, '削除', 'dng') + '</div>' : '') +
    '</div></aside>';
}

function termsBox(s, ed) {
  if (!s.terms) return '';
  if (!logged()) return '<div class="fld"><label>規約の写し</label><div>' + loginBtn('btn') + '</div></div>';
  const sc = scopeOf(), k = tkey(sc, s.id), L = st.copies[k], chg = st.chg[k];
  let body = '';
  if (!L) body = '<div class="mu">読み込んでいます…</div>';
  else if (!L.length) body = '<div class="mu">なし</div>';
  else body = '<ul class="cps">' + L.map((c, i) => '<li><span class="grow"><b>' + fmtAt(c.at) + '</b><span class="mu">' + c.len.toLocaleString() + ' 文字' + (i === L.length - 1 ? '・最初の写し' : '') + '</span></span>' +
    btn('cmp', c.id, i < L.length - 1 ? '比べる' : '見る', 'sm') + '</li>').join('') + '</ul>';
  return '<div class="fld"><label>規約の写し</label>' + (chg ? '<div class="warnbox">規約が変わりました</div>' : '') +
    (ed ? '<div class="row">' + btn('termsSave', s.id, st.saving === s.id ? '保存しています…' : '規約を保存', chg ? 'pri' : '') + '</div>' : '') + body + '</div>';
}
function compareView(t) {
  const s = siteIn(t.scope, t.site), L = st.copies[tkey(t.scope, t.site)] || [];
  const ca = L.find((c) => c.id === t.a), cb = L.find((c) => c.id === t.b);
  const ta = t.a ? st.texts[t.a] : '', tbx = st.texts[t.b];
  const head = '<div class="hd"><h1>' + h(s ? s.name : '') + (t.a ? '：規約の比較' : '：規約の写し') + '</h1><span class="grow"></span>' +
    (DESK && t.a && shotOf(t.a) ? btn('shot', t.a, '前の画面の画像') : '') + (DESK && shotOf(t.b) ? btn('shot', t.b, '画面の画像') : '') +
    (cb ? openLink(cb.url, '規約のページ', '', t.site) : '') + '</div>';
  if (tbx == null || (t.a && ta == null)) return '<main class="main cmpw">' + head + '<div class="empty">読み込んでいます…</div></main>';
  const d = diffLines(splitLines(ta || ''), splitLines(tbx)), n = diffCount(d);
  const rows = sideBySide(d), F = st.fold && t.a ? foldSame(rows) : rows;
  const sum = '<div class="flt"><span class="mu">' + (ca ? '前：' + fmtAt(ca.at) + '　' : '') + '今回：' + (cb ? fmtAt(cb.at) : '') + '</span><span class="grow"></span>' +
    (t.a ? '<span class="dn">−' + n.del + '</span><span class="ad">＋' + n.add + '</span><label class="ck"><input type="checkbox" data-in="fold"' + (st.fold ? ' checked' : '') + '>違いのあるところだけ</label>' : '') + '</div>';
  const cell = (x, cls) => '<td class="' + cls + '">' + (x == null ? '' : h(x)) + '</td>';
  const side = '<table class="dif"><colgroup><col><col></colgroup>' + (t.a ? '<thead><tr><th>前の写し</th><th>今回の写し</th></tr></thead>' : '') + '<tbody>' + F.map((r) => 'fold' in r
    ? '<tr class="fold"><td colspan="2">同じ ' + r.fold + ' 行</td></tr>'
    : '<tr class="o-' + r.op + '">' + (t.a ? cell(r.left, r.op === 'd' || r.op === 'c' ? 'l del' : 'l') : '') + cell(r.right, r.op === 'a' || r.op === 'c' ? 'r add' : 'r') + '</tr>').join('') + '</tbody></table>';
  const uni = '<div class="uni">' + (st.fold && t.a ? foldUni(d) : d).map((x) => 'fold' in x ? '<div class="fold">同じ ' + x.fold + ' 行</div>' : '<div class="u-' + x.op + '">' + (x.op === 'd' ? '−' : x.op === 'a' ? '＋' : '') + h(x.text) + '</div>').join('') + '</div>';
  return '<main class="main cmpw' + (t.a ? '' : ' one') + '">' + head + sum + side + uni + '</main>';
}
function foldUni(d) {
  const keep = d.map(() => false), out = [];
  d.forEach((x, i) => { if (x.op !== 's') for (let k = Math.max(0, i - 3); k <= Math.min(d.length - 1, i + 3); k++) keep[k] = true; });
  let skip = 0;
  d.forEach((x, i) => { if (keep[i]) { if (skip) { out.push({ fold: skip }); skip = 0; } out.push(x); } else skip++; });
  if (skip) out.push({ fold: skip });
  return out;
}

/* ---------- ダイアログ ---------- */
function sheet(title, body, foot) { return '<div class="shade" data-a="shade"><div class="sheet" role="dialog" aria-modal="true" aria-labelledby="dt"><h2 id="dt">' + title + '</h2>' + body + '<div class="ft">' + foot + '</div></div></div>'; }
function dlg() {
  if (st.dlg === 'add' || st.dlg === 'edit') {
    const f = st.form;
    const kinds = KINDS.map((k) => '<label class="ck"><input type="checkbox" data-in="fk" value="' + k.id + '"' + (f.kinds.includes(k.id) ? ' checked' : '') + '>' + k.label + '</label>').join('');
    return sheet(st.dlg === 'add' ? 'サイトを追加' : 'サイトを編集',
      '<form id="sf" class="form" autocomplete="off">' +
      '<label class="fld"><span>アドレス</span><input data-in="f" name="url" value="' + h(f.url) + '" placeholder="https://" required></label>' +
      '<label class="fld"><span>名前</span><input data-in="f" name="name" value="' + h(f.name) + '" maxlength="80"></label>' +
      '<label class="fld"><span>利用規約のページ</span><input data-in="f" name="terms" value="' + h(f.terms || '') + '" placeholder="https://"></label>' +
      '<div class="fld"><span>種類</span><div class="cks">' + kinds + '</div></div>' +
      '<label class="fld"><span>クレジットの書き方</span><input data-in="f" name="credit" value="' + h(f.credit || '') + '" maxlength="300"></label>' +
      '<label class="fld"><span>メモ</span><textarea data-in="f" name="memo" rows="3" maxlength="2000">' + h(f.memo || '') + '</textarea></label>' +
      (st.err ? '<p class="er">' + h(st.err) + '</p>' : '') + '</form>',
      btn('close', null, 'キャンセル') + '<button class="btn pri" type="submit" form="sf"' + (st.busy ? ' disabled' : '') + '>' + (st.dlg === 'add' ? '追加' : '保存') + '</button>');
  }
  if (st.dlg === 'rec') {
    const L = list(), n = Object.keys(st.rec).filter((k) => st.rec[k]).length;
    return sheet('おすすめの素材サイト', '<div class="recl">' + RECOMMENDED.map((r, i) => {
      const had = hasSite(L, r.url);
      return '<label class="rrow' + (had ? ' had' : '') + '"><input type="checkbox" data-in="rec" value="' + i + '"' + (had ? ' disabled checked' : st.rec[i] ? ' checked' : '') + '><span class="fv" aria-hidden="true">' + h(mark(r.name)) + '</span><span class="grow"><b>' + h(r.name) + '</b><span class="mu">' + h(hostOf(r.url)) + '</span></span>' + r.kinds.map((k) => '<span class="tag">' + kindLabel(k) + '</span>').join('') + (had ? '<span class="mu">追加済み</span>' : '') + '</label>';
    }).join('') + '</div>' + (st.err ? '<p class="er">' + h(st.err) + '</p>' : ''),
    '<span class="grow mu">' + (n ? n + ' 件を選択' : '') + '</span>' + btn('close', null, 'キャンセル') + '<button class="btn pri" data-a="recOk"' + (!n || st.busy ? ' disabled' : '') + '>追加</button>');
  }
  if (st.dlg === 'del') {
    const s = list().find((x) => x.id === st.sel);
    return sheet('サイトを削除', '<p>「' + h(s ? s.name : '') + '」を' + (!isProj(st.view) ? '自分の一覧' : 'プロジェクトの一覧') + 'から削除します。</p>' + (st.err ? '<p class="er">' + h(st.err) + '</p>' : ''),
      btn('close', null, 'キャンセル') + '<button class="btn dngp" data-a="delOk"' + (st.busy ? ' disabled' : '') + '>削除する</button>');
  }
  if (st.dlg === 'destTeam') {
    return sheet('チームの共有フォルダー', '<ul class="cps">' + st.projects.map((p) => '<li><span class="grow"><b>' + h(p.name) + '</b></span>' + btn('destTeamPick', p.id, 'フォルダーを選ぶ…', 'sm') + '</li>').join('') + '</ul>', btn('close', null, 'キャンセル'));
  }
  if (st.dlg === 'up') {
    const pvs = ['od', 'gd'].filter(cloudOn), opt = (v, l, on) => '<option value="' + h(v) + '"' + (on ? ' selected' : '') + '>' + h(l) + '</option>';
    const sites = opt('', 'なし', !st.up.site) + (st.mine.length ? '<optgroup label="登録したサイト">' + st.mine.map((x) => opt('me|' + x.id, x.name, st.up.site === 'me|' + x.id)).join('') + '</optgroup>' : '') +
      st.projects.filter((p) => (st.team[p.id] || []).length).map((p) => '<optgroup label="' + h(p.name || 'プロジェクト') + '">' + st.team[p.id].map((x) => opt(p.id + '|' + x.id, x.name, st.up.site === p.id + '|' + x.id)).join('') + '</optgroup>').join('');
    return sheet('アップロード', '<div class="form">' +
      '<div class="fld"><span>保存先</span><div class="cks">' + pvs.map((pv) => '<label class="ck"><input type="radio" name="upPv" data-ch="upPv" value="' + pv + '"' + (st.up.pv === pv ? ' checked' : '') + '>' + h(NAMES[pv]) + '</label>').join('') + '</div></div>' +
      '<label class="fld"><span>素材サイト</span><select class="isel" data-ch="upSite">' + sites + '</select></label>' +
      '<input type="file" id="upf" data-ch="upf" multiple hidden></div>',
      btn('close', null, 'キャンセル') + btn('upGo', null, 'ファイルを選ぶ…', 'pri'));
  }
  if (st.dlg === 'relog') {
    const pv = st.relog, u = cloudUser(pv) || {};
    return sheet(NAMES[pv] + 'のログインが切れました', u.email ? '<p class="mu">' + h(u.name ? u.name + '（' + u.email + '）' : u.email) + '</p>' : '', btn('close', null, 'キャンセル') + btn('cRelog', pv, '再ログイン', 'pri'));
  }
  if (st.dlg === 'cdel') {
    const x = mats().find((m) => m.key === st.cdel);
    return sheet('素材を削除', '<p>「' + h(x ? x.name : '') + '」を' + h(x ? NAMES[x.cloud.pv] : '') + 'のごみ箱に移します。</p>' + (st.err ? '<p class="er">' + h(st.err) + '</p>' : ''),
      btn('close', null, 'キャンセル') + '<button class="btn dngp" data-a="cDelOk"' + (st.busy ? ' disabled' : '') + '>削除する</button>');
  }
  if (st.dlg === 'menu') {
    const t = me(), a = st.acct || {};
    return '<div class="shade clear" data-a="shade"><div class="menu" role="menu"><div class="mh"><b>' + h(a.name || (t && t.name) || '') + '</b><span class="mu">' + h(a.email || (t && t.email) || '') + '</span></div>' +
      (DESK ? '<a role="menuitem" href="#" data-a="portal">Yahibo Studio Portal</a><a role="menuitem" href="#" data-a="portal">アカウント</a>'
        : '<a role="menuitem" href="' + PORTAL + '">Yahibo Studio Portal</a><a role="menuitem" href="' + PORTAL + '?acct=1">アカウント</a>') + '</div></div>';
  }
  return '';
}

function draw() {
  const a = document.activeElement, kin = a && a.dataset && a.dataset.in, keep = kin === 'q' || kin === 'tq' ? a.selectionStart : null;
  const t = st.tabsList.find((x) => x.id === st.tab);
  if (!t) st.tab = 'home';
  const v = st.view, isMat = v.startsWith('m:') || v.startsWith('dest:') || v.startsWith('cloud:') || v === 'star' || v.startsWith('col:');
  const center = v === 'dl' ? dlView() : v === 'home' ? homeView() + matPanel() : isMat ? matView() + matPanel() : v === 'terms' ? termsView() : main() + panel();
  const has = ((v === 'home' || isMat) && st.msel) || (st.sel && (v === 'mine' || isProj(v)));
  const home = () => '<div class="body' + (has ? ' has-sel' : '') + '">' + nav() + center + '</div>';
  document.getElementById('app').innerHTML = tabs() + (t ? '<div class="body">' + (t.web ? webView(t) : compareView(t)) + '</div>' : home()) + dlg();
  if (DESK) { if (window.MTB) window.MTB.init(document.getElementById('bar')); place(); }
  if (keep != null) { const q = document.querySelector('[data-in="' + kin + '"]'); if (q) { q.focus(); q.setSelectionRange(keep, keep); } }
  const f = document.querySelector('.sheet input:not([type=checkbox]),.sheet button.pri:not([disabled])'); if (f && st.dlg && st.dlg !== 'menu' && !document.querySelector('.sheet :focus')) f.focus();
  wfFill();
}



/* ---------- 検索（デスクトップ版の新しいタブ・アドレスの欄。Web 版のホーム） ---------- */
function engine() { const id = ls('ymb.engine'); return ENGINES.find((e) => e.id === id) || ENGINES[0]; }
/** アドレスの欄・検索の欄に入れたもの → 開くアドレス（アドレスでなければ検索） */
function toUrl(q, site) {
  q = (q || '').trim();
  if (!q) return '';
  if (/^https?:\/\//i.test(q)) return q;
  if (!/\s/.test(q) && /^[\w-]+(\.[\w-]+)+(:\d+)?(\/\S*)?$/.test(q)) return 'https://' + q;
  return engine().url + encodeURIComponent(site ? q + ' site:' + site : q);
}
function searchBox(id, ph, val) {
  return '<form class="sbox" data-f="' + id + '"><span class="sic">' + svg('srch') + '</span><input data-in="' + id + '" value="' + h(val || '') + '" placeholder="' + h(ph) + '" aria-label="' + h(ph) + '" spellcheck="false" autocomplete="off">' +
    '<button class="btn pri" type="submit">検索</button></form>' +
    '<div class="engs" role="group" aria-label="検索エンジン">' + ENGINES.map((e) => '<button class="fl' + (engine().id === e.id ? ' on' : '') + '" data-a="engine" data-v="' + e.id + '">' + h(e.name) + '</button>').join('') + '</div>';
}
function startPage(t) {
  const L = st.mine.concat(st.projects.reduce((a, p) => a.concat((st.team[p.id] || []).map((x) => Object.assign({ scope: p.id }, x))), []));
  const seen = {}, tiles = L.filter((s) => (seen[s.url] ? false : (seen[s.url] = 1))).slice(0, 24);
  return '<div class="start"><div class="stw"><div class="stlogo" aria-hidden="true"></div>' + searchBox('ntq', 'Web を検索、またはアドレスを入力') +
    (tiles.length ? '<div class="tiles">' + tiles.map((s) => '<button class="tile" data-a="tileGo" data-v="' + h(s.id) + '" data-scope="' + h(s.scope || 'me') + '" title="' + h(s.name) + '">' + fv(s) + '<span>' + h(s.name) + '</span></button>').join('') + '</div>' : '') +
    '</div></div>';
}
/* ---------- デスクトップ版（MB3）：アプリの中のタブ・ダウンロード・規約の画面の画像 ---------- */
let placed = null; // 今見せているタブ（'' はどれも見せていない）
let seq = 0;
const newId = () => 'w' + Date.now().toString(36) + (seq++).toString(36);
function shots() { return loadJson('ymb.shots'); }
function shotOf(id) { return shots()[id] || ''; }
function setShot(id, path) { const o = shots(); o[id] = path; ls('ymb.shots', JSON.stringify(o)); }
function canEditScope(sc) { if (sc === 'me') return true; const p = st.projects.find((x) => x.id === sc); return !!(p && (p.roles || []).some((r) => EDIT_ROLES.includes(r))); }
function ctxOf(t) { const s = t.site ? siteIn(t.scope, t.site) : null; if (!s) return null; const l = (st.latest[t.scope] || {})[s.id]; return { site: s.id, scope: t.scope, name: s.name, credit: s.credit || '', url: s.url, tid: l ? l.id : '', tat: l ? l.at : 0 }; }
function sameUrl(a, b) { try { const x = new URL(a), y = new URL(b); x.hash = ''; y.hash = ''; return x.href.replace(/\/$/, '') === y.href.replace(/\/$/, ''); } catch (e) { return a === b; } }
function fmtSize(n) { return !n ? '' : n < 1024 * 1024 ? Math.max(1, Math.round(n / 1024)) + ' KB' : (n / 1048576).toFixed(n < 10485760 ? 1 : 0) + ' MB'; }
async function loadDls() { if (DESK) { try { st.dls = await call('mb_downloads'); } catch (e) { st.dls = []; } } }
async function loadLib() { if (DESK) { try { const j = await call('mb_library'); st.lib = j.items || []; } catch (e) { st.lib = []; } } }
async function loadConf() { if (DESK) { try { st.conf = await call('mb_conf'); } catch (e) { } } }
function typing() { const a = document.activeElement; return !!(a && a.dataset && a.dataset.in === 'addr'); }
function redraw() { if (!typing()) draw(); }
function openWeb(url, sc, site, cap) {
  const t = { id: newId(), web: true, url, title: '', loading: !!url, scope: sc || 'me', site: site || '', made: false, cap: !!cap };
  st.tabsList.push(t); st.tab = t.id; draw();
  return t;
}
/** 開いているタブのページを、画面の場所（id="wv"）に合わせる。ほかのタブ・ホーム・ダイアログのときは、どれも隠す */
function place() {
  if (!DESK) return;
  const t = st.tabsList.find((x) => x.id === st.tab), el = document.getElementById('wv');
  if (!t || !t.web || !t.url || st.dlg || !el) { if (placed !== '') { placed = ''; call('mb_tab_show', { id: '' }).catch(() => { }); } return; }
  const r = el.getBoundingClientRect(), b = { x: r.left, y: r.top, w: r.width, h: r.height };
  if (!t.made) {
    t.made = true; placed = t.id;
    call('mb_tab_open', Object.assign({ id: t.id, url: t.url, ctx: ctxOf(t) }, b)).then(() => call('mb_tab_show', { id: st.tab === t.id && !st.dlg ? t.id : '' }), (e) => { t.made = false; t.loading = false; toast(String(e)); draw(); });
    return;
  }
  call('mb_tab_bounds', Object.assign({ id: t.id }, b)).catch(() => { });
  if (placed !== t.id) { placed = t.id; call('mb_tab_show', { id: t.id }).catch(() => { }); }
}
function webView(t) {
  const s = t.site ? siteIn(t.scope, t.site) : null;
  const canTerms = s && s.terms && logged() && canEditScope(t.scope);
  const bar = '<div class="wbar">' + ib('go', 'back', 'back', '戻る') + ib('go', 'forward', 'fwd', '進む') + (t.loading ? ib('go', 'stop', 'x', '止める') : ib('go', 'reload', 'reload', '再読み込み')) +
    '<form id="af" class="addr"><input data-in="addr" value="' + h(t.url) + '" placeholder="アドレス" aria-label="アドレス" spellcheck="false" autocomplete="off"></form>' +
    (canTerms ? btn('webTerms', t.id, st.saving === t.id ? '保存しています…' : '規約を保存', 'sm') : '') +
    ib('pane', null, 'pane', st.pane ? 'パネルを閉じる' : 'パネルを開く', st.pane ? 'on' : '') + '</div>';
  return '<main class="web">' + bar + '<div class="wvw">' + (t.url ? '<div class="wv" id="wv"></div>' : startPage(t)) + (st.pane && t.url ? webPane(t, s) : '') + '</div></main>';
}
const CLOUD_NAMES = { onedrive: 'OneDrive', gdrive: 'Google ドライブ', icloud: 'iCloud Drive', dropbox: 'Dropbox' };
/** ほかの保存先の一覧：見つけた同期フォルダー（選んでいなくても出す）＋選んだフォルダー */
function destRows() {
  const D = st.conf.dests || [], F = st.conf.found || [];
  const rows = F.map((f) => { const d = D.find((x) => x.path === f.path); return { key: 'f:' + f.path, d, name: f.name || CLOUD_NAMES[f.service] || f.service, path: f.path, kind: f.service, found: true }; });
  D.forEach((d) => { if (!F.some((f) => f.path === d.path)) rows.push({ key: 'd:' + d.id, d, name: d.name, path: d.path, kind: d.kind, found: false }); });
  return rows;
}
function copyTags(r) {
  return (r.copies || []).map((c) => {
    const cls = c.state === 'fail' ? 'tag warn' : c.state === 'doing' ? 'tag' : 'tag ok';
    return '<span class="' + cls + '" title="' + h(c.path || c.name) + '">' + h(c.name) + (c.state === 'doing' ? '：保存中' : c.state === 'fail' ? '：失敗' : '') + '</span>';
  }).join('') + ((r.copies || []).some((c) => c.state === 'fail') ? ib('copyRetry', r.id, 'reload', 'もう一度保存') : '');
}
function destList(short) {
  const R = destRows();
  const li = R.map((x) => {
    const on = !!(x.d && x.d.on);
    return '<li><label class="dck"><input type="checkbox" data-in="dest" value="' + h(x.key) + '"' + (on ? ' checked' : '') + '><span class="dnm"><b>' + h(x.name) + '</b>' + (short ? '' : '<span class="mu">' + h(x.d && x.kind !== 'team' && x.kind !== 'folder' ? x.path + (x.path.includes('\\') ? '\\' : '/') + 'Yahibo Media' : x.path) + '</span>') + '</span></label>' +
      (!x.found && x.d ? ib('destDel', x.d.id, 'x', '保存先を削除') : '') + '</li>';
  }).join('');
  return '<ul class="cps dests">' + (li || '<li class="mu">同期フォルダーは見つかりませんでした</li>') + '</ul>' +
    (short ? '' : '<div class="row">' + btn('destAdd', null, 'フォルダーを追加…', 'sm') + (st.projects.length ? btn('destTeam', null, 'チームの共有フォルダー…', 'sm') : '') + '</div>');
}
async function saveDests(L) {
  try { st.conf = await call('mb_set_dests', { dests: L }); } catch (e) { toast(String(e)); }
  draw();
}
function dlRow(r, short) {
  const c = r.ctx || {}, stt = r.state === 'doing' ? '<span class="mu">ダウンロード中…</span>' : r.state === 'fail' ? '<span class="tag warn">失敗</span>' : '<span class="mu">' + fmtSize(r.size) + '</span>';
  const ops = (r.state === 'done' ? ib('dlOpen', r.id, 'play', '開く') : '') + ib('dlShow', r.id, 'folder', 'フォルダーで表示') + (short ? '' : ib('dlForget', r.id, 'x', '記録を削除'));
  if (short) return '<li><span class="grow"><b>' + h(r.name) + '</b>' + stt + (r.copies && r.copies.length ? '<span class="cpt">' + copyTags(r) + '</span>' : '') + '</span>' + ops + '</li>';
  return '<tr><td class="c-nm"><span class="nmw"><b>' + h(r.name) + '</b><span class="mu">' + h(hostOf(r.page || r.url)) + '</span></span></td><td class="c-by">' + h(c.name || '') + '</td><td class="c-by">' + fmtAt(r.at) + '</td><td class="c-t">' + stt + '</td><td class="c-cp"><span class="cpt">' + copyTags(r) + '</span></td><td class="c-op"><span class="ops">' + ops + '</span></td></tr>';
}
function webPane(t, s) {
  const L = st.dls.filter((r) => r.ctx && s ? r.ctx.site === s.id && r.ctx.scope === t.scope : false).slice(0, 12);
  return '<aside class="rp wp" aria-label="サイトの情報"><div class="rpb">' +
    (s ? '<div class="fld"><label>素材サイト</label><div class="val"><b>' + h(s.name) + '</b></div></div>' +
      (s.credit ? '<div class="fld"><label>クレジットの書き方</label><div class="val">' + h(s.credit) + '</div></div>' : '') +
      (s.terms ? '<div class="fld"><label>利用規約</label><div class="row">' + btn('webGo', s.terms, '規約のページ', 'sm') + '</div></div>' : '') : '<div class="mu">' + h(hostOf(t.url)) + '</div>') +
    '<div class="fld"><label>ダウンロード</label>' + (L.length ? '<ul class="cps dls">' + L.map((r) => dlRow(r, true)).join('') + '</ul>' : '<div class="mu">なし</div>') + '</div>' +
    '<div class="fld"><label>保存の場所</label><div class="val mu">' + h(st.conf.dir) + '</div></div>' +
    '<div class="fld"><label>ほかの保存先にも保存</label>' + destList(true) + '</div>' +
    '</div></aside>';
}
/** 保存の場所の選択：この PC（ダウンロード）・見つけた同期フォルダーの「Yahibo Media」・ほかのフォルダー */
function dirList() {
  const sep = (p) => (p.includes('\\') ? '\\' : '/'), cur = st.conf.dir;
  const O = [{ v: '', path: st.conf.def, name: 'この PC' }].concat((st.conf.found || []).map((f) => ({ v: f.path + sep(f.path) + 'Yahibo Media', name: f.name || CLOUD_NAMES[f.service] || f.service, cloud: true })));
  O.forEach((o) => { if (o.v) o.path = o.v; });
  const same = (a, b) => (a || '').replace(/[\\/]+$/, '').toLowerCase() === (b || '').replace(/[\\/]+$/, '').toLowerCase();
  if (!O.some((o) => same(o.path, cur))) O.push({ v: cur, path: cur, name: 'ほかのフォルダー' });
  return '<ul class="cps dests">' + O.map((o) => '<li><label class="dck"><input type="radio" name="dirSel" data-ch="dirSel" value="' + h(o.v) + '"' + (same(o.path, cur) ? ' checked' : '') + '><span class="dnm"><b>' + h(o.name) + '</b><span class="mu">' + h(o.path) + '</span></span></label>' + (o.cloud ? '<span class="tag">同期</span>' : '') + '</li>').join('') + '</ul>';
}
function dlView() {
  const dir = '<div class="dsec"><h2>保存の場所</h2>' + dirList() + '<div class="row">' + btn('dirOpen', null, 'フォルダーを開く', 'sm') + btn('dirPick', null, 'ほかのフォルダーを選ぶ…', 'sm') + '</div></div>' +
    '<div class="flt"><label class="ck"><input type="checkbox" data-ch="rename"' + (st.conf.rename ? ' checked' : '') + '> 名前をそろえる（サイト名_素材名_日付）</label></div>';
  const body = st.dls.length ? '<table class="tbl"><thead><tr><th class="c-nm">ファイル</th><th class="c-by">素材サイト</th><th class="c-by">日時</th><th class="c-t"></th><th class="c-cp">ほかの保存先</th><th class="c-op"></th></tr></thead><tbody>' + st.dls.map((r) => dlRow(r, false)).join('') + '</tbody></table>'
    : '<div class="empty">ダウンロードはありません</div>';
  const ds = '<div class="dsec"><h2>ほかの保存先にも保存</h2>' + destList(false) + '</div>';
  return '<main class="main"><div class="hd"><h1>ダウンロード</h1></div>' + dir + ds + body + '</main>';
}
async function capture(t) {
  const s = siteIn(t.scope, t.site);
  if (!s || st.saving) return;
  st.saving = t.id; draw();
  try {
    const c = await call('mb_tab_capture', { id: t.id });
    const j = await api('media/terms/save', { scope: t.scope, site: s.id, url: c.url, html: c.html });
    const cid = j.copy ? j.copy.id : j.last ? j.last.id : '';
    if (c.shot && cid && (j.saved || !shotOf(cid))) setShot(cid, c.shot);
    delete st.chg[tkey(t.scope, s.id)]; saveChg();
    await Promise.all([loadCopies(t.scope, s.id), loadLatest(t.scope)]);
    const sh = c.shot ? '' : '（画面の画像は取れませんでした）';
    if (!j.saved) toast('前の写しと同じです' + sh);
    else if (j.changed && j.last) { toast('規約が変わっていました' + sh); openCompare(t.scope, s.id, j.last.id, j.copy.id); }
    else toast('規約の写しを保存しました' + sh);
  } catch (e) { toast(e && e.message || String(e)); }
  st.saving = ''; draw();
}
function DESK_ACT() {
  if (!DESK) return {};
  const cur = () => st.tabsList.find((x) => x.id === st.tab);
  return {
    portal: () => { st.dlg = ''; draw(); call('app_open', { name: 'portal' }).catch((e) => toast(String(e))); },
    web: (v, e) => { const el = e && e.target.closest('[data-a]'); openWeb(v, scopeOf(), el && el.dataset.site); },
    newTab: () => { openWeb('', 'me', ''); const a = document.querySelector('[data-in="ntq"]') || document.querySelector('[data-in="addr"]'); if (a) a.focus(); },
    go: (v) => { const t = cur(); if (t && t.made) call('mb_tab_go', { id: t.id, act: v }).catch(() => { }); },
    webGo: (v) => { const t = cur(); if (!t) return; t.url = v; if (t.made) call('mb_tab_open', { id: t.id, url: v, ctx: ctxOf(t), x: 0, y: 0, w: 1, h: 1 }).then(place, (e) => toast(String(e))); else draw(); },
    pane: () => { st.pane = !st.pane; ls('ymb.pane', st.pane ? '1' : '0'); draw(); },
    webTerms: (v) => {
      const t = st.tabsList.find((x) => x.id === v), s = t && siteIn(t.scope, t.site);
      if (!t || !s || !s.terms) return;
      if (sameUrl(t.url, s.terms) && !t.loading) { capture(t); return; }
      t.cap = true; toast('規約のページを開いています'); ACT.webGo(s.terms);
    },
    dlOpen: (v) => { const r = st.dls.find((x) => x.id === v); if (r) call('mb_open_path', { path: r.path, reveal: false }).catch((e) => toast(String(e))); },
    dlShow: (v) => { const r = st.dls.find((x) => x.id === v); if (r) call('mb_open_path', { path: r.path, reveal: true }).catch((e) => toast(String(e))); },
    dlForget: async (v) => { await call('mb_download_forget', { id: v }); await loadDls(); draw(); },
    shot: (v) => { const p = shotOf(v); if (p) call('mb_open_path', { path: p, reveal: false }).catch((e) => toast(String(e))); },
    dirOpen: () => call('mb_open_path', { path: st.conf.dir, reveal: false }).catch((e) => toast(String(e))),
    dirPick: async () => { const p = await call('sys_pick_folder', { title: 'ダウンロードの保存の場所' }); if (!p) return; try { st.conf = await call('mb_set_dir', { dir: p }); toast('保存の場所を変えました'); } catch (e) { toast(String(e)); } draw(); },
    dirReset: async () => { st.conf = await call('mb_set_dir', { dir: '' }); draw(); },
    destAdd: async () => {
      const p = await call('sys_pick_folder', { title: 'ほかの保存先' }); if (!p) return;
      const L = (st.conf.dests || []).slice(); if (L.some((d) => d.path === p)) return toast('もう追加してあります');
      L.push({ id: 'f' + newId(), name: String(p).split(/[\\/]/).filter(Boolean).pop() || p, path: p, kind: 'folder', pid: '', on: true }); saveDests(L);
    },
    destTeam: () => { st.dlg = 'destTeam'; draw(); },
    destTeamPick: async (v) => {
      const pr = st.projects.find((x) => x.id === v); if (!pr) return;
      st.dlg = ''; draw();
      const p = await call('sys_pick_folder', { title: 'チームの共有フォルダー：' + pr.name }); if (!p) return;
      const L = (st.conf.dests || []).slice(); if (L.some((d) => d.path === p)) return toast('もう追加してあります');
      L.push({ id: 't' + newId(), name: 'チーム：' + pr.name, path: p, kind: 'team', pid: pr.id, on: true }); saveDests(L);
    },
    destDel: (v) => saveDests((st.conf.dests || []).filter((d) => d.id !== v)),
    copyRetry: (v) => call('mb_copy_retry', { id: v }).catch((e) => toast(String(e))),
    matSend: async (v) => {
      const x = mats().find((m) => m.key === v); if (!x) return;
      try {
        await call('mb_send', { item: { id: x.rec ? x.rec.id : x.key, name: x.name, path: x.path, url: x.url, page: x.page, at: x.at, size: x.size, ctx: x.ctx } });
        await call('app_open', { name: 'editor' });
        toast('Matsuko Editor に送りました');
      } catch (e) { toast(String(e)); }
    },
    matOpen: (v) => { const x = mats().find((m) => m.key === v); if (x) call('mb_open_path', { path: x.path, reveal: false }).catch((e) => toast(String(e))); },
    matShow: (v) => { const x = mats().find((m) => m.key === v); if (x) call('mb_open_path', { path: x.path, reveal: true }).catch((e) => toast(String(e))); },
    matPlay: (v) => { const x = mats().find((m) => m.key === v); if (x) playPath(x.path, true); },
    libReload: async () => { await Promise.all([loadDls(), loadLib()]); draw(); toast('読み込み直しました'); },
    tileGo: (v, e) => {
      const el = e && e.target.closest('[data-a]'), sc = (el && el.dataset.scope) || 'me', s = siteIn(sc, v), t = cur();
      if (!s || !t) return;
      t.scope = sc; t.site = s.id; t.url = s.url; t.loading = true; draw();
    },
  };
}
function deskStart() {
  if (!DESK) return;
  st.pane = ls('ymb.pane') !== '0';
  const on = (name, fn) => listen(name, (e) => fn(e.payload));
  on('mb-nav', (p) => {
    const t = st.tabsList.find((x) => x.id === p.id); if (!t) return;
    t.url = p.url; t.loading = !!p.loading;
    if (!t.loading && t.cap) { t.cap = false; setTimeout(() => capture(t), 900); }
    redraw();
  });
  on('mb-title', (p) => { const t = st.tabsList.find((x) => x.id === p.id); if (t && p.title) { t.title = p.title; redraw(); } });
  on('mb-newtab', (p) => { const f = st.tabsList.find((x) => x.id === p.from); openWeb(p.url, f ? f.scope : 'me', f ? f.site : ''); });
  on('mb-dl', (p) => {
    if (p.error) { toast(p.error); return; }
    const r = p.rec; if (!r) return;
    const i = st.dls.findIndex((x) => x.id === r.id);
    if (i >= 0) st.dls[i] = r; else st.dls.unshift(r);
    st.tabsList.forEach((t) => { if (t.web && t.loading && t.url && sameUrl(t.url, r.url)) t.loading = false; });
    const o = r.state === 'done' ? sameAs(r, st.dls.filter((x) => x.state === 'done' && x.id !== r.id)) : null;
    if (o) toast('同じ素材をもう持っています：' + o.name);
    else if (r.state === 'done') toast('ダウンロードしました：' + r.name);
    else if (r.state === 'fail') toast('ダウンロードできませんでした：' + r.name);
    redraw();
  });
  window.addEventListener('resize', place);
  document.addEventListener('submit', (e) => {
    if (e.target.id !== 'af' && e.target.dataset.f !== 'ntq') return;
    e.preventDefault();
    const t = st.tabsList.find((x) => x.id === st.tab), a = e.target.querySelector('input');
    const u = toUrl(a.value); if (!t || !u) return;
    a.blur(); ACT.webGo(u);
  });
}

/* ---------- 操作 ---------- */
function blank() { return { url: '', name: '', terms: '', kinds: st.kind !== 'all' ? [st.kind] : [], credit: '', memo: '' }; }
async function run(fn) {
  st.busy = true; st.err = ''; draw();
  try { await fn(); st.dlg = ''; } catch (e) { st.err = e && e.message || String(e); }
  st.busy = false; draw();
}
const ACT = {
  view: async (v) => {
    st.view = v; st.sel = ''; st.msel = ''; st.err = '';
    if (v === 'dl' || v === 'home' || v.startsWith('m:') || v.startsWith('dest:') || v.startsWith('cloud:') || v === 'star' || v.startsWith('col:')) {
      if (DESK) { await Promise.all([loadDls(), loadLib()]); }
      else ['od', 'gd'].forEach((pv) => { if (!st.cloud[pv] && cloudUser(pv) && !st.cbusy[pv]) loadCloud(pv); });
      draw(); return;
    }
    if (v === 'terms' || v === 'mine') { draw(); return; }
    if (!st.team[v] || !st.latest[v]) { st.loading = true; draw(); try { await Promise.all([loadTeam(v), loadLatest(v)]); } catch (e) { st.err = e.message; st.team[v] = st.team[v] || []; } st.loading = false; }
    draw();
  },
  kind: (v) => { st.kind = v; draw(); },
  msel: (v) => { st.msel = v || ''; draw(); if (!DESK && v) cloudPreview(mats().find((m) => m.key === v)); },
  matStar: (v) => { const x = mats().find((m) => m.key === v); if (!x) return; setMetaX(x, { star: !x.meta.star }); draw(); },
  /* ---------- クラウド（Web 版） ---------- */
  cLogin: async (v) => { try { await cloudLogin(v); toast(NAMES[v] + 'にログインしました'); await loadCloud(v); } catch (e) { const m = cloudErr(e); if (m !== 'cancel') toast('ログインできませんでした：' + m); } },
  cRelog: (v) => { st.dlg = ''; ACT.cLogin(v); },
  cLoad: (v) => loadCloud(v),
  cOut: (v) => { cloudLogout(v); st.cloud[v] = null; delete CLIB[v]; st.msel = ''; toast(NAMES[v] + 'のログインを解除しました'); draw(); },
  cPick: async () => {
    try {
      const L = await gdPick();
      const root = L.find((x) => x.folder && x.name === 'Yahibo Media');
      if (root) gdUseRoot(root.id);
      const ids = L.filter((x) => x !== root).map((x) => x.id);
      if (ids.length) { const lib = CLIB.gd || parseLib(''); CLIB.gd = Object.assign({}, lib, { gd: Array.from(new Set(lib.gd.concat(ids))) }); CLIB.gd = await cloudLibSave('gd', CLIB.gd); }
      await loadCloud('gd');
    } catch (e) { const m = cloudErr(e, 'gd'); if (m !== 'cancel') toast(m); }
  },
  cUp: (v) => { st.up = { pv: v || st.up.pv, site: st.up.site }; st.dlg = 'up'; draw(); },
  upGo: () => { const f = document.getElementById('upf'); if (f) f.click(); },
  cDl: async (v) => {
    const x = mats().find((m) => m.key === v); if (!x) return;
    try {
      toast('「' + x.name + '」を読み込んでいます');
      const u = st.cprev[x.key] || URL.createObjectURL(await cloudBlob(x.cloud.pv, x.cloud.id));
      const a = document.createElement('a'); a.href = u; a.download = x.name; document.body.appendChild(a); a.click(); a.remove();
    } catch (e) { const m = cloudErr(e, x.cloud.pv); if (m !== 'cancel') toast(m); }
  },
  cDel: (v) => { st.cdel = v; st.err = ''; st.dlg = 'cdel'; draw(); },
  cDelOk: () => run(async () => {
    const x = mats().find((m) => m.key === st.cdel); if (!x) return;
    await cloudDelete(x.cloud.pv, x.cloud);
    st.cloud[x.cloud.pv] = (st.cloud[x.cloud.pv] || []).filter((c) => c.id !== x.cloud.id);
    if (st.msel === x.key) st.msel = '';
    toast('削除しました');
  }),
  allowDel: async (v) => {
    const pid = st.view;
    try { await api('p/' + encodeURIComponent(pid) + '/write', { op: 'delete', path: 'media/allow/' + v }); st.allow[pid] = (st.allow[pid] || []).filter((a) => a.id !== v); toast('チームの許可を解除しました'); } catch (e) { toast(e.message || String(e)); }
    draw();
  },
  termsGo: (v) => { st.view = 'mine'; st.msel = ''; ACT.sel(v); },
  engine: (v) => { ls('ymb.engine', v); draw(); const q = document.querySelector('[data-in="ntq"],[data-in="wq"]'); if (q) q.focus(); },
  sel: (v) => {
    st.sel = v || ''; draw();
    const s = list().find((x) => x.id === st.sel), sc = scopeOf();
    if (!s || !s.terms || !logged()) return;
    if (!st.copies[tkey(sc, s.id)]) loadCopies(sc, s.id).then(draw, () => { st.copies[tkey(sc, s.id)] = []; draw(); });
    checkTerms(sc, s);
  },
  tab: (v) => { st.tab = v; draw(); },
  tabClose: (v) => {
    const i = st.tabsList.findIndex((t) => t.id === v), t = st.tabsList[i];
    if (t && t.web && t.made) call('mb_tab_close', { id: v }).catch(() => { });
    st.tabsList = st.tabsList.filter((x) => x.id !== v);
    if (st.tab === v) { const n = st.tabsList[i] || st.tabsList[i - 1]; st.tab = n ? n.id : 'home'; }
    draw();
  },
  cmp: (v) => {
    const sc = scopeOf(), L = st.copies[tkey(sc, st.sel)] || [], i = L.findIndex((c) => c.id === v);
    if (i < 0) return;
    openCompare(sc, st.sel, L[i + 1] ? L[i + 1].id : '', v);
  },
  termsSave: async (v) => {
    const s = list().find((x) => x.id === v), sc = scopeOf();
    if (!s || !s.terms || st.saving) return;
    if (DESK) { openWeb(s.terms, sc, s.id, true); return; }
    st.saving = v; draw();
    try {
      const j = await api('media/terms/fetch', { scope: sc, site: v, url: s.terms, save: true });
      delete st.chg[tkey(sc, v)]; saveChg();
      await Promise.all([loadCopies(sc, v), loadLatest(sc)]);
      if (!j.saved) toast('前の写しと同じです');
      else if (j.changed && j.last) { toast('規約が変わっていました'); openCompare(sc, v, j.last.id, j.copy.id); }
      else toast('規約の写しを保存しました');
    } catch (e) { toast(e.message); }
    st.saving = ''; draw();
  },
  add: () => { st.form = blank(); st.err = ''; st.dlg = 'add'; draw(); },
  edit: (v) => { const s = list().find((x) => x.id === v); if (!s) return; st.form = Object.assign({}, s, { kinds: s.kinds.slice() }); st.err = ''; st.dlg = 'edit'; draw(); },
  del: (v) => { st.sel = v; st.err = ''; st.dlg = 'del'; draw(); },
  rec: () => { st.rec = {}; st.err = ''; st.dlg = 'rec'; draw(); },
  menu: () => { st.dlg = 'menu'; draw(); },
  ...DESK_ACT(),
  close: () => { st.dlg = ''; st.err = ''; draw(); },
  shade: (v, e) => { if (e.target.classList.contains('shade')) ACT.close(); },
  delOk: () => run(async () => { await delSite(st.sel); st.sel = ''; toast('削除しました'); }),
  recOk: () => run(async () => {
    const now = Date.now(), L = list();
    const picks = Object.keys(st.rec).filter((k) => st.rec[k]).map((k) => RECOMMENDED[+k]).filter((r) => r && !hasSite(L, r.url));
    for (let i = 0; i < picks.length; i++) await saveSite(cleanSite(Object.assign({}, picks[i], { created: now + i }), newSiteId()));
    toast(picks.length + ' 件を追加しました');
  }),
};
async function submit() {
  const f = st.form, isNew = st.dlg === 'add';
  const s = cleanSite(Object.assign({}, f, { created: isNew ? Date.now() : f.created }), isNew ? newSiteId() : f.id);
  if (!s) { st.err = 'アドレスが正しくありません'; draw(); return; }
  if (isNew && hasSite(list(), s.url)) { st.err = 'このサイトはもう登録してあります'; draw(); return; }
  await run(async () => { await saveSite(s); toast(isNew ? '追加しました' : '保存しました'); });
  if (!st.err) ACT.sel(s.id);
}

document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-a]');
  if (!el || el.disabled) return;
  if (el.tagName === 'TR' && e.target.closest('a,button')) return;
  const fn = ACT[el.dataset.a];
  if (fn) { if (el.tagName === 'BUTTON') e.preventDefault(); fn(el.dataset.v, e); }
});
document.addEventListener('input', (e) => {
  const el = e.target, k = el.dataset && el.dataset.in;
  if (k === 'q' || k === 'tq') { st.q = el.value; if (k === 'tq' && DESK && st.tab !== 'home') st.tab = 'home'; if (k === 'tq' && !DESK && st.view === 'home') st.view = 'mine'; else if (k === 'tq' && st.view !== 'home' && !st.view.startsWith('m:') && !st.view.startsWith('dest:') && st.view !== 'star' && !st.view.startsWith('col:') && st.view !== 'mine' && !isProj(st.view)) st.view = DESK ? 'm:all' : 'mine'; draw(); }
  else if (k === 'f') st.form[el.name] = el.value;
  else if (k === 'fk') { const L = st.form.kinds.filter((x) => x !== el.value); if (el.checked) L.push(el.value); st.form.kinds = L; }
  else if (k === 'rec') { st.rec[el.value] = el.checked; draw(); }
  else if (k === 'fold') { st.fold = el.checked; draw(); }
  else if (k === 'dest') destToggle(el.value, el.checked);
});
document.addEventListener('change', (e) => {
  const el = e.target, k = el.dataset && el.dataset.ch; if (!k) return;
  const x = mats().find((m) => m.key === st.msel);
  if (k === 'dirSel') { call('mb_set_dir', { dir: el.value }).then((c) => { st.conf = c; toast('保存の場所を変えました'); draw(); }, (er) => { toast(String(er)); draw(); }); return; }
  if (k === 'upPv') { st.up.pv = el.value; return; }
  if (k === 'upSite') { st.up.site = el.value; return; }
  if (k === 'upf') { const f = Array.from(el.files || []); el.value = ''; if (f.length) upload(f); return; }
  if (k === 'rename') { call('mb_set_rename', { on: el.checked, tz: -new Date().getTimezoneOffset() }).then((c) => { st.conf = c; draw(); }, (er) => toast(String(er))); return; }
  if (!x) return;
  if (k === 'mtags') setMetaX(x, { tags: parseTags(el.value) });
  else if (k === 'mcol') setMetaX(x, { col: el.value.trim().slice(0, 40) });
  else if (k === 'mexp') setMetaX(x, { exp: el.value });
  else if (k === 'mallow') { allowSet(el.value, x, el.checked); return; }
  draw();
});
/** Web 版：クラウドの「Yahibo Media/<素材サイトの名前>」にアップロードする（横に素材の元の記録を置く） */
async function upload(files) {
  const pv = st.up.pv, [sc, sid] = (st.up.site || '').split('|'), s = sid ? siteIn(sc, sid) : null;
  st.dlg = ''; draw();
  try {
    if (!cloudUser(pv)) await cloudLogin(pv);
    const l = s ? (st.latest[sc] || {})[s.id] : null;
    const ctx = s ? { site: s.id, scope: sc, name: s.name, credit: s.credit || '', url: s.url, tid: l ? l.id : '', tat: l ? l.at : 0 } : null;
    let i = 0;
    for (const f of files) {
      i++;
      const pre = (files.length > 1 ? i + '/' + files.length + '：' : '') + f.name;
      toast(pre + ' をアップロードしています');
      const meta = ctx ? { v: 1, app: 'Yahibo Media Browser', name: f.name, url: '', page: s.url, at: Date.now(), size: f.size, site: ctx } : null;
      await cloudUpload(pv, folderName(s ? s.name : ''), f, meta, (a, b) => { if (b > 4 * 1048576) toast(pre + '：' + Math.round((a / b) * 100) + '%'); });
    }
    toast(files.length + ' 件をアップロードしました');
    st.view = 'cloud:' + pv;
    await loadCloud(pv);
  } catch (e) { const m = cloudErr(e, pv); if (m !== 'cancel') toast('アップロードできませんでした：' + m); }
}
/** チームの「使ってよい素材」に入れる・解除する（プロジェクトの media/allow/<名前と大きさから作った ID>） */
async function allowSet(pid, x, on) {
  const id = hashKey(dupKey(x.name, x.size)), path = 'media/allow/' + id;
  try {
    if (on) {
      const d = { name: x.name, size: x.size || 0, site: x.ctx.site || '', siteName: x.ctx.name || '', by: (st.acct && st.acct.name) || (me() && me().name) || '', at: Date.now() };
      await api('p/' + encodeURIComponent(pid) + '/write', { op: 'set', path, data: d });
      st.allow[pid] = (st.allow[pid] || []).filter((a) => a.id !== id).concat([Object.assign({ id }, d)]);
      toast('チームで使ってよい素材にしました');
    } else {
      await api('p/' + encodeURIComponent(pid) + '/write', { op: 'delete', path });
      st.allow[pid] = (st.allow[pid] || []).filter((a) => a.id !== id);
      toast('チームの許可を解除しました');
    }
  } catch (er) { toast(er.message || String(er)); }
  draw();
}
/* ---------- 一覧のまま試聴・波形のサムネイル（デスクトップ版） ---------- */
const OK = new Set();
async function srcOf(path) { if (!OK.has(path)) { await call('mb_listen', { path }); OK.add(path); } return convertFileSrc(path); }
let AU = null, hoverT = 0;
async function playPath(path, toggle) {
  try {
    if (AU && AU.dataset.p === path && toggle && !AU.paused) { AU.pause(); return; }
    const u = await srcOf(path);
    if (!AU) { AU = new Audio(); AU.volume = 0.8; }
    if (AU.dataset.p !== path) { AU.src = u; AU.dataset.p = path; }
    AU.currentTime = 0; await AU.play();
  } catch (e) { if (toggle) toast('再生できませんでした'); }
}
function stopPlay() { clearTimeout(hoverT); if (AU) AU.pause(); }
document.addEventListener('mouseover', (e) => {
  const tr = e.target.closest && e.target.closest('tr[data-au]'); if (!tr || tr.contains(e.relatedTarget)) return;
  clearTimeout(hoverT); hoverT = setTimeout(() => playPath(tr.dataset.au, false), 350);
});
document.addEventListener('mouseout', (e) => { const tr = e.target.closest && e.target.closest('tr[data-au]'); if (tr && !tr.contains(e.relatedTarget)) stopPlay(); });
const WF = new Map(), WQ = [];
let wfBusy = false, ACX = null;
function paintWf(c, pk) {
  const g = c.getContext('2d'); if (!g) return;
  const W = c.width, H = c.height, n = pk.length, bw = W / n, col = getComputedStyle(c).color || '#888';
  g.clearRect(0, 0, W, H); g.fillStyle = col;
  for (let i = 0; i < n; i++) { const v = Math.max(1, pk[i] * H); g.fillRect(i * bw + bw * 0.15, (H - v) / 2, Math.max(1, bw * 0.7), v); }
}
function wfFill() {
  if (!DESK) return;
  document.querySelectorAll('canvas[data-wf]').forEach((c) => {
    const p = c.dataset.wf, pk = WF.get(p);
    if (pk) { if (pk.length) paintWf(c, pk); return; }
    if (+c.dataset.sz > 40 * 1048576) { WF.set(p, []); return; }
    if (!WQ.includes(p)) WQ.push(p);
  });
  wfNext();
}
async function wfNext() {
  if (wfBusy || !WQ.length) return;
  wfBusy = true;
  const p = WQ.shift();
  try {
    const u = await srcOf(p), b = await (await fetch(u)).arrayBuffer();
    ACX = ACX || new (window.AudioContext || window.webkitAudioContext)();
    const a = await ACX.decodeAudioData(b), d = a.getChannelData(0), n = 48, step = Math.max(1, Math.floor(d.length / n)), pk = [];
    let mx = 0;
    for (let i = 0; i < n; i++) { let m = 0; for (let j = i * step, e = Math.min(d.length, j + step); j < e; j += 8) { const v = Math.abs(d[j]); if (v > m) m = v; } pk.push(m); if (m > mx) mx = m; }
    WF.set(p, pk.map((v) => (mx ? v / mx : 0)));
  } catch (e) { WF.set(p, []); }
  wfBusy = false;
  document.querySelectorAll('canvas[data-wf]').forEach((c) => { const pk = WF.get(c.dataset.wf); if (pk && pk.length) paintWf(c, pk); });
  if (WQ.length) setTimeout(wfNext, 30);
}
/* ---------- Matsuko Editor の「似た素材を探す」 ---------- */
const FIND_CAT = { music: 'm:music', se: 'm:se', image: 'm:visual', video: 'm:visual' };
const FIND_WORD = { music: 'フリー BGM', se: 'フリー 効果音', image: 'フリー素材 画像', video: 'フリー素材 動画' };
function applyFind(q) {
  if (!q || typeof q !== 'object') return;
  const kind = String(q.kind || ''), s = q.site ? siteIn(q.sc || 'me', String(q.site)) : null;
  st.q = String(q.q || '').slice(0, 60);
  if (DESK) {
    st.view = FIND_CAT[kind] || 'm:all'; st.msel = '';
    if (s && s.url) openWeb(s.url, q.sc || 'me', s.id);
    else openWeb(toUrl(((q.q || '') + ' ' + (FIND_WORD[kind] || 'フリー素材')).trim()), 'me', '');
  } else {
    st.view = 'mine'; st.kind = KINDS.some((k) => k.id === kind) ? kind : 'all';
    if (s) { st.sel = s.id; st.q = ''; }
  }
  draw();
}
async function takeFind() { if (!DESK) return; try { applyFind(await call('mb_take_find')); } catch (e) { } }
/** 保存先のチェック：見つけた同期フォルダーは、はじめて選んだときに保存先に足す */
function destToggle(key, on) {
  const L = (st.conf.dests || []).map((d) => Object.assign({}, d));
  if (key.startsWith('d:')) { const d = L.find((x) => x.id === key.slice(2)); if (d) d.on = on; }
  else {
    const path = key.slice(2), f = (st.conf.found || []).find((x) => x.path === path), d = L.find((x) => x.path === path);
    if (d) d.on = on;
    else if (f) L.push({ id: 'c' + newId(), name: f.name || CLOUD_NAMES[f.service] || f.service, path: f.path, kind: f.service, pid: '', on });
  }
  saveDests(L);
}
document.addEventListener('submit', (e) => {
  if (e.target.id === 'sf') { e.preventDefault(); submit(); return; }
  if (e.target.dataset.f === 'wq') {
    e.preventDefault();
    const a = e.target.querySelector('input'), u = toUrl(a.value);
    if (u) window.open(u, '_blank', 'noopener');
  }
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && st.dlg) ACT.close(); });

(async function start() {
  deskStart();
  if (!DESK) await cloudCfg(API);
  draw();
  try { await Promise.all([loadMine(), loadProjects(), loadAcct(), loadLatest('me'), loadDls(), loadConf(), loadLib()]); } catch (e) { st.err = e.message; }
  await loadLibs();
  if (!DESK) ['od', 'gd'].forEach((pv) => { if (cloudOn(pv) && cloudUser(pv)) loadCloud(pv); });
  await Promise.all(st.projects.map((p) => loadTeam(p.id).catch(() => { })));
  if (DESK && st.conf.rename) call('mb_set_rename', { on: true, tz: -new Date().getTimezoneOffset() }).catch(() => { });
  st.loading = false;
  /* はじめて開いたとき（自分の一覧が空）は、おすすめを出す */
  if (!st.mine.length && !ls('ymb.seen')) { ls('ymb.seen', '1'); st.rec = {}; st.dlg = 'rec'; }
  draw();
  /* Matsuko Editor の「違いを見る」：?cmp=一覧~サイト~前の写し~今の写し */
  const cmp = new URLSearchParams(location.search).get('cmp');
  if (cmp && logged()) {
    const [sc, site, a, b] = cmp.split('~');
    if (sc && site && b) { history.replaceState(null, '', location.pathname); openCompare(sc, site, a || '', b); }
  }
  /* Matsuko Editor の「似た素材を探す」：デスクトップ版は置いてある条件、Web 版は ?find= */
  const fd = new URLSearchParams(location.search).get('find');
  if (fd) { history.replaceState(null, '', location.pathname); try { applyFind(JSON.parse(fd)); } catch (e) { } }
  await takeFind();
  if (DESK) window.addEventListener('focus', takeFind);
})();
