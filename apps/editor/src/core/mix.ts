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
  vol?: number;
  pan?: number;
  au?: { vol?: Kf[]; pan?: Kf[] };
}
export type AutoProp = 'vol' | 'pan';
export const AUTO_DEF: Record<AutoProp, number> = { vol: 0, pan: 0 };
export const AUTO_RANGE: Record<AutoProp, [number, number]> = { vol: [FADER_MIN, FADER_MAX], pan: [-100, 100] };

export function autoList(s: Strip, p: AutoProp): Kf[] | null {
  const l = s.au && s.au[p];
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
export function setAuto(s: Strip, p: AutoProp, t: number, v: number): void {
  const [lo, hi] = AUTO_RANGE[p];
  v = Math.round(Math.max(lo, Math.min(hi, v)) * 10) / 10;
  t = Math.max(0, Math.round(t * 1000) / 1000);
  s.au = s.au || {};
  const l = (s.au[p] = s.au[p] || []);
  const i = l.findIndex((k) => Math.abs(k.t - t) < 0.004);
  if (i >= 0) l[i].v = v;
  else {
    l.push({ t, v });
    l.sort((a, b) => a.t - b.t);
  }
}
/** i 番目の点を消す。空になったらオートメーションごと消す */
export function delAuto(s: Strip, p: AutoProp, i: number): void {
  const l = s.au && s.au[p];
  if (!l) return;
  l.splice(i, 1);
  if (!l.length) delete s.au![p];
  if (s.au && !s.au.vol && !s.au.pan) delete s.au;
}

/** ラウドネスの目標（LUFS） */
export const LUFS_TARGETS: [number, string][] = [
  [-14, 'YouTube・配信 −14'],
  [-16, 'ポッドキャスト −16'],
  [-23, '放送 −23'],
];
