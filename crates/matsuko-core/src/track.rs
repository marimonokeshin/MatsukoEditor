//! トラッキング（M6）：選んだ四角（テンプレート）を、次のフレームの近くで探して追う。
//!
//! - フレームはグレーの画素（幅 w × 高さ h）。速さのため、画面側は幅 480 に縮めたものを渡す
//! - 似ている度合いは正規化相互相関（明るさが変わっても追える）。まず 2 画素おきに探し、近くを 1 画素ずつ探し、
//!   最後に放物線で 1 画素より細かい位置を出す
//! - よく似ているときは、テンプレートを少しずつ今の絵に寄せる（向きや形が少しずつ変わっても追える）
//! - 似ている度合いが低くなったら、見失ったとして止める

/// 1 フレームの結果：四角の中心（画素）。見失ったら、そのフレームから先は返さない
pub type Point = (f64, f64);

/// 1 フレームの結果（大きさ・向きも）：中心（画素）、最初の大きさに対する倍率、最初の向きからの回転（ラジアン）
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Pose {
    pub x: f64,
    pub y: f64,
    pub s: f64,
    pub a: f64,
}

/// 小さな絵 1 つの結果：物の中での位置（最初の大きさ・向き）、見つけた位置、似ている度合い
type Obs = ((f64, f64), (f64, f64), f64);

/// 中心 (cx, cy)、倍率 s、回転 a で、tw×th の格子に絵を取り出す（双線形。外は端の色）
#[allow(clippy::too_many_arguments)]
fn sample(
    f: &[u8],
    w: usize,
    h: usize,
    tw: usize,
    th: usize,
    cx: f64,
    cy: f64,
    s: f64,
    a: f64,
) -> Vec<f64> {
    let (ca, sa) = (a.cos() * s, a.sin() * s);
    let px = |x: i64, y: i64| {
        f[y.clamp(0, h as i64 - 1) as usize * w + x.clamp(0, w as i64 - 1) as usize] as f64
    };
    let mut v = Vec::with_capacity(tw * th);
    for yy in 0..th {
        for xx in 0..tw {
            let (dx, dy) = (
                xx as f64 + 0.5 - tw as f64 / 2.0,
                yy as f64 + 0.5 - th as f64 / 2.0,
            );
            let (x, y) = (cx + dx * ca - dy * sa - 0.5, cy + dx * sa + dy * ca - 0.5);
            let (x0, y0) = (x.floor(), y.floor());
            let (fx, fy) = (x - x0, y - y0);
            let (x0, y0) = (x0 as i64, y0 as i64);
            let top = px(x0, y0) * (1.0 - fx) + px(x0 + 1, y0) * fx;
            let bot = px(x0, y0 + 1) * (1.0 - fx) + px(x0 + 1, y0 + 1) * fx;
            v.push(top * (1.0 - fy) + bot * fy);
        }
    }
    v
}
/// 正規化相互相関（-1〜1）
fn ncc(a: &[f64], b: &[f64]) -> f64 {
    let n = a.len() as f64;
    let (ma, mb) = (a.iter().sum::<f64>() / n, b.iter().sum::<f64>() / n);
    let (mut c, mut va, mut vb) = (0.0, 0.0, 0.0);
    for (x, y) in a.iter().zip(b) {
        let (p, q) = (x - ma, y - mb);
        c += p * q;
        va += p * p;
        vb += q * q;
    }
    if va < 1e-9 || vb < 1e-9 {
        return -1.0;
    }
    c / (va * vb).sqrt()
}

/// 見失ったとみなす、似ている度合い
pub const LOST: f64 = 0.35;

struct Integral {
    w: usize,
    s: Vec<f64>,
    q: Vec<f64>,
}
impl Integral {
    fn new(f: &[u8], w: usize, h: usize) -> Self {
        let (mut s, mut q) = (vec![0.0; (w + 1) * (h + 1)], vec![0.0; (w + 1) * (h + 1)]);
        for y in 0..h {
            let (mut rs, mut rq) = (0.0, 0.0);
            for x in 0..w {
                let v = f[y * w + x] as f64;
                rs += v;
                rq += v * v;
                s[(y + 1) * (w + 1) + x + 1] = s[y * (w + 1) + x + 1] + rs;
                q[(y + 1) * (w + 1) + x + 1] = q[y * (w + 1) + x + 1] + rq;
            }
        }
        Integral { w: w + 1, s, q }
    }
    /// (x, y) から tw × th の和と二乗の和
    fn sum(&self, x: usize, y: usize, tw: usize, th: usize) -> (f64, f64) {
        let i = |a: &Vec<f64>| {
            a[(y + th) * self.w + x + tw] - a[y * self.w + x + tw] - a[(y + th) * self.w + x]
                + a[y * self.w + x]
        };
        (i(&self.s), i(&self.q))
    }
}

/// 追う。frames の最初のフレームの四角 (x, y, w, h)（画素）から始めて、各フレームの中心を返す
pub fn track(
    frames: &[Vec<u8>],
    w: usize,
    h: usize,
    init: (f64, f64, f64, f64),
    mut progress: impl FnMut(usize) -> bool,
) -> Vec<Point> {
    track_pose(frames, w, h, init, false, |k, _| progress(k))
        .into_iter()
        .map(|p| (p.x, p.y))
        .collect()
}

/// 追う（pose：大きさ・向きも追う）。位置は四角の絵を近くで探し、そのあと最初の絵と比べて、
/// 少し大きく・小さく・回したもののうち、はっきり似ているほうへ倍率と回転を寄せる
pub fn track_pose(
    frames: &[Vec<u8>],
    w: usize,
    h: usize,
    init: (f64, f64, f64, f64),
    pose: bool,
    // 進み具合：k フレーム目を始める前に、それまでの結果と一緒に呼ぶ（false で止める）
    mut progress: impl FnMut(usize, &[Pose]) -> bool,
) -> Vec<Pose> {
    let tw = (init.2.round() as usize).clamp(6, w.saturating_sub(2).max(6));
    let th = (init.3.round() as usize).clamp(6, h.saturating_sub(2).max(6));
    if frames.is_empty() || tw >= w || th >= h {
        return vec![];
    }
    let n = (tw * th) as f64;
    let clampx = |x: f64| x.round().clamp(0.0, (w - tw) as f64) as usize;
    let clampy = |y: f64| y.round().clamp(0.0, (h - th) as f64) as usize;
    // テンプレート（平均を引いたもの）
    let patch = |f: &[u8], x: usize, y: usize| -> Vec<f64> {
        let mut v = Vec::with_capacity(tw * th);
        for yy in 0..th {
            for xx in 0..tw {
                v.push(f[(y + yy) * w + x + xx] as f64);
            }
        }
        v
    };
    let center0 = |v: &mut Vec<f64>| {
        let m = v.iter().sum::<f64>() / n;
        v.iter_mut().for_each(|x| *x -= m);
        v.iter().map(|x| x * x).sum::<f64>().sqrt().max(1e-6)
    };
    let (mut px, mut py) = (clampx(init.0), clampy(init.1));
    let mut tmpl = patch(&frames[0], px, py);
    let mut tn = center0(&mut tmpl);
    let c0 = (px as f64 + tw as f64 / 2.0, py as f64 + th as f64 / 2.0);
    // 大きさ・向き：四角の中の 3×3 の小さな絵を、前のフレームから追い、その動きに相似変換（倍率・回転）を当てはめる
    let pw = (tw.min(th) / 3).max(6);
    let offs: Vec<(f64, f64)> = [-1.0, 0.0, 1.0]
        .iter()
        .flat_map(|oy| [-1.0, 0.0, 1.0].map(|ox| (ox * tw as f64 * 0.3, oy * th as f64 * 0.3)))
        .collect();
    let (mut sc, mut an) = (1.0f64, 0.0f64);
    let ref0 = sample(&frames[0], w, h, tw, th, c0.0, c0.1, 1.0, 0.0);
    // 小さな絵の、前のフレームでの中心と、その絵
    let mut subs: Vec<(f64, f64, Vec<f64>)> = offs
        .iter()
        .map(|o| {
            let (x, y) = (c0.0 + o.0, c0.1 + o.1);
            (x, y, sample(&frames[0], w, h, pw, pw, x, y, 1.0, 0.0))
        })
        .collect();
    let mut out = vec![Pose {
        x: c0.0,
        y: c0.1,
        s: 1.0,
        a: 0.0,
    }];
    let r = ((tw.max(th) as f64 * 0.6).round() as i64).clamp(8, 48);
    for (k, f) in frames.iter().enumerate().skip(1) {
        if !progress(k, &out) {
            break;
        }
        let ii = Integral::new(f, w, h);
        let score = |x: usize, y: usize| -> f64 {
            let (s, q) = ii.sum(x, y, tw, th);
            let var = (q - s * s / n).max(0.0).sqrt();
            if var < 1e-6 {
                return -1.0;
            }
            let mut c = 0.0;
            for yy in 0..th {
                let row = &f[(y + yy) * w + x..(y + yy) * w + x + tw];
                let tr = &tmpl[yy * tw..yy * tw + tw];
                for (a, b) in row.iter().zip(tr) {
                    c += *a as f64 * b;
                }
            }
            c / (var * tn)
        };
        let (mut best, mut bx, mut by) = (-2.0, px, py);
        let look = |step: i64,
                    rad: i64,
                    cx: usize,
                    cy: usize,
                    best: &mut f64,
                    bx: &mut usize,
                    by: &mut usize| {
            let mut dy = -rad;
            while dy <= rad {
                let mut dx = -rad;
                while dx <= rad {
                    let (x, y) = (clampx(cx as f64 + dx as f64), clampy(cy as f64 + dy as f64));
                    let s = score(x, y);
                    if s > *best {
                        *best = s;
                        *bx = x;
                        *by = y;
                    }
                    dx += step;
                }
                dy += step;
            }
        };
        look(2, r, px, py, &mut best, &mut bx, &mut by);
        let (cx, cy) = (bx, by);
        look(1, 2, cx, cy, &mut best, &mut bx, &mut by);
        // 大きさ・向きも追うときは、見失ったかを下で（今の倍率・回転の絵で）決める
        if best < LOST && !pose {
            break;
        }
        // 1 画素より細かい位置（放物線）
        let sub = |a: f64, b: f64, c: f64| {
            let d = a - 2.0 * b + c;
            if d.abs() < 1e-9 {
                0.0
            } else {
                (0.5 * (a - c) / d).clamp(-0.5, 0.5)
            }
        };
        let fx = if bx > 0 && bx < w - tw {
            sub(score(bx - 1, by), best, score(bx + 1, by))
        } else {
            0.0
        };
        let fy = if by > 0 && by < h - th {
            sub(score(bx, by - 1), best, score(bx, by + 1))
        } else {
            0.0
        };
        let (cx, cy) = (
            bx as f64 + fx + tw as f64 / 2.0,
            by as f64 + fy + th as f64 / 2.0,
        );
        if pose {
            // 小さな絵を、前の位置＋全体の動きの近く（±6 画素）で探す
            // 動きの見込み：前の 2 フレームの動きをそのまま続ける（まっすぐな四角の探し方は、回るとずれるため使わない）
            let nl = out.len();
            let (mx, my) = if nl >= 2 {
                (out[nl - 1].x - out[nl - 2].x, out[nl - 1].y - out[nl - 2].y)
            } else {
                (cx - out[0].x, cy - out[0].y)
            };
            let mut obs: Vec<Obs> = vec![];
            for (k2, sb) in subs.iter().enumerate() {
                let (gx, gy) = (sb.0 + mx, sb.1 + my);
                let (mut bv, mut bp) = (-2.0, (gx, gy));
                for dy in -6..=6 {
                    for dx in -6..=6 {
                        let (x, y) = (gx + dx as f64, gy + dy as f64);
                        let v = ncc(&sample(f, w, h, pw, pw, x, y, 1.0, 0.0), &sb.2);
                        if v > bv {
                            bv = v;
                            bp = (x, y);
                        }
                    }
                }
                // 1 画素より細かい位置（放物線）
                let sc3 = |x: f64, y: f64| ncc(&sample(f, w, h, pw, pw, x, y, 1.0, 0.0), &sb.2);
                let par = |a: f64, b: f64, c: f64| {
                    let d = a - 2.0 * b + c;
                    if d.abs() < 1e-9 {
                        0.0
                    } else {
                        (0.5 * (a - c) / d).clamp(-0.5, 0.5)
                    }
                };
                let fx = par(sc3(bp.0 - 1.0, bp.1), bv, sc3(bp.0 + 1.0, bp.1));
                let fy = par(sc3(bp.0, bp.1 - 1.0), bv, sc3(bp.0, bp.1 + 1.0));
                // 物の中での位置（最初の大きさ・向きのとき）と、見つけた位置
                obs.push((offs[k2], (bp.0 + fx, bp.1 + fy), bv));
            }
            // 似ているものだけで、相似変換を当てはめる（外れたものを除いてもう一度）
            let fit = |use_: &[bool]| -> Option<(f64, f64, f64, f64)> {
                let pts: Vec<_> = obs
                    .iter()
                    .zip(use_)
                    .filter(|(o, u)| **u && o.2 > 0.5)
                    .map(|(o, _)| *o)
                    .collect();
                if pts.len() < 3 {
                    return None;
                }
                let n2 = pts.len() as f64;
                let (ox, oy) = (
                    pts.iter().map(|p| p.0 .0).sum::<f64>() / n2,
                    pts.iter().map(|p| p.0 .1).sum::<f64>() / n2,
                );
                let (qx, qy) = (
                    pts.iter().map(|p| p.1 .0).sum::<f64>() / n2,
                    pts.iter().map(|p| p.1 .1).sum::<f64>() / n2,
                );
                let (mut a1, mut b1, mut d1) = (0.0, 0.0, 0.0);
                for p in &pts {
                    let (u, v) = (p.0 .0 - ox, p.0 .1 - oy);
                    let (x, y) = (p.1 .0 - qx, p.1 .1 - qy);
                    a1 += u * x + v * y;
                    b1 += u * y - v * x;
                    d1 += u * u + v * v;
                }
                if d1 < 1e-9 {
                    return None;
                }
                Some((
                    a1 / d1,
                    b1 / d1,
                    qx - (a1 * ox - b1 * oy) / d1,
                    qy - (b1 * ox + a1 * oy) / d1,
                ))
            };
            let mut use_ = vec![true; obs.len()];
            // 当てはめた変換での物の中心（求まらなければ、四角を探した位置）
            let mut fc: Option<(f64, f64)> = None;
            if let Some((a1, b1, tx, ty)) = fit(&use_) {
                let res: Vec<f64> = obs
                    .iter()
                    .map(|o| {
                        let (x, y) = (
                            tx + a1 * o.0 .0 - b1 * o.0 .1,
                            ty + b1 * o.0 .0 + a1 * o.0 .1,
                        );
                        ((x - o.1 .0).powi(2) + (y - o.1 .1).powi(2)).sqrt()
                    })
                    .collect();
                let mut sr = res.clone();
                sr.sort_by(|a, b| a.partial_cmp(b).unwrap());
                let med = sr[sr.len() / 2].max(0.5);
                for (u, r) in use_.iter_mut().zip(&res) {
                    *u = *r <= med * 2.5;
                }
                if let Some((a1, b1, tx2, ty2)) = fit(&use_) {
                    let (s2, a2) = ((a1 * a1 + b1 * b1).sqrt(), b1.atan2(a1));
                    // 急な変化は信じない（1 フレームで 15%・10 度まで）
                    if (s2 / sc - 1.0).abs() < 0.15
                        && ((a2 - an + std::f64::consts::PI).rem_euclid(2.0 * std::f64::consts::PI)
                            - std::f64::consts::PI)
                            .abs()
                            < 0.17
                    {
                        sc = s2.clamp(0.2, 5.0);
                        an = a2;
                        fc = Some((tx2, ty2));
                    }
                }
            }
            let (cx, cy) = fc.unwrap_or((cx, cy));
            let q = ncc(&sample(f, w, h, tw, th, cx, cy, sc, an), &ref0);
            if q < LOST {
                break;
            }
            px = clampx(cx - tw as f64 / 2.0);
            py = clampy(cy - th as f64 / 2.0);
            // 小さな絵を今のフレームのものにする（今の倍率・回転での置き場所に置き直す）
            let (ca, sa) = (an.cos() * sc, an.sin() * sc);
            for (k2, sb) in subs.iter_mut().enumerate() {
                let o = offs[k2];
                let (x, y) = (cx + o.0 * ca - o.1 * sa, cy + o.0 * sa + o.1 * ca);
                *sb = (x, y, sample(f, w, h, pw, pw, x, y, 1.0, 0.0));
            }
            out.push(Pose {
                x: cx,
                y: cy,
                s: sc,
                a: an,
            });
            continue;
        }
        out.push(Pose {
            x: cx,
            y: cy,
            s: sc,
            a: an,
        });
        // よく似ていれば、テンプレートを今の絵に少し寄せる
        if best > 0.8 {
            let mut cur = patch(f, bx, by);
            center0(&mut cur);
            for (t, c) in tmpl.iter_mut().zip(&cur) {
                *t = 0.85 * *t + 0.15 * c;
            }
            tn = tmpl.iter().map(|x| x * x).sum::<f64>().sqrt().max(1e-6);
        }
        px = bx;
        py = by;
    }
    out
}

/// AI の追い方（中心と倍率だけ分かる）に、向きを足す。最初の四角の絵を、少しずつ回し・大きさを変えて、
/// 各フレームでいちばん似ているものを探す（前のフレームの向き・倍率の近くを探すので、大きく回っても追える）。
/// frames はグレーの画素（幅 w × 高さ h）。poses は AI の結果（None は見つからなかったフレーム）で、a と s を書きかえる
pub fn refine_pose(
    frames: &[Vec<u8>],
    w: usize,
    h: usize,
    init: (f64, f64, f64, f64),
    poses: &mut [Option<Pose>],
) {
    if frames.is_empty() || w < 2 || h < 2 {
        return;
    }
    // 速さのため、比べる絵は 1 辺 32 まで
    let k = (init.2.max(init.3) / 32.0).max(1.0);
    let tw = ((init.2 / k).round() as usize).max(6);
    let th = ((init.3 / k).round() as usize).max(6);
    let c0 = (init.0 + init.2 / 2.0, init.1 + init.3 / 2.0);
    let ref0 = sample(&frames[0], w, h, tw, th, c0.0, c0.1, k, 0.0);
    let (mut sc, mut an) = (1.0f64, 0.0f64);
    let deg = std::f64::consts::PI / 180.0;
    for (f, p) in frames.iter().zip(poses.iter_mut()).skip(1) {
        let Some(p) = p.as_mut() else { continue };
        let q = |s: f64, a: f64| ncc(&sample(f, w, h, tw, th, p.x, p.y, s * k, a), &ref0);
        // 倍率：前の倍率の近くと、AI の倍率
        let mut cands: Vec<f64> = [0.94, 0.97, 1.0, 1.03, 1.06]
            .iter()
            .map(|m| sc * m)
            .collect();
        cands.push(p.s);
        let (mut bv, mut bs, mut ba) = (-2.0, sc, an);
        for &s in &cands {
            let mut d = -12.0;
            while d <= 12.0 {
                let a = an + d * deg;
                let v = q(s, a);
                if v > bv {
                    (bv, bs, ba) = (v, s, a);
                }
                d += 2.0;
            }
        }
        // 細かく（1 度・1.5%）
        for (ds, da) in [(1.0, -1.0), (1.0, 1.0), (0.985, 0.0), (1.015, 0.0)] {
            let (s, a) = (bs * ds, ba + da * deg);
            let v = q(s, a);
            if v > bv {
                (bv, bs, ba) = (v, s, a);
            }
        }
        // 向きは放物線で 1 度より細かく
        let (l, r) = (q(bs, ba - deg), q(bs, ba + deg));
        let dd = l - 2.0 * bv + r;
        if dd.abs() > 1e-9 {
            ba += (0.5 * (l - r) / dd).clamp(-0.5, 0.5) * deg;
        }
        // 似ていないときは、前の向き・倍率のまま（倍率は AI のものを使う）
        if bv >= LOST {
            sc = bs.clamp(0.2, 5.0);
            an = ba;
            p.s = sc;
        }
        p.a = an;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 模様のある四角が、斜めに動く（1 フレームに 3.5 画素・1.5 画素）
    #[test]
    fn follows_a_moving_square() {
        let (w, h) = (160, 90);
        let mut frames = vec![];
        for k in 0..20 {
            let (ox, oy) = (20.0 + 3.5 * k as f64, 20.0 + 1.5 * k as f64);
            let mut f = vec![0u8; w * h];
            for y in 0..h {
                for x in 0..w {
                    // 背景はゆるい縞
                    let mut v = 60.0 + 20.0 * ((x as f64) * 0.15).sin();
                    let (dx, dy) = (x as f64 - ox, y as f64 - oy);
                    if (0.0..16.0).contains(&dx) && (0.0..16.0).contains(&dy) {
                        v = if ((dx as i64 / 4) + (dy as i64 / 4)) % 2 == 0 {
                            230.0
                        } else {
                            120.0
                        };
                    }
                    f[y * w + x] = v as u8;
                }
            }
            frames.push(f);
        }
        let pts = track(&frames, w, h, (20.0, 20.0, 16.0, 16.0), |_| true);
        assert_eq!(pts.len(), 20);
        for (k, p) in pts.iter().enumerate() {
            let want = (28.0 + 3.5 * k as f64, 28.0 + 1.5 * k as f64);
            assert!(
                (p.0 - want.0).abs() < 1.0 && (p.1 - want.1).abs() < 1.0,
                "{k}: {p:?} / {want:?}"
            );
        }
    }

    /// 大きくなりながら回る模様：倍率と回転を追う
    #[test]
    fn follows_scale_and_rotation() {
        let (w, h) = (200, 160);
        let (cx, cy) = (100.0, 80.0);
        let draw = |s: f64, a: f64| -> Vec<u8> {
            let mut f = vec![0u8; w * h];
            for y in 0..h {
                for x in 0..w {
                    // 中心からの位置を、回転・倍率を戻した模様の座標にする
                    let (dx, dy) = ((x as f64 - cx) / s, (y as f64 - cy) / s);
                    let (u, v) = (dx * a.cos() + dy * a.sin(), -dx * a.sin() + dy * a.cos());
                    let mut val = 50.0 + 10.0 * ((x as f64) * 0.07).sin();
                    if u.abs() < 20.0 && v.abs() < 20.0 {
                        // 繰り返しのない、ブロック状の模様
                        let (bu, bv) = (
                            ((u + 20.0) / 4.0).floor() as i64,
                            ((v + 20.0) / 4.0).floor() as i64,
                        );
                        let hsh = ((bu * 73_856_093) ^ (bv * 19_349_663)).rem_euclid(1000) as f64;
                        val = 40.0 + hsh * 0.18;
                    }
                    f[y * w + x] = val.clamp(0.0, 255.0) as u8;
                }
            }
            f
        };
        let n = 25;
        let frames: Vec<Vec<u8>> = (0..n)
            .map(|k| draw(1.0 + 0.012 * k as f64, (1.2 * k as f64).to_radians()))
            .collect();
        let ps = track_pose(
            &frames,
            w,
            h,
            (cx - 20.0, cy - 20.0, 40.0, 40.0),
            true,
            |_, _| true,
        );
        assert_eq!(ps.len(), n);
        let last = ps[n - 1];
        let (ws, wa) = (
            1.0 + 0.012 * (n - 1) as f64,
            (1.2 * (n - 1) as f64).to_radians(),
        );
        assert!((last.s - ws).abs() < 0.06, "倍率 {} / {ws}", last.s);
        assert!((last.a - wa).abs() < 0.08, "回転 {} / {wa}", last.a);
        assert!(
            (last.x - cx).abs() < 2.0 && (last.y - cy).abs() < 2.0,
            "{last:?}"
        );
    }

    /// 消えたら止める
    #[test]
    fn stops_when_lost() {
        let (w, h) = (80, 60);
        let mut a = vec![40u8; w * h];
        for y in 20..36 {
            for x in 20..36 {
                a[y * w + x] = if (x / 4 + y / 4) % 2 == 0 { 250 } else { 10 };
            }
        }
        let b: Vec<u8> = (0..w * h).map(|i| ((i * 7919) % 251) as u8).collect();
        let pts = track(
            &[a.clone(), a, b.clone(), b],
            w,
            h,
            (20.0, 20.0, 16.0, 16.0),
            |_| true,
        );
        assert_eq!(pts.len(), 2);
    }
    /// AI が中心だけ教えるとき：回りながら大きくなる模様の向き・倍率を足す
    #[test]
    fn refine_adds_rotation() {
        let (w, h) = (200, 160);
        let (cx, cy) = (100.0, 80.0);
        let draw = |s: f64, a: f64| -> Vec<u8> {
            let mut f = vec![50u8; w * h];
            for y in 0..h {
                for x in 0..w {
                    let (dx, dy) = ((x as f64 - cx) / s, (y as f64 - cy) / s);
                    let (u, v) = (dx * a.cos() + dy * a.sin(), -dx * a.sin() + dy * a.cos());
                    if u.abs() < 20.0 && v.abs() < 20.0 {
                        let (bu, bv) = (
                            ((u + 20.0) / 4.0).floor() as i64,
                            ((v + 20.0) / 4.0).floor() as i64,
                        );
                        let hsh = ((bu * 73_856_093) ^ (bv * 19_349_663)).rem_euclid(1000) as f64;
                        f[y * w + x] = (40.0 + hsh * 0.18) as u8;
                    }
                }
            }
            f
        };
        let n = 30;
        // 1 フレームに 4 度：合わせて 116 度回る
        let frames: Vec<Vec<u8>> = (0..n)
            .map(|k| draw(1.0 + 0.01 * k as f64, (4.0 * k as f64).to_radians()))
            .collect();
        let mut ps: Vec<Option<Pose>> = (0..n)
            .map(|_| {
                Some(Pose {
                    x: cx,
                    y: cy,
                    s: 1.0,
                    a: 0.0,
                })
            })
            .collect();
        refine_pose(&frames, w, h, (cx - 20.0, cy - 20.0, 40.0, 40.0), &mut ps);
        let last = ps[n - 1].unwrap();
        let (ws, wa) = (
            1.0 + 0.01 * (n - 1) as f64,
            (4.0 * (n - 1) as f64).to_radians(),
        );
        assert!((last.a - wa).abs() < 0.06, "回転 {} / {wa}", last.a);
        assert!((last.s - ws).abs() < 0.06, "倍率 {} / {ws}", last.s);
    }
}
