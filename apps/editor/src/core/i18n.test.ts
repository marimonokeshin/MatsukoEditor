import { describe, expect, it } from 'vitest';
import { coverage, hasJa, makeTranslator } from './i18n';

describe('i18n', () => {
  const t = makeTranslator({
    保存: 'Save',
    '名前を付けて保存…': 'Save As…',
    まだ: '',
    '{0} フレーム': '{0} frames',
    '「{0}」を {1} に作りました': 'Created "{0}" on {1}',
    '{0} 人の顔': '{0} faces',
  });
  it('そのまま当てはまるものを訳す', () => {
    expect(t('保存')).toBe('Save');
    expect(t('名前を付けて保存…')).toBe('Save As…');
  });
  it('前後の空白は残す', () => {
    expect(t('  保存\n')).toBe('  Save\n');
  });
  it('訳が空・辞書にないものは、そのまま', () => {
    expect(t('まだ')).toBe('まだ');
    expect(t('ない')).toBe('ない');
    expect(t('')).toBe('');
  });
  it('変わる部分（{0}）を入れて訳す。順を入れ替えてよい', () => {
    expect(t('12 フレーム')).toBe('12 frames');
    expect(t('「モザイク」を V3 に作りました')).toBe('Created "モザイク" on V3');
    expect(t('3 人の顔')).toBe('3 faces');
    expect(t('「保存」を V1 に作りました')).toBe('Created "Save" on V1');
  });
  it('数える', () => {
    expect(t.size).toBe(5);
    expect(coverage({ a: 'x', b: '' })).toEqual({ done: 1, total: 2 });
    expect(hasJa('Save')).toBe(false);
    expect(hasJa('保存')).toBe(true);
  });
});
