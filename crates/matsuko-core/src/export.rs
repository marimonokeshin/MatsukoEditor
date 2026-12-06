//! 書き出し：プロジェクトから FFmpeg の命令を組み立てる（M3）。
//!
//! 方式：タイムラインを「クリップやテロップが切り替わるところ」で区間に分け、区間ごとに映像を作る。
//! 区間の中では映るものが変わらないので、使う素材の必要な部分だけを `-ss`（入力側のシーク）で読めばよい。
//! 30分の 4K 素材から5秒だけ使うときも、その5秒だけを読む。
//! 音声は1回でまとめて作り、最後に区間の映像をつなげて（再エンコードしない）音声と合わせる。
//!
//! テロップは画面（WebView）がプレビューと同じ描き方で PNG にして渡す（[`TitleImage`]）。
//! 区間の境目はフレームの位置にそろえるので、つなげても長さがずれない。

use std::collections::HashMap;
use std::path::{Path, PathBuf};

use crate::model::{Clip, ClipType, Media, Project, TrackKind};
use crate::timeline::audible;

/// フレームレート（分数）。29.97 は 30000/1001
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Fps {
    pub num: u32,
    pub den: u32,
}

impl Fps {
    /// 「29.97 fps」「30」のような表記から
    pub fn parse(s: &str) -> Fps {
        let v: f64 = s
            .trim()
            .trim_end_matches("fps")
            .trim()
            .parse()
            .unwrap_or(30.0);
        if (v - 29.97).abs() < 0.01 {
            Fps {
                num: 30000,
                den: 1001,
            }
        } else if (v - 59.94).abs() < 0.01 {
            Fps {
                num: 60000,
                den: 1001,
            }
        } else if (v - 23.976).abs() < 0.01 {
            Fps {
                num: 24000,
                den: 1001,
            }
        } else {
            Fps {
                num: v.round().max(1.0) as u32,
                den: 1,
            }
        }
    }
    pub fn value(&self) -> f64 {
        self.num as f64 / self.den as f64
    }
    /// 時刻（秒）に一番近いフレームの番号
    pub fn frame(&self, t: f64) -> u64 {
        (t * self.value()).round().max(0.0) as u64
    }
    /// フレームの番号の時刻（秒）
    pub fn time(&self, f: u64) -> f64 {
        f as f64 / self.value()
    }
    /// FFmpeg に渡す表記（30000/1001）
    pub fn arg(&self) -> String {
        if self.den == 1 {
            self.num.to_string()
        } else {
            format!("{}/{}", self.num, self.den)
        }
    }
}

/// キーフレームで動くクリップの区間の長さ（フレーム）
const ANIM_STEP: u64 = 60;

/// 書き出しの設定
#[derive(Debug, Clone)]
pub struct Settings {
    pub width: u32,
    pub height: u32,
    pub fps: Fps,
    /// 書き出す範囲（タイムラインの秒）
    pub from: f64,
    pub to: f64,
    /// 音声だけ（.m4a）
    pub audio_only: bool,
    /// 映像・音声のビットレート（bps）
    pub video_bitrate: u64,
    pub audio_bitrate: u64,
    /// 音声のサンプリング周波数（48000 か 44100。0 なら 48000）
    pub audio_rate: u32,
    /// 色補正（M6）：クリップの id → 作業用フォルダーに置いた LUT（.cube）のファイル名。
    /// 画面がプレビューと同じ LUT を作って渡す（src/core/color.ts）。FFmpeg は作業用フォルダーで動かすので、名前だけでよい
    pub luts: HashMap<String, String>,
    /// スタイル（M6）：クリップの id → 画面が作った重ねる絵・見える範囲（白が見える）の PNG。100% の大きさ（多少違っても合わせる）
    pub decos: HashMap<String, Deco>,
    /// 人物のマスク（段階 3）を置いたフォルダー（プロジェクトの cache/mask）。クリップの sg.f はこの中の名前
    pub mask_dir: PathBuf,
    /// 音声エンジン（matsuko-audio）が混ぜた音（f32le・ステレオ・48kHz。範囲は audio_range）。
    /// あれば AAC にするだけで、なければ FFmpeg で混ぜる
    pub audio_pcm: Option<PathBuf>,
}

impl Settings {
    /// 書き出す範囲（秒）。フレームの境目にそろえたもの
    pub fn audio_range(&self) -> (f64, f64) {
        (
            self.fps.time(self.fps.frame(self.from)),
            self.fps.time(self.fps.frame(self.to)),
        )
    }
}

/// エフェクトの順と、スタイルの画像（M6）。order は color・fxblur・vig・stBorder・stGrad・stBevel・stCrop・stMask を掛ける順。
/// files は重ねる絵（stBorder・stGrad・stBevel）・見える範囲（stCrop・stMask。白が見える）の PNG
#[derive(Debug, Clone, Default)]
pub struct Deco {
    pub order: Vec<String>,
    pub files: HashMap<String, PathBuf>,
    /// 同じエフェクトを重ねたとき、2 つ目からの値（鍵は 'stShadow~2' など。値の項目はクリップと同じ名前）
    pub extra: HashMap<String, Clip>,
    /// 縁取りの太さ（px）：絵の外側に広げる分（鍵はエフェクトの鍵）。重ねる絵は、そのぶん上下左右に大きい
    pub pads: HashMap<String, i64>,
}

/// 画面が作ったテロップの画像
#[derive(Debug, Clone)]
pub struct TitleImage {
    /// テロップのクリップの id
    pub clip: String,
    pub path: PathBuf,
    /// 流れるテロップ（クレジット）なら Some。画像は文字の部分だけ（幅は画面と同じ）で、下から上へ流す。
    /// そうでなければ画面と同じ大きさの透明な画像を重ねるだけ
    pub scroll: bool,
    /// テロップのアニメーション（M6）：登場・退場で動いている間のフレームの画像（クリップの頭・終わりのフレームから数える）
    pub anim_in: Option<Seq>,
    pub anim_out: Option<Seq>,
}

/// 連番の画像（`pattern` は `%05d` を含むパス）
#[derive(Debug, Clone)]
pub struct Seq {
    pub pattern: PathBuf,
    pub count: u64,
}

/// 実行する手順の1つ
#[derive(Debug, Clone, PartialEq)]
pub enum Step {
    /// 区間の映像を作る（frames フレーム）
    Video {
        args: Vec<String>,
        frames: u64,
        output: PathBuf,
    },
    /// 音声をまとめて作る
    Audio {
        args: Vec<String>,
        seconds: f64,
        output: PathBuf,
    },
    /// 区間をつなげて音声と合わせる
    Mux {
        args: Vec<String>,
        list: PathBuf,
        list_text: String,
    },
}

/// 書き出しの手順
#[derive(Debug, Clone)]
pub struct Plan {
    pub steps: Vec<Step>,
    /// 映像のフレームの合計（進み具合の計算に使う）
    pub frames: u64,
    pub seconds: f64,
}

/// H.264 のエンコーダーの引数。配布する FFmpeg は LGPL なので libx264 は開発用
pub fn encoder_args(enc: &str, bitrate: u64, fps: Fps) -> Vec<String> {
    let br = bitrate.max(500_000).to_string();
    let gop = (fps.value() * 2.0).round().max(1.0).to_string();
    let mut a: Vec<String> = vec!["-c:v".into(), enc.into()];
    match enc {
        "h264_videotoolbox" => {
            a.extend(["-b:v", &br, "-allow_sw", "1", "-profile:v", "high"].map(String::from))
        }
        "h264_mf" => a.extend(["-b:v", &br, "-rate_control", "cbr"].map(String::from)),
        "libopenh264" => a.extend(["-b:v", &br].map(String::from)),
        "h264_nvenc" => a.extend(["-preset", "p4", "-b:v", &br].map(String::from)),
        "h264_amf" => a.extend(["-quality", "speed", "-b:v", &br].map(String::from)),
        _ => a.extend(["-preset", "veryfast", "-b:v", &br].map(String::from)),
    }
    a.extend(["-g", &gop, "-pix_fmt", "yuv420p"].map(String::from));
    a
}

/// 書き出しに使える H.264 のエンコーダー（好ましい順）
pub const H264_ENCODERS: &[&str] = &["h264_videotoolbox", "h264_mf", "libopenh264", "libx264"];

/// ハードウェアの H.264 のエンコーダー（NVIDIA・Intel・AMD）。自動では使わず、環境設定で選んだときだけ先に試す
pub const HW_H264: &[&str] = &["h264_nvenc", "h264_qsv", "h264_amf"];

fn s(v: impl ToString) -> String {
    v.to_string()
}
fn f3(v: f64) -> String {
    format!("{:.3}", v)
}
/// FFmpeg の色の表記（#3b5f86 → 0x3b5f86）
fn color(c: Option<&String>) -> String {
    match c {
        Some(x) if x.starts_with('#') && x.len() == 7 => format!("0x{}", &x[1..]),
        _ => "0x333333".into(),
    }
}
fn has_file(m: &Media) -> bool {
    m.file == 1 && m.path.as_deref().is_some_and(|p| !p.is_empty())
}
const HEAD: [&str; 6] = ["-hide_banner", "-nostdin", "-y", "-v", "error", "-nostats"];

/// 書き出しの手順を組み立てる。
/// `work` は作業用のフォルダー（区間の映像・音声を置く）、`out` は出来上がりのファイル、`encoder` は H.264 のエンコーダー
pub fn plan(
    p: &Project,
    titles: &[TitleImage],
    st: &Settings,
    work: &Path,
    out: &Path,
    encoder: &str,
) -> Result<Plan, String> {
    let fps = st.fps;
    let f0 = fps.frame(st.from);
    let f1 = fps.frame(st.to);
    if f1 <= f0 {
        return Err("書き出す範囲が短すぎます".into());
    }
    let seconds = fps.time(f1) - fps.time(f0);
    // 素材のファイルがあるか（見本の素材は色の画面・無音にするので数えない）
    let mut missing: Vec<&str> = vec![];
    for c in &p.clips {
        if let Some(m) = c.m.as_deref().and_then(|id| p.media(id)) {
            if has_file(m)
                && !Path::new(m.path.as_deref().unwrap_or("")).is_file()
                && !missing.contains(&m.n.as_str())
            {
                missing.push(&m.n);
            }
        }
    }
    if !missing.is_empty() {
        return Err(format!(
            "素材のファイルが見つかりません：{}",
            missing.join("、")
        ));
    }

    let mut steps = vec![];
    let audio_out = if st.audio_only {
        out.to_path_buf()
    } else {
        work.join("audio.m4a")
    };
    steps.push(audio_step(p, st, f0, f1, &audio_out));
    if st.audio_only {
        return Ok(Plan {
            steps,
            frames: 0,
            seconds,
        });
    }

    // 映る映像のトラック（V1 から上へ）
    let vtracks: Vec<&str> = p
        .tracks
        .iter()
        .rev()
        .filter(|t| t.kind == TrackKind::Video && !t.hide)
        .map(|t| t.id.as_str())
        .collect();
    let visible = |c: &Clip| vtracks.contains(&c.tr.as_str()) && c.len() > 0.0;
    // 区間の境目：範囲の端と、範囲の中にあるクリップの端（フレームにそろえる）
    let mut cuts = vec![f0, f1];
    for c in p.clips.iter().filter(|c| visible(c)) {
        for t in [c.start, c.end()] {
            let f = fps.frame(t);
            if f > f0 && f < f1 {
                cuts.push(f);
            }
        }
    }
    // トランジションの始めと終わりも境目にする（その間は、前と後ろのクリップを xfade で切り替える）
    let prs = pairs(p, &vtracks);
    for q in &prs {
        for t in [q.w0, q.w1] {
            let f = fps.frame(t);
            if f > f0 && f < f1 {
                cuts.push(f);
            }
        }
    }
    // テロップの登場・退場のアニメーションの境目
    for t in titles {
        let Some(c) = p.clips.iter().find(|c| c.id == t.clip && visible(c)) else {
            continue;
        };
        let (cs, ce) = (fps.frame(c.start), fps.frame(c.end()));
        let mut add = |f: u64| {
            if f > f0 && f < f1 {
                cuts.push(f);
            }
        };
        if let Some(q) = &t.anim_in {
            add(cs + q.count);
        }
        if let Some(q) = &t.anim_out {
            add(ce.saturating_sub(q.count));
        }
    }
    // キーフレームで動くクリップは、2 秒（60 フレーム）ごとにも区間を分ける（1 区間のフィルターが大きくなりすぎないように）
    for c in p.clips.iter().filter(|c| visible(c) && c.animated()) {
        let (a, b) = (fps.frame(c.start), fps.frame(c.end()));
        let mut f = a + ANIM_STEP;
        while f < b {
            if f > f0 && f < f1 {
                cuts.push(f);
            }
            f += ANIM_STEP;
        }
    }
    cuts.sort_unstable();
    cuts.dedup();
    let mut list_text = String::new();
    for (i, w) in cuts.windows(2).enumerate() {
        let (a, b) = (w[0], w[1]);
        let output = work.join(format!("seg{:05}.mp4", i + 1));
        let args = segment_args(p, titles, st, a, b, &vtracks, &prs, &output, encoder);
        list_text.push_str(&format!(
            "file '{}'\n",
            output.file_name().unwrap().to_string_lossy()
        ));
        steps.push(Step::Video {
            args,
            frames: b - a,
            output,
        });
    }
    let list = work.join("list.txt");
    let mut mux: Vec<String> = HEAD.map(s).to_vec();
    mux.extend(["-f", "concat", "-safe", "0", "-i"].map(s));
    mux.push(list.to_string_lossy().into_owned());
    mux.push("-i".into());
    mux.push(audio_out.to_string_lossy().into_owned());
    mux.extend(
        [
            "-map",
            "0:v:0",
            "-map",
            "1:a:0",
            "-c",
            "copy",
            "-movflags",
            "+faststart",
        ]
        .map(s),
    );
    mux.push(out.to_string_lossy().into_owned());
    steps.push(Step::Mux {
        args: mux,
        list,
        list_text,
    });
    Ok(Plan {
        steps,
        frames: f1 - f0,
        seconds,
    })
}

/// トラックを下から順に、cur の上に重ねる。view があれば、トランジションのオブジェクトの A（false）・B（true）の形にしたクリップで重ねる
#[allow(clippy::too_many_arguments)]
fn stack(
    p: &Project,
    titles: &[TitleImage],
    st: &Settings,
    a: u64,
    ta: f64,
    len: f64,
    mid: f64,
    tids: &[&str],
    prs: &[Pair],
    view: Option<(f64, f64, bool)>,
    mut cur: String,
    args: &mut Vec<String>,
    graph: &mut Vec<String>,
    n0: &mut usize,
    k0: &mut usize,
) -> String {
    let fps = st.fps;
    let (w, h) = (st.width, st.height);
    let (mut n, mut k) = (*n0, *k0);
    for tid in tids {
        // このトラックのトランジション（区間の真ん中がその間にあるもの）
        let pr = if view.is_some() {
            None
        } else {
            prs.iter()
                .find(|q| q.b.tr == *tid && q.w0 <= mid && mid < q.w1)
        };
        if let Some(q) = pr {
            k += 1;
            let next = format!("b{k}");
            let mut lay = Vec::new();
            for (j, c) in [q.a, q.b].iter().enumerate() {
                let src = c.src_in + (q.w0 - c.start);
                let Some((f, dx, dy, pre, used)) = clip_input(p, c, src, q.d + 1.0, n, st, args)
                else {
                    continue;
                };
                n += used;
                // 黒い画面の上に置いてから切り替える（プレビューと同じ）
                args.extend(["-f", "lavfi", "-i"].map(s));
                args.push(format!(
                    "color=c=black:s={w}x{h}:r={}:d={}",
                    fps.arg(),
                    f3(q.d + 1.0)
                ));
                graph.push(format!(
                    "{f},tpad=start_mode=clone:start_duration={}:stop_mode=clone:stop_duration={}[x{k}c{j}]",
                    f3(pre),
                    f3(q.d + 1.0)
                ));
                graph.push(format!(
                    "[{n}:v]setsar=1,format=yuv420p[x{k}k{j}];[x{k}k{j}][x{k}c{j}]overlay=x=(main_w-overlay_w)/2+({}):y=(main_h-overlay_h)/2+({}):format=auto:eof_action=repeat,format=yuv420p[x{k}l{j}]",
                    f3(dx),
                    f3(dy)
                ));
                n += 1;
                lay.push(format!("x{k}l{j}"));
            }
            if lay.len() == 2 {
                graph.push(format!(
                    "[{}][{}]xfade=transition={}:duration={}:offset=0,trim=start={}:duration={},setpts=PTS-STARTPTS[x{k}]",
                    lay[0],
                    lay[1],
                    q.k,
                    f3(q.d),
                    f3((ta - q.w0).max(0.0)),
                    f3(len + 1.0)
                ));
                graph.push(format!(
                    "[{cur}][x{k}]overlay=x=0:y=0:format=auto:eof_action=repeat[{next}]"
                ));
                cur = next;
            } else {
                k -= 1;
            }
        }
        let shown: Vec<Clip> = p
            .clips
            .iter()
            .filter(|c| c.tr == *tid && c.kind != ClipType::Trans)
            .filter_map(|c| match view {
                Some((s0, e0, b)) => trans_view(c, s0, e0, b),
                None => Some(c.clone()),
            })
            .filter(|c| c.start <= mid && mid < c.end())
            .filter(|c| pr.map_or(true, |q| c.id != q.a.id && c.id != q.b.id))
            .collect();
        for c in &shown {
            k += 1;
            let next = format!("b{k}");
            match c.kind {
                ClipType::Trans => {
                    k -= 1;
                    continue;
                }
                ClipType::Adj => {
                    // 調整レイヤー：それより下に重ねたもの全体の色補正・エフェクト（画面が作った LUT。プレビューと同じ）。
                    // eq フィルターは GPL なので（配布する LGPL 版の FFmpeg にはない）、色は lut3d で行う。
                    // 範囲（maskW・maskH）があれば、その四角の中だけ。四角の中心は x・y（キーフレームで動く）
                    let fx = effects(c, st);
                    if fx.is_empty() {
                        k -= 1;
                        continue;
                    }
                    let (mw, mh) = (c.mask_w.unwrap_or(100.0), c.mask_h.unwrap_or(100.0));
                    if (mw < 100.0 || mh < 100.0 || c.mask_i.unwrap_or(0.0) >= 0.5 || adj_path(c))
                        && adj_shaped(c)
                    {
                        // 形のある範囲（楕円・回転・境界のぼかし・大きさのキーフレーム）：全体に掛けてから、範囲の形の透明度で重ねる（画面の engine.ts の adjust と同じ式）
                        let off = c.src_in + ta - c.start;
                        let a = adj_alpha(c, off, h);
                        graph.push(format!(
                            "[{cur}]split[m{k}a][m{k}b];[m{k}b]null{fx},format=rgba,geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='alpha(X,Y)*({a})'[m{k}c];[m{k}a][m{k}c]overlay=x=0:y=0:format=auto[{next}]"
                        ));
                    } else if mw < 100.0 || mh < 100.0 {
                        let even = |v: f64, max: u32| ((v / 2.0).round() as u32 * 2).clamp(2, max);
                        let (bw, bh) = (
                            even(w as f64 * mw / 100.0, w),
                            even(h as f64 * mh / 100.0, h),
                        );
                        let off = c.src_in + ta - c.start;
                        let ex =
                            crate::keyframes::expr(c.kf_of("x"), c.x.unwrap_or(0.0), off, c.kf_rep);
                        let ey =
                            crate::keyframes::expr(c.kf_of("y"), c.y.unwrap_or(0.0), off, c.kf_rep);
                        let x = format!("clip({w}/2+({ex})*{w}/100-{bw}/2,0,{})", w - bw);
                        let y = format!("clip({h}/2+({ey})*{h}/100-{bh}/2,0,{})", h - bh);
                        graph.push(format!(
                            "[{cur}]split[m{k}a][m{k}b];[m{k}b]crop=w={bw}:h={bh}:x='{x}':y='{y}'{fx}[m{k}c];[m{k}a][m{k}c]overlay=x='{x}':y='{y}':format=auto[{next}]"
                        ));
                    } else {
                        graph.push(format!("[{cur}]null{fx}[{next}]"));
                    }
                }
                ClipType::Title => {
                    let Some(img) = titles.iter().find(|t| t.clip == c.id) else {
                        k -= 1;
                        continue;
                    };
                    // 登場・退場のアニメーションの間は、そのフレームの画像を順に使う（区間はその境目で分けてある）
                    let (fa, cs, ce) = (a, fps.frame(c.start), fps.frame(c.end()));
                    let seq = match (&img.anim_in, &img.anim_out) {
                        (Some(q), _) if fa >= cs && fa < cs + q.count => Some((q, fa - cs)),
                        (_, Some(q)) if fa + q.count >= ce && fa < ce => {
                            Some((q, fa + q.count - ce))
                        }
                        _ => None,
                    };
                    if let Some((q, start)) = seq {
                        args.push("-framerate".into());
                        args.push(fps.arg());
                        args.push("-start_number".into());
                        args.push(start.to_string());
                        args.push("-i".into());
                        args.push(q.pattern.to_string_lossy().into_owned());
                    } else {
                        args.extend(["-loop", "1", "-framerate"].map(s));
                        args.push(fps.arg());
                        args.push("-t".into());
                        args.push(f3(len + 1.0));
                        args.push("-i".into());
                        args.push(img.path.to_string_lossy().into_owned());
                    }
                    if c.animated() && !img.scroll {
                        // キーフレームのあるテロップ：画面と同じ大きさの画像（動きなしで描いたもの）を、フレームごとに動かす
                        let s0 = c.src_in + (ta - c.start).max(0.0);
                        let fd = fade_expr(c, ta - c.start).unwrap_or_default();
                        let base = format!("[{n}:v]setpts=PTS-STARTPTS,format=rgba,setsar=1{fd}");
                        let (f, used) = anim_chain(c, &base, s0, len + 1.0, n + 1, st, args);
                        graph.push(format!("{f}[t{k}]"));
                        place(
                            graph,
                            &cur,
                            &format!("t{k}"),
                            "0",
                            "0",
                            c.bm.as_deref(),
                            k,
                            &next,
                        );
                        n += 1 + used;
                        cur = next;
                        continue;
                    }
                    let y = if img.scroll {
                        // 画面のプレビュー（drawTitle）と同じ動き：y = H - (H + 文字の高さ) × 進み
                        let off = ta - (c.start - c.src_in);
                        let dur = c.src_out.max(0.1);
                        format!("'main_h-(main_h+overlay_h)*(t+{})/{}'", f3(off), f3(dur))
                    } else {
                        "0".into()
                    };
                    let fd = fade_expr(c, ta - c.start).unwrap_or_default();
                    graph.push(format!("[{n}:v]setpts=PTS-STARTPTS,format=rgba{fd}[t{k}]"));
                    place(
                        graph,
                        &cur,
                        &format!("t{k}"),
                        "0",
                        &y,
                        c.bm.as_deref(),
                        k,
                        &next,
                    );
                    n += 1;
                }
                ClipType::Media => {
                    let src_at = c.src_in + (ta - c.start).max(0.0);
                    let src_at = if view.is_some() {
                        c.src_in + (ta - c.start)
                    } else {
                        src_at
                    };
                    let Some((f, dx, dy, pre, used)) =
                        clip_input(p, c, src_at, len + 1.0, n, st, args)
                    else {
                        k -= 1;
                        continue;
                    };
                    // トランジションのオブジェクトの A・B：素材の外（頭より前・終わりより後ろ）は端の絵で止める
                    let f = if view.is_some() {
                        format!(
                            "{f},tpad=start_mode=clone:start_duration={}:stop_mode=clone:stop_duration={}",
                            f3(pre),
                            f3(len + 1.0)
                        )
                    } else {
                        f
                    };
                    graph.push(format!("{f}[v{k}]"));
                    place(
                        graph,
                        &cur,
                        &format!("v{k}"),
                        &format!("(main_w-overlay_w)/2+({})", f3(dx)),
                        &format!("(main_h-overlay_h)/2+({})", f3(dy)),
                        c.bm.as_deref(),
                        k,
                        &next,
                    );
                    n += used;
                }
            }
            cur = next;
        }
    }
    *n0 = n;
    *k0 = k;
    cur
}

/// 区間 [a, b)（フレーム）の映像を作る命令
#[allow(clippy::too_many_arguments)]
fn segment_args(
    p: &Project,
    titles: &[TitleImage],
    st: &Settings,
    a: u64,
    b: u64,
    vtracks: &[&str],
    prs: &[Pair],
    output: &Path,
    encoder: &str,
) -> Vec<String> {
    let fps = st.fps;
    let (ta, tb) = (fps.time(a), fps.time(b));
    let len = tb - ta;
    let mid = (ta + tb) / 2.0;
    let (w, h) = (st.width, st.height);
    let mut args: Vec<String> = HEAD.map(s).to_vec();
    // 0 番：黒い画面
    args.extend(["-f", "lavfi", "-i"].map(s));
    args.push(format!("color=c=black:s={w}x{h}:r={}", fps.arg()));
    let mut graph: Vec<String> = vec![format!("[0:v]setsar=1,format=yuv420p[b0]")];
    let mut cur = "b0".to_string();
    let mut n = 1; // 次の入力の番号
    let mut k = 0; // 重ねた数
                   // トランジションのオブジェクト（いちばん上のトラックのもの）：それより下のトラック全体を、A から B へ切り替える
    let tob = vtracks.iter().enumerate().rev().find_map(|(i, tid)| {
        p.clips
            .iter()
            .find(|c| {
                c.kind == ClipType::Trans
                    && c.tr == *tid
                    && c.start <= mid
                    && mid < c.end()
                    && c.tk.as_deref().is_some_and(|x| TRANSITIONS.contains(&x))
            })
            .map(|c| (i, c))
    });
    let mut from = 0;
    if let Some((ti, tc)) = tob {
        let (s0, e0) = (tc.start, tc.end());
        let d = (e0 - s0).max(0.05);
        // A・B は、オブジェクトの始まりの時刻から作って切り替え、この区間の分だけ切り出す（xfade の進み具合を合わせるため）
        let mut lay = vec![];
        for b in [false, true] {
            args.extend(["-f", "lavfi", "-i"].map(s));
            args.push(format!(
                "color=c=black:s={w}x{h}:r={}:d={}",
                fps.arg(),
                f3(d + 1.0)
            ));
            let base = format!("tb{}{}", n, b as u8);
            graph.push(format!("[{n}:v]setsar=1,format=yuv420p[{base}]"));
            n += 1;
            let top = stack(
                p,
                titles,
                st,
                fps.frame(s0),
                s0,
                d,
                mid,
                &vtracks[..ti],
                prs,
                Some((s0, e0, b)),
                base,
                &mut args,
                &mut graph,
                &mut n,
                &mut k,
            );
            let l = format!("tl{n}{}", b as u8);
            graph.push(format!("[{top}]format=yuv420p[{l}]"));
            lay.push(l);
        }
        k += 1;
        graph.push(format!(
            "[{}][{}]xfade=transition={}:duration={}:offset=0,trim=start={}:duration={},setpts=PTS-STARTPTS[x{k}]",
            lay[0],
            lay[1],
            tc.tk.as_deref().unwrap_or("fade"),
            f3(d),
            f3((ta - s0).max(0.0)),
            f3(len + 1.0)
        ));
        let next = format!("b{k}");
        graph.push(format!(
            "[{cur}][x{k}]overlay=x=0:y=0:format=auto:eof_action=repeat[{next}]"
        ));
        cur = next;
        from = ti;
    }
    let cur = stack(
        p,
        titles,
        st,
        a,
        ta,
        len,
        mid,
        &vtracks[from..],
        prs,
        None,
        cur,
        &mut args,
        &mut graph,
        &mut n,
        &mut k,
    );
    graph.push(format!("[{cur}]format=yuv420p[out]"));
    args.push("-filter_complex".into());
    args.push(graph.join(";"));
    args.extend(["-map", "[out]", "-an", "-frames:v"].map(s));
    args.push((b - a).to_string());
    args.push("-r".into());
    args.push(fps.arg());
    args.extend(encoder_args(encoder, st.video_bitrate, fps));
    args.extend(["-progress", "pipe:1"].map(s));
    args.push(output.to_string_lossy().into_owned());
    args
}

/// 音声をまとめて作る命令：鳴るトラックの、ファイルのある素材のクリップを、それぞれの位置に置いて混ぜる
fn audio_step(p: &Project, st: &Settings, f0: u64, f1: u64, output: &Path) -> Step {
    let fps = st.fps;
    let (t0, t1) = (fps.time(f0), fps.time(f1));
    let seconds = t1 - t0;
    let rate = if st.audio_rate == 0 {
        48_000
    } else {
        st.audio_rate
    };
    let mut args: Vec<String> = HEAD.map(s).to_vec();
    if let Some(pcm) = &st.audio_pcm {
        args.extend(["-f", "f32le", "-ar", "48000", "-ac", "2", "-i"].map(s));
        args.push(pcm.to_string_lossy().into_owned());
        args.extend(["-vn", "-ar"].map(s));
        args.push(rate.to_string());
        args.extend(["-c:a", "aac", "-b:a"].map(s));
        args.push(st.audio_bitrate.max(64_000).to_string());
        args.extend(["-progress", "pipe:1"].map(s));
        args.push(output.to_string_lossy().into_owned());
        return Step::Audio {
            args,
            seconds,
            output: output.to_path_buf(),
        };
    }
    let mut parts = vec![];
    let mut n = 0;
    for c in &p.clips {
        let Some(tr) = p.track(&c.tr) else { continue };
        if tr.kind != TrackKind::Audio || !audible(p, tr) || c.kind != ClipType::Media {
            continue;
        }
        let Some(m) = c.m.as_deref().and_then(|id| p.media(id)) else {
            continue;
        };
        if !has_file(m) || m.k == "画像" || (m.k == "映像" && m.no_audio == 1) {
            continue;
        }
        let a = c.start.max(t0);
        let b = c.end().min(t1);
        if b - a < 0.01 {
            continue;
        }
        args.push("-ss".into());
        args.push(f3(c.media_at(c.src_in + (a - c.start))));
        args.push("-t".into());
        args.push(f3((b - a) * c.rate()));
        args.push("-i".into());
        args.push(m.path.clone().unwrap_or_default());
        let gain = 10f64.powf(c.vol.unwrap_or(0.0) / 20.0);
        let delay = ((a - t0) * 1000.0).round() as u64;
        parts.push(format!(
            "[{n}:a]aresample={rate},aformat=sample_fmts=fltp:channel_layouts=stereo,{}{},adelay={delay}:all=1[a{n}]",
            atempo(c.rate()),
            volume_filter(c, gain, a - c.start)
        ));
        n += 1;
    }
    let graph = if n == 0 {
        args.extend(["-f", "lavfi", "-i"].map(s));
        args.push(format!("anullsrc=r={rate}:cl=stereo"));
        format!("[0:a]atrim=0:{}[out]", f3(seconds))
    } else {
        let ins: String = (0..n).map(|i| format!("[a{i}]")).collect();
        format!("{};{ins}amix=inputs={n}:normalize=0:duration=longest,apad=whole_dur={},atrim=0:{}[out]", parts.join(";"), f3(seconds), f3(seconds))
    };
    args.push("-filter_complex".into());
    args.push(graph);
    args.extend(["-map", "[out]", "-vn", "-c:a", "aac", "-b:a"].map(s));
    args.push(st.audio_bitrate.max(64_000).to_string());
    args.extend(["-progress", "pipe:1"].map(s));
    args.push(output.to_string_lossy().into_owned());
    Step::Audio {
        args,
        seconds,
        output: output.to_path_buf(),
    }
}

/// プレビューと同じ切り替えができるトランジション（画面側の transitions.ts と同じ名前。FFmpeg の xfade の transition）
pub const TRANSITIONS: [&str; 42] = [
    "fade",
    "fadeblack",
    "fadewhite",
    "wipeleft",
    "wiperight",
    "wipeup",
    "slideleft",
    "slideright",
    "circleopen",
    "circleclose",
    "zoomin",
    "pixelize",
    "wipedown",
    "wipetl",
    "wipetr",
    "wipebl",
    "wipebr",
    "slideup",
    "slidedown",
    "coverleft",
    "coverright",
    "coverup",
    "coverdown",
    "revealleft",
    "revealright",
    "smoothleft",
    "smoothright",
    "vertopen",
    "vertclose",
    "horzopen",
    "horzclose",
    "diagtl",
    "diagbr",
    "radial",
    "rectcrop",
    "circlecrop",
    "dissolve",
    "hblur",
    "fadegrays",
    "squeezeh",
    "hlslice",
    "hlwind",
];

/// FFmpeg の blend の名前（通常・知らない値なら None）
pub fn blend_mode(bm: Option<&str>) -> Option<&'static str> {
    Some(match bm? {
        "add" => "addition",
        "multiply" => "multiply",
        "screen" => "screen",
        "overlay" => "overlay",
        "hardlight" => "hardlight",
        "darken" => "darken",
        "lighten" => "lighten",
        "difference" => "difference",
        _ => return None,
    })
}

/// cur の上に lay を (x, y) に重ねる。合成モードがあれば、画面いっぱいの透明な層に置いてから blend で混ぜ、
/// 層の透明度の分だけ下に重ねる（画面の canvas の globalCompositeOperation と同じ）
#[allow(clippy::too_many_arguments)]
fn place(
    graph: &mut Vec<String>,
    cur: &str,
    lay: &str,
    x: &str,
    y: &str,
    bm: Option<&str>,
    k: usize,
    next: &str,
) {
    match blend_mode(bm) {
        None => graph.push(format!(
            "[{cur}][{lay}]overlay=x={x}:y={y}:format=auto:eof_action=repeat[{next}]"
        )),
        Some(m) => graph.push(format!(
            "[{cur}]split[q{k}a][q{k}b];[q{k}b]format=rgba,colorchannelmixer=aa=0[q{k}z];[q{k}z][{lay}]overlay=x={x}:y={y}:format=auto:eof_action=repeat,format=rgba,split[q{k}l][q{k}m];[q{k}m]alphaextract[q{k}k];[q{k}a]split[q{k}c][q{k}d];[q{k}c]format=gbrp[q{k}e];[q{k}l]format=gbrp[q{k}f];[q{k}e][q{k}f]blend=all_mode={m}[q{k}g];[q{k}g][q{k}k]alphamerge[q{k}h];[q{k}d][q{k}h]overlay=x=0:y=0:format=auto[{next}]"
        )),
    }
}

/// トランジションのオブジェクト [s, e] の A（b = false：s に映っているもの。途中で終わるものは e まで延ばす）・
/// B（b = true：e に映っているもの。途中から始まるものは s から前倒し）の形にしたクリップ（画面の core/transObj.ts と同じ）
pub fn trans_view(c: &Clip, s: f64, e: f64, b: bool) -> Option<Clip> {
    const EPS: f64 = 1e-6;
    let mut v = c.clone();
    if !b {
        if !(c.start <= s + EPS && c.end() > s + EPS) {
            return None;
        }
        if c.end() < e {
            v.src_out = c.src_in + (e - c.start);
        }
    } else {
        if !(c.start <= e + EPS && c.end() > e + EPS) {
            return None;
        }
        if c.start > s {
            v.src_in = c.src_in - (c.start - s);
            v.start = s;
        }
    }
    Some(v)
}

/// トランジションのある、つなぎ目の前後のクリップ
pub struct Pair<'a> {
    pub a: &'a Clip,
    pub b: &'a Clip,
    pub k: &'static str,
    /// 長さ（2 つのクリップの短いほうまで）と、タイムライン上の始めと終わり（つなぎ目を中心に）
    pub d: f64,
    pub w0: f64,
    pub w1: f64,
}

fn is_picture(p: &Project, c: &Clip) -> bool {
    c.kind == ClipType::Media
        && c.m
            .as_deref()
            .and_then(|id| p.media(id))
            .is_some_and(|m| m.k == "映像" || m.k == "画像")
}

/// 映るトラックのトランジション（画面側の trPairs と同じ決め方）
pub fn pairs<'a>(p: &'a Project, vtracks: &[&str]) -> Vec<Pair<'a>> {
    let mut out = Vec::new();
    for b in &p.clips {
        let Some(x) = &b.xin else { continue };
        let Some(k) = TRANSITIONS.iter().find(|t| **t == x.k) else {
            continue;
        };
        if !vtracks.contains(&b.tr.as_str()) || !is_picture(p, b) {
            continue;
        }
        let Some(a) = p.clips.iter().find(|c| {
            c.id != b.id && c.tr == b.tr && is_picture(p, c) && (c.end() - b.start).abs() < 1e-3
        }) else {
            continue;
        };
        let d0 = if x.d > 0.0 { x.d } else { 1.0 };
        let d = d0.min(a.len()).min(b.len()).max(0.05);
        out.push(Pair {
            a,
            b,
            k,
            d,
            w0: b.start - d / 2.0,
            w1: b.start + d / 2.0,
        });
    }
    out
}

/// 映像・画像のクリップの入力を args に足し、拡大率・回転・不透明度をつけるフィルター（`[n:v]...`、出力の名前はなし）と、
/// 置く位置のずれ（x, y）、頭に足す長さ（素材の頭より前から始めるとき）、使った入力の数を返す
fn clip_input(
    p: &Project,
    c: &Clip,
    src: f64,
    len: f64,
    n: usize,
    st: &Settings,
    args: &mut Vec<String>,
) -> Option<(String, f64, f64, f64, usize)> {
    let m = c.m.as_deref().and_then(|id| p.media(id))?;
    if m.k != "映像" && m.k != "画像" {
        return None;
    }
    let fps = st.fps;
    let (w, h) = (st.width, st.height);
    let mut pre = 0.0;
    if has_file(m) && m.k == "画像" {
        args.extend(["-loop", "1", "-framerate"].map(s));
        args.push(fps.arg());
        args.push("-t".into());
        args.push(f3(len));
        args.push("-i".into());
        args.push(m.path.clone().unwrap_or_default());
    } else if has_file(m) {
        let ms = c.media_at(src);
        pre = (-ms).max(0.0) / c.rate();
        args.push("-ss".into());
        args.push(f3(ms.max(0.0)));
        args.push("-t".into());
        args.push(f3(len * c.rate()));
        args.push("-i".into());
        args.push(m.path.clone().unwrap_or_default());
    } else {
        // ファイルのない見本の素材：色の画面
        args.extend(["-f", "lavfi", "-i"].map(s));
        args.push(format!(
            "color=c={}:s={w}x{h}:r={}",
            color(m.col.first()),
            fps.arg()
        ));
    }
    let (fx, dn) = units_chain(p, c, st, n, len, src - c.src_in, args);
    let head = format!("[{n}:v]{},fps={}", setpts(c.rate()), fps.arg());
    // キーフレームがあるとき：画面いっぱいの透明な画像に、フレームごとの位置・大きさ・回転・不透明度で置いたものを返す
    if c.animated() {
        let base = format!(
            "{head},scale=w={w}:h={h}:force_original_aspect_ratio=decrease:force_divisible_by=2,setsar=1{fx}"
        );
        let s0 = if m.k == "画像" { src } else { src.max(0.0) };
        let (f, used) = anim_chain(c, &base, s0, len, n + 1 + dn, st, args);
        return Some((f, 0.0, 0.0, pre, 1 + dn + used));
    }
    let sc = c.scale.unwrap_or(100.0) / 100.0;
    let rot = c.rot.unwrap_or(0.0);
    let op = (c.op.unwrap_or(100.0) / 100.0).clamp(0.0, 1.0);
    let (bw, bh) = (
        ((w as f64) * sc).round().max(2.0) as u32,
        ((h as f64) * sc).round().max(2.0) as u32,
    );
    let mut f = if fx.is_empty() || (sc - 1.0).abs() < 1e-9 {
        format!(
            "{head},scale=w={bw}:h={bh}:force_original_aspect_ratio=decrease:force_divisible_by=2,setsar=1{fx}"
        )
    } else {
        // エフェクトは 100% の大きさで掛けてから、拡大・縮小する（画面のプレビューと同じ）
        format!(
            "{head},scale=w={w}:h={h}:force_original_aspect_ratio=decrease:force_divisible_by=2,setsar=1{fx},scale=w='max(2,trunc(iw*{sc:.6}/2)*2)':h='max(2,trunc(ih*{sc:.6}/2)*2)'"
        )
    };
    if rot != 0.0 || op < 1.0 {
        f.push_str(",format=rgba");
        if rot != 0.0 {
            let r = format!("{:.6}", rot.to_radians());
            f.push_str(&format!(",rotate=a={r}:ow=rotw({r}):oh=roth({r}):c=none"));
        }
        if op < 1.0 {
            f.push_str(&format!(",colorchannelmixer=aa={:.3}", op));
        }
    }
    let dx = c.x.unwrap_or(0.0) / 100.0 * w as f64;
    let dy = c.y.unwrap_or(0.0) / 100.0 * h as f64;
    Some((f, dx, dy, pre, 1 + dn))
}

/// 色補正・エフェクト・スタイルを、エフェクトコントロールの順（Deco の order。なければ色補正 → ぼかし・モザイク → 周辺を暗く）に掛ける。
/// 100% の大きさの絵に続ける鎖（先頭に `,`）と、足した入力の数を返す。
/// - 重ねる絵：PNG を scale2ref で絵の大きさに合わせて overlay
/// - 見える範囲：PNG の明るさを、今の不透明度に掛ける（alphaextract・blend の multiply・alphamerge。プレビューの destination-in と同じ）
/// - 見える範囲のあとに色やぼかしを掛けるときは、不透明度を残す（alphaextract して、あとで戻す）
///
/// t0：この区間の最初のフレームが、クリップの頭から何秒か（フェード・動画合成の時刻）
fn units_chain(
    p: &Project,
    c: &Clip,
    st: &Settings,
    n: usize,
    len: f64,
    t0: f64,
    args: &mut Vec<String>,
) -> (String, usize) {
    let deco = st.decos.get(&c.id);
    let default: Vec<String> = ["color", "fxblur", "vig"].map(String::from).to_vec();
    let order = deco.map(|d| d.order.clone()).unwrap_or(default);
    let k = st.height as f64 / 1080.0;
    let mut f = String::new();
    let mut used = 0;
    let mut alpha = false;
    // シャドーで広げた余白（px）。あとの重ねる絵・見える範囲は、その内側に合わせる
    let mut pad: i64 = 0;
    for (j, key) in order.iter().enumerate() {
        let t = format!("u{n}x{j}");
        // 2 つ目からのエフェクトは、その値を持つもの（extra）から読む
        let u = key.split('~').next().unwrap_or(key);
        let c = deco.and_then(|d| d.extra.get(key)).unwrap_or(c);
        let pixel = |flt: &str, alpha: bool| -> String {
            if alpha {
                format!(",format=rgba,split[{t}a][{t}b];[{t}b]alphaextract[{t}l];[{t}a]{flt}[{t}e];[{t}e][{t}l]alphamerge")
            } else {
                format!(",{flt}")
            }
        };
        match u {
            "color" => {
                if let Some(file) = st.luts.get(&c.id) {
                    f.push_str(&pixel(&lut_filter(file), alpha));
                }
            }
            "fxblur" => {
                let mut v: Vec<String> = vec![];
                let blur = c.fx_blur.unwrap_or(0.0) * k;
                if blur >= 0.1 {
                    v.push(format!("gblur=sigma={blur:.3}:steps=3"));
                }
                let mosaic = (c.fx_mosaic.unwrap_or(0.0) * k).round();
                if mosaic >= 2.0 {
                    v.push(format!("pixelize=width={mosaic}:height={mosaic}:mode=avg"));
                }
                if !v.is_empty() {
                    f.push_str(&pixel(&v.join(","), alpha));
                }
            }
            "vig" => {
                let vig = c.fx_vig.unwrap_or(0.0).clamp(0.0, 100.0);
                if vig >= 0.5 {
                    let a = vig / 100.0 * std::f64::consts::FRAC_PI_2;
                    f.push_str(&pixel(
                        &format!("format=gbrp,vignette=angle={a:.6}:dither=0,format=yuv420p"),
                        alpha,
                    ));
                }
            }
            "rblur" => {
                let a = c.rb_a.unwrap_or(0.0).clamp(0.0, 100.0);
                if a >= 0.5 {
                    f.push_str(&pixel(&radial_blur(c, pad, &t), alpha));
                }
            }
            "lblur" => {
                let r = c.lb_r.unwrap_or(0.0).max(0.0) * k;
                if r >= 0.5 {
                    f.push_str(&pixel(&lens_blur(r, &t), alpha));
                }
            }
            // リサイズは、拡大率と同じくエフェクトのあと（下の rs_scale）に掛ける
            "rsz" => {}
            "flip" => {
                if c.fl_on.unwrap_or(0.0) >= 0.5 {
                    let mut v = vec![];
                    if c.fl_h.unwrap_or(1.0) >= 0.5 {
                        v.push("hflip");
                    }
                    if c.fl_v.unwrap_or(0.0) >= 0.5 {
                        v.push("vflip");
                    }
                    if !v.is_empty() {
                        f.push_str(&format!(",{}", v.join(",")));
                    }
                }
            }
            "glow" => {
                let s0 = c.gl_s.unwrap_or(0.0).clamp(0.0, 300.0) / 100.0;
                if s0 > 0.0 {
                    f.push_str(&glow(c, k, &t));
                    alpha = true;
                }
            }
            "flash" => {
                let a = c.fl_a.unwrap_or(0.0).clamp(0.0, 100.0) / 100.0;
                if a > 0.0 {
                    let (r, g, b) = hex3(c.fl_c.as_deref(), (255, 255, 255));
                    f.push_str(&pixel(
                        &format!("lutrgb=r='val+({r}-val)*{a:.4}':g='val+({g}-val)*{a:.4}':b='val+({b}-val)*{a:.4}'"),
                        alpha,
                    ));
                }
            }
            "mono" => {
                let s0 = c.mo_s.unwrap_or(0.0).clamp(0.0, 100.0) / 100.0;
                if s0 > 0.0 {
                    f.push_str(&pixel(&mono(c, s0), alpha));
                }
            }
            "sharp" => {
                let a = c.sr_a.unwrap_or(0.0).clamp(0.0, 300.0).round();
                if a > 0.0 {
                    let (cc, o) = (900.0 + 8.0 * a, -a);
                    let m = format!("{o} {o} {o} {o} {cc} {o} {o} {o} {o}");
                    f.push_str(&pixel(
                        &format!("format=gbrp,convolution=0m='{m}':1m='{m}':2m='{m}':0rdiv=1/900:1rdiv=1/900:2rdiv=1/900"),
                        alpha,
                    ));
                }
            }
            "dclip" => {
                if c.dc_on.unwrap_or(0.0) >= 0.5 {
                    let a = c.dc_a.unwrap_or(0.0).to_radians();
                    let off = c.dc_p.unwrap_or(0.0) * k;
                    let fw = (c.dc_f.unwrap_or(0.0) * k).max(1.0);
                    f.push_str(&format!(
                        ",format=rgba,geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='alpha(X,Y)*clip(0.5-((X-W/2)*{:.6}+(Y-H/2)*{:.6}-({off:.3}))/{fw:.3},0,1)'",
                        a.cos(),
                        a.sin()
                    ));
                    alpha = true;
                }
            }
            "fade" => {
                if let Some(e) = fade_expr(c, t0) {
                    f.push_str(&e);
                    alpha = true;
                }
            }
            "icomp" => {
                let Some(m) = c.ic_m.as_deref().and_then(|id| p.media(id)) else {
                    continue;
                };
                if !has_file(m) || (m.k != "画像" && m.k != "映像") {
                    continue;
                }
                let path = m.path.clone().unwrap_or_default();
                if m.k == "画像" {
                    args.extend(["-loop", "1", "-framerate"].map(s));
                    args.push(st.fps.arg());
                } else {
                    let d = if m.d > 0.0 { m.d } else { 1e9 };
                    // くり返すとき、つなぎ目でフィルターを作り直さない
                    args.extend(["-reinit_filter", "0", "-stream_loop", "-1", "-ss"].map(s));
                    args.push(f3(t0.max(0.0) % d));
                }
                args.push("-t".into());
                args.push(f3(len + 1.0));
                args.push("-i".into());
                args.push(path);
                used += 1;
                let i = n + used;
                let o = (c.ic_o.unwrap_or(100.0).clamp(0.0, 100.0)) / 100.0;
                // 先に決まった大きさにしておく（動画の大きさが途中で変わったとき、scale2ref がそろえ直せないため）
                let head = format!(",format=rgba,split[{t}b][{t}k];[{t}k]alphaextract[{t}m];[{i}:v]scale={}:{},setpts=PTS-STARTPTS,fps={},format=rgba[{t}o];[{t}o][{t}b]scale2ref=w=main_w:h=main_h[{t}p][{t}q];", st.width, st.height, st.fps.arg());
                let mix = match c.ic_b.as_deref() {
                    Some("multiply") => Some("multiply"),
                    Some("screen") => Some("screen"),
                    Some("add") => Some("addition"),
                    Some("overlay") => Some("overlay"),
                    _ => None,
                };
                f.push_str(&head);
                match mix {
                    None => f.push_str(&format!("[{t}p]colorchannelmixer=aa={o:.4}[{t}r];[{t}q][{t}r]overlay=format=auto,format=rgba[{t}s];[{t}s][{t}m]alphamerge")),
                    Some(m) => f.push_str(&format!("[{t}q]format=gbrp[{t}r];[{t}p]format=gbrp[{t}s];[{t}r][{t}s]blend=all_mode={m}:all_opacity={o:.4},format=rgba[{t}u];[{t}u][{t}m]alphamerge")),
                }
                alpha = true;
            }
            "seg" | "face" => {
                // 人物の切り抜き：マスク（rawvideo の白黒）を絵の大きさに合わせ、背景を消す・背景にだけエフェクトを掛ける（画面の fxExtra.ts と同じ）。
                // 顔を隠す（face）：顔のマスクの内側にエフェクトを掛ける（マスクを反転して、人物の切り抜きと同じ式で）
                let face = u == "face";
                let (sg, mode, amt, inv) = if face {
                    (
                        c.fc.as_ref(),
                        c.fc_m.as_deref().unwrap_or("mosaic"),
                        c.fc_a,
                        true,
                    )
                } else {
                    (
                        c.sg.as_ref(),
                        c.sg_m.as_deref().unwrap_or("blur"),
                        c.sg_a,
                        c.sg_i.unwrap_or(0.0) >= 0.5,
                    )
                };
                let Some(sg) = sg else { continue };
                let file = st.mask_dir.join(&sg.f);
                if sg.f.is_empty() || sg.w == 0 || sg.h == 0 || !file.is_file() {
                    continue;
                }
                let mfps = sg.fps.max(1.0);
                let last = (sg.n.max(1) - 1) as f64 / mfps;
                // この区間の最初のフレームの、マスクの中の秒
                let at = c.media_at(c.src_in + t0) - sg.t0;
                let ss = at.clamp(0.0, last);
                args.extend(["-f", "rawvideo", "-pix_fmt", "gray", "-video_size"].map(s));
                args.push(format!("{}x{}", sg.w, sg.h));
                args.push("-framerate".into());
                args.push(format!("{mfps:.6}"));
                args.push("-ss".into());
                args.push(f3(ss));
                args.push("-i".into());
                args.push(file.to_string_lossy().into_owned());
                used += 1;
                let i = n + used;
                let inv = if inv { ",negate" } else { "" };
                // マスクの前後（作った範囲の外）は、端のフレームで止める
                let mk = format!(
                    "[{i}:v]{},fps={},tpad=start_mode=clone:start_duration={}:stop_mode=clone:stop_duration={},format=gray{inv}",
                    setpts(c.rate()),
                    st.fps.arg(),
                    f3((ss - at).max(0.0) / c.rate()),
                    f3(len + 1.0)
                );
                // シャドーの余白があれば、内側の大きさに合わせてから余白（消える側）を付ける
                let (sz, padm) = if pad > 0 {
                    (
                        format!("=w=iw-{}:h=ih-{}", 2 * pad, 2 * pad),
                        format!(",pad=iw+{p2}:ih+{p2}:{pad}:{pad}:color=black", p2 = 2 * pad),
                    )
                } else {
                    (String::new(), String::new())
                };
                let bg = match mode {
                    "cut" => None,
                    "mosaic" => {
                        let b = (amt.unwrap_or(24.0) * k).round().max(2.0);
                        Some(format!("format=rgba,pixelize=width={b}:height={b}:mode=avg"))
                    }
                    "fill" => {
                        let (r, g, b) = hex3(c.fc_c.as_deref(), (0, 0, 0));
                        Some(format!("format=rgba,lutrgb=r={r}:g={g}:b={b}"))
                    }
                    "mono" => Some("format=rgba,colorchannelmixer=rr=0.299:rg=0.587:rb=0.114:gr=0.299:gg=0.587:gb=0.114:br=0.299:bg=0.587:bb=0.114".to_string()),
                    "dark" => {
                        let v = 1.0 - amt.unwrap_or(20.0).clamp(0.0, 100.0) / 100.0;
                        Some(format!("format=rgba,colorchannelmixer=rr={v:.4}:gg={v:.4}:bb={v:.4}"))
                    }
                    _ => {
                        let b = amt.unwrap_or(if face { 24.0 } else { 20.0 }).max(0.0) * k;
                        Some(if b >= 0.1 { format!("format=rgba,gblur=sigma={b:.3}:steps=3") } else { "format=rgba".into() })
                    }
                };
                match bg {
                    None => {
                        f.push_str(&format!(
                            ",format=rgba,split[{t}a][{t}b];[{t}b]alphaextract[{t}l];{mk}[{t}m];[{t}m][{t}l]scale2ref{sz}[{t}q0][{t}r];[{t}q0]format=gray{padm}[{t}q];[{t}r][{t}q]blend=all_mode=multiply[{t}s];[{t}a][{t}s]alphamerge"
                        ));
                        alpha = true;
                    }
                    Some(bg) => {
                        // 背景 + (元の絵 - 背景) × マスク。不透明度は元の絵のまま
                        f.push_str(&format!(
                            ",format=rgba,split[{t}a][{t}b];[{t}b]{bg}[{t}e];{mk}[{t}m];[{t}m][{t}a]scale2ref{sz}[{t}q0][{t}o];[{t}q0]format=gray{padm},format=gbrap[{t}z];[{t}e]format=gbrap[{t}x];[{t}o]format=gbrap[{t}y];[{t}x][{t}y][{t}z]maskedmerge,format=rgba"
                        ));
                    }
                }
            }
            "chroma" => {
                if c.ck_on.unwrap_or(0.0) >= 0.5 {
                    f.push_str(&chroma_key(c, &t));
                    alpha = true;
                }
            }
            "loop" => {
                if c.lp_on.unwrap_or(0.0) >= 0.5 {
                    f.push_str(&image_loop(c, &t));
                    alpha = true;
                }
            }
            "stShadow" => {
                let (sh, m) = shadow_chain(c, st, &t);
                f.push_str(&sh);
                pad += m;
            }
            _ => {
                let Some(p) = deco.and_then(|d| d.files.get(key)) else {
                    continue;
                };
                args.extend(["-loop", "1", "-framerate"].map(s));
                args.push(st.fps.arg());
                args.push("-t".into());
                args.push(f3(len));
                args.push("-i".into());
                args.push(p.to_string_lossy().into_owned());
                used += 1;
                let i = n + used;
                // 縁取り：先に絵のまわりを広げる（PNG は 100% の大きさ＋縁の太さ）
                let bp = if u == "stBorder" {
                    deco.and_then(|d| d.pads.get(key))
                        .copied()
                        .unwrap_or(0)
                        .max(0)
                } else {
                    0
                };
                if bp > 0 {
                    f.push_str(&format!(
                        ",format=rgba,pad=iw+{b2}:ih+{b2}:{bp}:{bp}:color=black@0",
                        b2 = 2 * bp
                    ));
                }
                // PNG は 100% の大きさ。シャドーの余白があれば、内側の大きさに合わせてから余白を付ける
                let (sz, padf) = if pad > 0 {
                    (
                        format!("=w=iw-{}:h=ih-{}", 2 * pad, 2 * pad),
                        format!(
                            ",pad=iw+{}:ih+{}:{pad}:{pad}:color=black@0",
                            2 * pad,
                            2 * pad
                        ),
                    )
                } else {
                    (String::new(), String::new())
                };
                if u == "stCrop" || u == "stMask" {
                    f.push_str(&format!(
                        ",format=rgba,split[{t}a][{t}b];[{t}b]alphaextract[{t}l];[{i}:v]format=gray[{t}m];[{t}m][{t}l]scale2ref{sz}[{t}q0][{t}r];[{t}q0]pad=iw+{p2}:ih+{p2}:{pad}:{pad}:color=black[{t}q];[{t}r][{t}q]blend=all_mode=multiply[{t}s];[{t}a][{t}s]alphamerge",
                        p2 = 2 * pad
                    ));
                    alpha = true;
                } else {
                    f.push_str(&format!(
                        ",format=rgba[{t}a];[{i}:v]format=rgba[{t}o];[{t}o][{t}a]scale2ref{sz}[{t}p0][{t}b];[{t}p0]format=rgba{padf}[{t}p];[{t}b][{t}p]overlay=format=auto:eof_action=repeat"
                    ));
                }
                pad += bp;
            }
        }
    }
    // リサイズ（付いていれば）：エフェクトのあと、拡大率の前に、横・縦の倍率で大きさを変える（画面のプレビューと同じ）
    let main = deco
        .map(|d| d.order.iter().any(|k| k == "rsz"))
        .unwrap_or(false);
    if main && c.rs_on.unwrap_or(0.0) >= 0.5 {
        let (sw, sh) = (
            (c.rs_w.unwrap_or(100.0) / 100.0).max(0.01),
            (c.rs_h.unwrap_or(100.0) / 100.0).max(0.01),
        );
        if (sw - 1.0).abs() > 1e-6 || (sh - 1.0).abs() > 1e-6 {
            f.push_str(&format!(
                ",scale=w='max(2,trunc(iw*{sw:.6}/2)*2)':h='max(2,trunc(ih*{sh:.6}/2)*2)'"
            ));
        }
    }
    (f, used)
}

/// 画像ループ：絵を 1/枚数 に縮めて（枚数＋1）×（枚数＋1）に敷き詰め、ずらしの分だけ回した位置から元の大きさに切り出す。
/// 端数で大きさがずれないよう、元の絵の大きさ（透明な絵）に合わせて置く（画面の geoUnit と同じ並べ方）
/// 調整レイヤーの範囲に形があるか（画面の adjShaped と同じ）
pub fn adj_shaped(c: &Clip) -> bool {
    let has = |k: &str| c.kf_of(k).is_some_and(|l| !l.is_empty());
    c.mask_i.unwrap_or(0.0) >= 0.5
        || c.mask_s.as_deref() == Some("ellipse")
        || adj_path(c)
        || c.mask_f.unwrap_or(0.0) > 0.0
        || c.rot.unwrap_or(0.0) != 0.0
        || has("rot")
        || has("maskW")
        || has("maskH")
}

/// 範囲の形がパス（点が 3 つ以上）か（画面の adjPath と同じ）
pub fn adj_path(c: &Clip) -> bool {
    c.mask_s.as_deref() == Some("path") && c.mask_p.len() >= 3
}

/// パスの境目からの距離（px。内側は負）の式。ld(3)・ld(4)：範囲の中での位置（px）、ld(5)・ld(6)：幅・高さの半分（px）。
/// ld(7) に辺までのいちばん近い距離、ld(8) に右へ伸ばした線が辺と交わる数（奇数なら内側）、ld(9) は計算の途中に使う
/// （画面の engine.ts の pathDist と同じ計算）
fn path_dist(p: &[[f64; 2]]) -> String {
    let mut e = String::from("st(7,1e9);st(8,0);");
    let n = p.len();
    for i in 0..n {
        let (a, b) = (p[i], p[(i + 1) % n]);
        let (ex, ey) = (b[0] - a[0], b[1] - a[1]);
        let (ax, ay) = (a[0], a[1]);
        // 辺の上でいちばん近い点の割合 ld(9)
        e += &format!(
            "st(9,clip(((ld(3)-({ax:.5})*ld(5))*({ex:.5})*ld(5)+(ld(4)-({ay:.5})*ld(6))*({ey:.5})*ld(6))/max(1e-9,({ex:.5})*({ex:.5})*ld(5)*ld(5)+({ey:.5})*({ey:.5})*ld(6)*ld(6)),0,1));st(7,min(ld(7),hypot(ld(3)-(({ax:.5})+ld(9)*({ex:.5}))*ld(5),ld(4)-(({ay:.5})+ld(9)*({ey:.5}))*ld(6))));"
        );
        // 横の線との交わり（縦に動かない辺は数えない）
        if ey.abs() > 1e-9 {
            let k = ex / ey;
            e += &format!(
                "st(8,ld(8)+if(not(eq(gt({ay:.5},ld(4)/ld(6)),gt({by:.5},ld(4)/ld(6)))),lt(ld(3)/ld(5),({ax:.5})+(ld(4)/ld(6)-({ay:.5}))*({k:.5}))));",
                by = b[1]
            );
        }
    }
    e + "ld(7)*(1-2*mod(ld(8),2))"
}

/// 範囲の形の透明度（0〜1）の geq の式。中心 x・y、幅・高さ（%）、回転（度）はキーフレームで動く。
/// 境目からの距離 d に対して clip(0.5 - d / ぼかし, 0, 1)
fn adj_alpha(c: &Clip, off: f64, h: u32) -> String {
    let e = |k: &str, fixed: f64| {
        crate::keyframes::expr(c.kf_of(k), fixed, off, c.kf_rep).replace("(t+", "(T+")
    };
    let (ex, ey) = (e("x", c.x.unwrap_or(0.0)), e("y", c.y.unwrap_or(0.0)));
    let (mw, mh) = (
        e("maskW", c.mask_w.unwrap_or(100.0)),
        e("maskH", c.mask_h.unwrap_or(100.0)),
    );
    let r = e("rot", c.rot.unwrap_or(0.0));
    let f = (c.mask_f.unwrap_or(0.0) * h as f64 / 1080.0).max(1.0);
    let pd;
    let d = if adj_path(c) {
        pd = path_dist(&c.mask_p);
        pd.as_str()
    } else if c.mask_s.as_deref() == Some("ellipse") {
        "(sqrt(ld(3)*ld(3)/(ld(5)*ld(5))+ld(4)*ld(4)/(ld(6)*ld(6)))-1)*min(ld(5),ld(6))"
    } else {
        "max(abs(ld(3))-ld(5),abs(ld(4))-ld(6))"
    };
    // 外側に掛けるときは逆にする
    let (inv, end) = if c.mask_i.unwrap_or(0.0) >= 0.5 {
        ("1-(", ")")
    } else {
        ("", "")
    };
    format!(
        "st(0,({r})*PI/180);st(1,X+0.5-(W/2+({ex})*W/100));st(2,Y+0.5-(H/2+({ey})*H/100));st(5,max(0.5,({mw})*W/200));st(6,max(0.5,({mh})*H/200));st(3,ld(1)*cos(ld(0))+ld(2)*sin(ld(0)));st(4,-ld(1)*sin(ld(0))+ld(2)*cos(ld(0)));{inv}clip(0.5-({d})/{f:.4},0,1){end}"
    )
}

/// #rrggbb → (r, g, b)
fn hex3(v: Option<&str>, def: (u8, u8, u8)) -> (u8, u8, u8) {
    let h = v.unwrap_or("").trim_start_matches('#');
    match u32::from_str_radix(h, 16) {
        Ok(x) if h.len() == 6 => ((x >> 16) as u8, (x >> 8) as u8, x as u8),
        _ => def,
    }
}

/// 単色化：明るさ（0.299R+0.587G+0.114B）× 色に、強さの分だけ寄せる（画面の fxExtra.ts と同じ 1 次式）
fn mono(c: &Clip, s: f64) -> String {
    let (r, g, b) = hex3(c.mo_c.as_deref(), (255, 255, 255));
    let row = |cc: u8, i: usize| {
        let k = s * cc as f64 / 255.0;
        let v = [k * 0.299, k * 0.587, k * 0.114];
        let mut v2 = v;
        v2[i] += 1.0 - s;
        (v2[0], v2[1], v2[2])
    };
    let (rr, rg, rb) = row(r, 0);
    let (gr, gg, gb) = row(g, 1);
    let (br, bg, bb) = row(b, 2);
    format!("colorchannelmixer=rr={rr:.5}:rg={rg:.5}:rb={rb:.5}:gr={gr:.5}:gg={gg:.5}:gb={gb:.5}:br={br:.5}:bg={bg:.5}:bb={bb:.5}")
}

/// 発光：ぼかした絵（透明度も）を強さ倍して足す
fn glow(c: &Clip, k: f64, t: &str) -> String {
    let s0 = c.gl_s.unwrap_or(0.0).clamp(0.0, 300.0) / 100.0;
    let sig = (c.gl_r.unwrap_or(20.0).max(1.0) * k / 2.0).max(0.5);
    format!(
        ",format=gbrap,split[{t}g1][{t}g2];[{t}g2]gblur=sigma={sig:.3}:planes=15,lutrgb=r='val*{s0:.4}':g='val*{s0:.4}':b='val*{s0:.4}':a='val*{s0:.4}',format=gbrap[{t}g3];[{t}g1][{t}g3]blend=all_mode=addition"
    )
}

/// フェード：クリップの頭からの時刻（t0 + t）で透明にする。フェードの間だけ geq を掛ける
pub fn fade_expr(c: &Clip, t0: f64) -> Option<String> {
    let (fi, fo, l) = (
        c.fd_i.unwrap_or(0.0).max(0.0),
        c.fd_o.unwrap_or(0.0).max(0.0),
        c.len(),
    );
    if fi <= 0.0 && fo <= 0.0 {
        return None;
    }
    let tt = format!("(T+{t0:.6})");
    let a_in = if fi > 0.0 {
        format!("clip({tt}/{fi:.4},0,1)")
    } else {
        "1".into()
    };
    let a_out = if fo > 0.0 {
        format!("clip(({l:.6}-{tt})/{fo:.4},0,1)")
    } else {
        "1".into()
    };
    let en = format!("lt(t+{t0:.6},{fi:.4})+gt(t+{t0:.6},{:.6})", l - fo);
    Some(format!(",format=rgba,geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='alpha(X,Y)*{a_in}*{a_out}':enable='{en}'"))
}

/// クロマキー：colorkey で透明度を作って元の透明度に掛け合わせ（blend の multiply）、despill で色かぶりを抑える。
/// 画面の core/chroma.ts と同じ計算
fn chroma_key(c: &Clip, t: &str) -> String {
    let hex = c
        .ck_c
        .as_deref()
        .unwrap_or("#00ff00")
        .trim_start_matches('#');
    let v = u32::from_str_radix(hex, 16)
        .ok()
        .filter(|_| hex.len() == 6)
        .unwrap_or(0x00ff00);
    let sim = (c.ck_t.unwrap_or(30.0) / 100.0).clamp(0.01, 1.0);
    let blend = (c.ck_b.unwrap_or(10.0) / 100.0).clamp(0.0, 1.0);
    let sp = (c.ck_sp.unwrap_or(50.0) / 100.0).clamp(0.0, 1.0);
    let blue = (v & 255) > ((v >> 8) & 255);
    let spill = if sp > 0.0 {
        if blue {
            format!(
                ",despill=type=blue:mix=0.5:expand=0:red=0:green=0:blue={:.4}",
                -sp
            )
        } else {
            format!(
                ",despill=type=green:mix=0.5:expand=0:red=0:green={:.4}:blue=0",
                -sp
            )
        }
    } else {
        String::new()
    };
    format!(
        ",format=rgba,split[{t}ka][{t}kb];[{t}kb]alphaextract[{t}kl];[{t}ka]colorkey=color=0x{v:06x}:similarity={sim:.4}:blend={blend:.4},split[{t}kc][{t}kd];[{t}kd]alphaextract[{t}km];[{t}kl][{t}km]blend=all_mode=multiply[{t}kn];[{t}kc]format=rgba{spill}[{t}ko];[{t}ko][{t}kn]alphamerge"
    )
}

fn image_loop(c: &Clip, t: &str) -> String {
    let n = c.lp_n.unwrap_or(2.0).round().clamp(1.0, 5.0) as usize;
    let m = n + 1;
    let (lx, ly) = (c.lp_x.unwrap_or(0.0) / 100.0, c.lp_y.unwrap_or(0.0) / 100.0);
    let row = (0..m).map(|i| format!("[{t}h{i}]")).collect::<String>();
    let col = (0..m).map(|i| format!("[{t}v{i}]")).collect::<String>();
    // 小さい絵の幅・高さ（T・U）は、敷き詰めた絵の幅・高さ（iw・ih）の 1/(枚数＋1)。ずらしは元の絵（T×枚数）に対する %
    let x = format!("mod(mod(-({lx:.6})*{n}*iw/{m},iw/{m})+iw/{m},iw/{m})");
    let y = format!("mod(mod(-({ly:.6})*{n}*ih/{m},ih/{m})+ih/{m},ih/{m})");
    format!(
        ",format=rgba,split[{t}base0][{t}src];[{t}base0]colorchannelmixer=aa=0[{t}base];[{t}src]scale=w='max(1,trunc(iw/{n}))':h='max(1,trunc(ih/{n}))',split={m}{row};{row}hstack=inputs={m},split={m}{col};{col}vstack=inputs={m},crop=w='iw*{n}/{m}':h='ih*{n}/{m}':x='{x}':y='{y}'[{t}tile0];[{t}tile0][{t}base]scale2ref[{t}tile][{t}base2];[{t}base2][{t}tile]overlay=0:0:format=auto"
    )
}

/// 放射ブラーで重ねる枚数（画面の RB_N と同じ）
const RB_N: usize = 12;
/// 放射ブラー：中心のまわりに少しずつ拡大した絵（i 枚目は 1＋量/200×i/(N−1) 倍）を平均する（画面の blurUnit と同じ）。
/// 拡大した絵は、元の絵の大きさに切り出してから scale2ref で大きさをそろえる
fn radial_blur(c: &Clip, pad: i64, t: &str) -> String {
    let a = c.rb_a.unwrap_or(0.0).clamp(0.0, 100.0) / 100.0;
    let (cx, cy) = (c.rb_x.unwrap_or(0.0) / 100.0, c.rb_y.unwrap_or(0.0) / 100.0);
    let mut v = vec![format!(
        "split={RB_N}[{t}r0]{}",
        (1..RB_N).map(|i| format!("[{t}c{i}]")).collect::<String>()
    )];
    for i in 1..RB_N {
        let s = 1.0 + a * 0.5 * i as f64 / (RB_N - 1) as f64;
        // 中心（px）：絵の真ん中から、余白を除いた大きさの rb% ずらす
        let px = format!("(iw/2+{cx:.5}*(iw-{p2}))", p2 = 2 * pad);
        let py = format!("(ih/2+{cy:.5}*(ih-{p2}))", p2 = 2 * pad);
        v.push(format!(
            "[{t}c{i}]crop=w='iw/{s:.6}':h='ih/{s:.6}':x='{px}*(1-1/{s:.6})':y='{py}*(1-1/{s:.6})'[{t}k{i}];[{t}k{i}][{t}r{}]scale2ref[{t}z{i}][{t}r{i}]",
            i - 1
        ));
    }
    v.push(format!(
        "[{t}r{}]{}mix=inputs={RB_N}",
        RB_N - 1,
        (1..RB_N).map(|i| format!("[{t}z{i}]")).collect::<String>()
    ));
    v.join(";")
}

/// レンズブラー：ずらした絵（真ん中＋半径の半分に 6 つ＋半径に 12 個）を平均する。端は外へ引き延ばす（画面の lbOffsets と同じ）
fn lens_blur(r: f64, t: &str) -> String {
    let mut o: Vec<(i64, i64)> = vec![(0, 0)];
    for (q, n) in [(0.5, 6), (1.0, 12)] {
        for i in 0..n {
            let a = i as f64 / n as f64 * std::f64::consts::TAU
                + if n == 6 {
                    std::f64::consts::PI / 6.0
                } else {
                    0.0
                };
            o.push((
                (a.cos() * r * q).round() as i64,
                (a.sin() * r * q).round() as i64,
            ));
        }
    }
    let p = o
        .iter()
        .map(|(x, y)| x.abs().max(y.abs()))
        .max()
        .unwrap_or(0)
        .max(1);
    let n = o.len();
    let mut v = vec![format!(
        "format=gbrp,pad=iw+{p2}:ih+{p2}:{p}:{p},fillborders=left={p}:right={p}:top={p}:bottom={p}:mode=smear,split={n}{}",
        (0..n).map(|i| format!("[{t}d{i}]")).collect::<String>(),
        p2 = 2 * p
    )];
    for (i, (dx, dy)) in o.iter().enumerate() {
        v.push(format!(
            "[{t}d{i}]crop=w=iw-{p2}:h=ih-{p2}:x={}:y={}[{t}e{i}]",
            p + dx,
            p + dy,
            p2 = 2 * p
        ));
    }
    v.push(format!(
        "{}mix=inputs={n}",
        (0..n).map(|i| format!("[{t}e{i}]")).collect::<String>()
    ));
    v.join(";")
}

/// シャドー：今の絵（透明なところを除いた形）から影を作り、下に置く（先頭に `,`）。絵は上下左右に m px 広がる（真ん中は変わらない）。
/// 余白の計算は画面の shadowPad（deco.ts）と同じ
fn shadow_chain(c: &Clip, st: &Settings, tag: &str) -> (String, i64) {
    let op = c.sh_op.unwrap_or(0.0).clamp(0.0, 100.0) / 100.0;
    if op <= 0.0 {
        return (String::new(), 0);
    }
    let k = st.height as f64 / 1080.0;
    let (dx, dy) = (
        (c.sh_x.unwrap_or(12.0) * k).round(),
        (c.sh_y.unwrap_or(12.0) * k).round(),
    );
    let sig = (c.sh_b.unwrap_or(16.0) * k / 2.0).max(0.0);
    let m = ((dx.abs().max(dy.abs()) + 3.0 * sig).ceil() as i64 + 2) / 2 * 2;
    let hex = c
        .sh_c
        .as_deref()
        .unwrap_or("#000000")
        .trim_start_matches('#');
    let v = u32::from_str_radix(hex, 16).unwrap_or(0);
    let (r, g, b) = (v >> 16 & 255, v >> 8 & 255, v & 255);
    let blur = if sig >= 0.1 {
        format!(",gblur=sigma={sig:.3}")
    } else {
        String::new()
    };
    let f = format!(
        ",format=rgba,split[{tag}a][{tag}b];[{tag}b]lutrgb=r={r}:g={g}:b={b},colorchannelmixer=aa={op:.3},pad=iw+{m2}:ih+{m2}:{px}:{py}:color=black@0{blur}[{tag}c];[{tag}a]pad=iw+{m2}:ih+{m2}:{m}:{m}:color=black@0[{tag}d];[{tag}c][{tag}d]overlay=format=auto",
        m2 = 2 * m,
        px = m as f64 + dx,
        py = m as f64 + dy,
    );
    (f, m)
}

/// 色補正とエフェクト（ぼかし・モザイク・周辺を暗く）のフィルター（先頭に `,`）。画面の大きさ 100% の絵に掛ける。
/// 大きさは 1080p の画面での px なので、書き出す高さに合わせる。どれも LGPL のフィルター
fn effects(c: &Clip, st: &Settings) -> String {
    let mut f = String::new();
    if let Some(file) = st.luts.get(&c.id) {
        f.push(',');
        f.push_str(&lut_filter(file));
    }
    let k = st.height as f64 / 1080.0;
    let blur = c.fx_blur.unwrap_or(0.0) * k;
    if blur >= 0.1 {
        f.push_str(&format!(",gblur=sigma={blur:.3}:steps=3"));
    }
    let mosaic = (c.fx_mosaic.unwrap_or(0.0) * k).round();
    if mosaic >= 2.0 {
        f.push_str(&format!(
            ",pixelize=width={mosaic}:height={mosaic}:mode=avg"
        ));
    }
    let vig = c.fx_vig.unwrap_or(0.0).clamp(0.0, 100.0);
    if vig >= 0.5 {
        let a = vig / 100.0 * std::f64::consts::FRAC_PI_2;
        f.push_str(&format!(
            ",format=gbrp,vignette=angle={a:.6}:dither=0,format=yuv420p"
        ));
    }
    f
}

/// キーフレームで動くクリップの映像：フレームごとに位置・拡大率・回転・不透明度を決め、
/// 同じ値が続くところをまとめて、それぞれを画面と同じ大きさの透明な画像に置き、つなげる。
/// （FFmpeg のフィルターは途中で絵の大きさが変わると正しく動かないので、大きさの変わる部分を分けて作る）
/// base は 100% の大きさの絵（出力の名前なし）、s0 は最初のフレームの素材の秒。canvas の入力の番号は n。
/// 返すのは、出力の名前のないフィルターの文と、足した入力の数
/// モーションブラーで 1 フレームを分ける数
const MB_SUB: u32 = 8;
/// モーションブラーで平均する副フレームの数（1 ならぶらさない）。キーフレームで位置・拡大率・回転が動くときだけ
fn mb_count(c: &Clip) -> u32 {
    let a = c.mb.unwrap_or(0.0).clamp(0.0, 360.0);
    let moving = c.kf.as_ref().is_some_and(|k| {
        ["x", "y", "scale", "rot"]
            .iter()
            .any(|p| k.get(*p).is_some_and(|l| l.len() > 1))
    });
    if a <= 0.0 || !moving {
        return 1;
    }
    ((MB_SUB as f64 * a / 360.0).round() as u32).clamp(1, MB_SUB)
}

fn anim_chain(
    c: &Clip,
    base: &str,
    s0: f64,
    len: f64,
    n: usize,
    st: &Settings,
    args: &mut Vec<String>,
) -> (String, usize) {
    let (w, h) = (st.width as f64, st.height as f64);
    // モーションブラー：1 フレームを MB_SUB に分けた時刻で作り、シャッター角の分（nb 枚）を平均して、1 フレームに 1 枚を残す。
    // フレーム i は、副フレーム i*MB_SUB .. i*MB_SUB+nb-1（時刻はフレームの時刻を中心に並ぶ）。画面（engine.ts の mbDraw）と同じ
    let nb = mb_count(c);
    let sub: u32 = if nb > 1 { MB_SUB } else { 1 };
    let fps = Fps {
        num: st.fps.num * sub,
        den: st.fps.den,
    };
    let off = (nb as f64 - 1.0) / 2.0;
    let frames = ((len * fps.value()).ceil() as u64).max(1);
    // 透明な画面（フレームごとに置く台）
    args.extend(["-f", "lavfi", "-i"].map(s));
    args.push(format!(
        "color=c=black@0.0:s={}x{}:r={}:d={},format=rgba",
        st.width,
        st.height,
        fps.arg(),
        f3(len)
    ));
    let base = if sub > 1 {
        format!("{base},fps={}", fps.arg())
    } else {
        base.to_string()
    };
    let base = base.as_str();
    // 値が同じフレームをまとめる（位置は 0.05px、拡大率は 0.0001、回転は 0.01°、不透明度は 0.1% まで同じなら同じ）
    let key = |m: [f64; 5]| {
        [
            (m[0] / 100.0 * w * 20.0).round() as i64,
            (m[1] / 100.0 * h * 20.0).round() as i64,
            (m[2] * 100.0).round() as i64,
            (m[3] * 100.0).round() as i64,
            (m[4] * 10.0).round() as i64,
        ]
    };
    let mut groups: Vec<(u64, u64, [f64; 5])> = vec![];
    for i in 0..frames {
        let m = c.motion_at(s0 + (i as f64 - off) / fps.value());
        match groups.last_mut() {
            Some(g) if key(g.2) == key(m) => g.1 = i + 1,
            _ => groups.push((i, i + 1, m)),
        }
    }
    let g = groups.len();
    let tag = format!("a{n}");
    let mut parts = vec![format!(
        "{base},split={g}{}",
        (0..g).map(|i| format!("[{tag}s{i}]")).collect::<String>()
    )];
    parts.push(format!(
        "[{n}:v]setsar=1,split={g}{}",
        (0..g).map(|i| format!("[{tag}c{i}]")).collect::<String>()
    ));
    for (i, (a, b, m)) in groups.iter().enumerate() {
        let trim = if i + 1 == g {
            format!("trim=start_frame={a}")
        } else {
            format!("trim=start_frame={a}:end_frame={b}")
        };
        let sc = (m[2] / 100.0).max(0.0);
        let mut f = format!(
            "[{tag}s{i}]{trim},setpts=PTS-STARTPTS,scale=w='max(2,trunc(iw*{sc:.6}/2)*2)':h='max(2,trunc(ih*{sc:.6}/2)*2)',format=rgba"
        );
        if m[3] != 0.0 {
            let r = format!("{:.6}", m[3].to_radians());
            f.push_str(&format!(",rotate=a={r}:ow=rotw({r}):oh=roth({r}):c=none"));
        }
        let op = (m[4] / 100.0).clamp(0.0, 1.0);
        if op < 1.0 {
            f.push_str(&format!(",colorchannelmixer=aa={op:.3}"));
        }
        parts.push(format!("{f}[{tag}l{i}]"));
        parts.push(format!(
            "[{tag}c{i}]{trim},setpts=PTS-STARTPTS[{tag}b{i}];[{tag}b{i}][{tag}l{i}]overlay=x=(main_w-overlay_w)/2+({}):y=(main_h-overlay_h)/2+({}):format=auto:shortest=1,setsar=1[{tag}o{i}]",
            f3(m[0] / 100.0 * w),
            f3(m[1] / 100.0 * h)
        ));
    }
    // つなげたあとの時刻は、フレームの番号から付け直す（1 フレームだけの部分は長さが分からないため）
    let blur = if nb > 1 {
        // 透明なところも含めて正しく平均するため、色に不透明度を掛けてから混ぜる
        format!(
            ",premultiply=inplace=1,tmix=frames={nb},unpremultiply=inplace=1,select='eq(mod(n,{sub}),{})',setpts=N/({})/TB",
            nb - 1,
            st.fps.arg()
        )
    } else {
        String::new()
    };
    parts.push(format!(
        "{}concat=n={g}:v=1:a=0,setpts=N/({})/TB,format=rgba{blur}",
        (0..g).map(|i| format!("[{tag}o{i}]")).collect::<String>(),
        fps.arg()
    ));
    (parts.join(";"), 1)
}

/// 色補正の LUT を引くフィルター。file は作業用フォルダーの中の名前（英数字・`.`・`_` だけにする）。
/// プレビュー（WebGL の 3D テクスチャ）と同じ 3 次元の直線補間
fn lut_filter(file: &str) -> String {
    let safe: String = file
        .chars()
        .filter(|ch| ch.is_ascii_alphanumeric() || *ch == '.' || *ch == '_')
        .collect();
    format!("format=gbrp,lut3d=file={safe}:interp=trilinear,format=yuv420p")
}

/// 音量とフェード（直線）。off は、取り出した音声の頭がクリップの頭から何秒後か（範囲で頭を切ったとき）
/// 再生速度に合わせて、映像の時刻を縮める・伸ばす
fn setpts(r: f64) -> String {
    if (r - 1.0).abs() < 1e-9 {
        "setpts=PTS-STARTPTS".into()
    } else {
        format!("setpts=(PTS-STARTPTS)/{r:.6}")
    }
}
/// 再生速度に合わせて、音の高さを変えずに速さを変える（atempo は 1 つで 0.5〜100 倍。遅いときは重ねる）
fn atempo(r: f64) -> String {
    if (r - 1.0).abs() < 1e-9 {
        return String::new();
    }
    let mut out = String::new();
    let mut k = r;
    while k < 0.5 {
        out.push_str("atempo=0.5,");
        k /= 0.5;
    }
    out.push_str(&format!("atempo={k:.6},"));
    out
}
fn volume_filter(c: &Clip, gain: f64, off: f64) -> String {
    let (fi, fo) = c.fades();
    if fi <= 0.0 && fo <= 0.0 {
        return format!("volume={gain:.4}");
    }
    let lt = format!("(t+{off:.4})");
    let mut e = format!("{gain:.4}");
    if fi > 0.0 {
        e.push_str(&format!("*min(1,max(0,{lt}/{fi:.4}))"));
    }
    if fo > 0.0 {
        e.push_str(&format!("*min(1,max(0,({:.4}-{lt})/{fo:.4}))", c.len()));
    }
    format!("volume='{e}':eval=frame")
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::{Track, TrackKind};

    /// パスの範囲：点が 3 つ以上で形になり、geq の式に辺ごとの距離と交わりの数が入る
    #[test]
    fn path_mask_expression() {
        let mut c: Clip = serde_json::from_value(serde_json::json!({
            "id": "a", "tr": "V2", "type": "adj", "start": 0.0, "in": 0.0, "out": 2.0,
            "maskW": 40.0, "maskH": 50.0, "maskS": "path",
            "maskP": [[-1.0, 1.0], [1.0, 1.0], [0.0, -1.0]]
        }))
        .unwrap();
        assert!(adj_path(&c) && adj_shaped(&c));
        let a = adj_alpha(&c, 0.0, 1080);
        assert_eq!(a.matches("hypot(").count(), 3);
        // 横の辺（-1,1 → 1,1）は交わりを数えない
        assert_eq!(a.matches("st(8,ld(8)+").count(), 2);
        if std::env::var("PRINT_GEQ").is_ok() {
            println!("GEQ={a}");
        }
        c.mask_p.truncate(2);
        assert!(!adj_path(&c));
    }

    /// トランジションのオブジェクトの A・B（画面の transObj.test.ts と同じ）
    #[test]
    fn hardware_encoder_args() {
        let f = Fps { num: 30, den: 1 };
        let j = encoder_args("h264_nvenc", 8_000_000, f).join(" ");
        assert!(
            j.starts_with("-c:v h264_nvenc -preset p4 -b:v 8000000"),
            "{j}"
        );
        let j = encoder_args("h264_amf", 8_000_000, f).join(" ");
        assert!(j.contains("-quality speed"), "{j}");
        let j = encoder_args("h264_qsv", 8_000_000, f).join(" ");
        assert!(j.contains("-c:v h264_qsv -preset veryfast"), "{j}");
        assert!(HW_H264.iter().all(|e| !H264_ENCODERS.contains(e)));
    }

    #[test]
    fn trans_view_rules() {
        let c = |start: f64, i: f64, o: f64| Clip {
            start,
            src_in: i,
            src_out: o,
            ..Default::default()
        };
        let (x, y, z) = (c(0.0, 2.0, 7.0), c(5.0, 10.0, 14.0), c(4.5, 0.0, 1.0));
        let a = trans_view(&x, 4.0, 6.0, false).unwrap();
        assert_eq!((a.start, a.src_in, a.src_out), (0.0, 2.0, 8.0));
        assert!(trans_view(&x, 4.0, 6.0, true).is_none());
        assert!(trans_view(&y, 4.0, 6.0, false).is_none());
        let b = trans_view(&y, 4.0, 6.0, true).unwrap();
        assert_eq!((b.start, b.src_in, b.src_out), (4.0, 9.0, 14.0));
        assert!(
            trans_view(&z, 4.0, 6.0, false).is_none() && trans_view(&z, 4.0, 6.0, true).is_none()
        );
        // e ちょうどに始まるものは B、s ちょうどに終わるものは A ではない
        let e = trans_view(&c(6.0, 3.0, 8.0), 4.0, 6.0, true).unwrap();
        assert_eq!((e.start, e.src_in), (4.0, 1.0));
        assert!(trans_view(&c(0.0, 0.0, 4.0), 4.0, 6.0, false).is_none());
    }

    /// クロマキー：FFmpeg（colorkey・despill）の結果が、画面の core/chroma.ts の値（chroma.test.ts と同じ）と合う
    #[test]
    fn chroma_vectors() {
        let run = |c: &Clip, px: &[u8]| -> Option<Vec<u8>> {
            let dir = std::env::temp_dir().join(format!("mk-chroma-{}", std::process::id()));
            std::fs::create_dir_all(&dir).ok()?;
            let inp = dir.join("in.rgba");
            std::fs::write(&inp, px).ok()?;
            let out = std::process::Command::new("ffmpeg")
                .args(["-v", "error", "-f", "rawvideo", "-pix_fmt", "rgba", "-s"])
                .arg(format!("{}x1", px.len() / 4))
                .arg("-i")
                .arg(&inp)
                .arg("-filter_complex")
                .arg(format!("[0:v]null{}", chroma_key(c, "t")))
                .args(["-f", "rawvideo", "-pix_fmt", "rgba", "-"])
                .output()
                .ok()?;
            assert!(
                out.status.success(),
                "{}",
                String::from_utf8_lossy(&out.stderr)
            );
            Some(out.stdout)
        };
        let c = Clip {
            ck_on: Some(1.0),
            ck_c: Some("#00ff00".into()),
            ck_t: Some(30.0),
            ck_b: Some(10.0),
            ck_sp: Some(50.0),
            ..Default::default()
        };
        let Some(o) = run(
            &c,
            &[
                0, 255, 0, 255, 255, 0, 0, 255, 40, 200, 60, 255, 0, 255, 0, 128,
            ],
        ) else {
            return;
        };
        assert_eq!(o[3], 0, "{o:?}");
        assert_eq!((o[4], o[7]), (255, 255), "{o:?}");
        assert_eq!(o[11], 0, "{o:?}");
        assert!((o[9] as i32 - 125).abs() <= 1, "{o:?}");
        assert_eq!(o[15], 0, "{o:?}");
        let b = Clip {
            ck_on: Some(1.0),
            ck_c: Some("#0000ff".into()),
            ck_t: Some(30.0),
            ck_b: Some(20.0),
            ck_sp: Some(0.0),
            ..Default::default()
        };
        let o = run(&b, &[100, 100, 255, 255, 100, 100, 255, 128]).unwrap();
        assert!((o[3] as i32 - 25).abs() <= 1, "{o:?}");
        assert_eq!(o[2], 255, "{o:?}");
        assert!((o[7] as i32 - 13).abs() <= 1, "{o:?}");
    }

    fn media(id: &str, k: &str, path: Option<&str>) -> Media {
        Media {
            id: id.into(),
            n: id.into(),
            k: k.into(),
            d: 60.0,
            file: path.is_some() as u8,
            path: path.map(String::from),
            col: vec!["#3b5f86".into()],
            ..Default::default()
        }
    }
    fn clip(
        id: &str,
        tr: &str,
        m: Option<&str>,
        kind: ClipType,
        start: f64,
        a: f64,
        b: f64,
    ) -> Clip {
        Clip {
            id: id.into(),
            tr: tr.into(),
            kind,
            m: m.map(String::from),
            start,
            src_in: a,
            src_out: b,
            ..Default::default()
        }
    }
    fn tracks() -> Vec<Track> {
        ["V2", "V1"]
            .iter()
            .map(|i| Track {
                id: (*i).into(),
                kind: TrackKind::Video,
                h: 40.0,
                ..Default::default()
            })
            .chain(["A1", "A2"].iter().map(|i| Track {
                id: (*i).into(),
                kind: TrackKind::Audio,
                h: 40.0,
                ..Default::default()
            }))
            .collect()
    }
    fn settings(from: f64, to: f64) -> Settings {
        Settings {
            width: 1280,
            height: 720,
            fps: Fps::parse("30 fps"),
            from,
            to,
            audio_only: false,
            video_bitrate: 4_000_000,
            audio_bitrate: 192_000,
            audio_rate: 48_000,
            luts: HashMap::new(),
            decos: HashMap::new(),
            mask_dir: Default::default(),
            audio_pcm: None,
        }
    }
    /// テスト用：ファイルがあることにする（実在するパス）
    fn exe() -> String {
        std::env::current_exe()
            .unwrap()
            .to_string_lossy()
            .into_owned()
    }

    #[test]
    fn fps_parsing_and_frames() {
        let f = Fps::parse("29.97 fps");
        assert_eq!(f.arg(), "30000/1001");
        assert_eq!(f.frame(1.0), 30);
        assert_eq!(f.frame(10.0), 300);
        assert_eq!(Fps::parse("60").arg(), "60");
    }

    #[test]
    fn speed_reads_more_media_and_retimes() {
        let x = exe();
        let mut c = clip("c1", "V1", Some("v"), ClipType::Media, 0.0, 0.0, 5.0);
        c.ms = Some(10.0);
        c.rate = Some(2.0);
        let p = Project {
            v: 2,
            media: vec![media("v", "映像", Some(&x))],
            tracks: tracks(),
            clips: vec![c],
            ..Default::default()
        };
        let pl = plan(
            &p,
            &[],
            &settings(0.0, 5.0),
            Path::new("/w"),
            Path::new("/o.mp4"),
            "libx264",
        )
        .unwrap();
        let all: Vec<String> = pl
            .steps
            .iter()
            .filter_map(|s| match s {
                Step::Video { args, .. } | Step::Audio { args, .. } => Some(args.join(" ")),
                _ => None,
            })
            .collect();
        let j = all.join("\n");
        // 区間の長さ（5 秒、余り 1 秒）の 2 倍の素材を、素材の 10 秒から読む
        assert!(j.contains("-ss 10.000 -t 12.000 -i"), "{j}");
        assert!(j.contains("setpts=(PTS-STARTPTS)/2.000000"), "{j}");
        assert_eq!(atempo(2.0), "atempo=2.000000,");
        assert!(atempo(0.2).starts_with("atempo=0.5,atempo=0.5,atempo=0.8"));
    }

    #[test]
    fn segments_follow_cuts_and_titles() {
        let x = exe();
        let p = Project {
            v: 2,
            media: vec![media("v", "映像", Some(&x))],
            tracks: tracks(),
            clips: vec![
                clip("c1", "V1", Some("v"), ClipType::Media, 0.0, 10.0, 15.0),
                clip("c2", "V1", Some("v"), ClipType::Media, 5.0, 30.0, 40.0),
                clip("t", "V2", None, ClipType::Title, 3.0, 0.0, 4.0),
            ],
            ..Default::default()
        };
        let titles = vec![TitleImage {
            clip: "t".into(),
            path: "/tmp/t.png".into(),
            scroll: false,
            anim_in: None,
            anim_out: None,
        }];
        let pl = plan(
            &p,
            &titles,
            &settings(0.0, 15.0),
            Path::new("/w"),
            Path::new("/o.mp4"),
            "libx264",
        )
        .unwrap();
        // 音声・区間（0-3, 3-5, 5-7, 7-15）・つなぐ
        let segs: Vec<u64> = pl
            .steps
            .iter()
            .filter_map(|s| {
                if let Step::Video { frames, .. } = s {
                    Some(*frames)
                } else {
                    None
                }
            })
            .collect();
        assert_eq!(segs, vec![90, 60, 60, 240]);
        assert_eq!(pl.frames, 450);
        // 2つ目の区間（3〜5 秒）：c1 の素材 13 秒から、テロップを重ねる
        let Step::Video { args, .. } = &pl.steps[2] else {
            panic!()
        };
        let j = args.join(" ");
        assert!(j.contains("-ss 13.000 -t 3.000 -i"), "{j}");
        assert!(
            j.contains("/tmp/t.png") && j.contains("overlay=x=0:y=0"),
            "{j}"
        );
        assert!(
            j.contains("-frames:v 60") && j.contains("-c:v libx264"),
            "{j}"
        );
        // 4つ目の区間（7〜15 秒）：c2 の素材 32 秒から
        let Step::Video { args, .. } = &pl.steps[4] else {
            panic!()
        };
        assert!(args.join(" ").contains("-ss 32.000 -t 9.000"));
        let Step::Mux { list_text, .. } = pl.steps.last().unwrap() else {
            panic!()
        };
        assert_eq!(list_text.lines().count(), 4);
    }

    #[test]
    fn range_trims_clips_and_audio_is_mixed_in_place() {
        let x = exe();
        let p = Project {
            v: 2,
            media: vec![
                media("v", "映像", Some(&x)),
                media("bgm", "音声", Some(&x)),
                media("smp", "映像", None),
            ],
            tracks: tracks(),
            clips: vec![
                Clip {
                    vol: Some(-6.0),
                    ..clip("a1", "A1", Some("v"), ClipType::Media, 2.0, 0.0, 10.0)
                },
                clip("bg", "A2", Some("bgm"), ClipType::Media, 0.0, 0.0, 30.0),
                clip("s", "A2", Some("smp"), ClipType::Media, 30.0, 0.0, 5.0),
            ],
            ..Default::default()
        };
        let pl = plan(
            &p,
            &[],
            &settings(5.0, 20.0),
            Path::new("/w"),
            Path::new("/o.mp4"),
            "libx264",
        )
        .unwrap();
        let Step::Audio { args, seconds, .. } = &pl.steps[0] else {
            panic!()
        };
        let j = args.join(" ");
        assert!((seconds - 15.0).abs() < 1e-9);
        // a1：範囲の頭（5 秒）は素材の 3 秒、7 秒ぶん。音量 -6 dB
        assert!(j.contains("-ss 3.000 -t 7.000"), "{j}");
        assert!(
            j.contains("volume=0.5012") && j.contains("adelay=0:all=1"),
            "{j}"
        );
        // BGM：素材の 5 秒から 15 秒ぶん
        assert!(j.contains("-ss 5.000 -t 15.000"), "{j}");
        assert!(
            j.contains("amix=inputs=2:normalize=0") && j.contains("apad=whole_dur=15.000"),
            "{j}"
        );
        // 見本の素材（ファイルなし）は音声に入れない
        assert_eq!(j.matches(" -i ").count(), 2);
    }

    #[test]
    fn transforms_samples_and_adjustment() {
        let x = exe();
        let p = Project {
            v: 2,
            media: vec![media("v", "映像", Some(&x)), media("smp", "映像", None)],
            tracks: tracks(),
            clips: vec![
                clip("s", "V1", Some("smp"), ClipType::Media, 0.0, 0.0, 4.0),
                Clip {
                    scale: Some(50.0),
                    x: Some(25.0),
                    rot: Some(90.0),
                    op: Some(50.0),
                    ..clip("p", "V2", Some("v"), ClipType::Media, 0.0, 0.0, 4.0)
                },
                clip("adj", "V2", None, ClipType::Adj, 4.0, 0.0, 2.0),
            ],
            ..Default::default()
        };
        let pl = plan(
            &p,
            &[],
            &settings(0.0, 4.0),
            Path::new("/w"),
            Path::new("/o.mp4"),
            "h264_mf",
        )
        .unwrap();
        let Step::Video { args, .. } = &pl.steps[1] else {
            panic!()
        };
        let j = args.join(" ");
        assert!(j.contains("color=c=0x3b5f86:s=1280x720"), "{j}");
        assert!(
            j.contains("scale=w=640:h=360")
                && j.contains("rotate=a=1.570796")
                && j.contains("colorchannelmixer=aa=0.500"),
            "{j}"
        );
        assert!(
            j.contains("overlay=x=(main_w-overlay_w)/2+(320.000)"),
            "{j}"
        );
        assert!(
            j.contains("-c:v h264_mf -b:v 4000000 -rate_control cbr"),
            "{j}"
        );
        assert!(!j.contains("lut3d"), "色補正の LUT がない");
        // 4〜6 秒：調整レイヤー（GPL の eq ではなく、画面が作った LUT を lut3d で）。素材のクリップにも LUT
        let mut st = settings(0.0, 6.0);
        st.luts.insert("adj".into(), "lut000.cube".into());
        st.luts.insert("p".into(), "lut001.cube".into());
        let pl = plan(
            &p,
            &[],
            &st,
            Path::new("/w"),
            Path::new("/o.mp4"),
            "h264_mf",
        )
        .unwrap();
        let Step::Video { args, .. } = &pl.steps[2] else {
            panic!("区間がない")
        };
        let j = args.join(" ");
        assert!(
            j.contains("lut3d=file=lut000.cube:interp=trilinear") && !j.contains("eq="),
            "{j}"
        );
        let Step::Video { args, .. } = &pl.steps[1] else {
            panic!()
        };
        let j = args.join(" ");
        assert!(
            j.contains("setsar=1,format=gbrp,lut3d=file=lut001.cube:interp=trilinear"),
            "{j}"
        );
    }

    #[test]
    fn missing_files_and_hidden_tracks() {
        let p = Project {
            v: 2,
            media: vec![media("gone", "映像", Some("/nope/gone.mp4"))],
            tracks: tracks(),
            clips: vec![clip(
                "c",
                "V1",
                Some("gone"),
                ClipType::Media,
                0.0,
                0.0,
                4.0,
            )],
            ..Default::default()
        };
        let e = plan(
            &p,
            &[],
            &settings(0.0, 4.0),
            Path::new("/w"),
            Path::new("/o.mp4"),
            "libx264",
        )
        .unwrap_err();
        assert!(e.contains("gone"));
        assert!(plan(
            &p,
            &[],
            &settings(3.0, 3.0),
            Path::new("/w"),
            Path::new("/o.mp4"),
            "libx264"
        )
        .is_err());
    }

    #[test]
    fn audio_sample_rate_follows_the_project() {
        let p = Project {
            v: 2,
            tracks: tracks(),
            ..Default::default()
        };
        let st = Settings {
            audio_only: true,
            audio_rate: 44_100,
            ..settings(0.0, 3.0)
        };
        let pl = plan(
            &p,
            &[],
            &st,
            Path::new("/w"),
            Path::new("/o.m4a"),
            "libx264",
        )
        .unwrap();
        let Step::Audio { args, .. } = &pl.steps[0] else {
            panic!()
        };
        assert!(args.join(" ").contains("anullsrc=r=44100"));
    }

    #[test]
    fn engine_audio_is_only_encoded() {
        let p = Project {
            v: 2,
            tracks: tracks(),
            ..Default::default()
        };
        let st = Settings {
            audio_pcm: Some(PathBuf::from("/w/mix.f32")),
            audio_rate: 44_100,
            ..settings(0.0, 3.0)
        };
        let pl = plan(
            &p,
            &[],
            &st,
            Path::new("/w"),
            Path::new("/o.mp4"),
            "libx264",
        )
        .unwrap();
        let Step::Audio { args, .. } = &pl.steps[0] else {
            panic!()
        };
        let j = args.join(" ");
        assert!(
            j.contains("-f f32le -ar 48000 -ac 2 -i /w/mix.f32 -vn -ar 44100 -c:a aac"),
            "{j}"
        );
        assert!(!j.contains("amix"));
        assert_eq!(st.audio_range(), (0.0, 3.0));
    }

    #[test]
    fn audio_only_writes_the_output_directly() {
        let p = Project {
            v: 2,
            tracks: tracks(),
            ..Default::default()
        };
        let st = Settings {
            audio_only: true,
            ..settings(0.0, 3.0)
        };
        let pl = plan(
            &p,
            &[],
            &st,
            Path::new("/w"),
            Path::new("/o.m4a"),
            "libx264",
        )
        .unwrap();
        assert_eq!(pl.steps.len(), 1);
        let Step::Audio { args, output, .. } = &pl.steps[0] else {
            panic!()
        };
        assert_eq!(output, Path::new("/o.m4a"));
        assert!(args.join(" ").contains("anullsrc"));
    }

    #[test]
    fn fades_become_a_volume_expression() {
        let mut c = clip("a", "A1", Some("v"), ClipType::Media, 0.0, 0.0, 10.0);
        assert_eq!(volume_filter(&c, 1.0, 0.0), "volume=1.0000");
        c.fin = Some(2.0);
        c.fout = Some(1.0);
        let f = volume_filter(&c, 0.5, 3.0);
        assert!(
            f.starts_with("volume='0.5000*min(1,max(0,(t+3.0000)/2.0000))"),
            "{f}"
        );
        assert!(
            f.contains("*min(1,max(0,(10.0000-(t+3.0000))/1.0000))':eval=frame"),
            "{f}"
        );
        // 足してクリップより長いフェードは縮める
        c.fin = Some(8.0);
        c.fout = Some(8.0);
        assert_eq!(c.fades(), (5.0, 5.0));
    }

    #[test]
    fn transitions_split_the_window_and_use_xfade() {
        let x = exe();
        let mut b = clip("b", "V1", Some("v"), ClipType::Media, 4.0, 0.0, 4.0);
        b.xin = Some(crate::model::Transition {
            k: "wipeleft".into(),
            d: 1.0,
        });
        let p = Project {
            v: 2,
            media: vec![media("v", "映像", Some(&x))],
            tracks: tracks(),
            clips: vec![
                clip("a", "V1", Some("v"), ClipType::Media, 0.0, 2.0, 6.0),
                b,
            ],
            ..Default::default()
        };
        let pl = plan(
            &p,
            &[],
            &settings(0.0, 8.0),
            Path::new("/w"),
            Path::new("/o.mp4"),
            "libx264",
        )
        .unwrap();
        let vids: Vec<String> = pl
            .steps
            .iter()
            .filter_map(|s| match s {
                Step::Video { args, .. } => Some(args.join(" ")),
                _ => None,
            })
            .collect();
        // 0〜3.5・3.5〜4・4〜4.5・4.5〜8 の 4 つ
        assert_eq!(vids.len(), 4, "{vids:?}");
        assert!(!vids[0].contains("xfade"));
        // 後ろのクリップは素材の頭より 0.5 秒前から：頭で止めた絵を足す
        assert!(
            vids[1].contains("xfade=transition=wipeleft:duration=1.000:offset=0,trim=start=0.000"),
            "{}",
            vids[1]
        );
        assert!(
            vids[1].contains("tpad=start_mode=clone:start_duration=0.500"),
            "{}",
            vids[1]
        );
        assert!(vids[2].contains("trim=start=0.500"), "{}", vids[2]);
        assert!(!vids[3].contains("xfade"));
        // 知らない種類は無視する
        let mut q = p.clone();
        q.clips[1].xin.as_mut().unwrap().k = "nope".into();
        assert!(pairs(&q, &["V1"]).is_empty());
    }

    #[test]
    fn animated_titles_and_effects() {
        use crate::keyframes::Kf;
        let x = exe();
        let mut kf = std::collections::BTreeMap::new();
        kf.insert(
            "op".to_string(),
            vec![
                Kf {
                    t: 0.0,
                    v: 0.0,
                    e: None,
                },
                Kf {
                    t: 1.0,
                    v: 100.0,
                    e: None,
                },
            ],
        );
        let p = Project {
            v: 2,
            media: vec![media("v", "映像", Some(&x))],
            tracks: tracks(),
            clips: vec![
                Clip {
                    fx_blur: Some(3.0),
                    fx_mosaic: Some(20.0),
                    fx_vig: Some(50.0),
                    scale: Some(50.0),
                    ..clip("p", "V1", Some("v"), ClipType::Media, 0.0, 0.0, 4.0)
                },
                Clip {
                    kf: Some(kf),
                    ..clip("t", "V2", None, ClipType::Title, 0.0, 0.0, 4.0)
                },
            ],
            ..Default::default()
        };
        let titles = [TitleImage {
            clip: "t".into(),
            path: PathBuf::from("/w/t.png"),
            scroll: false,
            anim_in: None,
            anim_out: None,
        }];
        let pl = plan(
            &p,
            &titles,
            &settings(0.0, 4.0),
            Path::new("/w"),
            Path::new("/o.mp4"),
            "libx264",
        )
        .unwrap();
        // キーフレームのあるクリップは 2 秒ごとに区間を分ける（0〜2・2〜4）
        let vids: Vec<String> = pl
            .steps
            .iter()
            .filter_map(|s| match s {
                Step::Video { args, .. } => Some(args.join(" ")),
                _ => None,
            })
            .collect();
        assert_eq!(vids.len(), 2);
        let j = &vids[0];
        // エフェクトは 100% の大きさで掛けてから縮める（720p なので 1080p の値の 2/3）
        assert!(
            j.contains("setsar=1,gblur=sigma=2.000:steps=3,pixelize=width=13:height=13:mode=avg,format=gbrp,vignette=angle=0.785398:dither=0,format=yuv420p,scale=w='max(2,trunc(iw*0.500000/2)*2)'"),
            "{j}"
        );
        // テロップの不透明度は、フレームごとに変わる（0〜1 秒は 30 通り、そのあとは 1 つ）
        assert!(j.contains("concat=n=31:v=1:a=0"), "{j}");
        assert!(
            j.contains("colorchannelmixer=aa=0.000") && j.contains("colorchannelmixer=aa=0.967"),
            "{j}"
        );
        // 2〜4 秒の区間は動かないので 1 つ
        assert!(vids[1].contains("concat=n=1:v=1:a=0"), "{}", vids[1]);
    }

    #[test]
    fn same_effect_twice() {
        let x = exe();
        let p = Project {
            v: 2,
            media: vec![media("v", "映像", Some(&x))],
            tracks: tracks(),
            clips: vec![Clip {
                sh_op: Some(50.0),
                ..clip("p", "V1", Some("v"), ClipType::Media, 0.0, 0.0, 2.0)
            }],
            ..Default::default()
        };
        let mut st = settings(0.0, 2.0);
        let mut extra = HashMap::new();
        extra.insert(
            "stShadow~2".to_string(),
            Clip {
                sh_op: Some(80.0),
                sh_c: Some("#ff0000".into()),
                ..Default::default()
            },
        );
        st.decos.insert(
            "p".into(),
            Deco {
                order: vec!["stShadow".into(), "stShadow~2".into()],
                files: HashMap::new(),
                extra,
                ..Default::default()
            },
        );
        let pl = plan(
            &p,
            &[],
            &st,
            Path::new("/w"),
            Path::new("/o.mp4"),
            "libx264",
        )
        .unwrap();
        let Step::Video { args, .. } = &pl.steps[1] else {
            panic!()
        };
        let j = args.join(" ");
        assert!(
            j.contains("lutrgb=r=0:g=0:b=0,colorchannelmixer=aa=0.500"),
            "{j}"
        );
        assert!(
            j.contains("lutrgb=r=255:g=0:b=0,colorchannelmixer=aa=0.800"),
            "{j}"
        );
    }
}
