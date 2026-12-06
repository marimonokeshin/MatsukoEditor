// スペクトログラム（docs/audio-plan.md の段階 4）。Rust の crates/matsuko-audio/src/spec.rs と同じ計算。
//
// 素材の a〜b 秒を、横 cols 列・縦 bins 段の明るさ（0〜255）にする。段は低い音（0）から高い音へ、対数の目盛り（SPEC_FMIN〜SPEC_FMAX Hz）。
// 列ごとに、その列の真ん中の SPEC_N サンプル（左右の平均）にハン窓をかけて FFT し、段に入る周波数のいちばん強い値を使う。
// 明るさは、0 dBFS の正弦波を 255、−SPEC_RANGE dB 以下を 0 にした直線

export const SPEC_N = 2048;
export const SPEC_FMIN = 40;
export const SPEC_FMAX = 20000;
export const SPEC_RANGE = 100;

/** 段の境目の周波数（bins + 1 個） */
export function specEdges(bins: number, sr: number): number[] {
  const hi = Math.min(SPEC_FMAX, sr / 2), lo = SPEC_FMIN, e: number[] = [];
  for (let k = 0; k <= bins; k++) e.push(lo * Math.pow(hi / lo, k / bins));
  return e;
}

/** 複素数の FFT（その場で。n は 2 のべき） */
export function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const a = -2 * Math.PI / len, wr = Math.cos(a), wi = Math.sin(a), h = len >> 1;
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < h; k++) {
        const p = i + k, q = p + h, xr = re[q] * cr - im[q] * ci, xi = re[q] * ci + im[q] * cr;
        re[q] = re[p] - xr; im[q] = im[p] - xi; re[p] += xr; im[p] += xi;
        const t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t;
      }
    }
  }
}

/** パワー（FFT の 0〜N/2 の大きさの 2 乗）を段の明るさにする */
export function specColumn(pow: Float64Array, bins: number, sr: number, out: Uint8Array, at: number): void {
  const e = specEdges(bins, sr), hz = sr / SPEC_N, ref = (SPEC_N / 4) * (SPEC_N / 4), half = SPEC_N / 2;
  for (let k = 0; k < bins; k++) {
    let i0 = Math.floor(e[k] / hz), i1 = Math.ceil(e[k + 1] / hz);
    i0 = Math.max(1, Math.min(half, i0)); i1 = Math.max(i0 + 1, Math.min(half + 1, i1));
    let m = 0;
    for (let i = i0; i < i1; i++) if (pow[i] > m) m = pow[i];
    const db = m > 0 ? 10 * Math.log10(m / ref) : -999;
    out[at + k] = Math.round(Math.max(0, Math.min(1, (db + SPEC_RANGE) / SPEC_RANGE)) * 255);
  }
}

/** mono(i)：i 番目のサンプル（範囲の外は 0）。戻り値は列ごとに bins 個（列 x の段 k は x * bins + k） */
export function spectrogram(mono: (i: number) => number, sr: number, a: number, b: number, cols: number, bins: number): Uint8Array {
  const out = new Uint8Array(cols * bins), re = new Float64Array(SPEC_N), im = new Float64Array(SPEC_N), pow = new Float64Array(SPEC_N / 2 + 1);
  const win = new Float64Array(SPEC_N);
  for (let i = 0; i < SPEC_N; i++) win[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (SPEC_N - 1));
  for (let x = 0; x < cols; x++) {
    const c = Math.round((a + (b - a) * (x + 0.5) / cols) * sr) - SPEC_N / 2;
    for (let i = 0; i < SPEC_N; i++) { re[i] = mono(c + i) * win[i]; im[i] = 0; }
    fft(re, im);
    for (let i = 0; i <= SPEC_N / 2; i++) pow[i] = re[i] * re[i] + im[i] * im[i];
    specColumn(pow, bins, sr, out, x * bins);
  }
  return out;
}
