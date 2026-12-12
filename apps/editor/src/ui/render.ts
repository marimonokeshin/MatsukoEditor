// @ts-nocheck
import { PHONE, phoneHead, phoneLayout } from './phone';
import { applyProjectSettings } from './projectSettings';
import { syncNativeMenu } from './menus';
// 画面本体（ブラウザ版から機械的に分けたもの）。型は少しずつ付けていく（docs/tauri-plan.md の M2）
import { D } from './data';
import { M, P } from './project';
import { S, persist } from './state';
import { A, h } from './util';
import { HOST, projName } from './desktop';
import { E, redrawProg } from './engine';
import { srcEl, stopAll } from './source';
import { X } from './exporter';
import { R } from './pages/media';
import { tlAfter } from './pages/edit';
import { closeMenu } from './menus';
import { cloudBadge } from './onedrive';

/* ================================================================
   全体の描画
   ================================================================ */
/* Web 版の Yahibo Studio Portal（ホームのアイコンの行き先。docs/web-suite-plan.md）。Yahibo Studio のサイトの /editor/ では、同じサイトの /app/ */
export var PORTAL_URL=/\/editor\/(index\.html)?$/.test(location.pathname)?new URL('../app/',location.href).href:'https://yahibostudio.pages.dev/app/';
export var lastPage;
export function head(){var m=D.meta[S.page],top=document.getElementById('top');
  /* デスクトップ版は、この帯がタイトルバーを兼ねる（titlebar.js：ウインドウの移動・最小化・最大化・閉じる） */
  /* ブラウザ版：アプリ名とメニューバーを 1 本の帯にまとめる（メニューバー #mb をこの帯の中へ移す。描き直す前にいったん外す） */
  var mb=document.getElementById('mb');if(mb&&mb.parentNode===top)top.removeChild(mb);
  /* スマホ：上の帯を作り直す（phone.ts）。メニューバーは ☰ の中に出すので、帯の中に入れて隠す */
  if(PHONE){top.innerHTML=phoneHead({portal:PORTAL_URL,name:projName()||(P.sample?D.title:'新規プロジェクト'),saved:S.savedAt?'自動保存済み '+S.savedAt:'このブラウザに自動保存',title:(D.pages.filter(function(p){return p[0]===S.page;})[0]||[0,''])[1],bare:m.bare});if(mb)top.appendChild(mb);return;}
  top.innerHTML=(HOST?'<button class="pthome"'+A('openPortal')+' title="Yahibo Studio Portal" aria-label="Yahibo Studio Portal">':'<a class="pthome" href="'+PORTAL_URL+'" title="Yahibo Studio Portal" aria-label="Yahibo Studio Portal">')+'<svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M3 9l7-6 7 6v8H12v-5H8v5H3z"/></svg>'+(HOST?'</button>':'</a>')+'<span class="logo">Matsuko Editor</span><span class="grow"></span>'+(m.bare?'':'<button class="pjn"'+A('projRename')+'>'+h(projName()||(P.sample?D.title:'新規プロジェクト'))+'</button>')+'<span class="grow"></span>'+
    (m.bare?'':(P.sample?'<span class="mu">'+m.role+'</span>':'')+cloudBadge()+(S.pkgRo?'<span class="t-wn" title="'+h((S.pkgRo.user||'')+(S.pkgRo.host?'（'+S.pkgRo.host+'）':'')+' が編集中')+'">読み取り専用</span>':'')+'<span class="t-ok" data-saved>'+(S.savedAt?'● 自動保存済み '+S.savedAt:HOST?'':'● このブラウザに自動保存')+'</span>'+
    (m.people&&P.sample?'<span class="av" aria-label="作業中のメンバー">'+D.people.map(function(p){return '<span style="background:'+p[1]+';color:'+p[2]+'">'+p[0]+'</span>';}).join('')+'</span>':''));
  if(mb)top.insertBefore(mb,top.querySelector('.logo').nextSibling);
  if(HOST&&window.MTB){top.hidden=false;window.MTB.init(top);}}
export function nav(){document.getElementById('pages').innerHTML=D.pages.map(function(p){return '<button'+A('go',p[0])+(S.page===p[0]?' aria-current="page"':'')+'>'+p[1]+'</button>';}).join('');}
export function draw(){applyProjectSettings();if(S.page!=='fx'&&E)E.noFx=null;var pg=document.getElementById('page'),f=document.activeElement,fk=f&&f.dataset&&f.dataset.in,pos=f&&f.selectionStart;
  var sc=[].map.call(pg.querySelectorAll('.scroll'),function(e){return e.scrollTop;});
  pg.innerHTML=R[S.page]();phoneLayout();head();nav();
  if(lastPage!==S.page)lastPage=S.page;
  else [].forEach.call(pg.querySelectorAll('.scroll'),function(e,i){if(sc[i])e.scrollTop=sc[i];});
  if(fk){var n=pg.querySelector('[data-in="'+fk+'"]');if(n){n.focus();try{n.setSelectionRange(pos,pos);}catch(e){}}}
  var box=pg.querySelector('[data-srcbox]');if(box){var m=M(S.src);var el=m&&srcEl(m);if(el)box.appendChild(el);}
  if(S.page==='edit'||(S.page==='fx'||S.page==='audio')&&document.querySelector('[data-tlwrap]'))tlAfter();
  if(X&&X.run&&X.cv)[].forEach.call(pg.querySelectorAll('canvas[data-prog]'),function(c){c.getContext('2d').drawImage(X.cv,0,0,c.width,c.height);});else redrawProg();
  document.title='Matsuko Editor — '+D.pages.filter(function(p){return p[0]===S.page;})[0][1];syncNativeMenu();}
export function go(p){if(!R[p])return;stopAll();closeMenu();S.page=p;persist();draw();}

/* 読み込んだときの準備。元のファイルの順番を守るため、main.ts が順に呼ぶ */
export function init(){
lastPage=null;
}
