// オーディオページのタイムライン（docs/audio-timeline-plan.md の段階 C）：クリップを動かしたあとの始末。
// - 音声トラックで、動かしたクリップが隣のクリップの終わり（頭）にだけ重なったら、クロスフェードにする：
//   重なりの真ん中で 2 つを切り、後ろのクリップに xa＝重なりの長さを入れる（鳴る長さは重なりと同じ）
// - それ以外の重なりは上書き（carve）
import type { Clip } from './model';
import { EPS, MIN_SPLIT, carve, cEnd, trackOf, type Ctx } from './timeline';

/** クロスフェードにする重なりの、いちばん短い長さ（秒） */
export const XF_MIN = 0.01;

/** a（前）と b（後ろ）の重なりを、真ん中で切ってクロスフェードにする。できなければ false */
export function xfadeOverlap(a: Clip, b: Clip): boolean {
  const ae = cEnd(a), ov = ae - b.start;
  if (ov < XF_MIN || b.start <= a.start + EPS || ae >= cEnd(b) - EPS) return false;
  const m = (b.start + ae) / 2;
  if (m - a.start < MIN_SPLIT || cEnd(b) - m < MIN_SPLIT) return false;
  a.out = a.in + (m - a.start);
  b.in += m - b.start;
  b.start = m;
  b.xa = Math.round(ov * 1000) / 1000;
  return true;
}

/** 動かしたクリップ（ids）を置く：音声トラックの端の重なりはクロスフェード、ほかは上書き。
 *  クロスフェードにした組の数を返す */
export function settleMoved(x: Ctx, ids: string[]): number {
  const p = x.p, skip: Record<string, 1> = {};
  ids.forEach((id) => (skip[id] = 1));
  const moved = p.clips.filter((c) => skip[c.id]);
  let n = 0;
  for (const c of moved) {
    const tr = trackOf(p, c.tr);
    if (!tr || tr.kind !== 'a' || c.type !== 'media') continue;
    const others = p.clips.filter((o) => !skip[o.id] && o.tr === c.tr && o.type === 'media');
    /* 前のクリップの終わりに、c の頭が重なる */
    const pv = others.filter((o) => o.start < c.start - EPS && cEnd(o) > c.start + EPS && cEnd(o) < cEnd(c) - EPS)[0];
    if (pv && xfadeOverlap(pv, c)) n++;
    /* c の終わりに、後ろのクリップの頭が重なる */
    const nx = others.filter((o) => o.start > c.start + EPS && o.start < cEnd(c) - EPS && cEnd(o) > cEnd(c) + EPS)[0];
    if (nx && xfadeOverlap(c, nx)) n++;
  }
  /* 前のクリップとつながっていないクリップの xa は消す（動かしたクリップの相手だったものも） */
  for (const c of p.clips) {
    if (!c.xa) continue;
    const joined = p.clips.some((o) => o !== c && o.tr === c.tr && Math.abs(cEnd(o) - c.start) < 1e-3);
    if (!joined) delete c.xa;
  }
  moved.forEach((c) => carve(x, c.tr, c.start, cEnd(c), skip));
  return n;
}
