// 自動調整（docs/audio-plan.md の段階 7）のための、素材の音の解析。Rust の crates/matsuko-audio/src/analyze.rs と同じ計算。
//
// 素材を 0.1 秒（ブロック）ごとに、次の 3 つにする：
// - ms：K 特性（ITU-R BS.1770）をかけた 2 乗平均を、チャンネルで足したもの（ラウドネス = −0.691 + 10 log10）
// - pk：ピーク（倍）
// - b：AB_BANDS の帯域ごとのパワー（dB。0 dBFS の正弦波がおよそ +1.8）。ブロックの頭から AB_N サンプル（左右の平均）にハン窓をかけて FFT
import { fft } from './spectro';

export const AB_RATE = 10;
export const AB_N = 2048;
/** 帯域の境目（Hz）。8 帯域 */
export const AB_BANDS = [80, 160, 315, 630, 1250, 2500, 5000, 10000, 16000];
export const AB_NB = AB_BANDS.length - 1;
export const AB_FLOOR = -120;

export interface Blocks {
  r: number;
  n: number;
  ms: Float32Array;
  pk: Float32Array;
  b: Float32Array;
}

interface Bq { b0: number; b1: number; b2: number; a1: number; a2: number; z1: number; z2: number }
/** K 特性の 2 段のフィルター（どのサンプリング周波数でも） */
export function kCoefs(sr: number): [number[], number[]][] {
  let K = Math.tan(Math.PI * 1681.974450955533 / sr), Q = 0.7071752369554196;
  const Vh = Math.pow(10, 3.999843853973347 / 20), Vb = Math.pow(Vh, 0.4996667741545416);
  let a0 = 1 + K / Q + K * K;
  const s1: [number[], number[]] = [[(Vh + Vb * K / Q + K * K) / a0, 2 * (K * K - Vh) / a0, (Vh - Vb * K / Q + K * K) / a0], [2 * (K * K - 1) / a0, (1 - K / Q + K * K) / a0]];
  K = Math.tan(Math.PI * 38.13547087602444 / sr); Q = 0.5003270373238773; a0 = 1 + K / Q + K * K;
  const s2: [number[], number[]] = [[1, -2, 1], [2 * (K * K - 1) / a0, (1 - K / Q + K * K) / a0]];
  return [s1, s2];
}
function bq(c: [number[], number[]]): Bq { return { b0: c[0][0], b1: c[0][1], b2: c[0][2], a1: c[1][0], a2: c[1][1], z1: 0, z2: 0 }; }
function run(f: Bq, x: number): number { const y = f.b0 * x + f.z1; f.z1 = f.b1 * x - f.a1 * y + f.z2; f.z2 = f.b2 * x - f.a2 * y; return y; }

/** 少しずつ解析する（画面を止めないため）。chs は左右（1 つでもよい） */
export class Analyzer {
  sr: number; B: number; n: number; out: Blocks; chs: Float32Array[]; done = 0;
  private f: Bq[][]; private win: Float64Array; private re: Float64Array; private im: Float64Array; private edges: number[];
  constructor(chs: Float32Array[], sr: number) {
    this.sr = sr; this.chs = chs.slice(0, 2); this.B = Math.round(sr / AB_RATE);
    const len = this.chs[0] ? this.chs[0].length : 0;
    this.n = Math.ceil(len / this.B);
    this.out = { r: AB_RATE, n: this.n, ms: new Float32Array(this.n), pk: new Float32Array(this.n), b: new Float32Array(this.n * AB_NB) };
    const k = kCoefs(sr);
    this.f = this.chs.map(() => [bq(k[0]), bq(k[1])]);
    this.win = new Float64Array(AB_N);
    for (let i = 0; i < AB_N; i++) this.win[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (AB_N - 1));
    this.re = new Float64Array(AB_N); this.im = new Float64Array(AB_N);
    this.edges = AB_BANDS.map((f) => Math.min(AB_N / 2, Math.round(f / (sr / AB_N))));
  }
  /** 次の count ブロックを解析する。全部終わったら true */
  step(count: number): boolean {
    const { B, chs, out } = this, len = chs[0] ? chs[0].length : 0, nc = chs.length, ref = (AB_N / 4) * (AB_N / 4);
    const end = Math.min(this.n, this.done + count);
    for (let k = this.done; k < end; k++) {
      const i0 = k * B, i1 = Math.min(len, i0 + B);
      let ms = 0, pk = 0;
      for (let c = 0; c < nc; c++) {
        const d = chs[c], f = this.f[c]; let s = 0;
        for (let i = i0; i < i1; i++) { const x = d[i], y = run(f[1], run(f[0], x)); s += y * y; const a = x < 0 ? -x : x; if (a > pk) pk = a; }
        ms += s / B;
      }
      out.ms[k] = ms; out.pk[k] = pk;
      for (let i = 0; i < AB_N; i++) { const j = i0 + i; let v = 0; if (j < len) { for (let c = 0; c < nc; c++) v += chs[c][j]; v /= nc; } this.re[i] = v * this.win[i]; this.im[i] = 0; }
      fft(this.re, this.im);
      for (let q = 0; q < AB_NB; q++) {
        let p = 0;
        for (let i = this.edges[q]; i < this.edges[q + 1]; i++) p += this.re[i] * this.re[i] + this.im[i] * this.im[i];
        out.b[k * AB_NB + q] = p > 0 ? Math.max(AB_FLOOR, 10 * Math.log10(p / ref)) : AB_FLOOR;
      }
    }
    this.done = end;
    return end >= this.n;
  }
}

/** まとめて解析する（テスト・小さい素材） */
export function analyze(chs: Float32Array[], sr: number): Blocks {
  const a = new Analyzer(chs, sr); a.step(a.n); return a.out;
}

/** Rust の analyze.rs が返す f32 の並び（[r, n, ms…, pk…, b…]）を読む */
export function blocksFrom(buf: ArrayBuffer): Blocks {
  const f = new Float32Array(buf), r = f[0], n = f[1] | 0;
  return { r, n, ms: f.subarray(2, 2 + n), pk: f.subarray(2 + n, 2 + 2 * n), b: f.subarray(2 + 2 * n, 2 + 2 * n + n * AB_NB) };
}

/** ms からラウドネス（LUFS） */
export function lufsOf(ms: number): number { return ms > 0 ? -0.691 + 10 * Math.log10(ms) : -Infinity; }
