// @ts-nocheck
/* ================================================================
   ブラウザ版：Google ドライブの読み書き（docs/account-plan.md の段階 5-1）
   - 画面・ロック・保存の確認は onedrive.ts と同じものを使う。ここは Google ドライブとのやりとりだけ
   - ログインは、サイトの Google ログインと同じアプリ（/api/ping の googleId）。戻る場所も同じ /scenario/
     ポップアップで開き、戻ってきたアドレスの # からアクセストークンを受け取る（約 1 時間。切れたら、もう一度ログインの窓を出す）
   - 権限は drive.file だけ（このアプリが作ったファイルだけを読み書きできる。ほかのファイルは見えない）
   - 保存先はマイドライブの「Matsuko Editor」フォルダー。中身はプロジェクトファイル（.matsuko）、ロックは「名前.matsuko-lock」
   - 版の確認は、ファイルの version（保存のたびに増える）で行う
   - 鍵はこのブラウザ（localStorage の matsuko.gd）にだけ置く。サーバー（D1）には何も置かない
   ================================================================ */
import { toast } from './menus';

var AUTH = 'https://accounts.google.com/o/oauth2/v2/auth';
var API = 'https://www.googleapis.com/drive/v3';
var UP = 'https://www.googleapis.com/upload/drive/v3';
var SCOPE = 'openid email profile https://www.googleapis.com/auth/drive.file';
var KEY = 'matsuko.gd';
var DIR = 'Matsuko Editor';
var FOLDER = 'application/vnd.google-apps.folder';
var CHUNK = 256 * 1024 * 20; /* 5 MiB（256 KiB の倍数） */

var cfg = { id: '', redir: function () { return location.origin + '/scenario/'; } };
var dirId = null, lockIds = {};

function now() { return Math.floor(Date.now() / 1000); }
function rnd(n) { var c = 'abcdefghijkmnpqrstuvwxyz23456789', a = new Uint8Array(n), s = ''; crypto.getRandomValues(a); for (var i = 0; i < n; i++) s += c[a[i] % c.length]; return s; }
function load() { try { return JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (e) { return null; } }
function store(v) { try { if (v) localStorage.setItem(KEY, JSON.stringify(v)); else localStorage.removeItem(KEY); } catch (e) { } }
function q(v) { return "'" + String(v).replace(/\\/g, '\\\\').replace(/'/g, "\\'") + "'"; }

/** onedrive.ts の check() が呼ぶ */
export function gdInit(id, redir) { cfg.id = id || ''; if (redir) cfg.redir = redir; }

function user() { var t = load(); return t && t.email ? { name: t.name || '', email: t.email } : null; }
function ready() { var t = load(); return !!(t && t.at && t.exp - 60 > now()); }
function token() { var t = load(); return t && t.at && t.exp - 60 > now() ? Promise.resolve(t.at) : Promise.reject(new Error('LOGIN')); }

function login() {
  if (!cfg.id) return Promise.reject(new Error('使えません'));
  var st = 'gd' + rnd(20);
  var w = window.open('', 'matsuko-gd', 'width=520,height=680');
  if (!w) { toast('ポップアップを許可してください'); return Promise.reject(new Error('popup')); }
  var p = new URLSearchParams({ client_id: cfg.id, response_type: 'token', redirect_uri: cfg.redir(), scope: SCOPE, state: st, include_granted_scopes: 'true' });
  var hint = (user() || {}).email || GD.hint;
  if (hint) p.set('login_hint', hint); else p.set('prompt', 'select_account');
  w.location.href = AUTH + '?' + p.toString();
  return new Promise(function (ok, ng) {
    var t = setInterval(function () {
      if (w.closed) { clearInterval(t); ng(new Error('cancel')); return; }
      var href = ''; try { href = w.location.href; } catch (e) { return; }
      if (!href || href.indexOf(location.origin) !== 0) return;
      var hs = new URLSearchParams((w.location.hash || '').replace(/^#/, ''));
      if (hs.get('state') !== st) return;
      clearInterval(t); try { w.close(); } catch (e) { }
      if (hs.get('error')) ng(new Error(hs.get('error_description') || hs.get('error')));
      else if (!/drive\.file/.test(hs.get('scope') || '')) ng(new Error('Google ドライブへのアクセスが許可されていません'));
      else ok({ at: hs.get('access_token'), exp: now() + (+hs.get('expires_in') || 3600) });
    }, 100);
  }).then(function (t) {
    return fetch('https://www.googleapis.com/oauth2/v3/userinfo', { headers: { Authorization: 'Bearer ' + t.at } }).then(function (r) { return r.ok ? r.json() : {}; }).catch(function () { return {}; }).then(function (u) {
      var old = load() || {};
      if (old.email && u.email && old.email !== u.email) { dirId = null; lockIds = {}; }
      store({ at: t.at, exp: t.exp, name: u.name || old.name || '', email: u.email || old.email || '' });
      return user();
    });
  });
}

/* ---------- Drive API ---------- */
function g(url, o) {
  o = o || {};
  return token().then(function (at) {
    return fetch(/^https:/.test(url) ? url : API + url, Object.assign({}, o, { headers: Object.assign({ Authorization: 'Bearer ' + at }, o.headers || {}) }));
  }).then(function (r) { if (r.status === 401) { var t = load(); if (t) { t.exp = 0; store(t); } throw new Error('LOGIN'); } return r; });
}
function jsonOrThrow(r) { if (r.ok) return r.status === 204 ? null : r.json(); return r.json().catch(function () { return {}; }).then(function (j) { var e = new Error((j.error && j.error.message) || 'HTTP ' + r.status); e.status = r.status; throw e; }); }
function find(qs, fields) { return g('/files?q=' + encodeURIComponent(qs + ' and trashed=false') + '&fields=' + encodeURIComponent('files(' + (fields || 'id,name') + ')') + '&pageSize=1000&spaces=drive').then(jsonOrThrow).then(function (j) { return j.files || []; }); }
/** 「Matsuko Editor」フォルダー（なければ作る。make が false なら作らない） */
function folder(make) {
  if (dirId) return Promise.resolve(dirId);
  return find('name=' + q(DIR) + ' and mimeType=' + q(FOLDER) + " and 'root' in parents").then(function (L) {
    if (L.length) return (dirId = L[0].id);
    if (!make) return null;
    return g('/files?fields=id', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: DIR, mimeType: FOLDER, parents: ['root'] }) }).then(jsonOrThrow).then(function (j) { return (dirId = j.id); });
  });
}
function byName(name) { return folder(false).then(function (d) { return d ? find('name=' + q(name) + ' and ' + q(d) + ' in parents', 'id,name,version').then(function (L) { return L[0] || null; }) : null; }); }

function list() {
  return folder(false).then(function (d) {
    if (!d) return [];
    return find(q(d) + ' in parents', 'id,name,size,modifiedTime,version').then(function (all) {
      var locks = {};
      all.forEach(function (x) { if (/\.matsuko-lock$/i.test(x.name)) { locks[x.name.slice(0, -5)] = x; lockIds[x.name.slice(0, -5)] = x.id; } });
      var L = all.filter(function (x) { return /\.matsuko$/i.test(x.name) && x.name.indexOf('~$') !== 0; });
      return Promise.all(L.map(function (x) {
        return (locks[x.name] ? readLock(x.name) : Promise.resolve(null)).then(function (o) { return { id: x.id, name: x.name, size: +x.size || 0, mt: Date.parse(x.modifiedTime) || 0, eTag: x.version, lock: o }; });
      }));
    });
  });
}

/* ---------- ロック（形は onedrive.ts・pkglock.rs と同じ） ---------- */
function readLock(name) {
  return byName(name + '-lock').then(function (f) {
    if (!f) { delete lockIds[name]; return null; }
    lockIds[name] = f.id;
    return g('/files/' + f.id + '?alt=media').then(function (r) { return r.ok ? r.json().catch(function () { return null; }) : null; });
  }).catch(function () { return null; });
}
function putLock(name, o) {
  var body = JSON.stringify(o);
  return byName(name + '-lock').then(function (f) {
    if (f) return f.id;
    return folder(true).then(function (d) { return g('/files?fields=id', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: name + '-lock', parents: [d], mimeType: 'application/json' }) }).then(jsonOrThrow).then(function (j) { return j.id; }); });
  }).then(function (id) { lockIds[name] = id; return g(UP + '/files/' + id + '?uploadType=media', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: body }).then(jsonOrThrow); });
}
function delLock(name) { return byName(name + '-lock').then(function (f) { delete lockIds[name]; if (f) return g('/files/' + f.id, { method: 'DELETE' }); }); }
function delLockNow(name) {
  var t = load(), id = lockIds[name]; if (!id || !t || !t.at || t.exp <= now()) return;
  try { fetch(API + '/files/' + id, { method: 'DELETE', keepalive: true, headers: { Authorization: 'Bearer ' + t.at } }); } catch (e) { }
}

/* ---------- 保存・読み込み ---------- */
/** blob を name で保存する。ver：上書きしてよい版（なければ新しいファイル。同じ名前があれば EXISTS）。force：確かめずに上書き */
function upload(name, blob, ver, force, onp) {
  return folder(true).then(function (d) {
    return byName(name).then(function (f) {
      if (f && !ver && !force) throw new Error('EXISTS');
      if (f && ver && !force && String(f.version) !== String(ver)) throw new Error('CHANGED');
      var url = f ? UP + '/files/' + f.id + '?uploadType=resumable&fields=id,name,version' : UP + '/files?uploadType=resumable&fields=id,name,version';
      var meta = f ? {} : { name: name, parents: [d] };
      return g(url, { method: f ? 'PATCH' : 'POST', headers: { 'content-type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': 'application/octet-stream', 'X-Upload-Content-Length': String(blob.size) }, body: JSON.stringify(meta) }).then(function (r) {
        if (!r.ok) return jsonOrThrow(r);
        var loc = r.headers.get('location'); if (!loc) throw new Error('アップロードを始められませんでした');
        var off = 0, total = blob.size;
        function next() {
          var end = Math.min(off + CHUNK, total);
          if (onp) onp(off, total);
          var hd = { 'Content-Range': total ? 'bytes ' + off + '-' + (end - 1) + '/' + total : 'bytes */0' };
          return fetch(loc, { method: 'PUT', headers: hd, body: blob.slice(off, end) }).then(function (r2) {
            if (r2.status === 308) { var rg = r2.headers.get('range'); off = rg ? +rg.split('-')[1] + 1 : end; return next(); }
            return jsonOrThrow(r2);
          });
        }
        return next();
      });
    });
  }).then(function (j) { return { id: j.id, name: j.name, eTag: j.version }; });
}
function download(id, onp) {
  return g('/files/' + encodeURIComponent(id) + '?alt=media').then(function (r) {
    if (!r.ok) return jsonOrThrow(r);
    var total = +r.headers.get('content-length') || 0;
    if (!r.body || !onp) return r.blob();
    var rd = r.body.getReader(), parts = [], got = 0;
    return (function step() { return rd.read().then(function (x) { if (x.done) return new Blob(parts); parts.push(x.value); got += x.value.length; onp(got, total); return step(); }); })();
  });
}

/** Google ドライブ（onedrive.ts の ODB と同じ形）。hint：Yahibo アカウントに紐づけた Google アカウント */
export var GD = {
  id: 'gd', name: 'Google ドライブ', hint: null,
  user: user, ready: ready, login: login, clear: function () { store(null); dirId = null; lockIds = {}; },
  list: function () { return list(); }, readLock: readLock, putLock: putLock, delLock: delLock, delLockNow: delLockNow,
  upload: upload, download: download
};

/* ---------- 素材ブラウザ（library.ts）：Google Picker で素材を選ぶ ----------
   drive.file の権限では、このアプリが作っていないファイル（デスクトップ版が同期フォルダーに写した素材など）は見えない。
   Picker で選んだファイルだけが読めるようになるので、素材と、横の「名前.ymeta.json」（素材の元）を一緒に選んでもらう */
var gapiP = null;
function loadPicker() {
  if (gapiP) return gapiP;
  gapiP = new Promise(function (ok, ng) {
    var sc = document.createElement('script'); sc.src = 'https://apis.google.com/js/api.js'; sc.async = true;
    sc.onload = function () { window.gapi.load('picker', { callback: ok, onerror: function () { ng(new Error('Google Picker を読み込めませんでした')); } }); };
    sc.onerror = function () { gapiP = null; ng(new Error('Google Picker を読み込めませんでした')); };
    document.head.appendChild(sc);
  });
  return gapiP;
}
/** 選んだファイル：[{ id, name, size, mt }] */
export function gdPick() {
  var go = ready() ? Promise.resolve() : login();
  return go.then(token).then(function (at) {
    return loadPicker().then(function () {
      var Pk = window.google.picker;
      return new Promise(function (ok, ng) {
        var v = new Pk.DocsView(Pk.ViewId.DOCS).setIncludeFolders(true).setSelectFolderEnabled(false).setMode(Pk.DocsViewMode.LIST).setQuery('');
        new Pk.PickerBuilder().setOAuthToken(at).setAppId(String(cfg.id).split('-')[0]).addView(v).enableFeature(Pk.Feature.MULTISELECT_ENABLED).setTitle('素材を選ぶ').setLocale('ja')
          .setCallback(function (d) {
            if (d[Pk.Response.ACTION] === Pk.Action.PICKED) ok((d[Pk.Response.DOCUMENTS] || []).map(function (x) { return { id: x[Pk.Document.ID], name: x[Pk.Document.NAME], size: +x.sizeBytes || 0, mt: +x[Pk.Document.LAST_EDITED_UTC] || 0 }; }));
            else if (d[Pk.Response.ACTION] === Pk.Action.CANCEL) ng(new Error('cancel'));
          }).build().setVisible(true);
      });
    });
  });
}
export function gdText(id) { return download(id).then(function (b) { return b.text(); }); }
