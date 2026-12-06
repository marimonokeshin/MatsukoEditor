import { describe, expect, it } from 'vitest';
import type { Clip, Media, Project } from './model';
import { emptyProject } from './project';
import { cEnd, onTrack, pasteClips } from './timeline';
import { envDb } from './clipAudio';
import * as R from './rangeEdit';

function ids() {
  let n = 0;
  return (p: string) => `${p}${++n}`;
}
const vid: Media = { id: 'v', n: '映像', k: '映像', d: 60, c: 'V-01', r: 'ok', f: 'v.mp4' };
const snd: Media = { ...vid, id: 's', k: '音声', d: 120 };
const clip = (id: string, tr: string, start: number, a: number, b: number, extra: Partial<Clip> = {}): Clip => ({ id, tr, type: 'media', m: tr[0] === 'V' ? 'v' : 's', start, in: a, out: b, ...extra });
function proj(clips: Clip[]): Project {
  return { ...emptyProject(), media: [vid, snd], clips };
}
const ctx = (p: Project) => ({ p, id: ids() });
const span = (p: Project, tr: string) => onTrack(p, tr).map((c) => [c.start, cEnd(c), c.in]);

describe('範囲の編集', () => {
  it('削除（すき間を残す）・切った側のフェードを消す', () => {
    const p = proj([clip('a', 'A1', 0, 0, 10, { fin: 1, fout: 1 })]);
    R.carveRange(ctx(p), ['A1'], 3, 5);
    expect(span(p, 'A1')).toEqual([[0, 3, 0], [5, 10, 5]]);
    const [l, r] = onTrack(p, 'A1');
    expect(l.fin).toBe(1); expect(l.fout).toBeUndefined();
    expect(r.fin).toBeUndefined(); expect(r.fout).toBe(1);
  });
  it('削除して詰める：映像も音声も寄せる・オートメーションも寄せる', () => {
    const p = proj([clip('v', 'V1', 0, 0, 10), clip('a', 'A1', 2, 0, 10), clip('b', 'A2', 12, 0, 3)]);
    p.tracks.find((t) => t.id === 'A1')!.au = { vol: [{ t: 0, v: 0 }, { t: 4, v: -10 }, { t: 8, v: -20 }] };
    expect(R.rippleDelete(ctx(p), 3, 5)).toBe('ok');
    expect(span(p, 'V1')).toEqual([[0, 3, 0], [3, 8, 5]]);
    expect(span(p, 'A1')).toEqual([[2, 3, 0], [3, 10, 3]]);
    expect(span(p, 'A2')).toEqual([[10, 13, 0]]);
    const au = p.tracks.find((t) => t.id === 'A1')!.au!.vol!;
    expect(au.map((q) => q.t)).toEqual([0, 3, 3.01, 6]);
    expect(au[1].v).toBeCloseTo(-7.5); expect(au[2].v).toBeCloseTo(-12.5);
  });
  it('削除して詰める：ロックしたトラックがあればしない', () => {
    const p = proj([clip('v', 'V1', 0, 0, 10), clip('a', 'A1', 0, 0, 10)]);
    p.tracks.find((t) => t.id === 'V1')!.lock = true;
    expect(R.rippleDelete(ctx(p), 3, 5)).toBe('locked');
    expect(span(p, 'A1')).toEqual([[0, 10, 0]]);
  });
  it('分割・範囲だけ残す', () => {
    const p = proj([clip('a', 'A1', 0, 0, 10, { xa: 0.5 }), clip('b', 'A2', 0, 0, 10)]);
    const made = R.splitRange(ctx(p), ['A1'], 2, 6);
    expect(made.length).toBe(2);
    expect(span(p, 'A1')).toEqual([[0, 2, 0], [2, 6, 2], [6, 10, 6]]);
    expect(onTrack(p, 'A1')[0].xa).toBe(0.5); expect(onTrack(p, 'A1')[1].xa).toBeUndefined();
    R.trimToRange(ctx(p), ['A2'], 2, 6);
    expect(span(p, 'A2')).toEqual([[2, 6, 2]]);
    /* 端に近すぎる所では分けない */
    expect(R.splitRange(ctx(p), ['A2'], 2.01, 3).length).toBe(1);
  });
  it('無音化（in の座標・まとめる）', () => {
    const p = proj([clip('a', 'A1', 10, 5, 15)]);
    R.silenceRange(p, ['A1'], 12, 13);
    R.silenceRange(p, ['A1'], 12.5, 14);
    expect(p.clips[0].sil).toEqual([[7, 9]]);
    expect(R.mergeSil([[3, 4], [1, 2], [1.5, 3]])).toEqual([[1, 4]]);
  });
  it('音量：全体ならクリップの音量、一部ならエンベロープ', () => {
    const p = proj([clip('a', 'A1', 0, 0, 10), clip('b', 'A2', 0, 0, 10, { vol: 2 })]);
    R.gainRange(p, ['A2'], -1, 11, -6);
    expect(p.clips[1].vol).toBe(-4);
    R.gainRange(p, ['A1'], 2, 4, -6);
    const c = p.clips[0];
    expect(envDb(c.env, 1)).toBeCloseTo(0);
    expect(envDb(c.env, 3)).toBeCloseTo(-6);
    expect(envDb(c.env, 5)).toBeCloseTo(0);
    /* 重ねると足し算 */
    R.gainRange(p, ['A1'], 2.5, 3.5, -6);
    expect(envDb(c.env, 3)).toBeCloseTo(-12);
    expect(envDb(c.env, 2.2)).toBeCloseTo(-6);
  });
  it('フェード：端ならクリップのフェード、中ならエンベロープ', () => {
    const p = proj([clip('a', 'A1', 0, 0, 10)]);
    R.fadeRange(p, ['A1'], 0, 2, 'in');
    R.fadeRange(p, ['A1'], 8, 10, 'out');
    expect(p.clips[0].fin).toBe(2); expect(p.clips[0].fout).toBe(2);
    R.fadeRange(p, ['A1'], 4, 6, 'out');
    const c = p.clips[0];
    expect(envDb(c.env, 3)).toBeCloseTo(0);
    expect(envDb(c.env, 5)).toBeCloseTo(-6, 0);
    expect(envDb(c.env, 5.98)).toBeLessThan(-40);
    expect(envDb(c.env, 7)).toBeCloseTo(0);
  });
  it('ノーマライズの量', () => {
    expect(R.normDb(0.5)).toBeCloseTo(5);
    expect(R.normDb(1, -3)).toBe(-3);
    expect(R.normDb(0)).toBe(0);
  });
  it('逆再生：分けて中だけ', () => {
    const p = proj([clip('a', 'A1', 0, 0, 10), clip('b', 'A2', 0, 0, 10, { spd: 200 })]);
    const r = R.reverseRange(ctx(p), ['A1', 'A2'], 2, 4);
    expect(r).toEqual({ done: 1, skipped: 1 });
    expect(onTrack(p, 'A1').map((c) => !!c.rev)).toEqual([false, true, false]);
  });
  it('コピーと貼り付け（上書き）', () => {
    const p = proj([clip('a', 'A1', 0, 0, 10, { fin: 1 })]);
    const cb = R.copyRange(p, ['A1'], 2, 5);
    expect(cb.clips.map((c) => [c.start, c.in, c.out, c.fin])).toEqual([[2, 2, 5, undefined]]);
    pasteClips(ctx(p), 7, cb);
    expect(span(p, 'A1')).toEqual([[0, 7, 0], [7, 10, 2]]);
  });
});
