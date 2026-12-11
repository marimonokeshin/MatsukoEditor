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
   ================================================================ */
import { S } from './state';
import { P } from './project';
import { HOST, projName } from './desktop';
import { ACT } from './actions';
import { toast } from './menus';
import { btn, h } from './util';
import { bytes, progressHide, progressSet, progressShow } from './progressDlg';
import { buildProjectFile, openProjectBlob } from './projectFile';

var AUTH = 'https://login.microsoftonline.com/common/oauth2/v2.0/';
var GRAPH = 'https://graph.microsoft.com/v1.0';
var SCOPE = 'openid profile offline_access User.Read Files.ReadWrite';
var KEY = 'matsuko.od';
var DIR = 'Matsuko Editor';
var EXT = '.matsuko';
var STALE = 15 * 60; /* 秒。これより古いロックは無いものとみなす（デスクトップ版の pkglock.rs と同じ） */
var BEAT = 4 * 60 * 1000;
var CHUNK = 320 * 1024 * 16; /* 5 MiB（320 KiB の倍数） */
var RUN = Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

/** cfg：undefined まだ調べていない・null 使えない・{clientId} 使える */
export var OD = { cfg: undefined, files: null, busy: false, link: null, acct: '' };

function rnd(n) { var c = 'abcdefghijkmnpqrstuvwxyz23456789', a = new Uint8Array(n), s = ''; crypto.getRandomValues(a); for (var i = 0; i < n; i++) s += c[a[i] % c.length]; return s; }
function b64u(buf) { var s = '', b = new Uint8Array(buf); for (var i = 0; i < b.length; i++) s += String.fromCharCode(b[i]); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
function now() { return Math.floor(Date.now() / 1000); }
function load() { try { return JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (e) { return null; } }
function store(v) { try { if (v) localStorage.setItem(KEY, JSON.stringify(v)); else localStorage.removeItem(KEY); } catch (e) { } }
function redir() { return location.origin + '/scenario/'; }

/** 使えるか（サイトの /editor/ で、ログインのアプリが決まっているとき） */
export function odOn() { return !HOST && !!(OD.cfg && OD.cfg.clientId); }
/** ログインしている人（なければ null） */
export function odUser() { var t = load(); return t && t.rt ? { name: t.name || '', email: t.email || '' } : null; }

function check() {
  if (HOST || OD.cfg !== undefined) return;
  OD.cfg = null;
  if (!/^https:$/.test(location.protocol) || window.self !== window.top) return;
  fetch(location.origin + '/api/ping', { cache: 'no-store' }).then(function (r) { return r.ok ? r.json() : null; }).then(function (j) {
    if (j && j.clientId) { OD.cfg = { clientId: j.clientId }; afterCfg(); linked(); }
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
  acct().then(function (a) { OD.link = a && a.cloud && a.cloud.onedrive ? a.cloud.onedrive.email || '' : null; OD.acct = a ? a.name || a.email || '' : ''; afterCfg(); });
}
function linkNow() {
  var u = odUser(); if (!u || !yahibo()) return;
  if (OD.link === u.email) return;
  acct({ cloud: { onedrive: { email: u.email } } }).then(function (a) { if (a) { OD.link = u.email; toast('Yahibo アカウントに OneDrive を紐づけました'); } });
}

/* ---------- ログイン（コードと PKCE。ポップアップ） ---------- */
export function odLogin() {
  if (!odOn()) return Promise.reject(new Error('使えません'));
  var ver = rnd(64), st = 'od' + rnd(20);
  /* ポップアップは押した直後に開く（ブラウザが止めないように）。アドレスはあとで入れる */
  var w = window.open('', 'matsuko-od', 'width=520,height=680');
  if (!w) { toast('ポップアップを許可してください'); return Promise.reject(new Error('popup')); }
  return crypto.subtle.digest('SHA-256', new TextEncoder().encode(ver)).then(function (dg) {
    var q = new URLSearchParams({ client_id: OD.cfg.clientId, response_type: 'code', redirect_uri: redir(), response_mode: 'fragment', scope: SCOPE, state: st, code_challenge: b64u(dg), code_challenge_method: 'S256' });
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
    return tokenReq({ grant_type: 'authorization_code', code: code, redirect_uri: redir(), code_verifier: ver });
  }).then(function () { var u = odUser(); toast('OneDrive にログインしました' + (u && u.name ? '（' + u.name + '）' : '')); linkNow(); return u; });
}
function tokenReq(p) {
  var body = new URLSearchParams(Object.assign({ client_id: OD.cfg.clientId, scope: SCOPE }, p));
  return fetch(AUTH + 'token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: body }).then(function (r) { return r.json(); }).then(function (j) {
    if (!j.access_token) throw new Error(j.error_description || j.error || 'token');
    var old = load() || {}, id = {};
    try { if (j.id_token) id = JSON.parse(decodeURIComponent(escape(atob(j.id_token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))))); } catch (e) { }
    store({ at: j.access_token, rt: j.refresh_token || old.rt, exp: now() + (j.expires_in || 3600), name: id.name || old.name || '', email: id.preferred_username || old.email || '' });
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
export function odLogout() { return release().then(function () { store(null); OD.files = null; S.od = null; toast('OneDrive のログインを解除しました'); }); }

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
export function odList() {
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
      return (lk ? readLock(x.name) : Promise.resolve(null)).then(function (o) { return { id: x.id, name: x.name, size: x.size, mt: Date.parse(x.lastModifiedDateTime) || 0, eTag: x.eTag, lockedBy: other(o) }; });
    })).then(function (v) { v.sort(function (a, b) { return b.mt - a.mt; }); return v; });
  });
}

/* ---------- ロック（デスクトップ版の pkglock.rs と同じ形） ---------- */
function me() { var u = odUser() || {}; return { user: u.name || u.email || '', host: 'ブラウザ', run: RUN, app: 'Matsuko Editor' }; }
/** ほかの人が使っているロックか（自分のもの・古いものは null） */
export function other(o) {
  if (!o) return null;
  var m = me();
  if (o.run === m.run || (o.user === m.user && String(o.host).toLowerCase() === m.host.toLowerCase())) return null;
  if (now() - Math.max(o.beat || 0, o.since || 0) > STALE) return null;
  return o;
}
function readLock(name) {
  return g(itemPath(name + '-lock') + ':/content').then(function (r) { return r.ok ? r.json().catch(function () { return null; }) : null; }).catch(function () { return null; });
}
function writeLock(name, since) {
  var o = me(); o.since = since || now(); o.beat = now();
  return g(itemPath(name + '-lock') + ':/content', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(o) }).then(function () { return o; }).catch(function () { return null; });
}
var LOCK = null, BEATT = 0; /* { name, since } */
function take(name) {
  var p = LOCK && LOCK.name !== name ? release() : Promise.resolve();
  return p.then(function () { return writeLock(name, LOCK && LOCK.name === name ? LOCK.since : 0); }).then(function (o) {
    if (!o) return;
    LOCK = { name: name, since: o.since };
    clearInterval(BEATT);
    BEATT = setInterval(function () { if (!LOCK) return; readLock(LOCK.name).then(function (cur) { if (LOCK && !other(cur)) writeLock(LOCK.name, LOCK.since); }); }, BEAT);
  });
}
function release() {
  clearInterval(BEATT);
  if (!LOCK) return Promise.resolve();
  var name = LOCK.name; LOCK = null;
  return readLock(name).then(function (cur) {
    if (!cur || cur.run !== RUN) return;
    return g(itemPath(name + '-lock'), { method: 'DELETE' });
  }).catch(function () { });
}
/* 閉じるとき：ロックを消す（keepalive で、ページが閉じても送る） */
function releaseNow() {
  var t = load(); if (!LOCK || !t || !t.at || t.exp <= now()) return;
  try { fetch(GRAPH + itemPath(LOCK.name + '-lock'), { method: 'DELETE', keepalive: true, headers: { Authorization: 'Bearer ' + t.at } }); } catch (e) { }
  LOCK = null;
}

/* ---------- 保存（eTag で、ほかの人の変更を上書きしない） ---------- */
/** blob を name で保存する。eTag：上書きしてよい版（なければ新しいファイル。同じ名前があれば EXISTS）。force：確かめずに上書き */
export function odUpload(name, blob, eTag, force, onp) {
  var cb = force ? 'replace' : eTag ? 'replace' : 'fail';
  var hd = {}; if (eTag && !force) hd['If-Match'] = eTag;
  var fail = function (e) { if (e.status === 412) throw new Error('CHANGED'); if (e.status === 409) throw new Error('EXISTS'); throw e; };
  if (blob.size <= 4 * 1024 * 1024) {
    return g(itemPath(name) + ':/content?@microsoft.graph.conflictBehavior=' + cb, { method: 'PUT', headers: Object.assign({ 'content-type': 'application/octet-stream' }, hd), body: blob }).then(jsonOrThrow).catch(fail);
  }
  return g(itemPath(name) + ':/createUploadSession', { method: 'POST', headers: Object.assign({ 'content-type': 'application/json' }, hd), body: JSON.stringify({ item: { '@microsoft.graph.conflictBehavior': cb } }) }).then(jsonOrThrow).catch(fail).then(function (s) {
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
export function odDownload(id, onp) {
  return g('/me/drive/items/' + encodeURIComponent(id) + '/content').then(function (r) {
    if (!r.ok) return jsonOrThrow(r);
    var total = +r.headers.get('content-length') || 0;
    if (!r.body || !onp) return r.blob();
    var rd = r.body.getReader(), parts = [], got = 0;
    return (function step() { return rd.read().then(function (x) { if (x.done) return new Blob(parts); parts.push(x.value); got += x.value.length; onp(got, total); return step(); }); })();
  });
}

/* ---------- 画面 ---------- */
/** 開いているプロジェクトの OneDrive のファイル（ほかのプロジェクトに切り替えたら null） */
function cur() { if (S.od && S.od.p !== P) { S.od = null; release(); } return S.od || null; }
function fname() { return (cur() && cur().name) || ((projName() || '無題のプロジェクト').replace(/[\\/:*?"<>|]/g, '_').trim() || 'project') + EXT; }
function needLogin(fn) { if (odUser()) return fn(); return odLogin().then(fn, function (e) { if (e && e.message !== 'cancel' && e.message !== 'popup') toast('ログインできませんでした：' + e.message); }); }
function dlg(title, body, btns, w) {
  var d = document.getElementById('dlg');
  d.innerHTML = '<div class="dlg" role="dialog" aria-modal="true" aria-labelledby="dlgT" style="width:' + (w || 480) + 'px"><h2 id="dlgT">' + title + '</h2>' + body + '<div class="row" style="gap:8px;justify-content:flex-end;flex-wrap:wrap">' + btns + '</div></div>';
  d.hidden = false; var b = d.querySelector('.pri'); if (b) b.focus();
}
function close() { document.getElementById('dlg').hidden = true; }
function who(o) { return (o.user || '') + (o.host ? '（' + o.host + '）' : ''); }

/** OneDrive に保存（asNew：別の名前で保存） */
export function odSave(asNew, force, nameIn) {
  if (P.media.some(function (m) { return m.loading; })) return toast('素材の読み込みが完了してから保存してください');
  return needLogin(function () {
    if (cur() && cur().ro && !asNew && !force) { roDlg(); return; }
    if (asNew && !nameIn) { nameDlg(); return; }
    var name = nameIn || fname(), c = cur(), eTag = !asNew && c && c.name === name ? c.eTag : null;
    progressShow('OneDrive に保存しています', name); progressSet(null);
    return buildProjectFile().then(function (r) {
      progressSet(0, 'アップロードしています…');
      return odUpload(name, r.blob, eTag, force, function (d, t) { progressSet(t ? d / t : null, 'アップロードしています…（' + bytes(d) + '／' + bytes(t) + '）'); });
    }).then(function (it) {
      progressHide();
      S.od = { id: it.id, eTag: it.eTag, name: it.name, ro: null, p: P };
      take(it.name);
      toast('OneDrive の「' + DIR + '」に「' + it.name + '」を保存しました');
    }).catch(function (e) {
      progressHide(); var m = String(e && e.message || e);
      if (m === 'CHANGED') changedDlg();
      else if (m === 'EXISTS') existsDlg(name);
      else if (m === 'LOGIN') toast('もう一度 OneDrive にログインしてください');
      else toast('保存できませんでした：' + m);
    });
  });
}
function roDlg() { dlg('読み取り専用で開いています', '<p>「' + h(cur().name) + '」は ' + h(who(cur().ro)) + ' が編集中のため、上書き保存できません。</p>', btn('キャンセル', 'dlgNo', '', 'sec') + btn('別の名前で保存', 'odSaveAs', '', 'pri')); }
function changedDlg() { dlg('ほかの場所で保存されています', '<p>「' + h(fname()) + '」は、開いたあとにほかの PC・ブラウザで保存されています。上書きすると、その変更は消えます。</p>', btn('キャンセル', 'dlgNo', '', 'sec') + btn('上書きする', 'odForce', '', 'sec') + btn('別の名前で保存', 'odSaveAs', '', 'pri')); }
function existsDlg(name) { dlg('同じ名前のファイルがあります', '<p>OneDrive の「' + h(DIR) + '」に「' + h(name) + '」があります。</p>', btn('キャンセル', 'dlgNo', '', 'sec') + btn('上書きする', 'odForceAs', name, 'sec') + btn('別の名前で保存', 'odSaveAs', '', 'pri')); }
function nameDlg() {
  dlg('OneDrive に別の名前で保存', '<div class="fg" style="grid-template-columns:72px 1fr"><span class="t2">名前</span><input class="inp" id="odName" aria-label="ファイルの名前" value="' + h(fname().replace(/\.matsuko$/i, '')) + '"></div>',
    btn('キャンセル', 'dlgNo', '', 'sec') + btn('保存', 'odSaveName', '', 'pri'), 420);
  var i = document.getElementById('odName'); if (i) { i.focus(); i.select(); i.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); ACT.odSaveName(); } }); }
}

/** OneDrive から開く：一覧を出す */
export function odOpen() {
  return needLogin(function () {
    dlg('OneDrive から開く', '<p class="mu">読み込み中…</p>', btn('閉じる', 'dlgNo', '', 'sec'), 560);
    odList().then(function (L) { OD.files = L; listDlg(); }).catch(function (e) { OD.files = []; listDlg(String(e && e.message || e)); });
  });
}
function listDlg(err) {
  var L = OD.files || [], u = odUser() || {};
  var body = '<div class="row" style="gap:8px;justify-content:space-between;margin-bottom:8px"><span class="mu">OneDrive › ' + h(DIR) + '</span><span class="mu">' + h(u.name || u.email || '') + '</span></div>' +
    (err ? '<p class="t-er">' + h(err) + '</p>' : '') +
    (L.length ? '<div class="odl">' + L.map(function (x, i) {
      return '<div class="odr"><div class="odn"><b title="' + h(x.name) + '">' + h(x.name.replace(/\.matsuko$/i, '')) + '</b><span class="mu">' + new Date(x.mt).toLocaleString() + '・' + bytes(x.size) + (x.lockedBy ? '・<span class="t-wn">' + h(who(x.lockedBy)) + ' が編集中</span>' : '') + '</span></div>' + btn('開く', 'odOpenItem', String(i), 's') + '</div>';
    }).join('') + '</div>' : err ? '' : '<p class="mu">まだありません</p>');
  dlg('OneDrive から開く', body, btn('再読み込み', 'odReload', '', 'sec') + btn('閉じる', 'dlgNo', '', 'pri'), 560);
}
function openItem(i) {
  var x = (OD.files || [])[+i]; if (!x) return;
  close();
  progressShow('OneDrive から読み込んでいます', x.name); progressSet(null);
  odDownload(x.id, function (d, t) { progressSet(t ? d / t : null, bytes(d) + (t ? '／' + bytes(t) : '')); }).then(function (blob) {
    progressHide();
    var f = new File([blob], x.name, { type: 'application/zip' });
    openProjectBlob(f, function () {
      S.od = { id: x.id, eTag: x.eTag, name: x.name, ro: x.lockedBy || null, p: P };
      if (x.lockedBy) toast(who(x.lockedBy) + ' が編集中のため、読み取り専用で開きました');
      else take(x.name);
    });
  }).catch(function (e) { progressHide(); toast('開けませんでした：' + (e && e.message || e)); });
}

/** 環境設定の「クラウド」（ブラウザ版） */
export function odPrefs(prefRow) {
  var u = odUser();
  return '<h3>クラウド</h3>' +
    prefRow('OneDrive', '<span class="row" style="gap:10px;flex-wrap:wrap;justify-content:flex-end">' + (u ? '<span class="t2">' + h(u.name || u.email) + '</span>' + btn('ログインの解除', 'odLogout', '', 's') : '<span class="mu">ログインしていません</span>' + btn('ログイン', 'odLogin', '', 's')) + '</span>') +
    prefRow('保存する場所', '<span class="pdpath pdval">OneDrive › ' + h(DIR) + '</span>') +
    (yahibo() ? prefRow('Yahibo アカウント', '<span class="t2">' + h(OD.acct || '') + (OD.link ? '（OneDrive：' + h(OD.link) + '）' : '') + '</span>') : '');
}

/* 読み込んだときの準備（main.ts が、ACT ができた後に呼ぶ） */
export function init(rerender) {
  if (HOST) return;
  afterCfg = rerender || function () { };
  check();
  addEventListener('pagehide', releaseNow);
  Object.assign(ACT, {
    odSave: function () { odSave(false); },
    odSaveAs: function () { close(); odSave(true); },
    odSaveName: function () { var i = document.getElementById('odName'), v = (i && i.value || '').trim().replace(/[\\/:*?"<>|]/g, '_'); if (!v) return; close(); odSave(true, false, /\.matsuko$/i.test(v) ? v : v + EXT); },
    odForce: function () { close(); odSave(false, true); },
    odForceAs: function (name) { close(); odSave(true, true, name); },
    odOpen: function () { odOpen(); },
    odReload: function () { odOpen(); },
    odOpenItem: openItem,
    odLogin: function () { odLogin().then(function () { afterCfg(); }, function (e) { if (e && e.message !== 'cancel' && e.message !== 'popup') toast('ログインできませんでした：' + e.message); }); },
    odLogout: function () { odLogout().then(function () { afterCfg(); }); }
  });
}
