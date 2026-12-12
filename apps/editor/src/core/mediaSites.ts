// Yahibo Media Browser の素材サイト（docs/media-browser-plan.md の MB1）。
// 自分の一覧（サイトの /api/media/sites、ログインしていないときはブラウザの中）と、
// チームのプロジェクトの一覧（/api/p/<id>/ の media/sites/<サイトの ID>）で同じ形を使う。

export type MediaKind = 'music' | 'se' | 'image' | 'video' | 'font';

export const KINDS: { id: MediaKind; label: string }[] = [
  { id: 'music', label: '音楽' },
  { id: 'se', label: '効果音' },
  { id: 'image', label: '画像' },
  { id: 'video', label: '動画' },
  { id: 'font', label: 'フォント' },
];

/** 素材サイト 1 件（サーバーに置く JSON） */
export interface MediaSite {
  id: string;
  name: string;
  url: string;
  /** 利用規約のページ */
  terms?: string;
  kinds: MediaKind[];
  /** クレジットの書き方（例：BGM：{曲名}／{作者}（サイト名）） */
  credit?: string;
  memo?: string;
  created: number;
  /** 追加した人（プロジェクトの一覧のとき） */
  by?: string;
  byName?: string;
}

/** おすすめの素材サイト（リンクと種類だけ。使えるかどうかは、それぞれの規約で確かめる） */
export const RECOMMENDED: { name: string; url: string; kinds: MediaKind[] }[] = [
  { name: 'DOVA-SYNDROME', url: 'https://dova-s.jp/', kinds: ['music'] },
  { name: '甘茶の音楽工房', url: 'https://amachamusic.chagasi.com/', kinds: ['music'] },
  { name: '魔王魂', url: 'https://maou.audio/', kinds: ['music', 'se'] },
  { name: 'YouTube オーディオライブラリ', url: 'https://studio.youtube.com/', kinds: ['music', 'se'] },
  { name: '効果音ラボ', url: 'https://soundeffect-lab.info/', kinds: ['se'] },
  { name: 'OtoLogic', url: 'https://otologic.jp/', kinds: ['se'] },
  { name: 'Freesound', url: 'https://freesound.org/', kinds: ['se'] },
  { name: 'いらすとや', url: 'https://www.irasutoya.com/', kinds: ['image'] },
  { name: 'Pixabay', url: 'https://pixabay.com/', kinds: ['image', 'video', 'music'] },
  { name: 'Unsplash', url: 'https://unsplash.com/', kinds: ['image'] },
  { name: 'Pexels', url: 'https://www.pexels.com/', kinds: ['image', 'video'] },
];

const KIND_IDS = KINDS.map((k) => k.id) as string[];

/** URL を整える。http(s) でなければ null。「example.com」のように書いたら https:// を付ける */
export function normUrl(s: unknown): string | null {
  let t = typeof s === 'string' ? s.trim() : '';
  if (!t) return null;
  if (!/^[a-z][a-z0-9+.-]*:/i.test(t)) t = 'https://' + t;
  try {
    const u = new URL(t);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    if (!u.hostname.includes('.') && u.hostname !== 'localhost') return null;
    return u.href;
  } catch {
    return null;
  }
}

/** URL のホスト名（www. は除く） */
export function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

/** サイトのアイコンの文字（名前の最初の 1 文字。英字は大文字） */
export function mark(name: string): string {
  const c = Array.from(String(name || '').trim())[0] || '?';
  return c.toUpperCase();
}

const str = (v: unknown, n: number) => (typeof v === 'string' ? v.slice(0, n) : '');

/** 読んだ・入力したサイトを、正しい形にそろえる。名前か URL がおかしければ null */
export function cleanSite(o: unknown, id?: string): MediaSite | null {
  if (!o || typeof o !== 'object') return null;
  const x = o as Record<string, unknown>;
  const url = normUrl(x.url);
  const name = str(x.name, 80).trim() || (url ? hostOf(url) : '');
  if (!url || !name) return null;
  const kinds = Array.isArray(x.kinds) ? (x.kinds.filter((k, i, a) => KIND_IDS.includes(k as string) && a.indexOf(k) === i) as MediaKind[]) : [];
  const s: MediaSite = { id: String(id || x.id || ''), name, url, kinds, created: typeof x.created === 'number' ? x.created : 0 };
  const terms = normUrl(x.terms);
  if (terms) s.terms = terms;
  const credit = str(x.credit, 300).trim();
  if (credit) s.credit = credit;
  const memo = str(x.memo, 2000).trim();
  if (memo) s.memo = memo;
  if (typeof x.by === 'string' && x.by) s.by = x.by.slice(0, 64);
  if (typeof x.byName === 'string' && x.byName) s.byName = x.byName.slice(0, 80);
  return s;
}

/** サーバーに置く形（id は別に持つので入れない） */
export function siteData(s: MediaSite): Omit<MediaSite, 'id'> {
  const { id: _id, ...rest } = s;
  void _id;
  return rest;
}

/** 種類で絞り込み、追加した順に並べる */
export function filterSites(list: MediaSite[], kind: MediaKind | 'all', q = ''): MediaSite[] {
  const w = q.trim().toLowerCase();
  return list
    .filter((s) => kind === 'all' || s.kinds.includes(kind))
    .filter((s) => !w || s.name.toLowerCase().includes(w) || s.url.toLowerCase().includes(w))
    .slice()
    .sort((a, b) => a.created - b.created || a.name.localeCompare(b.name, 'ja'));
}

/** もう登録してあるか（同じホスト名） */
export function hasSite(list: MediaSite[], url: string): boolean {
  const h = hostOf(url);
  return !!h && list.some((s) => hostOf(s.url) === h);
}

/** 新しいサイトの ID（英数字 12 文字） */
export function newSiteId(rnd: () => number = Math.random): string {
  const c = 'abcdefghijklmnopqrstuvwxyz0123456789';
  let s = 's';
  for (let i = 0; i < 11; i++) s += c[Math.floor(rnd() * c.length)];
  return s;
}

export function kindLabel(k: MediaKind): string {
  return KINDS.find((x) => x.id === k)?.label || k;
}
