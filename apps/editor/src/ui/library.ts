// @ts-nocheck
/* 素材ブラウザ（編集のページの左のパネルの「素材ブラウザ」）
   Yahibo Media Browser でダウンロードした素材・クラウドとチームの保存先にある素材・登録した素材サイトを並べる。
   - 「＋」：素材の元（cred）つきでメディアに読み込む
   - タイムラインへドラッグ：読み込んでから、落とした場所に置く
   デスクトップ版：ダウンロードの記録（mb_downloads）と、保存先のフォルダー（mb_library。.ymeta.json に素材の元）を読む
   ブラウザ版：クラウドの素材は libCloud（onedrive.ts）から受け取る */
import { S } from './state';
import { P } from './project';
import { HOST, importPaths } from './desktop';
import { toast } from './menus';
import { draw } from './render';
import { h, btn } from './util';
import { credFromDownload, ymd } from '../core/credits';
import { kindOfName, dayLabel, libSearch } from '../core/library';

/** 読み込んだ一覧：{ dl: [...], cloud: [...], team: [...], sites: [...] } */
export var LIB = { dl: [], cloud: [], team: [], dests: [], at: 0, busy: false, err: '', web: [] };

/** 1 件の形：{ key, name, path, at, size, src（サイト名）, where（保存先の名前）, cred, kind（映像・音声・画像）, web（ブラウザ版：取り込みの関数） } */
function fromRec(r) {
  var c = credFromDownload(r);
  return { key: 'd:' + r.id, name: r.name, path: r.path, at: r.at, size: r.size, src: c ? c.name : '', where: 'この PC', cred: c, kind: kindOfName(r.name) };
}
function fromItem(x, dests) {
  var d = dests.filter(function (y) { return y.id === x.dest; })[0] || {}, m = x.meta && typeof x.meta === 'object' ? x.meta : null;
  var c = m ? credFromDownload({ url: m.url, page: m.page, at: m.at, ctx: m.site }) : null;
  return { key: 'f:' + x.path, name: x.name, path: x.path, at: m && m.at || x.mt, size: x.size, src: c ? c.name : '', where: d.name || '', cred: c, kind: kindOfName(x.name) };
}

export function libLoad(force) {
  if (LIB.busy || (!force && Date.now() - LIB.at < 4000)) return;
  if (!HOST || !HOST.mbDownloads) { LIB.at = Date.now(); return; }
  LIB.busy = true;
  Promise.all([HOST.mbDownloads().catch(function () { return []; }), HOST.mbLibrary ? HOST.mbLibrary().catch(function () { return { dests: [], items: [] }; }) : { dests: [], items: [] }]).then(function (r) {
    var D = r[1].dests || [];
    LIB.dests = D;
    LIB.dl = (r[0] || []).filter(function (x) { return x && x.state === 'done' && x.path; }).map(fromRec);
    var items = (r[1].items || []).map(function (x) { return fromItem(x, D); });
    LIB.cloud = items.filter(function (x, i) { var k = (r[1].items[i] || {}).kind; return k !== 'team' && k !== 'folder'; });
    LIB.team = items.filter(function (x, i) { var k = (r[1].items[i] || {}).kind; return k === 'team' || k === 'folder'; });
    LIB.err = '';
  }).catch(function (e) { LIB.err = String(e); }).then(function () { LIB.busy = false; LIB.at = Date.now(); if (S.page === 'edit' && S.asrc === 'lib') draw(); });
}

function have() { var o = {}; P.media.forEach(function (m) { if (m.path) o[m.path] = m; }); return o; }
function list(tab) { return tab === 'cloud' ? LIB.cloud.concat(LIB.web) : tab === 'team' ? LIB.team : LIB.dl; }
export function libItem(key) {
  var all = LIB.dl.concat(LIB.cloud, LIB.team, LIB.web);
  for (var i = 0; i < all.length; i++) if (all[i].key === key) return all[i];
  return null;
}
var KI = { 映像: 'film', 音声: 'audioF', 画像: 'image' };

export function libPanel(ic) {
  var tab = S.libTab || (HOST ? 'dl' : 'cloud');
  if (!HOST && (tab === 'dl' || tab === 'team')) tab = 'cloud';
  libLoad(false);
  var seg = '<div class="seg lbseg" role="tablist" aria-label="素材ブラウザ">' + (HOST ? [['dl', 'ダウンロード'], ['cloud', 'クラウド'], ['team', 'チーム'], ['sites', 'サイト']] : [['cloud', 'クラウド'], ['sites', '素材サイト']]).map(function (t) {
    return '<button role="tab" class="b s' + (tab === t[0] ? ' on' : '') + '" aria-selected="' + (tab === t[0]) + '" data-a="libTab" data-v="' + t[0] + '">' + t[1] + '</button>';
  }).join('') + '</div>';
  var head = '<div class="lbh">' + seg + '<div class="row" style="gap:6px"><input class="inp grow" type="search" placeholder="素材を検索" aria-label="素材を検索" data-in="libq" value="' + h(S.libq || '') + '" style="height:28px">' +
    '<button class="b s ico" aria-label="読み込み直す" title="読み込み直す" data-a="libReload">' + ic('reload', 14) + '</button></div></div>';
  if (tab === 'sites') return head + '<div class="scroll">' + sitesBody() + '</div>';
  var hv = have(), L = libSearch(list(tab), S.libq || ''), now = Date.now();
  L.sort(function (a, b) { return (b.at || 0) - (a.at || 0); });
  var g = {}, order = [];
  L.forEach(function (x) { var d = dayLabel(x.at, now); if (!g[d]) { g[d] = []; order.push(d); } g[d].push(x); });
  var body = L.length ? order.map(function (d) {
    return '<div class="lbd">' + h(d) + '</div>' + g[d].map(function (x) {
      var inP = hv[x.path], tags = (inP ? '<span class="chip c-mu">読み込み済み</span>' : now - (x.at || 0) < 86400000 ? '<span class="chip c-in">新しい</span>' : '') + (x.cred ? '' : '<span class="chip c-wn">素材の元なし</span>');
      return '<div class="lbr" data-lib="' + h(x.key) + '" title="' + h(x.path || x.name) + '"><span class="lbi k-' + (KI[x.kind] || 'file') + '">' + ic(KI[x.kind] || 'file', 16) + '</span>' +
        '<span class="lbn"><b>' + h(x.name) + '</b><span class="mu">' + h([x.src, x.where].filter(Boolean).join('・')) + '</span><span class="lbt">' + tags + '</span></span>' +
        (inP ? '' : '<button class="b s ico" aria-label="「' + h(x.name) + '」をメディアに読み込む" title="メディアに読み込む" data-a="libAdd" data-v="' + h(x.key) + '">' + ic('plus', 14) + '</button>') + '</div>';
    }).join('');
  }).join('') : '<div class="lbe mu">' + (LIB.busy && !LIB.at ? '読み込んでいます…' : (S.libq ? '該当する素材はありません' : tab === 'dl' ? 'ダウンロードした素材はありません' : tab === 'cloud' ? 'クラウドの素材はありません' : 'チームの素材はありません')) + '</div>';
  var foot = HOST ? '<div class="row lbf">' + btn('Media Browser を開く', 'mbSites') + '</div>' : webFoot();
  return head + '<div class="scroll">' + body + '</div>' + foot;
}
function webFoot() { return (S.libTab || 'cloud') === 'cloud' ? '<div class="row lbf">' + btn('OneDrive から選ぶ…', 'libWeb', 'od') + btn('Google ドライブから選ぶ…', 'libWeb', 'gd') + '</div>' : ''; }

var SITES = null;
function sitesBody() {
  if (!SITES) { SITES = []; import('./mediaLink').then(function (x) { return x.siteGroups(); }).then(function (g) { SITES = g; draw(); }, function () { SITES = []; }); return '<div class="lbe mu">読み込んでいます…</div>'; }
  if (!SITES.length) return '<div class="lbe mu">素材サイトがありません</div>';
  return SITES.map(function (x) {
    return (SITES.length > 1 ? '<div class="lbd">' + h(x.label) + '</div>' : '') + x.sites.map(function (s) {
      return '<div class="lbr"><span class="lbn"><b>' + h(s.name) + '</b><span class="mu">' + h(s.credit || s.url) + '</span></span>' +
        (HOST ? btn('開く', 'mbSites') : '<a class="b s" href="' + h(s.url) + '" target="_blank" rel="noopener">開く</a>') + '</div>';
    }).join('');
  }).join('');
}

function credOf(x) { return function (m) { if (x.cred) { m.cred = x.cred; m.src = x.cred.name; if (m.r === 'wn') m.r = 'free'; } }; }
/** メディアに読み込む（done：読み込んだ素材を受け取る） */
export function libImport(key, done) {
  var x = libItem(key);
  if (!x) return;
  if (x.web) { x.web(credOf(x), done); return; }
  var m0 = have()[x.path];
  if (m0) { if (done) done(m0); else toast('すでに読み込んである素材です'); return; }
  importPaths([x.path], credOf(x), function (added) { if (added && added[0] && done) done(added[0]); });
}
export function libReset() { SITES = null; LIB.at = 0; libLoad(true); }
export { ymd };
