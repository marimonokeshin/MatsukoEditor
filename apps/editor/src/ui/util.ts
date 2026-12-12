// @ts-nocheck
// 画面本体（ブラウザ版から機械的に分けたもの）。型は少しずつ付けていく（docs/tauri-plan.md の M2）
import { S } from './state';
import { E } from './engine';
import { SIM, SRC } from './source';
import { waveColumns } from '../core/waveform';

/* ---------- 小道具 ---------- */
export function h(s){return String(s==null?'':s).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});}
export function A(act,v){return ' data-a="'+act+'"'+(v!==undefined?' data-v="'+h(v)+'"':'');}
export function hms(s){s=Math.round(s);return Math.floor(s/3600)+':'+('0'+Math.floor(s/60)%60).slice(-2)+':'+('0'+s%60).slice(-2);}
export function mmss(s){s=Math.round(s||0);return Math.floor(s/60)+':'+(s%60<10?'0':'')+s%60;}
/* タイムコードのフレームの数え方（プロジェクト設定のフレームレートを丸めたもの。29.97 なら 30） */
export var TCF=30;
export function setTcFps(f){TCF=Math.max(1,Math.round(f||30));}
export function tc(t){t=Math.max(0,t||0);function p(n){return (n<10?'0':'')+n;}return p(Math.floor(t/3600))+':'+p(Math.floor(t/60)%60)+':'+p(Math.floor(t)%60)+':'+p(Math.floor((t%1)*TCF+1e-6));}
export function hm(d){d=d||new Date();return (d.getHours()<10?'0':'')+d.getHours()+':'+(d.getMinutes()<10?'0':'')+d.getMinutes();}
export function mb(n){return n>=1e9?(n/1e9).toFixed(1)+' GB':n>=1e6?Math.round(n/1e6)+' MB':Math.max(1,Math.round(n/1e3))+' KB';}
export function rng(seed){var x=seed||1;return function(){x=(x*16807)%2147483647;return (x-1)/2147483646;};}
export function hashN(s){var x=7;for(var i=0;i<s.length;i++)x=(x*31+s.charCodeAt(i))%100000;return x+1;}

/* アイコン */
export var I;
export function ic(n,sz){sz=sz||16;return '<svg width="'+sz+'" height="'+sz+'" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">'+I[n]+'</svg>';}
export var TRI;
export function diamond(on){return on?'<svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><polygon points="6,1 11,6 6,11 1,6" fill="var(--ac)" stroke="var(--lb)" stroke-width="1.4"/></svg>'
  :'<svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><polygon points="6,1 11,6 6,11 1,6" fill="none" stroke="#8a8a8a" stroke-width="1.2"/></svg>';}

/* 波形（SVG）：見本は乱数、読み込んだ素材は実際の音量 */
export function wave(n,seed,fill){var r=rng(seed),a=[];for(var i=0;i<n;i++){var v=r();a.push(.1+(v>.85?.7:v*.55)+r()*.15);}return waveSvg(a,fill);}
export function waveSvg(a,fill){var b='';for(var i=0;i<a.length;i++){var hh=Math.max(2,Math.min(96,a[i]*100));b+='<rect x="'+(i+.3).toFixed(1)+'" y="'+(50-hh/2).toFixed(1)+'" width=".4" height="'+hh.toFixed(1)+'"/>';}
  return '<svg class="wv" viewBox="0 0 '+Math.max(1,a.length)+' 100" preserveAspectRatio="none" aria-hidden="true" fill="'+(fill||'#a9d6f5')+'">'+b+'</svg>';}
/* 波形：素材の a〜b 秒を、幅 n 列で描く（SVG）。
   m.wf（core/waveform.ts）があれば、左右チャンネル別に「ピーク（上下の端）」と「実効値（RMS、内側の濃い部分）」を描く。
   opt.gain はクリップの音量（倍率）。opt.split が真ならチャンネルごとに上下に分ける。
   0 dBFS を超えた（音が割れる）ところは、上下の端を赤くする */
var WCACHE={},WKEYS=[];
export function waveOf(m,a,b,n,fill,opt){opt=opt||{};n=Math.max(2,Math.min(2000,Math.round(n)));var g=opt.gain==null?1:opt.gain,sp=!!opt.split;
  var key=(m?m.id:'')+'|'+(m&&m.wf?m.wf.d.length+':'+m.wf.n:m&&m.peaks?'p'+m.peaks.length:'s')+'|'+a.toFixed(3)+'|'+b.toFixed(3)+'|'+n+'|'+g.toFixed(4)+'|'+sp+'|'+(fill||'')+'|'+(opt.fades?opt.fades.map(function(v){return v.toFixed(3);}).join(','):'')+'|'+(opt.gk||'')+'|'+(opt.rev?1:0)+(opt.ch||'');
  if(WCACHE[key])return WCACHE[key];
  var cols=waveCols(m,a,b,n,g);if(!cols)return '';
  /* フェード：クリップの頭と終わりで、波形も小さくする（直線） */
  var fd=opt.fades;if(fd&&(fd[0]>0||fd[1]>0)){var L=b-a;for(var x=0;x<cols.n;x++){var lt=(x+.5)/cols.n*L,k=1;if(fd[0]>0&&lt<fd[0])k=lt/fd[0];if(fd[1]>0&&lt>L-fd[1])k=Math.min(k,(L-lt)/fd[1]);if(k<1)for(var c=0;c<cols.ch;c++){var j=x*cols.ch+c;cols.max[j]*=k;cols.min[j]*=k;cols.rms[j]*=k;}}}
  /* 段階 4：音量の変化（opt.gf：0〜1 の位置 → 倍。キャッシュの見分けに opt.gk）、チャンネル（opt.ch）、逆再生（opt.rev） */
  if(opt.gf){for(var x2=0;x2<cols.n;x2++){var k2=opt.gf((x2+.5)/cols.n);if(k2!==1)for(var c2=0;c2<cols.ch;c2++){var j2=x2*cols.ch+c2;cols.max[j2]*=k2;cols.min[j2]*=k2;cols.rms[j2]*=k2;}}}
  if(opt.ch&&cols.ch===2)chCols(cols,opt.ch);
  if(opt.rev)revCols(cols);
  var out=waveSvgReal(cols,fill||'#a9d6f5',sp);
  WCACHE[key]=out;WKEYS.push(key);if(WKEYS.length>600){delete WCACHE[WKEYS.shift()];}
  return out;}
/** 波形の列（素材の a〜b 秒を n 列）。m.wf・前の形式のピーク・見本の素材（乱数）の順に使う。音のファイルの波形がまだなければ null */
export function waveCols(m,a,b,n,g){g=g==null?1:g;
  if(m&&m.wf&&m.wf.d)return waveColumns(m.wf,a,b,n,g);
  if(m&&m.peaks&&m.d)return peakCols(m,a,b,n,g);
  if(m&&m.file)return null;
  return fakeCols(m,a,b,n,g);}
export function chCols(cols,mode){['max','min','rms'].forEach(function(f){var a=cols[f];for(var x=0;x<cols.n;x++){var l=a[x*2],r=a[x*2+1],o;
  if(mode==='mono')o=f==='rms'?[Math.sqrt((l*l+r*r)/2),0]:[(l+r)/2,0];else if(mode==='swap')o=[r,l];else if(mode==='l')o=[l,l];else if(mode==='r')o=[r,r];else continue;
  if(mode==='mono')o[1]=o[0];a[x*2]=o[0];a[x*2+1]=o[1];}});}
export function revCols(cols){var ch=cols.ch,n=cols.n;['max','min','rms'].forEach(function(f){var a=cols[f];for(var x=0;x<n/2|0;x++)for(var c=0;c<ch;c++){var i=x*ch+c,j=(n-1-x)*ch+c,t=a[i];a[i]=a[j];a[j]=t;}});}
/* 前の形式（10 個/秒の、いちばん大きい音を 1 にそろえたピーク）から列を作る */
function peakCols(m,a,b,n,g){var pk=m.peaks,N=pk.length,mx=new Float32Array(n),mn=new Float32Array(n),rm=new Float32Array(n);
  for(var x=0;x<n;x++){var i0=Math.floor((a+(b-a)*x/n)/m.d*N),i1=Math.max(i0+1,Math.ceil((a+(b-a)*(x+1)/n)/m.d*N)),v=0;for(var i=Math.max(0,i0);i<Math.min(N,i1);i++)v=Math.max(v,pk[i]);mx[x]=v*g;mn[x]=-v*g;rm[x]=v*.5*g;}
  return {ch:1,n:n,max:mx,min:mn,rms:rm};}
/* 見本の素材（ファイルがない）の波形：話し声のように、強弱が続く形を作る */
function fakeCols(m,a,b,n,g){var seed=m?hashN(m.id):3,mx=new Float32Array(n*2),mn=new Float32Array(n*2),rm=new Float32Array(n*2);
  for(var x=0;x<n;x++){var t=a+(b-a)*(x+.5)/n,r=rng(seed+Math.floor(t*20)),env=.35+.3*Math.sin(t*1.7+seed)*Math.sin(t*.37+seed*.1),gap=(Math.sin(t*2.9+seed)>.82)?.08:1;
    for(var c=0;c<2;c++){var v=Math.max(.02,Math.min(1,(env+r()*.35)*gap))*(c?.9:1),j=x*2+c;mx[j]=v*g;mn[j]=-v*(.9+r()*.1)*g;rm[j]=v*.42*g;}}
  return {ch:2,n:n,max:mx,min:mn,rms:rm};}
/* 高さは音の大きさそのまま（直線）。編集ソフトの波形と同じく、ピークの細かいギザギザが見える */
function dbH(v){return v>0?Math.min(1,v):0;}
function f1(v){return (Math.round(v*10)/10).toString();}
export function waveSvgReal(cols,fill,split){var n=cols.n,ch=cols.ch,lanes=split&&ch>1?ch:1,LH=100/lanes,body='',clip='';
  for(var L=0;L<lanes;L++){var cy=LH*(L+.5),hh=LH/2*.96,top='',bot=[],rt='',rb=[];
    for(var x=0;x<n;x++){var hi,lo,rr;
      if(lanes===ch){var j=x*ch+L;hi=cols.max[j];lo=cols.min[j];rr=cols.rms[j];}
      else{hi=0;lo=0;rr=0;for(var c=0;c<ch;c++){var k=x*ch+c;hi=Math.max(hi,cols.max[k]);lo=Math.min(lo,cols.min[k]);rr+=cols.rms[k]*cols.rms[k];}rr=Math.sqrt(rr/ch);}
      if(hi>=.995||lo<=-.995)clip+='<rect x="'+x+'" y="'+f1(cy-hh)+'" width="1" height="'+f1(hh*.12)+'"/><rect x="'+x+'" y="'+f1(cy+hh*.88)+'" width="1" height="'+f1(hh*.12)+'"/>';
      hi=dbH(hi);lo=-dbH(-lo);rr=dbH(rr);
      /* 1 列の中で上下が同じでも、細い線は見えるようにする */
      var yh=cy-Math.max(hi*hh,.6),yl=cy-Math.min(lo*hh,-.6);
      var px=x+.5,ry=Math.min(rr*hh,Math.max(hi,-lo)*hh);
      top+=(x?'L':'M')+px+' '+f1(yh);bot.push(px+' '+f1(yl));rt+=(x?'L':'M')+px+' '+f1(cy-ry);rb.push(px+' '+f1(cy+ry));}
    bot='L'+bot.reverse().join('L');rb='L'+rb.reverse().join('L');
    body+='<path d="'+top+bot+'Z"/><line x1="0" x2="'+n+'" y1="'+f1(cy)+'" y2="'+f1(cy)+'" stroke="'+fill+'" stroke-opacity=".5" stroke-width="1" vector-effect="non-scaling-stroke"/>';
    if(L>0)body+='<line x1="0" x2="'+n+'" y1="'+f1(LH*L)+'" y2="'+f1(LH*L)+'" stroke="rgba(0,0,0,.25)" stroke-width="1" vector-effect="non-scaling-stroke"/>';}
  return '<svg class="wv" viewBox="0 0 '+n+' 100" preserveAspectRatio="none" aria-hidden="true" fill="'+fill+'">'+body+(clip?'<g fill="#ff3b30">'+clip+'</g>':'')+'</svg>';}
export function film(m){var c=(m&&m.col)||['#555','#444'];return 'background:repeating-linear-gradient(90deg,'+c[0]+' 0 46px,'+c[1]+' 46px 92px)';}
export function filmStyle(m){if(m&&m.thumb)return 'background:url('+m.thumb+') left center / auto 100% repeat-x,'+((m.col||['#555'])[0]);return film(m);}

/* 共通部品 */
export function ph(t,x){return '<div class="ph"><span class="t">'+t+'</span>'+(x||'')+'</div>';}
export function btn(label,act,v,cls,aria,style){return '<button class="b'+(cls?' '+cls:'')+'"'+(act?A(act,v):'')+(aria?' aria-label="'+h(aria)+'"':'')+(style?' style="'+style+'"':'')+'>'+label+'</button>';}
export function ibtn(icon,label,act,cls){return '<button class="ib'+(cls?' '+cls:'')+'" aria-label="'+label+'" title="'+label+'"'+(act?A(act):'')+'>'+ic(icon)+'</button>';}
export function chip(t,c){return '<span class="chip '+c+'">'+h(t)+'</span>';}
export function stl(t,c){return '<span class="stl '+c.replace('c-','s-')+'">'+h(t)+'</span>';}
export function tabs(items,cur,act,label){return '<div class="tabs" role="tablist" aria-label="'+label+'">'+items.map(function(t){return '<button role="tab" aria-selected="'+(t[0]===cur)+'"'+A(act,t[0])+'>'+h(t[1])+'</button>';}).join('')+'</div>';}
export function kv(k,v,cls){return '<div class="kv"><span>'+k+'</span><span'+(cls?' class="'+cls+'"':'')+'>'+v+'</span></div>';}
export function sel(label,opts,cur,style,key){if(opts.indexOf(cur)<0)opts=[cur].concat(opts);return '<select class="inp" aria-label="'+h(label)+'"'+(key?' data-in="'+key+'"':'')+(style?' style="'+style+'"':'')+'>'+opts.map(function(o){return '<option'+(o===cur?' selected':'')+'>'+h(o)+'</option>';}).join('')+'</select>';}
export function prop(p){return '<div class="pr"><button class="kf" aria-label="'+h(p[0])+'のキーフレーム" aria-pressed="'+!!p[3]+'">'+diamond(p[3])+'</button><span class="t2">'+h(p[0])+'</span>'+
  '<div class="slr" style="--p:'+p[1]+'%"><i style="left:'+p[1]+'%"></i></div><span class="stp"><button aria-label="減らす '+h(p[0])+'">'+TRI.l+'</button><button aria-label="増やす '+h(p[0])+'">'+TRI.r+'</button></span><span class="v">'+h(p[2])+'</span></div>';}
export function fsec(key,title,on,body,fx){var o=!!S.open[key]&&!!body;return '<div class="fs"><div class="h"><button class="tg" aria-expanded="'+o+'"'+A('sec',key)+'>'+(o?TRI.d:TRI.rr)+(fx?'<span class="fxb">fx</span>':'')+h(title)+'</button>'+
  (on!==null?'<input type="checkbox"'+(on?' checked':'')+' aria-label="'+h(title)+'を有効">':'')+'</div>'+(o?'<div class="bd">'+body+'</div>':'')+'</div>';}
export function transport(key,btns,end){return '<div class="tp"><span class="tc" data-time="'+key+'">'+tc(S.t[key])+'</span><span class="mid">'+btns+'</span><span class="end">'+(end||'')+'</span></div>';}
export function playBtn(on){return '<button class="ib play'+(on?' on':'')+'" aria-label="'+(on?'一時停止':'再生')+'" title="再生／一時停止（スペース）"'+A('play')+'>'+ic(on?'pause':'play')+'</button>';}
export function playing(){return S.page==='cut'?SRC.playing:E.playing;}

/* 読み込んだときの準備。元のファイルの順番を守るため、main.ts が順に呼ぶ */
export function init(){
I={
  ezLin:'<path d="M4 20 20 4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',ezBez:'<path d="M4 20C14 20 10 4 20 4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',ezHold:'<path d="M4 20h9V4h7" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',ezIn:'<path d="M4 20C15 20 20 12 20 4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',ezOut:'<path d="M4 20C4 12 9 4 20 4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
  zin:'<path d="M10 3a7 7 0 015.6 11.2l5 5-1.4 1.4-5-5A7 7 0 1110 3zm0 2a5 5 0 100 10 5 5 0 000-10zm-1 2h2v2h2v2h-2v2H9v-2H7V9h2z"/>',zout:'<path d="M10 3a7 7 0 015.6 11.2l5 5-1.4 1.4-5-5A7 7 0 1110 3zm0 2a5 5 0 100 10 5 5 0 000-10zM7 9h6v2H7z"/>',zfit:'<path d="M3 3h6v2H5v4H3zm12 0h6v6h-2V5h-4zM3 15h2v4h4v2H3zm16 0h2v6h-6v-2h4z"/>',
  env:'<path d="M2 18.5l6.2-8.3 5 3.6L20.6 4l1.6 1.2-8.6 11.2-5-3.6-5 6.8z"/><circle cx="8.2" cy="10.2" r="2.4"/><circle cx="13.2" cy="13.8" r="2.4"/><circle cx="20.4" cy="5" r="2.4"/>',rdel:'<path d="M2 4h2v16H2zm18 0h2v16h-2zM5 11h4V8l3.5 4L9 16v-3H5zm14 2h-4v3l-3.5-4L15 8v3h4z"/>',mute2:'<path d="M2 11h3v2H2zm17 0h3v2h-3zM6 6h1.6v12H6zm10.4 0H18v12h-1.6zM9 11.2h6v1.6H9z"/>',
  keep:'<path d="M3 4h5v2H5v12h3v2H3zm18 0h-5v2h3v12h-3v2h5zM9 8h6v8H9z"/>',fadeIn:'<path d="M3 19 21 5v14z"/>',fadeOut:'<path d="M3 5l18 14H3z"/>',
  norm:'<path d="M4 2h16v2H4zm0 18h16v2H4zM12 5l4 4h-3v6h3l-4 4-4-4h3V9H8z"/>',gain:'<path d="M3 9h4l5-4v14l-5-4H3zm12.5 3a4.5 4.5 0 00-2.5-4v8a4.5 4.5 0 002.5-4zM15 3.3v2.1a7 7 0 010 13.2v2.1a9 9 0 000-17.4z"/>',
  rev:'<path d="M8 6h8a5 5 0 010 10H9v-2h7a3 3 0 000-6H8v3L4 7l4-4z"/>',
  chevD:'<path d="M7.4 8.6 6 10l6 6 6-6-1.4-1.4-4.6 4.6z"/>',
  chevL:'<path d="M15.4 7.4 14 6l-6 6 6 6 1.4-1.4L10.8 12z"/>',chevR:'<path d="M8.6 7.4 10 6l6 6-6 6-1.4-1.4 4.6-4.6z"/>',
  list:'<path d="M4 6h2v2H4zm4 0h12v2H8zM4 11h2v2H4zm4 0h12v2H8zM4 16h2v2H4zm4 0h12v2H8z"/>',grid:'<path d="M4 4h4v4H4zm6 0h4v4h-4zm6 0h4v4h-4zM4 10h4v4H4zm6 0h4v4h-4zm6 0h4v4h-4zM4 16h4v4H4zm6 0h4v4h-4zm6 0h4v4h-4z"/>',gridL:'<path d="M4 4h7v7H4zm9 0h7v7h-7zM4 13h7v7H4zm9 0h7v7h-7z"/>',
  play:'<path d="M8 5v14l11-7z"/>',pause:'<path d="M7 5h4v14H7zM13 5h4v14h-4z"/>',stop:'<rect x="6" y="6" width="12" height="12"/>',rec:'<circle cx="12" cy="12" r="7"/>',
  prevCut:'<path d="M5 5h2v14H5zM19 5v14L9 12z"/>',nextCut:'<path d="M17 5h2v14h-2zM5 5v14l10-7z"/>',
  back:'<path d="M15 6v12l-8-6z"/>',fwd:'<path d="M9 6v12l8-6z"/>',toStart:'<path d="M6 5h2v14H6zM20 5v14L9 12z"/>',
  inPt:'<path d="M8 4h7v2h-5v12h5v2H8z"/>',outPt:'<path d="M16 4H9v2h5v12H9v2h7z"/>',
  loop:'<path d="M7 7h10v3l4-4-4-4v3H5v6h2zm10 10H7v-3l-4 4 4 4v-3h12v-6h-2z"/>',
  full:'<path d="M5 5h5v2H7v3H5zm9 0h5v5h-2V7h-3zM5 14h2v3h3v2H5zm12 0h2v5h-5v-2h3z"/>',
  select:'<path d="M6 3l12 9-5 1 3 6-2.5 1-3-6-4 3z"/>',split:'<path d="M11 3h2v18h-2zM4 7l5 5-5 5zM20 7l-5 5 5 5z"/>',
  trash:'<path d="M8 4h8l1 2h4v2H3V6h4zM5 9h14l-1 12H6z"/>',
  hand:'<path d="M9 11V5.5a1.5 1.5 0 013 0V10h1V4.5a1.5 1.5 0 013 0V10h1V6.5a1.5 1.5 0 013 0V15c0 4-3 7-7 7-3 0-5-1.5-6-4l-2-4a1.5 1.5 0 012.5-1.5L9 14z"/>',
  text:'<path d="M5 5h14v3h-5.5v11h-3V8H5z"/>',plus:'<path d="M11 5h2v6h6v2h-6v6h-2v-6H5v-2h6z"/>',film:'<path d="M4 4h16v16H4zM6 6v2h2V6zm10 0v2h2V6zM6 11v2h2v-2zm10 0v2h2v-2zM6 16v2h2v-2zm10 0v2h2v-2zM10 6v12h4V6z"/>',audioF:'<path d="M12 3v10.6A4 4 0 1 0 14 17V7h4V3z"/>',image:'<path d="M4 5h16v14H4zm2 2v8l3.5-4 2.5 3 3-4 3 5V7z"/>',file:'<path d="M6 2h8l5 5v15H6zm7 1.5V8h4.5z"/>',reload:'<path d="M17.6 6.4A8 8 0 1 0 20 12h-2a6 6 0 1 1-1.8-4.2L13 11h7V4z"/>',close:'<path d="M6.4 5 12 10.6 17.6 5 19 6.4 13.4 12 19 17.6 17.6 19 12 13.4 6.4 19 5 17.6 10.6 12 5 6.4z"/>'};
TRI={l:'<svg width="8" height="10" viewBox="0 0 8 10" fill="currentColor" aria-hidden="true"><polygon points="7,0 7,10 1,5"/></svg>',
         r:'<svg width="8" height="10" viewBox="0 0 8 10" fill="currentColor" aria-hidden="true"><polygon points="1,0 1,10 7,5"/></svg>',
         d:'<svg width="10" height="10" viewBox="0 0 8 10" fill="currentColor" aria-hidden="true"><polygon points="0,1 8,1 4,9"/></svg>',
         rr:'<svg width="10" height="10" viewBox="0 0 8 10" fill="currentColor" aria-hidden="true"><polygon points="1,0 7,5 1,10"/></svg>'};
}
