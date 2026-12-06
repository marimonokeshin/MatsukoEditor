// 直した日本語を、画面のソースそのものに書き戻す。
//   node scripts/i18n-apply-ja.mjs <直した ja.json> [--dry]
// ja.json は { "今の文字": "直した文字" }（i18n-extract.mjs と同じ切り分け）。値がキーと同じ・空の項目は何もしない。
// src/ui・src/core の .ts と index.html の文字列（'…'・"…"・`…`）の中で、タグ・title などの値で切り分けた 1 つの切れ端が
// キーとちょうど同じところだけを書きかえる（コメントや、ほかの文字の一部は変えない）。
// 辞書（src/locales/*.json）のキーも新しい文字にする。
import { readFileSync, writeFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const [src, ...rest] = process.argv.slice(2);
const dry = rest.includes('--dry');
if (!src) { console.error('使い方：node scripts/i18n-apply-ja.mjs <直した ja.json> [--dry]'); process.exit(1); }
const fix = Object.fromEntries(Object.entries(JSON.parse(readFileSync(src, 'utf8'))).filter(([k, v]) => v && v !== k));
const hits = Object.fromEntries(Object.keys(fix).map((k) => [k, 0]));

function files(d) {
  return readdirSync(d).flatMap((f) => {
    const p = join(d, f);
    return statSync(p).isDirectory() ? files(p) : /\.ts$/.test(f) && !/\.test\.ts$/.test(f) ? [p] : [];
  });
}
const unesc = (s) => s.replace(/\\n/g, '\n').replace(/\\(['"\\`])/g, '$1').replace(/&amp;/g, '&');
const esc = (s, q) => s.replace(/\\/g, '\\\\').replace(/\n/g, '\\n').split(q).join('\\' + q);
/** 文字列の中身 body（引用符 q）の、切れ端ごとに書きかえる */
function fixPart(part, q) {
  const mm = /^(\s*)([\s\S]*?)(\s*)$/.exec(part);
  const key = unesc(mm[2]);
  if (!(key in fix)) return part;
  hits[key]++;
  return mm[1] + esc(fix[key], q) + mm[3];
}
function fixBody(body, q) {
  // 1. title などの値（i18n-extract.mjs と同じく、先に取り出す）
  body = body.replace(/(\b(?:title|aria-label|placeholder|label)=\\?")([^"\\]*)(\\?")/g, (m, a1, v, a3) => a1 + fixPart(v, q) + a3);
  // 2. タグ（文字列の端で切れたタグも）の外の文字
  return body.replace(/(<[^>]*>|<[^>]*$|^[^<]*>)|([^<]+)/g, (m, tag, text) => (tag ? m : fixPart(text, q)));
}
const list = [...files(join(root, 'src/ui')), ...files(join(root, 'src/core')), join(root, 'index.html')].filter(existsSync);
let changed = 0;
for (const f of list) {
  const s0 = readFileSync(f, 'utf8');
  let s;
  if (f.endsWith('.html')) s = s0.replace(/>([^<]+)</g, (m, t) => '>' + fixBody(t, '"') + '<').replace(/\b(title|aria-label|placeholder)="([^"]*)"/g, (m, a, v) => a + '="' + (fix[v] ?? v) + '"');
  else {
    // コメントは飛ばし、文字列だけを書きかえる
    s = s0.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*|'((?:[^'\\\n]|\\.)*)'|"((?:[^"\\\n]|\\.)*)"|`((?:[^`\\]|\\.)*)`/g, (m, a, b, c) => {
      if (a != null) return "'" + fixBody(a, "'") + "'";
      if (b != null) return '"' + fixBody(b, '"') + '"';
      if (c != null) return '`' + fixBody(c, '`') + '`';
      return m;
    });
  }
  if (s !== s0) { changed++; if (!dry) writeFileSync(f, s); console.log('書きかえ：' + relative(root, f)); }
}
// 辞書のキーも新しい文字に
for (const f of readdirSync(join(root, 'src/locales'))) {
  const p = join(root, 'src/locales', f), d = JSON.parse(readFileSync(p, 'utf8')), o = {};
  for (const [k, v] of Object.entries(d)) { const nk = fix[k] ?? k; o[nk] = o[nk] || v; }
  if (!dry) writeFileSync(p, JSON.stringify(o, null, 1) + '\n');
}
const miss = Object.keys(hits).filter((k) => !hits[k]);
console.log(`直す項目 ${Object.keys(fix).length}、書きかえたファイル ${changed}` + (dry ? '（--dry：書いていない）' : ''));
if (miss.length) console.log('見つからなかった項目：\n' + miss.map((k) => '  ' + k).join('\n'));
