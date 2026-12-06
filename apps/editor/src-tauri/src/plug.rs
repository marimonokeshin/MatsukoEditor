//! プラグインを音声エンジンのエフェクトの列に差す（docs/plugin-plan.md の段階 5-3）。
//!
//! - プレビュー：エフェクト（トラック・バスの id と、エフェクトの id）ごとに 1 つ作り、編集しても使い回す。
//!   使わなくなったものは少し置いてから閉じる（音のスレッドで閉じないように）
//! - 書き出し：毎回新しく作る（プレビューのものと取り合わない）
//! - 開く途中で落ちたら「開いている印」が残る。次に起動したとき、そのプラグインを止める（環境設定で解除できる）
//! - 開けなかったものは覚えておき、同じものを何度も開き直さない
//! - パラメーター（段階 5-4）：画面は plug_params で一覧と値を読む。変えた値はプロジェクトの pv に入り、
//!   作り直さずに違いだけを渡す

use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

use matsuko_audio::fx::{ExtHandle, PlugRef};
use matsuko_audio::{Mix, SR};
use matsuko_plug::fx::Ctl;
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
    on: HashMap<String, (PlugRef, ExtHandle, Arc<Ctl>)>,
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

fn open(r: &PlugRef) -> Result<(ExtHandle, Arc<Ctl>), String> {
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
        if let Some((old, h, ctl)) = g.on.get_mut(&key) {
            if same(old, r) {
                // 画面で変えたパラメーターだけを渡す
                if old.pv != r.pv {
                    for (id, v) in matsuko_plug::fx::pv_changes(ctl, &old.pv, &r.pv) {
                        ctl.set(id, v);
                    }
                    old.pv = r.pv.clone();
                }
                // オートメーション：差し替え、やめたものは pv（なければ初期値）に戻す
                if old.pa != r.pa {
                    ctl.set_auto(&r.pa);
                    for (id, v) in matsuko_plug::fx::pa_released(ctl, &old.pa, &r.pa, &r.pv) {
                        ctl.set(id, v);
                    }
                    old.pa = r.pa.clone();
                }
                return Some((h.clone(), ctl.latency));
            }
        }
        if g.failed.contains_key(&fail_key(r)) {
            return None;
        }
        match open(r) {
            Ok((h, ctl)) => {
                let lat = ctl.latency;
                if let Some((_, old, _)) = g.on.insert(key, (r.clone(), h.clone(), ctl)) {
                    g.retired.push((Instant::now(), old));
                }
                Some((h, lat))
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
        if let Some((_, h, _)) = g.on.remove(&k) {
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
            Ok((h, ctl)) => Some((h, ctl.latency)),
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

fn ctl_of(key: &str) -> Option<Arc<Ctl>> {
    live().lock().unwrap().on.get(key).map(|x| x.2.clone())
}

#[derive(Serialize)]
pub struct Param {
    #[serde(flatten)]
    info: matsuko_plug::ParamInfo,
    /// 今の値と、その文字
    v: f64,
    text: String,
}

#[derive(Serialize)]
pub struct Params {
    list: Vec<Param>,
    /// 遅れ（サンプル）
    latency: u32,
}

/// 鳴らしているプラグインのパラメーターと遅れ（key は "トラックの id/エフェクトの id"。まだ開いていなければ None）
#[tauri::command]
pub fn plug_params(key: String) -> Option<Params> {
    let c = ctl_of(&key)?;
    Some(Params {
        list: c
            .params
            .iter()
            .map(|p| {
                let v = c.value(p.id).unwrap_or(p.def);
                Param {
                    text: c.text(p.id, v).unwrap_or_default(),
                    info: p.clone(),
                    v,
                }
            })
            .collect(),
        latency: c.latency,
    })
}

/// 値をプラグインの表し方の文字に
#[tauri::command]
pub fn plug_text(key: String, id: u32, v: f64) -> Option<String> {
    ctl_of(&key)?.text(id, v)
}
