// リリース版の Windows で、余計なコンソール画面を出さない
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    // プラグインを調べる別プロセス（settings.rs の plugin_scan が起動する）：--plug-scan <プラグイン> <結果の JSON>
    let a: Vec<_> = std::env::args_os().collect();
    if a.len() >= 4 && a[1] == "--plug-scan" {
        matsuko_editor_lib::plug_scan_child(&a[2], &a[3]);
        return;
    }
    matsuko_editor_lib::run()
}
