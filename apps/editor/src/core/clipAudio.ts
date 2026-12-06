// クリップの音の編集（docs/audio-plan.md の段階 4）。Rust の crates/matsuko-audio/src/mix.rs（Item）と同じ計算。
//
// どれも元のファイルは変えず、鳴らすときに計算する。s はクリップの頭からの秒（タイムラインの秒）。
// エンベロープの点と無音にする範囲は、クリップの in と同じ目盛り（頭をトリムしても、音とずれない）。s のときは in + s
// - env：エンベロープ（{t, v: dB}）。クリップの音量（vol）に足す。点の間は直線
// - fic・foc：フェードイン・フェードアウトの曲線（lin・pow・slow・fast・s）
// - xa：前のクリップ（同じトラックで、終わりがこのクリップの頭）とのクロスフェードの長さ（秒）。
//   つなぎ目をまたいで、前のクリップは終わりより d/2 後まで、このクリップは頭より d/2 前から鳴らし、等パワーで入れ替える
// - rev：逆再生。ch：チャンネル（mono・swap・l・r）。sil：無音にする範囲（[始め, 終わり]）

/** フェードの曲線 */
export type FadeCurve = 'lin' | 'pow' | 'slow' | 'fast' | 's';
export const FADE_CURVES: [FadeCurve, string][] = [['lin', '直線'], ['pow', '等パワー'], ['slow', 'ゆっくり'], ['fast', 'すばやく'], ['s', 'S 字']];
/** チャンネルの扱い（'' はそのまま） */
export type ChMode = '' | 'mono' | 'swap' | 'l' | 'r';
export const CH_MODES: [ChMode, string][] = [['', 'ステレオ'], ['mono', 'モノラル'], ['swap', '左右入れ替え'], ['l', '左だけ'], ['r', '右だけ']];
/** 無音にする範囲の端を、この秒数でなめらかにする */
export const SIL_RAMP = 0.005;

/** 曲線（0〜1 → 0〜1） */
export function curve(k: string | undefined | null, u: number): number {
  u = Math.max(0, Math.min(1, u));
  switch (k) {
    case 'pow': return Math.sin(u * Math.PI / 2);
    case 'slow': return u * u;
    case 'fast': return 1 - (1 - u) * (1 - u);
    case 's': return (1 - Math.cos(Math.PI * u)) / 2;
    default: return u;
  }
}

/** フェードの長さ（足してクリップより長いときは、同じ割合で縮める） */
export function fadeLens(len: number, fin?: number | null, fout?: number | null): [number, number] {
  let fi = Math.max(0, +(fin || 0)), fo = Math.max(0, +(fout || 0));
  if (fi + fo > len && fi + fo > 0) { const k = len / (fi + fo); fi *= k; fo *= k; }
  return [fi, fo];
}

export interface EnvPt { t: number; v: number }
/** エンベロープの dB（点がなければ 0。端より外は端の値） */
export function envDb(env: EnvPt[] | undefined | null, s: number): number {
  if (!env || !env.length) return 0;
  if (s <= env[0].t) return env[0].v;
  const last = env[env.length - 1];
  if (s >= last.t) return last.v;
  for (let i = 1; i < env.length; i++) {
    const b = env[i];
    if (s <= b.t) { const a = env[i - 1], d = b.t - a.t; return d > 1e-9 ? a.v + (b.v - a.v) * (s - a.t) / d : b.v; }
  }
  return last.v;
}

/** 無音にする範囲の掛け具合（範囲の中は 0、端は SIL_RAMP 秒でつなぐ） */
export function silGain(sil: [number, number][] | undefined | null, s: number): number {
  if (!sil || !sil.length) return 1;
  let g = 1;
  for (const r of sil) {
    const a = Math.min(r[0], r[1]), b = Math.max(r[0], r[1]);
    if (s >= a && s <= b) return 0;
    if (s < a && a - s < SIL_RAMP) g = Math.min(g, (a - s) / SIL_RAMP);
    else if (s > b && s - b < SIL_RAMP) g = Math.min(g, (s - b) / SIL_RAMP);
  }
  return g;
}

/** 鳴らすときのクリップの音の設定。xh・xt はクロスフェードで頭より前・終わりより後ろへ伸ばす秒（d/2）。off はクリップの in */
export interface ClipAudio {
  len: number;
  off?: number;
  vol?: number | null;
  fin?: number | null;
  fout?: number | null;
  fic?: string | null;
  foc?: string | null;
  env?: EnvPt[] | null;
  sil?: [number, number][] | null;
  xh?: number;
  xt?: number;
}

/** フェード（クロスフェードを含む）の掛け具合。s はクリップの頭からの秒（クロスフェードの間は 0 より前・len より後ろもある） */
export function fadeGain(a: ClipAudio, s: number): number {
  const L = a.len, xh = a.xh || 0, xt = a.xt || 0, f = fadeLens(L, xh > 0 ? 0 : a.fin, xt > 0 ? 0 : a.fout);
  let g = 1;
  if (xh > 0) g *= curve('pow', (s + xh) / (2 * xh));
  else if (s < 0) return 0;
  else if (f[0] > 0 && s < f[0]) g *= curve(a.fic, s / f[0]);
  if (xt > 0) g *= curve('pow', (L + xt - s) / (2 * xt));
  else if (s > L) return 0;
  else if (f[1] > 0 && s > L - f[1]) g *= curve(a.foc, (L - s) / f[1]);
  return g;
}

/** クリップの頭から s 秒の音量（倍）：音量（dB）＋エンベロープ、フェード、無音にする範囲 */
export function clipGain(a: ClipAudio, s: number): number {
  const o = a.off || 0, db = (a.vol || 0) + envDb(a.env, s + o);
  if (db <= -60) return 0;
  return Math.pow(10, db / 20) * fadeGain(a, s) * silGain(a.sil, s + o);
}

/** チャンネルの扱い */
export function chMap(mode: string | undefined | null, l: number, r: number): [number, number] {
  switch (mode) {
    case 'mono': { const m = (l + r) / 2; return [m, m]; }
    case 'swap': return [r, l];
    case 'l': return [l, l];
    case 'r': return [r, r];
    default: return [l, r];
  }
}

/** クロスフェードの長さ：指定の長さを、両方のクリップの長さと、素材の余り（前のクリップの終わりより後ろ・後ろのクリップの頭より前。秒）の 2 倍までに収める */
export function xfadeLen(d: number, aLen: number, bLen: number, aTail: number, bHead: number): number {
  return Math.max(0, Math.min(d, aLen, bLen, 2 * Math.max(0, aTail), 2 * Math.max(0, bHead)));
}
