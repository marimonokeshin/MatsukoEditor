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
