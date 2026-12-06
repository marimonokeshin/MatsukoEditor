//! スペクトログラム（docs/audio-plan.md の段階 4）。画面の apps/editor/src/core/spectro.ts と同じ計算。
//!
//! 素材の a〜b 秒を、横 cols 列・縦 bins 段の明るさ（0〜255）にする。段は低い音（0）から高い音へ、対数の目盛り。
//! 列ごとに、その列の真ん中の N サンプル（左右の平均）にハン窓をかけて FFT し、段に入る周波数のいちばん強い値を使う。
//! 明るさは、0 dBFS の正弦波を 255、−RANGE dB 以下を 0 にした直線

use crate::pcm::{Pcm, SR};
use realfft::RealFftPlanner;

pub const N: usize = 2048;
pub const FMIN: f64 = 40.0;
pub const FMAX: f64 = 20000.0;
pub const RANGE: f64 = 100.0;

/// 段の境目の周波数（bins + 1 個）
pub fn edges(bins: usize, sr: f64) -> Vec<f64> {
    let hi = FMAX.min(sr / 2.0);
    (0..=bins)
        .map(|k| FMIN * (hi / FMIN).powf(k as f64 / bins as f64))
        .collect()
}

/// 戻り値は列ごとに bins 個（列 x の段 k は x * bins + k）
pub fn spectrogram(p: &Pcm, a: f64, b: f64, cols: usize, bins: usize) -> Vec<u8> {
    let cols = cols.clamp(1, 4000);
    let bins = bins.clamp(1, 1024);
    let sr = SR as f64;
    let mut out = vec![0u8; cols * bins];
    let mut planner = RealFftPlanner::<f64>::new();
    let fft = planner.plan_fft_forward(N);
    let mut inp = fft.make_input_vec();
    let mut spec = fft.make_output_vec();
    let win: Vec<f64> = (0..N)
        .map(|i| 0.5 - 0.5 * (2.0 * std::f64::consts::PI * i as f64 / (N - 1) as f64).cos())
        .collect();
    let e = edges(bins, sr);
    let hz = sr / N as f64;
    let rf = (N as f64 / 4.0) * (N as f64 / 4.0);
    let half = N / 2;
    for x in 0..cols {
        let c = ((a + (b - a) * (x as f64 + 0.5) / cols as f64) * sr).round() as i64 - half as i64;
        for (i, v) in inp.iter_mut().enumerate() {
            *v = p.mono(c + i as i64) as f64 * win[i];
        }
        if fft.process(&mut inp, &mut spec).is_err() {
            continue;
        }
        for k in 0..bins {
            let i0 = ((e[k] / hz).floor() as usize).clamp(1, half);
            let i1 = ((e[k + 1] / hz).ceil() as usize).clamp(i0 + 1, half + 1);
            let m = spec[i0..i1]
                .iter()
                .map(|z| z.norm_sqr())
                .fold(0.0, f64::max);
            let db = if m > 0.0 {
                10.0 * (m / rf).log10()
            } else {
                -999.0
            };
            out[x * bins + k] = (((db + RANGE) / RANGE).clamp(0.0, 1.0) * 255.0).round() as u8;
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_sine_lights_its_band() {
        let sr = SR as f64;
        let mut v = Vec::new();
        for i in 0..SR as usize {
            let s = (2.0 * std::f64::consts::PI * 1000.0 * i as f64 / sr).sin() as f32;
            v.push(s);
            v.push(s);
        }
        let p = Pcm::from_vec(v);
        let bins = 64;
        let out = spectrogram(&p, 0.0, 1.0, 4, bins);
        let e = edges(bins, sr);
        let k = (0..bins)
            .find(|&j| e[j] <= 1000.0 && e[j + 1] > 1000.0)
            .unwrap();
        assert!(out[k] > 245, "{}", out[k]);
        assert!(out[bins - 1] < 120);
        let z = spectrogram(
            &Pcm::from_vec(vec![0.0; 2 * SR as usize]),
            0.0,
            1.0,
            2,
            bins,
        );
        assert_eq!(z.iter().copied().max(), Some(0));
    }
}
