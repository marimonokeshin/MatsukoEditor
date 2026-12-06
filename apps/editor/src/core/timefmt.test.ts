import { describe, expect, it } from 'vitest';
import { fmtTime, parseTime, rulerStep, rulerText } from './timefmt';

describe('時間の表示', () => {
  it('時・分・秒', () => {
    expect(fmtTime(13.2, 'hms')).toBe('00h00m13.20s');
    expect(fmtTime(3725.999, 'hms')).toBe('01h02m05.99s');
    expect(fmtTime(-1, 'hms')).toBe('00h00m00.00s');
  });
  it('タイムコード・秒・サンプル', () => {
    expect(fmtTime(13.2, 'tc', 30)).toBe('00:00:13:06');
    expect(fmtTime(1.5, 'tc', 29.97)).toBe('00:00:01:15');
    expect(fmtTime(13.2, 'sec')).toBe('13.200 秒');
    expect(fmtTime(1, 'smp', 30, 44100)).toBe('44100');
  });
  it('読み取り', () => {
    expect(parseTime('00h00m13.20s', 'hms')).toBeCloseTo(13.2);
    expect(parseTime('1m2.5s', 'hms')).toBeCloseTo(62.5);
    expect(parseTime('62.5', 'hms')).toBeCloseTo(62.5);
    expect(parseTime('1:02.5', 'hms')).toBeCloseTo(62.5);
    expect(parseTime('00:00:13:06', 'tc', 30)).toBeCloseTo(13.2);
    expect(parseTime('13.200 秒', 'sec')).toBeCloseTo(13.2);
    expect(parseTime('48000', 'smp', 48000)).toBe(1);
    expect(parseTime('abc', 'hms')).toBeNull();
    expect(parseTime('', 'hms')).toBeNull();
  });
  it('表示して読み直すと同じ', () => {
    for (const f of ['hms', 'tc', 'sec', 'smp'] as const) {
      const t = parseTime(fmtTime(75.2, f, 25, 48000), f, 25, 48000);
      expect(t).toBeCloseTo(75.2, 3);
    }
  });
  it('目盛り', () => {
    expect(rulerStep(100)).toBe(1);
    expect(rulerStep(1000)).toBe(0.1);
    expect(rulerStep(1)).toBe(120);
    expect(rulerText(65, 1)).toBe('1:05');
    expect(rulerText(65.5, 0.5)).toBe('1:05.5');
    expect(rulerText(0.25, 0.05)).toBe('0:00.25');
    expect(rulerText(3661, 60)).toBe('1:01:01');
  });
});
