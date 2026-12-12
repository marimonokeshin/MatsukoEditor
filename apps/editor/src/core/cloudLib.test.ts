import { describe, expect, it } from 'vitest';
import { folderName, hasMeta, mergeLib, parseLib, relOf, setLibMeta } from './cloudLib';

describe('cloudLib', () => {
  it('壊れた記録は空として読み、知らない項目は残す', () => {
    expect(parseLib('xx').items).toEqual({});
    const l = parseLib(JSON.stringify({ v: 1, items: { 'a/b.mp3': { star: true, tags: ['朝', '', 3], t: 5, bad: 1 } }, gd: ['abcdefghijkl', 'x'], other: 7 }));
    expect(l.items['a/b.mp3']).toEqual({ star: true, tags: ['朝'], t: 5 });
    expect(l.gd).toEqual(['abcdefghijkl']);
    expect(l.other).toBe(7);
  });
  it('素材ごとに新しく変えたほうを使う（消したしるしも伝わる）', () => {
    const a = parseLib(JSON.stringify({ items: { x: { star: true, t: 10 }, y: { col: '番組A', t: 3 } }, gd: ['aaaaaaaaaaaa'] }));
    const b = parseLib(JSON.stringify({ items: { x: { t: 20 }, z: { exp: '2027-01-01', t: 1 } }, gd: ['bbbbbbbbbbbb'] }));
    const m = mergeLib(a, b);
    expect(hasMeta(m.items.x)).toBe(false);
    expect(m.items.y.col).toBe('番組A');
    expect(m.items.z.exp).toBe('2027-01-01');
    expect(m.gd.sort()).toEqual(['aaaaaaaaaaaa', 'bbbbbbbbbbbb']);
  });
  it('整理を変えると時刻が進み、空の値は消える', () => {
    let l = parseLib('');
    l = setLibMeta(l, 'DOVA/a.mp3', { star: true, tags: ['明るい'] }, 100);
    expect(l.items['DOVA/a.mp3']).toEqual({ star: true, tags: ['明るい'], t: 100 });
    l = setLibMeta(l, 'DOVA/a.mp3', { star: false, tags: [] }, 50);
    expect(l.items['DOVA/a.mp3']).toEqual({ t: 101 });
  });
  it('PC の場所から相対の場所を求める', () => {
    expect(relOf('/Users/a/OneDrive/Yahibo Media/DOVA/x.mp3', '/Users/a/OneDrive')).toBe('DOVA/x.mp3');
    expect(relOf('C:\\Users\\a\\OneDrive\\Yahibo Media\\DOVA\\x.mp3', 'C:\\Users\\a\\onedrive')).toBe('DOVA/x.mp3');
    expect(relOf('/Users/a/OneDrive/other/x.mp3', '/Users/a/OneDrive')).toBeNull();
  });
  it('フォルダーの名前', () => {
    expect(folderName('DOVA-SYNDROME')).toBe('DOVA-SYNDROME');
    expect(folderName('a/b:c')).toBe('a_b_c');
    expect(folderName('')).toBe('アップロード');
  });
});
