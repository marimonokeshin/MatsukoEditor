// Yahibo Portal（docs/suite-plan.md）
// S1：アプリを開くホームと版の表示。S3：最近のプロジェクト、更新の確認とインストール
// 形は Creative Cloud 風（docs/mockups/suite-design/portal.html）。アプリはデスクトップ版と Web 版に分ける
import '@fontsource-variable/noto-sans-jp';
import './portal.css';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { scenarioProjects, type Recent } from './recent';

type Page = 'home' | 'apps' | 'projects' | 'update';
interface Avail { version: string; notes?: string | null; date?: string | null }
const st = {
  page: 'home' as Page,
  ver: '—',
  q: '',
  only: '' as '' | 'editor' | 'scenario',
  upd: { enabled: false, state: 'idle' as 'idle' | 'checking' | 'none' | 'found' | 'error' | 'installing', found: null as Avail | null, err: '', p: 0, ask: false },
  recent: [] as Recent[],
};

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

export function h(s: string): string {
  return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string);
}

export function when(ms: number | null | undefined, now = Date.now()): string {
  if (!ms) return '—';
  const d = new Date(ms), n = new Date(now);
  const hm = String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(n) - day(d)) / 86400000);
  if (diff === 0) return '今日 ' + hm;
  if (diff === 1) return '昨日 ' + hm;
  if (d.getFullYear() === n.getFullYear()) return d.getMonth() + 1 + '/' + d.getDate();
  return d.getFullYear() + '/' + (d.getMonth() + 1) + '/' + d.getDate();
}

/** プロジェクトのサムネイルの色（名前から決める） */
export function thumb(name: string, app: Recent['app']): string {
  if (app === 'scenario') return 'linear-gradient(135deg,#ecebf0,#cfcfd8)';
  let x = 0;
  for (const c of name) x = (x * 31 + c.charCodeAt(0)) >>> 0;
  const hue = [214, 262, 160, 24, 190, 330][x % 6];
  return 'linear-gradient(135deg,hsl(' + hue + ' 42% 34%),hsl(' + hue + ' 46% 16%))';
}

const ICON: Record<string, string> = {
  home: '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M3 9l7-6 7 6v8H12v-5H8v5H3z"/></svg>',
  apps: '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><rect x="3" y="3" width="6" height="6" rx="1.5"/><rect x="11" y="3" width="6" height="6" rx="1.5"/><rect x="3" y="11" width="6" height="6" rx="1.5"/><rect x="11" y="11" width="6" height="6" rx="1.5"/></svg>',
  projects: '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M5 2h7l4 4v12H5z"/><path d="M12 2v4h4"/></svg>',
  update: '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M16 10a6 6 0 1 1-2-4.5"/><path d="M16 3v4h-4"/></svg>',
  search: '<svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><circle cx="9" cy="9" r="5.5"/><path d="M13 13l4 4"/></svg>',
};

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

function seg(): string {
  const b = (v: typeof st.only, t: string) => '<button data-only="' + v + '" aria-pressed="' + (st.only === v) + '">' + t + '</button>';
  return '<div class="seg" role="group" aria-label="アプリで絞り込む">' + b('', 'すべて') + b('editor', 'Matsuko Editor') + b('scenario', 'Scenario Writer') + '</div>';
}

function home(): string {
  return '<h1>ホーム</h1>' +
    appSection('アプリ', 'デスクトップ版', DESK, updNote()) +
    appSection('Web 版', 'ブラウザーで開く', WEB) +
    '<div class="sec"><h2>最近のプロジェクト</h2>' + seg() + '<button class="lk" data-go="projects">すべて表示</button></div>' + files(10);
}

function apps(): string {
  return '<h1>アプリ</h1>' + appSection('デスクトップ版', 'このパソコンに入っているアプリ', DESK, updNote()) + appSection('Web 版', 'ブラウザーで開く', WEB);
}

function projects(): string {
  return '<h1>プロジェクト</h1><div class="sec">' + seg() + '</div>' + files(200);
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
  const rows = [['me', 'M', 'Matsuko Editor'], ['sw', 'S', 'Scenario Writer'], ['po', 'P', 'Yahibo Portal']].map((a) =>
    '<div class="urow"><span class="lg l ' + a[0] + '" style="width:40px;height:40px;font-size:20px">' + a[1] + '</span><div class="grow"><div class="nm">' + a[2] + '</div><div class="ds">' + next + '</div></div>' + chip + '</div>').join('');
  const notes = u.state === 'found' && u.found?.notes ? '<div class="sec"><h2>' + h(u.found.version) + ' の内容</h2></div><pre class="card notes">' + h(u.found.notes) + '</pre>' : '';
  return '<h1>更新</h1><div class="hero"><span class="lg l po">↑</span><div class="grow"><div class="t">' + t + '</div><div class="ds">' + ds + '</div></div>' + btn + '</div>' +
    '<div class="sec"><h2>入っているアプリ</h2></div><div class="card">' + rows + '</div>' + notes;
}

function ask(): string {
  if (!st.upd.ask) return '';
  return '<div class="ov"><div class="dlg" role="dialog" aria-modal="true" aria-labelledby="dlgT"><b id="dlgT">更新してアプリを再起動しますか？</b>' +
    '<p>Matsuko Editor・Scenario Writer・Yahibo Portal をすべて閉じてから更新します。</p>' +
    '<div class="r"><button class="b" data-a="cancel">キャンセル</button><button class="b pri" data-a="go">更新する</button></div></div></div>';
}

function render(): void {
  const app = document.getElementById('app') as HTMLElement;
  const had = document.activeElement?.id === 'q';
  const nav = (id: Page, t: string) => '<button class="ni' + (st.page === id ? ' on' : '') + '"' + (st.page === id ? ' aria-current="page"' : '') + ' data-go="' + id + '">' + ICON[id] + t +
    (id === 'update' && found() ? '<span class="n" aria-label="新しい版があります">1</span>' : '') + '</button>';
  const body = st.page === 'home' ? home() : st.page === 'apps' ? apps() : st.page === 'projects' ? projects() : update();
  app.innerHTML =
    '<header class="top"><div class="hd"><span class="lg po">P</span>Yahibo Portal</div><label class="srch">' + ICON.search +
    '<input id="q" type="search" placeholder="アプリ・プロジェクトを検索" aria-label="アプリ・プロジェクトを検索" value="' + h(st.q) + '"></label><div class="ver">版 ' + h(st.ver) + '</div></header>' +
    '<div class="body"><nav class="nav">' + nav('home', 'ホーム') + nav('apps', 'アプリ') + nav('projects', 'プロジェクト') + nav('update', '更新') +
    '<div class="nh">アプリ</div>' + DESK.map((a) => '<button class="na" data-open="' + a.id + '" title="' + h(a.name) + ' を開く"><span class="lg s ' + a.cls + '">' + a.mark + '</span>' + h(a.name) + '</button>').join('') +
    '<span class="sp"></span></nav><main class="cont">' + body + '</main></div>' + ask();
  if (had) { const q = document.getElementById('q') as HTMLInputElement; q.focus(); q.setSelectionRange(q.value.length, q.value.length); }
}

function check(): void {
  if (!st.upd.enabled) return;
  st.upd.state = 'checking'; render();
  invoke<Avail | null>('update_check').then((a) => {
    st.upd.found = a; st.upd.state = a ? 'found' : 'none'; render();
  }, (e) => { st.upd.state = 'error'; st.upd.err = String(e); render(); });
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
addEventListener('focus', () => loadRecent());

Promise.all([invoke<{ enabled: boolean; current: string }>('update_info').catch(() => null)]).then(([info]) => {
  if (info) { st.ver = info.current; st.upd.enabled = info.enabled; }
  render(); loadRecent(); check();
});
