import { describe, expect, it } from 'vitest';
import { popupResult } from './gauth';

describe('popupResult', () => {
  const O = 'https://yahibostudio.pages.dev';
  it('? のコードを読む', () => {
    const p = popupResult(O + '/auth/?state=gdx&code=abc', O, 'gdx');
    expect(p && p.get('code')).toBe('abc');
  });
  it('# のトークンを読む', () => {
    const p = popupResult(O + '/auth/#state=gdx&access_token=t1', O, 'gdx');
    expect(p && p.get('access_token')).toBe('t1');
  });
  it('ほかのサイト・違う state は読まない', () => {
    expect(popupResult('https://accounts.google.com/?state=gdx', O, 'gdx')).toBeNull();
    expect(popupResult(O + '/auth/?state=other&code=a', O, 'gdx')).toBeNull();
    expect(popupResult('', O, 'gdx')).toBeNull();
  });
});

describe('受け渡しの暗号', () => {
  it('同じ鍵で戻せる・違う鍵では戻せない', async () => {
    const { seal, unseal, handKey, handCode } = await import('./gauth');
    const k = handKey(), v = { at: 'A', rt: 'R', exp: 9, name: '山田', email: 'y@example.com' };
    const d = await seal(k, v);
    expect(d).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(await unseal(k, d)).toEqual(v);
    await expect(unseal(handKey(), d)).rejects.toBeTruthy();
    expect(handCode()).toMatch(/^[a-z0-9]{40}$/);
  });
});
