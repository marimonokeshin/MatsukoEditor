//! プロジェクトの音声クリップを並べて混ぜる。
//! 書き出し（今までの FFmpeg の amix）と同じ規則：鳴るトラック（ミュート・ソロ）の、ファイルのある素材のクリップを、
//! 音量（dB）・フェードイン・フェードアウト（直線）・速さ（ms・rate。画面が速さの一定な区間に分けたもの）で置く。

use std::collections::HashMap;
use std::sync::Arc;

use matsuko_core::model::{ClipType, Media, Project, TrackKind};
use matsuko_core::timeline::audible;

use crate::pcm::{Pcm, SR};
use crate::stretch::Wsola;

/// 混ぜる 1 つのクリップ
#[derive(Debug, Clone)]
pub struct Item {
    pub id: String,
    pub track: String,
    /// タイムライン上の開始（秒）と長さ（秒）
    pub start: f64,
    pub len: f64,
    /// クリップの頭のときの素材の秒と、速さ（倍）
    pub ms: f64,
    pub rate: f64,
    /// 音量（倍）とフェードの長さ（秒）
    pub gain: f32,
    pub fi: f64,
    pub fo: f64,
    pub pcm: Arc<Pcm>,
}

impl Item {
    /// クリップの頭から s 秒のときのフェードの掛け具合
    #[inline]
    fn env(&self, s: f64) -> f32 {
        let mut g = 1.0;
        if self.fi > 0.0 {
            g *= (s / self.fi).clamp(0.0, 1.0);
        }
        if self.fo > 0.0 {
            g *= ((self.len - s) / self.fo).clamp(0.0, 1.0);
        }
        g as f32
    }
    fn stretched(&self) -> bool {
        (self.rate - 1.0).abs() > 1e-6
    }
}

/// 混ぜるものの一覧
#[derive(Debug, Clone, Default)]
pub struct Mix {
    pub items: Vec<Item>,
}

/// 鳴らす素材か（ファイルがあり、画像でなく、音声のない映像でない）
pub fn audible_media(m: &Media) -> bool {
    m.file == 1
        && m.path.as_deref().is_some_and(|p| !p.is_empty())
        && m.k != "画像"
        && !(m.k == "映像" && m.no_audio == 1)
}

impl Mix {
    /// プロジェクトから作る。`pcm` は素材の音を返す（読めない素材は None で、鳴らさない）
    pub fn build(p: &Project, mut pcm: impl FnMut(&Media) -> Option<Arc<Pcm>>) -> Self {
        let mut items = vec![];
        for c in &p.clips {
            let Some(tr) = p.track(&c.tr) else { continue };
            if tr.kind != TrackKind::Audio || !audible(p, tr) || c.kind != ClipType::Media {
                continue;
            }
            let Some(m) = c.m.as_deref().and_then(|id| p.media(id)) else {
                continue;
            };
            if !audible_media(m) || c.len() < 1e-4 {
                continue;
            }
            let Some(data) = pcm(m) else { continue };
            let (fi, fo) = c.fades();
            items.push(Item {
                id: c.id.clone(),
                track: c.tr.clone(),
                start: c.start,
                len: c.len(),
                ms: c.media_at(c.src_in),
                rate: c.rate(),
                gain: 10f64.powf(c.vol.unwrap_or(0.0) / 20.0) as f32,
                fi,
                fo,
                pcm: data,
            });
        }
        Self { items }
    }
}

struct Voice {
    next: i64,
    w: Wsola,
}

/// 区間ごとに混ぜる。速さの変わるクリップは、続けて呼ばれる間は WSOLA の状態を持ち越す
pub struct Mixer {
    mix: Arc<Mix>,
    voices: HashMap<usize, Voice>,
}

impl Mixer {
    pub fn new(mix: Arc<Mix>) -> Self {
        Self {
            mix,
            voices: HashMap::new(),
        }
    }
    /// 混ぜるものを差し替える（編集したとき）
    pub fn set_mix(&mut self, mix: Arc<Mix>) {
        self.mix = mix;
        self.voices.clear();
    }
    pub fn mix(&self) -> &Arc<Mix> {
        &self.mix
    }

    /// タイムラインの f0 フレーム目から、out（左右交互）の長さぶんを混ぜて書く
    pub fn render(&mut self, f0: i64, out: &mut [f32]) {
        out.fill(0.0);
        let n = (out.len() / 2) as i64;
        let f1 = f0 + n;
        let sr = SR as f64;
        let mix = self.mix.clone();
        let mut used = vec![];
        for (idx, it) in mix.items.iter().enumerate() {
            let a = f0.max((it.start * sr).ceil() as i64);
            let b = f1.min(((it.start + it.len) * sr).ceil() as i64);
            if b <= a {
                continue;
            }
            if it.stretched() {
                let v = self.voices.entry(idx).or_insert_with(|| Voice {
                    next: i64::MIN,
                    w: Wsola::new(&it.pcm, 0.0, it.rate),
                });
                if v.next != a {
                    let base = (it.ms + (a as f64 / sr - it.start) * it.rate) * sr;
                    v.w = Wsola::new(&it.pcm, base, it.rate);
                }
                for f in a..b {
                    let s = f as f64 / sr - it.start;
                    let g = it.gain * it.env(s);
                    let (l, r) = v.w.next(&it.pcm);
                    let k = ((f - f0) * 2) as usize;
                    out[k] += l * g;
                    out[k + 1] += r * g;
                }
                v.next = b;
                used.push(idx);
            } else {
                for f in a..b {
                    let s = f as f64 / sr - it.start;
                    let g = it.gain * it.env(s);
                    let (l, r) = it.pcm.at((it.ms + s) * sr);
                    let k = ((f - f0) * 2) as usize;
                    out[k] += l * g;
                    out[k + 1] += r * g;
                }
            }
        }
        self.voices.retain(|k, _| used.contains(k));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use matsuko_core::model::{Clip, Track};

    /// 素材の i フレーム目が i / 100000 の音（左右同じ）
    fn ramp(sec: f64) -> Arc<Pcm> {
        let n = (sec * SR as f64) as usize;
        Arc::new(Pcm::from_vec(
            (0..n).flat_map(|i| [i as f32 / 100_000.0; 2]).collect(),
        ))
    }
    fn project() -> Project {
        let mut p = Project::default();
        for (id, k) in [
            ("V1", TrackKind::Video),
            ("A1", TrackKind::Audio),
            ("A2", TrackKind::Audio),
        ] {
            p.tracks.push(Track {
                id: id.into(),
                kind: k,
                h: 40.0,
                ..Default::default()
            });
        }
        p.media.push(Media {
            id: "m".into(),
            k: "音声".into(),
            d: 10.0,
            file: 1,
            path: Some("/x.wav".into()),
            ..Default::default()
        });
        p
    }
    fn clip(id: &str, tr: &str, start: f64, a: f64, b: f64) -> Clip {
        Clip {
            id: id.into(),
            tr: tr.into(),
            kind: ClipType::Media,
            start,
            src_in: a,
            src_out: b,
            m: Some("m".into()),
            ..Default::default()
        }
    }

    #[test]
    fn places_clips_with_gain() {
        let mut p = project();
        let mut c = clip("a", "A1", 1.0, 0.5, 2.5);
        c.vol = Some(-6.0);
        p.clips.push(c);
        let pcm = ramp(10.0);
        let mix = Arc::new(Mix::build(&p, |_| Some(pcm.clone())));
        let mut m = Mixer::new(mix);
        let mut out = vec![0.0; SR as usize * 4 * 2];
        m.render(0, &mut out);
        let at = |t: f64| out[(t * SR as f64) as usize * 2];
        assert_eq!(at(0.5), 0.0);
        // タイムライン 1.25 秒 ＝ 素材 0.75 秒（36000 フレーム）、−6 dB
        let want = 36_000.0 / 100_000.0 * 0.501187;
        assert!((at(1.25) - want).abs() < 1e-4, "{}", at(1.25));
        assert_eq!(at(3.1), 0.0);
    }

    #[test]
    fn fades_are_linear() {
        let mut p = project();
        let mut c = clip("a", "A1", 0.0, 0.0, 4.0);
        c.fin = Some(1.0);
        c.fout = Some(2.0);
        p.clips.push(c);
        let one = Arc::new(Pcm::from_vec(vec![1.0; SR as usize * 10 * 2]));
        let mut m = Mixer::new(Arc::new(Mix::build(&p, |_| Some(one.clone()))));
        let mut out = vec![0.0; SR as usize * 5 * 2];
        m.render(0, &mut out);
        let at = |t: f64| out[(t * SR as f64) as usize * 2];
        assert!((at(0.5) - 0.5).abs() < 1e-3);
        assert!((at(1.5) - 1.0).abs() < 1e-3);
        assert!((at(3.0) - 0.5).abs() < 1e-3);
    }

    #[test]
    fn mute_and_solo_follow_the_tracks() {
        let mut p = project();
        p.clips.push(clip("a", "A1", 0.0, 0.0, 1.0));
        p.clips.push(clip("b", "A2", 0.0, 0.0, 1.0));
        let pcm = ramp(2.0);
        let ids = |p: &Project| -> Vec<String> {
            Mix::build(p, |_| Some(pcm.clone()))
                .items
                .into_iter()
                .map(|i| i.id)
                .collect()
        };
        assert_eq!(ids(&p), ["a", "b"]);
        p.tracks[2].solo = true;
        assert_eq!(ids(&p), ["b"]);
        p.tracks[2].solo = false;
        p.tracks[1].mute = true;
        assert_eq!(ids(&p), ["b"]);
        p.media[0].k = "画像".into();
        assert!(ids(&p).is_empty());
    }

    #[test]
    fn blocks_give_the_same_sound_as_one_render() {
        let mut p = project();
        let mut c = clip("a", "A1", 0.2, 0.0, 2.0);
        c.rate = Some(1.5);
        p.clips.push(c);
        let n = SR as usize * 3;
        let pcm = Arc::new(Pcm::from_vec(
            (0..n * 2)
                .map(|i| ((i / 2) as f32 * 0.0123).sin() * 0.4)
                .collect(),
        ));
        let mix = Arc::new(Mix::build(&p, |_| Some(pcm.clone())));
        let mut one = vec![0.0; n * 2];
        Mixer::new(mix.clone()).render(0, &mut one);
        let mut m = Mixer::new(mix);
        let mut blk = vec![0.0; n * 2];
        for (i, ch) in blk.chunks_mut(512 * 2).enumerate() {
            m.render((i * 512) as i64, ch);
        }
        assert!(one.iter().zip(&blk).all(|(a, b)| (a - b).abs() < 1e-6));
        assert!(one.iter().any(|v| v.abs() > 0.1));
    }
}
