//! デスクトップ版の Matsuko Editor：Google ドライブに API で保存する・開く（docs/cloud-sync-plan.md の段階 3）
//!
//! - ブラウザ版と同じ「Matsuko Editor」フォルダー・同じプロジェクトファイル（.matsuko）・同じロックを使う
//!   （一覧・ロック・版の確認は画面の gdrive.ts。ここは大きなファイルの送り・受けだけ）
//! - プロジェクトファイルは、いったん PC の写し（アプリのキャッシュの gdrive/）に作ってから送る。開くときも写しに受けてから取り出す
//! - 鍵（アクセストークン）は画面から毎回受け取り、ここには残さない

use serde_json::{json, Value};
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Emitter, Manager};

const UPLOAD: &str = "https://www.googleapis.com/upload/drive/v3/files";
const FILES: &str = "https://www.googleapis.com/drive/v3/files/";
/// 1 回に送る大きさ（256 KiB の倍数）
const CHUNK: u64 = 256 * 1024 * 32;

fn client() -> Result<reqwest::Client, String> {
    if rustls::crypto::CryptoProvider::get_default().is_none() {
        let _ = rustls::crypto::ring::default_provider().install_default();
    }
    reqwest::Client::builder()
        .user_agent("MatsukoEditor")
        .build()
        .map_err(|e| e.to_string())
}

/// 写しの場所（アプリのキャッシュの gdrive/）
fn mirror_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let d = app
        .path()
        .app_cache_dir()
        .map_err(|e| e.to_string())?
        .join("gdrive");
    std::fs::create_dir_all(&d).map_err(|e| e.to_string())?;
    Ok(d)
}

/// ファイルの名前に使えない文字を「_」にする。.matsuko で終わる名前にする
pub fn safe_name(name: &str) -> String {
    let base: String = name
        .chars()
        .map(|c| {
            if "\\/:*?\"<>|".contains(c) || c.is_control() {
                '_'
            } else {
                c
            }
        })
        .collect();
    let base = base.trim().trim_matches('.').to_string();
    let base = if base.is_empty() {
        "project".to_string()
    } else {
        base
    };
    if base.to_lowercase().ends_with(".matsuko") {
        base
    } else {
        format!("{base}.matsuko")
    }
}

fn in_mirror(app: &AppHandle, p: &Path) -> Result<(), String> {
    let d = mirror_dir(app)?;
    match p.parent() {
        Some(x) if x == d => Ok(()),
        _ => Err("写しの場所のファイルではありません".into()),
    }
}

fn id_ok(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 200
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

/// 画面から：そのファイルの写しの場所
#[tauri::command]
pub fn gd_path(app: AppHandle, name: String) -> Result<String, String> {
    Ok(mirror_dir(&app)?
        .join(safe_name(&name))
        .to_string_lossy()
        .into_owned())
}

fn progress(app: &AppHandle, d: u64, t: u64) {
    let _ = app.emit_to("main", "gd-progress", json!({ "d": d, "t": t }));
}

async fn fail(r: reqwest::Response) -> String {
    let st = r.status();
    if st.as_u16() == 401 {
        return "LOGIN".into();
    }
    let j: Value = r.json().await.unwrap_or(Value::Null);
    j.pointer("/error/message")
        .and_then(|m| m.as_str())
        .map(|m| m.to_string())
        .unwrap_or_else(|| format!("HTTP {}", st.as_u16()))
}

/// 画面から：写しのファイルを Google ドライブに送る（再開できるアップロード）。
/// id があればそのファイルを新しい版にし、なければ parent の中に name で作る。返すのは {id, name, version}
#[tauri::command]
pub async fn gd_upload(
    app: AppHandle,
    at: String,
    path: String,
    id: Option<String>,
    parent: Option<String>,
    name: String,
) -> Result<Value, String> {
    let p = PathBuf::from(&path);
    in_mirror(&app, &p)?;
    let total = std::fs::metadata(&p).map_err(|e| e.to_string())?.len();
    let c = client()?;
    let (url, method, meta) = match id.as_deref() {
        Some(i) if id_ok(i) => (
            format!("{UPLOAD}/{i}?uploadType=resumable&fields=id,name,version"),
            reqwest::Method::PATCH,
            json!({}),
        ),
        Some(_) => return Err("ファイルの ID が正しくありません".into()),
        None => {
            let par = parent
                .filter(|x| id_ok(x))
                .ok_or("保存先のフォルダーがありません")?;
            (
                format!("{UPLOAD}?uploadType=resumable&fields=id,name,version"),
                reqwest::Method::POST,
                json!({ "name": name, "parents": [par] }),
            )
        }
    };
    let r = c
        .request(method, &url)
        .bearer_auth(&at)
        .header("content-type", "application/json; charset=UTF-8")
        .header("X-Upload-Content-Type", "application/octet-stream")
        .header("X-Upload-Content-Length", total.to_string())
        .body(meta.to_string())
        .send()
        .await
        .map_err(|e| format!("送れませんでした：{e}"))?;
    if !r.status().is_success() {
        return Err(fail(r).await);
    }
    let loc = r
        .headers()
        .get("location")
        .and_then(|v| v.to_str().ok())
        .map(|s| s.to_string())
        .ok_or("アップロードを始められませんでした")?;
    if !loc.starts_with("https://www.googleapis.com/") {
        return Err("アップロードの場所が正しくありません".into());
    }
    let mut f = std::fs::File::open(&p).map_err(|e| e.to_string())?;
    let mut off = 0u64;
    loop {
        progress(&app, off, total);
        let end = (off + CHUNK).min(total);
        let mut buf = vec![0u8; (end - off) as usize];
        f.seek(SeekFrom::Start(off)).map_err(|e| e.to_string())?;
        f.read_exact(&mut buf).map_err(|e| e.to_string())?;
        let range = if total == 0 {
            "bytes */0".to_string()
        } else {
            format!("bytes {off}-{}/{total}", end - 1)
        };
        let r = c
            .put(&loc)
            .header("Content-Range", range)
            .body(buf)
            .send()
            .await
            .map_err(|e| format!("送るのが途切れました：{e}"))?;
        let st = r.status().as_u16();
        if st == 308 {
            off = r
                .headers()
                .get("range")
                .and_then(|v| v.to_str().ok())
                .and_then(|s| s.rsplit('-').next())
                .and_then(|n| n.parse::<u64>().ok())
                .map(|n| n + 1)
                .unwrap_or(end);
            continue;
        }
        if !r.status().is_success() {
            return Err(fail(r).await);
        }
        progress(&app, total, total);
        return r.json::<Value>().await.map_err(|e| e.to_string());
    }
}

/// 画面から：Google ドライブのファイルを写しに受ける。受けた場所を返す
#[tauri::command]
pub async fn gd_download(
    app: AppHandle,
    at: String,
    id: String,
    name: String,
) -> Result<String, String> {
    if !id_ok(&id) {
        return Err("ファイルの ID が正しくありません".into());
    }
    let dest = mirror_dir(&app)?.join(safe_name(&name));
    let part = dest.with_extension("matsuko.part");
    let c = client()?;
    let mut r = c
        .get(format!("{FILES}{id}?alt=media"))
        .bearer_auth(&at)
        .send()
        .await
        .map_err(|e| format!("受け取れませんでした：{e}"))?;
    if !r.status().is_success() {
        return Err(fail(r).await);
    }
    let total = r.content_length().unwrap_or(0);
    let mut f = std::fs::File::create(&part).map_err(|e| e.to_string())?;
    let (mut got, mut last) = (0u64, std::time::Instant::now());
    while let Some(ch) = r
        .chunk()
        .await
        .map_err(|e| format!("受け取るのが途切れました：{e}"))?
    {
        f.write_all(&ch).map_err(|e| e.to_string())?;
        got += ch.len() as u64;
        if last.elapsed().as_millis() > 150 {
            last = std::time::Instant::now();
            progress(&app, got, total);
        }
    }
    f.flush().map_err(|e| e.to_string())?;
    drop(f);
    std::fs::rename(&part, &dest).map_err(|e| e.to_string())?;
    Ok(dest.to_string_lossy().into_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names() {
        assert_eq!(safe_name("番組 A"), "番組 A.matsuko");
        assert_eq!(safe_name("a/b:c.matsuko"), "a_b_c.matsuko");
        assert_eq!(safe_name("  "), "project.matsuko");
        assert_eq!(safe_name("..\\x"), "_x.matsuko");
        assert!(id_ok("1AbC-_9"));
        assert!(!id_ok("a/b"));
        assert!(!id_ok(""));
    }
}
