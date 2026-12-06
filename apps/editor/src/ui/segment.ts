// @ts-nocheck
/* ================================================================
   人物の切り抜き（段階 3・デスクトップ版）：エフェクト「人物の切り抜き」（unit 'seg'）
   - 作る：src-tauri の seg.rs が、クリップの範囲の素材から人物のマスクを作り、プロジェクトの cache/mask/ に置く（c.sg）
   - 掛け方 sgM：cut 背景を消す・blur 背景をぼかす・mono 背景を白黒・dark 背景を暗く。sgA 強さ、sgI 人物の側に掛ける
   - プレビュー：マスクのファイルを少しずつ（16 フレームずつ）読んで覚えておく。書き出しは export.rs の units_chain（"seg"）
   ================================================================ */
import { mediaAt } from '../core/speed';
import { C, M, P, cEnd, uid } from './project';
import { HOST } from './desktop';
import { aiHost, webMaskBytes, webJson } from './webAi';
import { E, clearFxCache, idleRedraw } from './engine';
import { changed, mark } from './store';
import { toast } from './menus';
import { draw } from './render';
import { aiHas } from './aiParts';
import { fpsNum } from './exporter';
import { ps } from './projectSettings';

export var SEG = { job: null };
export var SEG_MODES = [['blur', '背景をぼかす'], ['mono', '背景をモノクロ'], ['dark', '背景を暗く'], ['cut', '背景を透過']];

export function segReady() { var a = aiHost(); return !!(a && a.seg); }
/** 素材を読めるか（デスクトップ版はファイル、ブラウザ版は読み込んだもの） */
export function aiSrcOk(m) { return !!m && (HOST ? !!m.path : !!m.url); }
/* ブラウザ版で、素材を読むのに要るもの */
function webSrc(m) { return HOST ? {} : { url: m.url, mid: m.id, size: m.size || 0, k: m.k }; }

/** マスクを作る（クリップの範囲の素材） */
export function segStart(c) {
  if (!segReady()) return;
  if (SEG.job) return toast('人物を探しています');
  if (!aiHas('hseg')) return toast('PP-HumanSeg が未インストールです');
  var m = M(c.m); if (!aiSrcOk(m)) return toast('素材のファイルがありません');
  var id = uid('seg'), name = String(c.id).replace(/[^A-Za-z0-9_-]/g, '') + '_' + id.replace(/[^A-Za-z0-9]/g, '').slice(-8) + '.gray';
  SEG.job = { id: id, cid: c.id, p: 0 };
  /* 画像は 1 枚だけ */
  var pic = m.k === '画像';
  aiHost().seg.start(Object.assign({ id: id, path: m.path || '', from: pic ? 0 : Math.max(0, mediaAt(c, c.in)), to: pic ? 1 : mediaAt(c, c.out), fps: fpsNum(ps().fps), name: name }, webSrc(m)))
    .then(function () { draw(); }).catch(function (e) { SEG.job = null; toast(String(e)); draw(); });
}
export function segCancel() { if (SEG.job && segReady()) aiHost().seg.cancel(SEG.job.id); }

function onJob(e) {
  var j = SEG.job; if (!j || e.id !== j.id) return;
  if (e.state === 'progress') { if (e.data && e.data.resume) toast('途中から再開します'); j.p = e.p; var b = document.querySelector('[data-segbar]'); if (b) b.style.width = Math.round(e.p * 100) + '%'; return; }
  SEG.job = null;
  if (e.state === 'error') { toast(String(e.data && e.data.message || '人物を探せませんでした')); draw(); return; }
  var c = C(j.cid); if (!c) { draw(); return; }
  var cached = e.data.cached; mark(); c.sg = e.data; delete c.sg.cached; if (!c.sgM) c.sgM = 'blur';
  clearFxCache(); toast(cached ? '前回作成したマスクを適用しました' : '人物のマスクを作りました'); changed();
}

/* ---------- プレビュー：マスクを読む ---------- */
var CH = 16, CACHE = new Map(), WAIT = {}, CVS = new Map();
function fileUrl(f) {
  if (!HOST) return null;
  var cur = HOST && HOST.project && HOST.project.current; if (!cur || !cur.dir) return null;
  var d = cur.dir, sep = d.indexOf('\\') >= 0 ? '\\' : '/';
  return HOST.media.url(d.replace(/[\\/]+$/, '') + sep + 'cache' + sep + 'mask' + sep + f);
}
function chunk(sg, k) {
  var key = sg.f + '#' + k, hit = PIN.get(key);
  if (hit) return hit;
  hit = CACHE.get(key);
  if (hit) { CACHE.delete(key); CACHE.set(key, hit); return hit; }
  if (WAIT[key]) return null;
  var url = fileUrl(sg.f); if (!url && HOST) return null;
  var fs = sg.w * sg.h, a = k * CH * fs, n = Math.min(CH, sg.n - k * CH); if (n <= 0) return null;
  WAIT[key] = 1;
  (HOST ? fetch(url, { headers: { Range: 'bytes=' + a + '-' + (a + n * fs - 1) } }).then(function (r) { if (!r.ok) throw new Error(String(r.status)); return r.arrayBuffer().then(function (b) { return { b: b, full: r.status === 200 }; }); })
    : webMaskBytes(sg.f, a, a + n * fs).then(function (u) { return { b: u, full: false }; }))
    .then(function (o) { var u = new Uint8Array(o.b); if (o.full) u = u.subarray(a, a + n * fs);
      CACHE.set(key, u); while (CACHE.size > 40) CACHE.delete(CACHE.keys().next().value);
      delete WAIT[key]; clearFxCache(); idleRedraw(); })
    .catch(function () { setTimeout(function () { delete WAIT[key]; }, 3000); });
  return null;
}
/* ブラウザ版の書き出し（再生しながら録る）で、マスクが読めていないフレームが出ないよう、先に全部読んでおく */
var PIN = new Map();
/** from〜to 秒のクリップのマスクを読む。読むものがなければ null */
export function maskPreload(from, to) {
  PIN.clear(); if (HOST) return null;
  var L = [];
  P.clips.forEach(function (c) {
    if (c.start >= to || cEnd(c) <= from) return;
    [c.sg, c.fc].forEach(function (sg) {
      if (!sg || !sg.f || !sg.n || !sg.w) return;
      var fs = sg.w * sg.h;
      for (var k = 0; k * CH < sg.n; k++) (function (k) {
        var n = Math.min(CH, sg.n - k * CH);
        L.push(webMaskBytes(sg.f, k * CH * fs, (k * CH + n) * fs).then(function (u) { PIN.set(sg.f + '#' + k, u); }).catch(function () {}));
      })(k);
    });
  });
  return L.length ? Promise.all(L) : null;
}
export function maskUnpin() { PIN.clear(); }
/** クリップのその時刻のマスク（白で、透明度が人物らしさ）。まだ読めていなければ null */
export function segMask(sg, lt, inv) {
  if (!sg || !sg.f || !sg.n || !sg.w) return null;
  var i = Math.max(0, Math.min(sg.n - 1, Math.round((lt - (+sg.t0 || 0)) * (+sg.fps || 30)))), k = Math.floor(i / CH);
  var ck = sg.f + '|' + i + '|' + (inv ? 1 : 0), cv = CVS.get(ck); if (cv) return cv;
  var u = chunk(sg, k);
  /* 再生中は、次の分も読んでおく */
  if (E.playing && (i % CH) > CH / 2) chunk(sg, k + 1);
  if (!u) return null;
  var fs = sg.w * sg.h, off = (i - k * CH) * fs;
  cv = document.createElement('canvas'); cv.width = sg.w; cv.height = sg.h;
  var x = cv.getContext('2d'), im = x.createImageData(sg.w, sg.h), d = im.data;
  for (var p = 0; p < fs; p++) { var v = u[off + p]; d[p * 4] = d[p * 4 + 1] = d[p * 4 + 2] = 255; d[p * 4 + 3] = inv ? 255 - v : v; }
  x.putImageData(im, 0, 0);
  CVS.set(ck, cv); while (CVS.size > 24) CVS.delete(CVS.keys().next().value);
  return cv;
}

/* ---------- 顔を隠す（段階 4）：unit 'face' ----------
   - 探す：src-tauri の face.rs が、顔の番号と四角（c.fc.j の JSON）と、顔のマスク（c.fc.f）を作る
   - 対象 fcT：all 全員・sel 選んだ顔（fcSel の番号）。選んだ顔だけのときは、マスクを作り直す（face_mask）
   - 隠し方 fcM：mosaic・blur・fill（fcC の色）。fcA 強さ */
export var FACE = { job: null };
export var FACE_MODES = [['mosaic', 'モザイク'], ['blur', 'ぼかし'], ['fill', '塗りつぶし']];
export function faceReady() { var a = aiHost(); return !!(a && a.face); }
export function faceStart(c) {
  if (!faceReady()) return;
  if (FACE.job) return toast('顔を探しています');
  if (!aiHas('yunet')) return toast('YuNet が未インストールです');
  var m = M(c.m); if (!aiSrcOk(m)) return toast('素材のファイルがありません');
  var id = uid('face'), name = String(c.id).replace(/[^A-Za-z0-9_-]/g, '') + '_f' + id.replace(/[^A-Za-z0-9]/g, '').slice(-8), pic = m.k === '画像';
  var e = E.els[c.id], r = String(m.res || '').split(/[×x]/), ar = e && e.videoWidth ? e.videoWidth / e.videoHeight : (+r[0] && +r[1] ? +r[0] / +r[1] : 16 / 9);
  FACE.job = { id: id, cid: c.id, p: 0 };
  aiHost().face.start(Object.assign({ id: id, path: m.path || '', from: pic ? 0 : Math.max(0, mediaAt(c, c.in)), to: pic ? 1 : mediaAt(c, c.out), fps: fpsNum(ps().fps), ar: ar, name: name }, webSrc(m)))
    .then(function () { draw(); }).catch(function (e2) { FACE.job = null; toast(String(e2)); draw(); });
}
export function faceCancel() { if (FACE.job && faceReady()) aiHost().face.cancel(FACE.job.id); }
function onFace(e) {
  var j = FACE.job; if (!j || e.id !== j.id) return;
  if (e.state === 'progress') { if (e.data && e.data.resume) toast('途中から再開します'); j.p = e.p; var b = document.querySelector('[data-facebar]'); if (b) b.style.width = Math.round(e.p * 100) + '%'; return; }
  FACE.job = null;
  if (e.state === 'error') { toast(String(e.data && e.data.message || '顔を探せませんでした')); draw(); return; }
  var c = C(j.cid); if (!c) { draw(); return; }
  var cached = e.data.cached; mark(); c.fc = Object.assign({}, e.data, { all: e.data.f }); delete c.fc.cached; if (!c.fcM) c.fcM = 'mosaic';
  var n = (e.data.faces || []).length;
  /* 選んだ顔だけのときは、前に選んだ番号のうち、今回も見つかったものだけ残す */
  if (c.fcT === 'sel') { c.fcSel = (c.fcSel || []).filter(function (x) { return (e.data.faces || []).some(function (q) { return q.id === x; }); }); }
  clearFxCache(); toast((cached ? '前回の検出結果を使用しました：' : '') + (n ? n + ' 人の顔を見つけました' : '顔が見つかりませんでした')); changed();
  if (c.fcT === 'sel') faceRemask(c);
}
/** 対象（全員・選んだ顔）に合わせて、使うマスクを決める（選んだ顔だけなら作り直す） */
var REMASK = 0;
export function faceRemask(c) {
  if (!c.fc || !c.fc.j || !faceReady()) return;
  if (c.fcT !== 'sel') { if (c.fc.f !== c.fc.all) { c.fc.f = c.fc.all; clearFxCache(); changed(); } return; }
  var ids = (c.fcSel || []).slice().sort(function (a, b) { return a - b; }), base = c.fc.j.replace(/\.json$/, ''), name = base + '_s' + (ids.length ? ids.join('-') : 'none');
  if (name.length > 90) name = base + '_s' + ids.length + 'x' + ids.reduce(function (a, b) { return (a * 31 + b) % 1000003; }, 7);
  var my = ++REMASK, cid = c.id;
  aiHost().face.mask({ j: c.fc.j, name: name, ids: ids }).then(function (f) { if (my !== REMASK) return; var cc = C(cid); if (!cc || !cc.fc) return; cc.fc.f = f; clearFxCache(); changed(); })
    .catch(function (e) { toast(String(e)); });
}
/** 顔の番号を選ぶ・外す */
export function facePick(c, id) {
  if (!c || !c.fc) return; mark(); var L = (c.fcSel || []).slice(), i = L.indexOf(id);
  if (i >= 0) L.splice(i, 1); else L.push(id); c.fcSel = L; c.fcT = 'sel'; changed(); faceRemask(c);
}
/* 顔の番号と四角（JSON）：プレビューに枠を出すため読む */
var FJ = {};
/** 顔の JSON を読む（スタンプに使う） */
export function faceDoc(c) {
  var fc = c && c.fc; if (!fc || !fc.j) return Promise.reject(new Error('先に顔を検出してください'));
  var d = FJ[fc.j]; if (d && d !== 'wait') return Promise.resolve(d);
  var url = fileUrl(fc.j); if (!url && HOST) return Promise.reject(new Error('顔のデータを読めません'));
  return (HOST ? fetch(url).then(function (r) { return r.json(); }) : webJson(fc.j)).then(function (o) { FJ[fc.j] = o; return o; });
}
export function faceBoxes(c, lt) {
  var fc = c && c.fc; if (!fc || !fc.j) return null;
  var d = FJ[fc.j];
  if (!d) { FJ[fc.j] = 'wait'; var url = fileUrl(fc.j); if (url || !HOST) (HOST ? fetch(url).then(function (r) { return r.json(); }) : webJson(fc.j)).then(function (o) { FJ[fc.j] = o; idleRedraw(); }).catch(function () { delete FJ[fc.j]; }); return null; }
  if (d === 'wait' || !d.frames) return null;
  var i = Math.max(0, Math.min(d.frames.length - 1, Math.round((lt - (+d.t0 || 0)) * (+d.fps || 30))));
  return d.frames[i] || [];
}

export function init() {
  if (segReady()) aiHost().seg.onJob(onJob);
  if (faceReady()) aiHost().face.onJob(onFace);
}
