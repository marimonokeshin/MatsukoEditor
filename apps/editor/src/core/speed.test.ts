import { describe, expect, it } from 'vitest';
import { clipAt, mediaAt, rateAt, setConstSpeed, speedSegments, type SpdClip } from './speed';

describe('再生速度', () => {
  it('100% なら素材の秒はクリップの秒', () => {
    const c: SpdClip = { start: 5, in: 10, out: 20 };
    expect(mediaAt(c, 12)).toBe(12); expect(clipAt(c, 12)).toBe(12);
  });
  it('一定の速さに変えると、頭の絵はそのままで長さが変わる', () => {
    const c: SpdClip = { start: 5, in: 10, out: 20, kf: { x: [{ t: 14, v: 1 }] } };
    setConstSpeed(c, 200);
    expect(c.out).toBeCloseTo(15); expect(c.kf!.x![0].t).toBeCloseTo(12);
    expect(mediaAt(c, 10)).toBeCloseTo(10); expect(mediaAt(c, 15)).toBeCloseTo(20); expect(mediaAt(c, 12)).toBeCloseTo(14);
    expect(clipAt(c, 18)).toBeCloseTo(14);
    setConstSpeed(c, 100);
    expect(c.out).toBeCloseTo(20); expect(c.spd).toBeUndefined(); expect(c.sa).toBeUndefined();
  });
  it('分けても、頭を詰めても、同じ絵のまま', () => {
    const c: SpdClip = { start: 0, in: 10, out: 20 };
    setConstSpeed(c, 50);
    const m = mediaAt(c, 25);
    c.in = 22; expect(mediaAt(c, 25)).toBeCloseTo(m);
  });
  it('キーフレームの速さは積み重ねる', () => {
    const c: SpdClip = { start: 0, in: 0, out: 10, sa: [0, 0], kf: { spd: [{ t: 2, v: 100 }, { t: 4, v: 300 }] } };
    expect(rateAt(c, 3)).toBeCloseTo(2);
    expect(mediaAt(c, 2)).toBeCloseTo(2); expect(mediaAt(c, 4)).toBeCloseTo(6, 3); expect(mediaAt(c, 5)).toBeCloseTo(9, 3);
    expect(clipAt(c, 6)).toBeCloseTo(4, 3);
    const g = speedSegments(c, 30);
    expect(g[0][0]).toBe(0); expect(g[g.length - 1][1]).toBe(10);
    const last = g[g.length - 1]; expect(last[2] + (last[1] - last[0]) * last[3]).toBeCloseTo(mediaAt(c, 10), 2);
  });
});
