//! 自動調整（docs/audio-plan.md の段階 7）のための、素材の音の解析。画面の apps/editor/src/core/analysis.ts と同じ計算。
//!
//! 素材を 0.1 秒（ブロック）ごとに、K 特性の 2 乗平均（チャンネルで足したもの）・ピーク・帯域ごとのパワー（dB）にする。
//! 返すのは f32 の並び [r, n, ms…(n), pk…(n), b…(n × NB)]

use crate::pcm::{Pcm, SR};
use realfft::RealFftPlanner;

pub const RATE: usize = 10;
pub const N: usize = 2048;
pub const BANDS: [f64; 9] = [
    80.0, 160.0, 315.0, 630.0, 1250.0, 2500.0, 5000.0, 10000.0, 16000.0,
];
pub const NB: usize = BANDS.len() - 1;
pub const FLOOR: f32 = -120.0;

#[derive(Clone, Copy)]
struct Bq {
    b: [f64; 3],
    a: [f64; 2],
    z: [f64; 2],
}
impl Bq {
    #[inline]
    fn run(&mut self, x: f64) -> f64 {
        let y = self.b[0] * x + self.z[0];
        self.z[0] = self.b[1] * x - self.a[0] * y + self.z[1];
        self.z[1] = self.b[2] * x - self.a[1] * y;
        y
    }
}

/// K 特性の 2 段のフィルター（どのサンプリング周波数でも）
fn k_filter(sr: f64) -> [Bq; 2] {
    let pi = std::f64::consts::PI;
    let (k, q) = ((pi * 1681.974450955533 / sr).tan(), 0.7071752369554196);
    let vh = 10f64.powf(3.999843853973347 / 20.0);
    let vb = vh.powf(0.4996667741545416);
    let a0 = 1.0 + k / q + k * k;
    let s1 = Bq {
        b: [
            (vh + vb * k / q + k * k) / a0,
            2.0 * (k * k - vh) / a0,
            (vh - vb * k / q + k * k) / a0,
        ],
        a: [2.0 * (k * k - 1.0) / a0, (1.0 - k / q + k * k) / a0],
        z: [0.0; 2],
    };
    let (k, q) = ((pi * 38.13547087602444 / sr).tan(), 0.5003270373238773);
    let a0 = 1.0 + k / q + k * k;
    let s2 = Bq {
        b: [1.0, -2.0, 1.0],
        a: [2.0 * (k * k - 1.0) / a0, (1.0 - k / q + k * k) / a0],
        z: [0.0; 2],
    };
    [s1, s2]
}

pub fn analyze(p: &Pcm) -> Vec<f32> {
    let sr = SR as f64;
    let bl = (sr / RATE as f64).round() as usize;
    let len = p.frames();
    let n = len.div_ceil(bl);
    let mut out = vec![0f32; 2 + n * (2 + NB)];
    out[0] = RATE as f32;
    out[1] = n as f32;
    let mut f = [k_filter(sr), k_filter(sr)];
    let mut planner = RealFftPlanner::<f64>::new();
    let fft = planner.plan_fft_forward(N);
    let mut inp = fft.make_input_vec();
    let mut spec = fft.make_output_vec();
    let win: Vec<f64> = (0..N)
        .map(|i| 0.5 - 0.5 * (2.0 * std::f64::consts::PI * i as f64 / (N - 1) as f64).cos())
        .collect();
    let edges: Vec<usize> = BANDS
        .iter()
        .map(|b| ((b / (sr / N as f64)).round() as usize).min(N / 2))
        .collect();
    let rf = (N as f64 / 4.0) * (N as f64 / 4.0);
    for k in 0..n {
        let i0 = k * bl;
        let i1 = (i0 + bl).min(len);
        let (mut sl, mut sr2, mut pk) = (0f64, 0f64, 0f32);
        for i in i0..i1 {
            let (l, r) = p.frame(i as i64);
            let [fl, fr] = &mut f;
            let a = fl[0].run(l as f64);
            let yl = fl[1].run(a);
            let a = fr[0].run(r as f64);
            let yr = fr[1].run(a);
            sl += yl * yl;
            sr2 += yr * yr;
            pk = pk.max(l.abs()).max(r.abs());
        }
        out[2 + k] = ((sl + sr2) / bl as f64) as f32;
        out[2 + n + k] = pk;
        for (i, v) in inp.iter_mut().enumerate() {
            *v = p.mono((i0 + i) as i64) as f64 * win[i];
        }
        if fft.process(&mut inp, &mut spec).is_err() {
            continue;
        }
        for q in 0..NB {
            let s: f64 = spec[edges[q]..edges[q + 1]]
                .iter()
                .map(|z| z.norm_sqr())
                .sum();
            out[2 + 2 * n + k * NB + q] = if s > 0.0 {
                ((10.0 * (s / rf).log10()) as f32).max(FLOOR)
            } else {
                FLOOR
            };
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_sine_reads_its_level_and_band() {
        let sr = SR as f64;
        let mut v = Vec::new();
        for i in 0..3 * SR as usize {
            let s = (0.1 * (2.0 * std::f64::consts::PI * 1000.0 * i as f64 / sr).sin()) as f32;
            v.push(s);
            v.push(s);
        }
        let out = analyze(&Pcm::from_vec(v));
        let n = out[1] as usize;
        assert_eq!(n, 30);
        let ms = out[2 + 10] as f64;
        let l = -0.691 + 10.0 * ms.log10();
        assert!((l + 20.0).abs() < 0.1, "{l}");
        assert!((out[2 + n + 10] - 0.1).abs() < 0.002);
        let b = &out[2 + 2 * n + 10 * NB..2 + 2 * n + 11 * NB];
        let mx = (0..NB).max_by(|&a, &c| b[a].total_cmp(&b[c])).unwrap();
        assert_eq!(mx, 3);
        let k = k_filter(48000.0);
        assert!((k[0].b[0] - 1.53512485958697).abs() < 1e-6);
    }
}
