import { describe, it, expect } from 'vitest';
import { dupKey, findDups, sameAs, expState, termsOld, parseTags } from './library';
import { creditFormat, type CreditRow } from './credits';

describe('素材の整理', () => {
  it('同じ素材を見つける', () => {
    expect(dupKey('A (2).mp3', 10)).toBe(dupKey('a.mp3', 10));
    const L = [{ name: 'a.mp3', size: 10 }, { name: 'a (2).mp3', size: 10 }, { name: 'b.mp3', size: 10 }, { name: 'a.mp3', size: 11 }];
    const d = findDups(L);
    expect(d.size).toBe(1);
    expect([...d.values()][0].length).toBe(2);
    expect(sameAs({ id: 'n', name: 'x.wav', size: 5, url: 'u' }, [{ id: 'o', name: 'y.wav', size: 9, url: 'u' }])?.id).toBe('o');
    expect(sameAs({ id: 'n', name: 'x.wav', size: 5, url: 'u' }, [{ id: 'o', name: 'x (3).wav', size: 5, url: 'v' }])?.id).toBe('o');
    expect(sameAs({ id: 'n', name: 'x.wav', size: 5, url: 'u' }, [{ id: 'o', name: 'x.wav', size: 6, url: 'v' }])).toBeNull();
  });
  it('期限と規約の写しの古さ', () => {
    const now = new Date(2026, 11, 12, 12).getTime();
    expect(expState('2026-12-01', now).st).toBe('past');
    expect(expState('2026-12-20', now)).toEqual({ st: 'soon', days: 9 });
    expect(expState('2027-03-01', now).st).toBe('');
    expect(expState('', now).st).toBe('');
    expect(termsOld(now - 91 * 86400000, now)).toBe(true);
    expect(termsOld(now - 10 * 86400000, now)).toBe(false);
    expect(termsOld(0, now)).toBe(false);
  });
  it('タグ', () => {
    expect(parseTags('明るい、朝 , 明るい  BGM')).toEqual(['明るい', '朝', 'BGM']);
  });
});

describe('クレジットの文の形', () => {
  const rows: CreditRow[] = [
    { credit: 'BGM：DOVA-SYNDROME', site: 'DOVA-SYNDROME', su: 'https://dova-s.jp/', items: ['夏の朝', '夜'], tat: new Date(2026, 10, 3).getTime() },
    { credit: '効果音：効果音ラボ', site: '効果音ラボ', su: '', items: ['決定'], tat: 0 },
  ];
  it('YouTube の概要欄はアドレスつき', () => {
    expect(creditFormat(rows, 'yt')).toBe('BGM：DOVA-SYNDROME\nhttps://dova-s.jp/\n効果音：効果音ラボ');
  });
  it('エンドロールはクレジットだけ', () => {
    expect(creditFormat(rows.concat([rows[0]]), 'roll')).toBe('BGM：DOVA-SYNDROME\n効果音：効果音ラボ');
  });
  it('社内の報告は素材と規約の写しの日付つき', () => {
    const t = creditFormat(rows, 'report', '番組A');
    expect(t).toContain('使用素材の報告：番組A');
    expect(t).toContain('使った素材：夏の朝、夜');
    expect(t).toContain('利用規約の写し：2026-11-03');
    expect(t).toContain('利用規約の写し：なし');
  });
});
