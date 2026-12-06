//! プラグインを、音声エンジン（matsuko-audio）のエフェクトの列で鳴らす（段階 5-3・5-4）。
//!
//! - `open_fx`：model の中身（`PlugRef`）から作り、状態を読み込み、画面で変えたパラメーター（pv）を渡して、
//!   `ExtHandle`（音のスレッドで鳴らすもの）と `Ctl`（主なスレッドから操作するもの）にする
//! - パラメーターの変更は `Ctl::set` で列に積み、音のスレッドが次の処理の前に受け取る（音のスレッドを待たせない）
//! - オートメーション（pa）は `Ctl::set_auto` で差し替え、音のスレッドが区間の頭の値を渡す
//! - 開いている間は「開いている印」のファイルを置く。開く途中でアプリが落ちたら印が残るので、
//!   次に起動したときに `take_crashed` で見つけ、そのプラグインを止める
//! - CLAP と VST3 は、同じ形（`Inst`・`Look`）にそろえて扱う
use crate::{Edits, Gui, ParamInfo, Parent};
use base64::Engine;
use matsuko_audio::fx::{ExtFx, ExtHandle, PlugRef};
use matsuko_core::keyframes::{interp, Kf};
use std::path::Path;
use std::sync::{Arc, Mutex};

/// 1 回に処理するいちばん長いフレーム数（長いものは分けて渡す）
pub const MAX_BLOCK: usize = 1024;

/// 音のスレッドで使うもの（作ったプラグイン）
pub trait Inst: Send {
    fn set_param(&mut self, id: u32, v: f64);
    fn process(&mut self, l: &mut [f32], r: &mut [f32]) -> bool;
    fn reset(&mut self);
    /// 止まっているときの頼みに応える（主なスレッドから。処理とは同時に呼ばない）
    fn idle(&mut self) {}
}
/// 主なスレッドから値と文字を読むもの
pub trait Look: Send {
    fn value(&self, id: u32) -> Option<f64>;
    fn text(&self, id: u32, v: f64) -> Option<String>;
    /// 主なスレッドで値を変えたことを知らせる（VST3 の操作のクラス）
    fn set(&self, _id: u32, _v: f64) {}
    /// 状態
    fn state(&self) -> Option<Vec<u8>>;
    /// 画面
    fn gui(&self) -> Option<Box<dyn Gui>>;
}

macro_rules! inst {
    ($m:ident) => {
        impl Inst for crate::$m::Plugin {
            fn set_param(&mut self, id: u32, v: f64) {
                crate::$m::Plugin::set_param(self, id, v)
            }
            fn process(&mut self, l: &mut [f32], r: &mut [f32]) -> bool {
                crate::$m::Plugin::process(self, l, r)
            }
            fn reset(&mut self) {
                crate::$m::Plugin::reset(self)
            }
            fn idle(&mut self) {
                crate::$m::Plugin::idle(self)
            }
        }
    };
}

inst!(clap);
inst!(vst3);

impl Look for crate::clap::Peek {
    fn value(&self, id: u32) -> Option<f64> {
        crate::clap::Peek::value(self, id)
    }
    fn text(&self, id: u32, v: f64) -> Option<String> {
        crate::clap::Peek::text(self, id, v)
    }
    fn state(&self) -> Option<Vec<u8>> {
        crate::clap::Peek::state(self)
    }
    fn gui(&self) -> Option<Box<dyn Gui>> {
        crate::clap::Peek::gui(self).map(|g| Box::new(g) as Box<dyn Gui>)
    }
}
impl Look for crate::vst3::Peek {
    fn value(&self, id: u32) -> Option<f64> {
        crate::vst3::Peek::value(self, id)
    }
    fn text(&self, id: u32, v: f64) -> Option<String> {
        crate::vst3::Peek::text(self, id, v)
    }
    fn set(&self, id: u32, v: f64) {
        crate::vst3::Peek::set(self, id, v)
    }
    fn state(&self) -> Option<Vec<u8>> {
        crate::vst3::Peek::state(self)
    }
    fn gui(&self) -> Option<Box<dyn Gui>> {
        crate::vst3::Peek::gui(self).map(|g| Box::new(g) as Box<dyn Gui>)
    }
}

/// 主なスレッドから操作するもの
pub struct Ctl {
    /// パラメーターの一覧（開いたときのもの）
    pub params: Vec<ParamInfo>,
    /// 遅れ（サンプル。開いたときのもの）
    pub latency: u32,
    /// 音のスレッドへ渡すパラメーターの変更
    queue: Mutex<Vec<(u32, f64)>>,
    /// 値と文字を読むもの（プラグインを閉じたら None）
    peek: Mutex<Option<Box<dyn Look>>>,
    /// オートメーション（音のスレッドは、変わったときだけ受け取る）
    auto: Mutex<Arc<Auto>>,
    /// プラグインの画面からの変更・頼み
    edits: Arc<Edits>,
    /// 開いている画面
    gui: Mutex<Option<Box<dyn Gui>>>,
}

/// 画面を開いている間に、ときどき見るもの
#[derive(Debug, Default, PartialEq)]
pub struct GuiTick {
    /// 大きさを変えてほしい
    pub resize: Option<(u32, u32)>,
    /// プラグインが自分で閉じた
    pub closed: bool,
}

/// パラメーターのオートメーション：(id, 最小, 最大, とびとび, 点の列。値は割合 0〜1)
type Auto = Vec<(u32, f64, f64, bool, Vec<Kf>)>;

impl Ctl {
    /// パラメーターを変える（次の処理で渡す）
    pub fn set(&self, id: u32, v: f64) {
        if let Some(p) = self.peek.lock().unwrap().as_ref() {
            p.set(id, v);
        }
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
    /// オートメーションを差し替える（PlugRef の pa）
    pub fn set_auto(&self, pa: &[(u32, Vec<Kf>)]) {
        let a: Auto = pa
            .iter()
            .filter_map(|(id, l)| {
                let p = self.params.iter().find(|p| p.id == *id)?;
                Some((*id, p.min, p.max, p.stepped, l.clone()))
            })
            .collect();
        *self.auto.lock().unwrap() = Arc::new(a);
    }
    /// 初期値
    pub fn default_of(&self, id: u32) -> Option<f64> {
        self.params.iter().find(|p| p.id == id).map(|p| p.def)
    }

    /* ---- 画面（段階 5-7。すべて主なスレッドから） ---- */

    /// 画面を開く（窓の中に入れる）。大きさを返す
    pub fn gui_open(&self, parent: Parent, scale: f64) -> Result<(u32, u32), String> {
        self.gui_close();
        let mut g = self
            .peek
            .lock()
            .unwrap()
            .as_ref()
            .ok_or("プラグインを閉じています")?
            .gui()
            .ok_or("このプラグインには画面がありません")?;
        let sz = g.open(parent, scale)?;
        self.edits
            .closed
            .store(false, std::sync::atomic::Ordering::Relaxed);
        *self.gui.lock().unwrap() = Some(g);
        Ok(sz)
    }
    pub fn gui_is_open(&self) -> bool {
        self.gui.lock().unwrap().is_some()
    }
    pub fn gui_close(&self) {
        if let Some(mut g) = self.gui.lock().unwrap().take() {
            g.close();
        }
    }
    pub fn gui_resizable(&self) -> bool {
        self.gui
            .lock()
            .unwrap()
            .as_ref()
            .is_some_and(|g| g.resizable())
    }
    pub fn gui_set_size(&self, w: u32, h: u32) -> Option<(u32, u32)> {
        self.gui.lock().unwrap().as_mut()?.set_size(w, h)
    }
    /// ときどき呼ぶ：プラグインの頼みに応え、大きさの頼みと、閉じたかを返す
    pub fn gui_tick(&self) -> GuiTick {
        if let Some(g) = self.gui.lock().unwrap().as_ref() {
            g.tick();
        }
        GuiTick {
            resize: self.edits.resize.lock().unwrap().take(),
            closed: self
                .edits
                .closed
                .swap(false, std::sync::atomic::Ordering::Relaxed),
        }
    }
    /// 画面で変えたパラメーターを取り出す（処理にも渡す）
    pub fn take_edits(&self) -> Vec<(u32, f64)> {
        let l = self.edits.take();
        for &(id, v) in &l {
            self.set(id, v);
        }
        l
    }
    /// 止まっているときに、プラグインが変更を渡したがっている（ExtFx::idle を呼んでほしい）
    pub fn wants_idle(&self) -> bool {
        self.edits.flush.load(std::sync::atomic::Ordering::Relaxed)
            || self
                .edits
                .callback
                .load(std::sync::atomic::Ordering::Relaxed)
    }
    /// 今の状態（base64）
    pub fn state_b64(&self) -> Option<String> {
        let b = self.peek.lock().unwrap().as_ref()?.state()?;
        Some(base64::engine::general_purpose::STANDARD.encode(b))
    }
}

/// 鳴らしているプラグイン 1 つ（左右交互の音を、左右に分けて渡す）
pub struct PlugFx {
    p: Box<dyn Inst>,
    ctl: Arc<Ctl>,
    l: Vec<f32>,
    r: Vec<f32>,
    /// 処理に失敗したら、そのあとは通すだけ
    broken: bool,
    /// いま使っているオートメーションと、最後に渡した値
    auto: Arc<Auto>,
    sent: Vec<(u32, f64)>,
}

impl Drop for PlugFx {
    fn drop(&mut self) {
        // プラグインを閉じる前に、画面を閉じ、主なスレッドから読めないようにする
        self.ctl.gui_close();
        *self.ctl.peek.lock().unwrap() = None;
    }
}

impl ExtFx for PlugFx {
    fn run(&mut self, buf: &mut [f32], t: f64) {
        if self.broken {
            return;
        }
        if let Ok(mut q) = self.ctl.queue.try_lock() {
            for (id, v) in q.drain(..) {
                self.p.set_param(id, v);
            }
        }
        if let Ok(a) = self.ctl.auto.try_lock() {
            if !Arc::ptr_eq(&a, &self.auto) {
                self.auto = a.clone();
                self.sent.clear();
            }
        }
        // オートメーション：この区間の頭の値を渡す（変わったときだけ）
        for (id, lo, hi, stepped, l) in self.auto.iter() {
            let mut v = lo + interp(l, t).clamp(0.0, 1.0) * (hi - lo);
            if *stepped {
                v = v.round();
            }
            match self.sent.iter_mut().find(|x| x.0 == *id) {
                Some(x) if (x.1 - v).abs() < 1e-9 => continue,
                Some(x) => x.1 = v,
                None => self.sent.push((*id, v)),
            }
            self.p.set_param(*id, v);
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
    fn idle(&mut self) {
        self.p.idle();
    }
}

/// 作って、状態を読み込み、pv を渡す。marker があれば、開いている間だけ印を置く
pub fn open_fx(
    r: &PlugRef,
    rate: f64,
    marker: Option<&Path>,
) -> Result<(ExtHandle, Arc<Ctl>), String> {
    if r.fmt != "clap" && r.fmt != "vst3" {
        return Err(format!("{} は鳴らせません", r.fmt));
    }
    if let Some(m) = marker {
        let _ = std::fs::write(m, &r.path);
    }
    let st = if r.st.is_empty() {
        None
    } else {
        base64::engine::general_purpose::STANDARD.decode(&r.st).ok()
    };
    // 作って、状態を読み込み、pv を渡す（CLAP・VST3 で同じ手順）
    macro_rules! build {
        ($m:ident) => {{
            let mut p = crate::$m::Plugin::open(Path::new(&r.path), &r.pid, rate, MAX_BLOCK)?;
            if let Some(b) = &st {
                p.load_state(b);
            }
            for &(id, v) in &r.pv {
                p.set_param(id, v);
            }
            p.flush_params();
            let (params, latency, edits) = (p.params(), p.latency(), p.edits());
            let look: Box<dyn Look> = Box::new(p.peek());
            let inst: Box<dyn Inst> = Box::new(p);
            Ok((inst, look, params, latency, edits))
        }};
    }
    type Built = (
        Box<dyn Inst>,
        Box<dyn Look>,
        Vec<ParamInfo>,
        u32,
        Arc<Edits>,
    );
    let res: Result<Built, String> = (|| {
        if r.fmt == "vst3" {
            build!(vst3)
        } else {
            build!(clap)
        }
    })();
    if let Some(m) = marker {
        let _ = std::fs::remove_file(m);
    }
    let (p, look, params, latency, edits) = res?;
    let ctl = Arc::new(Ctl {
        params,
        latency,
        queue: Mutex::new(vec![]),
        auto: Mutex::new(Arc::new(vec![])),
        peek: Mutex::new(Some(look)),
        edits,
        gui: Mutex::new(None),
    });
    let h = ExtHandle::new(PlugFx {
        p,
        ctl: ctl.clone(),
        l: Vec::with_capacity(MAX_BLOCK),
        r: Vec::with_capacity(MAX_BLOCK),
        broken: false,
        auto: Arc::new(vec![]),
        sent: vec![],
    });
    ctl.set_auto(&r.pa);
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

/// オートメーションをやめたパラメーターを、pv の値（なければ初期値）に戻す変更の列
pub fn pa_released(
    ctl: &Ctl,
    old: &[(u32, Vec<Kf>)],
    new: &[(u32, Vec<Kf>)],
    pv: &[(u32, f64)],
) -> Vec<(u32, f64)> {
    old.iter()
        .filter(|(id, _)| !new.iter().any(|x| x.0 == *id))
        .filter_map(|(id, _)| {
            let v = pv.iter().find(|x| x.0 == *id).map(|x| x.1);
            Some((*id, v.or_else(|| ctl.default_of(*id))?))
        })
        .collect()
}

/// 状態を base64 にする
pub fn state_b64(p: &crate::clap::Plugin) -> Option<String> {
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
