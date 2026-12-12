//! 保存・開くの画面（ui/fileDialog.ts）の「この PC」・同期フォルダー：フォルダーの中身を一覧にする
//!
//! 一覧に出すのは、フォルダー（名前が . で始まらないもの）と Matsuko Editor のプロジェクトファイル（.matsuko）だけ。
//! 読むだけで、ファイルを書き換えない（作るのは「新しいフォルダー」と、保存先のフォルダーだけ）

use serde::Serialize;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};

#[derive(Serialize, Debug, PartialEq)]
pub struct Item {
    pub name: String,
    pub path: String,
    pub dir: bool,
    pub size: u64,
    /// 更新した時刻（ミリ秒）
    pub mt: Option<u64>,
    /// ほかの人が使っていれば、その人
    pub locked_by: Option<crate::pkglock::Owner>,
}

#[derive(Serialize)]
pub struct Listing {
    pub dir: String,
    pub parent: Option<String>,
    pub exists: bool,
    pub items: Vec<Item>,
}

#[derive(Serialize)]
pub struct Place {
    pub id: &'static str,
    pub name: &'static str,
    pub path: String,
}

fn mtime(md: &std::fs::Metadata) -> Option<u64> {
    md.modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
}

/// フォルダーの中身（フォルダーは名前順、プロジェクトファイルは新しい順）
pub fn list_dir(dir: &Path) -> Vec<Item> {
    let Ok(rd) = std::fs::read_dir(dir) else {
        return vec![];
    };
    let names: Vec<String> = rd
        .flatten()
        .map(|e| e.file_name().to_string_lossy().into_owned())
        .collect();
    let mut dirs: Vec<Item> = names
        .iter()
        .filter(|n| !n.starts_with('.') && !n.starts_with('$'))
        .map(|n| dir.join(n))
        .filter(|p| p.is_dir())
        .map(|p| Item {
            name: p
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or_default(),
            path: p.to_string_lossy().into_owned(),
            dir: true,
            size: 0,
            mt: std::fs::metadata(&p).ok().as_ref().and_then(mtime),
            locked_by: None,
        })
        .collect();
    dirs.sort_by_key(|a| a.name.to_lowercase());
    let mut files: Vec<Item> = crate::cloud::pick_packages(&names)
        .into_iter()
        .map(|n| {
            let p = dir.join(&n);
            let md = std::fs::metadata(&p).ok();
            Item {
                name: n,
                size: md.as_ref().map(|m| m.len()).unwrap_or(0),
                mt: md.as_ref().and_then(mtime),
                locked_by: crate::pkglock::locked_by(&p),
                path: p.to_string_lossy().into_owned(),
                dir: false,
            }
        })
        .collect();
    files.sort_by_key(|b| std::cmp::Reverse(b.mt));
    dirs.extend(files);
    dirs
}

fn documents(app: &AppHandle) -> Option<PathBuf> {
    app.path()
        .document_dir()
        .ok()
        .or_else(|| app.path().home_dir().ok())
}

/// 画面から：フォルダーの中身。dir がなければ、前に保存した場所（クラウドの保存先）か「書類」
#[tauri::command]
pub fn fs_list(app: AppHandle, dir: Option<String>) -> Result<Listing, String> {
    let d = match dir.filter(|s| !s.is_empty()) {
        Some(s) => PathBuf::from(s),
        None => crate::cloud::start_dir()
            .or_else(|| documents(&app))
            .ok_or("フォルダーが見つかりません")?,
    };
    let exists = d.is_dir();
    Ok(Listing {
        items: if exists { list_dir(&d) } else { vec![] },
        parent: d.parent().map(|p| p.to_string_lossy().into_owned()),
        dir: d.to_string_lossy().into_owned(),
        exists,
    })
}

/// 画面から：よく使う場所（ホーム・デスクトップ・書類・ダウンロード）
#[tauri::command]
pub fn fs_places(app: AppHandle) -> Vec<Place> {
    let p = app.path();
    [
        ("home", "ホーム", p.home_dir().ok()),
        ("desktop", "デスクトップ", p.desktop_dir().ok()),
        ("documents", "書類", p.document_dir().ok()),
        ("downloads", "ダウンロード", p.download_dir().ok()),
    ]
    .into_iter()
    .filter_map(|(id, name, d)| {
        d.filter(|d| d.is_dir()).map(|d| Place {
            id,
            name,
            path: d.to_string_lossy().into_owned(),
        })
    })
    .collect()
}

/// フォルダーの名前として使えるか
pub fn ok_name(n: &str) -> bool {
    let n = n.trim();
    !n.is_empty()
        && n != "."
        && n != ".."
        && n.len() <= 200
        && !n
            .chars()
            .any(|c| "\\/:*?\"<>|".contains(c) || c.is_control())
}

/// 画面から：新しいフォルダーを作る（name が空なら dir そのものを作る：保存先の「Matsuko Editor」など）
#[tauri::command]
pub fn fs_mkdir(dir: String, name: Option<String>) -> Result<String, String> {
    let mut p = PathBuf::from(dir);
    if let Some(n) = name.filter(|n| !n.trim().is_empty()) {
        if !ok_name(&n) {
            return Err("フォルダーの名前に使えない文字があります".into());
        }
        p = p.join(n.trim());
        if p.exists() {
            return Err("同じ名前のフォルダーがあります".into());
        }
    }
    std::fs::create_dir_all(&p).map_err(|e| format!("フォルダーを作れませんでした：{e}"))?;
    Ok(p.to_string_lossy().into_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lists_folders_and_projects() {
        let d = std::env::temp_dir().join(format!("fsbrowse-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(d.join("素材")).unwrap();
        std::fs::create_dir_all(d.join(".hidden")).unwrap();
        std::fs::write(d.join("番組.matsuko"), b"x").unwrap();
        std::fs::write(d.join("番組.matsuko-lock"), b"{}").unwrap();
        std::fs::write(d.join("memo.txt"), b"x").unwrap();
        let v = list_dir(&d);
        let names: Vec<(&str, bool)> = v.iter().map(|i| (i.name.as_str(), i.dir)).collect();
        assert_eq!(names, vec![("素材", true), ("番組.matsuko", false)]);
        assert_eq!(v[1].size, 1);
        assert!(fs_mkdir(d.to_string_lossy().into(), Some("a/b".into())).is_err());
        let n = fs_mkdir(d.to_string_lossy().into(), Some("新しいフォルダー".into())).unwrap();
        assert!(Path::new(&n).is_dir());
        assert!(fs_mkdir(d.to_string_lossy().into(), Some("新しいフォルダー".into())).is_err());
        std::fs::remove_dir_all(&d).ok();
    }

    #[test]
    fn names() {
        assert!(ok_name("2026 年 春"));
        assert!(!ok_name(".."));
        assert!(!ok_name("a:b"));
        assert!(!ok_name("  "));
    }
}
