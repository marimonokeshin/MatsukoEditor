// @ts-nocheck
/* ================================================================
   エフェクト（プレビュー）：発光・閃光・斜めクリッピング・画像／動画合成・シャープ・単色化。フェードは不透明度に掛ける（engine.ts）
   書き出しは crates/matsuko-core/src/export.rs の units_chain が同じ計算をする
   - 発光 glow：ぼかした絵を足す（加算）。glS 強さ %、glR 半径（1080p の px）
   - 閃光 flash：色（flC）へ寄せる。flA 量 %
   - 斜めクリッピング dclip：中心から dcP（px）ずらした、角度 dcA の線の片側を消す。dcF 境界のぼかし（px）
   - 画像・動画合成 icomp：素材 icM を絵いっぱいに重ねる。icO 不透明度 %、icB 合成のしかた。元の絵の透明な所には出さない
   - シャープ sharp：3×3 のぼかしとの差を足す（アンシャープ）。srA 量 %
   - 単色化 mono：明るさ × 色（moC）に寄せる。moS 強さ %
   ================================================================ */
import { mediaAt } from '../core/speed';
import { dv } from './deco';
import { M } from './project';
import { S } from './state';
import { E, imgFor, idleRedraw } from './engine';
import { HOST } from './desktop';
import { segMask } from './segment';
import { process } from './colorGL';

function rgb(hex) { var m = /^#?([0-9a-f]{6})$/i.exec(hex || ''), v = m ? parseInt(m[1], 16) : 0xffffff; return [v >> 16 & 255, v >> 8 & 255, v & 255]; }
var TMP = null, SM = null;
function tmpCopy(buf) { TMP = TMP || document.createElement('canvas'); if (TMP.width !== buf.width || TMP.height !== buf.height) { TMP.width = buf.width; TMP.height = buf.height; } var t = TMP.getContext('2d'); t.setTransform(1, 0, 0, 1, 0, 0); t.globalCompositeOperation = 'copy'; t.globalAlpha = 1; t.drawImage(buf, 0, 0); t.globalCompositeOperation = 'source-over'; return TMP; }

/** 合成のしかた（icB）→ canvas */
export var IC_MODES = [['normal', '通常', 'source-over'], ['multiply', '乗算', 'multiply'], ['screen', 'スクリーン', 'screen'], ['add', '加算', 'lighter'], ['overlay', 'オーバーレイ', 'overlay']];

/* ぼかし（発光用）：縮めて広げるのを 2 回（どの環境でも同じように動く） */
function blurred(src, w, h, r) {
  var s = Math.max(1, r / 2.5), sw = Math.max(1, Math.round(w / s)), sh = Math.max(1, Math.round(h / s));
  SM = SM || document.createElement('canvas'); if (SM.width !== sw || SM.height !== sh) { SM.width = sw; SM.height = sh; }
  var x = SM.getContext('2d'); x.setTransform(1, 0, 0, 1, 0, 0); x.clearRect(0, 0, sw, sh); x.imageSmoothingEnabled = true; x.imageSmoothingQuality = 'high'; x.drawImage(src, 0, 0, sw, sh);
  var B = document.createElement('canvas'); B.width = w; B.height = h; var bx = B.getContext('2d'); bx.imageSmoothingQuality = 'high'; bx.drawImage(SM, 0, 0, w, h);
  x.clearRect(0, 0, sw, sh); x.drawImage(B, 0, 0, sw, sh); bx.clearRect(0, 0, w, h); bx.drawImage(SM, 0, 0, w, h);
  return B;
}

/* 動画合成で使う動画（素材ごとに 1 つ、音なしでくり返す） */
var VEL = {};
function videoFor(m) {
  var v = VEL[m.id];
  if (!v || v._src !== m.url) { v = document.createElement('video'); v.muted = true; v.loop = true; v.playsInline = true; v.preload = 'auto'; if (HOST) v.crossOrigin = 'anonymous'; v.src = m.url; v._src = m.url; v.addEventListener('seeked', idleRedraw); v.addEventListener('loadeddata', idleRedraw); VEL[m.id] = v; }
  return v;
}

/** 1 つ掛ける。扱ったら true */
export function extraUnit(buf, x, c, u, k, r, clip) {
  var w = buf.width, h = buf.height;
  if (u === 'mono' || u === 'flash') {
    var im = x.getImageData(0, 0, w, h), d = im.data;
    if (u === 'mono') {
      var s = Math.max(0, Math.min(1, dv(c, 'moS') / 100)), cc = rgb(dv(c, 'moC')), cr = cc[0] / 255, cg = cc[1] / 255, cb = cc[2] / 255;
      for (var i = 0; i < d.length; i += 4) { var L = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]; d[i] = d[i] * (1 - s) + s * cr * L; d[i + 1] = d[i + 1] * (1 - s) + s * cg * L; d[i + 2] = d[i + 2] * (1 - s) + s * cb * L; }
    } else {
      var a = Math.max(0, Math.min(1, dv(c, 'flA') / 100)), fc = rgb(dv(c, 'flC'));
      for (var j = 0; j < d.length; j += 4) { d[j] += (fc[0] - d[j]) * a; d[j + 1] += (fc[1] - d[j + 1]) * a; d[j + 2] += (fc[2] - d[j + 2]) * a; }
    }
    x.putImageData(im, 0, 0); return true;
  }
  if (u === 'sharp') {
    var am = Math.max(0, dv(c, 'srA') / 100); if (!am) return true;
    var im2 = x.getImageData(0, 0, w, h), s0 = new Uint8ClampedArray(im2.data), o = im2.data, cl = function (v, n) { return v < 0 ? 0 : v >= n ? n - 1 : v; };
    for (var yy = 0; yy < h; yy++) for (var xx = 0; xx < w; xx++) {
      var p = (yy * w + xx) * 4;
      for (var ch = 0; ch < 3; ch++) {
        var sum = 0; for (var dy = -1; dy <= 1; dy++) for (var dx = -1; dx <= 1; dx++) sum += s0[(cl(yy + dy, h) * w + cl(xx + dx, w)) * 4 + ch];
        o[p + ch] = s0[p + ch] + am * (s0[p + ch] - sum / 9);
      }
    }
    x.putImageData(im2, 0, 0); return true;
  }
  if (u === 'glow') {
    var st = Math.max(0, dv(c, 'glS') / 100), rr = Math.max(1, dv(c, 'glR') * k); if (!st) return true;
    var B = blurred(buf, w, h, rr);
    x.save(); x.setTransform(1, 0, 0, 1, 0, 0); x.globalCompositeOperation = 'lighter';
    while (st > 0) { x.globalAlpha = Math.min(1, st); x.drawImage(B, 0, 0); st -= 1; }
    x.restore(); return true;
  }
  if (u === 'dclip') {
    var ang = dv(c, 'dcA') * Math.PI / 180, nx = Math.cos(ang), ny = Math.sin(ang), off = dv(c, 'dcP') * k, f = Math.max(1, dv(c, 'dcF') * k), cx0 = w / 2, cy0 = h / 2;
    var g = x.createLinearGradient(cx0 + nx * (off - f / 2), cy0 + ny * (off - f / 2), cx0 + nx * (off + f / 2), cy0 + ny * (off + f / 2));
    g.addColorStop(0, 'rgba(0,0,0,1)'); g.addColorStop(1, 'rgba(0,0,0,0)');
    x.save(); x.setTransform(1, 0, 0, 1, 0, 0); x.globalCompositeOperation = 'destination-in'; x.fillStyle = g; x.fillRect(0, 0, w, h); x.restore(); return true;
  }
  if (u === 'seg') {
    /* 人物の切り抜き：マスクで背景を消す・背景にだけエフェクトを掛ける（書き出しの units_chain の "seg" と同じ） */
    /* マスクの時刻は、描いている映像のフレームの時刻に合わせる（プレビューの絵の使い回しも、その時刻で見分けている） */
    var sm = clip || c, ve = E.els[sm.id], lt0 = ve && ve.readyState >= 2 && ve.currentTime != null ? ve.currentTime : mediaAt(sm, sm.in + (S.t.edit - sm.start)), mk = segMask(sm.sg, lt0, !!+dv(c, 'sgI'));
    if (!mk) return true;
    var mode = dv(c, 'sgM') || 'blur';
    if (mode === 'cut') { x.save(); x.setTransform(1, 0, 0, 1, 0, 0); x.globalCompositeOperation = 'destination-in'; x.imageSmoothingEnabled = true; x.imageSmoothingQuality = 'high'; x.drawImage(mk, r.x, r.y, r.w, r.h); x.restore(); return true; }
    /* 人物の層：元の絵をマスクで切り抜いたもの */
    var PL = document.createElement('canvas'); PL.width = w; PL.height = h; var px = PL.getContext('2d');
    px.drawImage(buf, 0, 0); px.globalCompositeOperation = 'destination-in'; px.imageSmoothingEnabled = true; px.imageSmoothingQuality = 'high'; px.drawImage(mk, r.x, r.y, r.w, r.h);
    var amt = +dv(c, 'sgA');
    if (mode === 'blur') {
      if (amt >= 0.1) { var z = process(buf, w, h, w, h, null, { blur: amt, mosaic: 0, vig: 0 }, k * 1080); var bz = z || blurred(buf, w, h, amt * k * 2.5);
        x.save(); x.setTransform(1, 0, 0, 1, 0, 0); x.globalCompositeOperation = 'copy'; x.drawImage(bz, 0, 0); x.restore(); }
    } else {
      var im3 = x.getImageData(0, 0, w, h), d3 = im3.data, dk = 1 - Math.max(0, Math.min(100, isNaN(amt) ? 60 : amt)) / 100;
      for (var q = 0; q < d3.length; q += 4) {
        if (mode === 'mono') { var L3 = 0.299 * d3[q] + 0.587 * d3[q + 1] + 0.114 * d3[q + 2]; d3[q] = d3[q + 1] = d3[q + 2] = L3; }
        else { d3[q] *= dk; d3[q + 1] *= dk; d3[q + 2] *= dk; }
      }
      x.putImageData(im3, 0, 0);
    }
    x.save(); x.setTransform(1, 0, 0, 1, 0, 0); x.globalCompositeOperation = 'source-over'; x.drawImage(PL, 0, 0); x.restore(); return true;
  }
  if (u === 'face') {
    /* 顔を隠す：顔のマスクの内側に、モザイク・ぼかし・塗りつぶし（書き出しの units_chain の "face" と同じ） */
    var fm0 = clip || c, fv = E.els[fm0.id], flt = fv && fv.readyState >= 2 && fv.currentTime != null ? fv.currentTime : mediaAt(fm0, fm0.in + (S.t.edit - fm0.start)), fmk = segMask(fm0.fc, flt, false);
    if (!fmk) return true;
    var fmode = dv(c, 'fcM') || 'mosaic', famt = +dv(c, 'fcA'), FL = document.createElement('canvas'); FL.width = w; FL.height = h; var fx2 = FL.getContext('2d');
    if (fmode === 'fill') { fx2.fillStyle = dv(c, 'fcC') || '#000000'; fx2.fillRect(0, 0, w, h); }
    else { var zz = process(buf, w, h, w, h, null, fmode === 'blur' ? { blur: famt, mosaic: 0, vig: 0 } : { blur: 0, mosaic: famt, vig: 0 }, k * 1080); fx2.drawImage(zz || buf, 0, 0); }
    fx2.globalCompositeOperation = 'destination-in'; fx2.imageSmoothingEnabled = true; fx2.imageSmoothingQuality = 'high'; fx2.drawImage(fmk, r.x, r.y, r.w, r.h);
    /* 元の絵の透明な所には出さない */
    fx2.drawImage(tmpCopy(buf), 0, 0);
    x.save(); x.setTransform(1, 0, 0, 1, 0, 0); x.globalCompositeOperation = 'source-over'; x.drawImage(FL, 0, 0); x.restore(); return true;
  }
  if (u === 'icomp') {
    var m = M(dv(c, 'icM')); if (!m || !m.url || m.loading) return true;
    var src = null, sw = 0, sh = 0;
    if (m.k === '画像') { src = imgFor(m); if (!src.complete || !src.naturalWidth) return true; }
    else if (m.k === '映像') {
      src = videoFor(m); var dur = src.duration || m.d || 0, lt = clip ? Math.max(0, S.t.edit - clip.start) : 0; if (dur > 0) lt = lt % dur;
      if (E.playing) { if (src.paused) { try { src.currentTime = lt; } catch (e) {} var pr = src.play(); if (pr && pr.catch) pr.catch(function () {}); } }
      else { if (!src.paused) src.pause(); if (Math.abs(src.currentTime - lt) > 0.05 && !src.seeking) { try { src.currentTime = lt; } catch (e) {} } }
      if (src.readyState < 2) return true;
    } else return true;
    var keep = tmpCopy(buf), mode = (IC_MODES.filter(function (q) { return q[0] === dv(c, 'icB'); })[0] || IC_MODES[0])[2];
    x.save(); x.setTransform(1, 0, 0, 1, 0, 0); x.globalAlpha = Math.max(0, Math.min(1, dv(c, 'icO') / 100)); x.globalCompositeOperation = mode; x.imageSmoothingQuality = 'high'; x.drawImage(src, 0, 0, w, h);
    /* 元の絵の透明な所には出さない（書き出しの alphamerge と同じ） */
    x.globalAlpha = 1; x.globalCompositeOperation = 'destination-in'; x.drawImage(keep, 0, 0); x.restore(); return true;
  }
  return false;
}

/** フェード（fdI・fdO 秒）：クリップの頭からの時間 lt での不透明度の倍率 */
/* 書き出しのテロップの画像を作る間はフェードを掛けない（FFmpeg が時間に合わせて掛ける） */
var NOFADE = false;
export function setNoFade(v) { NOFADE = !!v; }
export function fadeOp(c, lt, len) {
  if (NOFADE) return 1;
  var fi = +dv(c, 'fdI') || 0, fo = +dv(c, 'fdO') || 0, g = 1;
  if (fi > 0) g = Math.min(g, Math.max(0, lt / fi));
  if (fo > 0) g = Math.min(g, Math.max(0, (len - lt) / fo));
  return g;
}
