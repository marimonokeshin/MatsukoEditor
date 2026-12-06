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

/// 書いたファイルのラウドネス（通し）を target（LUFS）に合わせる。上げてもピークが −1 dB を超えないよう、リミッターをかける。
/// 合わせたぶんの dB を返す（音がなければ 0）
pub fn normalize_file(path: &Path, target: f64, cancel: &AtomicBool) -> Result<f64, String> {
    use std::io::{Read, Seek, SeekFrom};
    let mut f = std::fs::OpenOptions::new()
        .read(true)
        .write(true)
        .open(path)
        .map_err(|e| e.to_string())?;
    const CH: usize = 1 << 16;
    let mut raw = vec![0u8; CH * 8];
    let mut buf = vec![0f32; CH * 2];
    let read_block =
        |f: &mut std::fs::File, raw: &mut [u8], buf: &mut Vec<f32>| -> Result<usize, String> {
            let mut got = 0;
            while got < raw.len() {
                let n = f.read(&mut raw[got..]).map_err(|e| e.to_string())?;
                if n == 0 {
                    break;
                }
                got += n;
            }
            let n = got / 4;
            buf.clear();
            buf.extend(
                raw[..n * 4]
                    .chunks_exact(4)
                    .map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]])),
            );
            Ok(n)
        };
    let mut meter = crate::loud::Loudness::new();
    loop {
        if cancel.load(Ordering::Relaxed) {
            return Err("中止しました".into());
        }
        if read_block(&mut f, &mut raw, &mut buf)? == 0 {
            break;
        }
        meter.push(&buf);
    }
    let i = meter.read().integrated;
    if !i.is_finite() {
        return Ok(0.0);
    }
    let db = (target - i).clamp(-40.0, 40.0);
    let mut spec = crate::fx::Spec::from_model(&matsuko_core::model::Fx {
        id: "norm".into(),
        k: "lim".into(),
        ..Default::default()
    })
    .unwrap();
    spec.p.insert("gn".into(), 0.0);
    spec.p.insert("ce".into(), -1.0);
    let mut lim = crate::fx::Fx::new(&spec).unwrap();
    let g = 10f32.powf(db as f32 / 20.0);
    f.seek(SeekFrom::Start(0)).map_err(|e| e.to_string())?;
    let mut pos = 0u64;
    loop {
        let n = read_block(&mut f, &mut raw, &mut buf)?;
        if n == 0 {
            break;
        }
        for v in buf.iter_mut() {
            *v *= g;
        }
        lim.run(&mut buf, None);
        let bytes: Vec<u8> = buf.iter().flat_map(|v| v.to_le_bytes()).collect();
        f.seek(SeekFrom::Start(pos)).map_err(|e| e.to_string())?;
        f.write_all(&bytes).map_err(|e| e.to_string())?;
        pos += bytes.len() as u64;
    }
    Ok(db)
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
                ed: Default::default(),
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

    #[test]
    fn normalize_reaches_the_target_without_overs() {
        let n = SR as usize * 5;
        let v: Vec<f32> = (0..n)
            .flat_map(|i| {
                let x = 0.05 * (i as f32 * 997.0 * std::f32::consts::TAU / SR as f32).sin();
                [x, x]
            })
            .collect();
        let p = std::env::temp_dir().join(format!("matsuko-norm-{}.f32", std::process::id()));
        std::fs::write(
            &p,
            v.iter().flat_map(|x| x.to_le_bytes()).collect::<Vec<u8>>(),
        )
        .unwrap();
        let db = normalize_file(&p, -14.0, &AtomicBool::new(false)).unwrap();
        let b = std::fs::read(&p).unwrap();
        let _ = std::fs::remove_file(&p);
        let y: Vec<f32> = b
            .chunks_exact(4)
            .map(|c| f32::from_le_bytes([c[0], c[1], c[2], c[3]]))
            .collect();
        assert_eq!(y.len(), v.len());
        let mut m = crate::loud::Loudness::new();
        m.push(&y);
        let i = m.read().integrated;
        assert!(db > 10.0, "{db}");
        assert!((i + 14.0).abs() < 0.6, "{i}");
        let pk = y.iter().fold(0f32, |a, x| a.max(x.abs()));
        assert!(pk <= 10f32.powf(-1.0 / 20.0) + 1e-6);
    }
}
