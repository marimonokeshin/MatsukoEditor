import { describe, expect, it } from 'vitest';
import { SPEC_N, fft, specEdges, spectrogram } from './spectro';

describe('spectrogram', () => {
  it('fft finds a pure tone', () => {
    const n = 64, re = new Float64Array(n), im = new Float64Array(n);
    for (let i = 0; i < n; i++) re[i] = Math.cos(2 * Math.PI * 5 * i / n);
    fft(re, im);
    expect(Math.hypot(re[5], im[5])).toBeCloseTo(n / 2, 6);
    expect(Math.hypot(re[6], im[6])).toBeLessThan(1e-9);
  });
  it('edges are logarithmic', () => {
    const e = specEdges(4, 48000);
    expect(e[0]).toBeCloseTo(40);
    expect(e[4]).toBeCloseTo(20000);
    expect(e[2] / e[1]).toBeCloseTo(e[1] / e[0]);
  });
  it('a 0 dBFS sine lights its band, silence is dark', () => {
    const sr = 48000, f = 1000, bins = 64;
    const out = spectrogram((i) => Math.sin(2 * Math.PI * f * i / sr), sr, 0, 1, 4, bins);
    const e = specEdges(bins, sr), k = e.findIndex((v, j) => v <= f && e[j + 1] > f);
    expect(out[k]).toBeGreaterThan(245);
    expect(out[bins - 1]).toBeLessThan(120);
    const z = spectrogram(() => 0, sr, 0, 1, 2, bins);
    expect(Math.max(...z)).toBe(0);
    expect(SPEC_N).toBe(2048);
  });
});
