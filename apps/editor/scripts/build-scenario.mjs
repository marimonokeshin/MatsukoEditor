// Scenario Writer のデスクトップ版の画面を dist/ に作る（docs/suite-plan.md の段階 S1）
// - 元：リポジトリ直下の src/yahibo-scenario-writer.html
// - 外から読み込むもの（cdnjs の JSZip・pdf.js、Google Fonts）を、同梱したファイルに置き換える（アプリの CSP で外に出られないため）
// - テストモードの前に src/scenario/desktop.js を読み込み、この PC の中だけで動くようにする
import { readFileSync, writeFileSync, mkdirSync, copyFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const out = join(root, process.argv[2] || 'dist');
let s = readFileSync(join(root, '../../src/yahibo-scenario-writer.html'), 'utf8');

const swap = (from, to) => {
  if (!s.includes(from)) throw new Error('見つかりません：' + from);
  s = s.split(from).join(to);
};
swap('https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js', 'sw/jszip.min.js');
swap('https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js', 'sw/pdf.min.js');
swap('https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js', 'sw/pdf.worker.min.js');
s = s.replace(/<link rel="stylesheet" href="https:\/\/fonts\.googleapis\.com[^>]*>\n?/, '');
if (/https:\/\/(cdnjs|fonts\.g)/.test(s)) throw new Error('外の読み込みが残っています');
swap('<script>\n(function(){if(window.claude)return;', '<script src="sw/desktop.js"></script>\n<script>\n(function(){if(window.claude)return;');

mkdirSync(join(out, 'sw'), { recursive: true });
writeFileSync(join(out, 'scenario.html'), s);
copyFileSync(join(root, 'node_modules/jszip/dist/jszip.min.js'), join(out, 'sw/jszip.min.js'));
for (const f of ['pdf.min.js', 'pdf.worker.min.js']) copyFileSync(join(root, 'node_modules/pdfjs-dist/build', f), join(out, 'sw', f));
copyFileSync(join(root, 'src/scenario/desktop.js'), join(out, 'sw/desktop.js'));
console.log('build-scenario: ' + join(out, 'scenario.html'));
