//! プロジェクトを 1 つのファイル（.matsuko）にまとめる・開く。
//!
//! 中身は zip（圧縮なし）：project.json と、素材のファイル（media/）。ブラウザ版（apps/editor/src/ui/projectFile.ts）と同じ形なので、
//! デスクトップ版で保存したファイルをブラウザ版で開くことも、その逆もできる。
//! project.json は {"meta": {"app": "Matsuko Editor", "format": 1, "files": {素材 id: zip の中の名前}}, "project": 画面の P}。
//! 4GB を超える素材は ZIP64 で入れる。

use std::fs::File;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde_json::{json, Map, Value};
use tauri::{AppHandle, Emitter};
use tauri_plugin_dialog::DialogExt;
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipArchive, ZipWriter};

use crate::project::{
    for_disk, new_work_dir, open_at, project_name, work_root, write_project, Opened,
};
use crate::state::state;

pub const EXT: &str = "matsuko";
const FORMAT: u64 = 1;

/// OS から開くように頼まれた .matsuko（起動したときの引数・Mac の「このアプリで開く」）。画面が受け取るまで覚えておく
static PENDING: Mutex<Option<PathBuf>> = Mutex::new(None);

fn err<E: std::fmt::Display>(what: &str) -> impl FnOnce(E) -> String + '_ {
    move |e| format!("{what}：{e}")
}

pub fn is_package(p: &Path) -> bool {
    p.extension()
        .and_then(|e| e.to_str())
        .map(|e| e.eq_ignore_ascii_case(EXT))
        .unwrap_or(false)
}

/// 開くように頼まれたファイルを覚えて、画面に知らせる（画面がまだなら、起動したときに取りに来る）
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub fn request_open(app: &AppHandle, p: PathBuf) {
    *PENDING.lock().unwrap() = Some(p);
    let _ = app.emit("open-package", ());
}

/// 起動したときの引数に .matsuko があれば覚えておく（Windows・Linux でファイルをダブルクリックしたとき）
pub fn take_args() {
    if let Some(p) = std::env::args_os()
        .skip(1)
        .map(PathBuf::from)
        .find(|p| is_package(p) && p.is_file())
    {
        *PENDING.lock().unwrap() = Some(p);
    }
}

#[tauri::command]
pub fn project_take_pending() -> Option<String> {
    PENDING
        .lock()
        .unwrap()
        .take()
        .map(|p| p.to_string_lossy().into_owned())
}

/// 進み具合を画面に送る（作業の種類、済んだバイト数、全部のバイト数、いまのファイル名）。送りすぎないよう 0.1 秒ごと
type ProgressFn<'a> = Box<dyn FnMut(u64, u64, &str) + Send + 'a>;
pub struct Progress<'a> {
    f: ProgressFn<'a>,
    last: std::time::Instant,
}
impl<'a> Progress<'a> {
    pub fn new(f: impl FnMut(u64, u64, &str) + Send + 'a) -> Self {
        Self {
            f: Box::new(f),
            last: std::time::Instant::now() - std::time::Duration::from_secs(1),
        }
    }
    #[cfg(test)]
    pub fn none() -> Progress<'static> {
        Progress::new(|_, _, _| {})
    }
    fn tell(&mut self, done: u64, total: u64, name: &str, force: bool) {
        if force || self.last.elapsed() >= std::time::Duration::from_millis(100) {
            self.last = std::time::Instant::now();
            (self.f)(done, total, name);
        }
    }
}

/// 進み具合を送りながら写す
fn copy_with(
    r: &mut dyn io::Read,
    w: &mut dyn io::Write,
    done: &mut u64,
    total: u64,
    name: &str,
    pr: &mut Progress,
) -> io::Result<()> {
    let mut buf = vec![0u8; 1 << 20];
    loop {
        let n = r.read(&mut buf)?;
        if n == 0 {
            return Ok(());
        }
        w.write_all(&buf[..n])?;
        *done += n as u64;
        pr.tell(*done, total, name, false);
    }
}

pub fn progress_to(app: &AppHandle, phase: &'static str) -> Progress<'static> {
    emitter(app, phase)
}

fn emitter(app: &AppHandle, phase: &'static str) -> Progress<'static> {
    let a = app.clone();
    Progress::new(move |done, total, name| {
        let _ = a.emit(
            "package-progress",
            json!({"phase": phase, "done": done, "total": total, "name": name}),
        );
    })
}

/* ---------- 作業用のフォルダーと、プロジェクトファイル（.matsuko）の結び付き ----------
作業用のフォルダーには、どの .matsuko から開いた（・に保存した）かと、そのときの .matsuko の更新時刻を覚えておく（LINK_FILE）。
同じ .matsuko をもう一度開いたときは、新しいフォルダーを作らずに同じ作業用のフォルダーを開く。
.matsuko がそのあとほかで書き換えられていたら（更新時刻が違えば）、同じフォルダーに取り出し直す */
const LINK_FILE: &str = "matsuko-file.json";

fn mtime(p: &Path) -> u64 {
    std::fs::metadata(p)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_secs())
        .unwrap_or(0)
}
fn same_file(a: &Path, b: &Path) -> bool {
    match (std::fs::canonicalize(a), std::fs::canonicalize(b)) {
        (Ok(x), Ok(y)) => x == y,
        _ => a == b,
    }
}
fn size(p: &Path) -> u64 {
    std::fs::metadata(p).map(|m| m.len()).unwrap_or(0)
}
fn read_link(dir: &Path) -> Option<(PathBuf, u64)> {
    let v: Value = serde_json::from_slice(&std::fs::read(dir.join(LINK_FILE)).ok()?).ok()?;
    Some((
        PathBuf::from(v.get("file")?.as_str()?),
        v.get("mtime").and_then(Value::as_u64).unwrap_or(0),
    ))
}
/// 作業用のフォルダーと結び付いた .matsuko（なければ None）
pub fn linked_file(dir: &Path) -> Option<PathBuf> {
    read_link(dir).map(|(f, _)| f)
}
pub fn file_stem(p: &Path) -> Option<String> {
    let n = p.file_name()?.to_string_lossy().into_owned();
    let n = n.strip_suffix(".zip").unwrap_or(&n);
    let n = n.strip_suffix(&format!(".{EXT}")).unwrap_or(n);
    Some(n.to_string()).filter(|s| !s.is_empty())
}
/// 作業用のフォルダーに、.matsuko との結び付きを書く（開いたとき・保存したとき）
pub fn write_link(dir: &Path, file: &Path) {
    let v = json!({"file": file.to_string_lossy(), "mtime": mtime(file), "size": size(file)});
    let _ = std::fs::write(
        dir.join(LINK_FILE),
        serde_json::to_vec(&v).unwrap_or_default(),
    );
}
/// 開いている作業用のフォルダーと結び付いた .matsuko が、開いた・保存したあとに書き換えられたか
/// （同期フォルダーで、ほかの PC が保存した。docs/cloud-storage-plan.md の段階 2）
pub fn changed_since_link(app: &AppHandle, file: &Path) -> bool {
    let Some(cur) = state(app).current() else {
        return false;
    };
    link_changed(&cur.dir, file)
}
fn link_changed(dir: &Path, file: &Path) -> bool {
    let Ok(v) = std::fs::read(dir.join(LINK_FILE))
        .map_err(|_| ())
        .and_then(|b| serde_json::from_slice::<Value>(&b).map_err(|_| ()))
    else {
        return false;
    };
    let linked = v.get("file").and_then(Value::as_str).map(PathBuf::from);
    if !file.is_file() || !linked.map(|f| same_file(&f, file)).unwrap_or(false) {
        return false;
    }
    let t = v.get("mtime").and_then(Value::as_u64).unwrap_or(0);
    let sz = v.get("size").and_then(Value::as_u64);
    t != mtime(file) || sz.map(|n| n != size(file)).unwrap_or(false)
}

/// 上書きしてよいか：ほかの PC で保存されていない・ほかの人が使っていない（force で確かめない）
fn check_overwrite(app: &AppHandle, dest: &Path, force: bool) -> Result<(), String> {
    if force || !dest.is_file() {
        return Ok(());
    }
    if crate::pkglock::locked_by(dest).is_some() {
        return Err("LOCKED".into());
    }
    if changed_since_link(app, dest) {
        return Err("CHANGED".into());
    }
    Ok(())
}

/// その .matsuko と結び付いた作業用のフォルダー（あれば）と、.matsuko がそのあと書き換えられていないか
fn find_linked(root: &Path, file: &Path) -> Option<(PathBuf, bool)> {
    let now = mtime(file);
    std::fs::read_dir(root)
        .ok()?
        .flatten()
        .map(|e| e.path())
        .filter(|d| d.is_dir())
        .find_map(|d| {
            let (f, t) = read_link(&d)?;
            same_file(&f, file).then(|| {
                (
                    d.clone(),
                    t == now && d.join(crate::project::PROJECT_FILE).is_file(),
                )
            })
        })
}

fn safe(s: &str) -> String {
    let t: String = s
        .chars()
        .map(|c| {
            if "\\/:*?\"<>|".contains(c) || c.is_control() {
                '_'
            } else {
                c
            }
        })
        .collect();
    let t = t.trim().trim_matches('.').to_string();
    let t: String = t.chars().take(80).collect();
    if t.is_empty() {
        "media".into()
    } else {
        t
    }
}

/// 開いているプロジェクトを、素材ごと 1 つのファイルに保存する。保存したファイルの場所を返す（やめたら None）。
/// dest があればそこへ（「保存」：前に保存した・開いた .matsuko に上書き）、なければダイアログで選ぶ（「名前を付けて保存」）
#[tauri::command]
pub async fn project_pack(
    app: AppHandle,
    project: Value,
    dest: Option<String>,
    force: Option<bool>,
) -> Result<Option<String>, String> {
    let force = force.unwrap_or(false);
    let cur = state(&app)
        .current()
        .ok_or("プロジェクトが開かれていません")?;
    if let Some(d) = dest.map(PathBuf::from) {
        // 上書きしてよいのは .matsuko のファイルだけ
        if !is_package(&d) {
            return Err("保存先が Matsuko Editor のプロジェクトファイルではありません".into());
        }
        check_overwrite(&app, &d, force)?;
        let dir = cur.dir.clone();
        let out = d.clone();
        let mut pr = emitter(&app, "save");
        tauri::async_runtime::spawn_blocking(move || pack(&dir, project, &out, &mut pr))
            .await
            .map_err(err("保存できませんでした"))??;
        write_link(&cur.dir, &d);
        crate::pkglock::take(&d);
        return Ok(Some(d.to_string_lossy().into_owned()));
    }
    let name = safe(&project_name(&cur.dir, Some(&project)));
    let a = app.clone();
    let start = crate::cloud::start_dir().or_else(|| cur.dir.parent().map(Path::to_path_buf));
    let picked = tauri::async_runtime::spawn_blocking(move || {
        let mut d = a
            .dialog()
            .file()
            .set_title("プロジェクトをファイルに保存")
            .set_file_name(format!("{name}.{EXT}"))
            .add_filter("Matsuko Editor のプロジェクト", &[EXT]);
        if let Some(s) = start {
            d = d.set_directory(s);
        }
        d.blocking_save_file()
    })
    .await
    .map_err(err("ダイアログを開けませんでした"))?;
    let Some(dest) = picked.and_then(|p| p.into_path().ok()) else {
        return Ok(None);
    };
    let dest = if is_package(&dest) {
        dest
    } else {
        dest.with_extension(EXT)
    };
    // 名前を付けて保存：ほかの人が使っているファイルには上書きしない（OS のダイアログが上書きを確かめている）
    if check_overwrite(&app, &dest, false) == Err("LOCKED".into()) {
        return Err("LOCKED".into());
    }
    let dir = cur.dir.clone();
    let out = dest.clone();
    let mut pr = emitter(&app, "save");
    tauri::async_runtime::spawn_blocking(move || pack(&dir, project, &out, &mut pr))
        .await
        .map_err(err("保存できませんでした"))??;
    write_link(&cur.dir, &dest);
    crate::pkglock::take(&dest);
    Ok(Some(dest.to_string_lossy().into_owned()))
}

/// 書く本体（テストからも呼ぶ）
pub fn pack(dir: &Path, project: Value, dest: &Path, pr: &mut Progress) -> Result<(), String> {
    let mut p = for_disk(dir, project);
    let mut files = Map::new();
    let mut entries: Vec<(String, PathBuf)> = vec![];
    if let Some(list) = p.get_mut("media").and_then(Value::as_array_mut) {
        for m in list {
            let Some(o) = m.as_object_mut() else { continue };
            let Some(src) = o.get("path").and_then(Value::as_str).map(PathBuf::from) else {
                continue;
            };
            if !src.is_file() {
                continue;
            }
            let id = o
                .get("id")
                .and_then(Value::as_str)
                .unwrap_or("m")
                .to_string();
            let fname = src
                .file_name()
                .map(|s| s.to_string_lossy().into_owned())
                .unwrap_or_else(|| "media".into());
            let entry = format!("media/{}_{}", crate::project_safe_id(&id), safe(&fname));
            files.insert(id, Value::String(entry.clone()));
            entries.push((entry, src));
        }
    }
    // 人物のマスク（cache/mask/）：クリップが使っているものを masks/ に入れる
    for name in mask_names(&p) {
        let src = dir.join("cache").join("mask").join(&name);
        if src.is_file() {
            entries.push((format!("masks/{name}"), src));
        }
    }
    let saved = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let doc = json!({"meta": {"app": "Matsuko Editor", "format": FORMAT, "saved": saved, "files": files}, "project": p});
    let tmp = tmp_path(dest);
    let res = (|| -> Result<(), String> {
        let f = File::create(&tmp).map_err(err("ファイルを作れませんでした"))?;
        let mut zw = ZipWriter::new(io::BufWriter::new(f));
        let opts = SimpleFileOptions::default().compression_method(CompressionMethod::Stored);
        zw.start_file("project.json", opts)
            .map_err(err("書けませんでした"))?;
        io::Write::write_all(
            &mut zw,
            &serde_json::to_vec(&doc).map_err(err("書けませんでした"))?,
        )
        .map_err(err("書けませんでした"))?;
        let total: u64 = entries
            .iter()
            .map(|(_, src)| std::fs::metadata(src).map(|m| m.len()).unwrap_or(0))
            .sum();
        let mut done = 0u64;
        for (entry, src) in &entries {
            let size = std::fs::metadata(src).map(|m| m.len()).unwrap_or(0);
            let o = opts.large_file(size >= 0xffff_0000);
            zw.start_file(entry.as_str(), o)
                .map_err(err("書けませんでした"))?;
            let mut r = File::open(src).map_err(err("素材を読めませんでした"))?;
            let name = src
                .file_name()
                .map(|s| s.to_string_lossy().into_owned())
                .unwrap_or_default();
            pr.tell(done, total, &name, true);
            copy_with(&mut r, &mut zw, &mut done, total, &name, pr)
                .map_err(err("書けませんでした"))?;
        }
        pr.tell(total, total, "", true);
        let w = zw.finish().map_err(err("書けませんでした"))?;
        w.into_inner()
            .map_err(|e| format!("書けませんでした：{}", e.error()))?;
        Ok(())
    })();
    if let Err(e) = res {
        let _ = std::fs::remove_file(&tmp);
        return Err(e);
    }
    replace_file(&tmp, dest)
}

/// 書きかけのファイルの名前：同じフォルダーの「~$名前.tmp」。
/// 同期のアプリ（OneDrive・Dropbox など）は「~$」で始まるファイルを送らないので、書きかけが同期されない
pub fn tmp_path(dest: &Path) -> PathBuf {
    let name = dest
        .file_name()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_else(|| format!("project.{EXT}"));
    dest.with_file_name(format!("~${name}.tmp"))
}

/// 書き終えたファイルを、保存先に置き換える。同期のアプリが保存先を読んでいる間は
/// 置き換えられないことがあるので、少し待って何度か試す。だめなら書きかけを消す
fn replace_file(tmp: &Path, dest: &Path) -> Result<(), String> {
    if let Ok(f) = File::open(tmp) {
        let _ = f.sync_all();
    }
    let mut last = None;
    for i in 0..6 {
        match std::fs::rename(tmp, dest) {
            Ok(()) => return Ok(()),
            Err(e) => last = Some(e),
        }
        std::thread::sleep(std::time::Duration::from_millis(150 * (i + 1)));
    }
    let _ = std::fs::remove_file(tmp);
    Err(format!(
        "保存できませんでした：{}",
        last.map(|e| e.to_string()).unwrap_or_default()
    ))
}

/// クリップが使っている人物のマスクのファイルの名前
fn mask_names(p: &Value) -> Vec<String> {
    let mut out: Vec<String> = p
        .get("clips")
        .and_then(Value::as_array)
        .map(|l| {
            l.iter()
                .flat_map(|c| {
                    ["/sg/f", "/fc/f", "/fc/j", "/fc/all"]
                        .into_iter()
                        .filter_map(move |k| c.pointer(k).and_then(Value::as_str))
                })
                .filter(|n| !n.is_empty() && !n.contains(['/', '\\']) && !n.starts_with('.'))
                .map(String::from)
                .collect()
        })
        .unwrap_or_default();
    out.sort();
    out.dedup();
    out
}

/// .matsuko を開く：新しいプロジェクトフォルダー（書類／Matsuko Editor／名前）に取り出して、そのプロジェクトを開く。
/// path がなければダイアログで選ぶ
#[tauri::command]
pub async fn project_unpack(
    app: AppHandle,
    path: Option<String>,
) -> Result<Option<Opened>, String> {
    let file = match path {
        Some(p) => PathBuf::from(p),
        None => {
            let a = app.clone();
            let start = crate::cloud::start_dir();
            let picked = tauri::async_runtime::spawn_blocking(move || {
                let mut d = a
                    .dialog()
                    .file()
                    .set_title("プロジェクトファイルを開く")
                    .add_filter("Matsuko Editor のプロジェクト", &[EXT, "zip"]);
                if let Some(s) = start {
                    d = d.set_directory(s);
                }
                d.blocking_pick_file()
            })
            .await
            .map_err(err("ダイアログを開けませんでした"))?;
            match picked.and_then(|p| p.into_path().ok()) {
                Some(p) => p,
                None => return Ok(None),
            }
        }
    };
    let parent = work_root(&app);
    let mut pr = emitter(&app, "open");
    let dir = tauri::async_runtime::spawn_blocking(move || {
        crate::pkglock::ensure_local(&file)?;
        unpack(&file, &parent, &mut pr)
    })
    .await
    .map_err(err("開けませんでした"))??;
    open_at(&app, &dir).map(Some)
}

/// 取り出す本体（テストからも呼ぶ）。作ったプロジェクトフォルダーを返す
pub fn unpack(file: &Path, parent: &Path, pr: &mut Progress) -> Result<PathBuf, String> {
    let f = File::open(file).map_err(err("ファイルを開けませんでした"))?;
    let mut z = ZipArchive::new(io::BufReader::new(f))
        .map_err(|_| "Matsuko Editor のプロジェクトファイルではありません".to_string())?;
    let doc: Value = {
        let r = z
            .by_name("project.json")
            .map_err(|_| "Matsuko Editor のプロジェクトファイルではありません".to_string())?;
        serde_json::from_reader(r).map_err(err("プロジェクトを読めませんでした"))?
    };
    if doc.pointer("/meta/app").and_then(Value::as_str) != Some("Matsuko Editor") {
        return Err("Matsuko Editor のプロジェクトファイルではありません".into());
    }
    let files = doc
        .pointer("/meta/files")
        .and_then(Value::as_object)
        .cloned()
        .unwrap_or_default();
    let mut project = doc
        .get("project")
        .cloned()
        .ok_or("プロジェクトが入っていません")?;
    let stem = file
        .file_name()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_default();
    let stem = stem
        .trim_end_matches(".zip")
        .trim_end_matches(".matsuko")
        .to_string();
    let _ = stem;
    std::fs::create_dir_all(parent).map_err(err("フォルダーを作れませんでした"))?;
    // 同じ .matsuko を前に開いていれば、その作業用のフォルダーを使う（書き換えられていなければ、取り出さずにそのまま開く）
    let (dir, fresh) = match find_linked(parent, file) {
        Some((d, true)) => return Ok(d),
        Some((d, false)) => (d, false),
        None => (new_work_dir(parent), true),
    };
    let media_dir = dir.join("media");
    if !fresh {
        let _ = std::fs::remove_dir_all(&media_dir);
    }
    std::fs::create_dir_all(&media_dir).map_err(err("フォルダーを作れませんでした"))?;
    // 進み具合：取り出す素材の大きさの合計
    let total: u64 = files
        .values()
        .filter_map(Value::as_str)
        .filter_map(|e| z.by_name(e).ok().map(|f| f.size()))
        .sum();
    let masks: Vec<String> = z
        .file_names()
        .filter_map(|n| n.ok().map(|n| n.into_owned()))
        .filter(|n| n.starts_with("masks/"))
        .collect();
    let total = total
        + masks
            .iter()
            .filter_map(|e| z.by_name(e).ok().map(|f| f.size()))
            .sum::<u64>();
    let mut done = 0u64;
    let res = (|| -> Result<(), String> {
        if !masks.is_empty() {
            let md = dir.join("cache").join("mask");
            std::fs::create_dir_all(&md).map_err(err("フォルダーを作れませんでした"))?;
            for entry in &masks {
                let base = safe(entry.rsplit('/').next().unwrap_or("mask"));
                let Ok(mut r) = z.by_name(entry) else {
                    continue;
                };
                let mut w =
                    File::create(md.join(&base)).map_err(err("マスクを書けませんでした"))?;
                copy_with(&mut r, &mut w, &mut done, total, &base, pr)
                    .map_err(err("マスクを書けませんでした"))?;
            }
        }
        if let Some(list) = project.get_mut("media").and_then(Value::as_array_mut) {
            for m in list {
                let Some(o) = m.as_object_mut() else { continue };
                let id = o
                    .get("id")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_string();
                let Some(entry) = files.get(&id).and_then(Value::as_str) else {
                    continue;
                };
                let Ok(mut r) = z.by_name(entry) else {
                    continue;
                };
                // zip の中の名前の最後の部分だけを使う（フォルダーの外へ書かないように）
                let base = safe(entry.rsplit('/').next().unwrap_or("media"));
                let out = media_dir.join(&base);
                let mut w = File::create(&out).map_err(err("素材を書けませんでした"))?;
                pr.tell(done, total, &base, true);
                copy_with(&mut r, &mut w, &mut done, total, &base, pr)
                    .map_err(err("素材を書けませんでした"))?;
                o.insert(
                    "path".into(),
                    Value::String(out.to_string_lossy().into_owned()),
                );
                for k in ["url", "rel", "proxyPath", "loading", "missing"] {
                    o.remove(k);
                }
                // 読み込んだファイルの素材として扱う（これがないと、開いたときに素材のファイルを探さない）
                o.insert("file".into(), json!(1));
            }
        }
        // 開いたファイルを保存先として覚える（「保存」でこのファイルに上書き）
        if let Some(o) = project.as_object_mut() {
            o.insert(
                "saveFile".into(),
                Value::String(file.to_string_lossy().into_owned()),
            );
        }
        pr.tell(total, total, "", true);
        write_project(&dir, &project)
    })();
    if let Err(e) = res {
        if fresh {
            let _ = std::fs::remove_dir_all(&dir);
        }
        return Err(e);
    }
    write_link(&dir, file);
    Ok(dir)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn link_notices_saves_from_other_pc() {
        let d = std::env::temp_dir().join(format!("mtk-link-{}", std::process::id()));
        let work = d.join("work");
        std::fs::create_dir_all(&work).unwrap();
        let f = d.join("a.matsuko");
        std::fs::write(&f, b"one").unwrap();
        write_link(&work, &f);
        assert!(!link_changed(&work, &f));
        // ほかの PC が保存した（大きさが変わった）
        std::fs::write(&f, b"three").unwrap();
        assert!(link_changed(&work, &f));
        // 自分で保存し直せば、変わっていない
        write_link(&work, &f);
        assert!(!link_changed(&work, &f));
        // 結び付いていないファイルは比べない
        let g = d.join("b.matsuko");
        std::fs::write(&g, b"x").unwrap();
        assert!(!link_changed(&work, &g));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn tmp_is_hidden_from_sync() {
        let t = tmp_path(Path::new("/x/My Project.matsuko"));
        assert_eq!(t, Path::new("/x/~$My Project.matsuko.tmp"));
        // 書いて置き換える：書きかけは残らない
        let d = std::env::temp_dir().join(format!("mtk-rep-{}", std::process::id()));
        std::fs::create_dir_all(&d).unwrap();
        let dest = d.join("a.matsuko");
        std::fs::write(&dest, b"old").unwrap();
        let tmp = tmp_path(&dest);
        std::fs::write(&tmp, b"new").unwrap();
        replace_file(&tmp, &dest).unwrap();
        assert_eq!(std::fs::read(&dest).unwrap(), b"new");
        assert!(!tmp.exists());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn pack_and_unpack_round_trip() {
        let base = std::env::temp_dir().join(format!("matsuko-pkg-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        let src = base.join("src");
        std::fs::create_dir_all(&src).unwrap();
        let media = src.join("clip one.wav");
        std::fs::write(&media, b"RIFF-test-bytes").unwrap();
        let project = json!({"v":2,"name":"テスト","media":[{"id":"m1","k":"音声","path":media.to_string_lossy(),"url":"x"},{"id":"m2","k":"映像","path":"/nope/missing.mp4"}],"clips":[]});
        let pkg = base.join("out.matsuko");
        pack(&src, project, &pkg, &mut Progress::none()).unwrap();
        let dir = unpack(&pkg, &base.join("projects"), &mut Progress::none()).unwrap();
        // 2 回目は同じ作業用のフォルダーを開く（新しいフォルダーを作らない）
        let again = unpack(&pkg, &base.join("projects"), &mut Progress::none()).unwrap();
        assert_eq!(dir, again);
        assert_eq!(std::fs::read_dir(base.join("projects")).unwrap().count(), 1);
        let saved: Value =
            serde_json::from_slice(&std::fs::read(dir.join("project.json")).unwrap()).unwrap();
        let m1 = &saved["media"][0];
        let p = PathBuf::from(m1["path"].as_str().unwrap());
        assert_eq!(std::fs::read(&p).unwrap(), b"RIFF-test-bytes");
        assert!(p.starts_with(&dir));
        assert!(m1.get("url").is_none());
        // 読み込んだファイルの素材の印が残っている（ないと、開いたときに素材が「見本」になる）
        assert_eq!(m1["file"], 1);
        // 見つからなかった素材は、元の場所のまま残る
        assert_eq!(saved["media"][1]["path"], "/nope/missing.mp4");
        let _ = std::fs::remove_dir_all(&base);
    }
}

#[cfg(test)]
mod lifecycle {
    use super::*;

    fn setup(tag: &str) -> (PathBuf, PathBuf, PathBuf) {
        let base = std::env::temp_dir().join(format!("matsuko-life-{}-{tag}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        let src = base.join("src");
        std::fs::create_dir_all(&src).unwrap();
        let media = src.join("音声.wav");
        std::fs::write(&media, b"RIFF-one").unwrap();
        (base, src, media)
    }
    fn proj(media: &Path) -> Value {
        json!({"v":2,"media":[{"id":"m1","k":"音声","file":1,"f":"音声.wav","path":media.to_string_lossy()}],"clips":[]})
    }
    fn read(dir: &Path) -> Value {
        serde_json::from_slice(&std::fs::read(dir.join("project.json")).unwrap()).unwrap()
    }

    /// 同じファイルを開き直すと、保存していない変更が残る。ファイルがほかで書き換えられたら、同じフォルダーに取り出し直す
    #[test]
    fn reopen_keeps_edits_and_refreshes_changed_files() {
        let (base, src, media) = setup("reopen");
        let root = base.join("work");
        let pkg = base.join("作品.matsuko");
        pack(&src, proj(&media), &pkg, &mut Progress::none()).unwrap();
        let dir = unpack(&pkg, &root, &mut Progress::none()).unwrap();
        // 名前は付いていないので、ファイルの名前（番号なし）
        assert_eq!(crate::project::project_name(&dir, None), "作品");
        // 編集（自動保存）してから、もう一度開く：同じフォルダー・編集が残る
        let mut v = read(&dir);
        v["edited"] = json!(1);
        std::fs::write(dir.join("project.json"), serde_json::to_vec(&v).unwrap()).unwrap();
        let again = unpack(&pkg, &root, &mut Progress::none()).unwrap();
        assert_eq!(again, dir);
        assert_eq!(read(&again)["edited"], 1);
        // ほかで書き換えられた（更新時刻が変わった）ファイル：同じフォルダーに取り出し直す（編集は消え、ファイルの中身になる）
        std::fs::write(&media, b"RIFF-two-changed").unwrap();
        let mut p2 = proj(&media);
        p2["name"] = json!("新しい名前");
        std::thread::sleep(std::time::Duration::from_millis(1100));
        pack(&src, p2, &pkg, &mut Progress::none()).unwrap();
        let third = unpack(&pkg, &root, &mut Progress::none()).unwrap();
        assert_eq!(third, dir);
        let v3 = read(&third);
        assert!(v3.get("edited").is_none());
        assert_eq!(v3["name"], "新しい名前");
        let mp = PathBuf::from(v3["media"][0]["path"].as_str().unwrap());
        assert_eq!(std::fs::read(&mp).unwrap(), b"RIFF-two-changed");
        assert_eq!(v3["media"][0]["file"], 1);
        assert_eq!(v3["saveFile"], pkg.to_string_lossy().as_ref());
        // フォルダーは 1 つだけ
        assert_eq!(std::fs::read_dir(&root).unwrap().count(), 1);
        let _ = std::fs::remove_dir_all(&base);
    }

    /// クリップが使っている人物のマスク（cache/mask/）も入れて、開いたときに戻す
    #[test]
    fn masks_round_trip() {
        let (base, src, media) = setup("masks");
        std::fs::create_dir_all(src.join("cache").join("mask")).unwrap();
        std::fs::write(src.join("cache").join("mask").join("c1_a.gray"), b"MASK").unwrap();
        std::fs::write(src.join("cache").join("mask").join("unused.gray"), b"X").unwrap();
        let mut p = proj(&media);
        p["clips"] = json!([{"id":"c1","tr":"V1","type":"media","sg":{"f":"c1_a.gray","w":192,"h":192,"fps":30,"t0":0,"n":1}},{"id":"c2","sg":{"f":"../evil"}}]);
        let pkg = base.join("m.matsuko");
        pack(&src, p, &pkg, &mut Progress::none()).unwrap();
        let dir = unpack(&pkg, &base.join("work"), &mut Progress::none()).unwrap();
        let md = dir.join("cache").join("mask");
        assert_eq!(std::fs::read(md.join("c1_a.gray")).unwrap(), b"MASK");
        assert!(!md.join("unused.gray").exists());
        let _ = std::fs::remove_dir_all(&base);
    }

    /// 名前を付けて保存したら、作業用のフォルダーは新しいファイルと結び付く。前のファイルを開くと、別のフォルダーになる
    #[test]
    fn save_as_moves_the_link() {
        let (base, src, media) = setup("saveas");
        let root = base.join("work");
        let a = base.join("A.matsuko");
        let b = base.join("B.matsuko");
        pack(&src, proj(&media), &a, &mut Progress::none()).unwrap();
        let dir = unpack(&a, &root, &mut Progress::none()).unwrap();
        // 開いたフォルダーから B に保存（project_pack と同じく、保存のあとに結び付ける）
        pack(&dir, read(&dir), &b, &mut Progress::none()).unwrap();
        write_link(&dir, &b);
        assert_eq!(crate::project::project_name(&dir, None), "B");
        assert_eq!(unpack(&b, &root, &mut Progress::none()).unwrap(), dir);
        let other = unpack(&a, &root, &mut Progress::none()).unwrap();
        assert_ne!(other, dir);
        assert_eq!(std::fs::read_dir(&root).unwrap().count(), 2);
        // B から開いたフォルダーから保存し直したファイルにも、素材が入っている（作業用のフォルダーの中の素材から）
        let c = base.join("C.matsuko");
        pack(&dir, read(&dir), &c, &mut Progress::none()).unwrap();
        let dc = unpack(&c, &root, &mut Progress::none()).unwrap();
        let mp = PathBuf::from(read(&dc)["media"][0]["path"].as_str().unwrap());
        assert_eq!(std::fs::read(mp).unwrap(), b"RIFF-one");
        let _ = std::fs::remove_dir_all(&base);
    }

    /// 壊れたファイル・違うファイルを開いても、作業用のフォルダーを残さない
    #[test]
    fn bad_files_leave_nothing() {
        let (base, _src, _media) = setup("bad");
        let root = base.join("work");
        let junk = base.join("junk.matsuko");
        std::fs::write(&junk, b"not a zip").unwrap();
        assert!(unpack(&junk, &root, &mut Progress::none()).is_err());
        assert_eq!(std::fs::read_dir(&root).map(|r| r.count()).unwrap_or(0), 0);
        let _ = std::fs::remove_dir_all(&base);
    }
}

#[cfg(test)]
mod compat {
    /// ブラウザ版で保存したファイルを、デスクトップ版で開けるか（MATSUKO_BROWSER_PKG にファイルの場所を入れたときだけ）
    #[test]
    fn opens_browser_package() {
        let Some(p) = std::env::var_os("MATSUKO_BROWSER_PKG") else {
            return;
        };
        let out = std::env::temp_dir().join(format!("matsuko-compat-{}", std::process::id()));
        let dir =
            super::unpack(std::path::Path::new(&p), &out, &mut super::Progress::none()).unwrap();
        let v: serde_json::Value =
            serde_json::from_slice(&std::fs::read(dir.join("project.json")).unwrap()).unwrap();
        for m in v["media"].as_array().unwrap() {
            let path = m["path"].as_str().unwrap();
            assert!(std::path::Path::new(path).is_file(), "{path}");
            println!(
                "{} {} {}",
                m["n"],
                m["k"],
                std::fs::metadata(path).unwrap().len()
            );
        }
        let _ = std::fs::remove_dir_all(&out);
    }

    /// デスクトップ版の形のファイルを作る（MATSUKO_PACK_OUT・MATSUKO_PACK_MEDIA があるときだけ。ブラウザ版で開くテストに使う）
    #[test]
    fn writes_desktop_package() {
        let (Some(out), Some(dir)) = (
            std::env::var_os("MATSUKO_PACK_OUT"),
            std::env::var_os("MATSUKO_PACK_MEDIA"),
        ) else {
            return;
        };
        let d = std::path::PathBuf::from(dir);
        let m = |id: &str, f: &str, k: &str| serde_json::json!({"id": id, "n": f, "f": f, "k": k, "d": 3.0, "path": d.join(f).to_string_lossy()});
        let project = serde_json::json!({"v": 2, "name": "デスクトップから", "media": [m("a1", "clip.webm", "映像"), m("a2", "tone.ogg", "音声"), m("a3", "pic.png", "画像")],
            "tracks": [], "clips": [{"id": "c1", "tr": "V1", "type": "media", "start": 0, "in": 0, "out": 3, "m": "a1"}]});
        super::pack(
            &d,
            project,
            std::path::Path::new(&out),
            &mut super::Progress::none(),
        )
        .unwrap();
    }
}
