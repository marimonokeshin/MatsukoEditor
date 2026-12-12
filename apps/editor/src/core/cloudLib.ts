// クラウドの「Yahibo Media」フォルダーの整理の記録（.yahibo-library.json）。
// デスクトップ版（同期フォルダーのファイル）とブラウザ版（OneDrive・Google ドライブの API）が同じものを読み書きする。
// - items：素材の場所（「Yahibo Media」からの相対の場所。区切りは /）→ { star, tags, col, exp, t }
//   t は変えた時刻（ミリ秒）。中身をすべて消したときも t だけ残し、ほかの端末に消したことが伝わるようにする
// - gd：Google ドライブで選んだファイルの ID（drive.file の権限では、選んだファイルだけが見えるため）
// - 知らない項目は消さずに残す

export interface LibMeta {
  star?: boolean;
  tags?: string[];
  col?: string;
  exp?: string;
  t: number;
}
export interface CloudLib {
  v: 1;
  items: Record<string, LibMeta>;
  gd: string[];
  [k: string]: unknown;
}

export const LIB_FILE = '.yahibo-library.json';
export const MEDIA_DIR = 'Yahibo Media';

function cleanMeta(m: unknown): LibMeta | null {
  if (!m || typeof m !== 'object') return null;
  const o = m as Record<string, unknown>;
  const r: LibMeta = { t: Number.isFinite(o.t) ? Number(o.t) : 0 };
  if (o.star === true) r.star = true;
  if (Array.isArray(o.tags)) {
    const t = o.tags.filter((x) => typeof x === 'string' && x.trim()).map((x) => (x as string).trim().slice(0, 40)).slice(0, 20);
    if (t.length) r.tags = t;
  }
  if (typeof o.col === 'string' && o.col.trim()) r.col = o.col.trim().slice(0, 40);
  if (typeof o.exp === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(o.exp)) r.exp = o.exp;
  return r;
}

/** 読み込んだもの（壊れていれば空）を整える */
export function parseLib(text: string | null | undefined): CloudLib {
  let o: Record<string, unknown> = {};
  try {
    const j = JSON.parse(text || '{}');
    if (j && typeof j === 'object' && !Array.isArray(j)) o = j;
  } catch {
    o = {};
  }
  const items: Record<string, LibMeta> = {};
  const src = o.items && typeof o.items === 'object' ? (o.items as Record<string, unknown>) : {};
  Object.keys(src).slice(0, 20000).forEach((k) => {
    const m = cleanMeta(src[k]);
    if (m && k && k.length <= 600) items[k] = m;
  });
  const gd = Array.isArray(o.gd) ? o.gd.filter((x) => typeof x === 'string' && /^[\w-]{10,120}$/.test(x)).slice(0, 5000) : [];
  return Object.assign({}, o, { v: 1 as const, items, gd: Array.from(new Set(gd as string[])) });
}

/** 中身があるか（t だけなら、消したしるし） */
export function hasMeta(m: LibMeta | undefined): boolean {
  return !!m && (!!m.star || !!(m.tags && m.tags.length) || !!m.col || !!m.exp);
}

/** 2 つを合わせる：素材ごとに、新しく変えたほう。gd は両方 */
export function mergeLib(a: CloudLib, b: CloudLib): CloudLib {
  const items: Record<string, LibMeta> = Object.assign({}, a.items);
  Object.keys(b.items).forEach((k) => {
    if (!items[k] || b.items[k].t > items[k].t) items[k] = b.items[k];
  });
  return Object.assign({}, a, b, { v: 1 as const, items, gd: Array.from(new Set(a.gd.concat(b.gd))) });
}

/** 1 つの素材の整理を変える（空の値は消す） */
export function setLibMeta(lib: CloudLib, rel: string, patch: Partial<LibMeta>, now: number): CloudLib {
  const m = Object.assign({}, lib.items[rel], patch, { t: Math.max(now, (lib.items[rel] && lib.items[rel].t + 1) || 0) }) as LibMeta;
  const c = cleanMeta(m) as LibMeta;
  return Object.assign({}, lib, { items: Object.assign({}, lib.items, { [rel]: c }) });
}

/** PC の場所 → 同期フォルダーの「Yahibo Media」からの相対の場所（中になければ null） */
export function relOf(path: string, root: string): string | null {
  const sep = root.includes('\\') ? '\\' : '/';
  const base = root.replace(/[\\/]+$/, '') + sep + MEDIA_DIR + sep;
  const win = sep === '\\';
  const p = win ? path.toLowerCase() : path, b = win ? base.toLowerCase() : base;
  if (!p.startsWith(b) || path.length <= base.length) return null;
  return path.slice(base.length).split(/[\\/]+/).join('/');
}

/** クラウドに置くフォルダーの名前（サイトの名前。使えない文字は _） */
export function folderName(s: string): string {
  const n = (s || '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/^[.\s]+|[.\s]+$/g, '').slice(0, 60);
  return n || 'アップロード';
}
