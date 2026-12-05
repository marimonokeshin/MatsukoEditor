//! 素材を FFmpeg で 48kHz・ステレオ・f32 にして、キャッシュのフォルダーに置く。
//! 名前は「素材のパス・大きさ・更新時刻」から作るので、素材を差し替えると作り直す。

use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::time::Duration;

use crate::pcm::SR;

/// 64 ビットの FNV-1a（版をまたいでも変わらない名前にするため）
fn fnv(bytes: &[u8], mut h: u64) -> u64 {
    for b in bytes {
        h ^= *b as u64;
        h = h.wrapping_mul(0x100000001b3);
    }
    h
}

/// 素材のキャッシュのファイル名
pub fn cache_path(dir: &Path, src: &Path) -> PathBuf {
    let mut h = fnv(src.to_string_lossy().as_bytes(), 0xcbf29ce484222325);
    if let Ok(m) = std::fs::metadata(src) {
        h = fnv(&m.len().to_le_bytes(), h);
        if let Ok(t) = m.modified() {
            if let Ok(d) = t.duration_since(std::time::UNIX_EPOCH) {
                h = fnv(&d.as_nanos().to_le_bytes(), h);
            }
        }
    }
    dir.join(format!("{h:016x}.f32"))
}

/// `ffmpeg` は FFmpeg を動かす命令（引数はまだ付けない。Windows で窓を出さない設定などは呼ぶ側で）
pub fn decode(
    mut ffmpeg: Command,
    src: &Path,
    dst: &Path,
    cancel: &AtomicBool,
) -> Result<(), String> {
    static SEQ: AtomicU64 = AtomicU64::new(0);
    if let Some(d) = dst.parent() {
        std::fs::create_dir_all(d)
            .map_err(|e| format!("キャッシュのフォルダーを作れませんでした：{e}"))?;
    }
    let part = dst.with_extension(format!(
        "part{}_{}",
        std::process::id(),
        SEQ.fetch_add(1, Ordering::Relaxed)
    ));
    let mut child = ffmpeg
        .args(["-hide_banner", "-nostdin", "-y", "-v", "error", "-i"])
        .arg(src)
        .args(["-vn", "-ac", "2", "-ar", &SR.to_string(), "-f", "f32le"])
        .arg(&part)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("FFmpeg を動かせませんでした：{e}"))?;
    let mut err = child.stderr.take();
    let reader = std::thread::spawn(move || {
        let mut s = String::new();
        if let Some(e) = err.as_mut() {
            let _ = e.read_to_string(&mut s);
        }
        s
    });
    let status = loop {
        if cancel.load(Ordering::Relaxed) {
            let _ = child.kill();
            let _ = child.wait();
            let _ = std::fs::remove_file(&part);
            return Err("中止しました".into());
        }
        match child.try_wait() {
            Ok(Some(s)) => break s,
            Ok(None) => std::thread::sleep(Duration::from_millis(20)),
            Err(e) => return Err(e.to_string()),
        }
    };
    let msg = reader.join().unwrap_or_default();
    if !status.success() {
        let _ = std::fs::remove_file(&part);
        let last = msg.lines().last().unwrap_or("").to_string();
        return Err(format!("音声を読めませんでした：{last}"));
    }
    std::fs::rename(&part, dst).map_err(|e| {
        let _ = std::fs::remove_file(&part);
        e.to_string()
    })
}

/// キャッシュがなければ作って、そのパスを返す
pub fn ensure(
    ffmpeg: impl FnOnce() -> Command,
    dir: &Path,
    src: &Path,
    cancel: &AtomicBool,
) -> Result<PathBuf, String> {
    let dst = cache_path(dir, src);
    if dst.is_file() {
        return Ok(dst);
    }
    decode(ffmpeg(), src, &dst, cancel)?;
    Ok(dst)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cache_name_depends_on_the_path() {
        let d = Path::new("/c");
        let a = cache_path(d, Path::new("/no/such/a.wav"));
        let b = cache_path(d, Path::new("/no/such/b.wav"));
        assert_ne!(a, b);
        assert_eq!(a, cache_path(d, Path::new("/no/such/a.wav")));
        assert!(a.to_string_lossy().ends_with(".f32"));
    }
}
