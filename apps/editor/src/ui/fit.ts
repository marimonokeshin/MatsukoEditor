// @ts-nocheck
import { clearThumbs, setThumbHook } from './titleStyles';
// 画面本体（ブラウザ版から機械的に分けたもの）。型は少しずつ付けていく（docs/tauri-plan.md の M2）
import { draw } from './render';
import { applyDesign, buildMb } from './menus';
import { PREF } from './prefs';
import { HOST } from './desktop';
import { PHONE, phoneNow, setPhone } from './phone';

/* 画面が小さいときは全体を縮小して表示する（横スクロールを出さない） */
/* UI は等倍（環境設定の「表示サイズ」の倍率）で表示し、ウインドウが大きいときは広くなった分を作業スペースに使う。
   ウインドウが基準の 1180×720 より小さいときだけ、全体を同じ比率で縮小して収める（横スクロールを出さない）。
   基準より広い分は CSS の変数 --xh（高さ）・--xw（幅）に入れ、プレビューなどの高さを伸ばすのに使う。
   メニュー・ダイアログ・通知も一緒に拡大されるよう #app の中に入れる。マウス位置は SCALE で割って画面内の座標にする */
export var SCALE, BASE_W, BASE_H;
export function fit(){
  /* デスクトップ版：WebView の表示倍率で拡大・縮小する（CSS の zoom だと、線が 0.75px などになってぼやける）。
     倍率を変えると innerWidth も変わるので、今の倍率を掛けて元の画面の大きさに戻してから計算する */
  if(HOST&&HOST.zoom){var a0=document.getElementById('app'),Z=NZ||1,w0=innerWidth*Z,h0=innerHeight*Z,s0=Math.min(typeof PREF!=='undefined'?PREF.ui:1,w0/BASE_W,h0/BASE_H);
    s0=Math.round(s0*100)/100;
    ['dd','cx','toast','dlg','drop'].forEach(function(id){var el=document.getElementById(id);if(el&&el.parentNode!==a0)a0.appendChild(el);});
    SCALE=1;a0.classList.add('fit');document.body.classList.add('fit');a0.style.zoom='';a0.style.transform='none';document.documentElement.dataset.scale='native';
    a0.style.width=(w0/s0)+'px';a0.style.height=(h0/s0)+'px';a0.style.setProperty('--xh',Math.max(0,Math.round(h0/s0-BASE_H))+'px');a0.style.setProperty('--xw',Math.max(0,Math.round(w0/s0-BASE_W))+'px');
    if(Math.abs(s0-Z)>0.001){NZ=s0;Promise.resolve(HOST.zoom(s0)).catch(function(){});}if(window.MTB)window.MTB.zoom(s0);
    return;}
  /* スマホ（縦の画面）：縮めずに等倍で出し、パネルを 1 つずつ切り替える（phone.ts） */
  var ph=phoneNow(HOST);if(ph!==PHONE){setPhone(ph);draw();}
  if(ph){var a1=document.getElementById('app');['dd','cx','toast','dlg','drop'].forEach(function(id){var el=document.getElementById(id);if(el&&el.parentNode!==a1)a1.appendChild(el);});
    SCALE=1;a1.classList.add('fit');document.body.classList.add('fit');a1.style.zoom='';a1.style.transform='none';a1.style.width=innerWidth+'px';a1.style.height=innerHeight+'px';
    a1.style.setProperty('--xh','0px');a1.style.setProperty('--xw','0px');document.documentElement.dataset.scale='phone';return;}
  var a=document.getElementById('app'),w=innerWidth,hh=innerHeight,s=Math.min(typeof PREF!=='undefined'?PREF.ui:1,w/BASE_W,hh/BASE_H);
  ['dd','cx','toast','dlg','drop'].forEach(function(id){var el=document.getElementById(id);if(el&&el.parentNode!==a)a.appendChild(el);});
  SCALE=s;a.classList.add('fit');a.style.setProperty('--xh',Math.max(0,Math.round(hh/s-BASE_H))+'px');a.style.setProperty('--xw',Math.max(0,Math.round(w/s-BASE_W))+'px');document.body.classList.add('fit');a.style.width=(w/s)+'px';a.style.height=(hh/s)+'px';
  /* 拡大は CSS の zoom で行う（文字や部品をその大きさで描き直すので、ぼやけない）。
     zoom で位置の値が transform と同じ（画面の座標）になるブラウザでだけ使い、そうでなければ transform に戻す */
  if(ZOOM==null){a.style.transform='none';a.style.width=(w/1.25)+'px';a.style.zoom='1.25';ZOOM=Math.abs(a.getBoundingClientRect().width-w)<2;
    a.style.width=(w/s)+'px';document.documentElement.dataset.scale=ZOOM?'zoom':'transform';}
  if(ZOOM){a.style.transform='none';a.style.zoom=String(s);}else{a.style.zoom='';a.style.transform='scale('+s+')';}}
/* zoom を使えるか（最初の fit で調べる） */
export var ZOOM;
/* デスクトップ版の WebView の表示倍率 */
var NZ=1;

/* 読み込んだときの準備。元のファイルの順番を守るため、main.ts が順に呼ぶ */
export function init(){
SCALE=1;
ZOOM=null;
BASE_W=1180;
BASE_H=720;
addEventListener('resize',fit);
applyDesign();
buildMb();
fit();
draw();
/* 日本語のフォントが読み込まれたら、テロップの見本を描き直す */
try{document.fonts&&document.fonts.ready.then(function(){clearThumbs();draw();});}catch(e){}
setThumbHook(function(){draw();});
}
