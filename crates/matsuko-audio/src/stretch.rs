//! 速さを変えても音の高さを保つ（WSOLA）。
//!
//! 出力を HS フレームずつ進めながら、長さ N の窓（Hann）で切った素材を重ねる。
//! 窓 k の素材の位置は、本来の位置（base + k·HS·速さ）の近くで、前の窓の続きといちばん似ている所を探して決める。
//! こうすると波の形がつながり、音の高さは変わらずに長さだけが変わる。

use crate::pcm::Pcm;

const N: usize = 2048;
const HS: usize = N / 2;
/// 似ている所を探す幅（フレーム）
const DELTA: i64 = 480;

pub struct Wsola {
    rate: f64,
    base: f64,
    win: Vec<f32>,
    /// 重ねている途中の出力（左右交互、N フレーム）
    acc: Vec<f32>,
    /// 出来上がった出力（左右交互、HS フレーム）と、次に返す位置
    ready: Vec<f32>,
    pos: usize,
    /// 次の窓の番号と、前の窓の素材の位置
    k: i64,
    prev: i64,
}

impl Wsola {
    /// 出力の 0 フレーム目が素材の `base` フレーム目にあたるように始める
    pub fn new(pcm: &Pcm, base: f64, rate: f64) -> Self {
        let win = (0..N)
            .map(|i| (0.5 - 0.5 * (std::f64::consts::TAU * i as f64 / N as f64).cos()) as f32)
            .collect();
        let mut w = Self {
            rate,
            base,
            win,
            acc: vec![0.0; N * 2],
            ready: vec![0.0; HS * 2],
            pos: HS,
            k: -1,
            prev: 0,
        };
        // 窓 -1 は出力の -HS〜HS を受け持つ。その前半は捨て、0 から窓が 2 つ重なった音を返す
        w.step(pcm);
        w.pos = HS;
        w
    }

    /// 窓 k は出力の k·HS〜k·HS+N を受け持つ。窓の真ん中（出力 (k+1)·HS）が素材の base + (k+1)·HS·速さ に来る位置
    fn nominal(&self, k: i64) -> i64 {
        (self.base + (k + 1) as f64 * HS as f64 * self.rate).round() as i64 - HS as i64
    }

    /// 前の窓の続き（prev + HS）と、いちばん似ている素材の位置を、nominal の前後から探す
    fn search(&self, pcm: &Pcm, nominal: i64) -> i64 {
        let target = self.prev + HS as i64;
        // 間引いて大まかに探し、見つけた所の近くを細かく探す
        const STRIDE: usize = 4;
        let tgt: Vec<f32> = (0..N / STRIDE)
            .map(|i| pcm.mono(target + (i * STRIDE) as i64))
            .collect();
        let score = |p: i64| -> f32 {
            let mut c = 0.0f32;
            let mut e = 1e-9f32;
            for (i, t) in tgt.iter().enumerate() {
                let v = pcm.mono(p + (i * STRIDE) as i64);
                c += v * t;
                e += v * v;
            }
            c / e.sqrt()
        };
        let mut best = nominal;
        let mut bs = f32::MIN;
        let mut d = -DELTA;
        while d <= DELTA {
            let s = score(nominal + d);
            if s > bs {
                bs = s;
                best = nominal + d;
            }
            d += 3;
        }
        let c = best;
        for p in c - 2..=c + 2 {
            let s = score(p);
            if s > bs {
                bs = s;
                best = p;
            }
        }
        best
    }

    fn step(&mut self, pcm: &Pcm) {
        let nominal = self.nominal(self.k);
        let at = if self.k < 0 {
            nominal
        } else {
            self.search(pcm, nominal)
        };
        for i in 0..N {
            let (l, r) = pcm.frame(at + i as i64);
            let w = self.win[i];
            self.acc[i * 2] += l * w;
            self.acc[i * 2 + 1] += r * w;
        }
        self.ready.copy_from_slice(&self.acc[..HS * 2]);
        self.acc.copy_within(HS * 2.., 0);
        self.acc[HS * 2..].fill(0.0);
        self.prev = at;
        self.k += 1;
        self.pos = 0;
    }

    /// 次の出力のフレーム
    #[inline]
    pub fn next(&mut self, pcm: &Pcm) -> (f32, f32) {
        if self.pos >= HS {
            self.step(pcm);
        }
        let i = self.pos * 2;
        self.pos += 1;
        (self.ready[i], self.ready[i + 1])
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sine(hz: f64, sec: f64) -> Pcm {
        let n = (sec * crate::SR as f64) as usize;
        let mut v = Vec::with_capacity(n * 2);
        for i in 0..n {
            let s = (std::f64::consts::TAU * hz * i as f64 / crate::SR as f64).sin() as f32 * 0.5;
            v.push(s);
            v.push(s);
        }
        Pcm::from_vec(v)
    }

    /// 0 をまたぐ回数から、周波数を求める
    fn freq(x: &[f32]) -> f64 {
        let z = x.windows(2).filter(|w| w[0] < 0.0 && w[1] >= 0.0).count();
        z as f64 * crate::SR as f64 / x.len() as f64
    }
    fn rms(x: &[f32]) -> f64 {
        (x.iter().map(|v| (*v as f64).powi(2)).sum::<f64>() / x.len() as f64).sqrt()
    }

    #[test]
    fn keeps_the_pitch_at_other_speeds() {
        let p = sine(440.0, 6.0);
        for rate in [0.5, 0.8, 1.5, 2.0] {
            let mut w = Wsola::new(&p, 4800.0, rate);
            let out: Vec<f32> = (0..48_000).map(|_| w.next(&p).0).collect();
            let body = &out[2400..45_600];
            let f = freq(body);
            assert!((f - 440.0).abs() < 4.0, "rate {rate}: {f} Hz");
            let r = rms(body);
            assert!((r - 0.3536).abs() < 0.04, "rate {rate}: rms {r}");
        }
    }

    #[test]
    fn follows_the_media_at_the_given_speed() {
        // 素材の 1 秒ごとに音の高さを変えておき、速さ 2 で 1 秒進むと素材の 2 秒目（3 秒目の手前）にいる
        let sr = crate::SR as usize;
        let mut v = vec![];
        for sec in 0..6 {
            let hz = 200.0 + sec as f64 * 100.0;
            for i in 0..sr {
                let s = (std::f64::consts::TAU * hz * i as f64 / sr as f64).sin() as f32 * 0.5;
                v.push(s);
                v.push(s);
            }
        }
        let p = Pcm::from_vec(v);
        let mut w = Wsola::new(&p, 0.0, 2.0);
        let out: Vec<f32> = (0..sr * 2).map(|_| w.next(&p).0).collect();
        // 出力の 1.25〜1.5 秒 ＝ 素材の 2.5〜3.0 秒（400Hz）
        let f = freq(&out[sr * 5 / 4..sr * 3 / 2]);
        assert!((f - 400.0).abs() < 8.0, "{f}");
    }
}
