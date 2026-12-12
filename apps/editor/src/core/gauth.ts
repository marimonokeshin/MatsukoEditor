/* ================================================================
   Google ドライブのログイン（サイトの中のアプリで共通：Matsuko Editor・Media Browser・Portal）
   - 鍵は localStorage の matsuko.gd にだけ置く（同じサイトのアプリで共有。サーバーには保存しない）
   - サーバーにクライアント シークレットがあるとき（/api/ping の gcode）：コードと PKCE でログインし、
     更新の鍵（rt）を受け取る。アクセストークンが切れたら、サーバーの /api/gtoken を通して自動で更新する
   - ないとき：今までどおりアクセストークンだけ（約 1 時間。切れたら再ログイン）
   - 戻り先はサイトの /auth/（小さなページ。ポップアップでは何もしない）
   - Scenario Writer（サイトの public/sw-cloud.js）にも、同じ形の処理がある
   ================================================================ */

export interface GTok { at: string; exp: number; rt?: string; name: string; email: string }
export interface GUser { name: string; email: string }

const KEY = 'matsuko.gd';
const AUTH = 'https://accounts.google.com/o/oauth2/v2/auth';
export const GSCOPE = 'openid email profile https://www.googleapis.com/auth/drive.file';

/** id：クライアント ID。code：サーバーで受け渡しができるか。api：/api/ の場所 */
export const GA = { id: '', code: false, api: '/api/', redir: () => location.origin + '/auth/' };

const now = () => Math.floor(Date.now() / 1000);
export function gaLoad(): GTok | null { try { return JSON.parse(localStorage.getItem(KEY) || 'null'); } catch { return null; } }
function save(v: GTok | null): void { try { if (v) localStorage.setItem(KEY, JSON.stringify(v)); else localStorage.removeItem(KEY); } catch { /* 保存できない */ } }
function rnd(n: number): string { const c = 'abcdefghijkmnpqrstuvwxyz23456789', a = new Uint8Array(n); crypto.getRandomValues(a); let s = ''; for (let i = 0; i < n; i++) s += c[a[i] % c.length]; return s; }
function b64u(buf: ArrayBuffer): string { let s = ''; const b = new Uint8Array(buf); for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }

export function gaInit(id: string, code: boolean, api?: string): void { GA.id = id || ''; GA.code = !!code; if (api) GA.api = api; }

/** ログインしている人（鍵が切れていても、覚えている人を返す） */
export function gaUser(): GUser | null { const t = gaLoad(); return t && t.email ? { name: t.name || '', email: t.email } : null; }
/** 今すぐ使えるか（アクセストークンが生きている、または更新の鍵がある） */
export function gaReady(): boolean { const t = gaLoad(); return !!(t && ((t.at && t.exp - 60 > now()) || (t.rt && GA.code))); }
/** 状態：none（ログインしていない）・ok・expired（切れている。再ログインが要る） */
export function gaState(): 'none' | 'ok' | 'expired' { return !gaUser() ? 'none' : gaReady() ? 'ok' : 'expired'; }
/** ログインの解除 */
export function gaClear(): void { save(null); }
/** 401 を受けたとき：アクセストークンを切れたことにする */
export function gaExpire(): void { const t = gaLoad(); if (t) { t.exp = 0; save(t); } }

let refreshing: Promise<string> | null = null;
async function refresh(rt: string): Promise<string> {
  const r = await fetch(GA.api + 'gtoken', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ refresh_token: rt }) });
  const j = await r.json().catch(() => ({}));
  const t = gaLoad();
  if (!r.ok || !j.access_token) {
    // 更新の鍵が使えなくなった（取り消された・長く使っていない）：鍵だけ消して、人は覚えておく
    if (r.status === 400 && t) { delete t.rt; t.exp = 0; save(t); }
    throw new Error('LOGIN');
  }
  save({ at: j.access_token, exp: now() + (+j.expires_in || 3600), rt: j.refresh_token || (t && t.rt) || rt, name: (t && t.name) || '', email: (t && t.email) || '' });
  return j.access_token;
}
/** 使えるアクセストークン（切れていれば更新する。できなければ LOGIN） */
export async function gaToken(): Promise<string> {
  const t = gaLoad();
  if (t && t.at && t.exp - 60 > now()) return t.at;
  if (t && t.rt && GA.code) {
    if (!refreshing) refreshing = refresh(t.rt).finally(() => { refreshing = null; });
    return refreshing;
  }
  throw new Error('LOGIN');
}

/** ポップアップの戻り（同じサイトに戻ったら、? か # の値を返す） */
export function popupResult(href: string, origin: string, st: string): URLSearchParams | null {
  if (!href || href.indexOf(origin) !== 0) return null;
  let u: URL; try { u = new URL(href); } catch { return null; }
  for (const s of [u.search.replace(/^\?/, ''), u.hash.replace(/^#/, '')]) {
    const p = new URLSearchParams(s);
    if (p.get('state') === st) return p;
  }
  return null;
}

/**
 * ログインの窓を開く。ポップアップを止められないように、押した操作の中で（await の前に）呼ぶこと。
 * hint：選んだ状態にしておくメールアドレス
 */
export function gaLogin(hint?: string): Promise<GUser | null> {
  if (!GA.id) return Promise.reject(new Error('使えません'));
  const w = window.open('', 'matsuko-gd', 'width=520,height=680');
  if (!w) return Promise.reject(new Error('popup'));
  const st = 'gd' + rnd(20), ver = rnd(64), code = GA.code;
  const old = gaLoad();
  const mail = hint || (old && old.email) || '';
  const go = code ? crypto.subtle.digest('SHA-256', new TextEncoder().encode(ver)).then((d) => b64u(d)) : Promise.resolve('');
  return go.then((ch) => {
    const p = new URLSearchParams({ client_id: GA.id, redirect_uri: GA.redir(), scope: GSCOPE, state: st, include_granted_scopes: 'true' });
    if (code) {
      p.set('response_type', 'code'); p.set('access_type', 'offline'); p.set('code_challenge', ch); p.set('code_challenge_method', 'S256');
      // 更新の鍵は、同意の画面を出したときだけ受け取れる
      if (!(old && old.rt)) p.set('prompt', 'consent' + (mail ? '' : ' select_account'));
    } else p.set('response_type', 'token');
    if (mail) p.set('login_hint', mail); else if (!p.get('prompt')) p.set('prompt', 'select_account');
    w.location.href = AUTH + '?' + p.toString();
    return new Promise<URLSearchParams>((ok, ng) => {
      const t = setInterval(() => {
        if (w.closed) { clearInterval(t); ng(new Error('cancel')); return; }
        let href = ''; try { href = w.location.href; } catch { return; }
        const hs = popupResult(href, location.origin, st);
        if (!hs) return;
        clearInterval(t); try { w.close(); } catch { /* 閉じられない */ }
        if (hs.get('error')) ng(new Error(hs.get('error_description') || hs.get('error') || 'error')); else ok(hs);
      }, 100);
    });
  }).then(async (hs) => {
    let at = '', exp = 0, rt = '', scope = '';
    if (code) {
      const r = await fetch(GA.api + 'gtoken', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: hs.get('code'), verifier: ver }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j.access_token) throw new Error(j.desc || j.error || 'ログインできませんでした');
      at = j.access_token; exp = now() + (+j.expires_in || 3600); rt = j.refresh_token || ''; scope = j.scope || '';
    } else { at = hs.get('access_token') || ''; exp = now() + (+(hs.get('expires_in') || 0) || 3600); scope = hs.get('scope') || ''; }
    if (!/drive\.file/.test(scope)) throw new Error('Google ドライブへのアクセスが許可されていません');
    const u: { name?: string; email?: string } = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', { headers: { Authorization: 'Bearer ' + at } }).then((r) => (r.ok ? r.json() : {})).catch(() => ({}));
    const o = gaLoad();
    const same = !o || !u.email || o.email === u.email;
    save({ at, exp, rt: rt || (same && o && o.rt) || undefined, name: u.name || (same && o && o.name) || '', email: u.email || (same && o && o.email) || '' });
    return gaUser();
  });
}

/* ---------- デスクトップ版への受け渡し（docs/cloud-sync-plan.md の段階 3） ----------
   デスクトップ版は Google のログインをアプリの中でできないため、いつものブラウザーでログインして、鍵を渡す。
   鍵（AES-GCM の 32 バイト）はアドレスの # にだけ置くので、サーバー（/api/handoff）には暗号にしたものしか届かない */
function ub64(s: string): Uint8Array { const b = atob(s.replace(/-/g, '+').replace(/_/g, '/')); const a = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) a[i] = b.charCodeAt(i); return a; }
/** 受け渡しの鍵を作る（base64url） */
export function handKey(): string { const a = new Uint8Array(32); crypto.getRandomValues(a); return b64u(a.buffer); }
/** 受け渡しのコード（40 文字） */
export function handCode(): string { return rnd(40); }
function aes(k: string, use: KeyUsage): Promise<CryptoKey> { return crypto.subtle.importKey('raw', ub64(k) as BufferSource, 'AES-GCM', false, [use]); }
/** 暗号にする（base64url の iv + 本体） */
export async function seal(k: string, v: unknown): Promise<string> {
  const iv = new Uint8Array(12); crypto.getRandomValues(iv);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await aes(k, 'encrypt'), new TextEncoder().encode(JSON.stringify(v))));
  const out = new Uint8Array(12 + ct.length); out.set(iv); out.set(ct, 12);
  return b64u(out.buffer);
}
/** 暗号を戻す（鍵が違う・壊れていれば例外） */
export async function unseal<T>(k: string, d: string): Promise<T> {
  const a = ub64(d);
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: a.slice(0, 12) }, await aes(k, 'decrypt'), a.slice(12));
  return JSON.parse(new TextDecoder().decode(pt)) as T;
}
/** 受け取ったログインを入れる（形を確かめる） */
export function gaSet(v: Partial<GTok> | null): boolean {
  if (!v || typeof v.at !== 'string' || !v.at || typeof v.email !== 'string') return false;
  save({ at: v.at, exp: +(v.exp || 0), rt: typeof v.rt === 'string' && v.rt ? v.rt : undefined, name: String(v.name || ''), email: v.email });
  return true;
}
