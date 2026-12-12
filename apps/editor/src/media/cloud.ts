// @ts-nocheck
// Media Browser の Web 版：OneDrive・Google ドライブの「Yahibo Media」フォルダー（デスクトップ版が写す場所・保存の場所）を使う。
// - ログインの鍵は、同じサイトの Matsuko Editor と同じ（localStorage の matsuko.od・matsuko.gd）。どちらかでログインすれば両方で使える
// - OneDrive：Files.ReadWrite。「Yahibo Media」を 2 段まで見る。横の .ymeta.json が素材の元
// - Google ドライブ：drive.file。このアプリが作ったファイルと、Picker で選んだファイル・フォルダーだけが見える
// - 整理の記録（スター・タグなど）は「Yahibo Media/.yahibo-library.json」（core/cloudLib.ts）
import { LIB_FILE, MEDIA_DIR, mergeLib, parseLib } from '../core/cloudLib';

const OD_AUTH = 'https://login.microsoftonline.com/common/oauth2/v2.0/';
const GRAPH = 'https://graph.microsoft.com/v1.0';
const OD_SCOPE0 = 'openid profile offline_access User.Read Files.ReadWrite';
/* Matsuko Editor で、チームで共有されたファイルのために広げたログイン（all）はそのまま使う */
const odScope = () => ((load('od') || {}).all ? OD_SCOPE0 + '.All' : OD_SCOPE0);
const GAPI = 'https://www.googleapis.com/drive/v3';
const GUP = 'https://www.googleapis.com/upload/drive/v3';
import { GA, gaClear, gaExpire, gaInit, gaLoad, gaLogin, gaState, gaToken, gaUser } from '../core/gauth';
const FOLDER = 'application/vnd.google-apps.folder';
const KEYS = { od: 'matsuko.od', gd: 'matsuko.gd' };
export const NAMES = { od: 'OneDrive', gd: 'Google ドライブ' };

export const CL = { cfg: null };
const now = () => Math.floor(Date.now() / 1000);
function load(pv) { try { return JSON.parse(localStorage.getItem(KEYS[pv]) || 'null'); } catch (e) { return null; } }
function store(pv, v) { try { if (v) localStorage.setItem(KEYS[pv], JSON.stringify(v)); else localStorage.removeItem(KEYS[pv]); } catch (e) { } }
function rnd(n) { const c = 'abcdefghijkmnpqrstuvwxyz23456789', a = new Uint8Array(n); crypto.getRandomValues(a); let s = ''; for (let i = 0; i < n; i++) s += c[a[i] % c.length]; return s; }
function b64u(buf) { let s = ''; const b = new Uint8Array(buf); for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
/* ログインの戻り先：Microsoft・Google とも /auth/（登録したもの） */
const redir = () => location.origin + '/auth/';
function q(v) { return "'" + String(v).replace(/\\/g, '\\\\').replace(/'/g, "\\'") + "'"; }
async function okJson(r) {
  if (r.ok) return r.status === 204 ? null : r.json();
  const j = await r.json().catch(() => ({}));
  const e = new Error((j.error && (j.error.message || j.error_description)) || j.error_description || 'HTTP ' + r.status); e.status = r.status; throw e;
}

/** サイトの設定（OneDrive・Google のクライアント ID）。サイトの上でだけ使える */
export async function cloudCfg(api) {
  if (CL.cfg !== null) return CL.cfg;
  CL.cfg = {};
  if (!/^https:$/.test(location.protocol) && !/^localhost$|^127\./.test(location.hostname) && !window.__TAURI_INTERNALS__) return CL.cfg;
  try { const r = await fetch(api + 'ping', { cache: 'no-store' }); const j = r.ok ? await r.json() : {}; CL.cfg = { od: j.clientId || '', gd: j.googleId || '' }; gaInit(j.googleId || '', !!j.gcode, api); GA.redir = redir; } catch (e) { }
  return CL.cfg;
}
export const cloudOn = (pv) => !!(CL.cfg && CL.cfg[pv]);
/** ログインしている人（なければ null） */
export function cloudUser(pv) {
  const t = load(pv);
  if (pv === 'od') return t && t.rt ? { name: t.name || '', email: t.email || '' } : null;
  return gaUser();
}
/** ログインが切れていて、再ログインが要るか */
export function cloudExpired(pv) { return pv === 'gd' ? gaState() === 'expired' : false; }
export function cloudLogout(pv) { if (pv === 'gd') { gaClear(); G.root = null; } else store(pv, null); }

/* ---------- ログイン（ポップアップ。戻り先はサイトの /scenario/） ---------- */
function popup(name) {
  const w = window.open('', name, 'width=520,height=680');
  if (!w) throw new Error('ポップアップを許可してください');
  return w;
}
function wait(w, st) {
  return new Promise((ok, ng) => {
    const t = setInterval(() => {
      if (w.closed) { clearInterval(t); ng(new Error('cancel')); return; }
      let href = ''; try { href = w.location.href; } catch (e) { return; }
      if (!href || href.indexOf(location.origin) !== 0) return;
      const hs = new URLSearchParams((w.location.hash || '').replace(/^#/, ''));
      if (hs.get('state') !== st) return;
      clearInterval(t); try { w.close(); } catch (e) { }
      if (hs.get('error')) ng(new Error(hs.get('error_description') || hs.get('error'))); else ok(hs);
    }, 100);
  });
}
export async function cloudLogin(pv) {
  if (!cloudOn(pv)) throw new Error('使えません');
  if (pv === 'od') {
    const w = popup('ymb-od'), ver = rnd(64), st = 'od' + rnd(20);
    const dg = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(ver));
    const p = new URLSearchParams({ client_id: CL.cfg.od, response_type: 'code', redirect_uri: redir(), response_mode: 'fragment', scope: odScope(), state: st, code_challenge: b64u(dg), code_challenge_method: 'S256', prompt: 'select_account' });
    w.location.href = OD_AUTH + 'authorize?' + p.toString();
    const hs = await wait(w, st);
    await odToken({ grant_type: 'authorization_code', code: hs.get('code'), redirect_uri: redir(), code_verifier: ver });
    return cloudUser('od');
  }
  const before = (gaUser() || {}).email || '';
  const u = await gaLogin(before);
  if (before && u && u.email !== before) G.root = null;
  return u;
}
async function odToken(p) {
  const body = new URLSearchParams(Object.assign({ client_id: CL.cfg.od, scope: odScope() }, p));
  const j = await fetch(OD_AUTH + 'token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body }).then((r) => r.json());
  if (!j.access_token) throw new Error(j.error_description || j.error || 'token');
  const old = load('od') || {}; let id = {};
  try { if (j.id_token) id = JSON.parse(decodeURIComponent(escape(atob(j.id_token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))))); } catch (e) { }
  store('od', { at: j.access_token, rt: j.refresh_token || old.rt, exp: now() + (j.expires_in || 3600), name: id.name || old.name || '', email: id.preferred_username || old.email || '', all: old.all || undefined });
  return j.access_token;
}
async function token(pv) {
  const t = pv === 'gd' ? gaLoad() : load(pv);
  if (t && t.at && t.exp - 60 > now()) return t.at;
  if (pv === 'od' && t && t.rt) { try { return await odToken({ grant_type: 'refresh_token', refresh_token: t.rt }); } catch (e) { store('od', null); } }
  if (pv === 'gd') return gaToken();
  throw new Error('LOGIN');
}
async function req(pv, url, o) {
  o = o || {};
  const at = await token(pv);
  const r = await fetch(url, Object.assign({}, o, { headers: Object.assign({ Authorization: 'Bearer ' + at }, o.headers || {}) }));
  if (r.status === 401) { if (pv === 'gd') gaExpire(); else { const t = load(pv); if (t) { t.exp = 0; store(pv, t); } } throw new Error('LOGIN'); }
  return r;
}

/* ---------- OneDrive ---------- */
const odPath = (rel) => GRAPH + '/me/drive/root:/' + [MEDIA_DIR].concat(rel ? rel.split('/') : []).map(encodeURIComponent).join('/');
async function odKids(rel) {
  const r = await req('od', odPath(rel) + ':/children?$select=id,name,size,lastModifiedDateTime,file,folder&$expand=thumbnails&$top=500');
  if (r.status === 404) return [];
  return (await okJson(r)).value || [];
}
async function odList() {
  const files = [];
  async function walk(rel, depth) {
    const v = await odKids(rel);
    const subs = [];
    v.forEach((x) => {
      const p = rel ? rel + '/' + x.name : x.name;
      if (x.folder) { if (depth < 2 && x.name[0] !== '.') subs.push(walk(p, depth + 1)); }
      else if (x.file) files.push({ id: x.id, name: x.name, rel: p, size: x.size || 0, mt: Date.parse(x.lastModifiedDateTime) || 0, thumb: x.thumbnails && x.thumbnails[0] && x.thumbnails[0].medium ? x.thumbnails[0].medium.url : '' });
    });
    await Promise.all(subs);
  }
  await walk('', 0);
  return files;
}
async function odBlob(id) { const r = await req('od', GRAPH + '/me/drive/items/' + encodeURIComponent(id) + '/content'); if (!r.ok) await okJson(r); return r.blob(); }
async function odText(rel) { const r = await req('od', odPath(rel) + ':/content'); if (r.status === 404) return ''; if (!r.ok) await okJson(r); return r.text(); }
async function odPut(rel, blob, onp) {
  if (blob.size <= 4 * 1024 * 1024) { const r = await req('od', odPath(rel) + ':/content?@microsoft.graph.conflictBehavior=rename', { method: 'PUT', body: blob }); return okJson(r); }
  const s = await okJson(await req('od', odPath(rel) + ':/createUploadSession', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ item: { '@microsoft.graph.conflictBehavior': 'rename' } }) }));
  const C = 320 * 1024 * 16;
  let j = null;
  for (let o = 0; o < blob.size; o += C) {
    const e = Math.min(blob.size, o + C);
    const r = await fetch(s.uploadUrl, { method: 'PUT', headers: { 'Content-Range': 'bytes ' + o + '-' + (e - 1) + '/' + blob.size }, body: blob.slice(o, e) });
    if (!r.ok && r.status !== 202) await okJson(r);
    j = r.status === 202 ? null : await r.json();
    if (onp) onp(e, blob.size);
  }
  return j;
}
async function odSetText(rel, text) { await okJson(await req('od', odPath(rel) + ':/content', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: text })); }
async function odDel(id) { const r = await req('od', GRAPH + '/me/drive/items/' + encodeURIComponent(id), { method: 'DELETE' }); if (!r.ok && r.status !== 404) await okJson(r); }

/* ---------- Google ドライブ ---------- */
const G = { root: null };
async function gFind(qs, fields) {
  const r = await req('gd', GAPI + '/files?q=' + encodeURIComponent(qs + ' and trashed=false') + '&fields=' + encodeURIComponent('files(' + (fields || 'id,name') + ')') + '&pageSize=1000&spaces=drive');
  return (await okJson(r)).files || [];
}
function rootKey() { return 'ymb.gdroot.' + ((cloudUser('gd') || {}).email || ''); }
/** 「Yahibo Media」フォルダー（make：なければ作る） */
async function gRoot(make) {
  if (G.root) return G.root;
  let id = ''; try { id = localStorage.getItem(rootKey()) || ''; } catch (e) { }
  if (id) {
    const r = await req('gd', GAPI + '/files/' + encodeURIComponent(id) + '?fields=id,trashed');
    if (r.ok) { const j = await r.json(); if (!j.trashed) return (G.root = id); }
  }
  const L = await gFind('name=' + q(MEDIA_DIR) + ' and mimeType=' + q(FOLDER) + " and 'root' in parents");
  if (L.length) return setRoot(L[0].id);
  if (!make) return null;
  const j = await okJson(await req('gd', GAPI + '/files?fields=id', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: MEDIA_DIR, mimeType: FOLDER, parents: ['root'] }) }));
  return setRoot(j.id);
}
function setRoot(id) { G.root = id; try { localStorage.setItem(rootKey(), id); } catch (e) { } return id; }
async function gList(lib) {
  const files = [], root = await gRoot(false), seen = {};
  const F = 'id,name,size,modifiedTime,mimeType,thumbnailLink';
  async function walk(id, rel, depth) {
    const v = await gFind(q(id) + ' in parents', F);
    const subs = [];
    v.forEach((x) => {
      const p = rel ? rel + '/' + x.name : x.name;
      if (x.mimeType === FOLDER) { if (depth < 2 && x.name[0] !== '.') subs.push(walk(x.id, p, depth + 1)); }
      else { seen[x.id] = 1; files.push({ id: x.id, name: x.name, rel: p, size: +x.size || 0, mt: Date.parse(x.modifiedTime) || 0, thumb: x.thumbnailLink || '', parent: id }); }
    });
    await Promise.all(subs);
  }
  if (root) await walk(root, '', 0);
  /* Picker で選んだファイル（フォルダーの外にあるもの） */
  const more = (lib && lib.gd || []).filter((id) => !seen[id]).slice(0, 300);
  await Promise.all(more.map(async (id) => {
    const r = await req('gd', GAPI + '/files/' + encodeURIComponent(id) + '?fields=' + encodeURIComponent(F + ',trashed'));
    if (!r.ok) return;
    const x = await r.json();
    if (x.trashed) return;
    if (x.mimeType === FOLDER) { await walk(x.id, x.name, 1); return; }
    files.push({ id: x.id, name: x.name, rel: 'gd:' + x.id, size: +x.size || 0, mt: Date.parse(x.modifiedTime) || 0, thumb: x.thumbnailLink || '', picked: true });
  }));
  return files;
}
async function gBlob(id) { const r = await req('gd', GAPI + '/files/' + encodeURIComponent(id) + '?alt=media'); if (!r.ok) await okJson(r); return r.blob(); }
async function gSub(name, make) {
  const root = await gRoot(make);
  if (!root) return null;
  if (!name) return root;
  const L = await gFind('name=' + q(name) + ' and mimeType=' + q(FOLDER) + ' and ' + q(root) + ' in parents');
  if (L.length) return L[0].id;
  if (!make) return null;
  const j = await okJson(await req('gd', GAPI + '/files?fields=id', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name, mimeType: FOLDER, parents: [root] }) }));
  return j.id;
}
/** 大きさにかかわらず、分けてアップロードする（id があれば中身を置き換える） */
async function gPut(meta, blob, id, onp) {
  const url = id ? GUP + '/files/' + encodeURIComponent(id) + '?uploadType=resumable&fields=id,name' : GUP + '/files?uploadType=resumable&fields=id,name';
  const r0 = await req('gd', url, { method: id ? 'PATCH' : 'POST', headers: { 'content-type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': blob.type || 'application/octet-stream', 'X-Upload-Content-Length': String(blob.size) }, body: JSON.stringify(id ? {} : meta) });
  if (!r0.ok) await okJson(r0);
  const loc = r0.headers.get('location');
  if (!blob.size) return okJson(await fetch(loc, { method: 'PUT', body: blob }));
  const C = 256 * 1024 * 20;
  let j = null;
  for (let o = 0; o < blob.size; o += C) {
    const e = Math.min(blob.size, o + C);
    const r = await fetch(loc, { method: 'PUT', headers: { 'Content-Range': 'bytes ' + o + '-' + (e - 1) + '/' + blob.size }, body: blob.slice(o, e) });
    if (r.status === 308) { if (onp) onp(e, blob.size); continue; }
    j = await okJson(r);
    if (onp) onp(e, blob.size);
  }
  return j;
}
async function gTrash(id) { const r = await req('gd', GAPI + '/files/' + encodeURIComponent(id), { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ trashed: true }) }); if (!r.ok && r.status !== 404) await okJson(r); }
async function gLibFile() { const root = await gRoot(false); if (!root) return null; const L = await gFind('name=' + q(LIB_FILE) + ' and ' + q(root) + ' in parents'); return L[0] || null; }

/* ---------- Picker（Google ドライブ） ---------- */
let gapiP = null;
function loadPicker() {
  if (gapiP) return gapiP;
  gapiP = new Promise((ok, ng) => {
    const sc = document.createElement('script'); sc.src = 'https://apis.google.com/js/api.js'; sc.async = true;
    sc.onload = () => window.gapi.load('picker', { callback: ok, onerror: () => ng(new Error('Google Picker を読み込めませんでした')) });
    sc.onerror = () => { gapiP = null; ng(new Error('Google Picker を読み込めませんでした')); };
    document.head.appendChild(sc);
  });
  return gapiP;
}
/** Google ドライブから選ぶ（ファイルとフォルダー）。選んだもの：[{ id, name, folder }] */
export async function gdPick() {
  let at = '';
  try { at = await token('gd'); } catch (e) { await cloudLogin('gd'); at = await token('gd'); }
  await loadPicker();
  const Pk = window.google.picker;
  return new Promise((ok, ng) => {
    const v = new Pk.DocsView(Pk.ViewId.DOCS).setIncludeFolders(true).setSelectFolderEnabled(true).setMode(Pk.DocsViewMode.LIST);
    new Pk.PickerBuilder().setOAuthToken(at).setAppId(String(CL.cfg.gd).split('-')[0]).addView(v).enableFeature(Pk.Feature.MULTISELECT_ENABLED).setTitle('素材を選ぶ').setLocale('ja')
      .setCallback((d) => {
        if (d[Pk.Response.ACTION] === Pk.Action.PICKED) ok((d[Pk.Response.DOCUMENTS] || []).map((x) => ({ id: x[Pk.Document.ID], name: x[Pk.Document.NAME], folder: x[Pk.Document.MIME_TYPE] === FOLDER })));
        else if (d[Pk.Response.ACTION] === Pk.Action.CANCEL) ng(new Error('cancel'));
      }).build().setVisible(true);
  });
}
/** 選んだ「Yahibo Media」フォルダーを、このアカウントの素材の場所にする */
export function gdUseRoot(id) { setRoot(id); }

/* ---------- まとめ ---------- */
function pair(files, metas) {
  const M = {};
  files.forEach((x) => { if (/\.ymeta\.json$/i.test(x.name)) M[x.rel.replace(/\.ymeta\.json$/i, '')] = x; });
  return files.filter((x) => !/\.ymeta\.json$/i.test(x.name) && x.name[0] !== '.' && x.name.indexOf('~$') !== 0 && !/\.part$/i.test(x.name))
    .map((x) => Object.assign(x, { metaFile: M[x.rel] || null, meta: metas[x.rel] || null }));
}
/** 一覧：素材（素材の元つき）と整理の記録 */
export async function cloudList(pv) {
  const lib = await cloudLib(pv);
  const files = pv === 'od' ? await odList() : await gList(lib);
  const L = pair(files, {});
  const need = L.filter((x) => x.metaFile).slice(0, 300);
  await Promise.all(need.map(async (x) => {
    try { const t = await (await cloudBlob(pv, x.metaFile.id)).text(); const m = JSON.parse(t); if (m && typeof m === 'object') x.meta = m; } catch (e) { }
  }));
  return { items: L, lib };
}
export function cloudBlob(pv, id) { return pv === 'od' ? odBlob(id) : gBlob(id); }
export async function cloudLib(pv) {
  if (pv === 'od') return parseLib(await odText(LIB_FILE));
  const f = await gLibFile();
  return parseLib(f ? await (await gBlob(f.id)).text() : '');
}
/** 整理の記録を保存する（その時点のクラウドの記録と合わせてから書く） */
export async function cloudLibSave(pv, lib) {
  const cur = await cloudLib(pv);
  const m = mergeLib(cur, lib), text = JSON.stringify(m);
  if (pv === 'od') await odSetText(LIB_FILE, text);
  else { const f = await gLibFile(); await gPut({ name: LIB_FILE, parents: [await gRoot(true)], mimeType: 'application/json' }, new Blob([text], { type: 'application/json' }), f ? f.id : '', null); }
  return m;
}
/** アップロード：「Yahibo Media/<フォルダー>/<名前>」と、横に素材の元の記録 */
export async function cloudUpload(pv, folder, file, meta, onp) {
  let name = file.name;
  if (pv === 'od') {
    const j = await odPut(folder + '/' + file.name, file, onp);
    name = j && j.name ? j.name : file.name;
    if (meta) await odSetText(folder + '/' + name + '.ymeta.json', JSON.stringify(Object.assign({}, meta, { name }), null, 2));
    return name;
  }
  const dir = await gSub(folder, true);
  const j = await gPut({ name, parents: [dir] }, file, '', onp);
  name = j && j.name ? j.name : name;
  if (meta) await gPut({ name: name + '.ymeta.json', parents: [dir], mimeType: 'application/json' }, new Blob([JSON.stringify(Object.assign({}, meta, { name }), null, 2)], { type: 'application/json' }), '', null);
  return name;
}
/** 削除（OneDrive はごみ箱、Google ドライブはゴミ箱へ。素材の元の記録も一緒に） */
export async function cloudDelete(pv, x) {
  const del = pv === 'od' ? odDel : gTrash;
  await del(x.id);
  if (x.metaFile) await del(x.metaFile.id).catch(() => { });
}

/* ---------- Matsuko Editor のプロジェクト（「Matsuko Editor」フォルダーの .matsuko。Portal の一覧。docs/cloud-sync-plan.md の段階 3） ---------- */
const ED_DIR = 'Matsuko Editor';
/** そのクラウドの Matsuko Editor のプロジェクト：[{ pv, id, name, size, mt }]（新しい順） */
export async function cloudProjects(pv) {
  let L = [];
  if (pv === 'od') {
    const r = await req('od', GRAPH + '/me/drive/root:/' + encodeURIComponent(ED_DIR) + ':/children?$select=id,name,size,lastModifiedDateTime,file&$top=500');
    if (r.status === 404) return [];
    L = ((await okJson(r)).value || []).filter((x) => x.file).map((x) => ({ id: x.id, name: x.name, size: x.size || 0, mt: Date.parse(x.lastModifiedDateTime) || 0 }));
  } else {
    const q = (s) => "'" + String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'") + "'";
    const find = async (qs, f) => (await okJson(await req('gd', GAPI + '/files?q=' + encodeURIComponent(qs + ' and trashed=false') + '&fields=' + encodeURIComponent('files(' + f + ')') + '&pageSize=1000&spaces=drive'))).files || [];
    const d = await find('name=' + q(ED_DIR) + " and mimeType='application/vnd.google-apps.folder' and 'root' in parents", 'id');
    if (!d.length) return [];
    L = (await find(q(d[0].id) + ' in parents', 'id,name,size,modifiedTime')).map((x) => ({ id: x.id, name: x.name, size: +x.size || 0, mt: Date.parse(x.modifiedTime) || 0 }));
  }
  return L.filter((x) => /\.matsuko$/i.test(x.name) && x.name.indexOf('~$') !== 0).map((x) => Object.assign(x, { pv })).sort((a, b) => b.mt - a.mt);
}
