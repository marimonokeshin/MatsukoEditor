// Yahibo Studio Portal の「最近のプロジェクト」：Scenario Writer のデスクトップ版が保存したもの
// Scenario Writer（src/scenario/desktop.js）は、同じアプリの localStorage に 'yswd:' を頭に付けて保存する。
// sections/plan（企画書）・sections/scenes（構成と進捗）の j に、JSON の文字列が入っている

export interface Recent { app: 'editor' | 'scenario'; name: string; dir?: string; mt: number | null; pct: number | null }

interface Store { getItem(k: string): string | null }

function sec(ls: Store, k: string): { v: unknown; ts: number | null } | null {
  try {
    const raw = ls.getItem('yswd:sections/' + k);
    if (!raw) return null;
    const d = JSON.parse(raw) as { j?: string; ts?: number };
    return { v: d.j ? JSON.parse(d.j) : null, ts: typeof d.ts === 'number' ? d.ts : null };
  } catch {
    return null;
  }
}

export function scenarioProjects(ls: Store): Recent[] {
  const plan = sec(ls, 'plan'), sc = sec(ls, 'scenes');
  if (!plan && !sc) return [];
  const p = (plan?.v || {}) as { title?: string };
  const scenes = Array.isArray(sc?.v) ? (sc?.v as { s?: number }[]) : [];
  const pct = scenes.length ? Math.round((scenes.filter((x) => x.s === 3).length / scenes.length) * 100) : null;
  const mt = Math.max(plan?.ts || 0, sc?.ts || 0) || null;
  return [{ app: 'scenario', name: p.title || '台本', mt, pct }];
}
