import { describe, expect, it } from 'vitest';
import { FADER_MIN, autoList, autoRange, dbGain, delAuto, faderDb, faderPos, panGains, plugAutoKey, plugAutoOf, setAuto, stripGains, stripVal } from './mix';

describe('ミキサー', () => {
  it('dB と倍', () => {
    expect(dbGain(0)).toBe(1);
    expect(dbGain(-6)).toBeCloseTo(0.501187, 5);
    expect(dbGain(FADER_MIN)).toBe(0);
    expect(dbGain(undefined)).toBe(1);
  });
  it('パンはバランス', () => {
    expect(panGains(0)).toEqual([1, 1]);
    expect(panGains(50)).toEqual([0.5, 1]);
    expect(panGains(-100)).toEqual([1, 0]);
  });
  it('フェーダーの位置は行って戻る', () => {
    for (const db of [-50, -30, -12, -3, 0, 4.5, 12]) expect(faderDb(faderPos(db))).toBeCloseTo(db, 6);
    expect(faderPos(0)).toBe(0.75);
    expect(faderPos(-80)).toBe(0);
  });
  it('オートメーションがあれば、そちらの値', () => {
    const tr: Parameters<typeof stripVal>[0] = { vol: -3, pan: 20 };
    expect(stripVal(tr, 'vol', 5)).toBe(-3);
    setAuto(tr, 'vol', 1, 0);
    setAuto(tr, 'vol', 3, -12);
    expect(stripVal(tr, 'vol', 0)).toBe(0);
    expect(stripVal(tr, 'vol', 2)).toBe(-6);
    expect(stripVal(tr, 'vol', 9)).toBe(-12);
    setAuto(tr, 'vol', 3.001, -20);
    expect(tr.au!.vol!.length).toBe(2);
    expect(stripGains(tr, 9)[1]).toBeCloseTo(dbGain(-20), 6);
    expect(stripGains(tr, 9)[0]).toBeCloseTo(dbGain(-20) * 0.8, 6);
    delAuto(tr, 'vol', 0);
    delAuto(tr, 'vol', 0);
    expect(tr.au).toBeUndefined();
  });
  it('プラグインのパラメーターのオートメーション（割合 0〜1。そのトラックのエフェクトにだけ）', () => {
    const tr: Parameters<typeof setAuto>[0] = { id: 'A1', fx: [{ id: 'f1', k: 'plug' }] };
    const p = plugAutoKey('A1', 'f1', 5);
    expect(plugAutoOf(p)).toEqual({ track: 'A1', fx: 'f1', param: '5' });
    expect(autoRange(p)).toEqual([0, 1]);
    setAuto(tr, p, 1, 0.25);
    setAuto(tr, p, 0.5, 1.4);
    expect(tr.fx![0].pa).toEqual({ '5': [{ t: 0.5, v: 1 }, { t: 1, v: 0.25 }] });
    expect(autoList(tr, p)!.length).toBe(2);
    // ほかのトラックのものとしては読まない・書かない
    const other = { id: 'A2', fx: [{ id: 'f1', k: 'plug' }] };
    expect(autoList(other, p)).toBeNull();
    setAuto(other, p, 1, 0.5);
    expect((other.fx[0] as { pa?: unknown }).pa).toBeUndefined();
    delAuto(tr, p, 0);
    delAuto(tr, p, 0);
    expect(tr.fx![0].pa).toBeUndefined();
    expect(tr.au).toBeUndefined();
  });
});
