// @ts-nocheck
import { ps } from './projectSettings';
import { syncNativeMenu } from './menus';
import { historyReset, historyTick } from './history';
// 画面本体（ブラウザ版から機械的に分けたもの）。型は少しずつ付けていく（docs/tauri-plan.md の M2）
import { C, M, P, emptyProject, migrate, setP, uid } from './project';
import { S } from './state';
import { queryLocalFontsIfGranted, setSystemFonts } from './titleStyles';
import { btn, h, hm } from './util';
import { saveP, saveTimer, setHIST, setREDO } from './store';
import { IMP, nextCode } from './importWeb';
import { E, clampProg, dropEl, redrawProg } from './engine';
import { SRC, stopAll } from './source';
import { draw, go, head } from './render';
import { resetProject, toast } from './menus';
import { bytes, progressHide, progressOn, progressSet, progressShow } from './progressDlg';
import { ACT } from './actions';
import { odOn, gdOn, openById, openShare, shareOk } from './onedrive';

/* ================================================================
   デスクトップ版（Tauri）：window.MatsukoHost があるときだけ使う。
   プロジェクトはフォルダー（project.json と cache/）に自動保存し、素材は元のファイルのパスで参照する。
   素材の解析・サムネイル・波形・プロキシは FFmpeg が裏で作り、"media-job" で進み具合が届く
   ================================================================ */
export var HOST;
export var JOBS;/* 素材id → {thumb:p, peaks:p, proxy:p}（動いている作業の進み具合） */
export var RECENT;
/** プロジェクトの名前：名前を変えていればその名前、なければ（デスクトップ版は）フォルダーの名前 */
export function projName(){return P&&P.name?P.name:HOST&&HOST.project.current?HOST.project.current.name:null;}
/* project.json に書く形。詳しい波形（wf）は大きいので、プロジェクトの cache/wave に置く（開くたびに読み直す） */
export function forDisk(){return JSON.parse(JSON.stringify(P,function(k,v){return k==='url'||k==='loading'||k==='wf'?undefined:v;}));}
/* プロジェクトがまだなければ「無題のプロジェクト」を書類フォルダーに作る（素材を読み込んだときなど） */
export function ensureProject(){if(!HOST)return Promise.resolve();if(HOST.project.current)return Promise.resolve(HOST.project.current);
  if(P.sample)resetProject(emptyProject());
  return HOST.project.create('無題のプロジェクト',null,forDisk()).then(function(o){historyReset();historyTick('open');S.savedAt=hm();head();refreshRecent();toast('プロジェクト「'+o.name+'」を作成しました');return o;});}
export function saveNow(){if(!HOST||!HOST.project.current)return Promise.resolve(false);clearTimeout(saveTimer);
  return HOST.project.save(forDisk()).then(function(){S.savedAt=hm();var e=document.querySelector('[data-saved]');if(e)e.textContent='● 自動保存済み '+S.savedAt;return true;}).catch(function(e){toast('保存できませんでした：'+e);return false;});}
export function refreshRecent(){if(HOST)HOST.project.recent().then(function(r){RECENT=r||[];syncNativeMenu();}).catch(function(){});}
/* 素材のファイルを画面で読める URL にする：プロキシ → 元のファイル（そのまま再生できるとき） */
export function mediaUrl(m){if(!HOST||!m.file)return null;if(m.proxyPath)return HOST.media.url(m.proxyPath);if(!m.missing&&m.path&&m.pl!==0)return HOST.media.url(m.path);return null;}
/* 開いたプロジェクトを画面に入れる */
export function loadOpened(o){stopAll();Object.keys(E.els).forEach(dropEl);E.imgs={};JOBS={};
  var np=migrate(o.project);np.saveFile=o.pkg||null;np.media.forEach(function(m){if(!m.file)return;m.px=m.np?(m.proxyPath?1:0):-1;m.url=mediaUrl(m);});
  setP(np);setHIST([]);setREDO([]);S.media=P.media[0]?P.media[0].id:null;S.src=(P.media.filter(function(m){return m.k==='映像';})[0]||{}).id||null;S.sel=[];S.t.edit=0;S.t.cut=0;S.bin='all';S.pps=null;S.tlx=S.tly=0;SRC.id=null;SRC.el=null;
  clampProg();S.savedAt=null;S.dirty=false;refreshRecent();draw();historyReset();historyTick('open');checkPkg(true);
  if(o.missing&&o.missing.length)toast(o.missing.length+'件の素材ファイルが見つかりません。メディアページで「再リンク」をクリックしてください');
  P.media.forEach(function(m){queueJobs(m);});
  /* ブラウザ版で保存したプロジェクトファイルの素材には、そのまま再生できるか（pl）・プロキシが要るか（np）の情報がない。調べて足す */
  var unk=P.media.filter(function(m){return m.file&&m.path&&!m.missing&&m.pl==null&&(m.k==='映像'||m.k==='音声');});
  if(unk.length)HOST.media.probe(unk.map(function(m){return m.path;})).then(function(list){list.forEach(function(x,i){var m=unk[i],inf=x&&x.info;if(!m||!inf||P.media.indexOf(m)<0)return;
    m.pl=inf.playable?1:0;m.np=inf.needsProxy?1:0;m.px=m.np?(m.proxyPath?1:0):-1;m.url=mediaUrl(m);if(m.np)queueJobs(m);});saveP();draw();}).catch(function(){});}
/* 足りないもの（サムネイル・波形・プロキシ）を作ってもらう */
export function queueJobs(m,force){if(!HOST||!m.file||m.missing||!m.path||!HOST.project.current)return;
  var r={id:m.id,path:m.path,kind:m.k==='テイク'?'音声':m.k,duration:m.d||0,thumb:(m.k==='映像'||m.k==='画像')&&(force||!m.thumb),peaks:m.k!=='画像'&&!m.noAudio&&(force||!m.peaks||!m.wf),proxy:!!m.np&&(force||!m.proxyPath),proxyHeight:ps().proxy};
  if(!r.thumb&&!r.peaks&&!r.proxy)return;JOBS[m.id]=JOBS[m.id]||{};['thumb','peaks','proxy'].forEach(function(k){if(r[k])JOBS[m.id][k]=0;});
  HOST.media.process([r]).catch(function(e){delete JOBS[m.id];toast(String(e));});}
/* ファイルのパスから読み込む（ダイアログ・ドロップ） */
/** 読み込んだあとに呼ぶもの（mediaLink.ts の素材の元の自動付けなど） */
export var onImported=[];
export function importPaths(paths,each,done){if(!paths||!paths.length)return;var have={};P.media.forEach(function(m){if(m.path)have[m.path]=m;});
  var dup=paths.filter(function(p){return have[p];});paths=paths.filter(function(p){return !have[p];});
  if(!paths.length){S.media=have[dup[0]].id;draw();return toast('すでに読み込んである素材です');}
  IMP.total+=paths.length;IMP.cur=paths[0].split(/[\\/]/).pop();draw();
  ensureProject().then(function(){return HOST.media.probe(paths);}).then(function(list){var added=[],bad=[];
    list.forEach(function(x){IMP.done++;var i=x.info;if(!i){bad.push(x.file+(x.error?'（'+x.error+'）':''));return;}var k=i.kind;
      var m={id:uid('m'),n:x.file.replace(/\.[^.]+$/,''),k:k,d:k==='画像'?0:i.duration,c:nextCode(k),r:'wn',sr:'—',f:x.file,path:x.path,size:x.size,res:i.res,np:i.needsProxy?1:0,pl:i.playable?1:0,px:i.needsProxy?0:-1,
        ho:'—',src:'読み込んだファイル',pm:'未入力',ex:'—',line:'—',rate:'未確認',file:1,col:['#3a4a5a','#2a3644'],added:hm()};
      if(k==='映像'){m.inP=0;m.outP=m.d;if(!i.hasAudio)m.noAudio=1;}
      if(each)each(m);m.url=mediaUrl(m);P.media.push(m);added.push(m);});
    IMP.total=IMP.done=0;
    if(bad.length)toast(bad.length+'件は読み込めませんでした：'+bad.slice(0,2).join('、'));
    if(added.length){S.media=added[0].id;S.bin='all';if(!bad.length)toast(added.length+'件を読み込みました。サムネイルと波形はバックグラウンドで作成します');saveP();draw();added.forEach(function(m){queueJobs(m);});}else draw();
    if(added.length)onImported.forEach(function(f){try{f(added);}catch(e){}});
    if(done)done(added);
  }).catch(function(e){IMP.total=IMP.done=0;toast('読み込めませんでした：'+e);draw();});}
/* 作業の進み具合：作業中は該当の表示だけ書き換え、終わったら画面を描き直す（ドラッグや入力の邪魔をしない） */
export function jobText(m,short){var j=JOBS[m.id]||{};if(m.missing)return '<span class="t-wn">'+(short?'見つかりません':'ファイルが見つかりません')+'</span>';
  if(j.proxy!=null)return '<span class="t-ac">'+(short?'作成中 ':'プロキシ作成中 ')+Math.round(j.proxy*100)+'%</span>';if(j.thumb!=null||j.peaks!=null)return '<span class="t-ac">解析中</span>';return '';}
export function jobsFoot(){var ids=Object.keys(JOBS).filter(function(id){return M(id)&&Object.keys(JOBS[id]).length;});if(!ids.length)return '';
  var px=ids.filter(function(id){return JOBS[id].proxy!=null;}),cur=px[0]?M(px[0]):null;
  return '<span style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:220px">'+(cur?'プロキシ作成中：'+h(cur.n):'サムネイルと波形を作成中')+'</span>'+(cur?'<div class="prog" style="width:140px;flex:none"><i data-jobbar style="width:'+Math.round(JOBS[cur.id].proxy*100)+'%"></i></div><span class="t-ac" data-jobpct>'+Math.round(JOBS[cur.id].proxy*100)+'%</span>':'')+
    '<span class="mu" style="white-space:nowrap">あと '+ids.length+'件</span><span class="grow"></span>';}
export var lateDraw;
export function drawWhenIdle(){if(lateDraw)return;lateDraw=setTimeout(function again(){var a=document.activeElement,busy=PDOWN||(a&&(a.tagName==='TEXTAREA'||(a.tagName==='INPUT'&&a.type!=='range'&&a.type!=='checkbox'))||a&&a.isContentEditable);
  if(busy){lateDraw=setTimeout(again,400);return;}lateDraw=0;draw();},120);}
export var PDOWN;
export function onJob(e){var m=M(e.id),j=JOBS[e.id]=JOBS[e.id]||{};if(!m){delete JOBS[e.id];return;}
  if(e.state==='progress'){j[e.kind]=e.p;if(e.kind==='proxy'){m.px=e.p;[].forEach.call(document.querySelectorAll('[data-pxt="'+m.id+'"]'),function(x){x.innerHTML=jobText(m,x.hasAttribute('data-short'));});
    var b=document.querySelector('[data-jobbar]'),t=document.querySelector('[data-jobpct]');if(b&&JOBS[e.id].proxy!=null){b.style.width=Math.round(e.p*100)+'%';if(t)t.textContent=Math.round(e.p*100)+'%';}}return;}
  delete j[e.kind];if(!Object.keys(j).length)delete JOBS[e.id];var d=e.data||{};
  if(e.state==='error'){if(e.kind==='proxy'){m.px=-2;toast('「'+m.n+'」のプロキシを作れませんでした。元のファイルで編集します');}else if(e.kind==='peaks'&&m.k==='映像')m.noAudio=1;drawWhenIdle();return;}
  if(e.kind==='thumb'){m.thumb=d.thumb;if(d.col)m.col=d.col;}
  else if(e.kind==='peaks'){if(d.peaks){m.peaks=d.peaks;if(d.wf)m.wf=d.wf;}else if(m.k==='映像')m.noAudio=1;}
  else if(e.kind==='proxy'){m.proxyPath=d.proxyPath;m.px=1;m.url=mediaUrl(m);delete E.imgs[m.id];redrawProg();}
  saveP();drawWhenIdle();}
/* 見つからない素材を、選んだファイルに付け替える */
export function relink(m){HOST.media.pick(false).then(function(p){if(!p||!p.length)return;return HOST.media.probe(p).then(function(r){var x=r[0],i=x&&x.info;if(!i)return toast('このファイルは読み込めません'+(x&&x.error?'：'+x.error:''));
    if(i.kind!==m.k)return toast('種類が違うファイルです（'+m.k+'の素材に'+i.kind+'は付け替えられません）');
    var warn=m.d&&i.duration&&Math.abs(i.duration-m.d)>0.5;
    m.path=x.path;m.f=x.file;m.size=x.size;m.res=i.res;m.np=i.needsProxy?1:0;m.pl=i.playable?1:0;delete m.missing;delete m.proxyPath;m.px=m.np?0:-1;m.url=mediaUrl(m);
    Object.keys(E.els).forEach(function(id){var c=C(id);if(c&&c.m===m.id)dropEl(id);});delete E.imgs[m.id];
    saveP();draw();queueJobs(m,true);toast(warn?'再リンクしました。長さが元の素材と異なるため、タイムラインのクリップを確認してください':'再リンクしました');});}).catch(function(e){toast(String(e));});}
/* 新規プロジェクト：名前と場所を決める */
/* 新規プロジェクト：名前だけ決める（作業用のフォルダーはアプリのデータの中に作る。保存するとプロジェクトファイル .matsuko になる） */
export function newProjectDlg(){var d=document.getElementById('dlg');
  d.innerHTML='<div class="dlg" role="dialog" aria-modal="true" aria-labelledby="dlgT" style="width:420px"><h2 id="dlgT">新規プロジェクト</h2>'+
    '<div class="fg" style="grid-template-columns:72px 1fr"><span class="t2">名前</span><input class="inp" id="npName" value="無題のプロジェクト" aria-label="プロジェクトの名前"></div>'+
    '<div class="row" style="gap:8px;justify-content:flex-end;margin-top:12px">'+btn('キャンセル','dlgNo','','sec')+btn('作成','npOk','','pri')+'</div></div>';d.hidden=false;var i=d.querySelector('#npName');i.focus();i.select();
  i.addEventListener('keydown',function(e){if(e.key==='Enter'){e.preventDefault();ACT.npOk();}});}
export function createProject(){var d=document.getElementById('dlg'),name=(d.querySelector('#npName').value||'').trim()||'無題のプロジェクト';
  saveNow().then(function(){var np=emptyProject();np.name=name;return HOST.project.create(name,null,np);}).then(function(o){d.hidden=true;loadOpened(o);go('media');toast('プロジェクト「'+o.name+'」を作成しました');}).catch(function(e){toast(String(e));});}
export function openProject(fn){PKG=1;saveNow().then(fn).then(function(o){pkgEnd();if(o){loadOpened(o);toast('「'+o.name+'」を開きました');}}).catch(function(e){pkgEnd();toast(String(e));});}
export function fileItems(){var o=[['新規プロジェクト…','new'],['プロジェクトを開く…','open']];
  if(HOST){var r=RECENT.filter(function(x){return !HOST.project.current||x.dir!==HOST.project.current.dir;}).slice(0,5);if(r.length){o.push('-',{h:'最近使ったプロジェクト'});r.forEach(function(x,i){o.push([h(x.name),'orec:'+i]);});}}
  else o=[['新規プロジェクト…','new'],['プロジェクトを開く…','open']];
  /* 保存：プロジェクトを素材ごと 1 つのファイル（.matsuko）に保存する（ブラウザ版は projectFile.ts、デスクトップ版は package.rs） */
  /* ブラウザ版（Yahibo Studio のサイト）：OneDrive に保存する・開く（onedrive.ts） */
  var od=odOn()?['-',['OneDrive に保存','odSave'],['OneDrive に別の名前で保存…','odSaveAs'],['OneDrive から開く…','odOpen']]:[];
  if(gdOn())od=od.concat(['-',['Google ドライブに保存','gdSave'],['Google ドライブに別の名前で保存…','gdSaveAs'],['Google ドライブから開く…','gdOpen']]);
  /* チームで共有（段階 4）：Yahibo Studio にログインしていて、クラウドに保存しているとき */
  if(od.length&&shareOk())od=od.concat([['チームに共有…','teamShare']]);
  return o.concat(['-',['サンプルプロジェクトを開く…','sample'],'-',['素材を読み込む…','imp'],'-',['保存','save'],['名前を付けて保存…','saveAs']],od,['-',['書き出し…','go:export'],['現在のフレームを画像で書き出す…','frameOut'],'-',['環境設定…','prefs']]);}
/* ほかのモジュールから置き換えるための関数 */
export function setJOBS(v){JOBS=v;}

/* 読み込んだときの準備。元のファイルの順番を守るため、main.ts が順に呼ぶ */
export function init(){
HOST=window.MatsukoHost&&window.MatsukoHost.desktop?window.MatsukoHost:null;
JOBS={};
RECENT=[];
lateDraw=0;
PDOWN=false;
document.addEventListener('pointerdown',function(){PDOWN=true;},true);
addEventListener('pointerup',function(){PDOWN=false;},true);
addEventListener('pointercancel',function(){PDOWN=false;},true);
if(HOST){HOST.media.onJob(onJob);
  /* 画面の中で起きた予期しないエラーは、アプリのログに残す（ヘルプ › ログのフォルダーを開く） */
  addEventListener('error',function(e){try{HOST.log.write('error','ui: '+(e.message||'')+' @ '+(e.filename||'')+':'+(e.lineno||''));}catch(x){}});
  addEventListener('unhandledrejection',function(e){try{var r=e.reason;HOST.log.write('error','ui promise: '+(r&&r.message?r.message:String(r)));}catch(x){}});
  if(HOST.systemFonts)HOST.systemFonts().then(function(v){setSystemFonts(v||[]);if(S.page==='edit')draw();}).catch(function(){});
  /* ドロップの枠：落としたあとに遅れて届く over では出し直さない。over が来なくなったら消す（残ったままにしない） */
  var dropT=0,dropAt=0,dropHide=function(){clearTimeout(dropT);document.getElementById('drop').hidden=true;};
  HOST.onFileDrag(function(e){var ov=document.getElementById('drop');
    if(e.type==='over'){if(Date.now()-dropAt<800)return;ov.hidden=false;clearTimeout(dropT);dropT=setTimeout(dropHide,1500);}
    else if(e.type==='leave')dropHide();
    else{dropAt=Date.now();dropHide();var ps=e.paths||[];
      /* 読み込みは、知らせを受け終わってから始める */
      setTimeout(function(){importPaths(ps);if(ps.length&&S.page!=='media'&&S.page!=='edit'&&S.page!=='cut'&&S.page!=='audio')go('media');},0);}});
  addEventListener('pagehide',function(){saveNow();});}
else queryLocalFontsIfGranted().then(function(ok){if(ok&&S.page==='edit')draw();});
}

/* ---------- プロジェクトファイル（.matsuko）：素材ごと 1 つのファイルに保存する・開く（package.rs） ---------- */
/** 保存（asNew：名前を付けて保存。保存先を選び直す）。保存先は P.saveFile（前に保存した・開いた .matsuko） */
export function packProject(asNew,force){if(!HOST.project.current)return ensureProject().then(function(){if(HOST.project.current)packProject(true);});
  if(P.media.some(function(m){return m.loading;}))return toast('素材の読み込みが完了してから保存してください');
  var dest=asNew?null:(P.saveFile||null);
  if(dest&&S.pkgRo&&!force){roDlg();return Promise.resolve(null);}
  PKG=1;progressShow('プロジェクトを保存しています');progressSet(null);return saveNow().then(function(){
    return HOST.project.pack(forDisk(),dest,!!force).then(function(p){pkgEnd();if(!p)return null;if(P.saveFile!==p){P.saveFile=p;saveP();}S.dirty=false;S.pkgRo=null;toast('「'+p.split(/[\\/]/).pop()+'」に保存しました');checkPkg(false);head();return p;});})
    .catch(function(e){pkgEnd();e=String(e&&e.message||e);
      if(e==='CHANGED'){changedDlg();return null;}
      if(e==='LOCKED'){toast('ほかの人が使っているため、このファイルには保存できません');return null;}
      toast('保存できませんでした：'+e);return null;});}
export function unpackProject(path){PKG=1;progressShow('プロジェクトを開いています');progressSet(null);
  return saveNow().catch(function(){}).then(function(){return HOST.project.unpack(path||null);}).then(function(o){pkgEnd();if(o){loadOpened(o);refreshRecent();toast('「'+o.name+'」を開きました（'+o.dir+'）');}return o||null;})
    .catch(function(e){pkgEnd();toast('開けませんでした：'+e);return null;});}
/* 保存・取り出しの進み具合（package.rs が送る）：進み具合の画面を出して更新する。閉じるのは、保存・開くが終わったとき */
var PKG=0; /* 保存・開くの最中（このときだけ進み具合を出す。終わったあとに届いた知らせで画面を出し直さない） */
function pkgEnd(){PKG=0;progressHide();}
export function watchPackageProgress(){if(!HOST||!HOST.project.onPackageProgress)return;HOST.project.onPackageProgress(function(p){
  if(!PKG)return;if(!progressOn())progressShow(p.phase==='save'?'プロジェクトを保存しています':'プロジェクトを開いています');
  progressSet(p.total?p.done/p.total:1,p.name?p.name+'（'+bytes(p.done)+'／'+bytes(p.total)+'）':'仕上げています…');});}
/** OS から開くように頼まれた .matsuko があれば開く（あれば true） */
export function openPending(){return HOST.project.takePending().then(function(p){if(p){unpackProject(p);return true;}
  /* Yahibo Studio Portal の「最近のプロジェクト」から開くように頼まれたとき */
  return HOST.project.takeGd().then(function(g){if(g){if(/^share:[A-Za-z0-9_-]{1,40}$/.test(g[1]||''))openShare(g[1].slice(6),'gd',g[0]);else openById('gd',g[0]);return true;}
  return HOST.project.takePortal().then(function(dir){if(!dir)return false;if(HOST.project.current&&HOST.project.current.dir===dir)return true;openProject(function(){return HOST.project.openRecent(dir);});return true;});});}).catch(function(){return false;});}

/* ---------- 閉じるとき：プロジェクトファイルに保存していない変更があれば聞く ----------
   変更は作業用のフォルダーに自動で残っている（最近使ったプロジェクトから開ける）が、.matsuko には「保存」するまで入らない */
export function watchClose(){if(!HOST||!HOST.window)return;HOST.window.onCloseRequested(function(){
  if(!S.dirty||!HOST.project.current||!(P.media.length||P.clips.length))return false;
  var d=document.getElementById('dlg'),name=projName()||'無題のプロジェクト';
  d.innerHTML='<div class="dlg" role="dialog" aria-modal="true" aria-labelledby="dlgT" style="width:460px"><h2 id="dlgT">保存しますか</h2><p>「'+h(name)+'」には、プロジェクトファイル（.matsuko）に保存していない変更があります。</p>'+
    '<div class="row" style="gap:8px;justify-content:flex-end">'+btn('キャンセル','dlgNo','','sec')+btn('保存しないで閉じる','closeNoSave','','sec')+btn('保存して閉じる','closeSave','','pri')+'</div></div>';
  d.hidden=false;var b=d.querySelector('[data-a="closeSave"]');if(b)b.focus();return true;});}
export function closeSave(){document.getElementById('dlg').hidden=true;packProject(false).then(function(p){if(p)HOST.window.close();});}
/* ---------- 同期フォルダーのプロジェクトファイル（docs/cloud-storage-plan.md の段階 2：pkglock.rs） ----------
   開いたとき：ほかの人が使っていれば読み取り専用（S.pkgRo）。使っていなければロックを取る。競合したコピーがあれば知らせる */
function owner(o){return (o.user||'')+(o.host?'（'+o.host+'）':'');}
export function checkPkg(opened){if(!HOST||!HOST.project.pkgInfo)return;var f=P.saveFile;
  if(!f){S.pkgRo=null;HOST.project.pkgLock(null).catch(function(){});return;}
  HOST.project.pkgInfo(f).then(function(i){if(f!==P.saveFile||!i)return;
    if(i.locked_by){S.pkgRo=i.locked_by;if(opened)toast(owner(i.locked_by)+' が編集中のため、読み取り専用で開きました');}
    else{S.pkgRo=null;HOST.project.pkgLock(f).catch(function(){});}
    head();
    if(opened&&i.changed&&!i.locked_by)newerDlg();
    else if(i.conflicts&&i.conflicts.length)conflictDlg(i.conflicts);}).catch(function(){});}
function dlg(title,body,btns){var d=document.getElementById('dlg');
  d.innerHTML='<div class="dlg" role="dialog" aria-modal="true" aria-labelledby="dlgT" style="width:480px"><h2 id="dlgT">'+title+'</h2>'+body+'<div class="row" style="gap:8px;justify-content:flex-end;flex-wrap:wrap">'+btns+'</div></div>';
  d.hidden=false;var b=d.querySelector('.pri');if(b)b.focus();}
function fname(p){return String(p).split(/[\\/]/).pop();}
/** 読み取り専用のときの「保存」 */
function roDlg(){dlg('読み取り専用で開いています','<p>「'+h(fname(P.saveFile))+'」は '+h(owner(S.pkgRo))+' が編集中のため、上書き保存できません。</p>',
  btn('キャンセル','dlgNo','','sec')+btn('名前を付けて保存','pkgSaveAs','','pri'));}
/** 保存しようとしたら、ほかの PC で保存されていた */
function changedDlg(){dlg('ほかの PC で保存されています','<p>「'+h(fname(P.saveFile))+'」は、開いたあとにほかの PC で保存されています。上書きすると、その変更は消えます。</p>',
  btn('キャンセル','dlgNo','','sec')+btn('上書きする','pkgForce','','sec')+btn('名前を付けて保存','pkgSaveAs','','pri'));}
/** 開いた作業用のフォルダーより新しい版が、ほかの PC で保存されている */
function newerDlg(){dlg('新しい版があります','<p>「'+h(fname(P.saveFile))+'」は、ほかの PC で保存された新しい版があります。</p>',
  btn('このまま使う','dlgNo','','sec')+btn('新しい版を開く','pkgReopen','','pri'));}
/** 同期のアプリが作った「競合したコピー」（消さない。開いて見比べられる） */
function conflictDlg(L){dlg('競合したコピーがあります','<p>同期のときに、同じプロジェクトのコピーが作られています。</p><div class="pkgcf">'+
  L.map(function(p){return '<div class="row" style="gap:8px;justify-content:space-between"><span class="pdpath" title="'+h(p)+'">'+h(fname(p))+'</span>'+btn('開く','pkgOpenCopy',p,'s')+'</div>';}).join('')+'</div>',
  btn('閉じる','dlgNo','','pri'));}
export var PKG_ACT={
  pkgSaveAs:function(){document.getElementById('dlg').hidden=true;packProject(true);},
  pkgForce:function(){document.getElementById('dlg').hidden=true;packProject(false,true);},
  pkgReopen:function(){document.getElementById('dlg').hidden=true;var f=P.saveFile;if(f)unpackProject(f);},
  pkgOpenCopy:function(p){document.getElementById('dlg').hidden=true;if(p)unpackProject(p);}
};
export function closeNoSave(){document.getElementById('dlg').hidden=true;saveNow().catch(function(){}).then(function(){HOST.window.close();});}
