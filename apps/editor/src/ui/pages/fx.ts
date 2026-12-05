// @ts-nocheck
/* ================================================================
   エフェクトページ（M6）：選んだクリップのエフェクトとキーフレーム。
   - 左：エフェクトの一覧（色補正のプリセット・ぼかし・モザイク・周辺を暗く・動きのプリセット）。押すと、選んでいるクリップに付ける
   - 中：プレビュー（番組そのもの。「適用前」はそのクリップの色補正・エフェクトを外して見せる）、キーフレームの操作、
         クリップの長さのタイムライン（プロパティごとのキーフレーム。◇はドラッグで動かせる。選んだプロパティは値の線も出す）
   - 右：エフェクトコントロール（モーション・色補正・ぼかし／モザイク・周辺を暗く・開始トランジション）
   キーフレームの計算は core/keyframes.ts、プレビューの色補正・エフェクトは colorGL.ts、書き出しは matsuko-core の export.rs
   ================================================================ */
import { aiHas, aiRecord } from '../aiParts';
import { tlInner, tlPanel } from './edit';
import { IC_MODES } from '../fxExtra';
import { pvh, pw, splitter, vsplitter } from '../panels';
import { C, M, P, T, cEnd, cLen, vTracks } from '../project';
import { S } from '../state';
import { A, TRI, btn, diamond, fsec, h, ibtn, ic, ph, playBtn, tc } from '../util';
import { E, redrawProg, setProg, trPairs } from '../engine';
import { frameSec } from '../projectSettings';
import { HIST, changed, mark } from '../store';
import { toast } from '../menus';
import { draw } from '../render';
import { canvasAttrs } from '../projectSettings';
import { COLOR_PRESETS, hasColor } from '../../core/color';
import { FX_KF, fxKfKeys, kfName } from '../fxkf';
import { KF_EPS, KF_PROPS, MOTION_PRESETS, kfIndex, kfList, kfTimes, srcTime, valueAt } from '../../core/keyframes';
import { TRANSITIONS } from '../transitions';
import { primary } from '../editOps';
import { blendRow, colorRow, insClosed, insWidth, offBtn, styleForms, PROPS, colorForm, maskForm, numRow, titleAnimForm, titleBgForm, inspectorSecs, motionForm, titleMotion } from './edit';
import { R } from './media';
import { fxApplySel } from '../colorUI';
import { multiTitles } from '../fanout';
import { isShape } from '../shapes';
import { activeOrder, baseOf, moveBefore, styleOn, dv } from '../deco';
import { TITLE_IN, TITLE_OUT } from '../titleAnim';
import { HOST } from '../desktop';
import { TRK, TR_FX, detModel, detModels, STAMP_PARTS, isVideoClip, trShape } from '../tracking';
import { wheelPx, wheelZoom } from '../wheel';
import { FACE, FACE_MODES, SEG, SEG_MODES, aiSrcOk, faceReady, segReady } from '../segment';

var KF_BASE = Object.assign({ x: '位置 X', y: '位置 Y', scale: '拡大率', rot: '回転', op: '不透明度' }, FX_KF);
/* 行の名前：重ねたエフェクトの値（「重ねた鍵/値の鍵」）にも名前を付ける */
export var KF_LABEL = new Proxy(KF_BASE, { get: function (o, p) { return typeof p === 'string' ? kfName(p, o) : o[p]; } });

/* エフェクトの一覧：[分類, [[id, 名前, 見本の色]...]] */
export function fxLib() {
  return [
    ['色補正', COLOR_PRESETS.map(function (p) { return ['cc:' + p.id, p.name, { warm: 'linear-gradient(135deg,#f6c27a,#e07b39)', cool: 'linear-gradient(135deg,#9fd3f5,#3b7bd1)', vivid: 'linear-gradient(135deg,#ff5f6d,#ffc371)', soft: 'linear-gradient(135deg,#c9bfb2,#8e8a84)', bright: 'linear-gradient(135deg,#fff3c4,#f5c542)', night: 'linear-gradient(135deg,#3a4a7a,#141a33)', mono: 'linear-gradient(135deg,#eee,#333)' }[p.id]]; })],
    ['ブラー', [['rblur', '放射ブラー', 'repeating-conic-gradient(#9ab 0 6deg,#cde 6deg 12deg)'], ['lblur', 'レンズブラー', 'radial-gradient(circle at 30% 40%,#fff8 0 12%,transparent 13%),radial-gradient(circle at 65% 60%,#fff6 0 16%,transparent 17%),#7a8a9a'], ['mb', 'モーションブラー', 'linear-gradient(90deg,transparent,var(--ac) 45%,var(--ac) 55%,transparent),var(--bg4)']]],
    ['変形', [['rsz', 'リサイズ', 'linear-gradient(#8ab,#8ab) center/80% 45% no-repeat,#2a3a4a'], ['flip', '左右反転', 'linear-gradient(90deg,#8ab 0 50%,#456 50%)'], ['loop', '画像ループ', 'repeating-linear-gradient(90deg,#8ab 0 30%,#456 30% 50%) 0 0/50% 50%']]],
    ['光', [['glow', '発光', 'radial-gradient(circle,#fff 0,#9cf 30%,#234 70%)'], ['flash', '閃光', 'radial-gradient(circle,#fff 0 40%,#ddd 70%,#888)']]],
    ['色・質感', [['mono', '単色化', 'linear-gradient(90deg,#3a2a1a,#d8b48a)'], ['sharp', 'シャープ', 'repeating-linear-gradient(90deg,#222 0 3px,#ddd 3px 6px)']]],
    ['合成', [['chroma', 'クロマキー', 'linear-gradient(90deg,#3c4 0 50%,#456 50%)'], ['icomp', '画像・動画合成', 'linear-gradient(135deg,#f6c27a 0 50%,#3b7bd1 50%)'], ['seg', '人物の切り抜き', 'radial-gradient(ellipse 22% 38% at 50% 62%,#f0d9c4 0 96%,transparent 100%),radial-gradient(circle at 50% 26%,#f0d9c4 0 13%,transparent 14%),linear-gradient(135deg,#6b8aa8,#2a3a4a)'], ['fade', 'フェード', 'linear-gradient(90deg,#000,#8ab 50%,#000)']]],
    /* トラッキング（デスクトップ版）：追い方ごとに付ける */
  ].concat([['トラッキング', [['tr:std', '標準トラッカー', 'radial-gradient(circle,transparent 0 30%,var(--ac) 31% 36%,transparent 37%),linear-gradient(90deg,transparent 49%,var(--ac) 49% 51%,transparent 51%),#2a3a4a'], ['tr:vit', 'AI トラッカー（ViT）', 'linear-gradient(#0000,#0000) padding-box,radial-gradient(circle,#9cf 0 18%,transparent 20%),repeating-linear-gradient(90deg,#3a4a6a 0 4px,#2a3a5a 4px 8px)'], ['tr:det', 'AI トラッカー（物体検出）', 'linear-gradient(var(--ac),var(--ac)) 30% 30%/40% 2px no-repeat,linear-gradient(var(--ac),var(--ac)) 30% 70%/40% 2px no-repeat,linear-gradient(var(--ac),var(--ac)) 30% 30%/2px 40% no-repeat,linear-gradient(var(--ac),var(--ac)) 70% 30%/2px 40% no-repeat,#3a4a3a']]]]).concat([
    ['ぼかし・モザイク', [['blur', 'ぼかし', 'radial-gradient(circle,#9ab 0,#cde 70%)'], ['mosaic', 'モザイク', 'repeating-conic-gradient(#889 0 25%,#bbc 0 50%) 0 0/8px 8px'], ['face', '顔を隠す', 'radial-gradient(ellipse 26% 34% at 50% 48%,transparent 96%,#bbb 100%),repeating-conic-gradient(#c9a58a 0 25%,#e6c8ad 0 50%) 50% 50%/6px 6px']]],
    ['スタイル', [['vig', '周辺を暗く', 'radial-gradient(circle,#ddd 30%,#222 100%)'], ['st:border', '縁取り', 'linear-gradient(#888,#888) padding-box,#fff'], ['st:shadow', 'シャドー', 'linear-gradient(#aaa,#aaa) 0 0/70% 70% no-repeat,#333'],
      ['st:crop', 'クリッピング', 'linear-gradient(90deg,transparent 0 20%,#8ab 20% 80%,transparent 80%)'], ['dclip', '斜めクリッピング', 'linear-gradient(135deg,#8ab 0 55%,transparent 55%)'], ['st:maskRect', 'マスク（四角）', 'linear-gradient(#8ab,#8ab) center/60% 60% no-repeat,#222'], ['st:maskEllipse', 'マスク（円）', 'radial-gradient(circle,#8ab 0 45%,#222 47%)'],
      ['st:grad', 'グラデーション', 'linear-gradient(90deg,#ff8a00,#6a00ff)'], ['st:bevel', '凸エッジ', 'linear-gradient(135deg,#eee 0 20%,#999 20% 80%,#444 80%)']]],
    ['テロップの登場', TITLE_IN.slice(1).map(function (x) { return ['ti:' + x[0], x[1], 'linear-gradient(90deg,transparent 0 20%,var(--ac) 20% 80%,transparent 80%),var(--bg4)']; })],
    ['テロップの退場', TITLE_OUT.slice(1).map(function (x) { return ['to:' + x[0], x[1], 'linear-gradient(90deg,var(--ac) 0 60%,transparent 60%),var(--bg4)']; })],
    ['動き（キーフレーム）', MOTION_PRESETS.map(function (p) { return ['mo:' + p.id, p.name, 'linear-gradient(90deg,var(--bg4) 0 38%,var(--ac) 38% 62%,var(--bg4) 62%)']; })],
  ]);
}

/** エフェクトを付けるクリップ：選んでいる映像トラックのクリップ。なければ、再生ヘッドの位置でいちばん上に見えているもの */
export function fxClip() {
  var c = primary(), t = c && T(c.tr);
  if (c && t && t.kind === 'v') return c;
  var L = vTracks();
  for (var i = 0; i < L.length; i++) {
    if (L[i].hide) continue;
    var hit = P.clips.filter(function (x) { return x.tr === L[i].id && S.t.edit >= x.start - 1e-6 && S.t.edit < cEnd(x); })[0];
    if (hit) return hit;
  }
  return null;
}
function clipName(c) { if (!c) return ''; var mt = multiTitles(); if (mt && mt.indexOf(c) >= 0) return 'テロップ（' + mt.length + ' 個）'; if (c.type === 'title') return c.label ? String(c.label).split('\n')[0] : 'テロップ'; if (c.type === 'adj') return '調整レイヤー'; if (c.type === 'trans') return 'トランジション'; var m = M(c.m); return m ? m.n : ''; }
/** 付けられるエフェクトか：色補正・ぼかしなどは映像・画像と調整レイヤー、動きは映像・画像・テロップ（クレジット以外） */
export function canFx(c, id) {
  if (!c || c.type === 'trans') return false;
  var m = c.m && M(c.m), pic = c.type === 'media' && m && (m.k === '映像' || m.k === '画像');
  if (id.indexOf('mo:') === 0 || id === 'mb') return pic || c.type === 'title' && c.st !== 'credit';
  var tit = c.type === 'title' && c.st !== 'credit';
  /* テロップには、凸エッジ以外のスタイルと、色補正・ぼかし・周辺を暗くを付けられる（縁取りは文字のふち、グラデーションは文字の色） */
  if (id.indexOf('st:') === 0) return pic || tit;
  if (id.indexOf('ti:') === 0 || id.indexOf('to:') === 0) return tit;
  if (id === 'chroma' || id === 'icomp') return pic;
  if (id === 'seg') { var sm = c.type === 'media' && M(c.m); return segReady() && !!sm && (sm.k === '映像' || sm.k === '画像') && aiSrcOk(sm); }
  if (id === 'face') { var fm = c.type === 'media' && M(c.m); return faceReady() && !!fm && (fm.k === '映像' || fm.k === '画像') && aiSrcOk(fm); }
  if (id.indexOf('tr:') === 0) return !!(HOST && HOST.track) && isVideoClip(c);
  if (id === 'glow' || id === 'flash' || id === 'dclip' || id === 'sharp' || id === 'mono' || id === 'fade') return pic || tit;
  if (id === 'rblur' || id === 'lblur' || id === 'rsz' || id === 'flip' || id === 'loop') return pic || tit;
  return pic || c.type === 'adj' || tit;
}
export function canKf(c) { return kfPropsOf(c).length > 0; }
/** 選んでいるプロパティ（そのクリップで選べないものなら最初のもの） */
export function curProp(c) { var L = kfPropsOf(c); return L.indexOf(S.kfProp) >= 0 ? S.kfProp : L[0] || 'scale'; }
/** キーフレームを付けられるプロパティ（調整レイヤーは、範囲があるときの位置だけ） */
export function kfPropsOf(c) { if (!c) return []; if (c.type === 'media' || c.type === 'title' && c.st !== 'credit') return KF_PROPS.slice().concat(fxKfKeys(c)); if (c.type === 'adj' && ((c.maskW != null && c.maskW < 100) || (c.maskH != null && c.maskH < 100))) return ['x', 'y', 'rot', 'maskW', 'maskH']; return []; }

/* 左：エフェクトの一覧 */
function libPanel(c) {
  var q = (S.fxq || '').trim();
  return fxLib().map(function (g) {
    var items = g[1].filter(function (e) { return !q || e[1].indexOf(q) >= 0; });
    if (!items.length) return '';
    var closed = !!S.fxClosed[g[0]] && !q;
    return '<button' + A('fxg', g[0]) + ' aria-expanded="' + !closed + '" style="width:100%;height:30px;display:flex;align-items:center;gap:10px;padding:0 16px;border:0;border-top:1px solid var(--dv);border-bottom:1px solid var(--dv);background:var(--bg2);color:var(--tx2)">' + (closed ? TRI.rr : TRI.d) + '<span>' + h(g[0]) + '</span></button>' +
      (closed ? '' : items.map(function (e) {
        var ok = canFx(c, e[0]);
        return '<div class="li' + (S.fx === e[0] ? ' selr' : '') + '" role="button" tabindex="0"' + A('fxApply', e[0]) + ' title="' + h(ok ? e[1] + ' を適用' : 'このクリップには適用できません') + '" style="display:flex;align-items:center;gap:10px;height:34px;padding:0 16px' + (ok ? '' : ';opacity:.45') + '"><span style="width:24px;height:24px;border-radius:3px;background:' + e[2] + ';border:1px solid var(--bd2);flex:none"></span><span>' + h(e[1]) + '</span></div>';
      }).join(''));
  }).join('');
}

/* 拡大・スクロール */
export function fxView() { var v = S.fxv || (S.fxv = { z: 1, o: 0 }); v.z = Math.max(1, Math.min(200, v.z || 1)); v.o = Math.max(0, Math.min(1 - 1 / v.z, v.o || 0)); return v; }
/** 拡大率を変える。at（0〜1、見えている範囲の中の位置）を動かさない */
export function fxZoom(f, at) { if (at == null) { var tl = document.querySelector('[data-fxtl]'); if (tl) { var q = (S.t.edit - +tl.dataset.s) / Math.max(0.01, +tl.dataset.e - +tl.dataset.s); if (q >= 0 && q <= 1) at = q; } } var v = fxView(), w0 = 1 / v.z, p = v.o + w0 * (at == null ? 0.5 : at); v.z = Math.max(1, Math.min(200, v.z * f)); v.o = p - (1 / v.z) * (at == null ? 0.5 : at); fxView(); draw(); }
export function fxScroll(d) { var v = fxView(); v.o += d / v.z; fxView(); draw(); }
/* 中：クリップの長さのタイムライン。行はプロパティごと、◇はキーフレーム */
function kfTimeline(c) {
  if (!c) return '<div class="tl" style="display:flex;align-items:center;justify-content:center"><span class="mu">クリップがありません</span></div>';
  /* 見えている範囲（拡大・スクロール）：S.fxv = { z 拡大率（1 でクリップ全体）, o 左端（クリップの長さに対する割合） } */
  if (S.fxvC !== c.id) { S.fxv = { z: 1, o: 0 }; S.fxvC = c.id; S.fxvy = 0; }
  var ca = c.start, cb = cEnd(c), clen = Math.max(0.01, cb - ca), vw = fxView(), a = ca + vw.o * clen, len = clen / vw.z, b = a + len;
  /* 両方を表示：上のタイムラインと同じ範囲・同じ目盛り（見えている横幅と、左のスクロール位置から） */
  var SW = 0;
  if (tlMode() === 'split') { var bd = document.querySelector('[data-tlwrap] [data-body]'), pps = S.pps || 10; SW = bd ? bd.clientWidth : 700; a = (bd ? bd.scrollLeft : S.tlx || 0) / pps; len = Math.max(0.01, SW / pps); b = a + len; }
  var pct = function (t) { return (t - a) / len * 100; };
  var oy = S.fxvy || 0, y = 36 - oy, hd = '<div class="hd tch" data-time="fx">' + tc(S.t.edit) + '</div>', ar = '', ru = '<div class="ru"></div>', props = kfPropsOf(c), cur = curProp(c);
  for (var i = 0; i <= 4; i++) ru += '<div class="rl" style="left:' + (i * 25) + '%">' + tc(a + len * i / 4) + '</div>';
  props.forEach(function (p) {
    var on = p === cur, hgt = on ? 64 : 28, L = kfList(c, p) || [];
    hd += '<div class="hd" style="top:' + y + 'px;height:' + hgt + 'px' + (on ? ';color:var(--ac)' : '') + '" role="button" tabindex="0"' + A('kfProp', p) + '><span>' + h(KF_LABEL[p]) + '</span></div>';
    ar += '<div class="lane" data-kfarea="' + p + '" style="top:' + y + 'px;height:' + hgt + 'px"></div>';
    /* 値の線（クリップの長さを 80 に分けて計算）。選んでいないプロパティも、細い行に薄い色で描く */
    if (L.length) {
      var lo = Infinity, hi = -Infinity, pts = [];
      for (var k = 0; k <= 80; k++) { var t = Math.max(ca, Math.min(cb, a + len * k / 80)), v = valueAt(c, p, t); pts.push([k / 80 * 100, v]); lo = Math.min(lo, v); hi = Math.max(hi, v); }
      if (hi - lo < 1e-6) { hi += 1; lo -= 1; }
      ar += '<svg style="position:absolute;left:0;top:' + (y + (on ? 6 : 4)) + 'px;width:100%;height:' + (hgt - (on ? 12 : 8)) + 'px;pointer-events:none" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><polyline fill="none" stroke="' + (on ? 'var(--ac)' : 'var(--tx2)') + '" stroke-opacity="' + (on ? 1 : 0.7) + '" stroke-width="' + (on ? 1.5 : 1.2) + '" vector-effect="non-scaling-stroke" points="' + pts.map(function (q) { return q[0].toFixed(2) + ',' + (100 - (q[1] - lo) / (hi - lo) * 100).toFixed(2); }).join(' ') + '"/></svg>';
    }
    L.forEach(function (k, j) {
      var T0 = ca + (k.t - c.in), at = Math.abs(T0 - S.t.edit) < 0.02;
      ar += '<div class="kd' + (kfIsSel(c, p, k.t) ? ' sel' : '') + '" data-kfd="' + p + '|' + j + '" title="' + h(KF_LABEL[p]) + '　' + tc(T0) + '　' + (+k.v.toFixed(2)) + '" style="left:' + pct(T0) + '%;top:' + (y + hgt / 2 - 6) + 'px;cursor:ew-resize">' + diamond(at) + '</div>';
    });
    y += hgt + 4;
  });
  var tot = y + oy - 36;
  if (!props.length) ar += '<div class="mu" style="position:absolute;left:16px;top:48px">このクリップにはキーフレームを付けられません</div>';
  var ph0 = pct(S.t.edit);
  var phs = 'left:' + ph0 + '%' + (ph0 < -0.01 || ph0 > 100.01 ? ';display:none' : '');
  ar += '<div class="phl" data-fxhead data-a="' + a + '" data-b="' + b + '" style="' + phs + '"></div><div class="phk" data-fxhead data-a="' + a + '" data-b="' + b + '" style="' + phs + '"></div>';
  /* 下のスクロールバー（つまみの幅が見えている割合） */
  var sb = vw.z > 1.0001 ? '<div class="fxsb" data-fxsb><i style="left:' + (vw.o * 100) + '%;width:' + (100 / vw.z) + '%"></i></div>' : '';
  return '<div class="tl" data-fxtl data-h="' + tot + '" data-s="' + a + '" data-e="' + b + '">' + hd + '<div class="ar" data-fxar style="overflow:hidden' + (SW ? ';right:auto;width:' + SW + 'px' : '') + '">' + ru + ar + '</div>' + sb + '</div>';
}

/* キーフレームの操作の列 */
function kfBar(c) {
  var ok = canKf(c), p = curProp(c), i = ok ? kfIndex(c, p, srcTime(c, S.t.edit)) : -1, k = i >= 0 ? kfList(c, p)[i] : null, e = k ? k.e || 'linear' : null;
  var dis = ok ? '' : ' disabled';
  var mode = function (v, l, aria) { return '<button class="b s' + (e === v ? ' on' : '') + '"' + A('kfEase', v) + (k ? '' : ' disabled') + ' aria-label="' + aria + '" title="' + aria + '">' + l + '</button>'; };
  return '<div class="row kfbar" style="height:40px;flex:none;gap:6px;padding:0 12px;border-bottom:1px solid var(--dv)"><span style="font-weight:500;margin-right:4px;white-space:nowrap">キーフレーム</span>' +
    '<button class="b s" aria-label="前のキーフレーム" title="前のキーフレーム"' + A('kfPrev') + dis + '>' + TRI.l + '</button>' +
    '<button class="b s' + (k ? ' on' : '') + '" aria-label="キーフレームを追加／削除" title="キーフレームを追加／削除"' + A('kfToggle') + dis + '>' + diamond(!!k) + '追加／削除</button>' +
    '<button class="b s" aria-label="次のキーフレーム" title="次のキーフレーム"' + A('kfNext') + dis + '>' + TRI.r + '</button><span class="vsep"></span>' +
    mode('linear', 'リニア', '一定の速さで変える') + mode('ease', 'ベジェ', '始めと終わりをゆっくり') + mode('hold', '停止', '次のキーフレームまで変えない') + '<span class="vsep"></span>' +
    mode('in', 'イン', 'だんだん速く') + mode('out', 'アウト', 'だんだん遅く') +
    '<span class="vsep"></span><label class="row" style="gap:6px;white-space:nowrap"><span>繰り返し</span><input class="inp" type="number" min="0" step="0.1" data-in="kfRep" value="' + (c && +c.kfRep > 0 ? +c.kfRep : '') + '" placeholder="なし" aria-label="繰り返しの周期（秒）" style="width:64px;height:26px"' + dis + '><span class="mu">秒</span></label>' +
    '<span class="grow"></span><select class="inp" data-in="kfProp" aria-label="対象プロパティ" style="height:26px"' + dis + '>' + kfPropsOf(c).map(function (q) { return '<option value="' + q + '"' + (q === p ? ' selected' : '') + '>' + KF_LABEL[q] + '</option>'; }).join('') + '</select>' +
    btn('すべて外す', 'kfClear', '', 's', 'このプロパティのキーフレームをすべて外す') + '</div>';
}
/* 両方を表示のとき：キーフレームの操作は、キーフレーム欄の左の縦の帯（アイコン）と、見出しの右に置く */
function kfRail(c) {
  var ok = canKf(c), p = curProp(c), i = ok ? kfIndex(c, p, srcTime(c, S.t.edit)) : -1, k = i >= 0 ? kfList(c, p)[i] : null, e = k ? k.e || 'linear' : null;
  var b = function (act, v, icon, label, on, dis) { return '<button class="kfr' + (on ? ' on' : '') + '" aria-label="' + label + '" title="' + label + '"' + (on != null ? ' aria-pressed="' + !!on + '"' : '') + A(act, v) + (dis ? ' disabled' : '') + '>' + icon + '</button>'; };
  var mode = function (v, icon, label) { return b('kfEase', v, ic(icon, 16), label, e === v, !k); };
  return '<div class="kfrail">' + b('kfPrev', '', TRI.l, '前のキーフレーム', null, !ok) + b('kfToggle', '', diamond(!!k), 'キーフレームを追加／削除', null, !ok).replace('class="kfr"', 'class="kfr' + (k ? ' key' : '') + '"') + b('kfNext', '', TRI.r, '次のキーフレーム', null, !ok) +
    '<span class="hs"></span>' + mode('linear', 'ezLin', 'リニア：一定の速さで変える') + mode('ease', 'ezBez', 'ベジェ：始めと終わりをゆっくり') + mode('hold', 'ezHold', '停止：次のキーフレームまで変えない') + mode('in', 'ezIn', 'イン：だんだん速く') + mode('out', 'ezOut', 'アウト：だんだん遅く') + '</div>';
}
function kfTitleTools(c) {
  var ok = canKf(c), p = curProp(c), dis = ok ? '' : ' disabled';
  return '<select class="inp" data-in="kfProp" aria-label="対象プロパティ"' + dis + '>' + kfPropsOf(c).map(function (q) { return '<option value="' + q + '"' + (q === p ? ' selected' : '') + '>' + KF_LABEL[q] + '</option>'; }).join('') + '</select>' +
    '<label class="row" style="gap:4px"><span>繰り返し</span><input class="inp" type="number" min="0" step="0.1" data-in="kfRep" value="' + (c && +c.kfRep > 0 ? +c.kfRep : '') + '" placeholder="なし" aria-label="繰り返しの周期（秒）" style="width:52px"' + dis + '><span class="mu">秒</span></label>' +
    '<button class="b s" aria-label="このプロパティのキーフレームをすべて外す" title="このプロパティのキーフレームをすべて外す"' + A('kfClear') + dis + '>すべて外す</button>';
}

/* 人物の切り抜き（映像・画像のクリップ）：マスクを作り、掛け方を選ぶ */
function segForm(c) {
  var run = SEG.job && SEG.job.cid === c.id, has = !!(c.sg && c.sg.f), mode = dv(c, 'sgM') || 'blur', ok = aiHas('hseg');
  return '<div class="fg"><span>マスク</span><span class="row" style="gap:8px;min-width:0">' +
      (run ? '<span class="prog" style="flex:1"><i data-segbar style="width:' + Math.round(SEG.job.p * 100) + '%"></i></span>' + btn('中止', 'segStop', '', 's') :
       !ok ? '<span class="mu">未インストール</span>' + btn('環境設定', 'segPrefs', '', 's') :
       (has ? '<span class="t-ok">作成済み</span>' : '<span class="mu">なし</span>') + btn(has ? '作り直す' : '人物を探す', 'segGo', '', 's')) + '</span></div>' +
    (has && !run ? aiRecord(c.sg.ai) : '') +
    '<div class="fg"><span>掛け方</span><select class="inp" data-in="fxSel" data-cid="' + c.id + '" data-k="sgM" aria-label="人物の切り抜きの掛け方">' + SEG_MODES.map(function (x) { return '<option value="' + x[0] + '"' + (mode === x[0] ? ' selected' : '') + '>' + x[1] + '</option>'; }).join('') + '</select></div>' +
    (mode === 'blur' || mode === 'dark' ? numRow('強さ', c, 'sgA') : '') +
    '<div class="fg"><span>反転</span><label class="row" style="gap:6px;cursor:pointer"><input type="checkbox" data-in="fxChk" data-cid="' + c.id + '" data-k="sgI"' + (+c.sgI ? ' checked' : '') + ' aria-label="人物の側に掛ける">人物の側に掛ける</label></div>';
}

/* 顔を隠す：顔を探し、全員か選んだ顔に掛ける。顔の番号はプレビューの枠と同じ */
function faceForm(c) {
  var run = FACE.job && FACE.job.cid === c.id, has = !!(c.fc && c.fc.j), mode = dv(c, 'fcM') || 'mosaic', ok = aiHas('yunet'), L = has ? c.fc.faces || [] : [], sel = c.fcSel || [], ft = c.fcT === 'sel' ? 'sel' : 'all';
  return '<div class="fg"><span>顔</span><span class="row" style="gap:8px;min-width:0">' +
      (run ? '<span class="prog" style="flex:1"><i data-facebar style="width:' + Math.round(FACE.job.p * 100) + '%"></i></span>' + btn('中止', 'faceStop', '', 's') :
       !ok ? '<span class="mu">未インストール</span>' + btn('環境設定', 'segPrefs', '', 's') :
       (has ? '<span class="t-ok">' + L.length + ' 人</span>' : '<span class="mu">なし</span>') + btn(has ? '探し直す' : '顔を探す', 'faceGo', '', 's')) + '</span></div>' +
    (has && !run ? aiRecord(c.fc.ai) : '') +
    (has && L.length ? '<div class="fg"><span>対象</span><span class="seg">' + [['all', '全員'], ['sel', '選んだ顔']].map(function (x) { return btn(x[1], 'faceT', x[0], 's' + (ft === x[0] ? ' on' : '')); }).join('') + '</span></div>' +
      (ft === 'sel' ? '<div class="fg"><span>選んだ顔</span><span class="row" style="gap:4px;flex-wrap:wrap">' + L.map(function (q) { return btn(String(q.id), 'facePick', String(q.id), 's' + (sel.indexOf(q.id) >= 0 ? ' on' : ''), '顔 ' + q.id); }).join('') + '</span></div>' : '') : '') +
    '<div class="fg"><span>隠し方</span><select class="inp" data-in="fxSel" data-cid="' + c.id + '" data-k="fcM" aria-label="顔の隠し方">' + FACE_MODES.map(function (x) { return '<option value="' + x[0] + '"' + (mode === x[0] ? ' selected' : '') + '>' + x[1] + '</option>'; }).join('') + '</select></div>' +
    (mode === 'fill' ? colorRow('色', c, 'fcC') : numRow('強さ', c, 'fcA')) +
    (has && L.length ? stampRows() : '');
}
/* スタンプ：画像を選び、目・口・鼻・顔に置く */
function stampRows() {
  var imgs = P.media.filter(function (m) { return m.k === '画像'; }), cur = imgs.some(function (m) { return m.id === S.stampM; }) ? S.stampM : imgs.length ? imgs[0].id : '', part = S.stampP || 'eyes';
  return '<div class="fg"><span>スタンプ</span>' + (imgs.length ? '<select class="inp" data-in="stampM" aria-label="スタンプの画像">' + imgs.map(function (m) { return '<option value="' + h(m.id) + '"' + (m.id === cur ? ' selected' : '') + '>' + h(m.n) + '</option>'; }).join('') + '</select>' : '<span class="mu">画像がありません</span>') + '</div>' +
    '<div class="fg"><span>位置</span><span class="seg">' + STAMP_PARTS.map(function (x) { return btn(x[1], 'stampP', x[0], 's' + (part === x[0] ? ' on' : '')); }).join('') + '</span></div>' +
    (imgs.length ? '<div class="row" style="gap:6px">' + btn('スタンプを置く', 'stampGo', cur, 's') + '</div>' : '');
}

/* トラッキング（デスクトップ版・映像のクリップ）：囲む → 追う → 追従させる・隠す */
function trackForm(c) {
  if (c.trM && S.trMethod !== c.trM && !(TRK.job && TRK.job.cid === c.id)) S.trMethod = c.trM;
  var run = TRK.job && TRK.job.cid === c.id, L = c.track && c.track.pts || [], has = L.length > 1, box = S.trBox && S.trBox.cid === c.id;
  var range = has ? tc(c.start + (L[0][0] - c.in)) + '〜' + tc(c.start + (L[L.length - 1][0] - c.in)) : '';
  var others = P.clips.filter(function (x) { var t = T(x.tr); return x !== c && t && t.kind === 'v' && x.type !== 'adj' && x.start < cEnd(c) && cEnd(x) > c.start; });
  var name = function (x) { return x.type === 'title' ? 'テロップ：' + String(x.label || '').split('\n')[0] : (M(x.m) || {}).n || x.id; };
  return '<div style="display:flex;flex-direction:column;gap:8px;padding:4px 0">' +
    '<div class="row" style="gap:6px;flex-wrap:wrap">' + btn('範囲を囲む', 'trSel', '', 's' + (S.trSel ? ' on' : ''), 'プレビューで追跡する対象を囲む') + (box ? '<span class="t-ok">囲みました</span>' : '') + '</div>' +
    /* 追い方：標準（追加の部品なし）か、AI（ViT。環境設定でインストール） */
    '<div class="fg"><span>方式</span><select class="inp" data-in="trMethod" aria-label="追い方"><option value="std"' + (S.trMethod !== 'vit' ? ' selected' : '') + '>標準</option><option value="vit"' + (S.trMethod === 'vit' ? ' selected' : '') + (aiHas('vit') ? '' : ' disabled') + '>AI（ViT）' + (aiHas('vit') ? '' : '：環境設定でインストール') + '</option>' +
      '<option value="det"' + (S.trMethod === 'det' ? ' selected' : '') + (detModels().length ? '' : ' disabled') + '>AI（物を見つけて追う）' + (detModels().length ? '' : '：環境設定でインストール') + '</option></select></div>' +
    /* 物を見つけて追う：モデルを選び、「対象を探す」で見つけたものを、プレビューで押して選ぶ */
    (S.trMethod === 'det' && detModels().length ? '<div class="fg"><span>モデル</span><select class="inp" data-in="trDetModel" aria-label="物を見つけるモデル">' + detModels().map(function (x) { return '<option value="' + x[0] + '"' + (detModel() === x[0] ? ' selected' : '') + '>' + x[1] + '</option>'; }).join('') + '</select></div>' +
      '<div class="row" style="gap:6px;flex-wrap:wrap">' + btn('対象を探す', 'trFind', '', 's' + (S.trFinding ? ' on' : '')) + (S.trDets && S.trDets.cid === c.id ? '<span class="t-ac">' + S.trDets.list.length + ' 個。追うものを押してください</span>' : S.trBox && S.trBox.cid === c.id && S.trCls != null ? '<span class="t-ok">選びました：' + h(S.trClsName || '') + '</span>' : '') + '</div>' : '') +
    /* 追う形と、大きさ・向きも追うか */
    '<div class="fg"><span>形</span><span class="seg">' + [['rect', '四角'], ['ellipse', '楕円']].map(function (x) { return btn(x[1], 'trShape', x[0], 's' + (trShape(c) === x[0] ? ' on' : '')); }).join('') + '</span></div>' +
    '<div class="fg"><span>大きさ・回転</span><label class="row" style="gap:6px;cursor:pointer"><input type="checkbox" data-in="trPose"' + (S.trPose !== false ? ' checked' : '') + ' aria-label="大きさ・回転も追う">追う</label></div>' +
    '<div class="row" style="gap:6px">' + btn(TRI.l + '後方へ', 'trGo', 'back', 's', '後方へ追跡') + btn('止める', 'trStop', '', 's') + btn('前方へ' + TRI.r, 'trGo', 'fwd', 's', '前方へ追跡') + '</div>' +
    (run ? '<div class="row" style="gap:8px"><span class="prog" style="flex:1"><i data-trbar style="width:' + Math.round(TRK.job.p * 100) + '%"></i></span><span class="t-ac">追跡中</span></div>' :
      '<div class="fg"><span>状態</span><span>' + (has ? '<span class="t-ok">追跡済み</span>　' + range : '<span class="mu">なし</span>') + '</span></div>') +
    (has ? '<div class="fg"><span>追従先</span><select class="inp" data-in="trTarget" aria-label="追従させるクリップ"><option value="">選ぶ…</option>' + others.map(function (x) { return '<option value="' + x.id + '"' + (S.trTarget === x.id ? ' selected' : '') + '>' + h(name(x)) + '</option>'; }).join('') + '</select></div>' +
      /* 範囲にエフェクト：エフェクトと、内側・外側を選んで掛ける */
      '<div class="fg"><span>範囲に掛ける</span><span class="row" style="gap:6px;min-width:0"><select class="inp" data-in="trFx" aria-label="範囲に掛けるエフェクト" style="flex:1;min-width:0">' + TR_FX.map(function (x) { return '<option value="' + x[0] + '"' + ((S.trFx || 'mosaic') === x[0] ? ' selected' : '') + '>' + x[1] + '</option>'; }).join('') + '</select>' +
        '<label class="row" style="gap:4px;cursor:pointer;white-space:nowrap"><input type="checkbox" data-in="trOut"' + (S.trOut ? ' checked' : '') + ' aria-label="範囲の外側に掛ける">外側</label>' + btn('掛ける', 'trHide', '', 's') + '</span></div>' +
      '<div class="fg"><span>追従</span><label class="row" style="gap:6px;cursor:pointer"><input type="checkbox" data-in="trFollowPose"' + (S.trFollowPose !== false ? ' checked' : '') + ' aria-label="大きさ・回転も追従させる">大きさ・回転も</label></div>' +
      '<div class="row" style="gap:6px;flex-wrap:wrap;justify-content:flex-end">' + btn('追従させる', 'trFollow', '', 's') + btn('追跡を消す', 'trClear', '', 's') + '</div>' : '') + '</div>';
}

/* 下の段：キーフレームのタイムライン（kf）・通常のタイムライン（tl）・両方を上下に（split）。右上のアイコンで切り替える */
/** 上のタイムラインを動かしたとき（スクロール・拡大）：下のキーフレームを同じ範囲で描き直す */
var KFR = 0;
export function refreshKfSplit() {
  if (S.page !== 'fx' || tlMode() !== 'split' || KFR) return;
  KFR = requestAnimationFrame(function () { KFR = 0; var el = document.querySelector('.kfnoru [data-fxtl]'); if (el) el.outerHTML = kfTimeline(fxClip()); });
}
export function fxTlMode() { return tlMode(); }
/** キーフレームの側を操作しているか（両方を表示のときは、最後に押した側。タイムラインの側なら、削除・コピーなどはクリップに効く） */
export function kfFocus() { var m = tlMode(); return S.page === 'fx' && m !== 'tl' && (m === 'kf' || S.fxFoc === 'kf'); }
function onFocusDown(e) {
  if (S.page !== 'fx' || !e.target.closest) return;
  if (e.target.closest('[data-tlwrap],.tlbar,.tlfoot')) S.fxFoc = 'tl';
  else if (e.target.closest('.kfnoru,.kfbar,.kfrail,[data-fxtl]')) S.fxFoc = 'kf';
}
function tlMode() { return S.fxTl === 'tl' || S.fxTl === 'split' ? S.fxTl : 'kf'; }
function tlModeBtns() {
  /* 素材の一覧の表示切り替え（リスト・グリッド）と同じ、枠でまとめたボタン */
  var m = tlMode(), b = function (v, label, svg) { return '<button class="b s ico' + (m === v ? ' on' : '') + '" aria-label="' + label + '" title="' + label + '" aria-pressed="' + (m === v) + '"' + A('fxTl', v) + '>' + svg + '</button>'; };
  var sv = function (p) { return '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true">' + p + '</svg>'; };
  return '<span class="seg">' +
    b('kf', 'キーフレーム', sv('<path d="M8 3l4 5-4 5-4-5z"/>')) +
    b('tl', 'タイムライン', sv('<rect x="2" y="3" width="12" height="3"/><rect x="2" y="10" width="8" height="3"/>')) +
    b('split', '両方を表示', sv('<rect x="2" y="2" width="12" height="12"/><path d="M2 8h12"/>')) + '</span>';
}
function lowerArea(c) {
  var m = tlMode(), kf = kfBar(c) + kfTimeline(c), tl = tlPanel(m === 'split');
  if (m === 'kf') return kf;
  if (m === 'tl') return tl;
  /* 両方：上に通常のタイムライン、下にキーフレーム。時刻と目盛りは上のタイムラインのものだけにする */
  /* キーフレームの操作の段は、いちばん上（タイムラインの時刻・目盛りの上） */
  /* 上下の境目をドラッグして、タイムラインとキーフレームの高さの割合を変えられる（panels.ts の fxS） */
  return '<div ' + pvh('fxS', 260, true) + ';flex:none;position:relative;display:flex;flex-direction:column;border-bottom:1px solid var(--ln)">' + tl + vsplitter('fxS') + '</div><div style="flex:1;min-height:0;display:flex">' + kfRail(c) + '<div class="kfnoru" style="flex:1;min-width:0;display:flex;flex-direction:column;overflow:hidden"><div class="kfttl"><span>キーフレーム</span><span class="x">' + h(clipName(c)) + '</span>' + (c ? kfTitleTools(c) : '') + '</div>' + kfTimeline(c) + '</div></div>';
}

/* エフェクトの欄（見出しに ×。drag なら見出しをドラッグして順を変えられる） */
var UNIT_TITLE = { glow: '発光', flash: '閃光', dclip: '斜めクリッピング', sharp: 'シャープ', mono: '単色化', icomp: '画像・動画合成', seg: '人物の切り抜き', face: '顔を隠す', fade: 'フェード', chroma: 'クロマキー', rsz: 'リサイズ', flip: '左右反転', loop: '画像ループ', color: '色補正', fxblur: 'ぼかし・モザイク', rblur: '放射ブラー', lblur: 'レンズブラー', mblur: 'モーションブラー', vig: '周辺を暗く', stBorder: '縁取り', stGrad: 'グラデーション', stBevel: '凸エッジ', stCrop: 'クリッピング', stMask: 'マスク', stShadow: 'シャドー' };
var UNIT_KEYS = { glow: ['glS', 'glR'], flash: ['flA', 'flC'], dclip: ['dcOn', 'dcA', 'dcP', 'dcF'], sharp: ['srA'], mono: ['moS', 'moC'], icomp: ['icM', 'icO', 'icB'], seg: ['sg', 'sgM', 'sgA', 'sgI'], face: ['fc', 'fcM', 'fcA', 'fcC', 'fcT', 'fcSel'], fade: ['fdI', 'fdO'], chroma: ['ckOn', 'ckC', 'ckT', 'ckB', 'ckSp'], rsz: ['rsOn', 'rsW', 'rsH'], flip: ['flOn', 'flH', 'flV'], loop: ['lpOn', 'lpX', 'lpY', 'lpN'], color: ['ccExp', 'ccCon', 'ccSat', 'ccTemp', 'ccTint', 'ccGam', 'ccLut', 'ccLutAmt'], fxblur: ['fxBlur', 'fxMosaic'], rblur: ['rbA', 'rbX', 'rbY'], lblur: ['lbR'], mblur: ['mb'], vig: ['fxVig'], stBorder: ['bdW', 'bdC', 'bdT', 'bdC2', 'bdAng', 'bdImg'], stGrad: ['grOp', 'grAng', 'grA', 'grB', 'grT', 'grX', 'grY', 'grS', 'grAo', 'grBo'], stBevel: ['bvW', 'bvL'],
  stCrop: ['cpL', 'cpR', 'cpT', 'cpB'], stMask: ['mkS', 'mkX', 'mkY', 'mkW', 'mkH', 'mkF', 'mkInv'], stShadow: ['shOp', 'shX', 'shY', 'shB', 'shC'] };
function unitBody(c, u) {
  switch (u) {
    case 'color': return colorForm(c);
    case 'fxblur': return numRow('ぼかし', c, 'fxBlur') + numRow('モザイク', c, 'fxMosaic');
    case 'vig': return numRow('強さ', c, 'fxVig');
    case 'rblur': return numRow('量', c, 'rbA') + numRow('中心 X', c, 'rbX') + numRow('中心 Y', c, 'rbY');
    case 'lblur': return numRow('半径', c, 'lbR');
    case 'rsz': return numRow('X', c, 'rsW') + numRow('Y', c, 'rsH');
    /* 左右・上下のチェックは 1 行に横に並べる */
    case 'flip': var fc = function (k, label, aria) { return '<label class="row" style="gap:6px;cursor:pointer"><input type="checkbox" data-in="fxChk" data-cid="' + c.id + '" data-k="' + k + '"' + (+dv(c, k) ? ' checked' : '') + ' aria-label="' + aria + '">' + label + '</label>'; };
      return '<div class="fg"><span>反転</span><div class="row" style="gap:84px">' + fc('flH', '左右', '左右に反転') + fc('flV', '上下', '上下に反転') + '</div></div>';
    case 'glow': return numRow('強さ', c, 'glS') + numRow('半径', c, 'glR');
    case 'flash': return numRow('量', c, 'flA') + colorRow('色', c, 'flC');
    case 'dclip': return numRow('角度', c, 'dcA') + numRow('位置', c, 'dcP') + numRow('境界のぼかし', c, 'dcF');
    case 'sharp': return numRow('量', c, 'srA');
    case 'mono': return numRow('強さ', c, 'moS') + colorRow('色', c, 'moC');
    case 'fade': return numRow('イン', c, 'fdI') + numRow('アウト', c, 'fdO');
    case 'icomp': var ms = P.media.filter(function (m) { return (m.k === '画像' || m.k === '映像') && (m.url || m.file); });
      return '<div class="fg"><span>素材</span><select class="inp" data-in="fxSel" data-cid="' + c.id + '" data-k="icM" aria-label="重ねる素材"><option value="">（選ぶ）</option>' + ms.map(function (m) { return '<option value="' + m.id + '"' + (dv(c, 'icM') === m.id ? ' selected' : '') + '>' + h(m.n) + '</option>'; }).join('') + '</select></div>' +
        numRow('不透明度', c, 'icO') + '<div class="fg"><span>合成</span><select class="inp" data-in="fxSel" data-cid="' + c.id + '" data-k="icB" aria-label="合成のしかた">' + IC_MODES.map(function (q) { return '<option value="' + q[0] + '"' + (dv(c, 'icB') === q[0] ? ' selected' : '') + '>' + q[1] + '</option>'; }).join('') + '</select></div>';
    case 'seg': return segForm(c);
    case 'face': return faceForm(c);
    case 'chroma': return colorRow('キーの色', c, 'ckC') + numRow('許容量', c, 'ckT') + numRow('境界のぼかし', c, 'ckB') + numRow('色かぶり除去', c, 'ckSp');
    case 'loop': return numRow('枚数', c, 'lpN') + numRow('ずらし X', c, 'lpX') + numRow('ずらし Y', c, 'lpY');
    case 'mblur': return numRow('シャッター角', c, 'mb');
    case 'stBorder': var bt = dv(c, 'bdT'), imgs = P.media.filter(function (m) { return m.k === '画像' && m.url; });
      return numRow('太さ', c, 'bdW') +
        '<div class="fg"><span>塗り</span><select class="inp" data-in="fxSel" data-cid="' + c.id + '" data-k="bdT" aria-label="縁取りの塗り">' + [['color', '単色'], ['grad', 'グラデーション'], ['image', '画像']].map(function (x) { return '<option value="' + x[0] + '"' + (bt === x[0] ? ' selected' : '') + '>' + x[1] + '</option>'; }).join('') + '</select></div>' +
        (bt === 'image' ? '<div class="fg"><span>画像</span><select class="inp" data-in="fxSel" data-cid="' + c.id + '" data-k="bdImg" aria-label="縁取りの画像"><option value="">（選ぶ）</option>' + imgs.map(function (m) { return '<option value="' + m.id + '"' + (dv(c, 'bdImg') === m.id ? ' selected' : '') + '>' + h(m.n) + '</option>'; }).join('') + '</select></div>' + (imgs.length ? '' : '<div class="mu" style="padding:2px 0 6px">画像の素材がありません</div>') :
         bt === 'grad' ? colorRow('始まりの色', c, 'bdC') + colorRow('終わりの色', c, 'bdC2') + numRow('角度', c, 'bdAng') : colorRow('色', c, 'bdC'));
    case 'stShadow': return numRow('不透明度', c, 'shOp') + numRow('ずれ X', c, 'shX') + numRow('ずれ Y', c, 'shY') + numRow('ぼかし', c, 'shB') + colorRow('色', c, 'shC');
    case 'stCrop': return numRow('左', c, 'cpL') + numRow('右', c, 'cpR') + numRow('上', c, 'cpT') + numRow('下', c, 'cpB');
    case 'stMask': return '<div class="fg"><span>形</span><select class="inp" data-in="fxSel" data-cid="' + c.id + '" data-k="mkS" aria-label="マスクの形">' + [['rect', '四角'], ['ellipse', '円']].map(function (x) { return '<option value="' + x[0] + '"' + (c.mkS === x[0] ? ' selected' : '') + '>' + x[1] + '</option>'; }).join('') + '</select></div>' +
      numRow('中心 X', c, 'mkX') + numRow('中心 Y', c, 'mkY') + numRow('幅', c, 'mkW') + numRow('高さ', c, 'mkH') + numRow('境界のぼかし', c, 'mkF') +
      '<div class="fg"><span>反転</span><input type="checkbox" data-in="fxChk" data-cid="' + c.id + '" data-k="mkInv"' + (+c.mkInv ? ' checked' : '') + ' aria-label="マスクを反転" style="justify-self:start"></div>';
    case 'stGrad': var gt = dv(c, 'grT');
      return '<div class="fg"><span>種類</span><select class="inp" data-in="fxSel" data-cid="' + c.id + '" data-k="grT" aria-label="グラデーションの種類">' + [['linear', '線形'], ['radial', '円形']].map(function (x) { return '<option value="' + x[0] + '"' + (gt === x[0] ? ' selected' : '') + '>' + x[1] + '</option>'; }).join('') + '</select></div>' +
        numRow('不透明度', c, 'grOp') + (gt === 'radial' ? '' : numRow('角度', c, 'grAng')) + numRow('中心 X', c, 'grX') + numRow('中心 Y', c, 'grY') + numRow('広がり', c, 'grS') +
        colorRow('始まりの色', c, 'grA') + numRow('始まりの不透明度', c, 'grAo') + colorRow('終わりの色', c, 'grB') + numRow('終わりの不透明度', c, 'grBo');
    case 'stBevel': return numRow('幅', c, 'bvW') + numRow('光の強さ', c, 'bvL');
  }
  return '';
}
function unitSec(c, key, drag) {
  /* 2 つ目からは、値を c.fxx に持つ（欄の id は 'クリップ::鍵'）。見出しは「シャドー 2」など */
  var u = baseOf(key), n = key.split('~')[1], host = n ? Object.assign({ id: c.id + '::' + key, type: c.type }, c.fxx[key]) : c, title = UNIT_TITLE[u] + (n ? ' ' + n : '');
  var html = fsec(n ? 'fx_' + key : u === 'vig' ? 'fxvig' : u, title, null, unitBody(host, u), 1);
  html = html.replace('</button>', '</button><button class="ib fxx" aria-label="' + title + 'を外す" title="外す"' + A('fxOff', n ? host.id + '|' : c.id + '|' + UNIT_KEYS[u].join(',')) + '>' + ic('close', 12) + '</button>');
  return html.replace('<div class="fs">', '<div class="fs" data-fxu="' + key + '"' + (drag ? ' data-fxdrag' : '') + '>');
}

/* 右：エフェクトコントロール */
function controls(c) {
  if (!c) return '<div class="mu" style="padding:16px">再生ヘッドの位置にクリップがありません</div>';
  var m = c.m && M(c.m), pic = c.type === 'media' && m && (m.k === '映像' || m.k === '画像'), out = '';
  /* インスペクタの項目（クリップ・テロップの文字・図形・音量・台本行・クリップの色など）。ここで別に出すもの（モーション・アニメーション・背景・範囲・色補正・開始トランジション）は除く */
  var skip = { motion: 1, tanim: 1, tbg: 1, mask: 1, color: 1 }, ins = inspectorSecs(c), insTop = '', insEnd = '';
  if (c.type !== 'trans') skip.trans = 1;
  ins.forEach(function (q) { if (skip[q.key]) return; if (q.key === 'clip' || q.key === 'shape' || q.key === 'trans') insTop += q.html; else insEnd += q.html; });
  /* 複数を選んでいるとき（テロップ以外）は、インスペクタと同じまとめだけ */
  if (S.sel.length > 1 && !multiTitles() && !(S.sel.length === 2 && C(S.sel[0]) && C(S.sel[0]).link && C(S.sel[0]).link === (C(S.sel[1]) || {}).link)) return insTop + insEnd;
  out += insTop;
  /* トラッキング：左の一覧から付けたもの（trM）か、追跡の結果があるときだけ。× で外す（結果も消す） */
  if (HOST && HOST.track && isVideoClip(c) && (c.trM || c.track)) out += fsec('track', 'トラッキング', null, trackForm(c), 1).replace('</button>', '</button><button class="ib fxx" aria-label="トラッキングを外す" title="外す"' + A('trOff', c.id) + '>' + ic('close', 12) + '</button>');
  if (c.type === 'adj') out += fsec('mask', '範囲', null, maskForm(c), 1);
  if (c.type === 'title' && c.st !== 'credit') out += fsec('tanim', 'アニメーション', null, titleAnimForm(c), 1);
  if (c.type === 'title' && c.st !== 'credit' && c.st !== 'shape') out += fsec('tbg', '背景', null, titleBgForm(c), 1);
  if (c.type !== 'adj' && canKf(c)) out += fsec('fxmotion', 'モーション', null, c.type === 'title' && !isShape(c) ? titleMotion(c) : motionForm(c), 1);
  var tit = c.type === 'title' && c.st !== 'credit';
  if (pic || tit || c.type === 'adj') {
    /* 付けているエフェクトだけ、掛ける順に出す（見出しをドラッグして順を変える。× で外す） */
    if (c.type === 'adj') out += fsec('color', '色補正', null, colorForm(c), 1);
    else activeOrder(c, hasColor(c)).forEach(function (u) { out += unitSec(c, u, true); });
  }
  var tq = c.type === 'media' && trPairs().filter(function (q) { return q.b === c; })[0];
  if (tq) out += fsec('tin', '開始トランジション', null, tq ? '<div class="fg"><span>種類</span><select class="inp" data-in="trk" aria-label="トランジションの種類">' + TRANSITIONS.map(function (x) { return '<option value="' + x.id + '"' + (x.id === tq.k ? ' selected' : '') + '>' + h(x.name) + '</option>'; }).join('') + '</select></div>' + numRow('長さ', c, 'xd') + '<div class="row" style="justify-content:flex-end;padding-top:8px">' + btn('外す', 'trDel', c.id, 's') + '</div>' : '<div class="mu" style="padding:6px 0">なし</div>', 1);
  /* 色補正を付けていない映像・画像も、インスペクタと同じく色補正を変えられるように */
  if (pic && !hasColor(c)) out += fsec('color', '色補正', null, colorForm(c), 1);
  out += insEnd;
  return out;
}

/* 拡大・スクロール：Ctrl（Mac は ⌘）＋ホイールで拡大・縮小（ポインターの位置を中心に）。Shift＋ホイール・横のスクロールで左右に動かす */
var WQ = 0;
function onWheel(e) {
  if (S.page !== 'fx') return;
  var tl = e.target.closest && e.target.closest('[data-fxtl]'); if (!tl) return;
  var ar = tl.querySelector('[data-fxar]'); if (!ar) return;
  if (e.ctrlKey || e.metaKey) { e.preventDefault(); var r = ar.getBoundingClientRect(); fxZoom(wheelZoom(e), Math.max(0, Math.min(1, (e.clientX - r.left) / r.width))); return; }
  var dx = wheelPx(e, e.deltaX), dy = wheelPx(e, e.deltaY);
  if (e.shiftKey && !dx) { dx = dy; dy = 0; }
  e.preventDefault();
  /* 縦：プロパティの行を上下に（はみ出しているときだけ）。横：拡大しているときに左右に */
  if (dy && Math.abs(dy) >= Math.abs(dx)) {
    var tot = +tl.dataset.h || 0, vis = tl.clientHeight - 36 - (tl.querySelector('[data-fxsb]') ? 10 : 0), mx = Math.max(0, tot - vis), o = Math.max(0, Math.min(mx, (S.fxvy || 0) + dy / (tl.getBoundingClientRect().height / Math.max(1, tl.offsetHeight))));
    if (o !== (S.fxvy || 0)) { S.fxvy = o; if (!WQ) WQ = requestAnimationFrame(function () { WQ = 0; draw(); }); }
    return;
  }
  if (!dx || fxView().z <= 1.0001) return;
  var w = ar.getBoundingClientRect().width || 1; fxScroll(dx / w);
}
/* スクロールバー：つまみを左右にドラッグ。バーの空いた所を押すと、そこへ動く */
function onBarDown(e) {
  var sb = e.target.closest && e.target.closest('[data-fxsb]'); if (!sb || e.button !== 0) return;
  e.preventDefault(); e.stopPropagation();
  var r = sb.getBoundingClientRect(), v = fxView(), th = e.target.tagName === 'I';
  if (!th) { v.o = (e.clientX - r.left) / r.width - 0.5 / v.z; fxView(); draw(); }
  var x0 = e.clientX, o0 = fxView().o;
  var mv = function (ev) { v.o = o0 + (ev.clientX - x0) / r.width; fxView(); draw(); };
  var up = function () { removeEventListener('pointermove', mv); removeEventListener('pointerup', up); };
  addEventListener('pointermove', mv); addEventListener('pointerup', up);
}
/* 読み込んだときの準備。元のファイルの順番を守るため、main.ts が順に呼ぶ */
/* クリップの長さのタイムライン：押した位置へ再生ヘッドを動かす（そのまま左右に動かせる）。◇は左右にドラッグでキーフレームの時刻を変える */
function onDown(e) {
  if (S.page !== 'fx' || e.button !== 0) return;
  var ar = e.target.closest && e.target.closest('[data-fxar]'); if (!ar) return;
  var tl = ar.closest('[data-fxtl]'), a = +tl.dataset.s, b = +tl.dataset.e, r = ar.getBoundingClientRect(), c = fxClip(); if (!c) return;
  var fr = frameSec() || 1 / 30, tAt = function (x) { return a + (b - a) * Math.max(0, Math.min(1, (x - r.left) / r.width)); };
  e.preventDefault();
  var d = e.target.closest('[data-kfd]'), moved = false, x0 = e.clientX;
  if (d) {
    var q = d.dataset.kfd.split('|'), p = q[0], j = +q[1], L = c.kf && c.kf[p], k = L && L[j]; if (!k) return;
    /* 選んでいるキーフレームが 2 つ以上あり、その 1 つをつかんだら、選んでいるものをまとめて動かす */
    if (kfIsSel(c, p, k.t) && S.kfSel.length > 1) return kfGroupDrag(c, e, tAt, fr);
    var lo = j > 0 ? L[j - 1].t + fr : -1e9, hi = j < L.length - 1 ? L[j + 1].t - fr : 1e9;
    var mv = function (ev) {
      if (!moved && Math.abs(ev.clientX - x0) < 3) return;
      if (!moved) { mark(); moved = true; }
      var T0 = Math.round(tAt(ev.clientX) / fr) * fr, s0 = Math.max(lo, Math.min(hi, c.in + (T0 - c.start)));
      k.t = +s0.toFixed(4); d.style.left = Math.max(0, Math.min(100, (c.start + (k.t - c.in) - a) / Math.max(0.01, b - a) * 100)) + '%';
      setProg(c.start + (k.t - c.in));
    };
    var up = function () { removeEventListener('pointermove', mv); removeEventListener('pointerup', up);
      if (moved) changed(); else { S.kfProp = p; kfSelect(c, [[p, k.t]], e.shiftKey || e.ctrlKey || e.metaKey); setProg(c.start + (k.t - c.in)); draw(); } };
    addEventListener('pointermove', mv); addEventListener('pointerup', up);
    return;
  }
  /* 行（キーフレームの並ぶ所）でドラッグすると、範囲で選ぶ。動かさずに離したら、その位置へ再生ヘッドを動かす */
  var lane = e.target.closest('[data-kfarea]');
  if (lane) {
    var add = e.shiftKey || e.ctrlKey || e.metaKey, y0 = e.clientY, box = null;
    var mvm = function (ev) {
      if (!box) { if (Math.abs(ev.clientX - x0) + Math.abs(ev.clientY - y0) < 4) return; box = document.createElement('div'); box.className = 'kfmq'; ar.appendChild(box); noSel(true); }
      var x1 = Math.min(x0, ev.clientX), x2 = Math.max(x0, ev.clientX), y1 = Math.min(y0, ev.clientY), y2 = Math.max(y0, ev.clientY);
      /* 画面の拡大・縮小（表示サイズ）の分を戻して、枠の中の座標にする */
      var zk = r.width / Math.max(1, ar.offsetWidth) || 1;
      box.style.cssText = 'left:' + (x1 - r.left) / zk + 'px;top:' + (y1 - r.top) / zk + 'px;width:' + (x2 - x1) / zk + 'px;height:' + (y2 - y1) / zk + 'px';
      box._r = [x1, y1, x2, y2];
    };
    var upm = function () {
      removeEventListener('pointermove', mvm); removeEventListener('pointerup', upm); noSel(false);
      if (!box) { if (!add) S.kfSel = []; setProg(tAt(x0)); draw(); return; }
      var R0 = box._r || [0, 0, 0, 0], hits = []; box.remove();
      [].forEach.call(ar.querySelectorAll('[data-kfd]'), function (el) {
        var rb = el.getBoundingClientRect(), cx0 = rb.left + rb.width / 2, cy0 = rb.top + rb.height / 2;
        if (cx0 >= R0[0] && cx0 <= R0[2] && cy0 >= R0[1] && cy0 <= R0[3]) { var q2 = el.dataset.kfd.split('|'), L2 = c.kf && c.kf[q2[0]], k2 = L2 && L2[+q2[1]]; if (k2) hits.push([q2[0], k2.t]); }
      });
      kfSelect(c, hits, add); draw();
    };
    addEventListener('pointermove', mvm); addEventListener('pointerup', upm);
    return;
  }
  setProg(tAt(e.clientX));
  var mv2 = function (ev) { setProg(tAt(ev.clientX)); };
  var up2 = function () { removeEventListener('pointermove', mv2); removeEventListener('pointerup', up2); draw(); };
  addEventListener('pointermove', mv2); addEventListener('pointerup', up2);
}

/* ---------- 選んだキーフレームをまとめて動かす（同じ時間だけ。フレームの区切りにそろえる） ---------- */
function kfRefs(c) {
  return (S.kfSel || []).map(function (x) { var L = c.kf && c.kf[x[0]], k = L && L.filter(function (y) { return Math.abs(y.t - x[1]) < 1e-4; })[0]; return k ? { p: x[0], L: L, k: k, t0: k.t } : null; }).filter(Boolean);
}
function kfGroupDrag(c, e, tAt, fr) {
  var refs = kfRefs(c), x0 = e.clientX, moved = false, raf = 0;
  /* 動かせる範囲：いちばん早いものが素材の頭（0 秒）より前に出ない */
  var minT = Math.min.apply(null, refs.map(function (r) { return r.t0; }));
  var mv = function (ev) {
    if (!moved && Math.abs(ev.clientX - x0) < 3) return;
    if (!moved) { mark(); moved = true; }
    var dt = Math.round((tAt(ev.clientX) - tAt(x0)) / fr) * fr; dt = Math.max(-minT, dt);
    refs.forEach(function (r) { r.k.t = +(r.t0 + dt).toFixed(4); });
    S.kfSel = refs.map(function (r) { return [r.p, r.k.t]; });
    if (!raf) raf = requestAnimationFrame(function () { raf = 0; refs.forEach(function (r) { r.L.sort(function (a, b) { return a.t - b.t; }); }); draw(); });
  };
  var up = function () {
    removeEventListener('pointermove', mv); removeEventListener('pointerup', up);
    if (!moved) return;
    /* 動かした先に、選んでいない同じ時刻のキーフレームがあれば、動かしたほうを残す */
    var props = {}; refs.forEach(function (r) { (props[r.p] = props[r.p] || { L: r.L, moved: [] }).moved.push(r.k); });
    Object.keys(props).forEach(function (p) {
      var L = props[p].L, mv2 = props[p].moved;
      c.kf[p] = L.filter(function (k) { return mv2.indexOf(k) >= 0 || !mv2.some(function (m) { return Math.abs(m.t - k.t) < KF_EPS; }); }).sort(function (a, b) { return a.t - b.t; });
    });
    changed();
  };
  addEventListener('pointermove', mv); addEventListener('pointerup', up);
}

/* ---------- キーフレームのコピー・貼り付け ----------
   S.kfClip：{ items: [{ p プロパティ, dt いちばん早いものからの秒, v 値, e 変わり方 }] }。
   貼り付けは、エフェクトページで選んでいるクリップ（別のクリップ・テロップでもよい）の、再生ヘッドの位置から */
export function kfCopySel(cut) {
  var c = C(S.kfSelC); if (S.page !== 'fx' || !c || !(S.kfSel || []).length) return false;
  var refs = kfRefs(c); if (!refs.length) return false;
  var t0 = Math.min.apply(null, refs.map(function (r) { return r.k.t; }));
  S.kfClip = { items: refs.map(function (r) { return { p: r.p, dt: +(r.k.t - t0).toFixed(4), v: r.k.v, e: r.k.e }; }) };
  if (cut) kfDeleteSel(); else toast(refs.length + ' 個のキーフレームをコピーしました');
  return true;
}
export function kfPaste() {
  if (S.page !== 'fx' || !S.kfClip) return false;
  var c = fxClip(); if (!c) { toast('貼り付けるクリップを選んでください'); return true; }
  if (!canKf(c)) { toast('このクリップにはキーフレームを付けられません'); return true; }
  var s0 = c.in + (S.t.edit - c.start), skip = 0, put = [];
  mark();
  S.kfClip.items.forEach(function (it) {
    var p = it.p, inst = p.indexOf('/') > 0 ? p.slice(0, p.indexOf('/')) : null;
    /* 重ねたエフェクトの値は、貼り付け先に同じエフェクトがあるときだけ。それ以外は、モーション・エフェクト・テロップの値 */
    var ok = inst ? !!(c.fxx && c.fxx[inst]) : KF_PROPS.indexOf(p) >= 0 || !!PROPS[p];
    if (!ok) { skip++; return; }
    var t = +(s0 + it.dt).toFixed(4), L = ((c.kf = c.kf || {})[p] || []).filter(function (k) { return Math.abs(k.t - t) >= KF_EPS; });
    var k = { t: t, v: it.v }; if (it.e && it.e !== 'linear') k.e = it.e;
    L.push(k); L.sort(function (a, b) { return a.t - b.t; }); c.kf[p] = L; put.push([p, t]);
  });
  if (!put.length) { HIST.pop(); toast('このクリップに貼り付けられるキーフレームがありません'); return true; }
  S.kfSel = put; S.kfSelC = c.id; S.kfProp = put[0][0];
  changed(); toast(put.length + ' 個のキーフレームを貼り付けました' + (skip ? '（' + skip + ' 個はこのクリップにないエフェクトのため除きました）' : ''));
  return true;
}

/* ---------- キーフレームの選択（S.kfSel：[プロパティ, 素材の秒] の並び。S.kfSelC はそのクリップ） ---------- */
function kfIsSel(c, p, t) { return S.kfSelC === c.id && (S.kfSel || []).some(function (x) { return x[0] === p && Math.abs(x[1] - t) < 1e-4; }); }
function kfSelect(c, list, add) {
  if (S.kfSelC !== c.id || !add) { S.kfSel = []; S.kfSelC = c.id; }
  list.forEach(function (x) { var i = S.kfSel.findIndex(function (y) { return y[0] === x[0] && Math.abs(y[1] - x[1]) < 1e-4; }); if (i >= 0) { if (add && list.length === 1) S.kfSel.splice(i, 1); } else S.kfSel.push(x); });
}
/** 選んだキーフレームを消す（1 つも残らなくなったプロパティは、その時点の値で止める） */
function kfDeleteSel() {
  var c = C(S.kfSelC); if (!c || !c.kf || !(S.kfSel || []).length) return false;
  mark();
  S.kfSel.forEach(function (x) {
    var L = c.kf[x[0]]; if (!L) return;
    var i = L.findIndex(function (k) { return Math.abs(k.t - x[1]) < 1e-4; }); if (i < 0) return;
    if (L.length === 1) { c[x[0]] = L[0].v; delete c.kf[x[0]]; } else L.splice(i, 1);
  });
  if (!Object.keys(c.kf).length) delete c.kf;
  S.kfSel = []; changed(); return true;
}
/* ドラッグ中は文字を選べないようにする（選んで青くなるのを防ぐ） */
function noSel(on) { document.body.classList.toggle('nosel', on); if (on) try { getSelection().removeAllRanges(); } catch (e) {} }
/* 一覧のエフェクトを、エフェクトコントロール（右のパネル）かプレビューへドラッグして付ける */
function onLibDown(e) {
  if (S.page !== 'fx' || e.button !== 0) return;
  var it = e.target.closest && e.target.closest('[data-a="fxApply"]'); if (!it) return;
  var id = it.dataset.v, x0 = e.clientX, y0 = e.clientY, gh = null, over = null;
  var target = function (ev) { var el = document.elementFromPoint(ev.clientX, ev.clientY); return el && el.closest('.pc .mon, .pn.r:not(.insc), .pn.r.insc'); };
  var mv = function (ev) {
    if (!gh) { if (Math.abs(ev.clientX - x0) + Math.abs(ev.clientY - y0) < 6) return; noSel(true); gh = document.createElement('div'); gh.className = 'fxgh'; gh.textContent = it.innerText; document.body.appendChild(gh); }
    gh.style.left = ev.clientX + 12 + 'px'; gh.style.top = ev.clientY + 8 + 'px';
    var t = target(ev); if (t !== over) { if (over) over.classList.remove('fxdrop'); over = t; if (over) over.classList.add('fxdrop'); }
  };
  var up = function (ev) {
    removeEventListener('pointermove', mv); removeEventListener('pointerup', up);
    noSel(false); if (!gh) return; gh.remove(); if (over) over.classList.remove('fxdrop');
    if (target(ev)) { S.fx = id; fxApplySel(fxClip(), id); }
  };
  addEventListener('pointermove', mv); addEventListener('pointerup', up);
}

/* エフェクトの欄の見出しをドラッグして、掛ける順を変える */
function onSecDown(e) {
  if (S.page !== 'fx' || e.button !== 0) return;
  var hd = e.target.closest && e.target.closest('[data-fxdrag]>.h'); if (!hd || e.target.closest('.fxx')) return;
  var sec = hd.parentElement, u = sec.dataset.fxu, y0 = e.clientY, gh = null, line = null, before = undefined;
  var mv = function (ev) {
    if (!gh) { if (Math.abs(ev.clientY - y0) < 6) return; noSel(true); gh = document.createElement('div'); gh.className = 'fxgh'; gh.textContent = hd.innerText.trim(); document.body.appendChild(gh); line = document.createElement('div'); line.className = 'fxline'; document.body.appendChild(line); sec.classList.add('fxmoving'); }
    gh.style.left = ev.clientX + 12 + 'px'; gh.style.top = ev.clientY + 8 + 'px';
    var L = [].slice.call(document.querySelectorAll('[data-fxdrag]')), at = null;
    for (var i = 0; i < L.length; i++) { var r = L[i].getBoundingClientRect(); if (ev.clientY < r.top + r.height / 2) { at = L[i]; break; } }
    before = at ? at.dataset.fxu : null;
    var ref = at || L[L.length - 1], rr = ref.getBoundingClientRect();
    line.style.left = rr.left + 'px'; line.style.width = rr.width + 'px'; line.style.top = (at ? rr.top : rr.bottom) - 1 + 'px';
  };
  var up = function () {
    removeEventListener('pointermove', mv); removeEventListener('pointerup', up);
    noSel(false); if (!gh) return; gh.remove(); line.remove(); sec.classList.remove('fxmoving');
    var c = fxClip(); if (!c || before === u) return;
    mark(); moveBefore(c, u, before); changed();
  };
  addEventListener('pointermove', mv); addEventListener('pointerup', up);
}

export function init() {
  document.addEventListener('pointerdown', onFocusDown, true);
  document.addEventListener('pointerdown', onBarDown, true);
  document.addEventListener('pointerdown', onDown);
  /* エフェクトページ：Delete・Backspace で、選んだキーフレームを消す（文字の欄に入力中は除く） */
  addEventListener('keydown', function (e) {
    if (S.page !== 'fx' || (e.key !== 'Delete' && e.key !== 'Backspace')) return;
    var t = e.target, tag = t && t.tagName; if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (t && t.isContentEditable)) return;
    if (!(S.kfSel || []).length || !kfFocus()) return;
    e.preventDefault(); e.stopPropagation(); kfDeleteSel();
  }, true);
  document.addEventListener('wheel', onWheel, { passive: false });
  document.addEventListener('pointerdown', onSecDown);
  document.addEventListener('pointerdown', onLibDown);
  R.fx = function () {
    var c = fxClip(), after = S.ba !== 'before';
    E.noFx = after || !c ? null : c.id;
    if (c && S.sel.indexOf(c.id) < 0) S.sel = [c.id];
    return '<div class="pn l" style="width:' + pw('fxL') + 'px">' + splitter('fxL', 'l') + ph('エフェクト') +
      '<div style="padding:10px 12px"><input class="inp" type="search" placeholder="エフェクトを検索" aria-label="エフェクトを検索" data-in="fxq" value="' + h(S.fxq || '') + '" style="width:100%"></div><div class="scroll">' + libPanel(c) + '</div></div>' +
      '<div class="pc">' + ph('プレビュー', '<span class="x">' + h(clipName(c)) + '</span><span class="seg">' + btn('適用前', 'ba', 'before', 's' + (after ? '' : ' on')) + btn('適用後', 'ba', 'after', 's' + (after ? ' on' : '')) + '</span>') +
      '<div class="mon" ' + pvh('fxP', 290) + '"><canvas data-prog ' + canvasAttrs() + ' ' + pvh('fxP', 270) + ';width:auto;aspect-ratio:var(--ar,16/9);max-width:100%;object-fit:contain;display:block"></canvas>' +
      (c && (isVideoClip(c) || c.fc) && HOST ? '<canvas data-trov="' + c.id + '" style="position:absolute;' + (S.trSel ? 'cursor:crosshair' : S.trDets && S.trDets.cid === c.id || c.fc && c.fcT === 'sel' ? 'cursor:pointer' : 'pointer-events:none') + '"></canvas>' : '') + vsplitter('fxP') + '</div>' +
      '<div class="tp"><span class="row" style="gap:10px">' + tlModeBtns() + '<span class="tc" data-time="edit">' + tc(S.t.edit) + '</span></span><span class="mid">' + ibtn('inPt', 'イン点を設定（I キー）', 'pin') + ibtn('outPt', 'アウト点を設定（O キー）', 'pout') + '<span class="vsep"></span>' + ibtn('toStart', '前のカットへ', 'fxPrevCut') + ibtn('back', '1フレーム戻る（←）', 'fb') + playBtn(E.playing) + ibtn('fwd', '1フレーム進む（→）', 'ff') + ibtn('nextCut', '次のカットへ', 'fxNextCut') + '<span class="vsep"></span>' + ibtn('split', '再生ヘッドで分割（S キー）', 'split') + '</span><span class="end"></span></div>' +
      lowerArea(c) + '</div>' +
      (insClosed() ? '<div class="pn r insc"><button class="ib" aria-label="エフェクトコントロールを開く" title="エフェクトコントロールを開く"' + A('insToggle') + '>' + ic('chevL', 16) + '</button><span class="vt">エフェクトコントロール</span></div>' :
      '<div class="pn r" style="width:' + insWidth() + 'px">' + ph('エフェクトコントロール', '<span class="x">' + h(clipName(c)) + '</span><button class="ib" aria-label="エフェクトコントロールを閉じる" title="エフェクトコントロールを閉じる"' + A('insToggle') + '>' + ic('chevR', 16) + '</button>') + '<div class="scroll">' + controls(c) + '</div></div>');
  };
}
