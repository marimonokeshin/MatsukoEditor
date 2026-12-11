// @ts-nocheck
/* 環境設定の詳しいページ（docs/prefs-plan.md）：オーディオ・ビデオと GPU・プラグイン・キャッシュ・言語。
   値は PREF（prefs.ts、localStorage の matsuko.pref）に持ち、デスクトップ版は HOST.sys.set で Rust にも渡す */
import { PREF, savePref, prefRow, renderPrefs } from './prefs';
import { ACT } from './actions';
import { HOST } from './desktop';
import { E, audioInit } from './engine';
import { RC, REC_PREF, gainLabel, gainSlider, loadDevices, setRecGain } from './recorder';
import { setGpuOff } from './colorGL';
import { draw } from './render';
import { LANGS } from './i18n';
import { coverage } from '../core/i18n';
import { toast } from './menus';
import { A, btn, h, ic } from './util';

/** PREF に足す項目と初期値 */
export var PREF_DEV = {
  lang: 'ja',
  outDev: '', buf: 0, inDev: '', recOfs: 0, recGain: 0,
  gl: true, hwdec: false, enc: '', thr: 0, cloud: '',
  plug: { vst3: true, clap: true, scan: false, dirs: [], off: [], list: null, at: 0 }
};
/** 画面だけで持つもの：機器の一覧、エンコーダー、GPU の名前、標準のフォルダー、探している途中か、キャッシュ */
var D = { devs: null, outs: null, enc: null, gpu: null, dirs: null, scanning: false, cache: null, blocked: null, clouds: null };

/** 読み込んだ環境設定（pf）から、足した項目を型を見て取り込む */
export function loadDevPref(pf) {
  Object.keys(PREF_DEV).forEach(function (k) {
    var d = PREF_DEV[k];
    PREF[k] = k === 'plug' ? JSON.parse(JSON.stringify(d)) : d;
    if (!pf || pf[k] === undefined) return;
    if (k === 'plug') { if (pf.plug && typeof pf.plug === 'object') Object.keys(d).forEach(function (q) { var v = pf.plug[q]; if (v !== undefined && (q === 'list' ? Array.isArray(v) || v === null : typeof v === typeof d[q] && Array.isArray(v) === Array.isArray(d[q]))) PREF.plug[q] = v; }); }
    else if (typeof pf[k] === typeof d) PREF[k] = pf[k];
  });
}

function open() { var d = document.getElementById('dlg'); return d && !d.hidden && d.querySelector('.prefs'); }
function again() { if (open()) renderPrefs(); }
function sel(key, opts, cur, w, label) {
  return '<select class="inp" data-in="' + key + '" aria-label="' + h(label) + '" style="min-width:' + (w || 200) + 'px">' +
    opts.map(function (o) { return '<option value="' + h(o[0]) + '"' + (String(o[0]) === String(cur) ? ' selected' : '') + (o[2] ? ' disabled' : '') + '>' + h(o[1]) + '</option>'; }).join('') + '</select>';
}
function chk(key, on, label, v) { return '<label class="row" style="gap:6px"><input type="checkbox" data-in="' + key + '"' + (v != null ? ' data-v="' + h(v) + '"' : '') + (on ? ' checked' : '') + '>' + label + '</label>'; }
function seg(act, opts, cur) { return '<span class="seg">' + opts.map(function (x) { return btn(x[1], act, x[0], 's' + (String(cur) === String(x[0]) ? ' on' : '')); }).join('') + '</span>'; }
function row(x) { return '<span class="row" style="gap:10px;flex-wrap:wrap;justify-content:flex-end">' + x + '</span>'; }
function size(b) { return b >= 1e9 ? (b / 1e9).toFixed(1) + ' GB' : b >= 1e6 ? (b / 1e6).toFixed(0) + ' MB' : (b / 1e3).toFixed(0) + ' KB'; }

/* ---------------- デスクトップ版の Rust へ ---------------- */
export function pushHost() {
  if (!HOST || !HOST.sys) return;
  HOST.sys.set({ out_dev: PREF.outDev || '', buffer: PREF.buf | 0, hwdec: !!PREF.hwdec, encoder: PREF.enc || '', threads: PREF.thr | 0, cloud: PREF.cloud || '' }).catch(function () {});
}
function applyAll() {
  REC_PREF.dev = PREF.inDev || ''; REC_PREF.ofs = (PREF.recOfs || 0) / 1000; setRecGain(PREF.recGain || 0);
  setGpuOff(!PREF.gl);
  pushHost(); applySink();
}

/* ---------------- 音の機器 ---------------- */
function webSinkOk() { return !HOST && typeof AudioContext !== 'undefined' && 'setSinkId' in AudioContext.prototype; }
/** ブラウザ版：出力の機器を変える（AudioContext.setSinkId。対応していないブラウザでは何もしない） */
function applySink() {
  if (!webSinkOk() || !PREF.outDev) return;
  if (E.ctx && E.ctx.setSinkId) E.ctx.setSinkId(PREF.outDev).catch(function () {});
}
function loadOuts() {
  if (HOST) {
    if (D.devs) return; D.devs = 'busy';
    HOST.sys.devices().then(function (r) { D.devs = r; again(); }, function () { D.devs = { host: '', outputs: [], inputs: [] }; again(); });
    return;
  }
  if (D.outs || !webSinkOk() || !navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) return;
  D.outs = [];
  navigator.mediaDevices.enumerateDevices().then(function (L) {
    D.outs = L.filter(function (d) { return d.kind === 'audiooutput' && d.deviceId !== 'default'; }).map(function (d, i) { return { id: d.deviceId, name: d.label || ('出力 ' + (i + 1)) }; });
    again();
  }).catch(function () {});
}
function outOpts() {
  var L = [['', '既定の出力']];
  if (HOST) { if (D.devs && D.devs.outputs) D.devs.outputs.forEach(function (d) { L.push([d.name, d.name + (d.default ? '（既定）' : '')]); }); }
  else (D.outs || []).forEach(function (d) { L.push([d.id, d.name]); });
  if (PREF.outDev && !L.some(function (x) { return x[0] === PREF.outDev; })) L.push([PREF.outDev, (HOST ? PREF.outDev : '前回選択したデバイス') + '（見つかりません）']);
  return L;
}
function testTone() {
  if (HOST) { HOST.sys.testTone().catch(function (e) { toast(String(e && e.message || e)); }); return; }
  audioInit(); var c = E.ctx; if (!c) { toast('音を出せません'); return; }
  if (c.state === 'suspended') c.resume();
  applySink();
  var o = c.createOscillator(), g = c.createGain(), t = c.currentTime + 0.02;
  o.frequency.value = 440; g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.25, t + 0.02); g.gain.setValueAtTime(0.25, t + 0.58); g.gain.linearRampToValueAtTime(0, t + 0.6);
  o.connect(g); g.connect(c.destination); o.start(t); o.stop(t + 0.62);
}

function audioTab() {
  loadOuts(); loadDevices();
  var desk = !!HOST, out = desk || webSinkOk();
  var lat = PREF.buf ? '<span class="mu">遅れ ' + (PREF.buf / 48).toFixed(1) + ' ms</span>' : '';
  var ins = (RC.devs || []).map(function (d) { return [d.id, d.name + (d.default && desk ? '（既定）' : '')]; });
  if (!ins.length) ins = [['', RC.devs ? 'マイクが見つかりません' : '探しています…']];
  return '<h3>オーディオ</h3><div class="pgrp">出力</div>' +
    prefRow('出力デバイス', row((out ? sel('pdOut', outOpts(), PREF.outDev, 260, '出力デバイス') : '<span class="mu">既定の出力</span>') + btn('テスト音', 'pdTone', '', 's'))) +
    (desk ? prefRow('バッファサイズ', row(sel('pdBuf', [[0, '自動'], [128, '128 サンプル'], [256, '256 サンプル'], [512, '512 サンプル'], [1024, '1024 サンプル'], [2048, '2048 サンプル']], PREF.buf, 160, 'バッファサイズ') + lat)) +
      prefRow('ドライバー', '<span class="mu pdval">' + h(D.devs && D.devs.host || '—') + '</span>') : '') +
    '<div class="pgrp">入力</div>' +
    prefRow('入力デバイス', row(sel('recDev', ins, RC.dev, 260, '入力デバイス') + btn('更新', 'pdInRe', '', 's'))) +
    prefRow('入力のゲイン', gainSlider(220)) +
    prefRow('録音のずれの補正', row('<input class="inp" type="number" min="0" max="500" step="1" data-in="pdOfs" value="' + (PREF.recOfs | 0) + '" aria-label="録音のずれの補正（ms）" style="width:90px"><span class="mu">ms</span>'));
}

/* ---------------- ビデオと GPU ---------------- */
function gpuName() {
  if (D.gpu != null) return D.gpu;
  D.gpu = '';
  try {
    var c = document.createElement('canvas'), g = c.getContext('webgl2') || c.getContext('webgl');
    if (g) { var x = g.getExtension('WEBGL_debug_renderer_info'); D.gpu = String(x ? g.getParameter(x.UNMASKED_RENDERER_WEBGL) : g.getParameter(g.RENDERER) || ''); var lc = g.getExtension('WEBGL_lose_context'); if (lc) lc.loseContext(); }
  } catch (e) {}
  /* ANGLE の表記「ANGLE (NVIDIA, NVIDIA GeForce RTX 4060 (0x…) Direct3D11 vs_5_0 ps_5_0, D3D11)」から名前だけ */
  var m = /^ANGLE \((.*)\)$/.exec(D.gpu);
  if (m) { var a = m[1].split(', '); D.gpu = (a[1] || a[0]).replace(/^ANGLE \w+ Renderer:\s*/, '').replace(/\s*\(0x[0-9a-f]+\)/ig, '').replace(/\s+(Direct3D|OpenGL|Metal|vs_).*$/i, '').trim(); }
  return D.gpu;
}
var ENC_NAME = { h264_nvenc: 'NVENC（NVIDIA）', h264_qsv: 'Quick Sync（Intel）', h264_amf: 'AMF（AMD）', h264_videotoolbox: 'VideoToolbox（Apple）', h264_mf: 'Media Foundation（Windows）', libopenh264: 'OpenH264（CPU）', libx264: 'x264（CPU）' };
function videoTab() {
  var desk = !!HOST;
  if (desk && !D.enc) { D.enc = 'busy'; HOST.sys.encoders().then(function (L) { D.enc = L || []; again(); }, function () { D.enc = []; again(); }); }
  var enc = [['', '自動']].concat((Array.isArray(D.enc) ? D.enc : []).map(function (e) { return [e, ENC_NAME[e] || e]; }));
  if (PREF.enc && !enc.some(function (x) { return x[0] === PREF.enc; })) enc.push([PREF.enc, (ENC_NAME[PREF.enc] || PREF.enc) + '（使えません）']);
  var nc = navigator.hardwareConcurrency || 4, th = [[0, '自動']];
  [1, 2, 4, 8, 16, 32].forEach(function (n) { if (n <= nc) th.push([n, n + '']); });
  return '<h3>ビデオと GPU</h3><div class="pgrp">GPU</div>' +
    prefRow('使っている GPU', '<span class="mu pdval" title="' + h(gpuName()) + '">' + h(gpuName() || '—') + '</span>') +
    prefRow('プレビューの描画', seg('pdGl', [[1, 'GPU'], [0, 'CPU']], PREF.gl ? 1 : 0)) +
    (desk ? '<div class="pgrp">プロキシ</div>' +
      prefRow('ハードウェアデコード', chk('pdHw', PREF.hwdec, '使う')) +
      prefRow('同時に使うスレッド', sel('pdThr', th, PREF.thr, 120, '同時に使うスレッド')) +
      '<div class="pgrp">書き出し</div>' +
      prefRow('エンコーダー', sel('pdEnc', enc, PREF.enc, 240, 'エンコーダー')) : '');
}

/* ---------------- プラグイン ---------------- */
function plugDirs() {
  if (!D.dirs) { D.dirs = []; HOST.sys.pluginDirs().then(function (L) { D.dirs = L || []; again(); }, function () {}); }
  return D.dirs.map(function (d) { return { path: d, std: 1 }; }).concat(PREF.plug.dirs.map(function (d) { return { path: d, std: 0 }; }));
}
export function scanPlugins(quiet) {
  if (!HOST || !HOST.sys || D.scanning) return;
  var go = function () {
    D.scanning = true; again();
    HOST.sys.pluginScan(plugDirs().map(function (d) { return d.path; })).then(function (L) {
      D.scanning = false;
      var before = (PREF.plug.list || []).map(function (p) { return p.path; }), n = (L || []).filter(function (p) { return before.indexOf(p.path) < 0; }).length;
      /* 中にいくつもプラグインがあるファイルは、1 つずつの行にする。開けなかったものは err */
      PREF.plug.list = [].concat.apply([], (L || []).map(function (p) {
        if (p.plugins && p.plugins.length) return p.plugins.map(function (q) { return { n: q.name, f: p.format, v: q.vendor || p.vendor, path: p.path, id: q.id, ver: q.version, fx: (q.features || []).indexOf('instrument') < 0 }; });
        return [{ n: p.name, f: p.format, v: p.vendor, path: p.path, err: p.error || undefined }];
      })); PREF.plug.at = Date.now(); savePref();
      if (!quiet) toast('プラグインを ' + PREF.plug.list.length + ' 個見つけました');
      else if (n && before.length) toast('新しいプラグインが ' + n + ' 個あります');
      again();
    }, function (e) { D.scanning = false; toast(String(e && e.message || e)); again(); });
  };
  if (D.dirs) go(); else HOST.sys.pluginDirs().then(function (L) { D.dirs = L || []; go(); }, go);
}
/** 使う・使わないを覚える鍵：ファイルの場所（中にいくつもあるものは、#プラグインの id を付ける） */
export function plugKey(p) { return p.path + (p.id ? '#' + p.id : ''); }
function plugTab() {
  var pl = PREF.plug, dirs = plugDirs(), fm = function (f) { return f === 'VST3' ? pl.vst3 : pl.clap; };
  var list = (pl.list || []).filter(function (p) { return fm(p.f); });
  var at = pl.at ? new Date(pl.at) : null, two = function (n) { return String(n).padStart(2, '0'); };
  if (!D.blocked) { D.blocked = []; HOST.sys.plugStatus().then(function (r) { D.blocked = (r && r.blocked) || []; if (D.blocked.length) again(); }, function () {}); }
  var bl = D.blocked.length ? '<div class="pgrp">止めているプラグイン</div><div class="pdlist">' + D.blocked.map(function (p) { return '<div class="pdrow"><span class="pdpath" title="' + h(p) + '">' + h(p) + '</span>' + btn('解除', 'pdUnblock', p, 's') + '</div>'; }).join('') + '</div>' : '';
  return '<h3>プラグイン</h3>' + bl +
    prefRow('形式', row(chk('pdPlugF', pl.vst3, 'VST3', 'vst3') + chk('pdPlugF', pl.clap, 'CLAP', 'clap'))) +
    prefRow('起動したとき', chk('pdPlugScan', pl.scan, '新しいプラグインを探す')) +
    '<div class="pgrp">探すフォルダー</div><div class="pdlist">' +
    dirs.map(function (d, i) { return '<div class="pdrow"><span class="pdpath" title="' + h(d.path) + '">' + h(d.path) + '</span>' + (d.std ? '<span class="pdtag">標準</span>' : '<button class="ib" aria-label="フォルダーを削除" title="フォルダーを削除"' + A('pdDirDel', i - D.dirs.length) + '>' + ic('close', 14) + '</button>') + '</div>'; }).join('') + '</div>' +
    '<div class="row" style="gap:10px;margin:10px 0 4px">' + btn('＋ フォルダーを追加', 'pdDirAdd', '', 's') + btn('今すぐ探す', 'pdScan', '', 's') +
    '<span class="mu">' + (D.scanning ? '探しています…' : pl.list ? list.length + ' 個　前回 ' + two(at.getMonth() + 1) + '/' + two(at.getDate()) + ' ' + two(at.getHours()) + ':' + two(at.getMinutes()) : '') + '</span></div>' +
    (list.length ? '<div class="pgrp">見つかったプラグイン</div><div class="pdtab"><div class="pdtr pdth"><span>使う</span><span>名前</span><span>形式</span><span>作った人</span></div>' +
      list.map(function (p) { return '<div class="pdtr"><span><input type="checkbox" data-in="pdPlugOn" data-path="' + h(plugKey(p)) + '" aria-label="' + h(p.n) + 'を使う"' + (pl.off.indexOf(plugKey(p)) < 0 ? ' checked' : '') + '></span><span title="' + h(p.path + (p.id ? '\n' + p.id : '')) + '">' + h(p.n) + (p.ver ? ' <span class="mu">' + h(p.ver) + '</span>' : '') + '</span><span class="mu">' + p.f + '</span>' + (p.err ? '<span class="t-wn" title="' + h(p.err) + '">開けません</span>' : '<span class="mu">' + h(p.v || '—') + '</span>') + '</div>'; }).join('') + '</div>' : '');
}

/* ---------------- キャッシュ ---------------- */
function cacheTab() {
  if (!D.cache) { D.cache = 'busy'; HOST.sys.cacheInfo().then(function (L) { D.cache = L || []; again(); }, function () { D.cache = []; again(); }); }
  var L = Array.isArray(D.cache) ? D.cache : [], pcm = L.filter(function (x) { return x.k === 'pcm'; })[0];
  return '<h3>キャッシュ</h3>' +
    prefRow('音声のキャッシュ', row('<span class="mu">' + (pcm ? size(pcm.bytes) : D.cache === 'busy' ? '調べています…' : '—') + '</span>' + btn('削除', 'pdCacheDel', 'pcm', 's'))) +
    (pcm ? prefRow('場所', '<span class="pdpath pdval" title="' + h(pcm.path) + '">' + h(pcm.path) + '</span>') : '');
}

/* ---------------- クラウド（docs/cloud-storage-plan.md の段階 1） ---------------- */
var CLOUD_ICON = { onedrive: 'OneDrive', gdrive: 'Google ドライブ', icloud: 'iCloud Drive', dropbox: 'Dropbox' };
function cloudTab() {
  if (!D.clouds) { D.clouds = 'busy'; HOST.sys.cloudFolders().then(function (L) { D.clouds = L || []; again(); }, function () { D.clouds = []; again(); }); }
  var L = Array.isArray(D.clouds) ? D.clouds : [], cur = PREF.cloud || '';
  var opts = [['', '使わない']].concat(L.map(function (f) { return [f.path, f.name]; }));
  if (cur && !L.some(function (f) { return f.path === cur; })) opts.push([cur, cur.split(/[\\/]/).filter(Boolean).pop() || cur]);
  var sep = cur.indexOf('\\') >= 0 ? '\\' : '/', dest = cur ? cur.replace(/[\\/]+$/, '') + sep + 'Matsuko Editor' : '';
  return '<h3>クラウド</h3>' +
    prefRow('保存先', row(sel('pdCloud', opts, cur, 220, 'クラウドの保存先') + btn('フォルダーを選ぶ…', 'pdCloudPick', '', 's'))) +
    (cur ? prefRow('保存する場所', '<span class="pdpath pdval" title="' + h(dest) + '">' + h(dest) + '</span>') : '') +
    prefRow('見つかったフォルダー', D.clouds === 'busy' ? '<span class="mu">調べています…</span>' :
      L.length ? '<span class="pdclouds">' + L.map(function (f) { return '<span class="pdcloud" title="' + h(f.path) + '"><b>' + h(CLOUD_ICON[f.service] || f.service) + '</b>' + h(f.path) + '</span>'; }).join('') + '</span>' :
      '<span class="mu">なし</span>');
}

/** 環境設定のページ（prefs.ts の renderPrefs から） */
export function devTab(t) {
  if (t === 'audio') return audioTab();
  if (t === 'video') return videoTab();
  if (t === 'plugins' && HOST) return plugTab();
  if (t === 'cache' && HOST) return cacheTab();
  if (t === 'cloud' && HOST) return cloudTab();
  return null;
}
/** 左の分類（一般・タイムラインの後ろ） */
export function devNav() { return [['audio', 'オーディオ'], ['video', 'ビデオと GPU']].concat(HOST ? [['plugins', 'プラグイン'], ['cache', 'キャッシュ'], ['cloud', 'クラウド']] : []); }
/** 一般のページの「言語」 */
export function langRow() { return prefRow('言語', '<span data-noi18n>' + sel('pdLang', LANGS.map(function (x) { var c = x[2] ? coverage(x[2]) : null; return [x[0], x[1] + (c && c.done < c.total ? '（' + Math.floor(c.done / Math.max(1, c.total) * 100) + '%）' : '')]; }), PREF.lang, 160, '言語') + '</span>'); }

/** 入力のゲインのつまみ：動かしている間も効かせ、ほかの場所のつまみ・値の文字もそろえる */
function onGain(e) {
  var t = e.target; if (!t || !t.dataset || t.dataset.in !== 'recGain') return;
  setRecGain(+t.value);
  [].forEach.call(document.querySelectorAll('[data-in="recGain"]'), function (x) { if (x !== t) x.value = REC_PREF.gain; x.style.setProperty('--p', (REC_PREF.gain + 20) / 40 * 100 + '%'); });
  [].forEach.call(document.querySelectorAll('[data-recgain]'), function (x) { x.textContent = gainLabel(REC_PREF.gain); });
}
function onChange(e) {
  var t = e.target, k = t && t.dataset && t.dataset.in; if (!k) return;
  if (k === 'recDev') { PREF.inDev = t.value; REC_PREF.dev = t.value; savePref(); return; }
  if (k === 'recGain') { onGain(e); PREF.recGain = REC_PREF.gain; savePref(); return; }
  if (k.slice(0, 2) !== 'pd') return;
  var v = t.value;
  if (k === 'pdOut') { PREF.outDev = v; savePref(); if (HOST) pushHost(); else applySink(); }
  else if (k === 'pdBuf') { PREF.buf = +v || 0; savePref(); pushHost(); again(); }
  else if (k === 'pdOfs') { PREF.recOfs = Math.max(0, Math.min(500, Math.round(+v || 0))); t.value = PREF.recOfs; REC_PREF.ofs = PREF.recOfs / 1000; savePref(); }
  else if (k === 'pdHw') { PREF.hwdec = t.checked; savePref(); pushHost(); }
  else if (k === 'pdThr') { PREF.thr = +v || 0; savePref(); pushHost(); }
  else if (k === 'pdEnc') { PREF.enc = v; savePref(); pushHost(); }
  else if (k === 'pdCloud') { PREF.cloud = v; savePref(); pushHost(); again(); }
  else if (k === 'pdLang') { PREF.lang = v; savePref(); location.reload(); }
  else if (k === 'pdPlugF') { PREF.plug[t.dataset.v] = t.checked; savePref(); again(); }
  else if (k === 'pdPlugScan') { PREF.plug.scan = t.checked; savePref(); }
  else if (k === 'pdPlugOn') { var p = t.dataset.path, off = PREF.plug.off, i = off.indexOf(p); if (t.checked && i >= 0) off.splice(i, 1); else if (!t.checked && i < 0) off.push(p); savePref(); }
}

/* 読み込んだときの準備（main.ts が、ACT ができた後に呼ぶ） */
export function init() {
  applyAll();
  REC_PREF.onDevs = again;
  document.addEventListener('change', onChange);
  document.addEventListener('input', onGain);
  /* ゲインのつまみをダブルクリックで 0 dB に */
  document.addEventListener('dblclick', function (e) { var t = e.target; if (!t || !t.dataset || t.dataset.in !== 'recGain') return; t.value = 0; onGain({ target: t }); PREF.recGain = 0; savePref(); });
  Object.assign(ACT, {
    pdTone: testTone,
    pdInRe: function () { RC.devs = null; D.devs = null; D.outs = null; loadDevices(); again(); },
    pdGl: function (v) { PREF.gl = v === '1'; setGpuOff(!PREF.gl); savePref(); draw(); renderPrefs(); },
    pdScan: function () { scanPlugins(false); },
    pdDirAdd: function () {
      HOST.sys.pickFolder('プラグインを探すフォルダー').then(function (p) {
        if (!p) return; if (PREF.plug.dirs.indexOf(p) >= 0 || (D.dirs || []).indexOf(p) >= 0) { toast('このフォルダーは追加してあります'); return; }
        PREF.plug.dirs.push(p); savePref(); again();
      });
    },
    pdCloudPick: function () {
      HOST.sys.pickFolder('クラウドの保存先').then(function (p) { if (!p) return; PREF.cloud = p; savePref(); pushHost(); again(); toast('保存先を「' + p + '」にしました'); });
    },
    pdDirDel: function (v) { PREF.plug.dirs.splice(+v, 1); savePref(); again(); },
    pdUnblock: function (p) { HOST.sys.plugUnblock(p).then(function () { D.blocked = null; again(); }); },
    pdCacheDel: function (v) {
      HOST.sys.cacheClear(v).then(function (n) { toast(size(n) + ' を削除しました'); D.cache = null; again(); }, function (e) { toast(String(e && e.message || e)); });
    }
  });
  if (HOST && HOST.sys && PREF.plug.scan) setTimeout(function () { scanPlugins(true); }, 4000);
}
