import { describe, it, expect } from 'vitest';
import { parseLib, current, addEntry, select, removeEntry, touch, sorted, LEGACY_DB, FIRST_ID } from './webLib';

describe('webLib', () => {
  it('一覧がないときは、前からのデータベースだけ', () => {
    const L = parseLib(null);
    expect(L.cur).toBe(FIRST_ID);
    expect(L.list).toEqual([{ id: FIRST_ID, db: LEGACY_DB, name: '', at: 0 }]);
    expect(parseLib('{壊れた').list.length).toBe(1);
  });
  it('足すと、それが開いているものになる。データベースは別', () => {
    const L = addEntry(parseLib(null), 'abc', '新しい', 5);
    expect(L.cur).toBe('abc');
    expect(current(L).db).toBe(LEGACY_DB + '-abc');
    expect(L.list.length).toBe(2);
  });
  it('開いているものは削除しない', () => {
    let L = addEntry(parseLib(null), 'abc', 'A', 5);
    expect(removeEntry(L, 'abc').list.length).toBe(2);
    L = removeEntry(L, FIRST_ID);
    expect(L.list.map((e) => e.id)).toEqual(['abc']);
  });
  it('ないものは選べない', () => {
    const L = parseLib(null);
    expect(select(L, 'zzz')).toBe(L);
  });
  it('保存した時と名前とサムネイル', () => {
    let L = addEntry(parseLib(null), 'abc', 'A', 5);
    L = touch(L, 'B', 9, 'data:image/jpeg;base64,AA');
    expect(current(L)).toMatchObject({ name: 'B', at: 9, thumb: 'data:image/jpeg;base64,AA' });
    L = touch(L, 'C', 10);
    expect(current(L).thumb).toBe('data:image/jpeg;base64,AA');
    expect(sorted(L)[0].id).toBe('abc');
  });
  it('保存したものを読み直せる。開いているものが一覧にないときは先頭', () => {
    const L = addEntry(parseLib(null), 'abc', 'A', 5);
    expect(parseLib(JSON.stringify(L))).toEqual(L);
    expect(parseLib(JSON.stringify({ cur: 'nope', list: L.list })).cur).toBe('abc');
  });
});
