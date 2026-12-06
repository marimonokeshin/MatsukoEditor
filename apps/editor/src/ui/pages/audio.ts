// @ts-nocheck
/* オーディオページ：録音とミキサーをひとつに。
   左：小さなプレビューと、台本の行・読み込んだ音声の切り替え（たためる）
   真ん中：上の帯（録音の状態・ラウドネス）と、音声タイムライン（audioTl.ts。道具の帯・ミキサーを含む）
   右：トラック（選んだチャンネル・エフェクトの設定）とテイク（その行のテイク・入力）
   録音の仕組みは recorder.ts、ミキサーは mixer.ts */
import { P, T, progDur } from '../project';
import { S } from '../state';
import { A, btn, h, ibtn, ic, ph, playBtn, tc, waveOf } from '../util';
import { HOST } from '../desktop';
import { E } from '../engine';
import { R } from './media';
import { RC, armTrack, gainSlider, lvPct, loadDevices, recRow, rowTakes } from '../recorder';
import { excerpt, nums } from '../scriptLink';
import { inspector, lufsBox, startMeters } from '../mixer';
import { audioTl } from '../audioTl';
import { autoPanel } from '../autoMix';
import { canvasAttrs } from '../projectSettings';
import { pw, pwc, splitter } from '../panels';

/* 左：台本の行（取り込んだ台本）。行ごとのテイクの数と、採用したテイクがあれば「済」 */
function scriptList() {
  if (!P.script) return '<div class="mu" style="padding:16px">台本がまだありません</div>';
  var nn = nums(), rows = P.script.rows.filter(function (r) { return !r.deleted; }).sort(function (a, b) { return a.order - b.order; });
  if (!rows.length) return '<div class="mu" style="padding:16px">行がありません</div>';
  return rows.map(function (r) {
    var L = rowTakes(r.id), done = L.some(function (m) { return m.adopt; }), on = S.recRow === r.id;
    return '<div class="li' + (on ? ' selr' : '') + '" role="button" tabindex="0"' + A('recRow', r.id) + ' style="display:grid;grid-template-columns:44px 1fr 20px;padding:10px 10px;border-bottom:1px solid var(--dv)">' +
      '<span class="t2">' + h(nn[r.id] || '') + '</span><span style="min-width:0"><span style="display:block;font-size:14px;' + (done ? 'color:var(--mu)' : '') + '">' + h(excerpt(r.body, 60)) + '</span>' +
      (r.video ? '<span class="t2" style="display:block;margin-top:6px">映像：' + h(excerpt(r.video, 30)) + '</span>' : '') + '</span>' +
      '<span>' + (done ? '<span class="t-ok">済</span>' : L.length ? '<span class="mu">' + L.length + '</span>' : on ? '<span style="display:block;width:10px;height:10px;border-radius:50%;background:var(--er);margin-top:4px" aria-label="録音する行"></span>' : '') + '</span></div>';
  }).join('');
}

function live() { return RC.on || RC.count; }

/* 左：読み込んだ音声の素材。試聴とタイムラインへの配置 */
function audioList() {
  var L = P.media.filter(function (m) { return m.k === '音声'; });
  if (!L.length) return '<div class="mu" style="padding:16px">音声ファイルがありません</div>';
  return L.map(function (m) {
    var on = S.media === m.id, pl = RC.playId === m.id;
    return '<div class="li alst' + (on ? ' selr' : '') + '" role="button" tabindex="0" data-am="' + h(m.id) + '"' + A('audMedia', m.id) + ' title="' + h(m.f || m.n) + '">' +
      '<span class="alst-n">' + h(m.n) + '</span><span class="mu">' + tc(m.d || 0) + '</span>' +
      '<span class="alst-w">' + waveOf(m, 0, m.d || 1, 200, 'currentColor') + '</span>' +
      '<span class="row" style="gap:4px;justify-content:flex-end">' +
      '<button class="ib' + (pl ? ' on' : '') + '" aria-label="' + h(m.n) + 'を' + (pl ? '止める' : '試聴') + '" title="' + (pl ? '止める' : '試聴') + '"' + A('takePlay', m.id) + '>' + ic(pl ? 'stop' : 'play', 12) + '</button>' +
      '<button class="ib" aria-label="' + h(m.n) + 'をタイムラインに配置" title="タイムラインに配置"' + A('addtl', m.id) + '>' + ic('plus', 12) + '</button></span></div>';
  }).join('') + '<div style="padding:10px 12px">' + btn('＋ 読み込み', 'imp', '', 's') + '</div>';
}

/* ---------------- 左：台本・音声 ---------------- */
function leftPanel() {
  var lt = S.audLt === 'au' ? 'au' : 'sc', nm = lt === 'au' ? '音声' : '台本';
  if (pw('audC')) return '<div class="pn l arail"><button class="pcol"' + A('audLc', '0') + ' aria-label="' + nm + 'を開く" title="' + nm + 'を開く">' + ic('chevR', 16) + '</button><span class="vt">' + nm + '</span></div>';
  var sync = S.rmode !== 'free';
  var mini = '<div class="amini mon"' + (sync ? '' : ' style="height:80px"') + '>' + (sync ? '<canvas data-prog ' + canvasAttrs() + ' style="width:100%;height:auto;aspect-ratio:var(--ar,16/9);max-height:260px;object-fit:contain;display:block"></canvas><span class="tcx" data-time="edit">' + tc(S.t.edit) + '</span>' : '<span class="mu">映像なし</span>') + '</div>';
  var tabs = '<div class="tabs" role="tablist" aria-label="左のパネル" style="flex:1">' + [['sc', '台本'], ['au', '音声']].map(function (t) { return '<button role="tab" aria-selected="' + (t[0] === lt) + '"' + A('audLt', t[0]) + '>' + t[1] + '</button>'; }).join('') + '</div>';
  return '<div class="pn l" style="width:' + pwc('audL') + 'px;display:flex;flex-direction:column">' + splitter('audL', 'l') +
    '<div class="row" style="align-items:stretch;border-bottom:1px solid var(--dv)">' + tabs + '<button class="pcol" style="margin:0 6px;align-self:center"' + A('audLc', '1') + ' aria-label="' + nm + 'をたたむ" title="' + nm + 'をたたむ">' + ic('chevL', 16) + '</button></div>' + mini +
    '<div class="scroll" style="flex:1">' + (lt === 'au' ? audioList() : scriptList()) + '</div>' +
    (lt === 'sc' && P.script ? '<div style="padding:10px 12px;border-top:1px solid var(--dv)">' + btn('行を選ばずに録音', 'recRow', '', 's' + (S.recRow ? '' : ' on')) + '</div>' : '') + '</div>';
}

/* ---------------- 真ん中 ---------------- */
function topBar() {
  var row = recRow(), nn = nums(), tr = armTrack();
  var st = RC.count ? '<span class="arec">カウントイン ' + RC.count + '</span>' : RC.on ? '<span class="arec">● 録音中 <span data-rec>' + tc(RC.t) + '</span></span>' : '';
  var dest = '<span class="mu">録音先：' + h(tr || 'なし') + '・' + h(row ? (nn[row.id] || '台本行') : '台本行なし') + '</span>';
  return '<div class="abar"><span class="row" style="gap:12px;padding-left:12px;min-width:0">' + st + dest + '</span><span class="grow"></span><span class="row" style="gap:10px;padding-right:12px">' + lufsBox() + '</span></div>';
}
/* ---------------- 右：トラック・テイク ---------------- */
function takeRows(L) {
  if (!L.length) return '<div class="mu" style="padding:12px 16px">テイクはまだありません</div>';
  return L.map(function (m, i) { return [m, i]; }).reverse().map(function (q) {
    var m = q[0], on = S.takeSel === m.id, pl = RC.playId === m.id, no = m.take && m.take.no || q[1] + 1;
    return '<div class="atk li' + (on ? ' on' : '') + '"' + A('takeSel', m.id) + '><b>テイク ' + no + '</b><span class="mw">' + waveOf(m, 0, m.d || 1, 160, 'currentColor') + '</span><span class="mu">' + (m.d || 0).toFixed(1) + ' 秒</span>' +
      '<button class="b s ic" aria-label="' + h(m.n) + 'を' + (pl ? '止める' : '試聴') + '"' + A('takePlay', m.id) + '>' + ic(pl ? 'stop' : 'play', 11) + '</button>' +
      '<button class="b s ic astar' + (m.adopt ? ' on' : '') + '" aria-pressed="' + !!m.adopt + '" aria-label="' + h(m.n) + 'を採用" title="採用"' + A('takeAdopt', m.id) + '>★</button></div>';
  }).join('');
}
function takePanel() {
  var row = recRow(), L = rowTakes(row ? row.id : null), nn = nums(), lv = live();
  var sel = L.filter(function (m) { return m.id === S.takeSel; })[0] || L.filter(function (m) { return m.adopt; })[0] || L[L.length - 1];
  var devs = RC.devs || [];
  var devSel = '<select class="inp" data-in="recDev" aria-label="入力"' + (lv ? ' disabled' : '') + '>' + (devs.length ? devs.map(function (d) { return '<option value="' + h(d.id) + '"' + (d.id === RC.dev ? ' selected' : '') + '>' + h(d.name) + '</option>'; }).join('') : '<option value="">' + (RC.devs ? (HOST ? 'マイクが見つかりません' : '既定のマイク') : '読み込み中…') + '</option>') + '</select>';
  return '<div class="ph"><span class="t">' + h(row ? (nn[row.id] || '台本行') : '行なし') + '</span><span class="x">' + L.length + ' テイク</span></div>' +
    '<div class="scroll" style="flex:1;padding:6px 0">' + takeRows(L) + '</div>' +
    '<div class="row mxfoot">' + btn('削除', 'takeDel', sel ? sel.id : '', 's' + (sel ? '' : ' dis')) + '<span class="grow"></span>' + btn('タイムラインに配置', 'takePlace', sel ? sel.id : '', 's' + (sel ? '' : ' dis')) + '</div>' +
    '<div class="mxh2">入力</div>' +
    '<div class="mxf"><span>マイク</span>' + devSel + '</div>' +
    '<div class="mxf"><span>ゲイン</span>' + gainSlider(0) + '</div>' +
    '<div class="mxf"><span>レベル</span><span style="display:flex;flex-direction:column;gap:5px;min-width:0;width:100%"><span class="lvl"><i data-lvl="0" style="width:' + (RC.on ? lvPct(RC.lv[0]) : 0) + '%"></i></span><span class="lvl"><i data-lvl="1" style="width:' + (RC.on ? lvPct(RC.lv[1]) : 0) + '%"></i></span></span></div>' +
    '<div style="height:10px"></div>';
}
function rightPanel() {
  var rt = S.audRt === 'tk' || S.audRt === 'au' ? S.audRt : 'tr';
  return '<div class="pn r" style="width:' + pwc('audR') + 'px;display:flex;flex-direction:column">' + splitter('audR', 'r') +
    '<div class="tabs" role="tablist" aria-label="右のパネル">' + [['tr', 'トラック'], ['tk', 'テイク'], ['au', '自動']].map(function (t) { return '<button role="tab" aria-selected="' + (t[0] === rt) + '"' + A('audRt', t[0]) + '>' + t[1] + '</button>'; }).join('') + '</div>' +
    (rt === 'tk' ? takePanel() : rt === 'au' ? autoPanel() : inspector()) + '</div>';
}

/* 読み込んだときの準備。元のファイルの順番を守るため、main.ts が順に呼ぶ */
export function init() {
  R.audio = function () {
    loadDevices();
    setTimeout(startMeters, 0);
    return leftPanel() +
      '<div class="pc" style="display:flex;flex-direction:column;min-width:0">' + topBar() + audioTl() + '</div>' + rightPanel();
  };
}
