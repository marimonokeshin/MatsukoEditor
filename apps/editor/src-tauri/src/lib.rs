//! Matsuko Editor のデスクトップ版（Tauri）。
//!
//! M0：画面（WebView）を表示し、同梱した FFmpeg を呼べることを確かめる。
//! M1：プロジェクトフォルダーの新規・開く・自動保存、素材の読み込み（ダイアログ・ドロップ）、
//!     ffprobe の解析、サムネイル・波形・プロキシの作業キュー、素材のリンクし直し。
//! M2：変更履歴（history.sqlite）。
//! M3：書き出し（export.rs。組み立てと実行は matsuko-core）。
//! M4：台本連携（script.rs）。M5：自動更新とログ（update.rs）。
//! 計画は docs/tauri-plan.md。

mod ai;
mod aicache;
mod apps;
mod asr;
mod audio;
mod cloud;
mod color;
mod commands;
mod dfn;
mod export;
mod face;
mod files;
mod fsbrowse;
mod gdapi;
mod history;
mod mbshot;
mod media;
mod mediabrowser;
mod menu;
mod package;
mod pkglock;
mod player;
mod plug;
mod project;
mod rec;
mod script;
mod seg;
#[cfg(target_os = "linux")]
mod server;
mod settings;
mod state;
mod swsite;
mod tools;
mod track;
mod update;

use tauri::{DragDropEvent, Manager, RunEvent, WebviewEvent, WindowEvent};

#[cfg_attr(mobile, tauri::mobile_entry_point)]
/// プラグインを調べる別プロセスの中身：結果を JSON のファイルに書く（落ちたら書かれない）
pub fn plug_scan_child(path: &std::ffi::OsStr, out: &std::ffi::OsStr) {
    let s = matsuko_plug::scan_json(std::path::Path::new(path));
    let _ = std::fs::write(out, s);
}

/// ドロップされたファイルを受ける（Matsuko Editor の窓だけ。再生ウィンドウなどへのドロップは受けない）
fn on_drop(
    app: &tauri::AppHandle,
    label: &str,
    paths: &[std::path::PathBuf],
    pos: tauri::LogicalPosition<f64>,
) {
    if label != "main" {
        return;
    }
    // OS のドラッグの処理の中（Windows では終わるまで抜けない）で重いことをしないよう、別のスレッドで知らせる
    let (app, paths) = (app.clone(), paths.to_vec());
    std::thread::spawn(move || media::on_drop(&app, &paths, pos.x, pos.y));
}

pub fn run() {
    // 落ちたときに、理由をログに残す（Mac の起動時の不具合などを調べるため）
    let prev = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        log::error!("異常終了：{info}");
        eprintln!("Matsuko Editor: {info}");
        prev(info);
    }));
    let kind = apps::at_start();
    // Windows で別々のアプリ（Scenario Writer.exe など）として動くとき：もう動いていれば、その窓を前に出して終わる
    if apps::already_running(kind) {
        return;
    }
    let mut builder = tauri::Builder::default();
    if apps::shares_process(kind) {
        // 2 回目の起動は、動いているほうに引数を渡して終わる（いちばん先に入れる）
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            apps::second_launch(app, args)
        }));
    }
    let app = builder
        .plugin(tauri_plugin_dialog::init())
        .plugin(update::log_plugin())
        .plugin(
            tauri_plugin_updater::Builder::new()
                .pubkey(update::pubkey())
                .build(),
        )
        .manage(update::Updates::default())
        .manage(state::AppState::default())
        .manage(history::History::default())
        .manage(export::Exports::default())
        .manage(rec::Recorder::default())
        .manage(audio::AudioEngine::default())
        .setup(move |app| {
            // ファイルのダブルクリックで起動したとき（Windows・Linux）：開く .matsuko を覚えておく
            package::take_args();
            // 引数で開くアプリを決める（Matsuko Editor・Scenario Writer・Yahibo Studio Portal）
            apps::start(app.handle(), kind)?;
            // 開発版だけ：MATSUKO_DEVTOOLS=1 で開発者ツールを開く（画面の不具合を調べるため）
            #[cfg(debug_assertions)]
            if std::env::var_os("MATSUKO_DEVTOOLS").is_some() {
                if let Some(w) = app.get_webview_window("main") {
                    w.open_devtools();
                }
            }
            plug::init(app.handle());
            #[cfg(target_os = "linux")]
            server::start(app.handle().clone());
            log::info!(
                "起動：Matsuko Editor {}（{} / {}）",
                app.package_info().version,
                std::env::consts::OS,
                std::env::consts::ARCH
            );
            let _ = app;
            Ok(())
        })
        .on_menu_event(|app, e| menu::on_event(app, e.id().as_ref()))
        // OS からのドロップは Rust で受け、使ってよいファイルとして覚えてから画面に知らせる。
        // tauri の unstable（プラグインの画面のため）では、窓の中のウェブはウェブのイベントとして届くので、両方で受ける
        .on_window_event(|w, e| {
            if let WindowEvent::DragDrop(DragDropEvent::Drop { paths, position }) = e {
                let scale = w.scale_factor().unwrap_or(1.0);
                on_drop(
                    w.app_handle(),
                    w.label(),
                    paths,
                    position.to_logical::<f64>(scale),
                );
            }
        })
        .on_webview_event(|v, e| {
            if let WebviewEvent::DragDrop(DragDropEvent::Drop { paths, position }) = e {
                let scale = v.window().scale_factor().unwrap_or(1.0);
                on_drop(
                    v.app_handle(),
                    v.label(),
                    paths,
                    position.to_logical::<f64>(scale),
                );
            }
        })
        .invoke_handler(tauri::generate_handler![
            mediabrowser::mb_tab_open,
            mediabrowser::mb_tab_bounds,
            mediabrowser::mb_tab_show,
            mediabrowser::mb_tab_close,
            mediabrowser::mb_tab_go,
            mediabrowser::mb_tab_ctx,
            mediabrowser::mb_tab_capture,
            mediabrowser::mb_downloads,
            mediabrowser::mb_download_forget,
            mediabrowser::mb_open_path,
            mediabrowser::mb_conf,
            mediabrowser::mb_set_dir,
            mediabrowser::mb_cloud_lib,
            mediabrowser::mb_cloud_lib_set,
            mediabrowser::mb_set_dests,
            mediabrowser::mb_copy_retry,
            mediabrowser::mb_library,
            mediabrowser::mb_send,
            mediabrowser::mb_listen,
            mediabrowser::mb_find,
            mediabrowser::mb_take_find,
            mediabrowser::mb_set_rename,
            mediabrowser::mb_take_sent,
            apps::app_open,
            apps::app_open_web,
            apps::app_open_scenario,
            swsite::acct_get,
            swsite::sw_take_file,
            swsite::acct_set,
            gdapi::gd_path,
            gdapi::gd_upload,
            gdapi::gd_download,
            apps::app_version,
            apps::app_open_project,
            apps::app_take_project,
            apps::app_open_gd,
            apps::app_take_gd,
            commands::env_info,
            commands::media_base,
            commands::system_fonts,
            menu::menu_set,
            ai::ai_list,
            ai::ai_install,
            ai::ai_cancel,
            ai::ai_remove,
            ai::ai_detect,
            project::project_default_location,
            project::project_pick_location,
            project::project_create,
            project::project_open_dialog,
            project::project_last,
            project::project_recent,
            project::project_open_recent,
            project::project_save,
            package::project_pack,
            package::project_unpack,
            cloud::cloud_folders,
            cloud::cloud_projects,
            fsbrowse::fs_list,
            fsbrowse::fs_places,
            fsbrowse::fs_mkdir,
            apps::app_open_package,
            pkglock::pkg_info,
            pkglock::pkg_lock,
            package::project_take_pending,
            media::media_pick,
            media::media_probe,
            media::media_process,
            media::media_cancel,
            history::history_add,
            history::history_list,
            history::history_get,
            history::history_delete,
            export::export_pick,
            export::export_start,
            export::export_cancel,
            files::save_pick,
            files::save_write,
            script::script_pick,
            script::script_read,
            script::script_watch,
            color::lut_pick,
            color::lut_read,
            audio::audio_set,
            settings::settings_set,
            settings::sys_devices,
            settings::sys_encoders,
            settings::sys_pick_folder,
            settings::audio_test_tone,
            settings::plugin_default_dirs,
            settings::plugin_scan,
            plug::plug_status,
            plug::plug_unblock,
            plug::plug_params,
            plug::plug_gui_open,
            plug::plug_gui_close,
            plug::plug_gui_poll,
            plug::plug_text,
            settings::cache_info,
            settings::cache_clear,
            audio::audio_play,
            audio::audio_stop,
            audio::audio_pos,
            audio::audio_meters,
            audio::audio_spec,
            audio::audio_peaks,
            audio::audio_analyze,
            rec::rec_devices,
            rec::rec_start,
            rec::rec_stop,
            rec::rec_cancel,
            rec::rec_gain,
            track::track_start,
            track::track_cancel,
            seg::seg_start,
            asr::asr_start,
            asr::asr_cancel,
            seg::seg_cancel,
            face::face_start,
            face::face_mask,
            face::face_cancel,
            update::update_info,
            player::player_open,
            player::player_toggle,
            update::update_check,
            update::update_install,
            update::log_write,
            update::log_open,
            update::log_save,
        ])
        .build(tauri::generate_context!())
        .expect("Matsuko Editor を起動できませんでした");
    app.run(|app, e| {
        // Mac：.matsuko をダブルクリック・「このアプリで開く」
        #[cfg(target_os = "macos")]
        if let RunEvent::Opened { urls } = &e {
            if let Some(p) = urls
                .iter()
                .filter_map(|u| u.to_file_path().ok())
                .find(|p| package::is_package(p))
            {
                package::request_open(app, p);
            }
            if let Some(p) = urls
                .iter()
                .filter_map(|u| u.to_file_path().ok())
                .find(|p| swsite::is_swdx(p))
            {
                swsite::open_file(app, p);
            }
        }
        if let RunEvent::Exit = e {
            // プロジェクトファイルのロックを手放す
            pkglock::release();
            // 作りかけのプロキシなどの FFmpeg を止める
            app.state::<state::AppState>().cancel_all();
            export::cancel_all(app);
            rec::stop_all(app);
            audio::shutdown(app);
            std::thread::sleep(std::time::Duration::from_millis(300));
        }
    });
}

/// 画面から来た id を、フォルダー名に使える形にする
pub(crate) fn project_safe_id(id: &str) -> String {
    let s: String = id
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .take(40)
        .collect();
    format!("{s}-job")
}
