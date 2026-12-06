// 内蔵エフェクト（docs/audio-plan.md の段階 3）の項目。Rust の crates/matsuko-audio/src/fx.rs と共通の fxdefs.json を使う。
// トラック・バス・マスターの fx：[{id, k: 種類, off?: 止める, key?: ダッキングのきっかけのトラック, 項目…}]
import DEFS from './fxdefs.json';

export type FxKind = keyof typeof DEFS;
export interface Fx {
  id: string;
  k: string;
  off?: boolean;
  key?: string;
  [p: string]: unknown;
}
export interface Spec {
  id: string;
  kind: string;
  p: Record<string, number>;
  key: boolean;
}

const D = DEFS as unknown as Record<string, { n: string; p: Record<string, [number, number, number]> }>;

/** 追加できる順 */
export const FX_KINDS = ['eq', 'comp', 'lim', 'gate', 'dess', 'dn', 'rev', 'dly', 'duck'];
/** トラックだけに入れられるもの（ノイズ除去は素材を処理するので、ダッキングはきっかけのトラックが要るので） */
export const TRACK_ONLY = ['dn', 'duck'];

export function fxName(k: string): string {
  return D[k] ? D[k].n : k;
}
/** 項目の [初期値, 最小, 最大] */
export function fxRange(k: string, p: string): [number, number, number] | null {
  return (D[k] && D[k].p[p]) || null;
}
/** 項目の値（なければ初期値。範囲に収める） */
export function fxVal(f: Fx, p: string): number {
  const r = fxRange(f.k, p);
  if (!r) return 0;
  const v = typeof f[p] === 'number' ? (f[p] as number) : r[0];
  return Math.max(r[1], Math.min(r[2], v));
}
export function fxParams(k: string): string[] {
  return D[k] ? Object.keys(D[k].p) : [];
}
/** 新しいエフェクト（項目は初期値のまま。保存するのは変えたものだけ） */
export function newFx(k: string, list: Fx[] | undefined): Fx {
  let n = 1;
  while ((list || []).some((f) => f.id === 'f' + n)) n++;
  return { id: 'f' + n, k };
}

/** 鳴らすときに使う列（止めているもの・ノイズ除去・きっかけのないダッキングは除く）。ids はダッキングのきっかけにできるトラック */
export function fxSpecs(list: Fx[] | undefined, ids: string[], self?: string): Spec[] {
  return (list || [])
    .filter((f) => !f.off && D[f.k] && f.k !== 'dn')
    .filter((f) => f.k !== 'duck' || (!!f.key && f.key !== self && ids.indexOf(f.key) >= 0))
    .map((f) => {
      const p: Record<string, number> = {};
      fxParams(f.k).forEach((n) => (p[n] = fxVal(f, n)));
      return { id: f.id, kind: f.k, p, key: f.k === 'duck' };
    });
}
/** ノイズ除去の強さ（%。なければ null） */
export function denoiseOf(list: Fx[] | undefined): number | null {
  const f = (list || []).filter((x) => x.k === 'dn' && !x.off)[0];
  if (!f) return null;
  const v = Math.round(fxVal(f, 'st'));
  return v > 0 ? v : null;
}
