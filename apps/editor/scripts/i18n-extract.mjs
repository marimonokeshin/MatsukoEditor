// 訳す文字の一覧を作る：src/ui・src/core の日本語の文字を集めて、src/locales/<言語>.json に足す（今ある訳は残す）。
//   node scripts/i18n-extract.mjs        … en.json に足す
//   node scripts/i18n-extract.mjs fr     … fr.json に足す（なければ作る）
//   node scripts/i18n-extract.mjs --check … 足すだけで書かずに、数を出す
// 文字の中の HTML のタグは切り分け、title・aria-label・placeholder の値は別の項目にする。
// 足し算で作る文字（'「' + 名前 + '」を作りました' など）は切れ端になるので、辞書に {0} を使った項目を手で足す（docs/i18n.md）。
import { readFileSync, writeFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const check = args.includes('--check');
const lang = args.find((a) => !a.startsWith('--')) || 'en';
const JA = /[\u3040-\u30ff\u3400-\u9fff]/;

function files(d) {
  return readdirSync(d).flatMap((f) => {
    const p = join(d, f);
    return statSync(p).isDirectory() ? files(p) : /\.ts$/.test(f) && !/\.test\.ts$/.test(f) ? [p] : [];
  });
}
const found = new Set();
const add = (s) => {
  s = s.replace(/\\n/g, '\n').replace(/\\(['"\\])/g, '$1').replace(/&amp;/g, '&').trim();
  if (s && JA.test(s)) found.add(s);
};
for (const f of [...files(join(root, 'src/ui')), ...files(join(root, 'src/core')), join(root, 'index.html')].filter(existsSync)) {
  let s = readFileSync(f, 'utf8');
  s = s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/<!--[\s\S]*?-->/g, '').replace(/(^|[^:'"\\])\/\/[^\n]*/g, '$1');
  const lits = f.endsWith('.html') ? [s] : [...s.matchAll(/'((?:[^'\\\n]|\\.)*)'|"((?:[^"\\\n]|\\.)*)"|`((?:[^`\\]|\\.)*)`/g)].map((m) => m[1] ?? m[2] ?? m[3]);
  for (let l of lits) {
    if (!JA.test(l)) continue;
    l = l.replace(/\b(?:title|aria-label|placeholder|label)=(?:\\?")([^"\\]*)(?:\\?")/g, (_, v) => (add(v), ''));
    l.split(/<[^>]*>|<[^>]*$|^[^<]*>/).forEach(add);
  }
}
const out = join(root, 'src/locales', lang + '.json');
const old = existsSync(out) ? JSON.parse(readFileSync(out, 'utf8')) : {};
const dict = {};
const keys = [...new Set([...Object.keys(old), ...found])].sort((a, b) => a.localeCompare(b, 'ja'));
let added = 0;
for (const k of keys) {
  if (!(k in old)) added++;
  dict[k] = old[k] ?? '';
}
const done = keys.filter((k) => dict[k]).length;
const unused = Object.keys(old).filter((k) => !found.has(k) && !/\{\d+\}/.test(k));
console.log(`${lang}.json：${keys.length} 項目（訳あり ${done}、新しく足す ${added}、画面のコードに見つからない ${unused.length}）`);
if (!check) writeFileSync(out, JSON.stringify(dict, null, 1) + '\n');
