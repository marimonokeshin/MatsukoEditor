// @ts-nocheck
import { detModels } from './tracking';
/* 色補正（M6）の操作：プリセット・元に戻す・LUT の読み込み。値の計算は core/color.ts、プレビューは colorGL.ts */
import { faceStart, segStart } from './segment';
import { aiHas } from './aiParts';
import { ADJ_DEFAULT, COLOR_KEYS, COLOR_PRESETS, parseCube } from '../core/color';
import { CUBES, cubeId } from './colorGL';
import { C, P } from './project';
import { changed, mark } from './store';
import { HOST } from './desktop';
import { toast } from './menus';
import { applyMotionPreset } from '../core/keyframes';
import { canFx } from './pages/fx';
import { MULTI, addInstance, moveLast, unitOn } from './deco';
import { S } from './state';
import { FAN, fanReset, multiTitles } from './fanout';

/** 前の版の調整レイヤー（値がない）は、変える前に前と同じ値を入れておく（1 つ変えたら、ほかが 0 にならないように） */
export function fillAdj(c) { if (c && c.type === 'adj' && !COLOR_KEYS.some(function (k) { return c[k] != null; }) && c.ccLut == null) Object.assign(c, ADJ_DEFAULT); }
function clear(c) { COLOR_KEYS.forEach(function (k) { delete c[k]; }); }
/** プリセットを当てる（LUT はそのまま） */
export function colorPreset(cid, id) {
  var c = C(cid), p = COLOR_PRESETS.filter(function (x) { return x.id === id; })[0]; if (!c || !p) return;
  mark(); clear(c); COLOR_KEYS.forEach(function (k) { c[k] = p.v[k] != null ? p.v[k] : 0; }); changed();
}
/** 色補正をすべて外す（調整レイヤーは、補正なしにする） */
export function colorReset(cid) {
  var c = C(cid); if (!c) return; mark(); clear(c); delete c.ccLut; delete c.ccLutAmt;
  if (c.type === 'adj') COLOR_KEYS.forEach(function (k) { c[k] = 0; });
  changed();
}
/** LUT（.cube）を読み込んでクリップに付ける */
export function pickLut(cid) {
  var c = C(cid); if (!c) return;
  var put = function (name, path, text) {
    var cube; try { cube = parseCube(text); } catch (e) { return toast('LUT を読めませんでした：' + e.message); }
    var lut = path ? { name: name, path: path } : { name: name };
    CUBES[cubeId(lut)] = cube;
    mark(); fillAdj(c); c.ccLut = lut; if (c.ccLutAmt == null) c.ccLutAmt = 100; changed();
  };
  if (HOST) {
    HOST.color.pickLut().then(function (p) { if (!p) return; return HOST.color.readLut(p).then(function (t) { put(p.split(/[\\/]/).pop(), p, t); }); })
      .catch(function (e) { toast(String(e)); });
    return;
  }
  var i = document.getElementById('lutIn');
  if (!i) { i = document.createElement('input'); i.type = 'file'; i.id = 'lutIn'; i.accept = '.cube'; i.hidden = true; document.body.appendChild(i); }
  i.onchange = function () { var f = i.files && i.files[0]; if (!f) return; f.text().then(function (t) { put(f.name, null, t); }); i.value = ''; };
  i.click();
}
export function lutOff(cid) { var c = C(cid); if (!c) return; mark(); delete c.ccLut; delete c.ccLutAmt; changed(); }

/** 選んでいるクリップに付ける。テロップを複数選んでいれば、それぞれに付ける（元に戻すのは 1 回で） */
export function fxApplySel(c, id) {
  var L = multiTitles();
  if (!L || !c || L.indexOf(c) < 0) return fxApply(c, id);
  if (!canFx(c, id)) return toast('このクリップには適用できません');
  mark(); FAN.noMark = true; FAN.hold = true;
  try { L.forEach(function (t) { fxApply(t, id); }); } finally { FAN.noMark = false; FAN.hold = false; }
  fanReset(); changed();
}
/** エフェクトページの一覧から付ける：cc:色補正のプリセット、blur・mosaic・vig、mo:動きのプリセット */
export function fxApply(c, id) {
  if (!c) return toast('クリップを選択してください');
  if (!canFx(c, id)) return toast('このクリップには適用できません');
  /* トラッキング：追い方を決めて、エフェクトコントロールにトラッキングの欄を出す */
  if (id.indexOf('tr:') === 0) {
    var tm = id.slice(3);
    if (tm === 'vit' && !aiHas('vit')) return toast('ViT（OpenCV）が未インストールです');
    if (tm === 'det' && !detModels().length) return toast('YOLOX が未インストールです');
    mark(); c.trM = tm; S.trMethod = tm; S.open.track = 1; changed(); return;
  }
  if (id === 'mb') { mark(); if (!(+c.mb > 0)) { c.mb = 180; moveLast(c, 'mblur'); } S.open.mblur = 1; changed(); return; }
  var unit = id.indexOf('cc:') === 0 ? 'color' : id === 'blur' || id === 'mosaic' ? 'fxblur' : id === 'vig' || id === 'rblur' || id === 'lblur' || id === 'rsz' || id === 'flip' || id === 'loop' || id === 'chroma' || id === 'glow' || id === 'flash' || id === 'dclip' || id === 'sharp' || id === 'mono' || id === 'icomp' || id === 'seg' || id === 'face' || id === 'fade' ? id : { 'st:shadow': 'stShadow', 'st:border': 'stBorder', 'st:crop': 'stCrop', 'st:maskRect': 'stMask', 'st:maskEllipse': 'stMask', 'st:grad': 'stGrad', 'st:bevel': 'stBevel' }[id];
  /* もう付いているエフェクトなら、もう 1 つ重ねる（2 つ目からは c.fxx に持つ） */
  var INIT = { rblur: { rbA: 30 }, lblur: { lbR: 12 }, blur: { fxBlur: 8 }, mosaic: { fxMosaic: 24 }, vig: { fxVig: 40 }, 'st:border': { bdW: 8 }, 'st:shadow': { shOp: 60 }, 'st:crop': { cpL: 10, cpR: 10 }, 'st:maskRect': { mkS: 'rect' }, 'st:maskEllipse': { mkS: 'ellipse' }, 'st:grad': { grOp: 40 }, 'st:bevel': { bvW: 12 } };
  if (unit && MULTI[unit] && (c.type === 'media' || c.type === 'title') && unitOn(c, unit, false)) {
    mark(); var key = addInstance(c, unit, INIT[id]); moveLast(c, key); S.open['fx_' + key] = 1; changed(); return;
  }
  /* 新しく付けたエフェクトは、掛ける順の最後へ */
  if (unit && (c.type === 'media' || c.type === 'title')) moveLast(c, unit);
  if (id.indexOf('cc:') === 0) return colorPreset(c.id, id.slice(3));
  mark();
  if (id === 'blur') c.fxBlur = c.fxBlur || 8;
  else if (id === 'mosaic') c.fxMosaic = c.fxMosaic || 24;
  else if (id === 'vig') c.fxVig = c.fxVig || 40;
  else if (id === 'rblur') { c.rbA = c.rbA || 30; S.open.rblur = 1; }
  else if (id === 'lblur') { c.lbR = c.lbR || 12; S.open.lblur = 1; }
  else if (id === 'rsz') { if (!+c.rsOn) { c.rsOn = 1; c.rsW = c.rsW || 100; c.rsH = c.rsH || 100; } S.open.rsz = 1; }
  else if (id === 'flip') { if (!+c.flOn) { c.flOn = 1; c.flH = 1; c.flV = 0; } S.open.flip = 1; }
  else if (id === 'glow') { if (!(+c.glS > 0)) { c.glS = 60; c.glR = c.glR || 20; } S.open.glow = 1; }
  else if (id === 'flash') { if (!(+c.flA > 0)) c.flA = 60; S.open.flash = 1; }
  else if (id === 'dclip') { if (!+c.dcOn) { c.dcOn = 1; c.dcA = c.dcA != null ? c.dcA : 30; c.dcF = c.dcF || 0; } S.open.dclip = 1; }
  else if (id === 'sharp') { if (!(+c.srA > 0)) c.srA = 80; S.open.sharp = 1; }
  else if (id === 'mono') { if (!(+c.moS > 0)) { c.moS = 100; c.moC = c.moC || '#ffffff'; } S.open.mono = 1; }
  else if (id === 'icomp') { S.open.icomp = 1; if (!c.icM) { var cand = P.media.filter(function (m) { return (m.k === '画像' || m.k === '映像') && m.id !== c.m && (m.url || m.file); })[0]; if (cand) c.icM = cand.id; else toast('重ねる画像・動画を読み込んでください'); } }
  else if (id === 'seg') { if (!c.sgM) c.sgM = 'blur'; S.open.seg = 1; if (!c.sg && aiHas('hseg')) setTimeout(function () { segStart(c); }, 0); }
  else if (id === 'face') { if (!c.fcM) c.fcM = 'mosaic'; S.open.face = 1; if (!c.fc && aiHas('yunet')) setTimeout(function () { faceStart(c); }, 0); }
  else if (id === 'fade') { if (!(+c.fdI > 0) && !(+c.fdO > 0)) { c.fdI = 1; c.fdO = 1; } S.open.fade = 1; }
  else if (id === 'chroma') { if (!+c.ckOn) c.ckOn = 1; S.open.chroma = 1; }
  else if (id === 'loop') { if (!+c.lpOn) { c.lpOn = 1; c.lpN = c.lpN || 2; } S.open.loop = 1; }
  else if (id.indexOf('mo:') === 0) applyMotionPreset(c, id.slice(3));
  else if (id === 'st:border') { c.bdW = c.bdW || 8; S.open.stBorder = 1; }
  else if (id === 'st:shadow') { c.shOp = c.shOp || 60; S.open.stShadow = 1; }
  else if (id === 'st:crop') { if (!(c.cpL || c.cpR || c.cpT || c.cpB)) { c.cpL = c.cpR = 10; } S.open.stCrop = 1; }
  else if (id === 'st:maskRect' || id === 'st:maskEllipse') { c.mkS = id === 'st:maskRect' ? 'rect' : 'ellipse'; S.open.stMask = 1; }
  else if (id === 'st:grad') { c.grOp = c.grOp || 40; S.open.stGrad = 1; }
  else if (id === 'st:bevel') { c.bvW = c.bvW || 12; S.open.stBevel = 1; }
  else if (id.indexOf('ti:') === 0) c.tin = { k: id.slice(3), d: c.tin && c.tin.d || 0.6 };
  else if (id.indexOf('to:') === 0) c.tout = { k: id.slice(3), d: c.tout && c.tout.d || 0.6 };
  changed();
}
