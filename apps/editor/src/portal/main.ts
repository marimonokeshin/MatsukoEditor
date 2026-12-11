// Yahibo Studio Portal（docs/suite-plan.md）
// S1：アプリを開くホームと版の表示。S3：最近のプロジェクト、更新の確認とインストール
// 形は Creative Cloud 風（docs/mockups/suite-design/portal.html）。アプリはデスクトップ版と Web 版に分ける
import '@fontsource-variable/noto-sans-jp';
import './portal.css';
// タイトルバーと上の帯を一体にする
import '../titlebar.js';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { scenarioProjects, type Recent } from './recent';
import { h, when, thumb, ICON, logo } from './view';

export { h, when, thumb };

type Page = 'home' | 'apps' | 'projects' | 'update';
interface Avail { version: string; notes?: string | null; date?: string | null }
const st = {
  page: 'home' as Page,
  ver: '—',
  q: '',
  only: '' as '' | 'editor' | 'scenario',
  upd: { enabled: false, state: 'idle' as 'idle' | 'checking' | 'none' | 'found' | 'error' | 'installing', found: null as Avail | null, err: '', p: 0, ask: false },
  recent: [] as Recent[],
  cloud: null as CloudList | null,
};

/** クラウドの同期フォルダーのプロジェクトファイル（src-tauri/src/cloud.rs の cloud_projects） */
interface CloudProject { name: string; path: string; mt: number | null; size: number; locked_by: { user: string; host: string } | null; conflicts: number }
interface CloudList { dir: string | null; service: string | null; projects: CloudProject[] }
const SERVICE: Record<string, string> = { onedrive: 'OneDrive', gdrive: 'Google ドライブ', icloud: 'iCloud Drive', dropbox: 'Dropbox' };

interface App { id: string; name: string; sub: string; mark: string; cls: string; url?: string }
/** デスクトップ版（このパソコンに入っているもの） */
const DESK: App[] = [
  { id: 'editor', name: 'Matsuko Editor', sub: '動画編集', mark: 'M', cls: 'me' },
  { id: 'scenario', name: 'Scenario Writer', sub: '企画書・構成・絵コンテ・台本', mark: 'S', cls: 'sw' },
];
/** Web 版（ブラウザーで開くもの。アドレスは src-tauri/src/apps.rs の WEB_APPS と同じ） */
const WEB: App[] = [
  { id: 'editor-web', name: 'Matsuko Editor', sub: '動画編集（Web 版）', mark: 'M', cls: 'me', url: 'https://matsuko-editor.pages.dev/' },
  { id: 'scenario-web', name: 'Scenario Writer', sub: 'チームで共有（Web 版）', mark: 'S', cls: 'sw', url: 'https://yahibo-scenario-writer.pages.dev/' },
];

const hit = (s: string) => !st.q || s.toLowerCase().includes(st.q.toLowerCase());
const found = () => st.upd.state === 'found' && st.upd.found;

function appCard(a: App): string {
  const web = !!a.url;
  const stat = web
    ? '<span class="st" title="' + h(a.url || '') + '">' + h((a.url || '').replace(/^https:\/\/|\/$/g, '')) + '</span>'
    : found() ? '<span class="st up"><i></i>' + h(st.ver) + '・更新があります</span>' : '<span class="st"><i></i>' + h(st.ver) + (st.upd.state === 'none' ? '・最新' : '') + '</span>';
  return '<div class="app"><div class="hd"><span class="lg l ' + a.cls + (web ? ' web' : '') + '">' + a.mark + '</span><div class="grow"><div class="nm">' + h(a.name) + '</div><div class="ds">' + h(a.sub) + '</div></div></div>' +
    '<div class="ft">' + stat + '<button class="b' + (web ? '' : ' pri') + '" ' + (web ? 'data-web="' + h(a.url || '') + '"' : 'data-open="' + a.id + '"') + ' aria-label="' + h(a.name + (web ? '（Web 版）' : '')) + ' を開く">開く</button></div></div>';
}

function updNote(): string {
  if (!found()) return '';
  return '<div class="app note"><span class="lg po">↑</span><div><div style="font-weight:500">新しい版があります</div><div class="mu" style="font-size:12px">' + h(st.upd.found?.version || '') + '</div></div><button class="b" data-go="update" style="margin-left:12px">更新</button></div>';
}

function appSection(title: string, cat: string, list: App[], extra = ''): string {
  const xs = list.filter((a) => hit(a.name + a.sub));
  if (!xs.length && !extra) return '';
  return '<div class="sec"><h2>' + title + '</h2><span class="cat">' + cat + '</span></div><div class="apps">' + xs.map(appCard).join('') + extra + '</div>';
}

function files(max: number): string {
  const xs = st.recent.filter((r) => (!st.only || r.app === st.only) && hit(r.name));
  if (!xs.length) return '<div class="empty">' + (st.q ? '見つかりません' : 'まだありません') + '</div>';
  return '<div class="files">' + xs.slice(0, max).map((r) => {
    const i = st.recent.indexOf(r), ed = r.app === 'editor';
    return '<button class="file" data-r="' + i + '" title="' + h(ed ? r.dir || r.name : r.name) + '"><div class="th" style="background:' + thumb(r.name, r.app) + '"><span class="lg ' + (ed ? 'me' : 'sw') + '">' + (ed ? 'M' : 'S') + '</span>' +
      (r.pct != null ? '<span class="pg"><i style="width:' + r.pct + '%"></i></span>' : '') + '</div><div class="nm">' + h(r.name) + '</div><div class="mt">' + (ed ? 'Matsuko Editor' : 'Scenario Writer') + '・' + when(r.mt) + (r.pct != null ? '・' + r.pct + '%' : '') + '</div></button>';
  }).join('') + '</div>';
}

function cloud(max: number): string {
  const c = st.cloud;
  if (!c) return '';
  const cat = c.dir ? (c.service ? SERVICE[c.service] || c.service : 'フォルダー') : '';
  const head = '<div class="sec"><h2>クラウド</h2>' + (cat ? '<span class="cat" title="' + h(c.dir || '') + '">' + h(cat) + '</span>' : '') + '</div>';
  if (!c.dir) return head + '<div class="empty">保存先が選ばれていません</div>';
  const xs = c.projects.filter((p) => hit(p.name));
  if (!xs.length) return head + '<div class="empty">' + (st.q ? '見つかりません' : 'まだありません') + '</div>';
  return head + '<div class="files">' + xs.slice(0, max).map((p) => {
    const i = c.projects.indexOf(p);
    const who = p.locked_by ? (p.locked_by.user || '') + (p.locked_by.host ? '（' + p.locked_by.host + '）' : '') : '';
    return '<button class="file" data-pkg="' + i + '" title="' + h(p.path) + '"><div class="th" style="background:' + thumb(p.name, 'editor') + '"><span class="lg me">M</span>' +
      (p.locked_by || p.conflicts ? '<span class="cbs">' + (p.locked_by ? '<span class="cbadge" title="' + h(who + ' が編集中') + '">編集中</span>' : '') +
        (p.conflicts ? '<span class="cbadge wn" title="競合したコピー ' + p.conflicts + ' 件">競合 ' + p.conflicts + '</span>' : '') + '</span>' : '') + '</div>' +
      '<div class="nm">' + h(p.name) + '</div><div class="mt">' + (who ? h(who) + ' が編集中' : 'Matsuko Editor') + '・' + when(p.mt) + '</div></button>';
  }).join('') + '</div>';
}

function seg(): string {
  const b = (v: typeof st.only, t: string) => '<button data-only="' + v + '" aria-pressed="' + (st.only === v) + '">' + t + '</button>';
  return '<div class="seg" role="group" aria-label="アプリで絞り込む">' + b('', 'すべて') + b('editor', 'Matsuko Editor') + b('scenario', 'Scenario Writer') + '</div>';
}

function home(): string {
  return '<h1>ホーム</h1>' +
    appSection('アプリ', 'デスクトップ版', DESK, updNote()) +
    appSection('Web 版', 'ブラウザーで開く', WEB) +
    '<div class="sec"><h2>最近のプロジェクト</h2>' + seg() + '<button class="lk" data-go="projects">すべて表示</button></div>' + files(10) + cloud(10);
}

function apps(): string {
  return '<h1>アプリ</h1>' + appSection('デスクトップ版', 'このパソコンに入っているアプリ', DESK, updNote()) + appSection('Web 版', 'ブラウザーで開く', WEB);
}

function projects(): string {
  return '<h1>プロジェクト</h1><div class="sec">' + seg() + '</div>' + files(200) + cloud(500);
}

function update(): string {
  const u = st.upd;
  let t = '', ds = '今の版：' + h(st.ver), btn = '';
  if (!u.enabled) t = '更新の確認はできません';
  else if (u.state === 'checking') t = '確認中…';
  else if (u.state === 'none') { t = '最新の版です'; btn = '<button class="b" data-a="check">もう一度確認</button>'; }
  else if (u.state === 'error') { t = '確認できませんでした'; ds = h(u.err); btn = '<button class="b" data-a="check">もう一度確認</button>'; }
  else if (u.state === 'found' && u.found) { t = 'Alpha ' + h(u.found.version) + ' があります'; ds = '3 つのアプリがまとめて新しくなります'; btn = '<button class="b pri" data-a="install">すべて更新</button>'; }
  else if (u.state === 'installing') {
    const p = Math.round(u.p * 100);
    t = '更新しています… ' + p + '%';
    btn = '<span class="prog" role="progressbar" aria-label="更新の進み具合" aria-valuenow="' + p + '" aria-valuemin="0" aria-valuemax="100"><i style="width:' + p + '%"></i></span>';
  } else { t = '更新'; btn = '<button class="b" data-a="check">確認</button>'; }
  const next = u.state === 'found' && u.found ? h(st.ver) + ' → ' + h(u.found.version) : h(st.ver);
  const chip = u.state === 'found' ? '<span class="chip up">更新があります</span>' : u.state === 'none' ? '<span class="chip">最新</span>' : '';
  const rows = [['me', 'M', 'Matsuko Editor'], ['sw', 'S', 'Scenario Writer'], ['po', 'P', 'Yahibo Studio Portal']].map((a) =>
    '<div class="urow">' + (a[0] === 'po' ? logo('l', 'width:40px;height:40px') : '<span class="lg l ' + a[0] + '" style="width:40px;height:40px;font-size:20px">' + a[1] + '</span>') + '<div class="grow"><div class="nm">' + a[2] + '</div><div class="ds">' + next + '</div></div>' + chip + '</div>').join('');
  const notes = u.state === 'found' && u.found?.notes ? '<div class="sec"><h2>' + h(u.found.version) + ' の内容</h2></div><pre class="card notes">' + h(u.found.notes) + '</pre>' : '';
  return '<h1>更新</h1><div class="hero"><span class="lg l po">↑</span><div class="grow"><div class="t">' + t + '</div><div class="ds">' + ds + '</div></div>' + btn + '</div>' +
    '<div class="sec"><h2>入っているアプリ</h2></div><div class="card">' + rows + '</div>' + notes;
}

function ask(): string {
  if (!st.upd.ask) return '';
  return '<div class="ov"><div class="dlg" role="dialog" aria-modal="true" aria-labelledby="dlgT"><b id="dlgT">更新してアプリを再起動しますか？</b>' +
    '<p>Matsuko Editor・Scenario Writer・Yahibo Studio Portal をすべて閉じてから更新します。</p>' +
    '<div class="r"><button class="b" data-a="cancel">キャンセル</button><button class="b pri" data-a="go">更新する</button></div></div></div>';
}

function render(): void {
  const app = document.getElementById('app') as HTMLElement;
  const had = document.activeElement?.id === 'q';
  const nav = (id: Page, t: string) => '<button class="ni' + (st.page === id ? ' on' : '') + '"' + (st.page === id ? ' aria-current="page"' : '') + ' data-go="' + id + '">' + ICON[id] + t +
    (id === 'update' && found() ? '<span class="n" aria-label="新しい版があります">1</span>' : '') + '</button>';
  const body = st.page === 'home' ? home() : st.page === 'apps' ? apps() : st.page === 'projects' ? projects() : update();
  app.innerHTML =
    '<header class="top"><div class="hd">' + logo() + 'Yahibo Studio Portal</div><label class="srch">' + ICON.search +
    '<input id="q" type="search" placeholder="アプリ・プロジェクトを検索" aria-label="アプリ・プロジェクトを検索" value="' + h(st.q) + '"></label><div class="ver">版 ' + h(st.ver) + '</div></header>' +
    '<div class="body"><nav class="nav">' + nav('home', 'ホーム') + nav('apps', 'アプリ') + nav('projects', 'プロジェクト') + nav('update', '更新') +
    '<div class="nh">アプリ</div>' + DESK.map((a) => '<button class="na" data-open="' + a.id + '" title="' + h(a.name) + ' を開く"><span class="lg s ' + a.cls + '">' + a.mark + '</span>' + h(a.name) + '</button>').join('') +
    '<span class="sp"></span></nav><main class="cont">' + body + '</main></div>' + ask();
  (window as unknown as { MTB?: { init(e: Element | null): void } }).MTB?.init(app.querySelector('header.top'));
  if (had) { const q = document.getElementById('q') as HTMLInputElement; q.focus(); q.setSelectionRange(q.value.length, q.value.length); }
}

function check(): void {
  if (!st.upd.enabled) return;
  st.upd.state = 'checking'; render();
  invoke<Avail | null>('update_check').then((a) => {
    st.upd.found = a; st.upd.state = a ? 'found' : 'none'; render();
  }, (e) => { st.upd.state = 'error'; st.upd.err = String(e); render(); });
}

function loadCloud(): void {
  invoke<CloudList>('cloud_projects').then((c) => { st.cloud = c; render(); }, () => { st.cloud = null; });
}

function loadRecent(): void {
  invoke<{ dir: string; name: string; mt?: number | null }[]>('project_recent').catch(() => []).then((ed) => {
    const list: Recent[] = (ed || []).map((r) => ({ app: 'editor', name: r.name, dir: r.dir, mt: r.mt ?? null, pct: null }));
    st.recent = list.concat(scenarioProjects(localStorage)).sort((a, b) => (b.mt || 0) - (a.mt || 0));
    render();
  });
}

document.addEventListener('click', (e) => {
  const t = e.target as HTMLElement;
  const o = t.closest('[data-open]') as HTMLElement | null;
  if (o) { invoke('app_open', { name: o.dataset.open }).catch((x) => alert(String(x))); return; }
  const w = t.closest('[data-web]') as HTMLElement | null;
  if (w) { invoke('app_open_web', { url: w.dataset.web }).catch((x) => alert(String(x))); return; }
  const f = t.closest('[data-only]') as HTMLElement | null;
  if (f) { st.only = (f.dataset.only || '') as typeof st.only; render(); return; }
  const g = t.closest('[data-go]') as HTMLElement | null;
  if (g) { st.page = g.dataset.go as Page; render(); return; }
  const k = t.closest('[data-pkg]') as HTMLElement | null;
  if (k) {
    const x = st.cloud?.projects[+(k.dataset.pkg || 0)];
    if (x) invoke('app_open_package', { path: x.path }).catch((y) => alert(String(y)));
    return;
  }
  const r = t.closest('[data-r]') as HTMLElement | null;
  if (r) {
    const x = st.recent[+(r.dataset.r || 0)];
    if (!x) return;
    if (x.app === 'editor') invoke('app_open_project', { dir: x.dir }).catch((y) => alert(String(y)));
    else invoke('app_open', { name: 'scenario' }).catch((y) => alert(String(y)));
    return;
  }
  const a = (t.closest('[data-a]') as HTMLElement | null)?.dataset.a;
  if (a === 'check') check();
  else if (a === 'install') { st.upd.ask = true; render(); (document.querySelector('[data-a="go"]') as HTMLElement | null)?.focus(); }
  else if (a === 'cancel') { st.upd.ask = false; render(); }
  else if (a === 'go') {
    st.upd.ask = false; st.upd.state = 'installing'; st.upd.p = 0; render();
    invoke('update_install').catch((x) => { st.upd.state = 'error'; st.upd.err = String(x); render(); });
  }
});
document.addEventListener('input', (e) => {
  const t = e.target as HTMLInputElement;
  if (t.id === 'q') { st.q = t.value; render(); }
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && st.upd.ask) { st.upd.ask = false; render(); } });

listen<{ p: number; done?: boolean }>('update-progress', (e) => { if (st.upd.state === 'installing') { st.upd.p = e.payload.p; render(); } }).catch(() => {});
/* ほかの窓（Scenario Writer）が保存したら、一覧を取り直す */
addEventListener('storage', () => loadRecent());
addEventListener('focus', () => { loadRecent(); loadCloud(); });

Promise.all([invoke<{ enabled: boolean; current: string }>('update_info').catch(() => null)]).then(([info]) => {
  if (info) { st.ver = info.current; st.upd.enabled = info.enabled; }
  render(); loadRecent(); loadCloud(); check();
});
