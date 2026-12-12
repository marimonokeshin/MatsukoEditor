//! Yahibo Media Browser：アプリの中で開いているページの画面の画像（PNG）を取る（docs/media-browser-plan.md の MB3）。
//! OS ごとに、ウェブの部品の機能を使う。どれも、見えているところだけを取る。
//! - Windows：WebView2 の CapturePreview
//! - Mac：WKWebView の takeSnapshotWithConfiguration
//! - Linux：WebKitGTK の webkit_web_view_get_snapshot
//!
//! どの関数も、ウェブの部品の持ち主のスレッド（メインスレッド）で呼び、結果は done に渡す（あとで、1 回だけ）。

#![allow(dead_code)]

/// 結果を受け取る関数
pub type Done = Box<dyn FnOnce(Result<Vec<u8>, String>) + Send>;

/// done を 1 回だけ呼ぶための入れ物（OS の部品の完了の知らせは、何度も呼べる形のことがある）
struct Once(std::sync::Mutex<Option<Done>>);
impl Once {
    fn new(d: Done) -> std::sync::Arc<Once> {
        std::sync::Arc::new(Once(std::sync::Mutex::new(Some(d))))
    }
    fn call(&self, r: Result<Vec<u8>, String>) {
        if let Some(d) = self.0.lock().ok().and_then(|mut g| g.take()) {
            d(r);
        }
    }
}

#[cfg(windows)]
pub fn capture_win(
    controller: &webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2Controller,
    done: Done,
) {
    use webview2_com::CapturePreviewCompletedHandler;
    use webview2_com::Microsoft::Web::WebView2::Win32::COREWEBVIEW2_CAPTURE_PREVIEW_IMAGE_FORMAT_PNG;
    use windows::Win32::System::Com::{IStream, STREAM_SEEK_SET};
    use windows::Win32::UI::Shell::SHCreateMemStream;

    fn read_all(s: &IStream) -> windows::core::Result<Vec<u8>> {
        let mut out = Vec::new();
        unsafe {
            s.Seek(0, STREAM_SEEK_SET, None)?;
            let mut buf = vec![0u8; 1 << 16];
            loop {
                let mut n = 0u32;
                s.Read(buf.as_mut_ptr() as *mut _, buf.len() as u32, Some(&mut n))
                    .ok()?;
                if n == 0 {
                    break;
                }
                out.extend_from_slice(&buf[..n as usize]);
            }
        }
        Ok(out)
    }

    let once = Once::new(done);
    let o2 = once.clone();
    let r = (|| -> windows::core::Result<()> {
        let core = unsafe { controller.CoreWebView2()? };
        let stream: IStream = unsafe { SHCreateMemStream(None) }
            .ok_or_else(|| windows::core::Error::from(windows::Win32::Foundation::E_FAIL))?;
        let s2 = stream.clone();
        let handler = CapturePreviewCompletedHandler::create(Box::new(move |res| {
            let out = res.and_then(|_| read_all(&s2)).map_err(|e| e.to_string());
            o2.call(out);
            Ok(())
        }));
        unsafe {
            core.CapturePreview(
                COREWEBVIEW2_CAPTURE_PREVIEW_IMAGE_FORMAT_PNG,
                &stream,
                &handler,
            )
        }
    })();
    if let Err(e) = r {
        once.call(Err(e.to_string()));
    }
}

/// webview は WKWebView のポインター（tauri の PlatformWebview::inner）
#[cfg(target_os = "macos")]
pub unsafe fn capture_mac(webview: *mut std::ffi::c_void, done: Done) {
    use block2::RcBlock;
    use objc2_app_kit::{NSBitmapImageFileType, NSBitmapImageRep, NSImage};
    use objc2_foundation::{NSDictionary, NSError};
    use objc2_web_kit::WKWebView;

    let once = Once::new(done);
    let Some(v) = (webview as *const WKWebView).as_ref() else {
        once.call(Err("ページの部品がありません".into()));
        return;
    };
    let o2 = once.clone();
    let block = RcBlock::new(move |img: *mut NSImage, _err: *mut NSError| {
        let png = img.as_ref().and_then(|img| {
            let tiff = img.TIFFRepresentation()?;
            let rep = NSBitmapImageRep::imageRepWithData(&tiff)?;
            let png = rep.representationUsingType_properties(
                NSBitmapImageFileType::PNG,
                &NSDictionary::new(),
            )?;
            Some(png.to_vec())
        });
        o2.call(png.ok_or_else(|| "画面の画像を取れませんでした".to_string()));
    });
    v.takeSnapshotWithConfiguration_completionHandler(None, &block);
}

#[cfg(target_os = "linux")]
pub fn capture_gtk(view: &webkit2gtk::WebView, done: Done) {
    use webkit2gtk::{SnapshotOptions, SnapshotRegion, WebViewExt};
    let once = Once::new(done);
    view.snapshot(
        SnapshotRegion::Visible,
        SnapshotOptions::NONE,
        None::<&webkit2gtk::gio::Cancellable>,
        move |r| {
            let out = r.map_err(|e| e.to_string()).and_then(|surf| {
                let img = cairo::ImageSurface::try_from(surf)
                    .map_err(|_| "画面の画像の形が違います".to_string())?;
                let mut v = Vec::new();
                img.write_to_png(&mut v).map_err(|e| e.to_string())?;
                Ok(v)
            });
            once.call(out);
        },
    );
}
