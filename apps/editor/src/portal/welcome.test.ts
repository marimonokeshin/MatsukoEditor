import { describe, it, expect } from 'vitest';
import { wlSteps, wlStart, wlMove } from './welcome';

describe('ようこそ画面', () => {
  it('ログインが使えないときは、ログインの画面を出さない', () => {
    expect(wlSteps(true)).toEqual(['intro', 'guide', 'login', 'install']);
    expect(wlSteps(false)).toEqual(['intro', 'guide', 'install']);
    // デスクトップ版はインストールの画面を出さない
    expect(wlSteps(true, true)).toEqual(['intro', 'guide', 'login']);
    expect(wlSteps(false, true)).toEqual(['intro', 'guide']);
  });
  it('はじめてだけ出す。リンクから来たときは出さない。ログインのあとは続きから', () => {
    expect(wlStart(null, '')).toBe('intro');
    expect(wlStart('done', '')).toBe('');
    expect(wlStart(null, '?p=1')).toBe('');
    expect(wlStart('login', '')).toBe('install');
    expect(wlStart('login', '?x=1')).toBe('install');
  });
  it('次へ・戻る', () => {
    const s = wlSteps(true);
    expect(wlMove(s, 'intro', 1)).toBe('guide');
    expect(wlMove(s, 'install', 1)).toBe('');
    expect(wlMove(s, 'intro', -1)).toBe('intro');
    expect(wlMove(s, 'install', -1)).toBe('login');
  });
});
