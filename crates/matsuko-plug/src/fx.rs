//! プラグインを、音声エンジン（matsuko-audio）のエフェクトの列で鳴らす（段階 5-3）。
//!
//! - `open_fx`：model の中身（`PlugRef`）から作り、状態を読み込み、`ExtHandle` にする
//! - 開いている間は「開いている印」のファイルを置く。開く途中でアプリが落ちたら印が残るので、
//!   次に起動したときに `take_crashed` で見つけ、そのプラグインを止める
use crate::clap::Plugin;
use base64::Engine;
use matsuko_audio::fx::{ExtFx, ExtHandle, PlugRef};
use std::path::Path;

/// 1 回に処理するいちばん長いフレーム数（長いものは分けて渡す）
pub const MAX_BLOCK: usize = 1024;

/// 鳴らしているプラグイン 1 つ（左右交互の音を、左右に分けて渡す）
pub struct PlugFx {
    p: Plugin,
    l: Vec<f32>,
    r: Vec<f32>,
    /// 処理に失敗したら、そのあとは通すだけ
    broken: bool,
}

impl ExtFx for PlugFx {
    fn run(&mut self, buf: &mut [f32]) {
        if self.broken {
            return;
        }
        let n = buf.len() / 2;
        self.l.resize(n, 0.0);
        self.r.resize(n, 0.0);
        for i in 0..n {
            self.l[i] = buf[i * 2];
            self.r[i] = buf[i * 2 + 1];
        }
        if !self.p.process(&mut self.l, &mut self.r) {
            self.broken = true;
            return;
        }
        for i in 0..n {
            buf[i * 2] = self.l[i];
            buf[i * 2 + 1] = self.r[i];
        }
    }
    fn reset(&mut self) {
        self.p.reset();
    }
}

impl PlugFx {
    pub fn plugin(&mut self) -> &mut Plugin {
        &mut self.p
    }
}

/// 作って、状態を読み込む。marker があれば、開いている間だけ印を置く
pub fn open_fx(r: &PlugRef, rate: f64, marker: Option<&Path>) -> Result<ExtHandle, String> {
    if r.fmt != "clap" {
        return Err(format!("{} はまだ鳴らせません", r.fmt));
    }
    if let Some(m) = marker {
        let _ = std::fs::write(m, &r.path);
    }
    let res: Result<Plugin, String> = (|| {
        let mut p = Plugin::open(Path::new(&r.path), &r.pid, rate, MAX_BLOCK)?;
        if !r.st.is_empty() {
            if let Ok(b) = base64::engine::general_purpose::STANDARD.decode(&r.st) {
                p.load_state(&b);
            }
        }
        Ok(p)
    })();
    if let Some(m) = marker {
        let _ = std::fs::remove_file(m);
    }
    let p = res?;
    Ok(ExtHandle::new(PlugFx {
        p,
        l: Vec::with_capacity(MAX_BLOCK),
        r: Vec::with_capacity(MAX_BLOCK),
        broken: false,
    }))
}

/// 状態を base64 にする
pub fn state_b64(p: &Plugin) -> Option<String> {
    p.save_state()
        .map(|b| base64::engine::general_purpose::STANDARD.encode(b))
}

/// 前に開く途中で落ちたプラグインの場所（印があれば読み、印は消す）
pub fn take_crashed(marker: &Path) -> Option<String> {
    let s = std::fs::read_to_string(marker).ok()?;
    let _ = std::fs::remove_file(marker);
    let s = s.trim().to_string();
    (!s.is_empty()).then_some(s)
}
