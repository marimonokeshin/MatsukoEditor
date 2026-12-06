/**
 * 多言語対応（i18n）：日本語の文字をキーにした辞書で、ほかの言語の文字にする。
 *
 * - 辞書は { "日本語": "訳" }。訳が空の項目は、まだ訳していないものとして日本語のまま出す
 * - 文字の中に変わる部分があるときは、キーに {0}・{1} … を書く（例：「{0} フレーム」→「{0} frames」）。
 *   訳のほうでは、{0} などの順を入れ替えてよい
 * - 前後の空白は残し、中身だけを訳す
 */
export type Dict = Record<string, string>;

export interface Translator {
  /** 訳す。辞書になければ、そのまま返す */
  (s: string): string;
  /** 訳がある項目の数 */
  size: number;
}

const HOLE = /\{(\d+)\}/g;

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** 辞書から、訳す関数を作る */
export function makeTranslator(dict: Dict): Translator {
  const exact = new Map<string, string>();
  const pats: { re: RegExp; to: string }[] = [];
  for (const [k, v] of Object.entries(dict)) {
    if (!v) continue;
    if (/\{\d+\}/.test(k)) {
      // {n} は、何かの文字（空でない）に当てはまる
      const src = k
        .split(HOLE)
        .map((p, i) => (i % 2 ? `(?<h${p}>.+?)` : escapeRe(p)))
        .join('');
      pats.push({ re: new RegExp('^' + src + '$', 's'), to: v });
    } else exact.set(k, v);
  }
  // 決まった文字が長いものを先に試す（短い型が先に当てはまらないように）
  pats.sort((a, b) => b.re.source.length - a.re.source.length);
  const t = ((s: string): string => {
    const m0 = /^(\s*)([\s\S]*?)(\s*)$/.exec(s);
    if (!m0 || !m0[2]) return s;
    const [, pre, body, post] = m0;
    const hit = exact.get(body);
    if (hit != null) return pre + hit + post;
    for (const p of pats) {
      const m = p.re.exec(body);
      if (m) return pre + p.to.replace(HOLE, (_, n) => t(m.groups?.['h' + n] ?? '')) + post;
    }
    return s;
  }) as Translator;
  t.size = exact.size + pats.length;
  return t;
}

/** 日本語の文字（ひらがな・カタカナ・漢字）を含むか */
export function hasJa(s: string): boolean {
  return /[぀-ヿ㐀-鿿！-｠]/.test(s);
}

/** 訳の進み具合：訳がある項目の数と、全部の数 */
export function coverage(dict: Dict): { done: number; total: number } {
  const ks = Object.keys(dict);
  return { done: ks.filter((k) => !!dict[k]).length, total: ks.length };
}
