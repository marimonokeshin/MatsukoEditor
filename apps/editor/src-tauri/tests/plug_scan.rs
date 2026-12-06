//! プラグインを調べる別プロセス（matsuko-editor --plug-scan <プラグイン> <結果>）を、実際に起動して確かめる。
//! 試験用の CLAP プラグインは crates/matsuko-testplug を作って使う
use std::path::PathBuf;
use std::process::Command;

fn testplug() -> PathBuf {
    let root = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../..");
    let tdir = root.join("target").join("testplug");
    let st = Command::new(env!("CARGO"))
        .args(["build", "-q", "-p", "matsuko-testplug", "--target-dir"])
        .arg(&tdir)
        .current_dir(&root)
        .status()
        .unwrap();
    assert!(st.success());
    let name = if cfg!(windows) {
        "matsuko_testplug.dll"
    } else if cfg!(target_os = "macos") {
        "libmatsuko_testplug.dylib"
    } else {
        "libmatsuko_testplug.so"
    };
    let dst = tdir.join("ScanTest.clap");
    std::fs::copy(tdir.join("debug").join(name), &dst).unwrap();
    dst
}

fn run(p: &std::path::Path) -> serde_json::Value {
    let tag = p.file_stem().unwrap().to_string_lossy().into_owned();
    let out = std::env::temp_dir().join(format!(
        "matsuko-scan-test-{}-{tag}.json",
        std::process::id()
    ));
    let st = Command::new(env!("CARGO_BIN_EXE_matsuko-editor"))
        .arg("--plug-scan")
        .arg(p)
        .arg(&out)
        .status()
        .unwrap();
    assert!(st.success());
    let v = serde_json::from_str(&std::fs::read_to_string(&out).unwrap()).unwrap();
    let _ = std::fs::remove_file(&out);
    v
}

#[test]
fn child_process_scans_clap() {
    let v = run(&testplug());
    assert_eq!(v["ok"], true, "{v}");
    assert_eq!(v["list"][0]["id"], "jp.matsuko.test.gain");
    assert_eq!(v["list"][0]["name"], "Matsuko Test Gain");
}

#[test]
fn child_process_reports_bad_files() {
    let bad = std::env::temp_dir().join("matsuko-scan-bad.clap");
    std::fs::write(&bad, b"x").unwrap();
    let v = run(&bad);
    assert_eq!(v["ok"], false);
    assert!(v["error"].as_str().unwrap().contains("開けません"), "{v}");
}
