// @ts-nocheck
/* オーディオページの音声タイムライン（docs/audio-timeline-plan.md の段階 B）：選択範囲の操作・範囲の再生・キー。
   計算は core/rangeEdit.ts。描画は audioTl.ts、マウスは audioTlInput.ts */
import { M, P, T, progDur } from './project';
import { S } from './state';
import { HIST, changed, mark } from './store';
import { draw } from './render';
import { E, progPlay, progStop, setProg, sync } from './engine';
import { ACT } from './actions';
import { toast } from './menus';
import { ctx } from './editOps';
import { waveCols } from './util';
import { clipLin } from './clipEdit';
import { aTracks, atl, paintSel, timeText } from './audioTl';
import { mediaAt } from '../core/speed';
import { cEnd, pasteClips } from '../core/timeline';
import { carveRange, clipsIn, copyRange, fadeRange, gainRange, normDb, reverseRange, rippleDelete, silenceRange, splitRange, trimToRange } from '../core/rangeEdit';
import { parseTime } from '../core/timefmt';
import { frameSec } from './projectSettings';

/** 選択範囲（なければ null） */
export function sel() { var s = atl().sel; return s && s.b - s.a > 1e-4 ? s : null; }
/** 映像の帯も選んでいれば、映像トラックも足した一覧 */
function withV(s) { return s.v ? s.tr.concat(P.tracks.filter(function (t) { return t.kind === 'v'; }).map(function (t) { return t.id; })) : s.tr.slice(); }
/** 全体を選ぶ */
export function selectAll() { var d = progDur(); if (!(d > 0)) return; atl().sel = { a: 0, b: d, tr: aTracks().map(function (t) { return t.id; }), v: true }; draw(); }
export function clearSel() { var a = atl(); if (!a.sel) return false; a.sel = null; a.gainPop = false; draw(); return true; }

function done(keepSel) { if (!keepSel) { atl().sel = null; atl().gainPop = false; } changed(); sync(S.t.edit, E.playing); }
function need() { var s = sel(); if (!s) toast('範囲を選んでください'); return s; }

/* ノーマライズ：範囲のいちばん大きいところ（今の音量・フェード・エンベロープを入れた値） */
function peakIn(s) {
  var pk = 0, any = false, miss = false;
  clipsIn(P, s.tr, s.a, s.b).forEach(function (c) {
    var m = M(c.m); if (c.type !== 'media' || !m || m.k === '画像') return;
    var ta = Math.max(s.a, c.start), tb = Math.min(s.b, cEnd(c)), sa = ta - c.start, sb = tb - c.start, n = Math.max(8, Math.min(4000, Math.round((tb - ta) * 200)));
    var a0 = c.rev ? mediaAt(c, c.out - sb) : mediaAt(c, c.in + sa), b0 = c.rev ? mediaAt(c, c.out - sa) : mediaAt(c, c.in + sb);
    var cols = waveCols(m, a0, b0, n, 1); if (!cols) { miss = true; return; }
    any = true;
    for (var x = 0; x < n; x++) {
      var u = c.rev ? 1 - (x + 0.5) / n : (x + 0.5) / n, k = clipLin(c, sa + u * (sb - sa));
      for (var q = 0; q < cols.ch; q++) { var j = x * cols.ch + q; pk = Math.max(pk, cols.max[j] * k, -cols.min[j] * k); }
    }
  });
  return miss && !any ? null : pk;
}

/* 範囲の再生：b で止める（ループならはじめに戻る）。engine.ts の heads から毎フレーム呼ばれる */
export function onPlayHead(t) {
  var a = atl(), s = sel();
  if (a.playEnd == null || a.ending) return;
  if (t < a.playEnd - 1e-3) return;
  a.ending = true;
  setTimeout(function () {
    var end = a.playEnd;
    a.ending = false;
    if (a.loop && s) { progStop(); setProg(s.a); progPlay(); }
    else { progStop(); a.playEnd = null; if (end != null) setProg(end); }
  }, 0);
}
/** 再生を始めたとき：ループがオンで、選択範囲の中から始めたら、範囲の終わりで止める・戻る */
export function onPlayStart(t) { var a = atl(), s = sel(); if (a.playEnd == null && a.loop && s && t >= s.a - 1e-3 && t < s.b) a.playEnd = s.b; }
export function playSel() {
  var s = sel(); if (!s) { ACT.play(); return; }
  var a = atl(); if (E.playing) progStop();
  setProg(s.a); a.playEnd = s.b; progPlay();
}

export function opsActs() {
  return {
    atlLoop: function () { var a = atl(); a.loop = !a.loop; if (!a.loop && E.playing && a.playEnd != null) a.playEnd = null; draw(); },
    atlPlaySel: playSel,
    atlSelAll: selectAll,
    atlRdel: function () {
      var s = need(); if (!s) return; mark();
      var r = rippleDelete(ctx(), s.a, s.b);
      if (r === 'locked') { HISTpop(); return toast('ロックしたトラックがあるため、詰められません'); }
      S.t.edit = s.a; done(false);
    },
    atlDel: function () { var s = need(); if (!s) return; mark(); carveRange(ctx(), withV(s), s.a, s.b); done(true); },
    atlSil: function () { var s = need(); if (!s) return; mark(); if (!silenceRange(P, s.tr, s.a, s.b)) { HISTpop(); return toast('範囲に音声クリップがありません'); } done(true); },
    atlSplit: function () { var s = need(); if (!s) return; mark(); if (!splitRange(ctx(), withV(s), s.a, s.b).length) { HISTpop(); return toast('分けられるクリップがありません'); } done(true); },
    atlKeep: function () { var s = need(); if (!s) return; mark(); trimToRange(ctx(), withV(s), s.a, s.b); done(true); },
    atlFin: function () { var s = need(); if (!s) return; mark(); if (!fadeRange(P, s.tr, s.a, s.b, 'in')) { HISTpop(); return toast('範囲に音声クリップがありません'); } done(true); },
    atlFout: function () { var s = need(); if (!s) return; mark(); if (!fadeRange(P, s.tr, s.a, s.b, 'out')) { HISTpop(); return toast('範囲に音声クリップがありません'); } done(true); },
    atlNorm: function () {
      var s = need(); if (!s) return; var pk = peakIn(s);
      if (pk == null) return toast('音を読み込んでいます');
      if (!(pk > 1e-5)) return toast('範囲に音がありません');
      var db = normDb(pk); if (Math.abs(db) < 0.05) return toast('すでにそろっています');
      mark(); gainRange(P, s.tr, s.a, s.b, db); done(true);
      toast('ノーマライズしました（' + (db > 0 ? '+' : '') + db.toFixed(1) + ' dB）');
    },
    atlGain: function () { if (!need()) return; var a = atl(); a.gainPop = !a.gainPop; draw(); var el = document.querySelector('[data-in="atlGainDb"]'); if (el) { el.focus(); el.select(); } },
    atlGainGo: function () {
      var s = need(); if (!s) return; var a = atl(), el = document.querySelector('[data-in="atlGainDb"]'), db = el ? parseFloat(el.value) : a.gainDb;
      if (!isFinite(db) || !db) { a.gainPop = false; draw(); return; }
      a.gainDb = Math.max(-60, Math.min(15, db)); a.gainPop = false;
      mark(); if (!gainRange(P, s.tr, s.a, s.b, a.gainDb)) { HISTpop(); draw(); return toast('範囲に音声クリップがありません'); } done(true);
    },
    atlRev: function () {
      var s = need(); if (!s) return; mark(); var r = reverseRange(ctx(), s.tr, s.a, s.b);
      if (!r.done) { HISTpop(); return toast(r.skipped ? '速度を変えたクリップは逆再生できません' : '範囲に音声クリップがありません'); }
      done(true); if (r.skipped) toast('速度を変えたクリップは逆再生しませんでした');
    },
    atlCopy: function () { var s = need(); if (!s) return; var cb = copyRange(P, withV(s), s.a, s.b); if (!cb.clips.length) return toast('範囲にクリップがありません'); S.clipboard = cb; toast('コピーしました'); },
    atlCut: function () { var s = need(); if (!s) return; var cb = copyRange(P, withV(s), s.a, s.b); if (!cb.clips.length) return toast('範囲にクリップがありません'); S.clipboard = cb; mark(); carveRange(ctx(), withV(s), s.a, s.b); done(false); toast('切り取りました'); },
    atlPaste: function () {
      if (!S.clipboard) return toast('貼り付けるものがありません');
      var s = sel(), t = s ? s.a : S.t.edit, dest = s ? s.tr[0] : S.mxSel && T(S.mxSel) ? S.mxSel : null;
      mark(); var made = pasteClips(ctx(), t, S.clipboard, dest);
      if (!made.length) { HISTpop(); return toast('貼り付けられるトラックがありません'); }
      S.sel = made.map(function (c) { return c.id; }); done(!!s);
    },
  };
}
function HISTpop() { HIST.pop(); }

/* 下の帯の数字（開始・終了・長さ）を書き換えたとき */
export function onSelField(k, v) {
  var s = sel(); if (!s) return;
  var t = parseTime(v, atl().fmt, 1 / (frameSec() || 1 / 30), 48000);
  if (t == null) { paintSel(); return toast('時間を読めませんでした'); }
  var d = progDur() + 600;
  if (k === 'atlSelA') s.a = Math.max(0, Math.min(t, s.b - 0.001));
  else if (k === 'atlSelB') s.b = Math.max(s.a + 0.001, Math.min(d, t));
  else s.b = Math.max(s.a + 0.001, Math.min(d, s.a + t));
  draw();
}

/* キー（オーディオページのタイムラインのときだけ。範囲を選んでいないときは、ほかの決まりに任せる） */
function onKey(e) {
  if (S.page !== 'audio' || S.audView === 'pv') return;
  var ae = document.activeElement; if (ae && (/^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName) || ae.isContentEditable)) return;
  var k = e.key, c = e.ctrlKey || e.metaKey, s = sel(), run = function (a) { e.preventDefault(); e.stopImmediatePropagation(); ACT[a](); };
  if (k === 'Escape' && (s || atl().gainPop)) { e.preventDefault(); e.stopImmediatePropagation(); clearSel(); return; }
  if (c && !e.shiftKey && (k === 'a' || k === 'A')) return run('atlSelAll');
  if (k === ' ' && e.shiftKey && !c) return run('atlPlaySel');
  if (c && !e.shiftKey && (k === 'v' || k === 'V') && S.clipboard) return run('atlPaste');
  if (!s) return;
  if ((k === 'Delete' || k === 'Backspace') && !c) return run(e.shiftKey ? 'atlRdel' : 'atlDel');
  if (!c || e.shiftKey || e.altKey) return;
  var m = { l: 'atlSil', i: 'atlSplit', t: 'atlKeep', x: 'atlCut', c: 'atlCopy' }[k.toLowerCase()];
  if (m) run(m);
}
export function initOps() { document.addEventListener('keydown', onKey, true); }
