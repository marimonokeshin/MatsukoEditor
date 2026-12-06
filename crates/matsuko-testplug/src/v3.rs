//! テスト用の VST3 プラグイン（CLAP のものと同じ働き）。
//!
//! - 処理のクラスと操作のクラスを分けて持つ（ホストは両方を作り、処理の状態を操作のクラスにも渡す）
//! - パラメーター 1：音量。VST3 の値は割合（0〜1）で、−60〜+12 dB にあたる。初期は 0 dB
//! - 遅れ LATENCY サンプル。状態は音量の割合（f64 の 8 バイト）
//! - 画面（IPlugView）は振りだけ：窓に入れると、画面で音量を −12 dB にしたことにして performEdit で知らせ、
//!   大きさを 400×300 にしてほしいと頼む
#![allow(non_snake_case)]

use std::ffi::{c_char, c_void};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use std::{ptr, slice};

use vst3::{uid, Class, ComPtr, ComRef, ComWrapper, Steinberg::Vst::*, Steinberg::*};

use crate::LATENCY;

pub const PARAM_GAIN: u32 = 1;
/// 0 dB にあたる割合
pub const DEF: f64 = 60.0 / 72.0;

fn db_of(n: f64) -> f64 {
    -60.0 + 72.0 * n.clamp(0.0, 1.0)
}

fn copy_c(src: &str, dst: &mut [c_char]) {
    let b = src.as_bytes();
    let n = b.len().min(dst.len() - 1);
    for (d, s) in dst.iter_mut().zip(&b[..n]) {
        *d = *s as c_char;
    }
    dst[n] = 0;
}
fn copy_w(src: &str, dst: &mut [TChar]) {
    let mut n = 0;
    for (d, s) in dst.iter_mut().zip(src.encode_utf16()) {
        *d = s as TChar;
        n += 1;
    }
    let n = n.min(dst.len() - 1);
    dst[n] = 0;
}

unsafe fn read_f64(st: *mut IBStream) -> Option<f64> {
    let s = ComRef::from_raw(st)?;
    let mut b = [0u8; 8];
    let mut got = 0;
    if s.read(b.as_mut_ptr() as *mut c_void, 8, &mut got) != kResultOk || got != 8 {
        return None;
    }
    Some(f64::from_le_bytes(b))
}

struct Proc {
    gain: AtomicU64,
    ring: Mutex<([Vec<f32>; 2], usize)>,
}

impl Class for Proc {
    type Interfaces = (IComponent, IAudioProcessor);
}

impl Proc {
    const CID: TUID = uid(0x4D415453, 0x554B4F54, 0x45535450, 0x524F4331);
}

impl IPluginBaseTrait for Proc {
    unsafe fn initialize(&self, _context: *mut FUnknown) -> tresult {
        kResultOk
    }
    unsafe fn terminate(&self) -> tresult {
        kResultOk
    }
}

impl IComponentTrait for Proc {
    unsafe fn getControllerClassId(&self, class_id: *mut TUID) -> tresult {
        *class_id = Ctrl::CID;
        kResultOk
    }
    unsafe fn setIoMode(&self, _mode: IoMode) -> tresult {
        kResultOk
    }
    unsafe fn getBusCount(&self, media: MediaType, _dir: BusDirection) -> i32 {
        (media as MediaTypes == MediaTypes_::kAudio) as i32
    }
    unsafe fn getBusInfo(
        &self,
        media: MediaType,
        dir: BusDirection,
        index: i32,
        bus: *mut BusInfo,
    ) -> tresult {
        if media as MediaTypes != MediaTypes_::kAudio || index != 0 {
            return kInvalidArgument;
        }
        let b = &mut *bus;
        b.mediaType = media;
        b.direction = dir;
        b.channelCount = 2;
        copy_w("Main", &mut b.name);
        b.busType = BusTypes_::kMain as BusType;
        b.flags = BusInfo_::BusFlags_::kDefaultActive;
        kResultOk
    }
    unsafe fn getRoutingInfo(&self, _i: *mut RoutingInfo, _o: *mut RoutingInfo) -> tresult {
        kNotImplemented
    }
    unsafe fn activateBus(&self, _m: MediaType, _d: BusDirection, _i: i32, _s: TBool) -> tresult {
        kResultOk
    }
    unsafe fn setActive(&self, _state: TBool) -> tresult {
        let mut r = self.ring.lock().unwrap();
        *r = (
            [vec![0.0; LATENCY as usize], vec![0.0; LATENCY as usize]],
            0,
        );
        kResultOk
    }
    unsafe fn setState(&self, state: *mut IBStream) -> tresult {
        match read_f64(state) {
            Some(v) => {
                self.gain.store(v.to_bits(), Ordering::Relaxed);
                kResultOk
            }
            None => kResultFalse,
        }
    }
    unsafe fn getState(&self, state: *mut IBStream) -> tresult {
        let Some(s) = ComRef::from_raw(state) else {
            return kInvalidArgument;
        };
        let b = f64::from_bits(self.gain.load(Ordering::Relaxed)).to_le_bytes();
        let mut n = 0;
        s.write(b.as_ptr() as *mut c_void, 8, &mut n)
    }
}

impl IAudioProcessorTrait for Proc {
    unsafe fn setBusArrangements(
        &self,
        inputs: *mut SpeakerArrangement,
        num_ins: i32,
        outputs: *mut SpeakerArrangement,
        num_outs: i32,
    ) -> tresult {
        if num_ins == 1
            && num_outs == 1
            && *inputs == SpeakerArr::kStereo
            && *outputs == SpeakerArr::kStereo
        {
            kResultTrue
        } else {
            kResultFalse
        }
    }
    unsafe fn getBusArrangement(
        &self,
        _dir: BusDirection,
        index: i32,
        arr: *mut SpeakerArrangement,
    ) -> tresult {
        if index != 0 {
            return kInvalidArgument;
        }
        *arr = SpeakerArr::kStereo;
        kResultOk
    }
    unsafe fn canProcessSampleSize(&self, size: i32) -> tresult {
        if size as SymbolicSampleSizes == SymbolicSampleSizes_::kSample32 {
            kResultOk
        } else {
            kNotImplemented
        }
    }
    unsafe fn getLatencySamples(&self) -> u32 {
        LATENCY
    }
    unsafe fn setupProcessing(&self, _setup: *mut ProcessSetup) -> tresult {
        kResultOk
    }
    unsafe fn setProcessing(&self, _state: TBool) -> tresult {
        kResultOk
    }
    unsafe fn process(&self, data: *mut ProcessData) -> tresult {
        let d = &*data;
        if let Some(pc) = ComRef::from_raw(d.inputParameterChanges) {
            for i in 0..pc.getParameterCount() {
                let Some(q) = ComRef::from_raw(pc.getParameterData(i)) else {
                    continue;
                };
                if q.getParameterId() != PARAM_GAIN || q.getPointCount() < 1 {
                    continue;
                }
                let (mut off, mut v) = (0, 0.0);
                if q.getPoint(q.getPointCount() - 1, &mut off, &mut v) == kResultOk {
                    self.gain.store(v.to_bits(), Ordering::Relaxed);
                }
            }
        }
        if d.numInputs < 1 || d.numOutputs < 1 || d.numSamples <= 0 {
            return kResultOk;
        }
        let g = 10f32.powf(db_of(f64::from_bits(self.gain.load(Ordering::Relaxed))) as f32 / 20.0);
        let n = d.numSamples as usize;
        let ib = &*d.inputs;
        let ob = &*d.outputs;
        let ic = slice::from_raw_parts(ib.__field0.channelBuffers32, ib.numChannels as usize);
        let oc = slice::from_raw_parts(ob.__field0.channelBuffers32, ob.numChannels as usize);
        let mut r = self.ring.lock().unwrap();
        let pos0 = r.1;
        let mut pos = pos0;
        for c in 0..2usize {
            let inp = slice::from_raw_parts(ic[c.min(ic.len() - 1)], n);
            let out = slice::from_raw_parts_mut(oc[c.min(oc.len() - 1)], n);
            pos = pos0;
            for i in 0..n {
                let x = inp[i] * g;
                let y = r.0[c][pos];
                r.0[c][pos] = x;
                out[i] = y;
                pos = (pos + 1) % LATENCY as usize;
            }
        }
        r.1 = pos;
        kResultOk
    }
    unsafe fn getTailSamples(&self) -> u32 {
        0
    }
}

struct Ctrl {
    gain: Mutex<f64>,
    handler: Mutex<Option<ComPtr<IComponentHandler>>>,
}
unsafe impl Send for Ctrl {}
unsafe impl Sync for Ctrl {}

/// −12 dB にあたる割合
pub const DB12: f64 = 48.0 / 72.0;

struct View {
    handler: Option<ComPtr<IComponentHandler>>,
    frame: Mutex<Option<ComPtr<IPlugFrame>>>,
    size: Mutex<(i32, i32)>,
    attached: Mutex<bool>,
}
unsafe impl Send for View {}
unsafe impl Sync for View {}
impl Class for View {
    type Interfaces = (IPlugView,);
}
fn supported(t: FIDString) -> bool {
    if t.is_null() {
        return false;
    }
    let t = unsafe { std::ffi::CStr::from_ptr(t) }.to_bytes();
    t == b"HWND" || t == b"NSView" || t == b"X11EmbedWindowID"
}
impl IPlugViewTrait for View {
    unsafe fn isPlatformTypeSupported(&self, t: FIDString) -> tresult {
        if supported(t) {
            kResultOk
        } else {
            kResultFalse
        }
    }
    unsafe fn attached(&self, _parent: *mut c_void, t: FIDString) -> tresult {
        if !supported(t) {
            return kResultFalse;
        }
        *self.attached.lock().unwrap() = true;
        if let Some(h) = &self.handler {
            h.beginEdit(PARAM_GAIN);
            h.performEdit(PARAM_GAIN, DB12);
            h.endEdit(PARAM_GAIN);
        }
        let f = self.frame.lock().unwrap().clone();
        if let Some(f) = f {
            let mut r = ViewRect {
                left: 0,
                top: 0,
                right: 400,
                bottom: 300,
            };
            f.resizeView(ptr::null_mut(), &mut r);
        }
        kResultOk
    }
    unsafe fn removed(&self) -> tresult {
        *self.attached.lock().unwrap() = false;
        kResultOk
    }
    unsafe fn onWheel(&self, _d: f32) -> tresult {
        kResultFalse
    }
    unsafe fn onKeyDown(&self, _k: char16, _c: int16, _m: int16) -> tresult {
        kResultFalse
    }
    unsafe fn onKeyUp(&self, _k: char16, _c: int16, _m: int16) -> tresult {
        kResultFalse
    }
    unsafe fn getSize(&self, r: *mut ViewRect) -> tresult {
        let (w, h) = *self.size.lock().unwrap();
        *r = ViewRect {
            left: 0,
            top: 0,
            right: w,
            bottom: h,
        };
        kResultOk
    }
    unsafe fn onSize(&self, r: *mut ViewRect) -> tresult {
        let r = &*r;
        *self.size.lock().unwrap() = (r.right - r.left, r.bottom - r.top);
        kResultOk
    }
    unsafe fn onFocus(&self, _s: TBool) -> tresult {
        kResultOk
    }
    unsafe fn setFrame(&self, f: *mut IPlugFrame) -> tresult {
        *self.frame.lock().unwrap() = ComRef::from_raw(f).map(|r| r.to_com_ptr());
        kResultOk
    }
    unsafe fn canResize(&self) -> tresult {
        kResultOk
    }
    unsafe fn checkSizeConstraint(&self, r: *mut ViewRect) -> tresult {
        let r = &mut *r;
        r.right = r.right.max(r.left + 100);
        r.bottom = r.bottom.max(r.top + 100);
        kResultOk
    }
}

impl Class for Ctrl {
    type Interfaces = (IEditController,);
}

impl Ctrl {
    const CID: TUID = uid(0x4D415453, 0x554B4F54, 0x45535443, 0x54524C31);
}

impl IPluginBaseTrait for Ctrl {
    unsafe fn initialize(&self, _context: *mut FUnknown) -> tresult {
        kResultOk
    }
    unsafe fn terminate(&self) -> tresult {
        kResultOk
    }
}

impl IEditControllerTrait for Ctrl {
    unsafe fn setComponentState(&self, state: *mut IBStream) -> tresult {
        match read_f64(state) {
            Some(v) => {
                *self.gain.lock().unwrap() = v;
                kResultOk
            }
            None => kResultFalse,
        }
    }
    unsafe fn setState(&self, _state: *mut IBStream) -> tresult {
        kResultOk
    }
    unsafe fn getState(&self, _state: *mut IBStream) -> tresult {
        kResultOk
    }
    unsafe fn getParameterCount(&self) -> i32 {
        1
    }
    unsafe fn getParameterInfo(&self, index: i32, info: *mut ParameterInfo) -> tresult {
        if index != 0 {
            return kInvalidArgument;
        }
        let i = &mut *info;
        i.id = PARAM_GAIN;
        copy_w("Gain", &mut i.title);
        copy_w("Gain", &mut i.shortTitle);
        copy_w("dB", &mut i.units);
        i.stepCount = 0;
        i.defaultNormalizedValue = DEF;
        i.unitId = 0;
        i.flags = ParameterInfo_::ParameterFlags_::kCanAutomate;
        kResultOk
    }
    unsafe fn getParamStringByValue(&self, id: u32, v: f64, s: *mut String128) -> tresult {
        if id != PARAM_GAIN {
            return kInvalidArgument;
        }
        copy_w(&format!("{:.1} dB", db_of(v)), &mut *s);
        kResultOk
    }
    unsafe fn getParamValueByString(&self, _id: u32, _s: *mut TChar, _v: *mut f64) -> tresult {
        kNotImplemented
    }
    unsafe fn normalizedParamToPlain(&self, _id: u32, v: f64) -> f64 {
        db_of(v)
    }
    unsafe fn plainParamToNormalized(&self, _id: u32, v: f64) -> f64 {
        (v + 60.0) / 72.0
    }
    unsafe fn getParamNormalized(&self, id: u32) -> f64 {
        if id == PARAM_GAIN {
            *self.gain.lock().unwrap()
        } else {
            0.0
        }
    }
    unsafe fn setParamNormalized(&self, id: u32, v: f64) -> tresult {
        if id != PARAM_GAIN {
            return kInvalidArgument;
        }
        *self.gain.lock().unwrap() = v;
        kResultOk
    }
    unsafe fn setComponentHandler(&self, h: *mut IComponentHandler) -> tresult {
        *self.handler.lock().unwrap() = ComRef::from_raw(h).map(|r| r.to_com_ptr());
        kResultOk
    }
    unsafe fn createView(&self, _name: *const c_char) -> *mut IPlugView {
        ComWrapper::new(View {
            handler: self.handler.lock().unwrap().clone(),
            frame: Mutex::new(None),
            size: Mutex::new((320, 200)),
            attached: Mutex::new(false),
        })
        .to_com_ptr::<IPlugView>()
        .map(|p| p.into_raw())
        .unwrap_or(ptr::null_mut())
    }
}

struct Factory;

impl Class for Factory {
    type Interfaces = (IPluginFactory2,);
}

impl IPluginFactoryTrait for Factory {
    unsafe fn getFactoryInfo(&self, info: *mut PFactoryInfo) -> tresult {
        let i = &mut *info;
        copy_c("Matsuko", &mut i.vendor);
        copy_c("", &mut i.url);
        copy_c("", &mut i.email);
        i.flags = PFactoryInfo_::FactoryFlags_::kUnicode as int32;
        kResultOk
    }
    unsafe fn countClasses(&self) -> i32 {
        2
    }
    unsafe fn getClassInfo(&self, index: i32, info: *mut PClassInfo) -> tresult {
        let i = &mut *info;
        let (cid, cat) = match index {
            0 => (Proc::CID, "Audio Module Class"),
            1 => (Ctrl::CID, "Component Controller Class"),
            _ => return kInvalidArgument,
        };
        i.cid = cid;
        i.cardinality = PClassInfo_::ClassCardinality_::kManyInstances as int32;
        copy_c(cat, &mut i.category);
        copy_c("Matsuko Test Gain", &mut i.name);
        kResultOk
    }
    unsafe fn createInstance(
        &self,
        cid: FIDString,
        iid: FIDString,
        obj: *mut *mut c_void,
    ) -> tresult {
        let inst = match *(cid as *const TUID) {
            Proc::CID => ComWrapper::new(Proc {
                gain: AtomicU64::new(DEF.to_bits()),
                ring: Mutex::new(([vec![], vec![]], 0)),
            })
            .to_com_ptr::<FUnknown>(),
            Ctrl::CID => ComWrapper::new(Ctrl {
                gain: Mutex::new(DEF),
                handler: Mutex::new(None),
            })
            .to_com_ptr::<FUnknown>(),
            _ => None,
        };
        match inst {
            Some(i) => {
                let p = i.as_ptr();
                ((*(*p).vtbl).queryInterface)(p, iid as *mut TUID, obj)
            }
            None => kInvalidArgument,
        }
    }
}

impl IPluginFactory2Trait for Factory {
    unsafe fn getClassInfo2(&self, index: i32, info: *mut PClassInfo2) -> tresult {
        let i = &mut *info;
        let (cid, cat, sub) = match index {
            0 => (Proc::CID, "Audio Module Class", "Fx|Tools"),
            1 => (Ctrl::CID, "Component Controller Class", ""),
            _ => return kInvalidArgument,
        };
        i.cid = cid;
        i.cardinality = PClassInfo_::ClassCardinality_::kManyInstances as int32;
        copy_c(cat, &mut i.category);
        copy_c("Matsuko Test Gain", &mut i.name);
        i.classFlags = 0;
        copy_c(sub, &mut i.subCategories);
        copy_c("Matsuko", &mut i.vendor);
        copy_c("1.0.0", &mut i.version);
        copy_c("VST 3.7", &mut i.sdkVersion);
        kResultOk
    }
}

#[cfg(target_os = "windows")]
#[no_mangle]
extern "system" fn InitDll() -> bool {
    true
}
#[cfg(target_os = "windows")]
#[no_mangle]
extern "system" fn ExitDll() -> bool {
    true
}
#[cfg(target_os = "macos")]
#[no_mangle]
extern "system" fn bundleEntry(_b: *mut c_void) -> bool {
    true
}
#[cfg(target_os = "macos")]
#[no_mangle]
extern "system" fn bundleExit() -> bool {
    true
}
#[cfg(not(any(target_os = "windows", target_os = "macos")))]
#[no_mangle]
extern "system" fn ModuleEntry(_h: *mut c_void) -> bool {
    true
}
#[cfg(not(any(target_os = "windows", target_os = "macos")))]
#[no_mangle]
extern "system" fn ModuleExit() -> bool {
    true
}

/// VST3 の入り口（ホストはこの名前で探す）
#[no_mangle]
extern "system" fn GetPluginFactory() -> *mut IPluginFactory {
    ComWrapper::new(Factory)
        .to_com_ptr::<IPluginFactory>()
        .map(|p| p.into_raw())
        .unwrap_or(ptr::null_mut())
}
