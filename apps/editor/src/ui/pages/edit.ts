// @ts-nocheck
import { armTrack } from '../recorder';
import { refreshKfSplit } from './fx';
import { myGallery } from '../myTemplates';
import { SYS_PREFIX, TITLE_FONTS, TITLE_PRESETS, canQueryLocalFonts, fontById, isSystemFont, presetById, presetThumb, systemFonts, systemFontsState } from '../titleStyles';
import { HOST } from '../desktop';
import { PHONE } from '../phone';
import { canvasAttrs, pqLabel } from '../projectSettings';
import { pvh, pw, splitter, vsplitter } from '../panels';
import { SCALE } from '../fit';
import * as KS from '../../core/silence';
// 画面本体（ブラウザ版から機械的に分けたもの）。型は少しずつ付けていく（docs/tauri-plan.md の M2）
import { D } from '../data';
import { C, M, P, T, cEnd, cLen, fades, gainFrac, hasFx, progDur } from '../project';
import { S } from '../state';
import { A, TRI, btn, diamond, filmStyle, fsec, h, ibtn, ic, kv, mmss, ph, playBtn, sel, tabs, tc, waveOf } from '../util';
import { mark, saveP } from '../store';
import { clipLin, xfMap } from '../clipEdit';
import { envDb } from '../../core/clipAudio';
import { E, TST, audible, redrawProg, sync, trPairs } from '../engine';
import { TRANSITIONS, transitionById } from '../transitions';
import { BLEND_MODES } from '../../core/blend';
import { transGallery } from '../transPreview';
import { binOptions, inBin } from '../bins';
import { excerpt, linksOfClip, nums, rowById, stateOf } from '../scriptLink';
import { fitZoom, primary, zoomVal } from '../editOps';
import { num } from '../exporter';
import { COLOR_PRESETS, colorOf } from '../../core/color';
import { cubeState } from '../colorGL';
import { fillAdj } from '../colorUI';
import { ANIM_DEF, TITLE_IN, TITLE_OUT } from '../titleAnim';
import { dv, hostById } from '../deco';
import { libPanel } from '../library';
import { SHAPES, isShape, shapeGallery, sv } from '../shapes';
import { KF_PROPS, hasKf, kfIndex, setValue, srcTime, valueAt } from '../../core/keyframes';
import { FX_KF, kfTarget } from '../fxkf';
import { R } from './media';
import { asrPanel, asrTracks } from '../asr';
import { hasSpeed, mediaAt } from '../../core/speed';
import { setSpeed, speedable } from '../speedOps';
import { draw } from '../render';
import { keyOf } from '../keys';
import { multiTitles } from '../fanout';

/* ---- 編集：タイムライン ---- */
export var ROWS;
export var EYE, LOCK;
export function tbtn(act,id,on,label,inner,cls){return '<button class="tb2'+(cls?' '+cls:'')+'" aria-pressed="'+!!on+'" aria-label="'+id+' '+label+'" title="'+label+'"'+A(act,id)+'>'+inner+'</button>';}
export function tickStep(pps){var st=[1/30,2/30,5/30,10/30,.5,1,2,5,10,15,30,60,120,300,600];for(var i=0;i<st.length;i++)if(st[i]*pps>=96)return st[i];return 600;}
/* クリップの色（8 色）。c.clr に番号。なければ種類ごとの色 */
export var CLIP_COLORS=[['赤','#f28b82'],['オレンジ','#fbbc6a'],['黄','#f2dc6b'],['緑','#8fd694'],['水色','#8fd3ee'],['青','#8fb4f5'],['紫','#c3a6f0'],['ピンク','#f4a7cf']];
export function clipColor(c){var x=c&&c.clr!=null&&CLIP_COLORS[c.clr];return x?x[1]:null;}
export function colorChips(c){return '<div class="row" style="gap:5px;flex-wrap:nowrap;padding:4px 0">'+'<button class="b s" style="width:22px;height:22px;border-radius:0;padding:0'+(c.clr==null?';box-shadow:0 0 0 2px var(--ac)':'')+'" aria-label="元の色" title="元の色"'+A('clipClr',-1)+'>—</button>'+
  CLIP_COLORS.map(function(x,i){return '<button class="clrb" style="background:'+x[1]+(c.clr===i?';box-shadow:0 0 0 2px var(--ac)':'')+'" aria-label="'+x[0]+'" title="'+x[0]+'"'+A('clipClr',i)+'></button>';}).join('')+'</div>';}
export function clipHtml(c,r,pps){var m=c.m?M(c.m):null,on=S.sel.indexOf(c.id)>=0,tr=T(c.tr),x=c.start*pps,w=Math.max(2,cLen(c)*pps),
    st='left:'+x.toFixed(1)+'px;width:'+w.toFixed(1)+'px;top:'+r.y+'px;height:'+r.h+'px;',cls=(on?' on':'')+(tr.lock?' lkd':''),
    fx=(c.type==='title'||r.kind==='v'&&c.type==='media'&&(hasFx(c)||m&&m.sample))?'<span class="fxb" style="width:16px;height:12px;line-height:12px">fx</span>':'',
    nm=h(isShape(c)?(SHAPES.filter(function(x){return x[0]===(c.spK||'rect');})[0]||[0,'図形'])[1]:c.type==='title'?(String(c.label||'').split('\n')[0]||'テキストを入力'):c.type==='adj'?c.label:m?m.n:'（素材なし）'),
    cc=clipColor(c),cst=cc?'background:'+cc+';border-color:'+cc+';':'',
    tip=' title="'+nm+'　'+tc(c.start)+'〜'+tc(cEnd(c))+(c.link?'（リンク）':'')+'"',tm=linkBadge(c)+'<span class="trim l"></span><span class="trim r"></span>';
  if(r.kind==='v'){
    if(c.type==='title')return '<div class="ci title'+(isShape(c)?' shape':'')+cls+'" data-c="'+c.id+'"'+tip+' style="'+st+cst+'line-height:'+(r.h-2)+'px">'+fx+nm+tm+'</div>';
    if(c.type==='trans'){var tdef=transitionById(c.tk);return '<div class="ci trans'+cls+'" data-c="'+c.id+'" title="'+h(tdef?tdef.name:'トランジション')+'　'+tc(c.start)+'〜'+tc(cEnd(c))+'" style="'+st+cst+'line-height:'+(r.h-2)+'px">'+h(tdef?tdef.name:'トランジション')+tm+'</div>';}
    if(c.type==='adj')return '<div class="ci adj'+cls+'" data-c="'+c.id+'"'+tip+' style="'+st+cst+'line-height:'+(r.h-2)+'px">'+nm+tm+'</div>';
    return '<div class="ci video'+cls+'" data-c="'+c.id+'"'+tip+' style="'+st+(cc?'border-color:'+cc+';':'')+'"><div class="chd"'+(cc?' style="background:'+cc+';color:#1a1a1a"':'')+'>'+fx+nm+spdTag(c)+(c.link?'<span class="lnk" aria-hidden="true">⛓</span>':'')+'</div>'+(r.h>=40?'<div class="fm" style="'+filmStyle(m)+'"></div>':'')+tm+'</div>';}
  var k=m&&m.k==='音声'?'bgm':m&&m.k==='テイク'?'na':'wave',fill={wave:'#cfe9ff',bgm:'#c4f5e4',na:'#e4dafc'}[k];
  return '<div class="ci '+k+' snd'+cls+'" data-c="'+c.id+'"'+tip+' style="'+st+cst+'">'+(m&&m.k!=='画像'?waveOf(m,mediaAt(c,c.in),mediaAt(c,c.out),Math.max(4,Math.round(w)),fill,waveOpt(c)):'')+'<span class="cl">'+nm+spdTag(c)+(c.vol?'　'+(c.vol>0?'+':'')+(+c.vol).toFixed(1)+' dB':'')+'</span>'+gainHtml(c,w,r.h-2,pps,tr.lock)+tm+'</div>';}
/* 波形に、音の編集（音量・エンベロープ・フェード・無音化・クロスフェード・チャンネル・逆再生）を映す */
export function waveOpt(c){var L=cLen(c),x=xfMap()[c.id];return {gf:function(u){return clipLin(c,u*L);},gk:JSON.stringify([c.vol,c.fin,c.fout,c.fic,c.foc,c.env,c.sil,x,L]),ch:c.ch,rev:c.rev};}
/* エンベロープ（黄色の線）と無音化の範囲（斜線） */
function envSvg(c,w,hh,pps){var o='';
  (c.sil||[]).forEach(function(r){var a=(Math.min(r[0],r[1])-c.in)*pps,b=(Math.max(r[0],r[1])-c.in)*pps;a=Math.max(0,a);b=Math.min(w,b);if(b>a)o+='<rect class="silr" x="'+a.toFixed(1)+'" y="0" width="'+(b-a).toFixed(1)+'" height="'+hh+'"/>';});
  if(c.env&&c.env.length){var pts=[],n=Math.max(2,Math.min(400,Math.round(w/3)));for(var i=0;i<=n;i++){var px=w*i/n,db=(c.vol||0)+envDb(c.env,c.in+px/pps);pts.push(px.toFixed(1)+','+(gainFrac(db)*hh).toFixed(1));}
    o+='<polyline points="'+pts.join(' ')+'" fill="none" stroke="#ffd60a" stroke-width="1.2"/>';
    c.env.forEach(function(k){var px=(k.t-c.in)*pps;if(px>=-1&&px<=w+1)o+='<circle cx="'+px.toFixed(1)+'" cy="'+(gainFrac((c.vol||0)+k.v)*hh).toFixed(1)+'" r="2.2" fill="#ffd60a"/>';});}
  return o?'<svg class="gl" width="'+w.toFixed(1)+'" height="'+hh+'" aria-hidden="true">'+o+'</svg>':'';}
/* ゲインライン（白い線：上下にドラッグで音量）と、フェードのハンドル（上の角の四角：左右にドラッグ） */
export function gainHtml(c,w,hh,pps,lk){if(w<10||hh<12)return '';var f=fades(c),xi=f[0]*pps,xo=w-f[1]*pps,gy=Math.round(gainFrac(c.vol)*hh*10)/10,o='';
  var line=(xi>0?'0,'+hh+' ':'')+xi.toFixed(1)+','+gy+' '+xo.toFixed(1)+','+gy+(xo<w?' '+w.toFixed(1)+','+hh:'');
  if(xi>0)o+='<polygon points="0,0 '+xi.toFixed(1)+',0 '+xi.toFixed(1)+','+gy+' 0,'+hh+'"/>';
  if(xo<w)o+='<polygon points="'+xo.toFixed(1)+',0 '+w.toFixed(1)+',0 '+w.toFixed(1)+','+hh+' '+xo.toFixed(1)+','+gy+'"/>';
  var s='<svg class="gl" width="'+w.toFixed(1)+'" height="'+hh+'" aria-hidden="true"><g fill="rgba(0,0,0,.32)">'+o+'</g><polyline points="'+line+'" fill="none" stroke="#fff" stroke-width="1.2"'+(c.env&&c.env.length?' stroke-opacity=".35"':'')+'/></svg>'+envSvg(c,w,hh,pps);
  if(lk)return s;
  return s+'<span class="gln" data-gain data-cid="'+c.id+'" style="left:'+xi.toFixed(1)+'px;width:'+Math.max(4,xo-xi).toFixed(1)+'px;top:'+(gy-4)+'px"></span>'+
    '<span class="fhd" data-fade="in" data-cid="'+c.id+'" style="left:'+Math.max(0,Math.min(w-10,xi-5)).toFixed(1)+'px"></span><span class="fhd" data-fade="out" data-cid="'+c.id+'" style="left:'+Math.max(0,Math.min(w-10,xo-5)).toFixed(1)+'px"></span>';}
export function tlInner(){var pps=S.pps||10,dur=progDur(),b=document.querySelector('[data-body]'),bw=b?b.clientWidth:900,W=Math.ceil(Math.max(dur*pps+400,bw+200)),y=0,hd='',ln='',cl='';ROWS=[];
  P.tracks.forEach(function(tr){ROWS.push({id:tr.id,kind:tr.kind,y:y,h:tr.h});var off=tr.kind==='v'?tr.hide:!audible(tr);
    hd+='<div class="trsz" data-trsz="'+tr.id+'" style="top:'+(y+tr.h-3)+'px" title="ドラッグで高さを変える"></div><div class="hrow'+(tr.lock?' lk':'')+(off?' off':'')+(S.tgtTrack===tr.id?' tgt':'')+'" data-trh="'+tr.id+'" style="top:'+y+'px;height:'+tr.h+'px"><b>'+tr.id+'</b><span class="mu nm">'+h(tr.name||'')+'</span>'+
      (tr.kind==='a'&&S.page==='audio'?tbtn('tarm',tr.id,armTrack()===tr.id,'録音するトラック','R','r'):'')+(tr.kind==='v'?tbtn('thide',tr.id,tr.hide,tr.hide?'表示する':'隠す',EYE,'eye'):tbtn('tmute',tr.id,tr.mute,'ミュート','M','m')+tbtn('tsolo',tr.id,tr.solo,'ソロ','S','s'))+tbtn('tlock',tr.id,tr.lock,tr.lock?'ロックを解除':'ロック',LOCK,'l')+'</div>';
    ln+='<div class="lane'+(tr.lock?' lk':'')+(off?' off':'')+'" data-lane="'+tr.id+'" style="top:'+y+'px;height:'+tr.h+'px;width:'+W+'px"></div>';y+=tr.h+4;});
  var H=y;P.clips.forEach(function(c){var r=ROWS.filter(function(x){return x.id===c.tr;})[0];if(r)cl+=clipHtml(c,r,pps);});
  /* トランジション：つなぎ目をまたぐ帯 */
  trPairs().forEach(function(q){var r=ROWS.filter(function(x){return x.id===q.tr;})[0],d=transitionById(q.k);if(!r||!d)return;var on=S.sel.indexOf(q.b.id)>=0;
    var lk=T(q.tr)&&T(q.tr).lock;
    cl+='<div class="trx'+(on?' on':'')+(lk?' lkd':'')+'" data-trx="'+q.b.id+'" style="left:'+(q.w0*pps).toFixed(1)+'px;width:'+Math.max(6,q.d*pps).toFixed(1)+'px;top:'+(r.y+1)+'px;height:'+(r.h-2)+'px" title="'+h(d.name)+'　'+q.d.toFixed(2)+' 秒">'+(lk?'':'<span class="tre l" data-tre="l"></span><span class="tre r" data-tre="r"></span>')+'</div>';});
  /* 音声のクロスフェード：つなぎ目をまたぐ X の帯 */
  var xm=xfMap();P.clips.forEach(function(c){var x=xm[c.id];if(!x||!(x.xh>0))return;var r=ROWS.filter(function(z){return z.id===c.tr;})[0];if(!r)return;var wx=2*x.xh*pps;
    cl+='<div class="axf" style="left:'+((c.start-x.xh)*pps).toFixed(1)+'px;width:'+wx.toFixed(1)+'px;top:'+(r.y+1)+'px;height:'+(r.h-2)+'px" title="クロスフェード　'+(2*x.xh).toFixed(2)+' 秒"><svg width="100%" height="100%" viewBox="0 0 10 10" preserveAspectRatio="none" aria-hidden="true"><path d="M0 0L10 10M0 10L10 0" stroke="#fff" stroke-opacity=".7" stroke-width="1" vector-effect="non-scaling-stroke" fill="none"/></svg></div>';});
  var step=tickStep(pps),lab='';for(var t=0;t*pps<W;t+=step)lab+='<div class="rl" style="left:'+(t*pps).toFixed(1)+'px">'+tc(t)+'</div>';
  var rng=P.pin!=null||P.pout!=null?'<div class="rng" style="left:'+((P.pin||0)*pps)+'px;width:'+(((P.pout!=null?P.pout:dur)-(P.pin||0))*pps)+'px" title="書き出し範囲"></div>':'',ph0=S.t.edit*pps;
  return '<div class="corner" data-time="edit">'+tc(S.t.edit)+'</div>'+
    '<div class="rul" data-rul><div class="rin" style="width:'+W+'px;background-image:repeating-linear-gradient(90deg,var(--bd2) 0 1px,transparent 1px '+(step*pps/5).toFixed(2)+'px)">'+lab+'<div class="rd" style="width:'+(dur*pps)+'px;right:auto"></div>'+rng+'<div class="phk" data-head="edit" style="left:'+ph0+'px;top:16px"></div></div></div>'+
    '<div class="heads" data-heads><div class="hin" style="height:'+H+'px">'+hd+'</div></div>'+
    '<div class="body" data-body><div class="tlc" style="width:'+W+'px;height:'+Math.max(H,10)+'px">'+ln+cl+
      '<div class="phl" data-head="edit" style="left:'+ph0+'px"></div><div class="snapl" data-snapl hidden></div><div class="marq" data-marq hidden></div><div class="ghost" data-ghost hidden></div></div></div>';}
export function syncTLScroll(){var b=document.querySelector('[data-body]');if(!b)return;refreshKfSplit();var r=document.querySelector('[data-rul] .rin'),hd=document.querySelector('[data-heads] .hin');if(r)r.style.transform='translateX('+(-b.scrollLeft)+'px)';if(hd)hd.style.transform='translateY('+(-b.scrollTop)+'px)';}
export function tlAfter(){var b=document.querySelector('[data-body]');if(!b)return;if(S.pps==null){fitZoom();drawTL();return;}b.scrollLeft=S.tlx||0;b.scrollTop=S.tly||0;syncTLScroll();}
export function drawTL(){var w=document.querySelector('[data-tlwrap]');if(!w)return;w.innerHTML=tlInner();tlAfter();var z=document.querySelector('[data-in="zoom"]');if(z)z.value=zoomVal();}
/* インスペクタ */
/* インスペクタの数値の行（エフェクト欄と同じ形）：◇ キーフレーム／スライダー／◀▶／数値（左右ドラッグで増減、クリックで入力） */
export var PROPS;
/* テロップの文字サイズ（1080p の画面での px）。まだ決めていなければ、前の「小・中・大」から */
export var TITLE_PX={'小':45,'中':59,'大':81};
/* テロップのスタイルのふち（look.strokes：[色, 太さ（文字の大きさに対する割合）]）。ふちは外側ほど太く重ねて描くので、
   見える太さは、内側のふちは太さの半分、外側のふちは内側との差の半分。インスペクタでは見える太さ（1080p の px）で変える */
function rings(c){var L=(c.look&&c.look.strokes||[]).map(function(s,i){return {s:s,i:i};});L.sort(function(a,b){return a.s[1]-b.s[1];});return L;}
function titlePx(c){return c.fsz||TITLE_PX[c.sz||'中']||59;}
function ringVal(c,n){var L=rings(c),r=L[n];if(!r)return 0;var prev=n>0?L[n-1].s[1]:0;return +((r.s[1]-prev)/2*titlePx(c)).toFixed(1);}
function setRing(c,n,v){var L=rings(c);if(!L[n])return;var vis=L.map(function(r,i){return (r.s[1]-(i>0?L[i-1].s[1]:0))/2;});vis[n]=Math.max(0,v)/titlePx(c);var acc=0;L.forEach(function(r,i){acc+=vis[i]*2;c.look.strokes[r.i]=[r.s[0],+acc.toFixed(4)];});}
export function ringRows(c){var L=rings(c);if(!L.length)return '';if(L.length===1)return numRow('ふちの太さ',c,'bw1');return numRow('内側のふちの太さ',c,'bw1')+numRow('外側のふちの太さ',c,'bw2');}
export function propVal(c,key){if(key==='bw1'||key==='bw2')return ringVal(c,key==='bw1'?0:1);if(String(c.id).indexOf('::')>0){var tq=kfTarget(c,key);if(tq.clip&&tq.clip.kf&&tq.clip.kf[tq.k])return +valueAt(tq.clip,tq.k,S.t.edit).toFixed(3);}if(c.kf&&(KF_PROPS.indexOf(key)>=0||c.kf[key]))return +valueAt(c,key,S.t.edit).toFixed(3);if(key.slice(0,2)==='cc'&&key!=='ccLutAmt'&&c.type==='adj'){var cp=colorOf(c);return cp&&cp[key]!=null?cp[key]:0;}if(key==='xd')return c.xin&&c.xin.d||1;if(key==='fsz'&&c.fsz==null)return TITLE_PX[c.sz||'中']||59;if(key==='spSz')return Math.max(sv(c,'spW'),sv(c,'spH'));return c[key]==null?PROPS[key].def:c[key];}
export function propPct(key,v){var p=PROPS[key];return Math.max(0,Math.min(100,(v-p.min)/(p.max-p.min)*100));}
export function propTxt(key,v){return (+v).toFixed(PROPS[key].dec);}
export function numRow(label,c,key){var p=PROPS[key],v=propVal(c,key),id=c.id;
  /* ◇：モーション（位置・拡大率・回転・不透明度）は、再生ヘッドの位置にキーフレームを置く・消す。キーフレームがあれば色を付ける */
  /* ◇：動きのほか、エフェクトや文字サイズの値にも付けられる（fxkf.ts。重ねた 2 つ目からのエフェクトの値は除く） */
  /* 重ねた 2 つ目からのエフェクトは、クリップに「重ねた鍵/値の鍵」で持つ（kfTarget） */
  var tg=kfTarget(c,key),tc0=tg.clip,kp=!!tc0&&((KF_PROPS.indexOf(key)>=0&&(c.type==='media'||c.type==='title'&&c.st!=='credit'||c.type==='adj'&&(key==='x'||key==='y')))||(!!FX_KF[key]&&(tc0.type==='media'||tc0.type==='title'&&tc0.st!=='credit'))),at=kp&&kfIndex(tc0,tg.k,srcTime(tc0,S.t.edit))>=0,any=kp&&hasKf(tc0,tg.k);
  return '<div class="pr">'+(kp?'<button class="kf'+(any?' has':'')+'" aria-label="'+label+'のキーフレームを追加／削除" title="キーフレームを追加／削除" aria-pressed="'+at+'"'+A('kfTog',(tc0?tc0.id:id)+'|'+tg.k)+'>'+(at||!any?diamond(at):'<svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><polygon points="6,1 11,6 6,11 1,6" fill="none" stroke="var(--ac)" stroke-width="1.6"/></svg>')+'</button>':'<span class="kf" aria-hidden="true"></span>')+'<span class="t2">'+label+'</span>'+
    '<input type="range" class="rg" min="'+p.min+'" max="'+p.max+'" step="'+p.step+'" value="'+v+'" style="--p:'+propPct(key,v)+'%" data-in="cp" data-k="'+key+'" data-cid="'+id+'" aria-label="'+label+'">'+
    '<span class="stp"><button aria-label="'+label+'を減らす"'+A('cstep',id+'|'+key+'|-1')+'>'+TRI.l+'</button><button aria-label="'+label+'を増やす"'+A('cstep',id+'|'+key+'|1')+'>'+TRI.r+'</button></span>'+
    '<span class="v hot" tabindex="0" role="spinbutton" aria-label="'+label+'" aria-valuenow="'+v+'" aria-valuemin="'+p.min+'" aria-valuemax="'+p.max+'" data-hot data-k="'+key+'" data-cid="'+id+'" title="左右にドラッグで増減、クリックで入力">'+propTxt(key,v)+'<small>'+p.unit+'</small></span></div>';}
/** 合成モード（core/blend.ts） */
export function blendRow(c){return '<div class="fg"><span>合成モード</span><select class="inp" data-in="fxSel" data-cid="'+c.id+'" data-k="bm" aria-label="合成モード">'+BLEND_MODES.map(function(x){return '<option value="'+x[0]+'"'+((c.bm||'normal')===x[0]?' selected':'')+'>'+x[1]+'</option>';}).join('')+'</select></div>';}
export function motionForm(c){var vm=c.type==='media'&&M(c.m);return numRow('位置 X',c,'x')+numRow('位置 Y',c,'y')+numRow('拡大率',c,'scale')+numRow('回転',c,'rot')+numRow('不透明度',c,'op')+(vm&&vm.k==='映像'?numRow('再生速度',c,'spd'):'')+blendRow(c)+
  '<div class="row" style="justify-content:flex-end;padding-top:8px">'+btn('元に戻す','mreset',c.id,'s')+'</div>';}
/* 値を変えて、同じ値を表示している部品（スライダー・数値）をそろえる */
export function setProp(cid,key,v){var c=hostById(cid),p=PROPS[key];if(!c||!p||isNaN(v))return;if(key==='fin'||key==='fout')v=Math.min(v,Math.max(0,cLen(c)-(key==='fin'?fades(c)[1]:fades(c)[0])));v=Math.round(Math.max(p.min,Math.min(p.max,v))/p.step)*p.step;v=+v.toFixed(3);if(key.slice(0,2)==='cc')fillAdj(c);if(key==='xd'){if(c.xin)c.xin.d=v;drawTL();redrawProg();saveP();return;}
  if(key==='bw1'||key==='bw2'){if(!c.look)return;setRing(c,key==='bw1'?0:1,v);
    [].forEach.call(document.querySelectorAll('[data-k="'+key+'"][data-cid="'+cid+'"]'),function(x){if(x.tagName==='INPUT'&&x.type==='range'){x.value=v;x.style.setProperty('--p',propPct(key,v)+'%');}else if(x.hasAttribute('data-hot')){x.firstChild.nodeValue=propTxt(key,v);x.setAttribute('aria-valuenow',v);}});
    redrawProg();saveP();return;}
  /* サイズ：幅と高さを、縦横の比を保ったまま一緒に変える（長いほうの辺の長さ） */
  if(key==='spSz'){var w0=sv(c,'spW'),h0=sv(c,'spH'),r=v/Math.max(w0,h0);c.spW=Math.max(4,Math.round(w0*r));c.spH=Math.max(4,Math.round(h0*r));
    ['spSz','spW','spH'].forEach(function(k2){var v2=propVal(c,k2);[].forEach.call(document.querySelectorAll('[data-k="'+k2+'"][data-cid="'+cid+'"]'),function(x){if(x.tagName==='INPUT'&&x.type==='range'){x.value=v2;x.style.setProperty('--p',propPct(k2,v2)+'%');}else if(x.hasAttribute('data-hot')){x.firstChild.nodeValue=propTxt(k2,v2);x.setAttribute('aria-valuenow',v2);}});});
    redrawProg();saveP();return;}
  /* 再生速度：長さも変わるので、タイムラインも描き直す */
  if(key==='spd'){setSpeed(c,v);[].forEach.call(document.querySelectorAll('[data-k="spd"][data-cid="'+cid+'"]'),function(x){if(x.tagName==='INPUT'&&x.type==='range'){x.value=v;x.style.setProperty('--p',propPct(key,v)+'%');}else if(x.hasAttribute('data-hot')){x.firstChild.nodeValue=propTxt(key,v);x.setAttribute('aria-valuenow',v);}});clipInfo(c);drawTL();sync(S.t.edit,E.playing);redrawProg();saveP();return;}
  /* モーションにキーフレームがあれば、再生ヘッドの位置のキーフレームの値にする */
  var tgs=String(cid).indexOf('::')>0?kfTarget({id:cid},key):null;
  if(tgs&&tgs.clip&&tgs.clip.kf&&tgs.clip.kf[tgs.k])setValue(tgs.clip,tgs.k,S.t.edit,v);else if(KF_PROPS.indexOf(key)>=0||(c.kf&&c.kf[key]))setValue(c,key,S.t.edit,v);else c[key]=v;
  [].forEach.call(document.querySelectorAll('[data-k="'+key+'"][data-cid="'+cid+'"]'),function(x){if(x.tagName==='INPUT'&&x.type==='range'){x.value=v;x.style.setProperty('--p',propPct(key,v)+'%');}else if(x.hasAttribute('data-hot')){x.firstChild.nodeValue=propTxt(key,v);x.setAttribute('aria-valuenow',v);}});
  redrawProg();saveP();if(key==='vol'||key==='fin'||key==='fout'){sync(S.t.edit,E.playing);drawTL();}}
/* インスペクタのクリップの欄（イン・アウト・長さ）を、描き直さずに今の値にする */
function clipInfo(c){var set=function(k,v){[].forEach.call(document.querySelectorAll('.cinf-'+k),function(e){e.textContent=v;});};set('in',tc(mediaAt(c,c.in)));set('out',tc(mediaAt(c,c.out)));set('len',mmss(cLen(c)));}
/* 数値をクリックしたときの入力欄 */
export function hotEdit(el){var cid=el.dataset.cid,key=el.dataset.k,c=hostById(cid);if(!c)return;var inp=document.createElement('input');inp.className='inp hotin';inp.type='number';inp.step=PROPS[key].step;inp.value=propVal(c,key);inp.setAttribute('aria-label',el.getAttribute('aria-label'));
  el.replaceWith(inp);inp.focus();inp.select();var done=false;
  function fin(ok){if(done)return;done=true;if(ok&&inp.value!==''&&+inp.value!==propVal(c,key)){mark();setProp(cid,key,parseFloat(inp.value));}draw();}
  inp.addEventListener('keydown',function(e){if(e.key==='Enter'){e.preventDefault();fin(true);}else if(e.key==='Escape'){e.preventDefault();e.stopPropagation();fin(false);}});
  inp.addEventListener('blur',function(){fin(true);});}
export function titleForm(c,multi){return '<div style="display:flex;flex-direction:column;gap:6px;padding:4px 0">'+
  (multi?'':'<label for="ttext" class="t2">文字</label><textarea class="inp" id="ttext" data-in="ttext" rows="3" placeholder="テキストを入力" style="width:100%;height:78px;padding:6px 8px;resize:none;overflow-y:auto">'+h(c.label)+'</textarea>')+
  fontRow(c)+
  /* 文字の色：スタイルの塗りが 1 色のとき（テキスト＋など）。押すと色選び（colorPicker.ts）が開く */
  (c.look&&typeof c.look.fill==='string'?'<div class="fg"><span>文字の色</span><button class="cpk" data-cpk data-cid="'+c.id+'" data-k="look.fill" data-v="'+h(c.look.fill)+'" aria-label="文字の色" title="文字の色" style="background:'+h(c.look.fill)+'"></button></div>':'')+
  (fontById(c.font).weight?'':'<div class="fg"><span>太さ</span><span class="seg">'+[[400,'細め'],[700,'標準'],[900,'極太']].map(function(x){return btn(x[1],'tSet','weight|'+x[0],'s'+((c.weight||700)===x[0]?' on':''));}).join('')+'</span></div>')+
  '<div class="fg"><span>揃え</span><span class="seg">'+[['left','左'],['center','中央'],['right','右']].map(function(x){var cur=c.align||(c.st==='credit'||c.st==='sub'||c.st==='center'?'center':'left');return btn(x[1],'tSet','align|'+x[0],'s'+(cur===x[0]?' on':''));}).join('')+'</span></div>'+
  '<div class="fg"><span>書体</span><span class="seg">'+btn('<b>B</b>','tSet','bold|1','s'+(+c.bold?' on':''),'太字')+btn('<i style="font-family:serif">I</i>','tSet','italic|1','s'+(+c.italic?' on':''),'斜体')+'</span></div>'+
  numRow('行間',c,'lh')+numRow('文字の間隔',c,'ls')+
  /* スタイル：プレビューで文字の一部を選んでいれば、その部分だけに付ける（canvasEdit.ts） */
  '<div class="fg"><span>スタイル</span><select class="inp" data-in="tlook" aria-label="スタイル" style="height:28px;min-width:0;width:100%"><option value="">なし</option>'+(c.look&&!presetById(c.lookId)?'<option value="custom" selected>カスタム</option>':'')+TITLE_PRESETS.map(function(p){return '<option value="'+p.id+'"'+(c.look&&c.lookId===p.id?' selected':'')+'>'+h(p.name)+'</option>';}).join('')+'</select></div>'+
  ringRows(c)+
  (multi?'':'<div class="fg"><span>開始（秒）</span><input class="inp" type="number" step="0.1" min="0" data-in="tstart" value="'+c.start.toFixed(1)+'" aria-label="開始（秒）"></div>')+
  '<div class="fg"><span>長さ（秒）</span><input class="inp" type="number" step="0.1" min="0.5" data-in="tdur" value="'+cLen(c).toFixed(1)+'" aria-label="長さ（秒）"></div>'+
  '<div class="row" style="gap:8px;flex-wrap:wrap">'+(multi?'':btn('再生ヘッドへ移動','tToHead','','s'))+btn('削除','delSel','','s')+'</div></div>';}
/* テロップの背景：文字の後ろに四角を敷く（色・不透明度・余白・角の丸み） */
export function titleBgForm(c){var on=!!+c.bgOn,col=c.bgC||'#000000';
  return '<div class="fg"><span>背景</span><input type="checkbox" data-in="fxChk" data-cid="'+c.id+'" data-k="bgOn"'+(on?' checked':'')+' aria-label="背景" style="justify-self:start"></div>'+
    (on?'<div class="fg"><span>色</span><button class="cpk" data-cpk data-cid="'+c.id+'" data-k="bgC" data-v="'+h(col)+'" aria-label="背景の色" title="背景の色" style="background:'+h(col)+'"></button></div>'+numRow('不透明度',c,'bgO')+numRow('余白',c,'bgP')+numRow('角の丸み',c,'bgR'):'');}
/* フォントの選択。アプリのフォント（同梱）と PC のフォント（titleStyles.ts の systemFonts）を分けて出す */
function fontRow(c){var cur=c.font||'gothic',sys=systemFonts(),st=systemFontsState(),desk=!!HOST;
  var opt=function(id,name){return '<option value="'+h(id)+'"'+(cur===id?' selected':'')+'>'+h(name)+'</option>';};
  var o='<optgroup label="アプリのフォント">'+TITLE_FONTS.map(function(f){return opt(f.id,f.name);}).join('')+'</optgroup>';
  var missing=isSystemFont(cur)&&!sys.some(function(f){return SYS_PREFIX+f.family===cur;});
  if(sys.length||missing)o+='<optgroup label="PC のフォント'+(sys.length?'（'+sys.length+'）':'')+'">'+(missing?opt(cur,fontById(cur).name+(st==='ok'?'（この PC にありません）':'')):'')+sys.map(function(f){return opt(SYS_PREFIX+f.family,f.name);}).join('')+'</optgroup>';
  var r='<div class="fg"><span>フォント</span><select class="inp" data-in="tfont" aria-label="フォント">'+o+'</select></div>';
  if(!desk&&(st==='error'||!canQueryLocalFonts()))r+='<div class="fg"><span>名前で指定</span><input class="inp" data-in="tfontname" aria-label="PC のフォント名" value="'+(isSystemFont(cur)?h(cur.slice(SYS_PREFIX.length)):'')+'"></div>';
  return r;}
/* テロップのスタイルの一覧（titleStyles.ts）。テロップを選んでいればそのスタイルを変え、選んでいなければ新しく追加する */
export function styleGallery(){var t=selTitle(),cur=t&&t.lookId;
  return '<div class="tsg" role="list">'+TITLE_PRESETS.map(function(p){return '<button class="tsl'+(cur===p.id?' on':'')+'" role="listitem" title="'+h(p.name)+'" aria-label="'+h(p.name)+'"'+(cur===p.id?' aria-pressed="true"':'')+A('tLook',p.id)+'><span class="tsb"><img src="'+presetThumb(p,t&&t.font,t&&t.weight)+'" alt=""></span><span class="tsn">'+h(p.name)+'</span></button>';}).join('')+'</div>';}
/* テロップの位置・文字サイズ・拡大率など（動画のクリップと同じ形） */
export function titleMotion(c){return numRow('位置 X',c,'x')+numRow('位置 Y',c,'y')+numRow('文字サイズ',c,'fsz')+numRow('拡大率',c,'scale')+numRow('回転',c,'rot')+numRow('不透明度',c,'op')+blendRow(c)+
  '<div class="row" style="justify-content:flex-end;padding-top:8px">'+btn('元に戻す','mreset',c.id,'s')+'</div>';}
/* 色補正（M6）：プリセット・明るさなど・LUT。映像・画像のクリップと調整レイヤー */
export function colorForm(c){var ls=cubeState(c),L=c.ccLut;
  return '<div class="fg"><span>プリセット</span><select class="inp" data-in="ccPreset" data-cid="'+c.id+'" aria-label="色補正のプリセット"><option value="">選ぶ…</option>'+COLOR_PRESETS.map(function(p){return '<option value="'+p.id+'">'+h(p.name)+'</option>';}).join('')+'</select></div>'+
    numRow('明るさ',c,'ccExp')+numRow('コントラスト',c,'ccCon')+numRow('彩度',c,'ccSat')+numRow('色温度',c,'ccTemp')+numRow('色かぶり',c,'ccTint')+numRow('ガンマ',c,'ccGam')+
    '<div class="fg"><span>LUT</span><span class="row" style="gap:6px;min-width:0">'+(L?'<span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="'+h(L.path||L.name)+'">'+h(L.name)+'</span>'+(ls==='missing'?'<span class="t-wn" style="white-space:nowrap">再読み込みしてください</span>':ls==='error'?'<span class="t-wn" style="white-space:nowrap">読めません</span>':'')+btn('解除','ccLutOff',c.id,'s'):'<span class="mu">なし</span>')+btn(L?'変更…':'読み込む…','ccLut',c.id,'s')+'</span></div>'+
    (L?numRow('適用量',c,'ccLutAmt'):'')+
    '<div class="row" style="justify-content:flex-end;padding-top:8px">'+btn('元に戻す','ccReset',c.id,'s')+'</div>';}
/* 図形の欄：形・幅・高さ・角丸・線の太さ・塗り・線の色（星は先の数と内側の大きさも） */
export function shapeForm(c){var k=sv(c,'spK'),chk='<input type="checkbox" data-in="fxChk" data-cid="'+c.id+'" data-k="spFillOn"'+(+sv(c,'spFillOn')?' checked':'')+' aria-label="塗りつぶす" style="justify-self:start">';
  return '<div class="fg"><span>形</span><select class="inp" data-in="fxSel" data-cid="'+c.id+'" data-k="spK" aria-label="図形の形">'+SHAPES.map(function(x){return '<option value="'+x[0]+'"'+(k===x[0]?' selected':'')+'>'+x[1]+'</option>';}).join('')+'</select></div>'+
    numRow('サイズ',c,'spSz')+numRow('幅',c,'spW')+numRow('高さ',c,'spH')+(k!=='circle'?numRow('角丸',c,'spR'):'')+(k==='star'?numRow('先の数',c,'spN')+numRow('内側の大きさ',c,'spIn'):k==='poly'?numRow('頂点の数',c,'spN'):'')+
    '<div class="fg"><span>塗りつぶし</span>'+chk+'</div>'+colorRow('塗りの色',c,'spFill')+numRow('ストローク',c,'spSW')+strokeRows(c);}
/* 図形のストロークの塗り：単色・グラデーション・画像（素材の画像） */
function strokeRows(c){var t=sv(c,'spStT'),imgs=P.media.filter(function(m){return m.k==='画像'&&m.url;}),opt=function(v,l,cur){return '<option value="'+v+'"'+(cur===v?' selected':'')+'>'+h(l)+'</option>';};
  return '<div class="fg"><span>ストロークの塗り</span><select class="inp" data-in="fxSel" data-cid="'+c.id+'" data-k="spStT" aria-label="ストロークの塗り">'+opt('color','単色',t)+opt('grad','グラデーション',t)+opt('image','画像',t)+'</select></div>'+
    (t==='grad'?colorRow('始まりの色',c,'spStroke')+colorRow('終わりの色',c,'spStroke2')+numRow('角度',c,'spStAng'):
     t==='image'?'<div class="fg"><span>画像</span><select class="inp" data-in="fxSel" data-cid="'+c.id+'" data-k="spStImg" aria-label="ストロークの画像">'+opt('','（選ぶ）',sv(c,'spStImg'))+imgs.map(function(m){return opt(m.id,m.n,sv(c,'spStImg'));}).join('')+'</select></div>'+(imgs.length?'':'<div class="mu" style="padding:2px 0 6px">画像の素材がありません</div>'):
     colorRow('ストロークの色',c,'spStroke'));}
/* 調整レイヤーの範囲：幅・高さ（画面に対する %）と中心の位置（キーフレームで動かせる） */
export function maskForm(c){return '<div class="fg"><span>形</span><select class="inp" data-in="fxSel" data-cid="'+c.id+'" data-k="maskS" aria-label="範囲の形">'+[['rect','四角'],['ellipse','楕円'],['path','パス']].map(function(x){return '<option value="'+x[0]+'"'+((c.maskS||'rect')===x[0]?' selected':'')+'>'+x[1]+'</option>';}).join('')+'</select></div>'+
  /* パス：プレビューに点を置いて形を描く（エフェクトページのプレビューで） */
  (c.maskS==='path'?'<div class="fg"><span>パス</span><span class="row" style="gap:6px">'+'<button class="b s'+(S.pDraw&&S.pDraw.cid===c.id?' on':'')+'" data-a="pathDraw" data-v="'+c.id+'">'+(c.maskP&&c.maskP.length>=3?'描き直す':'パスを描く')+'</button>'+(c.maskP&&c.maskP.length>=3?'<span class="mu">点 '+c.maskP.length+' 個</span>':'')+'</span></div>':'')+
  numRow('幅',c,'maskW')+numRow('高さ',c,'maskH')+numRow('位置 X',c,'x')+numRow('位置 Y',c,'y')+numRow('回転',c,'rot')+numRow('境界のぼかし',c,'maskF')+'<div class="fg"><span>外側に掛ける</span><input type="checkbox" data-in="fxChk" data-cid="'+c.id+'" data-k="maskI"'+(+c.maskI?' checked':'')+' aria-label="範囲外に適用" style="justify-self:start"></div>';}
/* スタイル（deco.ts）の欄：色・選択・チェックの行 */
export function colorRow(label,c,key){var cv=c[key]!=null?c[key]:dv(c,key)!=null?dv(c,key):sv(c,key);
  /* 押すと独自の色選びメニュー（colorPicker.ts）が開く */
  return '<div class="fg"><span>'+label+'</span><button class="cpk" data-cpk data-cid="'+c.id+'" data-k="'+key+'" data-v="'+h(cv)+'" aria-label="'+label+'" title="'+label+'" style="background:'+h(cv)+'"></button></div>';}
/* 付けているスタイルだけ出す。それぞれに「外す」 */
export function offBtn(c,keys){return '<div class="row" style="justify-content:flex-end;padding-top:8px">'+btn('削除','fxOff',c.id+'|'+keys.join(','),'s')+'</div>';}
var ST_KEYS={stBorder:['bdW','bdC'],stShadow:['shOp','shX','shY','shB','shC'],stCrop:['cpL','cpR','cpT','cpB'],stMask:['mkS','mkX','mkY','mkW','mkH','mkF','mkInv'],stGrad:['grOp','grAng','grA','grB'],stBevel:['bvW','bvL']};
export function styleOn(c,key){return key==='stBorder'?dv(c,'bdW')>0:key==='stShadow'?dv(c,'shOp')>0:key==='stCrop'?(dv(c,'cpL')>0||dv(c,'cpR')>0||dv(c,'cpT')>0||dv(c,'cpB')>0):key==='stMask'?!!dv(c,'mkS'):key==='stGrad'?dv(c,'grOp')>0:dv(c,'bvW')>0;}
export function styleForms(c){var sec=function(key,title,body){return styleOn(c,key)?fsec(key,title,null,body+offBtn(c,ST_KEYS[key]),1):'';};
  return sec('stBorder','縁取り',numRow('太さ',c,'bdW')+colorRow('色',c,'bdC'))+
    sec('stShadow','シャドー',numRow('不透明度',c,'shOp')+numRow('ずれ X',c,'shX')+numRow('ずれ Y',c,'shY')+numRow('ぼかし',c,'shB')+colorRow('色',c,'shC'))+
    sec('stCrop','クリッピング',numRow('左',c,'cpL')+numRow('右',c,'cpR')+numRow('上',c,'cpT')+numRow('下',c,'cpB'))+
    sec('stMask','マスク','<div class="fg"><span>形</span><select class="inp" data-in="fxSel" data-cid="'+c.id+'" data-k="mkS" aria-label="マスクの形">'+[['','なし'],['rect','四角'],['ellipse','円']].map(function(x){return '<option value="'+x[0]+'"'+(dv(c,'mkS')===x[0]?' selected':'')+'>'+x[1]+'</option>';}).join('')+'</select></div>'+
      (dv(c,'mkS')?numRow('中心 X',c,'mkX')+numRow('中心 Y',c,'mkY')+numRow('幅',c,'mkW')+numRow('高さ',c,'mkH')+numRow('境界のぼかし',c,'mkF')+'<div class="fg"><span>反転</span><input type="checkbox" data-in="fxChk" data-cid="'+c.id+'" data-k="mkInv"'+(+dv(c,'mkInv')?' checked':'')+' aria-label="マスクを反転" style="justify-self:start"></div>':''))+
    sec('stGrad','グラデーション',numRow('不透明度',c,'grOp')+numRow('角度',c,'grAng')+colorRow('始まりの色',c,'grA')+colorRow('終わりの色',c,'grB'))+
    sec('stBevel','凸エッジ',numRow('幅',c,'bvW')+numRow('光の強さ',c,'bvL'));}
/* テロップの登場・退場のアニメーション（titleAnim.ts） */
export function titleAnimForm(c){var row=function(lb,key,list){var a=c[key]||{},k=a.k||'';
    return '<div class="fg"><span>'+lb+'</span><span class="row" style="gap:6px;min-width:0"><select class="inp grow" data-in="tanimK" data-key="'+key+'" aria-label="'+lb+'の動き">'+list.map(function(x){return '<option value="'+x[0]+'"'+(x[0]===k?' selected':'')+'>'+h(x[1])+'</option>';}).join('')+'</select>'+
      '<input class="inp" type="number" min="0.1" max="5" step="0.1" data-in="tanimD" data-key="'+key+'" value="'+(a.d||ANIM_DEF)+'" aria-label="'+lb+'の長さ（秒）" style="width:64px"'+(k?'':' disabled')+'><span class="mu">秒</span></span></div>';};
  return '<div style="display:flex;flex-direction:column;gap:6px;padding:4px 0">'+row('登場','tin',TITLE_IN)+row('退場','tout',TITLE_OUT)+'</div>';}
export function selTitle(){var c=primary();return c&&c.type==='title'?c:null;}
/** 開始・長さを数で決めるもの（テロップ・トランジションのオブジェクト） */
export function selTimed(){var c=primary();return c&&(c.type==='title'||c.type==='trans')?c:null;}
/* インスペクタ：いちばん下に「クリップの色」 */
/** インスペクタの欄を、鍵ごとに分けて返す（エフェクトコントロールでも同じ項目を編集できるように）。c が選んでいるものでなければ、c を選んだときの欄 */
/** タイムラインの部分（左のツール・スナップ・トラックの追加・書き出し範囲・タイムライン・拡大率）。編集ページとエフェクトページで使う */
export function tlPanel(compact){var tools=[['select','選択',keyOf('tSel')],['split','分割',keyOf('tSplit')],['trash','削除',''],['hand','ハンド',keyOf('tHand')],['text','文字','']],rngOn=P.pin!=null||P.pout!=null;
  return '<div style="flex:1;min-height:0;display:flex"><div style="width:'+(compact?'36px':'44px')+';flex:none;display:flex;flex-direction:column;align-items:center;gap:2px;padding-top:'+(compact?'4px':'6px')+';background:var(--bg1);border-right:1px solid var(--ln)">'+
      tools.map(function(t){var on=S.tool===t[0];return '<button aria-label="'+t[1]+'" title="'+t[1]+(t[2]?'（'+t[2]+' キー）':'')+'" aria-pressed="'+on+'"'+A('tool',t[0])+' style="width:'+(compact?'30px;height:28px;':'38px;height:44px;')+'padding:0;border:0;border-radius:4px;background:'+(on?'var(--bg4)':'transparent')+';color:'+(on?'var(--ac)':'var(--tx2)')+';display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px">'+ic(t[0],16)+(compact?'':'<span style="font-size:10px;color:var(--tx2)">'+t[1]+'</span>')+'</button>';}).join('')+'</div>'+
      '<div style="flex:1;min-width:0;display:flex;flex-direction:column"><div class="row tlbar">'+
        '<button class="b s'+(S.snap?' on':'')+'" aria-pressed="'+S.snap+'"'+A('snapT')+' title="スナップ（N キー）">スナップ</button>'+
        btn('＋ トラック','addTrk','','s','トラックを追加')+
        (rngOn?'<span class="t-ac" style="margin-left:6px">書き出し範囲 '+tc(P.pin||0)+' – '+tc(P.pout!=null?P.pout:progDur())+'</span>'+btn('範囲を消去','pclear','','s'):'')+
        '</div><div class="tl tl2" data-tlwrap>'+tlInner()+'</div>'+
      (compact?'':tlFoot())+'</div></div>';}
/* タイムラインの拡大率の段（エフェクトページの両方の表示では、いちばん下に置く） */
export function tlFoot(){return '<div class="tlfoot"><button aria-label="縮小" title="縮小（'+keyOf('zout')+'）"'+A('zout')+'>−</button><input type="range" min="0" max="100" value="'+zoomVal()+'" data-in="zoom" aria-label="タイムラインの拡大率"><button aria-label="拡大" title="拡大（'+keyOf('zin')+'）"'+A('zin')+'>＋</button></div>';}
export function inspectorSecs(c){var keep=S.sel;if(c&&primary()!==c)S.sel=[c.id];var r;try{r=inspector();}finally{S.sel=keep;}
  return r.html.split('<div class="fs">').slice(1).map(function(x){var m=/data-a="sec" data-v="([^"]*)"/.exec(x);return {key:m?m[1]:'',html:'<div class="fs">'+x};});}
export function inspector(){var r=inspector0(),c=primary();if(c)r.html+=fsec('clipclr','クリップの色',null,colorChips(c),1);return r;}
function inspector0(){var L=S.sel.map(C).filter(Boolean),c=primary();
  if(!c)return {name:'',html:fsec('clip','クリップ',null,'')};
  var mt=multiTitles();
  if(mt&&mt.indexOf(c)>=0)return {name:'テロップ（'+mt.length+' 個）',html:fsec('motion','モーション・不透明度',null,titleMotion(c),1)+(c.st!=='credit'?fsec('tanim','アニメーション',null,titleAnimForm(c),1):'')+fsec('clip','テロップ（'+mt.length+' 個）',null,titleForm(c,1))+(c.st!=='credit'&&c.st!=='shape'?fsec('tbg','背景',null,titleBgForm(c),1):'')};
  var pair=L.length===2&&L[0].link&&L[0].link===L[1].link;
  if(L.length>1&&!pair){var tot=L.reduce(function(a,x){return a+cLen(x);},0);
    return {name:L.length+' 個を選択',html:fsec('clip','選んだクリップ',null,kv('数',L.length+' 個')+kv('合計の長さ',mmss(tot))+'<div class="row" style="gap:6px;flex-wrap:wrap;padding:8px 12px 2px">'+btn('削除','delSel','','s')+btn('リップル削除','rdel','','s')+btn(L.some(function(x){return x.link;})?'リンク解除':'リンク','lnk','','s')+btn('コピー','copy','','s')+'</div>')};}
  if(isShape(c))return {name:'図形',html:fsec('shape','図形',null,shapeForm(c),1)+fsec('motion','モーション・不透明度',null,motionForm(c),1)+fsec('tanim','アニメーション',null,titleAnimForm(c),1)+fsec('clip','クリップ',null,'<div class="fg"><span>開始（秒）</span><input class="inp" type="number" step="0.1" min="0" data-in="tstart" value="'+c.start.toFixed(1)+'" aria-label="開始（秒）"></div><div class="fg"><span>長さ（秒）</span><input class="inp" type="number" step="0.1" min="0.5" data-in="tdur" value="'+cLen(c).toFixed(1)+'" aria-label="長さ（秒）"></div><div class="row" style="gap:8px">'+btn('再生ヘッドへ移動','tToHead','','s')+btn('削除','delSel','','s')+'</div>')};
  if(c.type==='trans')return {name:'トランジション',html:fsec('trans','トランジション',null,'<div class="fg"><span>種類</span><select class="inp" data-in="trk" aria-label="トランジションの種類">'+TRANSITIONS.map(function(x){return '<option value="'+x.id+'"'+(x.id===c.tk?' selected':'')+'>'+h(x.name)+'</option>';}).join('')+'</select></div>'+
    '<div class="fg"><span>開始（秒）</span><input class="inp" type="number" step="0.1" min="0" data-in="tstart" value="'+c.start.toFixed(2)+'" aria-label="開始（秒）"></div><div class="fg"><span>長さ（秒）</span><input class="inp" type="number" step="0.1" min="0.1" data-in="tdur" value="'+cLen(c).toFixed(2)+'" aria-label="長さ（秒）"></div>'+
    '<div class="row" style="gap:8px;padding-top:8px">'+btn('再生ヘッドへ移動','tToHead','','s')+btn('削除','delSel','','s')+'</div>')};
  if(c.type==='title')return {name:'テロップ',html:fsec('motion','モーション・不透明度',null,titleMotion(c),1)+(c.st!=='credit'?fsec('tanim','アニメーション',null,titleAnimForm(c),1):'')+fsec('clip','テロップ',null,titleForm(c))+(c.st!=='credit'&&c.st!=='shape'?fsec('tbg','背景',null,titleBgForm(c),1):'')};
  var m=c.m?M(c.m):null,a=pair?L.filter(function(x){return T(x.tr).kind==='a';})[0]:T(c.tr).kind==='a'?c:null,v=T(c.tr).kind==='v'?c:null;
  var info=kv('素材',h(m?m.n:c.label||'—'))+kv('トラック',c.tr+(a&&v?' / '+a.tr:''))+kv('開始',tc(c.start))+(c.type==='media'?kv('イン',tc(mediaAt(c,c.in)),'cinf-in')+kv('アウト',tc(mediaAt(c,c.out)),'cinf-out'):'')+kv('長さ',mmss(cLen(c)),'cinf-len')+
    '<div class="row" style="gap:6px;flex-wrap:wrap;padding:8px 12px 2px">'+btn('再生ヘッドで分割','split','','s')+btn('削除','delSel','','s')+btn('リップル削除','rdel','','s')+(c.link||pair?btn('リンク解除','lnk','','s'):'')+'</div>';
  var h2=fsec('clip','クリップ',null,info);
  if(speedable(c)&&!(v&&v.type==='media'&&m&&m.k==='映像'))h2+=fsec('speed','再生速度',null,numRow('再生速度',c,'spd')+'<div class="row" style="justify-content:flex-end;padding-top:8px">'+btn('元に戻す','spdReset',c.id,'s')+'</div>',1);
  if(v&&v.type==='media')h2+=fsec('motion','モーション・不透明度',null,motionForm(v),1);
  if(v&&v.type==='adj')h2+=fsec('mask','範囲',null,maskForm(v),1);
  if(v&&(v.type==='adj'||m&&(m.k==='映像'||m.k==='画像')))h2+=fsec('color','色補正',null,colorForm(v),1);
  var tq=v&&trPairs().filter(function(q){return q.b===v;})[0];
  if(tq)h2+=fsec('trans','トランジション',null,'<div class="fg"><span>種類</span><select class="inp" data-in="trk" aria-label="トランジションの種類">'+TRANSITIONS.map(function(x){return '<option value="'+x.id+'"'+(x.id===tq.k?' selected':'')+'>'+h(x.name)+'</option>';}).join('')+'</select></div>'+numRow('長さ',v,'xd')+'<div class="row" style="justify-content:flex-end;padding-top:8px">'+btn('削除','trDel',v.id,'s')+'</div>');
  if(a)h2+=fsec('audio','音量',null,numRow('音量',a,'vol')+numRow('フェードイン',a,'fin')+numRow('フェードアウト',a,'fout'));
  h2+=scriptBox(c);
  return {name:m?m.n:c.label||'',html:h2};}
export function ms1(s){var m=Math.floor(s/60),x=s-m*60;return m+':'+(x<10?'0':'')+x.toFixed(1);}
/* 無音の検出：音量のピークがしきい値より小さい部分が、最短の長さ以上続いたところ */
export function detectSilence(m){if(!m.peaks||!m.d)return null;return KS.detectSilence(m.peaks,m.d,{thresholdDb:num(S.sil.thr),minLength:num(S.sil.min)});}
/* イン〜アウトから、削除にした無音を除いた部分 */
export function keepSegs(m,a,b){return KS.keepSegments(m.marks,a,b);}
export function silPanel(m){if(m.k==='画像')return '';var L=m.marks||[];
  return '<div class="blk"><div class="cap">不要部分（無音）</div><div class="row" style="gap:6px;margin-bottom:8px"><span class="mu">音量</span>'+sel('無音とみなす音量',['-45 dB','-40 dB','-35 dB','-30 dB','-25 dB'],S.sil.thr,'height:26px;width:84px','silthr')+'<span class="mu">長さ</span>'+sel('最短の長さ',['0.3 秒','0.5 秒','1 秒','2 秒'],S.sil.min,'height:26px;width:76px','silmin')+btn('検出','detect','','s')+'</div>'+
    (L.length?'<div style="max-height:220px;overflow:auto">'+L.map(function(k,i){return '<div style="display:grid;grid-template-columns:1fr 44px 56px;gap:8px;align-items:center;height:36px;border-bottom:1px solid var(--dv)"><span>'+ms1(k.a)+'–'+ms1(k.b)+'</span>'+(k.done?'<span class="t-ok">削除</span>':'<span class="t-wn">残す</span>')+btn(k.done?'戻す':'削除','smk',i,'s')+'</div>';}).join('')+'</div>'+
      '<div class="mu" style="margin-top:8px;line-height:1.6">削除 '+L.filter(function(k){return k.done;}).length+'件（'+ms1(L.filter(function(k){return k.done;}).reduce(function(s,k){return s+k.b-k.a;},0))+'）</div>'
     :'<div class="mu" style="line-height:1.6">'+(m.peaks?'':m.sample?'サンプル素材では検出できません。':'この素材は音声の波形がないため検出できません。')+'</div>')+'</div>';}
export function xRange(){var d=progDur();if(S.x&&S.x.range==='イン点〜アウト点'&&(P.pin!=null||P.pout!=null)){var a=P.pin||0,b=P.pout!=null?P.pout:d;return [Math.min(a,d),Math.min(b,d)];}return [0,d];}

/* 読み込んだときの準備。元のファイルの順番を守るため、main.ts が順に呼ぶ */
export function init(){
loadAview();
/* ウインドウの大きさが変わったら、インスペクタの幅を合わせる */
var rsz=0;addEventListener('resize',function(){clearTimeout(rsz);rsz=setTimeout(function(){var pn=document.querySelector('.pn.r:not(.insc)');if((S.page==='edit'||S.page==='fx')&&pn&&Math.abs(pn.getBoundingClientRect().width/SCALE-insWidth())>1)draw();},150);});
ROWS=[];
EYE='<svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 5C6 5 2 12 2 12s4 7 10 7 10-7 10-7-4-7-10-7zm0 11a4 4 0 110-8 4 4 0 010 8z"/></svg>';
LOCK='<svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7 10V7a5 5 0 0110 0v3h1v11H6V10zm2 0h6V7a3 3 0 00-6 0z"/></svg>';
PROPS={bgO:{min:0,max:100,step:1,unit:'%',def:60,dec:0},bgP:{min:0,max:200,step:1,unit:'px',def:24,dec:0},bgR:{min:0,max:200,step:1,unit:'px',def:8,dec:0},fsz:{min:12,max:300,step:1,unit:'px',def:59,dec:0},lh:{min:80,max:300,step:5,unit:'%',def:135,dec:0},ls:{min:-20,max:100,step:1,unit:'px',def:0,dec:0},x:{min:-100,max:100,step:1,unit:'%',def:0,dec:1},y:{min:-100,max:100,step:1,unit:'%',def:0,dec:1},scale:{min:10,max:400,step:1,unit:'%',def:100,dec:1},
  rot:{min:-180,max:180,step:1,unit:'°',def:0,dec:1},op:{min:0,max:100,step:1,unit:'%',def:100,dec:1},vol:{min:-60,max:15,step:0.1,unit:'dB',def:0,dec:1},spd:{min:10,max:1000,step:1,unit:'%',def:100,dec:0},
  fin:{min:0,max:600,step:0.05,unit:'s',def:0,dec:2},xd:{min:0.1,max:10,step:0.05,unit:'s',def:1,dec:2},fout:{min:0,max:600,step:0.05,unit:'s',def:0,dec:2},
  ccExp:{min:-100,max:100,step:1,unit:'',def:0,dec:0},ccCon:{min:-100,max:100,step:1,unit:'',def:0,dec:0},ccSat:{min:-100,max:100,step:1,unit:'',def:0,dec:0},
  ccTemp:{min:-100,max:100,step:1,unit:'',def:0,dec:0},ccTint:{min:-100,max:100,step:1,unit:'',def:0,dec:0},ccGam:{min:-100,max:100,step:1,unit:'',def:0,dec:0},ccLutAmt:{min:0,max:100,step:1,unit:'%',def:100,dec:0},
  fxBlur:{min:0,max:40,step:0.5,unit:'px',def:0,dec:1},fxMosaic:{min:0,max:120,step:1,unit:'px',def:0,dec:0},fxVig:{min:0,max:100,step:1,unit:'',def:0,dec:0},
  maskW:{min:2,max:100,step:1,unit:'%',def:100,dec:0},trX:{min:-50,max:150,step:0.1,unit:'%',def:50,dec:1},trY:{min:-50,max:150,step:0.1,unit:'%',def:50,dec:1},trS:{min:5,max:500,step:1,unit:'%',def:100,dec:0},trR:{min:-720,max:720,step:0.1,unit:'°',def:0,dec:1},maskF:{min:0,max:200,step:1,unit:'px',def:0,dec:0},
  bdW:{min:0,max:60,step:0.5,unit:'px',def:0,dec:1},shOp:{min:0,max:100,step:1,unit:'%',def:0,dec:0},shX:{min:-100,max:100,step:1,unit:'px',def:12,dec:0},shY:{min:-100,max:100,step:1,unit:'px',def:12,dec:0},shB:{min:0,max:100,step:1,unit:'px',def:16,dec:0},
  cpL:{min:0,max:100,step:0.5,unit:'%',def:0,dec:1},cpR:{min:0,max:100,step:0.5,unit:'%',def:0,dec:1},cpT:{min:0,max:100,step:0.5,unit:'%',def:0,dec:1},cpB:{min:0,max:100,step:0.5,unit:'%',def:0,dec:1},
  mkX:{min:-50,max:50,step:0.5,unit:'%',def:0,dec:1},mkY:{min:-50,max:50,step:0.5,unit:'%',def:0,dec:1},mkW:{min:1,max:200,step:1,unit:'%',def:60,dec:0},mkH:{min:1,max:200,step:1,unit:'%',def:60,dec:0},mkF:{min:0,max:200,step:1,unit:'px',def:20,dec:0},
  grOp:{min:0,max:100,step:1,unit:'%',def:0,dec:0},grAng:{min:0,max:360,step:1,unit:'°',def:90,dec:0},bvW:{min:0,max:60,step:0.5,unit:'px',def:0,dec:1},bvL:{min:0,max:100,step:1,unit:'%',def:60,dec:0},maskH:{min:2,max:100,step:1,unit:'%',def:100,dec:0},
  spW:{min:4,max:3840,step:2,unit:'px',def:420,dec:0},spH:{min:4,max:2160,step:2,unit:'px',def:420,dec:0},spR:{min:0,max:500,step:1,unit:'px',def:0,dec:0},spSW:{min:0,max:540,step:0.5,unit:'px',def:0,dec:1},spSz:{min:4,max:3840,step:2,unit:'px',def:420,dec:0},mb:{min:0,max:360,step:1,unit:'°',def:180,dec:0},bdAng:{min:0,max:360,step:1,unit:'°',def:90,dec:0},spStAng:{min:0,max:360,step:1,unit:'°',def:90,dec:0},bw1:{min:0,max:40,step:0.5,unit:'px',def:0,dec:1},bw2:{min:0,max:40,step:0.5,unit:'px',def:0,dec:1},rbA:{min:0,max:100,step:1,unit:'%',def:0,dec:0},rbX:{min:-50,max:50,step:0.5,unit:'%',def:0,dec:1},rbY:{min:-50,max:50,step:0.5,unit:'%',def:0,dec:1},lbR:{min:0,max:100,step:0.5,unit:'px',def:0,dec:1},rsW:{min:1,max:400,step:1,unit:'%',def:100,dec:0},rsH:{min:1,max:400,step:1,unit:'%',def:100,dec:0},lpX:{min:-200,max:200,step:0.5,unit:'%',def:0,dec:1},lpY:{min:-200,max:200,step:0.5,unit:'%',def:0,dec:1},lpN:{min:1,max:5,step:1,unit:'',def:2,dec:0},ckT:{min:0,max:100,step:1,unit:'%',def:30,dec:0},ckB:{min:0,max:100,step:1,unit:'%',def:10,dec:0},ckSp:{min:0,max:100,step:1,unit:'%',def:50,dec:0},glS:{min:0,max:300,step:1,unit:'%',def:60,dec:0},glR:{min:1,max:200,step:1,unit:'px',def:20,dec:0},flA:{min:0,max:100,step:1,unit:'%',def:60,dec:0},dcA:{min:-180,max:180,step:1,unit:'°',def:30,dec:0},dcP:{min:-1500,max:1500,step:1,unit:'px',def:0,dec:0},dcF:{min:0,max:500,step:1,unit:'px',def:0,dec:0},srA:{min:0,max:300,step:1,unit:'%',def:80,dec:0},sgA:{min:0,max:100,step:1,unit:'',def:20,dec:0},fcA:{min:2,max:100,step:1,unit:'px',def:24,dec:0},moS:{min:0,max:100,step:1,unit:'%',def:100,dec:0},icO:{min:0,max:100,step:1,unit:'%',def:100,dec:0},fdI:{min:0,max:30,step:0.1,unit:'s',def:1,dec:1},fdO:{min:0,max:30,step:0.1,unit:'s',def:1,dec:1},grX:{min:-100,max:100,step:0.5,unit:'%',def:0,dec:1},grY:{min:-100,max:100,step:0.5,unit:'%',def:0,dec:1},grS:{min:5,max:400,step:1,unit:'%',def:100,dec:0},grAo:{min:0,max:100,step:1,unit:'%',def:100,dec:0},grBo:{min:0,max:100,step:1,unit:'%',def:100,dec:0},spN:{min:3,max:64,step:1,unit:'',def:5,dec:0},spIn:{min:5,max:95,step:1,unit:'%',def:45,dec:0}};
R.edit=function(){
  var left;
  var asw='<div class="seg asw" role="tablist" aria-label="素材の場所">'+[['proj','プロジェクト'],['lib','素材ブラウザ']].map(function(x){var on=(S.asrc||'proj')===x[0];return '<button role="tab" class="b s'+(on?' on':'')+'" aria-selected="'+on+'"'+A('asrc',x[0])+'>'+x[1]+'</button>';}).join('')+'</div>';
  if(S.etab!=='text'&&S.etab!=='trans'&&S.etab!=='shape'&&S.asrc==='lib')left=asw+libPanel(ic);
  else if(S.etab!=='text'&&S.etab!=='trans'&&S.etab!=='shape'){var L=P.media.filter(function(m){return (m.k==='映像'||m.k==='音声'||m.k==='画像'||m.k==='テイク')&&inBin(m,S.ebin||'all')&&(!S.eq||m.n.indexOf(S.eq)>=0);}),av=S.aview||'grid';
    left=asw+'<div class="row" style="padding:12px 16px 8px;gap:6px"><input class="inp grow" type="search" placeholder="素材を検索" aria-label="素材を検索" data-in="eq" value="'+h(S.eq||'')+'" style="height:28px">'+btn('＋ 読み込み','imp')+'</div>'+

      '<div class="scroll"><div class="'+(av==='list'?'asl':av==='large'?'asg lg':'asg')+'">'+L.map(function(m){return assetItem(m,av);}).join('')+'</div></div>'+
      /* ビンと表示の切り替え（パネルの下） */
      '<div class="row" style="flex:none;padding:8px 16px;gap:6px;border-top:1px solid var(--dv)"><select class="inp grow" data-in="ebin" aria-label="ビン" style="height:28px;min-width:0">'+binOptions(S.ebin||'all',['映像','音声','テイク','画像'])+'</select>'+
      '<span class="seg">'+[['list','リスト','list'],['grid','グリッド','grid'],['large','大きいグリッド','gridL']].map(function(x){return '<button class="b s ico'+(av===x[0]?' on':'')+'" aria-label="'+x[1]+'" title="'+x[1]+'" aria-pressed="'+(av===x[0])+'"'+A('aview',x[0])+'>'+ic(x[2],14)+'</button>';}).join('')+'</span></div>';}
  else if(S.etab==='trans')left='<div class="scroll" style="padding:14px">'+transGallery()+'</div>';
  else if(S.etab==='shape')left='<div class="scroll" style="padding:14px">'+shapeGallery()+'</div>';
  else{var cat=function(id,name,body){var closed=!!(S.tcatClosed||{})[id];return '<button'+A('tcat',id)+' aria-expanded="'+!closed+'" style="width:100%;height:30px;flex:none;display:flex;align-items:center;gap:10px;padding:0 16px;border:0;border-top:1px solid var(--dv);border-bottom:1px solid var(--dv);background:var(--bg2);color:var(--tx2)">'+(closed?TRI.rr:TRI.d)+'<span>'+h(name)+'</span></button>'+(closed?'':'<div style="padding:14px">'+body+'</div>');};
    /* テロップのテンプレート：分類ごとに開閉できる。マイテンプレートは右クリックの「テンプレートを作成」で増える（myTemplates.ts） */
    left='<div class="scroll">'+cat('std','標準テキストスタイル',styleGallery())+cat('mine','マイテンプレート',myGallery())+'</div>';}
  var ins=inspector();
  return '<div class="pn l" style="width:'+pw('editL')+'px">'+splitter('editL','l')+''+ph('素材')+tabs([['assets','アセット'],['text','テロップ'],['shape','図形'],['trans','トランジション']],S.etab==='text'||S.etab==='trans'||S.etab==='shape'?S.etab:'assets','etab','素材の種類')+left+'</div>'+
  '<div class="pc" style="background:var(--bg0)">'+
    '<div '+pvh('editP',280)+';flex:none;display:flex;flex-direction:column;background:var(--bg1)">'+ph('プレビュー','<span class="x">全長 '+mmss(progDur())+'</span>')+'<div class="mon" style="flex:1;min-height:0"><canvas data-prog '+canvasAttrs()+' '+pvh('editP',203)+';width:auto;aspect-ratio:var(--ar,16/9);max-width:100%;object-fit:contain;display:block"></canvas>'+vsplitter('editP')+'</div>'+
      '<div class="tp" style="height:34px;border-bottom:0;padding:0 12px"><span class="tc" data-time="edit">'+tc(S.t.edit)+'</span><span class="mid">'+ibtn('inPt','イン点を設定（I キー）','pin')+ibtn('outPt','アウト点を設定（O キー）','pout')+'<span class="vsep"></span>'+ibtn('prevCut','前の編集点へ（↑）','prev')+ibtn('back','1フレーム戻る（←）','fb')+playBtn(E.playing)+ibtn('fwd','1フレーム進む（→）','ff')+ibtn('nextCut','次の編集点へ（↓）','next')+'<span class="vsep"></span>'+ibtn('split','再生ヘッドで分割（S キー）','split')+'</span><span class="end row" style="justify-content:flex-end;gap:6px"><button class="b s" style="height:24px;padding:0 8px;border:0;background:none;color:var(--mu)" title="プレビューの画質"'+A('psOpen')+'>'+pqLabel()+'</button>'+ibtn('full','全画面','todo')+'</span></div></div>'+
    tlPanel()+'</div>'+
  /* インスペクタ：幅は固定（前にドラッグで広げられた最大の幅の 85%）。見出しの右のボタンで閉じて、細い帯にできる */
  (insClosed()?'<div class="pn r insc"><button class="ib" aria-label="インスペクタを開く" title="インスペクタを開く"'+A('insToggle')+'>'+ic('chevL',16)+'</button><span class="vt">インスペクタ</span></div>':
  (asrTab()?'<div class="pn r" style="width:'+insWidth()+'px">'+insHead('')+asrPanel()+'</div>':
  '<div class="pn r" style="width:'+insWidth()+'px">'+insHead(h(ins.name))+'<div class="scroll">'+ins.html+
    (P.sample?'<div style="padding:10px 16px 12px"><div style="font-weight:500;margin-bottom:6px">コメント</div><div class="box"><span class="t-lb">山本（講師）</span><br>質問テロップを入れて意図を伝えましょう。</div></div>':'')+'</div></div>'));
};
}

/* クリップの名前の後ろに出す再生速度（キーフレームで変わるときは「可変」） */
function spdTag(c){if(c.type!=='media'||!hasSpeed(c))return '';return '<span class="spdt">'+(c.kf&&c.kf.spd&&c.kf.spd.length?'速度 可変':(+c.spd).toFixed(0)+'%')+'</span>';}
/* アセットタブの素材：リスト（1 行ずつ）・グリッド・大きいグリッド。ドラッグでタイムラインへ、＋で追加 */
function assetItem(m,av){var r=D.rights[m.r]||['—',''],can=(m.url&&!m.loading)||(m.sample&&m.k!=='音声'&&m.k!=='テイク');
  var bg=m.thumb?'#000 url('+m.thumb+') center / cover':m.k==='音声'?'#2f6b45':m.k==='テイク'?'#5a4a8a':(m.col||['#555'])[0];
  var add=can?'<button class="b s" aria-label="「'+h(m.n)+'」をタイムラインに追加" title="タイムラインに追加"'+A('addtl',m.id)+' style="'+(av==='list'?'':'position:absolute;right:4px;top:4px;')+'width:24px;height:24px;padding:0;border-radius:50%;flex:none">'+ic('plus',14)+'</button>':'';
  /* 記号は、メディアページで設定したもの（見本の素材の記号を含む）だけ名前の前に出す。読み込んだときに自動で付けた記号は出さない */
  var nm=(m.c&&(!m.file||m.cSet)?h(m.c)+' ':'')+h(m.n);
  /* 音声・テイクは、見本の絵の代わりに音声波形を出す（背景の色に合わせた薄い色：音声は緑、テイクは紫） */
  var wv=!m.thumb&&(m.k==='音声'||m.k==='テイク')&&m.d?'<span class="tbw">'+waveOf(m,0,m.d,av==='list'?64:120,m.k==='テイク'?'#c9b8f2':'#9fe0b4')+'</span>':'';
  if(av==='list')return '<div class="ali"'+(can?' data-am="'+m.id+'" style="cursor:grab"':'')+'><div class="tb" style="background:'+bg+'">'+wv+'</div><div class="grow" style="min-width:0"><div class="nm">'+nm+'</div><div class="mu">'+h(m.k)+(m.k==='画像'?'':'　'+mmss(m.d))+'　<span class="'+(m.r==='wn'?'t-wn':'t-ok')+'">'+r[0]+'</span></div></div>'+add+'</div>';
  return '<div style="position:relative"'+(can?' data-am="'+m.id+'"':'')+'><div class="tb" style="cursor:'+(can?'grab':'default')+';background:'+bg+'">'+wv+'<span>'+m.k+'</span><span>'+(m.k==='画像'?'':mmss(m.d))+'</span></div>'+add+
    '<div style="margin-top:4px;line-height:1.4;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">'+nm+'</div><div class="'+(m.r==='wn'?'t-wn':'t-ok')+'">'+r[0]+'</div></div>';}
/* アセットタブの表示とビンを覚えておく（この PC の、このブラウザだけ） */
export function saveAview(){try{localStorage.setItem('matsuko.assets',JSON.stringify({v:S.aview||'grid',b:S.ebin||'all'}));}catch(e){}}
export function loadAview(){try{var o=JSON.parse(localStorage.getItem('matsuko.assets')||'{}');if(['list','grid','large'].indexOf(o.v)>=0)S.aview=o.v;if(typeof o.b==='string')S.ebin=o.b;}catch(e){}}

/* 右パネルの見出し：文字起こしのテロップがあれば「インスペクタ／文字起こし」を切り替えられる */
function asrTab(){return S.insTab==='asr';}
function insHead(x){
  return '<div style="display:flex;align-items:stretch;border-bottom:1px solid var(--dv);background:var(--bg1);flex:none">'+tabs([['ins','インスペクタ'],['asr','文字起こし']],asrTab()?'asr':'ins','insTab','インスペクタの表示').replace('class="tabs"','class="tabs" style="flex:1;border-bottom:0"')+
    '<button class="ib" style="align-self:center;margin-right:6px" aria-label="インスペクタを閉じる" title="インスペクタを閉じる"'+A('insToggle')+'>'+ic('chevR',16)+'</button></div>'+
    (x?'<div class="mu" style="flex:none;padding:6px 16px;border-bottom:1px solid var(--dv);font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">'+x+'</div>':'');}
/* インスペクタを閉じているか（このブラウザに覚える） */
/* 右のパネル（編集ページのインスペクタ・エフェクトページのエフェクトコントロール）を閉じているか。ページごとに覚える */
function insKey(){return S.page==='fx'?'matsuko.fxcontrols':'matsuko.inspector';}
export function insClosed(){if(PHONE)return false;try{return localStorage.getItem(insKey())==='closed';}catch(e){return !!(S.insClosedP||{})[S.page];}}
export function toggleInspector(){var c=!insClosed();S.insClosedP=S.insClosedP||{};S.insClosedP[S.page]=c;try{localStorage.setItem(insKey(),c?'closed':'open');}catch(e){}draw();}
/* インスペクタの幅：前に端をドラッグして広げられた最大の幅（画面の幅の 36%、280〜560px）の 85% */
export function insWidth(){var app=document.getElementById('app'),aw=app?app.clientWidth:1180;return Math.round(Math.max(280,Math.min(560,aw*0.36))*0.85);}

/* インスペクタ：このクリップに紐づいた台本行（台本連携）。行を選んで紐づける・台本ページで見る・解除する */
function scriptBox(c){if(!P.script)return '';var ls=linksOfClip(c.id),nn=nums(),rows=P.script.rows.filter(function(r){return !r.deleted;}).slice().sort(function(a,b){return a.order-b.order;});
  var it=ls.map(function(l){var r=rowById(l.rowId),st=stateOf(l);return '<div class="row" style="gap:6px;align-items:flex-start;margin-top:6px"><span class="chip '+(st==='ok'?'c-ok':st==='stale'?'c-wn':'c-er')+'" style="flex:none">'+(st==='ok'?h(nn[l.rowId]||''):st==='stale'?'更新':'孤立')+'</span><span class="grow" style="min-width:0">'+h(excerpt(r&&(r.body||r.video),60)||'（台本で削除された行）')+'</span>'+
    btn('台本','scrRow',l.rowId,'s')+'<button class="ib" aria-label="紐づけを解除" title="紐づけを解除"'+A('scrUnlink',l.id)+'>×</button></div>';}).join('');
  return fsec('script','台本行',null,'<div style="padding:4px 0 6px">'+(it||'<div class="mu">なし</div>')+
    '<select class="inp" data-in="clipLink" data-cid="'+c.id+'" aria-label="台本行に紐づける" style="width:100%;margin-top:8px"><option value="">台本行に紐づける…</option>'+rows.map(function(r){return '<option value="'+r.id+'">'+h(nn[r.id]+'　'+excerpt(r.body||r.video,28))+'</option>';}).join('')+'</select></div>');}
/* タイムラインのクリップの印：台本が更新された（更新）・台本で削除された（孤立） */
function linkBadge(c){if(!P.script||!P.links||!P.links.length)return '';var ls=linksOfClip(c.id);if(!ls.length)return '';var o=ls.some(function(l){return stateOf(l)==='orphan';}),st=!o&&ls.some(function(l){return stateOf(l)==='stale';});
  return o?'<span class="lkb er" title="台本で削除された行に紐づいています">孤立</span>':st?'<span class="lkb wn" title="台本が更新されました">更新</span>':'';}
