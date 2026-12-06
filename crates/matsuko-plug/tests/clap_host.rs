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
