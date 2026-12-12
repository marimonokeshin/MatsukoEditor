// @ts-nocheck
import { splittable } from './titleSplit';
import { fxClip } from './pages/fx';
import { wheelPx, wheelZoom } from './wheel';
import { placeTemplate, templateName } from './myTemplates';
import { relabel } from './richText';
import { SYS_PREFIX, canQueryLocalFonts, fontById, presetById, queryLocalFonts, systemFontsState } from './titleStyles';
import { transitionById } from './transitions';
import { focusBinName, moveToBin, renameBin } from './bins';
import { linkClips, linksOfRow, relink, renderImport, scriptSettings, setScriptSetting, syncScriptWatch } from './scriptLink';
import { isCutB, placeTransObj } from './transPreview';
// 画面本体（ブラウザ版から機械的に分けたもの）。型は少しずつ付けていく（docs/tauri-plan.md の M2）
import { D } from './data';
import { C, M, P, T, cEnd } from './project';
import { S } from './state';
import { HIST, changed, mark, saveP } from './store';
import { importFiles } from './importWeb';
import { HOST } from './desktop';
import { redrawProg } from './engine';
import { addTitle, addToTimeline, carve, gapAt, locked, placeMedia, reorderV1, selClips, selIds, zoomTo } from './editOps';
import { CLIP_COLORS, drawTL, saveAview, selTimed, selTitle, setProp, syncTLScroll } from './pages/edit';
import { draw, go } from './render';
import { asrEdit, asrPick, asrRange, asrPickTrack, asrReady, asrSearch, asrSet, asrable } from './asr';
/** 文字起こしの一覧の文字の欄：中身に合わせた高さ */
function fitTa(t){t.style.height='auto';t.style.height=t.scrollHeight+'px';}
import { closeMenu, mbOpen, menuAct, openCx, openMenu, toast } from './menus';
import { KEY_GLOBAL, actionFor, comboOf, runKey } from './keys';
import { PREF, assignKey, renderPrefs, savePref } from './prefs';
import { ACT } from './actions';
import { bodyPos, rowAt, snapBy, snapPts } from './pointer';
import { SCALE } from './fit';
import { colorPreset } from './colorUI';
import { RC } from './recorder';
import { hostById } from './deco';
import { atl, tAt, trackAtY, snapBy as atlSnap } from './audioTl';
import { libImport, libItem } from './library';

/* 画面の中のドラッグ（仮編集の並べ替え・素材をタイムラインへ）はマウス操作だけで行う。
   デスクトップ版（Windows）では OS からのファイルのドロップを受けると HTML のドラッグ＆ドロップが使えなくなるため。
   ファイルの読み込みは、ブラウザ版は HTML のドロップ、デスクトップ版は MatsukoHost.onFileDrag で受ける */
export function dtHas(e,t){return [].indexOf.call(e.dataTransfer.types,t)>=0;}
export function dropInfo(e){var mid=S.dragMedia,m=mid&&M(mid);var p=bodyPos(e),row=rowAt(p.y),t=Math.max(0,p.x/(S.pps||10));return {m:m,row:row,t:t,p:p};}
export function ghostAt(e){var g=document.querySelector('[data-ghost]'),i=dropInfo(e);if(!g)return;if(!i.row){g.hidden=true;S.dropT=null;return;}
  var m=i.m,len=m?(m.k==='画像'?5:(m.outP!=null?m.outP:m.d)-(m.inP||0)):4,t=i.t,sk={};
  var sb=snapBy([t,t+len],snapPts(sk));if(sb)t+=sb.d;S.dropT=t;g.hidden=false;g.style.cssText='left:'+(t*(S.pps||10))+'px;top:'+i.row.y+'px;width:'+Math.max(4,len*(S.pps||10))+'px;height:'+i.row.h+'px';}
/* 素材ブラウザから：読み込んでから、落とした場所に置く */
export function dropLib(e,key){var i=dropInfo(e),t=S.dropT!=null?S.dropT:i.t,row=i.row;if(!row)return;
  libImport(key,function(m){if(!m)return;var go=function(){if(m.loading){setTimeout(go,300);return;}var a=m.k==='画像'?0:(m.inP||0),b=m.k==='画像'?5:(m.outP!=null?m.outP:m.d);if(!(b>a))return;mark();var made=placeMedia(m,row.id,t,a,b,false);if(!made.length){HIST.pop();return;}changed();};go();});}
export function dropMedia(e){var m=M(S.dragMedia),i=dropInfo(e),g=document.querySelector('[data-ghost]');if(g)g.hidden=true;if(!m||!i.row)return;if(m.loading)return toast('読み込みが完了するまでお待ちください');
  var a=m.k==='画像'?0:(m.inP||0),b=m.k==='画像'?5:(m.outP!=null?m.outP:m.d);mark();var made=placeMedia(m,i.row.id,S.dropT!=null?S.dropT:i.t,a,b,e.ctrlKey||e.metaKey);if(!made.length){HIST.pop();return;}changed();}
/* オーディオページ：素材を音声トラックのレーンに置く */
export function atlGhostOff(){[].forEach.call(document.querySelectorAll('.atl-ghost'),function(x){x.remove();});}
export function atlDropInfo(e){var m=M(S.dragMedia),id=trackAtY(e.clientY),tr=id&&T(id);if(!m||!tr)return null;
  var len=(m.outP!=null?m.outP:m.d)-(m.inP||0),t=Math.max(0,tAt(e)),sb=atlSnap([t,t+len],null);t=Math.max(0,t+sb);return {m:m,tr:tr,t:t,len:len};}
export function atlGhost(e){atlGhostOff();var i=atlDropInfo(e);if(!i)return;var ln=document.querySelector('[data-atlln="'+i.tr.id+'"]');if(!ln)return;
  var a=atl(),g=document.createElement('div');g.className='atl-ghost';g.style.cssText='left:'+((i.t-a.t0)*a.pps)+'px;width:'+Math.max(4,i.len*a.pps)+'px';ln.appendChild(g);}
export function atlDrop(e){atlGhostOff();var i=atlDropInfo(e);if(!i)return;if(i.m.loading)return toast('読み込みが完了するまでお待ちください');if(i.tr.lock)return toast('ロックされたトラックです');
  mark();var made=placeMedia(i.m,i.tr.id,i.t,i.m.inP||0,i.m.outP!=null?i.m.outP:i.m.d,e.ctrlKey||e.metaKey);if(!made.length){HIST.pop();return;}changed();}
/* テロップのスタイル：映像のトラックに、4 秒のテロップとして置く */
export function ghostTitle(e){var g=document.querySelector('[data-ghost]'),i=dropInfo(e);if(!g)return;if(!i.row||i.row.kind!=='v'){g.hidden=true;S.dropT=null;return;}
  var t=i.t,sb=snapBy([t,t+4],snapPts({}));if(sb)t=Math.max(0,t+sb.d);S.dropT=t;S.dropRow=i.row.id;g.hidden=false;g.style.cssText='left:'+(t*(S.pps||10))+'px;top:'+i.row.y+'px;width:'+Math.max(4,4*(S.pps||10))+'px;height:'+i.row.h+'px';}
export function dropMyTpl(e,id){var g=document.querySelector('[data-ghost]');if(g)g.hidden=true;var i=dropInfo(e);if(!i.row||i.row.kind!=='v'||S.dropT==null)return;placeTemplate(id,S.dropT,i.row.id);}
export function dropShape(e,k){var g=document.querySelector('[data-ghost]');if(g)g.hidden=true;var i=dropInfo(e);if(!i.row||i.row.kind!=='v'||S.dropT==null)return;
  addTitle('shape',S.dropT,i.row.id);var c=C(S.sel[0]);if(c&&c.st==='shape'){c.spK=k;delete c.label;changed();}}
export function dropTitle(e,id){var g=document.querySelector('[data-ghost]');if(g)g.hidden=true;var pr=presetById(id),i=dropInfo(e);if(!pr||!i.row||i.row.kind!=='v'||S.dropT==null)return;
  addTitle('center',S.dropT,i.row.id);var c=C(S.sel[0]);if(c&&c.type==='title'){c.look=JSON.parse(JSON.stringify(pr.look));c.lookId=pr.id;if(pr.font){c.font=pr.font;delete c.weight;}changed();}}
/* トランジション：近いつなぎ目（同じ映像トラックで、前のクリップとくっついているところ）に付ける */
export function cutNear(e){var i=dropInfo(e),pps=S.pps||10;if(!i.row||i.row.kind!=='v')return null;var best=null,lim=Math.max(0.4,24/pps);
  P.clips.forEach(function(b){if(b.tr!==i.row.id||!isCutB(b))return;var d=Math.abs(b.start-i.t);if(d<=lim&&(!best||d<Math.abs(best.start-i.t)))best=b;});return best?{b:best,row:i.row}:null;}
export function ghostTrans(e){var g=document.querySelector('[data-ghost]'),q=cutNear(e),pps=S.pps||10;if(!g)return;
  /* つなぎ目の近くでなければ、オブジェクトとして置く場所 */
  if(!q){S.dropCut=null;var i=dropInfo(e);if(!i.row||i.row.kind!=='v'){g.hidden=true;S.dropT=null;return;}S.dropT=i.t;S.dropRow=i.row.id;g.hidden=false;g.style.cssText='left:'+(i.t*pps)+'px;top:'+i.row.y+'px;width:'+Math.max(6,pps)+'px;height:'+i.row.h+'px';return;}
  var d=(q.b.xin&&q.b.xin.d)||1;S.dropCut=q.b.id;g.hidden=false;g.style.cssText='left:'+((q.b.start-d/2)*pps)+'px;top:'+q.row.y+'px;width:'+Math.max(6,d*pps)+'px;height:'+q.row.h+'px';}
export function dropTrans(e,id){var g=document.querySelector('[data-ghost]');if(g)g.hidden=true;var b=S.dropCut&&C(S.dropCut),def=transitionById(id);S.dropCut=null;
  if(!b&&def){var i=dropInfo(e);if(i.row&&i.row.kind==='v')placeTransObj(id,i.t,i.row.id);return;}if(!b||!def||locked(b))return;
  mark();b.xin={k:id,d:(b.xin&&b.xin.d)||1};S.sel=[b.id];changed();toast('「'+def.name+'」を適用しました');}
export var PD;
export function pdUnder(e,sel){var f=document.getElementById('dragf');if(f)f.style.display='none';var el=document.elementFromPoint(e.clientX,e.clientY);if(f)f.style.display='';return el&&el.closest&&el.closest(sel);}
export function pdMarks(){[].forEach.call(document.querySelectorAll('.dragl,.dragr'),function(x){x.classList.remove('dragl','dragr');});}
export function pdEnd(e,ok){var d=PD;PD=null;if(!d||!d.on)return;var f=document.getElementById('dragf');if(f)f.remove();document.body.classList.remove('dragging');pdMarks();
  /* ドラッグの後のクリック（選択など）は起こさない */
  var stop=function(x){x.stopPropagation();x.preventDefault();};document.addEventListener('click',stop,true);setTimeout(function(){document.removeEventListener('click',stop,true);},0);
  [].forEach.call(document.querySelectorAll('.bin.dropon'),function(x){x.classList.remove('dropon');});
  if(ok&&d.kind==='tobin'){var bt=pdUnder(e,'[data-binid]');if(bt)moveToBin(d.id,bt.dataset.binid);}
  else if(ok&&d.kind==='cut'){var t=pdUnder(e,'[data-rc]');if(t&&t.dataset.rc!==d.id){var rc=t.getBoundingClientRect();reorderV1(d.id,t.dataset.rc,e.clientX>rc.left+rc.width/2);}}
  else if(ok&&d.kind==='media'&&pdUnder(e,'[data-atltrs]'))atlDrop(e);
  else if(ok&&pdUnder(e,'[data-body]')){if(d.kind==='title')dropTitle(e,d.id);else if(d.kind==='mytpl')dropMyTpl(e,d.id);else if(d.kind==='shape')dropShape(e,d.id);else if(d.kind==='trans')dropTrans(e,d.id);else if(d.kind==='lib')dropLib(e,d.id);else dropMedia(e);}
  var g=document.querySelector('[data-ghost]');if(g)g.hidden=true;S.dropT=null;S.dropCut=null;S.dragMedia=null;atlGhostOff();}

/* 読み込んだときの準備。元のファイルの順番を守るため、main.ts が順に呼ぶ */
export function init(){
/* タイムライン：Ctrl（⌘）＋ホイール・ピンチで拡大・縮小（ポインターの位置を中心に、動かした量に合わせてなめらかに）。
   目盛りの上の縦スクロールは、左右に動かす */
document.addEventListener('wheel',function(e){var b=e.target.closest&&e.target.closest('[data-body],[data-rul]');if(!b)return;var bd=document.querySelector('[data-body]');if(!bd)return;
  if(!(e.ctrlKey||e.metaKey)){if(b.hasAttribute('data-rul')){var d=wheelPx(e,e.deltaX)||wheelPx(e,e.deltaY);if(d){e.preventDefault();bd.scrollLeft+=d;}}return;}
  e.preventDefault();var r=bd.getBoundingClientRect(),k=r.width/Math.max(1,bd.offsetWidth),at=((e.clientX-r.left)/k+bd.scrollLeft)/(S.pps||10);zoomTo((S.pps||10)*wheelZoom(e),at);},{passive:false});
document.addEventListener('scroll',function(e){var t=e.target;if(t&&t.matches&&t.matches('[data-body]')){S.tlx=t.scrollLeft;S.tly=t.scrollTop;syncTLScroll();}},true);
PD=null;
document.addEventListener('pointerdown',function(e){if(e.button!==0||!e.target.closest)return;
  /* テロップのスタイル・トランジションも、タイムラインへドラッグして置ける */
  /* 図形：タイムラインへドラッグして置ける */
  var sp=e.target.closest('[data-a="shapeAdd"]');if(sp){PD={kind:'shape',id:sp.dataset.v,x:e.clientX,y:e.clientY,on:false,label:sp.innerText.trim()};return;}
  /* マイテンプレート（myTemplates.ts） */
  var mt=e.target.closest('[data-a="tMine"]');if(mt){PD={kind:'mytpl',id:mt.dataset.v,x:e.clientX,y:e.clientY,on:false,label:templateName(mt.dataset.v)};return;}
  var tl=e.target.closest('[data-a="tLook"]'),tn=!tl&&e.target.closest('[data-trn]');
  if(tl||tn){var pr=tl&&presetById(tl.dataset.v),df=tn&&transitionById(tn.dataset.trn);if(!pr&&!df)return;PD={kind:tl?'title':'trans',id:tl?pr.id:df.id,x:e.clientX,y:e.clientY,on:false,label:tl?pr.name:df.name};return;}
  /* メディアページ：素材をビンへドラッグして入れる */
  /* 素材ブラウザ（library.ts）：読み込んでから置く */
  var lb=!e.target.closest('button,a')&&e.target.closest('[data-lib]');if(lb){var li=libItem(lb.dataset.lib);if(li)PD={kind:'lib',id:li.key,x:e.clientX,y:e.clientY,on:false,label:li.name};return;}
  var mr=S.page==='media'&&e.target.closest('[data-a="mrow"]');if(mr){var mm0=M(mr.dataset.v);if(mm0)PD={kind:'tobin',id:mm0.id,x:e.clientX,y:e.clientY,on:false,label:mm0.n};return;}
  var r=e.target.closest('[data-rc]'),a=!r&&e.target.closest('[data-am]');if(!r&&!a)return;
  var id=r?r.dataset.rc:a.dataset.am,c=r&&C(id),mm=r?(c&&c.m&&M(c.m)):M(id);PD={kind:r?'cut':'media',id:id,x:e.clientX,y:e.clientY,on:false,label:mm?mm.n:''};});
document.addEventListener('pointermove',function(e){if(!PD)return;
  if(!PD.on){if(Math.abs(e.clientX-PD.x)+Math.abs(e.clientY-PD.y)<5)return;PD.on=true;if(PD.kind==='media')S.dragMedia=PD.id;
    var f=document.createElement('div');f.id='dragf';f.className='dragf';f.textContent=PD.label||'クリップ';document.getElementById('app').appendChild(f);document.body.classList.add('dragging');}
  e.preventDefault();var ar=document.getElementById('app').getBoundingClientRect(),f=document.getElementById('dragf');if(f){f.style.left=((e.clientX-ar.left)/SCALE+12)+'px';f.style.top=((e.clientY-ar.top)/SCALE+12)+'px';}
  if(PD.kind==='tobin'){[].forEach.call(document.querySelectorAll('.bin.dropon'),function(x){x.classList.remove('dropon');});var bt=pdUnder(e,'[data-binid]');if(bt)bt.classList.add('dropon');return;}
  if(PD.kind==='cut'){pdMarks();var t=pdUnder(e,'[data-rc]');if(t&&t.dataset.rc!==PD.id){var rc=t.getBoundingClientRect();t.classList.add(e.clientX>rc.left+rc.width/2?'dragr':'dragl');}return;}
  if(PD.kind==='media'&&pdUnder(e,'[data-atltrs]')){atlGhost(e);return;}atlGhostOff();
  if(pdUnder(e,'[data-body]')){if(PD.kind==='title'||PD.kind==='shape'||PD.kind==='mytpl')ghostTitle(e);else if(PD.kind==='trans')ghostTrans(e);else ghostAt(e);}else{var g=document.querySelector('[data-ghost]');if(g)g.hidden=true;S.dropT=null;S.dropCut=null;}});
document.addEventListener('pointerup',function(e){pdEnd(e,true);});
document.addEventListener('pointercancel',function(e){pdEnd(e,false);});
document.addEventListener('keydown',function(e){if(e.key==='Escape'&&PD&&PD.on){e.stopPropagation();pdEnd(e,false);}},true);
document.addEventListener('dragover',function(e){if(dtHas(e,'Files')){e.preventDefault();if(!HOST)document.getElementById('drop').hidden=false;}});
document.addEventListener('dragleave',function(e){if(!e.relatedTarget)document.getElementById('drop').hidden=true;});
document.addEventListener('drop',function(e){if(!dtHas(e,'Files'))return;e.preventDefault();document.getElementById('drop').hidden=true;if(HOST)return;
  if(e.dataTransfer.files&&e.dataTransfer.files.length){importFiles(e.dataTransfer.files);if(S.page!=='media'&&S.page!=='edit'&&S.page!=='cut'&&S.page!=='audio')go('media');}});
document.addEventListener('click',function(e){
  var m=e.target.closest('[data-menu]');if(m){mbOpen===m.dataset.menu?closeMenu():openMenu(m);return;}
  var it=e.target.closest('.it');if(it){if(!it.disabled)menuAct(it.dataset.m);return;}
  if(!e.target.closest('.dd'))closeMenu();
  if(e.target.closest('[data-body]')&&!e.target.closest('[data-a]'))return;
  var a=e.target.closest('[data-a]'),fe=e.target.closest('input,select,textarea,label');if(fe&&a&&!fe.contains(a)&&fe!==a)return;
  var ib=e.target.closest('button');if(ib&&a&&!ib.hasAttribute('data-a')&&a.contains(ib)){toast('この機能は現在利用できません');return;}
  if(a&&ACT[a.dataset.a]){if(a.tagName==='INPUT'&&a.type==='radio'){ACT[a.dataset.a](a.dataset.v);return;}e.preventDefault();ACT[a.dataset.a](a.dataset.v);return;}
  /* 色見本（色選び）・選ぶ欄は、それぞれの部品が受け持つ */
  var b=e.target.closest('button');if(b&&!b.closest('#mb')&&!b.disabled&&b.closest('#page')&&!b.matches('[data-cpk],.cpk,.spk'))toast('この機能は現在利用できません');
});
/* トラックの高さ：見出しの下の端をドラッグ */
document.addEventListener('pointerdown',function(e){var g=e.target.closest&&e.target.closest('[data-trsz]');if(!g)return;var t=T(g.dataset.trsz);if(!t)return;e.preventDefault();e.stopPropagation();
  var y0=e.clientY,h0=t.h||44,z=g.getBoundingClientRect().height/6||1;
  var mv=function(ev){t.h=Math.max(24,Math.min(240,Math.round(h0+(ev.clientY-y0)/z)));drawTL();};
  var up=function(){removeEventListener('pointermove',mv);removeEventListener('pointerup',up);saveP();};
  addEventListener('pointermove',mv);addEventListener('pointerup',up);},true);
/* ビンの名前：同じビンを続けて 2 回押したら名前を変える（1 回目で描き直すため、dblclick は届かない） */
var BINCLK={id:null,t:0};
document.addEventListener('click',function(e){var bn=e.target.closest&&e.target.closest('[data-binid]'),id=bn&&bn.dataset.binid;if(!id){BINCLK.id=null;return;}
  var now=Date.now();if(BINCLK.id===id&&now-BINCLK.t<450){BINCLK.id=null;e.stopPropagation();e.preventDefault();S.binEdit=id;draw();focusBinName();return;}BINCLK={id:id,t:now};},true);
document.addEventListener('dblclick',function(e){var r=e.target.closest('[data-a="mrow"]');if(r){var m=M(r.dataset.v);if(m)addToTimeline(m);}});
document.addEventListener('mouseover',function(e){var m=e.target.closest&&e.target.closest('[data-menu]');if(m&&mbOpen!==null&&mbOpen!==m.dataset.menu)openMenu(m);});
document.addEventListener('contextmenu',function(e){
  var bn=e.target.closest('[data-binid]');if(bn&&bn.dataset.binid){e.preventDefault();closeMenu();openCx(e.clientX,e.clientY,[['名前を変更','binRen@'+bn.dataset.binid],['削除','binDel@'+bn.dataset.binid]]);return;}
    var th=e.target.closest('[data-trh]');if(th){e.preventDefault();closeMenu();S.cxTrack=th.dataset.trh;openCx(e.clientX,e.clientY,[['映像トラックを追加','addV'],['音声トラックを追加','addA'],'-',[th.dataset.trh+' を削除','delTrk']]);return;}
  var bd=e.target.closest('[data-body]');if(!bd)return;e.preventDefault();closeMenu();var p=bodyPos(e),t=p.x/(S.pps||10),row=rowAt(p.y),ce=e.target.closest('[data-c]'),c=ce&&C(ce.dataset.c);
  if(c&&!locked(c)){if(S.sel.indexOf(c.id)<0){S.sel=selIds(c.id,e.altKey);draw();}var many=S.sel.length>1;
    openCx(e.clientX,e.clientY,[['再生ヘッドで分割','split','S'],'-',['切り取り','cut2','Ctrl+X'],['コピー','copy','Ctrl+C'],['複製','dup','Ctrl+D'],'-',['削除','delSel','Delete'],['削除して詰める','rdel','Shift+Delete'],'-'].concat(c.type==='title'&&c.st!=='credit'?[['テンプレートを作成','tplNew@'+c.id]].concat(splittable(c)?[['文字ごとに分割','tSplit@'+c.id]]:[]).concat(['-']):[]).concat(asrReady()&&asrable(c)?[['文字起こし…','asrOpen@'+c.id],'-']:[]).concat([[selClips().some(function(x){return x.link;})?'リンク解除':(many?'リンク':'リンク（2つ以上選んでください）'),'lnk','Ctrl+L','',!many&&!selClips().some(function(x){return x.link;})],'-']).concat(CLIP_COLORS.map(function(x,i){return ['<span class="clrb" style="background:'+x[1]+';width:12px;height:12px;display:inline-block;vertical-align:-1px;margin-right:6px;border-radius:0"></span>'+x[0],'clipClr@'+i];})).concat([['元の色','clipClr@-1']]));return;}
  var g=row&&gapAt(row.id,t);S.cxGap=g?{tr:row.id,a:g[0],b:g[1]}:null;S.cxAt=t;S.cxRow=row&&(row.kind==='v'||row.kind==='a')?row.id:null;
  openCx(e.clientX,e.clientY,[['すき間を詰める','gapClose','','',!g||locked({tr:row.id})],['ここに貼り付け','pasteHere','','',!S.clipboard],'-',['映像トラックを追加','addV'],['音声トラックを追加','addA']]);});
document.addEventListener('input',function(e){var k=e.target.dataset&&e.target.dataset.in;if(!k)return;
  if(k==='mq'){S.mq=e.target.value;draw();}else if(k==='eq'){S.eq=e.target.value;draw();}else if(k==='libq'){S.libq=e.target.value;draw();}
  else if(k==='memo'){var m=M(S.src);if(m){m.memo=e.target.value;saveP();}}else if(k==='xfile'){S.x.file=e.target.value;S.x.fileAuto=false;}
  else if(k==='zoom'){var v=+e.target.value;zoomTo(2*Math.pow(200,v/100));}
  else if(k==='cp'){setProp(e.target.dataset.cid,e.target.dataset.k,parseFloat(e.target.value));}
  else if(k==='fxq'){S.fxq=e.target.value;draw();var q=document.querySelector('[data-in="fxq"]');if(q){q.focus();q.setSelectionRange(q.value.length,q.value.length);}}
  else if(k==='asrQ'){asrSearch(e.target.value);}
  else if(k==='asrText'){if(!e.target._m){mark();e.target._m=1;}asrEdit(e.target.dataset.cid,e.target.value);fitTa(e.target);}
  else if(k==='ttext'){var ti=selTitle();if(ti){relabel(ti,e.target.value);saveP();redrawProg();}}
  /* 色を選んでいる途中も、プレビューに反映する（元に戻すの記録は最初の 1 回だけ。決めたときに画面全体を描き直す） */
  else if(k==='fxColor'){var hc=hostById(e.target.dataset.cid);if(hc){if(!e.target._marked){mark();e.target._marked=1;}hc[e.target.dataset.k]=e.target.value;redrawProg();saveP();}}});
document.addEventListener('focusin',function(e){var k=e.target.dataset&&e.target.dataset.in;if(k==='asrText'){e.target._m=0;asrPick(e.target.dataset.cid,true);}if(k==='ttext'||k==='cp'&&Date.now()-(S.rgMark||0)>500)mark();});
document.addEventListener('change',function(e){var k=e.target.dataset&&e.target.dataset.in;if(!k)return;
  if(k==='mtype'){S.mtype=e.target.value;draw();}else if(k==='msort'){S.msort=e.target.value;draw();}else if(k==='countin')S.countin=e.target.checked;
  else if(k==='tfont'){var tf=selTitle();if(tf){mark();tf.font=e.target.value;if(fontById(tf.font).weight)delete tf.weight;changed();}}
  else if(k==='scrRelink'){if(e.target.value){var lsr=linksOfRow(e.target.dataset.row);lsr.forEach(function(l){relink(l.id,e.target.value);});}}
  else if(k==='clipLink'){if(e.target.value)linkClips(e.target.value,[e.target.dataset.cid]);}
  else if(k==='mbin'){moveToBin(e.target.dataset.mid,e.target.value);}
  else if(k==='mcode'){var mc=M(e.target.dataset.mid);if(mc){mark();var v=e.target.value.trim();if(v){mc.c=v;mc.cSet=1;}else{delete mc.cSet;}saveP();draw();}}
  else if(k==='ebin'){S.ebin=e.target.value;saveAview();draw();}
  else if(k==='binname'){renameBin(e.target.dataset.bid,e.target.value);}
  else if(k==='tanimK'||k==='tanimD'){var ta=selTitle();if(ta){mark();var key=e.target.dataset.key,o=ta[key]||{};if(k==='tanimK'){o.k=e.target.value;if(!o.d)o.d=0.6;}else o.d=Math.max(0.1,Math.min(5,parseFloat(e.target.value)||0.6));if(o.k)ta[key]=o;else delete ta[key];changed();}}
  else if(k==='fxColor'||k==='fxSel'||k==='fxChk'){var cc=hostById(e.target.dataset.cid);if(cc){if(!e.target._marked)mark();e.target._marked=0;var key=e.target.dataset.k;cc[key]=k==='fxChk'?(e.target.checked?1:0):e.target.value;if(key==='mkS'&&!cc.mkS)delete cc.mkS;if(key==='bm'&&cc.bm==='normal')delete cc.bm;changed();}}
  else if(k==='tlook'){var lv=e.target.value;if(lv==='custom')return;if(lv)ACT.tLook(lv);else ACT.tLookOff();}
  else if(k==='trTarget'){S.trTarget=e.target.value;}
  else if(k==='kfProp'){S.kfProp=e.target.value;draw();}
  /* キーフレームの繰り返し（秒）：最初のキーフレームから、この周期で同じ動きを繰り返す。空・0 で繰り返さない */
  else if(k==='kfRep'){var rc=fxClip();if(rc){mark();var rv=parseFloat(e.target.value);if(rv>0)rc.kfRep=Math.round(rv*1000)/1000;else delete rc.kfRep;changed();}}
  else if(k==='recDev'){RC.dev=e.target.value;}
  else if(k==='ccPreset'){if(e.target.value)colorPreset(e.target.dataset.cid,e.target.value);}
  else if(k==='trPose'){S.trPose=e.target.checked;}
  else if(k==='stampM'){S.stampM=e.target.value;}
  else if(k==='trMethod'){S.trMethod=e.target.value;var tcl=fxClip();if(tcl&&tcl.trM){tcl.trM=S.trMethod;changed();}else draw();}
  else if(k==='asrTr'){asrPickTrack(e.target.value);}
  else if(k==='asrText'){if(e.target._m)changed();}
  else if(k==='asrRng'){asrRange(e.target.dataset.k,e.target.value);}
  else if(k==='asrModel'||k==='asrLang'||k==='asrStyle'){asrSet(k,e.target.value);}
  else if(k==='asrTitle'||k==='asrScript'||k==='asrGpu'){asrSet(k,e.target.checked);}
  else if(k==='trDetModel'){S.trDetModel=e.target.value;}
  else if(k==='trFx'){S.trFx=e.target.value;}
  else if(k==='trOut'){S.trOut=e.target.checked;}
  else if(k==='trFollowPose'){S.trFollowPose=e.target.checked;}
  else if(k==='trk'){var to=S.sel.map(C).filter(function(x){return x&&x.type==='trans';})[0];if(to){mark();to.tk=e.target.value;changed();return;}var tc=selClipXin();if(tc){mark();tc.xin.k=e.target.value;changed();}}
  else if(k==='tfontname'){var tn=selTitle(),fn=e.target.value.replace(/["\\]/g,'').trim();if(tn&&fn){mark();tn.font=SYS_PREFIX+fn;changed();}}
  else if(k==='tst'||k==='tsz'||k==='tstart'||k==='tdur'){var ti=k==='tstart'||k==='tdur'?selTimed():selTitle();if(ti){mark();if(k==='tst')ti.st=e.target.value;else if(k==='tsz')ti.sz=e.target.value;else if(k==='tstart')ti.start=Math.max(0,+e.target.value||0);else ti.out=ti.in+Math.max(ti.type==='trans'?0.1:0.5,+e.target.value||0.5);var sk={};sk[ti.id]=1;carve(ti.tr,ti.start,cEnd(ti),sk);changed();}}
  else if(k==='ttext'||k==='cp'){drawTL();}
  else if(k==='pSnap'){PREF.snap=e.target.checked;S.snap=PREF.snap;savePref();}else if(k==='pFollow'){PREF.follow=e.target.checked;savePref();}else if(k==='pAutoUpd'){PREF.autoUpdate=e.target.checked;savePref();}
  else if(k==='silthr'||k==='silmin'){S.sil[k==='silthr'?'thr':'min']=e.target.value;draw();}
  else if(k==='rights'){var m=M(S.media);if(m){mark();m.r=e.target.value;saveP();draw();}}
  else if(k.charAt(0)==='x'&&k!=='xfile'){S.x[k.slice(1)]=e.target.value;draw();}});
document.getElementById('fileIn').addEventListener('change',function(e){importFiles(e.target.files);});
document.addEventListener('keydown',function(e){
  if(S.capture){e.preventDefault();e.stopPropagation();if(e.key==='Escape'){S.capture=null;renderPrefs();return;}var k=comboOf(e);if(!k)return;assignKey(S.capture,k);S.capture=null;renderPrefs();return;}
  if(e.key==='Escape'){closeMenu();if(!document.getElementById('dlg').hidden)ACT.dlgNo();else if((S.page==='edit'||S.page==='fx')&&S.sel.length){S.sel=[];draw();}return;}
  var dd=e.target.closest&&e.target.closest('.dd');
  if(dd&&(e.key==='ArrowDown'||e.key==='ArrowUp')){e.preventDefault();var L=[].filter.call(dd.querySelectorAll('.it'),function(x){return !x.disabled;}),i=L.indexOf(e.target);(L[(i+(e.key==='ArrowDown'?1:-1)+L.length)%L.length]).focus();return;}
  if(e.altKey&&/^[1-7]$/.test(e.key)){e.preventDefault();go(D.pages[+e.key-1][0]);return;}
  var c=comboOf(e),a=c&&actionFor(c);
  /* 保存・読み込み・書き出し・環境設定は、入力欄の中でも効く */
  if(a&&KEY_GLOBAL[a]){runKey(a,e);return;}
  var tag=e.target.tagName,ty=e.target.type;if(tag==='TEXTAREA'||tag==='SELECT'||tag==='INPUT'&&ty!=='range'&&ty!=='checkbox'&&ty!=='radio')return;
  if(tag==='INPUT'&&/^Arrow/.test(e.key)&&ty==='range')return;
  if(!document.getElementById('dlg').hidden)return;
  if(a&&!(a==='play'&&e.target.getAttribute('role')==='button')){runKey(a,e);return;}
  if((e.key==='Enter'||e.key===' ')&&e.target.getAttribute('role')==='button'){e.preventDefault();e.target.click();}
});
}

/* ブラウザ版：フォントの一覧を開こうとしたときに、PC のフォントを自動で読みに行く。
   ブラウザは、使う人の操作（クリック・キー）の中でしか一覧を読ませてくれないため、ここで呼ぶ。
   初めてのときはブラウザが許可を求め、許可すると一覧に PC のフォントが加わる（次からは起動時に読む） */
function wantSysFonts(e){var t=e.target;if(t&&t.closest){var pk=t.closest('.spk');if(pk&&pk._sel)t=pk._sel;}if(HOST||!t||!t.dataset||t.dataset.in!=='tfont')return;
  if(!canQueryLocalFonts()||systemFontsState()!=='none')return;
  queryLocalFonts().then(function(){draw();});}
document.addEventListener('pointerdown',wantSysFonts,true);
document.addEventListener('keydown',wantSysFonts,true);

/* インスペクタのトランジションの種類：選んでいる映像のクリップ（つなぎ目の後ろ） */
function selClipXin(){var c=S.sel.map(C).filter(function(x){return x&&x.xin&&T(x.tr)&&T(x.tr).kind==='v';})[0];return c||null;}

/* ビンの名前の入力：Enter で決める、Esc でやめる、ほかを押したら決める */
addEventListener('keydown',function(e){var t=e.target;if(!t||!t.dataset||t.dataset.in!=='binname')return;
  if(e.key==='Enter'){e.preventDefault();e.stopPropagation();t.blur();}else if(e.key==='Escape'){e.preventDefault();e.stopPropagation();S.binEdit=null;draw();}},true);
document.addEventListener('focusout',function(e){var t=e.target;if(t&&t.dataset&&t.dataset.in==='binname'&&S.binEdit)renameBin(t.dataset.bid,t.value);});

/* 台本の取り込み画面のチェック・付け替えの選択、プロジェクト設定の台本連携 */
document.addEventListener('change',function(e){var t=e.target,d=t&&t.dataset;if(!d)return;
  if(d.impc!==undefined&&S.imp){S.imp.accept[d.impc]=t.checked;return;}
  if(d.impr!==undefined&&S.imp){S.imp.relink[d.impr]=t.value==='1';return;}
  if(d.impf!==undefined&&S.imp){S.imp.force=t.checked;renderImport();return;}
  if(d.pss==='watch'){setScriptSetting('watch',t.checked?null:false);syncScriptWatch(true);return;}
  if(d.pss==='confirmAll'){setScriptSetting('confirmAll',t.value==='all'?true:null);return;}});
