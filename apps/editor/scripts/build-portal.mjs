// dist-portal/portal-web.html の JavaScript と CSS を中に入れて、1 枚の HTML（リポジトリ直下の src/yahibo-portal.html）にする。
// このファイルは生成物。画面を変えるときは apps/editor/src/portal/（web.ts・web.css・view.ts・portal.css）を直す
// 置き場所：Yahibo Studio のサイト（marimonokeshin/Yahibostudio）の /app/（同じサイトの /api/ と、ログインを使う）
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'dist-portal');
let html = readFileSync(join(dist, 'portal-web.html'), 'utf8');
const read = (p) => readFileSync(join(dist, p.replace(/^\//, '')), 'utf8');
let css = '', js = '';
html = html.replace(/<link rel="stylesheet"[^>]*href="(\/assets\/[^"]+\.css)"[^>]*>\n?/g, (_, p) => { css += read(p); return ''; });
html = html.replace(/<script type="module"[^>]*src="(\/assets\/[^"]+\.js)"[^>]*><\/script>\n?/g, (_, p) => { js += read(p); return ''; });
if (!css || !js) throw new Error('dist-portal/portal-web.html から CSS か JavaScript を見つけられませんでした');
html = html
  .replace('</head>', '<!-- 生成物：apps/editor の npm run build:web で作る。直接編集しない（元は apps/editor/src/portal/web.ts） -->\n<style>\n' + css + '\n</style>\n</head>')
  .replace('</body>', '<script type="module">\n' + js.replaceAll('</script', '<\\/script') + '</script>\n</body>');
writeFileSync(join(root, '..', '..', 'src', 'yahibo-portal.html'), html);
console.log(`build-portal: src/yahibo-portal.html（${Math.round(html.length / 1024)} KB）`);
