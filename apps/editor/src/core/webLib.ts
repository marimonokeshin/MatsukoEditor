// ブラウザ版：このブラウザに保存したプロジェクトの一覧（localStorage に入れる）。
// プロジェクトの中身（タイムライン・素材のファイル・変更履歴）は、プロジェクトごとに別の IndexedDB のデータベースに入れる。
// 一番はじめのプロジェクトは、前からのデータベース（matsuko-editor）をそのまま使う。

export interface WebEntry { id: string; db: string; name: string; at: number; thumb?: string }
export interface WebLib { cur: string; list: WebEntry[] }

export const LEGACY_DB = 'matsuko-editor';
export const FIRST_ID = 'p0';

/** 保存された一覧を読む。壊れている・ないときは、前からのデータベースだけの一覧 */
export function parseLib(s: string | null): WebLib {
  let o: unknown = null;
  try { o = s ? JSON.parse(s) : null; } catch { o = null; }
  const L = o as WebLib | null;
  const list = L && Array.isArray(L.list)
    ? L.list.filter((e) => e && typeof e.id === 'string' && typeof e.db === 'string').map((e) => ({ id: e.id, db: e.db, name: typeof e.name === 'string' ? e.name : '', at: +e.at || 0, ...(typeof e.thumb === 'string' ? { thumb: e.thumb } : {}) }))
    : [];
  if (!list.length) list.push({ id: FIRST_ID, db: LEGACY_DB, name: '', at: 0 });
  const cur = L && list.some((e) => e.id === L.cur) ? L.cur : list[0].id;
  return { cur, list };
}

export function current(L: WebLib): WebEntry {
  return L.list.find((e) => e.id === L.cur) || L.list[0];
}

/** 新しいプロジェクトを足す（開いているものにする）。id は呼ぶ側が作る */
export function addEntry(L: WebLib, id: string, name: string, now: number): WebLib {
  const e: WebEntry = { id, db: LEGACY_DB + '-' + id, name, at: now };
  return { cur: id, list: [e, ...L.list] };
}

/** 開くものを変える */
export function select(L: WebLib, id: string): WebLib {
  return L.list.some((e) => e.id === id) ? { cur: id, list: L.list } : L;
}

/** 一覧から削除する。開いているものは削除しない（先にほかを開く） */
export function removeEntry(L: WebLib, id: string): WebLib {
  if (id === L.cur) return L;
  return { cur: L.cur, list: L.list.filter((e) => e.id !== id) };
}

/** 開いているプロジェクトの名前・保存した時・サムネイルを入れる */
export function touch(L: WebLib, name: string, now: number, thumb?: string): WebLib {
  return {
    cur: L.cur,
    list: L.list.map((e) => (e.id === L.cur ? { ...e, name, at: now, ...(thumb ? { thumb } : {}) } : e)),
  };
}

/** 新しく保存したものから */
export function sorted(L: WebLib): WebEntry[] {
  return L.list.slice().sort((a, b) => b.at - a.at);
}
