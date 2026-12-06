// @ts-nocheck
/* ================================================================
   文字起こし（段階 5・デスクトップ版）：クリップの右クリック「文字起こし…」
   - src-tauri の asr.rs が、クリップの範囲の音を whisper.cpp で文字にし、テロップに向く長さの行（素材の秒）にして返す
   - 出力：テロップ（字幕。新しいトラックに 1 行ずつ）・台本（台本ページの「文字起こし」のシーン。テロップと紐づける）
   - 台本アプリの台本を取り込んでいるときは、台本には出さない（控えの差分が崩れるため）
   ================================================================ */
import { mediaAtT, timeOfMedia } from '../core/speed';
import { C, M, P, T, cEnd, uid } from './project';
import { E, redrawProg, setProg } from './engine';
import { relabel } from './richText';
import { saveP } from './store';
import { S } from './state';
import { HOST } from './desktop';
import { changed, mark } from './store';
import { toast } from './menus';
import { draw } from './render';
import { A, TCF, btn, h, tc } from './util';
import { aiHas, aiRecord } from './aiParts';
import { freeTrack, primary } from './editOps';
import { asrScript, links } from './scriptLink';
import { rowText } from '../core/link';
import { presetById } from './titleStyles';

export var ASR = { job: null, cid: null };
export var ASR_MODELS = [['w_tiny', 'tiny'], ['w_base', 'base'], ['w_small', 'small'], ['w_medium', 'medium'], ['w_turbo', 'large-v3-turbo']];
var LANGS = [['auto', '自動'], ['ja', '日本語'], ['en', '英語']];
/** テロップのスタイル：テキスト＋（画面の下のほうに置く）・字幕（帯つき） */
var STYLES = [['plus', 'テキスト＋'], ['sub', '字幕']];
/** 時刻の文字（時:分:秒:フレーム、分:秒、秒）を秒にする。読めなければ null */
export function parseTc(s) {
  var t = String(s || '').trim(); if (!t) return null;
  var p = t.split(':'); if (p.some(function (x) { return x === '' || isNaN(+x); })) return null;
  p = p.map(Number);
  if (p.length === 4) return p[0] * 3600 + p[1] * 60 + p[2] + p[3] / TCF;
  if (p.length === 3) return p[0] * 3600 + p[1] * 60 + p[2];
  if (p.length === 2) return p[0] * 60 + p[1];
  return p[0];
}

export function asrReady() { return !!(HOST && HOST.asr); }
/** 文字にできるクリップ（音のある素材） */
export function asrable(c) { var m = c && c.type === 'media' && M(c.m); return !!(m && m.path && (m.k === '映像' || m.k === '音声' || m.k === 'テイク')); }
function models() { return ASR_MODELS.filter(function (x) { return aiHas(x[0]); }); }
function model() { var L = models(); if (L.some(function (x) { return x[0] === S.asrModel; })) return S.asrModel;
  return L.some(function (x) { return x[0] === 'w_base'; }) ? 'w_base' : L.length ? L[0][0] : null; }
/** 台本アプリから取り込んだ台本があるか（あれば、台本には出さない） */
function foreignScript() { return !!P.script && !asrScript(); }

/** 文字起こしのボタンで使うクリップ：選んだクリップ、なければタイムラインの最初の文字にできるクリップ */
export function asrTarget() {
  if (!asrReady()) return null;
  var c = primary(); if (asrable(c)) return c;
  return P.clips.slice().sort(function (a, b) { return a.start - b.start; }).find(asrable) || null;
}
export function openAsr(cid) {
  var c = C(cid); if (!asrReady() || !asrable(c)) return;
  ASR.cid = cid;
  /* 範囲：最初はクリップ全体。「指定」の初めの値は、タイムラインのイン・アウト（クリップの中にあれば） */
  var a = c.start, b = cEnd(c);
  if (P.pin != null && P.pin > a && P.pin < b) a = P.pin;
  if (P.pout != null && P.pout > a && P.pout < b) b = P.pout;
  ASR.rng = 'all'; ASR.a = a; ASR.b = b;
  render();
}
/** 文字にする範囲（タイムラインの秒） */
function range(c) { return ASR.rng === 'set' ? [Math.max(c.start, ASR.a), Math.min(cEnd(c), ASR.b)] : [c.start, cEnd(c)]; }
export function asrRange(k, v) {
  var c = C(ASR.cid); if (!c) return;
  if (k === 'mode') ASR.rng = v;
  else {
    var t = v === 'head' ? S.t.edit : parseTc(v);
    if (t != null) { t = Math.max(c.start, Math.min(cEnd(c), t)); if (k === 'a') ASR.a = t; else ASR.b = t; }
    if (ASR.b - ASR.a < 0.2) { if (k === 'a') ASR.b = Math.min(cEnd(c), ASR.a + 0.2); else ASR.a = Math.max(c.start, ASR.b - 0.2); }
  }
  render();
}
export function closeAsr() { if (ASR.job) return; ASR.cid = null; var d = document.getElementById('dlg'); d.hidden = true; d.innerHTML = ''; }

function render() {
  var c = C(ASR.cid), d = document.getElementById('dlg'); if (!c) { closeAsr(); return; }
  var m = M(c.m), run = !!ASR.job, L = models(), cur = model(), fs = foreignScript();
  var title = S.asrTitle !== false, scr = !fs && !!S.asrScript;
  var row = function (k, v) { return '<div class="fg"><span>' + k + '</span>' + v + '</div>'; };
  var dis = run ? ' disabled' : '', set = ASR.rng === 'set', rg = range(c), sty = S.asrStyle === 'sub' ? 'sub' : 'plus';
  var tin = function (k, v, lab) { return '<span class="row" style="gap:6px"><input class="inp" data-in="asrRng" data-k="' + k + '" value="' + tc(v) + '" aria-label="' + lab + '" style="width:120px;font-variant-numeric:tabular-nums"' + dis + '>' + btn('再生ヘッド', 'asrHead', k, 's') + '</span>'; };
  var body = row('クリップ', '<span>' + h(m ? m.n : '') + '　' + tc(c.start) + '〜' + tc(cEnd(c)) + '</span>') +
    row('範囲', '<span class="seg">' + [['all', 'クリップ全体'], ['set', '指定']].map(function (x) { return '<button class="b s' + ((set ? 'set' : 'all') === x[0] ? ' on' : '') + '"' + A('asrMode', x[0]) + dis + '>' + x[1] + '</button>'; }).join('') + '</span>') +
    (set ? row('開始', tin('a', rg[0], '開始')) + row('終了', tin('b', rg[1], '終了')) : '') +
    row('モデル', L.length ? '<select class="inp" data-in="asrModel" aria-label="文字起こしのモデル"' + (run ? ' disabled' : '') + '>' + L.map(function (x) { return '<option value="' + x[0] + '"' + (x[0] === cur ? ' selected' : '') + '>' + x[1] + '</option>'; }).join('') + '</select>' : '<span class="row" style="gap:8px"><span class="mu">未インストール</span>' + btn('環境設定', 'asrPrefs', '', 's') + '</span>') +
    row('言語', '<select class="inp" data-in="asrLang" aria-label="言語"' + (run ? ' disabled' : '') + '>' + LANGS.map(function (x) { return '<option value="' + x[0] + '"' + ((S.asrLang || 'auto') === x[0] ? ' selected' : '') + '>' + x[1] + '</option>'; }).join('') + '</select>') +
    row('GPUを使用', '<label class="row"><input type="checkbox" data-in="asrGpu" aria-label="GPUを使用"' + (S.asrGpu !== false ? ' checked' : '') + dis + '></label>') +
    row('出力', '<span class="row" style="gap:14px;flex-wrap:wrap"><label class="row" style="gap:6px"><input type="checkbox" data-in="asrTitle"' + (title ? ' checked' : '') + dis + '>テロップ</label>' +
      '<label class="row" style="gap:6px"><input type="checkbox" data-in="asrScript"' + (scr ? ' checked' : '') + (run || fs ? ' disabled' : '') + '>台本</label>' + (fs ? '<span class="mu">台本アプリの台本があります</span>' : '') + '</span>') +
    (title ? row('スタイル', '<select class="inp" data-in="asrStyle" aria-label="テロップのスタイル"' + dis + '>' + STYLES.map(function (x) { return '<option value="' + x[0] + '"' + (sty === x[0] ? ' selected' : '') + '>' + x[1] + '</option>'; }).join('') + '</select>') : '') +
    (run ? '<div class="row" style="gap:12px;align-items:center;margin:10px 0 0"><div class="prog" style="flex:1;height:6px"><i data-asrbar style="width:' + Math.round(ASR.job.p * 100) + '%;height:6px"></i></div><span data-asrp class="t2" style="width:44px;text-align:right">' + Math.round(ASR.job.p * 100) + '%</span></div>' : '');
  d.innerHTML = '<div class="dlg" role="dialog" aria-modal="true" aria-labelledby="asrT" style="min-width:420px"><h2 id="asrT">文字起こし</h2>' + body +
    '<div class="row" style="justify-content:flex-end;gap:8px;margin-top:14px">' + (run ? btn('中止', 'asrStop') : '<button class="b sec"' + A('asrClose') + '>キャンセル</button><button class="b pri"' + A('asrGo') + (cur && (title || scr) ? '' : ' disabled') + '>文字起こしする</button>') + '</div></div>';
  d.hidden = false;
}

export function asrSet(k, v) {
  if (k === 'asrModel') S.asrModel = v; else if (k === 'asrLang') S.asrLang = v; else if (k === 'asrTitle') S.asrTitle = !!v; else if (k === 'asrScript') S.asrScript = !!v; else if (k === 'asrGpu') S.asrGpu = !!v; else if (k === 'asrStyle') S.asrStyle = v;
  render();
}

export function asrStart() {
  var c = C(ASR.cid), m = c && M(c.m), md = model(); if (!c || !m || !md || ASR.job) return;
  var id = uid('asr');
  var rg = range(c); if (rg[1] - rg[0] < 0.2) return toast('範囲が短すぎます');
  ASR.job = { id: id, cid: c.id, p: 0, title: S.asrTitle !== false, script: !foreignScript() && !!S.asrScript, style: S.asrStyle === 'sub' ? 'sub' : 'plus' };
  render();
  HOST.asr.start({ id: id, path: m.path, from: Math.max(0, mediaAtT(c, rg[0])), to: mediaAtT(c, rg[1]), model: md, lang: S.asrLang || 'auto', gpu: S.asrGpu !== false })
    .catch(function (e) { ASR.job = null; toast(String(e)); render(); });
}
export function asrCancel() { if (ASR.job && HOST) HOST.asr.cancel(ASR.job.id); }

function onJob(e) {
  var j = ASR.job; if (!j || e.id !== j.id) return;
  if (e.state === 'progress') {
    if (e.data && e.data.resume) toast('途中から再開します');
    j.p = e.p; var b = document.querySelector('[data-asrbar]'), t = document.querySelector('[data-asrp]');
    if (b) b.style.width = Math.round(e.p * 100) + '%'; if (t) t.textContent = Math.round(e.p * 100) + '%'; return;
  }
  ASR.job = null;
  if (e.state === 'error') { toast(String(e.data && e.data.message || '文字起こしできませんでした')); render(); return; }
  var c = C(j.cid); if (!c) { closeAsr(); return; }
  var n = place(c, (e.data && e.data.lines) || [], j.title, j.script, j.style, e.data && e.data.ai);
  closeAsr();
  toast((e.data && e.data.cached ? '前回の結果を使用しました：' : '') + (n ? n + ' 行を文字起こししました' : '文字起こしできる音声がありませんでした'));
}

/** 行（素材の秒）を、タイムラインの時刻のテロップ・台本にする */
export function place(c, lines, title, script, style, ai) {
  var L = [];
  lines.forEach(function (q) {
    var a = timeOfMedia(c, q[0]), b = timeOfMedia(c, q[1]), txt = String(q[2] || '').trim();
    a = Math.max(a, c.start); b = Math.min(b, cEnd(c));
    if (txt && b - a > 0.05) L.push({ a: a, b: b, text: txt });
  });
  /* 次の行と重ならないように */
  L.forEach(function (x, i) { var nx = L[i + 1]; if (nx && x.b > nx.a) x.b = Math.max(x.a + 0.1, nx.a); });
  if (!L.length) return 0;
  mark();
  var ids = [];
  if (title) {
    var tr = freeTrack(c.tr, [[L[0].a, L[L.length - 1].b]]); tr.asr = 1; if (ai) tr.ai = ai;
    var pr = style === 'sub' ? null : presetById('plus');
    L.forEach(function (x) {
      var t = { id: uid('c'), tr: tr.id, type: 'title', start: +x.a.toFixed(3), in: 0, out: +Math.max(0.2, x.b - x.a).toFixed(3), st: 'sub', label: x.text };
      /* テキスト＋：ふちも影もない白い文字を、画面の下のほうに */
      if (pr) Object.assign(t, { st: 'center', sz: '中', look: JSON.parse(JSON.stringify(pr.look)), lookId: pr.id, y: 35 });
      P.clips.push(t); ids.push(t.id);
    });
  }
  if (script) toScript(c, L, ids);
  changed();
  return L.length;
}

/** 台本ページに「文字起こし」のシーンを足す（文字起こしの台本がなければ作る）。テロップを作ったときは、行と紐づける */
function toScript(c, L, ids) {
  var m = M(c.m), now = new Date().toISOString();
  var s = P.script || (P.script = { projectId: 'asr-' + uid('p'), title: '文字起こし', exportSeq: 0, importedAt: now, scenes: [], rows: [] });
  s.exportSeq = (s.exportSeq || 0) + 1; s.importedAt = now;
  var so = s.scenes.reduce(function (a, x) { return Math.max(a, x.order || 0); }, 0) + 1, ro = s.rows.reduce(function (a, x) { return Math.max(a, x.order || 0); }, 0);
  var sc = { id: uid('sc'), order: so, title: (m ? m.n : 'クリップ') + '（' + tc(c.start) + '）' };
  s.scenes.push(sc);
  L.forEach(function (x, i) {
    var r = { id: uid('r'), sceneId: sc.id, order: ro + i + 1, rev: 1, time: tc(x.a), video: '', body: x.text };
    s.rows.push(r);
    if (ids[i]) links().push({ id: uid('lk'), clipId: ids[i], rowId: r.id, rev: 1, seen: rowText(r) });
  });
}

/* ---------- 右パネルの一覧（編集ページ：インスペクタと切り替え） ----------
   文字起こしで作ったトラック（tr.asr）のテロップを、時刻の順に並べる。
   行を押す：そのテロップを選び、再生ヘッドを頭へ。文字はその場で直せる。再生中は今の行へ一覧を動かす */
export function asrTracks() { return P.tracks.filter(function (t) { return t.asr && P.clips.some(function (c) { return c.tr === t.id && c.type === 'title'; }); }); }
function curTrack() { var L = asrTracks(); return L.filter(function (t) { return t.id === S.asrTr; })[0] || L[0] || null; }
function titlesOf(tr) { return P.clips.filter(function (c) { return c.tr === tr.id && c.type === 'title'; }).sort(function (a, b) { return a.start - b.start; }); }
function hit(c, q) { return !q || String(c.label || '').toLowerCase().indexOf(q.toLowerCase()) >= 0; }
/** パネルの中身（見出しの下） */
export function asrPanel() {
  var tr = curTrack(); if (!tr) { var tc = asrTarget();
    return '<div style="display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;padding:72px 16px;text-align:center"><div class="mu">文字起こしがありません</div>' +
      '<button class="b s' + (tc ? ' pri' : '') + '"' + (tc ? A('asrOpen', tc.id) : ' disabled') + '>文字起こし…</button></div>'; }
  var L = titlesOf(tr), q = S.asrQ || '', t = S.t.edit;
  requestAnimationFrame(fitAll);
  return '<div style="display:flex;flex-direction:column;gap:8px;padding:10px 12px;border-bottom:1px solid var(--dv);flex:none">' +
    '<div class="fg"><span>トラック</span><select class="inp" data-in="asrTr" aria-label="文字起こしのトラック">' + asrTracks().map(function (x) { return '<option value="' + x.id + '"' + (x.id === tr.id ? ' selected' : '') + '>' + h(x.id) + '（字幕 ' + titlesOf(x).length + ' 行）</option>'; }).join('') + '</select></div>' +
    aiRecord(tr.ai) +
    '<input class="inp" data-in="asrQ" placeholder="文字を検索" aria-label="文字を検索" value="' + h(q) + '"></div>' +
    '<div class="scroll asrl" data-asrlist>' + L.map(function (c) {
      var on = S.sel.indexOf(c.id) >= 0, now = t >= c.start - 1e-6 && t < cEnd(c);
      return '<div class="asrr' + (on ? ' on' : '') + (now ? ' now' : '') + '" data-asrrow="' + c.id + '" data-a="' + c.start + '" data-b="' + cEnd(c) + '"' + (hit(c, q) ? '' : ' hidden') + '>' +
        '<span class="mu">' + tc(c.start) + '</span><span class="mu" style="text-align:right">' + (cEnd(c) - c.start).toFixed(1) + ' 秒</span>' +
        '<textarea class="asrt" data-in="asrText" data-cid="' + c.id + '" rows="1" aria-label="テロップの文字">' + h(String(c.label || '')) + '</textarea></div>';
    }).join('') + '</div>';
}
/** 行を押した：選んで、再生ヘッドをその頭へ */
export function asrPick(cid, keep) {
  var c = C(cid); if (!c) return;
  setProg(c.start); S.sel = [cid];
  if (!keep) { draw(); return; }
  [].forEach.call(document.querySelectorAll('[data-asrrow]'), function (r) { r.classList.toggle('on', r.dataset.asrrow === cid); });
  follow(S.t.edit);
}
function fitAll() { [].forEach.call(document.querySelectorAll('[data-in="asrText"]'), function (t) { t.style.height = 'auto'; t.style.height = t.scrollHeight + 'px'; }); }
export function asrSearch(v) {
  S.asrQ = v;
  [].forEach.call(document.querySelectorAll('[data-asrrow]'), function (r) { var c = C(r.dataset.asrrow); r.hidden = !(c && hit(c, v)); });
}
export function asrEdit(cid, v) { var c = C(cid); if (!c) return; relabel(c, v); saveP(); redrawProg(); }
export function asrPickTrack(id) { S.asrTr = id; draw(); }
/* 今の行の印と、再生中は一覧を動かす */
function follow(t) {
  var box = document.querySelector('[data-asrlist]'); if (!box) return;
  var cur = null;
  [].forEach.call(box.querySelectorAll('[data-asrrow]'), function (r) { var on = t >= +r.dataset.a - 1e-6 && t < +r.dataset.b; r.classList.toggle('now', on); if (on) cur = r; });
  if (cur && E.playing && !box.contains(document.activeElement)) {
    var a = cur.offsetTop - box.offsetTop, b = a + cur.offsetHeight;
    if (a < box.scrollTop || b > box.scrollTop + box.clientHeight) box.scrollTop = Math.max(0, a - box.clientHeight / 3);
  }
}

export function init() {
  if (asrReady()) HOST.asr.onJob(onJob);
  E.onHead = follow;
  document.addEventListener('click', function (e) { var r = e.target.closest && e.target.closest('[data-asrrow]'); if (r && !e.target.closest('textarea')) asrPick(r.dataset.asrrow); });
}
