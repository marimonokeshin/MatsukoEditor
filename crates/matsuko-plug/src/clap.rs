//! CLAP のホスト：プラグインのファイルを開き、中のプラグインを作って音を処理する。
//!
//! - ライブラリ（.clap）は、同じファイルなら 1 回だけ開いて、使うプラグインで分け合う（CLAP の init・deinit は 1 回ずつ）
//! - 音はステレオの f32。process に渡した左右の列を、その場で書きかえる
//! - パラメーターの変更は、次の process でイベントとして渡す（音のスレッドから呼ぶ前提）
//! - パラメーターの一覧・値・状態の保存と読み込みは、主なスレッドから呼ぶ
use clap_sys::audio_buffer::clap_audio_buffer;
use clap_sys::entry::clap_plugin_entry;
use clap_sys::events::*;
use clap_sys::ext::gui::*;
use clap_sys::ext::latency::*;
use clap_sys::ext::params::*;
use clap_sys::ext::state::*;
use clap_sys::factory::plugin_factory::*;
use clap_sys::host::clap_host;
use clap_sys::plugin::*;
use clap_sys::process::*;
use clap_sys::stream::*;
use clap_sys::version::{clap_version_is_compatible, CLAP_VERSION};
use std::collections::HashMap;
use std::ffi::{c_char, c_void, CStr, CString};
use std::path::{Path, PathBuf};
use std::ptr::{null, null_mut};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock, Weak};

use crate::{Edits, Gui, Info, ParamInfo, Parent};

/// 開いたライブラリ。最後の利用者がいなくなったら deinit して閉じる
struct Lib {
    entry: *const clap_plugin_entry,
    _lib: libloading::Library,
}
unsafe impl Send for Lib {}
unsafe impl Sync for Lib {}
impl Drop for Lib {
    fn drop(&mut self) {
        unsafe {
            if let Some(d) = (*self.entry).deinit {
                d();
            }
        }
    }
}

fn libs() -> &'static Mutex<HashMap<PathBuf, Weak<Lib>>> {
    static L: OnceLock<Mutex<HashMap<PathBuf, Weak<Lib>>>> = OnceLock::new();
    L.get_or_init(|| Mutex::new(HashMap::new()))
}

/// Mac のバンドル（フォルダー）なら、中の実行ファイル
fn binary_of(path: &Path) -> PathBuf {
    if path.is_dir() {
        let stem = path.file_stem().unwrap_or_default();
        let p = path.join("Contents").join("MacOS").join(stem);
        if p.exists() {
            return p;
        }
    }
    path.to_path_buf()
}

fn open_lib(path: &Path) -> Result<Arc<Lib>, String> {
    let key = path.to_path_buf();
    let mut m = libs().lock().unwrap();
    if let Some(l) = m.get(&key).and_then(Weak::upgrade) {
        return Ok(l);
    }
    let lib = unsafe { libloading::Library::new(binary_of(path)) }
        .map_err(|e| format!("プラグインのファイルを開けません：{e}"))?;
    let entry: *const clap_plugin_entry = unsafe {
        *lib.get::<*const clap_plugin_entry>(b"clap_entry\0")
            .map_err(|_| "CLAP のプラグインではありません".to_string())?
    };
    if entry.is_null() || !clap_version_is_compatible(unsafe { (*entry).clap_version }) {
        return Err("この版の CLAP には対応していません".into());
    }
    let cpath = CString::new(path.to_string_lossy().as_bytes()).map_err(|e| e.to_string())?;
    let ok = unsafe { (*entry).init.map(|f| f(cpath.as_ptr())).unwrap_or(false) };
    if !ok {
        return Err("プラグインの準備ができませんでした".into());
    }
    let l = Arc::new(Lib { entry, _lib: lib });
    m.insert(key, Arc::downgrade(&l));
    Ok(l)
}

fn factory(l: &Lib) -> Result<&clap_plugin_factory, String> {
    let f = unsafe {
        (*l.entry)
            .get_factory
            .map(|g| g(CLAP_PLUGIN_FACTORY_ID.as_ptr()))
            .unwrap_or(null())
    } as *const clap_plugin_factory;
    if f.is_null() {
        return Err("プラグインの一覧がありません".into());
    }
    Ok(unsafe { &*f })
}

unsafe fn cstr(p: *const c_char) -> String {
    if p.is_null() {
        String::new()
    } else {
        CStr::from_ptr(p).to_string_lossy().into_owned()
    }
}
unsafe fn info_of(d: &clap_plugin_descriptor, path: &Path) -> Info {
    let mut features = vec![];
    let mut f = d.features;
    while !f.is_null() && !(*f).is_null() {
        features.push(cstr(*f));
        f = f.add(1);
    }
    Info {
        format: "clap".into(),
        path: path.to_string_lossy().into_owned(),
        id: cstr(d.id),
        name: cstr(d.name),
        vendor: cstr(d.vendor),
        version: cstr(d.version),
        features,
    }
}

/// .clap のファイルの中のプラグインを全部出す（落ちることがあるので、アプリは別プロセスで呼ぶ）
pub fn scan(path: &Path) -> Result<Vec<Info>, String> {
    let l = open_lib(path)?;
    let f = factory(&l)?;
    let n = unsafe { f.get_plugin_count.map(|c| c(f)).unwrap_or(0) };
    let mut out = vec![];
    for i in 0..n {
        let d = unsafe { f.get_plugin_descriptor.map(|g| g(f, i)).unwrap_or(null()) };
        if !d.is_null() {
            out.push(unsafe { info_of(&*d, path) });
        }
    }
    Ok(out)
}

/// ホストの側：プラグインからの頼み（作り直し・処理・呼び戻し）を覚えておく
struct HostData {
    raw: clap_host,
    restart: AtomicBool,
    /// 画面からの変更・頼み（プラグインと分け合う）
    edits: Arc<Edits>,
}
unsafe extern "C" fn h_ext(_: *const clap_host, id: *const c_char) -> *const c_void {
    if id.is_null() {
        return null();
    }
    let id = CStr::from_ptr(id);
    if id == CLAP_EXT_GUI {
        &HOST_GUI as *const _ as *const c_void
    } else if id == CLAP_EXT_PARAMS {
        &HOST_PARAMS as *const _ as *const c_void
    } else {
        null()
    }
}
unsafe extern "C" fn hg_hints(_: *const clap_host) {}
unsafe extern "C" fn hg_resize(h: *const clap_host, w: u32, ht: u32) -> bool {
    *hd(h).edits.resize.lock().unwrap() = Some((w, ht));
    true
}
unsafe extern "C" fn hg_show(_: *const clap_host) -> bool {
    true
}
unsafe extern "C" fn hg_closed(h: *const clap_host, _destroyed: bool) {
    hd(h).edits.closed.store(true, Ordering::Relaxed);
}
static HOST_GUI: clap_host_gui = clap_host_gui {
    resize_hints_changed: Some(hg_hints),
    request_resize: Some(hg_resize),
    request_show: Some(hg_show),
    request_hide: Some(hg_show),
    closed: Some(hg_closed),
};
unsafe extern "C" fn hp_rescan(_: *const clap_host, _: clap_param_rescan_flags) {}
unsafe extern "C" fn hp_clear(_: *const clap_host, _: u32, _: clap_param_clear_flags) {}
unsafe extern "C" fn hp_flush(h: *const clap_host) {
    hd(h).edits.flush.store(true, Ordering::Relaxed);
}
static HOST_PARAMS: clap_host_params = clap_host_params {
    rescan: Some(hp_rescan),
    clear: Some(hp_clear),
    request_flush: Some(hp_flush),
};
unsafe fn hd<'a>(h: *const clap_host) -> &'a HostData {
    &*((*h).host_data as *const HostData)
}
unsafe extern "C" fn h_restart(h: *const clap_host) {
    hd(h).restart.store(true, Ordering::Relaxed);
}
unsafe extern "C" fn h_process(_: *const clap_host) {}
unsafe extern "C" fn h_callback(h: *const clap_host) {
    hd(h).edits.callback.store(true, Ordering::Relaxed);
}

/// 処理のときに渡すイベントの列
struct InEvents(Vec<clap_event_param_value>);
unsafe extern "C" fn ev_size(l: *const clap_input_events) -> u32 {
    (*((*l).ctx as *const InEvents)).0.len() as u32
}
unsafe extern "C" fn ev_get(l: *const clap_input_events, i: u32) -> *const clap_event_header {
    let e = &*((*l).ctx as *const InEvents);
    e.0.get(i as usize)
        .map(|x| &x.header as *const _)
        .unwrap_or(null())
}
/// プラグインから返るイベント：パラメーターの値の変更（画面で動かしたもの）を受け取る
unsafe extern "C" fn out_push(l: *const clap_output_events, e: *const clap_event_header) -> bool {
    if !(*l).ctx.is_null()
        && !e.is_null()
        && (*e).space_id == CLAP_CORE_EVENT_SPACE_ID
        && (*e).type_ == CLAP_EVENT_PARAM_VALUE
    {
        let ed = &*((*l).ctx as *const Edits);
        let v = &*(e as *const clap_event_param_value);
        ed.try_push(v.param_id, v.value);
    }
    true
}
fn param_event(id: u32, v: f64, time: u32) -> clap_event_param_value {
    clap_event_param_value {
        header: clap_event_header {
            size: std::mem::size_of::<clap_event_param_value>() as u32,
            time,
            space_id: CLAP_CORE_EVENT_SPACE_ID,
            type_: CLAP_EVENT_PARAM_VALUE,
            flags: 0,
        },
        param_id: id,
        cookie: null_mut(),
        note_id: -1,
        port_index: -1,
        channel: -1,
        key: -1,
        value: v,
    }
}

/// 作ったプラグイン 1 つ
pub struct Plugin {
    _lib: Arc<Lib>,
    host: Box<HostData>,
    p: *const clap_plugin,
    params: *const clap_plugin_params,
    latency: *const clap_plugin_latency,
    state: *const clap_plugin_state,
    processing: bool,
    max: usize,
    rate: f64,
    pending: Vec<(u32, f64)>,
    ins: [Vec<f32>; 2],
    steady: i64,
    /// プラグインの説明
    pub info: Info,
}
// 主なスレッドと音のスレッドで使い分ける（同時には呼ばない）
unsafe impl Send for Plugin {}

/// 音のスレッドが処理している間に、主なスレッドからパラメーターの値と文字を読むためのもの。
/// CLAP では、params の get_value・value_to_text は主なスレッドから呼んでよい（process と同時でもよい）。
/// プラグインを閉じる前に必ず捨てる（`fx::PlugFx` が受け持つ）
pub struct Peek {
    p: *const clap_plugin,
    params: *const clap_plugin_params,
    state: *const clap_plugin_state,
    edits: Arc<Edits>,
}
unsafe impl Send for Peek {}
impl Peek {
    pub fn value(&self, id: u32) -> Option<f64> {
        let pp = unsafe { self.params.as_ref() }?;
        let mut v = 0.0;
        unsafe { pp.get_value?(self.p, id, &mut v) }.then_some(v)
    }
    pub fn text(&self, id: u32, v: f64) -> Option<String> {
        let pp = unsafe { self.params.as_ref() }?;
        let mut buf = [0 as c_char; 128];
        unsafe { pp.value_to_text?(self.p, id, v, buf.as_mut_ptr(), buf.len() as u32) }
            .then(|| unsafe { cstr(buf.as_ptr()) })
    }
    /// 状態（主なスレッドから。CLAP では処理と同時に呼んでよい）
    pub fn state(&self) -> Option<Vec<u8>> {
        unsafe { save_state(self.p, self.state) }
    }
    /// 画面（主なスレッドから）
    pub fn gui(&self) -> Option<ClapGui> {
        gui_of(self.p, &self.edits)
    }
}

fn gui_of(p: *const clap_plugin, edits: &Arc<Edits>) -> Option<ClapGui> {
    let pl = unsafe { &*p };
    let g = unsafe {
        pl.get_extension
            .map(|f| f(p, CLAP_EXT_GUI.as_ptr()))
            .unwrap_or(null())
    } as *const clap_plugin_gui;
    (!g.is_null()).then(|| ClapGui {
        p,
        g,
        edits: edits.clone(),
        made: false,
    })
}

/// 状態を保存する（バイト列）
unsafe fn save_state(p: *const clap_plugin, state: *const clap_plugin_state) -> Option<Vec<u8>> {
    let st = state.as_ref()?;
    unsafe extern "C" fn w(s: *const clap_ostream, b: *const c_void, n: u64) -> i64 {
        let v = &mut *((*s).ctx as *mut Vec<u8>);
        v.extend_from_slice(std::slice::from_raw_parts(b as *const u8, n as usize));
        n as i64
    }
    let mut v: Vec<u8> = vec![];
    let os = clap_ostream {
        ctx: &mut v as *mut Vec<u8> as *mut c_void,
        write: Some(w),
    };
    st.save?(p, &os).then_some(v)
}

/// CLAP のプラグインの画面（窓の中に入れる形。浮かせる形は使わない）
pub struct ClapGui {
    p: *const clap_plugin,
    g: *const clap_plugin_gui,
    edits: Arc<Edits>,
    made: bool,
}
unsafe impl Send for ClapGui {}

impl Gui for ClapGui {
    /// 主なスレッドで呼んでほしいと頼まれていたら呼ぶ
    fn tick(&self) {
        if self.edits.callback.swap(false, Ordering::Relaxed) {
            let pl = unsafe { &*self.p };
            unsafe { pl.on_main_thread.map(|f| f(self.p)) };
        }
    }
    fn open(&mut self, parent: Parent, scale: f64) -> Result<(u32, u32), String> {
        let g = unsafe { &*self.g };
        let (api, h) = match parent {
            Parent::Win32(p) => (CLAP_WINDOW_API_WIN32, clap_window_handle { win32: p }),
            Parent::Cocoa(p) => (CLAP_WINDOW_API_COCOA, clap_window_handle { cocoa: p }),
            Parent::X11(x) => (CLAP_WINDOW_API_X11, clap_window_handle { x11: x as _ }),
        };
        unsafe {
            if !g
                .is_api_supported
                .is_some_and(|f| f(self.p, api.as_ptr(), false))
            {
                return Err("このプラグインは、窓の中に画面を出せません".into());
            }
            if !g.create.is_some_and(|f| f(self.p, api.as_ptr(), false)) {
                return Err("プラグインの画面を作れませんでした".into());
            }
            self.made = true;
            if let Some(f) = g.set_scale {
                f(self.p, scale);
            }
            let win = clap_window {
                api: api.as_ptr(),
                specific: h,
            };
            if !g.set_parent.is_some_and(|f| f(self.p, &win)) {
                self.close();
                return Err("プラグインの画面を窓に入れられませんでした".into());
            }
            let (mut w, mut ht) = (0u32, 0u32);
            if !g.get_size.is_some_and(|f| f(self.p, &mut w, &mut ht)) {
                (w, ht) = (640, 480);
            }
            if let Some(f) = g.show {
                f(self.p);
            }
            Ok((w, ht))
        }
    }
    fn resizable(&self) -> bool {
        let g = unsafe { &*self.g };
        self.made && unsafe { g.can_resize.is_some_and(|f| f(self.p)) }
    }
    fn set_size(&mut self, w: u32, h: u32) -> Option<(u32, u32)> {
        if !self.made {
            return None;
        }
        let g = unsafe { &*self.g };
        let (mut w, mut h) = (w, h);
        unsafe {
            if let Some(f) = g.adjust_size {
                f(self.p, &mut w, &mut h);
            }
            g.set_size?(self.p, w, h).then_some((w, h))
        }
    }
    fn close(&mut self) {
        if !self.made {
            return;
        }
        self.made = false;
        let g = unsafe { &*self.g };
        unsafe {
            if let Some(f) = g.hide {
                f(self.p);
            }
            if let Some(f) = g.destroy {
                f(self.p);
            }
        }
    }
}
impl Drop for ClapGui {
    fn drop(&mut self) {
        self.close();
    }
}

impl Plugin {
    /// 主なスレッドから値を読むためのもの（プラグインより先に捨てること）
    pub fn peek(&self) -> Peek {
        Peek {
            p: self.p,
            params: self.params,
            state: self.state,
            edits: self.host.edits.clone(),
        }
    }
    /// 開いて、有効にする（rate：サンプルの速さ、max：1 回に処理するいちばん長いフレーム数）
    pub fn open(path: &Path, id: &str, rate: f64, max: usize) -> Result<Plugin, String> {
        let lib = open_lib(path)?;
        let f = factory(&lib)?;
        let mut host = Box::new(HostData {
            raw: clap_host {
                clap_version: CLAP_VERSION,
                host_data: null_mut(),
                name: c"Matsuko Editor".as_ptr(),
                vendor: c"Matsuko".as_ptr(),
                url: c"".as_ptr(),
                version: c"1".as_ptr(),
                get_extension: Some(h_ext),
                request_restart: Some(h_restart),
                request_process: Some(h_process),
                request_callback: Some(h_callback),
            },
            restart: AtomicBool::new(false),
            edits: Arc::new(Edits::default()),
        });
        host.raw.host_data = &*host as *const HostData as *mut c_void;
        let cid = CString::new(id).map_err(|e| e.to_string())?;
        let p = unsafe {
            f.create_plugin
                .map(|c| c(f, &host.raw, cid.as_ptr()))
                .unwrap_or(null())
        };
        if p.is_null() {
            return Err(format!("プラグイン {id} を作れませんでした"));
        }
        let pl = unsafe { &*p };
        if !unsafe { pl.init.map(|i| i(p)).unwrap_or(false) } {
            unsafe { pl.destroy.map(|d| d(p)) };
            return Err("プラグインの準備ができませんでした".into());
        }
        let ext =
            |n: &CStr| unsafe { pl.get_extension.map(|g| g(p, n.as_ptr())).unwrap_or(null()) };
        let info = unsafe { info_of(&*pl.desc, path) };
        let mut me = Plugin {
            _lib: lib,
            host,
            p,
            params: ext(CLAP_EXT_PARAMS) as *const clap_plugin_params,
            latency: ext(CLAP_EXT_LATENCY) as *const clap_plugin_latency,
            state: ext(CLAP_EXT_STATE) as *const clap_plugin_state,
            processing: false,
            max: max.max(1),
            rate,
            pending: vec![],
            ins: [vec![0.0; max.max(1)], vec![0.0; max.max(1)]],
            steady: 0,
            info,
        };
        me.activate()?;
        Ok(me)
    }
    fn activate(&mut self) -> Result<(), String> {
        let pl = unsafe { &*self.p };
        if !unsafe {
            pl.activate
                .map(|a| a(self.p, self.rate, 1, self.max as u32))
                .unwrap_or(false)
        } {
            return Err("プラグインを有効にできませんでした".into());
        }
        Ok(())
    }
    fn deactivate(&mut self) {
        let pl = unsafe { &*self.p };
        if self.processing {
            unsafe { pl.stop_processing.map(|s| s(self.p)) };
            self.processing = false;
        }
        unsafe { pl.deactivate.map(|d| d(self.p)) };
    }
    /// プラグインが作り直しを頼んできたら、無効にして有効にし直す（主なスレッドから）
    pub fn idle(&mut self) {
        if self.host.edits.callback.swap(false, Ordering::Relaxed) {
            let pl = unsafe { &*self.p };
            unsafe { pl.on_main_thread.map(|f| f(self.p)) };
        }
        if self.host.restart.swap(false, Ordering::Relaxed) {
            self.deactivate();
            let _ = self.activate();
        }
        // 止まっているときに頼まれたら、変更を受け取る
        if self.host.edits.flush.swap(false, Ordering::Relaxed) {
            self.flush_params();
        }
    }
    /// 画面からの変更・頼み
    pub fn edits(&self) -> Arc<Edits> {
        self.host.edits.clone()
    }
    /// 画面（プラグインより先に close して捨てること）
    pub fn gui(&self) -> Option<ClapGui> {
        gui_of(self.p, &self.host.edits)
    }

    /// パラメーターの一覧（隠すものは除く）
    pub fn params(&self) -> Vec<ParamInfo> {
        let Some(pp) = (unsafe { self.params.as_ref() }) else {
            return vec![];
        };
        let n = unsafe { pp.count.map(|c| c(self.p)).unwrap_or(0) };
        let mut out = vec![];
        for i in 0..n {
            let mut q: clap_param_info = unsafe { std::mem::zeroed() };
            if !unsafe { pp.get_info.map(|g| g(self.p, i, &mut q)).unwrap_or(false) } {
                continue;
            }
            if q.flags & CLAP_PARAM_IS_HIDDEN != 0 {
                continue;
            }
            out.push(ParamInfo {
                id: q.id,
                name: unsafe { cstr(q.name.as_ptr()) },
                module: unsafe { cstr(q.module.as_ptr()) },
                min: q.min_value,
                max: q.max_value,
                def: q.default_value,
                stepped: q.flags & CLAP_PARAM_IS_STEPPED != 0,
                automatable: q.flags & CLAP_PARAM_IS_AUTOMATABLE != 0,
                readonly: q.flags & CLAP_PARAM_IS_READONLY != 0,
            });
        }
        out
    }
    /// パラメーターの今の値
    pub fn param(&self, id: u32) -> Option<f64> {
        let pp = unsafe { self.params.as_ref() }?;
        let mut v = 0.0;
        unsafe { pp.get_value?(self.p, id, &mut v) }.then_some(v)
    }
    /// パラメーターの値を、プラグインの表し方の文字に
    pub fn param_text(&self, id: u32, v: f64) -> Option<String> {
        let pp = unsafe { self.params.as_ref() }?;
        let mut buf = [0 as c_char; 128];
        unsafe { pp.value_to_text?(self.p, id, v, buf.as_mut_ptr(), buf.len() as u32) }
            .then(|| unsafe { cstr(buf.as_ptr()) })
    }
    /// パラメーターを変える（次の process で渡す）
    pub fn set_param(&mut self, id: u32, v: f64) {
        if let Some(x) = self.pending.iter_mut().find(|x| x.0 == id) {
            x.1 = v;
        } else {
            self.pending.push((id, v));
        }
    }
    /// 処理していないときに、変えたパラメーターをすぐ渡す（主なスレッドから）
    pub fn flush_params(&mut self) {
        let Some(pp) = (unsafe { self.params.as_ref() }) else {
            return;
        };
        let Some(fl) = pp.flush else { return };
        let ev = InEvents(
            self.pending
                .drain(..)
                .map(|(id, v)| param_event(id, v, 0))
                .collect(),
        );
        let ie = clap_input_events {
            ctx: &ev as *const InEvents as *mut c_void,
            size: Some(ev_size),
            get: Some(ev_get),
        };
        let oe = clap_output_events {
            ctx: Arc::as_ptr(&self.host.edits) as *mut c_void,
            try_push: Some(out_push),
        };
        unsafe { fl(self.p, &ie, &oe) };
    }
    /// 遅れ（サンプル）
    pub fn latency(&self) -> u32 {
        unsafe {
            self.latency
                .as_ref()
                .and_then(|l| l.get)
                .map(|g| g(self.p))
                .unwrap_or(0)
        }
    }
    /// 状態を保存する（バイト列）
    pub fn save_state(&self) -> Option<Vec<u8>> {
        unsafe { save_state(self.p, self.state) }
    }
    /// 状態を読み込む
    pub fn load_state(&mut self, data: &[u8]) -> bool {
        let Some(st) = (unsafe { self.state.as_ref() }) else {
            return false;
        };
        struct Rd<'a>(&'a [u8], usize);
        unsafe extern "C" fn r(s: *const clap_istream, b: *mut c_void, n: u64) -> i64 {
            let rd = &mut *((*s).ctx as *mut Rd);
            let k = (n as usize).min(rd.0.len() - rd.1);
            std::ptr::copy_nonoverlapping(rd.0.as_ptr().add(rd.1), b as *mut u8, k);
            rd.1 += k;
            k as i64
        }
        let mut rd = Rd(data, 0);
        let is = clap_istream {
            ctx: &mut rd as *mut Rd as *mut c_void,
            read: Some(r),
        };
        unsafe { st.load.map(|l| l(self.p, &is)).unwrap_or(false) }
    }

    /// 音を処理する（音のスレッドから）。left・right をその場で書きかえる。長さは max ごとに分けて渡す
    pub fn process(&mut self, left: &mut [f32], right: &mut [f32]) -> bool {
        let pl = unsafe { &*self.p };
        if !self.processing {
            if !unsafe { pl.start_processing.map(|s| s(self.p)).unwrap_or(false) } {
                return false;
            }
            self.processing = true;
        }
        let n = left.len().min(right.len());
        let mut at = 0;
        while at < n {
            let k = (n - at).min(self.max);
            self.ins[0][..k].copy_from_slice(&left[at..at + k]);
            self.ins[1][..k].copy_from_slice(&right[at..at + k]);
            let mut ip = [self.ins[0].as_mut_ptr(), self.ins[1].as_mut_ptr()];
            let mut op = [left[at..].as_mut_ptr(), right[at..].as_mut_ptr()];
            let ib = clap_audio_buffer {
                data32: ip.as_mut_ptr(),
                data64: null_mut(),
                channel_count: 2,
                latency: 0,
                constant_mask: 0,
            };
            let mut ob = clap_audio_buffer {
                data32: op.as_mut_ptr(),
                data64: null_mut(),
                channel_count: 2,
                latency: 0,
                constant_mask: 0,
            };
            let ev = InEvents(
                self.pending
                    .drain(..)
                    .map(|(id, v)| param_event(id, v, 0))
                    .collect(),
            );
            let ie = clap_input_events {
                ctx: &ev as *const InEvents as *mut c_void,
                size: Some(ev_size),
                get: Some(ev_get),
            };
            let oe = clap_output_events {
                ctx: Arc::as_ptr(&self.host.edits) as *mut c_void,
                try_push: Some(out_push),
            };
            let pr = clap_process {
                steady_time: self.steady,
                frames_count: k as u32,
                transport: null(),
                audio_inputs: &ib,
                audio_outputs: &mut ob,
                audio_inputs_count: 1,
                audio_outputs_count: 1,
                in_events: &ie,
                out_events: &oe,
            };
            let st = unsafe {
                pl.process
                    .map(|f| f(self.p, &pr))
                    .unwrap_or(CLAP_PROCESS_ERROR)
            };
            if st == CLAP_PROCESS_ERROR {
                return false;
            }
            self.steady += k as i64;
            at += k;
        }
        true
    }
    /// 音の続きを捨てる（再生の位置を飛ばしたとき）
    pub fn reset(&mut self) {
        let pl = unsafe { &*self.p };
        unsafe { pl.reset.map(|r| r(self.p)) };
    }
}

impl Drop for Plugin {
    fn drop(&mut self) {
        self.deactivate();
        let pl = unsafe { &*self.p };
        unsafe { pl.destroy.map(|d| d(self.p)) };
    }
}
