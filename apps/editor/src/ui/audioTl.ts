// @ts-nocheck
/* オーディオページの音声タイムライン（docs/audio-timeline-plan.md の段階 A〜D）：描画と状態。
   - 上から：道具の帯・目盛り・映像の帯・音声トラック（左にヘッダー、右にレーン）・ミキサー
   - レーンは見えている範囲だけ描く。波形は canvas、クリップの箱（上に名前の帯）は DOM
   - 画面の状態は S.atl（t0：左端の秒、pps：1 秒あたりの px、fmt：時間の表示）。保存しない
   - ズーム・横の移動・トラックの高さは、ページ全体を描き直さず paintAtl() で描き直す
   マウスとキーは audioTlInput.ts */
import { M, P, T, cEnd, cLen, fades, gainFrac, progDur } from './project';
import { S } from './state';
import { A, btn, filmStyle, h, ibtn, ic, playBtn, waveCols, chCols, revCols } from './util';
import { E, audible } from './engine';
import { RC, armTrack } from './recorder';
import { strips, dbText, panText } from './mixer';
import { tbtn, LOCK } from './pages/edit';
import { pw } from './panels';
import { PREF } from './prefs';
import { frameSec } from './projectSettings';
import { clipLin, xfMap } from './clipEdit';
import { fineCols, onViewReady, paintSpec } from './audioTlView';
import { mediaAt } from '../core/speed';
import { envDb } from '../core/clipAudio';
import { autoFx, autoList, autoRange, faderPos, plugAutoOf, stripVal } from '../core/mix';
import { plugAutoBase, plugAutoName, plugAutoText } from './plugState';
import { HOST } from './desktop';
import { fmtTime, rulerStep, rulerText } from '../core/timefmt';

export var HDW = 176, DEF_AH = 72, HB = 18, MIN_AH = 40, MAX_AH = 400, MAX_PPS = 100000, MIX_H = 390;

/** 画面の状態 */
export function atl() {
  if (!S.atl) {
    var o = {}; try { o = JSON.parse(localStorage.getItem('matsuko.atl') || '{}') || {}; } catch (e) {}
    S.atl = { t0: 0, pps: null, fmt: ['hms', 'tc', 'sec', 'smp'].indexOf(o.fmt) >= 0 ? o.fmt : 'hms', sel: null, loop: false, gainPop: false, gainDb: -6, tool: 'sel', envPt: null,
      wdb: !!o.wdb, vz: VZ.indexOf(o.vz) >= 0 ? o.vz : 1, snapTo: SNAPS.some(function (x) { return x[0] === o.snapTo; }) ? o.snapTo : 'edge' };
  }
  return S.atl;
}
export function saveFmt() { var a = atl(); try { localStorage.setItem('matsuko.atl', JSON.stringify({ fmt: a.fmt, wdb: a.wdb, vz: a.vz, snapTo: a.snapTo })); } catch (e) {} }
/** 縦の拡大の段階・スナップの対象・トラックの表示 */
export var VZ = [1, 2, 4, 8, 16, 32];
export var SNAPS = [['edge', 'クリップの端'], ['grid', '目盛り'], ['mark', 'マーカー'], ['head', '再生位置']];
export var VIEWS = [['w', '波形'], ['s', 'スペクトル'], ['ws', '両方']];
/** スナップ：times（秒）のどれかを、対象に 8px 以内なら合わせる。ずらす量（なければ 0）。skip はクリップの id → 1 */
export function snapBy(times, skip) {
  if (!S.snap) return 0;
  var a = atl(), lim = 8 / a.pps, k = a.snapTo || 'edge', pts = [], best = null;
  if (k === 'edge') { pts.push(0); P.clips.forEach(function (c) { if (!skip || !skip[c.id]) pts.push(c.start, cEnd(c)); }); }
  else if (k === 'head') pts.push(S.t.edit);
  else if (k === 'mark') (P.marks || []).forEach(function (m) { pts.push(m.t); });
  var step = k === 'grid' ? rulerStep(a.pps) / 5 : 0;
  times.forEach(function (t) {
    var L = step ? [Math.round(t / step) * step] : pts;
    L.forEach(function (p) { var d = p - t; if (Math.abs(d) <= lim && (best == null || Math.abs(d) < Math.abs(best))) best = d; });
  });
  return best || 0;
}
/** 波形の高さ（0〜1）：直線か dB（−60 dB を 0）。縦の拡大をかける */
export function ampH(v) {
  var a = atl(); v = Math.abs(v) * (a.vz || 1);
  if (!a.wdb) return Math.min(1, v);
  return v <= 1e-6 ? 0 : Math.max(0, Math.min(1, (20 * Math.log10(v) + 60) / 60));
}
export function aTracks() { return P.tracks.filter(function (t) { return t.kind === 'a'; }); }
export function trH(tr) { return Math.max(MIN_AH, Math.min(MAX_AH, Math.round(tr.ah || DEF_AH))); }
export function timeText(t) { var fps = 1 / (frameSec() || 1 / 30); return fmtTime(t, atl().fmt, fps, 48000); }

/* ---------------- 組み立て（draw のとき） ---------------- */
var ATOOLS = [['sel', 'select', '選択（V）'], ['env', 'env', 'エンベロープ'], ['split', 'split', '分割（C）'], ['sil', 'mute2', '無音化']];
/** オートメーションの対象：音量・パンと、デスクトップ版では選んでいるトラックのプラグインのうち、線のあるもの・いま選んでいるもの */
function autoChoices() {
  var o = [['', 'なし'], ['vol', '音量'], ['pan', 'パン']];
  if (!HOST) return o;
  var add = function (k) { if (o.every(function (x) { return x[0] !== k; })) o.push([k, plugAutoName(k)]); };
  aTracks().forEach(function (tr) { (tr.fx || []).forEach(function (f) { if (f.k === 'plug' && f.pa) Object.keys(f.pa).forEach(function (id) { add('p:' + tr.id + ':' + f.id + ':' + id); }); }); });
  if (S.auto && plugAutoOf(S.auto)) add(S.auto);
  return o;
}
function toolbar() {
  var lv = RC.on || RC.count, au = S.auto || '';
  var rec = '<button class="ib arecb' + (lv ? ' on' : '') + '" aria-label="' + (lv ? '録音を止める' : '録音') + '" title="' + (lv ? '録音を止める' : '録音') + '"' + A('recGo') + '>' + ic(lv ? 'stop' : 'rec', 14) + '</button>';
  return '<div class="atl-tb">' +
    '<span class="atl-g">' + playBtn(E.playing) + ibtn('stop', '停止', 'atlStop') + rec + ibtn('toStart', '先頭へ（Home）', 'top') + ibtn('nextCut', '最後へ（End）', 'end') +
      '<button class="ib' + (atl().loop ? ' on' : '') + '" aria-pressed="' + !!atl().loop + '" aria-label="選択範囲をループ再生" title="選択範囲をループ再生"' + A('atlLoop') + '>' + ic('loop') + '</button></span>' +
    '<span class="atl-g">' + ATOOLS.map(function (t) { var on = (atl().tool || 'sel') === t[0]; return '<button class="ib' + (on ? ' on' : '') + '" aria-pressed="' + on + '" aria-label="' + t[2] + '" title="' + t[2] + '"' + A('atlTool', t[0]) + '>' + ic(t[1]) + '</button>'; }).join('') + '</span>' +
    '<span class="atl-g">' + ibtn('zin', '拡大', 'atlZin') + ibtn('zout', '縮小', 'atlZout') + ibtn('zfit', '全体を表示', 'atlZfit') + '</span>' +
    '<button class="atl-time" aria-label="時間の表示の形式" title="時間の表示の形式"' + A('atlFmt') + '><span data-atlt>' + timeText(S.t.edit) + '</span><small>▾</small></button>' +
    '<button class="b s" aria-label="波形の表示" title="波形の表示"' + A('atlVmenu') + '>' + (atl().wdb ? 'dB' : '直線') + (atl().vz > 1 ? ' ×' + atl().vz : '') + ' <small>▾</small></button>' +
    '<span class="row" style="gap:4px"><button class="b s' + (S.snap ? ' on' : '') + '" aria-pressed="' + !!S.snap + '"' + A('snapT') + ' title="スナップ（N キー）">スナップ</button>' +
    '<select class="inp atl-snapto" data-in="atlSnapTo" aria-label="スナップの対象">' + SNAPS.map(function (x) { return '<option value="' + x[0] + '"' + (x[0] === atl().snapTo ? ' selected' : '') + '>' + x[1] + '</option>'; }).join('') + '</select></span>' +
    '<select class="inp mxauto" data-in="mxAuto" aria-label="オートメーション">' + autoChoices().map(function (x) { return '<option value="' + x[0] + '"' + (x[0] === au ? ' selected' : '') + '>オートメーション：' + x[1] + '</option>'; }).join('') + '</select>' +
    '<span class="grow"></span>' +
    '<label class="row" style="gap:5px;white-space:nowrap"><input type="checkbox" data-in="countin"' + (S.countin ? ' checked' : '') + (lv ? ' disabled' : '') + ' style="margin:0">カウントイン</label></div>';
}
function slider(k, id, pos, label, val, vk) {
  return '<label class="atl-sl"><span>' + label + '</span><input type="range" class="rg" min="0" max="1000" step="1" value="' + pos + '" style="--p:' + pos / 10 + '%" data-in="' + k + '" data-id="' + h(id) + '" data-atl' + vk + '="' + h(id) + '" aria-label="' + h(id) + ' ' + label + '"><b data-' + (vk === 'vol' ? 'dbv' : 'pv') + '="' + h(id) + '">' + val + '</b></label>';
}
function header(tr) {
  var H = trH(tr), v = stripVal(tr, 'vol', S.t.edit), p = stripVal(tr, 'pan', S.t.edit), sel = S.mxSel === tr.id;
  return '<div class="atl-hd' + (tr.lock ? ' lk' : '') + (audible(tr) ? '' : ' off') + (sel ? ' atl-cur' : '') + '" data-atlhd="' + h(tr.id) + '">' +
    '<div class="atl-hn"><button class="atl-nm"' + A('mxSel', tr.id) + ' title="' + h(tr.id + (tr.name ? ' ' + tr.name : '')) + '"><b>' + h(tr.id) + '</b><span>' + h(tr.name || '') + '</span></button>' +
    '<span class="atl-hbt">' + tbtn('tarm', tr.id, armTrack() === tr.id, '録音するトラック', 'R', 'r') + tbtn('tmute', tr.id, tr.mute, 'ミュート', 'M', 'm') + tbtn('tsolo', tr.id, tr.solo, 'ソロ', 'S', 's') + tbtn('tlock', tr.id, tr.lock, tr.lock ? 'ロックを解除' : 'ロック', LOCK, 'l') + '</span></div>' +
    (H >= 64 ? slider('atlVol', tr.id, Math.round(faderPos(v) * 1000), '音量', dbText(v) + ' dB', 'vol') : '') +
    (H >= 84 ? slider('atlPan', tr.id, Math.round((p + 100) * 5), 'パン', panText(p), 'pan') : '') +
    (H >= 110 ? '<label class="atl-sl"><span>表示</span>' + viewSel(tr) + '</label>' : '') +
    '<div class="mxmt atl-mt" data-meter="' + h(tr.id) + '"><span><i></i></span><span><i></i></span></div>' +
    '<div class="atl-rs" data-atlrs="' + h(tr.id) + '" role="separator" aria-orientation="horizontal" aria-label="' + h(tr.id) + ' の高さ" title="ドラッグで高さを変える"></div></div>';
}
/** トラックの表示の select（ヘッダーと右のパネル） */
export function viewSel(tr) {
  var v = tr.view || 'w';
  return '<select class="inp" data-in="atlView" data-id="' + h(tr.id) + '" aria-label="' + h(tr.id) + ' の表示">' + VIEWS.map(function (x) { return '<option value="' + x[0] + '"' + (x[0] === v ? ' selected' : '') + '>' + x[1] + '</option>'; }).join('') + '</select>';
}
function mixerPart() {
  var open = !!pw('audMix'), H = pw('audMixH') || MIX_H;
  var sum = aTracks().map(function (t) { return h(t.id) + ' ' + dbText(stripVal(t, 'vol', S.t.edit)); }).join('　') + '　マスター ' + dbText(stripVal(P.master || {}, 'vol', S.t.edit));
  return '<div class="atl-mxb"><button class="atl-mxt"' + A('atlMix') + ' aria-expanded="' + open + '">' + ic(open ? 'chevD' : 'chevR', 14) + '<b>ミキサー</b></button>' + (open ? '' : '<span class="mu atl-mxsum">' + sum + '</span>') + '</div>' +
    (open ? '<div class="atl-mx" data-atlmx style="height:' + H + 'px"><div class="atl-mxrs" data-atlmxrs role="separator" aria-orientation="horizontal" aria-label="ミキサーの高さ" title="ドラッグで高さを変える"></div><div class="mxwrap">' + strips() + '</div></div>' : '');
}
/* バスの行：音量・パンのオートメーションを出しているときだけ、トラックの下に出す（線だけ。クリップは置かない） */
export function busRows() { return S.auto === 'vol' || S.auto === 'pan' ? (P.buses || []) : []; }
function busOf(id) { return (P.buses || []).filter(function (b) { return b.id === id; })[0] || null; }
function busRow(b) {
  var H = trH(b), v = stripVal(b, 'vol', S.t.edit), sel = S.mxSel === b.id;
  return '<div class="atl-row atl-bus" data-atlbusrow="' + h(b.id) + '" style="height:' + (H + 1) + 'px"><div class="atl-hd' + (b.mute ? ' off' : '') + (sel ? ' atl-cur' : '') + '">' +
    '<div class="atl-hn"><button class="atl-nm"' + A('mxSel', b.id) + ' title="' + h(b.id + (b.name ? ' ' + b.name : '')) + '"><b>' + h(b.id) + '</b><span>' + h(b.name || 'バス') + '</span></button></div>' +
    '<span class="mu atl-bv">' + dbText(v) + ' dB</span></div><div class="atl-ln atl-bln' + (b.mute ? ' off' : '') + '" data-atlbl="' + h(b.id) + '"></div></div>';
}
function paintBus(b, el) { var a = atl(); if (!G.W || !a) return; el.innerHTML = autoLane(b, G.W, trH(b)); }

/** オーディオページの真ん中（タイムラインの表示のとき） */
export function audioTl() {
  atl();
  setTimeout(paintAtl, 0);
  var rows = aTracks().map(function (tr) {
    return '<div class="atl-row" data-atlrow="' + h(tr.id) + '" style="height:' + (trH(tr) + 1) + 'px">' + header(tr) + '<div class="atl-ln' + (tr.lock ? ' lk' : '') + (audible(tr) ? '' : ' off') + '" data-atlln="' + h(tr.id) + '"></div></div>';
  }).join('');
  return '<div class="atl" data-atl data-tool="' + (atl().tool || 'sel') + '">' + toolbar() +
    '<div class="atl-v" data-atlv>' +
    '<div class="atl-row atl-rul"><div class="atl-hd atl-c0"></div><div class="atl-ln" data-atlrul></div></div>' +
    '<div class="atl-row atl-vid"><div class="atl-hd atl-c0"><b>V</b><span>映像</span></div><div class="atl-ln" data-atlvid></div></div>' +
    '<div class="atl-trs" data-atltrs>' + (rows || '<div class="mu" style="padding:16px">音声トラックがありません</div>') + busRows().map(busRow).join('') + '</div>' +
    '<div class="atl-hs" data-atlhs><i></i></div>' +
    '<div class="atl-ph" data-atlph></div></div>' + mixerPart() + selBar() + '</div>';
}

/* ---------------- 描き直し（ズーム・横の移動・高さ） ---------------- */
var G = { W: 0, raf: 0, quiet: false };
/** レーンの幅（px） */
export function laneW() { var el = document.querySelector('[data-atlrul]'); return el ? el.clientWidth : 0; }
/** 全体の長さ（秒）：プログラムの長さ＋少しの余り（録音中は録っているところまで） */
export function totalDur() { var d = Math.max(progDur(), RC.on && RC.at != null ? RC.at + RC.t : 0); return Math.max(10, d * 1.05 + 2); }
export function minPps(W) { return Math.min(1, (W || laneW() || 800) / totalDur()); }
export function fitPps(W) { return Math.max(minPps(W), Math.min(MAX_PPS, (W || laneW() || 800) / Math.max(1, progDur() * 1.02 || 10))); }
function clampView(W) {
  var a = atl(); if (a.pps == null) { a.pps = fitPps(W); a.t0 = 0; }
  a.pps = Math.max(minPps(W), Math.min(MAX_PPS, a.pps));
  a.t0 = Math.max(0, Math.min(a.t0, totalDur() - W / a.pps));
}
/** 時間 → レーンの x（px） */
export function xOf(t) { var a = atl(); return (t - a.t0) * a.pps; }

onViewReady(function () { if (S.page === 'audio') paintAtl(); });
export function paintAtl() {
  var v = document.querySelector('[data-atlv]'); if (!v) return;
  var W = laneW(); if (W < 20) return;
  G.W = W; clampView(W);
  paintRuler(); paintVideo();
  aTracks().forEach(function (tr) { var el = v.querySelector('[data-atlln="' + tr.id + '"]'); if (el) paintLane(tr, el); });
  busRows().forEach(function (b) { var el = v.querySelector('[data-atlbl="' + b.id + '"]'); if (el) paintBus(b, el); });
  paintHead(); paintSel();
  /* 横のスクロールバー */
  var a = atl(), hs = v.querySelector('[data-atlhs]');
  if (hs) { hs.firstChild.style.width = Math.ceil(totalDur() * a.pps) + 'px'; G.quiet = true; hs.scrollLeft = a.t0 * a.pps; setTimeout(function () { G.quiet = false; }, 0); }
}
/** 横のスクロールバーを動かしたとき */
export function onHScroll(el) { if (G.quiet) return; var a = atl(); a.t0 = el.scrollLeft / a.pps; if (!G.raf) G.raf = requestAnimationFrame(function () { G.raf = 0; var q = G.quiet; paintAtlNoBar(); G.quiet = q; }); }
function paintAtlNoBar() {
  var v = document.querySelector('[data-atlv]'); if (!v) return; var W = laneW(); if (W < 20) return; G.W = W; clampView(W);
  paintRuler(); paintVideo(); aTracks().forEach(function (tr) { var el = v.querySelector('[data-atlln="' + tr.id + '"]'); if (el) paintLane(tr, el); });
  busRows().forEach(function (b) { var el = v.querySelector('[data-atlbl="' + b.id + '"]'); if (el) paintBus(b, el); });
  paintHead(); paintSel();
}

function paintRuler() {
  var el = document.querySelector('[data-atlrul]'); if (!el) return;
  var a = atl(), W = G.W, step = rulerStep(a.pps), sub = step / 5, o = '', t1 = a.t0 + W / a.pps, d = progDur();
  for (var t = Math.floor(a.t0 / sub) * sub; t <= t1; t += sub) {
    var x = xOf(t), major = Math.abs(t / step - Math.round(t / step)) < 1e-6;
    o += '<i class="' + (major ? 'mj' : 'mn') + '" style="left:' + x.toFixed(1) + 'px"></i>';
    if (major) o += '<span style="left:' + x.toFixed(1) + 'px">' + rulerText(Math.round(t / step) * step, step) + '</span>';
  }
  /* プログラムの終わりより後ろは暗く */
  var xe = xOf(d); if (xe < W) o += '<em style="left:' + Math.max(0, xe).toFixed(1) + 'px"></em>';
  /* マーカー（旗。ドラッグで動かす・ダブルクリックで名前・右クリックでメニュー） */
  (P.marks || []).forEach(function (m, i) {
    var x = xOf(m.t); if (x < -80 || x > W + 2) return;
    o += '<b class="atl-mk" data-atlmk="' + i + '" style="left:' + x.toFixed(1) + 'px" title="' + h((m.name || 'マーカー') + '　' + timeText(m.t)) + '"><span>' + h(m.name || '') + '</span></b>';
  });
  el.innerHTML = o + '<b class="atl-rsel" data-atlrsel hidden></b>';
}
function paintVideo() {
  var el = document.querySelector('[data-atlvid]'); if (!el) return;
  var a = atl(), W = G.W, t1 = a.t0 + W / a.pps, o = '';
  P.clips.forEach(function (c) {
    var tr = T(c.tr); if (!tr || tr.kind !== 'v' || c.type !== 'media' || cEnd(c) <= a.t0 || c.start >= t1) return;
    var m = M(c.m), x = xOf(c.start), w = Math.max(2, cLen(c) * a.pps);
    o += '<div class="atl-vc" style="left:' + x.toFixed(1) + 'px;width:' + w.toFixed(1) + 'px;' + filmStyle(m) + '" title="' + h(m ? m.n : '') + '"><span>' + h(m ? m.n : '') + '</span></div>';
  });
  el.innerHTML = o + '<div class="atl-sel" data-atlsel hidden></div>';
}
export function paintHead() {
  var a = atl(), ph = document.querySelector('[data-atlph]'); if (!ph) return;
  var x = xOf(S.t.edit);
  ph.style.display = x < -1 || x > G.W + 1 ? 'none' : '';
  ph.style.left = (HDW + x).toFixed(1) + 'px';
  var t = document.querySelector('[data-atlt]'); if (t) t.textContent = timeText(S.t.edit);
}
/** 再生位置が動いたとき（engine.ts の heads から）。再生中は、はみ出したらページをめくるように t0 を動かす */
export function atlOnHead(t, follow) {
  if (!document.querySelector('[data-atlv]')) return;
  var a = atl(), W = G.W || laneW();
  if (follow && PREF.follow && W > 0) { var x = xOf(t); if (x > W - 20 || x < 0) { a.t0 = Math.max(0, t - 40 / a.pps); paintAtl(); return; } }
  paintHead();
}

/* ---- レーン：波形（canvas）・クリップの箱・クロスフェード・オートメーション・録音中の帯 ---- */
var KIND_COL = { wave: '#cfe9ff', bgm: '#c4f5e4', na: '#e4dafc' };
function kindOf(m) { return m && m.k === '音声' ? 'bgm' : m && m.k === 'テイク' ? 'na' : 'wave'; }
export function paintLane(tr, el) {
  var a = atl(), W = G.W, H = trH(tr), t0 = a.t0, t1 = t0 + W / a.pps, dpr = Math.min(2, window.devicePixelRatio || 1);
  var cs = P.clips.filter(function (c) { return c.tr === tr.id && cEnd(c) > t0 && c.start < t1; });
  var o = '<canvas data-atlcv width="' + Math.round(W * dpr) + '" height="' + Math.round(H * dpr) + '" style="width:' + W + 'px;height:' + H + 'px"></canvas>';
  cs.forEach(function (c) {
    var m = c.m ? M(c.m) : null, x = xOf(c.start), w = Math.max(2, cLen(c) * a.pps), on = S.sel.indexOf(c.id) >= 0, nm = m ? m.n : '（素材なし）';
    var hd = '';
    if (!tr.lock && w >= 14) {
      var f = fades(c), fi = Math.min(w - 5, f[0] * a.pps), fo = Math.min(w - 5, f[1] * a.pps);
      hd = '<i class="atl-ed l" data-atled="l" title="長さ"></i><i class="atl-ed r" data-atled="r" title="長さ"></i>' +
        '<i class="atl-fh" data-atlfh="in" style="left:' + Math.max(0, fi - 4).toFixed(1) + 'px" title="フェードイン ' + f[0].toFixed(2) + ' 秒"></i>' +
        '<i class="atl-fh" data-atlfh="out" style="right:' + Math.max(0, fo - 4).toFixed(1) + 'px" title="フェードアウト ' + f[1].toFixed(2) + ' 秒"></i>';
    }
    o += '<div class="atl-c ' + kindOf(m) + (on ? ' on' : '') + '" data-atlc="' + h(c.id) + '" style="left:' + x.toFixed(1) + 'px;width:' + w.toFixed(1) + 'px" title="' + h(nm) + '"><div class="atl-ch"><span>' + h(nm) + (c.vol ? '　' + (c.vol > 0 ? '+' : '') + (+c.vol).toFixed(1) + ' dB' : '') + '</span></div>' + hd + '</div>';
  });
  var xm = xfMap();
  cs.forEach(function (c) {
    var q = xm[c.id]; if (!q || !(q.xh > 0)) return;
    o += '<div class="atl-xf" style="left:' + xOf(c.start - q.xh).toFixed(1) + 'px;width:' + (2 * q.xh * a.pps).toFixed(1) + 'px" title="クロスフェード　' + (2 * q.xh).toFixed(2) + ' 秒"><svg width="100%" height="100%" viewBox="0 0 10 10" preserveAspectRatio="none" aria-hidden="true"><path d="M0 0L10 10M0 10L10 0" stroke="#fff" stroke-opacity=".75" stroke-width="1" vector-effect="non-scaling-stroke" fill="none"/></svg></div>';
  });
  (P.marks || []).forEach(function (mk) { var x = xOf(mk.t); if (x >= 0 && x <= W) o += '<i class="atl-mkl" style="left:' + x.toFixed(1) + 'px"></i>'; });
  o += '<div class="atl-sel" data-atlsel hidden></div>' + autoLane(tr, W, H);
  if (RC.on && RC.at != null && (RC.tr || armTrack()) === tr.id) o += '<div class="reclive" data-reclive="' + a.pps + '" style="left:' + xOf(RC.at).toFixed(1) + 'px;top:1px;height:' + (H - 2) + 'px;width:' + Math.max(2, RC.t * a.pps).toFixed(1) + 'px"><canvas aria-hidden="true"></canvas><span>● ' + h(RC.name ? RC.name.name : '録音中') + '</span></div>';
  el.innerHTML = o;
  var cv = el.firstChild, g = cv.getContext && cv.getContext('2d'); if (!g) return;
  g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
  cs.forEach(function (c) { paintClip(g, c, W, H); });
}

/* 1 つのクリップの見えているところの波形 */
var HATCH = null;
function hatch(g) {
  if (HATCH) return g.createPattern(HATCH, 'repeat');
  HATCH = document.createElement('canvas'); HATCH.width = HATCH.height = 8;
  var x = HATCH.getContext('2d'); x.fillStyle = 'rgba(0,0,0,.45)'; x.fillRect(0, 0, 8, 8); x.strokeStyle = 'rgba(255,255,255,.28)'; x.lineWidth = 1.5;
  x.beginPath(); x.moveTo(-2, 10); x.lineTo(10, -2); x.moveTo(-2, 2); x.lineTo(2, -2); x.moveTo(6, 10); x.lineTo(10, 6); x.stroke();
  return g.createPattern(HATCH, 'repeat');
}
function paintClip(g, c, W, H) {
  var a = atl(), m = c.m ? M(c.m) : null, L = cLen(c), col = KIND_COL[kindOf(m)];
  var s0 = Math.max(0, a.t0 - c.start), s1 = Math.min(L, a.t0 + W / a.pps - c.start); if (s1 <= s0) return;
  var x0 = Math.round(xOf(c.start + s0)), x1 = Math.round(xOf(c.start + s1)), n = Math.max(1, x1 - x0), top = HB, wh = H - HB - 1;
  g.fillStyle = 'rgba(255,255,255,.05)'; g.fillRect(x0, top, n, wh);
  if (!m || m.k === '画像') return;
  /* 素材の範囲（逆再生は後ろから） */
  var ma, mb;
  if (c.rev) { ma = mediaAt(c, c.out - s1); mb = mediaAt(c, c.out - s0); } else { ma = mediaAt(c, c.in + s0); mb = mediaAt(c, c.in + s1); }
  /* 表示：波形・スペクトル・両方（上が波形、下がスペクトル） */
  var view = (T(c.tr) || {}).view || 'w', wwh = wh;
  if (view !== 'w') {
    var sy = view === 's' ? top : top + Math.round(wh / 2);
    paintSpec(g, m, ma, mb, x0, x0 + n, sy, top + wh - sy, !!c.rev);
    wwh = sy - top;
  }
  var cols = wwh > 0 ? fineCols(m, ma, mb, n) || waveCols(m, ma, mb, n, 1) : null;
  if (cols) paintWave(g, c, cols, s0, s1, x0, n, top, wwh, col);
  paintMarks(g, c, s0, s1, L, top, wh);
}
/* 波形（L/R）。高さは ampH（直線か dB・縦の拡大）。0 dBFS に届いた所は赤い印 */
function paintWave(g, c, cols, s0, s1, x0, n, top, wh, col) {
  cols = { ch: cols.ch, n: cols.n, max: cols.max.slice(), min: cols.min.slice(), rms: cols.rms.slice() };
  if (c.rev) revCols(cols);
  if (c.ch && cols.ch === 2) chCols(cols, c.ch);
  var ch = cols.ch, lanes = ch === 2 && wh >= 36 ? 2 : 1, LH = wh / lanes;
  for (var L2 = 0; L2 < lanes; L2++) {
    var cy = top + LH * (L2 + 0.5), hh = LH / 2 * 0.94;
    g.fillStyle = 'rgba(255,255,255,.14)'; g.fillRect(x0, Math.round(cy), n, 1);
    for (var x = 0; x < n; x++) {
      var k = clipLin(c, s0 + (x + 0.5) / n * (s1 - s0)), hi, lo, rr;
      if (lanes === ch) { var j = x * ch + L2; hi = cols.max[j]; lo = cols.min[j]; rr = cols.rms[j]; }
      else { hi = 0; lo = 0; rr = 0; for (var q = 0; q < ch; q++) { var j2 = x * ch + q; hi = Math.max(hi, cols.max[j2]); lo = Math.min(lo, cols.min[j2]); rr += cols.rms[j2] * cols.rms[j2]; } rr = Math.sqrt(rr / ch); }
      hi *= k; lo *= k; rr *= k;
      var hc = ampH(Math.max(0, hi)), lc = -ampH(Math.min(0, lo)), y0 = cy - hc * hh, y1 = cy - lc * hh;
      if (y1 - y0 < 1) { y0 = cy - 0.5; y1 = cy + 0.5; }
      g.fillStyle = col; g.fillRect(x0 + x, y0, 1, y1 - y0);
      var rh = Math.min(ampH(rr), Math.max(hc, -lc)) * hh;
      if (rh > 0.5) { g.fillStyle = 'rgba(255,255,255,.55)'; g.fillRect(x0 + x, cy - rh, 1, rh * 2); }
      if (hi >= 0.995 || lo <= -0.995) { g.fillStyle = '#ff3b30'; g.fillRect(x0 + x, cy - hh, 1, 2); g.fillRect(x0 + x, cy + hh - 2, 1, 2); }
    }
  }
}
/* 無音化・フェード・エンベロープ（クリップの高さ全体に描く） */
function paintMarks(g, c, s0, s1, L, top, wh) {
  var a = atl(), x0 = Math.round(xOf(c.start + s0)), n = Math.max(1, Math.round(xOf(c.start + s1)) - x0);
  /* 無音化した範囲（斜線） */
  (c.sil || []).forEach(function (r) {
    var sa = Math.max(s0, Math.min(r[0], r[1]) - c.in), sb = Math.min(s1, Math.max(r[0], r[1]) - c.in); if (sb <= sa) return;
    var xa = xOf(c.start + sa), xb = xOf(c.start + sb); g.fillStyle = hatch(g); g.fillRect(xa, top, xb - xa, wh);
  });
  /* フェード（白い線） */
  var fd = fades(c);
  g.strokeStyle = 'rgba(255,255,255,.7)'; g.lineWidth = 1;
  if (fd[0] > 0 && s0 < fd[0]) { g.beginPath(); g.moveTo(xOf(c.start), top + wh); g.lineTo(xOf(c.start + fd[0]), top); g.stroke(); }
  if (fd[1] > 0 && s1 > L - fd[1]) { g.beginPath(); g.moveTo(xOf(c.start + L - fd[1]), top); g.lineTo(xOf(c.start + L), top + wh); g.stroke(); }
  /* エンベロープ（黄色の線と点） */
  if (c.env && c.env.length) {
    var yOf = function (db) { return top + gainFrac(db) * wh; };
    g.strokeStyle = '#ffd60a'; g.lineWidth = 1.4; g.beginPath();
    for (var x3 = 0; x3 <= n; x3 += 3) { var s = s0 + Math.min(x3, n) / n * (s1 - s0), y = yOf((c.vol || 0) + envDb(c.env, c.in + s)); if (x3) g.lineTo(x0 + x3, y); else g.moveTo(x0, y); }
    g.stroke(); g.fillStyle = '#ffd60a';
    var ep = a.envPt && a.envPt.cid === c.id ? a.envPt.i : -1, big = a.tool === 'env';
    c.env.forEach(function (p, i) {
      var s2 = p.t - c.in; if (s2 < s0 - 1e-6 || s2 > s1 + 1e-6) return;
      g.beginPath(); g.arc(xOf(c.start + s2), yOf((c.vol || 0) + p.v), i === ep ? 5 : big ? 4 : 3, 0, Math.PI * 2);
      g.fillStyle = i === ep ? '#fff' : '#ffd60a'; g.fill(); if (i === ep) { g.strokeStyle = '#ffd60a'; g.lineWidth = 1.5; g.stroke(); }
    });
  }
}

/* ---- オートメーションの線（S.auto が vol・pan のとき。点の編集は mixer.ts） ---- */
/** レーンの中の y（px） → 0〜1 */
export function autoY(v, p, H) { var r = autoRange(p), lo = r[0], hi = r[1], f = p === 'vol' ? faderPos(v) : (v - lo) / (hi - lo); return 3 + (1 - f) * (H - 6); }
function autoLane(tr, W, H) {
  var p = S.auto; if (!p) return '';
  var plug = !!plugAutoOf(p); if (plug && !autoFx(tr, p)) return '';
  var vt = function (v) { return plug ? plugAutoText(p, v) : p === 'vol' ? dbText(v) + ' dB' : panText(v); };
  var a = atl(), l = autoList(tr, p), pts, dots = '';
  if (l) {
    pts = '0,' + autoY(l[0].v, p, H).toFixed(1) + ' ' + l.map(function (k) { return xOf(k.t).toFixed(1) + ',' + autoY(k.v, p, H).toFixed(1); }).join(' ') + ' ' + W + ',' + autoY(l[l.length - 1].v, p, H).toFixed(1);
    dots = l.map(function (k, i) { var x = xOf(k.t); if (x < -6 || x > W + 6) return ''; var on = S.apSel && S.apSel.tr === tr.id && S.apSel.p === p && S.apSel.i === i; return '<span class="apt' + (on ? ' on' : '') + '" data-apt="' + h(tr.id) + '|' + i + '" style="left:' + x.toFixed(1) + 'px;top:' + autoY(k.v, p, H).toFixed(1) + 'px" title="' + timeText(k.t) + '　' + vt(k.v) + '"></span>'; }).join('');
  } else { var y = autoY(plug ? plugAutoBase(p) : tr[p] || 0, p, H).toFixed(1); pts = '0,' + y + ' ' + W + ',' + y; }
  var on2 = tr.kind === 'a' ? audible(tr) : !tr.mute;
  return '<div class="alane' + (on2 ? '' : ' off') + '" data-alane="' + h(tr.id) + '" style="top:0;height:' + H + 'px;width:' + W + 'px"><svg width="' + W + '" height="' + H + '" aria-hidden="true"><polyline points="' + pts + '" fill="none" stroke="#f0a43b" stroke-width="2"' + (l ? '' : ' stroke-dasharray="5 4" opacity=".7"') + '/></svg>' + dots + '</div>';
}
/** マウスの位置 → タイムラインの秒（画面の縮小を考える） */
export function tAt(e) {
  var el = document.querySelector('[data-atlrul]'); if (!el) return 0;
  var r = el.getBoundingClientRect(), k = el.clientWidth / Math.max(1, r.width), a = atl();
  return a.t0 + (e.clientX - r.left) * k / a.pps;
}
/** マウスの位置 → レーンの中の y（px）と、レーンの高さ */
export function yAt(e, id) {
  var el = document.querySelector('[data-atlln="' + id + '"],[data-atlbl="' + id + '"]'); if (!el) return { y: 0, h: 1 };
  var r = el.getBoundingClientRect(), k = el.clientHeight / Math.max(1, r.height);
  return { y: (e.clientY - r.top) * k, h: el.clientHeight };
}
/** 画面の y → その高さにある音声トラック（上下にはみ出したら端のトラック） */
export function trackAtY(y) {
  var rows = [].slice.call(document.querySelectorAll('[data-atlrow]')); if (!rows.length) return null;
  for (var i = 0; i < rows.length; i++) { var r = rows[i].getBoundingClientRect(); if (y < r.bottom) return rows[i].dataset.atlrow; }
  return rows[rows.length - 1].dataset.atlrow;
}
/** 1 つの音声トラックのレーンだけ描き直す */
export function paintTrack(id) {
  var tr = T(id), el = document.querySelector('[data-atlln="' + id + '"]'); if (tr && el && G.W) { paintLane(tr, el); paintSel(); return; }
  var b = busOf(id), be = document.querySelector('[data-atlbl="' + id + '"]'); if (b && be) paintBus(b, be);
}

/* ---------------- 選択範囲 ---------------- */
/** 選択範囲の表示（レーン・映像の帯・目盛り・下の帯の数字）だけを描き直す */
export function paintSel() {
  var a = atl(), s = a.sel, W = G.W || laneW();
  var put = function (el, on) {
    if (!el) return;
    if (!on || !s) { el.hidden = true; return; }
    var x0 = Math.max(-2, xOf(s.a)), x1 = Math.min(W + 2, xOf(s.b));
    if (x1 <= x0) { el.hidden = true; return; }
    el.hidden = false; el.style.left = x0.toFixed(1) + 'px'; el.style.width = Math.max(1, x1 - x0).toFixed(1) + 'px';
  };
  [].forEach.call(document.querySelectorAll('[data-atlln]'), function (ln) { put(ln.querySelector('[data-atlsel]'), s && s.tr.indexOf(ln.dataset.atlln) >= 0); });
  put(document.querySelector('[data-atlvid] [data-atlsel]'), s && s.v);
  var rs = document.querySelector('[data-atlrsel]'); put(rs, !!s); if (rs) rs.classList.toggle('lp', !!a.loop);
  if (s) {
    var f = { atlSelA: s.a, atlSelB: s.b, atlSelL: s.b - s.a };
    Object.keys(f).forEach(function (k) { var el = document.querySelector('[data-in="' + k + '"]'); if (el && document.activeElement !== el) el.value = timeText(f[k]); });
  }
}
function sbtn(icon, label, act, on) { return '<button class="ib" aria-label="' + label + '" title="' + label + '"' + A(act) + (on ? '' : ' disabled') + '>' + ic(icon) + '</button>'; }
function selBar() {
  var a = atl(), s = a.sel, on = !!s, fld = function (k, label, v) { return '<label class="atl-fd"><span>' + label + '</span><input class="inp" data-in="' + k + '" value="' + (on ? timeText(v) : '') + '"' + (on ? '' : ' disabled') + ' aria-label="選択範囲の' + label + '"></label>'; };
  var pop = on && a.gainPop ? '<div class="atl-pop" role="dialog" aria-label="音量"><input class="inp" type="number" data-in="atlGainDb" value="' + a.gainDb + '" step="0.5" min="-60" max="15" aria-label="変える量（dB）"><span>dB</span>' + btn('変更', 'atlGainGo', '', 's pri') + '</div>' : '';
  return '<div class="atl-sb"><b>選択範囲</b>' + fld('atlSelA', '開始', on && s.a) + fld('atlSelB', '終了', on && s.b) + fld('atlSelL', '長さ', on && s.b - s.a) +
    '<span class="vsep"></span>' + sbtn('rdel', '削除して詰める（Shift+Delete）', 'atlRdel', on) + sbtn('mute2', '無音化（Ctrl+L）', 'atlSil', on) + sbtn('split', '分割（Ctrl+I）', 'atlSplit', on) + sbtn('keep', '範囲だけ残す（Ctrl+T）', 'atlKeep', on) +
    '<span class="vsep"></span>' + sbtn('fadeIn', 'フェードイン', 'atlFin', on) + sbtn('fadeOut', 'フェードアウト', 'atlFout', on) + sbtn('norm', 'ノーマライズ', 'atlNorm', on) +
    '<span class="atl-popw">' + sbtn('gain', '音量', 'atlGain', on) + pop + '</span>' + sbtn('rev', '逆再生', 'atlRev', on) +
    (on ? '<span class="mu atl-sbn">' + (s.tr.length + (s.v ? 1 : 0)) + ' トラック</span>' : '') + '</div>';
}
