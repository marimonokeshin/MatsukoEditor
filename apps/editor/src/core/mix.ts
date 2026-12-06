// ミキサー（docs/audio-plan.md の段階 2）。Rust の crates/matsuko-audio/src/mix.rs と同じ計算。
//
// クリップの音 → トラック（音量・パン・オートメーション）→ 出力先のバス（なければマスター）。
// センドはフェーダーの後の音を、その量だけバスへも送る。バス（音量・パン・ミュート）→ マスター（音量）。
// パンはステレオのバランス（中央で両方 1。片側へ振ると反対側を下げる）。
import { interp, type Kf } from './keyframes';

/** フェーダーの範囲（dB）。下限以下は無音 */
export const FADER_MIN = -60;
export const FADER_MAX = 12;

/** dB を倍に（下限以下は 0） */
export function dbGain(db: number | undefined | null): number {
  if (db == null) return 1;
  return db <= FADER_MIN ? 0 : Math.pow(10, db / 20);
}
/** 倍を dB に（0 は −∞） */
export function gainDb(g: number): number {
  return g > 0 ? 20 * Math.log10(g) : -Infinity;
}
/** パン（−100〜100）の左右の掛け具合 */
export function panGains(p: number | undefined | null): [number, number] {
  const q = Math.max(-1, Math.min(1, (p || 0) / 100));
  return [q > 0 ? 1 - q : 1, q < 0 ? 1 + q : 1];
}

/* フェーダーの位置（0〜1）と dB の対応。0 dB を 3/4 の高さに置き、下のほうほど詰める */
const FPTS: [number, number][] = [
  [FADER_MIN, 0],
  [-40, 0.12],
  [-24, 0.3],
  [-12, 0.5],
  [-6, 0.62],
  [0, 0.75],
  [6, 0.875],
  [FADER_MAX, 1],
];
export function faderPos(db: number): number {
  if (!(db > FADER_MIN)) return 0;
  if (db >= FADER_MAX) return 1;
  for (let i = 1; i < FPTS.length; i++) {
    const [d1, p1] = FPTS[i];
    if (db <= d1) {
      const [d0, p0] = FPTS[i - 1];
      return p0 + ((db - d0) / (d1 - d0)) * (p1 - p0);
    }
  }
  return 1;
}
export function faderDb(pos: number): number {
  if (pos <= 0) return FADER_MIN;
  if (pos >= 1) return FADER_MAX;
  for (let i = 1; i < FPTS.length; i++) {
    const [d1, p1] = FPTS[i];
    if (pos <= p1) {
      const [d0, p0] = FPTS[i - 1];
      return d0 + ((pos - p0) / (p1 - p0)) * (d1 - d0);
    }
  }
  return FADER_MAX;
}
/** フェーダーの目盛り */
export const FADER_TICKS = [12, 6, 0, -6, -12, -24, -40];

/** 音量・パンを持つもの（トラック・バス） */
export interface Strip {
  id?: string;
  vol?: number;
  pan?: number;
  au?: { vol?: Kf[]; pan?: Kf[] };
  /** エフェクト（プラグインのオートメーション pa を読む） */
  fx?: { id: string; k: string; pa?: Record<string, Kf[]>; [p: string]: unknown }[];
}
export type AutoProp = 'vol' | 'pan';
export const AUTO_DEF: Record<AutoProp, number> = { vol: 0, pan: 0 };
export const AUTO_RANGE: Record<AutoProp, [number, number]> = { vol: [FADER_MIN, FADER_MAX], pan: [-100, 100] };

/* オートメーションの対象：'vol'・'pan'、またはプラグインのパラメーター 'p:トラックの id:エフェクトの id:パラメーターの id'。
   プラグインの値は、最小〜最大の割合（0〜1）で持つ（エフェクトの pa。Rust は crates/matsuko-audio/src/fx.rs の PlugRef） */
export type AutoKey = AutoProp | string;
export function plugAutoKey(track: string, fx: string, param: number | string): string {
  return 'p:' + track + ':' + fx + ':' + param;
}
/** プラグインのパラメーターなら、その中身 */
export function plugAutoOf(p: AutoKey): { track: string; fx: string; param: string } | null {
  if (p === 'vol' || p === 'pan' || p.indexOf('p:') !== 0) return null;
  const q = p.split(':');
  return q.length === 4 ? { track: q[1], fx: q[2], param: q[3] } : null;
}
export function autoRange(p: AutoKey): [number, number] {
  return p === 'vol' || p === 'pan' ? AUTO_RANGE[p] : [0, 1];
}
/** プラグインのパラメーターのとき、そのエフェクト（このトラックのものでなければ null） */
export function autoFx(s: Strip, p: AutoKey) {
  const q = plugAutoOf(p);
  if (!q || (s.id != null && s.id !== q.track)) return null;
  return (s.fx || []).find((f) => f.id === q.fx && f.k === 'plug') || null;
}

export function autoList(s: Strip, p: AutoKey): Kf[] | null {
  const q = plugAutoOf(p);
  if (q) {
    const f = autoFx(s, p),
      l = f && f.pa && f.pa[q.param];
    return l && l.length ? l : null;
  }
  const l = s.au && s.au[p as AutoProp];
  return l && l.length ? l : null;
}
/** タイムラインの秒 t のときの値（オートメーションがあればそちら） */
export function stripVal(s: Strip, p: AutoProp, t: number): number {
  const l = autoList(s, p);
  return l ? interp(l, t) : (s[p] ?? AUTO_DEF[p]);
}
/** タイムラインの秒 t のときの、左右の掛け具合 */
export function stripGains(s: Strip, t: number): [number, number] {
  const g = dbGain(stripVal(s, 'vol', t)),
    [l, r] = panGains(stripVal(s, 'pan', t));
  return [g * l, g * r];
}

/** オートメーションの点を置く（同じ時刻なら値を変える） */
export function setAuto(s: Strip, p: AutoKey, t: number, v: number): void {
  const [lo, hi] = autoRange(p),
    q = plugAutoOf(p),
    k = q ? 1000 : 10;
  v = Math.round(Math.max(lo, Math.min(hi, v)) * k) / k;
  t = Math.max(0, Math.round(t * 1000) / 1000);
  let l: Kf[];
  if (q) {
    const f = autoFx(s, p);
    if (!f) return;
    f.pa = f.pa || {};
    l = f.pa[q.param] = f.pa[q.param] || [];
  } else {
    s.au = s.au || {};
    l = s.au[p as AutoProp] = s.au[p as AutoProp] || [];
  }
  const i = l.findIndex((x) => Math.abs(x.t - t) < 0.004);
  if (i >= 0) l[i].v = v;
  else {
    l.push({ t, v });
    l.sort((a, b) => a.t - b.t);
  }
}
/** i 番目の点を消す。空になったらオートメーションごと消す */
export function delAuto(s: Strip, p: AutoKey, i: number): void {
  const q = plugAutoOf(p);
  if (q) {
    const f = autoFx(s, p),
      l = f && f.pa && f.pa[q.param];
    if (!f || !l) return;
    l.splice(i, 1);
    if (!l.length) delete f.pa![q.param];
    if (f.pa && !Object.keys(f.pa).length) delete f.pa;
    return;
  }
  const l = s.au && s.au[p as AutoProp];
  if (!l) return;
  l.splice(i, 1);
  if (!l.length) delete s.au![p as AutoProp];
  if (s.au && !s.au.vol && !s.au.pan) delete s.au;
}

/** ラウドネスの目標（LUFS） */
export const LUFS_TARGETS: [number, string][] = [
  [-14, 'YouTube・配信 −14'],
  [-16, 'ポッドキャスト −16'],
  [-23, '放送 −23'],
];
