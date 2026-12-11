//! クラウドの同期フォルダー（docs/cloud-storage-plan.md の段階 1）。
//!
//! OneDrive・Google ドライブ・iCloud Drive・Dropbox は、どれもパソコンに同期フォルダーを作る。
//! そこを保存先に選ぶと、プロジェクトファイル（.matsuko）の保存・開くのダイアログが
//! 「<同期フォルダー>/Matsuko Editor」から始まる。同期はそれぞれのサービスのアプリがする。
//! 作り直せるもの（プロキシ・サムネイルなど）は、今までどおりアプリのデータの中に置く（同期しない）。

use std::path::{Path, PathBuf};

use serde::Serialize;
use serde_json::Value;

/// 見つけた同期フォルダー
#[derive(Clone, Debug, Serialize, PartialEq)]
pub struct Found {
    /// サービス（onedrive・gdrive・icloud・dropbox）
    pub service: &'static str,
    /// 画面に出す名前（「OneDrive（会社名）」など）
    pub name: String,
    pub path: String,
}

/// ファイルを調べる部分（テストでは作り物に置き換える）
pub trait Fs {
    fn is_dir(&self, p: &Path) -> bool;
    /// フォルダーの中の名前
    fn children(&self, p: &Path) -> Vec<String>;
    fn read(&self, p: &Path) -> Option<String>;
}

struct RealFs;
impl Fs for RealFs {
    fn is_dir(&self, p: &Path) -> bool {
        p.is_dir()
    }
    fn children(&self, p: &Path) -> Vec<String> {
        let mut v: Vec<String> = std::fs::read_dir(p)
            .map(|it| {
                it.flatten()
                    .map(|e| e.file_name().to_string_lossy().into_owned())
                    .collect()
            })
            .unwrap_or_default();
        v.sort();
        v
    }
    fn read(&self, p: &Path) -> Option<String> {
        std::fs::read_to_string(p).ok()
    }
}

/// この PC の同期フォルダー
#[tauri::command]
pub fn cloud_folders() -> Vec<Found> {
    let home = std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" })
        .map(PathBuf::from)
        .unwrap_or_default();
    let env = |k: &str| std::env::var(k).ok().filter(|s| !s.is_empty());
    detect(&home, &env, &RealFs, cfg!(windows))
}

/// 同期フォルダーを探す本体。windows：ドライブ文字（Google ドライブ）も調べる
pub fn detect(
    home: &Path,
    env: &dyn Fn(&str) -> Option<String>,
    fs: &dyn Fs,
    windows: bool,
) -> Vec<Found> {
    let mut out: Vec<Found> = vec![];
    let mut add = |service: &'static str, name: String, p: PathBuf| {
        if p.as_os_str().is_empty() || !fs.is_dir(&p) {
            return;
        }
        let key = norm(&p);
        if out.iter().any(|f| norm(Path::new(&f.path)) == key) {
            return;
        }
        out.push(Found {
            service,
            name,
            path: p.to_string_lossy().into_owned(),
        });
    };
    // Mac の新しい同期フォルダー（File Provider）は ~/Library/CloudStorage の中
    let cs = home.join("Library").join("CloudStorage");
    let cs_list = if fs.is_dir(&cs) {
        fs.children(&cs)
    } else {
        vec![]
    };

    /* OneDrive */
    for k in ["OneDriveConsumer", "OneDriveCommercial", "OneDrive"] {
        if let Some(v) = env(k) {
            let name = onedrive_name(last_name(&v));
            add("onedrive", name, PathBuf::from(v));
        }
    }
    for c in cs_list.iter().filter(|c| c.starts_with("OneDrive")) {
        add("onedrive", onedrive_name(c), cs.join(c));
    }
    for c in fs
        .children(home)
        .into_iter()
        .filter(|c| c == "OneDrive" || c.starts_with("OneDrive - "))
    {
        add("onedrive", onedrive_name(&c), home.join(&c));
    }

    /* Google ドライブ */
    for c in cs_list.iter().filter(|c| c.starts_with("GoogleDrive")) {
        let acct = c.strip_prefix("GoogleDrive-").unwrap_or("");
        for my in ["My Drive", "マイドライブ"] {
            add(
                "gdrive",
                with_acct("Google ドライブ", acct),
                cs.join(c).join(my),
            );
        }
    }
    if windows {
        for l in b'D'..=b'Z' {
            let root = PathBuf::from(format!("{}:/", l as char));
            for my in ["My Drive", "マイドライブ"] {
                add("gdrive", "Google ドライブ".into(), root.join(my));
            }
        }
    }
    add(
        "gdrive",
        "Google ドライブ".into(),
        home.join("Google Drive"),
    );

    /* iCloud Drive */
    add(
        "icloud",
        "iCloud Drive".into(),
        home.join("Library")
            .join("Mobile Documents")
            .join("com~apple~CloudDocs"),
    );
    add("icloud", "iCloud Drive".into(), home.join("iCloudDrive"));

    /* Dropbox：設定ファイル（info.json）に場所が書いてある */
    let mut infos = vec![home.join(".dropbox").join("info.json")];
    for k in ["APPDATA", "LOCALAPPDATA"] {
        if let Some(v) = env(k) {
            infos.push(PathBuf::from(v).join("Dropbox").join("info.json"));
        }
    }
    for f in infos {
        let Some(j) = fs
            .read(&f)
            .and_then(|s| serde_json::from_str::<Value>(&s).ok())
        else {
            continue;
        };
        for (k, label) in [("personal", ""), ("business", "仕事用")] {
            if let Some(p) = j.get(k).and_then(|v| v.get("path")).and_then(Value::as_str) {
                add("dropbox", with_acct("Dropbox", label), PathBuf::from(p));
            }
        }
    }
    for c in cs_list.iter().filter(|c| c.starts_with("Dropbox")) {
        let acct = c.strip_prefix("Dropbox-").unwrap_or("");
        add("dropbox", with_acct("Dropbox", acct), cs.join(c));
    }
    add("dropbox", "Dropbox".into(), home.join("Dropbox"));
    out
}

/// パスのいちばん後ろの名前（区切りは / と \\ のどちらでも）
fn last_name(p: &str) -> &str {
    p.trim_end_matches(['/', '\\'])
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or("")
}

/// 「OneDrive - 会社名」「OneDrive-会社名」→「OneDrive（会社名）」
fn onedrive_name(folder: &str) -> String {
    let rest = folder
        .strip_prefix("OneDrive")
        .unwrap_or("")
        .trim_start_matches([' ', '-'])
        .trim();
    with_acct("OneDrive", rest)
}

fn with_acct(base: &str, acct: &str) -> String {
    if acct.is_empty() {
        base.into()
    } else {
        format!("{base}（{acct}）")
    }
}

/// 同じフォルダーかを比べるための形（区切りと大文字・小文字をそろえる）
fn norm(p: &Path) -> String {
    p.to_string_lossy()
        .replace('\\', "/")
        .trim_end_matches('/')
        .to_lowercase()
}

fn conf_file(app: &tauri::AppHandle) -> Option<PathBuf> {
    use tauri::Manager;
    app.path()
        .app_config_dir()
        .ok()
        .map(|d| d.join("cloud.json"))
}

/// 選んだ保存先をファイルに残す（環境設定で変えたとき）
pub fn remember(app: &tauri::AppHandle, folder: &str) {
    if let Some(f) = conf_file(app) {
        if let Some(d) = f.parent() {
            let _ = std::fs::create_dir_all(d);
        }
        let _ = std::fs::write(f, serde_json::json!({ "folder": folder }).to_string());
    }
}

/// 残してある保存先（Portal から）。環境設定で選んでいなければ None
fn remembered(app: &tauri::AppHandle) -> Option<PathBuf> {
    let v: Value = serde_json::from_slice(&std::fs::read(conf_file(app)?).ok()?).ok()?;
    let s = v.get("folder")?.as_str()?.to_string();
    (!s.is_empty()).then(|| PathBuf::from(s))
}

/// クラウドのフォルダーのプロジェクトファイル
#[derive(Serialize)]
pub struct CloudProject {
    pub name: String,
    pub path: String,
    /// 更新した時刻（ミリ秒）
    pub mt: Option<u64>,
    pub size: u64,
    /// ほかの人が使っていれば、その人
    pub locked_by: Option<crate::pkglock::Owner>,
    /// 競合したコピーの数
    pub conflicts: usize,
}

#[derive(Serialize)]
pub struct CloudList {
    /// 保存先のフォルダー（<同期フォルダー>/Matsuko Editor）。選んでいなければ None
    pub dir: Option<String>,
    pub service: Option<&'static str>,
    pub projects: Vec<CloudProject>,
}

/// Yahibo Studio Portal：クラウドのフォルダーのプロジェクトファイルの一覧（新しい順）
#[tauri::command]
pub fn cloud_projects(app: tauri::AppHandle) -> CloudList {
    let Some(root) = remembered(&app).filter(|p| p.is_dir()) else {
        return CloudList {
            dir: None,
            service: None,
            projects: vec![],
        };
    };
    let service = cloud_folders()
        .into_iter()
        .find(|f| norm(&root).starts_with(&norm(Path::new(&f.path))))
        .map(|f| f.service);
    let dir = root.join("Matsuko Editor");
    let mut projects: Vec<CloudProject> = list_packages(&dir)
        .into_iter()
        .map(|p| {
            let md = std::fs::metadata(&p).ok();
            let stem = crate::package::file_stem(&p).unwrap_or_default();
            CloudProject {
                name: stem,
                mt: md
                    .as_ref()
                    .and_then(|m| m.modified().ok())
                    .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                    .map(|d| d.as_millis() as u64),
                size: md.map(|m| m.len()).unwrap_or(0),
                locked_by: crate::pkglock::locked_by(&p),
                conflicts: crate::pkglock::conflicts(&p).len(),
                path: p.to_string_lossy().into_owned(),
            }
        })
        .collect();
    projects.sort_by_key(|b| std::cmp::Reverse(b.mt));
    CloudList {
        dir: Some(dir.to_string_lossy().into_owned()),
        service,
        projects,
    }
}

/// フォルダーの .matsuko（競合したコピーと、まだダウンロードされていない iCloud のものも）。
/// 競合したコピーは、元のファイルの数に入れるので一覧には出さない
pub fn list_packages(dir: &Path) -> Vec<PathBuf> {
    let names: Vec<String> = std::fs::read_dir(dir)
        .map(|it| {
            it.flatten()
                .map(|e| e.file_name().to_string_lossy().into_owned())
                .collect()
        })
        .unwrap_or_default();
    pick_packages(&names)
        .into_iter()
        .map(|n| dir.join(n))
        .collect()
}

/// 名前の一覧から、一覧に出すプロジェクトファイルの名前を選ぶ（テストから呼ぶ）
pub fn pick_packages(names: &[String]) -> Vec<String> {
    let ext = format!(".{}", crate::package::EXT);
    // iCloud の「.名前.matsuko.icloud」は「名前.matsuko」にする
    let mut all: Vec<String> = names
        .iter()
        .filter_map(|n| {
            if n.ends_with(&ext) && !n.starts_with("~$") && !n.starts_with('.') {
                Some(n.clone())
            } else {
                n.strip_prefix('.')
                    .and_then(|r| r.strip_suffix(".icloud"))
                    .filter(|r| r.ends_with(&ext))
                    .map(|r| r.to_string())
            }
        })
        .collect();
    all.sort();
    all.dedup();
    let stems: Vec<String> = all
        .iter()
        .map(|n| n.trim_end_matches(&ext).to_string())
        .collect();
    all.into_iter()
        .filter(|n| {
            !stems
                .iter()
                .any(|s| s != n.trim_end_matches(&ext) && crate::pkglock::is_conflict(s, n))
        })
        .collect()
}

/// プロジェクトファイルのダイアログで最初に開く場所。同期フォルダーを選んであれば
/// 「<同期フォルダー>/Matsuko Editor」（なければ作る）。使えなければ None
pub fn start_dir() -> Option<PathBuf> {
    let c = crate::settings::opts().cloud;
    if c.is_empty() {
        return None;
    }
    let root = PathBuf::from(c);
    if !root.is_dir() {
        return None;
    }
    let d = root.join("Matsuko Editor");
    if d.is_dir() || std::fs::create_dir_all(&d).is_ok() {
        Some(d)
    } else {
        Some(root)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;

    /// 作り物のファイル：フォルダーの一覧と、ファイルの中身
    struct Fake {
        dirs: Vec<String>,
        files: HashMap<String, String>,
    }
    impl Fake {
        fn new(dirs: &[&str]) -> Self {
            Fake {
                dirs: dirs.iter().map(|s| s.to_string()).collect(),
                files: HashMap::new(),
            }
        }
        fn s(p: &Path) -> String {
            p.to_string_lossy().replace('\\', "/")
        }
    }
    impl Fs for Fake {
        fn is_dir(&self, p: &Path) -> bool {
            let s = Self::s(p);
            self.dirs
                .iter()
                .any(|d| d == &s || d.starts_with(&format!("{s}/")))
        }
        fn children(&self, p: &Path) -> Vec<String> {
            let s = format!("{}/", Self::s(p));
            let mut v: Vec<String> = self
                .dirs
                .iter()
                .filter_map(|d| d.strip_prefix(&s))
                .map(|r| r.split('/').next().unwrap_or("").to_string())
                .filter(|r| !r.is_empty())
                .collect();
            v.sort();
            v.dedup();
            v
        }
        fn read(&self, p: &Path) -> Option<String> {
            self.files.get(&Self::s(p)).cloned()
        }
    }

    fn names(v: &[Found]) -> Vec<(&str, &str)> {
        v.iter().map(|f| (f.service, f.name.as_str())).collect()
    }

    #[test]
    fn picks_projects_without_copies() {
        let v: Vec<String> = [
            "Trip.matsuko",
            "Trip (Taro's conflicted copy 2026-01-01).matsuko",
            "~$Trip.matsuko.tmp",
            "Trip.matsuko-lock",
            ".Song.matsuko.icloud",
            "notes.txt",
            "Trip-final.matsuko",
        ]
        .iter()
        .map(|s| s.to_string())
        .collect();
        assert_eq!(
            pick_packages(&v),
            vec!["Song.matsuko", "Trip-final.matsuko", "Trip.matsuko"]
        );
    }

    #[test]
    fn mac_cloud_storage() {
        let home = Path::new("/Users/a");
        let fs = Fake::new(&[
            "/Users/a/Library/CloudStorage/OneDrive-Personal",
            "/Users/a/Library/CloudStorage/OneDrive-Contoso",
            "/Users/a/Library/CloudStorage/GoogleDrive-a@example.com/My Drive",
            "/Users/a/Library/CloudStorage/Dropbox",
            "/Users/a/Library/Mobile Documents/com~apple~CloudDocs",
        ]);
        let v = detect(home, &|_| None, &fs, false);
        assert_eq!(
            names(&v),
            vec![
                ("onedrive", "OneDrive（Contoso）"),
                ("onedrive", "OneDrive（Personal）"),
                ("gdrive", "Google ドライブ（a@example.com）"),
                ("icloud", "iCloud Drive"),
                ("dropbox", "Dropbox"),
            ]
        );
        assert_eq!(
            v[2].path,
            "/Users/a/Library/CloudStorage/GoogleDrive-a@example.com/My Drive"
        );
    }

    #[test]
    fn windows_env_and_dropbox_info() {
        let home = Path::new("C:/Users/a");
        let mut fs = Fake::new(&[
            "C:/Users/a/OneDrive",
            "C:/Users/a/OneDrive - Contoso",
            "C:/Users/a/iCloudDrive",
            "D:/Dropbox",
            "G:/マイドライブ",
        ]);
        fs.files.insert(
            "C:/Users/a/AppData/Local/Dropbox/info.json".into(),
            r#"{"personal":{"path":"D:\\Dropbox","host":1}}"#.into(),
        );
        let env = |k: &str| match k {
            "OneDrive" => Some("C:\\Users\\a\\OneDrive".to_string()),
            "OneDriveCommercial" => Some("C:\\Users\\a\\OneDrive - Contoso".to_string()),
            "LOCALAPPDATA" => Some("C:\\Users\\a\\AppData\\Local".to_string()),
            _ => None,
        };
        let v = detect(home, &env, &fs, true);
        assert_eq!(
            names(&v),
            vec![
                ("onedrive", "OneDrive（Contoso）"),
                ("onedrive", "OneDrive"),
                ("gdrive", "Google ドライブ"),
                ("icloud", "iCloud Drive"),
                ("dropbox", "Dropbox"),
            ]
        );
        // 環境変数と ~/OneDrive は同じフォルダーなので 1 つだけ
        assert_eq!(v.iter().filter(|f| f.service == "onedrive").count(), 2);
    }

    #[test]
    fn nothing_found() {
        let fs = Fake::new(&["/home/a/Documents"]);
        assert!(detect(Path::new("/home/a"), &|_| None, &fs, false).is_empty());
    }
}
