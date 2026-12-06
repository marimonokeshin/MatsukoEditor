//! AI 機能（段階 1b〜）：環境設定からインストールする部品（ONNX Runtime・モデル）と、その実行。
//!
//! - 部品はアプリに同梱しない。使う人が「環境設定 › AI 機能」からインストールする。置き場所はアプリのデータフォルダーの ai/<部品>/
//! - ダウンロードしたファイルは SHA-256 を確かめてから置く。ONNX Runtime は PyPI の公式の wheel（zip）から、ライブラリだけを取り出す
//!   （Windows は DirectML 版：NVIDIA・AMD・Intel の GPU を DirectX 12 で使える。Mac は Intel・Apple シリコン両用の 1.22.1）
//! - ONNX Runtime は起動時には読まない（ort の load-dynamic）。初めて使うときに、インストールしたライブラリを読む
//! - 進み具合は "ai-job" で画面に知らせる

use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};

use serde::Serialize;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Emitter, Manager};

/// ダウンロードするファイル：URL・SHA-256・大きさ。wheel なら、その中から取り出すファイル（中のパス → 置く名前）
struct Source {
    url: &'static str,
    sha256: &'static str,
    size: u64,
    members: &'static [(&'static str, &'static str)],
}

struct Component {
    id: &'static str,
    name: &'static str,
    desc: &'static str,
    /// 先にインストールしておく必要があるもの
    needs: &'static [&'static str],
    src: Option<Source>,
}

/// この OS 用の ONNX Runtime
#[cfg(target_os = "windows")]
const ORT_SRC: Option<Source> = Some(Source {
    url: "https://files.pythonhosted.org/packages/88/ea/33814eb0ec96775eda4c1d30b0d86e91d7d2cd0d84c66d3915aef0e06fa3/onnxruntime_directml-1.24.4-cp312-cp312-win_amd64.whl",
    sha256: "f2ecb68b7b7b259d2ef3112ae760149f9b5a1e7c0fbb73d539da6250a648a614",
    size: 25_111_930,
    members: &[
        ("onnxruntime/capi/onnxruntime.dll", "onnxruntime.dll"),
        ("onnxruntime/capi/DirectML.dll", "DirectML.dll"),
        ("onnxruntime/capi/onnxruntime_providers_shared.dll", "onnxruntime_providers_shared.dll"),
    ],
});
#[cfg(target_os = "macos")]
const ORT_SRC: Option<Source> = Some(Source {
    url: "https://files.pythonhosted.org/packages/48/70/ca2a4d38a5deccd98caa145581becb20c53684f451e89eb3a39915620066/onnxruntime-1.22.1-cp312-cp312-macosx_13_0_universal2.whl",
    sha256: "a938d11c0dc811badf78e435daa3899d9af38abee950d87f3ab7430eb5b3cf5a",
    size: 34_342_883,
    members: &[("onnxruntime/capi/libonnxruntime.1.22.1.dylib", "libonnxruntime.dylib")],
});
#[cfg(all(target_os = "linux", target_arch = "x86_64"))]
const ORT_SRC: Option<Source> = Some(Source {
    url: "https://files.pythonhosted.org/packages/6d/ab/5b68110e0460d73fad814d5bd11c7b1ddcce5c37b10177eb264d6a36e331/onnxruntime-1.24.4-cp312-cp312-manylinux_2_27_x86_64.manylinux_2_28_x86_64.whl",
    sha256: "0d640eb9f3782689b55cfa715094474cd5662f2f137be6a6f847a594b6e9705c",
    size: 17_244_912,
    members: &[
        ("onnxruntime/capi/libonnxruntime.so.1.24.4", "libonnxruntime.so"),
        ("onnxruntime/capi/libonnxruntime_providers_shared.so", "libonnxruntime_providers_shared.so"),
    ],
});
#[cfg(not(any(
    target_os = "windows",
    target_os = "macos",
    all(target_os = "linux", target_arch = "x86_64")
)))]
const ORT_SRC: Option<Source> = None;

/// ONNX Runtime のライブラリの名前（ai/ort/ の中）
#[cfg(target_os = "windows")]
const ORT_LIB: &str = "onnxruntime.dll";
#[cfg(target_os = "macos")]
const ORT_LIB: &str = "libonnxruntime.dylib";
#[cfg(not(any(target_os = "windows", target_os = "macos")))]
const ORT_LIB: &str = "libonnxruntime.so";

/// 文字起こしの対応（GPU は macOS は Metal、Windows・Linux は Vulkan）
#[cfg(target_os = "macos")]
macro_rules! w_on {
    () => {
        "対応：CPU・GPU（Metal）"
    };
}
#[cfg(not(target_os = "macos"))]
macro_rules! w_on {
    () => {
        "対応：CPU・GPU（Vulkan）"
    };
}

fn catalog() -> Vec<Component> {
    vec![
        Component {
            id: "ort",
            name: "ONNX Runtime",
            desc: "対応：CPU",
            needs: &[],
            src: ORT_SRC,
        },
        Component {
            id: "dfn",
            name: "DeepFilterNet3",
            desc: "対応：CPU　負荷：普通",
            needs: &["ort"],
            src: Some(Source {
                url: "https://raw.githubusercontent.com/Rikorose/DeepFilterNet/main/models/DeepFilterNet3_onnx.tar.gz",
                sha256: "c94d91f70911001c946e0fabb4aa9adc37045f45a03b56008cb0c8244cb63616",
                size: 7_983_136,
                members: &[
                    ("tmp/export/enc.onnx", "enc.onnx"),
                    ("tmp/export/erb_dec.onnx", "erb_dec.onnx"),
                    ("tmp/export/df_dec.onnx", "df_dec.onnx"),
                ],
            }),
        },
        Component {
            id: "vit",
            name: "ViT（OpenCV）",
            desc: "対応：CPU　負荷：軽い",
            needs: &["ort"],
            src: Some(Source {
                url: "https://media.githubusercontent.com/media/opencv/opencv_zoo/main/models/object_tracking_vittrack/object_tracking_vittrack_2023sep.onnx",
                sha256: "2990f0b7cd44d92afa48cd97db6de7be113fc1d9594fddb74e2725c10478e91d",
                size: 714_726,
                members: &[],
            }),
        },
        Component {
            id: "hseg",
            name: "PP-HumanSeg（OpenCV）",
            desc: "対応：CPU　負荷：軽い",
            needs: &["ort"],
            src: Some(Source {
                url: "https://media.githubusercontent.com/media/opencv/opencv_zoo/main/models/human_segmentation_pphumanseg/human_segmentation_pphumanseg_2023mar.onnx",
                sha256: "552d8a984054e59b5d773d24b9b12022b22046ceb2bbc4c9aaeaceb36a9ddf24",
                size: 6_163_938,
                members: &[],
            }),
        },
        Component {
            id: "yunet",
            name: "YuNet（OpenCV）",
            desc: "対応：CPU　負荷：軽い",
            needs: &["ort"],
            src: Some(Source {
                url: "https://media.githubusercontent.com/media/opencv/opencv_zoo/main/models/face_detection_yunet/face_detection_yunet_2023mar.onnx",
                sha256: "8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4",
                size: 232_589,
                members: &[],
            }),
        },
        Component {
            id: "yolox_nano",
            name: "YOLOX-Nano",
            desc: "対応：CPU　負荷：軽い",
            needs: &["ort"],
            src: Some(Source {
                url: "https://github.com/Megvii-BaseDetection/YOLOX/releases/download/0.1.1rc0/yolox_nano.onnx",
                sha256: "c789161ed43c8269fcd4e67c67eeeb4e80c622da2eb296a20bc6007bd18a0b7d",
                size: 3_659_407,
                members: &[],
            }),
        },
        Component {
            id: "yolox_tiny",
            name: "YOLOX-Tiny",
            desc: "対応：CPU　負荷：ふつう",
            needs: &["ort"],
            src: Some(Source {
                url: "https://github.com/Megvii-BaseDetection/YOLOX/releases/download/0.1.1rc0/yolox_tiny.onnx",
                sha256: "427cc366d34e27ff7a03e2899b5e3671425c262ea2291f88bb942bc1cc70b0f7",
                size: 20_219_662,
                members: &[],
            }),
        },
        Component {
            id: "yolox_s",
            name: "YOLOX-S",
            desc: "対応：CPU　負荷：重い",
            needs: &["ort"],
            src: Some(Source {
                url: "https://github.com/Megvii-BaseDetection/YOLOX/releases/download/0.1.1rc0/yolox_s.onnx",
                sha256: "c5c2d13e59ae883e6af3b45daea64af4833a4951c92d116ec270d9ddbe998063",
                size: 35_858_002,
                members: &[],
            }),
        },
        Component {
            id: "w_tiny",
            name: "Whisper tiny",
            desc: concat!(w_on!(), "　負荷：軽い"),
            needs: &[],
            src: Some(Source {
                url: "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-tiny-q5_1.bin",
                sha256: "818710568da3ca15689e31a743197b520007872ff9576237bda97bd1b469c3d7",
                size: 32_152_673,
                members: &[],
            }),
        },
        Component {
            id: "w_base",
            name: "Whisper base",
            desc: concat!(w_on!(), "　負荷：軽い"),
            needs: &[],
            src: Some(Source {
                url: "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base-q5_1.bin",
                sha256: "422f1ae452ade6f30a004d7e5c6a43195e4433bc370bf23fac9cc591f01a8898",
                size: 59_707_625,
                members: &[],
            }),
        },
        Component {
            id: "w_small",
            name: "Whisper small",
            desc: concat!(w_on!(), "　負荷：ふつう"),
            needs: &[],
            src: Some(Source {
                url: "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small-q5_1.bin",
                sha256: "ae85e4a935d7a567bd102fe55afc16bb595bdb618e11b2fc7591bc08120411bb",
                size: 190_085_487,
                members: &[],
            }),
        },
        Component {
            id: "w_medium",
            name: "Whisper medium",
            desc: concat!(w_on!(), "　負荷：重い"),
            needs: &[],
            src: Some(Source {
                url: "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-medium-q5_0.bin",
                sha256: "19fea4b380c3a618ec4723c3eef2eb785ffba0d0538cf43f8f235e7b3b34220f",
                size: 539_212_467,
                members: &[],
            }),
        },
        Component {
            id: "w_turbo",
            name: "Whisper large-v3-turbo",
            desc: concat!(w_on!(), "　負荷：重い"),
            needs: &[],
            src: Some(Source {
                url: "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo-q5_0.bin",
                sha256: "394221709cd5ad1f40c46e6031ca61bce88931e6e088c188294c6d5a55ffa7e2",
                size: 574_041_195,
                members: &[],
            }),
        },
    ]
}
/// モデルのファイルの名前（ai/<id>/ の中）
fn model_file(id: &str) -> &'static str {
    match id {
        "vit" => "vittrack.onnx",
        "hseg" => "pphumanseg.onnx",
        "yunet" => "yunet.onnx",
        "yolox_nano" => "yolox_nano.onnx",
        "yolox_tiny" => "yolox_tiny.onnx",
        "yolox_s" => "yolox_s.onnx",
        "w_tiny" | "w_base" | "w_small" | "w_medium" | "w_turbo" => "ggml.bin",
        _ => "model.onnx",
    }
}

/// モデルの名前と、ファイルの SHA-256（解析の記録・解析結果の覚えておく鍵に使う）
pub fn model_info(id: &str) -> (String, String) {
    catalog()
        .into_iter()
        .find(|c| c.id == id)
        .map(|c| {
            (
                c.name.to_string(),
                c.src.map(|s| s.sha256.to_string()).unwrap_or_default(),
            )
        })
        .unwrap_or_else(|| (id.to_string(), String::new()))
}

/// インストールしたモデルのファイル
pub fn model_path(app: &AppHandle, id: &str) -> PathBuf {
    ai_root(app).join(id).join(model_file(id))
}

pub fn ai_root(app: &AppHandle) -> PathBuf {
    app.path()
        .app_local_data_dir()
        .unwrap_or_else(|_| std::env::temp_dir())
        .join("ai")
}
fn installed(dir: &Path, c: &Component) -> bool {
    match &c.src {
        Some(s) if !s.members.is_empty() => s.members.iter().all(|m| dir.join(m.1).is_file()),
        Some(_) => dir.join(model_file(c.id)).is_file(),
        None => false,
    }
}

#[derive(Serialize)]
pub struct Item {
    id: &'static str,
    name: &'static str,
    desc: &'static str,
    size: u64,
    installed: bool,
    available: bool,
    needs: Vec<&'static str>,
}

/// 部品の一覧
#[tauri::command]
pub fn ai_list(app: AppHandle) -> Vec<Item> {
    let root = ai_root(&app);
    catalog()
        .into_iter()
        .map(|c| Item {
            id: c.id,
            name: c.name,
            desc: c.desc,
            size: c.src.as_ref().map_or(0, |s| s.size),
            installed: installed(&root.join(c.id), &c),
            available: c.src.is_some(),
            needs: c.needs.to_vec(),
        })
        .collect()
}

static JOBS: OnceLock<Mutex<std::collections::HashMap<String, Arc<AtomicBool>>>> = OnceLock::new();
fn jobs() -> &'static Mutex<std::collections::HashMap<String, Arc<AtomicBool>>> {
    JOBS.get_or_init(Default::default)
}
fn emit(app: &AppHandle, id: &str, st: &str, p: f64, data: Value) {
    let _ = app.emit(
        "ai-job",
        json!({"id": id, "state": st, "p": p, "data": data}),
    );
}

/// インストールする（すぐに戻り、進み具合と結果は "ai-job" で届く）
#[tauri::command]
pub fn ai_install(app: AppHandle, id: String) -> Result<(), String> {
    let c = catalog()
        .into_iter()
        .find(|c| c.id == id)
        .ok_or("その部品はありません")?;
    if c.src.is_none() {
        return Err("この PC では使えません".into());
    }
    let cancel = Arc::new(AtomicBool::new(false));
    {
        let mut j = jobs().lock().unwrap();
        if j.contains_key(&id) {
            return Err("インストール中です".into());
        }
        j.insert(id.clone(), cancel.clone());
    }
    tauri::async_runtime::spawn(async move {
        let r = install(&app, &c, &cancel).await;
        jobs().lock().unwrap().remove(c.id);
        match r {
            Ok(()) => emit(&app, c.id, "done", 1.0, Value::Null),
            Err(e) => emit(&app, c.id, "error", 0.0, json!({"message": e})),
        }
    });
    Ok(())
}

#[tauri::command]
pub fn ai_cancel(id: String) {
    if let Some(c) = jobs().lock().unwrap().get(&id) {
        c.store(true, Ordering::Relaxed);
    }
}

/// 削除する（フォルダーごと消す。ONNX Runtime を読んだあとは、次に起動したときに消す）
#[tauri::command]
pub fn ai_remove(app: AppHandle, id: String) -> Result<(), String> {
    if !catalog().iter().any(|c| c.id == id) {
        return Err("その部品はありません".into());
    }
    if id == "ort" && ENV.get().is_some() {
        return Err(
            "使っている最中なので削除できません。アプリを起動し直してから削除してください".into(),
        );
    }
    let dir = ai_root(&app).join(&id);
    if dir.exists() {
        std::fs::remove_dir_all(&dir).map_err(|e| format!("消せませんでした：{e}"))?;
    }
    Ok(())
}

async fn install(app: &AppHandle, c: &Component, cancel: &AtomicBool) -> Result<(), String> {
    let s = c.src.as_ref().unwrap();
    let dir = ai_root(app).join(c.id);
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let tmp = dir.join("download.part");
    // TLS（アップデーターと同じ ring）
    if rustls::crypto::CryptoProvider::get_default().is_none() {
        let _ = rustls::crypto::ring::default_provider().install_default();
    }
    let client = reqwest::Client::builder()
        .user_agent("MatsukoEditor")
        .build()
        .map_err(|e| e.to_string())?;
    let mut res = client
        .get(s.url)
        .send()
        .await
        .and_then(|r| r.error_for_status())
        .map_err(|e| format!("ダウンロードできませんでした：{e}"))?;
    let total = res.content_length().unwrap_or(s.size).max(1);
    let mut f = std::fs::File::create(&tmp).map_err(|e| e.to_string())?;
    let mut hash = Sha256::new();
    let (mut got, mut last) = (0u64, std::time::Instant::now());
    while let Some(chunk) = res
        .chunk()
        .await
        .map_err(|e| format!("ダウンロードが途切れました：{e}"))?
    {
        if cancel.load(Ordering::Relaxed) {
            drop(f);
            let _ = std::fs::remove_file(&tmp);
            return Err("中止しました".into());
        }
        f.write_all(&chunk).map_err(|e| e.to_string())?;
        hash.update(&chunk);
        got += chunk.len() as u64;
        if last.elapsed().as_millis() > 150 {
            last = std::time::Instant::now();
            emit(
                app,
                c.id,
                "progress",
                0.95 * got as f64 / total as f64,
                json!({"got": got, "total": total}),
            );
        }
    }
    drop(f);
    let hex = hash
        .finalize()
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect::<String>();
    if hex != s.sha256 {
        let _ = std::fs::remove_file(&tmp);
        return Err("ダウンロードしたファイルが正しくありません（もう一度お試しください）".into());
    }
    if s.members.is_empty() {
        std::fs::rename(&tmp, dir.join(model_file(c.id))).map_err(|e| e.to_string())?;
    } else {
        // wheel（zip）・tar.gz から、要るファイルだけを取り出す
        let r = (|| -> Result<(), String> {
            if s.url.ends_with(".tar.gz") {
                let gz = flate2::read::GzDecoder::new(
                    std::fs::File::open(&tmp).map_err(|e| e.to_string())?,
                );
                let mut ar = tar::Archive::new(gz);
                let mut found = 0;
                for e in ar.entries().map_err(|e| e.to_string())? {
                    let mut e = e.map_err(|e| e.to_string())?;
                    let name = e
                        .path()
                        .map_err(|e| e.to_string())?
                        .to_string_lossy()
                        .to_string();
                    if let Some((_, to)) = s.members.iter().find(|m| m.0 == name) {
                        let mut buf = vec![];
                        e.read_to_end(&mut buf).map_err(|e| e.to_string())?;
                        std::fs::write(dir.join(to), buf).map_err(|e| e.to_string())?;
                        found += 1;
                    }
                }
                if found != s.members.len() {
                    return Err("必要なファイルがそろっていません".into());
                }
                return Ok(());
            }
            let mut z = zip::ZipArchive::new(std::fs::File::open(&tmp).map_err(|e| e.to_string())?)
                .map_err(|e| e.to_string())?;
            for (from, to) in s.members {
                let mut e = z
                    .by_name(from)
                    .map_err(|_| format!("{from} がありません"))?;
                let mut buf = Vec::with_capacity(e.size() as usize);
                e.read_to_end(&mut buf).map_err(|e| e.to_string())?;
                std::fs::write(dir.join(to), buf).map_err(|e| e.to_string())?;
            }
            Ok(())
        })();
        let _ = std::fs::remove_file(&tmp);
        r?;
    }
    Ok(())
}

/* ---------- 実行 ---------- */

/// ONNX Runtime をインストールしてあるか
pub fn ort_installed(app: &AppHandle) -> bool {
    ai_root(app).join("ort").join(ORT_LIB).is_file()
}

static ENV: OnceLock<ort::environment::Environment> = OnceLock::new();

/// ONNX Runtime を読む（1 回だけ）
fn env(app: &AppHandle) -> Result<&'static ort::environment::Environment, String> {
    if let Some(e) = ENV.get() {
        return Ok(e);
    }
    let lib = ai_root(app).join("ort").join(ORT_LIB);
    if !lib.is_file() {
        return Err("AI の実行環境がインストールされていません（環境設定 › AI 機能）".into());
    }
    let e = ort::init_from(&lib)
        .map_err(|e| format!("AI の実行環境を読めませんでした：{e}"))?
        .with_name("matsuko")
        .build()
        .map_err(|e| format!("AI の実行環境を始められませんでした：{e}"))?;
    let _ = ENV.set(e);
    Ok(ENV.get().unwrap())
}

/// モデルを開く（CPU のスレッド数は、ほかの作業ができるよう 1 つ残す）
pub fn session(app: &AppHandle, id: &str) -> Result<ort::session::Session, String> {
    session_file(app, id, model_file(id))
}
/// 部品の中の、名前を指定したモデルを開く
pub fn session_file(
    app: &AppHandle,
    id: &str,
    file: &str,
) -> Result<ort::session::Session, String> {
    let model = ai_root(app).join(id).join(file);
    if !model.is_file() {
        return Err("モデルがインストールされていません（環境設定 › AI 機能）".into());
    }
    let env = env(app)?;
    let n = std::thread::available_parallelism()
        .map_or(2, |n| n.get())
        .saturating_sub(1)
        .max(1);
    ort::session::Session::builder(env)
        .map_err(|e| e.to_string())?
        .with_intra_threads(n)
        .map_err(|e| e.to_string())?
        .commit_from_file(&model)
        .map_err(|e| format!("モデルを開けませんでした：{e}"))
}

/// ViT トラッカーで追う。frames は BGR（幅 w × 高さ h）。最初のフレームの四角から始めて、各フレームの四角（見失ったらそこまで）
pub fn track_vit(
    sess: &mut ort::session::Session,
    frames: &[Vec<u8>],
    w: usize,
    h: usize,
    init: matsuko_core::vit::Rect,
    mut progress: impl FnMut(usize, &[matsuko_core::vit::Rect]) -> bool,
) -> Result<Vec<matsuko_core::vit::Rect>, String> {
    use matsuko_core::vit::{crop, hann16, update, SEARCH, TEMPLATE};
    use ort::value::Tensor;
    let (tpl, _) = crop(&frames[0], w, h, init, 2.0, TEMPLATE);
    let tshape = [1usize, 3, TEMPLATE, TEMPLATE];
    let sshape = [1usize, 3, SEARCH, SEARCH];
    let hann = hann16();
    let mut out = vec![init];
    let mut last = init;
    for (k, f) in frames.iter().enumerate().skip(1) {
        if !progress(k, &out) {
            break;
        }
        let (srch, cs) = crop(f, w, h, last, 4.0, SEARCH);
        let t = Tensor::from_array((tshape, tpl.clone())).map_err(|e| e.to_string())?;
        let s = Tensor::from_array((sshape, srch)).map_err(|e| e.to_string())?;
        let res = sess
            .run(ort::inputs!["template" => t, "search" => s])
            .map_err(|e| format!("追跡の計算に失敗しました：{e}"))?;
        let get = |n: &str| -> Result<Vec<f32>, String> {
            Ok(res[n]
                .try_extract_tensor::<f32>()
                .map_err(|e| e.to_string())?
                .1
                .to_vec())
        };
        let (conf, size, off) = (get("output1")?, get("output2")?, get("output3")?);
        match update(last, cs, &conf, &size, &off, &hann, w, h).0 {
            Some(r) => {
                out.push(r);
                last = r;
            }
            None => break,
        }
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 本物の ONNX Runtime と YOLOX で、OpenCV の見本の写真（messi5.jpg）から人とボールを見つける。
    /// MATSUKO_ORT_LIB と MATSUKO_YOLOX（yolox_nano.onnx）と MATSUKO_TEST_BGR（写真を BGR にした生データ、幅 548・高さ 342）があるときだけ
    #[test]
    fn yolox_finds_person_and_ball() {
        let (Some(lib), Some(model), Some(img)) = (
            std::env::var_os("MATSUKO_ORT_LIB"),
            std::env::var_os("MATSUKO_YOLOX"),
            std::env::var_os("MATSUKO_TEST_BGR"),
        ) else {
            return;
        };
        let env = ort::init_from(&lib)
            .unwrap()
            .with_name("test")
            .build()
            .unwrap();
        let mut sess = ort::session::Session::builder(&env)
            .unwrap()
            .commit_from_file(&model)
            .unwrap();
        let bgr = std::fs::read(img).unwrap();
        let ds = detect(&mut sess, "yolox_nano", &bgr, 548, 342, 0.35).unwrap();
        let ball = ds.iter().find(|d| d.cls == 32).expect("ボール");
        assert!(
            // 中心（Python の onnxruntime で同じ計算をした値）
            (ball.x + ball.w / 2.0 - 362.0).abs() < 3.0
                && (ball.y + ball.h / 2.0 - 313.0).abs() < 3.0,
            "{ball:?}"
        );
        assert!(ds.iter().any(|d| d.cls == 0), "人");
    }

    /// 本物の ONNX Runtime と YuNet で、見本の写真（messi5.jpg）の顔を見つける。
    /// MATSUKO_ORT_LIB と MATSUKO_YUNET（モデル）と MATSUKO_TEST_BGR があるときだけ
    #[test]
    fn yunet_finds_the_face() {
        use matsuko_core::face::{decode, prep, SIZE};
        let (Some(lib), Some(model), Some(img)) = (
            std::env::var_os("MATSUKO_ORT_LIB"),
            std::env::var_os("MATSUKO_YUNET"),
            std::env::var_os("MATSUKO_TEST_BGR"),
        ) else {
            return;
        };
        let env = ort::init_from(&lib)
            .unwrap()
            .with_name("test")
            .build()
            .unwrap();
        let mut sess = ort::session::Session::builder(&env)
            .unwrap()
            .commit_from_file(&model)
            .unwrap();
        let bgr = std::fs::read(img).unwrap();
        let t = ort::value::Tensor::from_array(([1usize, 3, SIZE, SIZE], prep(&bgr, 548, 342)))
            .unwrap();
        let r = sess.run(ort::inputs!["input" => t]).unwrap();
        let g = |n: &str| r[n].try_extract_tensor::<f32>().unwrap().1.to_vec();
        #[allow(clippy::type_complexity)]
        let o: Vec<(Vec<f32>, Vec<f32>, Vec<f32>, Vec<f32>)> = [8, 16, 32]
            .iter()
            .map(|s| {
                (
                    g(&format!("cls_{s}")),
                    g(&format!("obj_{s}")),
                    g(&format!("bbox_{s}")),
                    g(&format!("kps_{s}")),
                )
            })
            .collect();
        let f = decode(
            &[
                (&o[0].0, &o[0].1, &o[0].2, &o[0].3),
                (&o[1].0, &o[1].1, &o[1].2, &o[1].3),
                (&o[2].0, &o[2].1, &o[2].2, &o[2].3),
            ],
            548,
            342,
            0.6,
        );
        assert_eq!(f.len(), 1, "{f:?}");
        // Python の onnxruntime で同じ計算をした値：左上 (227, 93)、大きさ 30×38
        assert!(
            (f[0].x * 548.0 - 227.0).abs() < 3.0 && (f[0].y * 342.0 - 93.0).abs() < 3.0,
            "{f:?}"
        );
        assert!((f[0].w * 548.0 - 30.0).abs() < 3.0, "{f:?}");
        // 目は顔の上半分、口は下半分
        let k = f[0].kps;
        assert!(k[1] < k[7] && k[3] < k[9], "{k:?}");
        assert!(k[0] > f[0].x && k[2] < f[0].x + f[0].w, "{k:?}");
    }

    /// 本物の ONNX Runtime と PP-HumanSeg で、見本の写真（messi5.jpg）の人物を切り抜く。
    /// MATSUKO_ORT_LIB と MATSUKO_HSEG（モデル）と MATSUKO_TEST_BGR があるときだけ
    #[test]
    fn hseg_finds_the_player() {
        use matsuko_core::seg::{prep, to_mask, SIZE};
        let (Some(lib), Some(model), Some(img)) = (
            std::env::var_os("MATSUKO_ORT_LIB"),
            std::env::var_os("MATSUKO_HSEG"),
            std::env::var_os("MATSUKO_TEST_BGR"),
        ) else {
            return;
        };
        let env = ort::init_from(&lib)
            .unwrap()
            .with_name("test")
            .build()
            .unwrap();
        let mut sess = ort::session::Session::builder(&env)
            .unwrap()
            .commit_from_file(&model)
            .unwrap();
        let bgr = std::fs::read(img).unwrap();
        let (w, h) = (548usize, 342usize);
        // 192×192 に（近いところの画素で）縮めて RGB に
        let mut rgb = vec![0u8; SIZE * SIZE * 3];
        for y in 0..SIZE {
            for x in 0..SIZE {
                let (sx, sy) = (x * w / SIZE, y * h / SIZE);
                for c in 0..3 {
                    rgb[(y * SIZE + x) * 3 + c] = bgr[(sy * w + sx) * 3 + 2 - c];
                }
            }
        }
        let t = ort::value::Tensor::from_array(([1usize, 3, SIZE, SIZE], prep(&rgb))).unwrap();
        let r = sess.run(ort::inputs!["x" => t]).unwrap();
        let (_, o) = r[0].try_extract_tensor::<f32>().unwrap();
        let m = to_mask(o, None, 1.0);
        let at = |x: usize, y: usize| m[(y * SIZE / h) * SIZE + x * SIZE / w];
        assert!(at(240, 170) > 200, "胴体：{}", at(240, 170));
        assert!(at(20, 20) < 50, "左上：{}", at(20, 20));
        assert!(at(500, 60) < 50, "右上：{}", at(500, 60));
    }

    /// 本物の ONNX Runtime と ViT のモデルで、模様のある四角を追う。
    /// MATSUKO_ORT_LIB（ライブラリ）と MATSUKO_VIT_MODEL（モデル）があるときだけ動かす
    #[test]
    fn vit_follows_a_moving_box() {
        let (Some(lib), Some(model)) = (
            std::env::var_os("MATSUKO_ORT_LIB"),
            std::env::var_os("MATSUKO_VIT_MODEL"),
        ) else {
            return;
        };
        let env = ort::init_from(&lib)
            .unwrap()
            .with_name("test")
            .build()
            .unwrap();
        let mut sess = ort::session::Session::builder(&env)
            .unwrap()
            .commit_from_file(&model)
            .unwrap();
        let (w, h) = (480usize, 270usize);
        let n = 30;
        let frames: Vec<Vec<u8>> = (0..n)
            .map(|k| {
                let (ox, oy) = (100.0 + 6.0 * k as f64, 80.0 + 2.0 * k as f64);
                let mut f = vec![0u8; w * h * 3];
                for y in 0..h {
                    for x in 0..w {
                        let (dx, dy) = (x as f64 - ox, y as f64 - oy);
                        let p = (y * w + x) * 3;
                        if (0.0..40.0).contains(&dx) && (0.0..40.0).contains(&dy) {
                            let c = if ((dx as i64 / 8) + (dy as i64 / 8)) % 2 == 0 {
                                [30, 40, 220]
                            } else {
                                [240, 240, 240]
                            };
                            f[p..p + 3].copy_from_slice(&c);
                        } else {
                            let v = (60.0
                                + 30.0 * ((x as f64) * 0.05).sin()
                                + 20.0 * ((y as f64) * 0.07).cos())
                                as u8;
                            f[p..p + 3].copy_from_slice(&[v, v / 2 + 40, 90]);
                        }
                    }
                }
                f
            })
            .collect();
        let r0 = matsuko_core::vit::Rect {
            x: 100,
            y: 80,
            w: 40,
            h: 40,
        };
        let rs = track_vit(&mut sess, &frames, w, h, r0, |_, _| true).unwrap();
        assert_eq!(rs.len(), n, "見失わない");
        let last = rs[n - 1];
        let (cx, cy) = (
            last.x as f64 + last.w as f64 / 2.0,
            last.y as f64 + last.h as f64 / 2.0,
        );
        let want = (120.0 + 6.0 * (n - 1) as f64, 100.0 + 2.0 * (n - 1) as f64);
        assert!(
            (cx - want.0).abs() < 6.0 && (cy - want.1).abs() < 6.0,
            "{last:?} / {want:?}"
        );
    }
}

/* ---------- 物を見つける（YOLOX） ---------- */

/// モデルの入力の大きさ（Nano・Tiny は 416、S は 640）
fn det_size(id: &str) -> usize {
    if id == "yolox_s" {
        640
    } else {
        416
    }
}

/// 1 枚の絵（BGR）から見つける（確からしさ conf 以上）
pub fn detect(
    sess: &mut ort::session::Session,
    id: &str,
    bgr: &[u8],
    w: usize,
    h: usize,
    conf: f32,
) -> Result<Vec<matsuko_core::yolox::Det>, String> {
    use ort::value::Tensor;
    let size = det_size(id);
    let (x, r) = matsuko_core::yolox::letterbox(bgr, w, h, size);
    let t = Tensor::from_array(([1usize, 3, size, size], x)).map_err(|e| e.to_string())?;
    let res = sess
        .run(ort::inputs!["images" => t])
        .map_err(|e| format!("見つける計算に失敗しました：{e}"))?;
    let (_, out) = res["output"]
        .try_extract_tensor::<f32>()
        .map_err(|e| e.to_string())?;
    Ok(matsuko_core::yolox::decode(out, size, r, conf))
}

/// 見つけて追う：毎フレーム見つけ、追っているものに合うものを選ぶ。0.5 秒（15 フレーム）続けて見つからなければ止める
pub fn track_det(
    sess: &mut ort::session::Session,
    id: &str,
    frames: &[Vec<u8>],
    w: usize,
    h: usize,
    init: matsuko_core::yolox::Det,
    mut progress: impl FnMut(usize, &[Option<matsuko_core::yolox::Det>]) -> bool,
) -> Result<Vec<Option<matsuko_core::yolox::Det>>, String> {
    let mut out = vec![Some(init)];
    let (mut prev, mut vel, mut miss) = (init, (0f32, 0f32), 0usize);
    for (k, f) in frames.iter().enumerate().skip(1) {
        if !progress(k, &out) {
            break;
        }
        let ds = detect(sess, id, f, w, h, 0.25)?;
        let v = (vel.0 * (miss + 1) as f32, vel.1 * (miss + 1) as f32);
        match matsuko_core::yolox::pick(&ds, &prev, v) {
            Some(d) => {
                let n = (miss + 1) as f32;
                // 動き：前の動きと、今回の動きをならす
                vel = (
                    0.5 * vel.0 + 0.5 * (d.x - prev.x) / n,
                    0.5 * vel.1 + 0.5 * (d.y - prev.y) / n,
                );
                prev = matsuko_core::yolox::Det { cls: init.cls, ..d };
                miss = 0;
                out.push(Some(prev));
            }
            None => {
                miss += 1;
                if miss > 15 {
                    // 見つからなかった分は結果から外す
                    while out.last().is_some_and(|o| o.is_none()) {
                        out.pop();
                    }
                    break;
                }
                out.push(None);
            }
        }
    }
    Ok(out)
}

#[derive(Serialize)]
pub struct Found {
    x: f32,
    y: f32,
    w: f32,
    h: f32,
    score: f32,
    cls: usize,
    name: &'static str,
}

/// 素材の秒 at の 1 フレームから見つける（四角は絵の幅・高さに対する割合）
#[tauri::command]
pub async fn ai_detect(
    app: AppHandle,
    path: String,
    at: f64,
    model: String,
    ar: f64,
) -> Result<Vec<Found>, String> {
    let p = PathBuf::from(&path);
    if !p.is_file() {
        return Err("素材のファイルが見つかりません".into());
    }
    crate::state::state(&app).check(&p)?;
    tauri::async_runtime::spawn_blocking(move || {
        let (w, h) = (
            960usize,
            (((960.0 / ar.max(0.1)) / 2.0).round() as usize * 2).clamp(16, 4000),
        );
        let mut c = std::process::Command::new(crate::tools::tool_path("ffmpeg"));
        c.args([
            "-hide_banner",
            "-nostdin",
            "-v",
            "error",
            "-ss",
            &format!("{at:.3}"),
            "-i",
        ])
        .arg(&p)
        .args([
            "-frames:v",
            "1",
            "-an",
            "-vf",
            &format!("scale={w}:{h}:flags=area,format=bgr24"),
            "-f",
            "rawvideo",
            "-",
        ])
        .stdin(std::process::Stdio::null())
        .stderr(std::process::Stdio::null());
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            c.creation_flags(0x0800_0000);
        }
        let o = c
            .output()
            .map_err(|e| format!("FFmpeg を起動できませんでした：{e}"))?;
        if o.stdout.len() < w * h * 3 {
            return Err("その時刻の絵を読めませんでした".into());
        }
        let mut sess = session(&app, &model)?;
        let ds = detect(&mut sess, &model, &o.stdout[..w * h * 3], w, h, 0.35)?;
        Ok(ds
            .into_iter()
            .take(40)
            .map(|d| Found {
                x: d.x / w as f32,
                y: d.y / h as f32,
                w: d.w / w as f32,
                h: d.h / h as f32,
                score: d.score,
                cls: d.cls,
                name: matsuko_core::yolox::NAMES
                    .get(d.cls)
                    .copied()
                    .unwrap_or("物"),
            })
            .collect())
    })
    .await
    .map_err(|e| e.to_string())?
}
