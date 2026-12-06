// @ts-nocheck
/* ================================================================
   トラッキング（M6・デスクトップ版のみ）：エフェクトページで、映像のクリップの中の四角を追う。
   1. 「範囲を囲む」を押して、プレビューで追うものを四角で囲む
   2. 「前方へ」「後方へ」で追う（Rust の src-tauri/src/track.rs と matsuko-core の track.rs）
   3. 結果（c.track = {box: [幅, 高さ]（絵に対する割合）, pts: [[素材の秒, 中心の横, 縦]...], lost}）を、
      ほかのクリップに追従させる（位置のキーフレームにする）か、モザイク・ぼかしで隠す（範囲のある調整レイヤーを作る）
   位置の計算は、追うクリップの位置・拡大率・回転・リサイズを考える（そのクリップを動かしていてもずれない）
   ================================================================ */
import { clipAt, mediaAt, timeOfMedia } from '../core/speed';
import { C, M, P, T, cEnd, uid } from './project';
import { S } from './state';
import { changed, mark } from './store';
import { HOST } from './desktop';
import { AFTER, E, contentBox, imgFor, redrawProg, setProg } from './engine';
import { toast } from './menus';
import { draw } from './render';
import { tc } from './util';
import { ps, seqWH } from './projectSettings';
import { fpsNum } from './exporter';
import { interp, srcTime, valueAt } from '../core/keyframes';
import { freeTrack } from './editOps';
import { aiHas } from './aiParts';
import { faceBoxes, faceDoc, facePick } from './segment';
import { rsScale } from './deco';

/** 動いている追跡：{id, cid, p, back} */
export var TRK = { job: null };

/** 素材の絵の大きさ（読み込んだ映像の要素、なければ素材の解像度の文字） */
export function srcDims(c) {
  var e = E.els[c.id];
  if (e && e.videoWidth) return [e.videoWidth, e.videoHeight];
  var m = M(c.m), r = m && String(m.res || '').split(/[×x]/);
  return r && +r[0] && +r[1] ? [+r[0], +r[1]] : [1920, 1080];
}
/** クリップの絵の中の位置（割合 u, v）→ 画面（W×H）の位置。時刻 t のモーションで */
/* クリップの絵の大きさ（画面の px。拡大率・リサイズ込み）と回転（ラジアン）。engine.ts の drawClip と同じ順（拡大・リサイズのあとに回転） */
function geo(c, t, W, H, min) {
  var d = srcDims(c), s0 = Math.min(W / d[0], H / d[1]), sc = Math.max(min, valueAt(c, 'scale', t)) / 100, rs = rsScale(c);
  return { dw: d[0] * s0 * sc * rs[0], dh: d[1] * s0 * sc * rs[1], cx: W / 2 + valueAt(c, 'x', t) / 100 * W, cy: H / 2 + valueAt(c, 'y', t) / 100 * H, r: valueAt(c, 'rot', t) * Math.PI / 180 };
}
export function toCanvas(c, t, u, v, W, H) {
  var g = geo(c, t, W, H, 0), x = (u - 0.5) * g.dw, y = (v - 0.5) * g.dh, ca = Math.cos(g.r), sa = Math.sin(g.r);
  return [g.cx + x * ca - y * sa, g.cy + x * sa + y * ca, g.dw, g.dh];
}
export function fromCanvas(c, t, x, y, W, H) {
  var g = geo(c, t, W, H, 0.001), dx = x - g.cx, dy = y - g.cy, ca = Math.cos(g.r), sa = Math.sin(g.r);
  return [(dx * ca + dy * sa) / Math.max(1e-6, g.dw) + 0.5, (-dx * sa + dy * ca) / Math.max(1e-6, g.dh) + 0.5];
}
/** クリップ自身の回転（度） */
function clipRot(c, t) { return valueAt(c, 'rot', t); }
/** 素材の秒 s のときの追跡：[中心の横, 縦（割合）, 倍率, 回転（度）]（範囲の外なら null）。点は [秒, 横, 縦, 倍率, 回転]（古い結果は倍率・回転なし） */
function pv(q) { return [q[1], q[2], q[3] != null ? q[3] : 1, q[4] != null ? q[4] : 0]; }
/** 点の列：追跡中はそのとき追った点も含める（プレビューに枠・軌跡を出すため） */
export function ptsOf(c) {
  var j = TRK.job, L = c && c.track && c.track.pts || [];
  if (!j || j.cid !== c.id || !j.live || !j.live.length) return L;
  var lo = j.live[0][0], hi = j.live[j.live.length - 1][0];
  if (lo > hi) { var t0 = lo; lo = hi; hi = t0; }
  return (j.fresh ? [] : L.filter(function (q) { return q[0] < lo - 1e-4 || q[0] > hi + 1e-4; })).concat(j.live).sort(function (a, b) { return a[0] - b[0]; });
}
/* 追跡のキーフレーム（追跡のあとに作る。キーフレームの欄で直せる）：c.kf.trX・trY（素材の幅・高さに対する中心の位置 %）、trS（大きさ %）、trR（回転 度）。時刻は素材の秒 */
export var TR_KEYS = ['trX', 'trY', 'trS', 'trR'];
function hasTrKf(c) { return !!(c && c.kf && c.kf.trX && c.kf.trX.length && c.kf.trY && c.kf.trY.length); }
/** 追った点から、追跡のキーフレームを作る（直線で表せる点は省く） */
function makeTrKf(c) {
  var L = c.track && c.track.pts || []; if (L.length < 2) return;
  c.kf = c.kf || {};
  var mk = function (j, mul, tol) { return simplify(L.map(function (q) { var v = pv(q); return [q[0], v[j] * mul]; }), tol).map(function (q) { return { t: +q[0].toFixed(4), v: +q[1].toFixed(3) }; }); };
  c.kf.trX = mk(0, 100, 0.05); c.kf.trY = mk(1, 100, 0.05); c.kf.trS = mk(2, 100, 0.2); c.kf.trR = mk(3, 1, 0.2);
}
function kfAt(list, s) { return list && list.length ? interp(list, s) : null; }
export function trackAt(c, s) {
  /* 追跡中は届いた点で、そうでなければ追跡のキーフレーム（直したものも）で */
  var j0 = TRK.job;
  if (hasTrKf(c) && !(j0 && j0.cid === c.id && j0.live && j0.live.length)) {
    var L0 = c.track && c.track.pts, lo = c.kf.trX[0].t, hi = c.kf.trX[c.kf.trX.length - 1].t;
    if (L0 && L0.length) { lo = Math.min(lo, L0[0][0]); hi = Math.max(hi, L0[L0.length - 1][0]); }
    if (s < lo - 1e-6 || s > hi + 1e-6) return null;
    var ks = kfAt(c.kf.trS, s), kr = kfAt(c.kf.trR, s);
    return [interp(c.kf.trX, s) / 100, interp(c.kf.trY, s) / 100, ks == null ? 1 : ks / 100, kr == null ? 0 : kr];
  }
  var L = ptsOf(c); if (!L || !L.length) return null;
  if (s < L[0][0] - 1e-6 || s > L[L.length - 1][0] + 1e-6) return null;
  for (var i = 0; i < L.length - 1; i++) if (s <= L[i + 1][0]) { var a = pv(L[i]), b = pv(L[i + 1]), k = L[i + 1][0] > L[i][0] ? (s - L[i][0]) / (L[i + 1][0] - L[i][0]) : 0; return a.map(function (v, j) { return v + (b[j] - v) * k; }); }
  return pv(L[L.length - 1]);
}
/** 物を見つけるモデル（インストール済みのもの）：[id, 名前] */
export function detModels() { return [['yolox_nano', '軽量（Nano）'], ['yolox_tiny', '標準（Tiny）'], ['yolox_s', '高精度（S）']].filter(function (x) { return aiHas(x[0]); }); }
export function detModel() { var L = detModels(); return L.some(function (x) { return x[0] === S.trDetModel; }) ? S.trDetModel : L.length ? L[0][0] : null; }
/** 対象を探す：今のフレームから物を見つけて、プレビューに四角と名前を出す（押して選ぶ） */
export function trackFind(c) {
  if (!HOST || !HOST.ai || !c || S.trFinding) return;
  var m = M(c.m), model = detModel(); if (!m || !model) return;
  var s = srcTime(c, S.t.edit), d = srcDims(c);
  S.trFinding = true; S.trDets = null; draw();
  HOST.ai.detect({ path: m.path, at: s, model: model, ar: d[0] / d[1] }).then(function (L) {
    S.trFinding = false; S.trDets = { cid: c.id, at: s, list: L || [] }; S.trSel = false;
    if (!L || !L.length) { S.trDets = null; toast('見つかりませんでした'); }
    draw();
  }).catch(function (e) { S.trFinding = false; toast(String(e)); draw(); });
}
/** 追う形：rect（四角）・ellipse（楕円）・path（パス。囲むときに点を置く） */
export function trShape(c) { return (c && c.track && c.track.shape) || S.trShape || 'rect'; }
export function isVideoClip(c) { var m = c && c.type === 'media' && M(c.m); return !!(m && m.k === '映像' && m.path); }

/* ---------- 追う ---------- */
/** 追い始める（back：再生ヘッドからクリップの頭へ） */
export function trackStart(c, back) {
  if (!HOST || !HOST.track) return;
  if (TRK.job) return toast('追跡中です');
  var m = M(c.m), s = srcTime(c, S.t.edit), box = S.trBox && S.trBox.cid === c.id ? S.trBox : null;
  /* 囲んでいなければ、前の結果のその時刻の四角から続ける */
  /* 前の結果から続けるときは、その時刻の大きさ・向きから（結果の倍率・回転は、最初に囲んだ大きさ・向きに対するものにそろえる） */
  var s0 = 1, a0 = 0, base = null;
  if (!box) { var p = trackAt(c, s); if (p && c.track.box) { base = c.track.box; s0 = p[2]; a0 = p[3]; box = { u: p[0], v: p[1], w: base[0] * s0, h: base[1] * s0 }; } }
  if (!box) return toast('先にプレビューで追跡対象を囲んでください');
  /* 大きさ・向き：標準の方式は追いながら、AI の方式は見つけた中心で最初の絵と比べて出す */
  var vit = S.trMethod === 'vit' && aiHas('vit'), dm = S.trMethod === 'det' ? detModel() : null;
  if (S.trMethod === 'det' && (!dm || S.trCls == null || !(S.trBox && S.trBox.cid === c.id))) return toast('「対象を探す」で、追跡する対象を選択してください');
  var d = srcDims(c), id = uid('trk'), pose = S.trPose !== false;
  TRK.job = { id: id, cid: c.id, p: 0, back: !!back, box: base || [box.w, box.h], s0: s0, a0: a0, fresh: !base, pose: pose, path: base ? c.track.path : box.path };
  HOST.track.start({ id: id, path: m.path, at: mediaAt(c, s), box: [box.u - box.w / 2, box.v - box.h / 2, box.w, box.h], until: mediaAt(c, back ? c.in : c.out), back: !!back, fps: fpsNum(ps().fps), ar: d[0] / d[1], pose: pose, method: dm ? 'det:' + dm : vit ? 'vit' : undefined, cls: dm ? S.trCls : undefined })
    .then(function () { draw(); }).catch(function (e) { TRK.job = null; toast(String(e)); draw(); });
}
export function trackCancel() { if (TRK.job && HOST) HOST.track.cancel(TRK.job.id); }
function onJob(e) {
  var j = TRK.job; if (!j || e.id !== j.id) return;
  if (e.state === 'progress') {
    j.p = e.p; var b = document.querySelector('[data-trbar]'); if (b) b.style.width = Math.round(e.p * 100) + '%';
    /* 追った点が届いたら、その時刻へ再生ヘッドを動かして、枠と軌跡を描く */
    var np = e.data && e.data.pts; var c0 = C(j.cid);
    if (np && np.length && c0) {
      /* 届く点の時刻は素材の秒。クリップの秒（再生速度を変えたクリップでも、タイムラインと同じ速さ）にする */
      np = np.map(function (q) { var r = q.slice(); r[0] = +clipAt(c0, q[0]).toFixed(4); return r; });
      j.live = (j.live || []).concat(np.map(function (q) { return q.length > 3 ? [q[0], q[1], q[2], +(q[3] * j.s0).toFixed(4), +(q[4] + j.a0).toFixed(2)] : q; }));
      var lt = np[np.length - 1][0];
      setProg(c0.start + (lt - c0.in));
    }
    return;
  }
  TRK.job = null;
  if (e.state === 'error') { toast(String(e.data && e.data.message || '追跡できませんでした')); draw(); return; }
  var c = C(j.cid); if (!c) { draw(); return; }
  var pts = (e.data.pts || []).map(function (q) { var r = q.slice(); r[0] = +clipAt(c, q[0]).toFixed(4); return r; }).map(function (q) { return q.length > 3 ? [q[0], q[1], q[2], +(q[3] * j.s0).toFixed(4), +(q[4] + j.a0).toFixed(2)] : q; }).sort(function (a, b) { return a[0] - b[0]; });
  if (!pts.length) { toast('追跡できませんでした'); draw(); return; }
  mark();
  /* 前の結果のうち、今回追った範囲は置き換える */
  var lo = pts[0][0], hi = pts[pts.length - 1][0], old = j.fresh ? [] : c.track && c.track.pts || [];
  c.track = { box: j.box, shape: trShape(c), path: j.path || undefined, pts: old.filter(function (q) { return q[0] < lo - 1e-4 || q[0] > hi + 1e-4; }).concat(pts).sort(function (a, b) { return a[0] - b[0]; }) };
  S.trBox = null; S.trSel = false;
  makeTrKf(c);
  changed();
  /* 追従先を選んでいれば、そのキーフレームも作り直す */
  if (S.trTarget && C(S.trTarget)) followTrack(c, S.trTarget);
  if (e.data.lost != null) toast('対象を見失いました（' + tc(timeOfMedia(c, e.data.lost)) + '）。範囲を囲み直すと、続きから追跡できます');
  else toast('追跡しました（' + pts.length + ' フレーム）');
}
export function trackClear(c) { if (!c || !c.track) return; mark(); delete c.track; if (c.kf) TR_KEYS.forEach(function (k) { delete c.kf[k]; }); changed(); }

/* ---------- 結果を使う ---------- */
/** 点を減らす（直線で表せる点は省く。tol は % ） */
function simplify(L, tol) {
  if (L.length <= 2) return L.slice();
  var keep = new Array(L.length).fill(false); keep[0] = keep[L.length - 1] = true;
  (function rec(a, b) {
    var best = -1, bi = -1;
    for (var i = a + 1; i < b; i++) { var k = (L[i][0] - L[a][0]) / Math.max(1e-9, L[b][0] - L[a][0]), v = L[a][1] + (L[b][1] - L[a][1]) * k, d = Math.abs(L[i][1] - v); if (d > best) { best = d; bi = i; } }
    if (best > tol) { keep[bi] = true; rec(a, bi); rec(bi, b); }
  })(0, L.length - 1);
  return L.filter(function (_, i) { return keep[i]; });
}
/** 追跡の点を、タイムラインの時刻と画面の位置（%）の列にする */
function pathPct(c, a, b) {
  var wh = seqWH(), W = wh[0], H = wh[1];
  var at = function (t, q) {
    /* 値は追跡のキーフレーム（直したもの）から。なければ追った点 */
    var v = trackAt(c, c.in + (t - c.start)) || (q ? pv(q) : null); if (!v) return null;
    var p = toCanvas(c, t, v[0], v[1], W, H);
    /* s：追った倍率、k：クリップの拡大率も掛けた倍率、r：追った回転にクリップの回転を足したもの */
    return { t: t, x: (p[0] - W / 2) / W * 100, y: (p[1] - H / 2) / H * 100, s: v[2], k: v[2] * Math.max(0, valueAt(c, 'scale', t)) / 100, r: v[3] + clipRot(c, t) };
  };
  var lo = Math.max(c.start, a == null ? -Infinity : a), hi = Math.min(cEnd(c), b == null ? Infinity : b);
  var L = (c.track && c.track.pts || []).map(function (q) { return at(c.start + (q[0] - c.in), q); })
    .filter(function (q) { return q && q.t >= lo - 1e-6 && q.t <= hi + 1e-6; });
  /* 範囲（a〜b）を決めたときは、その始まり・終わりの値も入れる（追った点の間で始まる・終わるクリップでも、ずれないように） */
  if (a != null && (!L.length || L[0].t > lo + 1e-4)) { var s0 = at(lo); if (s0) L.unshift(s0); }
  if (b != null && (!L.length || L[L.length - 1].t < hi - 1e-4)) { var s1 = at(hi); if (s1) L.push(s1); }
  return L;
}
function toKf(target, list, key, add, mul, tol) {
  var L = simplify(list.map(function (q) { return [q.t, q[key] * (mul || 1) + add]; }), tol || 0.05);
  return L.map(function (q) { return { t: +(target.in + (q[0] - target.start)).toFixed(4), v: +q[1].toFixed(3) }; });
}
/** 大きさ・向きが変わるか（追った倍率・回転、またはクリップの拡大率・回転） */
function moves(L) { return L.some(function (q) { return Math.abs(q.k - L[0].k) > 1e-3 || Math.abs(q.r - L[0].r) > 1e-2 || Math.abs(q.s - 1) > 1e-3; }); }
/** ほかのクリップを追従させる：そのクリップの位置（x・y）を、追跡した動きに合わせたキーフレームにする（最初の位置関係を保つ） */
export function followTrack(c, tid) {
  var tg = C(tid); if (!tg) return toast('追従させるクリップを選んでください');
  var L = pathPct(c, tg.start, cEnd(tg));
  if (L.length < 2) return toast('追跡した時間と、そのクリップの時間が重なっていません');
  mark();
  var dx = valueAt(tg, 'x', L[0].t) - L[0].x, dy = valueAt(tg, 'y', L[0].t) - L[0].y;
  tg.kf = tg.kf || {};
  tg.kf.x = toKf(tg, L, 'x', dx); tg.kf.y = toKf(tg, L, 'y', dy);
  /* 大きさ・回転も追従（追跡で大きさ・向きを追っていて、選んでいるとき）：最初の値に対する変化を足す */
  if (S.trFollowPose !== false && moves(L)) {
    var sc0 = valueAt(tg, 'scale', L[0].t), r0 = valueAt(tg, 'rot', L[0].t), ls0 = Math.max(1e-6, L[0].k), lr0 = L[0].r;
    tg.kf.scale = toKf(tg, L, 'k', 0, sc0 / ls0, 0.2); tg.kf.rot = toKf(tg, L, 'r', r0 - lr0, 1, 0.2);
  }
  changed();
  toast('「' + (tg.label ? String(tg.label).split('\n')[0] : M(tg.m) ? M(tg.m).n : 'クリップ') + '」を追従させました');
}
/** モザイク・ぼかしで隠す：追跡した四角の大きさの、範囲のある調整レイヤーを、上の空いているトラック（なければ新しいトラック）に作る */
/** 追った範囲に掛けるエフェクト：[値, 名前, 調整レイヤーの値] */
export var TR_FX = [['mosaic', 'モザイク', { fxMosaic: 28, ccSat: 0 }], ['blur', 'ぼかし', { fxBlur: 14, ccSat: 0 }], ['color', '色補正', { ccExp: 0.3, ccSat: 15 }], ['mono', '白黒', { ccSat: -100 }], ['vig', '周辺を暗く', { fxVig: 60, ccSat: 0 }]];
/** 追った範囲にエフェクトを掛ける：範囲のある調整レイヤーを、上の空いているトラック（なければ新しいトラック）に作る。outside なら範囲の外側に掛ける */
export function hideTrack(c, kind, outside) {
  var L = pathPct(c); if (L.length < 2) return toast('先に追跡してください');
  var wh = seqWH(), W = wh[0], H = wh[1], t0 = L[0].t, t1 = L[L.length - 1].t, b = c.track.box || [0.1, 0.1];
  var sz = toCanvas(c, t0, 0.5, 0.5, W, H), k0 = Math.max(1e-6, L[0].k), shp = trShape(c), path = shp === 'path' && c.track.path && c.track.path.length >= 3 ? c.track.path : null, mg = path ? 1.03 : 1.15;
  if (shp === 'path' && !path) shp = 'rect';
  mark();
  /* mw0・mh0：倍率 1（クリップの拡大率 100%）のときの範囲の幅・高さ（%） */
  var mw0 = b[0] * sz[2] / W * 100 * mg * L[0].s / k0, mh0 = b[1] * sz[3] / H * 100 * mg * L[0].s / k0, pose = moves(L);
  var tr = freeTrack(c.tr, [[t0, t1]]), a = { id: uid('c'), tr: tr.id, type: 'adj', start: t0, in: 0, out: Math.max(0.1, t1 - t0), label: (TR_FX.filter(function (x) { return x[0] === kind; })[0] || TR_FX[0])[1] + '（追跡' + (outside ? '・外側' : '') + '）',
    ccSat: 0, maskW: Math.min(100, +(mw0 * k0).toFixed(2)), maskH: Math.min(100, +(mh0 * k0).toFixed(2)), maskS: shp, maskF: 6, rot: +L[0].r.toFixed(2) };
  if (path) a.maskP = path.map(function (q) { return q.slice(); });
  Object.assign(a, (TR_FX.filter(function (x) { return x[0] === kind; })[0] || TR_FX[0])[2]); if (outside) a.maskI = 1;
  a.kf = { x: toKf(a, L, 'x', 0), y: toKf(a, L, 'y', 0) };
  /* 大きさ・向きも追ったときは、範囲の幅・高さ・回転もキーフレームにする */
  if (pose) { a.kf.maskW = toKf(a, L, 'k', 0, mw0, 0.2); a.kf.maskH = toKf(a, L, 'k', 0, mh0, 0.2); a.kf.rot = toKf(a, L, 'r', 0, 1, 0.2); }
  P.clips.push(a); S.sel = [c.id];
  changed();
  toast(a.label + 'を ' + tr.id + ' に作りました');
}

/* ---------- スタンプ（段階 4）：見つけた顔の目・口・鼻・顔に、画像を重ねて追従させる ----------
   顔の JSON（frames：[[番号, x, y, w, h, 右目 x, y, 左目 x, y, 鼻 x, y, 口の右 x, y, 口の左 x, y], ...]、割合）から、
   顔ごとに新しいトラックへ画像のクリップを作り、位置・大きさ・回転をキーフレームにする（途切れたところでクリップを分ける） */
export var STAMP_PARTS = [['face', '顔'], ['eyes', '目'], ['mouth', '口'], ['nose', '鼻']];
/** 1 つの顔の、スタンプの中心（割合）・大きさ（顔の幅に対する割合の基準となる長さ、割合）・角度（度） */
export function stampPose(q, part, ar) {
  var ex = q[7] - q[5], ey = (q[8] - q[6]) / ar, ed = Math.hypot(ex, ey), ang = Math.atan2(ey, ex) * 180 / Math.PI;
  if (part === 'eyes') return { u: (q[5] + q[7]) / 2, v: (q[6] + q[8]) / 2, s: ed * 2.2, r: ang };
  if (part === 'mouth') { var mx = q[13] - q[11], my = (q[14] - q[12]) / ar; return { u: (q[11] + q[13]) / 2, v: (q[12] + q[14]) / 2, s: Math.hypot(mx, my) * 1.8, r: Math.atan2(my, mx) * 180 / Math.PI }; }
  if (part === 'nose') return { u: q[9], v: q[10], s: ed * 0.8, r: ang };
  return { u: q[1] + q[3] / 2, v: q[2] + q[4] / 2, s: q[3] * 1.4, r: ang };
}
function imgSize(m) {
  return new Promise(function (ok) {
    var r = String(m.res || '').split(/[×x]/); if (+r[0] && +r[1]) return ok([+r[0], +r[1]]);
    var e = m.url ? imgFor(m) : null; if (!e) return ok([1, 1]);
    if (e.naturalWidth) return ok([e.naturalWidth, e.naturalHeight]);
    var n = 0, w = setInterval(function () { if (e.naturalWidth || ++n > 50) { clearInterval(w); ok(e.naturalWidth ? [e.naturalWidth, e.naturalHeight] : [1, 1]); } }, 100);
  });
}
export function faceStamp(c, mid, part) {
  var m = M(mid); if (!m || m.k !== '画像') return toast('スタンプにする画像を選んでください');
  if (!c.fc || !c.fc.j) return toast('先に顔を検出してください');
  var ids = c.fcT === 'sel' ? (c.fcSel || []).slice() : (c.fc.faces || []).map(function (q) { return q.id; });
  if (!ids.length) return toast('対象の顔がありません');
  Promise.all([faceDoc(c), imgSize(m)]).then(function (r) {
    var d = r[0], iw = r[1][0], ih = r[1][1], wh = seqWH(), W = wh[0], H = wh[1], fps = +d.fps || 30, sd = srcDims(c), ar = sd[0] / sd[1];
    var by = {};
    (d.frames || []).forEach(function (fr, i) {
      var s = (+d.t0 || 0) + i / fps, t = timeOfMedia(c, s); if (t < c.start - 1e-6 || t > cEnd(c) + 1e-6) return;
      fr.forEach(function (q) {
        if (ids.indexOf(q[0]) < 0 || q.length < 15) return;
        var ps0 = stampPose(q, part, ar), p = toCanvas(c, t, ps0.u, ps0.v, W, H), sz = ps0.s * p[2];
        (by[q[0]] = by[q[0]] || []).push({ t: t, x: (p[0] - W / 2) / W * 100, y: (p[1] - H / 2) / H * 100, s: sz / (iw * Math.min(W / iw, H / ih)) * 100, r: ps0.r });
      });
    });
    var keys = Object.keys(by); if (!keys.length) return toast('スタンプを置ける顔がありません');
    mark();
    var used = [];
    keys.forEach(function (k) {
      var L = by[k], runs = [[L[0]]];
      for (var i = 1; i < L.length; i++) { if (L[i].t - L[i - 1].t > 0.3) runs.push([]); runs[runs.length - 1].push(L[i]); }
      /* 顔ごとに、その顔が映っている間が空いているトラック（ほかの顔とは別のトラック） */
      var tr = freeTrack(c.tr, runs.map(function (R) { return [R[0].t, R[R.length - 1].t + 1 / fps]; }), used); used.push(tr.id);
      runs.forEach(function (R) {
        var a = { id: uid('c'), tr: tr.id, type: 'media', m: m.id, start: +R[0].t.toFixed(4), in: 0, out: Math.max(1 / fps, R[R.length - 1].t - R[0].t + 1 / fps), link: null, x: +R[0].x.toFixed(3), y: +R[0].y.toFixed(3), scale: +R[0].s.toFixed(3), rot: +R[0].r.toFixed(3) };
        if (R.length > 1) a.kf = { x: toKf(a, R, 'x', 0), y: toKf(a, R, 'y', 0), scale: toKf(a, R, 's', 0, 1, 0.3), rot: toKf(a, R, 'r', 0, 1, 0.5) };
        P.clips.push(a);
      });
    });
    changed();
    toast(keys.length + ' 人の顔にスタンプを置きました');
  }).catch(function (e) { toast(String(e && e.message || e)); });
}

/* ---------- プレビューの上の表示：四角を囲む・追跡の四角と軌跡 ---------- */
export function drawOverlay() {
  var ov = document.querySelector('canvas[data-trov]'), pg = document.querySelector('.pc canvas[data-prog]');
  if (!ov || !pg) return;
  /* 画面の大きさの設定（CSS の zoom）に左右されないよう、レイアウトの位置で重ねる */
  var bx0 = contentBox(pg); ov.style.left = bx0[0] + 'px'; ov.style.top = bx0[1] + 'px'; ov.style.width = bx0[2] + 'px'; ov.style.height = bx0[3] + 'px';
  if (ov.width !== pg.width || ov.height !== pg.height) { ov.width = pg.width; ov.height = pg.height; }
  var x = ov.getContext('2d'), W = ov.width, H = ov.height, c = C(ov.dataset.trov);
  x.clearRect(0, 0, W, H); if (!c) return;
  x.lineWidth = Math.max(1.5, W / 640); x.strokeStyle = '#ffb454'; x.fillStyle = '#ffb454';
  var t = S.t.edit;
  /* 軌跡（今の時刻の前後 2 秒） */
  ptsOf(c).forEach(function (q, i) { if (i % 2) return; var T0 = c.start + (q[0] - c.in); if (Math.abs(T0 - t) > 2) return; var p = toCanvas(c, t, q[1], q[2], W, H); x.fillRect(p[0] - 1.5, p[1] - 1.5, 3, 3); });
  var bx = null;
  var live = TRK.job && TRK.job.cid === c.id && TRK.job.live && TRK.job.live.length;
  if (S.trBox && S.trBox.cid === c.id && !live) bx = { u: S.trBox.u, v: S.trBox.v, w: S.trBox.w, h: S.trBox.h, r: 0, path: S.trBox.path };
  else { var p0 = trackAt(c, srcTime(c, t)), bb = live ? TRK.job.box : c.track && c.track.box; if (p0 && bb) bx = { u: p0[0], v: p0[1], w: bb[0] * p0[2], h: bb[1] * p0[2], r: p0[3], path: live ? TRK.job.path : c.track && c.track.path }; }
  if (bx) {
    /* 形（四角・楕円）を、追った大きさ・向きで描く */
    var ctr = toCanvas(c, t, bx.u, bx.v, W, H), bw = bx.w * ctr[2], bh = bx.h * ctr[3];
    x.save(); x.translate(ctr[0], ctr[1]); x.rotate((bx.r + clipRot(c, t)) * Math.PI / 180); x.beginPath();
    if (trShape(c) === 'path' && bx.path && bx.path.length >= 3) polyPath(x, bx.path, bw / 2, bh / 2);
    else if (trShape(c) === 'ellipse') x.ellipse(0, 0, bw / 2, bh / 2, 0, 0, Math.PI * 2); else x.rect(-bw / 2, -bh / 2, bw, bh);
    x.stroke(); x.restore();
  }
  /* 調整レイヤーの範囲がパスのとき：その形を点線で */
  if (c.type === 'adj' && c.maskS === 'path' && c.maskP && c.maskP.length >= 3 && !(S.pDraw && S.pDraw.cid === c.id)) {
    var mg0 = adjGeo(c, t, W, H);
    x.save(); x.translate(mg0.cx, mg0.cy); x.rotate(mg0.r); x.setLineDash([6, 4]); x.beginPath(); polyPath(x, c.maskP, mg0.hw, mg0.hh); x.stroke(); x.setLineDash([]); x.restore();
  }
  /* パスを描いているところ：置いた点と、マウスまでの線 */
  if (S.pDraw && S.pDraw.cid === c.id) {
    var pd = S.pDraw, rr = Math.max(3, W / 320);
    x.save(); x.beginPath(); pd.pts.forEach(function (q, i) { if (i) x.lineTo(q[0], q[1]); else x.moveTo(q[0], q[1]); });
    if (pd.hov && pd.pts.length) x.lineTo(pd.hov[0], pd.hov[1]); x.stroke();
    pd.pts.forEach(function (q, i) { x.beginPath(); x.arc(q[0], q[1], i ? rr : rr * 1.6, 0, Math.PI * 2); if (i) x.fill(); else x.stroke(); });
    x.restore();
  }
  /* 見つけたもの（対象を探す）：その時刻のときだけ、四角と名前を出す */
  var dts = S.trDets && S.trDets.cid === c.id && Math.abs(srcTime(c, t) - S.trDets.at) < 0.05 ? S.trDets.list : null;
  if (dts) {
    x.save(); x.font = Math.max(11, Math.round(W / 70)) + 'px sans-serif'; x.textBaseline = 'bottom';
    dts.forEach(function (q) {
      var a = toCanvas(c, t, q.x, q.y, W, H), b = toCanvas(c, t, q.x + q.w, q.y + q.h, W, H), lab = q.name + ' ' + Math.round(q.score * 100) + '%';
      x.strokeStyle = '#5ad1ff'; x.setLineDash([5, 3]); x.strokeRect(a[0], a[1], b[0] - a[0], b[1] - a[1]); x.setLineDash([]);
      var tw = x.measureText(lab).width + 8; x.fillStyle = 'rgba(0,0,0,.6)'; x.fillRect(a[0], a[1] - Math.round(W / 60), tw, Math.round(W / 60)); x.fillStyle = '#5ad1ff'; x.fillText(lab, a[0] + 4, a[1] - 2);
    });
    x.restore(); x.strokeStyle = '#ffb454';
  }
  /* 顔を隠す・選んだ顔：見つけた顔の枠と番号（選んだものは色を変える） */
  if (c.fc && c.fcT === 'sel') {
    var fb = faceBoxes(c, srcTime(c, t)), sel = c.fcSel || [];
    if (fb) { x.save(); x.font = 'bold ' + Math.max(12, Math.round(W / 50)) + 'px sans-serif'; x.textBaseline = 'bottom';
      fb.forEach(function (q) { var a = toCanvas(c, t, q[1], q[2], W, H), b = toCanvas(c, t, q[1] + q[3], q[2] + q[4], W, H), on = sel.indexOf(q[0]) >= 0;
        x.strokeStyle = on ? '#ffb454' : '#5ad1ff'; x.setLineDash(on ? [] : [5, 3]); x.strokeRect(a[0], a[1], b[0] - a[0], b[1] - a[1]); x.setLineDash([]);
        var lab = String(q[0]), tw = x.measureText(lab).width + 8, th = Math.max(14, Math.round(W / 45)); x.fillStyle = on ? '#ffb454' : 'rgba(0,0,0,.6)'; x.fillRect(a[0], a[1] - th, tw, th); x.fillStyle = on ? '#000' : '#5ad1ff'; x.fillText(lab, a[0] + 4, a[1] - 2); });
      x.restore(); }
  }
  if (S.trDrag) { x.setLineDash([6, 4]); x.strokeRect(S.trDrag[0], S.trDrag[1], S.trDrag[2] - S.trDrag[0], S.trDrag[3] - S.trDrag[1]); x.setLineDash([]); }
}
/* ---------- パスを描く：プレビューを押して点を置き、最初の点を押す（またはダブルクリック・Enter）と閉じる。Esc でやめる、Backspace で 1 つ戻す ---------- */
/** 点の列（範囲の中心からの位置を、幅・高さの半分に対する割合で）を、半分の幅 hw・高さ hh の形として描く */
function polyPath(x, L, hw, hh) { L.forEach(function (q, i) { if (i) x.lineTo(q[0] * hw, q[1] * hh); else x.moveTo(q[0] * hw, q[1] * hh); }); x.closePath(); }
/** 調整レイヤーの範囲：中心（画面の px）、幅・高さの半分（px）、回転（ラジアン）。engine.ts の adjust と同じ */
function adjGeo(c, t, W, H) {
  var mw = c.maskW != null ? valueAt(c, 'maskW', t) : 100, mh = c.maskH != null ? valueAt(c, 'maskH', t) : 100;
  return { cx: W / 2 + valueAt(c, 'x', t) * W / 100, cy: H / 2 + valueAt(c, 'y', t) * H / 100, hw: Math.max(0.5, mw * W / 200), hh: Math.max(0.5, mh * H / 200), r: valueAt(c, 'rot', t) * Math.PI / 180 };
}
/** パスの点の上限（書き出しの式が長くなりすぎないように） */
var PATH_MAX = 64;
/** パスを描き始める（kind：tr＝追う範囲、adj＝調整レイヤーの範囲） */
export function pathStart(c, kind) { S.pDraw = { cid: c.id, kind: kind, pts: [] }; draw(); toast('プレビュー上で頂点を配置し、最初の点をクリックすると閉じます（Esc でキャンセル）'); }
export function pathCancel() { if (!S.pDraw) return; S.pDraw = null; if (S.trSel) S.trSel = false; draw(); }
/** 点の列（画面の px）を、外側の四角と、その中の割合の点にする */
function boxOf(L) {
  var x0 = Math.min.apply(null, L.map(function (q) { return q[0]; })), x1 = Math.max.apply(null, L.map(function (q) { return q[0]; }));
  var y0 = Math.min.apply(null, L.map(function (q) { return q[1]; })), y1 = Math.max.apply(null, L.map(function (q) { return q[1]; }));
  var hw = Math.max(1e-6, (x1 - x0) / 2), hh = Math.max(1e-6, (y1 - y0) / 2), mx = (x0 + x1) / 2, my = (y0 + y1) / 2;
  return { mx: mx, my: my, hw: hw, hh: hh, path: L.map(function (q) { return [+((q[0] - mx) / hw).toFixed(4), +((q[1] - my) / hh).toFixed(4)]; }) };
}
function pathFinish() {
  var pd = S.pDraw, ov = document.querySelector('canvas[data-trov]'), c = pd && C(pd.cid);
  if (!pd || !c || !ov) return pathCancel();
  if (pd.pts.length < 3) return toast('点を 3 つ以上置いてください');
  var W = ov.width, H = ov.height, t = S.t.edit;
  S.pDraw = null;
  if (pd.kind === 'tr') {
    /* 追う範囲：素材の絵の中の割合にして、外側の四角を追う */
    var b = boxOf(pd.pts.map(function (q) { return fromCanvas(c, t, q[0], q[1], W, H); }));
    S.trBox = { cid: c.id, u: b.mx, v: b.my, w: b.hw * 2, h: b.hh * 2, path: b.path }; S.trSel = false; draw(); return;
  }
  /* 調整レイヤーの範囲：今の回転のまま、範囲の中の向きにして外側の四角を出す */
  var g = adjGeo(c, t, W, H), ca = Math.cos(g.r), sa = Math.sin(g.r);
  var loc = boxOf(pd.pts.map(function (q) { var dx = q[0] - g.cx, dy = q[1] - g.cy; return [dx * ca + dy * sa, -dx * sa + dy * ca]; }));
  var ncx = g.cx + loc.mx * ca - loc.my * sa, ncy = g.cy + loc.mx * sa + loc.my * ca;
  mark();
  c.maskS = 'path'; c.maskP = loc.path;
  c.x = +((ncx - W / 2) / W * 100).toFixed(2); c.y = +((ncy - H / 2) / H * 100).toFixed(2);
  c.maskW = +Math.min(100, loc.hw * 2 / W * 100).toFixed(2); c.maskH = +Math.min(100, loc.hh * 2 / H * 100).toFixed(2);
  changed();
}
function pathDown(e, ov, c) {
  var pd = S.pDraw, r = ov.getBoundingClientRect(), k = ov.width / r.width, p = [(e.clientX - r.left) * k, (e.clientY - r.top) * k];
  p = [Math.max(0, Math.min(ov.width, p[0])), Math.max(0, Math.min(ov.height, p[1]))];
  e.preventDefault();
  if (e.detail >= 2 && pd.pts.length >= 3) return pathFinish();
  var f = pd.pts[0], near = Math.max(8, ov.width / 90);
  if (f && pd.pts.length >= 3 && Math.hypot(p[0] - f[0], p[1] - f[1]) < near) return pathFinish();
  if (pd.pts.length >= PATH_MAX) return toast('点は ' + PATH_MAX + ' 個までです');
  pd.pts.push(p); drawOverlay();
}
function onMove(e) {
  var pd = S.pDraw; if (!pd) return;
  var ov = document.querySelector('canvas[data-trov]'); if (!ov) return;
  var r = ov.getBoundingClientRect(), k = ov.width / r.width; pd.hov = [(e.clientX - r.left) * k, (e.clientY - r.top) * k]; drawOverlay();
}
function onKey(e) {
  if (!S.pDraw) return;
  if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); pathCancel(); }
  else if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); pathFinish(); }
  else if (e.key === 'Backspace') { e.preventDefault(); e.stopPropagation(); S.pDraw.pts.pop(); drawOverlay(); }
}
function onDown(e) {
  var ov = e.target.closest && e.target.closest('canvas[data-trov]'); if (!ov) return;
  var c = C(ov.dataset.trov); if (!c) return;
  if (S.pDraw && S.pDraw.cid === c.id) return pathDown(e, ov, c);
  /* 顔を隠す：押した顔を選ぶ・外す */
  if (!S.trSel && c.fc && c.fcT === 'sel') {
    var r1 = ov.getBoundingClientRect(), k1 = ov.width / r1.width, p1 = fromCanvas(c, S.t.edit, (e.clientX - r1.left) * k1, (e.clientY - r1.top) * k1, ov.width, ov.height);
    var fh = (faceBoxes(c, srcTime(c, S.t.edit)) || []).filter(function (q) { return p1[0] >= q[1] && p1[0] <= q[1] + q[3] && p1[1] >= q[2] && p1[1] <= q[2] + q[4]; })[0];
    if (fh) { e.preventDefault(); facePick(c, fh[0]); }
    return;
  }
  /* 見つけたものを押して、追うものに選ぶ（小さい四角を優先） */
  if (!S.trSel && S.trDets && S.trDets.cid === c.id) {
    var r0 = ov.getBoundingClientRect(), k0 = ov.width / r0.width, p = fromCanvas(c, S.t.edit, (e.clientX - r0.left) * k0, (e.clientY - r0.top) * k0, ov.width, ov.height);
    var hit = S.trDets.list.filter(function (q) { return p[0] >= q.x && p[0] <= q.x + q.w && p[1] >= q.y && p[1] <= q.y + q.h; }).sort(function (a, b) { return a.w * a.h - b.w * b.h; })[0];
    if (!hit) return;
    e.preventDefault();
    S.trBox = { cid: c.id, u: hit.x + hit.w / 2, v: hit.y + hit.h / 2, w: hit.w, h: hit.h }; S.trCls = hit.cls; S.trClsName = hit.name; S.trDets = null; draw();
    return;
  }
  if (!S.trSel) return;
  e.preventDefault();
  var r = ov.getBoundingClientRect(), k = ov.width / r.width, at = function (ev) { return [(ev.clientX - r.left) * k, (ev.clientY - r.top) * k]; }, p0 = at(e);
  var mv = function (ev) { var p = at(ev); S.trDrag = [Math.min(p0[0], p[0]), Math.min(p0[1], p[1]), Math.max(p0[0], p[0]), Math.max(p0[1], p[1])]; drawOverlay(); };
  var up = function () {
    removeEventListener('pointermove', mv); removeEventListener('pointerup', up);
    var d = S.trDrag; S.trDrag = null; if (!d || d[2] - d[0] < 6 || d[3] - d[1] < 6) { drawOverlay(); return; }
    var W = ov.width, H = ov.height, m0 = fromCanvas(c, S.t.edit, (d[0] + d[2]) / 2, (d[1] + d[3]) / 2, W, H), g = toCanvas(c, S.t.edit, 0.5, 0.5, W, H);
    S.trBox = { cid: c.id, u: m0[0], v: m0[1], w: (d[2] - d[0]) / Math.max(1e-6, g[2]), h: (d[3] - d[1]) / Math.max(1e-6, g[3]) };
    S.trSel = false; draw();
  };
  addEventListener('pointermove', mv); addEventListener('pointerup', up);
}

/* 読み込んだときの準備（main.ts が順に呼ぶ） */
export function init() {
  if (HOST && HOST.track) HOST.track.onJob(onJob);
  document.addEventListener('pointerdown', onDown);
  document.addEventListener('pointermove', onMove);
  document.addEventListener('keydown', onKey, true);
  AFTER.push(drawOverlay);
}
