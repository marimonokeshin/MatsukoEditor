import { describe, expect, it } from 'vitest';
import { AB_NB, analyze, kCoefs, lufsOf } from './analysis';
import { detectSpeech, duckKfs, gatedLufs, guessRole, matchGains, mixFaders, newSeries, regions, smooth, voiceFx } from './autoAdjust';

const SR = 48000;
function tone(f: number, amp: number, sec: number, env?: (t: number) => number): Float32Array {
  const a = new Float32Array(Math.round(SR * sec));
  for (let i = 0; i < a.length; i++) { const t = i / SR; a[i] = amp * (env ? env(t) : 1) * Math.sin(2 * Math.PI * f * t); }
  return a;
}

describe('analysis', () => {
  it('K filter matches the BS.1770 table at 48 kHz', () => {
    const k = kCoefs(48000);
    expect(k[0][0][0]).toBeCloseTo(1.53512485958697, 6);
    expect(k[0][1][0]).toBeCloseTo(-1.69065929318241, 6);
    expect(k[1][1][1]).toBeCloseTo(0.99007225036621, 6);
  });
  it('a 1 kHz sine at -20 dBFS in both channels reads about -20 LUFS', () => {
    const s = tone(1000, 0.1, 3), b = analyze([s, s], SR);
    expect(b.n).toBe(30);
    expect(gatedLufs(b.ms)).toBeCloseTo(-20, 1);
    expect(b.pk[10]).toBeCloseTo(0.1, 2);
    const bands = Array.from(b.b.subarray(10 * AB_NB, 11 * AB_NB));
    expect(bands.indexOf(Math.max(...bands))).toBe(3);
  });
});

describe('auto adjust', () => {
  it('gated loudness ignores silence', () => {
    const ms = new Float64Array(100); for (let i = 0; i < 50; i++) ms[i] = 0.01;
    expect(gatedLufs(ms)).toBeCloseTo(lufsOf(0.01), 0);
    expect(gatedLufs(new Float64Array(10))).toBe(-Infinity);
  });
  it('speech-like bursts are found, a steady tone is not', () => {
    const syl = (t: number) => (Math.sin(2 * Math.PI * 4 * t) > 0 ? 1 : 0.05);
    const v = new Float32Array(SR * 6); v.set(tone(800, 0.3, 3, syl), SR * 2);
    const b = analyze([v], SR), sp = detectSpeech(b.ms, b.b, b.n);
    expect(sp[10]).toBe(0);
    expect(sp[35]).toBe(1);
    const st = tone(800, 0.3, 4), b2 = analyze([st], SR);
    expect(detectSpeech(b2.ms, b2.b, b2.n).some((x) => x)).toBe(false);
  });
  it('smooth fills gaps and drops blips', () => {
    const a = Uint8Array.from([0, 1, 0, 0, 0, 0, 0, 1, 1, 0, 1, 1, 1, 0, 0, 0]);
    expect(Array.from(smooth(a, 1, 3, 0))).toEqual([0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 1, 0, 0, 0]);
  });
  it('matches clips to the median and sets faders by role', () => {
    expect(matchGains([{ id: 'a', lufs: -20 }, { id: 'b', lufs: -26 }, { id: 'c', lufs: -23 }, { id: 'd', lufs: -Infinity }])).toEqual({ a: -3, b: 3, c: 0 });
    expect(mixFaders([{ id: 'A1', role: 'v', lufs: -22 }, { id: 'A2', role: 'm', lufs: -14 }, { id: 'A3', role: 'x', lufs: -10 }])).toEqual({ A1: 4, A2: -19 });
  });
  it('voice fx cuts a muddy, noisy voice', () => {
    const fx = voiceFx({ bands: [-30, -20, -18, -24, -28, -33, -45, -60], levels: Array.from({ length: 50 }, (_, i) => -30 + (i % 20)), noise: -45, sib: -40 }, false);
    const eq = fx.find((f) => f.k === 'eq')!;
    expect(eq.p.p1g).toBeLessThan(0);
    expect(fx.find((f) => f.k === 'gate')).toBeTruthy();
    expect(fx.find((f) => f.k === 'comp')!.p.ra).toBe(3);
    expect(voiceFx({ bands: [-30, -26, -24, -26, -30, -35, -41, -50], levels: [-20, -21, -19], noise: -90, sib: -40 }, true).find((f) => f.k === 'dn')).toBeFalsy();
  });
  it('ducking lines dip under speech', () => {
    const sp = new Uint8Array(100); for (let i = 20; i < 40; i++) sp[i] = 1; for (let i = 45; i < 50; i++) sp[i] = 1; for (let i = 80; i < 90; i++) sp[i] = 1;
    const r = regions(sp, 10);
    expect(r).toEqual([[2, 5], [8, 9]]);
    const k = duckKfs(r, -10, -12);
    expect(k[0]).toEqual({ t: 1.7, v: -10 });
    expect(k[1]).toEqual({ t: 2, v: -22 });
    expect(k[3]).toEqual({ t: 5.8, v: -10 });
    expect(duckKfs([[0.1, 1]], 0, -12)[0]).toEqual({ t: 0, v: -12 });
  });
  it('guesses roles', () => {
    const s = newSeries(300); for (let i = 0; i < 300; i++) s.ms[i] = 0.01;
    expect(guessRole(s, false)).toBe('m');
    for (let i = 0; i < 200; i++) s.sp[i] = 1;
    expect(guessRole(s, false)).toBe('v');
    expect(guessRole(newSeries(10), false)).toBe('x');
  });
});
