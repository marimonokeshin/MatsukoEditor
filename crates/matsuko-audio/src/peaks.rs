//! 細かい波形（docs/audio-timeline-plan.md の段階 D）。画面の apps/editor/src/core/peaks.ts と同じ計算。
//!
//! 素材の a〜b 秒を cols 列にして、列ごと・左右ごとに「いちばん上・いちばん下・実効値」を返す。
//! 列 x に入るサンプルは floor((a + (b − a)·x / cols)·SR) から、次の列の始まりまで（1 つは必ず入る）。範囲の外は 0

use crate::pcm::{Pcm, SR};

/// 戻り値は (x * 2 + c) * 3 から [上, 下, 実効値]（c は 0 が左、1 が右）
pub fn peaks(p: &Pcm, a: f64, b: f64, cols: usize) -> Vec<f32> {
    let cols = cols.clamp(1, 8000);
    let sr = SR as f64;
    let mut out = vec![0f32; cols * 6];
    for x in 0..cols {
        let s0 = ((a + (b - a) * x as f64 / cols as f64) * sr).floor() as i64;
        let s1 = (((a + (b - a) * (x + 1) as f64 / cols as f64) * sr).floor() as i64).max(s0 + 1);
        let mut hi = [0f64; 2];
        let mut lo = [0f64; 2];
        let mut sq = [0f64; 2];
        for i in s0..s1 {
            let (l, r) = p.frame(i);
            for (c, v) in [l as f64, r as f64].into_iter().enumerate() {
                hi[c] = hi[c].max(v);
                lo[c] = lo[c].min(v);
                sq[c] += v * v;
            }
        }
        for c in 0..2 {
            let o = (x * 2 + c) * 3;
            out[o] = hi[c] as f32;
            out[o + 1] = lo[c] as f32;
            out[o + 2] = (sq[c] / (s1 - s0) as f64).sqrt() as f32;
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    /// apps/editor/src/core/peaks.test.ts と同じ音・同じ答え
    fn src() -> Pcm {
        let mut v = Vec::new();
        for i in 0..40 {
            let l = ((i % 7) as f32 - 3.0) / 4.0;
            v.push(l);
            v.push(-l * 0.5);
        }
        Pcm::from_vec(v)
    }

    #[test]
    fn same_as_typescript() {
        let w = peaks(&src(), -0.0001, 0.0007, 4);
        let want = [
            [0.0, -0.75, 0.311_804_782_231_161_76],
            [0.375, 0.0, 0.155_902_391_115_580_88],
            [0.75, -0.75, 0.512_347_538_297_98],
            [0.375, -0.375, 0.256_173_769_148_99],
            [0.75, -0.75, 0.512_347_538_297_98],
            [0.375, -0.375, 0.256_173_769_148_99],
            [0.75, -0.75, 0.448_763_733_927_875_33],
            [0.375, -0.375, 0.224_381_866_963_937_67],
        ];
        for (j, v) in want.iter().enumerate() {
            for k in 0..3 {
                assert!(
                    (w[j * 3 + k] as f64 - v[k]).abs() < 1e-6,
                    "{j} {k} {}",
                    w[j * 3 + k]
                );
            }
        }
    }

    #[test]
    fn one_sample_per_column() {
        let w = peaks(&src(), 0.0001, 0.0001 + 1.0 / 48000.0, 8);
        assert_eq!(&w[..6], &[0.25, 0.0, 0.25, 0.0, -0.125, 0.125]);
    }
}
