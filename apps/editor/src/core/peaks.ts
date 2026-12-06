// 細かい波形（docs/audio-timeline-plan.md の段階 D）：拡大して、素材の波形（m.wf。1 秒に 100 まで）では足りないときに、
// 音のサンプルから直接、画面の列ごとの「いちばん上・いちばん下・実効値」を出す。
// デスクトップ版は crates/matsuko-audio/src/peaks.rs（同じ計算）。
import type { WaveColumns } from './waveform';

/** 音のサンプルの読み方（範囲の外は 0 とみなす） */
export interface PeakSrc {
  ch: number;
  sr: number;
  len: number;
  get(c: number, i: number): number;
}

/** 列 x に入るサンプルの番号 [s0, s1)（1 つは必ず入る） */
export function colRange(a: number, b: number, cols: number, x: number, sr: number): [number, number] {
  const s0 = Math.floor((a + ((b - a) * x) / cols) * sr);
  const s1 = Math.max(s0 + 1, Math.floor((a + ((b - a) * (x + 1)) / cols) * sr));
  return [s0, s1];
}

/** 素材の a〜b 秒を cols 列にまとめる */
export function samplePeaks(src: PeakSrc, a: number, b: number, cols: number): WaveColumns {
  const n = Math.max(1, Math.round(cols)), ch = src.ch;
  const max = new Float32Array(n * ch), min = new Float32Array(n * ch), rms = new Float32Array(n * ch);
  for (let x = 0; x < n; x++) {
    const [s0, s1] = colRange(a, b, n, x, src.sr);
    for (let c = 0; c < ch; c++) {
      let hi = 0, lo = 0, sq = 0;
      for (let i = s0; i < s1; i++) {
        const v = i < 0 || i >= src.len ? 0 : src.get(c, i);
        if (v > hi) hi = v;
        if (v < lo) lo = v;
        sq += v * v;
      }
      const j = x * ch + c;
      max[j] = hi;
      min[j] = lo;
      rms[j] = Math.sqrt(sq / (s1 - s0));
    }
  }
  return { ch, n, max, min, rms };
}

/** デスクトップ版の audio_peaks の答え（列ごと・左右ごとに [上, 下, 実効値] の f32）を列の形にする */
export function peaksFromF32(f: Float32Array, cols: number): WaveColumns {
  const max = new Float32Array(cols * 2), min = new Float32Array(cols * 2), rms = new Float32Array(cols * 2);
  for (let j = 0; j < cols * 2; j++) {
    max[j] = f[j * 3] ?? 0;
    min[j] = f[j * 3 + 1] ?? 0;
    rms[j] = f[j * 3 + 2] ?? 0;
  }
  return { ch: 2, n: cols, max, min, rms };
}
