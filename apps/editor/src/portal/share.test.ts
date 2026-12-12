import { describe, expect, it } from 'vitest';
import { shareMeta, type EdShare } from './share';

const base: EdShare = { pj: 'p1', pjName: '番組', prov: 'gd', fid: 'F', name: 'A.matsuko', ownerName: '花子', mine: false, editor: '', editorName: '', saved: 0, at: 1 };
describe('チームで共有の説明', () => {
  it('編集中の人・持ち主', () => {
    expect(shareMeta(base)).toBe('番組・花子 のファイル');
    expect(shareMeta({ ...base, mine: true })).toBe('番組・自分のファイル');
    expect(shareMeta({ ...base, editor: 'ya_1', editorName: '太郎' })).toBe('番組・太郎 が編集中');
    expect(shareMeta({ ...base, pjName: '', editor: 'ya_1' })).toBe('チーム・メンバー が編集中');
  });
});
