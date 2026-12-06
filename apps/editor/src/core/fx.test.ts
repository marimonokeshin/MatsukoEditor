import { describe, expect, it } from 'vitest';
import { denoiseOf, fxSpecs, fxVal, newFx } from './fx';
import { eqResponse, fxFactory, workletSource } from './fxdsp';

const SR = 48000;
function sine(f: number, a: number, sec: number) {
  const n = Math.floor(sec * SR), L = new Float32Array(n), R = new Float32Array(n);
  for (let i = 0; i < n; i++) L[i] = R[i] = a * Math.sin((2 * Math.PI * f * i) / SR);
  return [L, R];
}
function run(kind: string, p: Record<string, number>, LR: Float32Array[], key?: Float32Array[]) {
  const F = fxFactory(SR) as any, c = new F.Chain();
  c.update(fxSpecs([{ id: 'f', k: kind, ...p, key: 'K' }], ['K']));
  c.run(LR[0], LR[1], LR[0].length, key ? key[0] : null, key ? key[1] : null);
  return LR;
}
const tailPeak = (x: Float32Array) => x.subarray(x.length >> 1).reduce((m, v) => Math.max(m, Math.abs(v)), 0);

describe('エフェクトの項目', () => {
  it('初期値と範囲', () => {
    expect(fxVal({ id: 'a', k: 'comp' }, 'ra')).toBe(3);
    expect(fxVal({ id: 'a', k: 'comp', ra: 99 }, 'ra')).toBe(20);
    expect(newFx('eq', [{ id: 'f1', k: 'eq' }]).id).toBe('f2');
  });
  it('鳴らす列：止めたもの・ノイズ除去・きっかけのないダッキングは除く', () => {
    const l = [{ id: 'a', k: 'eq' }, { id: 'b', k: 'dn', st: 60 }, { id: 'c', k: 'comp', off: true }, { id: 'd', k: 'duck', key: 'A1' }, { id: 'e', k: 'duck', key: 'A2' }];
    expect(fxSpecs(l, ['A1', 'A2'], 'A2').map((s) => s.id)).toEqual(['a', 'd']);
    expect(denoiseOf(l)).toBe(60);
  });
});

describe('エフェクトの計算（Rust と同じ）', () => {
  it('EQ：初期値は素通し、ピークはその周波数を上げる', () => {
    const x = sine(1000, 0.5, 0.5), y = run('eq', {}, sine(1000, 0.5, 0.5));
    expect(Array.from(y[0])).toEqual(Array.from(x[0]));
    const z = run('eq', { p1f: 1000, p1g: 6 }, sine(1000, 0.5, 0.5));
    expect(20 * Math.log10(tailPeak(z[0]) / 0.5)).toBeCloseTo(6, 0);
    expect(eqResponse({ lc: 0, lsf: 120, lsg: 0, p1f: 1000, p1g: 6, p1q: 1, p2f: 2500, p2g: 0, p2q: 1, hsf: 8000, hsg: 0, hc: 0 }, [1000])[0]).toBeCloseTo(6, 1);
  });
  it('コンプレッサー・リミッター', () => {
    const y = run('comp', { th: -20, ra: 4, kn: 0 }, sine(500, 1, 1));
    const db = 20 * Math.log10(tailPeak(y[0]));
    expect(db).toBeGreaterThan(-15.5);
    expect(db).toBeLessThan(-13);
    const z = run('lim', { gn: 12, ce: -1 }, sine(300, 0.9, 0.5));
    expect(z[0].reduce((m, v) => Math.max(m, Math.abs(v)), 0)).toBeLessThanOrEqual(Math.pow(10, -1 / 20) + 1e-6);
  });
  it('ゲート・ディエッサー', () => {
    expect(tailPeak(run('gate', { th: -30, rg: 40 }, sine(300, 0.01, 1))[0])).toBeLessThan(0.0002);
    expect(Math.abs(tailPeak(run('dess', { th: -40 }, sine(300, 0.5, 0.5))[0]) - 0.5)).toBeLessThan(0.02);
    expect(tailPeak(run('dess', { th: -40, am: 12 }, sine(9000, 0.5, 0.5))[0])).toBeLessThan(0.2);
  });
  it('ディレイ・リバーブ・ダッキング', () => {
    const L = new Float32Array(SR), R = new Float32Array(SR);
    L[0] = R[0] = 1;
    run('dly', { tm: 100, fb: 50, mx: 100 }, [L, R]);
    expect(L[4800]).toBeCloseTo(1, 5);
    expect(L[9600]).toBeCloseTo(0.5, 5);
    const L2 = new Float32Array(SR), R2 = new Float32Array(SR);
    L2[0] = R2[0] = 1;
    run('rev', {}, [L2, R2]);
    expect(L2.subarray(SR / 4).some((v) => Math.abs(v) > 1e-4)).toBe(true);
    const d = run('duck', { am: -12 }, sine(200, 0.5, 1), sine(1000, 0.5, 1));
    expect(20 * Math.log10(tailPeak(d[0]) / 0.5)).toBeCloseTo(-12, 0);
  });
  it('AudioWorklet のモジュールは単独で動く', () => {
    let P: unknown = null;
    const reg = (_n: string, c: unknown) => (P = c);
    class Base { port = { onmessage: null as unknown }; }
    new Function('registerProcessor', 'AudioWorkletProcessor', 'sampleRate', workletSource())(reg, Base, 48000);
    const p = new (P as new () => { port: { onmessage: (e: unknown) => void }; process: (i: Float32Array[][], o: Float32Array[][]) => boolean })();
    p.port.onmessage({ data: { specs: fxSpecs([{ id: 'a', k: 'lim', gn: 0, ce: -6 }], []) } });
    const out = [[new Float32Array(128), new Float32Array(128)]];
    p.process([[new Float32Array(128).fill(1), new Float32Array(128).fill(1)]], out);
    expect(out[0][0][5]).toBeCloseTo(Math.pow(10, -6 / 20), 5);
  });
});
