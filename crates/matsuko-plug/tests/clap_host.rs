//! 試験用の CLAP プラグイン（crates/matsuko-testplug）を作って、実際に開いて確かめる
use matsuko_plug::clap::{scan, Plugin};
use std::path::PathBuf;
use std::process::Command;
use std::sync::OnceLock;

/// 試験用のプラグインを作り（同じ target を使うと、動いている cargo と取り合うので別の場所に）、.clap の名前で置く
fn plugin() -> PathBuf {
    static P: OnceLock<PathBuf> = OnceLock::new();
    P.get_or_init(|| {
        let root = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../..");
        let tdir = root.join("target").join("testplug");
        let st = Command::new(env!("CARGO"))
            .args(["build", "-q", "-p", "matsuko-testplug", "--target-dir"])
            .arg(&tdir)
            .current_dir(&root)
            .status()
            .expect("cargo を起動できません");
        assert!(st.success());
        let name = if cfg!(windows) {
            "matsuko_testplug.dll"
        } else if cfg!(target_os = "macos") {
            "libmatsuko_testplug.dylib"
        } else {
            "libmatsuko_testplug.so"
        };
        let dst = tdir.join("MatsukoTest.clap");
        std::fs::copy(tdir.join("debug").join(name), &dst).unwrap();
        dst
    })
    .clone()
}

const ID: &str = "jp.matsuko.test.gain";

#[test]
fn scans_descriptors() {
    let l = scan(&plugin()).unwrap();
    assert_eq!(l.len(), 1);
    assert_eq!(l[0].id, ID);
    assert_eq!(l[0].name, "Matsuko Test Gain");
    assert_eq!(l[0].vendor, "Matsuko");
    assert_eq!(l[0].features, vec!["audio-effect", "utility"]);
    let j: serde_json::Value = serde_json::from_str(&matsuko_plug::scan_json(&plugin())).unwrap();
    assert_eq!(j["ok"], true);
    assert_eq!(j["list"][0]["format"], "clap");
}

#[test]
fn processes_with_params_latency_and_state() {
    let mut p = Plugin::open(&plugin(), ID, 48000.0, 256).unwrap();
    assert_eq!(p.latency(), 32);
    let ps = p.params();
    assert_eq!(ps.len(), 1);
    assert_eq!(ps[0].name, "Gain");
    assert_eq!((ps[0].min, ps[0].max, ps[0].def), (-60.0, 12.0, 0.0));
    assert_eq!(p.param_text(1, -6.0).as_deref(), Some("-6.0 dB"));

    // 1 のインパルスが 32 サンプル遅れて出る。長さ 600 は max（256）ごとに分けて渡す
    let (mut l, mut r) = (vec![0f32; 600], vec![0f32; 600]);
    l[0] = 1.0;
    r[10] = 0.5;
    assert!(p.process(&mut l, &mut r));
    assert!((l[32] - 1.0).abs() < 1e-6 && l[0] == 0.0);
    assert!((r[42] - 0.5).abs() < 1e-6);

    // 音量 −6 dB：次の処理から効く
    p.set_param(1, -6.0);
    let (mut l, mut r) = (vec![1f32; 300], vec![1f32; 300]);
    assert!(p.process(&mut l, &mut r));
    assert!((l[299] - 0.501).abs() < 1e-3, "{}", l[299]);
    assert_eq!(p.param(1), Some(-6.0));

    // 状態を保存して、別に作ったものに読み込む
    let st = p.save_state().unwrap();
    assert_eq!(st.len(), 8);
    let mut q = Plugin::open(&plugin(), ID, 48000.0, 64).unwrap();
    assert_eq!(q.param(1), Some(0.0));
    assert!(q.load_state(&st));
    assert_eq!(q.param(1), Some(-6.0));
    // 処理していないときの変更（flush）
    q.set_param(1, 3.0);
    q.flush_params();
    assert_eq!(q.param(1), Some(3.0));
}

#[test]
fn reports_errors() {
    assert!(Plugin::open(&plugin(), "no.such.id", 48000.0, 64).is_err());
    let bad = std::env::temp_dir().join("matsuko-not-a-plugin.clap");
    std::fs::write(&bad, b"nope").unwrap();
    assert!(scan(&bad).is_err());
    let j: serde_json::Value = serde_json::from_str(&matsuko_plug::scan_json(&bad)).unwrap();
    assert_eq!(j["ok"], false);
}

/// 音声エンジンのエフェクトの列で鳴らす：model の状態（音量 −6.02 dB）を読み込み、決まった遅れのあと半分になる
#[test]
fn plays_in_the_mixer_with_saved_state() {
    use base64::Engine;
    use matsuko_audio::{fx::ExtHandle, Mix, Mixer, Pcm, SR};
    use matsuko_core::model::*;
    use std::sync::Arc;
    let mut p = Project::default();
    p.tracks.push(Track {
        id: "A1".into(),
        kind: TrackKind::Audio,
        ..Default::default()
    });
    p.media.push(Media {
        id: "m".into(),
        k: "音声".into(),
        d: 10.0,
        file: 1,
        path: Some("/x.wav".into()),
        ..Default::default()
    });
    p.clips.push(Clip {
        id: "c".into(),
        tr: "A1".into(),
        kind: ClipType::Media,
        start: 0.0,
        src_in: 0.0,
        src_out: 1.0,
        m: Some("m".into()),
        ..Default::default()
    });
    let g = -20.0 * 2f64.log10();
    let mut f = Fx {
        id: "f1".into(),
        k: "plug".into(),
        ..Default::default()
    };
    f.p.insert("fmt".into(), "clap".into());
    f.p.insert("path".into(), plugin().to_string_lossy().into());
    f.p.insert("pid".into(), ID.into());
    f.p.insert(
        "st".into(),
        base64::engine::general_purpose::STANDARD
            .encode(g.to_le_bytes())
            .into(),
    );
    p.tracks[0].fx.push(f);
    let pcm = Arc::new(Pcm::from_vec(vec![1.0; SR as usize * 2]));
    let mut mix = Mix::build(&p, |_, _| Some(pcm.clone()));
    let dir = std::env::temp_dir().join(format!("matsuko-plug-mark-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let mark = dir.join("open");
    let mut hs: Vec<ExtHandle> = vec![];
    mix.attach(|owner, s| {
        assert_eq!(owner, "A1");
        let (h, ctl) =
            matsuko_plug::fx::open_fx(s.plug.as_ref().unwrap(), SR as f64, Some(&mark)).unwrap();
        hs.push(h.clone());
        Some((h, ctl.latency))
    });
    // 開き終わったら、印は消えている
    assert!(!mark.exists());
    assert_eq!(hs.len(), 1);
    let mut m = Mixer::new(Arc::new(mix));
    // 1 回の長さより長く渡しても、分けて処理する
    let mut out = vec![0.0; 3000 * 2];
    m.render(0, &mut out);
    // プラグインの遅れ（matsuko-testplug の LATENCY = 32）は補正され、タイムラインの 0 から鳴る
    assert_eq!(m.mix().lat, 32);
    assert!((out[0] - 0.5).abs() < 1e-3, "{}", out[0]);
    assert!((out[2999 * 2 + 1] - 0.5).abs() < 1e-3);
}

#[test]
fn crash_marker_is_found_once() {
    let dir = std::env::temp_dir().join(format!("matsuko-plug-crash-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let m = dir.join("open");
    std::fs::write(&m, "/x/bad.clap").unwrap();
    assert_eq!(
        matsuko_plug::fx::take_crashed(&m).as_deref(),
        Some("/x/bad.clap")
    );
    assert_eq!(matsuko_plug::fx::take_crashed(&m), None);
}

/// パラメーター：pv を開くときに渡し、Ctl で変えると次の処理から効く。値の文字はプラグインの表し方
#[test]
fn params_from_model_and_live_changes() {
    use matsuko_audio::fx::PlugRef;
    let r = PlugRef {
        fmt: "clap".into(),
        path: plugin().to_string_lossy().into(),
        pid: ID.into(),
        st: String::new(),
        pv: vec![(1, -20.0 * 2f64.log10())],
        pa: vec![],
    };
    let (h, ctl) = matsuko_plug::fx::open_fx(&r, 48_000.0, None).unwrap();
    assert_eq!(ctl.params.len(), 1);
    assert_eq!(ctl.params[0].name, "Gain");
    assert!((ctl.value(1).unwrap() + 6.0206).abs() < 1e-3);
    assert_eq!(ctl.text(1, -6.0).as_deref(), Some("-6.0 dB"));
    let lat = 32;
    let mut buf = vec![1.0f32; 256 * 2];
    h.0.lock().unwrap().run(&mut buf, 0.0);
    assert!((buf[lat * 2] - 0.5).abs() < 1e-3);
    // 画面で 0 dB に
    ctl.set(1, 0.0);
    assert_eq!(ctl.value(1), Some(0.0));
    let mut buf = vec![1.0f32; 256 * 2];
    h.0.lock().unwrap().run(&mut buf, 0.0);
    assert!((buf[255 * 2] - 1.0).abs() < 1e-3);
    // pv の違い：なくなったものは初期値へ
    let ch = matsuko_plug::fx::pv_changes(&ctl, &[(1, -6.0)], &[]);
    assert_eq!(ch, vec![(1, 0.0)]);
    // 閉じたあとは読めない
    drop(h);
    assert_eq!(ctl.text(1, 0.0), None);
}

/// オートメーション：区間の頭の秒の値を渡す（割合 0〜1 → 最小〜最大）。やめたら pv（なければ初期値）に戻す
#[test]
fn automation_moves_the_parameter() {
    use matsuko_core::keyframes::Kf;
    let kf = |t: f64, v: f64| Kf {
        t,
        v,
        ..Default::default()
    };
    // Gain は −60〜+12 dB。0 秒で 60/72（0 dB）、1 秒で 54/72（−6 dB）
    let pa = vec![(1u32, vec![kf(0.0, 60.0 / 72.0), kf(1.0, 54.0 / 72.0)])];
    let r = matsuko_audio::fx::PlugRef {
        fmt: "clap".into(),
        path: plugin().to_string_lossy().into(),
        pid: ID.into(),
        pa: pa.clone(),
        ..Default::default()
    };
    let (h, ctl) = matsuko_plug::fx::open_fx(&r, 48_000.0, None).unwrap();
    let lat = 32;
    let mut buf = vec![1.0f32; 256 * 2];
    h.0.lock().unwrap().run(&mut buf, 0.0);
    assert!((buf[lat * 2] - 1.0).abs() < 1e-3, "{}", buf[lat * 2]);
    let mut buf = vec![1.0f32; 256 * 2];
    h.0.lock().unwrap().run(&mut buf, 1.0);
    let half_ish = 10f32.powf(-6.0 / 20.0);
    assert!((buf[255 * 2] - half_ish).abs() < 1e-3, "{}", buf[255 * 2]);
    // やめると pv の値へ
    let back = matsuko_plug::fx::pa_released(&ctl, &pa, &[], &[(1, -12.0)]);
    assert_eq!(back, vec![(1, -12.0)]);
    let back = matsuko_plug::fx::pa_released(&ctl, &pa, &[], &[]);
    assert_eq!(back, vec![(1, 0.0)]);
}

/// 画面（段階 5-7）：開く・大きさの頼み・画面で変えた値を受け取る（止まっているときは flush、鳴らしているときは処理の出力）
#[test]
fn gui_returns_edits_and_resize() {
    use base64::Engine;
    use matsuko_plug::Parent;
    let r = matsuko_audio::fx::PlugRef {
        fmt: "clap".into(),
        path: plugin().to_string_lossy().into(),
        pid: ID.into(),
        ..Default::default()
    };
    let (h, ctl) = matsuko_plug::fx::open_fx(&r, 48_000.0, None).unwrap();
    assert!(!ctl.gui_is_open());
    assert_eq!(ctl.gui_open(Parent::X11(1), 1.0).unwrap(), (320, 200));
    assert!(ctl.gui_is_open() && ctl.gui_resizable());
    let t = ctl.gui_tick();
    assert_eq!(t.resize, Some((400, 300)));
    assert!(!t.closed);
    assert_eq!(ctl.gui_set_size(50, 400), Some((100, 400)));
    // 止まっているとき：プラグインが受け取りを頼み、アプリが idle を呼ぶ
    assert!(ctl.wants_idle());
    h.0.lock().unwrap().idle();
    assert!(!ctl.wants_idle());
    assert_eq!(ctl.take_edits(), vec![(1, -12.0)]);
    assert_eq!(ctl.take_edits(), vec![]);
    // 状態にも入っている
    let st = base64::engine::general_purpose::STANDARD
        .decode(ctl.state_b64().unwrap())
        .unwrap();
    assert_eq!(st, (-12f64).to_le_bytes());
    ctl.gui_close();
    assert!(!ctl.gui_is_open());
    // 鳴らしているとき：処理の出力のイベントで返る
    ctl.gui_open(Parent::X11(1), 1.0).unwrap();
    let mut buf = vec![1.0f32; 64 * 2];
    h.0.lock().unwrap().run(&mut buf, 0.0);
    assert_eq!(ctl.take_edits(), vec![(1, -12.0)]);
    // プラグインを閉じると、画面も閉じる
    drop(h);
    assert!(!ctl.gui_is_open());
}
