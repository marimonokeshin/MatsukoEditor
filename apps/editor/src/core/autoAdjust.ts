// 自動調整（docs/audio-plan.md の段階 7）の判断。解析（core/analysis.ts）の結果から、普通の設定の値を決める。
// 結果は、クリップの音量・トラックのフェーダー・エフェクト・オートメーションの点として入れるので、あとから手で直せる。
//
// 時間の並び（Series）は 0.1 秒ごと。クリップの音量・エンベロープ・フェードをかけたあと、トラックのフェーダーの前の音
import { AB_NB, lufsOf } from './analysis';
import type { Kf } from './keyframes';

export interface Series {
  n: number;
  /** K 特性の 2 乗平均（足したもの） */
  ms: Float64Array;
  /** 帯域のパワー（倍。足したもの） */
  b: Float64Array;
  /** 声の区間なら 1 */
  sp: Uint8Array;
}
export function newSeries(n: number): Series {
  n = Math.max(0, Math.ceil(n));
  return { n, ms: new Float64Array(n), b: new Float64Array(n * AB_NB), sp: new Uint8Array(n) };
}

/** 役割：声・BGM・効果音・対象外 */
export type Role = 'v' | 'm' | 's' | 'x';
export const ROLES: [string, string][] = [['', '自動'], ['v', '声'], ['m', 'BGM'], ['s', '効果音'], ['x', '対象外']];

export function percentile(a: number[], p: number): number {
  if (!a.length) return NaN;
  const s = a.slice().sort((x, y) => x - y), i = (s.length - 1) * p, lo = Math.floor(i), hi = Math.ceil(i);
  return s[lo] + (s[hi] - s[lo]) * (i - lo);
}
const r1 = (v: number) => Math.round(v * 10) / 10;
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

/** ゲートつきのラウドネス（BS.1770：400 ミリ秒の窓を 100 ミリ秒ずつ、−70 LUFS と −10 LU のゲート）。use(i) が真のブロックを中心にした窓だけ */
export function gatedLufs(ms: ArrayLike<number>, use?: (i: number) => boolean): number {
  const n = ms.length, w: number[] = [];
  if (n < 4) { let s = 0; for (let i = 0; i < n; i++) s += ms[i]; return n ? lufsOf(s / n) : -Infinity; }
  for (let j = 0; j + 4 <= n; j++) {
    if (use && !(use(j + 1) || use(j + 2))) continue;
    const m = (ms[j] + ms[j + 1] + ms[j + 2] + ms[j + 3]) / 4;
    if (lufsOf(m) > -70) w.push(m);
  }
  if (!w.length) return -Infinity;
  const th = lufsOf(w.reduce((a, b) => a + b, 0) / w.length) - 10, g = w.filter((m) => lufsOf(m) > th);
  return g.length ? lufsOf(g.reduce((a, b) => a + b, 0) / g.length) : -Infinity;
}

/** 声の区間（VAD）：静かなところより 10 dB 以上大きく、声の帯域（160〜5000 Hz）が半分以上で、音の大きさが揺れている（音節）ところ。
    bdb は帯域の dB（ブロックごとに AB_NB 個） */
export function detectSpeech(ms: ArrayLike<number>, bdb: ArrayLike<number>, n: number): Uint8Array {
  const L = new Float64Array(n), act: number[] = [], out = new Uint8Array(n);
  for (let i = 0; i < n; i++) { L[i] = lufsOf(ms[i]); if (L[i] > -60) act.push(L[i]); }
  if (!act.length) return out;
  const floor = percentile(act, 0.1), cand = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    if (!(L[i] > Math.max(floor + 10, -50))) continue;
    let all = 0, sp = 0;
    for (let q = 0; q < AB_NB; q++) { const p = Math.pow(10, bdb[i * AB_NB + q] / 10); all += p; if (q >= 1 && q <= 5) sp += p; }
    if (all > 0 && sp / all > 0.5) cand[i] = 1;
  }
  for (let i = 0; i < n; i++) {
    if (!cand[i]) continue;
    let s = 0, s2 = 0, c = 0;
    for (let j = Math.max(0, i - 5); j < Math.min(n, i + 6); j++) { const v = Math.max(L[j], -70); s += v; s2 += v * v; c++; }
    const sd = Math.sqrt(Math.max(0, s2 / c - (s / c) * (s / c)));
    if (sd > 2.5) out[i] = 1;
  }
  return smooth(out, 3, 3, 2);
}
/** gap ブロック以下のすき間を埋め、min ブロックより短い区間を消し、前後に pad ブロック広げる */
export function smooth(a: Uint8Array, gap: number, min: number, pad: number): Uint8Array {
  const n = a.length, o = a.slice();
  let last = -1;
  for (let i = 0; i < n; i++) if (o[i]) { if (last >= 0 && i - last - 1 <= gap) for (let j = last + 1; j < i; j++) o[j] = 1; last = i; }
  for (let i = 0; i < n;) { if (!o[i]) { i++; continue; } let j = i; while (j < n && o[j]) j++; if (j - i < min) for (let k = i; k < j; k++) o[k] = 0; i = j; }
  const p = o.slice();
  for (let i = 0; i < n; i++) if (o[i]) for (let j = Math.max(0, i - pad); j <= Math.min(n - 1, i + pad); j++) p[j] = 1;
  return p;
}

/** 音量をそろえる：ラウドネスの中央値（target があればそれ）に合わせる、クリップごとの音量の変化（dB） */
export function matchGains(items: { id: string; lufs: number }[], target?: number): Record<string, number> {
  const ok = items.filter((x) => isFinite(x.lufs)), o: Record<string, number> = {};
  if (!ok.length) return o;
  const t = target != null ? target : percentile(ok.map((x) => x.lufs), 0.5);
  ok.forEach((x) => { o[x.id] = r1(clamp(t - x.lufs, -24, 24)); });
  return o;
}

/** 自動ミックス：声を voice（LUFS）に、BGM は声より music dB 下、効果音は sfx dB 下にするフェーダーの値 */
export interface MixOpt { voice: number; music: number; sfx: number }
export const MIX_DEF: MixOpt = { voice: -18, music: 15, sfx: 8 };
export function mixFaders(list: { id: string; role: Role; lufs: number }[], opt: MixOpt = MIX_DEF): Record<string, number> {
  const o: Record<string, number> = {};
  list.forEach((t) => {
    if (!isFinite(t.lufs) || t.role === 'x') return;
    const want = t.role === 'v' ? opt.voice : t.role === 'm' ? opt.voice - opt.music : opt.voice - opt.sfx;
    o[t.id] = r1(clamp(want - t.lufs, -60, 12));
  });
  return o;
}

/* ---- 声の自動補正 ---- */
/** 話し声の長い時間の平均の形（帯域ごとの dB。315〜630 Hz を 0） */
export const SPEECH_REF = [-6, -2, 0, -2, -6, -11, -17, -26];
export interface VoiceStats {
  /** 声の区間の、帯域ごとの平均（dB） */
  bands: number[];
  /** 声の区間のブロックのラウドネス（LUFS） */
  levels: number[];
  /** 声のないところ（音のある）の大きさ（LUFS。なければ −∞） */
  noise: number;
  /** 5〜10 kHz の、声の区間の 90 パーセンタイル（dB） */
  sib: number;
}
export function voiceStats(s: Series): VoiceStats | null {
  const lv: number[] = [], nz: number[] = [], bp = new Array(AB_NB).fill(0), sb: number[] = [];
  let c = 0;
  for (let i = 0; i < s.n; i++) {
    const L = lufsOf(s.ms[i]);
    if (s.sp[i]) { if (L > -70) { lv.push(L); c++; for (let q = 0; q < AB_NB; q++) bp[q] += s.b[i * AB_NB + q]; const v = s.b[i * AB_NB + 6]; sb.push(v > 0 ? 10 * Math.log10(v) : -120); } }
    else if (L > -90) nz.push(L);
  }
  if (c < 10) return null;
  return { bands: bp.map((p) => (p > 0 ? 10 * Math.log10(p / c) : -120)), levels: lv, noise: nz.length >= 5 ? percentile(nz, 0.5) : -Infinity, sib: percentile(sb, 0.9) };
}
export interface AutoFx { k: string; p: Record<string, number> }
/** 声のエフェクト：EQ（こもり・耳に痛い帯域・明るさ）、コンプレッサー、ディエッサー、雑音（ノイズ除去が使えればそれ、なければゲート） */
export function voiceFx(st: VoiceStats, dn: boolean): AutoFx[] {
  const d0 = st.bands.map((v, i) => v - SPEECH_REF[i]), off = (d0[2] + d0[3] + d0[4]) / 3, dev = d0.map((v) => v - off), o: AutoFx[] = [];
  const p10 = percentile(st.levels, 0.1), p50 = percentile(st.levels, 0.5), p95 = percentile(st.levels, 0.95), snr = p50 - st.noise;
  if (isFinite(st.noise) && snr < 35) {
    if (dn) o.push({ k: 'dn', p: { st: Math.round(clamp((35 - snr) * 4, 30, 100)) } });
    else o.push({ k: 'gate', p: { th: Math.round(clamp(Math.min(st.noise + 6, p10 - 6), -80, 0)), rg: snr < 20 ? 30 : 18 } });
  }
  const eq: Record<string, number> = { lc: 80 }, mud = Math.max(dev[1], dev[2]);
  if (mud > 2) { eq.p1f = dev[1] > dev[2] ? 220 : 400; eq.p1g = -r1(Math.min(8, (mud - 1) * 0.8)); eq.p1q = 1.2; }
  if (dev[5] > 2.5) { eq.p2f = 3500; eq.p2g = -r1(Math.min(8, (dev[5] - 1.5) * 0.8)); eq.p2q = 1.5; }
  else if (dev[5] < -4) { eq.p2f = 3000; eq.p2g = r1(Math.min(5, (-dev[5] - 2) * 0.6)); eq.p2q = 0.8; }
  if (dev[6] < -6) { eq.hsf = 8000; eq.hsg = r1(Math.min(4, (-dev[6] - 4) * 0.5)); }
  o.push({ k: 'eq', p: eq });
  const range = p95 - p10, ra = range > 18 ? 4 : range > 10 ? 3 : 2, th = Math.round(clamp(p50 - 2, -60, 0));
  o.push({ k: 'comp', p: { th, ra, kn: 6, at: 10, re: 150, mu: r1(clamp((p95 - th) * (1 - 1 / ra) * 0.5, 0, 12)) } });
  if (dev[6] > -3) o.push({ k: 'dess', p: { f: 6500, th: Math.round(clamp(st.sib - 6, -60, 0)), am: Math.round(clamp(6 + dev[6], 4, 12)) } });
  return o;
}

/* ---- 自動ダッキング ---- */
/** 声の区間（秒）。gap 秒より短いすき間はつなぐ */
export function regions(sp: Uint8Array, rate: number, gap = 1): [number, number][] {
  const o: [number, number][] = [];
  for (let i = 0; i < sp.length;) { if (!sp[i]) { i++; continue; } let j = i; while (j < sp.length && sp[j]) j++; o.push([i / rate, j / rate]); i = j; }
  const m: [number, number][] = [];
  o.forEach((r) => { const l = m[m.length - 1]; if (l && r[0] - l[1] < gap) l[1] = r[1]; else m.push([r[0], r[1]]); });
  return m;
}
/** BGM のフェーダーのオートメーション：声の区間で depth dB 下げる（att 秒前から下げ始め、rel 秒かけて戻す） */
export function duckKfs(regs: [number, number][], base: number, depth: number, att = 0.3, rel = 0.8): Kf[] {
  const lo = r1(clamp(base + depth, -60, 12)), b = r1(base), m: [number, number][] = [];
  regs.forEach((r) => { const l = m[m.length - 1]; if (l && r[0] - att - (l[1] + rel) < 0.3) l[1] = Math.max(l[1], r[1]); else m.push([r[0], r[1]]); });
  const o: Kf[] = [], t3 = (v: number) => Math.round(Math.max(0, v) * 1000) / 1000;
  m.forEach((r) => {
    if (r[0] - att > 0) o.push({ t: t3(r[0] - att), v: b }); else if (!o.length) o.push({ t: 0, v: lo });
    o.push({ t: t3(r[0]), v: lo }, { t: t3(r[1]), v: lo }, { t: t3(r[1] + rel), v: b });
  });
  return o.filter((k, i) => i === 0 || k.t > o[i - 1].t + 1e-4);
}

/** 役割の見当：声の区間の割合が多ければ声、6 秒以上鳴っていれば BGM、それ以外は効果音 */
export function guessRole(s: Series, narration: boolean): Role {
  let on = 0, sp = 0;
  for (let i = 0; i < s.n; i++) if (lufsOf(s.ms[i]) > -60) { on++; if (s.sp[i]) sp++; }
  if (!on) return 'x';
  if (narration || sp / on > 0.35) return 'v';
  return on >= 60 ? 'm' : 's';
}
