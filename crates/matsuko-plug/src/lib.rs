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
