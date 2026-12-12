/** 素材ブラウザ（Matsuko Editor）の計算：ファイルの種類・日の見出し・検索 */

const VIDEO = ['mp4', 'mov', 'm4v', 'webm', 'mkv', 'avi', 'mts', 'm2ts', 'wmv'];
const AUDIO = ['mp3', 'wav', 'm4a', 'aac', 'flac', 'ogg', 'oga', 'opus', 'aif', 'aiff', 'wma'];
const IMAGE = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'tif', 'tiff', 'heic', 'svg'];

/** ファイルの名前から、素材の種類（映像・音声・画像・その他） */
export function kindOfName(name: string): '映像' | '音声' | '画像' | 'その他' {
  const m = /\.([a-z0-9]+)$/i.exec(name || '');
  const e = m ? m[1].toLowerCase() : '';
  if (VIDEO.includes(e)) return '映像';
  if (AUDIO.includes(e)) return '音声';
  if (IMAGE.includes(e)) return '画像';
  return 'その他';
}

function dayStart(t: number): number {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** 日の見出し：今日・昨日・この 1 週間・「2026/12/1」 */
export function dayLabel(at: number, now: number): string {
  if (!at) return '日付なし';
  const a = dayStart(at), n = dayStart(now);
  if (a >= n) return '今日';
  if (a >= n - 86400000) return '昨日';
  if (a >= n - 6 * 86400000) return 'この 1 週間';
  const d = new Date(at);
  return d.getFullYear() + '/' + (d.getMonth() + 1) + '/' + d.getDate();
}

/** 名前・サイト・保存先で探す（空白で区切ると、すべてを含むもの） */
export function libSearch<T extends { name?: string; src?: string; where?: string }>(L: T[], q: string): T[] {
  const ws = (q || '').toLowerCase().split(/\s+/).filter(Boolean);
  if (!ws.length) return L.slice();
  return L.filter((x) => {
    const t = [x.name, x.src, x.where].join(' ').toLowerCase();
    return ws.every((w) => t.includes(w));
  });
}

/** 同じ素材か（名前の「 (2)」などを除いた名前と、大きさが同じ） */
export function dupKey(name: string, size: number): string {
  const n = String(name || '').toLowerCase().replace(/ \(\d+\)(?=\.[^.]+$|$)/, '').trim();
  return n + '|' + (size || 0);
}
/** 同じ素材のまとまり（2 つ以上あるものだけ）。値は、まとまりの中の要素 */
export function findDups<T extends { name: string; size: number }>(L: T[]): Map<string, T[]> {
  const by = new Map<string, T[]>();
  L.forEach((x) => { if (!x.size) return; const k = dupKey(x.name, x.size); const g = by.get(k); if (g) g.push(x); else by.set(k, [x]); });
  for (const [k, g] of by) if (g.length < 2) by.delete(k);
  return by;
}
/** 新しくダウンロードした素材と同じものを、ほかの記録から探す（URL が同じ、または名前と大きさが同じ） */
export function sameAs<T extends { id?: string; name: string; size: number; url?: string }>(r: T, L: T[]): T | null {
  return L.find((x) => x !== r && x.id !== r.id && ((r.url && x.url === r.url) || (r.size > 0 && dupKey(x.name, x.size) === dupKey(r.name, r.size)))) || null;
}

const DAY = 86400000;
/** 期限の状態：past（過ぎた）・soon（14 日以内）・''。exp は「2026-12-31」の形 */
export function expState(exp: string, now: number): { st: '' | 'past' | 'soon'; days: number } {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(exp || '');
  if (!m) return { st: '', days: 0 };
  const end = new Date(+m[1], +m[2] - 1, +m[3], 23, 59, 59).getTime();
  const days = Math.ceil((end - now) / DAY);
  return { st: end < now ? 'past' : days <= 14 ? 'soon' : '', days };
}
/** 規約の写しが古いか（初期値 90 日） */
export function termsOld(at: number, now: number, days = 90): boolean {
  return !!at && now - at > days * DAY;
}
/** タグの入力（「明るい、朝 , BGM」）を、重ならない一覧にする */
export function parseTags(s: string): string[] {
  const out: string[] = [];
  String(s || '').split(/[,、，\s]+/).map((x) => x.trim().slice(0, 20)).filter(Boolean).forEach((x) => { if (!out.includes(x)) out.push(x); });
  return out.slice(0, 20);
}
