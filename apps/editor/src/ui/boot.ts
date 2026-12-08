// @ts-nocheck
import { historyReset, historyTick } from './history';
// 画面本体（ブラウザ版から機械的に分けたもの）。型は少しずつ付けていく（docs/tauri-plan.md の M2）
import { C, M, P, migrate, setP } from './project';
import { S } from './state';
import { IDB } from './store';
import { HOST, loadOpened, openPending, refreshRecent, watchClose, watchPackageProgress } from './desktop';
import { E, clampProg, setProg } from './engine';
import { changed } from './store';
import { draw } from './render';
import { webBoot } from './webProjects';
import { toast } from './menus';


/* 読み込んだときの準備。元のファイルの順番を守るため、main.ts が順に呼ぶ */
export function init(){
/* テスト用：再生エンジンと、プロジェクトを差し替える関数（tests/playback.mjs が使う） */
window.__matsuko={E:E,S:S,P:function(){return P;},setP:setP,changed:changed,setProg:setProg};
if(HOST){refreshRecent();
  /* .matsuko をダブルクリックして起動したときは、それを開く。そうでなければ前回のプロジェクト */
  openPending().then(function(done){if(done)return;return HOST.project.openLast().then(function(o){if(o)loadOpened(o);});}).catch(function(e){toast('前回のプロジェクトを開けませんでした：'+e);});
  HOST.project.onOpenPackage(function(){openPending();});watchPackageProgress();watchClose();}
else webBoot();
}
