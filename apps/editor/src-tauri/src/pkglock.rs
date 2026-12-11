//! プロジェクトファイル（.matsuko）を、同期フォルダーで安全に使う（docs/cloud-storage-plan.md の段階 2）。
//!
//! - ロック：開いているあいだ、同じフォルダーに「名前.matsuko-lock」を置く（同期でほかの PC にも届く）。
//!   ほかの人（ほかの PC）のロックが新しければ、画面は読み取り専用で開く。数分ごとに時刻を書き直し、
//!   長く書き直されていないロック（落ちた・電源を切った）は無いものとみなす。
//! - 版の確認：開いた・保存したときの .matsuko の更新時刻と大きさ（package.rs の結び付き）と、今のものを比べる。
//!   違えば、ほかの PC で保存されたので、上書きしない（画面が聞く）。
//! - 競合したコピー：同期のアプリが作る「名前 (… conflicted copy …).matsuko」などを見つけて知らせる。消さない。
//! - まだダウンロードされていないファイル：Mac の iCloud（「.名前.icloud」）は、ダウンロードを頼んで待つ。

use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};

/// 書き直す間隔と、無いものとみなすまでの時間（同期の遅れも見込む）
const BEAT: Duration = Duration::from_secs(4 * 60);
const STALE_SECS: u64 = 15 * 60;

/// ロックの中身
#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct Owner {
    pub user: String,
    pub host: String,
    /// 起動ごとの番号（同じ PC の同じ人なら、番号が違っても自分のものとみなす）
    pub run: String,
    pub app: String,
    /// ロックを取った時刻・最後に書き直した時刻（秒）
    pub since: u64,
    pub beat: u64,
}

static LOCK: Mutex<Option<PathBuf>> = Mutex::new(None);
static BEATING: Mutex<bool> = Mutex::new(false);

fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

/// ロックのファイル：「名前.matsuko」→「名前.matsuko-lock」
pub fn lock_path(pkg: &Path) -> PathBuf {
    let name = pkg
        .file_name()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_default();
    pkg.with_file_name(format!("{name}-lock"))
}

fn host_name() -> String {
    static H: Mutex<Option<String>> = Mutex::new(None);
    let mut g = H.lock().unwrap();
    if let Some(h) = g.as_ref() {
        return h.clone();
    }
    let h = std::env::var("COMPUTERNAME")
        .ok()
        .or_else(|| std::env::var("HOSTNAME").ok())
        .filter(|s| !s.trim().is_empty())
        .or_else(|| {
            let mut c = std::process::Command::new("hostname");
            #[cfg(windows)]
            {
                use std::os::windows::process::CommandExt;
                c.creation_flags(0x0800_0000);
            }
            c.output()
                .ok()
                .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
        })
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "PC".into());
    *g = Some(h.clone());
    h
}

fn run_id() -> String {
    static R: Mutex<Option<String>> = Mutex::new(None);
    let mut g = R.lock().unwrap();
    g.get_or_insert_with(|| format!("{:x}-{:x}", std::process::id(), now()))
        .clone()
}

/// この PC のこの人
pub fn me() -> Owner {
    Owner {
        user: std::env::var(if cfg!(windows) { "USERNAME" } else { "USER" }).unwrap_or_default(),
        host: host_name(),
        run: run_id(),
        app: "Matsuko Editor".into(),
        since: 0,
        beat: 0,
    }
}

fn read_lock(pkg: &Path) -> Option<Owner> {
    serde_json::from_slice(&std::fs::read(lock_path(pkg)).ok()?).ok()
}

/// ほかの人（ほかの PC）が今使っているか。自分のもの・古いものは None
pub fn other_owner(o: Option<Owner>, me: &Owner, now: u64) -> Option<Owner> {
    let o = o?;
    if o.user == me.user && o.host.eq_ignore_ascii_case(&me.host) {
        return None;
    }
    if now.saturating_sub(o.beat.max(o.since)) > STALE_SECS {
        return None;
    }
    Some(o)
}

/// ほかの人（ほかの PC）が今使っていれば、その人
pub fn locked_by(pkg: &Path) -> Option<Owner> {
    other_owner(read_lock(pkg), &me(), now())
}

fn write_lock(pkg: &Path, since: u64) -> std::io::Result<()> {
    let mut o = me();
    o.since = since;
    o.beat = now();
    std::fs::write(
        lock_path(pkg),
        serde_json::to_vec_pretty(&o).unwrap_or_default(),
    )
}

/// ロックを取る（前に取っていたものは消す）
pub fn take(pkg: &Path) {
    let mut g = LOCK.lock().unwrap();
    if g.as_deref() == Some(pkg) {
        let _ = write_lock(pkg, read_lock(pkg).map(|o| o.since).unwrap_or_else(now));
        return;
    }
    if let Some(old) = g.take() {
        remove_mine(&old);
    }
    if write_lock(pkg, now()).is_ok() {
        *g = Some(pkg.to_path_buf());
    }
    drop(g);
    let mut b = BEATING.lock().unwrap();
    if !*b {
        *b = true;
        std::thread::spawn(|| loop {
            std::thread::sleep(BEAT);
            let g = LOCK.lock().unwrap();
            if let Some(p) = g.as_deref() {
                let since = read_lock(p).map(|o| o.since).unwrap_or_else(now);
                // ほかの人に取られていたら（同期で上書きされた）書き直さない
                if other_owner(read_lock(p), &me(), now()).is_none() {
                    let _ = write_lock(p, since);
                }
            }
        });
    }
}

/// 自分のロックなら消す
fn remove_mine(pkg: &Path) {
    if let Some(o) = read_lock(pkg) {
        let m = me();
        if o.user == m.user && o.host.eq_ignore_ascii_case(&m.host) {
            let _ = std::fs::remove_file(lock_path(pkg));
        }
    }
}

/// ロックを手放す（ほかのプロジェクトを開いた・閉じるとき）
pub fn release() {
    if let Some(p) = LOCK.lock().unwrap().take() {
        remove_mine(&p);
    }
}

/// 「名前 (PC の競合コピー 2025-01-01).matsuko」などが競合したコピーか
pub fn is_conflict(stem: &str, file: &str) -> bool {
    let ext = format!(".{}", crate::package::EXT);
    let Some(s) = file.strip_suffix(&ext) else {
        return false;
    };
    let Some(rest) = s.strip_prefix(stem) else {
        return false;
    };
    if rest.is_empty() {
        return false;
    }
    let low = rest.to_lowercase();
    // Dropbox・Google ドライブ・OneDrive の「conflict」「競合」
    if low.contains("conflict") || rest.contains("競合") {
        return true;
    }
    // OneDrive：「名前-PC名」（PC 名は英大文字・数字・ハイフン）
    if let Some(h) = rest.strip_prefix('-') {
        return !h.is_empty()
            && h.chars().any(|c| c.is_ascii_uppercase())
            && h.chars()
                .all(|c| c.is_ascii_uppercase() || c.is_ascii_digit() || c == '-');
    }
    // iCloud：「名前 2」
    if let Some(n) = rest.strip_prefix(' ') {
        return !n.is_empty() && n.len() <= 2 && n.chars().all(|c| c.is_ascii_digit());
    }
    false
}

/// そのプロジェクトファイルの競合したコピー
pub fn conflicts(pkg: &Path) -> Vec<String> {
    let (Some(dir), Some(stem)) = (pkg.parent(), crate::package::file_stem(pkg)) else {
        return vec![];
    };
    let mut v: Vec<String> = std::fs::read_dir(dir)
        .map(|it| {
            it.flatten()
                .filter(|e| is_conflict(&stem, &e.file_name().to_string_lossy()))
                .map(|e| e.path().to_string_lossy().into_owned())
                .collect()
        })
        .unwrap_or_default();
    v.sort();
    v
}

/// まだダウンロードされていなければ、ダウンロードして待つ（Mac の iCloud）。
/// Windows の OneDrive などは、読むと OS がダウンロードする
pub fn ensure_local(pkg: &Path) -> Result<(), String> {
    if pkg.is_file() {
        return Ok(());
    }
    let name = pkg
        .file_name()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_default();
    let ph = pkg.with_file_name(format!(".{name}.icloud"));
    if !ph.exists() {
        return Err("ファイルが見つかりません".into());
    }
    let _ = std::process::Command::new("brctl")
        .arg("download")
        .arg(pkg)
        .status();
    for _ in 0..600 {
        if pkg.is_file() {
            return Ok(());
        }
        std::thread::sleep(Duration::from_millis(200));
    }
    Err("iCloud からダウンロードできませんでした".into())
}

/// プロジェクトファイルの今の状態（画面が、開いたあと・保存したあとに聞く）
#[derive(Serialize)]
pub struct Info {
    /// ほかの人が使っている（読み取り専用で開く）
    pub locked_by: Option<Owner>,
    /// 開いた・保存したあとに、ほかの PC で保存された
    pub changed: bool,
    pub conflicts: Vec<String>,
}

#[tauri::command]
pub fn pkg_info(app: tauri::AppHandle, path: String) -> Info {
    let p = PathBuf::from(&path);
    Info {
        locked_by: locked_by(&p),
        changed: crate::package::changed_since_link(&app, &p),
        conflicts: conflicts(&p),
    }
}

/// ロックを取る（path なし：手放す）
#[tauri::command]
pub fn pkg_lock(path: Option<String>) {
    match path {
        Some(p) => {
            let p = PathBuf::from(p);
            if p.is_file() && locked_by(&p).is_none() {
                take(&p);
            }
        }
        None => release(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn o(user: &str, host: &str, beat: u64) -> Owner {
        Owner {
            user: user.into(),
            host: host.into(),
            beat,
            since: beat,
            ..Default::default()
        }
    }

    #[test]
    fn owner_rules() {
        let me = o("a", "PC1", 0);
        assert_eq!(other_owner(None, &me, 1000), None);
        // 自分（大文字・小文字の違いは同じ PC）
        assert_eq!(other_owner(Some(o("a", "pc1", 990)), &me, 1000), None);
        // ほかの PC・新しい
        assert!(other_owner(Some(o("a", "PC2", 990)), &me, 1000).is_some());
        assert!(other_owner(Some(o("b", "PC1", 990)), &me, 1000).is_some());
        // 古い（15 分より前）
        assert_eq!(
            other_owner(Some(o("b", "PC2", 0)), &me, STALE_SECS + 1),
            None
        );
    }

    #[test]
    fn conflict_names() {
        let s = "Trip";
        for f in [
            "Trip (Taro's conflicted copy 2025-01-02).matsuko",
            "Trip (競合コピー 2025-01-02).matsuko",
            "Trip-DESKTOP-AB12C.matsuko",
            "Trip 2.matsuko",
            "Trip (Conflict 1).matsuko",
        ] {
            assert!(is_conflict(s, f), "{f}");
        }
        for f in [
            "Trip.matsuko",
            "Trip-final.matsuko",
            "Trip 2024.matsuko",
            "Trip (1).matsuko.tmp",
            "Trip.matsuko-lock",
            "Other (conflicted copy).matsuko",
        ] {
            assert!(!is_conflict(s, f), "{f}");
        }
    }

    #[test]
    fn lock_take_and_release() {
        let d = std::env::temp_dir().join(format!("mtk-lock-{}", std::process::id()));
        std::fs::create_dir_all(&d).unwrap();
        let pkg = d.join("a.matsuko");
        std::fs::write(&pkg, b"x").unwrap();
        take(&pkg);
        let l = read_lock(&pkg).unwrap();
        assert_eq!(l.run, me().run);
        assert_eq!(other_owner(Some(l), &me(), now()), None);
        // ほかのファイルを開くと、前のロックは消える
        let pkg2 = d.join("b.matsuko");
        std::fs::write(&pkg2, b"x").unwrap();
        take(&pkg2);
        assert!(!lock_path(&pkg).exists());
        release();
        assert!(!lock_path(&pkg2).exists());
        // ほかの人のロックは消さない
        let other = o("someone-else", "OTHER-PC", now());
        std::fs::write(lock_path(&pkg), serde_json::to_vec(&other).unwrap()).unwrap();
        take(&pkg2);
        remove_mine(&pkg);
        assert!(lock_path(&pkg).exists());
        release();
        let _ = std::fs::remove_dir_all(&d);
    }
}
