//! Scenario Writer のデスクトップ版：ネットにつながっているときは、サイトの Scenario Writer を窓で開く
//! （docs/cloud-sync-plan.md の段階 2）
//!
//! - チーム・同時編集・クラウドへの保存は、ブラウザ版とまったく同じ（サイトの画面そのもの）
//! - ログインは Portal と共有する：Portal がログインすると、共有のファイル（account.json）に書き、
//!   サイトの画面を読み込んだときに、その画面のログインにする（まだログインしていないときだけ）
//! - サイトの画面からは、アプリの命令を呼ばない（遠くのページに命令を許すと、すべての命令の許可の仕組みが変わるため）。
//!   代わりに、決まったアドレス（`__ysw/…`）への移動を Rust で受けて止める
//! - ネットにつながっていないとき・「この PC のプロジェクト」を選んだときは、今までの scenario.html（この PC の中だけ）

use std::path::PathBuf;
use std::sync::Mutex;
use tauri::webview::{DownloadEvent, NewWindowResponse, PageLoadEvent};
use tauri::{AppHandle, Manager, Url, WebviewUrl, WebviewWindowBuilder, Wry};

const SITE_ORIGIN: &str = "https://yahibostudio.pages.dev";
/// サイトの Scenario Writer
pub const SW_URL: &str = "https://yahibostudio.pages.dev/scenario/";
/// サイトの画面から Rust に頼むときのアドレス（移動を止めて、ここで受ける）
const HOOK: &str = "https://yahibostudio.pages.dev/__ysw/";
/// ログインの小さな窓を、アプリの中で開いてよいところ（クラウドのログイン）
const AUTH_HOSTS: [&str; 3] = [
    "login.microsoftonline.com",
    "login.live.com",
    "accounts.google.com",
];

/// Portal から頼まれた、開くサイトのアドレス
static PENDING: Mutex<Option<String>> = Mutex::new(None);

/// サイトの Scenario Writer のアドレスとして開いてよいか（?p=… などの問い合わせだけ）
pub fn url_ok(u: &str) -> bool {
    u.strip_prefix(SW_URL).is_some_and(|q| {
        (q.is_empty() || q.starts_with('?'))
            && q.chars()
                .all(|c| c.is_ascii_alphanumeric() || "?&=%-_.~+".contains(c))
    })
}

pub fn set_pending(u: String) {
    *PENDING.lock().unwrap() = Some(u);
}

pub fn take_pending() -> Option<String> {
    PENDING.lock().unwrap().take()
}

/// 引数の --sw-url（Windows で、Portal が別のプログラムの Scenario Writer に頼むとき）
pub fn url_arg<S: AsRef<str>>(args: &[S]) -> Option<String> {
    let v: Vec<&str> = args.iter().map(|a| a.as_ref()).collect();
    v.iter()
        .enumerate()
        .find_map(|(i, a)| {
            a.strip_prefix("--sw-url=")
                .map(|s| s.to_string())
                .or_else(|| {
                    (*a == "--sw-url")
                        .then(|| v.get(i + 1).map(|s| s.to_string()))
                        .flatten()
                })
        })
        .filter(|u| url_ok(u))
}

/// この PC の中だけの Scenario Writer（scenario.html）のアドレス
pub fn local_url() -> Url {
    let s = if cfg!(windows) {
        "http://tauri.localhost/scenario.html?local=1"
    } else {
        "tauri://localhost/scenario.html?local=1"
    };
    Url::parse(s).expect("local url")
}

/// この PC の Scenario Writer（scenario.html）のアドレス。?local=1 を付けないので、「この PC」を選んだことにはしない
pub fn app_url() -> Url {
    let s = if cfg!(windows) {
        "http://tauri.localhost/scenario.html"
    } else {
        "tauri://localhost/scenario.html"
    };
    Url::parse(s).expect("app url")
}

/* ---------- プロジェクトファイル（.swdx）：ダブルクリック・「このアプリで開く」 ---------- */

/// 開くように頼まれた .swdx（画面の準備ができてから sw_take_file で受け取る）
static PENDING_FILE: Mutex<Option<PathBuf>> = Mutex::new(None);

/// Scenario Writer のプロジェクトファイルか（拡張子 .swdx）
pub fn is_swdx(p: &std::path::Path) -> bool {
    p.extension()
        .is_some_and(|e| e.eq_ignore_ascii_case("swdx"))
}

/// 引数の中の .swdx（あるファイル）
pub fn swdx_arg<S: AsRef<str>>(args: &[S]) -> Option<PathBuf> {
    args.iter()
        .map(|a| PathBuf::from(a.as_ref()))
        .find(|p| is_swdx(p) && p.is_file())
}

pub fn set_pending_file(p: PathBuf) {
    *PENDING_FILE.lock().unwrap() = Some(p);
}

/// .swdx を Scenario Writer で開く：窓がもうあれば、この PC の画面に移る（画面が読み込まれたら受け取る）
pub fn open_file(app: &AppHandle, p: PathBuf) {
    // Windows で別々のアプリのとき：Scenario Writer のプログラムに渡す
    if crate::apps::separate() && crate::apps::current() != crate::apps::Kind::Scenario {
        if let Err(e) = crate::apps::launch(
            crate::apps::Kind::Scenario,
            &[p.to_string_lossy().to_string()],
        ) {
            log::error!("Scenario Writer を開けませんでした：{e}");
        }
        return;
    }
    set_pending_file(p);
    if let Some(w) = app.get_webview_window("scenario") {
        let _ = w.navigate(app_url());
    }
    if let Err(e) = crate::apps::open(app, crate::apps::Kind::Scenario) {
        log::error!("Scenario Writer を開けませんでした：{e}");
    }
}

#[derive(serde::Serialize)]
pub struct SwFile {
    name: String,
    json: String,
}

/// 画面から：開くように頼まれた .swdx の中身（project.json）を受け取る（1 回だけ）
#[tauri::command]
pub fn sw_take_file() -> Result<Option<SwFile>, String> {
    let Some(p) = PENDING_FILE.lock().unwrap().take() else {
        return Ok(None);
    };
    let b = std::fs::read(&p).map_err(|e| format!("読み込めませんでした：{e}"))?;
    let json = if b.starts_with(b"PK") {
        crate::script::swdx_json(&b)?
    } else {
        String::from_utf8(b).map_err(|_| "読み込めませんでした".to_string())?
    };
    let name = p
        .file_stem()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_default();
    Ok(Some(SwFile { name, json }))
}

/* ---------- ログインの共有（Portal とサイトの画面） ---------- */

/// アプリどうしで共有するログイン（Windows で別々のプログラムでも同じ場所）
fn acct_path(app: &AppHandle) -> Option<PathBuf> {
    app.path()
        .data_dir()
        .ok()
        .map(|d| d.join("Yahibo Studio").join("account.json"))
}

/// ログインの中身：pid・tok があるものだけ。ほかの項目は名前・メール・方法だけ残す
fn clean_acct(s: &str) -> Option<serde_json::Value> {
    let v: serde_json::Value = serde_json::from_str(s).ok()?;
    let g = |k: &str| v.get(k).and_then(|x| x.as_str()).unwrap_or("").to_string();
    let (pid, tok) = (g("pid"), g("tok"));
    let ok = |x: &str| {
        !x.is_empty()
            && x.len() <= 200
            && x.chars()
                .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
    };
    if !ok(&pid) || !ok(&tok) {
        return None;
    }
    Some(
        serde_json::json!({ "pid": pid, "tok": tok, "name": g("name"), "email": g("email"), "prov": g("prov") }),
    )
}

fn acct_read(app: &AppHandle) -> Option<serde_json::Value> {
    let s = std::fs::read_to_string(acct_path(app)?).ok()?;
    clean_acct(&s)
}

fn acct_write(app: &AppHandle, v: Option<&serde_json::Value>) -> Result<(), String> {
    let p = acct_path(app).ok_or("保存の場所がありません")?;
    match v {
        Some(v) => {
            if let Some(d) = p.parent() {
                std::fs::create_dir_all(d).map_err(|e| e.to_string())?;
            }
            std::fs::write(&p, v.to_string()).map_err(|e| e.to_string())
        }
        None => {
            let _ = std::fs::remove_file(&p);
            Ok(())
        }
    }
}

/// サイトの画面を、共有のログインにする（その画面でまだログインしていないとき・前に入れたものと違うときだけ）
fn inject_js(a: &serde_json::Value) -> String {
    format!(
        "(function(a){{try{{if(location.origin!=='{SITE_ORIGIN}')return;\
var c=null;try{{c=JSON.parse(localStorage.getItem('ysw.team')||'null')}}catch(e){{}}\
if(c&&c.ms)return;if(localStorage.getItem('ysw.desklast')===a.tok)return;\
localStorage.setItem('ysw.desklast',a.tok);if(c)localStorage.setItem('ysw.team.prev',JSON.stringify(c));\
localStorage.setItem('ysw.team',JSON.stringify({{pid:a.pid,tok:a.tok,name:a.name,email:a.email,ms:true,prov:a.prov}}));\
location.reload()}}catch(e){{}}}})({a})"
    )
}

fn inject(app: &AppHandle) {
    let Some(a) = acct_read(app) else { return };
    if let Some(w) = app.get_webview_window("scenario") {
        if w.url().is_ok_and(|u| u.as_str().starts_with(SITE_ORIGIN)) {
            let _ = w.eval(inject_js(&a));
        }
    }
}

/// Portal から：共有のログインを読む
#[tauri::command]
pub fn acct_get(app: AppHandle) -> Option<String> {
    acct_read(&app).map(|v| v.to_string())
}

/// Portal から：共有のログインを書く（None で解除）。開いている Scenario Writer にも知らせる
#[tauri::command]
pub fn acct_set(app: AppHandle, v: Option<String>) -> Result<(), String> {
    match v {
        Some(s) => {
            let a = clean_acct(&s).ok_or("ログインの形が違います")?;
            acct_write(&app, Some(&a))?;
            inject(&app);
            Ok(())
        }
        None => acct_write(&app, None),
    }
}

/* ---------- 窓 ---------- */

/// サイトの画面に入れる script：デスクトップ版の印・タイトルバー・「この PC のプロジェクト」のボタン
fn init_script() -> String {
    let tb = include_str!("../../src/titlebar.js");
    format!(
        "if(location.origin==='{SITE_ORIGIN}'){{window.__yswApp='desktop';\n{tb}\n\
document.addEventListener('DOMContentLoaded',function(){{var h=document.querySelector('header');if(!h)return;\
var b=document.createElement('button');b.type='button';b.id='ysw-local';b.title='この PC のプロジェクト';b.setAttribute('aria-label','この PC のプロジェクト');\
b.style.cssText='background:none;border:0;color:inherit;cursor:pointer;padding:0 6px;display:flex;align-items:center;opacity:.8';\
b.innerHTML='<svg viewBox=\"0 0 24 24\" width=\"16\" height=\"16\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.8\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><rect x=\"3\" y=\"4\" width=\"18\" height=\"12\" rx=\"1.5\"/><path d=\"M8 20h8M12 16v4\"/></svg>';\
b.onclick=function(){{location.href='{HOOK}local'}};h.appendChild(b);if(window.MTB)window.MTB.init(h)}});}}"
    )
}

/// いつものブラウザーで開く（http・https だけ）
fn open_browser(u: &Url) {
    if !matches!(u.scheme(), "http" | "https") {
        return;
    }
    let _ = crate::apps::open_in_browser(u.as_str());
}

/// サイトの画面からの頼み（`__ysw/…`）
fn hook(app: &AppHandle, u: &Url) {
    let what = u.path().trim_start_matches("/__ysw/");
    match what {
        "local" => {
            let a = app.clone();
            std::thread::spawn(move || {
                if let Some(w) = a.get_webview_window("scenario") {
                    let _ = w.navigate(local_url());
                }
            });
        }
        "acct" => {
            if let Some((_, d)) = u.query_pairs().find(|(k, _)| k == "d") {
                if let Some(a) = clean_acct(&d) {
                    let _ = acct_write(app, Some(&a));
                }
            }
        }
        _ => {}
    }
}

/// 移動してよいか。サイト・この PC の画面はよい。サイトの Portal はデスクトップ版の Portal を開く。ほかはブラウザーで開く
fn on_nav(app: &AppHandle, u: &Url) -> bool {
    if !matches!(u.scheme(), "http" | "https") {
        return true;
    }
    let s = u.as_str();
    if u.host_str() == Some("tauri.localhost") {
        return true;
    }
    if s.starts_with(HOOK) {
        hook(app, u);
        return false;
    }
    if s.starts_with(&format!("{SITE_ORIGIN}/app/")) {
        let a = app.clone();
        std::thread::spawn(move || {
            if let Err(e) = crate::apps::open(&a, crate::apps::Kind::Portal) {
                log::error!("Portal を開けませんでした：{e}");
            }
        });
        return false;
    }
    if s.starts_with(&format!("{SITE_ORIGIN}/")) || AUTH_HOSTS.contains(&u.host_str().unwrap_or(""))
    {
        return true;
    }
    open_browser(u);
    false
}

/// ダウンロード：「ダウンロード」のフォルダーに保存して、画面に知らせる
fn on_dl(app: &AppHandle, ev: DownloadEvent<'_>) -> bool {
    match ev {
        DownloadEvent::Requested { url, destination } => {
            let Ok(dir) = app.path().download_dir() else {
                return false;
            };
            let name = crate::mediabrowser::file_name(destination, &url);
            *destination = crate::mediabrowser::unique(&dir, &name);
            true
        }
        DownloadEvent::Finished { path, success, .. } => {
            let msg = match (success, path) {
                (true, Some(p)) => format!(
                    "ダウンロードに保存しました：{}",
                    p.file_name()
                        .map(|n| n.to_string_lossy().to_string())
                        .unwrap_or_default()
                ),
                (true, None) => "ダウンロードに保存しました".into(),
                _ => "保存できませんでした".into(),
            };
            if let Some(w) = app.get_webview_window("scenario") {
                let m = serde_json::Value::String(msg).to_string();
                let _ = w.eval(format!(
                    "(function(m){{var d=document.createElement('div');d.setAttribute('role','status');d.textContent=m;\
d.style.cssText='position:fixed;left:50%;bottom:24px;transform:translateX(-50%);z-index:99999;background:#222;color:#fff;padding:8px 14px;border-radius:6px;font:13px system-ui,sans-serif';\
document.body.appendChild(d);setTimeout(function(){{d.remove()}},3500)}})({m})"
                ));
            }
            true
        }
        _ => true,
    }
}

/// Scenario Writer の窓を作る。url：サイトのアドレス（Portal から）。None なら scenario.html（ネットにつながっていればサイトに移る）
pub fn builder(
    app: &AppHandle,
    url: Option<String>,
) -> Result<WebviewWindowBuilder<'_, Wry, AppHandle>, String> {
    let wurl = match url.and_then(|u| Url::parse(&u).ok()) {
        Some(u) => WebviewUrl::External(u),
        None => WebviewUrl::App("scenario.html".into()),
    };
    let (a1, a2, a3) = (app.clone(), app.clone(), app.clone());
    Ok(WebviewWindowBuilder::new(app, "scenario", wurl)
        .title("Scenario Writer")
        .inner_size(1400.0, 900.0)
        .min_inner_size(900.0, 600.0)
        .center()
        .initialization_script(init_script())
        .on_navigation(move |u| on_nav(&a1, u))
        .on_page_load(move |_w, p| {
            if matches!(p.event(), PageLoadEvent::Finished)
                && p.url().as_str().starts_with(SITE_ORIGIN)
            {
                inject(&a2);
            }
        })
        .on_new_window(move |u, _f| {
            if u.scheme() == "about" || AUTH_HOSTS.contains(&u.host_str().unwrap_or("")) {
                return NewWindowResponse::Allow;
            }
            open_browser(&u);
            NewWindowResponse::Deny
        })
        .on_download(move |_w, ev| on_dl(&a3, ev)))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn swdx_files() {
        assert!(is_swdx(std::path::Path::new("a/第3回.swdx")));
        assert!(is_swdx(std::path::Path::new("B.SWDX")));
        assert!(!is_swdx(std::path::Path::new("b.swdx.zip")));
        assert!(!is_swdx(std::path::Path::new("c.matsuko")));
        let d = std::env::temp_dir().join(format!("swdx-test-{}", std::process::id()));
        std::fs::create_dir_all(&d).unwrap();
        let f = d.join("台本.swdx");
        std::fs::write(&f, b"{}").unwrap();
        let s = f.to_string_lossy().to_string();
        assert_eq!(swdx_arg(&["--app=scenario", s.as_str()]), Some(f.clone()));
        assert_eq!(swdx_arg(&["--app=scenario", "nai.swdx"]), None);
        set_pending_file(f.clone());
        let got = sw_take_file().unwrap().unwrap();
        assert_eq!((got.name.as_str(), got.json.as_str()), ("台本", "{}"));
        assert!(sw_take_file().unwrap().is_none());
        std::fs::remove_dir_all(&d).ok();
    }

    #[test]
    fn urls() {
        assert!(url_ok("https://yahibostudio.pages.dev/scenario/"));
        assert!(url_ok(
            "https://yahibostudio.pages.dev/scenario/?p=abc-123&new=1&t=%E5%8F%B0"
        ));
        assert!(!url_ok("https://yahibostudio.pages.dev/scenario/x"));
        assert!(!url_ok("https://yahibostudio.pages.dev/scenario/?p=a\"b"));
        assert!(!url_ok("https://example.com/scenario/"));
        assert_eq!(
            url_arg(&[
                "--app=scenario",
                "--sw-url",
                "https://yahibostudio.pages.dev/scenario/?p=x"
            ]),
            Some("https://yahibostudio.pages.dev/scenario/?p=x".into())
        );
        assert_eq!(url_arg(&["--sw-url=https://evil.example/"]), None);
    }

    #[test]
    fn acct() {
        let a = clean_acct(
            r#"{"pid":"u1","tok":"t_2","name":"山田","email":"a@b.c","prov":"google","x":1}"#,
        )
        .unwrap();
        assert_eq!(a["pid"], "u1");
        assert!(a.get("x").is_none());
        assert!(clean_acct(r#"{"pid":"u1"}"#).is_none());
        assert!(clean_acct(r#"{"pid":"u1","tok":"a'b"}"#).is_none());
        let js = inject_js(&a);
        assert!(js.contains("\"tok\":\"t_2\""));
        assert!(js.contains("ysw.desklast"));
    }
}
