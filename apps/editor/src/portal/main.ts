// Yahibo Portal（docs/suite-plan.md）
// S1：アプリを開くホームと版の表示。S3：最近のプロジェクト、更新の確認とインストール
import '@fontsource-variable/noto-sans-jp';
import './portal.css';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { scenarioProjects, type Recent } from './recent';

type Page = 'home' | 'update';
interface Avail { version: string; notes?: string | null; date?: string | null }
const st = {
  page: 'home' as Page,
  ver: '—',
  upd: { enabled: false, state: 'idle' as 'idle' | 'checking' | 'none' | 'found' | 'error' | 'installing', found: null as Avail | null, err: '', p: 0, notes: false, ask: false },
  recent: [] as Recent[],
};

const APPS = [
  { id: 'editor', name: 'Matsuko Editor', sub: '動画編集', mark: 'M', cls: 'me' },
  { id: 'scenario', name: 'Scenario Writer', sub: '企画書・構成・絵コンテ・台本', mark: 'S', cls: 'sw' },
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

function progress(r: Recent): string {
  if (r.pct == null) return '<span class="mu">—</span>';
  const cls = r.pct >= 100 ? 'ok' : r.pct > 0 ? 'wn' : '';
  const t = r.pct >= 100 ? '完了' : r.pct > 0 ? '作業中 ' + r.pct + '%' : '未着手';
  return '<span class="pill ' + cls + '">' + t + '</span>';
}

function updCard(): string {
  const u = st.upd;
  if (!u.enabled) return '<div class="upd"><span class="lg po">↑</span><div class="tx"><b>更新の確認はできません</b><div class="mu">今の版：' + h(st.ver) + '</div></div></div>';
  let title = '', sub = '今の版：' + h(st.ver) + '（Matsuko Editor・Scenario Writer・Yahibo Portal）', btns = '';
  if (u.state === 'checking') title = '確認中…';
  else if (u.state === 'none') { title = '最新の版です'; btns = '<button class="b" data-a="check">もう一度確認</button>'; }
  else if (u.state === 'error') { title = '確認できませんでした'; sub = h(u.err); btns = '<button class="b" data-a="check">もう一度確認</button>'; }
  else if (u.state === 'found' && u.found) {
    title = 'Alpha ' + h(u.found.version) + ' があります';
    btns = (u.found.notes ? '<button class="b" data-a="notes" aria-expanded="' + u.notes + '">変更点</button>' : '') + '<button class="b pri" data-a="install">更新する</button>';
  } else if (u.state === 'installing') {
    title = '更新しています… ' + Math.round(u.p * 100) + '%';
    btns = '<span class="prog" role="progressbar" aria-label="更新の進み具合" aria-valuenow="' + Math.round(u.p * 100) + '" aria-valuemin="0" aria-valuemax="100"><i style="width:' + Math.round(u.p * 100) + '%"></i></span>';
  } else { title = '更新'; btns = '<button class="b" data-a="check">確認</button>'; }
  const notes = u.state === 'found' && u.notes && u.found?.notes ? '<pre class="notes">' + h(u.found.notes) + '</pre>' : '';
  return '<div class="upd"><span class="lg po">↑</span><div class="tx"><b>' + title + '</b><div class="mu">' + sub + '</div></div>' + btns + '</div>' + notes;
}

function home(): string {
  const rows = st.recent.slice(0, 8).map((r, i) =>
    '<button class="lr" data-r="' + i + '" title="' + h(r.app === 'editor' ? r.dir || r.name : r.name) + '"><span class="lg s ' + (r.app === 'editor' ? 'me' : 'sw') + '">' + (r.app === 'editor' ? 'M' : 'S') + '</span><span class="nm">' + h(r.name) + '</span><span>' + (r.app === 'editor' ? 'Matsuko Editor' : 'Scenario Writer') + '</span><span class="mu">' + when(r.mt) + '</span><span>' + progress(r) + '</span></button>').join('');
  return '<h1>ホーム</h1><div class="cards">' +
    APPS.map((a) =>
      '<div class="card"><span class="big ' + a.cls + '">' + a.mark + '</span><div class="tx"><b>' + h(a.name) + '</b><div class="mu">' + h(a.sub) + '</div></div>' +
      '<button class="b pri" data-open="' + a.id + '" aria-label="' + h(a.name) + ' を開く">開く</button></div>').join('') +
    '</div><h2>最近のプロジェクト</h2><div class="list"><div class="lr h"><span></span><span>名前</span><span>アプリ</span><span>更新</span><span>進捗</span></div>' +
    (rows || '<div class="empty mu">まだありません</div>') + '</div><h2>更新</h2>' + updCard();
}

function update(): string {
  return '<h1>更新</h1>' + updCard() +
    '<h2>入っているアプリ</h2><div class="list"><div class="lr h v"><span></span><span>アプリ</span><span>版</span></div>' +
    [['me', 'M', 'Matsuko Editor'], ['sw', 'S', 'Scenario Writer'], ['po', 'P', 'Yahibo Portal']].map((a) =>
      '<div class="lr v"><span class="lg s ' + a[0] + '">' + a[1] + '</span><span>' + a[2] + '</span><span>' + h(st.ver) + '</span></div>').join('') + '</div>';
}

function ask(): string {
  if (!st.upd.ask) return '';
  return '<div class="ov"><div class="dlg" role="dialog" aria-modal="true" aria-labelledby="dlgT"><b id="dlgT">更新してアプリを再起動しますか？</b>' +
    '<p>Matsuko Editor・Scenario Writer・Yahibo Portal をすべて閉じてから更新します。</p>' +
    '<div class="r"><button class="b" data-a="cancel">キャンセル</button><button class="b pri" data-a="go">更新する</button></div></div></div>';
}

function render(): void {
  const app = document.getElementById('app') as HTMLElement;
  const nav = (id: Page, t: string) => '<button class="ni' + (st.page === id ? ' on' : '') + '"' + (st.page === id ? ' aria-current="page"' : '') + ' data-go="' + id + '">' + t + (id === 'update' && st.upd.state === 'found' ? ' <span class="dot" aria-label="新しい版があります"></span>' : '') + '</button>';
  app.innerHTML =
    '<nav class="nav"><div class="hd"><span class="lg po">P</span>Yahibo Portal</div>' + nav('home', 'ホーム') + nav('update', '更新') +
    '<span class="sp"></span><div class="ver">版 ' + h(st.ver) + '</div></nav>' +
    '<main class="cont">' + (st.page === 'home' ? home() : update()) + '</main>' + ask();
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
  const g = t.closest('[data-go]') as HTMLElement | null;
  if (g) { st.page = g.dataset.go as Page; render(); return; }
  const r = t.closest('[data-r]') as HTMLElement | null;
  if (r) {
    const x = st.recent.slice(0, 8)[+(r.dataset.r || 0)];
    if (!x) return;
    if (x.app === 'editor') invoke('app_open_project', { dir: x.dir }).catch((y) => alert(String(y)));
    else invoke('app_open', { name: 'scenario' }).catch((y) => alert(String(y)));
    return;
  }
  const a = (t.closest('[data-a]') as HTMLElement | null)?.dataset.a;
  if (a === 'check') check();
  else if (a === 'notes') { st.upd.notes = !st.upd.notes; render(); }
  else if (a === 'install') { st.upd.ask = true; render(); (document.querySelector('[data-a="go"]') as HTMLElement | null)?.focus(); }
  else if (a === 'cancel') { st.upd.ask = false; render(); }
  else if (a === 'go') {
    st.upd.ask = false; st.upd.state = 'installing'; st.upd.p = 0; render();
    invoke('update_install').catch((x) => { st.upd.state = 'error'; st.upd.err = String(x); render(); });
  }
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
