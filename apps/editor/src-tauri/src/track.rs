//! トラッキング（M6・デスクトップ版のみ）：素材のその部分を FFmpeg で幅 480 のグレーの絵にして読み、
//! matsuko-core の track で四角を追う。進み具合と結果は "track-job" で知らせる。

use std::collections::HashMap;
use std::io::Read;
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};

use serde::Deserialize;
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter};

use crate::state::state;
use crate::tools;

/// 解析する絵の幅
const AW: usize = 480;
/// 物を見つけて追うときの絵の幅（小さいものも見つけられるよう、少し大きく）
const AW_DET: usize = 640;
/// 一度に追う長さの上限（秒）
const MAX_SECONDS: f64 = 180.0;

static RUNNING: OnceLock<Mutex<HashMap<String, Arc<AtomicBool>>>> = OnceLock::new();
fn running() -> &'static Mutex<HashMap<String, Arc<AtomicBool>>> {
    RUNNING.get_or_init(|| Mutex::new(HashMap::new()))
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrackReq {
    id: String,
    path: String,
    /// 追い始める素材の秒と、そのときの四角（絵の幅・高さに対する割合：左, 上, 幅, 高さ）
    at: f64,
    r#box: [f64; 4],
    /// 追う範囲の端（素材の秒）。前方なら終わり、後方なら始め
    until: f64,
    back: bool,
    fps: f64,
    /// 絵の幅 ÷ 高さ
    ar: f64,
    /// 大きさ・向きも追う（図形で追従）
    #[serde(default)]
    pose: bool,
    /// 追い方："vit"（AI：OpenCV の ViT トラッカー）、"det:<モデル>"（AI：物を見つけて追う）。なければ標準の方式
    #[serde(default)]
    method: Option<String>,
    /// 物を見つけて追うときの、追う種類（COCO の番号）
    #[serde(default)]
    cls: Option<usize>,
}

fn emit(app: &AppHandle, id: &str, st: &str, p: f64, data: Value) {
    let _ = app.emit(
        "track-job",
        json!({"id": id, "state": st, "p": p, "data": data}),
    );
}

/// 追い始める。すぐに戻り、結果は "track-job" で届く（data.pts：[素材の秒, 中心の横の割合, 縦の割合] の列、data.lost：見失った素材の秒）
#[tauri::command]
pub fn track_start(app: AppHandle, req: TrackReq) -> Result<(), String> {
    let path = std::path::PathBuf::from(&req.path);
    if !path.is_file() {
        return Err("素材のファイルが見つかりません".into());
    }
    // 読み込んだ素材（プロジェクトの素材・選んだファイル）だけ読む
    state(&app).check(&path)?;
    let fps = req.fps.clamp(1.0, 120.0);
    let (a, b) = if req.back {
        (req.until.max(0.0), req.at)
    } else {
        (req.at, req.until)
    };
    let dur = (b - a).clamp(0.0, MAX_SECONDS);
    if dur < 1.0 / fps {
        return Err("追う長さがありません".into());
    }
    let aw = if req.method.as_deref().is_some_and(|m| m.starts_with("det:")) {
        AW_DET
    } else {
        AW
    };
    let ah = (((aw as f64 / req.ar.max(0.1)) / 2.0).round() as usize * 2).clamp(16, 2000);
    let cancel = Arc::new(AtomicBool::new(false));
    running()
        .lock()
        .unwrap()
        .insert(req.id.clone(), cancel.clone());
    std::thread::spawn(move || {
        let r = run(&app, &req, &path, a, dur, fps, aw, ah, &cancel);
        running().lock().unwrap().remove(&req.id);
        match r {
            Ok(v) => emit(&app, &req.id, "done", 1.0, v),
            Err(e) => emit(&app, &req.id, "error", 0.0, json!({"message": e})),
        }
    });
    Ok(())
}

#[allow(clippy::too_many_arguments)]
fn run(
    app: &AppHandle,
    req: &TrackReq,
    path: &std::path::Path,
    a: f64,
    dur: f64,
    fps: f64,
    aw: usize,
    ah: usize,
    cancel: &AtomicBool,
) -> Result<Value, String> {
    let total = (dur * fps).ceil().max(1.0) as usize;
    let vit = req.method.as_deref() == Some("vit");
    // 物を見つけて追う："det:<モデル>"（cls：追う種類）
    let det = req
        .method
        .as_deref()
        .and_then(|m| m.strip_prefix("det:"))
        .map(String::from);
    let color = vit || det.is_some();
    // AI のトラッカーは、先にモデルを開いておく（入っていなければここで止める）
    let mut sess = match (vit, &det) {
        (true, _) => Some(crate::ai::session(app, "vit")?),
        (_, Some(id)) => Some(crate::ai::session(app, id)?),
        _ => None,
    };
    let mut c = Command::new(tools::tool_path("ffmpeg"));
    c.args([
        "-hide_banner",
        "-nostdin",
        "-v",
        "error",
        "-ss",
        &format!("{a:.3}"),
        "-t",
        &format!("{dur:.3}"),
        "-i",
    ])
    .arg(path)
    .args([
        "-an",
        "-vf",
        &format!(
            "fps={fps:.6},scale={aw}:{ah}:flags=area,format={}",
            if color { "bgr24" } else { "gray" }
        ),
        "-f",
        "rawvideo",
        "-",
    ])
    .stdin(Stdio::null())
    .stdout(Stdio::piped())
    .stderr(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        c.creation_flags(0x0800_0000);
    }
    let mut child = c
        .spawn()
        .map_err(|e| format!("FFmpeg を起動できませんでした：{e}"))?;
    let mut out = child.stdout.take().ok_or("FFmpeg の出力を読めません")?;
    let size = aw * ah * if color { 3 } else { 1 };
    let mut frames: Vec<Vec<u8>> = Vec::with_capacity(total);
    loop {
        if cancel.load(Ordering::Relaxed) {
            let _ = child.kill();
            return Err("中止しました".into());
        }
        let mut f = vec![0u8; size];
        if out.read_exact(&mut f).is_err() {
            break;
        }
        frames.push(f);
        if frames.len() % 10 == 0 {
            emit(
                app,
                &req.id,
                "progress",
                0.5 * frames.len() as f64 / total as f64,
                Value::Null,
            );
        }
    }
    let _ = child.wait();
    if frames.is_empty() {
        return Err("素材を読めませんでした".into());
    }
    if req.back {
        frames.reverse();
    }
    let n = frames.len();
    let bx = req.r#box;
    let init = (
        bx[0] * aw as f64,
        bx[1] * ah as f64,
        bx[2] * aw as f64,
        bx[3] * ah as f64,
    );
    // 素材の秒：前方は at から、後方は at から戻る
    let first = if req.back {
        a + (n - 1) as f64 / fps
    } else {
        a
    };
    let sec = |k: usize| {
        if req.back {
            first - k as f64 / fps
        } else {
            a + k as f64 / fps
        }
    };
    // 点：[素材の秒, 中心の横・縦（割合）, 最初の大きさに対する倍率, 最初の向きからの回転（度。時計回り）]
    let row = |k: usize, p: &matsuko_core::track::Pose| {
        [
            (sec(k) * 1e4).round() / 1e4,
            p.x / aw as f64,
            p.y / ah as f64,
            (p.s * 1e4).round() / 1e4,
            (p.a.to_degrees() * 100.0).round() / 100.0,
        ]
    };
    use matsuko_core::track::Pose;
    let mut last = std::time::Instant::now();
    let mut sent = 0usize;
    // 進み具合：done はフレームごとの結果（見つからなかったフレームは None）
    let mut on_progress = |k: usize, done: &[Option<Pose>]| -> bool {
        if last.elapsed().as_millis() > 150 {
            last = std::time::Instant::now();
            // 追跡中もプレビューに枠・軌跡を出せるよう、前に送ったあとの点も送る
            let new: Vec<[f64; 5]> = done
                .iter()
                .enumerate()
                .skip(sent)
                .filter_map(|(i, p)| p.as_ref().map(|p| row(i, p)))
                .collect();
            sent = done.len();
            emit(
                app,
                &req.id,
                "progress",
                0.5 + 0.5 * k as f64 / n as f64,
                json!({ "pts": new }),
            );
        }
        !cancel.load(Ordering::Relaxed)
    };
    let pts: Vec<Option<Pose>> = match (sess.as_mut(), det.as_deref()) {
        (Some(sess), Some(id)) => {
            // 物を見つけて追う：毎フレーム見つけ、同じ種類のうち、動きの見込みにいちばん合うものを選ぶ（大きさの変化を倍率に）
            let d0 = matsuko_core::yolox::Det {
                x: init.0 as f32,
                y: init.1 as f32,
                w: init.2 as f32,
                h: init.3 as f32,
                score: 1.0,
                cls: req.cls.unwrap_or(0),
            };
            let a0 = ((d0.w * d0.h) as f64).sqrt().max(1.0);
            let to_pose = |d: &matsuko_core::yolox::Det| Pose {
                x: (d.x + d.w / 2.0) as f64,
                y: (d.y + d.h / 2.0) as f64,
                s: ((d.w * d.h) as f64).sqrt() / a0,
                a: 0.0,
            };
            let ds = crate::ai::track_det(sess, id, &frames, aw, ah, d0, |k, done| {
                let ps: Vec<Option<Pose>> = done.iter().map(|o| o.as_ref().map(to_pose)).collect();
                on_progress(k, &ps)
            })?;
            ds.iter().map(|o| o.as_ref().map(to_pose)).collect()
        }
        (Some(sess), None) => {
            // ViT：四角の大きさの変化を倍率にする（向きは、あとで refine_pose で足す）
            let r0 = matsuko_core::vit::Rect {
                x: init.0.round() as i64,
                y: init.1.round() as i64,
                w: init.2.round().max(2.0) as i64,
                h: init.3.round().max(2.0) as i64,
            };
            let a0 = ((r0.w * r0.h) as f64).sqrt();
            let to_pose = |r: &matsuko_core::vit::Rect| Pose {
                x: r.x as f64 + r.w as f64 / 2.0,
                y: r.y as f64 + r.h as f64 / 2.0,
                s: ((r.w * r.h) as f64).sqrt() / a0,
                a: 0.0,
            };
            let rs = crate::ai::track_vit(sess, &frames, aw, ah, r0, |k, done| {
                let ps: Vec<Option<Pose>> = done.iter().map(|r| Some(to_pose(r))).collect();
                on_progress(k, &ps)
            })?;
            rs.iter().map(|r| Some(to_pose(r))).collect()
        }
        _ => matsuko_core::track::track_pose(&frames, aw, ah, init, req.pose, |k, done| {
            let ps: Vec<Option<Pose>> = done.iter().map(|p| Some(*p)).collect();
            on_progress(k, &ps)
        })
        .into_iter()
        .map(Some)
        .collect(),
    };
    if cancel.load(Ordering::Relaxed) {
        return Err("中止しました".into());
    }
    // AI の追い方で「大きさ・向きも追う」とき：見つけた中心で、最初の絵を回し・大きさを変えて比べ、向きと倍率を出す
    let mut pts = pts;
    if color && req.pose {
        let gray: Vec<Vec<u8>> = frames
            .iter()
            .map(|f| {
                f.chunks(3)
                    .map(|p| ((p[0] as u32 + 2 * p[1] as u32 + p[2] as u32) / 4) as u8)
                    .collect()
            })
            .collect();
        matsuko_core::track::refine_pose(&gray, aw, ah, init, &mut pts);
    }
    // [素材の秒, 中心の横・縦（割合）, 最初の大きさに対する倍率, 最初の向きからの回転（度。時計回り）]。見つからなかったフレームは飛ばす
    let list: Vec<[f64; 5]> = pts
        .iter()
        .enumerate()
        .filter_map(|(k, p)| p.as_ref().map(|p| row(k, p)))
        .collect();
    let lost = if pts.len() < n {
        Some(sec(pts.len()))
    } else {
        None
    };
    Ok(json!({"pts": list, "lost": lost, "back": req.back}))
}

/// 追うのをやめる
#[tauri::command]
pub fn track_cancel(id: String) {
    if let Some(c) = running().lock().unwrap().get(&id) {
        c.store(true, Ordering::Relaxed);
    }
}
