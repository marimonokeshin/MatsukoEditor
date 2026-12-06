import { describe, expect, it } from 'vitest';
import { chMap, clipGain, curve, envDb, fadeGain, silGain, xfadeLen } from './clipAudio';

describe('クリップの音の編集', () => {
  it('曲線は 0 と 1 を通り、等パワーは真ん中で約 0.707', () => {
    for (const k of ['lin', 'pow', 'slow', 'fast', 's']) { expect(curve(k, 0)).toBeCloseTo(0); expect(curve(k, 1)).toBeCloseTo(1); }
    expect(curve('pow', 0.5)).toBeCloseTo(Math.SQRT1_2, 5);
    expect(curve('slow', 0.5)).toBeCloseTo(0.25);
    expect(curve('fast', 0.5)).toBeCloseTo(0.75);
  });
  it('エンベロープは点の間を直線でつなぎ、端の外は端の値', () => {
    const e = [{ t: 1, v: 0 }, { t: 3, v: -12 }];
    expect(envDb(e, 0)).toBe(0); expect(envDb(e, 2)).toBeCloseTo(-6); expect(envDb(e, 5)).toBe(-12); expect(envDb([], 2)).toBe(0);
  });
  it('音量とエンベロープは足し算、フェードは曲線', () => {
    const a = { len: 10, vol: -6, env: [{ t: 0, v: -6 }], fin: 2, fic: 'slow' };
    expect(clipGain(a, 5)).toBeCloseTo(Math.pow(10, -12 / 20), 5);
    expect(clipGain(a, 1)).toBeCloseTo(Math.pow(10, -12 / 20) * 0.25, 5);
  });
  it('無音にする範囲は 0、端は 5 ミリ秒でつなぐ', () => {
    const s: [number, number][] = [[2, 3]];
    expect(silGain(s, 2.5)).toBe(0); expect(silGain(s, 1)).toBe(1); expect(silGain(s, 3.0025)).toBeCloseTo(0.5);
  });
  it('クロスフェード：つなぎ目で両方とも約 0.707、外側は 0', () => {
    const A = { len: 4, xt: 0.5 }, B = { len: 4, xh: 0.5 };
    expect(fadeGain(A, 4)).toBeCloseTo(Math.SQRT1_2, 5); expect(fadeGain(B, 0)).toBeCloseTo(Math.SQRT1_2, 5);
    expect(fadeGain(A, 4.5)).toBeCloseTo(0); expect(fadeGain(B, -0.5)).toBeCloseTo(0);
    expect(fadeGain(A, 3.4)).toBeCloseTo(1); expect(fadeGain(B, -0.6)).toBe(0);
    /* 等パワー：足した力は一定 */
    for (const t of [-0.4, -0.1, 0.2, 0.45]) expect(fadeGain(A, 4 + t) ** 2 + fadeGain(B, t) ** 2).toBeCloseTo(1, 5);
  });
  it('チャンネルの扱いと、クロスフェードの長さの上限', () => {
    expect(chMap('mono', 1, 0)).toEqual([0.5, 0.5]); expect(chMap('swap', 1, 2)).toEqual([2, 1]); expect(chMap('r', 1, 2)).toEqual([2, 2]);
    expect(xfadeLen(2, 5, 5, 0.3, 10)).toBeCloseTo(0.6); expect(xfadeLen(1, 0.5, 5, 9, 9)).toBe(0.5);
  });
});
