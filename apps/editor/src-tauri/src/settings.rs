//! 環境設定（docs/prefs-plan.md）：音の機器、プロキシ・書き出しの設定、プラグインのフォルダー、キャッシュ。
//!
//! 画面は環境設定を localStorage に持ち、起動したときと変えたときに settings_set で渡す。

use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;

use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};
use tauri_plugin_dialog::DialogExt;

use crate::audio::AudioEngine;

/// 画面から受け取る設定
#[derive(Clone, Debug, Default, Deserialize, Serialize, PartialEq)]
#[serde(default)]
pub struct Opts {
    /// 音を出す機器の名前（空で OS の既定）
    pub out_dev: String,
    /// バッファの大きさ（サンプル。0 で機器に任せる）
    pub buffer: u32,
    /// プロキシを作るときにハードウェアデコードを使う
    pub hwdec: bool,
    /// 書き出しで先に試すエンコーダー（空で自動）
    pub encoder: String,
    /// プロキシを作るときの FFmpeg のスレッド（0 で自動）
    pub threads: u32,
    /// プロジェクトファイルの保存先にするクラウドの同期フォルダー（空で使わない。cloud.rs）
    pub cloud: String,
}

static OPTS: Mutex<Opts> = Mutex::new(Opts {
    out_dev: String::new(),
    buffer: 0,
    hwdec: false,
    encoder: String::new(),
    threads: 0,
    cloud: String::new(),
});

/// いまの設定
pub fn opts() -> Opts {
    OPTS.lock().unwrap().clone()
}

/// 設定を受け取る。音を出す機器・バッファが変わったら、出力を作り直す
#[tauri::command]
pub fn settings_set(app: AppHandle, opts: Opts) {
    let mut g = OPTS.lock().unwrap();
    let reopen = g.out_dev != opts.out_dev || g.buffer != opts.buffer;
    // クラウドの保存先は、Portal（別のプロセスのこともある）も読むのでファイルにも残す
    if g.cloud != opts.cloud {
        crate::cloud::remember(&app, &opts.cloud);
    }
    *g = opts;
    drop(g);
    if reopen {
        app.state::<AudioEngine>().reopen();
    }
}

/// 音を出す機器（設定の名前のものがなければ OS の既定）
pub fn output_device(host: &cpal::Host) -> Option<cpal::Device> {
    let name = opts().out_dev;
    if !name.is_empty() {
        if let Ok(mut it) = host.output_devices() {
            if let Some(d) = it.find(|d| d.name().ok().as_deref() == Some(name.as_str())) {
                return Some(d);
            }
        }
    }
    host.default_output_device()
}

#[derive(Serialize)]
pub struct Dev {
    name: String,
    default: bool,
}

#[derive(Serialize)]
pub struct Devices {
    /// 音の仕組み（WASAPI・CoreAudio・ALSA など）
    host: String,
    outputs: Vec<Dev>,
    inputs: Vec<Dev>,
}

fn dev_list(it: Option<Vec<cpal::Device>>, def: Option<String>) -> Vec<Dev> {
    it.unwrap_or_default()
        .into_iter()
        .filter_map(|d| d.name().ok())
        .map(|name| Dev {
            default: Some(&name) == def.as_ref(),
            name,
        })
        .collect()
}

/// 音の機器の一覧（出力・入力）
#[tauri::command]
pub async fn sys_devices() -> Devices {
    tauri::async_runtime::spawn_blocking(|| {
        let host = cpal::default_host();
        Devices {
            host: host.id().name().to_string(),
            outputs: dev_list(
                host.output_devices().ok().map(|i| i.collect()),
                host.default_output_device().and_then(|d| d.name().ok()),
            ),
            inputs: dev_list(
                host.input_devices().ok().map(|i| i.collect()),
                host.default_input_device().and_then(|d| d.name().ok()),
            ),
        }
    })
    .await
    .unwrap_or(Devices {
        host: String::new(),
        outputs: vec![],
        inputs: vec![],
    })
}

/// テスト音（440 Hz を 0.6 秒）を、設定の出力の機器で鳴らす
#[tauri::command]
pub async fn audio_test_tone() -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(|| -> Result<(), String> {
        let host = cpal::default_host();
        let dev = output_device(&host).ok_or("音を出す機器が見つかりません")?;
        let cfg = dev
            .default_output_config()
            .map_err(|e| format!("音を出せません：{e}"))?;
        let ch = cfg.channels() as usize;
        let rate = cfg.sample_rate().0 as f32;
        let fmt = cfg.sample_format();
        let sc: cpal::StreamConfig = cfg.into();
        let mut i = 0usize;
        let mut next = move || {
            let t = i as f32 / rate;
            i += 1;
            tone_at(t)
        };
        let err = |_e: cpal::StreamError| {};
        let s = match fmt {
            cpal::SampleFormat::F32 => dev.build_output_stream(
                &sc,
                move |d: &mut [f32], _: &cpal::OutputCallbackInfo| {
                    for f in d.chunks_mut(ch.max(1)) {
                        let v = next();
                        f.iter_mut().for_each(|x| *x = v);
                    }
                },
                err,
                None,
            ),
            cpal::SampleFormat::I16 => dev.build_output_stream(
                &sc,
                move |d: &mut [i16], _: &cpal::OutputCallbackInfo| {
                    for f in d.chunks_mut(ch.max(1)) {
                        let v = (next() * 32767.0) as i16;
                        f.iter_mut().for_each(|x| *x = v);
                    }
                },
                err,
                None,
            ),
            f => return Err(format!("この形式の音は出せません（{f}）")),
        }
        .map_err(|e| format!("音を出せません：{e}"))?;
        s.play().map_err(|e| format!("音を出せません：{e}"))?;
        std::thread::sleep(Duration::from_millis(750));
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// テスト音の t 秒の値（440 Hz・0.6 秒。頭と終わりを 20 ms でなめらかに）
fn tone_at(t: f32) -> f32 {
    const LEN: f32 = 0.6;
    if !(0.0..LEN).contains(&t) {
        return 0.0;
    }
    let env = (t / 0.02).min((LEN - t) / 0.02).min(1.0);
    (t * 440.0 * std::f32::consts::TAU).sin() * 0.25 * env
}

/// 書き出しに使えるエンコーダー（ハードウェアのものを含む）
#[tauri::command]
pub async fn sys_encoders() -> Vec<String> {
    crate::export::available_encoders().await
}

/// フォルダーを選ぶ
#[tauri::command]
pub async fn sys_pick_folder(app: AppHandle, title: String) -> Option<String> {
    let a = app.clone();
    let picked = tauri::async_runtime::spawn_blocking(move || {
        a.dialog().file().set_title(title).blocking_pick_folder()
    })
    .await
    .ok()??;
    Some(picked.into_path().ok()?.to_string_lossy().into_owned())
}

/* ---------------- プラグイン ---------------- */

/// プラグインを探す標準のフォルダー（OS ごと）
#[tauri::command]
pub fn plugin_default_dirs() -> Vec<String> {
    let home = std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" })
        .map(PathBuf::from)
        .unwrap_or_default();
    let v: Vec<PathBuf> = if cfg!(windows) {
        let cf = std::env::var_os("CommonProgramFiles")
            .map(PathBuf::from)
            .unwrap_or_else(|| PathBuf::from(r"C:\Program Files\Common Files"));
        vec![cf.join("VST3"), cf.join("CLAP")]
    } else if cfg!(target_os = "macos") {
        vec![
            PathBuf::from("/Library/Audio/Plug-Ins/VST3"),
            home.join("Library/Audio/Plug-Ins/VST3"),
            PathBuf::from("/Library/Audio/Plug-Ins/CLAP"),
            home.join("Library/Audio/Plug-Ins/CLAP"),
        ]
    } else {
        vec![
            home.join(".vst3"),
            PathBuf::from("/usr/lib/vst3"),
            PathBuf::from("/usr/local/lib/vst3"),
            home.join(".clap"),
            PathBuf::from("/usr/lib/clap"),
        ]
    };
    v.into_iter()
        .map(|p| p.to_string_lossy().into_owned())
        .collect()
}

#[derive(Serialize, Debug, PartialEq)]
pub struct Plug {
    name: String,
    /// VST3 か CLAP
    format: &'static str,
    /// 作った人（VST3 の moduleinfo.json にあれば）
    vendor: String,
    path: String,
    /// 中のプラグイン（別プロセスで開いて調べる）
    plugins: Vec<matsuko_plug::Info>,
    /// 開けなかったとき、その理由
    error: Option<String>,
}

/// フォルダーの中のプラグイン（.vst3・.clap）を探す。別プロセスで開いて、中のプラグインを調べる
#[tauri::command]
pub async fn plugin_scan(app: AppHandle, dirs: Vec<String>) -> Vec<Plug> {
    let cache = app
        .path()
        .app_data_dir()
        .map(|d| d.join("plugin-scan.json"))
        .ok();
    tauri::async_runtime::spawn_blocking(move || {
        let mut out = vec![];
        for d in dirs {
            walk(Path::new(&d), 0, &mut out);
        }
        out.sort_by_key(|a| a.name.to_lowercase());
        out.dedup_by(|a, b| a.path == b.path);
        if let Ok(exe) = std::env::current_exe() {
            look_inside(&exe, &mut out, cache.as_deref());
        }
        out
    })
    .await
    .unwrap_or_default()
}

/// 1 つのファイルを調べる時間の上限
const SCAN_LIMIT: Duration = Duration::from_secs(10);

/// 別プロセス（exe --plug-scan <パス> <結果>）で 1 つのプラグインのファイルを調べる。
/// 落ちても止まっても、アプリは落ちない（そのファイルは「開けない」とする）
fn scan_child(exe: &Path, path: &Path) -> Result<Vec<matsuko_plug::Info>, String> {
    use std::sync::atomic::{AtomicU64, Ordering};
    static N: AtomicU64 = AtomicU64::new(0);
    let out = std::env::temp_dir().join(format!(
        "matsuko-plugscan-{}-{}.json",
        std::process::id(),
        N.fetch_add(1, Ordering::Relaxed)
    ));
    let mut c = std::process::Command::new(exe);
    c.arg("--plug-scan")
        .arg(path)
        .arg(&out)
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        c.creation_flags(0x0800_0000);
    }
    let mut ch = c
        .spawn()
        .map_err(|e| format!("調べる処理を起動できませんでした：{e}"))?;
    let t0 = std::time::Instant::now();
    loop {
        match ch.try_wait() {
            Ok(Some(_)) => break,
            Ok(None) if t0.elapsed() > SCAN_LIMIT => {
                let _ = ch.kill();
                let _ = ch.wait();
                let _ = std::fs::remove_file(&out);
                return Err("時間内に開けませんでした".into());
            }
            Ok(None) => std::thread::sleep(Duration::from_millis(30)),
            Err(e) => return Err(e.to_string()),
        }
    }
    let txt = std::fs::read_to_string(&out);
    let _ = std::fs::remove_file(&out);
    let v: serde_json::Value =
        serde_json::from_str(&txt.map_err(|_| "開くと止まってしまいました".to_string())?)
            .map_err(|e| e.to_string())?;
    if v["ok"] == true {
        serde_json::from_value(v["list"].clone()).map_err(|e| e.to_string())
    } else {
        Err(v["error"]
            .as_str()
            .unwrap_or("開けませんでした")
            .to_string())
    }
}

/// ファイルの更新日時（秒）
fn mtime(p: &Path) -> u64 {
    std::fs::metadata(p)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

/// プラグインのファイルの中を調べる。前に調べて、ファイルが変わっていなければ、覚えておいた結果を使う
fn look_inside(exe: &Path, list: &mut [Plug], cache: Option<&Path>) {
    let mut memo: serde_json::Map<String, serde_json::Value> = cache
        .and_then(|c| std::fs::read_to_string(c).ok())
        .and_then(|t| serde_json::from_str(&t).ok())
        .unwrap_or_default();
    for p in list.iter_mut() {
        let path = Path::new(&p.path);
        let mt = mtime(path);
        let hit = memo.get(&p.path).filter(|m| m["mtime"] == mt);
        let r: Result<Vec<matsuko_plug::Info>, String> = match hit {
            Some(m) if m["error"].is_string() => Err(m["error"].as_str().unwrap_or("").into()),
            Some(m) => serde_json::from_value(m["list"].clone()).map_err(|e| e.to_string()),
            None => {
                let r = scan_child(exe, path);
                memo.insert(
                    p.path.clone(),
                    match &r {
                        Ok(l) => serde_json::json!({"mtime": mt, "list": l}),
                        Err(e) => serde_json::json!({"mtime": mt, "error": e}),
                    },
                );
                r
            }
        };
        match r {
            Ok(l) => {
                if let Some(v) = l.first().map(|i| i.vendor.clone()) {
                    p.vendor = v;
                }
                p.plugins = l;
            }
            Err(e) => p.error = Some(e),
        }
    }
    // 今はないファイルの結果は捨てる
    memo.retain(|k, _| list.iter().any(|p| &p.path == k));
    if let Some(c) = cache {
        if let Some(d) = c.parent() {
            let _ = std::fs::create_dir_all(d);
        }
        let _ = std::fs::write(c, serde_json::Value::Object(memo).to_string());
    }
}

fn walk(dir: &Path, depth: u32, out: &mut Vec<Plug>) {
    if depth > 6 || out.len() > 5000 {
        return;
    }
    let Ok(rd) = std::fs::read_dir(dir) else {
        return;
    };
    for e in rd.flatten() {
        let p = e.path();
        let ext = p
            .extension()
            .and_then(|x| x.to_str())
            .map(|x| x.to_ascii_lowercase());
        let format = match ext.as_deref() {
            Some("vst3") => "VST3",
            Some("clap") => "CLAP",
            _ => {
                if p.is_dir() {
                    walk(&p, depth + 1, out);
                }
                continue;
            }
        };
        let name = p
            .file_stem()
            .map(|s| s.to_string_lossy().into_owned())
            .unwrap_or_default();
        out.push(Plug {
            vendor: if format == "VST3" {
                vst3_vendor(&p)
            } else {
                String::new()
            },
            name,
            format,
            path: p.to_string_lossy().into_owned(),
            plugins: vec![],
            error: None,
        });
    }
}

/// VST3 のバンドルの moduleinfo.json から、作った人の名前
fn vst3_vendor(p: &Path) -> String {
    let f = p.join("Contents").join("Resources").join("moduleinfo.json");
    let Ok(t) = std::fs::read_to_string(f) else {
        return String::new();
    };
    // moduleinfo.json は JSON5（末尾のカンマ・コメント）のことがあるので、"Vendor" の値だけを拾う
    vendor_of(&t)
}

fn vendor_of(t: &str) -> String {
    let Some(i) = t.find("\"Vendor\"") else {
        return String::new();
    };
    let r = &t[i + 8..];
    let Some(a) = r.find('"') else {
        return String::new();
    };
    let r = &r[a + 1..];
    r.find('"').map(|b| r[..b].to_string()).unwrap_or_default()
}

/* ---------------- キャッシュ ---------------- */

fn dir_size(p: &Path) -> u64 {
    let Ok(rd) = std::fs::read_dir(p) else {
        return 0;
    };
    rd.flatten()
        .map(|e| match e.metadata() {
            Ok(m) if m.is_dir() => dir_size(&e.path()),
            Ok(m) => m.len(),
            Err(_) => 0,
        })
        .sum()
}

#[derive(Serialize)]
pub struct CacheInfo {
    /// 種類（pcm：音声のキャッシュ）
    k: &'static str,
    bytes: u64,
    path: String,
}

/// キャッシュの大きさ
#[tauri::command]
pub async fn cache_info(app: AppHandle) -> Vec<CacheInfo> {
    let d = crate::audio::pcm_dir(&app);
    tauri::async_runtime::spawn_blocking(move || {
        vec![CacheInfo {
            k: "pcm",
            bytes: dir_size(&d),
            path: d.to_string_lossy().into_owned(),
        }]
    })
    .await
    .unwrap_or_default()
}

/// キャッシュを削除する（使っているファイルは残る）。返すのは削除できた大きさ
#[tauri::command]
pub async fn cache_clear(app: AppHandle, k: String) -> Result<u64, String> {
    if k != "pcm" {
        return Err("このキャッシュは削除できません".into());
    }
    let d = crate::audio::pcm_dir(&app);
    Ok(tauri::async_runtime::spawn_blocking(move || {
        let mut n = 0;
        if let Ok(rd) = std::fs::read_dir(&d) {
            for e in rd.flatten() {
                let Ok(m) = e.metadata() else { continue };
                if m.is_file() && std::fs::remove_file(e.path()).is_ok() {
                    n += m.len();
                }
            }
        }
        n
    })
    .await
    .unwrap_or(0))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 調べる処理が結果を書かずに終わったら（落ちたとき）、「開けない」とする
    #[cfg(unix)]
    #[test]
    fn scan_child_handles_crash() {
        let e = scan_child(Path::new("/bin/false"), Path::new("/x.clap")).unwrap_err();
        assert!(e.contains("止まって"), "{e}");
        let mut l = vec![Plug {
            name: "x".into(),
            format: "CLAP",
            vendor: String::new(),
            path: "/nope/x.clap".into(),
            plugins: vec![],
            error: None,
        }];
        let c =
            std::env::temp_dir().join(format!("matsuko-scan-cache-{}.json", std::process::id()));
        look_inside(Path::new("/bin/false"), &mut l, Some(&c));
        assert!(l[0].error.is_some());
        // 覚えておいた結果を使う（2 回目は起動しない：存在しない実行ファイルでも同じ結果）
        l[0].error = None;
        look_inside(Path::new("/no/such/exe"), &mut l, Some(&c));
        assert!(l[0].error.as_deref().unwrap().contains("止まって"));
        let _ = std::fs::remove_file(&c);
    }

    #[test]
    fn tone_is_short_and_quiet() {
        assert_eq!(tone_at(-0.1), 0.0);
        assert_eq!(tone_at(0.0), 0.0);
        assert_eq!(tone_at(0.7), 0.0);
        let peak = (0..28_800)
            .map(|i| tone_at(i as f32 / 48_000.0).abs())
            .fold(0.0f32, f32::max);
        assert!(peak > 0.2 && peak <= 0.25);
    }

    #[test]
    fn vendor_from_moduleinfo() {
        let t =
            r#"{ "Name": "A", "Factory Info": { "Vendor": "Valhalla DSP, LLC", "URL": "x", }, }"#;
        assert_eq!(vendor_of(t), "Valhalla DSP, LLC");
        assert_eq!(vendor_of("{}"), "");
    }

    #[test]
    fn scan_finds_bundles() {
        let d = std::env::temp_dir().join(format!("matsuko-plug-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        let b = d.join("sub").join("Comp.vst3");
        std::fs::create_dir_all(b.join("Contents").join("Resources")).unwrap();
        std::fs::write(
            b.join("Contents").join("Resources").join("moduleinfo.json"),
            r#"{"Factory Info":{"Vendor":"Me"}}"#,
        )
        .unwrap();
        std::fs::write(d.join("Verb.clap"), b"").unwrap();
        std::fs::write(d.join("readme.txt"), b"").unwrap();
        let mut out = vec![];
        walk(&d, 0, &mut out);
        out.sort_by(|a, b| a.name.cmp(&b.name));
        assert_eq!(out.len(), 2);
        assert_eq!(
            (out[0].name.as_str(), out[0].format, out[0].vendor.as_str()),
            ("Comp", "VST3", "Me")
        );
        assert_eq!((out[1].name.as_str(), out[1].format), ("Verb", "CLAP"));
        let _ = std::fs::remove_dir_all(&d);
    }
}
