// Yahibo Portal の Web 版：サーバーの Scenario Writer のプロジェクト（/api/projects）を並べる・絞り込む

export interface WebProject { id: string; name: string; created: number; roles: string[]; members: number }

/** 新しく作ったものから */
export function sortProjects(xs: WebProject[]): WebProject[] {
  return xs.slice().sort((a, b) => (b.created || 0) - (a.created || 0));
}

/** 名前と役割で絞り込む（大文字・小文字を区別しない） */
export function filterProjects(xs: WebProject[], q: string): WebProject[] {
  const k = q.trim().toLowerCase();
  if (!k) return xs;
  return xs.filter((p) => (p.name + ' ' + p.roles.join(' ')).toLowerCase().includes(k));
}
