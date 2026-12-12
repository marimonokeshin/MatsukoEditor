// @ts-nocheck
/* ================================================================
   ブラウザ版：Google ドライブの読み書き（docs/account-plan.md の段階 5-1）
   - 画面・ロック・保存の確認は onedrive.ts と同じものを使う。ここは Google ドライブとのやりとりだけ
   - ログインは、サイトの Google ログインと同じアプリ（/api/ping の googleId）。戻る場所も同じ /scenario/
     ログインの鍵は core/gauth.ts（サイトの中のアプリで共通。サーバーにシークレットがあれば自動で更新する）
   - 権限は drive.file だけ（このアプリが作ったファイルだけを読み書きできる。ほかのファイルは見えない）
   - 保存先はマイドライブの「Matsuko Editor」フォルダー。中身はプロジェクトファイル（.matsuko）、ロックは「名前.matsuko-lock」
   - 版の確認は、ファイルの version（保存のたびに増える）で行う
   - 鍵はこのブラウザ（localStorage の matsuko.gd）にだけ置く。サーバー（D1）には何も置かない
   ================================================================ */
import { toast } from './menus';
import { GA, gaClear, gaExpire, gaInit, gaLoad, gaLogin, gaReady, gaToken, gaUser } from '../core/gauth';

var API = 'https://www.googleapis.com/drive/v3';
var UP = 'https://www.googleapis.com/upload/drive/v3';
var DIR = 'Matsuko Editor';
var FOLDER = 'application/vnd.google-apps.folder';
var CHUNK = 256 * 1024 * 20; /* 5 MiB（256 KiB の倍数） */

var dirId = null, lockIds = {};

function now() { return Math.floor(Date.now() / 1000); }
function q(v) { return "'" + String(v).replace(/\\/g, '\\\\').replace(/'/g, "\\'") + "'"; }

/** onedrive.ts の check() が呼ぶ。code：サーバーでログインを長く保てるか */
export function gdInit(id, code, redir) { gaInit(id, code); if (redir) GA.redir = redir; }

function user() { return gaUser(); }
function ready() { return gaReady(); }
function token() { return gaToken(); }
/** ログインの窓を開く（押した操作の中で呼ぶ）。ほかのアカウントになったら、覚えているフォルダーを忘れる */
function login() {
  var before = (gaUser() || {}).email || '';
  return gaLogin((gaUser() || {}).email || GD.hint || '').then(function (u) {
    if (before && u && u.email !== before) { dirId = null; lockIds = {}; }
    return u;
  });
}

/* ---------- Drive API ---------- */
function g(url, o) {
  o = o || {};
  return token().then(function (at) {
    return fetch(/^https:/.test(url) ? url : API + url, Object.assign({}, o, { headers: Object.assign({ Authorization: 'Bearer ' + at }, o.headers || {}) }));
  }).then(function (r) { if (r.status === 401) { gaExpire(); throw new Error('LOGIN'); } return r; });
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
  var t = gaLoad(), id = lockIds[name]; if (!id || !t || !t.at || t.exp <= now()) return;
  try { fetch(API + '/files/' + id, { method: 'DELETE', keepalive: true, headers: { Authorization: 'Bearer ' + t.at } }); } catch (e) { }
}

/* ---------- 保存・読み込み ---------- */
/** blob を name で保存する。ver：上書きしてよい版（なければ新しいファイル。同じ名前があれば EXISTS）。force：確かめずに上書き */
function upload(name, blob, ver, force, onp) {
  return folder(true).then(function (d) {
    return byName(name).then(function (f) {
      if (f && !ver && !force) throw new Error('EXISTS');
      if (f && ver && !force && String(f.version) !== String(ver)) throw new Error('CHANGED');
      return send(f, d, name, blob, onp);
    });
  }).then(function (j) { return { id: j.id, name: j.name, eTag: j.version }; });
}
function send(f, d, name, blob, onp) {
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

/* ---------- デスクトップ版（docs/cloud-sync-plan.md の段階 3）：大きなファイルは Rust（gdapi.rs）が送り・受ける ---------- */
function inv(c, a) {
  return window.__TAURI_INTERNALS__.invoke(c, a).catch(function (e) {
    var m = String(e && e.message || e);
    if (m === 'LOGIN') gaExpire();
    throw new Error(m);
  });
}
/** 写し（path）を name で保存する。ver・force は upload と同じ */
function deskUpload(name, path, ver, force) {
  return folder(true).then(function (d) {
    return byName(name).then(function (f) {
      if (f && !ver && !force) throw new Error('EXISTS');
      if (f && ver && !force && String(f.version) !== String(ver)) throw new Error('CHANGED');
      return token().then(function (at) { return inv('gd_upload', { at: at, path: path, id: f ? f.id : null, parent: d, name: name }); });
    });
  }).then(function (j) { return { id: j.id, name: j.name, eTag: j.version }; });
}
/** ファイルを写しに受ける。受けた場所を返す */
function deskDownload(id, name) { return token().then(function (at) { return inv('gd_download', { at: at, id: id, name: name }); }); }

/* ---------- チームで共有（docs/cloud-sync-plan.md の段階 4） ---------- */
/** ID で見る（共有されたファイル。選んでいない・共有されていなければ 404） */
function meta(id) { return g('/files/' + encodeURIComponent(id) + '?fields=id,name,version,capabilities/canEdit').then(jsonOrThrow); }
/** ID で保存する（共有されたファイル。ver と違えば CHANGED） */
function uploadById(id, blob, ver, force, onp) {
  return meta(id).then(function (f) {
    if (ver && !force && String(f.version) !== String(ver)) throw new Error('CHANGED');
    return send(f, null, f.name, blob, onp);
  }).then(function (j) { return { id: j.id, name: j.name, eTag: j.version }; });
}
function deskUploadById(id, path, ver, force) {
  return meta(id).then(function (f) {
    if (ver && !force && String(f.version) !== String(ver)) throw new Error('CHANGED');
    return token().then(function (at) { return inv('gd_upload', { at: at, path: path, id: f.id, parent: null, name: f.name }); });
  }).then(function (j) { return { id: j.id, name: j.name, eTag: j.version }; });
}
/** メンバー（メールアドレス）を編集者にする。結果：[{ email, ok, err }] */
function share(id, emails) {
  return Promise.all(emails.map(function (m) {
    return g('/files/' + encodeURIComponent(id) + '/permissions?sendNotificationEmail=false&fields=id', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ type: 'user', role: 'writer', emailAddress: m }) })
      .then(jsonOrThrow).then(function () { return { email: m, ok: true }; }, function (e) { if (String(e.message) === 'LOGIN') throw e; return { email: m, ok: false, err: String(e.message || e) }; });
  }));
}
/** 共有されたファイルを Picker で選ぶ（drive.file では、選ぶまで読めない） */
export function gdPickId(id, name) {
  var go = ready() ? Promise.resolve() : login();
  return go.then(token).then(function (at) {
    return loadPicker().then(function () {
      var Pk = window.google.picker;
      return new Promise(function (ok, ng) {
        var v = new Pk.DocsView(Pk.ViewId.DOCS).setIncludeFolders(false).setMode(Pk.DocsViewMode.LIST);
        if (typeof v.setFileIds === 'function') v.setFileIds(id); else v.setQuery(name || '');
        new Pk.PickerBuilder().setOAuthToken(at).setAppId(String(GA.id).split('-')[0]).addView(v).setTitle('「' + (name || '') + '」を選択').setLocale('ja')
          .setCallback(function (d) {
            if (d[Pk.Response.ACTION] === Pk.Action.PICKED) { var ids = (d[Pk.Response.DOCUMENTS] || []).map(function (x) { return x[Pk.Document.ID]; }); if (ids.indexOf(id) >= 0) ok(); else ng(new Error('別のファイルが選ばれました')); }
            else if (d[Pk.Response.ACTION] === Pk.Action.CANCEL) ng(new Error('cancel'));
          }).build().setVisible(true);
      });
    });
  });
}

/** Google ドライブ（onedrive.ts の ODB と同じ形）。hint：Yahibo アカウントに紐づけた Google アカウント */
export var GD = {
  id: 'gd', name: 'Google ドライブ', hint: null,
  user: user, ready: ready, login: login, clear: function () { gaClear(); dirId = null; lockIds = {}; },
  list: function () { return list(); }, readLock: readLock, putLock: putLock, delLock: delLock, delLockNow: delLockNow,
  upload: upload, download: download, deskUpload: deskUpload, deskDownload: deskDownload,
  meta: meta, uploadById: uploadById, deskUploadById: deskUploadById, share: share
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
        new Pk.PickerBuilder().setOAuthToken(at).setAppId(String(GA.id).split('-')[0]).addView(v).enableFeature(Pk.Feature.MULTISELECT_ENABLED).setTitle('素材を選ぶ').setLocale('ja')
          .setCallback(function (d) {
            if (d[Pk.Response.ACTION] === Pk.Action.PICKED) ok((d[Pk.Response.DOCUMENTS] || []).map(function (x) { return { id: x[Pk.Document.ID], name: x[Pk.Document.NAME], size: +x.sizeBytes || 0, mt: +x[Pk.Document.LAST_EDITED_UTC] || 0 }; }));
            else if (d[Pk.Response.ACTION] === Pk.Action.CANCEL) ng(new Error('cancel'));
          }).build().setVisible(true);
      });
    });
  });
}
export function gdText(id) { return download(id).then(function (b) { return b.text(); }); }
