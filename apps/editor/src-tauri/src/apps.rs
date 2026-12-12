//! 1 つのプログラムで 3 つのアプリ（docs/suite-plan.md の段階 S1）
//! - そのまま起動：Matsuko Editor（窓 "main"）
//! - `--app=scenario`：Scenario Writer（窓 "scenario"、画面は scenario.html）
//! - `--app=portal`：Yahibo Studio Portal（窓 "portal"、画面は portal.html）
//! - `--app=media`：Yahibo Media Browser（窓 "media"、画面は media.html。docs/media-browser-plan.md の MB3）
//!
//! 2 回目に起動したときは、動いているほうに引数を渡して、その窓を前に出す（tauri-plugin-single-instance）
//!
//! Windows では 3 つを別々のアプリにする：インストーラーが同じプログラムを「Scenario Writer.exe」
//! 「Yahibo Studio Portal.exe」の名前でも置き（windows/hooks.nsh）、それぞれ別のプロセス・別のアイコンで動く。
//! ファイルの名前から開くアプリを決め、ほかのアプリを開くときは、そのプログラムを起動する

use std::ffi::OsString;
use std::path::PathBuf;
use std::sync::{Mutex, OnceLock};
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder};

/// Portal から開くように頼まれた Matsuko Editor のプロジェクト（フォルダー）
static PENDING_DIR: Mutex<Option<String>> = Mutex::new(None);
/// Portal から開くように頼まれた、Google ドライブの Matsuko Editor のプロジェクト（ID・名前）
static PENDING_GD: Mutex<Option<(String, String)>> = Mutex::new(None);
/// このプロセスで動いているアプリ
static ME: OnceLock<Kind> = OnceLock::new();

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kind {
    Editor,
    Scenario,
    Portal,
    Media,
}

impl Kind {
    pub fn label(self) -> &'static str {
        match self {
            Kind::Editor => "main",
            Kind::Scenario => "scenario",
            Kind::Portal => "portal",
            Kind::Media => "media",
        }
    }
    /// アプリの名前（窓の名前、Windows のプログラムの名前）
    pub fn title(self) -> &'static str {
        match self {
            Kind::Editor => "Matsuko Editor",
            Kind::Scenario => "Scenario Writer",
            Kind::Portal => "Yahibo Studio Portal",
            Kind::Media => "Yahibo Media Browser",
        }
    }
    /// 前の名前（改名する前の版で入れた Windows のプログラム・ショートカットの名前）
    pub fn old_title(self) -> Option<&'static str> {
        match self {
            Kind::Portal => Some("Yahibo Portal"),
            _ => None,
        }
    }
    /// 引数 --app= で使う名前
    pub fn arg(self) -> &'static str {
        match self {
            Kind::Editor => "editor",
            Kind::Scenario => "scenario",
            Kind::Portal => "portal",
            Kind::Media => "media",
        }
    }
    fn parse(s: &str) -> Option<Kind> {
        match s {
            "editor" | "matsuko" | "main" => Some(Kind::Editor),
            "scenario" => Some(Kind::Scenario),
            "portal" => Some(Kind::Portal),
            "media" => Some(Kind::Media),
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

/// 引数から --app（--app=名前・--app 名前）を除いたもの
#[cfg_attr(not(windows), allow(dead_code))]
fn without_app_args(v: &[String]) -> Vec<String> {
    let mut out = Vec::new();
    let mut skip = false;
    for a in v {
        if skip {
            skip = false;
        } else if a == "--app" {
            skip = true;
        } else if !a.starts_with("--app=") {
            out.push(a.clone());
        }
    }
    out
}

/// このプロセスで動いているアプリ
pub fn current() -> Kind {
    ME.get().copied().unwrap_or(Kind::Editor)
}

/// 更新のあとにインストーラーが起動し直すときの引数（Windows）。
/// インストーラーは Matsuko Editor.exe を起動するので、別々のアプリでは、開くアプリを付けておく（なければ Matsuko Editor が開いてしまう）
pub fn restart_arg() -> Option<String> {
    let k = current();
    (separate() && k != Kind::Editor).then(|| format!("--app={}", k.arg()))
}

/// 起動したときに開くアプリ。Linux の AppImage は 1 つのファイルでショートカットがないので、
/// 引数（--app・.matsuko）がなければ Yahibo Studio Portal を開き、そこからほかのアプリを開く
pub fn at_start() -> Kind {
    let args: Vec<OsString> = std::env::args_os().skip(1).collect();
    let mut k = from_args(args.iter().cloned());
    if !args
        .iter()
        .any(|a| a.to_string_lossy().starts_with("--app"))
    {
        if args
            .iter()
            .any(|a| crate::swsite::is_swdx(std::path::Path::new(a)))
        {
            k = Kind::Scenario;
        }
        if let Some(e) = exe_kind() {
            k = e;
        }
    }
    let bare = !args.iter().any(|a| {
        let s = a.to_string_lossy();
        s.starts_with("--app")
            || crate::package::is_package(std::path::Path::new(a))
            || crate::swsite::is_swdx(std::path::Path::new(a))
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

/// プログラムのファイルの名前から決まるアプリ（Scenario Writer.exe・Yahibo Studio Portal.exe。前の名前の Yahibo Portal.exe も）
fn exe_kind() -> Option<Kind> {
    let p = std::env::current_exe().ok()?;
    let stem = p.file_stem()?.to_string_lossy().to_string();
    kind_of_stem(&stem)
}

fn kind_of_stem(stem: &str) -> Option<Kind> {
    [Kind::Scenario, Kind::Portal, Kind::Media]
        .into_iter()
        .find(|k| {
            k.title().eq_ignore_ascii_case(stem)
                || k.old_title().is_some_and(|o| o.eq_ignore_ascii_case(stem))
        })
}

fn exe_dir() -> Option<PathBuf> {
    std::env::current_exe()
        .ok()?
        .parent()
        .map(|d| d.to_path_buf())
}

/// 3 つが別々のアプリとして入っているか（Windows で、インストール先に Scenario Writer.exe などがある）
pub fn separate() -> bool {
    // 開発版だけ：MATSUKO_SEPARATE=1 で、Windows 以外でも別々のアプリとして試せる
    if cfg!(debug_assertions) && std::env::var_os("MATSUKO_SEPARATE").is_some() {
        return true;
    }
    cfg!(windows)
        && exe_dir().is_some_and(|d| {
            d.join("Scenario Writer.exe").is_file()
                || d.join("Yahibo Studio Portal.exe").is_file()
                || d.join("Yahibo Portal.exe").is_file()
                || d.join("Yahibo Media Browser.exe").is_file()
        })
}

/// このアプリが、Matsuko Editor のプロセスに同居するか（Mac・Linux と、Windows の Matsuko Editor）
pub fn shares_process(kind: Kind) -> bool {
    !separate() || kind == Kind::Editor
}

/// 別々のアプリのとき、そのアプリのプログラム
fn exe_of(kind: Kind) -> Option<PathBuf> {
    let d = exe_dir()?;
    if kind != Kind::Editor {
        let p = d.join(format!("{}.exe", kind.title()));
        if p.is_file() {
            return Some(p);
        }
        let o = d.join(format!("{}.exe", kind.old_title()?));
        return o.is_file().then_some(o);
    }
    editor_exe_in(&d)
}

/// Matsuko Editor の exe：まず「Matsuko Editor.exe」。なければ、インストール先の exe のうち、
/// ほかの 2 つ・アンインストーラー・いっしょに入れているプログラム（ffmpeg など）でないもの
fn editor_exe_in(d: &std::path::Path) -> Option<PathBuf> {
    let p = d.join(format!("{}.exe", Kind::Editor.title()));
    if p.is_file() {
        return Some(p);
    }
    const OTHER: [&str; 7] = [
        "scenario writer.exe",
        "yahibo studio portal.exe",
        "yahibo portal.exe",
        "yahibo media browser.exe",
        "ffmpeg.exe",
        "ffprobe.exe",
        "matsuko-whisper.exe",
    ];
    let mut xs: Vec<PathBuf> = std::fs::read_dir(d)
        .ok()?
        .flatten()
        .map(|e| e.path())
        .filter(|p| {
            let n = p
                .file_name()
                .map(|n| n.to_string_lossy().to_lowercase())
                .unwrap_or_default();
            p.is_file()
                && n.ends_with(".exe")
                && !n.starts_with("uninstall")
                && !n.starts_with("ffmpeg")
                && !n.starts_with("ffprobe")
                && !n.starts_with("matsuko-whisper")
                && !OTHER.contains(&n.as_str())
        })
        .collect();
    xs.sort();
    xs.into_iter().next()
}

/// 別々のアプリを起動する（動いていれば、そちらが自分の窓を前に出す）
pub(crate) fn launch(kind: Kind, args: &[String]) -> Result<(), String> {
    let p = exe_of(kind).ok_or_else(|| format!("{} が見つかりません", kind.title()))?;
    std::process::Command::new(p)
        .args(args)
        .spawn()
        .map_err(|e| format!("{} を起動できませんでした：{e}", kind.title()))?;
    Ok(())
}

/// 引数の --gd-open ID（Portal から頼まれた Google ドライブのプロジェクト。名前は --gd-name）
fn gd_arg<S: AsRef<str>>(args: &[S]) -> Option<(String, String)> {
    let v: Vec<&str> = args.iter().map(|a| a.as_ref()).collect();
    let get = |k: &str| {
        v.iter()
            .position(|a| *a == k)
            .and_then(|i| v.get(i + 1))
            .map(|s| s.to_string())
    };
    let id = get("--gd-open")?;
    if id.is_empty()
        || id.len() > 200
        || !id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
    {
        return None;
    }
    Some((id, get("--gd-name").unwrap_or_default()))
}

/// 引数の --open-dir（Portal から頼まれたプロジェクト）
fn open_dir_arg<S: AsRef<str>>(args: &[S]) -> Option<String> {
    let v: Vec<&str> = args.iter().map(|a| a.as_ref()).collect();
    v.iter().enumerate().find_map(|(i, a)| {
        a.strip_prefix("--open-dir=")
            .map(|s| s.to_string())
            .or_else(|| {
                (*a == "--open-dir")
                    .then(|| v.get(i + 1).map(|s| s.to_string()))
                    .flatten()
            })
    })
}

/// 起動したとき：このプロセスのアプリを覚えて、窓を開く
pub fn start(app: &AppHandle, kind: Kind) -> Result<(), String> {
    let _ = ME.set(kind);
    let args: Vec<String> = std::env::args().skip(1).collect();
    if let Some(d) = open_dir_arg(&args) {
        *PENDING_DIR.lock().unwrap() = Some(d);
    }
    if let Some(u) = crate::swsite::url_arg(&args) {
        crate::swsite::set_pending(u);
    }
    if let Some(g) = gd_arg(&args) {
        *PENDING_GD.lock().unwrap() = Some(g);
    }
    if let Some(p) = crate::swsite::swdx_arg(&args) {
        crate::swsite::set_pending_file(p);
    }
    open(app, kind)
}

/// Windows で別々のアプリとして動くとき、起動してすぐに終わるか：
/// - `--remove-app`：Windows の「アプリ」の一覧から、このアプリを削除する
/// - もう動いている：その窓を前に出す
pub fn already_running(kind: Kind) -> bool {
    // Windows のタスクバー・スタートメニューで、3 つのアプリを別々に扱ってもらう（アプリ ID）
    #[cfg(windows)]
    if separate() {
        win::set_app_id(kind);
    }
    if shares_process(kind) {
        return false;
    }
    #[cfg(windows)]
    {
        // Matsuko Editor.exe に --app=… が付いて起動したとき（更新のあとにインストーラーが起動し直したときなど）：
        // そのアプリのプログラム（Yahibo Studio Portal.exe など）を起動し直して終わる。Matsuko Editor として見えないようにする
        if exe_kind() != Some(kind) {
            let args: Vec<String> = std::env::args().skip(1).collect();
            match launch(kind, &without_app_args(&args)) {
                Ok(()) => return true,
                Err(e) => log::warn!("{e}"),
            }
        }
        if std::env::args().any(|a| a == "--remove-app") {
            win::remove_app(kind);
            return true;
        }
        win::already_running(kind)
    }
    #[cfg(not(windows))]
    false
}

fn icon(kind: Kind) -> Option<tauri::image::Image<'static>> {
    let b: &'static [u8] = match kind {
        Kind::Editor => return None,
        Kind::Scenario => include_bytes!("../icons/scenario/128x128.png"),
        Kind::Portal => include_bytes!("../icons/portal/128x128.png"),
        Kind::Media => include_bytes!("../icons/media/128x128.png"),
    };
    tauri::image::Image::from_bytes(b).ok()
}

/// タイトルバーと画面の上の帯を一体にする（画面の側は src/titlebar.js）。
/// Mac：OS の信号を帯の左に重ねる。Windows・Linux：OS の枠をなくし、画面の帯にボタンを出す
fn frame<'a>(
    b: WebviewWindowBuilder<'a, tauri::Wry, AppHandle>,
) -> WebviewWindowBuilder<'a, tauri::Wry, AppHandle> {
    #[cfg(target_os = "macos")]
    {
        b.title_bar_style(tauri::TitleBarStyle::Overlay)
            .hidden_title(true)
            .traffic_light_position(tauri::LogicalPosition::new(16.0, 15.0))
    }
    #[cfg(not(target_os = "macos"))]
    {
        b.decorations(false)
    }
}

/// Yahibo Media Browser の窓。素材サイトのページ（子のウェブ。mediabrowser.rs）を同じ窓に重ねるので、
/// 窓だけを作り、画面（media.html）も子のウェブ "media" として窓いっぱいに置く（窓の大きさに合わせて広がる）。
/// WebviewWindow（窓と画面が 1 つ）に子のウェブを足すと、Linux では画面が縮んで、ページがその下に並んでしまう
fn open_media(app: &AppHandle) -> Result<(), String> {
    if let Some(w) = app.get_window("media") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
        return Ok(());
    }
    let b = tauri::window::WindowBuilder::new(app, "media")
        .title("Yahibo Media Browser")
        .inner_size(1280.0, 820.0)
        .min_inner_size(820.0, 560.0)
        .center();
    #[cfg(target_os = "macos")]
    let b = b
        .title_bar_style(tauri::TitleBarStyle::Overlay)
        .hidden_title(true);
    #[cfg(not(target_os = "macos"))]
    let b = b.decorations(false);
    let b = match icon(Kind::Media) {
        Some(i) => b.icon(i).map_err(|e| e.to_string())?,
        None => b,
    };
    let w = b.build().map_err(|e| e.to_string())?;
    let scale = w.scale_factor().unwrap_or(1.0);
    let size = w
        .inner_size()
        .map(|s| s.to_logical::<f64>(scale))
        .unwrap_or(tauri::LogicalSize::new(1280.0, 820.0));
    #[cfg(target_os = "linux")]
    crate::mediabrowser::gtkhost::init(&w);
    let _ui = w
        .add_child(
            tauri::webview::WebviewBuilder::new("media", WebviewUrl::App("media.html".into()))
                .auto_resize(),
            tauri::LogicalPosition::new(0.0, 0.0),
            size,
        )
        .map_err(|e| e.to_string())?;
    // Linux：画面を入れ物いっぱいに置き、窓の大きさが変わったら合わせる
    #[cfg(target_os = "linux")]
    {
        crate::mediabrowser::gtkhost::place(&_ui, 0.0, 0.0, size.width, size.height);
        let ui = _ui.clone();
        let w2 = w.clone();
        w.on_window_event(move |e| {
            if let tauri::WindowEvent::Resized(s) = e {
                let sc = w2.scale_factor().unwrap_or(1.0);
                let l = s.to_logical::<f64>(sc);
                crate::mediabrowser::gtkhost::place(&ui, 0.0, 0.0, l.width, l.height);
            }
        });
    }
    log::info!("media を開きました");
    Ok(())
}

/// そのアプリの窓を開く。開いていれば前に出す。別々のアプリなら、そのプログラムを起動する
pub fn open(app: &AppHandle, kind: Kind) -> Result<(), String> {
    if separate() && ME.get().is_some_and(|m| *m != kind) {
        return launch(kind, &[]);
    }
    if kind == Kind::Media {
        return open_media(app);
    }
    if let Some(w) = app.get_webview_window(kind.label()) {
        if kind == Kind::Scenario {
            if let Some(u) = crate::swsite::take_pending().and_then(|u| tauri::Url::parse(&u).ok())
            {
                let _ = w.navigate(u);
            }
        }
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
        Kind::Scenario => crate::swsite::builder(app, crate::swsite::take_pending())?,
        Kind::Portal => {
            WebviewWindowBuilder::new(app, "portal", WebviewUrl::App("portal.html".into()))
                .title("Yahibo Studio Portal")
                .inner_size(1100.0, 720.0)
                .min_inner_size(800.0, 560.0)
                .center()
        }
        Kind::Media => unreachable!(),
    };
    let b = frame(b);
    let b = match icon(kind) {
        Some(i) => b.icon(i).map_err(|e| e.to_string())?,
        None => b,
    };
    b.build().map_err(|e| e.to_string())?;
    log::info!("{} を開きました", kind.label());
    Ok(())
}

/// 2 回目の起動：開くアプリの窓を前に出す。.matsuko が渡されたら Matsuko Editor で開く
pub fn second_launch(app: &AppHandle, args: Vec<String>) {
    let kind = from_args(args.iter().skip(1));
    if let Some(p) = crate::swsite::swdx_arg(&args[1.min(args.len())..]) {
        crate::swsite::open_file(app, p);
        return;
    }
    if let Some(p) = args
        .iter()
        .skip(1)
        .map(std::path::PathBuf::from)
        .find(|p| crate::package::is_package(p) && p.is_file())
    {
        crate::package::request_open(app, p);
    }
    if let Some(d) = open_dir_arg(&args) {
        *PENDING_DIR.lock().unwrap() = Some(d);
        let _ = app.emit_to("main", "open-package", ());
    }
    if let Some(u) = crate::swsite::url_arg(&args) {
        crate::swsite::set_pending(u);
    }
    if let Some(g) = gd_arg(&args) {
        *PENDING_GD.lock().unwrap() = Some(g);
        let _ = app.emit_to("main", "open-package", ());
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
    if separate() && ME.get().is_some_and(|m| *m != Kind::Editor) {
        return launch(Kind::Editor, &["--open-dir".into(), dir]);
    }
    *PENDING_DIR.lock().unwrap() = Some(dir);
    open(&app, Kind::Editor)?;
    let _ = app.emit_to("main", "open-package", ());
    Ok(())
}

/// Portal から：クラウドのフォルダーのプロジェクトファイル（.matsuko）を Matsuko Editor で開く
#[tauri::command]
pub fn app_open_package(app: AppHandle, path: String) -> Result<(), String> {
    let p = std::path::PathBuf::from(&path);
    if !crate::package::is_package(&p) {
        return Err("Matsuko Editor のプロジェクトファイルではありません".into());
    }
    if separate() && ME.get().is_some_and(|m| *m != Kind::Editor) {
        return launch(Kind::Editor, &[path]);
    }
    crate::package::request_open(&app, p);
    open(&app, Kind::Editor)
}

/// エディターから：Portal に頼まれたプロジェクト（なければ None）
#[tauri::command]
pub fn app_take_project() -> Option<String> {
    PENDING_DIR.lock().unwrap().take()
}

/// Portal から：Google ドライブの Matsuko Editor のプロジェクトを、Matsuko Editor で開く
#[tauri::command]
pub fn app_open_gd(app: AppHandle, id: String, name: String) -> Result<(), String> {
    let args = vec!["--gd-open".to_string(), id, "--gd-name".to_string(), name];
    let g = gd_arg(&args).ok_or("ファイルの ID が正しくありません")?;
    if separate() && ME.get().is_some_and(|m| *m != Kind::Editor) {
        return launch(Kind::Editor, &args);
    }
    *PENDING_GD.lock().unwrap() = Some(g);
    let _ = app.emit_to("main", "open-package", ());
    open(&app, Kind::Editor)
}

/// Matsuko Editor の画面から：開くように頼まれた Google ドライブのプロジェクト（[ID, 名前]）
#[tauri::command]
pub fn app_take_gd() -> Option<(String, String)> {
    PENDING_GD.lock().unwrap().take()
}

/// Web 版のアプリ（Yahibo Studio Portal の「Web 版」に出すもの）。ここにあるアドレスだけを開く
pub const WEB_APPS: [&str; 2] = [
    "https://yahibostudio.pages.dev/editor/",
    "https://yahibostudio.pages.dev/scenario/",
];
/// Yahibo Studio のサイト（ログイン・アカウントのページなど）
pub const SITE: &str = "https://yahibostudio.pages.dev/";

/// ブラウザーで開いてよいアドレス：Web 版のアプリと、Yahibo Studio のサイト（前のアドレスも）
fn web_ok(url: &str) -> bool {
    WEB_APPS.contains(&url)
        || url == "https://matsuko-editor.pages.dev/"
        || url == "https://yahibo-scenario-writer.pages.dev/"
        || (url.starts_with(SITE) && !url.contains(['"', '\'', ' ', '\\', '\n', '\r']))
}

/// Portal から：Web 版のアプリを、いつものブラウザーで開く
#[tauri::command]
pub fn app_open_web(url: String) -> Result<(), String> {
    if !web_ok(&url) {
        return Err("開けないアドレスです".into());
    }
    open_in_browser(&url)
}

/// Portal から：サイトの Scenario Writer（チームのプロジェクトなど）を、Scenario Writer の窓で開く
#[tauri::command]
pub fn app_open_scenario(app: AppHandle, url: String) -> Result<(), String> {
    // "local"：この PC のプロジェクト（scenario.html）
    if url == "local" {
        if let Some(w) = app.get_webview_window("scenario") {
            let _ = w.navigate(crate::swsite::local_url());
        }
        return open(&app, Kind::Scenario);
    }
    if !crate::swsite::url_ok(&url) {
        return Err("開けないアドレスです".into());
    }
    if separate() && ME.get().is_some_and(|m| *m != Kind::Scenario) {
        return launch(Kind::Scenario, &["--sw-url".into(), url]);
    }
    crate::swsite::set_pending(url);
    open(&app, Kind::Scenario)
}

/// いつものブラウザーで開く（呼ぶ前にアドレスを確かめること）
pub fn open_in_browser(url: &str) -> Result<(), String> {
    let r = if cfg!(target_os = "windows") {
        std::process::Command::new("rundll32")
            .args(["url.dll,FileProtocolHandler", url])
            .spawn()
    } else if cfg!(target_os = "macos") {
        std::process::Command::new("open").arg(url).spawn()
    } else {
        std::process::Command::new("xdg-open").arg(url).spawn()
    };
    r.map(|_| ())
        .map_err(|e| format!("ブラウザーを開けませんでした：{e}"))
}

/// 画面から：版の番号
#[tauri::command]
pub fn app_version(app: AppHandle) -> String {
    app.package_info().version.to_string()
}

/// Windows だけの処理（別々のアプリ）
#[cfg(windows)]
mod win {
    use super::Kind;
    use std::ffi::c_void;
    use std::os::windows::process::CommandExt;

    #[link(name = "kernel32")]
    extern "system" {
        fn CreateMutexW(attr: *const c_void, own: i32, name: *const u16) -> *mut c_void;
        fn GetLastError() -> u32;
    }
    #[link(name = "shell32")]
    extern "system" {
        fn SetCurrentProcessExplicitAppUserModelID(id: *const u16) -> i32;
    }
    #[link(name = "user32")]
    extern "system" {
        fn FindWindowW(class: *const u16, name: *const u16) -> *mut c_void;
        fn ShowWindow(h: *mut c_void, cmd: i32) -> i32;
        fn IsIconic(h: *mut c_void) -> i32;
        fn SetForegroundWindow(h: *mut c_void) -> i32;
    }
    const ERROR_ALREADY_EXISTS: u32 = 183;
    const SW_RESTORE: i32 = 9;
    const NO_WINDOW: u32 = 0x0800_0000;

    fn wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    /// アプリ ID（Matsuko Editor はインストーラーがショートカットに付けるものと同じ）
    fn id(kind: Kind) -> &'static str {
        match kind {
            Kind::Editor => "jp.yahibo.matsuko-editor",
            Kind::Scenario => "jp.yahibo.scenario-writer",
            Kind::Portal => "jp.yahibo.portal",
            Kind::Media => "jp.yahibo.media-browser",
        }
    }

    pub fn set_app_id(kind: Kind) {
        let w = wide(id(kind));
        unsafe {
            SetCurrentProcessExplicitAppUserModelID(w.as_ptr());
        }
    }

    /// 同じアプリがもう動いていれば、その窓を前に出して true
    pub fn already_running(kind: Kind) -> bool {
        let name = wide(&format!("{}-single", id(kind)));
        // 印（ミューテックス）はプロセスが終わるまで持っておく
        let h = unsafe { CreateMutexW(std::ptr::null(), 1, name.as_ptr()) };
        if h.is_null() || unsafe { GetLastError() } != ERROR_ALREADY_EXISTS {
            return false;
        }
        let title = wide(kind.title());
        for _ in 0..20 {
            let w = unsafe { FindWindowW(std::ptr::null(), title.as_ptr()) };
            if !w.is_null() {
                unsafe {
                    if IsIconic(w) != 0 {
                        ShowWindow(w, SW_RESTORE);
                    }
                    SetForegroundWindow(w);
                }
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(100));
        }
        true
    }

    fn run(cmd: &str, args: &[&str]) {
        let _ = std::process::Command::new(cmd)
            .args(args)
            .creation_flags(NO_WINDOW)
            .status();
    }

    /// Windows の「アプリ」の一覧からの削除：ショートカット・一覧の項目・プログラムを削除し、
    /// 次の更新で作り直さないように印を残す
    pub fn remove_app(kind: Kind) {
        for t in std::iter::once(kind.title()).chain(kind.old_title()) {
            if let Some(a) = std::env::var_os("APPDATA") {
                let d = std::path::Path::new(&a).join(r"Microsoft\Windows\Start Menu\Programs");
                let _ = std::fs::remove_file(d.join("Matsuko Editor").join(format!("{t}.lnk")));
                let _ = std::fs::remove_file(d.join(format!("{t}.lnk")));
            }
            if let Some(u) = std::env::var_os("USERPROFILE") {
                let _ = std::fs::remove_file(
                    std::path::Path::new(&u)
                        .join("Desktop")
                        .join(format!("{t}.lnk")),
                );
            }
        }
        let key = format!(
            r"HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\{}",
            id(kind)
        );
        run("reg", &["delete", &key, "/f"]);
        let flag = match kind {
            Kind::Scenario => "NoScenario",
            Kind::Media => "NoMedia",
            _ => "NoPortal",
        };
        run(
            "reg",
            &[
                "add",
                r"HKCU\Software\Yahibo\Suite",
                "/v",
                flag,
                "/d",
                "1",
                "/f",
            ],
        );
        // 動いているプログラムは自分を削除できないので、終わってから cmd に削除してもらう
        if let Ok(me) = std::env::current_exe() {
            let p = me.to_string_lossy().to_string();
            let _ = std::process::Command::new("cmd")
                .raw_arg(format!("/c ping -n 3 127.0.0.1 >nul & del /f /q \"{p}\""))
                .creation_flags(NO_WINDOW)
                .spawn();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    /// Portal から Matsuko Editor を開くとき、ffmpeg などを起動しないこと
    #[test]
    fn editor_exe_skips_sidecars() {
        let d = std::env::temp_dir().join(format!("matsuko-exe-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        for n in [
            "ffmpeg.exe",
            "ffprobe.exe",
            "matsuko-whisper.exe",
            "Scenario Writer.exe",
            "Yahibo Studio Portal.exe",
            "uninstall.exe",
        ] {
            std::fs::write(d.join(n), b"").unwrap();
        }
        assert_eq!(editor_exe_in(&d), None);
        // 前の名前の exe（productName と違うとき）でも見つける
        std::fs::write(d.join("matsuko-editor.exe"), b"").unwrap();
        assert_eq!(editor_exe_in(&d), Some(d.join("matsuko-editor.exe")));
        std::fs::write(d.join("Matsuko Editor.exe"), b"").unwrap();
        assert_eq!(editor_exe_in(&d), Some(d.join("Matsuko Editor.exe")));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn web_urls() {
        assert!(web_ok("https://yahibostudio.pages.dev/editor/"));
        assert!(web_ok(
            "https://yahibostudio.pages.dev/app/?desk=abc&prov=ms"
        ));
        assert!(web_ok("https://matsuko-editor.pages.dev/"));
        assert!(!web_ok("https://example.com/"));
        assert!(!web_ok("https://yahibostudio.pages.dev.example.com/"));
        assert!(!web_ok("https://yahibostudio.pages.dev/a b"));
    }
    /// 起動したときに Tauri が窓を作らないこと（どの OS の設定でも）。
    /// 作ると、OS の枠つきの Matsuko Editor が、Portal・Scenario Writer と一緒に出てしまう
    #[test]
    fn main_window_is_not_created_at_start() {
        for (name, src) in [
            ("tauri.conf.json", include_str!("../tauri.conf.json")),
            (
                "tauri.windows.conf.json",
                include_str!("../tauri.windows.conf.json"),
            ),
            (
                "tauri.linux.conf.json",
                include_str!("../tauri.linux.conf.json"),
            ),
        ] {
            let v: serde_json::Value = serde_json::from_str(src).unwrap();
            if let Some(ws) = v["app"]["windows"].as_array() {
                for w in ws {
                    assert_eq!(w["create"], serde_json::json!(false), "{name}");
                }
            }
        }
    }
    #[test]
    fn stem() {
        assert_eq!(kind_of_stem("Yahibo Studio Portal"), Some(Kind::Portal));
        assert_eq!(kind_of_stem("Yahibo Portal"), Some(Kind::Portal));
        assert_eq!(kind_of_stem("scenario writer"), Some(Kind::Scenario));
        assert_eq!(kind_of_stem("Yahibo Media Browser"), Some(Kind::Media));
        assert_eq!(kind_of_stem("Matsuko Editor"), None);
    }
    #[test]
    fn args() {
        assert_eq!(from_args(["x"]), Kind::Editor);
        assert_eq!(from_args(["--app=scenario"]), Kind::Scenario);
        assert_eq!(from_args(["--app", "portal"]), Kind::Portal);
        assert_eq!(from_args(["--app=media"]), Kind::Media);
        assert_eq!(from_args(["a.matsuko"]), Kind::Editor);
        assert_eq!(from_args(["--app=nope"]), Kind::Editor);
        let v = |a: &[&str]| a.iter().map(|s| s.to_string()).collect::<Vec<_>>();
        assert_eq!(
            without_app_args(&v(&["--app=portal", "a.matsuko"])),
            v(&["a.matsuko"])
        );
        assert_eq!(
            without_app_args(&v(&["--app", "scenario", "--x"])),
            v(&["--x"])
        );
        assert_eq!(Kind::parse(Kind::Portal.arg()), Some(Kind::Portal));
    }
    #[test]
    fn gd_args() {
        assert_eq!(
            gd_arg(&["--gd-open", "1aB-_x", "--gd-name", "番組.matsuko"]),
            Some(("1aB-_x".into(), "番組.matsuko".into()))
        );
        assert_eq!(gd_arg(&["--gd-open", "a/b"]), None);
        assert_eq!(gd_arg(&["--app=portal"]), None);
    }

    #[test]
    fn open_dir() {
        assert_eq!(
            open_dir_arg(&["--open-dir", "C:/a b"]),
            Some("C:/a b".into())
        );
        assert_eq!(open_dir_arg(&["--open-dir=/x"]), Some("/x".into()));
        assert_eq!(open_dir_arg(&["--app=portal"]), None);
    }
}
