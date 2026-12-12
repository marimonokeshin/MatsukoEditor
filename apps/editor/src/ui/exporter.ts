// @ts-nocheck
import { setNoFade } from './fxExtra';
import { loadFont } from './titleStyles';
import { ps, seqWH } from './projectSettings';
import { numberIn } from '../core/silence';
// 画面本体（ブラウザ版から機械的に分けたもの）。型は少しずつ付けていく（docs/tauri-plan.md の M2）
import { D } from './data';
import { P, cEnd, progDur } from './project';
import { S } from './state';
import { hm, mmss, tc } from './util';
import { HOST, forDisk, projName } from './desktop';
import { E, NOPH, audioInit, clearTops, drawFrame, drawTitle, drawTitleClip, heads, setNoPh, sync, titleInfo } from './engine';
import { stopAll } from './source';
import { draw } from './render';
import { toast } from './menus';
import { cubesReady, exportLuts } from './colorGL';
import { hasKf } from '../core/keyframes';
import { hasSpeed, speedSegments } from '../core/speed';
import { fxEval, fxKfKeys } from './fxkf';
import { decoImages, needsOrder } from './deco';
import { colorOf } from '../core/color';
import { srcDims } from './tracking';
import { mixLufs } from './autoMix';
import { animDur, hasTitleAnim } from './titleAnim';
import { maskPreload, maskUnpin } from './segment';

/* ================================================================
   書き出し（canvas と Web Audio をそのまま録画する。実時間かかる）
   ================================================================ */
export var VM;
export var AM;
export function supported(list){if(HOST)return list;if(!window.MediaRecorder||!MediaRecorder.isTypeSupported)return [];var seen={},o=[];list.forEach(function(x){try{if(!seen[x[0]]&&MediaRecorder.isTypeSupported(x[1])){seen[x[0]]=1;o.push(x);}}catch(e){}});return o;}
/** 書き出すファイル名のもと：プロジェクト名（見本は「地元商店街」、名前のないブラウザ版は「無題のプロジェクト」）＋プリセットの後ろの部分（_最終版 など） */
export function defFile(p){var base=projName()||(P.sample?'地元商店街':'無題のプロジェクト');return String(p.file||'').replace(/^地元商店街/,base)||base;}
export function presetX(i){var p=D.presets[i],fm=supported(p.audio?AM:VM);return {fileAuto:true,file:defFile(p),res:p.res,fps:p.fps,br:p.br,au:p.au,audio:!!p.audio,fmt:fm.length?fm[0][0]:'—'};}
export function xFmt(){var L=supported(S.x.audio?AM:VM);for(var i=0;i<L.length;i++)if(L[i][0]===S.x.fmt)return L[i];return L[0]||null;}
export var num=numberIn;
export function xBits(){return {v:S.x.audio?0:num(S.x.br)*1e6,a:num(S.x.au)*1e3};}
export var X; /* 実行中の書き出し */
export function xNext(){if(X&&X.run)return;var j=S.queue.filter(function(q){return q.st==='wait';})[0];if(j)xStart(j);}
export function xStart(j){if(HOST)return deskStart(j);if(!P.clips.length){j.st='err';j.msg='タイムラインが空です';draw();return;}
  /* 人物の切り抜き・顔を隠すのマスクを、先に読んでおく */
  var pre=maskPreload(j.set.from||0,j.set.to!=null?j.set.to:progDur());
  if(pre){j.st='run';j.p=0;X={j:j,run:true,prep:true,paused:false};draw();pre.then(function(){if(!X||X.j!==j)return;if(X.cancel){maskUnpin();X=null;j.st='err';j.msg='中止しました';draw();xNext();return;}X=null;xStartWeb(j);});return;}
  xStartWeb(j);}
function xStartWeb(j){
  audioInit();if(!E.ctx){j.st='err';j.msg='このブラウザでは音声を扱えません';draw();return;}
  if(E.ctx.state==='suspended')E.ctx.resume();stopAll();
  /* ラウドネス合わせ：先にミックスのラウドネスを測ってから書き出す（xRunWeb） */
  if(j.set.lufs!=null&&!j.lufsDone){j.st='run';j.p=0;j.msg='ラウドネスを測っています…';X={j:j,run:true,prep:true};draw();
    mixLufs().then(function(now){var c=X&&X.cancel;X=null;j.lufsDone=true;j.msg='';if(c){j.st='err';j.msg='中止しました';draw();xNext();return;}
      j.lufsGain=isFinite(now)?Math.max(-20,Math.min(20,j.set.lufs-now)):0;xStartWeb(j);},function(){X=null;j.lufsDone=true;j.lufsGain=0;j.msg='';xStartWeb(j);});return;}
  /* 書き出しの音：ラウドネス合わせの音量と、−1 dB のリミッター（目標があるときだけ） */
  var set=j.set,cv=null,cx=null,tracks=[],dest=E.ctx.createMediaStreamDestination(),tap=E.ctx.createGain(),lim=null;
  tap.gain.value=Math.pow(10,(j.lufsGain||0)/20);E.out.connect(tap);
  if(set.lufs!=null){lim=E.ctx.createDynamicsCompressor();lim.threshold.value=-1;lim.knee.value=0;lim.ratio.value=20;lim.attack.value=0.001;lim.release.value=0.08;tap.connect(lim);lim.connect(dest);}else tap.connect(dest);
  if(!set.audio){var wh=set.res.split('×');cv=document.createElement('canvas');cv.width=+wh[0];cv.height=+wh[1];cx=cv.getContext('2d');drawFrame(cx,cv.width,cv.height,set.from||0);
    tracks=tracks.concat(cv.captureStream(set.fps).getVideoTracks());}
  tracks=tracks.concat(dest.stream.getAudioTracks());
  var rec;try{rec=new MediaRecorder(new MediaStream(tracks),{mimeType:set.mime,videoBitsPerSecond:set.v||undefined,audioBitsPerSecond:set.a});}catch(e){E.out.disconnect(tap);j.st='err';j.msg='この形式では書き出せません';draw();return;}
  var chunks=[];rec.ondataavailable=function(ev){if(ev.data&&ev.data.size)chunks.push(ev.data);};
  rec.onstop=function(){maskUnpin();E.out.disconnect(tap);E.mon.gain.value=1;if(X.cancel){j.st='err';j.msg='中止しました';}else{j.blob=new Blob(chunks,{type:set.mime.split(';')[0]});j.url=URL.createObjectURL(j.blob);j.st='done';j.at=hm();j.size=j.blob.size;toast('「'+j.n+'」の書き出しが終わりました');}
    X=null;sync(S.t.edit,false);draw();xNext();};
  E.mon.gain.value=0;clearTops();j.st='run';j.p=0;X={j:j,run:true,rec:rec,cv:cv,cx:cx,t:set.from||0,from:set.from||0,dur:set.to!=null?set.to:progDur(),paused:false};S.xplay=null;
  sync(X.t,false);draw();
  setTimeout(function(){if(!X||X.j!==j)return;rec.start(1000);X.last=performance.now();X.iv=setInterval(xTick,1000/set.fps);},400);}
export function xTick(){var x=X;if(!x)return;var now=performance.now();if(x.paused){x.last=now;return;}x.t+=(now-x.last)/1000;x.last=now;
  if(x.t>=x.dur){clearInterval(x.iv);x.t=x.dur;sync(x.dur,false);if(x.cx)drawFrame(x.cx,x.cv.width,x.cv.height,x.dur-0.001);x.run=false;setTimeout(function(){x.rec.stop();},150);return;}
  sync(x.t,true);if(x.cx)drawFrame(x.cx,x.cv.width,x.cv.height,x.t);x.j.p=(x.t-x.from)/Math.max(0.01,x.dur-x.from)*100;
  S.t.edit=x.t;[].forEach.call(document.querySelectorAll('canvas[data-prog]'),function(c){if(x.cv)c.getContext('2d').drawImage(x.cv,0,0,c.width,c.height);else drawFrame(c.getContext('2d'),c.width,c.height,x.t);});heads();
  var f=document.querySelector('[data-q="'+x.j.id+'"]'),tx=document.querySelector('[data-qt="'+x.j.id+'"]');if(f)f.style.width=x.j.p+'%';if(tx)tx.textContent=Math.round(x.j.p)+'%　残り約'+mmss(x.dur-x.t);}
export function xPause(){if(!X||X.prep)return;X.paused=!X.paused;if(X.paused){X.rec.pause();sync(X.t,false);X.j.st='pause';}else{X.rec.resume();X.j.st='run';}draw();}
export function xCancel(){if(!X)return;if(X.desk){HOST.export.cancel(X.j.id);return;}X.cancel=true;if(X.prep)return;clearInterval(X.iv);X.run=false;sync(X.t,false);try{X.rec.stop();}catch(e){}}
/* ---------- デスクトップ版：FFmpeg で書き出す（Rust の matsuko-core が組み立てる） ----------
   保存先は、キューに入れるときに選ぶ。一時停止はできない（中止して、やり直す） */
export function deskEnqueue(j,run){var ext=j.n.match(/\.([a-z0-9]+)$/i)[1];
  HOST.export.pick(j.n,ext).then(function(path){if(!path)return;j.out=path;j.n=path.split(/[\\/]/).pop();S.queue.push(j);draw();
    if(!run)return toast('キューに追加しました');if(X&&X.run)toast('現在の書き出しが完了したら開始します');else xStart(j);}).catch(function(e){toast(String(e));});}
/* テロップを、プレビューと同じ描き方で PNG にする。クレジット（流れる文字）は文字の部分だけ */
/* フレームレートの数（29.97 は 30000/1001。書き出しの Fps と同じ） */
export function fpsNum(v){var f=parseFloat(v)||30;return Math.abs(f-29.97)<0.01?30000/1001:Math.abs(f-59.94)<0.01?60000/1001:Math.abs(f-23.976)<0.01?24000/1001:f;}
export function titleImages(from,to,W,H,fps){var out=[];setNoPh(true);setNoFade(true);try{P.clips.forEach(function(c){if(c.type!=='title'||(c.st!=='shape'&&!String(c.label||'').trim())||cEnd(c)<=from||c.start>=to)return;
    var ti=titleInfo(c),cv=document.createElement('canvas'),scroll=c.st==='credit';cv.width=W;
    if(scroll){var sz={'小':.042,'中':.055,'大':.075}[c.sz||'中']||.055,lh=(c.fsz?Math.max(4,Math.round(H*c.fsz/1080)):Math.round(H*sz))*((c.lh||135)/100),bh=lh*String(c.label||'').split('\n').length;
      cv.height=Math.max(2,Math.ceil(bh));drawTitle(cv.getContext('2d'),W,H,ti,ti.t+ti.d*H/(H+bh));}
    /* 位置・拡大率・回転・不透明度も画像に入れる。キーフレームで動くテロップは動きなしで描き、FFmpeg がフレームごとに動かす */
    else{cv.height=H;
      /* エフェクト・文字サイズのキーフレーム（fxkf.ts）は残し、動きのキーフレームだけ外す（動きは FFmpeg が付ける） */
      var xk=fxKfKeys(c),kf2=null;if(xk.length){kf2={};xk.forEach(function(k){kf2[k]=c.kf[k];});}
      var cc=hasKf(c)?Object.assign({},c,{x:0,y:0,scale:100,rot:0,op:100,kf:kf2}):c,an=hasTitleAnim(c),d=an?animDur(c):[0,0,0];
      /* エフェクト・文字サイズが時間で変わるテロップは、クリップの全部のフレームを画像にする */
      if(xk.length){var fA=fpsNum(fps),a0=Math.round(c.start*fA),a1=Math.round(cEnd(c)*fA),all=[];
        for(var q=a0;q<a1;q++){var vq=document.createElement('canvas');vq.width=W;vq.height=H;drawTitleClip(vq.getContext('2d'),W,H,cc,q/fA);all.push(vq.toDataURL('image/png'));}
        drawTitleClip(cv.getContext('2d'),W,H,cc,c.start);
        out.push({clip:c.id,png:cv.toDataURL('image/png'),scroll:false,animIn:all,animOut:[]});return;}
      drawTitleClip(cv.getContext('2d'),W,H,cc,c.start+d[0]);
      /* 登場・退場のアニメーション：動いている間のフレームを 1 枚ずつ画像にする（フレームの位置は書き出しと同じく、クリップの頭・終わりのフレームから数える） */
      if(an){var f=fpsNum(fps),fs0=Math.round(c.start*f),fe=Math.round(cEnd(c)*f),ni=Math.round(d[0]*f),no=Math.round(d[1]*f),frame=function(tt){var v=document.createElement('canvas');v.width=W;v.height=H;drawTitleClip(v.getContext('2d'),W,H,cc,tt);return v.toDataURL('image/png');};
        var ai=[],ao=[];for(var i=0;i<ni;i++)ai.push(frame((fs0+i)/f));for(var j=0;j<no;j++)ao.push(frame((fe-no+j)/f));
        out.push({clip:c.id,png:cv.toDataURL('image/png'),scroll:false,animIn:ai,animOut:ao});return;}}
    out.push({clip:c.id,png:cv.toDataURL('image/png'),scroll:scroll});});}finally{setNoPh(false);setNoFade(false);}return out;}
/* ---------- 映像・画像のエフェクトのキーフレームを書き出しに入れる ----------
   エフェクトの値が変わるクリップを、値が同じあいだごとの短いクリップに分け、それぞれにその時刻の値を入れる。
   分けたクリップは同じ素材の続きなので、つなぐと元と同じ映像になる（動きのキーフレームは素材の秒なので、そのまま使える）。
   分ける数は最大 150（それより細かく変わるときは、何フレームかごとに値を変える） */
export function splitFxClips(clips,fps){var f=fpsNum(fps),out=[];
  /* 追跡のキーフレーム（trX など）は絵を変えないので、区切らない */
  clips.forEach(function(c){var keys=c.type==='media'?fxKfKeys(c).filter(function(k){return !/^tr[XYSR]$/.test(k)&&k!=='spd';}):[];if(!keys.length){out.push(c);return;}
    var a0=Math.round(c.start*f),a1=Math.max(a0+1,Math.round(cEnd(c)*f)),n=a1-a0,step=Math.max(1,Math.ceil(n/150)),segs=[];
    for(var q=a0;q<a1;q+=step){var T=(q+step/2)/f,e=fxEval(c,Math.min(T,cEnd(c)-1e-6)),v=keys.map(function(k){var i=k.indexOf('/'),x=i<0?e[k]:(e.fxx&&e.fxx[k.slice(0,i)]||{})[k.slice(i+1)];return +(+x).toFixed(2);}),sig=v.join(',');
      var last=segs[segs.length-1];if(last&&last.sig===sig)last.b=Math.min(a1,q+step);else segs.push({a:q,b:Math.min(a1,q+step),sig:sig,v:v});}
    var motion={};if(c.kf)Object.keys(c.kf).forEach(function(k){if(keys.indexOf(k)<0)motion[k]=c.kf[k];});
    segs.forEach(function(g,i){var t0=i?g.a/f:c.start,t1=i===segs.length-1?cEnd(c):g.b/f,o=JSON.parse(JSON.stringify(c));
      keys.forEach(function(k,j){var i=k.indexOf('/');if(i<0)o[k]=g.v[j];else if(o.fxx&&o.fxx[k.slice(0,i)])o.fxx[k.slice(0,i)][k.slice(i+1)]=g.v[j];});o.kf=Object.keys(motion).length?JSON.parse(JSON.stringify(motion)):undefined;if(!o.kf)delete o.kf;
      o.id=c.id+'~s'+i;o.start=t0;o.in=c.in+(t0-c.start);o.out=c.in+(t1-c.start);if(c.rate)o.ms=+((c.ms!=null?c.ms:c.in)+(o.in-c.in)*c.rate).toFixed(6);
      if(i)delete o.fin,delete o.xin;if(i<segs.length-1)delete o.fout;out.push(o);});});
  return out;}
/* ---------- 再生速度（core/speed.ts）を書き出しに入れる ----------
   速さの変わるクリップを、速さが一定の短いクリップに分け、それぞれに in のときの素材の秒（ms）と速さ（rate）を入れる */
export function splitSpeedClips(clips,fps){var out=[];
  clips.forEach(function(c){if(c.type!=='media'||!hasSpeed(c)){out.push(c);return;}
    var g=speedSegments(c,fpsNum(fps));
    g.forEach(function(q,i){var o=JSON.parse(JSON.stringify(c));if(g.length>1)o.id=c.id+'~v'+i;o.start=c.start+(q[0]-c.in);o.in=q[0];o.out=q[1];o.ms=+q[2].toFixed(6);o.rate=+q[3].toFixed(6);
      delete o.spd;delete o.sa;if(o.kf){delete o.kf.spd;if(!Object.keys(o.kf).length)delete o.kf;}
      if(i)delete o.fin,delete o.xin,delete o.xa;if(i<g.length-1)delete o.fout;out.push(o);});});
  return out;}
export function deskStart(j){var set=j.set,wh=set.res.split('×'),W=+wh[0]||1920,H=+wh[1]||1080,to=set.to!=null?set.to:progDur();
  var proj=forDisk(),SP=splitSpeedClips(P.clips,set.fps),CL=set.audio?SP:splitFxClips(SP,set.fps);proj.clips=JSON.parse(JSON.stringify(CL));
  var req={id:j.id,out:j.out,project:proj,titles:[],width:W,height:H,fps:String(set.fps),from:set.from||0,to:to,audioOnly:!!set.audio,videoBitrate:Math.round(set.v||8e6),audioBitrate:Math.round(set.a||192e3),audioRate:ps().ar,lufs:set.lufs!=null?set.lufs:null};
  j.st='run';j.p=0;j.t0=Date.now();X={j:j,run:true,desk:true};draw();
  /* テロップのフォントを読み込んでから画像にする（読み込む前だと、ほかのフォントで描かれてしまう） */
  /* 色補正の LUT（プレビューと同じもの。読み込んだ LUT は読み終えてから） */
  var inRange=CL.filter(function(c){return cEnd(c)>(set.from||0)&&c.start<to;});
  Promise.all(P.clips.filter(function(c){return c.type==='title';}).map(function(c){return loadFont(c.font,c.weight);}).concat([set.audio?null:cubesReady(inRange)])).then(function(){req.titles=set.audio?[]:titleImages(set.from||0,to,W,H,set.fps);req.luts=set.audio?[]:exportLuts(inRange);
    /* スタイルの重ねる絵・見える範囲（書き出しの画面に合わせた 100% の大きさ。プレビューと同じ描き方） */
    req.decos=set.audio?[]:inRange.filter(function(c){return c.type==='media'&&needsOrder(c);}).map(function(c){var d=srcDims(c),s0=Math.min(W/d[0],H/d[1]),o=decoImages(c,d[0]*s0,d[1]*s0,H/1080,!!colorOf(c));o.clip=c.id;return o;});return HOST.export.start(req);}).catch(function(e){j.st='err';j.msg=String(e);X=null;draw();xNext();});}
/* 進み具合・結果（"export-job"） */
export function deskEvent(e){var j=S.queue.filter(function(q){return q.id===e.id;})[0];if(!j)return;var d=e.data||{};
  if(e.state==='progress'){j.p=e.p*100;var f=document.querySelector('[data-q="'+j.id+'"]'),tx=document.querySelector('[data-qt="'+j.id+'"]'),el=(Date.now()-j.t0)/1000;
    if(f)f.style.width=j.p+'%';if(tx)tx.textContent=Math.round(j.p)+'%'+(e.p>0.03?'　残り約'+mmss(el*(1-e.p)/e.p):'');return;}
  if(e.state==='done'){j.st='done';j.p=100;j.at=hm();j.size=d.size;j.out=d.out;j.url=HOST.media.url(d.out);j.secs=d.elapsed;toast('「'+j.n+'」の書き出しが終わりました（'+mmss(d.elapsed)+'）');}
  else{j.st='err';j.msg=d.message||'失敗しました';}
  if(X&&X.j===j)X=null;draw();xNext();}
export var DL;
export function saveJob(j){if(!j||!j.blob)return;
  if(HOST){var ext=(j.n.match(/\.([a-z0-9]+)$/i)||[0,'mp4'])[1];HOST.saveFile(j.n,ext,j.blob).then(function(ok){if(ok)toast('保存しました');}).catch(function(e){toast('保存できませんでした：'+e);});return;}
  if(DL){DL.save({filename:j.n,data:j.blob}).then(function(r){if(r&&r.status==='saved')toast('保存しました');}).catch(function(e){var c=e&&e.code;if(c==='declined')return;toast(c==='rejected_extension'?'この形式は保存できません':c==='rate_limited'?'しばらく待ってから再度実行してください':'このページでは保存できませんでした');});return;}
  var a=document.createElement('a');a.href=j.url;a.download=j.n;document.body.appendChild(a);a.click();a.remove();}

/* 読み込んだときの準備。元のファイルの順番を守るため、main.ts が順に呼ぶ */
export function init(){
VM=[['MP4（H.264）','video/mp4;codecs=avc1.640028,mp4a.40.2','mp4'],['MP4（H.264）','video/mp4;codecs=avc1.42E01E,mp4a.40.2','mp4'],['MP4（H.264）','video/mp4;codecs=avc1,mp4a.40.2','mp4'],['MP4','video/mp4','mp4'],['WebM（VP9）','video/webm;codecs=vp9,opus','webm'],['WebM（VP8）','video/webm;codecs=vp8,opus','webm'],['WebM','video/webm','webm']];
AM=[['MP4（AAC 音声）','audio/mp4','mp4'],['WebM（Opus 音声）','audio/webm;codecs=opus','webm'],['WebM（音声）','audio/webm','webm']];
X=null;
DL=null;
if(HOST){VM=[['MP4（H.264・AAC）','ffmpeg','mp4']];AM=[['M4A（AAC 音声）','ffmpeg','m4a']];HOST.export.onJob(deskEvent);}
try{if(window.claude&&typeof window.claude.use==='function')window.claude.use('downloads').then(function(d){DL=d;}).catch(function(){});}catch(e){}
}

/* ---------- 今のフレームを画像（PNG）で書き出す ----------
   再生ヘッドの位置の 1 フレームを、シーケンスの大きさ（プロジェクト設定の解像度）で描いて保存する。
   空のテロップの「テキストを入力」は出さない */
export function exportFrame(){
  try{
    var wh=seqWH(),W=wh[0],H=wh[1],cv=document.createElement('canvas');cv.width=W;cv.height=H;
    var was=NOPH;setNoPh(true);try{drawFrame(cv.getContext('2d'),W,H,S.t.edit,null);}finally{setNoPh(was);}
    var name=(projName()||(P.sample?D.title:'')||'フレーム').replace(/[\\/:*?"<>|]/g,'_')+'_'+tc(S.t.edit).replace(/:/g,'-')+'.png';
    cv.toBlob(function(b){if(!b)return toast('画像にできませんでした');saveJob({n:name,blob:b,url:URL.createObjectURL(b)});},'image/png');
  }catch(e){toast('画像にできませんでした：'+(e&&e.message||e));}}
