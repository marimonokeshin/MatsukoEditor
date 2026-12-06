//! テスト用の CLAP・VST3 プラグイン（matsuko-plug のテストで使う。配らない）。VST3 は v3 モジュール。
//!
//! - id "jp.matsuko.test.gain"、名前 "Matsuko Test Gain"
//! - ステレオの入出力。音量（パラメーター 1、dB、−60〜+12、初期 0）を掛け、LATENCY サンプル遅らせて出す
//! - 遅れは latency 拡張で知らせる。状態は音量（f64 の 8 バイト）
//! - 画面（gui 拡張）は振りだけ：開くと、画面で音量を −12 dB にしたことにして返し（flush か process の出力のイベント）、
//!   大きさを 400×300 にしてほしいと頼む
#![allow(clippy::missing_safety_doc)]

use clap_sys::entry::clap_plugin_entry;
use clap_sys::events::*;
use clap_sys::ext::audio_ports::*;
use clap_sys::ext::gui::*;
use clap_sys::ext::latency::*;
use clap_sys::ext::params::*;
use clap_sys::ext::state::*;
use clap_sys::factory::plugin_factory::*;
use clap_sys::host::clap_host;
use clap_sys::id::clap_id;
use clap_sys::plugin::*;
use clap_sys::process::*;
use clap_sys::stream::*;
use clap_sys::version::CLAP_VERSION;
use std::ffi::{c_char, c_void, CStr};
use std::ptr::null;

pub mod v3;

/// 決まった遅れ（サンプル）
pub const LATENCY: u32 = 32;
pub const PARAM_GAIN: clap_id = 1;
const ID: &CStr = c"jp.matsuko.test.gain";

struct Features([*const c_char; 3]);
unsafe impl Sync for Features {}
static FEATURES: Features = Features([c"audio-effect".as_ptr(), c"utility".as_ptr(), null()]);

struct Desc(clap_plugin_descriptor);
unsafe impl Sync for Desc {}
static DESC: Desc = Desc(clap_plugin_descriptor {
    clap_version: CLAP_VERSION,
    id: ID.as_ptr(),
    name: c"Matsuko Test Gain".as_ptr(),
    vendor: c"Matsuko".as_ptr(),
    url: c"".as_ptr(),
    manual_url: c"".as_ptr(),
    support_url: c"".as_ptr(),
    version: c"1.0.0".as_ptr(),
    description: c"test".as_ptr(),
    features: &FEATURES.0 as *const _ as *const *const c_char,
});

struct Plug {
    raw: clap_plugin,
    gain_db: f64,
    /// 遅らせるための輪（左右）
    ring: [Vec<f32>; 2],
    pos: usize,
    host: *const clap_host,
    /// 画面で変えたことにした音量（まだ返していないもの）
    gui_edit: Option<f64>,
    /// 画面：作った・大きさ・親の窓
    gui_made: bool,
    gui_size: (u32, u32),
}

/// 画面で変えた値を、出力のイベントで返す
unsafe fn send_edits(m: &mut Plug, out: *const clap_output_events) {
    let Some(v) = m.gui_edit.take() else { return };
    m.gain_db = v;
    if out.is_null() {
        return;
    }
    let e = clap_event_param_value {
        header: clap_event_header {
            size: std::mem::size_of::<clap_event_param_value>() as u32,
            time: 0,
            space_id: CLAP_CORE_EVENT_SPACE_ID,
            type_: CLAP_EVENT_PARAM_VALUE,
            flags: 0,
        },
        param_id: PARAM_GAIN,
        cookie: std::ptr::null_mut(),
        note_id: -1,
        port_index: -1,
        channel: -1,
        key: -1,
        value: v,
    };
    (*out).try_push.unwrap()(out, &e.header);
}

unsafe fn me<'a>(p: *const clap_plugin) -> &'a mut Plug {
    &mut *((*p).plugin_data as *mut Plug)
}

unsafe extern "C" fn init(_: *const clap_plugin) -> bool {
    true
}
unsafe extern "C" fn destroy(p: *const clap_plugin) {
    drop(Box::from_raw((*p).plugin_data as *mut Plug));
}
unsafe extern "C" fn activate(p: *const clap_plugin, _sr: f64, _min: u32, _max: u32) -> bool {
    let m = me(p);
    m.ring = [vec![0.0; LATENCY as usize], vec![0.0; LATENCY as usize]];
    m.pos = 0;
    true
}
unsafe extern "C" fn deactivate(_: *const clap_plugin) {}
unsafe extern "C" fn start(_: *const clap_plugin) -> bool {
    true
}
unsafe extern "C" fn stop(_: *const clap_plugin) {}
unsafe extern "C" fn reset(p: *const clap_plugin) {
    let m = me(p);
    m.ring.iter_mut().for_each(|r| r.fill(0.0));
}
unsafe fn take_events(m: &mut Plug, ev: *const clap_input_events) {
    if ev.is_null() {
        return;
    }
    let ev = &*ev;
    let n = ev.size.map(|f| f(ev)).unwrap_or(0);
    for i in 0..n {
        let h = ev.get.unwrap()(ev, i);
        if !h.is_null()
            && (*h).space_id == CLAP_CORE_EVENT_SPACE_ID
            && (*h).type_ == CLAP_EVENT_PARAM_VALUE
        {
            let pv = &*(h as *const clap_event_param_value);
            if pv.param_id == PARAM_GAIN {
                m.gain_db = pv.value.clamp(-60.0, 12.0);
            }
        }
    }
}
unsafe extern "C" fn process(
    p: *const clap_plugin,
    pr: *const clap_process,
) -> clap_process_status {
    let m = me(p);
    let pr = &*pr;
    take_events(m, pr.in_events);
    send_edits(m, pr.out_events);
    let g = 10f32.powf(m.gain_db as f32 / 20.0);
    let n = pr.frames_count as usize;
    if pr.audio_inputs_count < 1 || pr.audio_outputs_count < 1 {
        return CLAP_PROCESS_ERROR;
    }
    let (ib, ob) = (&*pr.audio_inputs, &*pr.audio_outputs);
    let pos0 = m.pos;
    for c in 0..2usize {
        let inp = *ib.data32.add(c.min(ib.channel_count as usize - 1));
        let out = *ob.data32.add(c.min(ob.channel_count as usize - 1));
        let mut pos = pos0;
        for i in 0..n {
            let x = *inp.add(i) * g;
            let r = &mut m.ring[c];
            let y = r[pos];
            r[pos] = x;
            *out.add(i) = y;
            pos = (pos + 1) % LATENCY as usize;
        }
        m.pos = pos;
    }
    CLAP_PROCESS_CONTINUE
}

// ---- 拡張 ----
unsafe extern "C" fn ports_count(_: *const clap_plugin, _input: bool) -> u32 {
    1
}
unsafe extern "C" fn ports_get(
    _: *const clap_plugin,
    index: u32,
    _input: bool,
    info: *mut clap_audio_port_info,
) -> bool {
    if index != 0 {
        return false;
    }
    let i = &mut *info;
    i.id = 0;
    i.name = [0; 256];
    i.flags = CLAP_AUDIO_PORT_IS_MAIN;
    i.channel_count = 2;
    i.port_type = CLAP_PORT_STEREO.as_ptr();
    i.in_place_pair = 0;
    true
}
static PORTS: clap_plugin_audio_ports = clap_plugin_audio_ports {
    count: Some(ports_count),
    get: Some(ports_get),
};

unsafe extern "C" fn lat_get(_: *const clap_plugin) -> u32 {
    LATENCY
}
static LAT: clap_plugin_latency = clap_plugin_latency { get: Some(lat_get) };

fn copy_str(dst: &mut [c_char], s: &str) {
    let b = s.as_bytes();
    let n = b.len().min(dst.len() - 1);
    for (d, s) in dst.iter_mut().zip(&b[..n]) {
        *d = *s as c_char;
    }
    dst[n] = 0;
}
unsafe extern "C" fn p_count(_: *const clap_plugin) -> u32 {
    1
}
unsafe extern "C" fn p_info(_: *const clap_plugin, index: u32, info: *mut clap_param_info) -> bool {
    if index != 0 {
        return false;
    }
    let i = &mut *info;
    i.id = PARAM_GAIN;
    i.flags = CLAP_PARAM_IS_AUTOMATABLE;
    i.cookie = std::ptr::null_mut();
    copy_str(&mut i.name, "Gain");
    copy_str(&mut i.module, "");
    i.min_value = -60.0;
    i.max_value = 12.0;
    i.default_value = 0.0;
    true
}
unsafe extern "C" fn p_value(p: *const clap_plugin, id: clap_id, v: *mut f64) -> bool {
    if id != PARAM_GAIN {
        return false;
    }
    *v = me(p).gain_db;
    true
}
unsafe extern "C" fn p_to_text(
    _: *const clap_plugin,
    id: clap_id,
    v: f64,
    out: *mut c_char,
    size: u32,
) -> bool {
    if id != PARAM_GAIN || size == 0 {
        return false;
    }
    let s = format!("{v:.1} dB");
    copy_str(std::slice::from_raw_parts_mut(out, size as usize), &s);
    true
}
unsafe extern "C" fn p_from_text(
    _: *const clap_plugin,
    _: clap_id,
    _: *const c_char,
    _: *mut f64,
) -> bool {
    false
}
unsafe extern "C" fn p_flush(
    p: *const clap_plugin,
    ev: *const clap_input_events,
    out: *const clap_output_events,
) {
    take_events(me(p), ev);
    send_edits(me(p), out);
}
static PARAMS: clap_plugin_params = clap_plugin_params {
    count: Some(p_count),
    get_info: Some(p_info),
    get_value: Some(p_value),
    value_to_text: Some(p_to_text),
    text_to_value: Some(p_from_text),
    flush: Some(p_flush),
};

unsafe extern "C" fn st_save(p: *const clap_plugin, s: *const clap_ostream) -> bool {
    let b = me(p).gain_db.to_le_bytes();
    (*s).write.unwrap()(s, b.as_ptr() as *const c_void, 8) == 8
}
unsafe extern "C" fn st_load(p: *const clap_plugin, s: *const clap_istream) -> bool {
    let mut b = [0u8; 8];
    if (*s).read.unwrap()(s, b.as_mut_ptr() as *mut c_void, 8) != 8 {
        return false;
    }
    me(p).gain_db = f64::from_le_bytes(b);
    true
}
static STATE: clap_plugin_state = clap_plugin_state {
    save: Some(st_save),
    load: Some(st_load),
};

unsafe extern "C" fn get_ext(_: *const clap_plugin, id: *const c_char) -> *const c_void {
    let id = CStr::from_ptr(id);
    if id == CLAP_EXT_AUDIO_PORTS {
        &PORTS as *const _ as *const c_void
    } else if id == CLAP_EXT_LATENCY {
        &LAT as *const _ as *const c_void
    } else if id == CLAP_EXT_PARAMS {
        &PARAMS as *const _ as *const c_void
    } else if id == CLAP_EXT_STATE {
        &STATE as *const _ as *const c_void
    } else if id == CLAP_EXT_GUI {
        &GUI as *const _ as *const c_void
    } else {
        null()
    }
}
unsafe extern "C" fn on_main(_: *const clap_plugin) {}

// ---- 画面（振りだけ） ----
unsafe extern "C" fn g_supported(_: *const clap_plugin, api: *const c_char, fl: bool) -> bool {
    let a = CStr::from_ptr(api);
    !fl && (a == CLAP_WINDOW_API_WIN32 || a == CLAP_WINDOW_API_COCOA || a == CLAP_WINDOW_API_X11)
}
unsafe extern "C" fn g_create(p: *const clap_plugin, api: *const c_char, fl: bool) -> bool {
    if !g_supported(p, api, fl) {
        return false;
    }
    let m = me(p);
    m.gui_made = true;
    m.gui_size = (320, 200);
    true
}
unsafe extern "C" fn g_destroy(p: *const clap_plugin) {
    me(p).gui_made = false;
}
unsafe extern "C" fn g_scale(_: *const clap_plugin, _: f64) -> bool {
    true
}
unsafe extern "C" fn g_size(p: *const clap_plugin, w: *mut u32, h: *mut u32) -> bool {
    let m = me(p);
    (*w, *h) = m.gui_size;
    m.gui_made
}
unsafe extern "C" fn g_can_resize(_: *const clap_plugin) -> bool {
    true
}
unsafe extern "C" fn g_adjust(_: *const clap_plugin, w: *mut u32, h: *mut u32) -> bool {
    *w = (*w).max(100);
    *h = (*h).max(100);
    true
}
unsafe extern "C" fn g_set_size(p: *const clap_plugin, w: u32, h: u32) -> bool {
    me(p).gui_size = (w, h);
    true
}
unsafe extern "C" fn g_parent(p: *const clap_plugin, _: *const clap_window) -> bool {
    me(p).gui_made
}
unsafe extern "C" fn g_show(p: *const clap_plugin) -> bool {
    // 画面で音量を変えたことにする：ホストに受け取りを頼み、大きさも頼む
    let m = me(p);
    m.gui_edit = Some(-12.0);
    let h = m.host;
    if let Some(ge) = (*h).get_extension {
        let hp = ge(h, CLAP_EXT_PARAMS.as_ptr()) as *const clap_host_params;
        if let Some(f) = hp.as_ref().and_then(|x| x.request_flush) {
            f(h);
        }
        let hg = ge(h, CLAP_EXT_GUI.as_ptr()) as *const clap_host_gui;
        if let Some(f) = hg.as_ref().and_then(|x| x.request_resize) {
            f(h, 400, 300);
        }
    }
    true
}
unsafe extern "C" fn g_hide(_: *const clap_plugin) -> bool {
    true
}
static GUI: clap_plugin_gui = clap_plugin_gui {
    is_api_supported: Some(g_supported),
    get_preferred_api: None,
    create: Some(g_create),
    destroy: Some(g_destroy),
    set_scale: Some(g_scale),
    get_size: Some(g_size),
    can_resize: Some(g_can_resize),
    get_resize_hints: None,
    adjust_size: Some(g_adjust),
    set_size: Some(g_set_size),
    set_parent: Some(g_parent),
    set_transient: None,
    suggest_title: None,
    show: Some(g_show),
    hide: Some(g_hide),
};

// ---- 入り口 ----
unsafe extern "C" fn f_count(_: *const clap_plugin_factory) -> u32 {
    1
}
unsafe extern "C" fn f_desc(
    _: *const clap_plugin_factory,
    i: u32,
) -> *const clap_plugin_descriptor {
    if i == 0 {
        &DESC.0
    } else {
        null()
    }
}
unsafe extern "C" fn f_create(
    _: *const clap_plugin_factory,
    host: *const clap_host,
    id: *const c_char,
) -> *const clap_plugin {
    if CStr::from_ptr(id) != ID {
        return null();
    }
    let b = Box::into_raw(Box::new(Plug {
        raw: clap_plugin {
            desc: &DESC.0,
            plugin_data: std::ptr::null_mut(),
            init: Some(init),
            destroy: Some(destroy),
            activate: Some(activate),
            deactivate: Some(deactivate),
            start_processing: Some(start),
            stop_processing: Some(stop),
            reset: Some(reset),
            process: Some(process),
            get_extension: Some(get_ext),
            on_main_thread: Some(on_main),
        },
        gain_db: 0.0,
        ring: [vec![], vec![]],
        pos: 0,
        host,
        gui_edit: None,
        gui_made: false,
        gui_size: (0, 0),
    }));
    (*b).raw.plugin_data = b as *mut c_void;
    &(*b).raw
}
static FACTORY: clap_plugin_factory = clap_plugin_factory {
    get_plugin_count: Some(f_count),
    get_plugin_descriptor: Some(f_desc),
    create_plugin: Some(f_create),
};
unsafe extern "C" fn e_init(_: *const c_char) -> bool {
    true
}
unsafe extern "C" fn e_deinit() {}
unsafe extern "C" fn e_factory(id: *const c_char) -> *const c_void {
    if CStr::from_ptr(id) == CLAP_PLUGIN_FACTORY_ID {
        &FACTORY as *const _ as *const c_void
    } else {
        null()
    }
}

/// CLAP の入り口（ホストはこの名前で探す）
#[no_mangle]
#[allow(non_upper_case_globals)]
pub static clap_entry: clap_plugin_entry = clap_plugin_entry {
    clap_version: CLAP_VERSION,
    init: Some(e_init),
    deinit: Some(e_deinit),
    get_factory: Some(e_factory),
};
