// Yahibo Studio Portal の Web 版
// - Yahibo Studio のサイト（marimonokeshin/Yahibostudio）の /app/ に置く。docs/web-suite-plan.md
//   同じサイトの /scenario/・/editor/・/downloads/ と、ログイン（localStorage の ysw.team）・API（/api/）を共有する
// - アプリ：Web 版を開く。デスクトップ版はダウンロード
// - プロジェクト：サーバーの Scenario Writer のプロジェクト。作る・招待コードで参加・開く
import './portal.css';
import './web.css';
import { h, when, thumb, ICON, logo, deskCode } from './view';
import { sortProjects, filterProjects, thumbBg, folderLink, folderService, type WebProject } from './webdata';
import { parseLib, sorted as sortedLib } from '../core/webLib';
import { cloudCfg, cloudExpired, cloudLogin, cloudLogout, cloudOn, cloudUser, cloudProjects } from '../media/cloud';
import { gaLoad, seal } from '../core/gauth';
import { welcome, wlSteps, wlStart, wlMove, WKEY, HELP_BTN, provBtns, provName, type WStep, type Prov } from './welcome';
import { shareMeta, type EdShare } from './share';

type Page = 'home' | 'apps' | 'projects' | 'account';
interface Id { pid: string; tok: string; name?: string; email?: string; ms?: boolean; prov?: string }
interface Cfg { ok?: boolean; clientId?: string; googleId?: string; ws?: boolean }
/* Yahibo アカウント（サーバーの /api/account） */
interface Account { pid: string; name: string; email: string; created: number; idents: { prov: string; email: string }[]; cloud: Record<string, { email: string; at?: number }> }
/* team.js がログインのあとに置く、アカウントの作成を待っているログイン */
interface Signup { prov: Prov; id_token: string; nonce: string; name: string; email: string; ret: string }
const CLOUD_NAME: Record<string, string> = { onedrive: 'OneDrive', gdrive: 'Google ドライブ', dropbox: 'Dropbox' };

const SW = new URL('../scenario/', location.href).href;
const API = new URL('../api/', location.href).href;
const EDITOR = new URL('../editor/', location.href).href;
const DOWNLOAD = new URL('../downloads/', location.href).href;
const GUIDE = new URL('../guide/', location.href).href;
const PRIVACY = new URL('../privacy/', location.href).href;
const TERMS = new URL('../terms/', location.href).href;

const st = {
  page: 'home' as Page,
  q: '',
  srv: 'checking' as 'checking' | 'none' | 'ok',
  cfg: {} as Cfg,
  list: [] as WebProject[],
  loading: false,
  dlg: '' as '' | 'new' | 'join' | 'folder' | 'login' | 'signup' | 'desk' | 'gdesk',
  desk: '' as '' | 'ask' | 'done',
  /* デスクトップ版の Matsuko Editor に Google ドライブのログインを渡す（?gdesk=コード#k=鍵） */
  gdesk: null as null | { c: string; k: string; done?: boolean },
  /* クラウド（OneDrive・Google ドライブ）の Matsuko Editor のプロジェクト */
  cprj: [] as { pv: string; id: string; name: string; size: number; mt: number }[],
  esh: [] as EdShare[],
  ret: '',
  su: null as Signup | null,
  acct: null as Account | null,
  msg: '',
  um: false,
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
  { name: 'Media Browser', sub: '素材サイトと利用規約', mark: 'B', cls: 'mb', url: new URL('../media/', location.href).href, web: true },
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

/* クラウドの Matsuko Editor のプロジェクト：押すと Web 版の Matsuko Editor で開く */
function cloudFiles(max: number): string {
  const xs = st.cprj;
  if (!xs.length) return '';
  const NM: Record<string, string> = { od: 'OneDrive', gd: 'Google ドライブ' };
  return '<div class="sec"><span class="cat">Matsuko Editor（クラウド）</span></div><div class="files">' + xs.slice(0, max).map((e) => {
    const nm = e.name.replace(/\.matsuko$/i, '') || '無題のプロジェクト';
    return '<a class="file" href="' + h(EDITOR + '?cloud=' + e.pv + '&id=' + encodeURIComponent(e.id)) + '" title="' + h(nm + '（' + NM[e.pv] + '）') + '"><div class="th" style="background:' + h(thumb(nm, 'editor')) + '"><span class="lg me">M</span></div><div class="nm">' + h(nm) + '</div><div class="mt">' + h(NM[e.pv]) + '・' + when(e.mt) + '</div></a>';
  }).join('') + '</div>';
}
/* チームで共有された Matsuko Editor のプロジェクト：押すと Web 版の Matsuko Editor で開く */
function shareFiles(max: number): string {
  const xs = st.esh;
  if (!xs.length) return '';
  const NM: Record<string, string> = { od: 'OneDrive', gd: 'Google ドライブ' };
  return '<div class="sec"><span class="cat">Matsuko Editor（チームで共有）</span></div><div class="files">' + xs.slice(0, max).map((e) => {
    const nm = e.name.replace(/\.matsuko$/i, '') || '無題のプロジェクト';
    return '<a class="file" href="' + h(EDITOR + '?share=' + encodeURIComponent(e.pj) + '&cloud=' + e.prov + '&id=' + encodeURIComponent(e.fid)) + '" title="' + h(nm + '（' + NM[e.prov] + '）') + '"><div class="th" style="background:' + h(thumb(nm, 'editor')) + '"><span class="lg me">M</span></div><div class="nm">' + h(nm) + '</div><div class="mt">' + h(shareMeta(e)) + '・' + when(e.saved || e.at) + '</div></a>';
  }).join('') + '</div>';
}
async function loadCloudProjects(): Promise<void> {
  const out: typeof st.cprj = [];
  for (const pv of ['od', 'gd']) {
    if (!cloudOn(pv) || !cloudUser(pv) || cloudExpired(pv)) continue;
    try { out.push(...(await cloudProjects(pv))); } catch { /* ログインが切れた・読めない：出さない */ }
  }
  out.sort((a, b) => b.mt - a.mt);
  st.cprj = out; render();
}

function home(): string {
  return '<h1>ホーム</h1>' + appSection('アプリ', 'Web 版', WEB) +
    '<div class="sec"><h2>プロジェクト</h2><span class="cat">Scenario Writer</span>' + projActs() + (st.list.length > 8 ? '<button class="lk" data-go="projects">すべて表示</button>' : '') + '</div>' + files(8) + edFiles(8) + shareFiles(8) + cloudFiles(8) +
    appSection('デスクトップ版', 'ダウンロード', DESK);
}

function apps(): string {
  return '<h1>アプリ</h1>' + appSection('Web 版', 'ブラウザーで開く', WEB) + appSection('デスクトップ版', 'ダウンロード', DESK);
}

function projects(): string {
  return '<h1>プロジェクト</h1><div class="sec"><span class="cat">Scenario Writer</span>' + projActs() + '</div>' + files(500) + edFiles(500) + shareFiles(500) + cloudFiles(500);
}

function account(): string {
  if (st.srv !== 'ok') return '';
  const id = me();
  if (id.ms) {
    const nm = id.name || id.email || 'アカウント';
    return '<span class="umw"><button class="uav" data-a="umenu" title="' + h(nm) + '" aria-label="アカウント：' + h(nm) + '" aria-haspopup="menu" aria-expanded="' + (st.um ? 'true' : 'false') + '">' + h(nm.slice(0, 1).toUpperCase()) + '</button>' +
      (st.um ? '<div class="um" role="menu"><div class="um-hd"><span class="uav big" aria-hidden="true">' + h(nm.slice(0, 1).toUpperCase()) + '</span><div class="grow"><b>' + h(nm) + '</b><span>' + h(id.email || '') + '</span></div></div>' +
        '<button role="menuitem" data-go="account">アカウント</button><button role="menuitem" data-a="logout">ログアウト</button></div>' : '') + '</span>';
  }
  if (!provs().length) return '';
  return '<button class="b" data-a="login">ログイン</button>';
}
const provs = (): Prov[] => (st.srv === 'ok' ? ([st.cfg.clientId ? 'ms' : '', st.cfg.googleId ? 'google' : ''].filter(Boolean) as Prov[]) : []);

/* 「アカウント」のページ：表示名・ログインの方法（追加・解除）・紐づけたクラウド（解除）・ログアウト */
function accountPage(): string {
  const id = me();
  if (!id.ms) return '<h1>アカウント</h1><div class="empty">ログインしていません</div>';
  const a = st.acct;
  if (!a) return '<h1>アカウント</h1><div class="empty">読み込み中…</div>';
  const has = (p: string) => a.idents.some((i) => i.prov === p);
  const ids = a.idents.map((i) => '<div class="arow"><b>' + h(provName(i.prov)) + '</b><span class="grow mu">' + h(i.email) + '</span>' +
    (a.idents.some((x) => x.prov !== i.prov) ? '<button class="b" data-a="unlink" data-v="' + h(i.prov) + '">解除</button>' : '') + '</div>').join('');
  const add = provs().filter((p) => !has(p));
  const cl = Object.keys(a.cloud || {}).filter((k) => CLOUD_NAME[k]);
  return '<h1>アカウント</h1>' + (st.msg ? '<p class="amsg" role="status">' + h(st.msg) + '</p>' : '') +
    '<div class="sec"><h2>Yahibo アカウント</h2></div><form class="acard" data-f="name"><label class="fl">表示名<input id="an" required maxlength="80" value="' + h(a.name || id.name || '') + '"></label>' +
    '<div class="arow"><span class="grow mu">' + h(a.email) + '</span><button class="b pri"' + (st.busy ? ' disabled' : '') + '>保存</button></div></form>' +
    '<div class="sec"><h2>ログインの方法</h2></div><div class="acard">' + ids + (add.length ? '<div class="aadd">' + provBtns(add, 'link', ' を追加') + '</div>' : '') + '</div>' +
    '<div class="sec"><h2>クラウド</h2></div><div class="acard">' + cloudRows(a, cl) + '</div>' +
    '<div class="sec"><span class="acts"><button class="b" data-a="logout">ログアウト</button></span></div>';
}
/* クラウドの行：このブラウザのログイン（ログイン・再ログイン・ログインの解除）と、アカウントへの紐づけ（解除） */
const PV_KEY: Record<string, string> = { od: 'onedrive', gd: 'gdrive' };
function cloudRows(a: Account, cl: string[]): string {
  const pvs = (['od', 'gd'] as const).filter((pv) => cloudOn(pv));
  const rows = pvs.map((pv) => {
    const k = PV_KEY[pv], u = cloudUser(pv) as { name: string; email: string } | null, ex = !!u && cloudExpired(pv), ln = a.cloud && a.cloud[k];
    const state = u ? h(u.email || u.name) + (ex ? '・<span class="awn">切れています</span>' : '') : ln ? h(ln.email || '') + '・ログインしていません' : 'ログインしていません';
    const bs = (!u || ex ? '<button class="b' + (ex ? ' pri' : '') + '" data-a="cin" data-v="' + pv + '">' + (ex ? '再ログイン' : 'ログイン') + '</button>' : '') +
      (u ? '<button class="b" data-a="cout" data-v="' + pv + '">ログインの解除</button>' : '') +
      (ln ? '<button class="b" data-a="uncloud" data-v="' + k + '" title="Yahibo アカウントとの紐づけを解除" aria-label="Yahibo アカウントとの紐づけを解除">紐づけを解除</button>' : '');
    return '<div class="arow"><b>' + CLOUD_NAME[k] + '</b><span class="grow mu">' + state + '</span>' + bs + '</div>';
  });
  // このサイトでは使えないクラウド（Dropbox など）で、紐づけだけあるもの
  cl.filter((k) => !pvs.some((pv) => PV_KEY[pv] === k)).forEach((k) => rows.push('<div class="arow"><b>' + CLOUD_NAME[k] + '</b><span class="grow mu">' + h(a.cloud[k].email || '') + '</span><button class="b" data-a="uncloud" data-v="' + k + '">解除</button></div>'));
  return rows.length ? rows.join('') : '<div class="mu">まだありません</div>';
}
function cloudIn(pv: 'od' | 'gd'): void {
  st.msg = '';
  cloudLogin(pv).then((u: { email?: string } | null) => {
    const k = PV_KEY[pv];
    st.msg = CLOUD_NAME[k] + 'にログインしました';
    render(); loadCloudProjects();
    if (u && u.email && st.acct && !(st.acct.cloud && st.acct.cloud[k] && st.acct.cloud[k].email === u.email)) {
      api<{ account: Account }>('account', { cloud: { [k]: { email: u.email } } }).then((j) => { setAcct(j.account); render(); }, () => null);
    }
  }, (x: Error) => {
    const m = String(x && x.message || x);
    if (m === 'cancel') return;
    st.msg = m === 'popup' ? 'ポップアップを許可してください' : 'ログインできませんでした：' + m; render();
  });
}
async function loadAcct(): Promise<void> {
  if (!me().ms || st.srv !== 'ok') return;
  try { st.acct = (await api<{ account: Account }>('account')).account; } catch (x) { st.msg = (x as Error).message; }
  render();
}
function setAcct(a: Account): void {
  st.acct = a;
  const id = me();
  if (a.name && a.name !== id.name) { id.name = a.name; try { localStorage.setItem('ysw.team', JSON.stringify(id)); } catch { /* 保存できない */ } }
}

function dialog(): string {
  if (!st.dlg) return '';
  /* ログイン・アカウントの作成：画面いっぱいの背景に、大きなカードを出す */
  const card = (inner: string, form = '') => '<div class="ov lgn-ov"><' + (form ? 'form data-f="' + form + '"' : 'div') + ' class="lgn" role="dialog" aria-modal="true" aria-labelledby="dlgT">' +
    '<button type="button" class="lgn-x" data-a="cancel" title="閉じる" aria-label="閉じる"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg></button>' +
    '<div class="lgn-hd">' + logo('lgn-lg') + '<span>Yahibo Studio</span></div>' + inner + '</' + (form ? 'form' : 'div') + '></div>';
  if (st.dlg === 'login') {
    const ps = provs();
    return card('<h2 id="dlgT">ログイン</h2><p class="lgn-sub">Yahibo アカウントでログイン</p>' +
      '<div class="lgn-or"><span>アカウントを選ぶ</span></div>' +
      '<div class="lgn-btns">' + (ps.length ? provBtns(ps, 'auth', ' でログイン') : '<div class="empty">' + (st.srv === 'checking' ? '読み込み中…' : 'ログインの設定がありません') + '</div>') + '</div>' +
      '<p class="er" role="alert">' + h(st.err) + '</p>' +
      '<div class="lgn-ft"><a href="' + h(GUIDE + 'portal/#login') + '" target="_blank" rel="noopener">ログインのヘルプ</a></div>' +
      '<div class="lgn-lg2"><a href="' + h(PRIVACY) + '" target="_blank" rel="noopener">プライバシーポリシー</a><a href="' + h(TERMS) + '" target="_blank" rel="noopener">利用規約</a></div>');
  }
  /* デスクトップ版の Matsuko Editor に Google ドライブのログインを渡す */
  if (st.dlg === 'gdesk' && st.gdesk) {
    const g = st.gdesk, u = cloudUser('gd'), nm = (u && (u.name || u.email)) || '';
    if (g.done) return card('<h2 id="dlgT">ログインしました</h2><p class="lgn-sub">Google ドライブ・デスクトップ版の Matsuko Editor</p>' +
      (nm ? '<div class="lgn-who"><span class="lgn-av" aria-hidden="true">' + h(nm.slice(0, 1).toUpperCase()) + '</span><div class="grow"><b>' + h(nm) + '</b><span>' + h((u && u.email) || '') + '</span></div></div>' : '') +
      '<button type="button" class="b pri lgn-go" data-a="cancel">閉じる</button>');
    return card('<h2 id="dlgT">Google ドライブ</h2><p class="lgn-sub">デスクトップ版の Matsuko Editor</p>' +
      '<div class="lgn-code"><span>確認コード</span><b>' + h(deskCode(g.c)) + '</b></div>' +
      '<p class="er" role="alert">' + h(st.err) + '</p>' +
      '<button type="button" class="b pri lgn-go" data-a="gdesk-go"' + (st.busy || !cloudOn('gd') ? ' disabled' : '') + '>Google でログイン</button>' +
      '<div class="lgn-ft"><button type="button" class="lk" data-a="cancel">キャンセル</button></div>');
  }
  /* デスクトップ版の Portal にログインを渡す（?desk=コード。main.ts の desktopLogin） */
  if (st.dlg === 'desk') {
    const id = me(), nm = id.name || id.email || 'アカウント';
    if (st.desk === 'done') return card('<h2 id="dlgT">ログインしました</h2><p class="lgn-sub">デスクトップ版の Yahibo Studio Portal</p>' +
      '<div class="lgn-who"><span class="lgn-av" aria-hidden="true">' + h(nm.slice(0, 1).toUpperCase()) + '</span><div class="grow"><b>' + h(nm) + '</b><span>' + h(id.email || '') + '</span></div></div>' +
      '<button type="button" class="b pri lgn-go" data-a="cancel">閉じる</button>');
    return card('<h2 id="dlgT">ログイン</h2><p class="lgn-sub">デスクトップ版の Yahibo Studio</p>' +
      '<div class="lgn-who"><span class="lgn-av" aria-hidden="true">' + h(nm.slice(0, 1).toUpperCase()) + '</span><div class="grow"><b>' + h(nm) + '</b><span>' + h(id.email || '') + '</span></div></div>' +
      '<div class="lgn-code"><span>確認コード</span><b>' + h(deskCode(deskGet())) + '</b></div>' +
      '<p class="er" role="alert">' + h(st.err) + '</p>' +
      '<button type="button" class="b pri lgn-go" data-a="desk-ok"' + (st.busy ? ' disabled' : '') + '>ログインする</button>' +
      '<div class="lgn-ft"><button type="button" class="lk" data-a="desk-other">別のアカウントでログイン</button>　<button type="button" class="lk" data-a="cancel">キャンセル</button></div>');
  }
  if (st.dlg === 'signup' && st.su) {
    const s = st.su;
    return card('<h2 id="dlgT">アカウントを作成</h2><p class="lgn-sub">Yahibo アカウント</p>' +
      '<div class="lgn-who"><span class="lgn-av" aria-hidden="true">' + h((s.name || s.email || '?').slice(0, 1).toUpperCase()) + '</span><div class="grow"><b>' + h(s.name || s.email) + '</b><span>' + h(provName(s.prov)) + '：' + h(s.email) + '</span></div></div>' +
      '<label class="lgn-fl"><span>表示名</span><input id="f1" required maxlength="80" value="' + h(s.name) + '"></label>' +
      '<p class="er" role="alert">' + h(st.err) + '</p>' +
      '<button class="b pri lgn-go"' + (st.busy ? ' disabled' : '') + '>作成</button>' +
      '<div class="lgn-ft"><button type="button" class="lk" data-a="cancel">キャンセル</button></div>', 'signup');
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
const canLogin = () => provs().length > 0 || !!me().ms;
const steps = () => wlSteps(canLogin());
function wlDlg(): string {
  if (!st.wl) return '';
  const ss = steps();
  if (!ss.includes(st.wl)) st.wl = ss[ss.length - 1];
  return welcome({ step: st.wl, steps: ss, user: me(), provs: provs(), inst: !!INST, standalone: standalone(), ios: ios(), guide: GUIDE, download: DOWNLOAD });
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
  const body = st.page === 'home' ? home() : st.page === 'apps' ? apps() : st.page === 'account' ? accountPage() : projects();
  app.innerHTML =
    '<header class="top"><div class="hd">' + logo() + '<span class="tt">Yahibo Studio Portal</span></div><label class="srch">' + ICON.search +
    '<input id="q" type="search" placeholder="アプリ・プロジェクトを検索" aria-label="アプリ・プロジェクトを検索" value="' + h(st.q) + '"></label><div class="ver acc">' + (INST ? '<button class="hib" data-a="install" title="インストール" aria-label="インストール"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 3v9M6 8.5l4 4 4-4M4 15.5h12"/></svg></button>' : '') + account() + HELP_BTN + '</div></header>' +
    '<div class="body"><nav class="nav">' + nav('home', 'ホーム') + nav('apps', 'アプリ') + nav('projects', 'プロジェクト') + (me().ms && st.srv === 'ok' ? nav('account', 'アカウント') : '') +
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
  try { st.esh = (await api<{ shares: EdShare[] }>('edshares')).shares || []; } catch { /* 古いサーバー：出さない */ }
  st.loading = false;
  render();
}

/* デスクトップ版へのログインの受け渡しのコード（ログインで別のページに行って戻っても残すため sessionStorage に置く） */
const DESK_RE = /^[A-Za-z0-9]{32,64}$/;
function deskGet(): string { try { return sessionStorage.getItem('ysw.desk') || ''; } catch { return ''; } }
function deskSet(c: string): void { try { if (c) sessionStorage.setItem('ysw.desk', c); else sessionStorage.removeItem('ysw.desk'); } catch { /* 保存できない */ } }

/* ログインの戻り：?login=1&ret=（ログインの画面）、?signup=1（アカウントの作成）、?acct=1（アカウントのページ） */
function fromQuery(): void {
  const q = new URLSearchParams(location.search);
  const ss = (k: string) => { try { const v = sessionStorage.getItem(k); sessionStorage.removeItem(k); return v; } catch { return null; } };
  const err = ss('ysw.authErr');
  if (q.get('login') === '1') { st.dlg = 'login'; const r = q.get('ret') || ''; st.ret = /^\/[^/\\]/.test(r) ? r : ''; }
  if (q.get('signup') === '1') {
    try { st.su = JSON.parse(ss('ysw.signup') || 'null') as Signup | null; } catch { st.su = null; }
    if (st.su) st.dlg = 'signup';
  }
  if (q.get('acct') === '1') { st.page = 'account'; const l = ss('ysw.linked'); if (l) st.msg = provName(l) + ' を追加しました'; }
  if (err) { if (st.page === 'account') st.msg = err; else { st.dlg = st.dlg || 'login'; st.err = err; } }
  const dk = q.get('desk') || '';
  if (DESK_RE.test(dk)) { deskSet(dk); st.wl = ''; const p = q.get('prov'); if (p === 'ms' || p === 'google') st.ret = p; }
  const gk = q.get('gdesk') || '', hk = new URLSearchParams(location.hash.replace(/^#/, '')).get('k') || '';
  if (DESK_RE.test(gk) && /^[A-Za-z0-9_-]{43}$/.test(hk)) { st.gdesk = { c: gk, k: hk }; st.dlg = 'gdesk'; st.wl = ''; }
  if (q.get('login') || q.get('signup') || q.get('acct') || q.get('desk') || gk) history.replaceState(null, '', location.pathname);
}
/* デスクトップ版から開かれたとき：ログインしていれば確かめる画面、まだならログイン（選ばれた方法があれば、そのまま進む） */
function deskStart(): void {
  if (!deskGet() || st.dlg === 'signup') return;
  if (me().ms) { st.dlg = 'desk'; st.desk = 'ask'; st.err = ''; render(); return; }
  const p = st.ret === 'ms' || st.ret === 'google' ? st.ret : '';
  st.ret = '';
  if (p && provs().includes(p as Prov)) { goAuth(p, location.pathname); return; }
  st.dlg = 'login'; render();
}
const goAuth = (prov: string, ret: string, link = false) => {
  location.href = SW + '?login=1&prov=' + encodeURIComponent(prov) + (link ? '&link=1' : '') + '&ret=' + encodeURIComponent(ret);
};

async function start(): Promise<void> {
  st.wl = wlStart(saved(), location.search);
  fromQuery();
  render();
  try {
    const r = await fetch(API + 'ping', { cache: 'no-store' });
    st.cfg = (await r.json()) as Cfg;
    st.srv = r.ok && st.cfg.ok ? 'ok' : 'none';
  } catch { st.srv = 'none'; }
  render();
  if (st.srv === 'ok') { load(); loadAcct(); deskStart(); cloudCfg(API).then(() => { render(); loadCloudProjects(); }); }
}

function openDlg(k: 'new' | 'join' | 'folder'): void {
  st.dlg = k; st.err = ''; st.busy = false; render();
  (document.getElementById('f1') as HTMLInputElement | null)?.focus();
}

document.addEventListener('click', (e) => {
  const t = e.target as HTMLElement;
  if (st.um && !t.closest('[data-a="umenu"]')) { st.um = false; if (!t.closest('.um [data-go],.um [data-a]')) render(); }
  const g = t.closest('[data-go]') as HTMLElement | null;
  if (g) { st.page = g.dataset.go as Page; st.msg = ''; render(); if (st.page === 'account') loadAcct(); return; }
  if (t.classList.contains('wl-ov')) { wlClose(); return; }
  const fd = t.closest('[data-folder]') as HTMLElement | null;
  if (fd) { e.preventDefault(); st.fpj = fd.dataset.folder || ''; openDlg('folder'); return; }
  const ab = t.closest('[data-a]') as HTMLElement | null;
  const a = ab?.dataset.a, v = ab?.dataset.v || '';
  if (a === 'umenu') { st.um = !st.um; render(); return; }
  if (a === 'new' || a === 'join') openDlg(a);
  else if (a === 'gdesk-go' && st.gdesk) {
    const g = st.gdesk;
    st.busy = true; st.err = ''; render();
    cloudLogin('gd').then(() => {
      const t = gaLoad();
      if (!t || !t.at) throw new Error('ログインできませんでした');
      return seal(g.k, { at: t.at, exp: t.exp, rt: t.rt || '', name: t.name, email: t.email });
    }).then((d) => api('handoff', { c: g.c, d })).then(() => { st.busy = false; g.done = true; render(); }, (x: Error) => {
      st.busy = false; const m = String(x && x.message || x);
      if (m !== 'cancel') st.err = m === 'popup' ? 'ポップアップを許可してください' : m;
      render();
    });
  }
  else if (a === 'cancel') { if (st.dlg === 'gdesk') st.gdesk = null; if (st.dlg === 'desk' || (st.dlg === 'login' && deskGet())) { deskSet(''); st.desk = ''; } st.dlg = ''; render(); }
  else if (a === 'desk-ok') {
    const c = deskGet();
    if (!c) { st.dlg = ''; render(); return; }
    st.busy = true; st.err = ''; render();
    api('desk', { code: c, prov: me().prov || '' }).then(() => { deskSet(''); st.busy = false; st.desk = 'done'; render(); }, (x: Error) => { st.busy = false; st.err = x.message; render(); });
  }
  else if (a === 'desk-other') { st.dlg = 'login'; st.err = ''; render(); }
  else if (a === 'install' && INST) { const ev = INST; INST = null; render(); ev.prompt().catch(() => null); }
  else if (a === 'wl-open') wlGo('intro');
  else if (a === 'wl-close') wlClose();
  else if (a === 'wl-next' && st.wl) wlGo(wlMove(steps(), st.wl, 1));
  else if (a === 'wl-back' && st.wl) wlGo(wlMove(steps(), st.wl, -1));
  else if (a === 'wl-login') { keep('login'); goAuth(v || 'ms', location.pathname); }
  else if (a === 'login') { st.dlg = 'login'; st.err = ''; st.ret = ''; render(); }
  else if (a === 'auth') goAuth(v, st.ret || location.pathname);
  else if (a === 'link') goAuth(v, location.pathname + '?acct=1', true);
  else if (a === 'cin' && (v === 'od' || v === 'gd')) cloudIn(v);
  else if (a === 'cout' && (v === 'od' || v === 'gd')) { cloudLogout(v); st.msg = CLOUD_NAME[PV_KEY[v]] + 'のログインを解除しました'; render(); }
  else if (a === 'unlink' || a === 'uncloud') {
    st.msg = '';
    const p = a === 'unlink' ? api<{ account: Account }>('account/unlink', { prov: v }) : api<{ account: Account }>('account', { cloud: { [v]: null } });
    p.then((j) => { setAcct(j.account); render(); }, (x: Error) => { st.msg = x.message; render(); });
  }
  else if (a === 'logout') {
    api('logout', {}).catch(() => null).then(() => {
      try { localStorage.setItem('ysw.team', JSON.stringify({ pid: 'u' + rnd(15), tok: rnd(32), name: '' })); } catch { /* 保存できない */ }
      st.list = []; st.acct = null; if (st.page === 'account') st.page = 'home'; render(); load();
    });
  }
});
document.addEventListener('submit', (e) => {
  const f = (e.target as HTMLElement).closest('form[data-f]') as HTMLFormElement | null;
  if (!f) return;
  e.preventDefault();
  if (f.dataset.f === 'signup' && st.su) {
    const s = st.su, name = (document.getElementById('f1') as HTMLInputElement).value.trim();
    if (!name) return;
    st.busy = true; st.err = ''; render();
    api<{ pid: string; tok: string; name: string; email: string; prov: string; account: Account | null }>('login', { prov: s.prov, id_token: s.id_token, nonce: s.nonce, create: { name } }).then((j) => {
      try { localStorage.setItem('ysw.team', JSON.stringify({ pid: j.pid, tok: j.tok, name: j.name, email: j.email, ms: true, prov: j.prov })); } catch { /* 保存できない */ }
      st.su = null; st.busy = false; st.dlg = '';
      if (s.ret) { location.href = s.ret; return; }
      st.acct = j.account; render(); load(); deskStart();
    }, (x: Error) => { st.busy = false; st.err = x.message; render(); });
    return;
  }
  if (f.dataset.f === 'name') {
    const name = (document.getElementById('an') as HTMLInputElement).value.trim();
    if (!name) return;
    st.busy = true; st.msg = ''; render();
    api<{ account: Account }>('account', { name }).then((j) => { setAcct(j.account); st.busy = false; st.msg = '保存しました'; render(); }, (x: Error) => { st.busy = false; st.msg = x.message; render(); });
    return;
  }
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
  if (st.um) { st.um = false; render(); return; }
  if (st.dlg) { st.dlg = ''; render(); } else if (st.wl) wlClose();
});
addEventListener('focus', () => { if (st.srv === 'ok') { load(); loadCloudProjects(); } });

start();
