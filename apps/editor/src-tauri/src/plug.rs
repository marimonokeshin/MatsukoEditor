//! プラグインを音声エンジンのエフェクトの列に差す（docs/plugin-plan.md の段階 5-3）。
//!
//! - プレビュー：エフェクト（トラック・バスの id と、エフェクトの id）ごとに 1 つ作り、編集しても使い回す。
//!   使わなくなったものは少し置いてから閉じる（音のスレッドで閉じないように）
//! - 書き出し：毎回新しく作る（プレビューのものと取り合わない）
//! - 開く途中で落ちたら「開いている印」が残る。次に起動したとき、そのプラグインを止める（環境設定で解除できる）
//! - 開けなかったものは覚えておき、同じものを何度も開き直さない
//! - パラメーター（段階 5-4）：画面は plug_params で一覧と値を読む。変えた値はプロジェクトの pv に入り、
//!   作り直さずに違いだけを渡す
//! - プラグインの画面（段階 5-7）：別の窓（Tauri の、ウェブを持たない窓）を作り、その中にプラグインの画面を入れる。
//!   画面で変えた値は plug_gui_poll で画面（JS）に返し、プロジェクトの pv に入れる。閉じるときに状態も返す。
//!   Windows と Mac だけ（Linux は窓の作りがちがうため、まだ）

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
/// 画面を閉じるときなどに、主なスレッドで動かすため
static APP: OnceLock<AppHandle> = OnceLock::new();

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
    let _ = APP.set(app.clone());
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
                if let Some((_, old, _)) = g.on.insert(key.clone(), (r.clone(), h.clone(), ctl)) {
                    g.retired.push((Instant::now(), old));
                    close_gui_later(key);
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
        close_gui_later(k);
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

/* ---------------- プラグインの画面（段階 5-7） ---------------- */

struct Win {
    win: tauri::Window,
    ctl: Arc<Ctl>,
    h: ExtHandle,
}

/// 開いている画面（"トラックの id/エフェクトの id" → 窓）。主なスレッドだけで触る
fn guis() -> &'static Mutex<HashMap<String, Win>> {
    static G: OnceLock<Mutex<HashMap<String, Win>>> = OnceLock::new();
    G.get_or_init(Default::default)
}
/// 閉じた画面の、そのときの状態（base64）。画面（JS）が取り出すまで
type Closed = Vec<(String, Option<String>)>;
fn closed() -> &'static Mutex<Closed> {
    static C: OnceLock<Mutex<Closed>> = OnceLock::new();
    C.get_or_init(Default::default)
}

/// プラグインの大きさ → 窓の大きさ（Windows は画面の画素、Mac は論理の点）
fn win_size(w: u32, h: u32) -> tauri::Size {
    if cfg!(target_os = "macos") {
        tauri::Size::Logical(tauri::LogicalSize::new(w as f64, h as f64))
    } else {
        tauri::Size::Physical(tauri::PhysicalSize::new(w, h))
    }
}

/// 画面を閉じる（主なスレッドから）。状態を取っておき、窓も閉じる
fn close_gui(key: &str) {
    let Some(w) = guis().lock().unwrap().remove(key) else {
        return;
    };
    w.ctl.gui_close();
    closed()
        .lock()
        .unwrap()
        .push((key.to_string(), w.ctl.state_b64()));
    let _ = w.win.destroy();
}
fn close_gui_later(key: String) {
    if let Some(app) = APP.get() {
        let _ = app.run_on_main_thread(move || close_gui(&key));
    }
}

/// 開いている間、ときどき（主なスレッドで）：プラグインの頼みに応える
fn tick_all(app: &AppHandle) {
    let playing = app
        .try_state::<crate::audio::AudioEngine>()
        .is_some_and(|a| a.is_playing());
    let mut shut = vec![];
    for (k, w) in guis().lock().unwrap().iter() {
        let t = w.ctl.gui_tick();
        if t.closed {
            shut.push(k.clone());
            continue;
        }
        if let Some((cw, ch)) = t.resize {
            let (cw, ch) = w.ctl.gui_set_size(cw, ch).unwrap_or((cw, ch));
            let _ = w.win.set_size(win_size(cw, ch));
        }
        // 止まっているときの頼み（変更の受け取り）は、音のスレッドが触っていないときだけ
        if !playing && w.ctl.wants_idle() {
            if let Ok(mut g) = w.h.0.try_lock() {
                g.idle();
            }
        }
    }
    for k in shut {
        close_gui(&k);
    }
}

fn start_ticker(app: &AppHandle) {
    static ON: OnceLock<()> = OnceLock::new();
    if ON.set(()).is_err() {
        return;
    }
    let app = app.clone();
    std::thread::spawn(move || loop {
        std::thread::sleep(Duration::from_millis(40));
        if guis().lock().unwrap().is_empty() {
            continue;
        }
        let a = app.clone();
        let _ = app.run_on_main_thread(move || tick_all(&a));
    });
}

/// 窓を作ってプラグインの画面を入れる（すでに開いていれば前に出す）
#[tauri::command]
pub async fn plug_gui_open(app: AppHandle, key: String, title: String) -> Result<(), String> {
    if !(cfg!(windows) || cfg!(target_os = "macos")) {
        return Err("この環境では、プラグインの画面を開けません".into());
    }
    let (h, ctl) = {
        let g = live().lock().unwrap();
        let x = g.on.get(&key).ok_or("プラグインがまだ開いていません")?;
        (x.1.clone(), x.2.clone())
    };
    let (tx, rx) = tokio::sync::oneshot::channel::<Result<(), String>>();
    let a = app.clone();
    app.run_on_main_thread(move || {
        let _ = tx.send(open_on_main(&a, key, title, h, ctl));
    })
    .map_err(|e| e.to_string())?;
    rx.await.map_err(|e| e.to_string())?
}

fn open_on_main(
    app: &AppHandle,
    key: String,
    title: String,
    h: ExtHandle,
    ctl: Arc<Ctl>,
) -> Result<(), String> {
    if let Some(w) = guis().lock().unwrap().get(&key) {
        let _ = w.win.show();
        let _ = w.win.set_focus();
        return Ok(());
    }
    static N: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
    let label = format!(
        "plug-{}",
        N.fetch_add(1, std::sync::atomic::Ordering::Relaxed)
    );
    let mut b = tauri::window::WindowBuilder::new(app, &label)
        .title(&title)
        .inner_size(400.0, 300.0)
        .resizable(false)
        .visible(false);
    if let Some(main) = app.get_webview_window("main") {
        let mw = main.as_ref().window();
        if let Ok(x) = b.parent(&mw) {
            b = x;
        } else {
            b = tauri::window::WindowBuilder::new(app, &label)
                .title(&title)
                .inner_size(400.0, 300.0)
                .resizable(false)
                .visible(false);
        }
    }
    let win = b.build().map_err(|e| e.to_string())?;
    let parent = native_parent(&win)?;
    let scale = win.scale_factor().unwrap_or(1.0);
    let (w, ht) = match ctl.gui_open(parent, scale) {
        Ok(x) => x,
        Err(e) => {
            let _ = win.destroy();
            return Err(e);
        }
    };
    let _ = win.set_resizable(ctl.gui_resizable());
    let _ = win.set_size(win_size(w, ht));
    let k = key.clone();
    let c2 = ctl.clone();
    let w2 = win.clone();
    win.on_window_event(move |e| match e {
        tauri::WindowEvent::CloseRequested { api, .. } => {
            // プラグインの画面を先に外してから、窓を閉じる
            api.prevent_close();
            close_gui(&k);
        }
        tauri::WindowEvent::Resized(sz) => {
            if !c2.gui_resizable() {
                return;
            }
            let (cw, ch) = if cfg!(target_os = "macos") {
                let f = w2.scale_factor().unwrap_or(1.0);
                let l = sz.to_logical::<f64>(f);
                (l.width as u32, l.height as u32)
            } else {
                (sz.width, sz.height)
            };
            c2.gui_set_size(cw, ch);
        }
        _ => {}
    });
    let _ = win.show();
    guis().lock().unwrap().insert(key, Win { win, ctl, h });
    start_ticker(app);
    Ok(())
}

#[cfg(windows)]
fn native_parent(w: &tauri::Window) -> Result<matsuko_plug::Parent, String> {
    let h = w.hwnd().map_err(|e| e.to_string())?;
    Ok(matsuko_plug::Parent::Win32(h.0 as *mut std::ffi::c_void))
}
#[cfg(target_os = "macos")]
fn native_parent(w: &tauri::Window) -> Result<matsuko_plug::Parent, String> {
    let v = w.ns_view().map_err(|e| e.to_string())?;
    Ok(matsuko_plug::Parent::Cocoa(v))
}
#[cfg(not(any(windows, target_os = "macos")))]
fn native_parent(_: &tauri::Window) -> Result<matsuko_plug::Parent, String> {
    Err("この環境では、プラグインの画面を開けません".into())
}

/// 画面を閉じる
#[tauri::command]
pub fn plug_gui_close(app: AppHandle, key: String) {
    let _ = app.run_on_main_thread(move || close_gui(&key));
}

#[derive(Serialize)]
pub struct GuiPoll {
    key: String,
    /// 画面で変えたパラメーター（id, 値）
    pv: Vec<(u32, f64)>,
    /// 閉じたときの状態（base64）
    st: Option<String>,
    /// まだ開いているか
    open: bool,
}

/// 画面で変えたものと、閉じた画面を取り出す（画面を開いている間、JS がときどき呼ぶ）
#[tauri::command]
pub async fn plug_gui_poll(app: AppHandle) -> Vec<GuiPoll> {
    let (tx, rx) = tokio::sync::oneshot::channel();
    let ok = app.run_on_main_thread(move || {
        let mut out: Vec<GuiPoll> = guis()
            .lock()
            .unwrap()
            .iter()
            .map(|(k, w)| GuiPoll {
                key: k.clone(),
                pv: w.ctl.take_edits(),
                st: None,
                open: true,
            })
            .collect();
        out.extend(closed().lock().unwrap().drain(..).map(|(key, st)| GuiPoll {
            key,
            pv: vec![],
            st,
            open: false,
        }));
        let _ = tx.send(out);
    });
    if ok.is_err() {
        return vec![];
    }
    rx.await.unwrap_or_default()
}
