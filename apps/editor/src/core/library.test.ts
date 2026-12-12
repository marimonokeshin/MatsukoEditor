import { describe, expect, it } from 'vitest';
import { dayLabel, kindOfName, libSearch } from './library';

describe('素材ブラウザ', () => {
  it('ファイルの種類', () => {
    expect(kindOfName('夏の朝.MP3')).toBe('音声');
    expect(kindOfName('a.mov')).toBe('映像');
    expect(kindOfName('b.webp')).toBe('画像');
    expect(kindOfName('c.zip')).toBe('その他');
    expect(kindOfName('')).toBe('その他');
  });
  it('日の見出し', () => {
    const now = new Date(2026, 11, 12, 15).getTime();
    expect(dayLabel(new Date(2026, 11, 12, 1).getTime(), now)).toBe('今日');
    expect(dayLabel(new Date(2026, 11, 11, 23).getTime(), now)).toBe('昨日');
    expect(dayLabel(new Date(2026, 11, 7).getTime(), now)).toBe('この 1 週間');
    expect(dayLabel(new Date(2026, 10, 30).getTime(), now)).toBe('2026/11/30');
    expect(dayLabel(0, now)).toBe('日付なし');
  });
  it('検索', () => {
    const L = [{ name: '夏の朝.mp3', src: 'DOVA-SYNDROME', where: 'OneDrive' }, { name: 'click.wav', src: '効果音ラボ', where: 'この PC' }];
    expect(libSearch(L, '').length).toBe(2);
    expect(libSearch(L, 'dova').map((x) => x.name)).toEqual(['夏の朝.mp3']);
    expect(libSearch(L, 'onedrive 夏').length).toBe(1);
    expect(libSearch(L, 'onedrive click').length).toBe(0);
  });
});
