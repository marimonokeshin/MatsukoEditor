// @ts-nocheck
/* ================================================================
   テロップを 1 文字ずつのテロップに分ける（文字ごとに動き・色などを付けられるように）。
   - 画面と同じ描き方（engine.ts の drawTitle）で文字を並べ、1 文字ずつ描かれた場所を記録して、その場所に 1 文字のテロップを置く
   - 位置・拡大率・回転は、元のテロップの動き（その時点の値）をそのまま引き継ぐ。動きのキーフレームは外す
   - 1 文字目は元のトラック、2 文字目からは上の空いているトラック（なければトラックを足す）
   ================================================================ */
import { drawTitle, titleInfo } from './engine';
import { P, cEnd, uid, vTracks } from './project';
import { S } from './state';
import { addTrack, locked } from './editOps';
import { changed, mark } from './store';
import { toast } from './menus';
import { seqWH } from './projectSettings';
import { valueAt } from '../core/keyframes';

/** 文字ごとの中心（画面の px）。drawTitle で 1 文字ずつ描かせて、fillText の位置を記録する */
function charCenters(c, W, H) {
  var cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  var cx = cv.getContext('2d'), rec = [], fill = cx.fillText.bind(cx), last = null;
  cx.fillText = function (s, x, y) {
    var m = cx.getTransform(), w = cx.measureText(s).width, al = cx.textAlign;
    var lx = al === 'center' ? x : al === 'right' || al === 'end' ? x - w / 2 : x + w / 2;
    var p = { s: s, x: m.a * lx + m.c * y + m.e, y: m.b * lx + m.d * y + m.f };
    /* 同じ文字を同じ場所に重ねて描く（光る・太字など）のは 1 つに数える */
    if (!(last && last.s === s && Math.abs(last.x - p.x) < 0.5 && Math.abs(last.y - p.y) < 0.5)) rec.push(p);
    last = p; fill(s, x, y);
  };
  var ti = titleInfo(c); ti.anim = { k: 'type', u: 1 };
  drawTitle(cx, W, H, ti, S.t.edit);
  return rec;
}

/** 文字の一部だけの見た目（runs）のうち、i 文字目（改行を含む位置）のもの */
function runAt(c, i) { var R = c.runs || []; for (var k = 0; k < R.length; k++) if (i >= R[k].s && i < R[k].e) return R[k].st; return null; }

/** 文字ごとに分けられるテロップか（図形・クレジット・質問・字幕は分けない） */
export function splittable(c) { return !!c && c.type === 'title' && c.st !== 'shape' && c.st !== 'credit' && c.st !== 'q' && c.st !== 'sub' && Array.from(String(c.label || '')).filter(function (ch) { return ch.trim(); }).length >= 2; }

export function splitChars(c) {
  if (!c || c.type !== 'title' || locked(c)) return toast('テロップを選んでください');
  if (c.st === 'shape' || c.st === 'credit' || c.st === 'q' || c.st === 'sub') return toast('このテロップは文字ごとに分けられません');
  var text = String(c.label || ''), cs = Array.from(text);
  if (cs.filter(function (ch) { return ch !== '\n' && ch.trim(); }).length < 2) return toast('2 文字以上のテロップを選んでください');
  var wh = seqWH(), W = wh[0], H = wh[1], rec = charCenters(c, W, H);
  /* 記録した文字は、改行を除いた文字の順 */
  var list = [], j = 0, pos = 0;
  cs.forEach(function (ch) { if (ch !== '\n') { var r = rec[j++]; if (r && ch.trim()) list.push({ ch: ch, at: pos, x: r.x, y: r.y }); } pos += ch.length; });
  if (list.length < 2) return toast('文字の位置を特定できませんでした');
  /* 元のテロップの動き（いまの時刻の値）：中心 (W/2+x, H/2+y) で回転・拡大 */
  var t = S.t.edit, ox = valueAt(c, 'x', t), oy = valueAt(c, 'y', t), sc = Math.max(0, valueAt(c, 'scale', t)) / 100, rot = valueAt(c, 'rot', t), op = valueAt(c, 'op', t);
  var ca = Math.cos(rot * Math.PI / 180), sa = Math.sin(rot * Math.PI / 180);
  /* 置くトラック：元のトラックと、その上の空いているトラック */
  var L = vTracks(), i0 = L.findIndex(function (tr) { return tr.id === c.tr; }), s0 = c.start, e0 = cEnd(c);
  var free = function (tr) { return tr.id !== c.tr && !tr.lock && !P.clips.some(function (x) { return x.tr === tr.id && x.start < e0 - 1e-6 && cEnd(x) > s0 + 1e-6; }); };
  var tracks = [c.tr];
  for (var k = i0 - 1; k >= 0 && tracks.length < list.length; k--) if (free(L[k])) tracks.push(L[k].id);
  mark();
  while (tracks.length < list.length) tracks.push(addTrack('v').id);
  var base = JSON.parse(JSON.stringify(c));
  ['kf', 'runs', 'kfRep', 'id', 'label', 'x', 'y', 'scale', 'rot', 'op', 'ls'].forEach(function (k2) { delete base[k2]; });
  /* 分けた文字は 1 つのグループ（リンク）にする：タイムラインでもプレビューでも一緒に選び、一緒に動く。Alt を押しながらなら 1 文字だけ */
  var grp = uid('L');
  var made = list.map(function (q, n) {
    var dx = (q.x - W / 2) * sc, dy = (q.y - H / 2) * sc;
    var o = JSON.parse(JSON.stringify(base));
    o.id = uid('c'); o.tr = tracks[n]; o.link = grp; o.label = q.ch; o.st = 'center'; o.align = 'center';
    o.x = +(ox + (dx * ca - dy * sa) / W * 100).toFixed(2); o.y = +(oy + (dx * sa + dy * ca) / H * 100).toFixed(2);
    if (sc !== 1) o.scale = +(sc * 100).toFixed(1); if (rot) o.rot = +rot.toFixed(2); if (op !== 100) o.op = +op.toFixed(1);
    /* 文字の一部だけの見た目は、その文字のテロップの見た目にする */
    var st = runAt(c, q.at);
    if (st) {
      if (st.look) o.look = JSON.parse(JSON.stringify(st.look));
      if (st.fill) o.look = Object.assign({}, o.look || {}, { fill: st.fill, fill2: undefined, stops: undefined });
      if (st.font) o.font = st.font; if (st.weight) o.weight = st.weight;
      if (st.size) o.fsz = Math.round((c.fsz || 59) * st.size / 100);
    }
    return o;
  });
  P.clips.splice(P.clips.indexOf(c), 1);
  made.forEach(function (o) { P.clips.push(o); });
  S.sel = made.map(function (o) { return o.id; });
  changed(); toast(made.length + ' 文字ごとに分割してグループ化しました');
}
