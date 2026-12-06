//! Matsuko Editor のプラグインのホスト（段階 5。計画は docs/plugin-plan.md）。
//!
//! - CLAP：`clap` モジュール（開く・処理・パラメーター・遅れ・状態）
//! - VST3：`vst3` モジュール（同じこと）
//! - 音声エンジンのエフェクトの列で鳴らす：`fx` モジュール
//! - 検索の結果（`Info`）は、アプリが別プロセスで作って JSON で受け取る（`scan_json`）
use serde::{Deserialize, Serialize};
use std::path::Path;

pub mod clap;
pub mod fx;
pub mod vst3;

/// プラグインの説明（検索の結果）
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Info {
    /// clap・vst3
    pub format: String,
    /// ファイルの場所
    pub path: String,
    /// プラグインの id（CLAP は文字の id、VST3 はクラスの id の 16 進 32 文字）
    pub id: String,
    pub name: String,
    pub vendor: String,
    pub version: String,
    /// 種類（CLAP の features：audio-effect・instrument など）
    pub features: Vec<String>,
}

/// パラメーターの説明
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct ParamInfo {
    pub id: u32,
    pub name: String,
    /// まとまりの名前（"Filter/Low" など）
    pub module: String,
    pub min: f64,
    pub max: f64,
    pub def: f64,
    /// とびとびの値
    pub stepped: bool,
    /// オートメーションできる
    pub automatable: bool,
    pub readonly: bool,
}

/// プラグインのファイル 1 つを調べて、結果を JSON の文字にする（別プロセスの中で呼ぶ）。
/// {"ok": true, "list": [...]} か {"ok": false, "error": "..."}
pub fn scan_json(path: &Path) -> String {
    let r = match path
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase())
    {
        Some(e) if e == "clap" => clap::scan(path),
        Some(e) if e == "vst3" => vst3::scan(path),
        _ => Err("対応していない形式です".into()),
    };
    match r {
        Ok(list) => serde_json::json!({"ok": true, "list": list}).to_string(),
        Err(e) => serde_json::json!({"ok": false, "error": e}).to_string(),
    }
}

/// プラグインの画面（段階 5-7）から返ってくるもの。プラグインの呼び戻しが書き、アプリが読む
#[derive(Default)]
pub struct Edits {
    /// 画面で変えたパラメーター（id, 値。値は ParamInfo の最小〜最大）
    params: std::sync::Mutex<Vec<(u32, f64)>>,
    /// 画面の大きさを変えてほしい（幅, 高さ）
    pub resize: std::sync::Mutex<Option<(u32, u32)>>,
    /// プラグインが自分で画面を閉じた
    pub closed: std::sync::atomic::AtomicBool,
    /// 止まっているときに、変更を受け取ってほしい（CLAP の request_flush）
    pub flush: std::sync::atomic::AtomicBool,
    /// 主なスレッドで呼んでほしい（CLAP の request_callback）
    pub callback: std::sync::atomic::AtomicBool,
}

impl Edits {
    fn put(v: &mut Vec<(u32, f64)>, id: u32, x: f64) {
        match v.iter_mut().find(|e| e.0 == id) {
            Some(e) => e.1 = x,
            None => v.push((id, x)),
        }
    }
    /// 主なスレッドから
    pub fn push(&self, id: u32, v: f64) {
        Self::put(&mut self.params.lock().unwrap(), id, v);
    }
    /// 音のスレッドから（待たない。取れなければ捨てる）
    pub fn try_push(&self, id: u32, v: f64) {
        if let Ok(mut l) = self.params.try_lock() {
            Self::put(&mut l, id, v);
        }
    }
    /// たまった変更を取り出す
    pub fn take(&self) -> Vec<(u32, f64)> {
        std::mem::take(&mut *self.params.lock().unwrap())
    }
}

/// プラグインの画面を入れる、アプリの窓
#[derive(Debug, Clone, Copy)]
pub enum Parent {
    Win32(*mut std::ffi::c_void),
    Cocoa(*mut std::ffi::c_void),
    X11(u64),
}

/// プラグインの画面（すべて主なスレッドから呼ぶ。プラグインを閉じる前に close する）
pub trait Gui: Send {
    /// 窓の中に開いて、大きさ（幅, 高さ）を返す。scale は画面の拡大率（Windows）
    fn open(&mut self, parent: Parent, scale: f64) -> Result<(u32, u32), String>;
    /// 大きさを変えられるか
    fn resizable(&self) -> bool;
    /// 大きさを変える（プラグインが合わせた大きさを返す）
    fn set_size(&mut self, w: u32, h: u32) -> Option<(u32, u32)>;
    /// 閉じる
    fn close(&mut self);
    /// 開いている間ときどき呼ぶ（主なスレッドでの頼みに応える）
    fn tick(&self) {}
}
