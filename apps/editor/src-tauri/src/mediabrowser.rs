//! Yahibo Media Browser のデスクトップ版（docs/media-browser-plan.md の MB3）
//!
//! - 素材サイトを、窓 "media" の中のタブ（子のウェブ "mbt-<ID>"）で開く。画面（media.html）がタブの帯と道具の帯を描き、
//!   ページを出す場所（論理 px）を mb_tab_bounds で知らせる
//! - ダウンロードを受け取り、保存の場所（初期値は「ダウンロード/Yahibo Media」）に置いて、記録（どのサイトのどのページから）を残す
//! - 「規約を保存」：開いているページの HTML と画面の画像（mbshot.rs）を取る。文はサイトのサーバーに送って保存し、画像はこの PC に置く
//!
//! 開いたサイトのページは、アプリの命令（invoke）を使えない（ローカルのページではないため）。
//! http・https 以外へは移らない。新しい窓を開こうとしたら、新しいタブとして画面に知らせる

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::webview::{DownloadEvent, NewWindowResponse, PageLoadEvent, WebviewBuilder};
use tauri::{AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, Url, WebviewUrl};

/// Media Browser の窓
const WIN: &str = "media";
/// 記録を残すダウンロードの数
const KEEP: usize = 2000;

/// ダウンロードの記録
#[derive(Clone, Debug, Default, Deserialize, Serialize, PartialEq)]
#[serde(default)]
pub struct Rec {
    pub id: String,
    /// 始めた時刻（ミリ秒）
    pub at: u64,
    /// ファイルの名前と置いた場所
    pub name: String,
    pub path: String,
    /// ファイルのアドレスと、ダウンロードしたときに開いていたページ
    pub url: String,
    pub page: String,
    /// サイトの情報（画面から：サイトの ID・名前・持ち主・クレジットの書き方・規約の写しの ID）
    pub ctx: Value,
    /// doing・done・fail
    pub state: String,
    pub size: u64,
    /// ほかの保存先（クラウドの同期フォルダー・チームの共有フォルダー）への写し
    pub copies: Vec<Copy>,
}

/// ほかの保存先への写し
#[derive(Clone, Debug, Default, Deserialize, Serialize, PartialEq)]
#[serde(default)]
pub struct Copy {
    /// 保存先の ID
    pub dest: String,
    pub name: String,
    pub path: String,
    /// doing・done・fail
    pub state: String,
}

/// ほかの保存先
#[derive(Clone, Debug, Default, Deserialize, Serialize, PartialEq)]
#[serde(default)]
pub struct Dest {
    pub id: String,
    /// 画面に出す名前（「OneDrive」「チーム：番組名」など）
    pub name: String,
    /// フォルダー（同期フォルダーなら、その中の「Yahibo Media」に置く）
    pub path: String,
    /// onedrive・gdrive・icloud・dropbox・team・folder
    pub kind: String,
    /// チームのプロジェクトの ID（kind が team のとき）
    pub pid: String,
    /// 写すかどうか
    pub on: bool,
}

/// 設定（保存の場所）
#[derive(Clone, Debug, Default, Deserialize, Serialize)]
#[serde(default)]
struct Conf {
    dir: String,
    dests: Vec<Dest>,
    /// ダウンロードの名前を「サイト名_素材名_日付」にそろえる
    rename: bool,
    /// 日付に使う時差（分。東が正）
    tz: i32,
}

/// タブ → サイトの情報
static CTX: Mutex<Option<HashMap<String, Value>>> = Mutex::new(None);
/// ダウンロード中：ファイルのアドレス → 記録の ID
static PENDING: Mutex<Option<HashMap<String, String>>> = Mutex::new(None);
/// 記録（読み込んだもの）
static RECS: Mutex<Option<Vec<Rec>>> = Mutex::new(None);

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn ok_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 24 && id.bytes().all(|b| b.is_ascii_alphanumeric())
}

fn label(id: &str) -> String {
    format!("mbt-{id}")
}

/// 開いてよいアドレス（http・https だけ）
fn ok_url(u: &Url) -> bool {
    matches!(u.scheme(), "http" | "https") && u.host_str().is_some()
}

fn data_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let d = app.path().app_data_dir().map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&d).map_err(|e| e.to_string())?;
    Ok(d)
}

fn conf_path(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(data_dir(app)?.join("media-browser.json"))
}

fn recs_path(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(data_dir(app)?.join("media-downloads.json"))
}

fn send_path(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(data_dir(app)?.join("media-send.json"))
}

fn read_send(p: &Path) -> Vec<Value> {
    std::fs::read_to_string(p)
        .ok()
        .and_then(|s| serde_json::from_str::<Vec<Value>>(&s).ok())
        .unwrap_or_default()
}

/// Media Browser の「Matsuko Editor に送る」：送る素材を並べておく（Editor が受け取る）
#[tauri::command]
pub fn mb_send(app: AppHandle, item: Value) -> Result<(), String> {
    if !item.get("path").is_some_and(|v| v.is_string()) {
        return Err("素材がありません".into());
    }
    let p = send_path(&app)?;
    let mut l = read_send(&p);
    l.push(item);
    let n = l.len();
    if n > 50 {
        l.drain(..n - 50);
    }
    std::fs::write(&p, serde_json::to_string(&l).map_err(|e| e.to_string())?)
        .map_err(|e| e.to_string())
}

/// Matsuko Editor の「似た素材を探す」：Media Browser で探す条件を置いておく
#[tauri::command]
pub fn mb_find(app: AppHandle, q: Value) -> Result<(), String> {
    let p = data_dir(&app)?.join("media-find.json");
    std::fs::write(&p, serde_json::to_string(&q).map_err(|e| e.to_string())?)
        .map_err(|e| e.to_string())
}

/// Media Browser：探す条件を受け取る（受け取ったら消す）
#[tauri::command]
pub fn mb_take_find(app: AppHandle) -> Result<Value, String> {
    let p = data_dir(&app)?.join("media-find.json");
    let v = std::fs::read_to_string(&p)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or(Value::Null);
    let _ = std::fs::remove_file(&p);
    Ok(v)
}

/// Matsuko Editor：送られた素材を受け取る（受け取ったら空にする）
#[tauri::command]
pub fn mb_take_sent(app: AppHandle) -> Result<Vec<Value>, String> {
    let p = send_path(&app)?;
    let l = read_send(&p);
    if !l.is_empty() {
        let _ = std::fs::remove_file(&p);
    }
    Ok(l)
}

fn read_conf(app: &AppHandle) -> Conf {
    conf_path(app)
        .ok()
        .and_then(|p| std::fs::read_to_string(p).ok())
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

/// 初期の保存の場所：ダウンロード/Yahibo Media
fn default_dir(app: &AppHandle) -> PathBuf {
    app.path()
        .download_dir()
        .or_else(|_| app.path().home_dir())
        .unwrap_or_else(|_| std::env::temp_dir())
        .join("Yahibo Media")
}

/// 保存の場所
fn save_dir(app: &AppHandle) -> PathBuf {
    let c = read_conf(app);
    if !c.dir.is_empty() && Path::new(&c.dir).is_absolute() {
        PathBuf::from(c.dir)
    } else {
        default_dir(app)
    }
}

fn with_recs<T>(app: &AppHandle, f: impl FnOnce(&mut Vec<Rec>) -> T) -> T {
    let mut g = RECS.lock().unwrap();
    if g.is_none() {
        let v: Vec<Rec> = recs_path(app)
            .ok()
            .and_then(|p| std::fs::read_to_string(p).ok())
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or_default();
        *g = Some(v);
    }
    f(g.as_mut().unwrap())
}

fn store_recs(app: &AppHandle) {
    let v = with_recs(app, |v| {
        if v.len() > KEEP {
            let n = v.len() - KEEP;
            v.drain(..n);
        }
        v.clone()
    });
    if let (Ok(p), Ok(s)) = (recs_path(app), serde_json::to_string(&v)) {
        let tmp = p.with_extension("json.tmp");
        if std::fs::write(&tmp, s).is_ok() {
            let _ = std::fs::rename(&tmp, &p);
        }
    }
}

/// ファイルの名前に使えない文字を置き換える
pub fn clean_name(s: &str) -> String {
    let mut o: String = s
        .chars()
        .map(|c| {
            if c.is_control() || matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|') {
                '_'
            } else {
                c
            }
        })
        .collect();
    o = o.trim().trim_matches('.').trim().to_string();
    if o.chars().count() > 120 {
        let ext = Path::new(&o)
            .extension()
            .map(|e| format!(".{}", e.to_string_lossy()))
            .unwrap_or_default();
        let stem: String = o.chars().take(100).collect();
        o = format!("{stem}{ext}");
    }
    if o.is_empty() {
        "download".into()
    } else {
        o
    }
}

/// 同じ名前のファイルがあれば「名前 (2).拡張子」にする
pub fn unique(dir: &Path, name: &str) -> PathBuf {
    let p = dir.join(name);
    if !p.exists() {
        return p;
    }
    let stem = Path::new(name)
        .file_stem()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|| name.to_string());
    let ext = Path::new(name)
        .extension()
        .map(|e| format!(".{}", e.to_string_lossy()))
        .unwrap_or_default();
    for i in 2..10000 {
        let q = dir.join(format!("{stem} ({i}){ext}"));
        if !q.exists() {
            return q;
        }
    }
    dir.join(format!("{stem}-{}{ext}", now_ms()))
}

/// ダウンロードのファイルの名前（ブラウザーの部品が決めた名前。なければアドレスの最後）
pub(crate) fn file_name(dest: &Path, url: &Url) -> String {
    let n = dest
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .filter(|n| !n.is_empty())
        .or_else(|| {
            url.path_segments()
                .and_then(|mut s| s.next_back().map(|x| x.to_string()))
                .filter(|x| !x.is_empty())
                .map(|x| percent_decode(&x))
        })
        .unwrap_or_else(|| "download".into());
    clean_name(&n)
}

fn percent_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() {
            let h = |c: u8| (c as char).to_digit(16);
            if let (Some(x), Some(y)) = (h(b[i + 1]), h(b[i + 2])) {
                out.push((x * 16 + y) as u8);
                i += 3;
                continue;
            }
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn tab_ctx(tab: &str) -> Value {
    CTX.lock()
        .unwrap()
        .as_ref()
        .and_then(|m| m.get(tab).cloned())
        .unwrap_or(Value::Null)
}

/// 保存する場所：保存の場所に、同じ名前があれば「名前 (2)」。設定で「サイト名_素材名_日付」にそろえる
fn dest_for(app: &AppHandle, dir: &Path, ctx: &Value, name: String) -> PathBuf {
    let conf = read_conf(app);
    let mut name = name;
    if conf.rename {
        if let Some(site) = ctx.get("name").and_then(|v| v.as_str()) {
            name = auto_name(site, &name, now_ms(), conf.tz);
        }
    }
    unique(dir, &name)
}

/// Windows：右クリックの「名前を付けて保存」などで出る保存の窓を出さず、保存の場所へ直接保存する
/// （そのあとのダウンロードは、いつもの on_download で記録する）
#[cfg(windows)]
fn hook_save_as(app: &AppHandle, v: &tauri::Webview, tab: String) {
    let app = app.clone();
    let _ = v.with_webview(move |pw| unsafe {
        use webview2_com::Microsoft::Web::WebView2::Win32::{
            ICoreWebView2_25, COREWEBVIEW2_SAVE_AS_KIND_DEFAULT,
        };
        use webview2_com::SaveAsUIShowingEventHandler;
        use windows::core::{Interface, HSTRING, PWSTR};
        let Ok(core) = pw.controller().CoreWebView2() else {
            return;
        };
        let Ok(w25) = core.cast::<ICoreWebView2_25>() else {
            return;
        };
        let mut token = 0i64;
        let _ = w25.add_SaveAsUIShowing(
            &SaveAsUIShowingEventHandler::create(Box::new(move |_, args| {
                let Some(args) = args else { return Ok(()) };
                let mut p = PWSTR::null();
                args.SaveAsFilePath(&mut p)?;
                let cur = webview2_com::take_pwstr(p);
                let name = Path::new(&cur)
                    .file_name()
                    .map(|n| clean_name(&n.to_string_lossy()))
                    .filter(|n| !n.is_empty())
                    .unwrap_or_else(|| "download".into());
                let dir = save_dir(&app);
                if std::fs::create_dir_all(&dir).is_err() {
                    return Ok(());
                }
                let to = dest_for(&app, &dir, &tab_ctx(&tab), name);
                args.SetSaveAsFilePath(&HSTRING::from(to.as_os_str()))?;
                args.SetAllowReplace(false)?;
                args.SetKind(COREWEBVIEW2_SAVE_AS_KIND_DEFAULT)?;
                args.SetSuppressDefaultDialog(true)?;
                Ok(())
            })),
            &mut token,
        );
    });
}

pub(crate) fn on_download(app: &AppHandle, tab: &str, page: String, ev: DownloadEvent<'_>) -> bool {
    match ev {
        DownloadEvent::Requested { url, destination } => {
            let dir = save_dir(app);
            if std::fs::create_dir_all(&dir).is_err() {
                let _ = app.emit_to(
                    WIN,
                    "mb-dl",
                    json!({ "error": "保存の場所を作れませんでした" }),
                );
                return false;
            }
            let ctx0 = tab_ctx(tab);
            let path = dest_for(app, &dir, &ctx0, file_name(destination, &url));
            *destination = path.clone();
            let ctx = ctx0;
            let rec = Rec {
                id: format!("d{}", now_ms()),
                at: now_ms(),
                name: path
                    .file_name()
                    .map(|n| n.to_string_lossy().to_string())
                    .unwrap_or_default(),
                path: path.to_string_lossy().to_string(),
                url: url.to_string(),
                page,
                ctx,
                state: "doing".into(),
                size: 0,
                copies: Vec::new(),
            };
            PENDING
                .lock()
                .unwrap()
                .get_or_insert_with(HashMap::new)
                .insert(url.to_string(), rec.id.clone());
            with_recs(app, |v| v.push(rec.clone()));
            store_recs(app);
            let _ = app.emit_to(WIN, "mb-dl", json!({ "rec": rec }));
            true
        }
        DownloadEvent::Finished { url, path, success } => {
            let id = PENDING
                .lock()
                .unwrap()
                .as_mut()
                .and_then(|m| m.remove(url.as_str()));
            let Some(id) = id else { return true };
            let rec = with_recs(app, |v| {
                let r = v.iter_mut().find(|r| r.id == id)?;
                if let Some(p) = path.filter(|p| !p.as_os_str().is_empty()) {
                    r.path = p.to_string_lossy().to_string();
                    if let Some(n) = p.file_name() {
                        r.name = n.to_string_lossy().to_string();
                    }
                }
                let size = std::fs::metadata(&r.path).map(|m| m.len()).unwrap_or(0);
                r.state = if success && size > 0 { "done" } else { "fail" }.into();
                r.size = size;
                Some(r.clone())
            });
            store_recs(app);
            if let Some(rec) = rec {
                let _ = app.emit_to(WIN, "mb-dl", json!({ "rec": rec }));
                if rec.state == "done" {
                    side_meta(app, &rec);
                    start_copies(app, &rec);
                }
            }
            true
        }
        _ => true,
    }
}

/// 同期フォルダー（OneDrive など）の中にある場所なら、その同期フォルダー
fn cloud_root_of(p: &Path) -> Option<PathBuf> {
    crate::cloud::cloud_folders()
        .into_iter()
        .map(|f| PathBuf::from(f.path))
        .find(|r| p.starts_with(r))
}

/// 保存の場所が同期フォルダーの中なら、ダウンロードの横にも素材の元の記録を置く（ブラウザ版・ほかの PC が読む）
fn side_meta(app: &AppHandle, rec: &Rec) {
    let p = PathBuf::from(&rec.path);
    if cloud_root_of(&save_dir(app)).is_none() || cloud_root_of(&p).is_none() {
        return;
    }
    if let (Some(dir), Some(n)) = (p.parent(), p.file_name()) {
        let _ = std::fs::write(
            dir.join(meta_name(&n.to_string_lossy())),
            serde_json::to_string_pretty(&meta_json(rec)).unwrap_or_default(),
        );
    }
}

/// 同期フォルダーなら、その中の「Yahibo Media」に置く
fn dest_root(d: &Dest) -> PathBuf {
    let p = PathBuf::from(&d.path);
    if matches!(
        d.kind.as_str(),
        "onedrive" | "gdrive" | "icloud" | "dropbox"
    ) {
        p.join("Yahibo Media")
    } else {
        p
    }
}

/// 写す先のフォルダー：<保存先>/<サイトの名前>
fn copy_dir(d: &Dest, ctx: &Value) -> PathBuf {
    let site = ctx
        .get("name")
        .and_then(|v| v.as_str())
        .filter(|s| !s.trim().is_empty())
        .map(clean_name)
        .unwrap_or_else(|| "その他".into());
    dest_root(d).join(site)
}

/// 写しの横に置く、素材の元の記録（ほかの PC・Matsuko Editor が読む）
pub fn meta_json(rec: &Rec) -> Value {
    json!({
        "v": 1,
        "app": "Yahibo Media Browser",
        "name": rec.name,
        "url": rec.url,
        "page": rec.page,
        "at": rec.at,
        "size": rec.size,
        "site": rec.ctx,
    })
}

/// 記録のファイルの名前：<ファイル>.ymeta.json
pub fn meta_name(name: &str) -> String {
    format!("{name}.ymeta.json")
}

/// 1 つの保存先へ写す（ファイルと記録）
fn copy_one(src: &Path, d: &Dest, rec: &Rec) -> Result<PathBuf, String> {
    let dir = copy_dir(d, &rec.ctx);
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let to = unique(&dir, &rec.name);
    let name = to
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_default();
    // 書きかけのファイルを同期させないよう、~$ の名前で写してから名前を変える
    let tmp = dir.join(format!("~${name}.part"));
    std::fs::copy(src, &tmp).map_err(|e| e.to_string())?;
    if let Err(e) = std::fs::rename(&tmp, &to) {
        let _ = std::fs::remove_file(&tmp);
        return Err(e.to_string());
    }
    let mut m = meta_json(rec);
    m["name"] = json!(name);
    let _ = std::fs::write(
        dir.join(meta_name(&name)),
        serde_json::to_string_pretty(&m).unwrap_or_default(),
    );
    Ok(to)
}

fn set_copies(app: &AppHandle, id: &str, cps: Vec<Copy>) {
    let r = with_recs(app, |v| {
        let r = v.iter_mut().find(|r| r.id == id)?;
        r.copies = cps;
        Some(r.clone())
    });
    store_recs(app);
    if let Some(r) = r {
        let _ = app.emit_to(WIN, "mb-dl", json!({ "rec": r }));
    }
}

/// ダウンロードが終わったら、選んである保存先へ写す（別のスレッドで）
fn start_copies(app: &AppHandle, rec: &Rec) {
    // 保存の場所と同じ場所（同期フォルダーの「Yahibo Media」を保存の場所にしたときなど）には写さない
    let dir = save_dir(app);
    let dests: Vec<Dest> = read_conf(app)
        .dests
        .into_iter()
        .filter(|d| d.on && Path::new(&d.path).is_absolute() && !dir.starts_with(dest_root(d)))
        .collect();
    if dests.is_empty() {
        return;
    }
    let mut cps: Vec<Copy> = dests
        .iter()
        .map(|d| Copy {
            dest: d.id.clone(),
            name: d.name.clone(),
            path: String::new(),
            state: "doing".into(),
        })
        .collect();
    set_copies(app, &rec.id, cps.clone());
    let app = app.clone();
    let rec = rec.clone();
    std::thread::spawn(move || {
        let src = PathBuf::from(&rec.path);
        for (i, d) in dests.iter().enumerate() {
            match copy_one(&src, d, &rec) {
                Ok(p) => {
                    cps[i].path = p.to_string_lossy().to_string();
                    cps[i].state = "done".into();
                }
                Err(_) => cps[i].state = "fail".into(),
            }
            set_copies(&app, &rec.id, cps.clone());
        }
    });
}

/// 画面から：サイトのタブを開く（あれば、そのタブで開き直す）。x・y・w・h はページを出す場所（論理 px）
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn mb_tab_open(
    app: AppHandle,
    id: String,
    url: String,
    x: f64,
    y: f64,
    w: f64,
    h: f64,
    ctx: Value,
) -> Result<(), String> {
    if !ok_id(&id) {
        return Err("タブの名前が違います".into());
    }
    let u: Url = url.parse().map_err(|_| "アドレスが正しくありません")?;
    if !ok_url(&u) {
        return Err("http か https のアドレスだけを開けます".into());
    }
    CTX.lock()
        .unwrap()
        .get_or_insert_with(HashMap::new)
        .insert(id.clone(), ctx);
    let lb = label(&id);
    if let Some(v) = app.get_webview(&lb) {
        v.navigate(u).map_err(|e| e.to_string())?;
        return Ok(());
    }
    let win = app
        .get_window(WIN)
        .ok_or("Media Browser の窓がありません")?;
    let (a1, a2, a3, a4) = (app.clone(), app.clone(), app.clone(), app.clone());
    let (i1, i2, i3, i4) = (id.clone(), id.clone(), id.clone(), id.clone());
    #[allow(unused_mut)]
    let mut b = WebviewBuilder::new(&lb, WebviewUrl::External(u))
        .on_navigation(ok_url)
        .on_page_load(move |_v, p| {
            let _ = a1.emit_to(
                WIN,
                "mb-nav",
                json!({ "id": i1, "url": p.url().as_str(), "loading": matches!(p.event(), PageLoadEvent::Started) }),
            );
        })
        .on_document_title_changed(move |_v, t| {
            let _ = a2.emit_to(WIN, "mb-title", json!({ "id": i2, "title": t }));
        })
        .on_new_window(move |u, _f| {
            if ok_url(&u) {
                let _ = a4.emit_to(WIN, "mb-newtab", json!({ "from": i4, "url": u.as_str() }));
            }
            NewWindowResponse::Deny
        });
    // Linux では、ダウンロードを gtkhost が受ける（wry の受け方では、保存の場所を決める前の知らせが届かないため）
    #[cfg(not(target_os = "linux"))]
    {
        b = b.on_download(move |v, ev| {
            let page = v.url().map(|u| u.to_string()).unwrap_or_default();
            on_download(&a3, &i3, page, ev)
        });
    }
    #[cfg(target_os = "linux")]
    let _ = (&a3, &i3);
    let _v = win
        .add_child(
            b,
            LogicalPosition::new(x.max(0.0), y.max(0.0)),
            LogicalSize::new(w.max(1.0), h.max(1.0)),
        )
        .map_err(|e| e.to_string())?;
    #[cfg(target_os = "linux")]
    {
        gtkhost::place(&_v, x, y, w, h);
        gtkhost::downloads(&_v, app.clone(), id);
    }
    #[cfg(windows)]
    hook_save_as(&app, &_v, id);
    Ok(())
}

/// 画面から：タブのページを出す場所を変える（窓の大きさが変わったときなど）
#[tauri::command]
pub async fn mb_tab_bounds(
    app: AppHandle,
    id: String,
    x: f64,
    y: f64,
    w: f64,
    h: f64,
) -> Result<(), String> {
    let v = app.get_webview(&label(&id)).ok_or("タブがありません")?;
    #[cfg(target_os = "linux")]
    {
        gtkhost::place(&v, x, y, w, h);
        Ok(())
    }
    #[cfg(not(target_os = "linux"))]
    {
        v.set_position(LogicalPosition::new(x.max(0.0), y.max(0.0)))
            .map_err(|e| e.to_string())?;
        v.set_size(LogicalSize::new(w.max(1.0), h.max(1.0)))
            .map_err(|e| e.to_string())
    }
}

/// 画面から：そのタブだけを見せる（空なら、どのタブも隠す：ホーム・ダイアログを出すとき）
#[tauri::command]
pub async fn mb_tab_show(app: AppHandle, id: String) {
    let want = label(&id);
    for (l, v) in app.webviews() {
        if l.starts_with("mbt-") {
            let _ = if l == want { v.show() } else { v.hide() };
        }
    }
}

/// 画面から：タブを閉じる
#[tauri::command]
pub async fn mb_tab_close(app: AppHandle, id: String) {
    if let Some(v) = app.get_webview(&label(&id)) {
        let _ = v.close();
    }
    if let Some(m) = CTX.lock().unwrap().as_mut() {
        m.remove(&id);
    }
}

/// 画面から：戻る・進む・再読み込み・止める
#[tauri::command]
pub async fn mb_tab_go(app: AppHandle, id: String, act: String) -> Result<(), String> {
    let v = app.get_webview(&label(&id)).ok_or("タブがありません")?;
    match act.as_str() {
        "back" => v.eval("history.back()"),
        "forward" => v.eval("history.forward()"),
        "reload" => v.reload(),
        "stop" => v.eval("window.stop()"),
        _ => return Err("知らない操作です".into()),
    }
    .map_err(|e| e.to_string())
}

/// 画面から：タブのサイトの情報を変える（規約の写しを保存したあとなど）
#[tauri::command]
pub fn mb_tab_ctx(id: String, ctx: Value) {
    CTX.lock()
        .unwrap()
        .get_or_insert_with(HashMap::new)
        .insert(id, ctx);
}

/// 規約を保存するときに取るもの
#[derive(Serialize)]
pub struct Capture {
    pub url: String,
    pub html: String,
    /// 画面の画像を置いた場所（取れなかったら空）
    pub shot: String,
    /// 画面の画像を取れなかったわけ
    pub shot_err: String,
}

/// 画面から：開いているページの HTML と画面の画像を取る
#[tauri::command]
pub async fn mb_tab_capture(app: AppHandle, id: String) -> Result<Capture, String> {
    let v = app.get_webview(&label(&id)).ok_or("タブがありません")?;
    let url = v.url().map(|u| u.to_string()).unwrap_or_default();
    // HTML（2 MB まで）
    let (tx, rx) = tokio::sync::oneshot::channel::<String>();
    let tx = Mutex::new(Some(tx));
    v.eval_with_callback(
        "(function(){try{return document.documentElement.outerHTML.slice(0,2000000)}catch(e){return ''}})()",
        move |s| {
            if let Some(t) = tx.lock().unwrap().take() {
                let _ = t.send(s);
            }
        },
    )
    .map_err(|e| e.to_string())?;
    let raw = tokio::time::timeout(std::time::Duration::from_secs(10), rx)
        .await
        .map_err(|_| "ページの応答がありませんでした")?
        .map_err(|_| "ページの文を取れませんでした")?;
    let html: String = serde_json::from_str(&raw).unwrap_or_default();
    if html.is_empty() {
        return Err("ページの文を取れませんでした".into());
    }
    // 画面の画像
    let (shot, shot_err) = match shot_png(&v).await {
        Ok(png) => {
            let host = Url::parse(&url)
                .ok()
                .and_then(|u| u.host_str().map(|h| h.to_string()))
                .unwrap_or_else(|| "page".into());
            let dir = save_dir(&app).join("規約の画面").join(clean_name(&host));
            match std::fs::create_dir_all(&dir).and_then(|_| {
                let p = unique(&dir, &format!("{}.png", stamp(now_ms())));
                std::fs::write(&p, png).map(|_| p)
            }) {
                Ok(p) => (p.to_string_lossy().to_string(), String::new()),
                Err(e) => (String::new(), e.to_string()),
            }
        }
        Err(e) => (String::new(), e),
    };
    Ok(Capture {
        url,
        html,
        shot,
        shot_err,
    })
}

/// 時刻（ミリ秒）を「20261212-153000」の形（UTC）にする。ファイルの名前が重ならないようにするためのもの
pub fn stamp(ms: u64) -> String {
    let s = ms / 1000;
    let (d, t) = (s / 86400, s % 86400);
    // 1970-01-01 からの日数を年月日に直す（Howard Hinnant の方法）
    let z = d as i64 + 719468;
    let era = z.div_euclid(146097);
    let doe = z - era * 146097;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let dd = doy - (153 * mp + 2) / 5 + 1;
    let mm = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = if mm <= 2 { y + 1 } else { y };
    format!(
        "{y:04}{mm:02}{dd:02}-{:02}{:02}{:02}",
        t / 3600,
        t % 3600 / 60,
        t % 60
    )
}

/// 画面の画像（PNG）を取る（OS ごと。mbshot.rs）
async fn shot_png(v: &tauri::Webview) -> Result<Vec<u8>, String> {
    let (tx, rx) = tokio::sync::oneshot::channel::<Result<Vec<u8>, String>>();
    let done: crate::mbshot::Done = Box::new(move |r| {
        let _ = tx.send(r);
    });
    #[cfg(any(windows, target_os = "macos", target_os = "linux"))]
    {
        v.with_webview(move |pw| {
            #[cfg(windows)]
            crate::mbshot::capture_win(&pw.controller(), done);
            #[cfg(target_os = "macos")]
            unsafe {
                crate::mbshot::capture_mac(pw.inner(), done)
            };
            #[cfg(target_os = "linux")]
            crate::mbshot::capture_gtk(&pw.inner(), done);
        })
        .map_err(|e| e.to_string())?;
    }
    #[cfg(not(any(windows, target_os = "macos", target_os = "linux")))]
    {
        let _ = v;
        done(Err("この OS では画面の画像を取れません".into()));
    }
    tokio::time::timeout(std::time::Duration::from_secs(15), rx)
        .await
        .map_err(|_| "画面の画像を取れませんでした（時間切れ）".to_string())?
        .map_err(|_| "画面の画像を取れませんでした".to_string())?
}

/// 画面から：ダウンロードの記録（新しい順）
#[tauri::command]
pub fn mb_downloads(app: AppHandle) -> Vec<Rec> {
    let mut v = with_recs(&app, |v| v.clone());
    v.reverse();
    v
}

/// 画面から：記録を消す（ファイルは消さない）
#[tauri::command]
pub fn mb_download_forget(app: AppHandle, id: String) {
    with_recs(&app, |v| v.retain(|r| r.id != id));
    store_recs(&app);
}

/// 保存の場所・記録のファイル・規約の画面の画像だけを開いてよい
fn allowed(app: &AppHandle, p: &Path) -> bool {
    let Ok(p) = p.canonicalize() else {
        return false;
    };
    if let Ok(d) = save_dir(app).canonicalize() {
        if p.starts_with(&d) {
            return true;
        }
    }
    with_recs(app, |v| {
        v.iter()
            .any(|r| Path::new(&r.path).canonicalize().is_ok_and(|q| q == p))
    })
}

/// 画面から：一覧のまま試聴するために、ファイルを画面から読めるようにする（記録のファイル・保存の場所・保存先の中だけ）
#[tauri::command]
pub fn mb_listen(app: AppHandle, path: String) -> Result<(), String> {
    let p = Path::new(&path);
    let ok = allowed(&app, p)
        || p.canonicalize().is_ok_and(|q| {
            read_conf(&app)
                .dests
                .iter()
                .filter_map(|d| Path::new(&d.path).canonicalize().ok())
                .any(|d| q.starts_with(d))
        });
    if !ok {
        return Err("このファイルは開けません".into());
    }
    app.asset_protocol_scope()
        .allow_file(p)
        .map_err(|e| e.to_string())
}

/// 画面から：ファイルを OS のアプリで開く（reveal でフォルダーの中で見せる）
#[tauri::command]
pub fn mb_open_path(app: AppHandle, path: String, reveal: bool) -> Result<(), String> {
    let p = PathBuf::from(&path);
    if !allowed(&app, &p) {
        return Err("開けないファイルです".into());
    }
    let r = if cfg!(target_os = "windows") {
        if reveal {
            std::process::Command::new("explorer")
                .arg(format!("/select,{}", p.display()))
                .spawn()
        } else {
            std::process::Command::new("explorer").arg(&p).spawn()
        }
    } else if cfg!(target_os = "macos") {
        let mut c = std::process::Command::new("open");
        if reveal {
            c.arg("-R");
        }
        c.arg(&p).spawn()
    } else {
        let target = if reveal && p.is_file() {
            p.parent().map(|d| d.to_path_buf()).unwrap_or(p.clone())
        } else {
            p.clone()
        };
        std::process::Command::new("xdg-open").arg(target).spawn()
    };
    r.map(|_| ()).map_err(|e| format!("開けませんでした：{e}"))
}

/// 画面から：保存の場所（今の場所と初期の場所）
#[tauri::command]
pub fn mb_conf(app: AppHandle) -> Value {
    json!({
        "dir": save_dir(&app).to_string_lossy(),
        "def": default_dir(&app).to_string_lossy(),
        "dests": read_conf(&app).dests,
        "rename": read_conf(&app).rename,
        "found": crate::cloud::cloud_folders(),
    })
}

fn write_conf(app: &AppHandle, c: &Conf) -> Result<(), String> {
    let p = conf_path(app)?;
    std::fs::write(p, serde_json::to_string(c).map_err(|e| e.to_string())?)
        .map_err(|e| e.to_string())
}

/// 保存先の一覧を確かめる（場所が正しいもの・ID が正しいものだけ、20 件まで）
fn clean_dests(v: Vec<Dest>) -> Result<Vec<Dest>, String> {
    let mut o: Vec<Dest> = Vec::new();
    for d in v.into_iter().take(20) {
        if !ok_id(&d.id) || o.iter().any(|x| x.id == d.id) {
            return Err("保存先の ID が正しくありません".into());
        }
        if !Path::new(&d.path).is_absolute() {
            return Err("フォルダーの場所が正しくありません".into());
        }
        let kind = match d.kind.as_str() {
            "onedrive" | "gdrive" | "icloud" | "dropbox" | "team" | "folder" => d.kind.clone(),
            _ => "folder".into(),
        };
        o.push(Dest {
            name: d.name.chars().take(80).collect(),
            pid: d.pid.chars().take(64).collect(),
            kind,
            ..d
        });
    }
    Ok(o)
}

/// 画面から：ほかの保存先（クラウド・チームの共有フォルダー）を決める
#[tauri::command]
pub fn mb_set_dests(app: AppHandle, dests: Vec<Dest>) -> Result<Value, String> {
    let mut c = read_conf(&app);
    c.dests = clean_dests(dests)?;
    write_conf(&app, &c)?;
    Ok(mb_conf(app))
}

/// ライブラリの素材（ほかの保存先にある素材）
#[derive(Clone, Debug, Default, Serialize, PartialEq)]
pub struct LibItem {
    pub dest: String,
    pub kind: String,
    pub name: String,
    pub path: String,
    pub size: u64,
    /// 更新の時刻（ミリ秒）
    pub mt: u64,
    /// 素材の元の記録（.ymeta.json。なければ null）
    pub meta: Value,
}

/// 素材として見るファイル（記録・書きかけ・隠しファイルは除く）
fn lib_file(name: &str) -> bool {
    !(name.starts_with('.')
        || name.starts_with("~$")
        || name.ends_with(".ymeta.json")
        || name.ends_with(".part")
        || name.ends_with(".tmp")
        || name.eq_ignore_ascii_case("desktop.ini")
        || name.eq_ignore_ascii_case("thumbs.db"))
}

/// 保存先のフォルダーの素材を集める（2 段の深さまで、1 つの保存先で 2000 件まで）
pub fn scan_dest(d: &Dest) -> Vec<LibItem> {
    let mut o = Vec::new();
    let mut stack = vec![(dest_root(d), 0u8)];
    while let Some((dir, depth)) = stack.pop() {
        let Ok(rd) = std::fs::read_dir(&dir) else {
            continue;
        };
        for e in rd.flatten() {
            if o.len() >= 2000 {
                return o;
            }
            let name = e.file_name().to_string_lossy().to_string();
            let Ok(md) = e.metadata() else { continue };
            if md.is_dir() {
                if depth < 2 && !name.starts_with('.') {
                    stack.push((e.path(), depth + 1));
                }
                continue;
            }
            if !lib_file(&name) {
                continue;
            }
            let meta = std::fs::read_to_string(dir.join(meta_name(&name)))
                .ok()
                .and_then(|t| serde_json::from_str::<Value>(&t).ok())
                .unwrap_or(Value::Null);
            let mt = md
                .modified()
                .ok()
                .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                .map(|d| d.as_millis() as u64)
                .unwrap_or(0);
            o.push(LibItem {
                dest: d.id.clone(),
                kind: d.kind.clone(),
                name,
                path: e.path().to_string_lossy().to_string(),
                size: md.len(),
                mt,
                meta,
            });
        }
    }
    o
}

/// 画面から（Matsuko Editor の素材ブラウザ）：ほかの保存先にある素材の一覧
#[tauri::command]
pub async fn mb_library(app: AppHandle) -> Value {
    let dests = read_conf(&app).dests;
    // 保存の場所が同期フォルダーの中なら、そこも見る（ブラウザ版・ほかの PC が入れた素材）
    let dir = save_dir(&app);
    let mut scan = dests.clone();
    if cloud_root_of(&dir).is_some() && !dests.iter().any(|d| d.on && dir.starts_with(dest_root(d)))
    {
        scan.push(Dest {
            id: "save".into(),
            name: "保存の場所".into(),
            path: dir.to_string_lossy().to_string(),
            kind: "folder".into(),
            pid: String::new(),
            on: true,
        });
    }
    let items: Vec<LibItem> =
        tauri::async_runtime::spawn_blocking(move || scan.iter().flat_map(scan_dest).collect())
            .await
            .unwrap_or_default();
    json!({ "dests": dests, "items": items })
}

/// 同期フォルダーの「Yahibo Media」の整理の記録（スター・タグなど。ブラウザ版と共有する）
fn lib_file_of(root: &str) -> Result<PathBuf, String> {
    if !crate::cloud::cloud_folders().iter().any(|f| f.path == root) {
        return Err("同期フォルダーが見つかりません".into());
    }
    Ok(PathBuf::from(root).join("Yahibo Media").join(LIB_FILE))
}
pub const LIB_FILE: &str = ".yahibo-library.json";

/// 画面から：整理の記録を読む（なければ空）
#[tauri::command]
pub fn mb_cloud_lib(root: String) -> Result<String, String> {
    let p = lib_file_of(&root)?;
    Ok(std::fs::read_to_string(p).unwrap_or_default())
}

/// 画面から：整理の記録を書く（書きかけを同期させないよう、~$ の名前で書いてから名前を変える）
#[tauri::command]
pub fn mb_cloud_lib_set(root: String, text: String) -> Result<(), String> {
    if text.len() > 2 * 1024 * 1024 || serde_json::from_str::<Value>(&text).is_err() {
        return Err("記録が正しくありません".into());
    }
    let p = lib_file_of(&root)?;
    let dir = p.parent().ok_or("場所が正しくありません")?;
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let tmp = dir.join("~$library.part");
    std::fs::write(&tmp, text).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, &p).map_err(|e| {
        let _ = std::fs::remove_file(&tmp);
        e.to_string()
    })
}

/// 画面から：写しに失敗した保存先へ、もう一度写す
#[tauri::command]
pub fn mb_copy_retry(app: AppHandle, id: String) -> Result<(), String> {
    let rec =
        with_recs(&app, |v| v.iter().find(|r| r.id == id).cloned()).ok_or("記録がありません")?;
    if rec.state != "done" || !Path::new(&rec.path).exists() {
        return Err("元のファイルがありません".into());
    }
    start_copies(&app, &rec);
    Ok(())
}

/// 画面から：保存の場所を変える（空で初期の場所に戻す）
#[tauri::command]
pub fn mb_set_dir(app: AppHandle, dir: String) -> Result<Value, String> {
    if !dir.is_empty() && !Path::new(&dir).is_absolute() {
        return Err("フォルダーの場所が正しくありません".into());
    }
    let mut c = read_conf(&app);
    c.dir = dir;
    write_conf(&app, &c)?;
    Ok(mb_conf(app))
}

/// ダウンロードの名前をそろえるかどうか（tz は日付に使う時差。分）
#[tauri::command]
pub fn mb_set_rename(app: AppHandle, on: bool, tz: i32) -> Result<Value, String> {
    let mut c = read_conf(&app);
    c.rename = on;
    c.tz = tz.clamp(-14 * 60, 14 * 60);
    write_conf(&app, &c)?;
    Ok(mb_conf(app))
}

/// 1970-01-01 からの日数 → 年・月・日
fn civil(days: i64) -> (i64, u32, u32) {
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let m = if mp < 10 { mp + 3 } else { mp - 9 } as u32;
    let y = yoe + era * 400 + i64::from(m <= 2);
    (y, m, d)
}

/// 「サイト名_素材名_20261212.mp3」。名前に使えない文字は除く
pub fn auto_name(site: &str, name: &str, at_ms: u64, tz_min: i32) -> String {
    let (stem, ext) = match name.rfind('.') {
        Some(i) if i > 0 && name.len() - i <= 6 => (&name[..i], &name[i..]),
        _ => (name, ""),
    };
    let days = (at_ms as i64 + i64::from(tz_min) * 60_000).div_euclid(86_400_000);
    let (y, m, d) = civil(days);
    let site: String = if site.trim().is_empty() {
        String::new()
    } else {
        clean_name(site).chars().take(30).collect()
    };
    let stem: String = clean_name(stem).chars().take(60).collect();
    let site = site.trim_matches(['.', ' ', '_']);
    let stem = stem.trim_matches(['.', ' ', '_']);
    let pre = if site.is_empty() || stem.starts_with(&format!("{site}_")) {
        String::new()
    } else {
        format!("{site}_")
    };
    clean_name(&format!("{pre}{stem}_{y:04}{m:02}{d:02}{ext}"))
}

/// Linux：Tauri は窓の中のウェブを、上から順に並べる箱（GtkBox）に入れるので、場所を決められない。
/// 箱の中に好きな場所に置ける入れ物（GtkFixed）を 1 つ入れ、画面とサイトのページをそこへ移して置く
#[cfg(target_os = "linux")]
pub mod gtkhost {
    use gtk::prelude::*;
    use std::cell::RefCell;

    thread_local! {
        static HOST: RefCell<Option<gtk::Fixed>> = const { RefCell::new(None) };
    }

    /// 窓を作った直後に（メインスレッドで）呼ぶ
    pub fn init(w: &tauri::Window) {
        if let Ok(vbox) = w.default_vbox() {
            let f = gtk::Fixed::new();
            vbox.pack_start(&f, true, true, 0);
            f.show();
            HOST.with(|h| *h.borrow_mut() = Some(f));
        }
    }

    thread_local! {
        static TABS: RefCell<Vec<(webkit2gtk::WebView, String)>> = const { RefCell::new(Vec::new()) };
        static HOOKED: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
    }

    /// タブのウェブのダウンロードを受ける（ウェブの文脈ごとに 1 回だけつなぐ）
    pub fn downloads(v: &tauri::Webview, app: tauri::AppHandle, tab: String) {
        let _ = v.with_webview(move |pw| {
            use webkit2gtk::{DownloadExt, URIRequestExt, WebContextExt, WebViewExt};
            let wv = pw.inner();
            TABS.with(|t| {
                let mut t = t.borrow_mut();
                t.retain(|(w, _)| w.parent().is_some());
                t.push((wv.clone(), tab));
            });
            if HOOKED.with(|h| h.replace(true)) {
                return;
            }
            let Some(ctx) = wv.context() else { return };
            ctx.connect_download_started(move |_c, d| {
                let tab = d.web_view().and_then(|w| {
                    TABS.with(|t| {
                        t.borrow()
                            .iter()
                            .find(|(x, _)| *x == w)
                            .map(|(_, id)| id.clone())
                    })
                });
                let Some(tab) = tab else { return };
                let page = d
                    .web_view()
                    .and_then(|w| w.uri())
                    .map(|u| u.to_string())
                    .unwrap_or_default();
                // 保存の場所は、ここで決める（WebKit の版によって decide-destination が来ず、
                // 決めないと今のフォルダーに保存されるため）。名前は、応答を受けたあとに付け直す
                let Some(url) = d.request().and_then(|r| r.uri()).map(|u| u.to_string()) else {
                    return;
                };
                let Ok(u) = url.parse::<tauri::Url>() else {
                    return;
                };
                let mut dest = std::path::PathBuf::new();
                if !super::on_download(
                    &app,
                    &tab,
                    page,
                    tauri::webview::DownloadEvent::Requested {
                        url: u.clone(),
                        destination: &mut dest,
                    },
                ) {
                    d.cancel();
                    return;
                }
                d.set_destination(&dest.to_string_lossy());
                d.connect_decide_destination(|_, _| true);
                let failed = std::rc::Rc::new(std::cell::Cell::new(false));
                let f1 = failed.clone();
                d.connect_failed(move |_, _| f1.set(true));
                let a2 = app.clone();
                d.connect_finished(move |d| {
                    use webkit2gtk::URIResponseExt;
                    let mut path = d
                        .destination()
                        .map(|p| std::path::PathBuf::from(p.as_str()))
                        .unwrap_or_else(|| dest.clone());
                    let want = d
                        .response()
                        .and_then(|r| r.suggested_filename())
                        .map(|n| super::clean_name(n.as_str()))
                        .filter(|n| !n.is_empty());
                    // 保存の場所の外（WebKit が決めた場所）にあれば移し、名前を応答のものにする
                    if !failed.get() && path.is_file() {
                        let dir = dest
                            .parent()
                            .map(|p| p.to_path_buf())
                            .unwrap_or_else(|| super::save_dir(&a2));
                        let name = want
                            .or_else(|| path.file_name().map(|n| n.to_string_lossy().to_string()))
                            .unwrap_or_else(|| "download".into());
                        let here = path.parent() == Some(dir.as_path())
                            && path
                                .file_name()
                                .map(|n| n.to_string_lossy() == name)
                                .unwrap_or(false);
                        if !here {
                            let to = if path == dest
                                && dest
                                    .file_name()
                                    .map(|n| n.to_string_lossy() == name)
                                    .unwrap_or(false)
                            {
                                dest.clone()
                            } else {
                                super::unique(&dir, &name)
                            };
                            let moved = std::fs::rename(&path, &to).is_ok()
                                || (std::fs::copy(&path, &to).is_ok()
                                    && std::fs::remove_file(&path).is_ok());
                            if moved {
                                path = to;
                            }
                        }
                    }
                    super::on_download(
                        &a2,
                        "",
                        String::new(),
                        tauri::webview::DownloadEvent::Finished {
                            url: u.clone(),
                            path: Some(path),
                            success: !failed.get(),
                        },
                    );
                });
            });
        });
    }

    /// ウェブを入れ物へ移し、場所と大きさ（論理 px）を決める
    pub fn place(v: &tauri::Webview, x: f64, y: f64, w: f64, h: f64) {
        let (x, y) = (x.max(0.0).round() as i32, y.max(0.0).round() as i32);
        let (w, h) = (w.max(1.0).round() as i32, h.max(1.0).round() as i32);
        let _ = v.with_webview(move |pw| {
            let widget: gtk::Widget = pw.inner().upcast();
            HOST.with(|hc| {
                let Some(f) = hc.borrow().clone() else { return };
                let fw: gtk::Widget = f.clone().upcast();
                match widget.parent() {
                    Some(p) if p == fw => f.move_(&widget, x, y),
                    Some(p) => {
                        if let Ok(c) = p.downcast::<gtk::Container>() {
                            c.remove(&widget);
                        }
                        f.put(&widget, x, y);
                    }
                    None => f.put(&widget, x, y),
                }
                widget.set_size_request(w, h);
            });
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names() {
        assert_eq!(clean_name("a/b:c?.mp3"), "a_b_c_.mp3");
        assert_eq!(clean_name("  ..  "), "download");
        assert_eq!(clean_name("曲.wav"), "曲.wav");
        let long = "あ".repeat(200) + ".mp3";
        let c = clean_name(&long);
        assert!(c.ends_with(".mp3") && c.chars().count() == 104);
        let u: Url = "https://x.example/files/%E6%9B%B2%201.mp3?dl=1"
            .parse()
            .unwrap();
        assert_eq!(file_name(Path::new(""), &u), "曲 1.mp3");
        assert_eq!(file_name(Path::new("/tmp/a.zip"), &u), "a.zip");
    }

    #[test]
    fn auto_names() {
        // 2026-12-12 15:00 UTC → 日本（+9 時間）では 12 月 13 日
        let t = 1_797_087_600_000_u64;
        assert_eq!(
            auto_name("DOVA-SYNDROME", "夏の朝.mp3", t, 0),
            "DOVA-SYNDROME_夏の朝_20261212.mp3"
        );
        assert_eq!(
            auto_name("DOVA-SYNDROME", "夏の朝.mp3", t, 540),
            "DOVA-SYNDROME_夏の朝_20261213.mp3"
        );
        assert_eq!(
            auto_name("効果音:ラボ", "a/b.wav", t, 0),
            auto_name("効果音:ラボ", "a/b.wav", t, 0)
        );
        assert!(!auto_name("効果音:ラボ", "決定.wav", t, 0).contains(':'));
        assert_eq!(auto_name("", "x", t, 0), "x_20261212");
        assert_eq!(civil(0), (1970, 1, 1));
        assert_eq!(civil(19_723), (2024, 1, 1));
    }

    #[test]
    fn unique_names() {
        let d = std::env::temp_dir().join(format!("mb-test-{}", now_ms()));
        std::fs::create_dir_all(&d).unwrap();
        assert_eq!(unique(&d, "a.mp3"), d.join("a.mp3"));
        std::fs::write(d.join("a.mp3"), b"x").unwrap();
        assert_eq!(unique(&d, "a.mp3"), d.join("a (2).mp3"));
        std::fs::write(d.join("a (2).mp3"), b"x").unwrap();
        assert_eq!(unique(&d, "a.mp3"), d.join("a (3).mp3"));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn urls_and_ids() {
        assert!(ok_url(&"https://dova-s.jp/".parse().unwrap()));
        assert!(!ok_url(&"file:///etc/passwd".parse().unwrap()));
        assert!(!ok_url(&"javascript:alert(1)".parse().unwrap()));
        assert!(ok_id("t12ab"));
        assert!(!ok_id("a-b"));
        assert!(!ok_id(""));
    }

    #[test]
    fn copies_and_dests() {
        let d = std::env::temp_dir().join(format!("mb-copy-{}", now_ms()));
        std::fs::create_dir_all(&d).unwrap();
        let src = d.join("a.mp3");
        std::fs::write(&src, b"abc").unwrap();
        let rec = Rec {
            id: "d1".into(),
            name: "a.mp3".into(),
            path: src.to_string_lossy().to_string(),
            url: "https://x.example/a.mp3".into(),
            ctx: json!({"name": "DOVA:SYNDROME", "site": "s1"}),
            state: "done".into(),
            size: 3,
            ..Default::default()
        };
        let cloud = Dest {
            id: "c1".into(),
            path: d.join("OneDrive").to_string_lossy().to_string(),
            kind: "onedrive".into(),
            on: true,
            ..Default::default()
        };
        let to = copy_one(&src, &cloud, &rec).unwrap();
        assert_eq!(to, d.join("OneDrive/Yahibo Media/DOVA_SYNDROME/a.mp3"));
        assert_eq!(std::fs::read(&to).unwrap(), b"abc");
        let m: Value = serde_json::from_str(
            &std::fs::read_to_string(to.with_file_name("a.mp3.ymeta.json")).unwrap(),
        )
        .unwrap();
        assert_eq!(m["site"]["site"], "s1");
        // 2 回目は「a (2).mp3」。書きかけのファイルは残らない
        let to2 = copy_one(&src, &cloud, &rec).unwrap();
        assert_eq!(to2.file_name().unwrap(), "a (2).mp3");
        assert!(std::fs::read_dir(to.parent().unwrap()).unwrap().all(|e| !e
            .unwrap()
            .file_name()
            .to_string_lossy()
            .starts_with("~$")));
        // チームのフォルダーには「Yahibo Media」を挟まない
        let team = Dest {
            kind: "team".into(),
            path: d.join("Team").to_string_lossy().to_string(),
            ..cloud.clone()
        };
        assert_eq!(copy_dir(&team, &json!({})), d.join("Team/その他"));
        let _ = std::fs::remove_dir_all(&d);
        // 保存先の確かめ
        assert!(clean_dests(vec![Dest {
            id: "a-b".into(),
            ..cloud.clone()
        }])
        .is_err());
        assert!(clean_dests(vec![Dest {
            path: "rel/dir".into(),
            ..cloud.clone()
        }])
        .is_err());
        let ok = clean_dests(vec![Dest {
            kind: "evil".into(),
            ..cloud.clone()
        }])
        .unwrap();
        assert_eq!(ok[0].kind, "folder");
    }

    #[test]
    fn library_scan() {
        let d = std::env::temp_dir().join(format!("mb-lib-{}", now_ms()));
        let site = d.join("Yahibo Media/DOVA");
        std::fs::create_dir_all(&site).unwrap();
        std::fs::write(site.join("a.mp3"), b"abc").unwrap();
        std::fs::write(site.join("a.mp3.ymeta.json"), r#"{"site":{"name":"DOVA"}}"#).unwrap();
        std::fs::write(site.join("~$b.mp3.part"), b"x").unwrap();
        std::fs::write(site.join(".DS_Store"), b"x").unwrap();
        let dest = Dest {
            id: "c1".into(),
            path: d.to_string_lossy().to_string(),
            kind: "dropbox".into(),
            ..Default::default()
        };
        let l = scan_dest(&dest);
        assert_eq!(l.len(), 1);
        assert_eq!(l[0].name, "a.mp3");
        assert_eq!(l[0].meta["site"]["name"], "DOVA");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn stamps() {
        assert_eq!(stamp(0), "19700101-000000");
        assert_eq!(stamp(1_797_038_127_983), "20261212-011527");
    }
}
