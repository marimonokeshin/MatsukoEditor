import { describe, expect, it } from 'vitest';
import { baseKey, cleanCred, credFromDownload, creditCsv, creditRows, creditText, matchDownload } from './credits';

describe('素材の元（cred）', () => {
  it('名前がないものは使わない・知らない項目は消す', () => {
    expect(cleanCred(null)).toBeNull();
    expect(cleanCred({ site: 's1' })).toBeNull();
    expect(cleanCred({ name: 'DOVA-SYNDROME', x: 1, at: 'a' })).toEqual({ name: 'DOVA-SYNDROME' });
  });
  it('ダウンロードの記録から作る（サイトの情報がなければ、ページのホスト名）', () => {
    const c = credFromDownload({ url: 'https://dova-s.jp/a.mp3', page: 'https://dova-s.jp/bgm/1', at: 5, ctx: { site: 's1', scope: 'me', name: 'DOVA-SYNDROME', credit: 'BGM：DOVA-SYNDROME', url: 'https://dova-s.jp/', tat: 3, tid: 't1' } });
    expect(c).toEqual({ site: 's1', sc: 'me', name: 'DOVA-SYNDROME', su: 'https://dova-s.jp/', credit: 'BGM：DOVA-SYNDROME', page: 'https://dova-s.jp/bgm/1', dl: 'https://dova-s.jp/a.mp3', at: 5, tid: 't1', tat: 3 });
    expect(credFromDownload({ url: 'https://www.example.com/x.wav', ctx: null })?.name).toBe('example.com');
  });
});

describe('クレジット一覧', () => {
  const media = [
    { id: 'a', n: '曲1', cred: { site: 's1', name: 'DOVA-SYNDROME', su: 'https://dova-s.jp/', credit: 'BGM：DOVA-SYNDROME', tat: Date.UTC(2026, 0, 2, 3) } },
    { id: 'b', n: '曲2', cred: { site: 's1', name: 'DOVA-SYNDROME', su: 'https://dova-s.jp/', credit: 'BGM：DOVA-SYNDROME', tat: Date.UTC(2026, 5, 2, 3) } },
    { id: 'c', n: '効果音', cred: { name: '効果音ラボ', su: 'https://soundeffect-lab.info/' } },
    { id: 'd', n: '使っていない', cred: { name: 'OtoLogic' } },
    { id: 'e', n: '元なし' },
  ];
  const rows = creditRows(media, { a: 1, b: 1, c: 1, e: 1 });
  it('使った素材だけを、サイトとクレジットごとにまとめる', () => {
    expect(rows.map((r) => [r.credit, r.items])).toEqual([['BGM：DOVA-SYNDROME', ['曲1', '曲2']], ['効果音ラボ', ['効果音']]]);
    expect(rows[0].tat).toBe(Date.UTC(2026, 5, 2, 3));
  });
  it('説明欄の文：クレジットとアドレス', () => {
    expect(creditText(rows)).toBe('BGM：DOVA-SYNDROME\nhttps://dova-s.jp/\n効果音ラボ\nhttps://soundeffect-lab.info/');
  });
  it('CSV：BOM・見出し・区切りの入った値は引用符で囲む', () => {
    const csv = creditCsv(creditRows([{ id: 'x', n: 'a,b', cred: { name: 'S', credit: '"音"' } }], { x: 1 }));
    expect(csv.startsWith('﻿クレジット,素材サイト,アドレス,使った素材,利用規約の写し\r\n')).toBe(true);
    expect(csv).toContain('"""音""",S,,"a,b",\r\n');
  });
});

describe('素材の元を自動で探す', () => {
  const recs = [
    { path: '/dl/夏の朝.mp3', name: '夏の朝.mp3', size: 100, at: 1 },
    { path: '/dl/click (2).wav', name: 'click (2).wav', size: 5, at: 3 },
    { path: '/dl/click.wav', name: 'click.wav', size: 7, at: 2 },
  ];
  it('名前のかぎ', () => {
    expect(baseKey('C:\\a\\Click (2).WAV')).toBe('click.wav');
    expect(baseKey('/x/a (12)')).toBe('a');
  });
  it('場所が同じなら確か', () => {
    expect(matchDownload({ path: '/dl/夏の朝.mp3' }, recs)).toEqual({ rec: recs[0], sure: true });
  });
  it('名前と大きさが同じなら確か。名前だけなら候補（新しいもの）', () => {
    expect(matchDownload({ path: '/other/click.wav', f: 'click.wav', size: 7 }, recs)).toEqual({ rec: recs[2], sure: true });
    expect(matchDownload({ f: 'click.wav', size: 99 }, recs)).toEqual({ rec: recs[1], sure: false });
    expect(matchDownload({ f: 'none.wav' }, recs)).toBeNull();
    expect(matchDownload({ f: 'a.wav' }, [])).toBeNull();
  });
});
