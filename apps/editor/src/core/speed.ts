// 再生速度（映像・音声のクリップ）。
//
// クリップの in・out・キーフレームの時刻は、今までどおり「クリップの秒」（タイムラインと同じ速さで進む）。
// 素材の何秒目を映すかは、速さ（c.spd %、またはキーフレーム c.kf.spd）を積み重ねて求める：
//   素材の秒 = m0 + ∫[s0 → s] 速さ(u) du   （基準 c.sa = [s0, m0]。なければ [0, 0]）
// 速さが 100% なら、素材の秒 = クリップの秒（今までと同じ）。
// 速さを変えるときは、クリップの頭（in）で基準を取り直すので、頭の絵は動かない。

export const SPD_MIN = 10;
export const SPD_MAX = 1000;

export interface Kf0 {
  t: number;
  v: number;
  e?: string;
}
export interface SpdClip {
  start: number;
  in: number;
  out: number;
  spd?: number;
  sa?: [number, number] | null;
  kf?: { [k: string]: Kf0[] | undefined } | null;
}

function easeOf(e: string | undefined, u: number): number {
  switch (e) {
    case 'hold':
      return 0;
    case 'ease':
      return u * u * (3 - 2 * u);
    case 'in':
      return u * u;
    case 'out':
      return 1 - (1 - u) * (1 - u);
    default:
      return u;
  }
}
const clampR = (v: number) => Math.max(SPD_MIN, Math.min(SPD_MAX, v || 100)) / 100;

function list(c: SpdClip): Kf0[] | null {
  const l = c.kf && c.kf.spd;
  return l && l.length ? l : null;
}
/** 速さが変わっているか（100% でない、またはキーフレームがある） */
export function hasSpeed(c: SpdClip): boolean {
  return !!list(c) || (c.spd != null && Math.abs(c.spd - 100) > 1e-9);
}

/** クリップの秒 s のときの速さ（倍） */
export function rateAt(c: SpdClip, s: number): number {
  const l = list(c);
  if (!l) return clampR(c.spd ?? 100);
  if (s <= l[0].t) return clampR(l[0].v);
  const last = l[l.length - 1];
  if (s >= last.t) return clampR(last.v);
  let i = 0;
  while (i < l.length - 2 && s >= l[i + 1].t) i++;
  const a = l[i],
    b = l[i + 1],
    span = b.t - a.t;
  return clampR(a.v + (b.v - a.v) * easeOf(a.e, span > 0 ? (s - a.t) / span : 1));
}

/* キーフレームのあいだの積み重ね（最初のキーフレームから）を表にして覚えておく */
interface Table {
  sig: string;
  t: number[];
  f: number[];
}
const CACHE = new WeakMap<Kf0[], Table>();
function table(l: Kf0[]): Table {
  const sig = JSON.stringify(l);
  const old = CACHE.get(l);
  if (old && old.sig === sig) return old;
  const c = { kf: { spd: l } } as unknown as SpdClip;
  const t = [l[0].t],
    f = [0];
  for (let i = 0; i < l.length - 1; i++) {
    const a = l[i].t,
      b = l[i + 1].t,
      n = Math.max(8, Math.min(4000, Math.ceil((b - a) * 240)));
    let prev = rateAt(c, a + 1e-9);
    for (let k = 1; k <= n; k++) {
      const s = a + ((b - a) * k) / n,
        r = rateAt(c, k === n ? s - 1e-9 : s);
      f.push(f[f.length - 1] + ((prev + r) / 2) * ((b - a) / n));
      t.push(s);
      prev = r;
    }
  }
  const tb = { sig, t, f };
  CACHE.set(l, tb);
  return tb;
}
/** 最初のキーフレーム（なければ 0）から s までの積み重ね */
function F(c: SpdClip, s: number): number {
  const l = list(c);
  if (!l) return s * clampR(c.spd ?? 100);
  const tb = table(l),
    t0 = tb.t[0],
    tn = tb.t[tb.t.length - 1];
  if (s <= t0) return (s - t0) * clampR(l[0].v);
  if (s >= tn) return tb.f[tb.f.length - 1] + (s - tn) * clampR(l[l.length - 1].v);
  let lo = 0,
    hi = tb.t.length - 1;
  while (hi - lo > 1) {
    const m = (lo + hi) >> 1;
    if (tb.t[m] <= s) lo = m;
    else hi = m;
  }
  const u = (s - tb.t[lo]) / Math.max(1e-12, tb.t[hi] - tb.t[lo]);
  return tb.f[lo] + (tb.f[hi] - tb.f[lo]) * u;
}

/** クリップの秒 s のときの、素材の秒 */
export function mediaAt(c: SpdClip, s: number): number {
  if (!hasSpeed(c) && !c.sa) return s;
  const a = c.sa || [0, 0];
  return a[1] + F(c, s) - F(c, a[0]);
}
/** 素材の秒 m を映す、クリップの秒（mediaAt の逆） */
export function clipAt(c: SpdClip, m: number): number {
  if (!hasSpeed(c) && !c.sa) return m;
  if (!list(c)) {
    const a = c.sa || [0, 0];
    return a[0] + (m - a[1]) / clampR(c.spd ?? 100);
  }
  /* 速さは 10% 以上なので、素材の秒は必ず増える。挟み撃ちで探す */
  let lo = c.in - 1,
    hi = c.out + 1;
  while (mediaAt(c, lo) > m) lo -= (hi - lo) * 2 + 1;
  while (mediaAt(c, hi) < m) hi += (hi - lo) * 2 + 1;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if (mediaAt(c, mid) < m) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}
/** タイムラインの時刻 T のときの、素材の秒 */
export function mediaAtT(c: SpdClip, T: number): number {
  return mediaAt(c, c.in + (T - c.start));
}
/** 素材の秒 m を映す、タイムラインの時刻 */
export function timeOfMedia(c: SpdClip, m: number): number {
  return c.start + (clipAt(c, m) - c.in);
}

/** 速さを変える前に呼ぶ：クリップの頭（in）の絵が動かないよう、基準を頭に取り直す */
export function anchorHead(c: SpdClip): void {
  c.sa = [c.in, +mediaAt(c, c.in).toFixed(6)];
}

/**
 * キーフレームのない速さを v（%）にする。素材の同じ範囲を映すよう、長さとキーフレームの時刻を縮める・伸ばす。
 * maxLen：長さの上限（次のクリップまで・素材の終わりまで）
 */
export function setConstSpeed(c: SpdClip, v: number, maxLen = Infinity): void {
  const r1 = clampR(c.spd ?? 100),
    r2 = clampR(v),
    k = r1 / r2,
    a = c.in;
  anchorHead(c);
  const len = Math.max(0.05, Math.min(maxLen, (c.out - c.in) * k));
  c.out = +(a + len).toFixed(6);
  if (c.kf)
    for (const p of Object.keys(c.kf)) {
      const l = c.kf[p];
      if (l) c.kf[p] = l.map((q) => ({ ...q, t: +(a + (q.t - a) * k).toFixed(4) }));
    }
  if (Math.abs(r2 - 1) < 1e-9) delete c.spd;
  else c.spd = +(r2 * 100).toFixed(3);
  /* 100% に戻って、基準が素材の秒と同じなら、基準も消す（元の形に戻す） */
  if (!c.spd && !list(c) && c.sa && Math.abs(c.sa[0] - c.sa[1]) < 1e-6) delete c.sa;
}

/**
 * 書き出し用：速さの変わるクリップを、速さが一定の短い区間に分ける。
 * 返すのは区間ごとの [クリップの秒の始め, 終わり, 素材の秒の始め, 速さ（倍）]
 */
export function speedSegments(c: SpdClip, fps: number, maxSeg = 150): [number, number, number, number][] {
  const a = c.in,
    b = c.out;
  if (!list(c)) return [[a, b, mediaAt(c, a), clampR(c.spd ?? 100)]];
  const n = Math.max(1, Math.round((b - a) * fps)),
    step = Math.max(1, Math.ceil(n / maxSeg)),
    out: [number, number, number, number][] = [];
  for (let q = 0; q < n; q += step) {
    const s0 = a + (q / n) * (b - a),
      s1 = q + step >= n ? b : a + ((q + step) / n) * (b - a),
      m0 = mediaAt(c, s0),
      m1 = mediaAt(c, s1),
      r = (m1 - m0) / Math.max(1e-9, s1 - s0);
    const last = out[out.length - 1];
    if (last && Math.abs(last[3] - r) < 0.005) { last[1] = s1; last[3] = (m1 - last[2]) / Math.max(1e-9, s1 - last[0]); }
    else out.push([s0, s1, m0, r]);
  }
  return out;
}
