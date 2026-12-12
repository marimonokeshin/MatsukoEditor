// @ts-nocheck
/* Yahibo Media Browser との連携（docs/media-browser-plan.md の MB4）
   - メディアのページの「素材サイト」：
     - デスクトップ版：Media Browser を開く。開いたあとに Media Browser でダウンロードした素材は、記録（素材の元）つきでメディアに入る
     - ブラウザ版：登録した素材サイトの一覧を出して、新しいタブで開く
   - 「ダウンロードした素材」（デスクトップ版）：Media Browser のダウンロードの記録から選んで読み込む
   - 素材の詳細の「素材の元」：登録した素材サイトから選んで、素材に記録する（cred）
   - 出力のページの「クレジット一覧」：使った素材のクレジットを、説明欄に貼る文と CSV で出す
   素材サイトの一覧は、Media Browser と同じ場所から読む（ログインしていればサイトの API、していなければこのブラウザの ymb.sites） */
import { S } from './state';
import { P, M, isUsed } from './project';
import { HOST, importPaths, onImported } from './desktop';
import { saveP } from './store';
import { toast } from './menus';
import { draw } from './render';
import { mark, changed } from './store';
import { btn, h } from './util';
import { cleanCred, credFromDownload, creditCsv, creditRows, creditText, creditFormat, CREDIT_FMTS, matchDownload, ymd } from '../core/credits';
import { dupKey } from '../core/library';
import { scriptSettings } from './scriptLink';

const SITE = 'https://yahibostudio.pages.dev';
function who() {
  var t = null;
  try { t = JSON.parse(localStorage.getItem(HOST ? 'yahibo.acct' : 'ysw.team') || 'null'); } catch (e) { }
  return t && t.pid && t.tok ? t : null;
}
function base() {
  if (HOST) return SITE;
  return /^https?:$/.test(location.protocol) && /\/editor\//.test(location.pathname) ? location.origin : '';
}
function api(path) {
  var t = who();
  return fetch(base() + '/api/' + path, { headers: { 'x-pid': t.pid, 'x-tok': t.tok }, cache: 'no-store' }).then(function (r) {
    return r.json().catch(function () { return {}; }).then(function (j) { if (!r.ok) throw new Error(j.error || ('HTTP ' + r.status)); return j; });
  });
}
function mediaUrl() { return HOST ? SITE + '/media/' : base() ? location.origin + '/media/' : SITE + '/media/'; }

/* ---------- 素材サイトの一覧（自分の一覧と、チームのプロジェクトの一覧） ---------- */
function clean(s, id) {
  if (!s || typeof s !== 'object' || !s.url || !s.name) return null;
  return { id: id || s.id, name: String(s.name), url: String(s.url), credit: s.credit ? String(s.credit) : '', terms: s.terms ? String(s.terms) : '' };
}
function latestOf(sc) {
  return api('media/terms?scope=' + encodeURIComponent(sc)).then(function (j) { var o = {}; (j.latest || []).forEach(function (r) { o[r.site] = r; }); return o; }).catch(function () { return {}; });
}
/** [{ sc, label, sites: [...] }] */
function loadGroups() {
  if (!(base() && who())) {
    var L = [];
    try { L = JSON.parse(localStorage.getItem('ymb.sites') || '[]'); } catch (e) { }
    return Promise.resolve([{ sc: 'me', label: '自分の素材サイト', sites: (Array.isArray(L) ? L : []).map(function (s) { return clean(s); }).filter(Boolean), latest: {} }]);
  }
  return Promise.all([api('media/sites'), api('projects').catch(function () { return { projects: [] }; })]).then(function (r) {
    var mine = (r[0].sites || []).map(function (x) { return clean(x.data, x.id); }).filter(Boolean);
    var ps = (r[1].projects || []).filter(function (p) { return p && p.id; });
    return Promise.all([latestOf('me')].concat(ps.map(function (p) {
      return Promise.all([api('p/' + encodeURIComponent(p.id) + '/sync?since=0').catch(function () { return { docs: [] }; }), latestOf(p.id)]);
    }))).then(function (all) {
      var g = [{ sc: 'me', label: '自分の素材サイト', sites: mine, latest: all[0] }];
      ps.forEach(function (p, i) {
        var docs = all[i + 1][0].docs || [];
        var sites = docs.map(function (d) { var m = /^media\/sites\/([A-Za-z0-9_-]+)$/.exec(d.path || ''); return m && d.data ? clean(d.data, m[1]) : null; }).filter(Boolean);
        if (sites.length) g.push({ sc: p.id, label: p.name || '無題のプロジェクト', sites: sites, latest: all[i + 1][1] });
      });
      return g;
    });
  });
}

export function siteGroups() { return loadGroups(); }

function dlg(title, body, btns, w) {
  var d = document.getElementById('dlg');
  d.innerHTML = '<div class="dlg" role="dialog" aria-modal="true" aria-labelledby="dlgT" style="width:' + (w || 520) + 'px;max-width:calc(100vw - 32px)"><h2 id="dlgT">' + h(title) + '</h2>' + body +
    '<div class="row" style="gap:8px;justify-content:flex-end;flex-wrap:wrap">' + btns + '</div></div>';
  d.hidden = false; var b = d.querySelector('.pri'); if (b) b.focus();
}
function close() { document.getElementById('dlg').hidden = true; }

/* ---------- 素材サイト（メディアのページのボタン） ---------- */
var G = [];
export function mbSites() {
  if (HOST) {
    S.mbSince = Date.now();
    HOST.openApp('media').catch(function (e) { toast(String(e)); });
    return;
  }
  dlg('素材サイト', '<p class="mu">読み込んでいます…</p>', btn('閉じる', 'dlgNo', '', 'sec'));
  loadGroups().then(function (g) {
    G = g;
    var rows = g.map(function (x) {
      return (g.length > 1 ? '<div class="mu" style="margin:10px 0 4px">' + h(x.label) + '</div>' : '') +
        (x.sites.length ? '<div class="odl" style="margin-bottom:6px">' + x.sites.map(function (s) {
          return '<div class="odr"><div class="odn"><b>' + h(s.name) + '</b><span class="mu" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + h(s.credit || s.url) + '</span></div>' +
            '<a class="b sec" href="' + h(s.url) + '" target="_blank" rel="noopener">開く</a></div>';
        }).join('') + '</div>' : '<p class="mu">素材サイトがありません</p>');
    }).join('');
    dlg('素材サイト', rows, '<a class="b sec" href="' + h(mediaUrl()) + '" target="_blank" rel="noopener">Media Browser を開く</a>' + btn('閉じる', 'dlgNo', '', 'pri'));
  }).catch(function (e) { dlg('素材サイト', '<p class="t-er">' + h(e.message) + '</p>', btn('閉じる', 'dlgNo', '', 'pri')); });
}

/* ---------- ダウンロードした素材（デスクトップ版） ---------- */
var DL = [];
function seen() { try { return JSON.parse(localStorage.getItem('matsuko.mbSeen') || '{}') || {}; } catch (e) { return {}; } }
function setSeen(o) { try { localStorage.setItem('matsuko.mbSeen', JSON.stringify(o)); } catch (e) { } }
function had() { var o = {}; P.media.forEach(function (m) { if (m.path) o[m.path] = 1; }); return o; }
function credMap(recs) { var o = {}; recs.forEach(function (r) { var c = credFromDownload(r); if (c) o[r.path] = c; }); return o; }
function importRecs(recs) {
  if (!recs.length) return;
  var cm = credMap(recs);
  importPaths(recs.map(function (r) { return r.path; }), function (m) { var c = cm[m.path]; if (c) { m.cred = c; m.src = c.name; if (m.r === 'wn') m.r = 'free'; } });
}
export function mbDownloads() {
  if (!HOST) return;
  dlg('ダウンロードした素材', '<p class="mu">読み込んでいます…</p>', btn('閉じる', 'dlgNo', '', 'sec'));
  HOST.mbDownloads().then(function (L) {
    var have = had();
    DL = (L || []).filter(function (r) { return r && r.state === 'done' && r.path; }).sort(function (a, b) { return b.at - a.at; }).slice(0, 200);
    dlg('ダウンロードした素材', DL.length ? '<div class="odl">' + DL.map(function (r, i) {
      var c = credFromDownload(r);
      return '<div class="odr"><div class="odn"><b title="' + h(r.path) + '">' + h(r.name) + '</b><span class="mu">' + h((c ? c.name : '') + '・' + ymd(r.at)) + '</span></div>' +
        (have[r.path] ? '<span class="mu">読み込み済み</span>' : btn('読み込む', 'mbImp', String(i), 'sec')) + '</div>';
    }).join('') + '</div>' : '<p class="mu">ダウンロードした素材がありません</p>', btn('Media Browser を開く', 'mbSites', '', 'sec') + btn('閉じる', 'dlgNo', '', 'pri'));
  }).catch(function (e) { dlg('ダウンロードした素材', '<p class="t-er">' + h(String(e)) + '</p>', btn('閉じる', 'dlgNo', '', 'pri')); });
}
export function mbImp(i) { var r = DL[+i]; if (!r) return; close(); importRecs([r]); }

/** デスクトップ版：Media Browser を開いたあとにダウンロードした素材を、メディアに入れる（窓が前に出たときと、数秒ごとに調べる） */
var busy = false;
var sbusy = false;
/** Media Browser の「Matsuko Editor に送る」で送られた素材を読み込む */
function takeSent() {
  if (!HOST || !HOST.mbTakeSent || sbusy) return;
  sbusy = true;
  HOST.mbTakeSent().then(function (L) {
    var have = had(), seenP = {};
    var R = (L || []).filter(function (r) { if (!r || !r.path || have[r.path] || seenP[r.path]) return false; seenP[r.path] = 1; return true; });
    if (!R.length) { if ((L || []).length) toast('もう読み込んであります'); return; }
    toast('Media Browser から素材を読み込みます');
    importRecs(R);
  }).catch(function () { }).then(function () { sbusy = false; });
}
export function mbPoll() {
  takeSent();
  if (!HOST || !HOST.mbDownloads || !S.mbSince || busy) return;
  busy = true;
  HOST.mbDownloads().then(function (L) {
    var s = seen(), have = had(), now = Date.now();
    var fresh = (L || []).filter(function (r) { return r && r.state === 'done' && r.path && r.at >= S.mbSince && !s[r.id] && !have[r.path]; });
    if (!fresh.length) return;
    fresh.forEach(function (r) { s[r.id] = now; });
    Object.keys(s).forEach(function (k) { if (now - s[k] > 30 * 86400000) delete s[k]; });
    setSeen(s);
    toast('Media Browser でダウンロードした素材を読み込みます');
    importRecs(fresh);
  }).catch(function () { }).then(function () { busy = false; });
}
/* ---------- 書き出す前の規約の確認 ----------
   使っている素材の「規約の写し」（cred.tid）と、その素材サイトの最新の写しを比べる。変わっていたら出力のページに出す。
   「確認した」で、その素材サイトの素材の写しを最新にする */
export var TERMS = { at: 0, busy: false, list: [] };
function usedCreds() { var u = usedMap(); return P.media.filter(function (m) { return u[m.id] && m.cred && m.cred.site && m.cred.tid; }); }
export function termsCheck(force) {
  if (TERMS.busy || (!force && Date.now() - TERMS.at < 60000)) return;
  var L = usedCreds();
  if (!L.length || !base() || !who()) { TERMS.list = []; TERMS.at = Date.now(); return; }
  TERMS.busy = true;
  var scs = {}; L.forEach(function (m) { scs[m.cred.sc || 'me'] = 1; });
  Promise.all(Object.keys(scs).map(function (sc) { return latestOf(sc).then(function (o) { return [sc, o]; }); })).then(function (r) {
    var lat = {}; r.forEach(function (x) { lat[x[0]] = x[1]; });
    var by = {};
    L.forEach(function (m) {
      var c = m.cred, sc = c.sc || 'me', l = (lat[sc] || {})[c.site];
      if (!l || l.id === c.tid) return;
      var k = sc + '~' + c.site;
      if (!by[k]) by[k] = { sc: sc, site: c.site, name: c.name, old: c.tid, oat: c.tat || 0, id: l.id, at: l.at, items: [] };
      by[k].items.push(m.n);
    });
    TERMS.list = Object.keys(by).map(function (k) { return by[k]; });
  }).catch(function () { }).then(function () { TERMS.busy = false; TERMS.at = Date.now(); if (S.page === 'export') draw(); });
}
export function termsDlg() {
  var rows = TERMS.list.map(function (x, i) {
    return '<div class="odr"><div class="odn"><b>' + h(x.name) + '</b><span class="mu">規約の写し ' + h(x.oat ? ymd(x.oat) : '—') + ' → ' + h(ymd(x.at)) + '・' + h(x.items.join('、')) + '</span></div>' +
      (HOST ? btn('違いを見る', 'mbSites', '', 'sec') : '<a class="b sec" href="' + h(mediaUrl() + '?cmp=' + [x.sc, x.site, x.old, x.id].map(encodeURIComponent).join('~')) + '" target="_blank" rel="noopener">違いを見る</a>') +
      btn('確認した', 'termsOk', String(i), 'sec') + '</div>';
  }).join('');
  dlg('規約が変わった素材サイト', rows ? '<div class="odl">' + rows + '</div>' : '<p class="mu">ありません</p>', btn('閉じる', 'dlgNo', '', 'pri'), 600);
}
export function termsOk(i) {
  var x = TERMS.list[+i]; if (!x) return;
  mark();
  P.media.forEach(function (m) { var c = m.cred; if (c && c.site === x.site && (c.sc || 'me') === x.sc) { c.tid = x.id; c.tat = x.at; } });
  changed();
  TERMS.list.splice(+i, 1);
  if (TERMS.list.length) termsDlg(); else { close(); toast('規約の確認を記録しました'); }
}

/* ---------- 素材の元を自動で付ける（デスクトップ版） ----------
   読み込んだ素材を、Media Browser のダウンロードの記録と、ほかの保存先の記録（.ymeta.json）に照らし合わせる。
   場所が同じ・名前と大きさが同じなら自動で付け、名前だけ同じなら候補として素材の詳細に出す（候補はプロジェクトに保存しない） */
var CAND = {};
export function credCandOf(mid) { return CAND[mid] || null; }
function libRecs() {
  if (!HOST.mbLibrary) return Promise.resolve([]);
  return HOST.mbLibrary().then(function (j) {
    return (j.items || []).filter(function (x) { return x.meta && x.meta.site; }).map(function (x) {
      var m = x.meta; return { path: x.path, name: x.name, size: x.size, at: m.at || x.mt, url: m.url, page: m.page, ctx: m.site };
    });
  }).catch(function () { return []; });
}
export function autoCred(added) {
  var L = (added || []).filter(function (m) { return !m.cred; });
  if (!L.length || !HOST || !HOST.mbDownloads) return Promise.resolve();
  return Promise.all([HOST.mbDownloads().catch(function () { return []; }), libRecs()]).then(function (r) {
    var recs = (r[0] || []).filter(function (x) { return x && x.state === 'done'; }).concat(r[1]), n = 0;
    L.forEach(function (m) {
      var hit = matchDownload(m, recs), c = hit && credFromDownload(hit.rec);
      if (!c) return;
      if (hit.sure) { m.cred = c; m.src = c.name; if (m.r === 'wn') m.r = 'free'; n++; }
      else CAND[m.id] = c;
    });
    if (n) { saveP(); toast(n + '件の素材に素材の元を付けました'); }
    draw();
  });
}
export function credCand(mid) {
  var m = M(mid), c = CAND[mid];
  if (!m || !c) return;
  mark(); m.cred = c; m.src = c.name; if (m.r === 'wn') m.r = 'free'; delete CAND[mid]; changed();
  toast('素材の元を「' + c.name + '」にしました');
}
export function initMediaLink() {
  if (!HOST || !HOST.mbDownloads) return;
  onImported.push(autoCred);
  window.addEventListener('focus', mbPoll);
  setInterval(function () { if (!document.hidden) mbPoll(); }, 5000);
}

/* ---------- 素材の元（素材の詳細） ---------- */
var PICK = null;
export function credPick(mid) {
  if (!M(mid)) return;
  PICK = { mid: mid, flat: [] };
  dlg('素材の元を選ぶ', '<p class="mu">読み込んでいます…</p>', btn('閉じる', 'dlgNo', '', 'sec'));
  loadGroups().then(function (g) {
    var flat = [];
    var body = g.map(function (x) {
      return (g.length > 1 ? '<div class="mu" style="margin:10px 0 4px">' + h(x.label) + '</div>' : '') +
        (x.sites.length ? '<div class="odl" style="margin-bottom:6px">' + x.sites.map(function (s) {
          var i = flat.push({ s: s, sc: x.sc, l: x.latest[s.id] }) - 1;
          return '<div class="odr"><div class="odn"><b>' + h(s.name) + '</b><span class="mu" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + h(s.credit || s.url) + '</span></div>' + btn('選ぶ', 'credSet', String(i), 'sec') + '</div>';
        }).join('') + '</div>' : '<p class="mu">素材サイトがありません</p>');
    }).join('');
    PICK.flat = flat;
    dlg('素材の元を選ぶ', body, '<a class="b sec" href="' + h(mediaUrl()) + '" target="_blank" rel="noopener">Media Browser を開く</a>' + btn('閉じる', 'dlgNo', '', 'pri'));
  }).catch(function (e) { dlg('素材の元を選ぶ', '<p class="t-er">' + h(e.message) + '</p>', btn('閉じる', 'dlgNo', '', 'pri')); });
}
export function credSet(i) {
  var x = PICK && PICK.flat[+i], m = PICK && M(PICK.mid);
  close();
  if (!x || !m) return;
  var old = cleanCred(m.cred) || {};
  mark();
  m.cred = cleanCred({ site: x.s.id, sc: x.sc, name: x.s.name, su: x.s.url, credit: x.s.credit, page: old.page, dl: old.dl, at: old.at || Date.now(), tid: x.l ? x.l.id : '', tat: x.l ? x.l.at : 0 });
  m.src = x.s.name;
  if (m.r === 'wn') m.r = 'free';
  changed();
  toast('素材の元を「' + x.s.name + '」にしました');
}
export function credOff(mid) {
  var m = M(mid);
  if (!m || !m.cred) return;
  mark(); delete m.cred; changed();
}

/* ---------- クレジット一覧（出力のページ） ---------- */
function usedMap() { var u = {}; P.media.forEach(function (m) { if (isUsed(m)) u[m.id] = 1; }); return u; }
export function creditCount() { return creditRows(P.media, usedMap()).length; }
function crFmt() { var f = S.crFmt; return CREDIT_FMTS.some(function (x) { return x.id === f; }) ? f : 'yt'; }
function crText(rows) { return creditFormat(rows, crFmt(), P.name || ''); }
export function creditFmt(v) { S.crFmt = v; credits(); }
export function credits() {
  var rows = creditRows(P.media, usedMap());
  var txt = crText(rows);
  var seg = '<div class="seg" role="group" aria-label="文の形" style="margin:4px 0 6px">' + CREDIT_FMTS.map(function (x) { return btn(h(x.name), 'creditFmt', x.id, 's' + (crFmt() === x.id ? ' on' : '')); }).join('') + '</div>';
  var table = rows.length ? '<div class="odl">' + rows.map(function (r) {
    return '<div class="odr"><div class="odn"><b>' + h(r.credit) + '</b><span class="mu">' + h(r.items.join('、')) + '</span></div><span class="mu" style="white-space:nowrap">' + (r.tat ? '規約の写し ' + h(ymd(r.tat)) : '規約の写しなし') + '</span></div>';
  }).join('') + '</div>' +
    seg + '<label class="vh" for="crTxt">文</label><textarea id="crTxt" class="inp" readonly style="width:100%;height:150px;resize:vertical;margin-bottom:14px">' + h(txt) + '</textarea>'
    : '<p class="mu">素材の元が記録された素材を、タイムラインで使っていません</p>';
  dlg('クレジット一覧', table, (rows.length ? btn('文をコピー', 'creditCopy', '', 'sec') + btn('CSV を保存', 'creditCsv', '', 'sec') : '') + btn('閉じる', 'dlgNo', '', 'pri'), 600);
}
export function creditCopy() {
  var t = crText(creditRows(P.media, usedMap()));
  (navigator.clipboard ? navigator.clipboard.writeText(t) : Promise.reject()).then(function () { toast('クレジットをコピーしました'); }, function () {
    var a = document.getElementById('crTxt'); if (a) { a.select(); document.execCommand('copy'); toast('クレジットをコピーしました'); }
  });
}
export function creditSave() {
  var csv = creditCsv(creditRows(P.media, usedMap())), name = ((P.name || 'プロジェクト') + '_クレジット.csv').replace(/[\\/:*?"<>|]/g, '_');
  if (HOST) { HOST.saveFile(name.replace(/\.csv$/, ''), 'csv', new Blob([csv], { type: 'text/csv' })).then(function (ok) { if (ok) toast('CSV を保存しました'); }).catch(function (e) { toast(String(e)); }); return; }
  var u = URL.createObjectURL(new Blob([csv], { type: 'text/csv' })), a = document.createElement('a');
  a.href = u; a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(function () { URL.revokeObjectURL(u); }, 1000);
}

/* ---------- 似た素材を探す（素材の詳細） ----------
   デスクトップ版：探す条件を置いて Media Browser を開く。ブラウザ版：Media Browser を ?find= で開く */
export function mbFind(id) {
  var m = M(id); if (!m) return;
  var kind = m.k === '音声' ? (m.d && m.d < 10 ? 'se' : 'music') : m.k === '画像' ? 'image' : 'video';
  var q = { kind: kind, site: m.cred ? m.cred.site || '' : '', sc: m.cred ? m.cred.sc || 'me' : 'me', q: '' };
  if (HOST) {
    if (!HOST.mbFind) return;
    S.mbSince = Date.now();
    HOST.mbFind(q).then(function () { return HOST.openApp('media'); }).catch(function (e) { toast(String(e)); });
    return;
  }
  window.open(mediaUrl() + '?find=' + encodeURIComponent(JSON.stringify(q)), '_blank', 'noopener');
}
/* ---------- チームの「使ってよい素材」（台本をチームのプロジェクトと紐づけているとき） ----------
   Media Browser でチームの管理者・企画担当が許可した素材（プロジェクトの media/allow/）と、使っている素材を比べる */
export var ALLOW = { at: 0, busy: false, team: '', list: [], miss: [] };
export function allowCheck(force) {
  var team = scriptSettings().team;
  if (!team || !base() || !who()) { ALLOW.list = []; ALLOW.miss = []; ALLOW.team = ''; return; }
  if (ALLOW.busy || (!force && ALLOW.team === team && Date.now() - ALLOW.at < 60000)) { allowMiss(); return; }
  ALLOW.busy = true;
  api('p/' + encodeURIComponent(team) + '/sync?since=0').then(function (j) {
    ALLOW.list = (j.docs || []).map(function (d) { return /^media\/allow\/[A-Za-z0-9_-]+$/.test(d.path || '') && d.data && typeof d.data.name === 'string' ? d.data : null; }).filter(Boolean);
    ALLOW.team = team;
  }).catch(function () { }).then(function () { ALLOW.busy = false; ALLOW.at = Date.now(); allowMiss(); if (S.page === 'export') draw(); });
}
function allowMiss() {
  if (!ALLOW.list.length) { ALLOW.miss = []; return; }
  var ok = {}; ALLOW.list.forEach(function (a) { ok[dupKey(a.name, +a.size || 0)] = 1; });
  var u = usedMap();
  ALLOW.miss = P.media.filter(function (m) { return u[m.id] && m.file && !m.sample && !ok[dupKey(m.f || '', m.size || 0)]; });
}
