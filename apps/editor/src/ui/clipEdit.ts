// @ts-nocheck
/* クリップの音の編集（docs/audio-plan.md の段階 4）を、画面とブラウザ版の再生で使う形にする。
   計算は core/clipAudio.ts（Rust の mix.rs と同じ）。
   - クロスフェード：xa を持つクリップと、その前のクリップ（同じ音声トラックで、終わりがそのクリップの頭）の組
   - 逆再生：デコードした音を逆さにしたもの（素材ごとに 1 つ） */
import { M, P, T, cEnd, cLen } from './project';
import { clipGain, xfadeLen } from '../core/clipAudio';
import { mediaAt } from '../core/speed';

/* 組を作り直すのは、クリップが変わったときだけ */
var XF = { sig: '', map: {} };
function xfSig() { return P.clips.length + '|' + P.clips.map(function (c) { return c.xa ? c.id + ':' + c.start + ':' + c.in + ':' + c.out + ':' + c.tr + ':' + c.xa : ''; }).join(','); }
/** 前のクリップ（同じ音声トラックで、終わりが c の頭） */
export function prevAudioClip(c) {
  var tr = T(c.tr); if (!tr || tr.kind !== 'a') return null;
  return P.clips.filter(function (x) { return x !== c && x.tr === c.tr && x.type === 'media' && Math.abs(cEnd(x) - c.start) < 1e-3; })[0] || null;
}
/** 素材の余り（秒）：終わりより後ろ（tail）・頭より前（head）。逆再生は逆さに */
function spare(c) {
  var m = M(c.m), d = m && m.d || 0, a = mediaAt(c, c.in), b = mediaAt(c, c.out);
  return c.rev ? { head: Math.max(0, d - b), tail: Math.max(0, a) } : { head: Math.max(0, a), tail: Math.max(0, d - b) };
}
/** クロスフェードの長さ（実際に使える長さ） */
export function xfLen(b, d) {
  var a = prevAudioClip(b); if (!a) return 0;
  return xfadeLen(d == null ? +b.xa || 0 : d, cLen(a), cLen(b), spare(a).tail, spare(b).head);
}
/** クリップ id → {xh, xt}（クロスフェードで頭より前・終わりより後ろに伸ばす秒） */
export function xfMap() {
  var s = xfSig(); if (s === XF.sig) return XF.map;
  var map = {};
  P.clips.forEach(function (b) {
    if (!(b.xa > 0) || b.type !== 'media') return;
    var a = prevAudioClip(b); if (!a) return;
    var d = xfLen(b); if (d <= 1e-4) return;
    (map[a.id] = map[a.id] || { xh: 0, xt: 0 }).xt = d / 2;
    (map[b.id] = map[b.id] || { xh: 0, xt: 0 }).xh = d / 2;
  });
  XF.sig = s; XF.map = map; return map;
}
/** 鳴らすときの設定（core/clipAudio.ts の ClipAudio） */
export function audioOf(c) {
  var x = xfMap()[c.id];
  return { len: cLen(c), off: c.in, vol: c.vol, fin: c.fin, fout: c.fout, fic: c.fic, foc: c.foc, env: c.env, sil: c.sil, xh: x ? x.xh : 0, xt: x ? x.xt : 0 };
}
/** クリップの頭から s 秒の音量（倍） */
export function clipLin(c, s) { return clipGain(audioOf(c), s); }

/* ---- 逆再生：逆さにした AudioBuffer ---- */
var REV = typeof WeakMap !== 'undefined' ? new WeakMap() : null;
export function revBuf(ab, ctx) {
  if (!REV) return ab;
  var r = REV.get(ab); if (r) return r;
  r = ctx.createBuffer(ab.numberOfChannels, ab.length, ab.sampleRate);
  for (var ch = 0; ch < ab.numberOfChannels; ch++) { var s = ab.getChannelData(ch), d = r.getChannelData(ch), n = s.length; for (var i = 0; i < n; i++) d[i] = s[n - 1 - i]; }
  REV.set(ab, r); return r;
}
