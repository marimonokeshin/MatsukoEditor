import { describe, expect, it } from 'vitest';
import { diffCount, diffLines, foldSame, sideBySide, splitLines } from './mediaTerms';

describe('mediaTerms', () => {
  it('同じ文は、すべて同じ行', () => {
    const d = diffLines(['a', 'b'], ['a', 'b']);
    expect(d.every((x) => x.op === 's')).toBe(true);
    expect(diffCount(d)).toEqual({ del: 0, add: 0 });
  });
  it('消えた行・増えた行・書き換わった行', () => {
    const a = splitLines('第1条\n商用利用できます\nクレジットは任意です\n第2条');
    const b = splitLines('第1条\n商用利用できます\nクレジットは必須です\n第2条\n第3条');
    const d = diffLines(a, b);
    expect(diffCount(d)).toEqual({ del: 1, add: 2 });
    const rows = sideBySide(d);
    expect(rows.find((r) => r.op === 'c')).toEqual({ left: 'クレジットは任意です', right: 'クレジットは必須です', op: 'c' });
    expect(rows[rows.length - 1]).toEqual({ left: null, right: '第3条', op: 'a' });
  });
  it('空の文どうし・片方が空', () => {
    expect(diffLines([], [])).toEqual([]);
    expect(diffCount(diffLines([], ['x', 'y']))).toEqual({ del: 0, add: 2 });
    expect(splitLines('')).toEqual([]);
  });
  it('長く同じところは畳む', () => {
    const a = Array.from({ length: 30 }, (_, i) => 'l' + i);
    const b = a.slice(); b[15] = 'X';
    const f = foldSame(sideBySide(diffLines(a, b)), 2);
    expect(f[0]).toEqual({ fold: 13 });
    expect(f.filter((x) => 'op' in x && x.op === 'c').length).toBe(1);
    expect(f[f.length - 1]).toEqual({ fold: 12 });
  });
});
