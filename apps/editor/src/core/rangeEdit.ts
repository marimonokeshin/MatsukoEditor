// 範囲の編集（オーディオページの音声タイムライン。docs/audio-timeline-plan.md の段階 B）。
// どの関数も、渡されたプロジェクトをその場で書き換える。元に戻す・画面の更新は呼ぶ側（ui/audioTlOps.ts）が行う。
// 時間はタイムラインの秒。クリップの env・sil は in の座標（in + クリップの頭からの秒）。
import type { Clip, Project } from './model';
import { EPS, MIN_SPLIT, carve, cEnd, cLen, splitList, trackOf, type Clipboard, type Ctx } from './timeline';
import { envDb } from './clipAudio';
import { hasSpeed, type SpdClip } from './speed';

/** エンベロープの値の範囲（dB） */
export const ENV_MIN = -60, ENV_MAX = 15;
/** 範囲の端で音量をなめらかに変える長さ（秒） */
export const RAMP = 0.01;

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const r3 = (v: number) => Math.round(v * 1000) / 1000;
const r1 = (v: number) => Math.round(v * 10) / 10;
const unlocked = (p: Project, tid: string) => { const t = trackOf(p, tid); return !!t && !t.lock; };
/** トラック tids の、[a, b) と重なるクリップ */
export function clipsIn(p: Project, tids: string[], a: number, b: number): Clip[] {
  return p.clips.filter((c) => tids.indexOf(c.tr) >= 0 && c.start < b - EPS && cEnd(c) > a + EPS);
}
const isAudio = (c: Clip) => c.type === 'media';

/** 無音化の区間をまとめる（重なり・つながりを 1 つに） */
export function mergeSil(L: [number, number][]): [number, number][] {
  const s = L.map((r) => [Math.min(r[0], r[1]), Math.max(r[0], r[1])] as [number, number]).sort((x, y) => x[0] - y[0]);
  const o: [number, number][] = [];
  for (const r of s) {
    const l = o[o.length - 1];
    if (l && r[0] <= l[1] + 1e-4) l[1] = Math.max(l[1], r[1]);
    else o.push([r[0], r[1]]);
  }
  return o;
}

/* 範囲の端で切ったクリップの、切った側のフェード・クロスフェードを消す */
function cutFix(p: Project, tid: string, a: number, b: number, run: () => void): void {
  const tails = p.clips.filter((c) => c.tr === tid && c.start < a - EPS && cEnd(c) > a + EPS);
  const heads = p.clips.some((c) => c.tr === tid && c.start < b - EPS && cEnd(c) > b + EPS);
  run();
  for (const c of tails) if (p.clips.indexOf(c) >= 0) delete c.fout;
  if (heads) for (const c of p.clips) if (c.tr === tid && Math.abs(c.start - b) < EPS) { delete c.fin; delete c.xa; }
}

/** トラック tids の [a, b) を削除する（すき間を残す）。ロックしたトラックは除く */
export function carveRange(x: Ctx, tids: string[], a: number, b: number): void {
  if (b - a <= EPS) return;
  for (const tid of tids) if (unlocked(x.p, tid)) cutFix(x.p, tid, a, b, () => carve(x, tid, a, b));
}

/** 削除して詰める：[a, b) を、ロックしていない全部のトラックから削除し、後ろを左に寄せる。
 *  ロックしたトラックに a より後ろまであるクリップがあれば、何もせず 'locked' を返す */
export function rippleDelete(x: Ctx, a: number, b: number): 'ok' | 'locked' | 'empty' {
  const p = x.p, d = b - a;
  if (d <= EPS) return 'empty';
  if (p.clips.some((c) => !unlocked(p, c.tr) && cEnd(c) > a + EPS)) return 'locked';
  const tids = p.tracks.filter((t) => !t.lock).map((t) => t.id);
  carveRange(x, tids, a, b);
  for (const c of p.clips) if (unlocked(p, c.tr) && c.start >= b - EPS) c.start = r3(c.start - d);
  /* オートメーション：範囲の中の点を消し、後ろを寄せる。範囲の頭と終わりの値はそのまま残す */
  for (const t of p.tracks) {
    if (t.lock || !t.au) continue;
    for (const k of ['vol', 'pan'] as const) {
      const L = t.au[k]; if (!L || !L.length) continue;
      const va = autoAt(L, a), vb = autoAt(L, b);
      const out = L.filter((q) => q.t < a - EPS).concat(L.filter((q) => q.t > b + EPS).map((q) => ({ ...q, t: r3(q.t - d) })));
      const at = L.some((q) => q.t < a - EPS), bt = L.some((q) => q.t > b + EPS);
      if (at || bt) {
        out.push({ t: r3(a), v: va });
        if (Math.abs(vb - va) > 1e-6) out.push({ t: r3(a + RAMP), v: vb });
      }
      t.au[k] = out.sort((q, w) => q.t - w.t).filter((q, i, A) => i === 0 || q.t - A[i - 1].t > 1e-4);
    }
  }
  const P = p as Project & { pin?: number | null; pout?: number | null };
  for (const k of ['pin', 'pout'] as const) { const v = P[k]; if (v != null) { if (v >= b) P[k] = r3(v - d); else if (v > a) P[k] = r3(a); } }
  return 'ok';
}
function autoAt(L: { t: number; v: number }[], t: number): number {
  if (t <= L[0].t) return L[0].v;
  for (let i = 1; i < L.length; i++) if (t <= L[i].t) { const A = L[i - 1], B = L[i], u = (t - A.t) / Math.max(1e-9, B.t - A.t); return A.v + (B.v - A.v) * u; }
  return L[L.length - 1].v;
}

/** トラック tids の a と b でクリップを分ける。後ろ半分を返す */
export function splitRange(x: Ctx, tids: string[], a: number, b: number): Clip[] {
  const made: Clip[] = [];
  for (const t of b - a > EPS ? [a, b] : [a]) {
    const L = x.p.clips.filter((c) => tids.indexOf(c.tr) >= 0 && unlocked(x.p, c.tr) && t > c.start + MIN_SPLIT && t < cEnd(c) - MIN_SPLIT);
    for (const c2 of splitList(x, L, t)) {
      const c = L.find((q) => q.tr === c2.tr && Math.abs(cEnd(q) - t) < EPS);
      if (c) delete c.fout;
      delete c2.fin; delete c2.xa;
      made.push(c2);
    }
  }
  return made;
}

/** 範囲だけ残す：トラック tids の [a, b) の外を削除する（すき間を残す） */
export function trimToRange(x: Ctx, tids: string[], a: number, b: number): void {
  carveRange(x, tids, -1e9, a);
  carveRange(x, tids, b, 1e9);
}

/** 無音化：トラック tids の [a, b) と重なる音声クリップの sil に足す */
export function silenceRange(p: Project, tids: string[], a: number, b: number): number {
  let n = 0;
  for (const c of clipsIn(p, tids, a, b)) {
    if (!isAudio(c) || !unlocked(p, c.tr)) continue;
    const ta = Math.max(a, c.start), tb = Math.min(b, cEnd(c));
    c.sil = mergeSil((c.sil || []).concat([[r3(c.in + ta - c.start), r3(c.in + tb - c.start)]]));
    n++;
  }
  return n;
}

/* エンベロープの [ua, ub]（in の座標）を作り直す。pts は新しい点、ほかの範囲の点はそのまま */
function envReplace(c: Clip, ua: number, ub: number, pts: { t: number; v: number }[]): void {
  const keep = (c.env || []).filter((q) => q.t < ua - 1e-4 || q.t > ub + 1e-4);
  const all = keep.concat(pts.map((q) => ({ t: r3(q.t), v: r1(clamp(q.v, ENV_MIN, ENV_MAX)) }))).sort((q, w) => q.t - w.t);
  const out = all.filter((q, i) => i === 0 || q.t - all[i - 1].t > 1e-4);
  if (out.length && out.every((q) => Math.abs(q.v) < 0.05)) delete c.env; else c.env = out;
}
const span = (c: Clip, a: number, b: number) => {
  const ta = Math.max(a, c.start), tb = Math.min(b, cEnd(c));
  return { ta, tb, ua: c.in + ta - c.start, ub: c.in + tb - c.start, head: ta <= c.start + EPS, tail: tb >= cEnd(c) - EPS };
};

/** 音量：[a, b) だけ db 変える。クリップ全体ならクリップの音量、一部ならエンベロープの点で（端は RAMP 秒でつなぐ） */
export function gainRange(p: Project, tids: string[], a: number, b: number, db: number): number {
  let n = 0;
  for (const c of clipsIn(p, tids, a, b)) {
    if (!isAudio(c) || !unlocked(p, c.tr)) continue;
    const s = span(c, a, b);
    if (s.head && s.tail) {
      const v = r1(clamp((c.vol || 0) + db, ENV_MIN, ENV_MAX));
      if (v) c.vol = v; else delete c.vol;
    } else {
      const e = (u: number) => envDb(c.env, u), R = Math.min(RAMP, (s.ub - s.ua) / 4), pts: { t: number; v: number }[] = [];
      if (s.head) pts.push({ t: s.ua, v: e(s.ua) + db }); else pts.push({ t: s.ua, v: e(s.ua) }, { t: s.ua + R, v: e(s.ua + R) + db });
      for (const q of c.env || []) if (q.t > s.ua + R + 1e-4 && q.t < s.ub - R - 1e-4) pts.push({ t: q.t, v: q.v + db });
      if (s.tail) pts.push({ t: s.ub, v: e(s.ub) + db }); else pts.push({ t: s.ub - R, v: e(s.ub - R) + db }, { t: s.ub, v: e(s.ub) });
      envReplace(c, s.ua, s.ub, pts);
    }
    n++;
  }
  return n;
}

/** フェード：dir が in なら [a, b) で音を上げ、out なら下げる。範囲がクリップの頭（in）・終わり（out）にかかればクリップのフェード、
 *  ほかはエンベロープの点で作る（音の大きさが直線で変わるように、いくつかの点で） */
export function fadeRange(p: Project, tids: string[], a: number, b: number, dir: 'in' | 'out'): number {
  let n = 0;
  const N = 8;
  for (const c of clipsIn(p, tids, a, b)) {
    if (!isAudio(c) || !unlocked(p, c.tr)) continue;
    const s = span(c, a, b), L = s.tb - s.ta;
    if (dir === 'in' && s.head) { c.fin = r3(L); n++; continue; }
    if (dir === 'out' && s.tail) { c.fout = r3(L); n++; continue; }
    const e = (u: number) => envDb(c.env, u), R = Math.min(RAMP, L / 4), pts: { t: number; v: number }[] = [];
    const g = (u: number) => (u <= 1e-3 ? ENV_MIN : 20 * Math.log10(u));
    if (dir === 'in') {
      if (!s.head) pts.push({ t: s.ua, v: e(s.ua) });
      const u0 = s.head ? s.ua : s.ua + R;
      for (let k = 0; k <= N; k++) { const t = u0 + (s.ub - u0) * k / N; pts.push({ t, v: e(t) + g(k / N) }); }
    } else {
      const u1 = s.tail ? s.ub : s.ub - R;
      for (let k = 0; k <= N; k++) { const t = s.ua + (u1 - s.ua) * k / N; pts.push({ t, v: e(t) + g(1 - k / N) }); }
      if (!s.tail) pts.push({ t: s.ub, v: e(s.ub) });
    }
    envReplace(c, s.ua, s.ub, pts);
    n++;
  }
  return n;
}

/** ノーマライズで変える量（dB）：いちばん大きいところ（倍）を target dBFS にする */
export function normDb(peak: number, target = -1): number {
  return peak > 1e-6 ? r1(target - 20 * Math.log10(peak)) : 0;
}

/** 逆再生：a と b で分け、中のクリップの rev を切り替える。速度を変えたクリップは変えない（変えなかった数を返す） */
export function reverseRange(x: Ctx, tids: string[], a: number, b: number): { done: number; skipped: number } {
  splitRange(x, tids, a, b);
  let done = 0, skipped = 0;
  for (const c of clipsIn(x.p, tids, a, b)) {
    if (!isAudio(c) || !unlocked(x.p, c.tr)) continue;
    if (!c.rev && (hasSpeed(c as SpdClip) || (c as Clip & { sa?: unknown }).sa)) { skipped++; continue; }
    if (c.rev) delete c.rev; else c.rev = 1;
    done++;
  }
  return { done, skipped };
}

/** コピー：トラック tids の [a, b) を、範囲の形に切り取った写しにする（貼り付けは timeline.ts の pasteClips） */
export function copyRange(p: Project, tids: string[], a: number, b: number): Clipboard {
  const clips: Clip[] = [];
  for (const c of clipsIn(p, tids, a, b)) {
    const s = span(c, a, b), o = JSON.parse(JSON.stringify(c)) as Clip;
    o.start = r3(s.ta); o.in = r3(s.ua); o.out = r3(s.ub);
    if (!s.head) { delete o.fin; delete o.xa; }
    if (!s.tail) delete o.fout;
    if (cLen(o) > EPS) clips.push(o);
  }
  return { base: a, clips };
}
