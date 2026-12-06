//! プラグインを、音声エンジン（matsuko-audio）のエフェクトの列で鳴らす（段階 5-3・5-4）。
//!
//! - `open_fx`：model の中身（`PlugRef`）から作り、状態を読み込み、画面で変えたパラメーター（pv）を渡して、
//!   `ExtHandle`（音のスレッドで鳴らすもの）と `Ctl`（主なスレッドから操作するもの）にする
//! - パラメーターの変更は `Ctl::set` で列に積み、音のスレッドが次の処理の前に受け取る（音のスレッドを待たせない）
//! - 開いている間は「開いている印」のファイルを置く。開く途中でアプリが落ちたら印が残るので、
//!   次に起動したときに `take_crashed` で見つけ、そのプラグインを止める
use crate::clap::{Peek, Plugin};
use crate::ParamInfo;
use base64::Engine;
use matsuko_audio::fx::{ExtFx, ExtHandle, PlugRef};
use std::path::Path;
use std::sync::{Arc, Mutex};

/// 1 回に処理するいちばん長いフレーム数（長いものは分けて渡す）
pub const MAX_BLOCK: usize = 1024;

/// 主なスレッドから操作するもの
pub struct Ctl {
    /// パラメーターの一覧（開いたときのもの）
    pub params: Vec<ParamInfo>,
    /// 音のスレッドへ渡すパラメーターの変更
    queue: Mutex<Vec<(u32, f64)>>,
    /// 値と文字を読むもの（プラグインを閉じたら None）
    peek: Mutex<Option<Peek>>,
}

impl Ctl {
    /// パラメーターを変える（次の処理で渡す）
    pub fn set(&self, id: u32, v: f64) {
        let mut q = self.queue.lock().unwrap();
        if let Some(x) = q.iter_mut().find(|x| x.0 == id) {
            x.1 = v;
        } else {
            q.push((id, v));
        }
    }
    /// 今の値（まだ渡していない変更があれば、そちら）
    pub fn value(&self, id: u32) -> Option<f64> {
        if let Some(x) = self.queue.lock().unwrap().iter().find(|x| x.0 == id) {
            return Some(x.1);
        }
        self.peek.lock().unwrap().as_ref()?.value(id)
    }
    /// 値をプラグインの表し方の文字に
    pub fn text(&self, id: u32, v: f64) -> Option<String> {
        self.peek.lock().unwrap().as_ref()?.text(id, v)
    }
    /// 初期値
    pub fn default_of(&self, id: u32) -> Option<f64> {
        self.params.iter().find(|p| p.id == id).map(|p| p.def)
    }
}

/// 鳴らしているプラグイン 1 つ（左右交互の音を、左右に分けて渡す）
pub struct PlugFx {
    p: Plugin,
    ctl: Arc<Ctl>,
    l: Vec<f32>,
    r: Vec<f32>,
    /// 処理に失敗したら、そのあとは通すだけ
    broken: bool,
}

impl Drop for PlugFx {
    fn drop(&mut self) {
        // プラグインを閉じる前に、主なスレッドから読めないようにする
        *self.ctl.peek.lock().unwrap() = None;
    }
}

impl ExtFx for PlugFx {
    fn run(&mut self, buf: &mut [f32]) {
        if self.broken {
            return;
        }
        if let Ok(mut q) = self.ctl.queue.try_lock() {
            for (id, v) in q.drain(..) {
                self.p.set_param(id, v);
            }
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

/// 作って、状態を読み込み、pv を渡す。marker があれば、開いている間だけ印を置く
pub fn open_fx(
    r: &PlugRef,
    rate: f64,
    marker: Option<&Path>,
) -> Result<(ExtHandle, Arc<Ctl>), String> {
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
        for &(id, v) in &r.pv {
            p.set_param(id, v);
        }
        p.flush_params();
        Ok(p)
    })();
    if let Some(m) = marker {
        let _ = std::fs::remove_file(m);
    }
    let p = res?;
    let ctl = Arc::new(Ctl {
        params: p.params(),
        queue: Mutex::new(vec![]),
        peek: Mutex::new(Some(p.peek())),
    });
    let h = ExtHandle::new(PlugFx {
        p,
        ctl: ctl.clone(),
        l: Vec::with_capacity(MAX_BLOCK),
        r: Vec::with_capacity(MAX_BLOCK),
        broken: false,
    });
    Ok((h, ctl))
}

/// 前と今の pv の違いを、変更の列にする（なくなったものは初期値に戻す）
pub fn pv_changes(ctl: &Ctl, old: &[(u32, f64)], new: &[(u32, f64)]) -> Vec<(u32, f64)> {
    let mut out: Vec<(u32, f64)> = new.iter().filter(|x| !old.contains(x)).copied().collect();
    for (id, _) in old {
        if !new.iter().any(|x| x.0 == *id) {
            if let Some(d) = ctl.default_of(*id) {
                out.push((*id, d));
            }
        }
    }
    out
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
