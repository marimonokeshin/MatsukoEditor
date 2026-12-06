// @ts-nocheck
/* 右のパネルの「クリップ」（オーディオページ。docs/audio-timeline-plan.md）：選んだ音声クリップの音の設定。
   音量・フェードの曲線・クロスフェード・チャンネル・ノーマライズ・逆再生・無音化とエンベロープの解除。
   どれも元のファイルは変えない（クリップの設定。計算は core/clipAudio.ts） */
import { C, M, P, T } from './project';
import { S } from './state';
import { A, h } from './util';
import { changed, mark } from './store';
import { E, sync } from './engine';
import { HOST } from './desktop';
import { bufFor } from './audioBuf';
import { toast } from './menus';
import { hasSpeed, mediaAt } from '../core/speed';
import { CH_MODES, FADE_CURVES } from '../core/clipAudio';
import { waveColumns } from '../core/waveform';
import { prevAudioClip, xfLen } from './clipEdit';

var XA_LIST = [0, 0.1, 0.25, 0.5, 1, 2];

/** 設定する音声クリップ：選んでいる中の音声トラックのクリップ。映像クリップだけなら、リンクした音声 */
export function wClip() {
  var L = S.sel.map(C).filter(Boolean), ok = function (c) { var t = T(c.tr), m = M(c.m); return c.type === 'media' && t && t.kind === 'a' && m && m.k !== '画像'; };
  var c = L.filter(ok)[0];
  if (!c) { var v = L.filter(function (x) { return x.link; })[0]; if (v) c = P.clips.filter(function (x) { return x.link === v.link && ok(x); })[0]; }
  return c || null;
}

function b2(label, act, on, dis, title) { return '<button class="b s' + (on ? ' on' : '') + '"' + A(act) + (on ? ' aria-pressed="true"' : '') + (dis ? ' disabled' : '') + (title ? ' title="' + h(title) + '"' : '') + '>' + label + '</button>'; }
function sel2(k, cur, list, label, dis) {
  return '<select class="inp" data-in="' + k + '" aria-label="' + h(label) + '"' + (dis ? ' disabled' : '') + '>' + list.map(function (x) { return '<option value="' + x[0] + '"' + (String(x[0]) === String(cur) ? ' selected' : '') + '>' + x[1] + '</option>'; }).join('') + '</select>';
}
function row(label, body) { return '<div class="mxf"><span>' + label + '</span>' + body + '</div>'; }

/** 右のパネルの「クリップ」の区切り（音声クリップを選んでいなければ空） */
export function clipSection() {
  var c = wClip(); if (!c) return '';
  var m = M(c.m), sp = hasSpeed(c) || !!c.sa, pv = prevAudioClip(c), xa = +c.xa || 0;
  var xaL = XA_LIST.map(function (v) { return [v, v ? v + ' 秒' : 'なし']; });
  if (xa && XA_LIST.indexOf(xa) < 0) xaL.push([xa, xa + ' 秒']);
  var xr = pv && xa ? xfLen(c) : 0;
  return '<div class="mxh2 clph"><span>クリップ</span><span class="mu" title="' + h(m.n) + '">' + h(m.n) + '</span></div>' +
    row('音量（dB）', '<input class="inp mxnum" type="number" data-in="weVol" value="' + (+c.vol || 0).toFixed(1) + '" min="-60" max="15" step="0.1">') +
    row('フェードイン', sel2('weFic', c.fic || 'lin', FADE_CURVES, 'フェードインの曲線')) +
    row('フェードアウト', sel2('weFoc', c.foc || 'lin', FADE_CURVES, 'フェードアウトの曲線')) +
    row('クロスフェード', sel2('weXa', xa, xaL, 'クロスフェード', !pv) + (pv && xa && Math.abs(xr - xa) > 1e-3 ? '<span class="mu" style="white-space:nowrap">' + xr.toFixed(2) + ' 秒</span>' : '')) +
    row('チャンネル', sel2('weCh', c.ch || '', CH_MODES, 'チャンネル')) +
    '<div class="row clpb">' + b2('ノーマライズ', 'weNorm') + b2('逆再生', 'weRev', !!c.rev, sp && !c.rev, sp ? '速度を変更したクリップは逆再生できません' : '') +
    b2('無音化を解除', 'weUnsil', false, !(c.sil && c.sil.length)) + b2('エンベロープを削除', 'weEnvClr', false, !(c.env && c.env.length)) + '</div>';
}

function onChange(e) {
  var k = e.target.dataset && e.target.dataset.in; if (!k || k.slice(0, 2) !== 'we') return;
  var c = wClip(), v = e.target.value; if (!c) return;
  mark();
  if (k === 'weCh') { if (v) c.ch = v; else delete c.ch; }
  else if (k === 'weFic') { if (v && v !== 'lin') c.fic = v; else delete c.fic; }
  else if (k === 'weFoc') { if (v && v !== 'lin') c.foc = v; else delete c.foc; }
  else if (k === 'weXa') { var n = +v; if (n > 0) c.xa = n; else delete c.xa; }
  else if (k === 'weVol') { var d = parseFloat(v); if (isFinite(d)) { d = Math.round(Math.max(-60, Math.min(15, d)) * 10) / 10; if (d) c.vol = d; else delete c.vol; } }
  changed(); sync(S.t.edit, E.playing);
}

/* ---- ボタン ---- */
function peakOf(c) {
  var m = M(c.m), a = mediaAt(c, c.in), b = mediaAt(c, c.out);
  if (m && m.wf && m.wf.d) { var w = waveColumns(m.wf, a, b, 4000, 1), p = 0; for (var i = 0; i < w.max.length; i++) p = Math.max(p, w.max[i], -w.min[i]); return p; }
  var ab = !HOST && bufFor(m); if (!ab) return null;
  var p2 = 0, i0 = Math.max(0, Math.floor(a * ab.sampleRate)), i1 = Math.min(ab.length, Math.ceil(b * ab.sampleRate));
  for (var ch = 0; ch < ab.numberOfChannels; ch++) { var d = ab.getChannelData(ch); for (var j = i0; j < i1; j++) { var v = d[j] < 0 ? -d[j] : d[j]; if (v > p2) p2 = v; } }
  return p2;
}
export function clipActs() {
  return {
    weNorm: function () {
      var c = wClip(); if (!c) return; var p = peakOf(c);
      if (p == null) return toast(M(c.m) && M(c.m).file ? '音を読み込んでいます' : 'サンプル素材はノーマライズできません');
      if (!(p > 1e-5)) return toast('音がありません');
      var me = (c.env || []).reduce(function (a, k) { return Math.max(a, k.v); }, c.env && c.env.length ? -60 : 0);
      var v = Math.round(Math.max(-60, Math.min(15, -1 - 20 * Math.log10(p) - me)) * 10) / 10;
      mark(); if (v) c.vol = v; else delete c.vol; changed(); sync(S.t.edit, E.playing);
      toast('ノーマライズしました（' + (v > 0 ? '+' : '') + v.toFixed(1) + ' dB）');
    },
    weRev: function () { var c = wClip(); if (!c) return; if (!c.rev && (hasSpeed(c) || c.sa)) return; mark(); if (c.rev) delete c.rev; else c.rev = 1; changed(); sync(S.t.edit, E.playing); },
    weUnsil: function () { var c = wClip(); if (!c || !c.sil) return; mark(); delete c.sil; changed(); sync(S.t.edit, E.playing); },
    weEnvClr: function () { var c = wClip(); if (!c || !c.env) return; mark(); delete c.env; changed(); sync(S.t.edit, E.playing); },
  };
}

/** 読み込んだときの準備（mixer.ts の init から） */
export function initClip() {
  document.addEventListener('change', onChange);
}
