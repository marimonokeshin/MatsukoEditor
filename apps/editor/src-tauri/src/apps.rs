//! 1 つのプログラムで 3 つのアプリ（docs/suite-plan.md の段階 S1）
//! - そのまま起動：Matsuko Editor（窓 "main"）
//! - `--app=scenario`：Scenario Writer（窓 "scenario"、画面は scenario.html）
//! - `--app=portal`：Yahibo Portal（窓 "portal"、画面は portal.html）
//!
//! 2 回目に起動したときは、動いているほうに引数を渡して、その窓を前に出す（tauri-plugin-single-instance）

use std::ffi::OsString;
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder};

/// Portal から開くように頼まれた Matsuko Editor のプロジェクト（フォルダー）
static PENDING_DIR: Mutex<Option<String>> = Mutex::new(None);

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kind {
    Editor,
    Scenario,
    Portal,
}

impl Kind {
    pub fn label(self) -> &'static str {
        match self {
            Kind::Editor => "main",
            Kind::Scenario => "scenario",
            Kind::Portal => "portal",
        }
    }
    fn parse(s: &str) -> Option<Kind> {
        match s {
            "editor" | "matsuko" | "main" => Some(Kind::Editor),
            "scenario" => Some(Kind::Scenario),
            "portal" => Some(Kind::Portal),
            _ => None,
        }
    }
}

/// 引数から開くアプリを決める（`--app=名前` か `--app 名前`。なければ Matsuko Editor）
pub fn from_args<I: IntoIterator<Item = S>, S: Into<OsString>>(args: I) -> Kind {
    let v: Vec<String> = args
        .into_iter()
        .map(|a| a.into().to_string_lossy().into_owned())
        .collect();
    for (i, a) in v.iter().enumerate() {
        if let Some(n) = a.strip_prefix("--app=") {
            if let Some(k) = Kind::parse(n) {
                return k;
            }
        } else if a == "--app" {
            if let Some(k) = v.get(i + 1).and_then(|n| Kind::parse(n)) {
                return k;
            }
        }
    }
    Kind::Editor
}

/// 起動したときに開くアプリ。Linux の AppImage は 1 つのファイルでショートカットがないので、
/// 引数（--app・.matsuko）がなければ Yahibo Portal を開き、そこからほかのアプリを開く
pub fn at_start() -> Kind {
    let args: Vec<OsString> = std::env::args_os().skip(1).collect();
    let k = from_args(args.iter().cloned());
    let bare = !args.iter().any(|a| {
        let s = a.to_string_lossy();
        s.starts_with("--app") || crate::package::is_package(std::path::Path::new(a))
    });
    if k == Kind::Editor
        && bare
        && cfg!(target_os = "linux")
        && std::env::var_os("APPIMAGE").is_some()
    {
        return Kind::Portal;
    }
    k
}

/// そのアプリの窓を開く。開いていれば前に出す
pub fn open(app: &AppHandle, kind: Kind) -> Result<(), String> {
    if let Some(w) = app.get_webview_window(kind.label()) {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
        return Ok(());
    }
    let b = match kind {
        Kind::Editor => {
            let cfg = app
                .config()
                .app
                .windows
                .iter()
                .find(|w| w.label == "main")
                .ok_or("Matsuko Editor の窓の設定がありません")?
                .clone();
            WebviewWindowBuilder::from_config(app, &cfg).map_err(|e| e.to_string())?
        }
        Kind::Scenario => {
            WebviewWindowBuilder::new(app, "scenario", WebviewUrl::App("scenario.html".into()))
                .title("Scenario Writer")
                .inner_size(1400.0, 900.0)
                .min_inner_size(900.0, 600.0)
                .center()
        }
        Kind::Portal => {
            WebviewWindowBuilder::new(app, "portal", WebviewUrl::App("portal.html".into()))
                .title("Yahibo Portal")
                .inner_size(1100.0, 720.0)
                .min_inner_size(800.0, 560.0)
                .center()
        }
    };
    b.build().map_err(|e| e.to_string())?;
    log::info!("{} を開きました", kind.label());
    Ok(())
}

/// 2 回目の起動：開くアプリの窓を前に出す。.matsuko が渡されたら Matsuko Editor で開く
pub fn second_launch(app: &AppHandle, args: Vec<String>) {
    let kind = from_args(args.iter().skip(1));
    if let Some(p) = args
        .iter()
        .skip(1)
        .map(std::path::PathBuf::from)
        .find(|p| crate::package::is_package(p) && p.is_file())
    {
        crate::package::request_open(app, p);
    }
    if let Err(e) = open(app, kind) {
        log::error!("窓を開けませんでした：{e}");
    }
}

/// 画面から：ほかのアプリを開く（Portal の「開く」ボタンなど）
#[tauri::command]
pub fn app_open(app: AppHandle, name: String) -> Result<(), String> {
    let k = Kind::parse(&name).ok_or("知らないアプリです")?;
    open(&app, k)
}

/// Portal から：最近のプロジェクトを Matsuko Editor で開く。
/// エディターの窓が今できたときは、画面の準備ができてから app_take_project で受け取る
#[tauri::command]
pub fn app_open_project(app: AppHandle, dir: String) -> Result<(), String> {
    *PENDING_DIR.lock().unwrap() = Some(dir);
    open(&app, Kind::Editor)?;
    let _ = app.emit_to("main", "open-package", ());
    Ok(())
}

/// エディターから：Portal に頼まれたプロジェクト（なければ None）
#[tauri::command]
pub fn app_take_project() -> Option<String> {
    PENDING_DIR.lock().unwrap().take()
}

/// 画面から：版の番号
#[tauri::command]
pub fn app_version(app: AppHandle) -> String {
    app.package_info().version.to_string()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn args() {
        assert_eq!(from_args(["x"]), Kind::Editor);
        assert_eq!(from_args(["--app=scenario"]), Kind::Scenario);
        assert_eq!(from_args(["--app", "portal"]), Kind::Portal);
        assert_eq!(from_args(["a.matsuko"]), Kind::Editor);
        assert_eq!(from_args(["--app=nope"]), Kind::Editor);
    }
}
