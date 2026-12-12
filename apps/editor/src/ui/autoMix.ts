// @ts-nocheck
/* 自動調整（docs/audio-plan.md の段階 7）：オーディオページの右の「自動」。
   素材を解析して（core/analysis.ts。デスクトップ版は Rust の audio_analyze）、判断は core/autoAdjust.ts。
   結果はクリップの音量・フェーダー・エフェクト・オートメーションの点として入れる。どの操作も 1 回で元に戻せる */
import { M, P, T, cEnd, cLen, progDur } from './project';
import { S } from './state';
import { A, btn, h } from './util';
import { changed, mark } from './store';
import { draw } from './render';
import { HOST } from './desktop';
import { bufFor } from './audioBuf';
import { aiHas } from './aiParts';
import { clipLin, xfMap } from './clipEdit';
import { mediaAt } from '../core/speed';
import { AB_NB, Analyzer, blocksFrom } from '../core/analysis';
import { MIX_DEF, ROLES, detectSpeech, duckKfs, gatedLufs, guessRole, matchGains, mixFaders, newSeries, regions, voiceFx, voiceStats } from '../core/autoAdjust';
import { LUFS_TARGETS, dbGain, stripVal } from '../core/mix';
import { newFx } from '../core/fx';

/* 素材ごとの解析（{bl, sp}）。キーは素材の id とファイル */
var AN = {}, AU = { busy: false, msg: '', guess: {} };
function keyOf(m) { return m.id + '|' + (m.path || m.url || ''); }
function tick() { return new Promise(function (r) { setTimeout(r, 0); }); }
function wait(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
function say(t) { AU.msg = t; var e = document.querySelector('[data-aumsg]'); if (e) e.textContent = t; }

/** 鳴らす音声クリップ（音声トラック・音のある素材） */
function audioClips() {
  return P.clips.filter(function (c) { var t = T(c.tr), m = M(c.m); return c.type === 'media' && t && t.kind === 'a' && m && m.k !== '画像' && !m.noAudio; });
}
function analyzeMedia(m) {
  var k = keyOf(m); if (AN[k]) return Promise.resolve(AN[k]);
  var done = function (bl) { var a = { bl: bl, sp: detectSpeech(bl.ms, bl.b, bl.n) }; AN[k] = a; return a; };
  if (HOST) {
    if (!m.path || !HOST.audio.analyze) return Promise.resolve(null);
    var tries = 0, go = function () { return HOST.audio.analyze(m.path).then(function (b) { return done(blocksFrom(b)); }, function () { if (++tries > 60) return null; return wait(1000).then(go); }); };
    return go();
  }
  var n = 0, get = function () {
    var ab = bufFor(m); if (ab) return Promise.resolve(ab);
    if (!m.file || ++n > 200) return Promise.resolve(null);
    return wait(300).then(get);
  };
  return get().then(function (ab) {
    if (!ab) return null;
    var chs = []; for (var c = 0; c < Math.min(2, ab.numberOfChannels); c++) chs.push(ab.getChannelData(c));
    var an = new Analyzer(chs, ab.sampleRate);
    var loop = function () { if (an.step(300)) return done(an.out); return tick().then(loop); };
    return loop();
  });
}
/** 使っている素材をすべて解析する */
function gather() {
  var ms = [], seen = {};
  audioClips().forEach(function (c) { var m = M(c.m); if (!seen[m.id]) { seen[m.id] = 1; ms.push(m); } });
  var i = 0, out = {};
  var next = function () {
    if (i >= ms.length) return Promise.resolve(out);
    var m = ms[i++]; say('解析中 ' + i + '/' + ms.length);
    return analyzeMedia(m).then(function (a) { if (a) out[m.id] = a; return next(); });
  };
  return next();
}

/* クリップの音を、タイムラインの 0.1 秒ごとに並べる（音量・エンベロープ・フェード・逆再生・速度を含む）。fn(k, 素材のブロック, 倍) */
function eachBlock(c, an, fn, noVol) {
  var L = cLen(c), x = xfMap()[c.id] || { xh: 0, xt: 0 }, ma = mediaAt(c, c.in), mb = mediaAt(c, c.out), r = an.bl.r, n = an.bl.n, vg = noVol ? dbGain(c.vol || 0) : 1;
  for (var k = Math.ceil((c.start - x.xh) * 10); k <= Math.floor((cEnd(c) + x.xt) * 10); k++) {
    var s = k / 10 - c.start; if (k < 0 || s < -x.xh || s > L + x.xt) continue;
    var med = mediaAt(c, c.in + s); if (c.rev) med = ma + mb - med;
    var bi = Math.floor(med * r); if (bi < 0 || bi >= n) continue;
    var g = clipLin(c, s) / vg; if (g > 0) fn(k, bi, g);
  }
}
function trackSeries(tid, ans) {
  var se = newSeries(progDur() * 10 + 2);
  P.clips.forEach(function (c) {
    if (c.tr !== tid) return; var an = ans[c.m]; if (!an || T(c.tr).kind !== 'a') return;
    eachBlock(c, an, function (k, bi, g) {
      if (k >= se.n) return; var g2 = g * g;
      se.ms[k] += an.bl.ms[bi] * g2;
      for (var q = 0; q < AB_NB; q++) se.b[k * AB_NB + q] += Math.pow(10, an.bl.b[bi * AB_NB + q] / 10) * g2;
      if (an.sp[bi] && g > 0.01) se.sp[k] = 1;
    });
  });
  return se;
}
function aTracks() { return P.tracks.filter(function (t) { return t.kind === 'a'; }); }
function roleOf(t, se) {
  if (t.role) return t.role;
  var nar = P.clips.some(function (c) { return c.tr === t.id && M(c.m) && M(c.m).k === 'テイク'; });
  var g = se ? guessRole(se, nar) : nar ? 'v' : null;
  if (g) AU.guess[t.id] = g;
  return g || 'x';
}
function hasSp(se) { for (var i = 0; i < se.n; i++) if (se.sp[i]) return true; return false; }
function speechLufs(se, role) { return role === 'v' && hasSp(se) ? gatedLufs(se.ms, function (i) { return se.sp[i]; }) : gatedLufs(se.ms); }

/* ---------------- 操作 ---------------- */
var OPS = {
  /* 音量をそろえる：選んだクリップ（なければすべて）を、役割（声・BGM）ごとにラウドネスの中央値へ。効果音はそのまま */
  match: function (ans) {
    var sel = audioClips().filter(function (c) { return S.sel.indexOf(c.id) >= 0; }), L = sel.length > 1 ? sel : audioClips(), by = {}, n = 0, RL = {};
    L.forEach(function (c) {
      var t = T(c.tr), role = RL[t.id] || (RL[t.id] = roleOf(t, trackSeries(t.id, ans))); if (role !== 'v' && role !== 'm') return; var an = ans[c.m]; if (!an) return;
      var ms = [], sp = [];
      eachBlock(c, an, function (k, bi, g) { ms.push(an.bl.ms[bi] * g * g); sp.push(an.sp[bi]); }, true);
      var nsp = sp.filter(Boolean).length, v = nsp > ms.length * 0.3 ? gatedLufs(ms, function (i) { return sp[i]; }) : gatedLufs(ms);
      (by[role] = by[role] || []).push({ id: c.id, lufs: v });
    });
    Object.keys(by).forEach(function (rk) {
      var g = matchGains(by[rk]);
      /* 測った音量は、クリップの音量をかける前のもの。中央値との差が、そのままクリップの音量になる */
      Object.keys(g).forEach(function (id) {
        var c = P.clips.find(function (x) { return x.id === id; }), v = Math.round(Math.max(-60, Math.min(15, g[id])) * 10) / 10;
        if (Math.abs((c.vol || 0) - v) > 0.05) n++;
        if (v) c.vol = v; else delete c.vol;
      });
    });
    return n ? 'クリップ ' + n + ' 個の音量をそろえました' : '音量はそろっています';
  },
  /* 自動ミックス：役割ごとにフェーダーを合わせる（オートメーションの線も同じだけ動かす） */
  mix: function (ans) {
    var list = aTracks().map(function (t) { var se = trackSeries(t.id, ans), role = roleOf(t, se); return { id: t.id, role: role, lufs: speechLufs(se, role) }; });
    if (!list.some(function (x) { return x.role === 'v' && isFinite(x.lufs); })) return '声のトラックが見つかりません';
    var o = mixFaders(list, { voice: MIX_DEF.voice, music: S.auMusic || MIX_DEF.music, sfx: MIX_DEF.sfx }), n = 0;
    Object.keys(o).forEach(function (id) {
      var t = T(id), d = o[id] - (t.vol || 0); if (Math.abs(d) < 0.05) return; n++;
      if (o[id]) t.vol = o[id]; else delete t.vol;
      if (t.au && t.au.vol) t.au.vol.forEach(function (k) { k.v = Math.round(Math.max(-60, Math.min(12, k.v + d)) * 10) / 10; });
    });
    return n ? 'フェーダーを ' + n + ' 本合わせました' : 'フェーダーは合っています';
  },
  /* 声の自動補正：声のトラックに EQ・コンプレッサー・ディエッサー・雑音の処理を入れる（前に自動で入れたものは入れ替える） */
  voice: function (ans) {
    var n = 0, dn = !!HOST && aiHas('dfn');
    aTracks().forEach(function (t) {
      var se = trackSeries(t.id, ans); if (roleOf(t, se) !== 'v') return;
      var st = voiceStats(se); if (!st) return;
      var mine = (t.fx || []).filter(function (f) { return !f.auto; }), userDn = mine.some(function (f) { return f.k === 'dn'; }), add = [];
      t.fx = mine;
      voiceFx(st, dn && !userDn).forEach(function (x) { var f = newFx(x.k, t.fx.concat(add)); Object.assign(f, x.p); f.auto = 1; add.push(f); });
      var d = add.filter(function (f) { return f.k === 'dn'; }), rest = add.filter(function (f) { return f.k !== 'dn'; }), top = mine.filter(function (f) { return f.k === 'dn'; });
      t.fx = d.concat(top).concat(rest).concat(mine.filter(function (f) { return f.k !== 'dn'; }));
      n++;
    });
    return n ? '声のトラック ' + n + ' 本にエフェクトを入れました' : '声のトラックが見つかりません';
  },
  /* 自動ダッキング：声の区間で BGM のフェーダーを下げる線を引く */
  duck: function (ans) {
    var all = null;
    aTracks().forEach(function (t) { var se = trackSeries(t.id, ans); if (roleOf(t, se) !== 'v') return; if (!all) all = new Uint8Array(se.n); for (var i = 0; i < se.n; i++) if (se.sp[i]) all[i] = 1; });
    if (!all) return '声のトラックが見つかりません';
    var rg = regions(all, 10), n = 0;
    if (!rg.length) return '声の区間が見つかりません';
    aTracks().forEach(function (t) {
      if (roleOf(t, trackSeries(t.id, ans)) !== 'm') return;
      var k = duckKfs(rg, t.vol || 0, S.auDuck || -12);
      t.au = t.au || {}; if (k.length) t.au.vol = k; else delete t.au.vol; if (!t.au.vol && !t.au.pan) delete t.au;
      n++;
    });
    return n ? 'BGM のトラック ' + n + ' 本に線を引きました（声の区間 ' + rg.length + ' か所）' : 'BGM のトラックが見つかりません';
  },
  /* マスタリング：書き出しのラウドネスの目標と、−1 dB のリミッター */
  master: function (ans) {
    if (S.auLufs != null) P.lufs = S.auLufs;
    P.master = P.master || {};
    var fx = (P.master.fx || []).filter(function (f) { return !f.auto; }), f = newFx('lim', fx);
    f.ce = -1; f.re = 80; f.auto = 1; fx.push(f); P.master.fx = fx;
    var sum = null;
    aTracks().forEach(function (t) { if (t.mute) return; var se = trackSeries(t.id, ans); if (!sum) sum = new Float64Array(se.n); for (var i = 0; i < se.n; i++) { var g = dbGain(stripVal(t, 'vol', i / 10)); sum[i] += se.ms[i] * g * g; } });
    var now = sum ? gatedLufs(sum) : -Infinity, tg = P.lufs != null ? P.lufs : -14;
    return isFinite(now) ? '現在は約 ' + now.toFixed(1) + ' LUFS。書き出しで ' + tg + ' LUFS に合わせます' : '書き出しで ' + tg + ' LUFS に合わせます';
  },
};
function run(kind) {
  if (AU.busy) return; AU.busy = true; say('解析中…');
  gather().then(function (ans) {
    AU.busy = false;
    if (!Object.keys(ans).length) { say('解析できる音がありません'); draw(); return; }
    mark();
    var msg;
    if (kind === 'all') msg = ['match', 'mix', 'voice', 'duck', 'master'].map(function (k) { return OPS[k](ans); }).join('。');
    else msg = OPS[kind](ans);
    AU.msg = msg; changed();
  }).catch(function (e) { AU.busy = false; say('解析に失敗しました：' + (e && e.message || e)); });
}

/* ---------------- 右の「自動」 ---------------- */
function sec(t, body) { return '<div class="mxh2">' + t + '</div><div class="aub">' + body + '</div>'; }
function sel(k, cur, list, label) { return '<select class="inp" data-in="' + k + '" aria-label="' + h(label) + '" style="width:auto">' + list.map(function (x) { return '<option value="' + x[0] + '"' + (String(x[0]) === String(cur) ? ' selected' : '') + '>' + h(x[1]) + '</option>'; }).join('') + '</select>'; }
var RN = { v: '声', m: 'BGM', s: '効果音', x: '対象外' };
/** 書き出しのラウドネス合わせ（ブラウザ版）：今のミックスの通しのラウドネス（LUFS）。測れないときは -Infinity。
 *  マスタリング（OPS.master）と同じ求め方（トラックの線の音量とバスの音量・マスターの音量をかける） */
export function mixLufs() {
  return gather().then(function (ans) {
    var sum = null;
    var bus = function (id) { return (P.buses || []).filter(function (b) { return b.id === id; })[0] || null; };
    aTracks().forEach(function (t) {
      if (t.mute) return; var se = trackSeries(t.id, ans), b = t.out ? bus(t.out) : null; if (!sum) sum = new Float64Array(se.n);
      for (var i = 0; i < se.n; i++) { var g = dbGain(stripVal(t, 'vol', i / 10)) * (b ? (b.mute ? 0 : dbGain(stripVal(b, 'vol', i / 10))) : 1); sum[i] += se.ms[i] * g * g; }
    });
    var mg = dbGain((P.master || {}).vol);
    if (sum) for (var i = 0; i < sum.length; i++) sum[i] *= mg * mg;
    return sum ? gatedLufs(sum) : -Infinity;
  });
}
export function autoPanel() {
  var dis = AU.busy ? ' disabled' : '', b = function (l, k, cls) { return '<button class="b s' + (cls ? ' ' + cls : '') + '"' + A('auRun', k) + dis + '>' + l + '</button>'; };
  var roles = aTracks().map(function (t) {
    var g = AU.guess[t.id], L = ROLES.map(function (r) { return [r[0], r[0] ? r[1] : '自動' + (g ? '（' + RN[g] + '）' : '')]; });
    return '<div class="mxf"><span>' + h(t.id) + (t.name ? ' <span class="mu">' + h(t.name) + '</span>' : '') + '</span>' + sel('auRole', t.role || '', L, t.id + ' の役割').replace('data-in="auRole"', 'data-in="auRole" data-id="' + h(t.id) + '"') + '</div>';
  }).join('');
  var lt = S.auLufs != null ? S.auLufs : P.lufs != null ? P.lufs : -14;
  return '<div class="scroll" style="flex:1">' +
    sec('役割', roles) +
    sec('音量をそろえる', '<div class="aur">' + b('そろえる', 'match') + '</div>') +
    sec('自動ミックス', '<div class="aur">' + sel('auMusic', S.auMusic || MIX_DEF.music, [[12, 'BGM は声の 12 dB 下'], [15, 'BGM は声の 15 dB 下'], [18, 'BGM は声の 18 dB 下']], 'BGM の大きさ') + b('合わせる', 'mix') + '</div>') +
    sec('声の自動補正', '<div class="aur">' + b('補正する', 'voice') + '</div>') +
    sec('自動ダッキング', '<div class="aur">' + sel('auDuck', S.auDuck || -12, [[-6, '−6 dB 下げる'], [-10, '−10 dB 下げる'], [-12, '−12 dB 下げる'], [-15, '−15 dB 下げる'], [-20, '−20 dB 下げる']], '下げる量') + b('線を引く', 'duck') + '</div>') +
    sec('マスタリング', '<div class="aur">' + sel('auLufs', lt, LUFS_TARGETS.map(function (x) { return [x[0], '目標 ' + x[1]]; }), 'ラウドネスの目標') + b('設定する', 'master') + '</div>') +
    '</div><div class="auft">' + b('すべて自動で調整', 'all', 'pri') + '<div class="mu" data-aumsg>' + h(AU.msg) + '</div></div>';
}

function onChange(e) {
  var d = e.target.dataset, k = d && d.in; if (!k || k.slice(0, 2) !== 'au') return;
  var v = e.target.value;
  if (k === 'auRole') { var t = T(d.id); if (!t) return; mark(); if (v) t.role = v; else delete t.role; changed(); return; }
  if (k === 'auMusic') S.auMusic = +v;
  else if (k === 'auDuck') S.auDuck = +v;
  else if (k === 'auLufs') S.auLufs = +v;
}
export function autoActs() { return { auRun: function (k) { if (OPS[k] || k === 'all') { run(k); draw(); } } }; }
export function initAuto() { document.addEventListener('change', onChange); }
