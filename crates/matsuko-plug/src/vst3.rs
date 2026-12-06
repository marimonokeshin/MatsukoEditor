//! VST3 のホスト：モジュール（.vst3）を開き、中のプラグインを作って音を処理する（段階 5-6）。
//!
//! - モジュールは、同じ場所なら 1 回だけ開いて、使うプラグインで分け合う（入り口と出口の関数は 1 回ずつ）
//! - 処理のクラス（IComponent・IAudioProcessor）と操作のクラス（IEditController）を作ってつなぐ。
//!   操作のクラスを分けていないプラグインは、処理のクラスから IEditController を取る
//! - パラメーターの値は VST3 では割合（0〜1）。とびとびのもの（stepCount が 1 以上）は 0〜stepCount の整数で扱い、
//!   ほかは 0〜1 のまま扱う（つまみ・オートメーションは割合の上で動かす。表し方の文字はプラグインに聞く）
//! - 状態は、処理のクラスの状態と操作のクラスの状態を 1 つのバイト列にまとめる（`MKV3` ＋ 長さ ＋ 処理 ＋ 操作）
//! - 音はステレオの f32。主な入出力のバスに渡し、ほかのバス（サイドチェーンなど）には無音を渡す
#![allow(non_snake_case)]

use std::cell::{Cell, RefCell};
use std::collections::HashMap;
use std::ffi::{c_char, c_void, CStr};
use std::path::{Path, PathBuf};
use std::ptr::null_mut;
use std::sync::{Arc, Mutex, OnceLock, Weak};

use vst3::{Class, ComPtr, ComWrapper, Interface, Steinberg::Vst::*, Steinberg::*};

use crate::{Edits, Gui, Info, ParamInfo, Parent};

/* ---------------- モジュール ---------------- */

type ExitFn = unsafe extern "system" fn() -> bool;

/// 開いたモジュール。最後の利用者がいなくなったら、出口の関数を呼んで閉じる
struct Lib {
    factory: Option<ComPtr<IPluginFactory>>,
    exit: Option<ExitFn>,
    #[cfg(target_os = "macos")]
    bundle: *mut c_void,
    _lib: libloading::Library,
}
unsafe impl Send for Lib {}
unsafe impl Sync for Lib {}
impl Drop for Lib {
    fn drop(&mut self) {
        self.factory = None;
        if let Some(x) = self.exit {
            unsafe { x() };
        }
        #[cfg(target_os = "macos")]
        if !self.bundle.is_null() {
            unsafe { cf::CFRelease(self.bundle) };
        }
    }
}

#[cfg(target_os = "macos")]
mod cf {
    use std::ffi::c_void;
    #[link(name = "CoreFoundation", kind = "framework")]
    extern "C" {
        pub fn CFURLCreateFromFileSystemRepresentation(
            a: *const c_void,
            buf: *const u8,
            len: isize,
            dir: u8,
        ) -> *mut c_void;
        pub fn CFBundleCreate(a: *const c_void, url: *const c_void) -> *mut c_void;
        pub fn CFRelease(p: *const c_void);
    }
}

fn libs() -> &'static Mutex<HashMap<PathBuf, Weak<Lib>>> {
    static L: OnceLock<Mutex<HashMap<PathBuf, Weak<Lib>>>> = OnceLock::new();
    L.get_or_init(|| Mutex::new(HashMap::new()))
}

/// バンドル（フォルダー）なら、中のこの環境用のファイル。ファイルならそのまま（Windows の古い形）
pub fn binary_of(path: &Path) -> PathBuf {
    if !path.is_dir() {
        return path.to_path_buf();
    }
    let stem = path
        .file_stem()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_default();
    let c = path.join("Contents");
    let cands: Vec<PathBuf> = if cfg!(target_os = "macos") {
        vec![c.join("MacOS").join(&stem)]
    } else if cfg!(windows) {
        let archs: &[&str] = if cfg!(target_arch = "aarch64") {
            &["arm64x-win", "arm64-win", "arm64ec-win"]
        } else {
            &["x86_64-win"]
        };
        archs
            .iter()
            .map(|a| c.join(a).join(format!("{stem}.vst3")))
            .collect()
    } else {
        vec![c
            .join(format!("{}-linux", std::env::consts::ARCH))
            .join(format!("{stem}.so"))]
    };
    cands
        .iter()
        .find(|p| p.exists())
        .cloned()
        .unwrap_or_else(|| cands[0].clone())
}

fn open_lib(path: &Path) -> Result<Arc<Lib>, String> {
    let key = path.to_path_buf();
    let mut m = libs().lock().unwrap();
    if let Some(l) = m.get(&key).and_then(Weak::upgrade) {
        return Ok(l);
    }
    let bin = binary_of(path);
    if !bin.exists() {
        return Err("この環境用のファイルがありません".into());
    }
    let err = |e: libloading::Error| format!("プラグインのファイルを開けません：{e}");
    // Linux は開いたものの印（ハンドル）を入り口に渡す
    #[cfg(all(unix, not(target_os = "macos")))]
    let (lib, handle) = {
        let l = unsafe { libloading::os::unix::Library::new(&bin) }.map_err(err)?;
        let h = l.into_raw();
        (
            libloading::Library::from(unsafe { libloading::os::unix::Library::from_raw(h) }),
            h,
        )
    };
    #[cfg(not(all(unix, not(target_os = "macos"))))]
    let lib = unsafe { libloading::Library::new(&bin) }.map_err(err)?;

    let sym = |n: &[u8]| unsafe { lib.get::<*const c_void>(n).ok().map(|s| *s) };
    let get_factory = sym(b"GetPluginFactory\0").ok_or("VST3 のプラグインではありません")?;
    #[cfg(target_os = "macos")]
    let mut bundle: *mut c_void = null_mut();
    let (entry_ok, exit) = unsafe {
        #[cfg(windows)]
        {
            let ok = match sym(b"InitDll\0") {
                Some(f) => std::mem::transmute::<*const c_void, ExitFn>(f)(),
                None => true,
            };
            (ok, sym(b"ExitDll\0"))
        }
        #[cfg(target_os = "macos")]
        {
            let p = path.to_string_lossy();
            let url = cf::CFURLCreateFromFileSystemRepresentation(
                std::ptr::null(),
                p.as_ptr(),
                p.len() as isize,
                1,
            );
            if !url.is_null() {
                bundle = cf::CFBundleCreate(std::ptr::null(), url);
                cf::CFRelease(url);
            }
            let ok = match sym(b"bundleEntry\0").or_else(|| sym(b"BundleEntry\0")) {
                Some(f) => std::mem::transmute::<
                    *const c_void,
                    unsafe extern "system" fn(*mut c_void) -> bool,
                >(f)(bundle),
                None => true,
            };
            (ok, sym(b"bundleExit\0").or_else(|| sym(b"BundleExit\0")))
        }
        #[cfg(all(unix, not(target_os = "macos")))]
        {
            let ok = match sym(b"ModuleEntry\0") {
                Some(f) => std::mem::transmute::<
                    *const c_void,
                    unsafe extern "system" fn(*mut c_void) -> bool,
                >(f)(handle),
                None => true,
            };
            (ok, sym(b"ModuleExit\0"))
        }
    };
    let exit = exit.map(|f| unsafe { std::mem::transmute::<*const c_void, ExitFn>(f) });
    let mut l = Lib {
        factory: None,
        exit: None,
        #[cfg(target_os = "macos")]
        bundle,
        _lib: lib,
    };
    if !entry_ok {
        return Err("プラグインの準備ができませんでした".into());
    }
    l.exit = exit;
    let gf: unsafe extern "system" fn() -> *mut IPluginFactory =
        unsafe { std::mem::transmute(get_factory) };
    l.factory = unsafe { ComPtr::from_raw(gf()) };
    if l.factory.is_none() {
        return Err("プラグインの一覧がありません".into());
    }
    let l = Arc::new(l);
    m.insert(key, Arc::downgrade(&l));
    Ok(l)
}

/* ---------------- 文字・id ---------------- */

fn cstr(b: &[c_char]) -> String {
    let b: Vec<u8> = b
        .iter()
        .take_while(|c| **c != 0)
        .map(|c| *c as u8)
        .collect();
    String::from_utf8_lossy(&b).into_owned()
}
fn wstr(b: &[TChar]) -> String {
    let n = b.iter().position(|c| *c == 0).unwrap_or(b.len());
    let v: Vec<u16> = b[..n].to_vec();
    String::from_utf16_lossy(&v)
}
fn copy_w(src: &str, dst: &mut [TChar]) {
    let mut n = 0;
    for (d, s) in dst.iter_mut().zip(src.encode_utf16()) {
        *d = s as TChar;
        n += 1;
    }
    dst[n.min(dst.len() - 1)] = 0;
}

/// Windows では id の前半のバイトの並びが逆（COM の GUID の形）。どの環境でも同じ文字になるようにそろえる
fn swap_win(b: [u8; 16]) -> [u8; 16] {
    if cfg!(windows) {
        [
            b[3], b[2], b[1], b[0], b[5], b[4], b[7], b[6], b[8], b[9], b[10], b[11], b[12], b[13],
            b[14], b[15],
        ]
    } else {
        b
    }
}
/// クラスの id を 32 文字の 16 進に
pub fn cid_text(c: &TUID) -> String {
    swap_win(c.map(|x| x as u8))
        .iter()
        .map(|b| format!("{b:02X}"))
        .collect()
}
/// 32 文字の 16 進を、クラスの id に
pub fn cid_parse(s: &str) -> Option<TUID> {
    if s.len() != 32 || !s.is_ascii() {
        return None;
    }
    let mut b = [0u8; 16];
    for (i, x) in b.iter_mut().enumerate() {
        *x = u8::from_str_radix(&s[i * 2..i * 2 + 2], 16).ok()?;
    }
    Some(swap_win(b).map(|x| x as c_char))
}
fn iid<I: Interface>() -> TUID {
    I::IID.map(|x| x as c_char)
}

/// 種類（"Fx|EQ"）を、CLAP と同じ呼び方も足した一覧に
fn features_of(sub: &str) -> Vec<String> {
    let mut out = vec![];
    let parts: Vec<&str> = sub.split('|').filter(|s| !s.is_empty()).collect();
    if parts.contains(&"Fx") {
        out.push("audio-effect".to_string());
    }
    if parts.contains(&"Instrument") {
        out.push("instrument".to_string());
    }
    out.extend(parts.iter().map(|s| s.to_ascii_lowercase()));
    out
}

const AUDIO_CLASS: &str = "Audio Module Class";

/// .vst3 の中のエフェクト・楽器を全部出す（落ちることがあるので、アプリは別プロセスで呼ぶ）
pub fn scan(path: &Path) -> Result<Vec<Info>, String> {
    let l = open_lib(path)?;
    let f = l.factory.as_ref().unwrap();
    let mut fi: PFactoryInfo = unsafe { std::mem::zeroed() };
    unsafe { f.getFactoryInfo(&mut fi) };
    let fvendor = cstr(&fi.vendor);
    let f2 = f.cast::<IPluginFactory2>();
    let n = unsafe { f.countClasses() };
    let mut out = vec![];
    for i in 0..n {
        let info = if let Some(f2) = &f2 {
            let mut c: PClassInfo2 = unsafe { std::mem::zeroed() };
            if unsafe { f2.getClassInfo2(i, &mut c) } != kResultOk {
                continue;
            }
            if cstr(&c.category) != AUDIO_CLASS {
                continue;
            }
            let v = cstr(&c.vendor);
            Info {
                format: "vst3".into(),
                path: path.to_string_lossy().into_owned(),
                id: cid_text(&c.cid),
                name: cstr(&c.name),
                vendor: if v.is_empty() { fvendor.clone() } else { v },
                version: cstr(&c.version),
                features: features_of(&cstr(&c.subCategories)),
            }
        } else {
            let mut c: PClassInfo = unsafe { std::mem::zeroed() };
            if unsafe { f.getClassInfo(i, &mut c) } != kResultOk {
                continue;
            }
            if cstr(&c.category) != AUDIO_CLASS {
                continue;
            }
            Info {
                format: "vst3".into(),
                path: path.to_string_lossy().into_owned(),
                id: cid_text(&c.cid),
                name: cstr(&c.name),
                vendor: fvendor.clone(),
                version: String::new(),
                features: vec![],
            }
        };
        out.push(info);
    }
    Ok(out)
}

/* ---------------- ホストの側の COM の物 ---------------- */

/// ホスト（プラグインの initialize に渡す）。プラグインはここから伝言（IMessage）を作る
struct HostApp;
impl Class for HostApp {
    type Interfaces = (IHostApplication,);
}
impl IHostApplicationTrait for HostApp {
    unsafe fn getName(&self, name: *mut String128) -> tresult {
        copy_w("Matsuko Editor", &mut *name);
        kResultOk
    }
    unsafe fn createInstance(
        &self,
        cid: *mut TUID,
        iid_: *mut TUID,
        obj: *mut *mut c_void,
    ) -> tresult {
        *obj = null_mut();
        if *cid == iid::<IMessage>() {
            let m = ComWrapper::new(Message {
                id: Mutex::new(None),
                attrs: ComWrapper::new(Attrs::default()),
            });
            let p = m.to_com_ptr::<FUnknown>().unwrap();
            let raw = p.as_ptr();
            return ((*(*raw).vtbl).queryInterface)(raw, iid_, obj);
        }
        kResultFalse
    }
}

/// 伝言（処理のクラスと操作のクラスのあいだでやりとりする）
struct Message {
    id: Mutex<Option<std::ffi::CString>>,
    attrs: ComWrapper<Attrs>,
}
unsafe impl Send for Message {}
unsafe impl Sync for Message {}
impl Class for Message {
    type Interfaces = (IMessage,);
}
impl IMessageTrait for Message {
    unsafe fn getMessageID(&self) -> FIDString {
        self.id
            .lock()
            .unwrap()
            .as_ref()
            .map(|s| s.as_ptr())
            .unwrap_or(std::ptr::null())
    }
    unsafe fn setMessageID(&self, id: FIDString) {
        *self.id.lock().unwrap() = if id.is_null() {
            None
        } else {
            Some(CStr::from_ptr(id).to_owned())
        };
    }
    unsafe fn getAttributes(&self) -> *mut IAttributeList {
        self.attrs
            .as_com_ref::<IAttributeList>()
            .map(|r| r.as_ptr())
            .unwrap_or(null_mut())
    }
}

enum Attr {
    Int(i64),
    Float(f64),
    Str(Vec<TChar>),
    Bin(Vec<u8>),
}
#[derive(Default)]
struct Attrs(Mutex<HashMap<String, Attr>>);
impl Class for Attrs {
    type Interfaces = (IAttributeList,);
}
unsafe fn key(id: IAttributeList_::AttrID) -> String {
    if id.is_null() {
        String::new()
    } else {
        CStr::from_ptr(id).to_string_lossy().into_owned()
    }
}
impl IAttributeListTrait for Attrs {
    unsafe fn setInt(&self, id: IAttributeList_::AttrID, v: int64) -> tresult {
        self.0.lock().unwrap().insert(key(id), Attr::Int(v));
        kResultOk
    }
    unsafe fn getInt(&self, id: IAttributeList_::AttrID, v: *mut int64) -> tresult {
        match self.0.lock().unwrap().get(&key(id)) {
            Some(Attr::Int(x)) => {
                *v = *x;
                kResultOk
            }
            _ => kResultFalse,
        }
    }
    unsafe fn setFloat(&self, id: IAttributeList_::AttrID, v: f64) -> tresult {
        self.0.lock().unwrap().insert(key(id), Attr::Float(v));
        kResultOk
    }
    unsafe fn getFloat(&self, id: IAttributeList_::AttrID, v: *mut f64) -> tresult {
        match self.0.lock().unwrap().get(&key(id)) {
            Some(Attr::Float(x)) => {
                *v = *x;
                kResultOk
            }
            _ => kResultFalse,
        }
    }
    unsafe fn setString(&self, id: IAttributeList_::AttrID, s: *const TChar) -> tresult {
        let mut v = vec![];
        if !s.is_null() {
            let mut i = 0;
            while *s.add(i) != 0 {
                v.push(*s.add(i));
                i += 1;
            }
        }
        self.0.lock().unwrap().insert(key(id), Attr::Str(v));
        kResultOk
    }
    unsafe fn getString(
        &self,
        id: IAttributeList_::AttrID,
        s: *mut TChar,
        size: uint32,
    ) -> tresult {
        match self.0.lock().unwrap().get(&key(id)) {
            Some(Attr::Str(x)) => {
                let cap = size as usize / std::mem::size_of::<TChar>();
                if cap == 0 {
                    return kResultFalse;
                }
                let n = x.len().min(cap - 1);
                std::ptr::copy_nonoverlapping(x.as_ptr(), s, n);
                *s.add(n) = 0;
                kResultOk
            }
            _ => kResultFalse,
        }
    }
    unsafe fn setBinary(
        &self,
        id: IAttributeList_::AttrID,
        d: *const c_void,
        size: uint32,
    ) -> tresult {
        let v = if d.is_null() {
            vec![]
        } else {
            std::slice::from_raw_parts(d as *const u8, size as usize).to_vec()
        };
        self.0.lock().unwrap().insert(key(id), Attr::Bin(v));
        kResultOk
    }
    unsafe fn getBinary(
        &self,
        id: IAttributeList_::AttrID,
        d: *mut *const c_void,
        size: *mut uint32,
    ) -> tresult {
        // 中身は伝言が消えるまで動かないので、場所をそのまま渡す
        match self.0.lock().unwrap().get(&key(id)) {
            Some(Attr::Bin(x)) => {
                *d = x.as_ptr() as *const c_void;
                *size = x.len() as uint32;
                kResultOk
            }
            _ => kResultFalse,
        }
    }
}

/// 操作のクラスからの知らせ（プラグインの画面でつまみを動かしたとき）。値は割合なので、扱う値に直して覚える
struct Handler {
    edits: Arc<Edits>,
    scale: OnceLock<Arc<HashMap<u32, f64>>>,
}
impl Class for Handler {
    type Interfaces = (IComponentHandler,);
}
impl IComponentHandlerTrait for Handler {
    unsafe fn beginEdit(&self, _id: ParamID) -> tresult {
        kResultOk
    }
    unsafe fn performEdit(&self, id: ParamID, v: ParamValue) -> tresult {
        let sc = self
            .scale
            .get()
            .and_then(|m| m.get(&id).copied())
            .unwrap_or(1.0);
        self.edits.push(id, v * sc);
        kResultOk
    }
    unsafe fn endEdit(&self, _id: ParamID) -> tresult {
        kResultOk
    }
    unsafe fn restartComponent(&self, _flags: int32) -> tresult {
        kResultOk
    }
}

/// 状態の読み書きに使う流れ
#[derive(Default)]
struct Stream {
    data: RefCell<Vec<u8>>,
    pos: Cell<usize>,
}
impl Class for Stream {
    type Interfaces = (IBStream,);
}
impl IBStreamTrait for Stream {
    unsafe fn read(&self, buf: *mut c_void, n: int32, got: *mut int32) -> tresult {
        let d = self.data.borrow();
        let p = self.pos.get().min(d.len());
        let k = (n.max(0) as usize).min(d.len() - p);
        if k > 0 {
            std::ptr::copy_nonoverlapping(d.as_ptr().add(p), buf as *mut u8, k);
        }
        self.pos.set(p + k);
        if !got.is_null() {
            *got = k as int32;
        }
        kResultOk
    }
    unsafe fn write(&self, buf: *mut c_void, n: int32, put: *mut int32) -> tresult {
        let n = n.max(0) as usize;
        let mut d = self.data.borrow_mut();
        let p = self.pos.get();
        if d.len() < p + n {
            d.resize(p + n, 0);
        }
        if n > 0 {
            std::ptr::copy_nonoverlapping(buf as *const u8, d.as_mut_ptr().add(p), n);
        }
        self.pos.set(p + n);
        if !put.is_null() {
            *put = n as int32;
        }
        kResultOk
    }
    unsafe fn seek(&self, pos: int64, mode: int32, result: *mut int64) -> tresult {
        let base = match mode {
            0 => 0,
            1 => self.pos.get() as i64,
            2 => self.data.borrow().len() as i64,
            _ => return kInvalidArgument,
        };
        let p = (base + pos).max(0);
        self.pos.set(p as usize);
        if !result.is_null() {
            *result = p;
        }
        kResultOk
    }
    unsafe fn tell(&self, pos: *mut int64) -> tresult {
        if !pos.is_null() {
            *pos = self.pos.get() as int64;
        }
        kResultOk
    }
}
fn stream(data: Vec<u8>) -> ComWrapper<Stream> {
    ComWrapper::new(Stream {
        data: RefCell::new(data),
        pos: Cell::new(0),
    })
}
fn sptr(s: &ComWrapper<Stream>) -> *mut IBStream {
    s.as_com_ref::<IBStream>().unwrap().as_ptr()
}

/// パラメーター 1 つの変更の列
struct Queue {
    id: Cell<ParamID>,
    pts: RefCell<Vec<(int32, ParamValue)>>,
}
impl Class for Queue {
    type Interfaces = (IParamValueQueue,);
}
impl IParamValueQueueTrait for Queue {
    unsafe fn getParameterId(&self) -> ParamID {
        self.id.get()
    }
    unsafe fn getPointCount(&self) -> int32 {
        self.pts.borrow().len() as int32
    }
    unsafe fn getPoint(&self, i: int32, off: *mut int32, v: *mut ParamValue) -> tresult {
        match self.pts.borrow().get(i.max(0) as usize) {
            Some(&(o, x)) => {
                *off = o;
                *v = x;
                kResultOk
            }
            None => kResultFalse,
        }
    }
    unsafe fn addPoint(&self, off: int32, v: ParamValue, i: *mut int32) -> tresult {
        let mut p = self.pts.borrow_mut();
        p.push((off, v));
        if !i.is_null() {
            *i = p.len() as int32 - 1;
        }
        kResultOk
    }
}

/// パラメーターの変更（処理に渡すもの・プラグインから返るもの）
struct Changes {
    n: Cell<usize>,
    qs: RefCell<Vec<ComWrapper<Queue>>>,
}
impl Class for Changes {
    type Interfaces = (IParameterChanges,);
}
impl Changes {
    fn new() -> ComWrapper<Changes> {
        ComWrapper::new(Changes {
            n: Cell::new(0),
            qs: RefCell::new(vec![]),
        })
    }
    fn slot(&self, id: ParamID) -> usize {
        let n = self.n.get();
        let mut qs = self.qs.borrow_mut();
        if let Some(i) = qs[..n].iter().position(|q| q.id.get() == id) {
            return i;
        }
        if qs.len() <= n {
            qs.push(ComWrapper::new(Queue {
                id: Cell::new(0),
                pts: RefCell::new(Vec::with_capacity(4)),
            }));
        }
        qs[n].id.set(id);
        qs[n].pts.borrow_mut().clear();
        self.n.set(n + 1);
        n
    }
    fn clear(&self) {
        self.n.set(0);
    }
}
impl IParameterChangesTrait for Changes {
    unsafe fn getParameterCount(&self) -> int32 {
        self.n.get() as int32
    }
    unsafe fn getParameterData(&self, i: int32) -> *mut IParamValueQueue {
        if i < 0 || i as usize >= self.n.get() {
            return null_mut();
        }
        self.qs.borrow()[i as usize]
            .as_com_ref::<IParamValueQueue>()
            .map(|r| r.as_ptr())
            .unwrap_or(null_mut())
    }
    unsafe fn addParameterData(&self, id: *const ParamID, i: *mut int32) -> *mut IParamValueQueue {
        if id.is_null() {
            return null_mut();
        }
        let k = self.slot(*id);
        if !i.is_null() {
            *i = k as int32;
        }
        self.getParameterData(k as int32)
    }
}

/* ---------------- プラグイン ---------------- */

/// 主なスレッドから、パラメーターの値と文字を読む・操作のクラスに値を知らせるもの
pub struct Peek {
    comp: ComPtr<IComponent>,
    ctrl: Option<ComPtr<IEditController>>,
    scale: Arc<HashMap<u32, f64>>,
    edits: Arc<Edits>,
}
unsafe impl Send for Peek {}
impl Peek {
    fn sc(&self, id: u32) -> f64 {
        self.scale.get(&id).copied().unwrap_or(1.0)
    }
    pub fn value(&self, id: u32) -> Option<f64> {
        let c = self.ctrl.as_ref()?;
        self.scale.get(&id)?;
        Some(unsafe { c.getParamNormalized(id) } * self.sc(id))
    }
    pub fn text(&self, id: u32, v: f64) -> Option<String> {
        let c = self.ctrl.as_ref()?;
        let mut s: String128 = [0; 128];
        if unsafe { c.getParamStringByValue(id, v / self.sc(id), &mut s) } != kResultOk {
            return None;
        }
        Some(wstr(&s))
    }
    /// 操作のクラスに値を知らせる（処理のクラスには、次の処理で渡す）
    pub fn set(&self, id: u32, v: f64) {
        if let Some(c) = &self.ctrl {
            unsafe { c.setParamNormalized(id, v / self.sc(id)) };
        }
    }
    /// 状態（主なスレッドから）
    pub fn state(&self) -> Option<Vec<u8>> {
        save_state(&self.comp, self.ctrl.as_ref())
    }
    /// 画面（主なスレッドから）
    pub fn gui(&self) -> Option<V3Gui> {
        gui_of(self.ctrl.as_ref()?, &self.edits)
    }
}

fn gui_of(c: &ComPtr<IEditController>, edits: &Arc<Edits>) -> Option<V3Gui> {
    let v = unsafe { c.createView(c"editor".as_ptr()) };
    let view = unsafe { ComPtr::from_raw(v) }?;
    Some(V3Gui {
        view,
        frame: ComWrapper::new(Frame {
            edits: edits.clone(),
        }),
        attached: false,
    })
}

/// 処理のクラスと操作のクラスの状態をまとめる（`MKV3` ＋ 長さ ＋ 処理 ＋ 操作）
fn save_state(
    comp: &ComPtr<IComponent>,
    ctrl: Option<&ComPtr<IEditController>>,
) -> Option<Vec<u8>> {
    let a = stream(vec![]);
    if unsafe { comp.getState(sptr(&a)) } != kResultOk {
        return None;
    }
    let a = a.data.borrow().clone();
    let mut b = vec![];
    if let Some(c) = ctrl {
        let s = stream(vec![]);
        if unsafe { c.getState(sptr(&s)) } == kResultOk {
            b = s.data.borrow().clone();
        }
    }
    let mut out = b"MKV3".to_vec();
    out.extend_from_slice(&(a.len() as u32).to_le_bytes());
    out.extend_from_slice(&a);
    out.extend_from_slice(&b);
    Some(out)
}

/// プラグインの画面からの「大きさを変えて」を受け取る
struct Frame {
    edits: Arc<Edits>,
}
impl Class for Frame {
    type Interfaces = (IPlugFrame,);
}
impl IPlugFrameTrait for Frame {
    unsafe fn resizeView(&self, _view: *mut IPlugView, r: *mut ViewRect) -> tresult {
        if r.is_null() {
            return kInvalidArgument;
        }
        let r = &*r;
        *self.edits.resize.lock().unwrap() = Some((
            (r.right - r.left).max(1) as u32,
            (r.bottom - r.top).max(1) as u32,
        ));
        kResultOk
    }
}

/// VST3 のプラグインの画面（IPlugView）
pub struct V3Gui {
    view: ComPtr<IPlugView>,
    frame: ComWrapper<Frame>,
    attached: bool,
}
unsafe impl Send for V3Gui {}

impl Gui for V3Gui {
    fn open(&mut self, parent: Parent, scale: f64) -> Result<(u32, u32), String> {
        let (ty, ptr) = match parent {
            Parent::Win32(p) => (kPlatformTypeHWND, p),
            Parent::Cocoa(p) => (kPlatformTypeNSView, p),
            Parent::X11(x) => (kPlatformTypeX11EmbedWindowID, x as usize as *mut c_void),
        };
        unsafe {
            if self.view.isPlatformTypeSupported(ty) != kResultOk {
                return Err("このプラグインは、この環境の窓に画面を出せません".into());
            }
            self.view
                .setFrame(self.frame.as_com_ref::<IPlugFrame>().unwrap().as_ptr());
            if let Some(cs) = self.view.cast::<IPlugViewContentScaleSupport>() {
                cs.setContentScaleFactor(scale as f32);
            }
            if self.view.attached(ptr, ty) != kResultOk {
                self.view.setFrame(null_mut());
                return Err("プラグインの画面を窓に入れられませんでした".into());
            }
            self.attached = true;
            let mut r: ViewRect = std::mem::zeroed();
            if self.view.getSize(&mut r) != kResultOk || r.right <= r.left {
                return Ok((640, 480));
            }
            Ok(((r.right - r.left) as u32, (r.bottom - r.top) as u32))
        }
    }
    fn resizable(&self) -> bool {
        unsafe { self.view.canResize() == kResultOk }
    }
    fn set_size(&mut self, w: u32, h: u32) -> Option<(u32, u32)> {
        if !self.attached {
            return None;
        }
        let mut r = ViewRect {
            left: 0,
            top: 0,
            right: w as i32,
            bottom: h as i32,
        };
        unsafe {
            self.view.checkSizeConstraint(&mut r);
            (self.view.onSize(&mut r) == kResultOk)
                .then_some(((r.right - r.left) as u32, (r.bottom - r.top) as u32))
        }
    }
    fn close(&mut self) {
        if !self.attached {
            return;
        }
        self.attached = false;
        unsafe {
            self.view.removed();
            self.view.setFrame(null_mut());
        }
    }
}
impl Drop for V3Gui {
    fn drop(&mut self) {
        self.close();
    }
}

/// 作ったプラグイン 1 つ
pub struct Plugin {
    comp: ComPtr<IComponent>,
    proc_: ComPtr<IAudioProcessor>,
    ctrl: Option<ComPtr<IEditController>>,
    /// 操作のクラスを別に作った（terminate を別に呼ぶ）
    separate: bool,
    conns: Option<(ComPtr<IConnectionPoint>, ComPtr<IConnectionPoint>)>,
    _host: ComWrapper<HostApp>,
    _handler: ComWrapper<Handler>,
    chg_in: ComWrapper<Changes>,
    chg_out: ComWrapper<Changes>,
    /// パラメーターの id → 割合に掛ける数（とびとびなら stepCount、ほかは 1）
    scale: Arc<HashMap<u32, f64>>,
    pending: Vec<(u32, f64)>,
    /// バスに渡す音の置き場（入力・出力。チャンネルごと）と、その場所の並び
    ibuf: Vec<Vec<f32>>,
    obuf: Vec<Vec<f32>>,
    _iptr: Vec<*mut f32>,
    _optr: Vec<*mut f32>,
    ibus: Vec<AudioBusBuffers>,
    obus: Vec<AudioBusBuffers>,
    /// 主な入力・出力のチャンネルの数
    ci: usize,
    co: usize,
    ctx: ProcessContext,
    processing: bool,
    active: bool,
    max: usize,
    rate: f64,
    /// プラグインの説明
    pub info: Info,
    _lib: Arc<Lib>,
}
// 主なスレッドと音のスレッドで使い分ける（同時には呼ばない）
unsafe impl Send for Plugin {}

fn channels(a: SpeakerArrangement) -> usize {
    a.count_ones() as usize
}

unsafe fn create<I: Interface>(f: &ComPtr<IPluginFactory>, cid: &TUID) -> Option<ComPtr<I>> {
    let mut obj: *mut c_void = null_mut();
    let i = iid::<I>();
    if f.createInstance(cid.as_ptr(), i.as_ptr(), &mut obj) != kResultOk {
        return None;
    }
    ComPtr::from_raw(obj as *mut I)
}

impl Plugin {
    /// 開いて、有効にする（id：クラスの id の 16 進、rate：サンプルの速さ、max：1 回に処理するいちばん長いフレーム数）
    pub fn open(path: &Path, id: &str, rate: f64, max: usize) -> Result<Plugin, String> {
        let lib = open_lib(path)?;
        let cid =
            cid_parse(id).ok_or_else(|| format!("プラグインの id が正しくありません：{id}"))?;
        let f = lib.factory.as_ref().unwrap();
        let info = scan(path)?
            .into_iter()
            .find(|i| i.id == id)
            .ok_or_else(|| format!("プラグイン {id} がありません"))?;
        let host = ComWrapper::new(HostApp);
        let hptr = host.as_com_ref::<FUnknown>().unwrap().as_ptr();
        unsafe {
            let comp: ComPtr<IComponent> =
                create(f, &cid).ok_or_else(|| format!("プラグイン {id} を作れませんでした"))?;
            if comp.initialize(hptr) != kResultOk {
                return Err("プラグインの準備ができませんでした".into());
            }
            let Some(proc_) = comp.cast::<IAudioProcessor>() else {
                comp.terminate();
                return Err("音を処理しないプラグインです".into());
            };
            // 操作のクラス：別にあれば作る。なければ処理のクラスから取る
            let mut ccid: TUID = [0; 16];
            let mut separate = false;
            let mut ctrl: Option<ComPtr<IEditController>> = None;
            if comp.getControllerClassId(&mut ccid) == kResultOk && ccid != [0; 16] {
                if let Some(c) = create::<IEditController>(f, &ccid) {
                    if c.initialize(hptr) == kResultOk {
                        ctrl = Some(c);
                        separate = true;
                    }
                }
            }
            if ctrl.is_none() {
                ctrl = comp.cast::<IEditController>();
            }
            let handler = ComWrapper::new(Handler {
                edits: Arc::new(Edits::default()),
                scale: OnceLock::new(),
            });
            let mut conns = None;
            if let Some(c) = &ctrl {
                c.setComponentHandler(handler.as_com_ref::<IComponentHandler>().unwrap().as_ptr());
                if separate {
                    if let (Some(a), Some(b)) = (
                        comp.cast::<IConnectionPoint>(),
                        c.cast::<IConnectionPoint>(),
                    ) {
                        a.connect(b.as_ptr());
                        b.connect(a.as_ptr());
                        conns = Some((a, b));
                    }
                    // 処理のクラスの今の状態を、操作のクラスにも知らせる
                    let s = stream(vec![]);
                    if comp.getState(sptr(&s)) == kResultOk {
                        s.pos.set(0);
                        c.setComponentState(sptr(&s));
                    }
                }
            }
            let mut me = Plugin {
                comp,
                proc_,
                ctrl,
                separate,
                conns,
                _host: host,
                _handler: handler,
                chg_in: Changes::new(),
                chg_out: Changes::new(),
                scale: Arc::new(HashMap::new()),
                pending: vec![],
                ibuf: vec![],
                obuf: vec![],
                _iptr: vec![],
                _optr: vec![],
                ibus: vec![],
                obus: vec![],
                ci: 0,
                co: 0,
                ctx: std::mem::zeroed(),
                processing: false,
                active: false,
                max: max.max(1),
                rate,
                info,
                _lib: lib.clone(),
            };
            me.scale = Arc::new(me.params().iter().map(|p| (p.id, p.max)).collect());
            let _ = me._handler.scale.set(me.scale.clone());
            me.setup()?;
            Ok(me)
        }
    }

    /// バスの形を決め、音の置き場を作り、有効にする
    unsafe fn setup(&mut self) -> Result<(), String> {
        let kaudio = MediaTypes_::kAudio as MediaType;
        let (kin, kout) = (
            BusDirections_::kInput as BusDirection,
            BusDirections_::kOutput as BusDirection,
        );
        let nin = self.comp.getBusCount(kaudio, kin).max(0) as usize;
        let nout = self.comp.getBusCount(kaudio, kout).max(0) as usize;
        if nout == 0 {
            return Err("音を出さないプラグインです".into());
        }
        // 主なバスはステレオ、ほかは今の形のまま
        let arr = |dir, n: usize| -> Vec<SpeakerArrangement> {
            (0..n)
                .map(|i| {
                    if i == 0 {
                        return SpeakerArr::kStereo;
                    }
                    let mut a: SpeakerArrangement = 0;
                    self.proc_.getBusArrangement(dir, i as i32, &mut a);
                    a
                })
                .collect()
        };
        let mut ia = arr(kin, nin);
        let mut oa = arr(kout, nout);
        self.proc_.setBusArrangements(
            if nin > 0 { ia.as_mut_ptr() } else { null_mut() },
            nin as i32,
            oa.as_mut_ptr(),
            nout as i32,
        );
        // 受け入れられなかったときは、プラグインの決めた形を使う
        let got = |dir, n: usize| -> Vec<usize> {
            (0..n)
                .map(|i| {
                    let mut a: SpeakerArrangement = 0;
                    if self.proc_.getBusArrangement(dir, i as i32, &mut a) == kResultOk {
                        channels(a)
                    } else {
                        let mut b: BusInfo = std::mem::zeroed();
                        self.comp.getBusInfo(kaudio, dir, i as i32, &mut b);
                        b.channelCount.max(0) as usize
                    }
                })
                .collect()
        };
        let ich = got(kin, nin);
        let och = got(kout, nout);
        for i in 0..nin {
            self.comp
                .activateBus(kaudio, kin, i as i32, (i == 0) as TBool);
        }
        for i in 0..nout {
            self.comp
                .activateBus(kaudio, kout, i as i32, (i == 0) as TBool);
        }
        self.ci = ich.first().copied().unwrap_or(0);
        self.co = och[0];
        if self.co == 0 {
            return Err("音を出さないプラグインです".into());
        }
        if self
            .proc_
            .canProcessSampleSize(SymbolicSampleSizes_::kSample32 as i32)
            != kResultOk
        {
            return Err("32 ビットの音を処理できないプラグインです".into());
        }
        let mut setup = ProcessSetup {
            processMode: ProcessModes_::kRealtime as i32,
            symbolicSampleSize: SymbolicSampleSizes_::kSample32 as i32,
            maxSamplesPerBlock: self.max as i32,
            sampleRate: self.rate,
        };
        if self.proc_.setupProcessing(&mut setup) != kResultOk {
            return Err("プラグインの処理の準備ができませんでした".into());
        }
        // 音の置き場：チャンネルごとに max の長さ。場所の並びはバスごとにまとめる
        self.ibuf = (0..ich.iter().sum::<usize>())
            .map(|_| vec![0.0; self.max])
            .collect();
        self.obuf = (0..och.iter().sum::<usize>())
            .map(|_| vec![0.0; self.max])
            .collect();
        self._iptr = self.ibuf.iter_mut().map(|b| b.as_mut_ptr()).collect();
        self._optr = self.obuf.iter_mut().map(|b| b.as_mut_ptr()).collect();
        let bus = |ptrs: &mut Vec<*mut f32>, chs: &[usize]| -> Vec<AudioBusBuffers> {
            let mut at = 0;
            chs.iter()
                .map(|&n| {
                    let mut b: AudioBusBuffers = std::mem::zeroed();
                    b.numChannels = n as i32;
                    b.__field0.channelBuffers32 = ptrs.as_mut_ptr().add(at);
                    at += n;
                    b
                })
                .collect()
        };
        self.ibus = bus(&mut self._iptr, &ich);
        self.obus = bus(&mut self._optr, &och);
        self.ctx.sampleRate = self.rate;
        self.ctx.tempo = 120.0;
        self.ctx.timeSigNumerator = 4;
        self.ctx.timeSigDenominator = 4;
        if self.comp.setActive(1) != kResultOk {
            return Err("プラグインを有効にできませんでした".into());
        }
        self.active = true;
        Ok(())
    }

    /// 主なスレッドから値を読むためのもの（プラグインより先に捨てること）
    pub fn peek(&self) -> Peek {
        Peek {
            comp: self.comp.clone(),
            ctrl: self.ctrl.clone(),
            scale: self.scale.clone(),
            edits: self.edits(),
        }
    }

    /// パラメーターの一覧（隠すものは除く）。値は割合（とびとびなら 0〜stepCount）
    pub fn params(&self) -> Vec<ParamInfo> {
        let Some(c) = &self.ctrl else {
            return vec![];
        };
        let n = unsafe { c.getParameterCount() };
        let flags = |f: i32, k: ParameterInfo_::ParameterFlags| f & k != 0;
        use ParameterInfo_::ParameterFlags_ as F;
        let mut out = vec![];
        for i in 0..n {
            let mut q: ParameterInfo = unsafe { std::mem::zeroed() };
            if unsafe { c.getParameterInfo(i, &mut q) } != kResultOk {
                continue;
            }
            if flags(q.flags, F::kIsHidden) {
                continue;
            }
            let steps = q.stepCount.max(0) as f64;
            let sc = if steps > 0.0 { steps } else { 1.0 };
            let mut name = wstr(&q.title);
            if name.is_empty() {
                name = wstr(&q.shortTitle);
            }
            out.push(ParamInfo {
                id: q.id,
                name,
                module: String::new(),
                min: 0.0,
                max: sc,
                def: (q.defaultNormalizedValue * sc).clamp(0.0, sc),
                stepped: steps > 0.0,
                automatable: flags(q.flags, F::kCanAutomate),
                readonly: flags(q.flags, F::kIsReadOnly),
            });
        }
        out
    }
    fn sc(&self, id: u32) -> f64 {
        self.scale.get(&id).copied().unwrap_or(1.0)
    }
    /// パラメーターの今の値（操作のクラスに聞く）
    pub fn param(&self, id: u32) -> Option<f64> {
        self.peek().value(id)
    }
    /// パラメーターの値を、プラグインの表し方の文字に
    pub fn param_text(&self, id: u32, v: f64) -> Option<String> {
        self.peek().text(id, v)
    }
    /// パラメーターを変える（次の process で処理のクラスに渡す）
    pub fn set_param(&mut self, id: u32, v: f64) {
        let n = (v / self.sc(id)).clamp(0.0, 1.0);
        if let Some(x) = self.pending.iter_mut().find(|x| x.0 == id) {
            x.1 = n;
        } else {
            self.pending.push((id, n));
        }
    }
    /// 変えたパラメーターを、操作のクラスにすぐ知らせる（処理のクラスには次の process で渡す。主なスレッドから）
    pub fn flush_params(&mut self) {
        if let Some(c) = &self.ctrl {
            for &(id, n) in &self.pending {
                unsafe { c.setParamNormalized(id, n) };
            }
        }
    }
    /// 遅れ（サンプル）
    pub fn latency(&self) -> u32 {
        unsafe { self.proc_.getLatencySamples() }
    }
    /// 状態を保存する（処理のクラスと操作のクラスの状態をまとめたバイト列）
    pub fn save_state(&self) -> Option<Vec<u8>> {
        save_state(&self.comp, self.ctrl.as_ref())
    }
    /// 画面からの変更・頼み
    pub fn edits(&self) -> Arc<Edits> {
        self._handler.edits.clone()
    }
    /// 画面（主なスレッドから。プラグインより先に close して捨てること）
    pub fn gui(&self) -> Option<V3Gui> {
        gui_of(self.ctrl.as_ref()?, &self._handler.edits)
    }
    /// 状態を読み込む（MKV3 で始まらなければ、処理のクラスの状態だけとみなす）
    pub fn load_state(&mut self, data: &[u8]) -> bool {
        let (a, b) = match data.strip_prefix(b"MKV3") {
            Some(r) if r.len() >= 4 => {
                let n = u32::from_le_bytes([r[0], r[1], r[2], r[3]]) as usize;
                let r = &r[4..];
                if n > r.len() {
                    return false;
                }
                (&r[..n], &r[n..])
            }
            _ => (data, &[][..]),
        };
        let s = stream(a.to_vec());
        let ok = unsafe { self.comp.setState(sptr(&s)) } == kResultOk;
        if let Some(c) = &self.ctrl {
            if self.separate {
                let s = stream(a.to_vec());
                unsafe { c.setComponentState(sptr(&s)) };
            }
            if !b.is_empty() {
                let s = stream(b.to_vec());
                unsafe { c.setState(sptr(&s)) };
            }
        }
        ok
    }

    /// 音を処理する（音のスレッドから）。left・right をその場で書きかえる。長さは max ごとに分けて渡す
    pub fn process(&mut self, left: &mut [f32], right: &mut [f32]) -> bool {
        if !self.processing {
            unsafe { self.proc_.setProcessing(1) };
            self.processing = true;
        }
        let n = left.len().min(right.len());
        let mut at = 0;
        while at < n {
            let k = (n - at).min(self.max);
            // 入力：主なバスに左右（モノなら混ぜたもの）、ほかは無音
            for b in self.ibuf.iter_mut() {
                b[..k].fill(0.0);
            }
            match self.ci {
                0 => {}
                1 => {
                    for i in 0..k {
                        self.ibuf[0][i] = 0.5 * (left[at + i] + right[at + i]);
                    }
                }
                _ => {
                    self.ibuf[0][..k].copy_from_slice(&left[at..at + k]);
                    self.ibuf[1][..k].copy_from_slice(&right[at..at + k]);
                }
            }
            self.chg_in.clear();
            for (id, v) in self.pending.drain(..) {
                let i = self.chg_in.slot(id);
                self.chg_in.qs.borrow()[i].pts.borrow_mut().push((0, v));
            }
            self.chg_out.clear();
            let mut d = ProcessData {
                processMode: ProcessModes_::kRealtime as i32,
                symbolicSampleSize: SymbolicSampleSizes_::kSample32 as i32,
                numSamples: k as i32,
                numInputs: self.ibus.len() as i32,
                numOutputs: self.obus.len() as i32,
                inputs: if self.ibus.is_empty() {
                    null_mut()
                } else {
                    self.ibus.as_mut_ptr()
                },
                outputs: self.obus.as_mut_ptr(),
                inputParameterChanges: self
                    .chg_in
                    .as_com_ref::<IParameterChanges>()
                    .unwrap()
                    .as_ptr(),
                outputParameterChanges: self
                    .chg_out
                    .as_com_ref::<IParameterChanges>()
                    .unwrap()
                    .as_ptr(),
                inputEvents: null_mut(),
                outputEvents: null_mut(),
                processContext: &mut self.ctx,
            };
            let r = unsafe { self.proc_.process(&mut d) };
            if r != kResultOk && r != kResultFalse {
                return false;
            }
            // 出力：主なバスの左右（モノなら両方に）
            let (l, rr) = if self.co >= 2 { (0, 1) } else { (0, 0) };
            left[at..at + k].copy_from_slice(&self.obuf[l][..k]);
            right[at..at + k].copy_from_slice(&self.obuf[rr][..k]);
            self.ctx.projectTimeSamples += k as i64;
            self.ctx.continousTimeSamples += k as i64;
            at += k;
        }
        true
    }
    /// 止まっているときの頼みに応える（VST3 は画面の変更を IComponentHandler で受け取るので、することはない）
    pub fn idle(&mut self) {}
    /// 音の続きを捨てる（再生の位置を飛ばしたとき）。処理をいったん止めて、始め直す
    pub fn reset(&mut self) {
        if self.processing {
            unsafe {
                self.proc_.setProcessing(0);
                self.proc_.setProcessing(1);
            }
        }
    }
}

impl Drop for Plugin {
    fn drop(&mut self) {
        unsafe {
            if self.processing {
                self.proc_.setProcessing(0);
            }
            if self.active {
                self.comp.setActive(0);
            }
            if let Some((a, b)) = self.conns.take() {
                a.disconnect(b.as_ptr());
                b.disconnect(a.as_ptr());
            }
            if let Some(c) = &self.ctrl {
                c.setComponentHandler(null_mut());
                if self.separate {
                    c.terminate();
                }
            }
            self.ctrl = None;
            self.comp.terminate();
        }
    }
}
