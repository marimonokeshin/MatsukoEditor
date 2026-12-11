// Yahibo Studio Portal の Web 版
// - Yahibo Studio のサイト（marimonokeshin/Yahibostudio）の /app/ に置く。docs/web-suite-plan.md
//   同じサイトの /scenario/・/editor/・/downloads/ と、ログイン（localStorage の ysw.team）・API（/api/）を共有する
// - アプリ：Web 版を開く。デスクトップ版はダウンロード
// - プロジェクト：サーバーの Scenario Writer のプロジェクト。作る・招待コードで参加・開く
import './portal.css';
import './web.css';
import { h, when, thumb, ICON, logo } from './view';
import { sortProjects, filterProjects, thumbBg, folderLink, folderService, type WebProject } from './webdata';
import { parseLib, sorted as sortedLib } from '../core/webLib';
import { welcome, wlSteps, wlStart, wlMove, WKEY, HELP_BTN, type WStep } from './welcome';

type Page = 'home' | 'apps' | 'projects';
interface Id { pid: string; tok: string; name?: string; email?: string; ms?: boolean }
interface Cfg { ok?: boolean; clientId?: string; ws?: boolean }

const SW = new URL('../scenario/', location.href).href;
const API = new URL('../api/', location.href).href;
const EDITOR = new URL('../editor/', location.href).href;
const DOWNLOAD = new URL('../downloads/', location.href).href;
const GUIDE = new URL('../guide/', location.href).href;

const st = {
  page: 'home' as Page,
  q: '',
  srv: 'checking' as 'checking' | 'none' | 'ok',
  cfg: {} as Cfg,
  list: [] as WebProject[],
  loading: false,
  dlg: '' as '' | 'new' | 'join' | 'folder',
  fpj: '',
  err: '',
  busy: false,
  wl: '' as WStep | '',
};

function rnd(n: number): string {
  const c = 'abcdefghijkmnpqrstuvwxyz23456789', a = new Uint8Array(n);
  crypto.getRandomValues(a);
  let s = '';
  for (let i = 0; i < n; i++) s += c[a[i] % c.length];
  return s;
}

/* この端末の人（Scenario Writer の team.js と同じ保存場所） */
function me(): Id {
  let id: Id | null = null;
  try { id = JSON.parse(localStorage.getItem('ysw.team') || 'null'); } catch { /* なし */ }
  if (!id || !id.pid || !id.tok) {
    id = { pid: 'u' + rnd(15), tok: rnd(32), name: '' };
    try { localStorage.setItem('ysw.team', JSON.stringify(id)); } catch { /* 保存できない */ }
  }
  return id;
}

async function api<T>(path: string, body?: unknown): Promise<T> {
  const id = me();
  const o: RequestInit = { method: body ? 'POST' : 'GET', headers: { 'x-pid': id.pid, 'x-tok': id.tok }, cache: 'no-store' };
  if (body) { (o.headers as Record<string, string>)['content-type'] = 'application/json'; o.body = JSON.stringify(body); }
  const r = await fetch(API + path, o);
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((j as { error?: string }).error || 'HTTP ' + r.status);
  return j as T;
}

interface App { name: string; sub: string; mark: string; cls: string; url: string; web: boolean }
const WEB: App[] = [
  { name: 'Scenario Writer', sub: '企画書・構成・絵コンテ・台本', mark: 'S', cls: 'sw', url: SW, web: true },
  { name: 'Matsuko Editor', sub: '動画編集', mark: 'M', cls: 'me', url: EDITOR, web: true },
];
const DESK: App[] = [
  { name: 'Matsuko Editor', sub: 'Windows・Mac・Linux（Scenario Writer・Yahibo Studio Portal つき）', mark: 'M', cls: 'me', url: DOWNLOAD, web: false },
];

const hit = (s: string) => !st.q || s.toLowerCase().includes(st.q.toLowerCase());

function appCard(a: App): string {
  const host = a.url.replace(/^https?:\/\/|\/$/g, '');
  return '<div class="app"><div class="hd"><span class="lg l ' + a.cls + (a.web ? ' web' : '') + '">' + a.mark + '</span><div class="grow"><div class="nm">' + h(a.name) + '</div><div class="ds">' + h(a.sub) + '</div></div></div>' +
    '<div class="ft"><span class="st" title="' + h(a.url) + '">' + h(host) + '</span>' +
    '<a class="b' + (a.web ? ' pri' : '') + '" href="' + h(a.url) + '" aria-label="' + h(a.name + (a.web ? ' を開く' : ' をダウンロード')) + '">' + (a.web ? '開く' : 'ダウンロード') + '</a></div></div>';
}

function appSection(title: string, cat: string, list: App[]): string {
  const xs = list.filter((a) => hit(a.name + a.sub));
  if (!xs.length) return '';
  return '<div class="sec"><h2>' + title + '</h2><span class="cat">' + cat + '</span></div><div class="apps">' + xs.map(appCard).join('') + '</div>';
}

function projActs(): string {
  if (st.srv !== 'ok') return '';
  return '<span class="acts"><button class="b" data-a="join">招待コードで参加</button><button class="b pri" data-a="new">新規プロジェクト</button></span>';
}

function files(max: number): string {
  if (st.srv === 'checking' || st.loading && !st.list.length) return '<div class="empty">読み込み中…</div>';
  if (st.srv === 'none') return '<div class="empty">サーバーにつながりません</div>';
  const xs = filterProjects(st.list, st.q);
  if (!xs.length) return '<div class="empty">' + (st.q ? '見つかりません' : 'まだありません') + '</div>';
  return '<div class="files">' + xs.slice(0, max).map((p) => {
    // チームの共有フォルダー（段階 3）：開く（メンバー）・リンクを決める（管理者）
    const f = folderLink(p), admin = p.roles.includes('管理者');
    const fb = (f ? '<a class="fbtn" href="' + h(f) + '" target="_blank" rel="noopener noreferrer" title="' + h(folderService(f)) + ' を開く" aria-label="' + h(folderService(f)) + ' を開く">' + ICON.folder + '</a>' : '') +
      (admin ? '<button class="fbtn" data-folder="' + h(p.id) + '" title="共有フォルダーのリンク" aria-label="共有フォルダーのリンク">' + ICON.link + '</button>' : '');
    return '<div class="fw"><a class="file" href="' + h(SW + '?p=' + encodeURIComponent(p.id)) + '" title="' + h(p.name) + '"><div class="th" style="background:' + h(thumbBg(p, thumb(p.name, 'editor'))) + '"><span class="lg sw">S</span>' +
      '<span class="mem" aria-label="メンバー ' + p.members + ' 人">' + p.members + ' 人</span></div><div class="nm">' + h(p.name) + '</div><div class="mt">' + h(p.roles.join('・') || '—') + '・' + when(p.edited || p.created) + '</div></a>' +
      (fb ? '<span class="fbs">' + fb + '</span>' : '') + '</div>';
  }).join('') + '</div>';
}

/* Matsuko Editor のブラウザ版（同じサイトの /editor/）が、このブラウザに保存したプロジェクト（core/webLib.ts）。?open=ID で開く */
function edList() {
  let s: string | null = null;
  try { s = localStorage.getItem('matsuko.web.projects'); } catch { s = null; }
  if (!s) return [];
  const k = st.q.trim().toLowerCase();
  return sortedLib(parseLib(s)).filter((e) => e.at && (!k || (e.name || '').toLowerCase().includes(k)));
}
function edFiles(max: number): string {
  const xs = edList();
  if (!xs.length) return '';
  return '<div class="sec"><span class="cat">Matsuko Editor（このブラウザ）</span></div><div class="files">' + xs.slice(0, max).map((e) => {
    const nm = e.name || '無題のプロジェクト';
    const bg = e.thumb && /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(e.thumb) ? 'url(' + e.thumb + ') center/cover no-repeat' : thumb(nm, 'editor');
    return '<a class="file" href="' + h(EDITOR + '?open=' + encodeURIComponent(e.id)) + '" title="' + h(nm) + '"><div class="th" style="background:' + h(bg) + '"><span class="lg me">M</span></div><div class="nm">' + h(nm) + '</div><div class="mt">' + when(e.at) + '</div></a>';
  }).join('') + '</div>';
}

function home(): string {
  return '<h1>ホーム</h1>' + appSection('アプリ', 'Web 版', WEB) +
    '<div class="sec"><h2>プロジェクト</h2><span class="cat">Scenario Writer</span>' + projActs() + (st.list.length > 8 ? '<button class="lk" data-go="projects">すべて表示</button>' : '') + '</div>' + files(8) + edFiles(8) +
    appSection('デスクトップ版', 'ダウンロード', DESK);
}

function apps(): string {
  return '<h1>アプリ</h1>' + appSection('Web 版', 'ブラウザーで開く', WEB) + appSection('デスクトップ版', 'ダウンロード', DESK);
}

function projects(): string {
  return '<h1>プロジェクト</h1><div class="sec"><span class="cat">Scenario Writer</span>' + projActs() + '</div>' + files(500) + edFiles(500);
}

function account(): string {
  if (st.srv !== 'ok') return '';
  const id = me();
  if (id.ms) return '<span class="who" title="' + h(id.email || '') + '">' + h(id.name || id.email || '') + '</span><button class="b" data-a="logout">ログアウト</button>';
  if (!st.cfg.clientId) return '';
  return '<button class="b" data-a="login">ログイン</button>';
}

function dialog(): string {
  if (!st.dlg) return '';
  if (st.dlg === 'folder') {
    const p = st.list.find((x) => x.id === st.fpj);
    return '<div class="ov"><form class="dlg" role="dialog" aria-modal="true" aria-labelledby="dlgT" data-f="folder"><b id="dlgT">共有フォルダーのリンク</b>' +
      '<label class="fl">' + h(p ? p.name : '') + '<input id="f1" type="url" maxlength="600" autocomplete="off" placeholder="https://" value="' + h(p ? folderLink(p) : '') + '"></label>' +
      '<p class="er" role="alert">' + h(st.err) + '</p>' +
      '<div class="r"><button type="button" class="b" data-a="cancel">キャンセル</button><button class="b pri"' + (st.busy ? ' disabled' : '') + '>保存</button></div></form></div>';
  }
  const id = me(), isNew = st.dlg === 'new';
  return '<div class="ov"><form class="dlg" role="dialog" aria-modal="true" aria-labelledby="dlgT" data-f="' + st.dlg + '"><b id="dlgT">' + (isNew ? '新規プロジェクト' : 'プロジェクトに参加') + '</b>' +
    (isNew ? '<label class="fl">プロジェクト名<input id="f1" required maxlength="80" value="新しいプロジェクト"></label>' : '<label class="fl">招待コード<input id="f1" required maxlength="6" autocomplete="off" autocapitalize="characters"></label>') +
    '<label class="fl">表示名<input id="f2" required maxlength="80" value="' + h(id.name || '') + '"></label>' +
    '<p class="er" role="alert">' + h(st.err) + '</p>' +
    '<div class="r"><button type="button" class="b" data-a="cancel">キャンセル</button><button class="b pri"' + (st.busy ? ' disabled' : '') + '>' + (isNew ? '作成' : '参加する') + '</button></div></form></div>';
}

/* PWA：ブラウザがインストールできると知らせたら「インストール」を出す（インストールしたあとや、アプリとして開いているときは出ない） */
type InstallEv = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> };
let INST: InstallEv | null = null;

/* ようこそ画面（welcome.ts） */
const saved = (): string | null => { try { return localStorage.getItem(WKEY); } catch { return 'x'; } };
const keep = (v: string) => { try { localStorage.setItem(WKEY, v); } catch { /* 保存できない */ } };
const standalone = () => matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
const ios = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
const canLogin = () => (st.srv === 'ok' && !!st.cfg.clientId) || !!me().ms;
const steps = () => wlSteps(canLogin());
function wlDlg(): string {
  if (!st.wl) return '';
  const ss = steps();
  if (!ss.includes(st.wl)) st.wl = ss[ss.length - 1];
  return welcome({ step: st.wl, steps: ss, user: me(), inst: !!INST, standalone: standalone(), ios: ios(), guide: GUIDE, download: DOWNLOAD });
}
function wlClose(): void { st.wl = ''; keep('done'); render(); }
function wlGo(s: WStep | ''): void {
  if (!s) { wlClose(); return; }
  st.wl = s; render();
  (document.querySelector('.wl .wl-f .b:last-child') as HTMLElement | null)?.focus();
}
addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); INST = e as InstallEv; render(); });
addEventListener('appinstalled', () => { INST = null; render(); });

function render(): void {
  const app = document.getElementById('app') as HTMLElement;
  const had = document.activeElement?.id === 'q';
  const nav = (id: Page, t: string) => '<button class="ni' + (st.page === id ? ' on' : '') + '"' + (st.page === id ? ' aria-current="page"' : '') + ' data-go="' + id + '">' + ICON[id] + '<span>' + t + '</span></button>';
  const body = st.page === 'home' ? home() : st.page === 'apps' ? apps() : projects();
  app.innerHTML =
    '<header class="top"><div class="hd">' + logo() + '<span class="tt">Yahibo Studio Portal</span></div><label class="srch">' + ICON.search +
    '<input id="q" type="search" placeholder="アプリ・プロジェクトを検索" aria-label="アプリ・プロジェクトを検索" value="' + h(st.q) + '"></label><div class="ver acc">' + (INST ? '<button class="b" data-a="install">インストール</button>' : '') + account() + HELP_BTN + '</div></header>' +
    '<div class="body"><nav class="nav">' + nav('home', 'ホーム') + nav('apps', 'アプリ') + nav('projects', 'プロジェクト') +
    '<div class="nh">Web 版</div>' + WEB.map((a) => '<a class="na" href="' + h(a.url) + '" title="' + h(a.name) + ' を開く"><span class="lg s ' + a.cls + '">' + a.mark + '</span>' + h(a.name) + '</a>').join('') +
    '<span class="sp"></span></nav><main class="cont">' + body + '</main></div>' + dialog() + wlDlg();
  if (had) { const q = document.getElementById('q') as HTMLInputElement; q.focus(); q.setSelectionRange(q.value.length, q.value.length); }
}

async function load(): Promise<void> {
  st.loading = true;
  try {
    const j = await api<{ projects: WebProject[] }>('projects');
    st.list = sortProjects(j.projects || []);
  } catch { /* そのまま */ }
  st.loading = false;
  render();
}

async function start(): Promise<void> {
  st.wl = wlStart(saved(), location.search);
  render();
  try {
    const r = await fetch(API + 'ping', { cache: 'no-store' });
    st.cfg = (await r.json()) as Cfg;
    st.srv = r.ok && st.cfg.ok ? 'ok' : 'none';
  } catch { st.srv = 'none'; }
  render();
  if (st.srv === 'ok') load();
}

function openDlg(k: 'new' | 'join' | 'folder'): void {
  st.dlg = k; st.err = ''; st.busy = false; render();
  (document.getElementById('f1') as HTMLInputElement | null)?.focus();
}

document.addEventListener('click', (e) => {
  const t = e.target as HTMLElement;
  const g = t.closest('[data-go]') as HTMLElement | null;
  if (g) { st.page = g.dataset.go as Page; render(); return; }
  if (t.classList.contains('wl-ov')) { wlClose(); return; }
  const fd = t.closest('[data-folder]') as HTMLElement | null;
  if (fd) { e.preventDefault(); st.fpj = fd.dataset.folder || ''; openDlg('folder'); return; }
  const a = (t.closest('[data-a]') as HTMLElement | null)?.dataset.a;
  if (a === 'new' || a === 'join') openDlg(a);
  else if (a === 'cancel') { st.dlg = ''; render(); }
  else if (a === 'install' && INST) { const ev = INST; INST = null; render(); ev.prompt().catch(() => null); }
  else if (a === 'wl-open') wlGo('intro');
  else if (a === 'wl-close') wlClose();
  else if (a === 'wl-next' && st.wl) wlGo(wlMove(steps(), st.wl, 1));
  else if (a === 'wl-back' && st.wl) wlGo(wlMove(steps(), st.wl, -1));
  else if (a === 'wl-login') { keep('login'); location.href = SW + '?login=1&ret=' + encodeURIComponent(location.pathname); }
  else if (a === 'login') location.href = SW + '?login=1&ret=' + encodeURIComponent(location.pathname);
  else if (a === 'logout') {
    api('logout', {}).catch(() => null).then(() => {
      try { localStorage.setItem('ysw.team', JSON.stringify({ pid: 'u' + rnd(15), tok: rnd(32), name: '' })); } catch { /* 保存できない */ }
      st.list = []; render(); load();
    });
  }
});
document.addEventListener('submit', (e) => {
  const f = (e.target as HTMLElement).closest('form[data-f]') as HTMLFormElement | null;
  if (!f) return;
  e.preventDefault();
  if (f.dataset.f === 'folder') {
    const url = (document.getElementById('f1') as HTMLInputElement).value.trim();
    st.busy = true; st.err = ''; render();
    api<{ folder: string | null }>('projects/' + encodeURIComponent(st.fpj) + '/folder', { url }).then((j) => {
      const p = st.list.find((x) => x.id === st.fpj);
      if (p) { if (j.folder) p.folder = j.folder; else delete p.folder; }
      st.busy = false; st.dlg = ''; render();
    }, (x: Error) => { st.busy = false; st.err = x.message; render(); });
    return;
  }
  const v1 = (document.getElementById('f1') as HTMLInputElement).value.trim();
  const v2 = (document.getElementById('f2') as HTMLInputElement).value.trim();
  if (!v1 || !v2) return;
  st.busy = true; st.err = ''; render();
  // 新しいプロジェクトは、空の内容で、付けた名前を番組名にして始める（Scenario Writer の new=1・t=）
  const go = (id: string) => { location.href = SW + '?p=' + encodeURIComponent(id) + (f.dataset.f === 'new' ? '&new=1&t=' + encodeURIComponent(v1) : ''); };
  const p = f.dataset.f === 'new' ? api<{ id: string }>('projects', { name: v1, me: v2 }) : api<{ id: string }>('join', { code: v1.toUpperCase(), name: v2 });
  p.then((j) => go(j.id), (x: Error) => { st.busy = false; st.err = x.message; render(); });
});
document.addEventListener('input', (e) => {
  const t = e.target as HTMLInputElement;
  if (t.id === 'q') { st.q = t.value; render(); }
});
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if (st.dlg) { st.dlg = ''; render(); } else if (st.wl) wlClose();
});
addEventListener('focus', () => { if (st.srv === 'ok') load(); });

start();
