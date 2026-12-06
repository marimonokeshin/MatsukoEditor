//! プラグインを音声エンジンのエフェクトの列に差す（docs/plugin-plan.md の段階 5-3）。
//!
//! - プレビュー：エフェクト（トラック・バスの id と、エフェクトの id）ごとに 1 つ作り、編集しても使い回す。
//!   使わなくなったものは少し置いてから閉じる（音のスレッドで閉じないように）
//! - 書き出し：毎回新しく作る（プレビューのものと取り合わない）
//! - 開く途中で落ちたら「開いている印」が残る。次に起動したとき、そのプラグインを止める（環境設定で解除できる）
//! - 開けなかったものは覚えておき、同じものを何度も開き直さない

use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

use matsuko_audio::fx::{ExtHandle, PlugRef};
use matsuko_audio::{Mix, SR};
use serde::Serialize;
use tauri::{AppHandle, Manager};

/// 開いている印・止めているものを置くフォルダー（アプリのデータ）
static DIR: OnceLock<PathBuf> = OnceLock::new();

fn marker() -> Option<PathBuf> {
    DIR.get().map(|d| d.join("plug-open.txt"))
}
fn blocked_file() -> Option<PathBuf> {
    DIR.get().map(|d| d.join("plug-blocked.json"))
}

/// 止めているプラグインの場所
pub fn blocked() -> Vec<String> {
    blocked_file()
        .and_then(|f| std::fs::read_to_string(f).ok())
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}
fn save_blocked(v: &[String]) {
    if let Some(f) = blocked_file() {
        let _ = std::fs::write(f, serde_json::to_string(v).unwrap_or_default());
    }
}

/// 起動したとき：前に開く途中で落ちたものがあれば止める
pub fn init(app: &AppHandle) {
    let Ok(d) = app.path().app_data_dir() else {
        return;
    };
    let _ = std::fs::create_dir_all(&d);
    let _ = DIR.set(d);
    if let Some(p) = marker().and_then(|m| matsuko_plug::fx::take_crashed(&m)) {
        log::warn!("前に開く途中で落ちたプラグインを止めます：{p}");
        let mut b = blocked();
        if !b.contains(&p) {
            b.push(p);
            save_blocked(&b);
        }
    }
}

/// 同じプラグインか（状態は見ない。状態は作るときだけ読み込む）
fn same(a: &PlugRef, b: &PlugRef) -> bool {
    a.fmt == b.fmt && a.path == b.path && a.pid == b.pid
}

#[derive(Default)]
struct Live {
    /// "トラックの id/エフェクトの id" → 作ったもの
    on: HashMap<String, (PlugRef, ExtHandle)>,
    /// 開けなかったもの（場所#id → 理由）
    failed: HashMap<String, String>,
    /// 使わなくなったもの（少し置いてから閉じる）
    retired: Vec<(Instant, ExtHandle)>,
}
fn live() -> &'static Mutex<Live> {
    static L: OnceLock<Mutex<Live>> = OnceLock::new();
    L.get_or_init(Default::default)
}
fn fail_key(r: &PlugRef) -> String {
    format!("{}#{}", r.path, r.pid)
}

fn open(r: &PlugRef) -> Result<ExtHandle, String> {
    if blocked().contains(&r.path) {
        return Err("落ちたことがあるため止めています".into());
    }
    matsuko_plug::fx::open_fx(r, SR as f64, marker().as_deref())
}

/// プレビュー用：作ったものを使い回して差す
pub fn attach_live(mix: &mut Mix) {
    let mut g = live().lock().unwrap();
    let mut used = HashSet::new();
    mix.attach(|owner, s| {
        let r = s.plug.as_ref()?;
        let key = format!("{owner}/{}", s.id);
        used.insert(key.clone());
        if let Some((old, h)) = g.on.get(&key) {
            if same(old, r) {
                return Some(h.clone());
            }
        }
        if g.failed.contains_key(&fail_key(r)) {
            return None;
        }
        match open(r) {
            Ok(h) => {
                if let Some((_, old)) = g.on.insert(key, (r.clone(), h.clone())) {
                    g.retired.push((Instant::now(), old));
                }
                Some(h)
            }
            Err(e) => {
                log::warn!("プラグインを開けません：{} {e}", r.path);
                g.failed.insert(fail_key(r), e);
                None
            }
        }
    });
    let gone: Vec<String> =
        g.on.keys()
            .filter(|k| !used.contains(*k))
            .cloned()
            .collect();
    for k in gone {
        if let Some((_, h)) = g.on.remove(&k) {
            g.retired.push((Instant::now(), h));
        }
    }
    // 音のスレッドが新しい列に移ったころに閉じる
    g.retired
        .retain(|(t, _)| t.elapsed() < Duration::from_secs(3));
}

/// 書き出し用：新しく作って差す。開けないものがあれば、その理由を返す
pub fn attach_fresh(mix: &mut Mix) -> Vec<String> {
    let mut errs = vec![];
    mix.attach(|_, s| {
        let r = s.plug.as_ref()?;
        match open(r) {
            Ok(h) => Some(h),
            Err(e) => {
                errs.push(format!("{}：{e}", r.path));
                None
            }
        }
    });
    errs
}

#[derive(Serialize)]
pub struct Status {
    /// 止めているプラグインの場所
    blocked: Vec<String>,
    /// 開けなかったもの（場所#id → 理由）
    failed: HashMap<String, String>,
}

/// 止めているもの・開けなかったもの
#[tauri::command]
pub fn plug_status() -> Status {
    Status {
        blocked: blocked(),
        failed: live().lock().unwrap().failed.clone(),
    }
}

/// 止めているものを解除する（開けなかったものも、もう一度試す）
#[tauri::command]
pub fn plug_unblock(path: String) {
    let mut b = blocked();
    b.retain(|p| p != &path);
    save_blocked(&b);
    live()
        .lock()
        .unwrap()
        .failed
        .retain(|k, _| !k.starts_with(&format!("{path}#")));
}
