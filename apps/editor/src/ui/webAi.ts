// @ts-nocheck
/* ================================================================
   ブラウザ版の AI 機能（段階 7）：人物の切り抜き・顔を隠す
   - デスクトップ版の HOST.ai / HOST.seg / HOST.face と同じ形で、ブラウザの中で動かす（aiHost() で選ぶ）
   - 部品（ONNX Runtime Web の wasm・モデル）は、環境設定でインストールすると IndexedDB に置く（SHA-256 を確かめる）。
     取ってくる先は、このページの隣の ai/（Artifact で一緒に置いたもの）→ 元の配布先の順
   - 計算は Web Worker（ONNX Runtime Web・CPU 1 本）。フレームは素材の <video> を 1 枚ずつシークして canvas で読む
   - 結果（マスク・顔の JSON）と、同じ素材・範囲・設定の結果の覚え（cache）、中止したところ（resume）も IndexedDB に置く
   ================================================================ */
import { HOST } from './desktop';
import { IDB } from './store';
import * as V from '../core/vision';

var ORT_VER = '1.22.0', CDN = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@' + ORT_VER + '/dist/';
var ZOO = 'https://media.githubusercontent.com/media/opencv/opencv_zoo/main/models/';
var CAT = [
  { id: 'ort', name: 'ONNX Runtime', desc: '対応：CPU', needs: [], file: 'ort-wasm-simd-threaded.wasm', url: CDN + 'ort-wasm-simd-threaded.wasm', sha: '71aef04959c5c1b6de461b6538e2058e306610034a85aad2742d0c7fd4533fe4', size: 11210254 },
  { id: 'hseg', name: 'PP-HumanSeg（OpenCV）', desc: '対応：CPU　負荷：軽い', needs: ['ort'], file: 'hseg.onnx.wasm', url: ZOO + 'human_segmentation_pphumanseg/human_segmentation_pphumanseg_2023mar.onnx', sha: '552d8a984054e59b5d773d24b9b12022b22046ceb2bbc4c9aaeaceb36a9ddf24', size: 6163938 },
  { id: 'yunet', name: 'YuNet（OpenCV）', desc: '対応：CPU　負荷：軽い', needs: ['ort'], file: 'yunet.onnx.wasm', url: ZOO + 'face_detection_yunet/face_detection_yunet_2023mar.onnx', sha: '8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4', size: 232589 }
];
function cat(id) { return CAT.filter(function (x) { return x.id === id; })[0]; }
/** このページの隣の ai/（Artifact の公開ファイル） */
function near() { try { return new URL('ai/', location.href).href; } catch (e) { return null; } }

/* ---------- IndexedDB（store.ts の IDB の 'ai'） ---------- */
/* IDB.get は、ないときに true を返す */
function get(k) { return IDB.get('ai', k).then(function (o) { return o === true ? null : o; }); }
function put(k, v) { return IDB.put('ai', k, v); }
function del(k) { return IDB.del('ai', k); }
var INST = null;
function installed() { if (INST) return Promise.resolve(INST); if (!IDB.db) return Promise.resolve({}); return get('installed').then(function (o) { INST = o || {}; return INST; }); }

/* ---------- 知らせ ---------- */
function bus() { var L = []; return { on: function (f) { L.push(f); return Promise.resolve(function () { var i = L.indexOf(f); if (i >= 0) L.splice(i, 1); }); }, emit: function (e) { L.slice().forEach(function (f) { try { f(e); } catch (x) { } }); } }; }
var BUS = { ai: bus(), seg: bus(), face: bus() };
function throttle(fn) { var last = 0; return function (id, p, data) { var n = performance.now(); if (data || n - last > 200) { last = n; fn(id, p, data); } }; }

/* ---------- 部品のインストール ---------- */
var DL = {};
function hex(buf) { return Array.prototype.map.call(new Uint8Array(buf), function (b) { return ('0' + b.toString(16)).slice(-2); }).join(''); }
function fetchOne(url, size, sig, prog) {
  return fetch(url, { signal: sig }).then(function (r) {
    if (!r.ok) throw new Error('HTTP ' + r.status);
    if (/text\/html/i.test(r.headers.get('content-type') || '')) throw new Error('not found');
    if (!r.body || !r.body.getReader) return r.arrayBuffer();
    var rd = r.body.getReader(), parts = [], got = 0;
    function pump() { return rd.read().then(function (o) { if (o.done) return; parts.push(o.value); got += o.value.length; prog(Math.min(0.99, got / size)); return pump(); }); }
    return pump().then(function () { var u = new Uint8Array(got), k = 0; parts.forEach(function (p) { u.set(p, k); k += p.length; }); return u.buffer; });
  });
}
function install(id) {
  var c = cat(id); if (!c) return Promise.reject(new Error('部品が見つかりません'));
  var ac = new AbortController(); DL[id] = ac;
  var srcs = [near() && near() + c.file, c.url].filter(Boolean), prog = throttle(function (i, p) { BUS.ai.emit({ id: i, state: 'progress', p: p, data: null }); });
  var tryAt = function (i) {
    if (i >= srcs.length) return Promise.reject(new Error('ダウンロードできませんでした'));
    return fetchOne(srcs[i], c.size, ac.signal, function (p) { prog(id, p); })
      .then(function (b) { return crypto.subtle.digest('SHA-256', b).then(function (d) { if (hex(d) !== c.sha) throw new Error('ファイルが正しくありません'); return b; }); })
      .catch(function (e) { if (ac.signal.aborted) throw new Error('中止しました'); return tryAt(i + 1); });
  };
  /* すぐに戻し、結果は onJob で（デスクトップ版と同じ） */
  tryAt(0).then(function (b) { return put('part:' + id, b).then(function (ok) { if (!ok) throw new Error('保存できませんでした（ブラウザの空き容量を確認してください）'); return installed(); }); })
    .then(function (L) { L[id] = c.sha; return put('installed', L); })
    .then(function () { delete DL[id]; BUS.ai.emit({ id: id, state: 'done', p: 1, data: null }); })
    .catch(function (e) { delete DL[id]; BUS.ai.emit({ id: id, state: 'error', p: 0, data: { message: String(e && e.message || e) } }); });
  return Promise.resolve();
}
function remove(id) {
  return installed().then(function (L) { delete L[id]; return put('installed', L); }).then(function () { return del('part:' + id); })
    .then(function () { if (W && (id === 'ort' || W.models[id])) { W.w.terminate(); W = null; } });
}

/* ---------- 計算（Web Worker） ---------- */
var WSRC = "var ort,S={};self.onmessage=async function(e){var d=e.data;try{" +
  "if(d.t==='init'){if(!ort){var err;for(var b of d.bases){try{ort=await import(b+'ort.wasm.min.mjs');ort.env.wasm.wasmPaths=b;break;}catch(x){err=x;ort=null;}}" +
  "if(!ort)throw new Error('ONNX Runtime を読み込めませんでした：'+(err&&err.message||''));ort.env.wasm.numThreads=1;ort.env.wasm.wasmBinary=d.wasm;}" +
  "S[d.model]=await ort.InferenceSession.create(new Uint8Array(d.bytes));postMessage({n:d.n,ok:1});}" +
  "else if(d.t==='run'){var s=S[d.model],f={};f[s.inputNames[0]]=new ort.Tensor('float32',d.x,d.dims);var r=await s.run(f),o={},tr=[];" +
  "for(var k of s.outputNames){o[k]=r[k].data;tr.push(r[k].data.buffer);}postMessage({n:d.n,ok:1,out:o},tr);}" +
  "}catch(x){postMessage({n:d.n,err:String(x&&x.message||x)});}};";
var W = null;
function worker() {
  if (W) return W;
  var w = new Worker(URL.createObjectURL(new Blob([WSRC], { type: 'text/javascript' })), { type: 'module' }), wait = {}, n = 0;
  w.onmessage = function (e) { var d = e.data, p = wait[d.n]; if (!p) return; delete wait[d.n]; if (d.err) p[1](new Error(d.err)); else p[0](d); };
  w.onerror = function (e) { Object.keys(wait).forEach(function (k) { wait[k][1](new Error(e.message || '計算を始められませんでした')); }); wait = {}; };
  W = { w: w, models: {}, call: function (msg, tr) { return new Promise(function (res, rej) { msg.n = ++n; wait[msg.n] = [res, rej]; w.postMessage(msg, tr || []); }); } };
  return W;
}
/** モデルを読む（まだなら） */
function session(model) {
  var w = worker();
  if (w.models[model]) return w.models[model];
  var p = Promise.all([get('part:ort'), get('part:' + model)]).then(function (b) {
    if (!b[0]) throw new Error('ONNX Runtime が未インストールです');
    if (!b[1]) throw new Error(cat(model).name + ' が未インストールです');
    var bases = [near(), CDN].filter(Boolean);
    return w.call({ t: 'init', model: model, bases: bases, wasm: b[0].slice(0), bytes: b[1] });
  });
  p.catch(function () { if (W) delete W.models[model]; });
  w.models[model] = p;
  return p;
}
function run(model, x, dims) { return session(model).then(function () { return W.call({ t: 'run', model: model, x: x, dims: dims }, [x.buffer]); }).then(function (d) { return d.out; }); }

/* ---------- フレームを読む ---------- */
function frames(req) {
  if (req.k === '画像') {
    return new Promise(function (res, rej) { var im = new Image(); im.onload = function () { res({ el: im, w: im.naturalWidth, h: im.naturalHeight, at: function () { return Promise.resolve(true); }, close: function () { } }); }; im.onerror = function () { rej(new Error('素材を読めませんでした')); }; im.src = req.url; });
  }
  return new Promise(function (res, rej) {
    var v = document.createElement('video'); v.muted = true; v.preload = 'auto'; v.playsInline = true;
    v.onloadeddata = function () {
      v.onloadeddata = null;
      res({ el: v, w: v.videoWidth, h: v.videoHeight,
        at: function (t) {
          if (t > v.duration + 0.01) return Promise.resolve(false);
          return new Promise(function (ok) {
            var done = false, fin = function (r) { if (done) return; done = true; v.removeEventListener('seeked', on); clearTimeout(to); ok(r); }, on = function () { fin(true); }, to = setTimeout(function () { fin(v.readyState >= 2); }, 8000);
            v.addEventListener('seeked', on); v.currentTime = Math.min(t, Math.max(0, v.duration - 0.001));
          });
        },
        close: function () { v.removeAttribute('src'); try { v.load(); } catch (e) { } } });
    };
    v.onerror = function () { rej(new Error('素材を読めませんでした')); };
    v.src = req.url;
  });
}
function pixels(src, w, h) {
  var cv = pixels.cv || (pixels.cv = document.createElement('canvas')); cv.width = w; cv.height = h;
  var x = cv.getContext('2d', { willReadFrequently: true }); x.imageSmoothingQuality = 'high'; x.clearRect(0, 0, w, h); x.drawImage(src, 0, 0, w, h);
  return x.getImageData(0, 0, w, h).data;
}

/* ---------- 覚え・続き ---------- */
function fnv(s) { var h1 = 0x811c9dc5, h2 = 0x050c5d1f; for (var i = 0; i < s.length; i++) { var c = s.charCodeAt(i); h1 = Math.imul(h1 ^ c, 16777619) >>> 0; h2 = Math.imul(h2 ^ c, 2246822519) >>> 0; } return ('0000000' + h1.toString(16)).slice(-8) + ('0000000' + h2.toString(16)).slice(-8); }
function keyOf(kind, req, model, extra) { return fnv(['web1', kind, req.mid || '', req.size || 0, (+req.from).toFixed(3), (+req.to).toFixed(3), model, cat(model).sha, extra].join('|')); }
function record(model, settings) { return { model: cat(model).name, id: model, settings: settings, at: Math.floor(Date.now() / 1000) }; }
var JOBS = {};
function cancel(id) { if (JOBS[id]) JOBS[id].stop = true; return Promise.resolve(); }

/* ---------- 人物の切り抜き ---------- */
var MAX_SECONDS = 1200, MAX_FPS = 30;
function segStart(req) {
  var fps = Math.min(MAX_FPS, Math.max(1, +req.fps || 30)), a = Math.max(0, +req.from), dur = Math.min(MAX_SECONDS, Math.max(0, +req.to - a));
  if (dur < 1 / fps) return Promise.reject(new Error('切り抜く長さがありません'));
  var key = keyOf('seg', { mid: req.mid, size: req.size, from: a, to: a + dur }, 'hseg', 'fps=' + fps.toFixed(3)), name = key + '.gray', job = JOBS[req.id] = {};
  var emit = function (st, p, data) { BUS.seg.emit({ id: req.id, state: st, p: p, data: data }); }, prog = throttle(function (i, p, d) { emit('progress', p, d || null); });
  Promise.all([get('cache:' + key), get('mask:' + name)]).then(function (c) {
    if (c[0] && c[1]) { emit('done', 1, Object.assign({}, c[0], { cached: true })); return; }
    var total = Math.max(1, Math.ceil(dur * fps)), fs = V.SEG_SIZE * V.SEG_SIZE;
    return Promise.all([session('hseg'), get('resume:' + key), frames(req)]).then(function (r) {
      var part = r[1], src = r[2], out = [], prev = null, i = 0;
      if (part && part.n > 0 && part.n < total && part.b) { out.push(new Uint8Array(part.b)); i = part.n; prev = new Uint8Array(part.b, (part.n - 1) * fs, fs); emit('progress', i / total, { resume: true }); }
      var save = function () { var u = new Uint8Array(i * fs), k = 0; out.forEach(function (q) { u.set(q, k); k += q.length; }); return put('resume:' + key, { n: i, b: u.buffer }); };
      var step = function () {
        if (job.stop) return save().then(function () { throw new Error('中止しました'); });
        if (i >= total) return null;
        return src.at(a + i / fps).then(function (ok) {
          if (!ok) { total = i; return null; }
          return run('hseg', V.segPrep(pixels(src.el, V.SEG_SIZE, V.SEG_SIZE), 4), [1, 3, V.SEG_SIZE, V.SEG_SIZE]).then(function (o) {
            var m = V.segMaskOf(o[Object.keys(o)[0]], prev, 0.7); out.push(m); prev = m; i++; prog(req.id, Math.min(0.99, i / total)); return step();
          });
        });
      };
      return step().then(function () {
        src.close();
        if (!i) throw new Error('素材を読めませんでした');
        var v = { f: name, w: V.SEG_SIZE, h: V.SEG_SIZE, fps: fps, t0: a, n: i, ai: record('hseg', { fps: fps }) };
        return put('mask:' + name, new Blob(out)).then(function () { MB.delete(name); return put('cache:' + key, v); }).then(function () { return del('resume:' + key); }).then(function () { emit('done', 1, v); });
      }, function (e) { src.close(); throw e; });
    });
  }).catch(function (e) { emit('error', 0, { message: String(e && e.message || e) }); }).then(function () { delete JOBS[req.id]; });
  return Promise.resolve();
}

/* ---------- 顔を隠す ---------- */
function faceStart(req) {
  var fps = Math.min(MAX_FPS, Math.max(1, +req.fps || 30)), a = Math.max(0, +req.from), dur = Math.min(MAX_SECONDS, Math.max(0, +req.to - a)), ar = +req.ar || 16 / 9;
  if (dur < 1 / fps) return Promise.reject(new Error('探す長さがありません'));
  var key = keyOf('face', { mid: req.mid, size: req.size, from: a, to: a + dur }, 'yunet', 'fps=' + fps.toFixed(3) + '|ar=' + ar.toFixed(4)), job = JOBS[req.id] = {};
  var emit = function (st, p, data) { BUS.face.emit({ id: req.id, state: st, p: p, data: data }); }, prog = throttle(function (i, p, d) { emit('progress', p, d || null); });
  Promise.all([get('cache:' + key), get('mask:' + key + '.gray')]).then(function (c) {
    if (c[0] && c[1]) { emit('done', 1, Object.assign({}, c[0], { f: key + '.gray', cached: true })); return; }
    var total = Math.max(1, Math.ceil(dur * fps)), wh = V.faceFit(ar), fw = wh[0], fh = wh[1];
    return Promise.all([session('yunet'), get('resume:' + key), frames(req)]).then(function (r) {
      var part = r[1], src = r[2], list = [], tr = new V.Tracker(Math.round(fps));
      if (part && part.frames && part.frames.length && part.frames.length < total) { list = part.frames; tr = V.Tracker.from(part.tracker); emit('progress', list.length / total, { resume: true }); }
      var saved = performance.now(), save = function () { return put('resume:' + key, { frames: list, tracker: { next: tr.next, live: tr.live, keep: tr.keep } }); };
      var step = function () {
        if (job.stop) return save().then(function () { throw new Error('中止しました'); });
        if (list.length >= total) return null;
        if (performance.now() - saved > 20000) { saved = performance.now(); save(); }
        return src.at(a + list.length / fps).then(function (ok) {
          if (!ok) { total = list.length; return null; }
          return run('yunet', V.facePrep(pixels(src.el, fw, fh), fw, fh, 4, true), [1, 3, V.FACE_SIZE, V.FACE_SIZE]).then(function (o) {
            var L = [8, 16, 32].map(function (s) { return [o['cls_' + s], o['obj_' + s], o['bbox_' + s], o['kps_' + s]]; });
            list.push(tr.step(V.faceDecode(L, fw, fh, 0.6))); prog(req.id, Math.min(0.99, list.length / total)); return step();
          });
        });
      };
      return step().then(function () {
        src.close();
        if (!list.length) throw new Error('素材を読めませんでした');
        var mw = V.faceMaskSize(ar), d = V.faceDocOf(list, fps, a), j = key + '.json', f = key + '.gray';
        var doc = { fps: fps, t0: a, n: list.length, mw: mw[0], mh: mw[1], frames: d.list };
        var v = { f: f, j: j, w: mw[0], h: mw[1], fps: fps, t0: a, n: list.length, faces: d.faces, ai: record('yunet', { fps: fps }) };
        return put('json:' + j, doc).then(function () { return writeMask(f, list.map(function (fr) { return fr.map(function (q) { return q[1]; }); }), mw[0], mw[1]); })
          .then(function () { return put('cache:' + key, v); }).then(function () { return del('resume:' + key); }).then(function () { emit('done', 1, v); });
      }, function (e) { src.close(); throw e; });
    });
  }).catch(function (e) { emit('error', 0, { message: String(e && e.message || e) }); }).then(function () { delete JOBS[req.id]; });
  return Promise.resolve();
}
function writeMask(name, frames, mw, mh) { MB.delete(name); return put('mask:' + name, new Blob(frames.map(function (fs) { return V.faceMask(fs, mw, mh); }))); }
/** 選んだ顔だけのマスクを作り直す */
function faceMask(req) {
  return get('json:' + req.j).then(function (doc) {
    if (!doc || !doc.frames || !doc.frames.length) throw new Error('顔の結果がありません');
    var ids = req.ids, f = req.name + '.gray';
    var L = doc.frames.map(function (fr) { return fr.filter(function (q) { return !ids || ids.indexOf(q[0]) >= 0; }).map(function (q) { return { x: q[1], y: q[2], w: q[3], h: q[4] }; }); });
    return writeMask(f, L, doc.mw || 256, doc.mh || 144).then(function () { return f; });
  });
}

/* ---------- 読む（プレビュー） ---------- */
var MB = new Map();
/** マスクのファイルの a〜b バイト */
export function webMaskBytes(name, a, b) {
  var p = MB.get(name);
  if (!p) { p = get('mask:' + name).then(function (bl) { if (!bl) { MB.delete(name); throw new Error('no mask'); } return bl; }); MB.set(name, p); }
  return p.then(function (bl) { return bl.slice(a, b).arrayBuffer(); }).then(function (x) { return new Uint8Array(x); });
}
/** 顔の JSON */
export function webJson(name) { return get('json:' + name).then(function (o) { if (!o) throw new Error('no json'); return o; }); }

function ok() { try { return typeof WebAssembly === 'object' && typeof Worker === 'function' && !!(window.crypto && crypto.subtle); } catch (e) { return false; } }
export var WEBAI = HOST || !ok() ? null : {
  web: true,
  ai: {
    list: function () { return installed().then(function (L) { return CAT.map(function (c) { return { id: c.id, name: c.name, desc: c.desc, size: c.size, installed: L[c.id] === c.sha, available: true, needs: c.needs.slice() }; }); }); },
    install: install,
    cancel: function (id) { if (DL[id]) DL[id].abort(); return Promise.resolve(); },
    remove: remove,
    onJob: BUS.ai.on
  },
  seg: { start: segStart, cancel: cancel, onJob: BUS.seg.on },
  face: { start: faceStart, mask: faceMask, cancel: cancel, onJob: BUS.face.on }
};
/** AI 機能を動かすもの：デスクトップ版は HOST、ブラウザ版はこのファイル（使えないブラウザでは null） */
export function aiHost() { return HOST || WEBAI; }
