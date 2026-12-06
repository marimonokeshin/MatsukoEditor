import { describe, expect, it } from 'vitest';
import { peaksFromF32, samplePeaks } from './peaks';

/* crates/matsuko-audio/src/peaks.rs のテストと同じ音・同じ答え */
const sig = (c: number, i: number) => { const l = ((i % 7) - 3) / 4; return c ? -l * 0.5 : l; };
const src = { ch: 2, sr: 48000, len: 40, get: sig };

describe('細かい波形', () => {
  it('列ごとの上・下・実効値（範囲の外は 0）', () => {
    const w = samplePeaks(src, -0.0001, 0.0007, 4);
    const want = [
      [0, -0.75, 0.31180478223116176], [0.375, 0, 0.15590239111558088],
      [0.75, -0.75, 0.51234753829798], [0.375, -0.375, 0.25617376914899],
      [0.75, -0.75, 0.51234753829798], [0.375, -0.375, 0.25617376914899],
      [0.75, -0.75, 0.44876373392787533], [0.375, -0.375, 0.22438186696393767],
    ];
    want.forEach((v, j) => {
      expect(w.max[j]).toBeCloseTo(v[0], 6);
      expect(w.min[j]).toBeCloseTo(v[1], 6);
      expect(w.rms[j]).toBeCloseTo(v[2], 6);
    });
  });
  it('サンプルより列が多いときは、1 列に 1 サンプル', () => {
    const w = samplePeaks(src, 0.0001, 0.0001 + 1 / 48000, 8);
    expect([w.max[0], w.min[0], w.rms[0], w.max[1], w.min[1], w.rms[1]]).toEqual([0.25, 0, 0.25, 0, -0.125, 0.125]);
  });
  it('デスクトップ版の答えを読む', () => {
    const w = peaksFromF32(new Float32Array([1, -1, 0.5, 0.2, -0.2, 0.1]), 1);
    expect([w.max[0], w.min[1], w.rms[1]].map((v) => Math.round(v * 10) / 10)).toEqual([1, -0.2, 0.1]);
  });
});
