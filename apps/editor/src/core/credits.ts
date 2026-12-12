// 素材の元（Yahibo Media Browser の素材サイト）とクレジット一覧（docs/media-browser-plan.md の MB4）。
// 素材（Media）に、なくても動く項目 cred を持たせる。プロジェクトで使った素材から、
// 動画の説明欄に貼るクレジットの文と CSV を作る。

/** 素材の元（素材サイト） */
export interface Cred {
  /** 素材サイトの ID と、どの一覧か（'me' か、チームのプロジェクトの ID） */
  site?: string;
  sc?: string;
  /** 素材サイトの名前とアドレス */
  name: string;
  su?: string;
  /** クレジットの書き方（例：BGM：DOVA-SYNDROME） */
  credit?: string;
  /** ダウンロードしたページと、ファイルのアドレス */
  page?: string;
  dl?: string;
  /** ダウンロードした日時・素材の元を選んだ日時（ミリ秒） */
  at?: number;
  /** その時点の利用規約の写し（ID と保存した日時） */
  tid?: string;
  tat?: number;
}

/** 入ってきた値を、決まった形にする（知らない項目は消す） */
export function cleanCred(x: unknown): Cred | null {
  if (!x || typeof x !== 'object') return null;
  const o = x as Record<string, unknown>;
  const s = (k: string, n = 2000) => (typeof o[k] === 'string' ? (o[k] as string).slice(0, n) : undefined);
  const num = (k: string) => (typeof o[k] === 'number' && isFinite(o[k] as number) ? (o[k] as number) : undefined);
  const name = s('name', 200);
  if (!name) return null;
  const c: Cred = { name };
  const set = <K extends keyof Cred>(k: K, v: Cred[K] | undefined) => { if (v !== undefined && v !== '') c[k] = v; };
  set('site', s('site', 80)); set('sc', s('sc', 80)); set('su', s('su')); set('credit', s('credit', 500));
  set('page', s('page')); set('dl', s('dl')); set('at', num('at')); set('tid', s('tid', 80)); set('tat', num('tat'));
  return c;
}

/** Media Browser のダウンロードの記録（ctx は、サイトのタブで開いていた素材サイト）から、素材の元を作る */
export function credFromDownload(rec: { url?: string; page?: string; at?: number; ctx?: unknown }): Cred | null {
  const ctx = (rec.ctx && typeof rec.ctx === 'object' ? rec.ctx : {}) as Record<string, unknown>;
  let name = typeof ctx.name === 'string' ? ctx.name : '';
  if (!name) name = hostOf(rec.page || rec.url || '');
  return cleanCred({
    site: ctx.site, sc: ctx.scope, name, su: ctx.url, credit: ctx.credit,
    page: rec.page, dl: rec.url, at: rec.at, tid: ctx.tid, tat: ctx.tat,
  });
}

export function hostOf(u: string): string {
  try { return new URL(u).hostname.replace(/^www\./, ''); } catch (e) { return ''; }
}

/** 日付（YYYY-MM-DD、その PC の時刻で） */
export function ymd(ms?: number): string {
  if (!ms) return '';
  const d = new Date(ms), p = (n: number) => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
}

/** クレジット一覧の 1 行（同じ素材サイト・同じクレジットの文ごとにまとめる） */
export interface CreditRow {
  credit: string;
  site: string;
  su: string;
  /** そのクレジットで使った素材の名前 */
  items: string[];
  /** 利用規約の写しの日時（いちばん新しいもの。なければ 0） */
  tat: number;
}

type MediaLike = { id: string; n: string; cred?: unknown };

/** 使った素材（used に入っている ID）から、クレジット一覧を作る。素材の元のない素材は入れない */
export function creditRows(media: MediaLike[], used: Record<string, unknown>): CreditRow[] {
  const rows: CreditRow[] = [], by: Record<string, CreditRow> = {};
  media.forEach((m) => {
    if (!used[m.id]) return;
    const c = cleanCred(m.cred);
    if (!c) return;
    const credit = (c.credit || c.name).trim();
    const k = (c.site || c.name) + '\n' + credit;
    let r = by[k];
    if (!r) { r = by[k] = { credit, site: c.name, su: c.su || '', items: [], tat: 0 }; rows.push(r); }
    if (r.items.indexOf(m.n) < 0) r.items.push(m.n);
    if (c.tat && c.tat > r.tat) r.tat = c.tat;
  });
  return rows;
}

/** 動画の説明欄に貼る文（1 行に 1 つ。素材サイトのアドレスを添える） */
export function creditText(rows: CreditRow[]): string {
  return rows.map((r) => r.credit + (r.su && r.credit.indexOf(r.su) < 0 ? '\n' + r.su : '')).join('\n');
}

function csvCell(v: string): string {
  return /[",\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;
}

/** CSV（Excel で開けるように、先頭に BOM を付ける）。規約の写しの日付も入れる */
export function creditCsv(rows: CreditRow[]): string {
  const head = ['クレジット', '素材サイト', 'アドレス', '使った素材', '利用規約の写し'];
  const body = rows.map((r) => [r.credit, r.site, r.su, r.items.join(' / '), ymd(r.tat)].map(csvCell).join(','));
  return '﻿' + [head.join(',')].concat(body).join('\r\n') + '\r\n';
}

/** ファイルの名前（場所を除き、小文字にし、「 (2)」などの番号を除く） */
export function baseKey(p: string): string {
  const n = String(p || '').split(/[\\/]/).pop() || '';
  return n.toLowerCase().replace(/ \(\d+\)(?=\.[^.]+$|$)/, '').trim();
}

/** 読み込んだ素材に合うダウンロードの記録を探す。
 *  sure：場所が同じ・名前と大きさが同じ（自動で付けてよい）。そうでなく名前だけ同じなら候補 */
export function matchDownload<R extends { path?: string; name?: string; size?: number; at?: number }>(
  m: { path?: string; f?: string; size?: number },
  recs: R[],
): { rec: R; sure: boolean } | null {
  if (!recs || !recs.length) return null;
  if (m.path) { const r = recs.find((x) => x.path && x.path === m.path); if (r) return { rec: r, sure: true }; }
  const k = baseKey(m.f || m.path || '');
  if (!k) return null;
  const same = recs.filter((x) => baseKey(x.name || x.path || '') === k).sort((a, b) => (b.at || 0) - (a.at || 0));
  if (!same.length) return null;
  const sized = m.size ? same.find((x) => x.size === m.size) : undefined;
  if (sized) return { rec: sized, sure: true };
  return { rec: same[0], sure: false };
}

/** クレジットの文の形：YouTube の概要欄・エンドロール・社内の報告 */
export type CreditFmt = 'yt' | 'roll' | 'report';
export const CREDIT_FMTS: { id: CreditFmt; name: string }[] = [
  { id: 'yt', name: 'YouTube の概要欄' },
  { id: 'roll', name: 'エンドロール' },
  { id: 'report', name: '社内の報告' },
];
/** 形を選んで、クレジットの文を作る */
export function creditFormat(rows: CreditRow[], fmt: CreditFmt, title = ''): string {
  if (fmt === 'roll') {
    // エンドロール：アドレスを入れず、クレジットだけを 1 行ずつ（同じ文は 1 回）
    const seen: Record<string, 1> = {};
    return rows.map((r) => r.credit).filter((c) => (seen[c] ? false : (seen[c] = 1))).join('\n');
  }
  if (fmt === 'report') {
    const head = ['使用素材の報告' + (title ? '：' + title : ''), ''];
    const body = rows.map((r, i) => [
      (i + 1) + '. ' + r.site,
      '   クレジット：' + r.credit,
      r.su ? '   アドレス：' + r.su : '',
      '   使った素材：' + r.items.join('、'),
      '   利用規約の写し：' + (r.tat ? ymd(r.tat) : 'なし'),
    ].filter(Boolean).join('\n'));
    return head.concat(body).join('\n');
  }
  return creditText(rows);
}
