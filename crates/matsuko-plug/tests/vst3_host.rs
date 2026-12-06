//! 試験用の VST3 プラグイン（crates/matsuko-testplug の v3）を作って、実際に開いて確かめる
use matsuko_plug::vst3::{cid_parse, cid_text, scan, Plugin};
use std::path::PathBuf;
use std::process::Command;
use std::sync::OnceLock;

/// 試験用のプラグインを作り、VST3 のバンドルの形（Contents/<環境>/）に置く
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
        let (name, sub, file) = if cfg!(windows) {
            ("matsuko_testplug.dll", "x86_64-win", "MatsukoTest.vst3")
        } else if cfg!(target_os = "macos") {
            ("libmatsuko_testplug.dylib", "MacOS", "MatsukoTest")
        } else {
            (
                "libmatsuko_testplug.so",
                if cfg!(target_arch = "aarch64") {
                    "aarch64-linux"
                } else {
                    "x86_64-linux"
                },
                "MatsukoTest.so",
            )
        };
        let b = tdir.join("MatsukoTest.vst3");
        let d = b.join("Contents").join(sub);
        std::fs::create_dir_all(&d).unwrap();
        std::fs::copy(tdir.join("debug").join(name), d.join(file)).unwrap();
        b
    })
    .clone()
}

const ID: &str = "4D415453554B4F5445535450524F4331";
/// 0 dB・−6 dB にあたる割合（−60〜+12 dB）
const DB0: f64 = 60.0 / 72.0;
const DB6: f64 = 54.0 / 72.0;

#[test]
fn class_ids_round_trip() {
    let c = cid_parse(ID).unwrap();
    assert_eq!(cid_text(&c), ID);
    assert!(cid_parse("xyz").is_none());
}

#[test]
fn scans_classes() {
    let l = scan(&plugin()).unwrap();
    // 操作のクラスは出さない
    assert_eq!(l.len(), 1);
    assert_eq!(l[0].id, ID);
    assert_eq!(l[0].name, "Matsuko Test Gain");
    assert_eq!(l[0].vendor, "Matsuko");
    assert_eq!(l[0].version, "1.0.0");
    assert_eq!(l[0].features, vec!["audio-effect", "fx", "tools"]);
    let j: serde_json::Value = serde_json::from_str(&matsuko_plug::scan_json(&plugin())).unwrap();
    assert_eq!(j["ok"], true);
    assert_eq!(j["list"][0]["format"], "vst3");
}

#[test]
fn reports_errors() {
    let bad = std::env::temp_dir().join(format!("matsuko-bad-{}.vst3", std::process::id()));
    std::fs::create_dir_all(&bad).unwrap();
    let j: serde_json::Value = serde_json::from_str(&matsuko_plug::scan_json(&bad)).unwrap();
    assert_eq!(j["ok"], false);
    assert!(Plugin::open(&plugin(), "00", 48000.0, 64).is_err());
}

#[test]
fn processes_with_params_latency_and_state() {
    let mut p = Plugin::open(&plugin(), ID, 48000.0, 256).unwrap();
    assert_eq!(p.latency(), 32);
    let ps = p.params();
    assert_eq!(ps.len(), 1);
    assert_eq!(ps[0].name, "Gain");
    assert_eq!((ps[0].min, ps[0].max, ps[0].def), (0.0, 1.0, DB0));
    assert!(ps[0].automatable && !ps[0].stepped);
    assert_eq!(p.param_text(1, DB6).as_deref(), Some("-6.0 dB"));

    // 1 のインパルスが 32 サンプル遅れて出る。長さ 600 は max（256）ごとに分けて渡す
    let (mut l, mut r) = (vec![0f32; 600], vec![0f32; 600]);
    l[0] = 1.0;
    r[10] = 0.5;
    assert!(p.process(&mut l, &mut r));
    assert!((l[32] - 1.0).abs() < 1e-6 && l[0] == 0.0);
    assert!((r[42] - 0.5).abs() < 1e-6);

    // 音量 −6 dB：次の処理から効く。操作のクラスにも知らせる
    p.set_param(1, DB6);
    p.flush_params();
    assert_eq!(p.param(1), Some(DB6));
    let (mut l, mut r) = (vec![1f32; 300], vec![1f32; 300]);
    assert!(p.process(&mut l, &mut r));
    assert!((l[299] - 0.501).abs() < 1e-3, "{}", l[299]);

    // 状態を保存して、別に作ったものに読み込む（操作のクラスにも伝わる）
    let st = p.save_state().unwrap();
    assert_eq!(&st[..4], b"MKV3");
    let mut q = Plugin::open(&plugin(), ID, 48000.0, 64).unwrap();
    assert_eq!(q.param(1), Some(DB0));
    assert!(q.load_state(&st));
    assert_eq!(q.param(1), Some(DB6));
    let (mut l, mut r) = (vec![1f32; 64], vec![1f32; 64]);
    assert!(q.process(&mut l, &mut r));
    assert!((l[63] - 0.501).abs() < 1e-3);
    // 位置を飛ばしたあとは、遅れの分の音が消えている
    q.reset();
    drop(p);
}

/// エフェクトの列で：pv・Ctl・オートメーションが CLAP と同じように効く
#[test]
fn plays_through_open_fx() {
    use matsuko_audio::fx::PlugRef;
    use matsuko_core::keyframes::Kf;
    let r = PlugRef {
        fmt: "vst3".into(),
        path: plugin().to_string_lossy().into(),
        pid: ID.into(),
        st: String::new(),
        pv: vec![(1, DB6)],
        pa: vec![],
    };
    let (h, ctl) = matsuko_plug::fx::open_fx(&r, 48_000.0, None).unwrap();
    assert_eq!(ctl.latency, 32);
    assert_eq!(ctl.params[0].name, "Gain");
    assert_eq!(ctl.value(1), Some(DB6));
    assert_eq!(ctl.text(1, DB0).as_deref(), Some("0.0 dB"));
    let lat = 32;
    let mut buf = vec![1.0f32; 256 * 2];
    h.0.lock().unwrap().run(&mut buf, 0.0);
    assert!((buf[lat * 2] - 0.501).abs() < 1e-3, "{}", buf[lat * 2]);
    // 画面で 0 dB に：処理する前から、値は新しいもの
    ctl.set(1, DB0);
    assert_eq!(ctl.value(1), Some(DB0));
    let mut buf = vec![1.0f32; 256 * 2];
    h.0.lock().unwrap().run(&mut buf, 0.0);
    assert!((buf[255 * 2] - 1.0).abs() < 1e-3);
    assert_eq!(ctl.value(1), Some(DB0));
    // オートメーション：1 秒で −6 dB
    let kf = |t: f64, v: f64| Kf {
        t,
        v,
        ..Default::default()
    };
    ctl.set_auto(&[(1, vec![kf(0.0, DB0), kf(1.0, DB6)])]);
    let mut buf = vec![1.0f32; 256 * 2];
    h.0.lock().unwrap().run(&mut buf, 1.0);
    assert!((buf[255 * 2] - 0.501).abs() < 1e-3, "{}", buf[255 * 2]);
    // 閉じたあとは読めない
    drop(h);
    assert_eq!(ctl.text(1, 0.0), None);
}

/// 種類のちがう形式は開かない
#[test]
fn unknown_format_is_refused() {
    let r = matsuko_audio::fx::PlugRef {
        fmt: "au".into(),
        ..Default::default()
    };
    assert!(matsuko_plug::fx::open_fx(&r, 48_000.0, None).is_err());
}

/// 画面（段階 5-7）：IPlugView を窓に入れる。performEdit で返った値は処理にも渡り、大きさの頼みも受け取る
#[test]
fn gui_returns_edits_and_resize() {
    use matsuko_plug::Parent;
    let r = matsuko_audio::fx::PlugRef {
        fmt: "vst3".into(),
        path: plugin().to_string_lossy().into(),
        pid: ID.into(),
        ..Default::default()
    };
    let (h, ctl) = matsuko_plug::fx::open_fx(&r, 48_000.0, None).unwrap();
    assert_eq!(ctl.gui_open(Parent::X11(1), 1.0).unwrap(), (320, 200));
    assert!(ctl.gui_resizable());
    assert_eq!(ctl.gui_tick().resize, Some((400, 300)));
    assert_eq!(ctl.gui_set_size(50, 400), Some((100, 400)));
    let db12 = 48.0 / 72.0;
    assert_eq!(ctl.take_edits(), vec![(1, db12)]);
    assert_eq!(ctl.value(1), Some(db12));
    // 処理のクラスにも渡っている（−12 dB）
    let mut buf = vec![1.0f32; 256 * 2];
    h.0.lock().unwrap().run(&mut buf, 0.0);
    assert!((buf[255 * 2] - 0.251).abs() < 1e-3, "{}", buf[255 * 2]);
    // 状態にも入っている（処理のクラスの音量）
    assert!(ctl.state_b64().is_some());
    drop(h);
    assert!(!ctl.gui_is_open());
}
