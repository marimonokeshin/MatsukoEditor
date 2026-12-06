import { describe, expect, it } from 'vitest';
import type { Clip, Media, Project } from './model';
import { emptyProject } from './project';
import { cEnd, onTrack } from './timeline';
import { settleMoved, xfadeOverlap } from './clipMove';

const snd: Media = { id: 's', n: '音', k: '音声', d: 120, c: 'A-01', r: 'ok', f: 's.wav' };
const vid: Media = { ...snd, id: 'v', k: '映像' };
const clip = (id: string, tr: string, start: number, a: number, b: number, extra: Partial<Clip> = {}): Clip => ({ id, tr, type: 'media', m: tr[0] === 'V' ? 'v' : 's', start, in: a, out: b, ...extra });
const proj = (clips: Clip[]): Project => ({ ...emptyProject(), media: [snd, vid], clips });
let n = 0;
const ctx = (p: Project) => ({ p, id: (k: string) => `${k}${++n}` });
const r = (v: number) => Math.round(v * 1e6) / 1e6;
const span = (p: Project, tr: string) => onTrack(p, tr).map((c) => [c.start, cEnd(c), c.in, c.xa ?? 0].map(r));

describe('クリップを動かしたあと', () => {
  it('端だけ重なれば、真ん中で切ってクロスフェード', () => {
    const p = proj([clip('a', 'A1', 0, 10, 20), clip('b', 'A1', 9, 30, 40)]);
    expect(settleMoved(ctx(p), ['b'])).toBe(1);
    expect(span(p, 'A1')).toEqual([[0, 9.5, 10, 0], [9.5, 19, 30.5, 1]]);
  });
  it('後ろへ重ねても同じ（動かしたほうが前）', () => {
    const p = proj([clip('a', 'A1', 0, 0, 10), clip('b', 'A1', 9.6, 0, 5)]);
    expect(settleMoved(ctx(p), ['a'])).toBe(1);
    expect(span(p, 'A1')).toEqual([[0, 9.8, 0, 0], [9.8, 14.6, 0.2, 0.4]]);
  });
  it('すっぽり重なれば上書き', () => {
    const p = proj([clip('a', 'A1', 0, 0, 10), clip('b', 'A1', 3, 0, 2)]);
    expect(settleMoved(ctx(p), ['b'])).toBe(0);
    expect(span(p, 'A1')).toEqual([[0, 3, 0, 0], [3, 5, 0, 0], [5, 10, 5, 0]]);
  });
  it('映像トラックは上書き', () => {
    const p = proj([clip('a', 'V1', 0, 0, 10), clip('b', 'V1', 9, 0, 5)]);
    settleMoved(ctx(p), ['b']);
    expect(span(p, 'V1')).toEqual([[0, 9, 0, 0], [9, 14, 0, 0]]);
  });
  it('相手を動かしたら、残ったクリップの xa も消す', () => {
    const p = proj([clip('a', 'A1', 0, 0, 10), clip('b', 'A1', 10, 0, 5, { xa: 0.5 })]);
    p.clips[0].tr = 'A2';
    settleMoved(ctx(p), ['a']);
    expect(p.clips[1].xa).toBeUndefined();
  });
  it('離れたクリップの xa は消す', () => {
    const p = proj([clip('a', 'A1', 0, 0, 10), clip('b', 'A1', 12, 0, 5, { xa: 0.5 })]);
    settleMoved(ctx(p), ['b']);
    expect(p.clips[1].xa).toBeUndefined();
  });
  it('短すぎる重なりはしない', () => {
    const a = clip('a', 'A1', 0, 0, 10), b = clip('b', 'A1', 9.999, 0, 5);
    expect(xfadeOverlap(a, b)).toBe(false);
  });
});
