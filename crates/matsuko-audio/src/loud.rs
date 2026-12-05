//! ラウドネス（ITU-R BS.1770 / EBU R128）：K 特性をかけて、100 ミリ秒ごとの 2 乗平均から
//! モーメンタリー（400 ミリ秒）・ショートターム（3 秒）・インテグレーテッド（ゲートつき、測り始めから）を求める。48kHz のステレオ

use std::collections::VecDeque;

#[derive(Clone, Copy, Default)]
struct Biquad {
    b: [f64; 3],
    a: [f64; 2],
    z: [f64; 2],
}
impl Biquad {
    #[inline]
    fn run(&mut self, x: f64) -> f64 {
        let y = self.b[0] * x + self.z[0];
        self.z[0] = self.b[1] * x - self.a[0] * y + self.z[1];
        self.z[1] = self.b[2] * x - self.a[1] * y;
        y
    }
}

/// K 特性（48kHz の係数。BS.1770 の表のもの）
fn k_filter() -> [Biquad; 2] {
    [
        Biquad {
            b: [1.53512485958697, -2.69169618940638, 1.19839281085285],
            a: [-1.69065929318241, 0.73248077421585],
            z: [0.0; 2],
        },
        Biquad {
            b: [1.0, -2.0, 1.0],
            a: [-1.99004745483398, 0.99007225036621],
            z: [0.0; 2],
        },
    ]
}

const BLOCK: usize = 4_800;

fn lufs(ms: f64) -> f64 {
    if ms <= 0.0 {
        f64::NEG_INFINITY
    } else {
        -0.691 + 10.0 * ms.log10()
    }
}

/// いまのラウドネス（LUFS。音がなければ −∞）
#[derive(Debug, Clone, Copy)]
pub struct Reading {
    pub momentary: f64,
    pub short: f64,
    pub integrated: f64,
}

pub struct Loudness {
    f: [[Biquad; 2]; 2],
    acc: f64,
    n: usize,
    /// 100 ミリ秒ごとの 2 乗平均（左右の和）。最近の 3 秒ぶん
    recent: VecDeque<f64>,
    /// ゲートを通すための、400 ミリ秒の区間（100 ミリ秒ずつずらす）の 2 乗平均
    gated: Vec<f64>,
}

impl Default for Loudness {
    fn default() -> Self {
        Self::new()
    }
}

impl Loudness {
    pub fn new() -> Self {
        Self {
            f: [k_filter(), k_filter()],
            acc: 0.0,
            n: 0,
            recent: VecDeque::with_capacity(31),
            gated: vec![],
        }
    }
    /// 測り直す
    pub fn reset(&mut self) {
        *self = Self::new();
    }
    /// 左右交互の音を足す
    pub fn push(&mut self, buf: &[f32]) {
        for fr in buf.chunks_exact(2) {
            let mut s = 0.0;
            for (c, v) in fr.iter().enumerate() {
                let [a, b] = &mut self.f[c];
                let y = b.run(a.run(*v as f64));
                s += y * y;
            }
            self.acc += s;
            self.n += 1;
            if self.n == BLOCK {
                if self.recent.len() == 30 {
                    self.recent.pop_front();
                }
                self.recent.push_back(self.acc / BLOCK as f64);
                self.acc = 0.0;
                self.n = 0;
                if self.recent.len() >= 4 {
                    let m = self.recent.iter().rev().take(4).sum::<f64>() / 4.0;
                    self.gated.push(m);
                }
            }
        }
    }
    pub fn read(&self) -> Reading {
        let avg = |k: usize| -> f64 {
            if self.recent.len() < k {
                return if self.recent.is_empty() {
                    0.0
                } else {
                    self.recent.iter().sum::<f64>() / k as f64
                };
            }
            self.recent.iter().rev().take(k).sum::<f64>() / k as f64
        };
        Reading {
            momentary: lufs(avg(4)),
            short: lufs(avg(30)),
            integrated: self.integrated(),
        }
    }
    fn integrated(&self) -> f64 {
        // 絶対ゲート −70 LUFS、相対ゲート（その平均から −10 LU）
        let abs: Vec<f64> = self
            .gated
            .iter()
            .copied()
            .filter(|m| lufs(*m) > -70.0)
            .collect();
        if abs.is_empty() {
            return f64::NEG_INFINITY;
        }
        let rel = lufs(abs.iter().sum::<f64>() / abs.len() as f64) - 10.0;
        let ok: Vec<f64> = abs.into_iter().filter(|m| lufs(*m) > rel).collect();
        if ok.is_empty() {
            return f64::NEG_INFINITY;
        }
        lufs(ok.iter().sum::<f64>() / ok.len() as f64)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sine(amp: f32, left_only: bool, sec: f64) -> Vec<f32> {
        let n = (sec * 48_000.0) as usize;
        (0..n)
            .flat_map(|i| {
                let v = (std::f64::consts::TAU * 1000.0 * i as f64 / 48_000.0).sin() as f32 * amp;
                [v, if left_only { 0.0 } else { v }]
            })
            .collect()
    }

    #[test]
    fn full_scale_sine_on_one_channel_is_minus_3() {
        // BS.1770 の決まり：1kHz・0 dBFS のサイン波を片方のチャンネルに入れると −3.01 LUFS
        let mut l = Loudness::new();
        l.push(&sine(1.0, true, 5.0));
        let r = l.read();
        assert!((r.momentary + 3.01).abs() < 0.1, "{}", r.momentary);
        assert!((r.short + 3.01).abs() < 0.1, "{}", r.short);
        assert!((r.integrated + 3.01).abs() < 0.1, "{}", r.integrated);
    }

    #[test]
    fn gate_ignores_silence() {
        let mut l = Loudness::new();
        // −20 dBFS のステレオを 5 秒、無音を 5 秒：インテグレーテッドは無音に引っぱられない
        l.push(&sine(0.1, false, 5.0));
        l.push(&vec![0.0; 48_000 * 2 * 5]);
        let r = l.read();
        assert!((r.integrated - (-20.0)).abs() < 0.3, "{}", r.integrated);
        assert_eq!(r.momentary, f64::NEG_INFINITY);
        l.reset();
        assert_eq!(l.read().integrated, f64::NEG_INFINITY);
    }
}
