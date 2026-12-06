// @ts-nocheck
/* デスクトップ版の音：音声エンジン（Rust・cpal。docs/audio-plan.md の段階 1）で鳴らす。
   画面は音声トラックのクリップを渡し（速さの変わるクリップは、書き出しと同じく速さが一定の区間に分ける）、
   再生中はエンジンのいま聞こえている位置に、映像の時計を合わせる */
import { HOST } from './desktop';
import { P } from './project';
import { splitSpeedClips } from './exporter';
import { ps } from './projectSettings';
import { toast } from './menus';

export var NA = { failed: false, sig: '', busy: false, ema: null, from: 0 };

/** エンジンで鳴らすか（デスクトップ版で、音を出す機器が使えるとき） */
export function naOn() { return !!(HOST && HOST.audio && !NA.failed); }

var KEEP = ['id', 'tr', 'type', 'start', 'in', 'out', 'm', 'vol', 'fin', 'fout', 'spd', 'sa', 'kf', 'env', 'fic', 'foc', 'xa', 'rev', 'ch', 'sil'];
function payload() {
  var tracks = P.tracks.filter(function (t) { return t.kind === 'a'; }).map(function (t) { return { id: t.id, kind: 'a', h: t.h || 40, mute: !!t.mute, solo: !!t.solo, vol: t.vol, pan: t.pan, out: t.out || null, sends: t.sends || [], au: t.au || null, fx: t.fx || [] }; });
  var ids = {}; tracks.forEach(function (t) { ids[t.id] = 1; });
  var raw = P.clips.filter(function (c) { return c.type === 'media' && ids[c.tr]; }).map(function (c) {
    var o = {}; KEEP.forEach(function (k) { if (c[k] != null) o[k] = c[k]; });
    if (o.kf) o.kf = o.kf.spd ? { spd: o.kf.spd } : undefined; return o;
  });
  var clips = splitSpeedClips(raw, ps().fps).map(function (c) { delete c.kf; return c; });
  var used = {}; clips.forEach(function (c) { used[c.m] = 1; });
  var media = P.media.filter(function (m) { return used[m.id]; }).map(function (m) { return { id: m.id, n: m.n, k: m.k, d: m.d || 0, file: m.file || 0, noAudio: m.noAudio || 0, path: m.path || null }; });
  return { v: 2, media: media, tracks: tracks, clips: clips, buses: P.buses || [], master: P.master || null };
}

/** 変わっていれば、エンジンに渡し直す（再生中も編集が届く。止まっていても素材の読み込みを先に始める） */
export function naSync() {
  if (!naOn()) return;
  var p = payload(), s = JSON.stringify(p);
  if (s === NA.sig) return;
  NA.sig = s;
  HOST.audio.set(p).catch(function (e) { NA.sig = ''; console.warn('audio_set', e); });
}

/** t 秒から鳴らす。使えなければ false を返し、今までの鳴らし方（audio 要素）に戻す */
export function naPlay(t) {
  if (!naOn()) return Promise.resolve(false);
  naSync(); NA.ema = null; NA.from = performance.now();
  return HOST.audio.play(t).then(function () { return true; }).catch(function (e) {
    NA.failed = true; toast('音声エンジンで音を出せませんでした（' + e + '）'); return false;
  });
}
/** メーター（peaks：id と master → [左, 右]、m・s・i：ラウドネス）。鳴らしていなければ null */
export function naMeters() { return naOn() ? HOST.audio.meters() : Promise.resolve(null); }
export function naStop() { if (HOST && HOST.audio) HOST.audio.stop().catch(function () {}); }

/** 再生中に呼ぶ：エンジンの位置を聞き、時計（clock() で今の秒、shift(ms) でずらす）を音に合わせる */
export function naFollow(clock, shift) {
  if (!naOn() || NA.busy) return;
  /* 鳴り始めの少しの間は、出力の遅れが落ち着かないので見ない */
  if (performance.now() - NA.from < 400) return;
  NA.busy = true;
  var asked = performance.now();
  HOST.audio.pos().then(function (p) {
    NA.busy = false;
    if (p == null) return;
    /* 問い合わせの往復の半分だけ、聞こえている位置を進める */
    var heard = p + (performance.now() - asked) / 2000, d = clock() - heard;
    NA.ema = NA.ema == null ? d : NA.ema * 0.8 + d * 0.2;
    if (Math.abs(d) > 0.5) { shift(d * 1000); NA.ema = null; return; }
    if (Math.abs(NA.ema) > 0.03) { shift(NA.ema * 1000); NA.ema = null; }
  }).catch(function () { NA.busy = false; });
}
