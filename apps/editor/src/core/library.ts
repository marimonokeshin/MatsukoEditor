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
