// @ts-nocheck
import { libImport, libReset } from './library';
import { libWeb } from './onedrive';
import { teamGet, teamImport, teamOff, teamPick } from './teamScript';
import { creditFmt, mbFind, termsDlg, termsOk, credCand, credOff, credPick, credSet, creditCopy, creditSave, credits, mbDownloads, mbImp, mbSites } from './mediaLink';
import { setSpeed, speedKfPrep } from './speedOps';
import { aiCancel, aiCancelAll, aiInstall, aiInstallAll, aiRemove } from './aiParts';
import { splitChars } from './titleSplit';
import { presetById } from './titleStyles';
import { applyTransition } from './transPreview';
import { checkUpdate, installUpdate } from './updater';
import { assignScene, sceneMedia, applyImport, closeImport, confirmLink, gotoClip, gotoRow, importScript, linkClips, pickScriptFile, scriptSettings, setScriptSetting, syncScriptWatch, undoImport, unlink } from './scriptLink';
import { addBin, deleteBin, focusBinName } from './bins';
import { frameSec, openProjectSettings, rebuildProxies, renderProjectSettings, setPs } from './projectSettings';
import { openHistory, restoreHistory } from './history';
// 画面本体（ブラウザ版から機械的に分けたもの）。型は少しずつ付けていく（docs/tauri-plan.md の M2）
import { D } from './data';
import { openProjectFile, saveProjectFile } from './projectFile';
import { webCreate, webDelete, webNewDlg, webOpen, webOpenDlg } from './webProjects';
import { setPhonePane, phMenuWas } from './phone';
import { C, M, P, T, cEnd, cLen, emptyProject, isUsed, progDur, sampleProject } from './project';
import { S } from './state';
import { h, mmss, tc } from './util';
import { IDB, changed, mark, redo, saveP, undo } from './store';
import { openPicker } from './importWeb';
import { HOST, JOBS, createProject, ensureProject, newProjectDlg, openProject, packProject, projName, relink, saveNow, unpackProject, closeSave, closeNoSave, PKG_ACT } from './desktop';
import { E, heads, progPlay, progStop, setProg } from './engine';
import { REC, fxPlay, rec, setREC, srcPlay, srcSeek, stopAll } from './source';
import { addTitle, addToTimeline, addTrack, carve, closeRange, copySel, delClips, delTrack, fitZoom, insPoint, insertSegs, linked, locked, pasteAt, primary, rm, selIds, splitAt, toggleLink, zoomTo } from './editOps';
import { X, deskEnqueue, exportFrame, presetX, saveJob, xCancel, xPause, xStart } from './exporter';
import { PROPS, detectSilence, drawTL, keepSegs, propVal, saveAview, selTimed, selTitle, setProp, toggleInspector } from './pages/edit';
import { newJob } from './pages/export';
import { fxTlMode, fxZoom } from './pages/fx';
import { styleSelection, unstyleSelection } from './canvasEdit';
import { instValue } from './fxkf';
import { applyTemplate, createTemplate, deleteTemplate, nameDlg, renameTemplate } from './myTemplates';
import { draw, go } from './render';
import { applyDesign, ask, infoDlg, openCx, openPhoneMenu, resetProject, toast } from './menus';
import { KB, KEYMAP, loadKeys, saveKeys } from './keys';
import { PREF, openPrefs, renderPrefs, savePref } from './prefs';
import { fit } from './fit';
import { colorReset, lutOff, pickLut, fxApplySel } from './colorUI';
import { hostById } from './deco';
import { KF_PROPS, clearKf, kfTimes, setEase, srcTime, toggleKf } from '../core/keyframes';
import { curProp, fxClip, kfCopySel, kfFocus, kfPaste } from './pages/fx';
import { ASR, asrCancel, asrRange, asrStart, closeAsr, openAsr } from './asr';
import { faceCancel, facePick, faceRemask, faceStart, segCancel, segStart } from './segment';
import { faceStamp, followTrack, hideTrack, pathCancel, pathStart, trShape, trackCancel, trackClear, trackFind, trackStart } from './tracking';
import { RC, adopt, delTake, placeTake, playTake, recStop, recToggle, recTop as recToTop } from './recorder';

/* エフェクトページ：同じトラックの前・次のクリップへ（再生ヘッドもその頭へ） */
function fxCut(d){var c=fxClip();if(!c)return;var L=P.clips.filter(function(x){return x.tr===c.tr;}).sort(function(a,b){return a.start-b.start;}),i=L.indexOf(c),n=L[i+d];if(!n)return;S.sel=[n.id];setProg(n.start);draw();}
/* トラックの高さ：選んだクリップのトラック（なければすべて）を d px 変える */
export var TRACK_H=[24,240];
function trackH(d){var p=primary(),L=p?[T(p.tr)]:P.tracks;L.forEach(function(t){if(t)t.h=Math.max(TRACK_H[0],Math.min(TRACK_H[1],(t.h||44)+d));});saveP();drawTL();}
/* ---------- 操作 ---------- */
export var ACT;
/* 前・次の編集点（クリップの端） */
export function jump(dir){var pts=[0,progDur()];P.clips.forEach(function(c){pts.push(c.start,cEnd(c));});pts.sort(function(a,b){return a-b;});var t=S.t.edit,n=dir<0?pts.filter(function(c){return c<t-0.02;}).pop():pts.filter(function(c){return c>t+0.02;})[0];if(n!=null){if(E.playing)progStop();setProg(n);heads(true);}}

/* 読み込んだときの準備。元のファイルの順番を守るため、main.ts が順に呼ぶ */
export function init(){
ACT={
  go:go,
  bin:function(v){S.bin=v;draw();},mrow:function(v){S.media=v;draw();},mview:function(v){S.mview=v;draw();},
  imp:openPicker,addtl:function(v){var m=M(v);if(m)addToTimeline(m);},
  mdel:function(v){var m=M(v);if(!m)return;if(isUsed(m))return toast('タイムラインで使用中のため削除できません。先にクリップを削除してください');
    ask('素材を削除','「'+m.n+'」をプロジェクトから削除します。元のファイルはパソコンに残ります。','削除',function(){if(HOST){HOST.media.cancel([m.id]);delete JOBS[m.id];}else{if(m.url)URL.revokeObjectURL(m.url);IDB.del('files',m.id);}delete E.imgs[m.id];P.media=P.media.filter(function(x){return x!==m;});S.media=P.media[0]?P.media[0].id:null;if(S.src===m.id)S.src=null;saveP();draw();});},
  ctab:function(v){S.ctab=v;draw();},cflt:function(v){S.cflt=v;draw();},
  scene:function(v){S.scene=v;S.cutRow=null;var mid=P.script?sceneMedia()[v]:((D.scenes.filter(function(x){return x.id===v;})[0]||{}).m);if(mid&&M(mid)){stopAll();S.src=mid;S.t.cut=0;}draw();},
  csrc:function(v){if(S.src!==v){stopAll();S.src=v;S.t.cut=0;}if(P.script){var sm=sceneMedia(),sid=Object.keys(sm).filter(function(k){return sm[k]===v;})[0];if(sid&&sid!==S.scene){S.scene=sid;S.cutRow=null;}}else{var s=D.scenes.filter(function(x){return x.m===v;})[0];if(s)S.scene=s.id;}draw();},
  sceneAssign:function(){if(S.scene&&S.src)assignScene(S.scene,S.src);},sceneUnassign:function(){if(S.scene)assignScene(S.scene,null);},cutRow:function(v){S.cutRow=v;draw();},
  rsel:function(v){S.sel=selIds(v);draw();},
  rate:function(v){var m=M(S.src);if(m){mark();m.rate=v;saveP();}draw();},
  mark:function(v){var k=D.clip.marks[+v];k.done=!k.done;draw();},
  delAll:function(){var m=M(S.src);if(m&&!m.sample&&m.marks&&m.marks.length){mark();m.marks.forEach(function(k){k.done=true;});saveP();draw();return toast('見つかった無音 '+m.marks.length+'件をすべて削除しました');}if(!(m&&m.sample&&m.id==='v03'))return toast('先に「無音を検出」を実行してください');D.clip.marks.forEach(function(k){k.done=true;});draw();toast('不要部分を削除しました');},
  setIn:function(){var m=M(S.src);if(!m||m.k==='画像')return;mark();m.inP=Math.min(S.t.cut,(m.outP!=null?m.outP:m.d)-0.1);saveP();draw();},
  setOut:function(){var m=M(S.src);if(!m||m.k==='画像')return;mark();m.outP=Math.max(S.t.cut,(m.inP||0)+0.1);saveP();draw();},
  cutIns:function(){var m=M(S.src);if(!m)return toast('ソースの素材を選んでください');if(m.loading)return;if(T('V1')&&T('V1').lock)return toast('V1 がロックされています');var a=m.k==='画像'?0:(m.inP||0),b=m.k==='画像'?5:(m.outP!=null?m.outP:m.d);
    if(b-a<0.1)return toast('イン点とアウト点の間が短すぎます');var sg=m.k==='画像'?[[a,b]]:keepSegs(m,a,b);if(!sg.length)return toast('無音を除外すると残る部分がありません');
    mark();insertSegs(m,sg,insPoint());changed();var tl=sg.reduce(function(s2,g){return s2+g[1]-g[0];},0);toast(sg.length>1?'無音を除いて '+sg.length+' カットで追加しました（'+mmss(tl)+'）':'仮編集に追加しました（'+mmss(tl)+'）');},
  cutOvr:function(){var m=M(S.src),p=primary();if(!m)return;if(!p||p.tr!=='V1')return toast('上書きするカットを仮編集で選んでください');var a=m.k==='画像'?0:(m.inP||0),b=m.k==='画像'?5:(m.outP!=null?m.outP:m.d),t0=p.start,grp=[p].concat(linked(p));
    mark();grp.forEach(function(g){rm(g);});closeRange('V1',t0,t0+cLen(p));insertSegs(m,m.k==='画像'?[[a,b]]:keepSegs(m,a,b),t0);changed();toast('カットを上書きしました');},
  detect:function(){var m=M(S.src);if(!m)return;var r=detectSilence(m);if(!r)return toast(m.sample?'サンプル素材では検出できません':'この素材は音声の波形がないため検出できません');mark();m.marks=r;saveP();draw();toast(r.length?'無音を '+r.length+'件見つけました。削除する部分を選んでください':'無音区間が見つかりませんでした（音量や長さの設定を変更してください）');},
  smk:function(v){var m=M(S.src);if(!m||!m.marks)return;mark();m.marks[+v].done=!m.marks[+v].done;saveP();draw();},
  pin:function(){if(S.page!=='edit'&&S.page!=='fx')return;mark();P.pin=S.t.edit;if(P.pout!=null&&P.pout<=P.pin)P.pout=null;saveP();draw();toast('イン点を '+tc(P.pin)+' にしました');},
  pout:function(){if(S.page!=='edit'&&S.page!=='fx')return;mark();P.pout=S.t.edit;if(P.pin!=null&&P.pin>=P.pout)P.pin=null;saveP();draw();toast('アウト点を '+tc(P.pout)+' にしました');},
  pclear:function(){mark();P.pin=P.pout=null;saveP();draw();toast('書き出し範囲を消去しました');},
  addTitle:function(v){addTitle(v||'center',S.t.edit);},
  tToHead:function(){var c=selTimed();if(!c)return;mark();c.start=S.t.edit;carve(c.tr,c.start,cEnd(c),(function(){var o={};o[c.id]=1;return o;})());changed();},
  delSel:function(){delClips(S.sel.slice(),false);},rdel:function(){delClips(S.sel.slice(),true);},
  split:function(){if(S.page!=='edit'&&S.page!=='fx')go('edit');var ids=S.sel.filter(function(id){var c=C(id);return c&&S.t.edit>c.start&&S.t.edit<cEnd(c);});splitAt(S.t.edit,ids);},
  /* エフェクトページでキーフレームを選んでいるときは、キーフレームのコピー・切り取り・貼り付け */
  copy:function(){if(kfFocus()&&kfCopySel())return;if(copySel())toast('コピーしました');},cut2:function(){if(kfFocus()&&kfCopySel(true))return;if(copySel())delClips(S.sel.slice(),false);},paste:function(){if(kfFocus()&&kfPaste())return;pasteAt(S.t.edit,null,S.tgtTrack);},
  /* 右クリックした所（トラックと時刻）に貼り付ける */
  dup:function(){var L=copySel();if(!L)return;var end=Math.max.apply(null,L.map(cEnd));pasteAt(end);},
  selAll:function(){S.sel=P.clips.filter(function(c){return !locked(c);}).map(function(c){return c.id;});draw();},
  lnk:function(){toggleLink();},
  snapT:function(){S.snap=!S.snap;draw();toast('スナップを'+(S.snap?'オンにしました':'オフにしました'));},
  /* クリップの色：選んでいるクリップ（リンクしたものも）に。-1 で元の色 */
  clipClr:function(v){var n=+v,L=S.sel.map(C).filter(Boolean);if(!L.length)return;mark();L.forEach(function(c){if(n<0)delete c.clr;else c.clr=n;});changed();},
  thUp:function(){trackH(12);},thDn:function(){trackH(-12);},
  zin:function(){if(S.page==='fx'&&fxTlMode()==='kf')return fxZoom(1.5);zoomTo((S.pps||10)*1.5);},zout:function(){if(S.page==='fx'&&fxTlMode()==='kf')return fxZoom(1/1.5);zoomTo((S.pps||10)/1.5);},zfit:function(){if(S.page==='fx'&&fxTlMode()==='kf'){S.fxv={z:1,o:0};return draw();}fitZoom();drawTL();},
  addTrk:function(){var b=document.querySelector('[data-a="addTrk"]'),r=b?b.getBoundingClientRect():{left:300,bottom:300};openCx(r.left,r.bottom,[['映像トラックを追加','addV'],['音声トラックを追加','addA']]);},
  addV:function(){mark();var t=addTrack('v');changed();toast(t.id+' を追加しました');},addA:function(){mark();var t=addTrack('a');changed();toast(t.id+' を追加しました');},
  delTrk:function(){if(S.cxTrack)delTrack(S.cxTrack);},
  gapClose:function(){var g=S.cxGap;if(!g)return;mark();closeRange(g.tr,g.a,g.b);changed();toast('すき間を詰めました');},
  /* 右クリックした所（トラックと時刻）に貼り付ける */
  pasteHere:function(){var g=S.cxAt;if(g==null)return;if(S.cxRow)S.tgtTrack=S.cxRow;pasteAt(g,null,S.cxRow);},
  thide:function(v){var t=T(v);if(!t)return;mark();t.hide=!t.hide;changed();},tlock:function(v){var t=T(v);if(!t)return;mark();t.lock=!t.lock;if(t.lock)S.sel=S.sel.filter(function(id){var c=C(id);return c&&c.tr!==v;});changed();},
  tmute:function(v){var t=T(v);if(!t)return;mark();t.mute=!t.mute;changed();},tsolo:function(v){var t=T(v);if(!t)return;mark();t.solo=!t.solo;changed();},
  cstep:function(v){var a=String(v).split('|'),c=hostById(a[0]),k=a[1];if(!c||!PROPS[k])return;mark();setProp(a[0],k,propVal(c,k)+(+a[2])*PROPS[k].step);drawTL();},
  /* キーフレーム（エフェクトページ・インスペクタの◇）。時刻は再生ヘッドの位置 */
  spdReset:function(v){var c=C(v);if(!c)return;mark();if(c.kf&&c.kf.spd){speedKfPrep(c,'spd');clearKf(c,'spd');}setSpeed(c,100);changed();},
  kfTog:function(v){var a=v.split('|'),c=C(a[0]);if(!c)return;mark();if(KF_PROPS.indexOf(a[1])<0&&c[a[1]]==null){if(a[1].indexOf('/')>0){var iv=instValue(c,a[1]),pk=a[1].split('/')[1];c[a[1]]=iv!=null?+iv:(PROPS[pk]?PROPS[pk].def:0);}else c[a[1]]=propVal(c,a[1]);}speedKfPrep(c,a[1]);toggleKf(c,a[1],S.t.edit);S.kfProp=a[1];changed();},
  kfToggle:function(){var c=fxClip();if(!c)return;mark();var cp0=curProp(c);if(KF_PROPS.indexOf(cp0)<0&&c[cp0]==null)c[cp0]=propVal(c,cp0);speedKfPrep(c,cp0);toggleKf(c,cp0,S.t.edit);changed();},
  kfEase:function(v){var c=fxClip();if(!c)return;mark();speedKfPrep(c,curProp(c));if(!setEase(c,curProp(c),S.t.edit,v))return toast('再生ヘッドの位置にキーフレームがありません');changed();},
  kfClear:function(){var c=fxClip(),p=curProp(c);if(!c||!(c.kf&&c.kf[p]))return;mark();speedKfPrep(c,p);clearKf(c,p,S.t.edit);changed();},
  kfPrev:function(){var c=fxClip();if(!c)return;var L=kfTimes(c,curProp(c)).filter(function(t){return t<S.t.edit-0.004;});if(!L.length)return;setProg(L[L.length-1]);draw();},
  kfNext:function(){var c=fxClip();if(!c)return;var L=kfTimes(c,curProp(c)).filter(function(t){return t>S.t.edit+0.004;});if(!L.length)return;setProg(L[0]);draw();},
  kfProp:function(v){S.kfProp=v;draw();},
  fxOff:function(v){var a=v.split('|'),i=a[0].indexOf('::');if(i>=0){var cc=C(a[0].slice(0,i)),key=a[0].slice(i+2);if(!cc||!cc.fxx)return;mark();delete cc.fxx[key];if(!Object.keys(cc.fxx).length)delete cc.fxx;if(cc.fxOrder)cc.fxOrder=cc.fxOrder.filter(function(x){return x!==key;});changed();return;}
    var c=C(a[0]);if(!c)return;mark();a[1].split(',').forEach(function(k){delete c[k];});changed();},
  fxApply:function(v){S.fx=v;fxApplySel(fxClip(),v);},
  trSel:function(){var c=fxClip();if(S.pDraw){pathCancel();return;}S.trSel=!S.trSel;if(S.trSel&&c&&trShape(c)==='path'){pathStart(c,'tr');return;}draw();},pathDraw:function(v){var c=C(v)||fxClip();if(!c)return;if(S.pDraw&&S.pDraw.cid===c.id){pathCancel();return;}if(S.page!=='fx'){S.sel=[c.id];ACT.go('fx');}pathStart(c,'adj');},trShape:function(v){S.trShape=v;var c=fxClip();if(c&&c.track){mark();c.track.shape=v;changed();}else draw();},trGo:function(v){var c=fxClip();if(c)trackStart(c,v==='back');},trStop:function(){trackCancel();},trOff:function(v){var c=C(v);if(!c)return;mark();delete c.trM;if(c.track)trackClear(c);else changed();},segGo:function(){var c=fxClip();if(c)segStart(c);},segStop:function(){segCancel();},segPrefs:function(){openPrefs('ai');},asrOpen:function(v){openAsr(v);},asrGo:function(){asrStart();},asrStop:function(){asrCancel();},asrClose:function(){closeAsr();},asrMode:function(v){asrRange('mode',v);},asrHead:function(v){asrRange(v,'head');},asrPrefs:function(){closeAsr();openPrefs('ai');},faceGo:function(){var c=fxClip();if(c)faceStart(c);},faceStop:function(){faceCancel();},faceT:function(v){var c=fxClip();if(!c||!c.fc)return;mark();c.fcT=v;changed();faceRemask(c);},facePick:function(v){facePick(fxClip(),+v);},stampP:function(v){S.stampP=v;draw();},stampGo:function(v){var c=fxClip();if(c)faceStamp(c,v,S.stampP||'eyes');},
  trFollow:function(){var c=fxClip();if(c)followTrack(c,S.trTarget);},trHide:function(v){var c=fxClip();if(c)hideTrack(c,v||S.trFx||'mosaic',!!S.trOut);},trClear:function(){trackClear(fxClip());},
  /* 図形を再生ヘッドの位置に置く（テロップと同じ置き方） */
  shapeAdd:function(v){addTitle('shape',S.t.edit);var c=C(S.sel[0]);if(c&&c.st==='shape'){c.spK=v;delete c.label;changed();}},
  fxPrevCut:function(){fxCut(-1);},fxNextCut:function(){fxCut(1);},
  ccReset:function(v){colorReset(v);},ccLut:function(v){pickLut(v);},ccLutOff:function(v){lutOff(v);},
  mreset:function(v){var c=C(v);if(!c)return;mark();if(c.spd||c.kf&&c.kf.spd){if(c.kf&&c.kf.spd){speedKfPrep(c,'spd');clearKf(c,'spd');}setSpeed(c,100);}['x','y','scale','rot','op'].forEach(function(k){delete c[k];});delete c.kf;changed();},
  keys:function(){openPrefs('keys');},prefs:function(){openPrefs();},ptab:function(v){S.ptab=v;S.capture=null;S.kFocus=null;renderPrefs.st=0;renderPrefs();},
  pUi:function(v){PREF.ui=+v;savePref();fit();draw();renderPrefs();},pTheme:function(v){S.theme=v;applyDesign();renderPrefs();},pAcc:function(v){S.accent=v;applyDesign();renderPrefs();},
  kSet:function(v){S.capture=v;S.kFocus=v;renderPrefs();},kCancel:function(){S.capture=null;renderPrefs();},kReset:function(v){var k=KB.filter(function(x){return x[0]===v;})[0];if(k){KEYMAP[v]=k[3].slice();saveKeys();}renderPrefs();},
  kResetAll:function(){try{localStorage.removeItem('matsuko.keys');}catch(e){}loadKeys();renderPrefs();toast('ショートカットを初期設定に戻しました');},
  undo:undo,redo:redo,
  sfb:function(){srcSeek(S.t.cut-frameSec());},sff:function(){srcSeek(S.t.cut+frameSec());},
  etab:function(v){S.etab=v;draw();},tool:function(v){S.tool=v;draw();if(v==='text')toast('タイムラインをクリックした位置にテロップを追加します');},
  sec:function(v){S.open[v]=!S.open[v];draw();},
  fxg:function(v){S.fxClosed[v]=!S.fxClosed[v];draw();},frameOut:function(){exportFrame();},tMine:function(v){applyTemplate(v);},tplNew:function(v){createTemplate(v||S.sel[0]);},tplRen:function(v){renameTemplate(v);},tplDel:function(v){deleteTemplate(v);},tcat:function(v){S.tcatClosed=S.tcatClosed||{};S.tcatClosed[v]=!S.tcatClosed[v];draw();},fxi:function(v){S.fx=v;draw();},ba:function(v){S.ba=v;draw();},kfm:function(v){S.kfMode=v;draw();},
  rmode:function(v){if(RC.on||RC.count)return;S.rmode=v;draw();},line:function(v){S.line=+v;draw();},tsel:function(v){S.tsel=+v;draw();},take:function(v){S.take=+v;S.tsel=+v;draw();},
  mute:function(v){S.mute[v]=!S.mute[v];draw();},solo:function(v){S.solo[v]=!S.solo[v];draw();},
  recGo:function(){recToggle();},recStop:function(){recStop();},recTop:function(){recToTop();},recRow:function(v){if(RC.on||RC.count)return;S.recRow=v||null;S.takeSel=null;draw();},
  takeSel:function(v){S.takeSel=v;draw();},takePlay:function(v){playTake(v);},takeAdopt:function(v){adopt(v);},takePlace:function(v){placeTake(v);},takeDel:function(v){delTake(v);},
  play:function(){if(S.page==='cut')srcPlay();else progPlay();},
  prev:function(){jump(-1);},next:function(){jump(1);},fb:function(){if(E.playing)progStop();setProg(S.t.edit-frameSec());},ff:function(){if(E.playing)progStop();setProg(S.t.edit+frameSec());},
  top:function(){setProg(0);},end:function(){setProg(progDur());},
  preset:function(v){S.preset=+v;S.x=presetX(S.preset);draw();},
  qadd:function(){var j=newJob();if(!j)return;if(HOST)return deskEnqueue(j,false);draw();toast('キューに追加しました');},
  xrun:function(){var j=newJob();if(!j)return;if(HOST)return deskEnqueue(j,true);draw();if(X&&X.run)toast('現在の書き出しが完了したら開始します');else xStart(j);},
  xpause:function(){xPause();},xcancel:function(){xCancel();},
  xdel:function(v){S.queue=S.queue.filter(function(q){return q.id!==v;});draw();},
  xsave:function(v){saveJob(S.queue.filter(function(q){return q.id===v;})[0]);},
  xview:function(v){stopAll();S.xplay=v;draw();},xback:function(){S.xplay=null;draw();},
  chk:function(){S.bin='wn';var w=P.media.filter(function(m){return m.r==='wn';})[0];if(w)S.media=w.id;go('media');},
  link:function(){pickScriptFile();},
  scrPick:function(){pickScriptFile();},scrImport:function(){if(scriptSettings().team)teamImport();else importScript();},teamPick:function(){teamPick();},mbSites:function(){mbSites();},credCand:function(v){credCand(v);},creditFmt:function(v){creditFmt(v);},mbFind:function(v){mbFind(v);},termsDlg:function(){termsDlg();},termsOk:function(v){termsOk(v);},asrc:function(v){S.asrc=v;draw();},libTab:function(v){S.libTab=v;draw();},libReload:function(){libReset();draw();},libAdd:function(v){libImport(v);},libWeb:function(v){libWeb(v);},mbDl:function(){mbDownloads();},mbImp:function(v){mbImp(v);},credPick:function(v){credPick(v);},credSet:function(v){credSet(v);},credOff:function(v){credOff(v);},credits:function(){credits();},creditCopy:function(){creditCopy();},creditCsv:function(){creditSave();},teamGet:function(v){teamGet(v);},teamOff:function(){teamOff();},scrUndo:function(){undoImport();},scrFilter:function(v){S.scrFilter=v;draw();},scrOrphan:function(){S.scrFilter='orphan';go('script');},
  scrLink:function(v){linkClips(v,S.sel.slice());},scrUnlink:function(v){unlink(v);},scrOk:function(v){confirmLink(v);},scrClip:function(v){gotoClip(v);},scrRow:function(v){gotoRow(v);},
  impNo:function(){closeImport();},impGo:function(){applyImport();},
  psScriptPick:function(){pickScriptFile();},psScriptOff:function(){setScriptSetting('path');setScriptSetting('name');syncScriptWatch(true);renderProjectSettings();},
  projOpenFile:function(){if(HOST)return unpackProject();openProjectFile();},
  /* 保存：プロジェクトを素材ごと 1 つのファイル（.matsuko）に保存する。2 回目からは同じファイルに上書き。名前を付けて保存は保存先を選び直す */
  save:function(){if(HOST){if(S.od&&S.od.p===P&&ACT.cloudSave)return ACT.cloudSave();return packProject(false);}saveProjectFile(false);},saveAs:function(){if(HOST)return packProject(true);saveProjectFile(true);},
  /* プロジェクトを開く：デスクトップ版はプロジェクトファイル（.matsuko）とプロジェクトフォルダー（project.json）のどちらでも。ブラウザ版はプロジェクトファイル */
  open:function(){if(HOST)return openProject(function(){return HOST.project.openDialog();});webOpenDlg();},
  /* ブラウザ版：このブラウザに保存したプロジェクト（webProjects.ts） */
  phPane:function(v){setPhonePane(v);draw();},
  webOpen:function(v){webOpen(v);},webDel:function(v){webDelete(v);},webFile:function(){document.getElementById('dlg').hidden=true;openProjectFile();},webNew:function(){webNewDlg();},

  npOk:function(){createProject();},closeSave:function(){closeSave();},closeNoSave:function(){closeNoSave();},relink:function(v){var m=M(v);if(m&&HOST)relink(m);},
  new:function(){if(HOST)return newProjectDlg();webNewDlg();},
  /* サンプル：デスクトップ版は今のプロジェクトと置き換える。ブラウザ版は新しいプロジェクトとして開く（今のプロジェクトは一覧に残る） */
  sample:function(){if(!HOST)return webCreate(D.title,sampleProject()).then(function(){toast('サンプルプロジェクトを開きました');});ask('サンプルプロジェクトを開く','現在のプロジェクトを破棄して、サンプルプロジェクトに戻します。','開く',function(){resetProject(sampleProject());});},
  about:function(){var host=window.MatsukoHost;
    var show=function(rows){infoDlg('Matsuko Editor',rows.map(function(r){return '<div class="kv" style="padding:0"><span>'+h(r[0])+'</span><span style="word-break:break-all">'+h(r[1])+'</span></div>';}).join(''));};
    if(host&&host.envInfo)host.envInfo().then(function(i){show([['バージョン',i.appVersion+'（デスクトップ版）'],['OS',i.os+' / '+i.arch],['FFmpeg',i.ffmpeg||'見つかりません'],['FFprobe',i.ffprobe||'見つかりません']]);}).catch(function(e){show([['バージョン','デスクトップ版'],['エラー',String(e)]]);});
    else{var ua=navigator.userAgent,br=/Edg\//.test(ua)?'Edge':/Firefox\//.test(ua)?'Firefox':/CriOS|Chrome\//.test(ua)?'Chrome':/Safari\//.test(ua)?'Safari':'ブラウザ',
      os=/iPad|iPhone/.test(ua)||(/Macintosh/.test(ua)&&navigator.maxTouchPoints>1)?'iPadOS / iOS':/Android/.test(ua)?'Android':/Windows/.test(ua)?'Windows':/Mac OS X/.test(ua)?'macOS':/CrOS/.test(ua)?'ChromeOS':/Linux/.test(ua)?'Linux':'—';
      show([['バージョン',(typeof __APP_VERSION__!=='undefined'?__APP_VERSION__:'—')+'（ブラウザ版）'],['更新日時',typeof __BUILD_TIME__!=='undefined'?__BUILD_TIME__:'—'],['ブラウザ',br+' / '+os],['動作環境',ua]]);}},
  help:function(){toast('メディアで読み込み → カットでイン・アウトを決めて追加 → 編集で並べ替え・分割 → 出力で書き出し');},
  dlgOk:function(){document.getElementById('dlg').hidden=true;var f=ask.fn;ask.fn=null;if(f)f();},dlgNo:function(){if(ASR.cid){closeAsr();return;}document.getElementById('dlg').hidden=true;ask.fn=null;S.capture=null;if(S.page==='edit')draw();},
  hist:function(){openHistory();},hRestore:function(v){restoreHistory(v);},
  tLook:function(v){var pr=presetById(v);if(!pr)return;if(styleSelection(pr))return toast('選んだ文字を「'+pr.name+'」にしました');var lk=function(){return JSON.parse(JSON.stringify(pr.look));};
    var L=S.sel.map(C).filter(function(c){return c&&c.type==='title'&&!locked(c);});
    if(L.length){mark();L.forEach(function(c){c.look=lk();c.lookId=pr.id;if(pr.font){c.font=pr.font;delete c.weight;}});changed();return toast('スタイルを「'+pr.name+'」にしました');}
    addTitle('center',S.t.edit);var c=C(S.sel[0]);if(c&&c.type==='title'){c.look=lk();c.lookId=pr.id;if(pr.font){c.font=pr.font;delete c.weight;}changed();}},
  updCheck:function(){checkUpdate(false);},updInstall:function(){installUpdate();},logOpen:function(){if(HOST)HOST.log.open().catch(function(e){toast(String(e));});},logSave:function(){if(HOST)HOST.log.save().then(function(p){if(p)toast('ログを保存しました');}).catch(function(e){toast(String(e));});},
  /* スマホ（phone.ts）：☰ メニュー・下から出るシート・道具バー */
  phMenu:function(){if(phMenuWas())return;var b=document.querySelector('#top [data-a="phMenu"]');if(b)openPhoneMenu(b);},
  phSheet:function(v){S.phSheet=S.phSheet===v?null:(v||null);draw();},
  phTool:function(v){if(S.phSheet==='l'&&S.etab===v){S.phSheet=null;}else{S.etab=v;S.phSheet='l';}draw();},
  phDesel:function(){S.sel=[];if(S.phSheet==='r')S.phSheet=null;draw();},
  insToggle:function(){toggleInspector();},insTab:function(v){S.insTab=v;draw();},
  binAdd:function(){addBin();},binRen:function(v){S.binEdit=v;S.bin='b:'+v;draw();focusBinName();},binDel:function(v){deleteBin(v);},
  aview:function(v){S.aview=v;saveAview();draw();},
  trApply:function(v){applyTransition(v);},trDel:function(v){var c=C(v);if(!c||!c.xin)return;mark();delete c.xin;changed();},
  aiInstall:function(v){aiInstall(v);},aiInstallAll:function(){aiInstallAll();},aiCancelAll:function(){aiCancelAll();},aiCancel:function(v){aiCancel(v);},aiRemove:function(v){aiRemove(v);},trMethod:function(v){S.trMethod=v;draw();},trFind:function(){var c=fxClip();if(c)trackFind(c);},
  fxTl:function(v){S.fxTl=v;try{localStorage.setItem('matsuko.fxTl',v);}catch(e){}draw();},
  tSplit:function(v){var c=v?C(v):primary();if(c)splitChars(c);},
  tSet:function(v){var i=v.indexOf('|'),k=v.slice(0,i),x=v.slice(i+1),L=S.sel.map(C).filter(function(c){return c&&c.type==='title'&&!locked(c);});if(!L.length)return;mark();/* 太字・斜体は押すたびに切り替える（選んだテロップのうち 1 つでも付いていなければ、全部に付ける） */
    if(k==='bold'||k==='italic'){var on=!L.every(function(c){return +c[k];});L.forEach(function(c){if(on)c[k]=1;else delete c[k];});changed();return;}
    L.forEach(function(c){c[k]=k==='weight'?+x:x;});changed();},
  tLookOff:function(){if(unstyleSelection())return toast('選んだ文字を全体と同じ見た目に戻しました');var L=S.sel.map(C).filter(function(c){return c&&c.type==='title'&&c.look;});if(!L.length)return;mark();L.forEach(function(c){delete c.look;delete c.lookId;});changed();toast('スタイルを解除しました');},
  /* プロジェクトの名前を変える（P.name。画面の上・ウインドウの名前・書き出しのファイル名に使う。デスクトップ版のフォルダーの名前は変えない） */
  openPortal:function(){if(HOST&&HOST.openApp)HOST.openApp('portal').catch(function(e){toast(String(e));});},
  projRename:function(){var cur=projName()||(P.sample?D.title:'');nameDlg('プロジェクト名を変更',cur,'変更',function(name){if(name===cur)return;P.name=name;changed();toast('プロジェクト名を「'+name+'」にしました');},80);},
  psOpen:function(){openProjectSettings();},psTab:function(v){S.pstab=v;renderProjectSettings();},psSet:function(v){var i=v.indexOf('|');setPs(v.slice(0,i),v.slice(i+1));},psProxy:function(){rebuildProxies();},
  todo:function(){toast('この機能は現在利用できません');}
};
Object.assign(ACT,PKG_ACT);
}
