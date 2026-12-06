//! プレビュー用：48kHz で混ぜた音を、出力の機器の周波数に直しながら少しずつ渡す

use std::sync::Arc;

use crate::loud::{Loudness, Reading};
use crate::mix::{Mix, Mixer, Peaks};
use crate::pcm::SR;

pub struct Feed {
    mixer: Mixer,
    /// 次に混ぜるタイムラインのフレーム（48kHz）
    frame: i64,
    /// 混ぜてまだ渡していない音（左右交互）と、その中の読む位置
    buf: Vec<f32>,
    pos: f64,
    step: f64,
    /// マスターのラウドネス（鳴らし始めてから）
    loud: Loudness,
}

impl Feed {
    /// `rate` は出力の周波数
    pub fn new(rate: u32) -> Self {
        Self {
            mixer: Mixer::new(Arc::new(Mix::default())),
            frame: 0,
            buf: Vec::with_capacity(16384),
            pos: 0.0,
            step: SR as f64 / rate.max(1) as f64,
            loud: Loudness::new(),
        }
    }
    /// タイムラインの秒 t から渡し直す
    pub fn seek(&mut self, t: f64) {
        self.frame = (t.max(0.0) * SR as f64).round() as i64;
        self.buf.clear();
        self.pos = 0.0;
        self.loud.reset();
    }
    /// メーター：前に取り出してからのピークと、いまのラウドネス
    pub fn meters(&mut self) -> (Peaks, Reading) {
        (self.mixer.take_peaks(), self.loud.read())
    }
    pub fn set_mix(&mut self, m: Arc<Mix>) {
        self.mixer.set_mix(m);
    }
    /// 次に渡す音の、タイムラインの秒
    pub fn head(&self) -> f64 {
        (self.frame as f64 - (self.buf.len() / 2) as f64 + self.pos) / SR as f64
    }
    /// 出力の n フレームぶんを put(i, 左, 右) で渡す
    pub fn pull(&mut self, n: usize, mut put: impl FnMut(usize, f32, f32)) {
        let need = (self.pos + n as f64 * self.step).floor() as usize + 2;
        const BLK: usize = 256;
        let mut tmp = [0f32; BLK * 2];
        while self.buf.len() / 2 < need {
            self.mixer.render(self.frame, &mut tmp);
            self.loud.push(&tmp);
            self.buf.extend_from_slice(&tmp);
            self.frame += BLK as i64;
        }
        for i in 0..n {
            let p = self.pos + i as f64 * self.step;
            let k = p.floor() as usize;
            let u = (p - k as f64) as f32;
            let (a, b) = (k * 2, k * 2 + 2);
            put(
                i,
                self.buf[a] + (self.buf[b] - self.buf[a]) * u,
                self.buf[a + 1] + (self.buf[b + 1] - self.buf[a + 1]) * u,
            );
        }
        self.pos += n as f64 * self.step;
        let used = self.pos.floor() as usize;
        self.buf.drain(..used * 2);
        self.pos -= used as f64;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{Item, Pcm};

    fn tone(hz: f64) -> Arc<Mix> {
        let n = SR as usize * 4;
        let v = (0..n)
            .flat_map(|i| {
                [(std::f64::consts::TAU * hz * i as f64 / SR as f64).sin() as f32 * 0.5; 2]
            })
            .collect();
        Arc::new(Mix {
            items: vec![Item {
                id: "a".into(),
                track: 0,
                start: 0.0,
                len: 4.0,
                ms: 0.0,
                rate: 1.0,
                gain: 1.0,
                fi: 0.0,
                fo: 0.0,
                pcm: Arc::new(Pcm::from_vec(v)),
                ed: Default::default(),
            }],
            ..Default::default()
        })
    }

    #[test]
    fn converts_to_the_device_rate() {
        for rate in [44_100u32, 48_000, 96_000] {
            let mut f = Feed::new(rate);
            f.set_mix(tone(1000.0));
            f.seek(0.5);
            let mut out = vec![];
            // 機器は好きな長さで取りに来る
            for n in [441usize, 512, 100, 1024].iter().cycle().take(150) {
                f.pull(*n, |_, l, _| out.push(l));
            }
            let sec = out.len() as f64 / rate as f64;
            assert!(
                (f.head() - (0.5 + sec)).abs() < 1e-3,
                "{rate}: {} {}",
                f.head(),
                sec
            );
            let z = out.windows(2).filter(|w| w[0] < 0.0 && w[1] >= 0.0).count();
            let hz = z as f64 / sec;
            assert!((hz - 1000.0).abs() < 3.0, "{rate}: {hz}");
            assert!(out.iter().all(|v| v.abs() <= 0.5001));
        }
    }
}
