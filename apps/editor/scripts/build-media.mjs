// dist-media/media-web.html の JavaScript と CSS を中に入れて、1 枚の HTML（リポジトリ直下の src/yahibo-media.html）にする。
// このファイルは生成物。画面を変えるときは apps/editor/src/media/（web.ts・media.css）を直す
// 置き場所：Yahibo Studio のサイト（marimonokeshin/YahiboStudio）の /media/（同じサイトの /api/ と、ログインを使う）
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'dist-media');
let html = readFileSync(join(dist, 'media-web.html'), 'utf8');
const read = (p) => readFileSync(join(dist, p.replace(/^\//, '')), 'utf8');
let css = '', js = '';
html = html.replace(/<link rel="stylesheet"[^>]*href="(\/assets\/[^"]+\.css)"[^>]*>\n?/g, (_, p) => { css += read(p); return ''; });
html = html.replace(/<script type="module"[^>]*src="(\/assets\/[^"]+\.js)"[^>]*><\/script>\n?/g, (_, p) => { js += read(p); return ''; });
if (!css || !js) throw new Error('dist-media/media-web.html から CSS か JavaScript を見つけられませんでした');
html = html.replace('</title>\n', '</title>\n<meta name="theme-color" content="#ececee">\n<link rel="icon" type="image/svg+xml" href="data:image/svg+xml,' +
  encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="7" fill="#1d1d1f"/><text x="16" y="22" font-family="sans-serif" font-weight="700" font-size="17" fill="#fff" text-anchor="middle">B</text></svg>') + '">\n');
html = html
  .replace('</head>', '<!-- 生成物：apps/editor の npm run build:web で作る。直接編集しない（元は apps/editor/src/media/web.ts） -->\n<style>\n' + css + '\n</style>\n</head>')
  .replace('</body>', '<script type="module">\n' + js.replaceAll('</script', '<\\/script') + '</script>\n</body>');
writeFileSync(join(root, '..', '..', 'src', 'yahibo-media.html'), html);
console.log(`build-media: src/yahibo-media.html（${Math.round(html.length / 1024)} KB）`);
