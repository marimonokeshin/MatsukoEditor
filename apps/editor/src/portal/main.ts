// Yahibo Portal（docs/suite-plan.md）。段階 S1：アプリを開くホームと版の表示
import '@fontsource-variable/noto-sans-jp';
import './portal.css';
import { invoke } from '@tauri-apps/api/core';

const APPS = [
  { id: 'editor', name: 'Matsuko Editor', sub: '動画編集', mark: 'M', cls: 'me' },
  { id: 'scenario', name: 'Scenario Writer', sub: '企画書・構成・絵コンテ・台本', mark: 'S', cls: 'sw' },
];

function h(s: string): string {
  return s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string);
}

function render(ver: string): void {
  const app = document.getElementById('app') as HTMLElement;
  app.innerHTML =
    '<nav class="nav"><div class="hd"><span class="lg po">P</span>Yahibo Portal</div>' +
    '<button class="ni on" aria-current="page">ホーム</button>' +
    '<span class="sp"></span><div class="ver">版 ' + h(ver) + '</div></nav>' +
    '<main class="cont"><h1>ホーム</h1><div class="cards">' +
    APPS.map((a) =>
      '<div class="card"><span class="big ' + a.cls + '">' + a.mark + '</span><div class="tx"><b>' + h(a.name) + '</b><div class="mu">' + h(a.sub) + '</div></div>' +
      '<button class="b pri" data-open="' + a.id + '" aria-label="' + h(a.name) + ' を開く">開く</button></div>').join('') +
    '</div></main>';
}

document.addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest('[data-open]') as HTMLElement | null;
  if (!b) return;
  invoke('app_open', { name: b.dataset.open }).catch((x) => alert(String(x)));
});

invoke<string>('app_version').then(render, () => render('—'));
