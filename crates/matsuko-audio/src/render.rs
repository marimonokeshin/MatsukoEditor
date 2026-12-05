//! 書き出し用：タイムラインの範囲を混ぜて、f32le・ステレオ・48kHz のファイルにする（FFmpeg が AAC にする）

use std::io::Write;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

use crate::mix::{Mix, Mixer};
use crate::pcm::SR;

/// t0〜t1 秒を混ぜて書く。progress は 0〜1
pub fn render_file(
    mix: Arc<Mix>,
    t0: f64,
    t1: f64,
    path: &Path,
    cancel: &AtomicBool,
    mut progress: impl FnMut(f64),
) -> Result<(), String> {
    let f0 = (t0 * SR as f64).round() as i64;
    let f1 = (t1 * SR as f64).round() as i64;
    let total = (f1 - f0).max(1);
    let file = std::fs::File::create(path)
        .map_err(|e| format!("音声のファイルを作れませんでした：{e}"))?;
    let mut w = std::io::BufWriter::with_capacity(1 << 20, file);
    let mut m = Mixer::new(mix);
    const BLK: i64 = 8192;
    let mut buf = vec![0.0f32; BLK as usize * 2];
    let mut bytes = Vec::with_capacity(buf.len() * 4);
    let mut f = f0;
    while f < f1 {
        if cancel.load(Ordering::Relaxed) {
            return Err("中止しました".into());
        }
        let n = BLK.min(f1 - f);
        let out = &mut buf[..n as usize * 2];
        m.render(f, out);
        bytes.clear();
        for v in out.iter() {
            bytes.extend_from_slice(&v.to_le_bytes());
        }
        w.write_all(&bytes)
            .map_err(|e| format!("音声を書けませんでした：{e}"))?;
        f += n;
        progress((f - f0) as f64 / total as f64);
    }
    w.flush().map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{Item, Pcm};

    #[test]
    fn writes_the_range() {
        let pcm = Arc::new(Pcm::from_vec(vec![0.25; SR as usize * 2 * 2]));
        let mix = Arc::new(Mix {
            items: vec![Item {
                id: "a".into(),
                track: 0,
                start: 1.0,
                len: 1.0,
                ms: 0.0,
                rate: 1.0,
                gain: 1.0,
                fi: 0.0,
                fo: 0.0,
                pcm,
            }],
            ..Default::default()
        });
        let p = std::env::temp_dir().join(format!("matsuko-audio-test-{}.f32", std::process::id()));
        render_file(mix, 0.5, 2.5, &p, &AtomicBool::new(false), |_| {}).unwrap();
        let b = std::fs::read(&p).unwrap();
        let _ = std::fs::remove_file(&p);
        assert_eq!(b.len(), SR as usize * 2 * 2 * 4);
        let s = |t: f64| {
            let i = (t * SR as f64) as usize * 8;
            f32::from_le_bytes([b[i], b[i + 1], b[i + 2], b[i + 3]])
        };
        assert_eq!(s(0.25), 0.0);
        assert_eq!(s(1.0), 0.25);
        assert_eq!(s(1.75), 0.0);
    }
}
