// @ts-nocheck
/* オーディオページ：録音とミキサーをひとつに。
   左：台本の行（たためる）と、小さなプレビュー
   真ん中：上の帯（録音の状態・表示の切り替え・ラウドネス）、再生と録音の操作、タイムラインかプレビュー（録音中は自動でプレビュー）、ミキサー
   右：トラック（選んだチャンネル・エフェクトの設定）とテイク（その行のテイク・入力）
   録音の仕組みは recorder.ts、ミキサーは mixer.ts */
import { P, T, progDur } from '../project';
import { S } from '../state';
import { A, btn, h, ibtn, ic, ph, playBtn, tc, waveOf } from '../util';
import { HOST } from '../desktop';
import { E } from '../engine';
import { R } from './media';
import { RC, armTrack, lvPct, loadDevices, recRow, rowTakes } from '../recorder';
import { excerpt, nums } from '../scriptLink';
import { inspector, lufsBox, startMeters, strips } from '../mixer';
import { tlInner } from './edit';
import { waveView } from '../waveEdit';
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

/* 台本の行を順番に（消したものを除く） */
function rowsInOrder() { return P.script ? P.script.rows.filter(function (r) { return !r.deleted; }).sort(function (a, b) { return a.order - b.order; }) : []; }
function live() { return RC.on || RC.count; }

/* ---------------- 左：台本 ---------------- */
function leftPanel(pv) {
  if (pw('audC')) return '<div class="pn l arail"><button class="pcol"' + A('audLc', '0') + ' aria-label="台本を開く" title="台本を開く">' + ic('chevR', 16) + '</button><span class="vt">台本</span></div>';
  var sync = S.rmode !== 'free';
  var mini = pv ? '' : '<div class="amini mon"' + (sync ? '' : ' style="height:80px"') + '>' + (sync ? '<canvas data-prog ' + canvasAttrs() + ' style="width:100%;height:auto;aspect-ratio:var(--ar,16/9);max-height:260px;object-fit:contain;display:block"></canvas><span class="tcx" data-time="edit">' + tc(S.t.edit) + '</span>' : '<span class="mu">映像なし</span>') + '</div>';
  return '<div class="pn l" style="width:' + pwc('audL') + 'px;display:flex;flex-direction:column">' + splitter('audL', 'l') +
    ph('台本', '<button class="pcol"' + A('audLc', '1') + ' aria-label="台本をたたむ" title="台本をたたむ">' + ic('chevL', 16) + '</button>') + mini +
    '<div class="scroll" style="flex:1">' + scriptList() + '</div>' +
    (P.script ? '<div style="padding:10px 12px;border-top:1px solid var(--dv)">' + btn('行を選ばずに録音', 'recRow', '', 's' + (S.recRow ? '' : ' on')) + '</div>' : '') + '</div>';
}

/* ---------------- 真ん中 ---------------- */
function topBar(pv) {
  var row = recRow(), nn = nums(), tr = armTrack();
  var st = RC.count ? '<span class="arec">カウントイン ' + RC.count + '</span>' : RC.on ? '<span class="arec">● 録音中 <span data-rec>' + tc(RC.t) + '</span></span>' : '';
  var dest = '<span class="mu">録音先：' + h(tr || 'なし') + '・' + h(row ? (nn[row.id] || '台本行') : '台本行なし') + '</span>';
  var v = S.audView || 'tl', vw = '<span class="seg">' + [['tl', 'タイムライン'], ['pv', 'プレビュー'], ['wv', '波形']].map(function (x) { return btn(x[1], 'audView', x[0], v === x[0] ? 'on' : ''); }).join('') + '</span>';
  return '<div class="abar"><span class="row" style="gap:12px;padding-left:12px;min-width:0">' + st + dest + vw + '</span><span class="grow"></span><span class="row" style="gap:10px;padding-right:12px">' + lufsBox() + '</span></div>';
}
function transport() {
  var au = S.auto || '', lv = live(), sync = S.rmode !== 'free';
  var rec = '<button class="ib arecb' + (lv ? ' on' : '') + '" aria-label="' + (lv ? '録音を止める' : '録音') + '" title="' + (lv ? '録音を止める' : '録音') + '"' + A('recGo') + '>' + ic(lv ? 'stop' : 'rec', 14) + '</button>';
  return '<div class="tp"><span class="tc' + (RC.on ? ' t-er' : '') + '" data-time="edit">' + tc(S.t.edit) + '</span><span class="mid">' + ibtn('inPt', 'イン点を設定（I キー）', 'pin') + ibtn('outPt', 'アウト点を設定（O キー）', 'pout') + '<span class="vsep"></span>' +
    ibtn('toStart', '先頭へ（Home）', 'top') + ibtn('back', '1フレーム戻る（←）', 'fb') + playBtn(E.playing) + rec + ibtn('fwd', '1フレーム進む（→）', 'ff') + ibtn('nextCut', '最後へ（End）', 'end') + '</span>' +
    '<span class="end row" style="justify-content:flex-end;gap:8px;width:auto">' +
    '<span class="seg">' + btn('動画に合わせて', 'rmode', 'sync', sync ? 'on' : '') + btn('自由に', 'rmode', 'free', sync ? '' : 'on') + '</span>' +
    '<label class="row" style="gap:5px;white-space:nowrap"><input type="checkbox" data-in="countin"' + (S.countin ? ' checked' : '') + (lv ? ' disabled' : '') + ' style="margin:0">カウントイン</label>' +
    '<button class="b s' + (S.snap ? ' on' : '') + '" aria-pressed="' + !!S.snap + '"' + A('snapT') + ' title="スナップ（N キー）">スナップ</button>' +
    '<select class="inp mxauto" data-in="mxAuto" aria-label="オートメーション">' + [['', 'なし'], ['vol', '音量'], ['pan', 'パン']].map(function (x) { return '<option value="' + x[0] + '"' + (x[0] === au ? ' selected' : '') + '>オートメーション：' + x[1] + '</option>'; }).join('') + '</select></span></div>';
}
/* プレビュー：映像に、録っている行（大きく）と次の行（薄く）を重ねる。下に、録音するトラックの帯 */
function bigPreview() {
  var row = recRow(), L = rowsInOrder(), i = row ? L.indexOf(row) : -1, nx = i >= 0 ? L[i + 1] : null, sync = S.rmode !== 'free';
  var o = '<div class="apv"><div class="mon apvm">' + (sync ? '<canvas data-prog ' + canvasAttrs() + ' style="display:block;width:0;height:0"></canvas>' : '') +
    '<div class="apvo">' + (RC.count ? '<span class="apvc">' + RC.count + '</span>' : '') +
    (RC.on ? '<span class="apvr">● REC</span>' : '') + '<span class="apvt" data-time="edit">' + tc(S.t.edit) + '</span>' +
    (row ? '<div class="apvs"><b>' + h(excerpt(row.body, 80)) + '</b>' + (nx ? '<span>' + h(excerpt(nx.body, 60)) + '</span>' : '') + '</div>' : '') + '</div></div>';
  /* 帯：録音するトラックのクリップ・録音中・再生位置 */
  var tr = armTrack(), d = Math.max(progDur(), RC.on && RC.at != null ? RC.at + RC.t : 0, 1);
  var cs = P.clips.filter(function (c) { return c.tr === tr; }).map(function (c) { return '<i style="left:' + (c.start / d * 100).toFixed(3) + '%;width:' + ((c.out - c.in) / (c.spd || 1) / d * 100).toFixed(3) + '%"></i>'; }).join('');
  var lv = RC.on && RC.at != null ? '<i class="r" data-reclive="0" data-dur="' + d + '" style="left:' + (RC.at / d * 100).toFixed(3) + '%;width:' + (RC.t / d * 100).toFixed(3) + '%"></i>' : '';
  return o + '<div class="apvb" title="' + h(tr || '') + '">' + cs + lv + '<span class="apvh" data-bar="edit" style="width:' + Math.min(100, S.t.edit / d * 100).toFixed(3) + '%"></span></div></div>';
}

/* 真ん中のプレビュー：枠に収まる大きさ（縦横の比を保つ）。枠の大きさが変わるたび（ウインドウ・パネルの幅）に合わせ直す */
var RO = null;
function fitBig() {
  [].forEach.call(document.querySelectorAll('.apvm canvas[data-prog]'), function (c) {
    var box = c.parentElement, cs = getComputedStyle(box), bw = box.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight), bh = box.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
    if (!(bw > 0 && bh > 0)) return;
    var ar = c.width / Math.max(1, c.height), w = Math.min(bw, bh * ar);
    c.style.width = Math.floor(w) + 'px'; c.style.height = Math.floor(w / ar) + 'px';
  });
}
function watchBig() {
  var m = document.querySelector('.apvm'); if (!m) return;
  if (!RO && typeof ResizeObserver !== 'undefined') RO = new ResizeObserver(fitBig);
  if (RO) { RO.disconnect(); RO.observe(m); }
  fitBig();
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
    setTimeout(function () { startMeters(); watchBig(); }, 0);
    var pv = S.audView === 'pv';
    return leftPanel(pv) +
      '<div class="pc" style="display:flex;flex-direction:column;min-width:0">' + topBar(pv) + transport() +
      (pv ? bigPreview() : S.audView === 'wv' ? waveView() : '<div class="mxtl"><div class="tl tl2" data-tlwrap>' + tlInner() + '</div></div>') +
      '<div class="mxwrap">' + strips() + '</div></div>' + rightPanel();
  };
}
