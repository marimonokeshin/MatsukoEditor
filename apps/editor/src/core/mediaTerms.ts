// Media Browser の規約の写しの比べ方（docs/media-browser-plan.md の MB2）。
// 前の写しと今回の写しを行ごとに比べ、同じ行・消えた行・増えた行に分ける。

export type DiffOp = 's' | 'd' | 'a'; // 同じ・消えた（前だけ）・増えた（今回だけ）
export interface DiffLine { op: DiffOp; text: string; }
export interface DiffRow { left: string | null; right: string | null; op: 's' | 'd' | 'a' | 'c'; } // c：書き換わった行（左が消えて右が増えた）

/** 比べる表の大きさの上限（行の数の積）。超えたら、前後の同じ行だけを取り、間をまとめて「変わった」とする */
const MAX_CELLS = 16_000_000;

export function splitLines(t: string): string[] {
  return t ? t.split('\n') : [];
}

/** 行ごとの違い（いちばん長く同じ並びを残す） */
export function diffLines(a: string[], b: string[]): DiffLine[] {
  let p = 0;
  while (p < a.length && p < b.length && a[p] === b[p]) p++;
  let q = 0;
  while (q < a.length - p && q < b.length - p && a[a.length - 1 - q] === b[b.length - 1 - q]) q++;
  const A = a.slice(p, a.length - q), B = b.slice(p, b.length - q);
  const head: DiffLine[] = a.slice(0, p).map((text) => ({ op: 's', text }));
  const tail: DiffLine[] = a.slice(a.length - q).map((text) => ({ op: 's', text }));
  const mid: DiffLine[] = [];
  const n = A.length, m = B.length;
  if ((n + 1) * (m + 1) > MAX_CELLS) {
    A.forEach((text) => mid.push({ op: 'd', text }));
    B.forEach((text) => mid.push({ op: 'a', text }));
  } else if (n && m) {
    const w = m + 1, L = new Uint32Array((n + 1) * w);
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i * w + j] = A[i] === B[j] ? L[(i + 1) * w + j + 1] + 1 : Math.max(L[(i + 1) * w + j], L[i * w + j + 1]);
    let i = 0, j = 0;
    while (i < n && j < m) {
      if (A[i] === B[j]) { mid.push({ op: 's', text: A[i] }); i++; j++; }
      else if (L[(i + 1) * w + j] >= L[i * w + j + 1]) mid.push({ op: 'd', text: A[i++] });
      else mid.push({ op: 'a', text: B[j++] });
    }
    while (i < n) mid.push({ op: 'd', text: A[i++] });
    while (j < m) mid.push({ op: 'a', text: B[j++] });
  } else {
    A.forEach((text) => mid.push({ op: 'd', text }));
    B.forEach((text) => mid.push({ op: 'a', text }));
  }
  return head.concat(mid, tail);
}

/** 左右に並べる形にする（続いた「消えた行」と「増えた行」は、同じ高さに並べて c にする） */
export function sideBySide(d: DiffLine[]): DiffRow[] {
  const out: DiffRow[] = [];
  for (let k = 0; k < d.length;) {
    if (d[k].op === 's') { out.push({ left: d[k].text, right: d[k].text, op: 's' }); k++; continue; }
    const del: string[] = [], add: string[] = [];
    while (k < d.length && d[k].op !== 's') { (d[k].op === 'd' ? del : add).push(d[k].text); k++; }
    for (let i = 0; i < Math.max(del.length, add.length); i++) {
      const l = i < del.length ? del[i] : null, r = i < add.length ? add[i] : null;
      out.push({ left: l, right: r, op: l != null && r != null ? 'c' : l != null ? 'd' : 'a' });
    }
  }
  return out;
}

/** 消えた行・増えた行の数 */
export function diffCount(d: DiffLine[]): { del: number; add: number } {
  let del = 0, add = 0;
  for (const x of d) { if (x.op === 'd') del++; else if (x.op === 'a') add++; }
  return { del, add };
}

/** 同じ行が長く続くところを畳む（前後 ctx 行だけ残す）。畳んだところは null */
export function foldSame(rows: DiffRow[], ctx = 3): (DiffRow | { fold: number })[] {
  const keep = rows.map(() => false);
  rows.forEach((r, i) => { if (r.op !== 's') for (let k = Math.max(0, i - ctx); k <= Math.min(rows.length - 1, i + ctx); k++) keep[k] = true; });
  const out: (DiffRow | { fold: number })[] = [];
  let skip = 0;
  rows.forEach((r, i) => {
    if (keep[i]) { if (skip) { out.push({ fold: skip }); skip = 0; } out.push(r); }
    else skip++;
  });
  if (skip) out.push({ fold: skip });
  return out;
}
