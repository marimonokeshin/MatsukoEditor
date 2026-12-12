// @ts-nocheck
/* オーディオページのミキサー（docs/audio-plan.md の段階 2）。ページの組み立ては pages/audio.ts
   下：トラック・バス・マスターのチャンネル（入力・エフェクト・センド・パン・フェーダー・メーター・R/M/S）
   上：タイムライン。オートメーション（音量・パン）の線と、録音中の帯を、音声トラックの上に描く
   右：選んだチャンネルの設定
   音の計算は core/mix.ts（ブラウザ版は webMix.ts、デスクトップ版は音声エンジン） */
import { P, T } from './project';
import { S } from './state';
import { A, btn, h, ibtn, ic, playBtn, tc } from './util';
import { changed, mark, HIST } from './store';
import { draw } from './render';
import { E, audible } from './engine';
import { ACT } from './actions';
import { SCALE } from './fit';
import { frameSec } from './projectSettings';
import { NA, naMeters, naOn, naSync } from './nativeAudio';
import { mixAt, webMeters } from './webMix';
import { FX_KINDS, TRACK_ONLY, fxName, fxParams, fxRange, fxVal, newFx } from '../core/fx';
import { eqResponse } from '../core/fxdsp';
import { HOST } from './desktop';
import { RC, armTrack } from './recorder';
import { aiHas, aiRefresh } from './aiParts';
import { openCx, toast } from './menus';
import { openPrefs, PREF } from './prefs';
import { plugKey } from './prefsDev';
import { setPw } from './panels';
import { clipActs, clipSection, initClip } from './clipPanel';
import { paintTrack, tAt, viewSel, yAt } from './audioTl';
import { atlActs, initAtl } from './audioTlInput';
import { opsActs } from './audioTlOps';
import { autoActs, initAuto } from './autoMix';
import { AUTO_RANGE, FADER_MAX, FADER_MIN, FADER_TICKS, LUFS_TARGETS, autoList, autoRange, delAuto, faderDb, faderPos, plugAutoKey, plugAutoOf, setAuto, stripVal } from '../core/mix';
import { PLC } from './plugState';

var MD = null; // ドラッグ中のもの

function aTracks() { return P.tracks.filter(function (t) { return t.kind === 'a'; }); }
function buses() { return P.buses || []; }
/** id のチャンネル（トラック・バス・マスター） */
function stripOf(id) {
  if (id === 'master') { P.master = P.master || {}; return P.master; }
  return T(id) || buses().filter(function (b) { return b.id === id; })[0] || null;
}
function isBus(id) { return buses().some(function (b) { return b.id === id; }); }
function selId() {
  var s = S.mxSel;
  if (s && (s === 'master' || stripOf(s))) return s;
  var a = aTracks()[0]; return a ? a.id : 'master';
}
export function dbText(v) { return v <= FADER_MIN ? '−∞' : (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(1); }
export function panText(p) { p = Math.round(p || 0); return p === 0 ? 'C' : p < 0 ? 'L' + -p : 'R' + p; }
function nowVal(s, p) { return stripVal(s, p, S.t.edit); }

/* ---------------- チャンネル ---------------- */
function knob(id, p) {
  var a = (p / 100) * 135;
  return '<div class="mxknob" data-knob="' + h(id) + '" role="slider" tabindex="0" aria-label="' + h(id) + ' パン" aria-valuemin="-100" aria-valuemax="100" aria-valuenow="' + Math.round(p) + '" title="パン"><i style="transform:rotate(' + a.toFixed(1) + 'deg)"></i></div><span class="mxpv" data-pv="' + h(id) + '">' + panText(p) + '</span>';
}
function fader(id, v) {
  return '<div class="mxfm"><div class="mxsc">' + FADER_TICKS.map(function (d) { return '<span style="top:' + ((1 - faderPos(d)) * 100).toFixed(2) + '%">' + (d > 0 ? '+' + d : d < 0 ? '−' + -d : '0') + '</span>'; }).join('') + '</div>' +
    '<div class="mxfd" data-fader="' + h(id) + '" role="slider" tabindex="0" aria-label="' + h(id) + ' 音量" aria-valuemin="' + FADER_MIN + '" aria-valuemax="' + FADER_MAX + '" aria-valuenow="' + v.toFixed(1) + '"><i style="top:' + ((1 - faderPos(v)) * 100).toFixed(2) + '%"></i></div>' +
    '<div class="mxmt" data-meter="' + h(id) + '"><span><i></i></span><span><i></i></span></div></div>';
}
function msBtns(id, s, kind) {
  return '<span class="ms">' + (kind === 'track' ? '<button class="arm" aria-pressed="' + (armTrack() === id) + '" aria-label="' + h(id) + ' に録音" title="録音するトラック"' + A('tarm', id) + '>R</button>' : '') + '<button aria-pressed="' + !!s.mute + '" aria-label="' + h(id) + ' ミュート"' + A(kind === 'bus' ? 'bmute' : 'tmute', id) + '>M</button>' +
    (kind === 'track' ? '<button class="solo" aria-pressed="' + !!s.solo + '" aria-label="' + h(id) + ' ソロ"' + A('tsolo', id) + '>S</button>' : '') + '</span>';
}
function stripHtml(id, kind) {
  var s = stripOf(id), on = selId() === id, v = nowVal(s, 'vol'), p = kind === 'master' ? 0 : nowVal(s, 'pan');
  var name = kind === 'master' ? 'マスター' : (s.name || (kind === 'bus' ? 'バス' : ''));
  var o = '<div class="mxs ' + kind + (on ? ' sel' : '') + '" data-mxs="' + h(id) + '"' + A('mxSel', id) + '>' +
    '<div class="mxn"><b>' + (kind === 'master' ? 'M' : h(id)) + '</b><span>' + h(name) + '</span></div>' +
    (kind === 'track' ? '<span class="mxl">入力</span>' + (armTrack() === id ? '<button class="mxslot in"' + A('audRt', 'tk') + ' title="入力"><span class="nm">' + h(devName()) + '</span></button>' : '<button class="mxslot e"' + A('tarm', id) + ' aria-label="' + h(id) + ' に録音">＋</button>') : '') +
    '<span class="mxl">エフェクト</span>' + (s.fx || []).map(function (f) { var on = S.fxSel && S.fxSel.s === id && S.fxSel.f === f.id; return '<button class="mxslot fx' + (on ? ' on' : '') + (f.off ? ' off' : '') + '"' + A('fxSel', id + '|' + f.id) + ' title="' + h(fxLabel(f)) + '"><span class="p"></span><span class="nm">' + h(fxLabel(f)) + '</span></button>'; }).join('') +
    '<button class="mxslot e" data-fxadd="' + h(id) + '"' + A('fxAddMenu', id) + ' aria-label="' + h(id) + ' にエフェクトを追加">＋</button>';
  if (kind === 'track') {
    var sd = s.sends || [];
    o += '<span class="mxl">センド</span>' + (sd.length ? sd.map(function (x) { var b = stripOf(x.b); return '<div class="mxslot"><span>' + h(b ? (b.name || b.id) : x.b) + '</span><em>' + dbText(x.v) + '</em></div>'; }).join('') : '<div class="mxslot e"' + (buses().length ? A('sendAdd', id) : ' aria-disabled="true"') + '>＋</div>');
  }
  o += '<div class="mxpan">' + (kind === 'master' ? '' : knob(id, p)) + '</div>';
  o += fader(id, v) + '<span class="mxdbr"><span class="mxdb" data-dbv="' + h(id) + '">' + dbText(v) + ' dB</span>' + (autoList(s, 'vol') || autoList(s, 'pan') ? '<span class="mxat">自動</span>' : '') + '</span>';
  if (kind !== 'master') o += msBtns(id, s, kind);
  return o + '</div>';
}
/** 選んでいるマイクの名前 */
export function devName() { var d = (RC.devs || []).filter(function (x) { return x.id === RC.dev; })[0]; return d ? d.name : HOST ? 'マイク' : '既定のマイク'; }
export function strips() {
  return '<div class="mxrow">' + aTracks().map(function (t) { return stripHtml(t.id, 'track'); }).join('') +
    buses().map(function (b) { return stripHtml(b.id, 'bus'); }).join('') +
    '<div class="mxaddw"><button class="mxadd"' + A('busAdd') + ' aria-label="バスを追加">＋<br>バス</button></div><span class="grow"></span>' + stripHtml('master', 'master') + '</div>';
}

/* ---------------- 右：選んだチャンネルの設定 ---------------- */
function numIn(key, id, v, min, max, step) { return '<input class="inp mxnum" type="number" data-in="' + key + '" data-id="' + h(id) + '" value="' + v + '" min="' + min + '" max="' + max + '" step="' + step + '">'; }
function row(label, body) { return '<div class="mxf"><span>' + label + '</span>' + body + '</div>'; }
/* ---------------- 右：エフェクトの設定 ---------------- */
var UI = {
  eq: { lc: ['ローカット', 'Hz', [20, 500]], lsf: ['低域の周波数', 'Hz', [20, 1000]], lsg: ['低域', 'dB'], p1f: ['帯域 1 の周波数', 'Hz', [40, 10000]], p1g: ['帯域 1', 'dB'], p1q: ['帯域 1 の幅', 'Q'], p2f: ['帯域 2 の周波数', 'Hz', [200, 16000]], p2g: ['帯域 2', 'dB'], p2q: ['帯域 2 の幅', 'Q'], hsf: ['高域の周波数', 'Hz', [1000, 18000]], hsg: ['高域', 'dB'], hc: ['ハイカット', 'Hz', [1000, 20000]] },
  comp: { th: ['スレッショルド', 'dB'], ra: ['レシオ', ': 1'], kn: ['ニー', 'dB'], at: ['アタック', 'ms'], re: ['リリース', 'ms'], mu: ['メイクアップ', 'dB'] },
  lim: { gn: ['入力ゲイン', 'dB'], ce: ['上限', 'dB'], re: ['リリース', 'ms'] },
  gate: { th: ['スレッショルド', 'dB'], rg: ['下げる量', 'dB'], at: ['アタック', 'ms'], ho: ['ホールド', 'ms'], re: ['リリース', 'ms'] },
  dess: { f: ['周波数', 'Hz', [2000, 12000]], th: ['スレッショルド', 'dB'], am: ['下げる量', 'dB'] },
  rev: { sz: ['部屋の大きさ', '%'], dp: ['響きの柔らかさ', '%'], w: ['広がり', '%'], mx: ['量', '%'] },
  dly: { tm: ['時間', 'ms'], fb: ['繰り返し', '%'], mx: ['量', '%'] },
  dn: { st: ['強さ', '%'] },
  duck: { am: ['下げる量', 'dB'], th: ['トリガーの大きさ', 'dB'], at: ['下げる速さ', 'ms'], re: ['戻す時間', 'ms'] },
};
/* 周波数は対数のつまみ（0〜1000）。lc・hc は左端で「なし」 */
function isOffable(k, n) { return k === 'eq' && (n === 'lc' || n === 'hc'); }
function toPos(k, n, v) { var u = UI[k][n], r = fxRange(k, n); if (u[2]) { if (isOffable(k, n) && v <= 0) return 0; var lo = u[2][0], hi = u[2][1]; return Math.round(Math.log(Math.max(lo, Math.min(hi, v)) / lo) / Math.log(hi / lo) * 1000); } return Math.round((v - r[1]) / (r[2] - r[1]) * 1000); }
function fromPos(k, n, q) { var u = UI[k][n], r = fxRange(k, n); q = q / 1000; if (u[2]) { if (isOffable(k, n) && q <= 0) return 0; return Math.round(u[2][0] * Math.pow(u[2][1] / u[2][0], q)); } var v = r[1] + q * (r[2] - r[1]), st = r[2] - r[1] > 50 ? 1 : 0.1; return Math.round(v / st) * st; }
function fxValText(k, n, v) {
  var u = UI[k][n]; if (isOffable(k, n) && v <= 0) return 'なし';
  if (u[1] === 'Hz') return v >= 1000 ? (v / 1000).toFixed(v >= 10000 ? 1 : 2) + ' kHz' : Math.round(v) + ' Hz';
  if (u[1] === 'dB') return (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(1) + ' dB';
  if (u[1] === 'ms') return v >= 1000 ? (v / 1000).toFixed(2) + ' 秒' : (v < 10 ? v.toFixed(1) : Math.round(v)) + ' ms';
  if (u[1] === ': 1') return v.toFixed(1) + ' : 1';
  if (u[1] === 'Q') return v.toFixed(2);
  return Math.round(v) + ' %';
}
function fxOf(sid, fid) { var s = stripOf(sid); return s && (s.fx || []).filter(function (f) { return f.id === fid; })[0]; }
function stripTitle(id) { if (id === 'master') return 'マスター'; var s = stripOf(id); return h(id) + (s && s.name ? ' ' + h(s.name) : ''); }
var EQF = [20, 30, 50, 80, 120, 200, 300, 500, 800, 1200, 2000, 3000, 5000, 8000, 12000, 20000];
function eqCurve(f) {
  var p = {}; fxParams('eq').forEach(function (n) { p[n] = fxVal(f, n); });
  var W = 268, H2 = 120, xs = [], N = 120; for (var i = 0; i <= N; i++) xs.push(20 * Math.pow(1000, i / N));
  var r = eqResponse(p, xs), X = function (fq) { return Math.log(fq / 20) / Math.log(1000) * W; }, Y = function (d) { return H2 / 2 - Math.max(-20, Math.min(20, d)) / 20 * (H2 / 2 - 6); };
  var path = xs.map(function (fq, i) { return (i ? 'L' : 'M') + X(fq).toFixed(1) + ' ' + Y(r[i]).toFixed(1); }).join('');
  var dots = [['lsf', 'lsg'], ['p1f', 'p1g'], ['p2f', 'p2g'], ['hsf', 'hsg']].map(function (q) { return '<circle cx="' + X(p[q[0]]).toFixed(1) + '" cy="' + Y(p[q[1]]).toFixed(1) + '" r="4"/>'; }).join('');
  var grid = [100, 1000, 10000].map(function (fq) { return '<path d="M' + X(fq).toFixed(1) + ' 0V' + H2 + '"/>'; }).join('');
  var lab = [[20, '20'], [100, '100'], [1000, '1k'], [10000, '10k']].map(function (q) { return '<text x="' + (X(q[0]) + 3).toFixed(1) + '" y="' + (H2 - 4) + '">' + q[1] + '</text>'; }).join('');
  return '<svg class="mxeq" viewBox="0 0 ' + W + ' ' + H2 + '" aria-hidden="true"><g class="gd">' + grid + '<path d="M0 ' + H2 / 2 + 'H' + W + '"/></g><path class="fl" d="' + path + 'V' + H2 / 2 + 'H0Z"/><path class="ln" d="' + path + '"/><g class="pt">' + dots + '</g><g class="lb">' + lab + '</g></svg>';
}
export var DN = { p: null, err: '' };
function dnStatus() {
  if (!HOST) return '<div class="mxnote t-wn">ブラウザ版では使えません</div>';
  if (!aiHas('dfn')) return '<div class="mxnote"><span class="t-wn">DeepFilterNet3 がインストールされていません</span>' + btn('AI 機能を開く', 'fxAiPrefs', '', 's') + '</div>';
  if (DN.err) return '<div class="mxnote t-er">' + h(DN.err) + '</div>';
  if (DN.p != null) return '<div class="mxnote">処理中 ' + Math.round(DN.p * 100) + '%</div>';
  return '';
}
/* ---- プラグイン（段階 5-3。デスクトップ版だけ） ---- */
function fxLabel(f) { return f.k === 'plug' ? (f.n || 'プラグイン') : fxName(f.k); }
/** 差せるプラグイン（エフェクトで、開けて、環境設定で使うことにしている形式・もの。CLAP・VST3） */
function plugChoices() {
  var pl = PREF.plug || {};
  if (!HOST) return [];
  return (pl.list || []).filter(function (p) {
    var f = String(p.f).toLowerCase();
    return p.fx && !p.err && p.id && ((f === 'clap' && pl.clap) || (f === 'vst3' && pl.vst3)) && (pl.off || []).indexOf(plugKey(p)) < 0;
  });
}
/** 止めているもの・開けなかったもの（Rust から） */
var PLST = { blocked: [], failed: {}, sig: '' };
/** 選んでいるプラグインのパラメーター（Rust から。key は "トラックの id/エフェクトの id"） */
var PLP = { key: '', list: null, find: '', lat: 0 };
/** 開いているプラグインの画面（key → 1）と、最後に画面から値が変わった時刻（元に戻すの区切りに使う） */
var PLG = { open: {}, last: {}, t: 0 };
/** 画面を開いている間、画面で変えた値と閉じた画面の状態を受け取って、プロジェクトに入れる */
function plugGuiPoll() {
  if (PLG.t || !HOST || !HOST.sys.plugGuiPoll) return;
  PLG.t = setTimeout(function () {
    var more = function () { PLG.t = 0; if (Object.keys(PLG.open).length) plugGuiPoll(); };
    HOST.sys.plugGuiPoll().then(function (L) {
      var ch = false, marked = false, shut = false, now = Date.now();
      (L || []).forEach(function (r) {
        if (!r.open && PLG.open[r.key]) { delete PLG.open[r.key]; shut = true; }
        var i = r.key.indexOf('/'), f = fxOf(r.key.slice(0, i), r.key.slice(i + 1));
        if (!f) return;
        /* 線（オートメーション）のあるパラメーターは、線を優先する */
        var pv = (r.pv || []).filter(function (x) { return !(f.pa && f.pa[x[0]] && f.pa[x[0]].length) && !(f.pv && f.pv[x[0]] === x[1]); });
        var st = r.st && r.st !== f.st ? r.st : null;
        if (!pv.length && !st) return;
        /* 続けて動かしている間は、1 回の「元に戻す」にまとめる */
        if (!marked && now - (PLG.last[r.key] || 0) > 1500) { mark(); marked = true; }
        PLG.last[r.key] = now; ch = true;
        if (pv.length) { f.pv = f.pv || {}; pv.forEach(function (x) { f.pv[x[0]] = x[1]; }); }
        if (st) f.st = st;
      });
      if (ch) { changed(); plugRefresh(150); } else if (shut && S.page === 'audio') draw();
      more();
    }, more);
  }, 250);
}
function plugRefresh(delay) {
  if (!HOST || !HOST.sys || !HOST.sys.plugStatus) return;
  setTimeout(function () {
    var redraw = function () { if (S.page === 'audio' && S.fxSel) draw(); };
    HOST.sys.plugStatus().then(function (r) {
      var sig = JSON.stringify(r || {}); if (sig === PLST.sig) return;
      PLST.blocked = (r && r.blocked) || []; PLST.failed = (r && r.failed) || {}; PLST.sig = sig; redraw();
    }, function () {});
    var sel = S.fxSel, f = sel && fxOf(sel.s, sel.f);
    if (!f || f.k !== 'plug') return;
    var key = sel.s + '/' + sel.f;
    HOST.sys.plugParams(key).then(function (r) {
      if (!r) { if (delay !== 3000) plugRefresh(3000); return; }
      if (PLP.key !== key) PLP.find = '';
      PLP.key = key; PLP.list = r.list; PLP.lat = r.latency; PLC[key] = r.list; redraw();
    }, function () {});
  }, delay || 0);
}
var PLMAX = 200;
function plugPos(p, v) { return p.max > p.min ? Math.max(0, Math.min(100, (v - p.min) / (p.max - p.min) * 100)) : 0; }
function plugParams(sid, f) {
  var key = sid + '/' + f.id;
  if (PLP.key !== key || !PLP.list) return '';
  var pv = f.pv || {}, q = PLP.find.toLowerCase(), track = !!T(sid);
  var L = PLP.list.filter(function (p) { return !q || (p.name + ' ' + p.module).toLowerCase().indexOf(q) >= 0; });
  var o = '<div class="mxl" style="padding:10px 16px 2px">パラメーター <span class="mu">' + PLP.list.length + '</span></div>';
  if (PLP.list.length > 12) o += '<div style="padding:4px 16px"><input class="inp" data-in="plugFind" value="' + h(PLP.find) + '" placeholder="パラメーターを探す" aria-label="パラメーターを探す" style="width:100%;box-sizing:border-box"></div>';
  var mod = null;
  L.slice(0, PLMAX).forEach(function (p) {
    if (p.module !== mod) { mod = p.module; if (mod) o += '<div class="mxl" style="padding:8px 16px 0">' + h(mod) + '</div>'; }
    var v = pv[p.id] != null ? pv[p.id] : p.v, step = p.stepped ? 1 : (p.max - p.min) / 1000 || 0.001;
    var ak = plugAutoKey(sid, f.id, p.id), auto = !!(f.pa && f.pa[p.id] && f.pa[p.id].length), aon = S.auto === ak;
    var ab = track && p.automatable && !p.readonly ? '<button class="ib plau' + (aon ? ' on' : '') + (auto ? ' has' : '') + '" aria-pressed="' + aon + '" aria-label="' + h(p.name) + ' のオートメーション" title="オートメーション"' + A('plugAuto', ak) + '>' + ic('env', 14) + '</button>' : '';
    o += '<div class="mxf mxp plp"><span title="' + h(p.name) + '" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + h(p.name) + '</span>' +
      (p.readonly ? '<span></span>' : '<input type="range" class="rg" min="' + p.min + '" max="' + p.max + '" step="' + step + '" value="' + v + '" style="--p:' + plugPos(p, v) + '%" data-in="plugP" data-s="' + h(sid) + '" data-f="' + h(f.id) + '" data-id="' + p.id + '" aria-label="' + h(p.name) + '"' + (auto ? ' disabled' : '') + '>') +
      '<span class="v" data-plt="' + p.id + '" data-noi18n>' + (auto ? '自動' : h(pv[p.id] != null && pv[p.id] !== p.v ? String(+(+v).toFixed(3)) : p.text || String(+(+v).toFixed(3)))) + '</span>' + ab + '</div>';
  });
  if (L.length > PLMAX) o += '<div class="mxnote mu">' + PLMAX + ' / ' + L.length + '</div>';
  if (Object.keys(pv).length) o += '<div class="row" style="padding:6px 16px">' + btn('すべて初期値に戻す', 'plugReset', sid + '|' + f.id, 's') + '</div>';
  return o;
}
function plugInspector(sid, f) {
  var o = row('名前', '<span>' + h(f.n || '—') + '</span>') + row('作った人', '<span>' + h(f.v || '—') + '</span>') + row('形式', '<span>' + h(String(f.fmt || '').toUpperCase()) + '</span>');
  o += row('場所', '<span class="mu" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0" title="' + h(f.path || '') + '">' + h(String(f.path || '').split(/[\\/]/).pop()) + '</span>');
  if (!HOST) return o + '<div class="mxnote t-wn">ブラウザ版では鳴りません</div>';
  if (PLST.blocked.indexOf(f.path) >= 0) return o + '<div class="mxnote"><span class="t-er">落ちたことがあるため止めています</span>' + btn('解除', 'plugUnblock', f.path, 's') + '</div>';
  var e = PLST.failed[f.path + '#' + f.pid];
  if (e) return o + '<div class="mxnote"><span class="t-er">開けません：' + h(e) + '</span>' + btn('もう一度試す', 'plugUnblock', f.path, 's') + '</div>';
  if (PLP.key === sid + '/' + f.id && PLP.lat > 0) o += row('遅れ', '<span>' + PLP.lat + ' サンプル（' + (PLP.lat / 48).toFixed(1) + ' ms）</span>');
  var gk = sid + '/' + f.id, gon = !!PLG.open[gk];
  o += '<div class="row" style="padding:6px 16px">' + btn(gon ? 'プラグインの画面を閉じる' : 'プラグインの画面を開く', 'plugGui', sid + '|' + f.id, 's' + (gon ? ' on' : '')) + '</div>';
  return o + plugParams(sid, f);
}

function fxInspector(sid, f) {
  var k = f.k, o = '';
  if (k === 'plug') o += plugInspector(sid, f);
  if (k === 'eq') o += '<div style="padding:10px 16px 4px">' + eqCurve(f) + '</div>';
  if (k === 'dn') o += dnStatus();
  if (k === 'duck') {
    var others = aTracks().filter(function (t) { return t.id !== sid; });
    o += row('トリガー', '<select class="inp" data-in="fxKey" data-s="' + h(sid) + '" data-f="' + h(f.id) + '" aria-label="トリガーのトラック"><option value="">なし</option>' + others.map(function (t) { return '<option value="' + h(t.id) + '"' + (f.key === t.id ? ' selected' : '') + '>' + h(t.id + (t.name ? ' ' + t.name : '')) + '</option>'; }).join('') + '</select>');
  }
  fxParams(k).forEach(function (n) {
    var u = UI[k][n], v = fxVal(f, n);
    o += '<div class="mxf mxp"><span>' + u[0] + '</span><input type="range" class="rg" min="0" max="1000" step="1" value="' + toPos(k, n, v) + '" style="--p:' + toPos(k, n, v) / 10 + '%" data-in="fxp" data-s="' + h(sid) + '" data-f="' + h(f.id) + '" data-k="' + n + '" aria-label="' + u[0] + '"><span class="v" data-fxv="' + n + '">' + fxValText(k, n, v) + '</span></div>';
  });
  var L = stripOf(sid).fx, i = L.indexOf(f);
  var foot = '<div class="row mxfoot">' + '<button class="b s' + (f.off ? ' on' : '') + '" aria-pressed="' + !!f.off + '"' + A('fxBypass', sid + '|' + f.id) + '>バイパス</button>' +
    btn('上へ', 'fxMove', sid + '|' + f.id + '|-1', 's' + (i <= 0 || f.k === 'dn' || L[i - 1].k === 'dn' ? ' dis' : '')) + btn('下へ', 'fxMove', sid + '|' + f.id + '|1', 's' + (i >= L.length - 1 || f.k === 'dn' ? ' dis' : '')) + '<span class="grow"></span>' + btn('削除', 'fxDel', sid + '|' + f.id, 's') + '</div>';
  return '<div class="ph"><span class="t">' + h(fxLabel(f)) + '</span><span class="x">' + stripTitle(sid) + '</span></div><div class="scroll" style="flex:1;padding-top:6px">' + o + '</div>' + foot;
}

/** 右のパネルの「トラック」の中身（エフェクトを選んでいれば、その設定） */
export function inspector() {
  if (S.fxSel) { var f0 = fxOf(S.fxSel.s, S.fxSel.f); if (f0) return fxInspector(S.fxSel.s, f0); S.fxSel = null; }
  var id = selId(), s = stripOf(id), kind = id === 'master' ? 'master' : isBus(id) ? 'bus' : 'track', o = '';
  var title = kind === 'master' ? 'マスター' : kind === 'bus' ? 'バス' : 'トラック', sub = kind === 'master' ? '' : h(id) + (s.name ? ' ' + h(s.name) : '');
  if (kind !== 'master') o += row('名前', '<input class="inp" data-in="mxName" data-id="' + h(id) + '" value="' + h(s.name || '') + '">');
  if (kind === 'track') o += row('出力先', '<select class="inp" data-in="mxOut" data-id="' + h(id) + '" aria-label="' + h(id) + ' の出力先"><option value="">マスター</option>' + buses().map(function (b) { return '<option value="' + h(b.id) + '"' + (s.out === b.id ? ' selected' : '') + '>' + h(b.name || b.id) + '</option>'; }).join('') + '</select>');
  o += row('音量（dB）', numIn('mxVol', id, nowVal(s, 'vol').toFixed(1), FADER_MIN, FADER_MAX, 0.1));
  if (kind !== 'master') o += row('パン', numIn('mxPan', id, Math.round(nowVal(s, 'pan')), -100, 100, 1));
  if (kind === 'track' && T(id)) o += row('表示', viewSel(T(id)));
  if (kind === 'track') {
    o += '<div class="mxh2">センド</div>';
    (s.sends || []).forEach(function (x, i) {
      o += '<div class="row" style="gap:6px;padding:4px 16px"><select class="inp" style="flex:1" data-in="mxSendB" data-id="' + h(id) + '" data-i="' + i + '" aria-label="送り先">' + buses().map(function (b) { return '<option value="' + h(b.id) + '"' + (b.id === x.b ? ' selected' : '') + '>' + h(b.name || b.id) + '</option>'; }).join('') + '</select>' +
        numIn('mxSendV', id, (+x.v).toFixed(1), FADER_MIN, FADER_MAX, 0.1).replace('data-id', 'data-i="' + i + '" data-id') + '<button class="b s" aria-label="センドを削除"' + A('sendDel', id + '|' + i) + '>' + ic('trash', 12) + '</button></div>';
    });
    o += '<div style="padding:6px 16px">' + (buses().length ? btn('＋ センド', 'sendAdd', id, 's') : btn('＋ バス', 'busAdd', '', 's')) + '</div>';
    o += '<div class="mxh2">オートメーション</div>';
    [['vol', '音量'], ['pan', 'パン']].forEach(function (q) {
      var l = autoList(s, q[0]);
      o += '<div class="row" style="gap:8px;padding:4px 16px;min-height:30px"><span style="width:70px">' + q[1] + '</span><span class="mu grow">' + (l ? l.length + ' 点' : 'なし') + '</span>' + (l ? btn('すべて削除', 'auClear', id + '|' + q[0], 's') : '') + '</div>';
    });
  }
  if (kind === 'bus') o += '<div style="padding:12px 16px">' + btn('バスを削除', 'busDel', id, 's') + '</div>';
  return '<div class="ph"><span class="t">' + title + '</span><span class="x">' + sub + '</span></div><div class="scroll" style="flex:1;padding-top:6px">' + o + clipSection() + '</div>';
}

/* ---------------- 上の帯・タイムライン ---------------- */
export function lufsBox() {
  var tg = P.lufs != null ? P.lufs : -14;
  return '<span class="mxlu">マスター <b data-lufs title="ショートターム">— LUFS</b><span class="mu" data-lufsi></span></span>' +
    '<select class="inp" data-in="mxLufs" aria-label="ラウドネスの目標" style="width:auto">' + LUFS_TARGETS.map(function (x) { return '<option value="' + x[0] + '"' + (x[0] === tg ? ' selected' : '') + '>目標 ' + h(x[1]) + '</option>'; }).join('') + '</select>';
}
/* ---------------- メーター ---------------- */
var MT = { raf: 0, busy: false, hold: {}, last: 0 };
function meterPos(g) { if (!(g > 0)) return 0; var db = 20 * Math.log10(g); return Math.max(0, Math.min(1, (db + 60) / 66)); }
function paintMeters(m) {
  var now = performance.now(), dt = Math.min(0.2, (now - (MT.last || now)) / 1000); MT.last = now;
  [].forEach.call(document.querySelectorAll('[data-meter]'), function (el) {
    var id = el.dataset.meter, pk = m && m.peaks && m.peaks[id] || [0, 0], hd = MT.hold[id] = MT.hold[id] || [0, 0];
    [0, 1].forEach(function (c) { var v = meterPos(pk[c]); hd[c] = Math.max(v, hd[c] - dt * 0.35); el.children[c].firstChild.style.height = ((1 - hd[c]) * 100).toFixed(1) + '%'; });
  });
  var lu = document.querySelector('[data-lufs]'), li = document.querySelector('[data-lufsi]');
  if (lu) { var s = m && m.s, tg = P.lufs != null ? P.lufs : -14; lu.textContent = (s == null ? '—' : (s < 0 ? '−' : '') + Math.abs(s).toFixed(1)) + ' LUFS'; lu.className = s == null ? '' : s > tg + 1 ? 't-wn' : s >= tg - 1 ? 't-ok' : ''; }
  if (li) li.textContent = m && m.i != null ? '（通し ' + (m.i < 0 ? '−' : '') + Math.abs(m.i).toFixed(1) + '）' : '';
  /* オートメーションで動くフェーダー・つまみ */
  if (E.playing) [].forEach.call(document.querySelectorAll('[data-fader]'), function (el) { var s = stripOf(el.dataset.fader); if (s && autoList(s, 'vol')) moveFader(el.dataset.fader, nowVal(s, 'vol')); });
  if (E.playing) [].forEach.call(document.querySelectorAll('[data-knob]'), function (el) { var s = stripOf(el.dataset.knob); if (s && autoList(s, 'pan')) moveKnob(el.dataset.knob, nowVal(s, 'pan')); });
}
/* 再生中は毎フレーム。止まっている間は、メーターが下がりきるまで描き、そのあとは時々見に来る */
function meterLoop() {
  MT.raf = 0;
  if (S.page !== 'audio') return;
  if (!E.playing) {
    var falling = Object.keys(MT.hold).some(function (k) { return MT.hold[k][0] > 0 || MT.hold[k][1] > 0; });
    if (falling) { paintMeters(null); MT.raf = requestAnimationFrame(meterLoop); }
    else { MT.last = 0; MT.raf = setTimeout(meterLoop, 150); }
    return;
  }
  if (naOn()) { if (!MT.busy) { MT.busy = true; naMeters().then(function (m) { MT.busy = false; paintMeters(m); }).catch(function () { MT.busy = false; }); } }
  else paintMeters(webMeters());
  MT.raf = requestAnimationFrame(meterLoop);
}
export function startMeters() { if (!MT.raf) MT.raf = requestAnimationFrame(meterLoop); }

/* ---------------- ドラッグ（フェーダー・つまみ・オートメーションの点） ---------------- */
export function moveFader(id, v) {
  var sl = document.querySelector('[data-atlvol="' + id + '"]'); if (sl && !sl.matches(':active')) { var q = Math.round(faderPos(v) * 1000); sl.value = q; sl.style.setProperty('--p', q / 10 + '%'); }
  var f = document.querySelector('[data-fader="' + id + '"]'); if (f) { f.firstChild.style.top = ((1 - faderPos(v)) * 100).toFixed(2) + '%'; f.setAttribute('aria-valuenow', v.toFixed(1)); }
  var d = document.querySelector('[data-dbv="' + id + '"]'); if (d) d.textContent = dbText(v) + ' dB';
}
export function moveKnob(id, p) {
  var sl = document.querySelector('[data-atlpan="' + id + '"]'); if (sl && !sl.matches(':active')) { var q = Math.round((p + 100) * 5); sl.value = q; sl.style.setProperty('--p', q / 10 + '%'); }
  var k = document.querySelector('[data-knob="' + id + '"]'); if (k) { k.firstChild.style.transform = 'rotate(' + ((p / 100) * 135).toFixed(1) + 'deg)'; k.setAttribute('aria-valuenow', Math.round(p)); }
  var t = document.querySelector('[data-pv="' + id + '"]'); if (t) t.textContent = panText(p);
}
/* オートメーションがあるときは、線全体を同じだけ動かす */
export function shiftProp(s, p, nv) {
  var l = autoList(s, p), lo = AUTO_RANGE[p][0], hi = AUTO_RANGE[p][1];
  if (l) { var d = nv - nowVal(s, p); l.forEach(function (k) { k.v = Math.round(Math.max(lo, Math.min(hi, k.v + d)) * 10) / 10; }); }
  else { nv = Math.round(nv * 10) / 10; if (Math.abs(nv) < 0.05) delete s[p]; else s[p] = nv; }
}
/* 音声タイムラインのレーンの中の y（yAt の結果）→ 値 */
function autoValAt(q, p) {
  var r = autoRange(p), lo = r[0], hi = r[1], f = 1 - (q.y - 3) / Math.max(1, q.h - 6); f = Math.max(0, Math.min(1, f));
  return p === 'vol' ? faderDb(f) : lo + f * (hi - lo);
}
function snapT(t) { var f = frameSec() || 1 / 30; return Math.max(0, Math.round(t / f) * f); }

function onDown(e) {
  if (e.button !== 0 || S.page !== 'audio') return;
  var fd = e.target.closest('[data-fader]'), kn = e.target.closest('[data-knob]'), ap = e.target.closest('[data-apt]'), al = !ap && e.target.closest('[data-alane]');
  if (!fd && !kn && !ap && !al) return;
  e.preventDefault(); e.stopImmediatePropagation();
  mark();
  if (fd) { var id = fd.dataset.fader, s = stripOf(id); S.mxSel = id; MD = { k: 'fader', id: id, y0: e.clientY, p0: faderPos(nowVal(s, 'vol')), h: fd.getBoundingClientRect().height / SCALE, moved: false }; if (e.detail === 2) { shiftProp(s, 'vol', 0); moveFader(id, nowVal(s, 'vol')); MD.moved = true; } return; }
  if (kn) { var id2 = kn.dataset.knob, s2 = stripOf(id2); S.mxSel = id2; MD = { k: 'knob', id: id2, y0: e.clientY, v0: nowVal(s2, 'pan'), moved: false }; if (e.detail === 2) { shiftProp(s2, 'pan', 0); moveKnob(id2, 0); MD.moved = true; } return; }
  var p = S.auto;
  if (ap) {
    var q = ap.dataset.apt.split('|'), tr = stripOf(q[0]), i = +q[1];
    if (e.detail === 2) { delAuto(tr, p, i); S.apSel = null; MD = { k: 'apt', moved: true }; paintTrack(q[0]); return; }
    S.apSel = { tr: q[0], p: p, i: i }; MD = { k: 'apt', tr: q[0], x0: e.clientX, y0: e.clientY, moved: false }; paintTrack(q[0]); return;
  }
  var t2 = stripOf(al.dataset.alane); if (!t2) return;
  var t = S.snap ? snapT(tAt(e)) : Math.max(0, tAt(e));
  setAuto(t2, p, t, autoValAt(yAt(e, t2.id), p));
  var L = autoList(t2, p), idx = L.findIndex(function (k) { return Math.abs(k.t - Math.round(t * 1000) / 1000) < 0.004; });
  S.apSel = { tr: t2.id, p: p, i: idx }; MD = { k: 'apt', tr: t2.id, x0: e.clientX, y0: e.clientY, moved: true };
  paintTrack(t2.id);
}
function onMove(e) {
  if (!MD) return;
  if (MD.k === 'fader') { var s = stripOf(MD.id), fine = e.shiftKey ? 0.2 : 1, pos = MD.p0 - (e.clientY - MD.y0) / SCALE / Math.max(40, MD.h) * fine; if (!MD.moved && Math.abs(e.clientY - MD.y0) < 2) return; MD.moved = true; shiftProp(s, 'vol', faderDb(Math.max(0, Math.min(1, pos)))); moveFader(MD.id, nowVal(s, 'vol')); return; }
  if (MD.k === 'knob') { var s2 = stripOf(MD.id), v = MD.v0 - (e.clientY - MD.y0) / SCALE * (e.shiftKey ? 0.2 : 1); if (!MD.moved && Math.abs(e.clientY - MD.y0) < 2) return; MD.moved = true; shiftProp(s2, 'pan', Math.max(-100, Math.min(100, Math.round(v)))); moveKnob(MD.id, nowVal(s2, 'pan')); return; }
  if (MD.k === 'apt' && S.apSel) {
    if (!MD.moved && Math.abs(e.clientX - MD.x0) + Math.abs(e.clientY - MD.y0) < 2) return; MD.moved = true;
    var tr = stripOf(S.apSel.tr), p = S.apSel.p, L = autoList(tr, p); if (!L || !L[S.apSel.i]) return;
    var i = S.apSel.i, t0 = tAt(e);
    var t = S.snap ? snapT(t0) : Math.max(0, t0), a = i > 0 ? L[i - 1].t + 0.01 : 0, b = i < L.length - 1 ? L[i + 1].t - 0.01 : 1e9;
    L[i].t = Math.round(Math.max(a, Math.min(b, t)) * 1000) / 1000;
    var rg = autoRange(p), lo = rg[0], hi = rg[1], k = plugAutoOf(p) ? 1000 : 10;
    L[i].v = Math.round(Math.max(lo, Math.min(hi, autoValAt(yAt(e, tr.id), p))) * k) / k;
    paintTrack(tr.id);
  }
}
function onUp() {
  if (!MD) return;
  var d = MD; MD = null;
  if (!d.moved) { HIST.pop(); draw(); return; }
  changed();
}

/* 選んでいるオートメーションの点を Delete で消す */
function onKey(e) {
  if (S.page !== 'audio' || !S.apSel || (e.key !== 'Delete' && e.key !== 'Backspace')) return;
  var ae = document.activeElement; if (ae && /^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName)) return;
  var tr = stripOf(S.apSel.tr); if (!tr) return;
  e.preventDefault(); e.stopImmediatePropagation();
  mark(); delAuto(tr, S.apSel.p, S.apSel.i); S.apSel = null; changed();
}

/* エフェクトの項目：動かしている間は音だけ変え、離したら確定（元に戻すは 1 回ぶん） */
var FXD = null;
function onFxInput(e) {
  var d = e.target.dataset; if (!d || d.in !== 'fxp') return;
  var f = fxOf(d.s, d.f); if (!f) return;
  if (!FXD) { mark(); FXD = true; }
  var v = fromPos(f.k, d.k, +e.target.value), r = fxRange(f.k, d.k);
  if (Math.abs(v - r[0]) < 1e-9) delete f[d.k]; else f[d.k] = v;
  e.target.style.setProperty('--p', e.target.value / 10 + '%');
  var t = e.target.parentNode.querySelector('[data-fxv]'); if (t) t.textContent = fxValText(f.k, d.k, fxVal(f, d.k));
  if (f.k === 'eq') { var sv = document.querySelector('.mxeq'); if (sv) sv.outerHTML = eqCurve(f); }
  if (naOn()) naSync(); else mixAt(S.t.edit, E.playing);
}
/* プラグインのパラメーター：動かしている間は pv を変えてエンジンに渡し、離したら確定 */
var PLT = 0;
function onPlugInput(e) {
  var d = e.target.dataset; if (!d) return;
  if (d.in === 'plugFind') { PLP.find = e.target.value; var c = e.target.selectionStart; draw(); var n = document.querySelector('[data-in="plugFind"]'); if (n) { n.focus(); n.setSelectionRange(c, c); } return; }
  if (d.in !== 'plugP') return;
  var f = fxOf(d.s, d.f); if (!f) return;
  if (!FXD) { mark(); FXD = true; }
  var id = +d.id, v = +e.target.value, p = (PLP.list || []).filter(function (x) { return x.id === id; })[0];
  f.pv = f.pv || {};
  if (p && Math.abs(v - p.def) < 1e-9) delete f.pv[id]; else f.pv[id] = v;
  if (!Object.keys(f.pv).length) delete f.pv;
  if (p) e.target.style.setProperty('--p', plugPos(p, v) + '%');
  var t = e.target.parentNode.querySelector('[data-plt]'), my = ++PLT;
  if (t) t.textContent = String(+v.toFixed(3));
  if (HOST && HOST.sys.plugText) HOST.sys.plugText(d.s + '/' + d.f, id, v).then(function (x) { if (x && t && my === PLT) t.textContent = x; }, function () {});
  if (naOn()) naSync();
}
function onChange(e) {
  var d = e.target.dataset, k = d && d.in;
  if (k === 'fxp' || k === 'plugP') { if (FXD) { FXD = null; changed(); if (k === 'plugP') plugRefresh(600); } return; }
  if (k === 'fxKey') { var f = fxOf(d.s, d.f); if (!f) return; mark(); if (e.target.value) f.key = e.target.value; else delete f.key; changed(); return; }
  if (!k || k.indexOf('mx') !== 0) return;
  var id = d.id, s = id ? stripOf(id) : null, v = e.target.value;
  if (k === 'mxLufs') { mark(); P.lufs = +v; changed(); return; }
  if (k === 'mxAuto') { S.auto = v || null; S.apSel = null; draw(); return; }
  if (!s) return;
  mark();
  if (k === 'mxOut') { if (v) s.out = v; else delete s.out; }
  else if (k === 'mxName') { v = v.trim(); if (v) s.name = v; else delete s.name; }
  else if (k === 'mxVol') { var n = parseFloat(v); if (isFinite(n)) shiftProp(s, 'vol', Math.max(FADER_MIN, Math.min(FADER_MAX, n))); }
  else if (k === 'mxPan') { var n2 = parseFloat(v); if (isFinite(n2)) shiftProp(s, 'pan', Math.max(-100, Math.min(100, n2))); }
  else if (k === 'mxSendB') { s.sends[+d.i].b = v; }
  else if (k === 'mxSendV') { var n3 = parseFloat(v); if (isFinite(n3)) s.sends[+d.i].v = Math.max(FADER_MIN, Math.min(FADER_MAX, Math.round(n3 * 10) / 10)); }
  changed();
}

function newBusId() { var n = 1; while (buses().some(function (b) { return b.id === 'B' + n; })) n++; return 'B' + n; }

/* 読み込んだときの準備。main.ts が actions のあとに呼ぶ */
export function init() {
  document.addEventListener('pointerdown', onDown, true);
  document.addEventListener('pointermove', function (e) { if (MD) onMove(e); });
  document.addEventListener('pointerup', onUp);
  document.addEventListener('pointercancel', onUp);
  document.addEventListener('keydown', onKey, true);
  document.addEventListener('change', onChange);
  document.addEventListener('input', onFxInput);
  document.addEventListener('input', onPlugInput);
  if (HOST && HOST.audio && HOST.audio.onPrep) HOST.audio.onPrep(function (e) {
    if (e.error) { DN.err = 'ノイズ除去に失敗しました：' + e.error; DN.p = null; }
    else if (e.dn != null) { DN.p = e.dn; DN.err = ''; }
    else if (e.left === 0) DN.p = null;
    if (S.page === 'audio' && S.fxSel) draw();
  });
  if (HOST) aiRefresh();
  /* ノイズ除去のモデルをインストールしたら、エンジンに渡し直して処理を始める */
  if (HOST && HOST.ai && HOST.ai.onJob) HOST.ai.onJob(function (e) { if (e && e.id === 'dfn' && e.state === 'done') { NA.sig = ''; setTimeout(function () { aiRefresh().then(function () { naSync(); if (S.page === 'audio') draw(); }); }, 300); } });
  initClip(); initAuto(); initAtl();
  Object.assign(ACT, clipActs(), autoActs(), atlActs(), opsActs(), {
    mxSel: function (v) { if (S.mxSel === v && !S.fxSel && S.audRt !== 'tk') return; S.mxSel = v; S.fxSel = null; S.audRt = 'tr'; draw(); },
    fxSel: function (v) { var q = v.split('|'); S.mxSel = q[0]; S.fxSel = { s: q[0], f: q[1] }; S.audRt = 'tr'; draw(); var f = fxOf(q[0], q[1]); if (f && f.k === 'plug') plugRefresh(); },
    fxAddMenu: function (id) {
      var el = document.querySelector('[data-fxadd="' + id + '"]'), r = el ? el.getBoundingClientRect() : { left: 200, bottom: 200 };
      var track = !!T(id), kinds = FX_KINDS.filter(function (k) { return track || TRACK_ONLY.indexOf(k) < 0; });
      var has = function (k) { var s = stripOf(id); return (s.fx || []).some(function (f) { return f.k === k; }); };
      var items = [{ h: 'エフェクトを追加' }].concat(kinds.map(function (k) { return [fxName(k), 'fxAdd@' + id + '|' + k, '', false]; }).filter(function (x, i) { return !(kinds[i] === 'dn' && has('dn')); }));
      var pls = plugChoices();
      if (pls.length) items = items.concat([{ h: 'プラグイン' }], pls.map(function (p) { return [p.n + (p.v ? '（' + p.v + '）' : ''), 'fxPlug@' + id + '|' + plugKey(p), '', false]; }));
      openCx(r.left, r.bottom + 2, items);
    },
    fxPlug: function (v) {
      var i = v.indexOf('|'), sid = v.slice(0, i), key = v.slice(i + 1), s = stripOf(sid);
      var p = plugChoices().filter(function (x) { return plugKey(x) === key; })[0];
      if (!s || !p) return;
      mark(); s.fx = s.fx || [];
      var f = newFx('plug', s.fx); f.fmt = String(p.f).toLowerCase(); f.path = p.path; f.pid = p.id; f.n = p.n; if (p.v) f.v = p.v;
      s.fx.push(f);
      S.mxSel = sid; S.fxSel = { s: sid, f: f.id }; S.audRt = 'tr'; changed(); plugRefresh(1500);
    },
    plugGui: function (v) {
      var q = v.split('|'), f = fxOf(q[0], q[1]), key = q[0] + '/' + q[1];
      if (!HOST || !f || !HOST.sys.plugGuiOpen) return;
      if (PLG.open[key]) { HOST.sys.plugGuiClose(key); return; }
      var so = stripOf(q[0]);
      HOST.sys.plugGuiOpen(key, (f.n || 'プラグイン') + ' — ' + (q[0] === 'master' ? 'マスター' : q[0] + (so && so.name ? ' ' + so.name : ''))).then(function () {
        PLG.open[key] = 1; plugGuiPoll(); if (S.page === 'audio') draw();
      }, function (e) { toast(String(e && e.message || e)); });
    },
    plugAuto: function (k) {
      var q = plugAutoOf(k); if (!q) return;
      S.auto = S.auto === k ? null : k; S.apSel = null;
      if (S.auto) { S.mxSel = q.track; S.fxSel = { s: q.track, f: q.fx }; }
      draw();
    },
    plugReset: function (v) { var q = v.split('|'), f = fxOf(q[0], q[1]); if (!f || !f.pv) return; mark(); delete f.pv; changed(); plugRefresh(800); },
    plugUnblock: function (path) { if (!HOST) return; HOST.sys.plugUnblock(path).then(function () { NA.sig = ''; naSync(); plugRefresh(1500); }); },
    fxAdd: function (v) {
      var q = v.split('|'), s = stripOf(q[0]); if (!s) return; mark(); s.fx = s.fx || [];
      var f = newFx(q[1], s.fx);
      if (q[1] === 'duck') { var o = aTracks().filter(function (t) { return t.id !== q[0]; })[0]; if (o) f.key = o.id; }
      /* ノイズ除去は素材に先にかけるので、いつもいちばん上 */
      if (q[1] === 'dn') s.fx.unshift(f); else s.fx.push(f);
      S.mxSel = q[0]; S.fxSel = { s: q[0], f: f.id }; S.audRt = 'tr'; changed();
    },
    fxDel: function (v) { var q = v.split('|'), s = stripOf(q[0]); if (!s || !s.fx) return; mark(); s.fx = s.fx.filter(function (f) { return f.id !== q[1]; }); if (!s.fx.length) delete s.fx; S.fxSel = null; changed(); },
    fxBypass: function (v) { var q = v.split('|'), f = fxOf(q[0], q[1]); if (!f) return; mark(); if (f.off) delete f.off; else f.off = true; changed(); },
    fxMove: function (v) {
      var q = v.split('|'), s = stripOf(q[0]), L = s && s.fx; if (!L) return;
      var i = L.findIndex(function (f) { return f.id === q[1]; }), j = i + +q[2];
      if (i < 0 || j < 0 || j >= L.length) return;
      if (L[i].k === 'dn' || L[j].k === 'dn') return;
      mark(); var t = L[i]; L[i] = L[j]; L[j] = t; changed();
    },
    fxAiPrefs: function () { openPrefs('ai'); },
    audLt: function (v) { S.audLt = v === 'au' ? 'au' : 'sc'; draw(); },
    audMedia: function (v) { S.media = v; draw(); },
    audRt: function (v) { S.audRt = v === 'tk' || v === 'au' ? v : 'tr'; if (S.audRt !== 'tr') S.fxSel = null; draw(); },
    audLc: function (v) { setPw('audC', v === '1' ? 1 : 0); draw(); },
    tarm: function (id) { if (RC.on || RC.count) return; S.recTr = id; draw(); },
    autoMode: function (v) { S.auto = v || null; S.apSel = null; draw(); },
    busAdd: function () { mark(); P.buses = buses(); var id = newBusId(); P.buses.push({ id: id, name: 'バス ' + id.slice(1) }); S.mxSel = id; changed(); },
    busDel: function (id) { mark(); P.buses = buses().filter(function (b) { return b.id !== id; }); if (!P.buses.length) delete P.buses;
      P.tracks.forEach(function (t) { if (t.out === id) delete t.out; if (t.sends) { t.sends = t.sends.filter(function (x) { return x.b !== id; }); if (!t.sends.length) delete t.sends; } });
      if (S.fxSel && S.fxSel.s === id) S.fxSel = null;
      S.mxSel = null; changed(); },
    bmute: function (id) { var b = stripOf(id); if (!b) return; mark(); b.mute = !b.mute; if (!b.mute) delete b.mute; changed(); },
    sendAdd: function (id) { var t = T(id); if (!t || !buses().length) return; mark(); t.sends = t.sends || []; var used = t.sends.map(function (x) { return x.b; }), b = buses().filter(function (x) { return used.indexOf(x.id) < 0 && x.id !== t.out; })[0] || buses()[0]; t.sends.push({ b: b.id, v: 0 }); S.mxSel = id; changed(); },
    sendDel: function (v) { var q = v.split('|'), t = T(q[0]); if (!t || !t.sends) return; mark(); t.sends.splice(+q[1], 1); if (!t.sends.length) delete t.sends; changed(); },
    auClear: function (v) { var q = v.split('|'), t = stripOf(q[0]); if (!t || !t.au) return; mark(); delete t.au[q[1]]; if (!t.au.vol && !t.au.pan) delete t.au; S.apSel = null; changed(); },
  });
}
