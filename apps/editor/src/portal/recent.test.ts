import { describe, expect, it } from 'vitest';
import { scenarioProjects } from './recent';

const store = (o: Record<string, unknown>) => ({ getItem: (k: string) => (k in o ? JSON.stringify(o[k]) : null) });

describe('scenarioProjects', () => {
  it('保存がなければ空', () => {
    expect(scenarioProjects(store({}))).toEqual([]);
  });
  it('番組名・進捗・更新の時刻を読む', () => {
    const r = scenarioProjects(store({
      'yswd:sections/plan': { j: JSON.stringify({ title: '商店街' }), ts: 100 },
      'yswd:sections/scenes': { j: JSON.stringify([{ s: 3 }, { s: 1 }, { s: 3 }, { s: 0 }]), ts: 200 },
    }));
    expect(r).toEqual([{ app: 'scenario', name: '商店街', mt: 200, pct: 50 }]);
  });
  it('壊れた値でも落ちない', () => {
    const r = scenarioProjects({ getItem: (k: string) => (k.endsWith('plan') ? '{bad' : null) });
    expect(r).toEqual([]);
  });
});
