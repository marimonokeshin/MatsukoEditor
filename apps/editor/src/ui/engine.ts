// @ts-nocheck
import { drawLookText, loadFont, titleFont } from './titleStyles';
import { TRANSITION_DEFAULT_D, mixTransition, transitionById } from './transitions';
// 画面本体（ブラウザ版から機械的に分けたもの）。型は少しずつ付けていく（docs/tauri-plan.md の M2）
import { C, M, P, T, cEnd, cLen, fadeAt, progDur, vTracks } from './project';
import { S } from './state';
import { tc } from './util';
import { HOST } from './desktop';
import { bufFor, bufOn, bufPlay, stopOtherSrc } from './audioBuf';
import { clipLin, revBuf, xfMap } from './clipEdit';
import { syncPlayBtn } from './source';
import { naFollow, naOn, naPlay, naStop, naSync } from './nativeAudio';
import { fxInit, mixAt, trackIn, webMeterReset } from './webMix';
import { X } from './exporter';
import { toast } from './menus';
import { PREF } from './prefs';
import { frameSec } from './projectSettings';
import { colorOf } from '../core/color';
import { colorize, fxOf, process, setCubeLoaded } from './colorGL';
import { valueAt } from '../core/keyframes';
import { hasSpeed, mediaAt, rateAt } from '../core/speed';
import { transView } from '../core/transObj';
import { blendOp } from '../core/blend';
import { fadeOp } from './fxExtra';
import { fxEval } from './fxkf';
import { activeOrder, applyUnit, baseOf, paramsOf, shadowPad, borderPad, rsScale } from './deco';
import { CHAR_KINDS, animAt, blockAnim, boxAlpha, charAnim } from './titleAnim';
import { drawShape, shapeRect } from './shapes';

/* ================================================================
   再生エンジン：映像トラックを下から重ねて canvas に描き、音声トラックの音を Web Audio に通す。
   要素（video / audio）はクリップごとに作り、再生位置の近くのものだけを残す。
   ================================================================ */
export var E;
export function audioInit(){if(E.ctx)return;try{var AC=window.AudioContext||window.webkitAudioContext;E.ctx=new AC();E.master=E.ctx.createGain();E.out=E.ctx.createGain();E.mon=E.ctx.createGain();E.master.connect(E.out);E.out.connect(E.mon);E.mon.connect(E.ctx.destination);fxInit();
  Object.keys(E.els).forEach(function(id){route(E.els[id]);});}catch(e){E.ctx=null;}}
export function route(e){if(!E.ctx||e._routed||!e._audio)return;try{var s=E.ctx.createMediaElementSource(e),g=E.ctx.createGain();s.connect(g);g.connect(E.master);e._g=g;e._routed=1;}catch(x){}}
/* ブラウザ版のミキサー：クリップの音を、そのトラックの入り口へ（webMix.ts） */
export function routeTo(e,tr){if(!e._g||e._tr===tr)return;var d=trackIn(tr);if(!d)return;try{e._g.disconnect();}catch(x){}e._g.connect(d);e._tr=tr;}
export function imgFor(m){var e=E.imgs[m.id];if(!e||e._src!==m.url){e=new Image();if(HOST)e.crossOrigin='anonymous';e.onload=function(){clearFxCache();redrawProg();};e._src=m.url;e.src=m.url;E.imgs[m.id]=e;}return e;}
/* iPad・iPhone の Safari は、指で触った瞬間（タップ・キー）に再生した audio 要素しか、あとから音を出せない。
   触ったときに無音を鳴らした audio 要素をいくつか用意しておき、音声のクリップにはそれを使い回す */
export var IOS=/iP(ad|hone|od)/.test(navigator.userAgent)||(/Macintosh/.test(navigator.userAgent)&&navigator.maxTouchPoints>1);
var APOOL=[],SILENT=null;
function silentWav(){var n=800,b=new ArrayBuffer(44+n*2),v=new DataView(b),w=function(o,t){for(var i=0;i<t.length;i++)v.setUint8(o+i,t.charCodeAt(i));};
  w(0,'RIFF');v.setUint32(4,36+n*2,true);w(8,'WAVE');w(12,'fmt ');v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,1,true);v.setUint32(24,8000,true);v.setUint32(28,16000,true);v.setUint16(32,2,true);v.setUint16(34,16,true);w(36,'data');v.setUint32(40,n*2,true);
  return URL.createObjectURL(new Blob([b],{type:'audio/wav'}));}
export function unlockAudio(){if(!IOS||APOOL.length>=8)return;SILENT=SILENT||silentWav();
  while(APOOL.length<8){var a=document.createElement('audio');a.playsInline=true;a.src=SILENT;a._pooled=1;(function(a){a.addEventListener('error',function(){if(a._m)playErr(a._m,a);});try{var p=a.play();if(p&&p.then)p.then(function(){a.pause();}).catch(function(){});else a.pause();}catch(x){}})(a);APOOL.push(a);}}
export function elFor(c,m,audio){var e=E.els[c.id];if(e&&e._src===m.url&&!!e._audio===audio)return e;if(e)dropEl(c.id);
  if(audio&&APOOL.length){e=APOOL.pop();e.preload='auto';e.src=m.url;e._src=m.url;e._audio=true;e._m=m;route(e);E.els[c.id]=e;return e;}
  e=document.createElement(audio?'audio':'video');if(HOST)e.crossOrigin='anonymous';e.preload='auto';e.playsInline=true;e.src=m.url;e._src=m.url;e._audio=audio;
  if(!audio){e.muted=true;var ok=function(){if(!E.playing)E.idle.fresh=(E.idle.fresh||0)+1;if(!E.playing&&e.readyState>=2&&e.videoWidth&&E.els[c.id]===e)keepFrame(c.id,e,e.videoWidth,e.videoHeight);seekNext(e);idleRedraw();};e.addEventListener('seeked',ok);e.addEventListener('loadeddata',ok);}else route(e);
  e.addEventListener('error',function(){playErr(m,e);});
  E.els[c.id]=e;return e;}
/* 再生できなかった素材は、1回だけ知らせる（デスクトップ版の Linux で GStreamer のプラグインが足りないときなど） */
export var PLAYERR;
export function playErr(m,e){if(!m||!e.error||PLAYERR[m.id+'|'+m.url])return;PLAYERR[m.id+'|'+m.url]=1;var c=e.error.code;
  toast('「'+m.n+'」を再生できませんでした'+(c===4?'（この形式を再生する機能がありません'+(HOST&&/Linux/.test(navigator.userAgent)?'。gstreamer1.0-libav をインストールしてください':'')+'）':c===2?'（ファイルを読めませんでした）':'（'+(e.error.message||'コード '+c)+'）'));}
/* 止まっているときの位置合わせ（トラックバーを動かしているとき）。
   位置を変えるたびに読み込みをやり直すと、いつまでも絵が出ないので、前の位置合わせが終わるまで待ち、
   終わったら（seeked）、その間に来た最後の位置へ合わせる */
export function seekTo(e,lt){e._want=lt;if(e.seeking||e.readyState<1)return;if(Math.abs(e.currentTime-lt)>0.02){try{e.currentTime=lt;}catch(x){}}}
export function seekNext(e){if(E.playing||e._want==null||e.seeking)return;if(Math.abs(e.currentTime-e._want)>0.02){try{e.currentTime=e._want;}catch(x){}}}
export function dropEl(id){delete E.last[id];var e=E.els[id];if(!e)return;try{e.pause();e.removeAttribute('src');e.load&&e.load();}catch(x){}delete E.els[id];if(e._pooled&&APOOL.length<12){e._m=null;e._src=null;if(e._g)e._g.gain.value=0;APOOL.push(e);}}
export function dbLin(db){return Math.pow(10,(db||0)/20);}
export function audible(tr){if(tr.mute)return false;var so=P.tracks.some(function(t){return t.kind==='a'&&t.solo;});return !so||!!tr.solo;}
/* 時刻 t に映る・鳴るクリップの素材を、その位置に合わせる。少し先のクリップは準備しておく */
/* トランジション：つなぎ目の後ろのクリップ b の xin（種類と長さ）と、その直前に同じトラックで終わるクリップ a の組。
   つなぎ目を中心に d 秒（2 つのクリップの短いほうの長さまで）。E.prevTr はテロップタブのトランジションにマウスを乗せたときの試し表示 */
export function trPairs(){var out=[],pv=E.prevTr;
  P.clips.forEach(function(b){if(b.type!=='media')return;var x=pv&&pv.bid===b.id?pv:b.xin;if(!x||!transitionById(x.k))return;var tr=T(b.tr);if(!tr||tr.kind!=='v')return;
    var a=P.clips.filter(function(c){return c!==b&&c.tr===b.tr&&c.type==='media'&&Math.abs(cEnd(c)-b.start)<1e-3;})[0];if(!a)return;
    var d=Math.max(0.05,Math.min(x.d||TRANSITION_DEFAULT_D,cLen(a),cLen(b)));out.push({a:a,b:b,k:x.k,d:d,w0:b.start-d/2,w1:b.start+d/2,tr:b.tr});});
  return out;}
export function pairAt(t,trid){var L=trPairs();for(var i=0;i<L.length;i++){var q=L[i];if((!trid||q.tr===trid)&&t>=q.w0-1e-9&&t<q.w1)return q;}return null;}
/* 素材の中の位置（素材の長さの中に収める） */
function srcClamp(m,lt){return Math.max(0,Math.min((m.d||1e9)-0.04,lt));}
/* 再生中のずれ直し。
   音声の要素は、位置を合わせ直したり再生の速さを変えたりすると、そのたびに音が途切れる（iPad・Mac の Safari は特に）。
   そこで、鳴っている音声を時計の基準にして、映像と再生ヘッドのほうを音に合わせる。音声の要素には、ずれが 1 秒を超えたとき以外さわらない。
   currentTime は細かく動かないことがある（Safari）ので、ずれはならして（ema）見る */
function driftFix(e,lt,master,base){base=base||1;var now=performance.now();
  /* 再生速度（core/speed.ts）：要素の速さをクリップの速さにする */
  if((e._audio||e.seeking||e._grace&&now<e._grace)&&Math.abs(e.playbackRate-base)>0.005){try{e.playbackRate=base;}catch(x){}}if(e.seeking||e.paused||e._grace&&now<e._grace){e._ema=null;return;}
  var d=lt-e.currentTime;e._ema=e._ema==null?d:e._ema*0.85+d*0.15;var ad=Math.abs(e._ema);
  var seek=function(){try{e.currentTime=lt;}catch(x){}e._grace=now+1000;e._ema=null;};
  if(e._audio){if(ad>1){seek();return;}
    /* 時計の基準の音声：時計（E.t0）をずらして、音のほうに合わせる */
    if(master){if(ad>0.04&&E.playing){E.t0+=e._ema*1000;e._ema=null;}return;}
    /* ほかの音声：大きくずれたときだけ合わせ直す */
    if(ad>0.35)seek();return;}
  /* 映像（音は出ない）：大きなずれは合わせ直し、小さなずれは速さを少し変えて追いつかせる */
  if(ad>0.5){seek();if(e.playbackRate!==base)e.playbackRate=base;return;}
  var r=base*(ad<0.04?1:e._ema>0?1.05:0.95);if(e.playbackRate!==r){try{e.playbackRate=r;}catch(x){}}}
export function sync(t,play){var want={},near=[];
  P.clips.forEach(function(c){if(c.type!=='media')return;var m=M(c.m),tr=T(c.tr);if(!m||!m.url||m.loading||m.k==='画像'||!tr)return;
    var s=c.start,e=cEnd(c),a=tr.kind==='a';if(a?!audible(tr)||naOn():(m.k!=='映像'||tr.hide))return;
    /* 音のクロスフェード（段階 4）：前のクリップは終わりより後ろまで、後ろのクリップは頭より前から鳴らす */
    var xf=a&&xfMap()[c.id];if(xf){s-=xf.xh;e+=xf.xt;}
    if(t>=s-1e-6&&t<e)want[c.id]={c:c,m:m,a:a,lt:mediaAt(c,c.in+(t-c.start)),r:rateAt(c,c.in+(t-c.start))};else if(s>t&&s-t<1.5)want[c.id]={c:c,m:m,a:a,lt:mediaAt(c,c.in),pre:1};
    /* 止まっているとき（トラックバーを動かしているとき）は、前後の映像のクリップも用意しておく（入ったときにすぐ絵が出るように） */
    else if(!play&&!a&&(s>t&&s-t<20||e<=t&&t-e<20))near.push({c:c,m:m,a:a,lt:mediaAt(c,s>t?c.in:Math.max(c.in,c.in+(e-s)-0.05)),pre:1,d:s>t?s-t:t-e});});
  near.sort(function(x,y){return x.d-y.d;}).slice(0,4).forEach(function(w){want[w.c.id]=w;});
  /* トランジションの間は、前のクリップは終わりより後ろまで、後ろのクリップは頭より前から映す */
  trPairs().forEach(function(q){if(t<q.w0-1e-9||t>=q.w1)return;var tr=T(q.tr);if(!tr||tr.hide)return;
    [q.a,q.b].forEach(function(c){var m=M(c.m);if(!m||!m.url||m.loading||m.k!=='映像')return;var raw=mediaAt(c,c.in+(t-c.start)),lt=srcClamp(m,raw);
      /* 素材の外（頭より前・終わりより後ろ）は、端の絵で止めておく */
      want[c.id]={c:c,m:m,a:false,lt:lt,pre:Math.abs(lt-raw)>1e-3?1:0};});});
  /* トランジションのオブジェクトの間も同じ：A は終わりより後ろまで、B は頭より前から */
  var to=transAt(t);if(to){var s0=to.c.start,e0=cEnd(to.c),bl={};to.L.slice(to.ti+1).forEach(function(x){if(!x.hide)bl[x.id]=1;});
    P.clips.forEach(function(c0){if(c0.type!=='media'||!bl[c0.tr])return;var m=M(c0.m);if(!m||!m.url||m.loading||m.k!=='映像')return;
      var c=transView(c0,s0,e0,'b')||transView(c0,s0,e0,'a');if(!c||t<c.start-1e-9||t>=cEnd(c))return;var raw=mediaAt(c,c.in+(t-c.start)),lt=srcClamp(m,raw);
      want[c0.id]={c:c0,m:m,a:false,lt:lt,pre:Math.abs(lt-raw)>1e-3?1:0};});}
  var master=null,srcKeep={},ctxOn=!!(E.ctx&&E.ctx.state==='running');
  /* ブラウザ版：音声のクリップの素材を、前もってデコードしておく（audioBuf.ts） */
  if(bufOn())P.clips.forEach(function(c){var tr=c.type==='media'&&T(c.tr);if(tr&&tr.kind==='a'){var m=M(c.m);if(m)bufFor(m);}});
  Object.keys(want).forEach(function(id){var w=want[id];
    /* デコード済みの音声は、audio 要素を使わず Web Audio で鳴らす（止まっているときは何もしない） */
    if(w.a&&bufOn()&&!hasSpeed(w.c)){var ab=bufFor(w.m);if(ab&&(!play||ctxOn)){if(E.els[id])dropEl(id);if(play&&!w.pre){
      /* 逆再生：逆さにした音の、同じ範囲を前から読む */
      var lt=w.lt;if(w.c.rev){ab=revBuf(ab,E.ctx);lt=ab.duration-(mediaAt(w.c,w.c.in)+mediaAt(w.c,w.c.out)-lt);}
      bufPlay(w.c,ab,lt,clipLin(w.c,t-w.c.start));srcKeep[id]=1;master=master||'buf';}return;}}
    /* 逆再生は、デコードが済むまで鳴らさない */
    if(w.a&&w.c.rev)return;
    var e=elFor(w.c,w.m,w.a);if(w.a)routeTo(e,w.c.tr);
    /* 音量（dB）とフェード。再生中は少しなめらかに変える */
    if(w.a){var lin=w.pre?0:clipLin(w.c,t-w.c.start);if(e._g){var gg=e._g.gain;if(play&&E.ctx){try{gg.setTargetAtTime(lin,E.ctx.currentTime,0.015);}catch(x){gg.value=lin;}}else{if(gg.cancelScheduledValues&&E.ctx)gg.cancelScheduledValues(E.ctx.currentTime);gg.value=lin;}e.volume=1;}else e.volume=Math.min(1,lin);}
    if(w.pre){if(!e.paused)e.pause();if(Math.abs(e.currentTime-w.lt)>0.05&&!e.seeking){try{e.currentTime=w.lt;}catch(x){}}return;}
    if(!play){seekTo(e,w.lt);if(e.playbackRate!==1)e.playbackRate=1;e._ema=null;}else{e._want=null;var ms=w.a&&!master;if(ms)master=e;driftFix(e,w.lt,ms,w.r);}
    if(play&&e.paused){e._grace=performance.now()+800;var pr=e.play();if(pr&&pr.catch)pr.catch(function(){});}if(!play&&!e.paused)e.pause();});
  stopOtherSrc(srcKeep);
  if(E.ctx&&!naOn())mixAt(t,play);
  Object.keys(E.els).forEach(function(id){if(id in want)return;var e=E.els[id],c=C(id);if(!e.paused)e.pause();if(!c||Math.min(Math.abs(c.start-t),Math.abs(cEnd(c)-t))>30)dropEl(id);});}
/* E.idle：止まっているとき（トラックバーを動かしているときなど）に映像を描いた回数と、絵がなく「読み込み中」を出した回数（fb は代わりに前の絵・サムネイルを出した回数） */
/* 再生の様子（テストで途切れを数える）：frames 描いた回数、vframes 映像を描いた回数、blank 間に合わず描けなかった回数、
   stale 止まった映像を描いた回数、maxGap・slow 描く間隔の最大（ミリ秒）と 50 ミリ秒を超えた回数 */
/* 1フレームを描く：V1 から上へ重ねる。見本の素材は色の画面に名前を出す */
/* トランジションのオブジェクト（core/transObj.ts）：時刻 t に掛かっているもの（いちばん上のトラックのもの）。ti は vTracks() の中の位置 */
export function transAt(t){var L=vTracks();for(var i=0;i<L.length;i++){if(L[i].hide)continue;var id=L[i].id,c=P.clips.filter(function(x){return x.type==='trans'&&x.tr===id&&t>=x.start-1e-9&&t<cEnd(x)&&transitionById(x.tk);})[0];if(c)return {c:c,ti:i,L:L};}return null;}
export function drawFrame(cx,W,H,t,skip){cx.fillStyle='#000';cx.fillRect(0,0,W,H);
  var L=vTracks(),to=transAt(t);
  /* トランジションのオブジェクトの間は、それより下のトラック全体を、始まりの映像（A）から終わりの映像（B）へ切り替える */
  if(to){var s=to.c.start,e=cEnd(to.c),below=L.slice(to.ti+1),la=layer('ta',W,H),lb=layer('tb',W,H);
    drawTracks(la.getContext('2d'),W,H,t,skip,below,function(c){return transView(c,s,e,'a');});
    drawTracks(lb.getContext('2d'),W,H,t,skip,below,function(c){return transView(c,s,e,'b');});
    mixTransition(cx,to.c.tk,la,lb,(t-s)/Math.max(1e-6,e-s),W,H);L=L.slice(0,to.ti+1);}
  drawTracks(cx,W,H,t,skip,L,null);}
/* トラックを下から重ねる。view があれば、クリップをその形にして描く（トランジションのオブジェクトの A・B） */
function drawTracks(cx,W,H,t,skip,L,view){
  L.slice().reverse().forEach(function(tr){if(tr.hide)return;var q=view?null:pairAt(t,tr.id);if(q)drawPair(cx,W,H,q,t);
    P.clips.forEach(function(c0){if(c0.tr!==tr.id||c0.type==='trans')return;var c=view?view(c0):c0;if(!c||t<c.start-1e-9||t>=cEnd(c))return;if(q&&(c0===q.a||c0===q.b))return;if(skip&&skip[c.id])return;
    /* 合成モード：クリップを透明な層に描いてから、その合成のしかたで重ねる（書き出しの blend と同じ） */
    var bop=c.type!=='adj'&&blendOp(c.bm);if(bop){var bl=blendLayer(W,H),bx=bl.getContext('2d');if(c.type==='title')mbDraw(drawTitleClip,bx,W,H,c,t);else mbDraw(drawClip,bx,W,H,c,t);
      cx.save();cx.setTransform(1,0,0,1,0,0);cx.globalAlpha=1;cx.globalCompositeOperation=bop;cx.drawImage(bl,0,0);cx.restore();return;}
    if(c.type==='title')mbDraw(drawTitleClip,cx,W,H,c,t);
    else if(c.type==='adj')adjust(cx,W,H,c,t);else mbDraw(drawClip,cx,W,H,c,t);});});}
/* モーションブラー（c.mb：シャッター角 0〜360°）：動いているクリップは、1 フレームの 1/8 ごとの位置で描いたものを平均する。
   書き出し（matsuko-core の anim_chain）と同じ時刻：フレームの時刻を中心に、シャッター角の分だけ */
export var MB_SUB=8;
export function moving(c){var kf=c.kf||{};return ['x','y','scale','rot'].some(function(p){return kf[p]&&kf[p].length>1;});}
export function mbCount(c){return +c.mb>0&&moving(c)?Math.max(1,Math.min(MB_SUB,Math.round(MB_SUB*Math.min(360,+c.mb)/360))):1;}
var MBL={};
function mbDrawSafe(fn,cx,W,H,c,t,n){var fr=frameSec(),acc=mbCanvas('acc',W,H),ax=acc.getContext('2d'),one=mbCanvas('one',W,H),ox=one.getContext('2d'),tf=cx.getTransform();
  for(var j=0;j<n;j++){ox.setTransform(1,0,0,1,0,0);ox.clearRect(0,0,W,H);ox.setTransform(tf);fn(ox,W,H,c,t+(j-(n-1)/2)*fr/MB_SUB);ax.globalCompositeOperation='lighter';ax.globalAlpha=1/n;ax.drawImage(one,0,0);}
  cx.save();cx.setTransform(1,0,0,1,0,0);cx.drawImage(acc,0,0);cx.restore();}
function mbCanvas(k,W,H){var v=MBL[k]||(MBL[k]=document.createElement('canvas'));if(v.width!==W||v.height!==H){v.width=W;v.height=H;}var x=v.getContext('2d');x.setTransform(1,0,0,1,0,0);x.globalAlpha=1;x.globalCompositeOperation='source-over';x.clearRect(0,0,W,H);return v;}
export function mbDraw(fn,cx,W,H,c,t){var n=mbCount(c);if(n<2)return fn(cx,W,H,c,t);
  /* 登場・退場のアニメーションやクレジットのテロップは、文字・ふちを重ねて描くので、1 枚ずつ別の絵にしてから足す */
  if(c.type==='title'&&(c.tin||c.tout||c.st==='credit'))return mbDrawSafe(fn,cx,W,H,c,t,n);
  var fr=frameSec(),acc=mbCanvas('acc',W,H),ax=acc.getContext('2d'),tf=cx.getTransform();
  /* 1 枚ずつ、不透明度 1/n で足していく（lighter は色と不透明度をそのまま足すので、透明なところも含めて平均になる）。
     間に別の絵を挟まないので、画面の大きさの絵を描き写す回数が半分になる */
  for(var j=0;j<n;j++){ax.save();ax.setTransform(tf);ax.globalCompositeOperation='lighter';ax.globalAlpha=1/n;fn(ax,W,H,c,t+(j-(n-1)/2)*fr/MB_SUB);ax.restore();}
  cx.save();cx.setTransform(1,0,0,1,0,0);cx.drawImage(acc,0,0);cx.restore();}
/* トランジションの 1 フレーム：前と後ろのクリップを、それぞれ黒の上に描いてから切り替える（書き出しの xfade と同じ） */
var LAYER={};
function blendLayer(W,H){var c=LAYER.bm;if(!c){c=LAYER.bm=document.createElement('canvas');}if(c.width!==W||c.height!==H){c.width=W;c.height=H;}var x=c.getContext('2d');x.setTransform(1,0,0,1,0,0);x.clearRect(0,0,W,H);return c;}
function layer(k,W,H){var c=LAYER[k];if(!c){c=LAYER[k]=document.createElement('canvas');}if(c.width!==W||c.height!==H){c.width=W;c.height=H;}var x=c.getContext('2d');x.fillStyle='#000';x.fillRect(0,0,W,H);return c;}
export function drawPair(cx,W,H,q,t){var la=layer('a',W,H),lb=layer('b',W,H);drawClip(la.getContext('2d'),W,H,q.a,t);drawClip(lb.getContext('2d'),W,H,q.b,t);
  mixTransition(cx,q.k,la,lb,(t-q.w0)/q.d,W,H);}
/* 調整レイヤーの範囲に形があるか（楕円・回転・境界のぼかし・大きさのキーフレーム） */
/** 範囲の形がパス（点が 3 つ以上）か（書き出しの adj_path と同じ） */
export function adjPath(c){return !!c&&c.maskS==='path'&&!!c.maskP&&c.maskP.length>=3;}
/** パスの境目からの距離（px。内側は負）。u・v：範囲の中での位置（px）、hw・hh：幅・高さの半分（px）。書き出しの path_dist と同じ計算 */
export function pathDist(P0,u,v,hw,hh){var best=1e9,cr=0,n=P0.length,un=u/hw,vn=v/hh;
  for(var i=0;i<n;i++){var a=P0[i],b=P0[(i+1)%n],ex=b[0]-a[0],ey=b[1]-a[1],ax=a[0]*hw,ay=a[1]*hh,exp=ex*hw,eyp=ey*hh,l2=exp*exp+eyp*eyp,k=l2>1e-9?((u-ax)*exp+(v-ay)*eyp)/l2:0;k=k<0?0:k>1?1:k;
    var dx=u-ax-k*exp,dy=v-ay-k*eyp,dd=Math.sqrt(dx*dx+dy*dy);if(dd<best)best=dd;
    if(Math.abs(ey)>1e-9&&(a[1]>vn)!==(b[1]>vn)&&un<a[0]+(vn-a[1])*(ex/ey))cr++;}
  return cr%2?-best:best;}
export function adjShaped(c){var kf=c.kf||{};return !!+c.maskI||c.maskS==='ellipse'||adjPath(c)||(+c.maskF||0)>0||(+c.rot||0)!==0||!!(kf.rot&&kf.rot.length)||!!(kf.maskW&&kf.maskW.length)||!!(kf.maskH&&kf.maskH.length);}
/* 調整レイヤー：それより下に重ねたもの全体に色補正をかける（core/color.ts の LUT。書き出しと同じ） */
export function adjust(cx,W,H,c,t){if(c&&E.noFx===c.id)return;var p=colorOf(c||{type:'adj'}),fx=fxOf(c);if(!p&&!fx)return;if(t==null)t=S.t.edit;
  var mw=c&&c.maskW!=null?valueAt(c,'maskW',t):100,mh=c&&c.maskH!=null?valueAt(c,'maskH',t):100;
  try{
    /* 形のある範囲（楕円・回転・境界のぼかし）：全体に掛けてから、範囲の形の透明度で重ねる（書き出しの geq と同じ式） */
    if(c&&(mw<100||mh<100||+c.maskI||adjPath(c))&&adjShaped(c)){var cz2=process(cx.canvas,W,H,W,H,p,fx,H);if(!cz2)return;
      var tm=adjust.s||(adjust.s=document.createElement('canvas'));if(tm.width!==W||tm.height!==H){tm.width=W;tm.height=H;}var tx=tm.getContext('2d');tx.setTransform(1,0,0,1,0,0);tx.globalCompositeOperation='copy';tx.drawImage(cz2,0,0,W,H);tx.globalCompositeOperation='source-over';
      var im=tx.getImageData(0,0,W,H),d=im.data,ccx=W/2+valueAt(c,'x',t)*W/100,ccy=H/2+valueAt(c,'y',t)*H/100,hw=Math.max(0.5,mw*W/200),hh=Math.max(0.5,mh*H/200),rr=valueAt(c,'rot',t)*Math.PI/180,co=Math.cos(rr),si=Math.sin(rr),ff=Math.max(1,(+c.maskF||0)*H/1080),el=c.maskS==='ellipse',pp=adjPath(c)?c.maskP:null,mn=Math.min(hw,hh),inv=!!+c.maskI,pbu=0,pbv=0;
      /* パス：点の外側の四角より遠いところは、計算を省いて外側にする */
      if(pp)pp.forEach(function(q){pbu=Math.max(pbu,Math.abs(q[0])*hw+ff);pbv=Math.max(pbv,Math.abs(q[1])*hh+ff);});
      for(var yy=0;yy<H;yy++)for(var xx=0;xx<W;xx++){var dx=xx+0.5-ccx,dy=yy+0.5-ccy,u=dx*co+dy*si,v=-dx*si+dy*co,dd=pp?(Math.abs(u)>pbu||Math.abs(v)>pbv?1e9:pathDist(pp,u,v,hw,hh)):el?(Math.sqrt(u*u/(hw*hw)+v*v/(hh*hh))-1)*mn:Math.max(Math.abs(u)-hw,Math.abs(v)-hh),al=0.5-dd/ff;al=al<0?0:al>1?1:al;if(inv)al=1-al;d[(yy*W+xx)*4+3]*=al;}
      tx.putImageData(im,0,0);cx.save();cx.setTransform(1,0,0,1,0,0);cx.globalAlpha=1;cx.drawImage(tm,0,0);cx.restore();return;}
    /* 範囲（maskW・maskH）：その四角だけを切り出して掛け、元の場所に戻す（書き出しの crop・overlay と同じ） */
    if(mw<100||mh<100){var bw=Math.max(2,Math.min(W,Math.round(W*mw/100/2)*2)),bh=Math.max(2,Math.min(H,Math.round(H*mh/100/2)*2)),
        x0=Math.max(0,Math.min(W-bw,W/2+valueAt(c,'x',t)*W/100-bw/2)),y0=Math.max(0,Math.min(H-bh,H/2+valueAt(c,'y',t)*H/100-bh/2));
      var tmp=adjust.m||(adjust.m=document.createElement('canvas'));if(tmp.width!==bw||tmp.height!==bh){tmp.width=bw;tmp.height=bh;}
      tmp.getContext('2d').drawImage(cx.canvas,Math.round(x0),Math.round(y0),bw,bh,0,0,bw,bh);
      var cm=process(tmp,bw,bh,bw,bh,p,fx,H);if(!cm)return;cx.save();cx.setTransform(1,0,0,1,0,0);cx.globalAlpha=1;cx.drawImage(cm,Math.round(x0),Math.round(y0),bw,bh);cx.restore();return;}
    var cz=process(cx.canvas,W,H,W,H,p,fx,H);if(!cz)return;cx.save();cx.setTransform(1,0,0,1,0,0);cx.globalAlpha=1;cx.globalCompositeOperation='copy';cx.drawImage(cz,0,0,W,H);cx.restore();}catch(e){}}
/* t：タイムラインの時刻（キーフレームの値に使う）。E.noFx：エフェクトページの「適用前」で、そのクリップの色補正・エフェクトを外して見せる */
export function drawClip(cx,W,H,c,t){if(t==null)t=S.t.edit;c=fxEval(c,t);var m=M(c.m),src=null,w=0,hh=0;if(!m||m.k!=='映像'&&m.k!=='画像')return;
  if(m.url&&!m.loading){if(m.k==='画像'){src=imgFor(m);if(src.complete){w=src.naturalWidth;hh=src.naturalHeight;}}else{src=E.els[c.id]||elFor(c,m,false);if(src.readyState>=2){w=src.videoWidth;hh=src.videoHeight;}if(E.playing){var st=E.stats,lt=c.in+(S.t.edit-c.start);st.vframes++;if(!w){st.blank++;if(st.at.length<40)st.at.push('blank@'+S.t.edit.toFixed(2));}else if(src.paused||src.seeking)st.stale++;else if(Math.abs(src.currentTime-lt)>0.15){st.late++;if(st.at.length<40)st.at.push('late@'+S.t.edit.toFixed(2)+'('+(src.currentTime-lt).toFixed(2)+')');}}}}
  var sc=Math.max(0,valueAt(c,'scale',t))/100;cx.save();cx.globalAlpha=Math.max(0,Math.min(1,valueAt(c,'op',t)/100))*fadeOp(c,t-c.start,cLen(c));
  cx.translate(W/2+valueAt(c,'x',t)/100*W,H/2+valueAt(c,'y',t)/100*H);cx.rotate(valueAt(c,'rot',t)*Math.PI/180);
  /* 映像の絵がまだ出ないとき（位置合わせ中・読み込み中）は、そのクリップで最後に描けた絵、なければサムネイルを出す */
  if(!w&&m.k==='映像'&&m.url&&!m.loading){var fb=E.last[c.id];if(!fb&&m.thumb){var ti=thumbFor(m);if(ti.complete&&ti.naturalWidth)fb=ti;}
    if(fb){E.idle.fb++;if(fb===E.thumbs[m.id])E.idle.thumb=(E.idle.thumb||0)+1;src=fb;w=fb.width||fb.naturalWidth;hh=fb.height||fb.naturalHeight;}}
  else if(w&&m.k==='映像'&&!E.playing)keepFrame(c.id,src,w,hh);
  if(!E.playing&&m.k==='映像'&&m.url)E.idle.frames++;
  /* リサイズ（横・縦の倍率）：拡大率と同じく、エフェクトのあと・回転の前に掛ける（書き出しと同じ） */
  var rsq=rsScale(c);if(rsq[0]!==1||rsq[1]!==1)cx.scale(rsq[0],rsq[1]);
  if(w){var s0=Math.min(W/w,H/hh),fw=w*s0,fh=hh*s0,dw=fw*sc,dh=fh*sc,off=E.noFx===c.id,cp=off?null:colorOf(c),fx=off?null:fxOf(c);
    /* 色補正（core/color.ts の LUT）とエフェクト（ぼかし・モザイク・周辺を暗く）。書き出しと同じく、100% の大きさで掛けてから拡大・縮小する */
    /* 色補正・エフェクト・スタイルを、エフェクトコントロールの順に 100% の大きさで掛ける（deco.ts の fxOrder。書き出しと同じ順）。
       色補正だけなら、そのまま WebGL で */
    if(!off){var ord=activeOrder(c,!!cp);
      if(ord.length===1&&ord[0]==='color'){var cz=process(src,w,hh,Math.min(fw,w),Math.min(fh,hh),cp,null,H);if(cz)src=cz;}
      else if(ord.length){/* 拡大しているときは、その分だけ細かい絵でエフェクトを掛ける（100% の絵を引き伸ばすと、マスクなどの縁がガタガタになる） */
        var tf0=cx.getTransform?cx.getTransform():null,zs0=(tf0?Math.hypot(tf0.a,tf0.b):1)*sc,zf=Math.max(1,Math.min(zs0,Math.sqrt(8e6/Math.max(1,fw*fh)),8));
        /* 拡大の段は 1/4 ずつにそろえる（拡大率のキーフレームで毎フレーム作り直さないように） */
        zf=Math.ceil(zf*4)/4;
        /* 同じエフェクト・同じ絵（画像、または同じ時刻の映像のフレーム）なら、前に作った結果を使う。
           位置・拡大率・回転・不透明度（キーフレーム）はエフェクトのあとに掛けるので、動かしても作り直さない */
        var vid=m.k==='映像',sk0=vid?(src.currentTime!=null?'v'+src.currentTime:'f'+(src._t!=null?src._t:src.width)):'i',useC=!(vid&&E.playing);
        var ck=useC?'c|'+fxKey(c)+'|'+m.id+'|'+(m.url||'')+'|'+sk0+'|'+Math.round(fw*zf)+'x'+Math.round(fh*zf)+'|'+(H*zf).toFixed(1):null,hit=ck&&ucGet(ck);
        if(hit){src=hit;UBUF_M=hit.m;}else{src=runUnits(src,fw*zf,fh*zf,c,ord,cp,H*zf);UBUF_M=UBUF.m||0;if(ck)src=ucPut(ck,src,UBUF_M);}
        /* シャドーがあると、絵のまわりに余白（m）が付く。真ん中は変わらない */
        var mp=UBUF_M||0,sk=dw/Math.max(1,Math.round(fw*zf));if(mp&&dw>0&&dh>0){cx.drawImage(src,-dw/2-mp*sk,-dh/2-mp*sk,dw+2*mp*sk,dh+2*mp*sk);cx.restore();return;}}}
    if(dw>0&&dh>0)cx.drawImage(src,-dw/2,-dh/2,dw,dh);}
  else{if(m.url&&!E.playing)E.idle.ph++;var col=m.col||['#333','#222'],g=cx.createLinearGradient(-W/2,-H/2,W/2,H/2);g.addColorStop(0,col[0]);g.addColorStop(1,col[1]);cx.fillStyle=g;cx.fillRect(-W/2*sc,-H/2*sc,W*sc,H*sc);
    cx.fillStyle='rgba(255,255,255,.78)';cx.font='500 '+Math.round(H*.05*sc)+'px "Noto Sans JP","Noto Sans JP Variable",sans-serif';cx.textAlign='center';cx.textBaseline='middle';cx.fillText(m.n+(m.url?'（読み込み中）':'（見本）'),0,0);}
  cx.restore();}
/* 止まっているときに描けた映像の絵を、クリップごとに 1 枚覚えておく（長い辺 960 まで） */
export function keepFrame(id,v,w,hh){var k=Math.min(1,960/Math.max(w,hh)),cw=Math.max(1,Math.round(w*k)),ch=Math.max(1,Math.round(hh*k)),c=E.last[id];
  if(c&&c._t===v.currentTime&&c.width===cw)return;if(!c){c=document.createElement('canvas');E.last[id]=c;}
  if(c.width!==cw||c.height!==ch){c.width=cw;c.height=ch;}try{c.getContext('2d').drawImage(v,0,0,cw,ch);c._t=v.currentTime;}catch(x){delete E.last[id];}}
export function thumbFor(m){var e=E.thumbs[m.id];if(!e||e._src!==m.thumb){e=new Image();if(HOST)e.crossOrigin='anonymous';e.onload=idleRedraw;e._src=m.thumb;e.src=m.thumb;E.thumbs[m.id]=e;}return e;}
/* テロップ：name=店名（画面下・白文字縁取り） q=質問（画面上・黄色帯） sub=字幕（下中央・半透明帯） credit=クレジット（下から上へ流れる） */
export var TST;
/* テロップのクリップを描く：位置・拡大率・回転・不透明度は、動画のクリップと同じく画面の中心を基準にする */
export function titleInfo(c){return {clip:c,label:c.label,st:c.st,sz:c.sz,fsz:c.fsz,look:c.look,font:c.font,weight:c.weight,lh:c.lh,ls:c.ls,bold:c.bold,italic:c.italic,align:c.align,runs:c.runs,bgOn:c.bgOn,bgC:c.bgC,bgO:c.bgO,bgP:c.bgP,bgR:c.bgR,t:c.start-c.in,d:Math.max(0.1,c.out)};}
export function drawTitleClip(cx,W,H,c,t){c=fxEval(c,t==null?S.t.edit:t);var T0=t==null?S.t.edit:t,sc=Math.max(0,valueAt(c,'scale',T0))/100,op=Math.max(0,Math.min(1,valueAt(c,'op',T0)/100))*fadeOp(c,T0-c.start,cLen(c));
  cx.save();cx.globalAlpha*=op;cx.translate(W/2+valueAt(c,'x',T0)/100*W,H/2+valueAt(c,'y',T0)/100*H);cx.rotate(valueAt(c,'rot',T0)*Math.PI/180);if(sc<=0){cx.restore();return;}var rsq=rsScale(c);cx.scale(sc*rsq[0],sc*rsq[1]);cx.translate(-W/2,-H/2);
  var ti=titleInfo(c);ti.anim=animAt(c,T0);
  /* エフェクト（縁取り・シャドー・グラデーション・色補正など）があれば、文字を画面の大きさの絵に描いてから、エフェクトの順に掛ける。
     書き出しのテロップの画像も、この描き方で作る */
  var on=E.noFx!==c.id,ord=on?activeOrder(c,!!colorOf(c)):[];
  /* エフェクトがなく、登場・退場の途中やクレジットのときは、そのまま描く。そうでなければ、絵にして覚えておく（下） */
  if(!ord.length&&(ti.anim||ti.st==='credit')){drawTitle(cx,W,H,ti,t);cx.restore();return;}
  /* 拡大しているときは、その分だけ細かい絵に描いてからエフェクトを掛ける（100% の絵を引き伸ばすと、ふちがガタガタになる）。
     エフェクトの大きさは 1080p の px なので、細かくした分だけ大きく掛かり、縮めて置くと見た目は 100% のときと同じになる */
  var tf=cx.getTransform?cx.getTransform():null,zs=tf?Math.hypot(tf.a,tf.b):sc,lim=Math.sqrt(8e6/Math.max(1,W*H)),f=Math.max(1,Math.min(zs,lim,8));
  f=Math.ceil(f*4)/4;var TW=Math.round(W*f),TH=Math.round(H*f);
  /* 同じテロップ・同じエフェクト・同じ大きさなら、前に作った結果を使う（動き・拡大率・回転のキーフレームでは作り直さない）。
     登場・退場のアニメーションの途中や、流れるクレジットは毎回作る */
  var ckT=!ti.anim&&ti.st!=='credit'?'t|'+fxKey(c)+'|'+TW+'x'+TH+'|'+(NOPH?1:0):null,hitT=ckT&&ucGet(ckT);
  if(hitT){cx.imageSmoothingQuality='high';cx.drawImage(hitT,0,0,W,H);cx.restore();return;}
  var tb=drawTitleClip.tb||(drawTitleClip.tb=document.createElement('canvas'));if(tb.width!==TW||tb.height!==TH){tb.width=TW;tb.height=TH;}
  var tx=tb.getContext('2d');tx.setTransform(1,0,0,1,0,0);tx.clearRect(0,0,TW,TH);tx.scale(TW/W,TH/H);drawTitle(tx,W,H,ti,t);tx.setTransform(1,0,0,1,0,0);
  var src=ord.length?runUnits(tb,TW,TH,c,ord,colorOf(c),TH,true):tb;if(ckT)src=ucPut(ckT,src,0);cx.imageSmoothingQuality='high';cx.drawImage(src,0,0,W,H);cx.restore();}
/* 文字の大きさ：fsz（1080p の画面での px）。なければ前の「小・中・大」 */
/* 文字が空のテロップは、画面だけ「テキストを入力」と出す（書き出しには出さない） */
export var NOPH=false;
export function setNoPh(v){NOPH=v;}
export var TITLE_PH='テキストを入力';
export function drawTitle(cx,W,H,ti,t){
  /* 図形（shapes.ts）：文字の代わりに図形を描く。1 文字ずつのアニメーションは、まとまりのフェードにする */
  if(ti.st==='shape'){var an0=ti.anim;cx.save();if(an0){if(CHAR_KINDS[an0.k])cx.globalAlpha*=Math.max(0,Math.min(1,an0.u));else blockAnim(cx,an0,shapeRect(W,H,ti.clip),W,H);}drawShape(cx,W,H,ti.clip);cx.restore();return;}
  if(!String(ti.label||'').trim()){if(NOPH||(X&&X.run))return;cx.save();var o={};for(var k in ti)o[k]=ti[k];o.label=TITLE_PH;o.ph=1;drawTitle(cx,W,H,o,t);cx.restore();return;}var sz={'小':.042,'中':.055,'大':.075}[ti.sz||'中']||.055,fs=ti.fsz?Math.max(4,Math.round(H*ti.fsz/1080)):Math.round(H*sz),lines=String(ti.label||'').split('\n'),lh=fs*((ti.lh||135)/100),pad=fs*.6;
  /* フォント・太さ・文字の間隔（titleStyles.ts）。まだ読み込んでいないフォントは、読み込めたら描き直す */
  loadFont(ti.font,ti.weight,fontLoaded);cx.font=titleFont(ti.font,ti.weight,fs);cx.textBaseline='middle';cx.lineJoin='round';
  /* 文字の間隔（ls：1080p の px）は 1 文字ずつ置いて付ける（canvas の letterSpacing は使えない環境があるため。書き出しも同じ描き方）。
     斜体（italic）は文字の基準点を中心に傾け、太字（bold）は塗りの色で輪郭をなぞって太らせる */
  if('letterSpacing' in cx)cx.letterSpacing='0px';
  var LS=(ti.ls||0)*H/1080,ITAL=!!+ti.italic,BW=+ti.bold?fs*0.045:0;
  function mw(s){return cx.measureText(s).width+(LS?LS*Array.from(s).length:0);}
  function put(fn,s,x,y){var al0=cx.textAlign;if(ITAL){cx.save();cx.translate(x,y);cx.transform(1,0,-0.21,1,0,0);x=0;y=0;}
    if(!LS)fn(s,x,y);else{var w=mw(s),x0=al0==='center'?x-w/2:al0==='right'||al0==='end'?x-w:x,p0=0;cx.textAlign='left';Array.from(s).forEach(function(ch){fn(ch,x0+p0,y);p0+=cx.measureText(ch).width+LS;});cx.textAlign=al0;}
    if(ITAL)cx.restore();}
  function boldFill(s,x,y){if(BW){cx.save();cx.lineWidth=BW;cx.strokeStyle=cx.fillStyle;cx.strokeText(s,x,y);cx.restore();}cx.fillText(s,x,y);}
  var al=ti.align||'',ax=function(def){return al==='center'?W/2:al==='right'?W*.94:al==='left'?W*.06:def;};
  var lk=ti.look; /* テロップのスタイル（titleStyles.ts）。あれば文字をそのスタイルで描く */
  /* 文字の一部だけの見た目（richText.ts の runs）。なければ、これまでどおり 1 行ずつ描く */
  var R=ti.runs&&ti.runs.length&&!ti.ph?ti.runs:null,offs=[],oo=0;lines.forEach(function(l){offs.push(oo);oo+=l.length+1;});
  function segsOf(i){var l=lines[i],o=offs[i];if(!R)return [{t:l,st:null}];var a=[],cur=null,txt='';
    for(var j=0;j<l.length;j++){var st=null;for(var r=0;r<R.length;r++)if(o+j>=R[r].s&&o+j<R[r].e){st=R[r].st;break;}if(j&&st!==cur){a.push({t:txt,st:cur});txt='';}cur=st;txt+=l[j];}
    if(txt)a.push({t:txt,st:cur});return a.length?a:[{t:'',st:null}];}
  function sfsOf(st){return st&&st.size?fs*st.size/100:fs;}
  function fontOf(st){if(st&&st.font)loadFont(st.font,st.weight,fontLoaded);return titleFont(st&&st.font||ti.font,st&&st.weight||ti.weight,Math.round(sfsOf(st)));}
  function lookOf(st){var L=st&&st.look?st.look:lk;if(st&&st.fill)L=Object.assign({},L||{},{fill:st.fill,fill2:undefined,stops:undefined});return L;}
  function segW(sg){cx.save();cx.font=fontOf(sg.st);var w=mw(sg.t);cx.restore();return w;}
  function lineW(i){return R?segsOf(i).reduce(function(a,sg){return a+segW(sg);},0):mw(lines[i]);}
  var tw=Math.max.apply(null,lines.map(function(l,i){return lineW(i);}).concat([0])),bh=lh*lines.length;
  /* アニメーション（titleAnim.ts）：まとまりの動きは文字の範囲で、1 文字ずつのときは文字ごとに描く */
  var an=ti.anim,chars=an&&CHAR_KINDS[an.k],N=chars?lines.reduce(function(a,l){return a+Array.from(l).length;},0):0,g=0;
  function each(l,x,y,draw){if(!chars)return put(draw,l,x,y);var al0=cx.textAlign,wl=mw(l),x0=al0==='center'?x-wl/2:al0==='right'||al0==='end'?x-wl:x,cs=Array.from(l),pre='';cx.textAlign='left';
    cs.forEach(function(ch){var st=charAnim(an,g++,N);if(st.a>0){cx.save();cx.globalAlpha*=st.a;put(draw,ch,x0+mw(pre),y+st.dy*fs);cx.restore();}pre+=ch;});cx.textAlign=al0;}
  function outl0(l,x,y){if(lk)return drawLookText(cx,l,x,y,fs,lk,BW);cx.lineWidth=fs*.18+BW;cx.strokeStyle='rgba(0,0,0,.85)';cx.strokeText(l,x,y);cx.fillStyle='#fff';boldFill(l,x,y);}
  function plain0(l,x,y){if(lk)drawLookText(cx,l,x,y,fs,lk,BW);else boldFill(l,x,y);}
  function outl(l,x,y){each(l,x,y,outl0);}
  function plain(l,x,y){var fsty=cx.fillStyle;each(l,x,y,function(a,b,c2){cx.fillStyle=fsty;plain0(a,b,c2);});}
  /* 1 行を描く：mode は outl（ふちあり）・plain（ふちなし）。見た目の違う部分は、それぞれのフォント・色・スタイルで続けて描く */
  function drawLine(i,x,y,mode){
    if(!R){if(mode==='outl')outl(lines[i],x,y);else plain(lines[i],x,y);return;}
    var al0=cx.textAlign,w=lineW(i),x0=al0==='center'?x-w/2:al0==='right'||al0==='end'?x-w:x,fsty=cx.fillStyle;cx.textAlign='left';
    segsOf(i).forEach(function(sg){cx.save();cx.font=fontOf(sg.st);var sf=sfsOf(sg.st),L=lookOf(sg.st),fill=sg.st&&sg.st.fill;
      var bw=BW*sf/fs,d0=function(str,xx,yy){if(L)return drawLookText(cx,str,xx,yy,sf,L,bw);if(mode==='outl'){cx.lineWidth=sf*.18+bw;cx.strokeStyle='rgba(0,0,0,.85)';cx.strokeText(str,xx,yy);cx.fillStyle=fill||'#fff';}else cx.fillStyle=fill||fsty;if(bw){cx.save();cx.lineWidth=bw;cx.strokeStyle=cx.fillStyle;cx.strokeText(str,xx,yy);cx.restore();}cx.fillText(str,xx,yy);};
      if(chars){var pre='';Array.from(sg.t).forEach(function(ch){var st=charAnim(an,g++,N);if(st.a>0){cx.save();cx.globalAlpha*=st.a;put(d0,ch,x0+mw(pre),y+st.dy*fs);cx.restore();}pre+=ch;});}
      else put(d0,sg.t,x0,y);
      x0+=mw(sg.t);cx.restore();});
    cx.textAlign=al0;}
  /* 文字の範囲（まとまりの動きの中心・ワイプの範囲） */
  function blk(x,al0,y){var x0=al0==='center'?x-tw/2:al0==='right'?x-tw:x;return [x0,y,tw,bh];}
  /* 背景（ti.bgOn）：文字の範囲 r の周りに、余白（bgP）・角の丸み（bgR）を付けた四角を敷く。大きさは 1080p の px */
  var BG=!!+ti.bgOn;
  function bgBox(r){if(!BG)return;var k=H/1080,p=(ti.bgP!=null?+ti.bgP:24)*k,x=r[0]-p,y=r[1]-p,w=r[2]+p*2,hh=r[3]+p*2,rr=Math.max(0,Math.min((ti.bgR!=null?+ti.bgR:8)*k,w/2,hh/2));
    cx.save();cx.globalAlpha*=Math.max(0,Math.min(1,(ti.bgO!=null?+ti.bgO:60)/100))*boxAlpha(an);cx.fillStyle=ti.bgC||'#000000';cx.beginPath();
    cx.moveTo(x+rr,y);cx.arcTo(x+w,y,x+w,y+hh,rr);cx.arcTo(x+w,y+hh,x,y+hh,rr);cx.arcTo(x,y+hh,x,y,rr);cx.arcTo(x,y,x+w,y,rr);cx.closePath();cx.fill();cx.restore();}
  cx.save();
  if(ti.st==='q'){var rq=[W*.06,H*.07,tw+pad*2,bh+pad*.8];blockAnim(cx,an,rq,W,H);cx.textAlign='left';if(BG)bgBox([W*.06+pad,H*.07+pad*.4,tw,bh]);else{cx.save();cx.globalAlpha*=boxAlpha(an);cx.fillStyle='rgba(255,210,60,.92)';cx.fillRect(rq[0],rq[1],rq[2],rq[3]);cx.restore();}cx.fillStyle='#1a1400';lines.forEach(function(l,i){drawLine(i,W*.06+pad,H*.07+pad*.4+lh*(i+.5),'plain');});}
  else if(ti.st==='sub'){var y0=H*.92-bh,rs=[(W-tw)/2-pad,y0-pad*.4,tw+pad*2,bh+pad*.8];blockAnim(cx,an,rs,W,H);cx.textAlign='center';if(BG)bgBox([(W-tw)/2,y0,tw,bh]);else{cx.save();cx.globalAlpha*=boxAlpha(an);cx.fillStyle='rgba(0,0,0,.6)';cx.fillRect(rs[0],rs[1],rs[2],rs[3]);cx.restore();}cx.fillStyle='#fff';lines.forEach(function(l,i){drawLine(i,W/2,y0+lh*(i+.5),'plain');});}
  else if(ti.st==='credit'){cx.textAlign=al||'center';var pr=Math.max(0,Math.min(1,(t-ti.t)/ti.d)),y=H-(H+bh)*pr;lines.forEach(function(l,i){drawLine(i,ax(W/2),y+lh*(i+.5),'outl');});}
  /* center：画面の真ん中（新しく置くテロップ） */
  else if(ti.st==='center'){var alc=al||'center',yc=H/2-bh/2;blockAnim(cx,an,blk(ax(W/2),alc,yc),W,H);bgBox(blk(ax(W/2),alc,yc));cx.textAlign=alc;lines.forEach(function(l,i){drawLine(i,ax(W/2),yc+lh*(i+.5),'outl');});}
  else{var aln=al||'left',yb=H*.9-bh;blockAnim(cx,an,blk(ax(W*.06),aln,yb),W,H);bgBox(blk(ax(W*.06),aln,yb));cx.textAlign=aln;lines.forEach(function(l,i){drawLine(i,ax(W*.06),yb+lh*(i+.5),'outl');});}
  cx.restore();}
/* ---------- エフェクトの結果を覚えておく ----------
   鍵は、クリップの値のうち動き（位置・拡大率・回転・不透明度・キーフレーム）と置き場所以外。合わせて 4800 万画素まで、古いものから捨てる */
var UC=new Map(),UCPX=0,UBUF_M=0,UCVER=0;
var MOTION_KEYS={x:1,y:1,scale:1,rot:1,op:1,kf:1,start:1,in:1,out:1,tr:1,link:1,mb:1};
function fxKey(c){return UCVER+'|'+JSON.stringify(c,function(k,v){return MOTION_KEYS[k]&&this===c?undefined:v;});}
function ucGet(k){var e=UC.get(k);if(e){UC.delete(k);UC.set(k,e);}return e||null;}
function ucPut(k,src,m){var cv=document.createElement('canvas');cv.width=src.width;cv.height=src.height;cv.getContext('2d').drawImage(src,0,0);cv.m=m;
  var old=UC.get(k);if(old)UCPX-=old.width*old.height;UC.set(k,cv);UCPX+=cv.width*cv.height;
  while(UCPX>48e6&&UC.size>1){var k0=UC.keys().next().value,v0=UC.get(k0);UCPX-=v0.width*v0.height;UC.delete(k0);}
  return cv;}
/** 覚えておいた結果を捨てる（LUT のファイルを読み込んだときなど、クリップの値の外で見た目が変わるとき） */
export function clearFxCache(){UC.clear();UCPX=0;UCVER++;}
/* フォントが読み込めたら、テロップの覚えておいた結果を捨てて描き直す */
function fontLoaded(){clearFxCache();redrawProg();}
/* エフェクトを順に掛ける（2D の canvas に結果を持ち、WebGL の処理は 1 つずつ） */
var UBUF=null;
function runUnits(src,fw,fh,c,ord,cp,H,title){var w0=Math.max(1,Math.round(fw)),h0=Math.max(1,Math.round(fh)),k=H/1080;
  /* シャドーがあれば、影がはみ出す分の余白を付けて描く（テロップは画面いっぱいなので付けない） */
  var m=0;if(!title)ord.forEach(function(key){if(baseOf(key)==='stShadow')m+=shadowPad(paramsOf(c,key),k);else if(baseOf(key)==='stBorder')m+=borderPad(paramsOf(c,key),k);});var w=w0+2*m,h=h0+2*m,rect={x:m,y:m,w:w0,h:h0};
  UBUF=UBUF||document.createElement('canvas');if(UBUF.width!==w||UBUF.height!==h){UBUF.width=w;UBUF.height=h;}UBUF.m=m;
  var x=UBUF.getContext('2d');x.clearRect(0,0,w,h);x.drawImage(src,m,m,w0,h0);
  var gl=function(p,fx){var z=process(UBUF,w,h,w,h,p,fx,H);if(z){x.clearRect(0,0,w,h);x.drawImage(z,0,0);}};
  ord.forEach(function(key){var u=baseOf(key),q=paramsOf(c,key);
    if(u==='color')gl(cp,null);
    else if(u==='fxblur')gl(null,{blur:+q.fxBlur||0,mosaic:+q.fxMosaic||0,vig:0});
    else if(u==='vig')gl(null,{blur:0,mosaic:0,vig:+q.fxVig||0});
    else applyUnit(UBUF,c,key,k,title,rect);});
  return UBUF;}
/* 止まっているときだけ描き直す（再生中は毎フレーム描くので、素材の読み込みのたびに描くと重くなる） */
export function idleRedraw(){if(!E.playing)redrawProg();}
/* AFTER：描いたあとに呼ぶもの（エフェクトページのトラッキングの四角など） */
export var AFTER=[];
/* テロップをくっきり描く：いちばん上に重なっているテロップ（その上に映像・調整レイヤーがないもの）は、プレビューの画質の canvas ではなく、
   その上に重ねた画面の細かさ（表示の大きさ × devicePixelRatio）の canvas に描く。書き出しは、これまでどおり書き出しの大きさで描く */
export function topTitles(t){var L=vTracks(),out=[];
  for(var i=0;i<L.length;i++){var tr=L[i];if(tr.hide)continue;var cs=P.clips.filter(function(c){return c.tr===tr.id&&t>=c.start-1e-9&&t<cEnd(c);});if(!cs.length)continue;
    if(cs.every(function(c){return c.type==='title'&&!blendOp(c.bm);}))out=cs.concat(out);else break;}
  return out;}
/* プレビューの canvas の絵が実際に映っている範囲（object-fit: contain。枠が狭いと上下か左右に余白ができる）：[左, 上, 幅, 高さ]（レイアウトの px） */
export function contentBox(c){var bw=c.offsetWidth,bh=c.offsetHeight,a=c.width/c.height,w=Math.min(bw,bh*a),h=w/a;return [c.offsetLeft+(bw-w)/2,c.offsetTop+(bh-h)/2,w,h];}
function topCanvas(c,cap){var o=c.nextElementSibling;if(!o||!o.hasAttribute('data-progtop')){o=document.createElement('canvas');o.setAttribute('data-progtop','');o.style.cssText='position:absolute;pointer-events:none';c.parentNode.insertBefore(o,c.nextSibling);}
  var b=contentBox(c);o.style.left=b[0]+'px';o.style.top=b[1]+'px';o.style.width=b[2]+'px';o.style.height=b[3]+'px';
  /* 縦横の比はプレビューの canvas と同じにする（片方だけ大きくすると、図形やテロップがゆがむ） */
  var r=c.getBoundingClientRect(),d=window.devicePixelRatio||1,sc=Math.min(Math.max(1,(cap||3840)/c.width),Math.max(1,r.width*b[2]/Math.max(1,c.offsetWidth)*d/c.width)), /* プレビューを拡大したときは細かく描く（重くなりすぎないよう横 3840 まで） */w=Math.round(c.width*sc),h=Math.round(c.height*sc);if(o.width!==w||o.height!==h){o.width=w;o.height=h;}return o;}
export function clearTops(){[].forEach.call(document.querySelectorAll('canvas[data-progtop]'),function(o){o.getContext('2d').clearRect(0,0,o.width,o.height);});}
/* 止めているとき、いちばん上でないテロップ（上に映像などが重なっている）があれば、そのテロップもくっきり見えるよう、
   画面全体を表示の細かさ（横 2560 まで）で上の canvas に描く */
function buriedTitle(t,tt){var top={};tt.forEach(function(c){top[c.id]=1;});return vTracks().some(function(tr){return !tr.hide&&P.clips.some(function(c){return c.tr===tr.id&&c.type==='title'&&!top[c.id]&&t>=c.start-1e-9&&t<cEnd(c);});});}
export function redrawProg(){if(X&&X.run&&!X.desk){clearTops();return;}var t=S.t.edit,tt=topTitles(t),skip={};tt.forEach(function(c){skip[c.id]=1;});
  if(!E.playing&&buriedTitle(t,tt)){[].forEach.call(document.querySelectorAll('canvas[data-prog]'),function(c){var o=topCanvas(c,2560),x=o.getContext('2d');x.setTransform(1,0,0,1,0,0);drawFrame(x,o.width,o.height,t,null);});
    AFTER.forEach(function(f){try{f();}catch(e){}});return;}
  [].forEach.call(document.querySelectorAll('canvas[data-prog]'),function(c){drawFrame(c.getContext('2d'),c.width,c.height,t,skip);
    var o=topCanvas(c),x=o.getContext('2d');x.setTransform(1,0,0,1,0,0);x.clearRect(0,0,o.width,o.height);tt.forEach(function(tc0){mbDraw(drawTitleClip,x,o.width,o.height,tc0,t);});});
  AFTER.forEach(function(f){try{f();}catch(e){}});}
export function clampProg(){var d=progDur();S.t.edit=Math.max(0,Math.min(d,S.t.edit));if(P.pout!=null&&P.pout>d)P.pout=d;if(P.pin!=null&&P.pin>=(P.pout!=null?P.pout:d))P.pin=null;}
export function setProg(t){S.t.edit=Math.max(0,Math.min(progDur(),t));heads();if(!E.playing){sync(S.t.edit,false);redrawProg();}}
export function heads(follow){var t=S.t.edit,d=progDur()||1,pps=S.pps||10;
  [].forEach.call(document.querySelectorAll('[data-head="edit"]'),function(e){e.style.left=(t*pps)+'px';});
  [].forEach.call(document.querySelectorAll('[data-bar="edit"]'),function(e){e.style.width=(t/d*100)+'%';});
  [].forEach.call(document.querySelectorAll('[data-time="edit"],[data-time="fx"]'),function(e){e.textContent=tc(t);});
  if(E.onHead&&(S.page==='edit'||S.page==='fx'))E.onHead(t);
  if(E.onAtl&&S.page==='audio')E.onAtl(t,follow);
  /* エフェクトページのクリップの長さのタイムライン */
  [].forEach.call(document.querySelectorAll('[data-fxhead]'),function(e){var a=+e.dataset.a,b=+e.dataset.b,q=(t-a)/Math.max(0.01,b-a)*100;e.style.left=q+'%';e.style.display=q<-0.01||q>100.01?'none':'';});
  if(follow&&PREF.follow){var b=document.querySelector('[data-body]');if(b){var x=t*pps;if(x>b.scrollLeft+b.clientWidth-30||x<b.scrollLeft)b.scrollLeft=Math.max(0,x-60);}}}
export function progPlay(){if(X&&X.run&&!X.desk)return toast('書き出し中は再生できません');if(E.playing)return progStop();if(!P.clips.length)return toast('タイムラインにクリップがありません');
  audioInit();if(E.ctx&&E.ctx.state==='suspended')E.ctx.resume();if(S.t.edit>=progDur()-0.05)S.t.edit=0;
  E.playing=true;syncPlayBtn();
  /* 再生を始める位置の映像が描ける状態になってから、時計を進め始める（最長 1.5 秒待つ） */
  sync(S.t.edit,false);var w0=performance.now();
  (function ready(){if(!E.playing)return;var wait=activeVideos(S.t.edit).concat(activeAudio(S.t.edit)).some(function(e){return e.readyState<2||e.seeking;})||bufOn()&&E.ctx&&E.ctx.state!=='running';
    if(wait&&performance.now()-w0<1500){E.raf=requestAnimationFrame(ready);return;}start();})();
  /* 時計：音の時計（AudioContext）が動いていればそれを使う（Web Audio で鳴らす音とずれない） */
  function start(){webMeterReset();E.useCtx=!!(E.ctx&&E.ctx.state==='running')&&!naOn();E.base=S.t.edit;E.t0=clockMs();
  /* デスクトップ版：音声エンジンで鳴らし、時計はエンジンの位置に合わせる（使えなければ audio 要素に戻す） */
  if(naOn())naPlay(E.base).then(function(ok){if(!ok&&E.playing)sync(S.t.edit,true);});
  E.stats={frames:0,vframes:0,blank:0,stale:0,late:0,maxGap:0,slow:0,last:0,at:[]};
  (function loop(){if(!E.playing)return;var now=performance.now(),st=E.stats;if(st.last){var gap=now-st.last;st.maxGap=Math.max(st.maxGap,gap);if(gap>50){st.slow++;if(st.at.length<40)st.at.push('gap@'+S.t.edit.toFixed(2)+'('+Math.round(gap)+')');}}st.last=now;st.frames++;if(naOn()&&now-(E.naAt||0)>150){E.naAt=now;naSync();naFollow(function(){return E.base+(clockMs()-E.t0)/1000;},function(ms){E.t0+=ms;});}var t=E.base+(clockMs()-E.t0)/1000;if(t>=progDur()){S.t.edit=progDur();progStop();return;}S.t.edit=t;sync(t,true);heads(true);redrawProg();E.raf=requestAnimationFrame(loop);})();}}
/* 時刻 t に映っている映像のクリップの要素 */
/* 時刻 t に鳴っている音声のクリップの audio 要素（再生を始める前に、読み込みを待つ） */
export function activeAudio(t){return P.clips.filter(function(c){var m=c.type==='media'&&M(c.m),tr=T(c.tr);return m&&m.url&&tr&&tr.kind==='a'&&audible(tr)&&t>=c.start-1e-6&&t<cEnd(c);}).map(function(c){return E.els[c.id];}).filter(Boolean);}
export function activeVideos(t){return P.clips.filter(function(c){var m=c.type==='media'&&M(c.m),tr=T(c.tr);return m&&m.url&&m.k==='映像'&&tr&&tr.kind==='v'&&!tr.hide&&t>=c.start-1e-6&&t<cEnd(c);}).map(function(c){return E.els[c.id];}).filter(Boolean);}
export function clockMs(){return E.useCtx&&E.ctx?E.ctx.currentTime*1000:performance.now();}
export function progStop(){E.playing=false;naStop();cancelAnimationFrame(E.raf);sync(S.t.edit,false);heads();redrawProg();syncPlayBtn();}

/* 読み込んだときの準備。元のファイルの順番を守るため、main.ts が順に呼ぶ */
export function init(){
E={noFx:null,prevTr:null,ctx:null,master:null,mon:null,els:{},imgs:{},last:{},thumbs:{},idle:{frames:0,ph:0,fb:0},playing:false,raf:0,base:0,t0:0,stats:{frames:0,vframes:0,blank:0,stale:0,late:0,maxGap:0,slow:0,last:0,at:[]}};
PLAYERR={};
/* デスクトップ版：止まっている間も、編集した音声のクリップを音声エンジンに渡しておく（素材の読み込みを先に済ませる） */
setInterval(function(){if(!E.playing)naSync();},1500);
setCubeLoaded(function(){clearFxCache();redrawProg();});
TST={center:'テロップ',name:'店名テロップ',q:'質問テロップ',sub:'字幕',credit:'クレジット'};
}
