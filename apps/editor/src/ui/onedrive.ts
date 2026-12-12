// @ts-nocheck
/* ================================================================
   ブラウザ版：OneDrive に保存する・OneDrive から開く（docs/cloud-storage-plan.md の段階 4）
   - Yahibo Studio のサイト（/editor/）のときだけ使える。サイトのログインと同じ Microsoft のアプリ（/api/ping の clientId）を使い、
     戻る場所もサイトのログインと同じ /scenario/ にする（アプリの登録を増やさないため）。ポップアップで開き、
     戻ってきたアドレスの # から受け取る（Scenario Writer のログインは ? で受け取るので、ぶつからない）
   - 保存先は OneDrive の「Matsuko Editor」フォルダー（デスクトップ版で OneDrive を保存先にしたときと同じ場所）
   - 中身はデスクトップ版と同じプロジェクトファイル（.matsuko）。サーバー（D1）には何も置かない
   - ロックはデスクトップ版と同じ「名前.matsuko-lock」。版の確認は OneDrive の eTag（If-Match）
   - ログインの鍵はこのブラウザ（localStorage の matsuko.od）にだけ置く。「ログインの解除」で消す
   - Google ドライブも同じ画面で使う（docs/account-plan.md の段階 5-1。中身は gdrive.ts）。PV が今使うクラウド
   ================================================================ */
import { S } from './state';
import { P } from './project';
import { HOST, projName, forDisk, saveNow, unpackProject } from './desktop';
import { GA, gaSet, handCode, handKey, unseal } from '../core/gauth';
import { listen } from '@tauri-apps/api/event';
import { ACT } from './actions';
import { toast } from './menus';
import { btn, h } from './util';
import { bytes, progressHide, progressSet, progressShow } from './progressDlg';
import { buildProjectFile, openProjectBlob } from './projectFile';
import { webCurId, webDrop } from './webProjects';
import { GD, gdInit, gdPick, gdPickId, gdText } from './gdrive';
import { LIB } from './library';
import { importFiles } from './importWeb';
import { draw } from './render';
import { kindOfName } from '../core/library';
import { credFromDownload } from '../core/credits';

var AUTH = 'https://login.microsoftonline.com/common/oauth2/v2.0/';
var GRAPH = 'https://graph.microsoft.com/v1.0';
var SCOPE = 'openid profile offline_access User.Read Files.ReadWrite';
/* チームで共有されたほかの人の OneDrive のファイルを読み書きするとき（段階 4）。ログインに all を覚えておく */
var SCOPE_ALL = 'openid profile offline_access User.Read Files.ReadWrite.All';
function scope() { var t = load(); return t && t.all ? SCOPE_ALL : SCOPE; }
export function odAll() { var t = load(); return !!(t && t.all); }
var KEY = 'matsuko.od';
var DIR = 'Matsuko Editor';
var EXT = '.matsuko';
var STALE = 15 * 60; /* 秒。これより古いロックは無いものとみなす（デスクトップ版の pkglock.rs と同じ） */
var BEAT = 4 * 60 * 1000;
var CHUNK = 320 * 1024 * 16; /* 5 MiB（320 KiB の倍数） */
var RUN = Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

/** cfg：undefined まだ調べていない・null 使えない・{clientId} 使える */
export var OD = { cfg: undefined, files: null, busy: false, link: null, glink: null, acct: '' };
/** 今使うクラウド：od（OneDrive）・gd（Google ドライブ） */
var PV = 'od';
function B() { return PV === 'gd' ? GD : ODB; }
function NM() { return B().name; }
/** 名前と助詞のあいだ：英字で終わる名前（OneDrive）だけ空ける */
function J(n) { return /[A-Za-z]$/.test(n) ? n + ' ' : n; }

function rnd(n) { var c = 'abcdefghijkmnpqrstuvwxyz23456789', a = new Uint8Array(n), s = ''; crypto.getRandomValues(a); for (var i = 0; i < n; i++) s += c[a[i] % c.length]; return s; }
function b64u(buf) { var s = '', b = new Uint8Array(buf); for (var i = 0; i < b.length; i++) s += String.fromCharCode(b[i]); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
function now() { return Math.floor(Date.now() / 1000); }
function load() { try { return JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (e) { return null; } }
function store(v) { try { if (v) localStorage.setItem(KEY, JSON.stringify(v)); else localStorage.removeItem(KEY); } catch (e) { } }
/* ログインの戻り先（Entra・Google に登録したもの。小さなページ） */
function redir() { return location.origin + '/auth/'; }

/** 使えるか（サイトの /editor/ で、ログインのアプリが決まっているとき） */
export function odOn() { return !HOST && !!(OD.cfg && OD.cfg.clientId); }
export function gdOn() { return !!(OD.cfg && OD.cfg.googleId); }
/** ログインしている人（なければ null） */
export function odUser() { var t = load(); return t && t.rt ? { name: t.name || '', email: t.email || '' } : null; }

/* デスクトップ版（docs/cloud-sync-plan.md の段階 3）：Google ドライブだけ API で使う（OneDrive は同期フォルダー）。
   ログインはいつものブラウザーでして、暗号にした鍵をサイトの /api/handoff で受け取る */
var SITE = 'https://yahibostudio.pages.dev/';
function check() {
  if (OD.cfg !== undefined) return;
  OD.cfg = null;
  if (HOST) {
    fetch(SITE + 'api/ping', { cache: 'no-store' }).then(function (r) { return r.ok ? r.json() : null; }).then(function (j) {
      if (!j || !j.googleId) return;
      OD.cfg = { clientId: '', googleId: j.googleId };
      gdInit(j.googleId, !!j.gcode); GA.api = SITE + 'api/';
      GD.login = deskLogin;
      afterCfg();
    }).catch(function () { });
    return;
  }
  if (!/^https:$/.test(location.protocol) || window.self !== window.top) return;
  fetch(location.origin + '/api/ping', { cache: 'no-store' }).then(function (r) { return r.ok ? r.json() : null; }).then(function (j) {
    if (j && (j.clientId || j.googleId)) { OD.cfg = { clientId: j.clientId || '', googleId: j.googleId || '' }; gdInit(OD.cfg.googleId, !!j.gcode, redir); afterCfg(); linked(); fromPortal(); }
  }).catch(function () { });
}
var afterCfg = function () { };

/* ---------- Yahibo アカウント（同じサイトの Portal・Scenario Writer と同じログイン。localStorage の ysw.team） ----------
   OneDrive にログインしたら、アカウントに OneDrive（メールアドレスだけ）を紐づける。
   ほかの端末・アプリでは、紐づけた OneDrive のアカウントを選んだ状態でログインの窓を開く */
function yahibo() {
  var t = null; try { t = JSON.parse(localStorage.getItem('ysw.team') || 'null'); } catch (e) { }
  return t && t.tok && /^(ms|ya)_/.test(t.pid || '') ? t : null;
}
function acct(body) {
  var y = yahibo(); if (!y) return Promise.resolve(null);
  var o = { method: body ? 'POST' : 'GET', headers: { 'x-pid': y.pid, 'x-tok': y.tok }, cache: 'no-store' };
  if (body) { o.headers['content-type'] = 'application/json'; o.body = JSON.stringify(body); }
  return fetch(location.origin + '/api/account', o).then(function (r) { return r.ok ? r.json() : null; }).then(function (j) { return j && j.account; }).catch(function () { return null; });
}
function linked() {
  acct().then(function (a) { var c = a && a.cloud || {}; OD.link = c.onedrive ? c.onedrive.email || '' : null; OD.glink = c.gdrive ? c.gdrive.email || '' : null; GD.hint = OD.glink; OD.acct = a ? a.name || a.email || '' : ''; afterCfg(); });
}
function linkNow() {
  var b = B(), u = b.user(), k = b.id === 'gd' ? 'gdrive' : 'onedrive', f = b.id === 'gd' ? 'glink' : 'link';
  if (!u || !u.email || !yahibo() || OD[f] === u.email) return;
  var c = {}; c[k] = { email: u.email };
  acct({ cloud: c }).then(function (a) { if (a) { OD[f] = u.email; if (b.id === 'gd') GD.hint = u.email; toast('Yahibo アカウントに ' + J(b.name) + 'を紐づけました'); } });
}

/* ---------- ログイン（コードと PKCE。ポップアップ） ---------- */
function odLoginRaw(all) {
  if (!odOn()) return Promise.reject(new Error('使えません'));
  var ver = rnd(64), st = 'od' + rnd(20);
  /* ポップアップは押した直後に開く（ブラウザが止めないように）。アドレスはあとで入れる */
  var w = window.open('', 'matsuko-od', 'width=520,height=680');
  if (!w) { toast('ポップアップを許可してください'); return Promise.reject(new Error('popup')); }
  return crypto.subtle.digest('SHA-256', new TextEncoder().encode(ver)).then(function (dg) {
    var q = new URLSearchParams({ client_id: OD.cfg.clientId, response_type: 'code', redirect_uri: redir(), response_mode: 'fragment', scope: all || odAll() ? SCOPE_ALL : SCOPE, state: st, code_challenge: b64u(dg), code_challenge_method: 'S256' });
    /* Yahibo アカウントに紐づけた OneDrive があれば、そのアカウントを選んだ状態で開く */
    if (OD.link) q.set('login_hint', OD.link); else q.set('prompt', 'select_account');
    w.location.href = AUTH + 'authorize?' + q.toString();
    return new Promise(function (ok, ng) {
      var t = setInterval(function () {
        if (w.closed) { clearInterval(t); ng(new Error('cancel')); return; }
        var href = ''; try { href = w.location.href; } catch (e) { return; }
        if (!href || href.indexOf(location.origin) !== 0) return;
        var hs = new URLSearchParams((w.location.hash || '').replace(/^#/, ''));
        if (hs.get('state') !== st) return;
        clearInterval(t); try { w.close(); } catch (e) { }
        if (hs.get('error')) ng(new Error(hs.get('error_description') || hs.get('error')));
        else ok(hs.get('code'));
      }, 100);
    });
  }).then(function (code) {
    return tokenReq({ grant_type: 'authorization_code', code: code, redirect_uri: redir(), code_verifier: ver, scope: all || odAll() ? SCOPE_ALL : SCOPE }, all || odAll());
  }).then(function () { return odUser(); });
}
/** 今のクラウドにログインする */
export function odLogin() {
  var b = B();
  return b.login().then(function (u) { toast(J(b.name) + 'にログインしました' + (u && u.name ? '（' + u.name + '）' : '')); linkNow(); return u; });
}
function tokenReq(p, all) {
  var body = new URLSearchParams(Object.assign({ client_id: OD.cfg.clientId, scope: scope() }, p));
  return fetch(AUTH + 'token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: body }).then(function (r) { return r.json(); }).then(function (j) {
    if (!j.access_token) throw new Error(j.error_description || j.error || 'token');
    var old = load() || {}, id = {};
    try { if (j.id_token) id = JSON.parse(decodeURIComponent(escape(atob(j.id_token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))))); } catch (e) { }
    store({ at: j.access_token, rt: j.refresh_token || old.rt, exp: now() + (j.expires_in || 3600), name: id.name || old.name || '', email: id.preferred_username || old.email || '', all: all === undefined ? !!old.all || undefined : all || undefined });
    return j.access_token;
  });
}
function token() {
  var t = load();
  if (!t || !t.rt) return Promise.reject(new Error('LOGIN'));
  if (t.at && t.exp - 60 > now()) return Promise.resolve(t.at);
  return tokenReq({ grant_type: 'refresh_token', refresh_token: t.rt }).catch(function () { store(null); throw new Error('LOGIN'); });
}
/** ログインの解除：このブラウザの鍵を消す（使っているロックは先に手放す） */
export function odLogout() { var b = B(); return release().then(function () { b.clear(); OD.files = null; if (S.od && S.od.pv === b.id) S.od = null; toast(J(b.name) + 'のログインを解除しました'); }); }

/* ---------- Graph ---------- */
function g(path, o) {
  o = o || {};
  return token().then(function (at) {
    var hd = Object.assign({ Authorization: 'Bearer ' + at }, o.headers || {});
    return fetch(/^https:/.test(path) ? path : GRAPH + path, Object.assign({}, o, { headers: hd }));
  });
}
function itemPath(name) { return '/me/drive/root:/' + encodeURIComponent(DIR) + '/' + encodeURIComponent(name); }
function jsonOrThrow(r) { if (r.ok) return r.status === 204 ? null : r.json(); return r.json().catch(function () { return {}; }).then(function (j) { var e = new Error((j.error && j.error.message) || 'HTTP ' + r.status); e.status = r.status; throw e; }); }

/** 「Matsuko Editor」フォルダーのプロジェクトファイル（ロックの持ち主つき） */
function odListRaw() {
  return g('/me/drive/root:/' + encodeURIComponent(DIR) + ':/children?$select=id,name,size,lastModifiedDateTime,eTag,file&$top=500').then(function (r) {
    if (r.status === 404) return { value: [] };
    return jsonOrThrow(r);
  }).then(function (j) {
    var all = (j.value || []).filter(function (x) { return x.file; });
    var locks = {};
    all.forEach(function (x) { if (/\.matsuko-lock$/i.test(x.name)) locks[x.name.slice(0, -5)] = x; });
    var L = all.filter(function (x) { return /\.matsuko$/i.test(x.name) && x.name.indexOf('~$') !== 0; });
    return Promise.all(L.map(function (x) {
      var lk = locks[x.name];
      return (lk ? odReadLock(x.name) : Promise.resolve(null)).then(function (o) { return { id: x.id, name: x.name, size: x.size, mt: Date.parse(x.lastModifiedDateTime) || 0, eTag: x.eTag, lockedBy: other(o, ODB) }; });
    })).then(function (v) { v.sort(function (a, b) { return b.mt - a.mt; }); return v; });
  });
}

/* ---------- ロック（デスクトップ版の pkglock.rs と同じ形） ---------- */
function me(b) { var u = (b || B()).user() || {}; return { user: u.name || u.email || '', host: HOST ? 'デスクトップ版' : 'ブラウザ', run: RUN, app: 'Matsuko Editor' }; }
/** ほかの人が使っているロックか（自分のもの・古いものは null） */
export function other(o, b) {
  if (!o) return null;
  var m = me(b);
  if (o.run === m.run || (o.user === m.user && String(o.host).toLowerCase() === m.host.toLowerCase())) return null;
  if (now() - Math.max(o.beat || 0, o.since || 0) > STALE) return null;
  return o;
}
function odReadLock(name) {
  return g(itemPath(name + '-lock') + ':/content').then(function (r) { return r.ok ? r.json().catch(function () { return null; }) : null; }).catch(function () { return null; });
}
function odPutLock(name, o) { return g(itemPath(name + '-lock') + ':/content', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(o) }); }
function odDelLock(name) { return g(itemPath(name + '-lock'), { method: 'DELETE' }); }
function odDelLockNow(name) {
  var t = load(); if (!t || !t.at || t.exp <= now()) return;
  try { fetch(GRAPH + itemPath(name + '-lock'), { method: 'DELETE', keepalive: true, headers: { Authorization: 'Bearer ' + t.at } }); } catch (e) { }
}
/** OneDrive の読み書き（Google ドライブは gdrive.ts の GD。どちらも同じ形） */
var ODB = { id: 'od', name: 'OneDrive', on: odOn, user: odUser, ready: function () { return !!odUser(); }, login: odLoginRaw, clear: function () { store(null); },
  list: function () { return odListRaw(); }, readLock: odReadLock, putLock: odPutLock, delLock: odDelLock, delLockNow: odDelLockNow,
  upload: function (name, blob, eTag, force, onp) { return odUpload(name, blob, eTag, force, onp); }, download: function (id, onp) { return odDownload(id, onp); } };
function writeLock(b, name, since) {
  var o = me(b); o.since = since || now(); o.beat = now();
  return b.putLock(name, o).then(function () { return o; }).catch(function () { return null; });
}
var LOCK = null, BEATT = 0; /* { b, name, since } */
function take(name) {
  var b = B(), same = LOCK && LOCK.b === b && LOCK.name === name;
  var p = LOCK && !same ? release() : Promise.resolve();
  return p.then(function () { return writeLock(b, name, same ? LOCK.since : 0); }).then(function (o) {
    if (!o) return;
    LOCK = { b: b, name: name, since: o.since };
    clearInterval(BEATT);
    BEATT = setInterval(function () { var L = LOCK; if (!L) return; L.b.readLock(L.name).then(function (cur) { if (LOCK === L && !other(cur, L.b)) writeLock(L.b, L.name, L.since); }); }, BEAT);
  });
}
function release() {
  clearInterval(BEATT);
  if (!LOCK) return Promise.resolve();
  var b = LOCK.b, name = LOCK.name; LOCK = null;
  return b.readLock(name).then(function (cur) {
    if (!cur || cur.run !== RUN) return;
    return b.delLock(name);
  }).catch(function () { });
}
/* 閉じるとき：ロックを消す（keepalive で、ページが閉じても送る） */
function releaseNow() {
  if (!LOCK) return;
  LOCK.b.delLockNow(LOCK.name);
  LOCK = null;
}

/* ---------- 保存（eTag で、ほかの人の変更を上書きしない） ---------- */
/** blob を name で保存する。eTag：上書きしてよい版（なければ新しいファイル。同じ名前があれば EXISTS）。force：確かめずに上書き */
export function odUpload(name, blob, eTag, force, onp) { return odUploadTo(itemPath(name) + ':', blob, eTag, force, onp); }
/** base：「/me/drive/root:/…/名前:」か「/drives/…/items/…」（ID で。チームで共有されたファイル） */
function odUploadTo(base, blob, eTag, force, onp) {
  var cb = force ? 'replace' : eTag ? 'replace' : 'fail';
  var hd = {}; if (eTag && !force) hd['If-Match'] = eTag;
  var fail = function (e) { if (e.status === 412) throw new Error('CHANGED'); if (e.status === 409) throw new Error('EXISTS'); throw e; };
  if (blob.size <= 4 * 1024 * 1024) {
    return g(base + '/content?@microsoft.graph.conflictBehavior=' + cb, { method: 'PUT', headers: Object.assign({ 'content-type': 'application/octet-stream' }, hd), body: blob }).then(jsonOrThrow).catch(fail);
  }
  return g(base + '/createUploadSession', { method: 'POST', headers: Object.assign({ 'content-type': 'application/json' }, hd), body: JSON.stringify({ item: { '@microsoft.graph.conflictBehavior': cb } }) }).then(jsonOrThrow).catch(fail).then(function (s) {
    var url = s.uploadUrl, off = 0, total = blob.size;
    function next() {
      var end = Math.min(off + CHUNK, total);
      if (onp) onp(off, total);
      return fetch(url, { method: 'PUT', headers: { 'Content-Range': 'bytes ' + off + '-' + (end - 1) + '/' + total }, body: blob.slice(off, end) }).then(function (r) {
        if (r.status === 202) { off = end; return next(); }
        return jsonOrThrow(r);
      });
    }
    return next();
  });
}
export function odDownload(id, onp, drive) {
  return g((drive ? '/drives/' + encodeURIComponent(drive) : '/me/drive') + '/items/' + encodeURIComponent(id) + '/content').then(function (r) {
    if (!r.ok) return jsonOrThrow(r);
    var total = +r.headers.get('content-length') || 0;
    if (!r.body || !onp) return r.blob();
    var rd = r.body.getReader(), parts = [], got = 0;
    return (function step() { return rd.read().then(function (x) { if (x.done) return new Blob(parts); parts.push(x.value); got += x.value.length; onp(got, total); return step(); }); })();
  });
}

/* ---------- 画面 ---------- */
/** 開いているプロジェクトの OneDrive のファイル（ほかのプロジェクトに切り替えたら null） */
function cur() { if (S.od && S.od.p !== P) { shRelease(); S.od = null; release(); } return S.od || null; }
function fname() { return (cur() && cur().name) || ((projName() || '無題のプロジェクト').replace(/[\\/:*?"<>|]/g, '_').trim() || 'project') + EXT; }
function needLogin(fn) { if (B().ready()) return fn(); return odLogin().then(fn, function (e) { if (e && e.message !== 'cancel' && e.message !== 'popup') toast('ログインできませんでした：' + e.message); }); }
function dlg(title, body, btns, w) {
  var d = document.getElementById('dlg');
  d.innerHTML = '<div class="dlg" role="dialog" aria-modal="true" aria-labelledby="dlgT" style="width:' + (w || 480) + 'px"><h2 id="dlgT">' + title + '</h2>' + body + '<div class="row" style="gap:8px;justify-content:flex-end;flex-wrap:wrap">' + btns + '</div></div>';
  d.hidden = false; var b = d.querySelector('.pri'); if (b) b.focus();
}
function close() { document.getElementById('dlg').hidden = true; }
/* ログインが切れたとき：その場で「再ログイン」を出し、ログインしたら続きをやり直す */
var again = null;
function relogin(pv, retry) {
  PV = pv; again = retry || null;
  var u = B().user() || {};
  dlg(J(NM()) + 'のログインが切れました', u.email ? '<p class="mu">' + h(u.name ? u.name + '（' + u.email + '）' : u.email) + '</p>' : '', btn('キャンセル', 'dlgNo', '', 'sec') + btn('再ログイン', 'odRelogin', pv, 'pri'), 420);
}
export function isLoginErr(e) { return String(e && e.message || e) === 'LOGIN'; }
function who(o) { return (o.user || '') + (o.host ? '（' + o.host + '）' : ''); }

/** OneDrive に保存（asNew：別の名前で保存） */
export function odSave(asNew, force, nameIn) {
  if (P.media.some(function (m) { return m.loading; })) return toast('素材の読み込みが完了してから保存してください');
  return needLogin(function () {
    if (cur() && cur().ro && !asNew && !force) { roDlg(); return; }
    if (asNew && !nameIn) { nameDlg(); return; }
    var b = B(), c0 = cur(), c = c0 && c0.pv === b.id ? c0 : null, name = nameIn || fname(), eTag = !asNew && c && c.name === name ? c.eTag : null;
    progressShow(J(b.name) + 'に保存しています', name); progressSet(null);
    var onp = function (d, t) { progressSet(t ? d / t : null, 'アップロードしています…（' + bytes(d) + '／' + bytes(t) + '）'); };
    /* チームで共有されたほかの人のファイル：ID で保存する */
    var sh = !asNew && c && c.sh ? c.sh : null, byId = sh && !sh.mine;
    var job = shCheck(sh ? c : null, force).then(function () { return HOST && b.deskUpload ? deskPack(name).then(function (path) {
      progressShow(J(b.name) + 'に保存しています', name); progressSet(0, 'アップロードしています…'); GDP = onp;
      return byId ? b.deskUploadById(c.id, path, eTag, force) : b.deskUpload(name, path, eTag, force);
    }) : buildProjectFile().then(function (r) {
      progressSet(0, 'アップロードしています…');
      return byId ? (b.id === 'gd' ? b.uploadById(c.id, r.blob, eTag, force, onp) : odUploadTo('/drives/' + encodeURIComponent(sh.drive) + '/items/' + encodeURIComponent(c.id), r.blob, eTag, force, onp).then(function (j) { return { id: j.id, name: j.name, eTag: j.eTag }; }))
        : b.upload(name, r.blob, eTag, force, onp);
    }); });
    return job.then(function (it) {
      GDP = null; progressHide();
      if (HOST) S.dirty = false;
      S.od = { pv: b.id, id: it.id, eTag: it.eTag, name: it.name, ro: null, p: P, sh: sh && sh.fid === it.id ? sh : null };
      if (S.od.sh) shSaved(S.od); else { clearInterval(SHT); SHT = 0; }
      if (!byId) take(it.name);
      afterCfg();
      if (!S.od.sh) attachShare();
      toast(J(b.name) + 'の「' + DIR + '」に「' + it.name + '」を保存しました');
    }).catch(function (e) {
      GDP = null; progressHide(); var m = String(e && e.message || e);
      if (m === 'RO') roDlg();
      else if (m === 'CHANGED') changedDlg();
      else if (m === 'EXISTS') existsDlg(name);
      else if (m === 'LOGIN') relogin(b.id, function () { odSave(asNew, force, nameIn); });
      else toast('保存できませんでした：' + m);
    });
  });
}
function roDlg() {
  var c = cur(); if (c && c.pv) PV = c.pv;
  if (c.sh && c.ro && (c.ro.viewer || c.ro.free)) {
    dlg('読み取り専用で開いています', '<p>「' + h(c.name) + '」は' + (c.ro.viewer ? '閲覧者のため、上書き保存できません。' : '読み取り専用で開いています。') + '</p>', btn('キャンセル', 'dlgNo', '', 'sec') + (c.ro.viewer ? '' : btn('編集を始める', 'shTake', '', 'sec')) + btn('別の名前で保存', 'odSaveAs', 'dlg', 'pri'));
    return;
  }
  dlg('読み取り専用で開いています', '<p>「' + h(c.name) + '」は ' + h(who(c.ro)) + ' が編集中のため、上書き保存できません。</p>', btn('キャンセル', 'dlgNo', '', 'sec') + (c.sh ? btn('編集を引き継ぐ', 'shTake', '', 'sec') : '') + btn('別の名前で保存', 'odSaveAs', 'dlg', 'pri')); }
function changedDlg() { dlg('ほかの場所で保存されています', '<p>「' + h(fname()) + '」は、開いたあとにほかの PC・ブラウザで保存されています。上書きすると、その変更は消えます。</p>', btn('キャンセル', 'dlgNo', '', 'sec') + btn('上書きする', 'odForce', '', 'sec') + btn('別の名前で保存', 'odSaveAs', 'dlg', 'pri')); }
function existsDlg(name) { dlg('同じ名前のファイルがあります', '<p>' + J(NM()) + 'の「' + h(DIR) + '」に「' + h(name) + '」があります。</p>', btn('キャンセル', 'dlgNo', '', 'sec') + btn('上書きする', 'odForceAs', name, 'sec') + btn('別の名前で保存', 'odSaveAs', 'dlg', 'pri')); }
function nameDlg() {
  dlg(J(NM()) + 'に別の名前で保存', '<div class="fg" style="grid-template-columns:72px 1fr"><span class="t2">名前</span><input class="inp" id="odName" aria-label="ファイルの名前" value="' + h(fname().replace(/\.matsuko$/i, '')) + '"></div>',
    btn('キャンセル', 'dlgNo', '', 'sec') + btn('保存', 'odSaveName', '', 'pri'), 420);
  var i = document.getElementById('odName'); if (i) { i.focus(); i.select(); i.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); ACT.odSaveName(); } }); }
}

/** OneDrive から開く：一覧を出す */
export function odOpen() {
  return needLogin(function () {
    dlg(J(NM()) + 'から開く', '<p class="mu">読み込み中…</p>', btn('閉じる', 'dlgNo', '', 'sec'), 560);
    var b = B();
    b.list().then(function (L) { L.forEach(function (x) { if (x.lockedBy === undefined) x.lockedBy = other(x.lock, b); }); L.sort(function (x, y) { return y.mt - x.mt; }); OD.files = L; listDlg(); }).catch(function (e) { if (isLoginErr(e)) { relogin(b.id, odOpen); return; } OD.files = []; listDlg(String(e && e.message || e)); });
  });
}
function listDlg(err) {
  var L = OD.files || [], u = B().user() || {};
  var body = '<div class="row" style="gap:8px;justify-content:space-between;margin-bottom:8px"><span class="mu">' + J(NM()) + '› ' + h(DIR) + '</span><span class="mu">' + h(u.name || u.email || '') + '</span></div>' +
    (err ? '<p class="t-er">' + h(err) + '</p>' : '') +
    (L.length ? '<div class="odl">' + L.map(function (x, i) {
      return '<div class="odr"><div class="odn"><b title="' + h(x.name) + '">' + h(x.name.replace(/\.matsuko$/i, '')) + '</b><span class="mu">' + new Date(x.mt).toLocaleString() + '・' + bytes(x.size) + (x.lockedBy ? '・<span class="t-wn">' + h(who(x.lockedBy)) + ' が編集中</span>' : '') + '</span></div>' + btn('開く', 'odOpenItem', String(i), 's') + '</div>';
    }).join('') + '</div>' : err ? '' : '<p class="mu">まだありません</p>');
  dlg(J(NM()) + 'から開く', body, btn('再読み込み', 'odReload', '', 'sec') + btn('閉じる', 'dlgNo', '', 'pri'), 560);
}
/* Portal の「クラウドのプロジェクト」から：?cloud=od|gd&id=… で開く */
function fromPortal() {
  var u = new URL(location.href), pv = u.searchParams.get('cloud'), id = u.searchParams.get('id') || '';
  if (!pv) return;
  var pj = u.searchParams.get('share') || '';
  ['cloud', 'id', 'name', 'share'].forEach(function (k) { u.searchParams.delete(k); });
  history.replaceState(null, '', u.pathname + u.search + u.hash);
  if (pj) openShare(pj, pv, id); else openById(pv, id);
}
/** クラウドのファイルを ID で開く（Portal から。デスクトップ版は Google ドライブだけ） */
export function openById(pv, id) {
  if ((pv !== 'od' && pv !== 'gd') || !/^[A-Za-z0-9!_.-]{1,200}$/.test(id)) return;
  if (OD.cfg === undefined || (OD.cfg === null && HOST && !(openById.n > 20))) { openById.n = (openById.n || 0) + 1; check(); setTimeout(function () { openById(pv, id); }, 500); return; }
  if ((pv === 'od' && !odOn()) || (pv === 'gd' && !gdOn())) { toast('このクラウドは使えません'); return; }
  PV = pv;
  var go = function () {
    B().list().then(function (L) {
      var b = B(); L.forEach(function (x) { if (x.lockedBy === undefined) x.lockedBy = other(x.lock, b); });
      OD.files = L;
      var i = L.findIndex(function (x) { return x.id === id; });
      if (i < 0) toast('ファイルが見つかりませんでした'); else openItem(i);
    }, function (e) { if (isLoginErr(e)) relogin(pv, go); else toast('開けませんでした：' + (e && e.message || e)); });
  };
  if (B().ready()) go();
  else { again = go; dlg(J(NM()) + 'にログイン', '', btn('キャンセル', 'dlgNo', '', 'sec') + btn('ログイン', 'odRelogin', pv, 'pri'), 420); }
}
function openItem(i) {
  var x = (OD.files || [])[+i]; if (!x) return;
  close();
  var b = B();
  if (HOST && b.deskDownload) {
    progressShow(J(b.name) + 'から読み込んでいます', x.name); progressSet(null);
    GDP = function (d, t) { progressSet(t ? d / t : null, bytes(d) + (t ? '／' + bytes(t) : '')); };
    b.deskDownload(x.id, x.name).then(function (path) { GDP = null; progressHide(); return unpackProject(path); }).then(function (o) {
      if (!o) return;
      S.od = { pv: b.id, id: x.id, eTag: x.eTag, name: x.name, ro: x.lockedBy || null, p: P };
      if (x.lockedBy) toast(who(x.lockedBy) + ' が編集中のため、読み取り専用で開きました');
      else take(x.name);
      attachShare(); afterCfg();
    }).catch(function (e) { GDP = null; progressHide(); if (isLoginErr(e)) relogin(b.id, function () { openItem(i); }); else toast('開けませんでした：' + (e && e.message || e)); });
    return;
  }
  progressShow(J(b.name) + 'から読み込んでいます', x.name); progressSet(null);
  b.download(x.id, function (d, t) { progressSet(t ? d / t : null, bytes(d) + (t ? '／' + bytes(t) : '')); }).then(function (blob) {
    progressHide();
    var f = new File([blob], x.name, { type: 'application/zip' });
    openProjectBlob(f, function () {
      S.od = { pv: b.id, id: x.id, eTag: x.eTag, name: x.name, ro: x.lockedBy || null, p: P };
      if (x.lockedBy) toast(who(x.lockedBy) + ' が編集中のため、読み取り専用で開きました');
      else take(x.name);
      attachShare(); afterCfg();
    });
  }).catch(function (e) { progressHide(); if (isLoginErr(e)) relogin(b.id, function () { openItem(i); }); else toast('開けませんでした：' + (e && e.message || e)); });
}

/** 環境設定の「クラウド」（ブラウザ版） */
export function odPrefs(prefRow) {
  function row(b, pre) {
    var u = b.user();
    return prefRow(b.name, '<span class="row" style="gap:10px;flex-wrap:wrap;justify-content:flex-end">' + (u ? '<span class="t2">' + h(u.name || u.email) + '</span>' + (b.ready() ? '' : '<span class="t-wn">切れています</span>' + btn('再ログイン', pre + 'Login', '', 's')) + btn('ログインの解除', pre + 'Logout', '', 's') : '<span class="mu">ログインしていません</span>' + btn('ログイン', pre + 'Login', '', 's')) + '</span>');
  }
  var ln = [OD.link ? 'OneDrive：' + OD.link : '', OD.glink ? 'Google ドライブ：' + OD.glink : ''].filter(Boolean).join('、');
  return '<h3>クラウド</h3>' +
    (odOn() ? row(ODB, 'od') : '') + (gdOn() ? row(GD, 'gd') : '') +
    prefRow('保存する場所', '<span class="pdpath pdval">' + [odOn() ? 'OneDrive' : '', gdOn() ? 'Google ドライブ' : ''].filter(Boolean).join('・') + ' › ' + h(DIR) + '</span>') +
    (yahibo() ? prefRow('Yahibo アカウント', '<span class="t2">' + h(OD.acct || '') + (ln ? '（' + h(ln) + '）' : '') + '</span>') : '');
}

/* ---------- デスクトップ版：保存の写し・ログインの受け渡し ---------- */
var GDP = null; /* 送り・受けの進み具合（gdapi.rs の gd-progress） */
function deskPack(name) {
  if (!HOST.project.current) return Promise.reject(new Error('プロジェクトが開かれていません'));
  return saveNow().then(function () { return window.__TAURI_INTERNALS__.invoke('gd_path', { name: name }); }).then(function (path) {
    progressShow('プロジェクトをまとめています', name); progressSet(null);
    return HOST.project.pack(forDisk(), path, true).then(function () { return path; });
  });
}
function deskCode(c) { var x = c.slice(0, 6).toUpperCase(); return x.slice(0, 3) + '-' + x.slice(3); }
var DESK = null, deskOpen = function () { };
function deskLogin() {
  var c = handCode(), k = handKey(), end = Date.now() + 600000;
  var url = SITE + 'app/?gdesk=' + c + '#k=' + k;
  DESK = c;
  deskOpen = function () { window.__TAURI_INTERNALS__.invoke('app_open_web', { url: url }).catch(function (e) { toast(String(e)); }); };
  deskOpen();
  dlg('Google ドライブにログイン', '<p class="mu" role="status">ブラウザーでログインしています…</p>' +
    '<div class="odcode"><span class="mu">確認コード</span><b>' + h(deskCode(c)) + '</b></div><p class="t-er" id="odDeskErr" role="alert"></p>',
    btn('ブラウザーをもう一度開く', 'gdDeskOpen', '', 'sec') + btn('キャンセル', 'dlgNo', '', 'sec'), 420);
  return new Promise(function (ok, ng) {
    function stop(e) { if (DESK === c) DESK = null; ng(e); }
    function tick() {
      if (DESK !== c || document.getElementById('dlg').hidden) return stop(new Error('cancel'));
      if (Date.now() > end) { close(); return stop(new Error('時間が過ぎました。もう一度ログインしてください')); }
      fetch(SITE + 'api/handoff?c=' + c, { cache: 'no-store' }).then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { return { st: r.status, ok: r.ok, j: j }; }); }).then(function (x) {
        if (DESK !== c) return stop(new Error('cancel'));
        if (x.st === 410) { close(); return stop(new Error(x.j.error || '時間が過ぎました')); }
        if (!x.ok || !x.j.d) { setTimeout(tick, 2000); return; }
        return unseal(k, x.j.d).then(function (v) {
          if (!gaSet(v)) throw new Error('受け取れませんでした');
          DESK = null; close(); ok(GD.user());
        }, function () { close(); stop(new Error('受け取れませんでした')); });
      }, function () { if (DESK === c) setTimeout(tick, 4000); });
    }
    setTimeout(tick, 2000);
  });
}

/* ---------- チームで共有（docs/cloud-sync-plan.md の段階 4） ----------
   - 持ち主が「チームに共有」で、チームのプロジェクト（Scenario Writer）のメンバーに、クラウドのファイルを共有する
     （メンバーが Yahibo アカウントに紐づけたクラウドのメールアドレスに、編集者として。中身はクラウドにだけ置く）
   - 編集するのは 1 人。サーバー（/api/p/<id>/edshare）に、編集中の人・保存の回数を置く。ほかの人は読み取り専用で開く
   - 編集中は 30 秒ごとに知らせる。読み取り専用のあいだは 30 秒ごとに調べ、新しい版が保存されたら知らせる */
var SHB = 30000, SHT = 0, SHSEEN = 0;
function teamWho() { var t = null; try { t = JSON.parse(localStorage.getItem(HOST ? 'yahibo.acct' : 'ysw.team') || 'null'); } catch (e) { } return t && t.pid && t.tok ? t : null; }
function teamBase() { if (HOST) return SITE.replace(/\/$/, ''); return /^https:$/.test(location.protocol) && /\/editor\//.test(location.pathname) ? location.origin : ''; }
/** チームで共有できるか（Yahibo Studio にログインしているか） */
export function shareOk() { return !!(teamBase() && teamWho()); }
function tapi(path, body, keep) {
  var t = teamWho(); if (!t || !teamBase()) return Promise.reject(new Error(HOST ? 'Yahibo Studio Portal でログインしてください' : 'Yahibo Studio にログインしてください'));
  var o = { method: body ? 'POST' : 'GET', headers: { 'x-pid': t.pid, 'x-tok': t.tok }, cache: 'no-store' };
  if (body) { o.headers['content-type'] = 'application/json'; o.body = JSON.stringify(body); }
  if (keep) o.keepalive = true;
  return fetch(teamBase() + '/api/' + path, o).then(function (r) {
    return r.json().catch(function () { return {}; }).then(function (j) { if (!r.ok && r.status !== 409) { var e = new Error(j.error || 'HTTP ' + r.status); e.status = r.status; throw e; } j.status = r.status; return j; });
  });
}
function shOp(sh, op, extra, keep) { return tapi('p/' + encodeURIComponent(sh.pj) + '/edshare', Object.assign({ op: op, prov: sh.pv, fid: sh.fid }, extra || {}), keep); }
function shName(x) { return (x.editorName || 'ほかのメンバー') + 'さん'; }
/** 共有をやめる（このプロジェクトを閉じる・切り替えるとき）：編集を手放す */
function shRelease(keep) {
  clearInterval(SHT); SHT = 0;
  var c = S.od; if (!c || !c.sh || c.ro) return Promise.resolve();
  return shOp(c.sh, 'release', null, keep).catch(function () { });
}
function shStart() {
  clearInterval(SHT);
  SHT = setInterval(shTick, SHB);
}
function shTick() {
  var c = S.od; if (!c || !c.sh || c.p !== P) { clearInterval(SHT); SHT = 0; return; }
  if (!c.ro) {
    shOp(c.sh, 'beat').then(function (j) {
      if (S.od !== c) return;
      if (j.lost) { c.ro = { user: shName(j.share), host: '' }; c.sh.editorName = j.share.editorName; toast(shName(j.share) + 'が編集を引き継ぎました。読み取り専用になりました'); afterCfg(); }
    }).catch(function () { });
    return;
  }
  tapi('p/' + encodeURIComponent(c.sh.pj) + '/edshare').then(function (j) {
    if (S.od !== c) return;
    var x = (j.shares || []).filter(function (y) { return y.prov === c.sh.pv && y.fid === c.sh.fid; })[0];
    if (!x) return;
    c.sh.editorName = x.editorName; c.ro = x.editor ? { user: shName(x), host: '' } : c.ro.viewer ? c.ro : { user: '', host: '', free: true };
    if (x.ver > c.sh.ver && x.ver > SHSEEN) {
      SHSEEN = x.ver;
      PV = c.pv;
      dlg('新しい版が保存されました', '<p>「' + h(c.name.replace(/\.matsuko$/i, '')) + '」が' + (x.sbyName ? ' ' + h(x.sbyName) + ' さんによって' : '') + '保存されました。</p>', btn('あとで', 'dlgNo', '', 'sec') + btn('読み込み直す', 'shReload', '', 'pri'), 420);
    }
  }).catch(function () { });
}
/** 持ち主が自分のファイルを開いた・保存したとき：共有していれば、編集を始める */
function attachShare() {
  var c = S.od; if (!c || c.sh || !shareOk()) return;
  tapi('edshares').then(function (j) {
    if (S.od !== c) return;
    var x = (j.shares || []).filter(function (y) { return y.mine && y.prov === c.pv && y.fid === c.id; })[0];
    if (!x) return;
    c.sh = { pj: x.pj, pjName: x.pjName, pv: x.prov, fid: x.fid, drive: x.drive, ver: x.ver, mine: true, editorName: '' };
    return shOp(c.sh, 'take').then(function (r) {
      if (S.od !== c) return;
      if (r.busy) { c.ro = { user: shName(r.share), host: '' }; toast(shName(r.share) + 'が編集中のため、読み取り専用で開きました'); }
      shStart(); afterCfg();
    });
  }).catch(function () { });
}

/* 「チームに共有」：チームのプロジェクトを選ぶ → メンバーに共有 */
var SHL = [];
function shareStart() {
  var c = cur();
  if (!shareOk()) return toast(HOST ? 'Yahibo Studio Portal でログインしてください' : 'Yahibo Studio にログインしてください');
  if (!c) return toast(HOST ? 'Google ドライブに保存してから共有してください' : 'OneDrive か Google ドライブに保存してから共有してください');
  if (c.sh && !c.sh.mine) return toast('ほかの人のファイルは共有できません');
  PV = c.pv;
  dlg('チームに共有', '<p class="mu">読み込んでいます…</p>', btn('閉じる', 'dlgNo', '', 'sec'), 520);
  tapi('projects').then(function (j) {
    SHL = (j.projects || []).filter(function (p) { return p && p.id && (p.roles || []).some(function (r) { return r !== '閲覧者'; }); });
    var def = (c.sh && c.sh.pj) || ((P.settings && P.settings.script) || {}).team;
    dlg('チームに共有', '<p class="mu">' + J(NM()) + '› ' + h(DIR) + ' › ' + h(c.name) + '</p>' + (SHL.length ? '<div class="odl">' + SHL.map(function (p, i) {
      var on = c.sh && c.sh.pj === p.id;
      return '<div class="odr"><div class="odn"><b title="' + h(p.name || p.id) + '">' + h(p.name || '無題のプロジェクト') + '</b><span class="mu">' + h((p.roles || []).join('・')) + '・' + (p.members || 1) + '人' + (on ? '・共有中' : '') + '</span></div>' +
        (on ? btn('共有をやめる', 'shareStop', String(i), 's') : '') + btn(on ? 'もう一度共有' : '共有', 'shareTo', String(i), p.id === def ? 'pri' : 'sec') + '</div>';
    }).join('') + '</div>' : '<p class="mu">チームのプロジェクトがありません</p>'), btn('閉じる', 'dlgNo', '', SHL.length ? 'sec' : 'pri'), 520);
  }).catch(function (e) { dlg('チームに共有', '<p class="t-er">' + h(e.message) + '</p>', btn('閉じる', 'dlgNo', '', 'pri'), 480); });
}
function shareTo(i) {
  var p = SHL[+i], c = cur(); if (!p || !c) return;
  var b = B(), pv = c.pv;
  dlg('チームに共有', '<p class="mu" role="status">「' + h(p.name || '') + '」のメンバーに共有しています…</p>', btn('閉じる', 'dlgNo', '', 'sec'), 480);
  var mem = [];
  tapi('p/' + encodeURIComponent(p.id) + '/edshare?mails=' + pv).then(function (j) {
    mem = j.members || [];
    var emails = mem.filter(function (m) { return m.email; }).map(function (m) { return m.email; });
    return (pv === 'gd' ? b.share(c.id, emails) : odShare(c.id, emails));
  }).then(function (res) {
    var drive = res.drive || '';
    return shOpAdd(p.id, pv, c, drive).then(function () { return res; });
  }).then(function (res) {
    var by = {}; (res.list || res).forEach(function (r) { by[r.email] = r; });
    c.sh = { pj: p.id, pjName: p.name || '', pv: pv, fid: c.id, drive: res.drive || '', ver: 0, mine: true, editorName: '' };
    if (!c.ro) shStart();
    var rows = mem.map(function (m) {
      var r = m.email ? by[m.email] : null;
      var st = !m.email ? '<span class="t-wn">クラウドの紐づけがありません</span>' : r && r.ok ? '共有しました（' + h(m.email) + '）' : '<span class="t-er">共有できませんでした' + (r && r.err ? '：' + h(r.err) : '') + '</span>';
      return '<div class="odr"><div class="odn"><b>' + h(m.name || '名前なし') + '</b><span class="mu">' + st + '</span></div></div>';
    }).join('');
    dlg('「' + h(p.name || '') + '」に共有しました', rows ? '<div class="odl">' + rows + '</div>' : '<p class="mu">ほかのメンバーがいません</p>', btn('閉じる', 'dlgNo', '', 'pri'), 520);
  }).catch(function (e) {
    if (isLoginErr(e)) { relogin(pv, function () { shareTo(i); }); return; }
    dlg('チームに共有', '<p class="t-er">共有できませんでした：' + h(e.message || e) + '</p>', btn('閉じる', 'dlgNo', '', 'pri'), 480);
  });
}
function shareStop(i) {
  var p = SHL[+i], c = cur(); if (!p || !c || !c.sh) return;
  dlg('共有をやめる', '<p>「' + h(p.name || '') + '」のメンバーの Portal に、このプロジェクトを出さないようにします。クラウドのファイルとその共有の設定は、そのまま残ります。</p>',
    btn('キャンセル', 'dlgNo', '', 'sec') + btn('共有をやめる', 'shareStopOk', String(i), 'pri'), 460);
}
function shareStopOk(i) {
  var p = SHL[+i], c = cur(); close(); if (!p || !c || !c.sh) return;
  shOp(c.sh, 'del').then(function () { c.sh = null; clearInterval(SHT); SHT = 0; toast('「' + (p.name || '') + '」との共有をやめました'); afterCfg(); }, function (e) { toast('共有をやめられませんでした：' + (e.message || e)); });
}
/** 上の帯：開いているクラウドのプロジェクトの状態（render.ts）。押すと、読み取り専用の窓か「チームに共有」 */
export function cloudBadge() {
  var c = S.od; if (!c || c.p !== P) return '';
  var NMS = { od: 'OneDrive', gd: 'Google ドライブ' };
  var t = c.sh ? (c.sh.pjName ? c.sh.pjName : 'チーム') : NMS[c.pv] || '';
  var ro = c.ro ? (c.ro.viewer ? '閲覧のみ' : c.ro.free ? '読み取り専用' : (c.ro.user || 'ほかの人') + ' が編集中') : c.sh ? '編集中' : '';
  var tip = (c.sh ? 'チームで共有：' + (c.sh.pjName || '') + '（' + (NMS[c.pv] || '') + '）' : NMS[c.pv] + '：' + c.name) + (ro ? '・' + ro : '');
  return '<button class="odst' + (c.ro ? ' ro' : '') + '"' + ' data-a="' + (c.ro ? 'cloudRo' : 'teamShare') + '" title="' + h(tip) + '" aria-label="' + h(tip) + '">' +
    '<svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true">' + (c.sh ? '<circle cx="7" cy="8" r="2.5"/><circle cx="13.5" cy="8" r="2.5"/><path d="M2.5 16c.6-2.4 2.3-3.6 4.5-3.6s3.9 1.2 4.5 3.6M11 12.6c.8-.2 1.6-.2 2.5-.2 2.2 0 3.9 1.2 4.5 3.6"/>' : '<path d="M6 15.5h8.5a3.5 3.5 0 0 0 .4-7A5 5 0 0 0 5.3 7.7 4 4 0 0 0 6 15.5z"/>') + '</svg>' +
    '<span>' + h(t) + '</span>' + (ro ? '<span class="odst-s">' + h(ro) + '</span>' : '') + '</button>';
}
function shOpAdd(pj, pv, c, drive) { return tapi('p/' + encodeURIComponent(pj) + '/edshare', { op: 'add', prov: pv, fid: c.id, name: c.name, drive: drive || undefined }); }
/** OneDrive：メンバーを編集者にする（招待のメールは送らない）。{ list, drive } */
function odShare(id, emails) {
  return g('/me/drive/items/' + encodeURIComponent(id) + '?$select=id,parentReference').then(jsonOrThrow).then(function (it) {
    var drive = it.parentReference && it.parentReference.driveId || '';
    return Promise.all(emails.map(function (m) {
      return g('/me/drive/items/' + encodeURIComponent(id) + '/invite', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ recipients: [{ email: m }], roles: ['write'], requireSignIn: true, sendInvitation: false }) })
        .then(jsonOrThrow).then(function () { return { email: m, ok: true }; }, function (e) { if (String(e.message) === 'LOGIN') throw e; return { email: m, ok: false, err: String(e.message || e) }; });
    })).then(function (list) { return { list: list, drive: drive }; });
  });
}

/* 共有されたプロジェクトを開く（Portal の「チームで共有」から） */
var SHOPEN = null;
export function openShare(pj, pv, fid) {
  if ((pv !== 'od' && pv !== 'gd') || !/^[A-Za-z0-9_-]{1,40}$/.test(pj) || !/^[A-Za-z0-9!_.-]{1,200}$/.test(fid)) return;
  if (OD.cfg === undefined || (OD.cfg === null && HOST && !(openShare.n > 20))) { openShare.n = (openShare.n || 0) + 1; check(); setTimeout(function () { openShare(pj, pv, fid); }, 500); return; }
  if ((pv === 'od' && !odOn()) || (pv === 'gd' && !gdOn())) { toast('このクラウドは使えません'); return; }
  if (!shareOk()) { toast(HOST ? 'Yahibo Studio Portal でログインしてください' : 'Yahibo Studio にログインしてください'); return; }
  SHOPEN = [pj, pv, fid];
  PV = pv;
  tapi('p/' + encodeURIComponent(pj) + '/edshare').then(function (j) {
    var x = (j.shares || []).filter(function (y) { return y.prov === pv && y.fid === fid; })[0];
    if (!x) { toast('共有されたファイルが見つかりませんでした'); return; }
    var go = function () { shOpen(pj, x); };
    if (!B().ready()) { again = go; dlg(J(NM()) + 'にログイン', '', btn('キャンセル', 'dlgNo', '', 'sec') + btn('ログイン', 'odRelogin', pv, 'pri'), 420); return; }
    if (pv === 'od' && !x.mine && !odAll()) { again = go; dlg('OneDrive の権限を広げる', '<p>ほかの人の OneDrive のファイルを開くために、もう一度ログインしてください。</p>', btn('キャンセル', 'dlgNo', '', 'sec') + btn('ログイン', 'odLoginAll', '', 'pri'), 440); return; }
    go();
  }).catch(function (e) { toast('開けませんでした：' + (e && e.message || e)); });
}
function shOpen(pj, x) {
  var b = B(), pv = x.prov, mine = x.mine;
  if (HOST && pv === 'od') { toast('OneDrive で共有されたプロジェクトは、ブラウザ版で開きます'); window.__TAURI_INTERNALS__.invoke('app_open_web', { url: SITE + 'editor/?share=' + pj + '&cloud=od&id=' + encodeURIComponent(x.fid) }).catch(function () { }); return; }
  var sh = { pj: pj, pjName: x.pjName || '', pv: pv, fid: x.fid, drive: x.drive, ver: x.ver, mine: mine, editorName: x.editorName };
  progressShow(J(b.name) + 'から読み込んでいます', x.name); progressSet(null);
  /* 1. 読めるか（Google ドライブ：選んでいなければ 404）と、今の版 */
  var metaP = pv === 'gd' ? b.meta(x.fid).then(function (m) { return { eTag: m.version, name: m.name }; })
    : g((x.drive && !mine ? '/drives/' + encodeURIComponent(x.drive) : '/me/drive') + '/items/' + encodeURIComponent(x.fid) + '?$select=id,name,eTag').then(jsonOrThrow).then(function (m) { return { eTag: m.eTag, name: m.name }; });
  var info = null, ro = null;
  metaP.then(function (m) {
    info = m;
    /* 2. 編集を始める（ほかの人が編集中・閲覧者なら読み取り専用） */
    return shOp(sh, 'take').then(function (r) { if (r.busy) ro = { user: shName(r.share), host: '' }; }, function (e) { if (e.status === 403) ro = { user: '', host: '', viewer: true }; else throw e; });
  }).then(function () {
    var onp = function (d, t) { progressSet(t ? d / t : null, bytes(d) + (t ? '／' + bytes(t) : '')); };
    if (HOST && b.deskDownload) { GDP = onp; return b.deskDownload(x.fid, info.name).then(function (path) { GDP = null; progressHide(); return unpackProject(path); }); }
    var dl = pv === 'gd' ? b.download(x.fid, onp) : odDownload(x.fid, onp, mine ? '' : x.drive);
    return dl.then(function (blob) {
      progressHide();
      var old = RELOAD; RELOAD = '';
      return new Promise(function (ok) { openProjectBlob(new File([blob], info.name, { type: 'application/zip' }), function () { if (old) webDrop(old); ok(true); }, !!old); });
    });
  }).then(function (o) {
    if (!o) { if (!ro) shOp(sh, 'release').catch(function () { }); return; }
    S.od = { pv: pv, id: x.fid, eTag: info.eTag, name: info.name, ro: ro, p: P, sh: sh };
    SHSEEN = sh.ver;
    if (ro) toast(ro.viewer ? '閲覧者のため、読み取り専用で開きました' : ro.user + 'が編集中のため、読み取り専用で開きました');
    else if (mine) take(info.name);
    shStart(); afterCfg();
  }).catch(function (e) {
    GDP = null; progressHide();
    if (isLoginErr(e)) { relogin(pv, function () { shOpen(pj, x); }); return; }
    if (pv === 'gd' && !mine && (e.status === 404 || e.status === 403)) { gdNeedPick(pj, x); return; }
    toast('開けませんでした：' + (e && e.message || e));
  });
}
/* Google ドライブ：共有されたファイルは、選ぶまで読めない（drive.file の決まり） */
var PICKX = null;
function gdNeedPick(pj, x) {
  PICKX = [pj, x];
  if (HOST) {
    dlg('「' + h(x.name.replace(/\.matsuko$/i, '')) + '」を使えるようにする', '<p>ブラウザー版で、このファイルを一度選んでください。選んだあと、もう一度開いてください。</p>',
      btn('キャンセル', 'dlgNo', '', 'sec') + btn('ブラウザーで開く', 'shPickWeb', '', 'sec') + btn('もう一度開く', 'shPickAgain', '', 'pri'), 460);
    return;
  }
  dlg('「' + h(x.name.replace(/\.matsuko$/i, '')) + '」を使えるようにする', '<p>' + h(x.ownerName || 'メンバー') + ' さんの Google ドライブのファイルです。一度だけ、ファイルを選んでください。</p>',
    btn('キャンセル', 'dlgNo', '', 'sec') + btn('ファイルを選ぶ', 'shPick', '', 'pri'), 460);
}
function shReload() {
  var c = S.od; close(); if (!c || !c.sh) return;
  var sh = c.sh; clearInterval(SHT);
  /* ブラウザ版：前の写しは、新しい版を開いたあとに片付ける（一覧に同じプロジェクトが増えないように） */
  RELOAD = HOST ? '' : webCurId();
  if (!c.ro) shOp(sh, 'release').catch(function () { });
  S.od = null;
  openShare(sh.pj, sh.pv, sh.fid);
}
var RELOAD = '';
function shTake() {
  var c = cur(); close(); if (!c || !c.sh) return;
  shOp(c.sh, 'take', { force: true }).then(function (r) {
    if (S.od !== c) return;
    if (r.status === 409) { toast('編集を引き継げませんでした'); return; }
    /* 引き継ぐ前に保存された版があれば、読み込み直す */
    if (r.share && r.share.ver > c.sh.ver) { toast('新しい版を読み込んでから編集します'); shReload(); return; }
    c.ro = null; toast('編集を引き継ぎました'); shStart(); afterCfg();
  }).catch(function (e) { toast(e.status === 403 ? '閲覧者は編集できません' : '編集を引き継げませんでした：' + (e.message || e)); });
}
/** 保存の前：共有のファイルなら、ほかの人が編集中でないか・新しい版がないかを確かめる */
function shCheck(c, force) {
  if (!c || !c.sh) return Promise.resolve();
  return tapi('p/' + encodeURIComponent(c.sh.pj) + '/edshare').then(function (j) {
    var x = (j.shares || []).filter(function (y) { return y.prov === c.sh.pv && y.fid === c.sh.fid; })[0];
    if (!x) { c.sh = null; return; }
    if (!x.editor) return shOp(c.sh, 'take').then(function (r) { if (r.busy) { c.ro = { user: shName(r.share), host: '' }; throw new Error('RO'); } if (!force && r.share && r.share.ver > c.sh.ver && r.share.sby !== (teamWho() || {}).pid) throw new Error('CHANGED'); });
    if (x.editor && x.editor !== (teamWho() || {}).pid) { c.ro = { user: shName(x), host: '' }; throw new Error('RO'); }
    if (!force && x.ver > c.sh.ver && x.sby !== (teamWho() || {}).pid) throw new Error('CHANGED');
  });
}
function shSaved(c) {
  if (!c || !c.sh) return;
  shOp(c.sh, 'saved').then(function (j) { if (j.share) { c.sh.ver = j.share.ver; SHSEEN = c.sh.ver; } }).catch(function () { });
}

/* 読み込んだときの準備（main.ts が、ACT ができた後に呼ぶ） *//* 読み込んだときの準備（main.ts が、ACT ができた後に呼ぶ） */
/* ---------- 保存・開くの画面（fileDialog.ts）から使う ---------- */
export var CLOUD_DIR = DIR;
export function cloudBack(pv) { return pv === 'gd' ? GD : ODB; }
/** 一覧（新しい順。lockedBy：ほかの人が使っていれば、その人） */
export function cloudList(pv) {
  var b = cloudBack(pv);
  return b.list().then(function (L) { L.forEach(function (x) { if (x.lockedBy === undefined) x.lockedBy = other(x.lock, b); }); L.sort(function (x, y) { return y.mt - x.mt; }); return L; });
}
export function cloudLogin(pv) { PV = pv === 'gd' ? 'gd' : 'od'; return odLogin().then(function (u) { afterCfg(); return u; }); }
export function cloudOpen(pv, x) { PV = pv === 'gd' ? 'gd' : 'od'; OD.files = [x]; openItem(0); }
/** 名前を決めて保存する（force：同じ名前のファイルに上書きする） */
export function cloudSaveAs(pv, name, force) { PV = pv === 'gd' ? 'gd' : 'od'; return odSave(true, !!force, name); }
/** 今のプロジェクトを、クラウドのファイルから切り離す（ほかの場所に保存したとき） */
export function cloudDetach() { if (!S.od) return; shRelease(); release(); clearInterval(SHT); SHT = 0; S.od = null; afterCfg(); }
export function lockWho(o) { return who(o); }
export function teamList() { return tapi('edshares').then(function (j) { return j.shares || []; }); }
export function teamShareStart() { shareStart(); }

export function init(rerender) {
  afterCfg = rerender || function () { };
  check();
  addEventListener('pagehide', function () { shRelease(true); releaseNow(); });
  if (HOST) {
    listen('gd-progress', function (e) { if (GDP && e.payload) GDP(e.payload.d, e.payload.t); }).catch(function () { });
    ACT.gdDeskOpen = function () { deskOpen(); };
  }
  Object.assign(ACT, {
    odSave: function () { PV = 'od'; odSave(false); },
    gdSave: function () { PV = 'gd'; odSave(false); },
    cloudSave: function () { var c = cur(); if (c) PV = c.pv || 'od'; odSave(false); },
    gdSaveAs: function () { PV = 'gd'; close(); odSave(true); },
    odSaveAs: function (v) { if (v !== 'dlg') PV = 'od'; close(); odSave(true); },
    odSaveName: function () { var i = document.getElementById('odName'), v = (i && i.value || '').trim().replace(/[\\/:*?"<>|]/g, '_'); if (!v) return; close(); odSave(true, false, /\.matsuko$/i.test(v) ? v : v + EXT); },
    odForce: function () { close(); odSave(false, true); },
    odForceAs: function (name) { close(); odSave(true, true, name); },
    odOpen: function () { PV = 'od'; odOpen(); },
    gdOpen: function () { PV = 'gd'; odOpen(); },
    odReload: function () { odOpen(); },
    odOpenItem: openItem,
    gdLogin: function () { PV = 'gd'; ACT.odLogin(true); },
    gdLogout: function () { PV = 'gd'; odLogout().then(function () { afterCfg(); }); },
    odLogin: function (keep) { if (keep !== true) PV = 'od'; odLogin().then(function () { afterCfg(); }, function (e) { if (e && e.message !== 'cancel' && e.message !== 'popup') toast('ログインできませんでした：' + e.message); }); },
    odLogout: function () { PV = 'od'; odLogout().then(function () { afterCfg(); }); },
    teamShare: shareStart,
    shareStop: shareStop,
    shareStopOk: shareStopOk,
    cloudRo: function () { if (cur()) roDlg(); },
    shareTo: shareTo,
    shReload: shReload,
    shTake: shTake,
    shPick: function () { var x = PICKX; close(); if (!x) return; gdPickId(x[1].fid, x[1].name).then(function () { shOpen(x[0], x[1]); }, function (e) { var m = String(e && e.message || e); if (m !== 'cancel') toast(m === 'LOGIN' ? 'もう一度 Google ドライブにログインしてください' : m); }); },
    shPickWeb: function () { var x = PICKX; if (!x) return; window.__TAURI_INTERNALS__.invoke('app_open_web', { url: SITE + 'editor/?share=' + x[0] + '&cloud=gd&id=' + encodeURIComponent(x[1].fid) }).catch(function (e) { toast(String(e)); }); },
    shPickAgain: function () { var x = PICKX; close(); if (x) shOpen(x[0], x[1]); },
    odLoginAll: function () { PV = 'od'; var f = again; again = null; close(); odLoginRaw(true).then(function () { afterCfg(); if (f) f(); }, function (e) { if (e && e.message !== 'cancel' && e.message !== 'popup') toast('ログインできませんでした：' + e.message); }); },
    odRelogin: function (pv) { PV = pv === 'gd' ? 'gd' : 'od'; var f = again; again = null; close(); odLogin().then(function () { afterCfg(); if (f) f(); }, function (e) { if (e && e.message !== 'cancel' && e.message !== 'popup') toast('ログインできませんでした：' + e.message); }); }
  });
}

/* ---------- 素材ブラウザ（library.ts）：クラウドの素材をブラウザ版に読み込む ----------
   OneDrive：「Yahibo Media」フォルダー（デスクトップ版の Media Browser が写す場所）を 2 段まで見る。横の .ymeta.json が素材の元
   Google ドライブ：Picker で選んだファイル（素材と .ymeta.json を一緒に選ぶ） */
var MEDIA_DIR = 'Yahibo Media';
function metaCred(m) { return m && typeof m === 'object' ? credFromDownload({ url: m.url, page: m.page, at: m.at, ctx: m.site }) : null; }
function webItem(pv, x, meta, where) {
  var c = metaCred(meta), dl = pv === 'gd' ? GD.download : odDownload;
  return { key: pv + ':' + x.id, name: x.name, path: '', at: (meta && meta.at) || x.mt || 0, size: x.size || 0, src: c ? c.name : '', where: where, cred: c, kind: kindOfName(x.name),
    web: function (each, done) {
      toast('「' + x.name + '」を読み込んでいます');
      dl(x.id).then(function (b) { importFiles([new File([b], x.name, { type: b.type || '' })], each, function (a) { if (done && a[0]) done(a[0]); }); }, function (e) { if (isLoginErr(e)) relogin(pv); else toast('読み込めませんでした：' + e.message); });
    } };
}
function pair(files, readMeta, pv, where) {
  var metas = {}, L = [];
  files.forEach(function (x) { if (/\.ymeta\.json$/i.test(x.name)) metas[x.name.replace(/\.ymeta\.json$/i, '')] = x; else if (kindOfName(x.name) !== 'その他' && x.name.indexOf('~$') !== 0) L.push(x); });
  return Promise.all(L.slice(0, 300).map(function (x) {
    var mf = metas[x.name];
    return (mf ? readMeta(mf.id).then(function (t) { try { return JSON.parse(t); } catch (e) { return null; } }, function () { return null; }) : Promise.resolve(null)).then(function (m) { return webItem(pv, x, m, where); });
  }));
}
function odChildren(path) {
  return g('/me/drive/root:/' + path.split('/').map(encodeURIComponent).join('/') + ':/children?$select=id,name,size,lastModifiedDateTime,file,folder&$top=500').then(function (r) { return r.status === 404 ? { value: [] } : jsonOrThrow(r); }).then(function (j) { return j.value || []; });
}
function odMedia() {
  var all = [];
  function walk(path, depth) {
    return odChildren(path).then(function (v) {
      var subs = [];
      v.forEach(function (x) { if (x.folder) { if (depth < 2) subs.push(walk(path + '/' + x.name, depth + 1)); } else if (x.file) all.push({ id: x.id, name: x.name, size: x.size, mt: Date.parse(x.lastModifiedDateTime) || 0 }); });
      return Promise.all(subs);
    });
  }
  return walk(MEDIA_DIR, 0).then(function () { return pair(all, function (id) { return odDownload(id).then(function (b) { return b.text(); }); }, 'od', 'OneDrive'); });
}
/** 「OneDrive から選ぶ…」「Google ドライブから選ぶ…」 */
export function libWeb(v) {
  var p;
  if (v === 'gd') {
    if (!gdOn()) return toast('Google ドライブは、Yahibo Studio のサイトで使えます');
    p = gdPick().then(function (files) { return pair(files, gdText, 'gd', 'Google ドライブ'); });
  } else {
    if (!odOn()) return toast('OneDrive は、Yahibo Studio のサイトで使えます');
    p = (odUser() ? Promise.resolve() : odLoginRaw()).then(odMedia);
  }
  p.then(function (items) {
    var pre = v === 'gd' ? 'gd:' : 'od:';
    var keep = LIB.web.filter(function (x) { return x.key.indexOf(pre) !== 0 || v === 'gd'; });
    var have = {}; keep.forEach(function (x) { have[x.key] = 1; });
    LIB.web = keep.concat(items.filter(function (x) { return !have[x.key]; }));
    S.libTab = 'cloud';
    toast(items.length ? items.length + '件の素材があります' : '素材が見つかりませんでした');
    draw();
  }, function (e) { var m = String(e && e.message || e); if (m === 'LOGIN') relogin(v === 'gd' ? 'gd' : 'od', function () { libWeb(v); }); else if (m !== 'cancel' && m !== 'popup') toast(m); });
}
