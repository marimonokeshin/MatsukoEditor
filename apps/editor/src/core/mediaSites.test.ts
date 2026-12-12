import { describe, expect, it } from 'vitest';
import { RECOMMENDED, cleanSite, filterSites, hasSite, hostOf, mark, newSiteId, normUrl, siteData } from './mediaSites';

describe('mediaSites', () => {
  it('URL を整える', () => {
    expect(normUrl('dova-s.jp')).toBe('https://dova-s.jp/');
    expect(normUrl(' https://example.com/a?b=1 ')).toBe('https://example.com/a?b=1');
    expect(normUrl('javascript:alert(1)')).toBeNull();
    expect(normUrl('ftp://example.com/')).toBeNull();
    expect(normUrl('abc')).toBeNull();
    expect(normUrl('')).toBeNull();
    expect(normUrl(3)).toBeNull();
  });
  it('ホスト名とアイコンの文字', () => {
    expect(hostOf('https://www.irasutoya.com/x')).toBe('irasutoya.com');
    expect(mark('dova')).toBe('D');
    expect(mark('効果音ラボ')).toBe('効');
    expect(mark('')).toBe('?');
  });
  it('サイトの形をそろえる', () => {
    const s = cleanSite({ url: 'example.com', kinds: ['music', 'bad', 'music'], terms: 'javascript:x', memo: ' m ', created: 5 }, 'sabc');
    expect(s).toEqual({ id: 'sabc', name: 'example.com', url: 'https://example.com/', kinds: ['music'], memo: 'm', created: 5 });
    expect(cleanSite({ name: 'x', url: 'javascript:1' })).toBeNull();
    expect(cleanSite(null)).toBeNull();
    expect(siteData(s!)).not.toHaveProperty('id');
  });
  it('絞り込みと並べ方', () => {
    const L = [
      cleanSite({ name: 'B', url: 'b.com', kinds: ['se'], created: 2 }, '2')!,
      cleanSite({ name: 'A', url: 'a.com', kinds: ['music'], created: 1 }, '1')!,
    ];
    expect(filterSites(L, 'all').map((s) => s.id)).toEqual(['1', '2']);
    expect(filterSites(L, 'se').map((s) => s.id)).toEqual(['2']);
    expect(filterSites(L, 'all', 'a.c').map((s) => s.id)).toEqual(['1']);
    expect(hasSite(L, 'https://www.a.com/x')).toBe(true);
    expect(hasSite(L, 'https://c.com/')).toBe(false);
  });
  it('おすすめはすべて正しい形', () => {
    for (const r of RECOMMENDED) expect(cleanSite(r, 'x')).not.toBeNull();
  });
  it('ID', () => {
    expect(newSiteId(() => 0)).toBe('saaaaaaaaaaa');
    expect(newSiteId()).toMatch(/^s[a-z0-9]{11}$/);
  });
});
