//! 音声エンジンの結合テスト：FFmpeg で素材をキャッシュにし、混ぜて、書き出しの手順（AAC にするだけ）まで通す。
//! FFmpeg が見つからなければ（MATSUKO_FFMPEG_DIR か PATH）、何もせずに通す。

use std::path::PathBuf;
use std::process::Command;
use std::sync::atomic::AtomicBool;
use std::sync::Arc;

use matsuko_audio::{decode, render, Mix, Pcm, SR};
use matsuko_core::export::{Fps, Settings};
use matsuko_core::model::{Clip, ClipType, Media, Project, Track, TrackKind};

fn tool(name: &str) -> Option<PathBuf> {
    let file = format!("{name}{}", std::env::consts::EXE_SUFFIX);
    let p = match std::env::var_os("MATSUKO_FFMPEG_DIR") {
        Some(d) => PathBuf::from(d).join(&file),
        None => PathBuf::from(&file),
    };
    Command::new(&p)
        .arg("-version")
        .output()
        .ok()
        .filter(|o| o.status.success())
        .map(|_| p)
}

fn rms(b: &[u8], t0: f64, t1: f64) -> f64 {
    let (a, z) = ((t0 * SR as f64) as usize * 8, (t1 * SR as f64) as usize * 8);
    let v: Vec<f64> = b[a..z]
        .chunks_exact(4)
        .map(|c| f32::from_le_bytes([c[0], c[1], c[2], c[3]]) as f64)
        .collect();
    (v.iter().map(|x| x * x).sum::<f64>() / v.len() as f64).sqrt()
}

#[test]
fn decodes_mixes_and_encodes() {
    let (Some(ffmpeg), Some(ffprobe)) = (tool("ffmpeg"), tool("ffprobe")) else {
        return;
    };
    let work = std::env::temp_dir().join(format!("matsuko-audio-it-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&work);
    std::fs::create_dir_all(&work).unwrap();
    // 44.1kHz・モノラルの 3 秒のサイン波（エンジンは 48kHz・ステレオにする）
    let src = work.join("tone.wav");
    let o = Command::new(&ffmpeg)
        .args([
            "-hide_banner",
            "-v",
            "error",
            "-y",
            "-f",
            "lavfi",
            "-i",
            "sine=frequency=440:sample_rate=44100:duration=3",
            "-ac",
            "1",
        ])
        .arg(&src)
        .output()
        .unwrap();
    assert!(o.status.success());
    let cache = work.join("pcm");
    let c = decode::ensure(
        || Command::new(&ffmpeg),
        &cache,
        &src,
        &AtomicBool::new(false),
    )
    .unwrap();
    let pcm = Arc::new(Pcm::open(&c).unwrap());
    assert!(
        (pcm.frames() as i64 - 3 * SR as i64).abs() < 100,
        "{}",
        pcm.frames()
    );
    // 2 回目はキャッシュを使う
    assert_eq!(
        decode::ensure(
            || panic!("作り直さない"),
            &cache,
            &src,
            &AtomicBool::new(false)
        )
        .unwrap(),
        c
    );

    let mut p = Project::default();
    p.tracks.push(Track {
        id: "A1".into(),
        kind: TrackKind::Audio,
        h: 40.0,
        ..Default::default()
    });
    p.media.push(Media {
        id: "m".into(),
        k: "音声".into(),
        d: 3.0,
        file: 1,
        path: Some(src.to_string_lossy().into()),
        ..Default::default()
    });
    // 1 秒目から、速さ 2 倍で 1 秒（素材の 0〜2 秒）
    p.clips.push(Clip {
        id: "a".into(),
        tr: "A1".into(),
        kind: ClipType::Media,
        start: 1.0,
        src_in: 0.0,
        src_out: 1.0,
        rate: Some(2.0),
        m: Some("m".into()),
        ..Default::default()
    });
    let mix = Arc::new(Mix::build(&p, |_, _| Some(pcm.clone())));
    let raw = work.join("mix.f32");
    render::render_file(mix, 0.0, 3.0, &raw, &AtomicBool::new(false), |_| {}).unwrap();
    let b = std::fs::read(&raw).unwrap();
    assert_eq!(b.len(), 3 * SR as usize * 8);
    assert!(rms(&b, 0.0, 0.9) < 1e-6);
    let r = rms(&b, 1.1, 1.9);
    // lavfi の sine は振幅 1/8。モノラルは左右に −3 dB ずつ分ける（今までの書き出しと同じ）
    assert!((r - 0.125 / 2.0).abs() < 0.01, "{r}");
    assert!(rms(&b, 2.1, 3.0) < 1e-6);

    let st = Settings {
        width: 640,
        height: 360,
        fps: Fps::parse("30 fps"),
        from: 0.0,
        to: 3.0,
        audio_only: true,
        video_bitrate: 1_000_000,
        audio_bitrate: 128_000,
        audio_rate: 44_100,
        luts: Default::default(),
        decos: Default::default(),
        mask_dir: Default::default(),
        audio_pcm: Some(raw.clone()),
    };
    let out = work.join("out.m4a");
    matsuko_core::run::export(
        &ffmpeg,
        &p,
        &[],
        &st,
        &work.join("w"),
        &out,
        &[],
        &AtomicBool::new(false),
        |_| {},
    )
    .unwrap();
    let o = Command::new(&ffprobe)
        .args([
            "-v",
            "error",
            "-show_entries",
            "stream=sample_rate,channels:format=duration",
            "-of",
            "default=nw=1",
        ])
        .arg(&out)
        .output()
        .unwrap();
    let s = String::from_utf8_lossy(&o.stdout);
    assert!(
        s.contains("sample_rate=44100") && s.contains("channels=2"),
        "{s}"
    );
    let d: f64 = s
        .lines()
        .find_map(|l| l.strip_prefix("duration="))
        .unwrap()
        .parse()
        .unwrap();
    assert!((d - 3.0).abs() < 0.1, "{d}");
    let _ = std::fs::remove_dir_all(&work);
}
