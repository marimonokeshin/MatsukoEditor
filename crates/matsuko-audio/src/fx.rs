//! 内蔵エフェクト（docs/audio-plan.md の段階 3）。
//!
//! EQ・コンプレッサー・リミッター・ゲート・ディエッサー・リバーブ・ディレイ・ダッキング。
//! ブラウザ版は apps/editor/src/core/fxdsp.ts に同じ計算がある（AudioWorklet で動かす）。
//! 項目と初期値・範囲は apps/editor/src/core/fxdefs.json（画面と共通）。
//! ノイズ除去（dn）はここでは処理しない（素材ごとに先に処理したものを使う。denoise.rs）。
//! プラグイン（plug）は、アプリが作ったもの（`ExtFx`）を `Mix::attach` で差す（docs/plugin-plan.md）。

#![allow(clippy::needless_range_loop)]

use std::collections::BTreeMap;
use std::f64::consts::PI;
use std::sync::{Arc, Mutex, OnceLock};

use serde_json::Value;

use crate::pcm::SR;

/// 種類ごとの項目：名前 → [初期値, 最小, 最大]
type Defs = BTreeMap<String, BTreeMap<String, [f64; 3]>>;
pub fn defs() -> &'static Defs {
    static D: OnceLock<Defs> = OnceLock::new();
    D.get_or_init(|| {
        let v: Value =
            serde_json::from_str(include_str!("../../../apps/editor/src/core/fxdefs.json"))
                .expect("fxdefs.json");
        v.as_object()
            .unwrap()
            .iter()
            .map(|(k, d)| {
                let p = d["p"]
                    .as_object()
                    .unwrap()
                    .iter()
                    .map(|(n, a)| {
                        let a = a.as_array().unwrap();
                        let f = |i: usize| a[i].as_f64().unwrap();
                        (n.clone(), [f(0), f(1), f(2)])
                    })
                    .collect();
                (k.clone(), p)
            })
            .collect()
    })
}

/// 外から差すエフェクト（プラグイン）。音のスレッドから呼ぶ
pub trait ExtFx: Send {
    /// buf（左右交互）をその場で処理する。t はその頭のタイムラインの秒（オートメーションに使う）
    fn run(&mut self, buf: &mut [f32], t: f64);
    /// 再生の位置が飛んだとき
    fn reset(&mut self);
    /// 止まっているときに、アプリが主なスレッドから呼ぶ（プラグインの頼みに応える）
    fn idle(&mut self) {}
}

/// 外から差すエフェクトの持ち手。同じものかは、指す先が同じかで決める
#[derive(Clone)]
pub struct ExtHandle(pub Arc<Mutex<Box<dyn ExtFx>>>);
impl ExtHandle {
    pub fn new(f: impl ExtFx + 'static) -> Self {
        Self(Arc::new(Mutex::new(Box::new(f))))
    }
}
impl std::fmt::Debug for ExtHandle {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "ExtHandle({:p})", Arc::as_ptr(&self.0))
    }
}
impl PartialEq for ExtHandle {
    fn eq(&self, o: &Self) -> bool {
        Arc::ptr_eq(&self.0, &o.0)
    }
}

/// プラグインのエフェクトの中身（model の Fx の fmt・path・pid・st）
#[derive(Debug, Clone, Default, PartialEq)]
pub struct PlugRef {
    /// clap・vst3
    pub fmt: String,
    pub path: String,
    /// プラグインの id
    pub pid: String,
    /// 状態（base64）
    pub st: String,
    /// 画面で変えたパラメーター（id の小さい順。状態を読み込んだあとに渡す）
    pub pv: Vec<(u32, f64)>,
    /// パラメーターのオートメーション（id の小さい順。値は最小〜最大の割合 0〜1。あるものは pv より優先）
    pub pa: Vec<(u32, Vec<matsuko_core::keyframes::Kf>)>,
}
impl PlugRef {
    fn from_model(f: &matsuko_core::model::Fx) -> Option<Self> {
        let s = |n: &str| f.p.get(n).and_then(Value::as_str).unwrap_or("").to_string();
        let mut pv: Vec<(u32, f64)> =
            f.p.get("pv")
                .and_then(Value::as_object)
                .map(|o| {
                    o.iter()
                        .filter_map(|(k, v)| Some((k.parse().ok()?, v.as_f64()?)))
                        .collect()
                })
                .unwrap_or_default();
        pv.sort_by_key(|x| x.0);
        let mut pa: Vec<(u32, Vec<matsuko_core::keyframes::Kf>)> =
            f.p.get("pa")
                .and_then(Value::as_object)
                .map(|o| {
                    o.iter()
                        .filter_map(|(k, v)| {
                            let mut l: Vec<matsuko_core::keyframes::Kf> =
                                serde_json::from_value(v.clone()).ok()?;
                            l.sort_by(|a, b| a.t.total_cmp(&b.t));
                            (!l.is_empty()).then_some((k.parse().ok()?, l))
                        })
                        .collect()
                })
                .unwrap_or_default();
        pa.sort_by_key(|x| x.0);
        let r = Self {
            fmt: s("fmt"),
            path: s("path"),
            pid: s("pid"),
            st: s("st"),
            pv,
            pa,
        };
        (!r.path.is_empty()).then_some(r)
    }
}

/// 画面の 1 つのエフェクト（種類・項目）。範囲の外の値は範囲に収める
#[derive(Debug, Clone, PartialEq)]
pub struct Spec {
    pub id: String,
    pub kind: String,
    pub p: BTreeMap<String, f64>,
    /// ダッキングのきっかけにするトラックの番号
    pub key: Option<usize>,
    /// プラグイン（kind が plug のとき）と、差したもの（差すまでは None で、鳴らさない）
    pub plug: Option<PlugRef>,
    pub ext: Option<ExtHandle>,
    /// 遅れ（サンプル。差したプラグインのもの）
    pub lat: u32,
}

impl Spec {
    /// model の Fx から（使えない種類・止めているものは None）
    pub fn from_model(f: &matsuko_core::model::Fx) -> Option<Self> {
        if f.off {
            return None;
        }
        if f.k == "plug" {
            return Some(Self {
                id: f.id.clone(),
                kind: f.k.clone(),
                p: BTreeMap::new(),
                key: None,
                plug: Some(PlugRef::from_model(f)?),
                ext: None,
                lat: 0,
            });
        }
        let d = defs().get(&f.k)?;
        let p = d
            .iter()
            .map(|(n, a)| {
                let v = f.p.get(n).and_then(Value::as_f64).unwrap_or(a[0]);
                (n.clone(), v.clamp(a[1], a[2]))
            })
            .collect();
        Some(Self {
            id: f.id.clone(),
            kind: f.k.clone(),
            p,
            key: None,
            plug: None,
            ext: None,
            lat: 0,
        })
    }
    pub fn get(&self, n: &str) -> f64 {
        self.p.get(n).copied().unwrap_or(0.0)
    }
}

#[inline]
fn db2(db: f64) -> f64 {
    10f64.powf(db / 20.0)
}
#[inline]
fn lin_db(x: f32) -> f32 {
    20.0 * (x + 1e-9).log10()
}
/// 時定数（ms）の 1 次の係数
fn coef(ms: f64) -> f32 {
    if ms <= 0.0 {
        0.0
    } else {
        (-1.0 / (ms * 0.001 * SR as f64)).exp() as f32
    }
}

/// 双 2 次フィルター（RBJ。左右）
#[derive(Debug, Clone, Default)]
pub struct Bq {
    b: [f32; 3],
    a: [f32; 2],
    z: [[f32; 2]; 2],
    pub on: bool,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum BqType {
    Hp,
    Lp,
    LowShelf,
    HighShelf,
    Peak,
}

/// RBJ の係数（b0, b1, b2, a1, a2。a0 で割ったもの）
pub fn bq_coefs(t: BqType, f: f64, g: f64, q: f64) -> [f64; 5] {
    let w = 2.0 * PI * f.clamp(10.0, SR as f64 * 0.49) / SR as f64;
    let (s, c) = w.sin_cos();
    let a = 10f64.powf(g / 40.0);
    let al = s / (2.0 * q.max(0.05));
    let sa = 2.0 * a.sqrt() * (s / 2.0 * 2f64.sqrt());
    let (b0, b1, b2, a0, a1, a2) = match t {
        BqType::Hp => (
            (1.0 + c) / 2.0,
            -(1.0 + c),
            (1.0 + c) / 2.0,
            1.0 + al,
            -2.0 * c,
            1.0 - al,
        ),
        BqType::Lp => (
            (1.0 - c) / 2.0,
            1.0 - c,
            (1.0 - c) / 2.0,
            1.0 + al,
            -2.0 * c,
            1.0 - al,
        ),
        BqType::Peak => (
            1.0 + al * a,
            -2.0 * c,
            1.0 - al * a,
            1.0 + al / a,
            -2.0 * c,
            1.0 - al / a,
        ),
        BqType::LowShelf => (
            a * ((a + 1.0) - (a - 1.0) * c + sa),
            2.0 * a * ((a - 1.0) - (a + 1.0) * c),
            a * ((a + 1.0) - (a - 1.0) * c - sa),
            (a + 1.0) + (a - 1.0) * c + sa,
            -2.0 * ((a - 1.0) + (a + 1.0) * c),
            (a + 1.0) + (a - 1.0) * c - sa,
        ),
        BqType::HighShelf => (
            a * ((a + 1.0) + (a - 1.0) * c + sa),
            -2.0 * a * ((a - 1.0) + (a + 1.0) * c),
            a * ((a + 1.0) + (a - 1.0) * c - sa),
            (a + 1.0) - (a - 1.0) * c + sa,
            2.0 * ((a - 1.0) - (a + 1.0) * c),
            (a + 1.0) - (a - 1.0) * c - sa,
        ),
    };
    [b0 / a0, b1 / a0, b2 / a0, a1 / a0, a2 / a0]
}

impl Bq {
    pub fn set(&mut self, t: BqType, f: f64, g: f64, q: f64) {
        let k = bq_coefs(t, f, g, q);
        self.b = [k[0] as f32, k[1] as f32, k[2] as f32];
        self.a = [k[3] as f32, k[4] as f32];
        self.on = true;
    }
    #[inline]
    pub fn run(&mut self, ch: usize, x: f32) -> f32 {
        let z = &mut self.z[ch];
        let y = self.b[0] * x + z[0];
        z[0] = self.b[1] * x - self.a[0] * y + z[1];
        z[1] = self.b[2] * x - self.a[1] * y;
        y
    }
    fn reset(&mut self) {
        self.z = [[0.0; 2]; 2];
    }
}

/* ---------------- EQ ---------------- */
#[derive(Debug, Clone, Default)]
struct Eq {
    f: [Bq; 6],
}
impl Eq {
    fn set(&mut self, s: &Spec) {
        let lc = s.get("lc");
        let hc = s.get("hc");
        let bands = [
            (
                lc > 0.0,
                BqType::Hp,
                lc,
                0.0,
                std::f64::consts::FRAC_1_SQRT_2,
            ),
            (
                s.get("lsg").abs() > 0.01,
                BqType::LowShelf,
                s.get("lsf"),
                s.get("lsg"),
                1.0,
            ),
            (
                s.get("p1g").abs() > 0.01,
                BqType::Peak,
                s.get("p1f"),
                s.get("p1g"),
                s.get("p1q"),
            ),
            (
                s.get("p2g").abs() > 0.01,
                BqType::Peak,
                s.get("p2f"),
                s.get("p2g"),
                s.get("p2q"),
            ),
            (
                s.get("hsg").abs() > 0.01,
                BqType::HighShelf,
                s.get("hsf"),
                s.get("hsg"),
                1.0,
            ),
            (
                hc > 0.0,
                BqType::Lp,
                hc,
                0.0,
                std::f64::consts::FRAC_1_SQRT_2,
            ),
        ];
        for (b, (on, t, f, g, q)) in self.f.iter_mut().zip(bands) {
            if on {
                b.set(t, f, g, q);
            } else {
                b.on = false;
            }
        }
    }
    fn run(&mut self, buf: &mut [f32]) {
        for b in self.f.iter_mut().filter(|b| b.on) {
            for fr in buf.chunks_exact_mut(2) {
                fr[0] = b.run(0, fr[0]);
                fr[1] = b.run(1, fr[1]);
            }
        }
    }
}

/* ---------------- コンプレッサー ---------------- */
#[derive(Debug, Clone, Default)]
struct Comp {
    th: f32,
    ra: f32,
    kn: f32,
    at: f32,
    re: f32,
    mu: f32,
    env: f32,
    pub gr: f32,
}
/// ゲインの計算（ソフトニー）。入力 dB → 下げる量（dB。0 以下）
fn comp_curve(x: f32, th: f32, ra: f32, kn: f32) -> f32 {
    let d = x - th;
    let y = if 2.0 * d < -kn {
        x
    } else if kn > 0.0 && 2.0 * d.abs() <= kn {
        x + (1.0 / ra - 1.0) * (d + kn / 2.0).powi(2) / (2.0 * kn)
    } else {
        th + d / ra
    };
    (y - x).min(0.0)
}
impl Comp {
    fn set(&mut self, s: &Spec) {
        self.th = s.get("th") as f32;
        self.ra = s.get("ra") as f32;
        self.kn = s.get("kn") as f32;
        self.at = coef(s.get("at"));
        self.re = coef(s.get("re"));
        self.mu = s.get("mu") as f32;
    }
    fn run(&mut self, buf: &mut [f32]) {
        let mut lo = 0f32;
        for fr in buf.chunks_exact_mut(2) {
            let x = lin_db(fr[0].abs().max(fr[1].abs()));
            let gr = comp_curve(x, self.th, self.ra, self.kn);
            let c = if gr < self.env { self.at } else { self.re };
            self.env = c * self.env + (1.0 - c) * gr;
            let g = 10f32.powf((self.env + self.mu) / 20.0);
            fr[0] *= g;
            fr[1] *= g;
            lo = lo.min(self.env);
        }
        self.gr = lo;
    }
}

/* ---------------- リミッター（すぐに下げ、ゆっくり戻す。上限を超えない） ---------------- */
#[derive(Debug, Clone, Default)]
struct Lim {
    gn: f32,
    ce: f32,
    re: f32,
    g: f32,
}
impl Lim {
    fn set(&mut self, s: &Spec) {
        self.gn = db2(s.get("gn")) as f32;
        self.ce = db2(s.get("ce")) as f32;
        self.re = coef(s.get("re"));
        if self.g == 0.0 {
            self.g = 1.0;
        }
    }
    fn run(&mut self, buf: &mut [f32]) {
        for fr in buf.chunks_exact_mut(2) {
            let (l, r) = (fr[0] * self.gn, fr[1] * self.gn);
            let pk = l.abs().max(r.abs());
            let need = if pk > self.ce { self.ce / pk } else { 1.0 };
            self.g = if need < self.g {
                need
            } else {
                self.re * self.g + (1.0 - self.re) * need
            };
            fr[0] = l * self.g;
            fr[1] = r * self.g;
        }
    }
}

/* ---------------- ゲート ---------------- */
#[derive(Debug, Clone, Default)]
struct Gate {
    th: f32,
    floor: f32,
    at: f32,
    re: f32,
    hold: u32,
    det: f32,
    cnt: u32,
    g: f32,
}
impl Gate {
    fn set(&mut self, s: &Spec) {
        self.th = db2(s.get("th")) as f32;
        self.floor = db2(-s.get("rg")) as f32;
        self.at = coef(s.get("at"));
        self.re = coef(s.get("re"));
        self.hold = (s.get("ho") * 0.001 * SR as f64) as u32;
    }
    fn run(&mut self, buf: &mut [f32]) {
        let dr = coef(10.0);
        for fr in buf.chunks_exact_mut(2) {
            let lv = fr[0].abs().max(fr[1].abs());
            self.det = if lv > self.det { lv } else { dr * self.det };
            let target = if self.det > self.th {
                self.cnt = self.hold;
                1.0
            } else if self.cnt > 0 {
                self.cnt -= 1;
                1.0
            } else {
                self.floor
            };
            let c = if target > self.g { self.at } else { self.re };
            self.g = c * self.g + (1.0 - c) * target;
            fr[0] *= self.g;
            fr[1] *= self.g;
        }
    }
}

/* ---------------- ディエッサー（高い帯域が大きいとき、ハイシェルフで下げる。32 フレームごとに係数を変える） ---------------- */
#[derive(Debug, Clone, Default)]
struct Dess {
    hp: Bq,
    sh: Bq,
    f: f64,
    th: f32,
    am: f32,
    at: f32,
    re: f32,
    env: f32,
    n: u32,
}
impl Dess {
    fn set(&mut self, s: &Spec) {
        self.f = s.get("f");
        self.hp
            .set(BqType::Hp, self.f, 0.0, std::f64::consts::FRAC_1_SQRT_2);
        self.th = s.get("th") as f32;
        self.am = s.get("am") as f32;
        self.at = coef(1.0);
        self.re = coef(60.0);
        self.sh.set(BqType::HighShelf, self.f, 0.0, 1.0);
    }
    fn run(&mut self, buf: &mut [f32]) {
        for fr in buf.chunks_exact_mut(2) {
            let (hl, hr) = (self.hp.run(0, fr[0]), self.hp.run(1, fr[1]));
            let lv = hl.abs().max(hr.abs());
            let c = if lv > self.env { self.at } else { self.re };
            self.env = c * self.env + (1.0 - c) * lv;
            if self.n == 0 {
                let red = (lin_db(self.env) - self.th).clamp(0.0, self.am);
                self.sh.set(BqType::HighShelf, self.f, -red as f64, 1.0);
                self.n = 32;
            }
            self.n -= 1;
            fr[0] = self.sh.run(0, fr[0]);
            fr[1] = self.sh.run(1, fr[1]);
        }
    }
}

/* ---------------- リバーブ（Freeverb） ---------------- */
const COMBS: [usize; 8] = [1116, 1188, 1277, 1356, 1422, 1491, 1557, 1617];
const APS: [usize; 4] = [556, 441, 341, 225];
const SPREAD: usize = 23;
fn scaled(n: usize) -> usize {
    (n as f64 * SR as f64 / 44100.0).round() as usize
}
#[derive(Debug, Clone, Default)]
struct Comb {
    buf: Vec<f32>,
    i: usize,
    st: f32,
}
#[derive(Debug, Clone, Default)]
struct Ap {
    buf: Vec<f32>,
    i: usize,
}
#[derive(Debug, Clone, Default)]
struct Rev {
    c: [Vec<Comb>; 2],
    a: [Vec<Ap>; 2],
    fb: f32,
    d1: f32,
    w1: f32,
    w2: f32,
    mx: f32,
}
impl Rev {
    fn set(&mut self, s: &Spec) {
        if self.c[0].is_empty() {
            for ch in 0..2 {
                let o = ch * SPREAD;
                self.c[ch] = COMBS
                    .iter()
                    .map(|&n| Comb {
                        buf: vec![0.0; scaled(n + o)],
                        ..Default::default()
                    })
                    .collect();
                self.a[ch] = APS
                    .iter()
                    .map(|&n| Ap {
                        buf: vec![0.0; scaled(n + o)],
                        i: 0,
                    })
                    .collect();
            }
        }
        self.fb = (s.get("sz") / 100.0 * 0.28 + 0.7) as f32;
        self.d1 = (s.get("dp") / 100.0 * 0.4) as f32;
        let w = (s.get("w") / 100.0) as f32;
        self.mx = (s.get("mx") / 100.0) as f32 * 3.0;
        self.w1 = w / 2.0 + 0.5;
        self.w2 = (1.0 - w) / 2.0;
    }
    fn reset(&mut self) {
        for ch in 0..2 {
            for c in &mut self.c[ch] {
                c.buf.fill(0.0);
                c.st = 0.0;
            }
            for a in &mut self.a[ch] {
                a.buf.fill(0.0);
            }
        }
    }
    fn run(&mut self, buf: &mut [f32]) {
        let (fb, d1) = (self.fb, self.d1);
        for fr in buf.chunks_exact_mut(2) {
            let inp = (fr[0] + fr[1]) * 0.015;
            let mut o = [0f32; 2];
            for ch in 0..2 {
                let mut acc = 0.0;
                for c in &mut self.c[ch] {
                    let y = c.buf[c.i];
                    c.st = y * (1.0 - d1) + c.st * d1;
                    c.buf[c.i] = inp + c.st * fb;
                    c.i = (c.i + 1) % c.buf.len();
                    acc += y;
                }
                for a in &mut self.a[ch] {
                    let b = a.buf[a.i];
                    a.buf[a.i] = acc + b * 0.5;
                    a.i = (a.i + 1) % a.buf.len();
                    acc = b - acc;
                }
                o[ch] = acc;
            }
            let wl = o[0] * self.w1 + o[1] * self.w2;
            let wr = o[1] * self.w1 + o[0] * self.w2;
            fr[0] += wl * self.mx;
            fr[1] += wr * self.mx;
        }
    }
}

/* ---------------- ディレイ ---------------- */
#[derive(Debug, Clone, Default)]
struct Dly {
    buf: Vec<f32>,
    i: usize,
    d: usize,
    fb: f32,
    mx: f32,
}
impl Dly {
    fn set(&mut self, s: &Spec) {
        if self.buf.is_empty() {
            self.buf = vec![0.0; (SR as usize * 2 + 1) * 2];
        }
        self.d = ((s.get("tm") * 0.001 * SR as f64).round() as usize).clamp(1, SR as usize * 2);
        self.fb = (s.get("fb") / 100.0) as f32;
        self.mx = (s.get("mx") / 100.0) as f32;
    }
    fn run(&mut self, buf: &mut [f32]) {
        let n = self.buf.len() / 2;
        for fr in buf.chunks_exact_mut(2) {
            let j = (self.i + n - self.d) % n;
            for ch in 0..2 {
                let d = self.buf[j * 2 + ch];
                self.buf[self.i * 2 + ch] = fr[ch] + d * self.fb;
                fr[ch] += d * self.mx;
            }
            self.i = (self.i + 1) % n;
        }
    }
}

/* ---------------- ダッキング（きっかけのトラックが鳴ると下げる） ---------------- */
#[derive(Debug, Clone, Default)]
struct Duck {
    am: f32,
    th: f32,
    at: f32,
    re: f32,
    det: f32,
    g: f32,
}
impl Duck {
    fn set(&mut self, s: &Spec) {
        self.am = s.get("am") as f32;
        self.th = db2(s.get("th")) as f32;
        self.at = coef(s.get("at"));
        self.re = coef(s.get("re"));
    }
    fn run(&mut self, buf: &mut [f32], key: Option<&[f32]>) {
        let dr = coef(50.0);
        for (i, fr) in buf.chunks_exact_mut(2).enumerate() {
            let lv = key.map_or(0.0, |k| k[i * 2].abs().max(k[i * 2 + 1].abs()));
            self.det = if lv > self.det { lv } else { dr * self.det };
            let target = if self.det > self.th { self.am } else { 0.0 };
            let c = if target < self.g { self.at } else { self.re };
            self.g = c * self.g + (1.0 - c) * target;
            let g = 10f32.powf(self.g / 20.0);
            fr[0] *= g;
            fr[1] *= g;
        }
    }
}

#[derive(Debug, Clone)]
enum Dsp {
    Eq(Eq),
    Comp(Comp),
    Lim(Lim),
    Gate(Gate),
    Dess(Dess),
    Rev(Box<Rev>),
    Dly(Dly),
    Duck(Duck),
    Ext(ExtHandle),
}

/// 動いているエフェクト 1 つ（状態を持つ）
#[derive(Debug, Clone)]
pub struct Fx {
    pub spec: Spec,
    dsp: Dsp,
}

impl Fx {
    /// ノイズ除去など、ここで処理しないものは None
    pub fn new(spec: &Spec) -> Option<Self> {
        let dsp = match spec.kind.as_str() {
            "eq" => Dsp::Eq(Eq::default()),
            "comp" => Dsp::Comp(Comp::default()),
            "lim" => Dsp::Lim(Lim::default()),
            "gate" => Dsp::Gate(Gate::default()),
            "dess" => Dsp::Dess(Dess::default()),
            "rev" => Dsp::Rev(Box::default()),
            "dly" => Dsp::Dly(Dly::default()),
            "duck" => Dsp::Duck(Duck::default()),
            "plug" => Dsp::Ext(spec.ext.clone()?),
            _ => return None,
        };
        let mut f = Self {
            spec: spec.clone(),
            dsp,
        };
        f.set(spec);
        Some(f)
    }
    /// 項目を変える（状態は残す）
    pub fn set(&mut self, s: &Spec) {
        match &mut self.dsp {
            Dsp::Eq(d) => d.set(s),
            Dsp::Comp(d) => d.set(s),
            Dsp::Lim(d) => d.set(s),
            Dsp::Gate(d) => d.set(s),
            Dsp::Dess(d) => d.set(s),
            Dsp::Rev(d) => d.set(s),
            Dsp::Dly(d) => d.set(s),
            Dsp::Duck(d) => d.set(s),
            Dsp::Ext(h) => {
                if let Some(n) = &s.ext {
                    *h = n.clone();
                }
            }
        }
        self.spec = s.clone();
    }
    /// 再生の位置が飛んだとき：残響などを消す
    pub fn reset(&mut self) {
        match &mut self.dsp {
            Dsp::Eq(d) => d.f.iter_mut().for_each(Bq::reset),
            Dsp::Comp(d) => d.env = 0.0,
            Dsp::Lim(d) => d.g = 1.0,
            Dsp::Gate(d) => {
                d.det = 0.0;
                d.cnt = 0;
                d.g = 0.0;
            }
            Dsp::Dess(d) => {
                d.hp.reset();
                d.sh.reset();
                d.env = 0.0;
                d.n = 0;
            }
            Dsp::Rev(d) => d.reset(),
            Dsp::Dly(d) => d.buf.fill(0.0),
            Dsp::Duck(d) => {
                d.det = 0.0;
                d.g = 0.0;
            }
            Dsp::Ext(h) => {
                if let Ok(mut g) = h.0.lock() {
                    g.reset();
                }
            }
        }
    }
    /// buf（左右交互）を処理する。key はダッキングのきっかけの音
    pub fn run(&mut self, buf: &mut [f32], key: Option<&[f32]>) {
        self.run_at(buf, key, 0.0)
    }
    /// t はその頭のタイムラインの秒（プラグインのオートメーションに使う）
    pub fn run_at(&mut self, buf: &mut [f32], key: Option<&[f32]>, t: f64) {
        match &mut self.dsp {
            Dsp::Eq(d) => d.run(buf),
            Dsp::Comp(d) => d.run(buf),
            Dsp::Lim(d) => d.run(buf),
            Dsp::Gate(d) => d.run(buf),
            Dsp::Dess(d) => d.run(buf),
            Dsp::Rev(d) => d.run(buf),
            Dsp::Dly(d) => d.run(buf),
            Dsp::Duck(d) => d.run(buf, key),
            // 画面の側がつかんでいる間は、そのまま通す（音のスレッドを待たせない）
            Dsp::Ext(h) => {
                if let Ok(mut g) = h.0.try_lock() {
                    g.run(buf, t);
                }
            }
        }
    }
    /// 残響・やまびこのように、入力がなくても音が続くもの
    pub fn tails(&self) -> bool {
        matches!(self.dsp, Dsp::Rev(_) | Dsp::Dly(_) | Dsp::Ext(_))
    }
}

/// エフェクトの列。編集で列が変わっても、同じ id・種類のものは状態を引き継ぐ
#[derive(Debug, Clone, Default)]
pub struct Chain {
    pub fx: Vec<Fx>,
}
impl Chain {
    pub fn update(&mut self, specs: &[Spec]) {
        let mut old = std::mem::take(&mut self.fx);
        for s in specs {
            if let Some(i) = old
                .iter()
                .position(|f| f.spec.id == s.id && f.spec.kind == s.kind)
            {
                let mut f = old.swap_remove(i);
                if f.spec != *s {
                    f.set(s);
                }
                self.fx.push(f);
            } else if let Some(f) = Fx::new(s) {
                self.fx.push(f);
            }
        }
    }
    pub fn is_empty(&self) -> bool {
        self.fx.is_empty()
    }
    pub fn reset(&mut self) {
        self.fx.iter_mut().for_each(Fx::reset);
    }
    /// t はその頭のタイムラインの秒
    pub fn run<'a>(&mut self, buf: &mut [f32], t: f64, key: impl Fn(usize) -> Option<&'a [f32]>) {
        for f in &mut self.fx {
            let k = f.spec.key.and_then(&key);
            f.run_at(buf, k, t);
        }
    }
    pub fn tails(&self) -> bool {
        self.fx.iter().any(Fx::tails)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn spec(kind: &str, kv: &[(&str, f64)]) -> Spec {
        let mut s = Spec::from_model(&matsuko_core::model::Fx {
            id: "f".into(),
            k: kind.into(),
            ..Default::default()
        })
        .unwrap();
        for (k, v) in kv {
            s.p.insert(k.to_string(), *v);
        }
        s
    }
    fn sine(f: f64, amp: f32, sec: f64) -> Vec<f32> {
        let n = (sec * SR as f64) as usize;
        (0..n)
            .flat_map(|i| {
                let v = amp * (2.0 * PI * f * i as f64 / SR as f64).sin() as f32;
                [v, v]
            })
            .collect()
    }
    fn peak(b: &[f32]) -> f32 {
        b.iter().fold(0.0f32, |m, v| m.max(v.abs()))
    }
    fn run(kind: &str, kv: &[(&str, f64)], mut b: Vec<f32>) -> Vec<f32> {
        let mut f = Fx::new(&spec(kind, kv)).unwrap();
        f.run(&mut b, None);
        b
    }
    /// 後半（落ち着いたところ）のピーク
    fn tail_peak(b: &[f32]) -> f32 {
        peak(&b[b.len() / 2..])
    }

    #[test]
    fn defaults_come_from_the_shared_table() {
        let d = defs();
        for k in [
            "eq", "comp", "lim", "gate", "dess", "rev", "dly", "dn", "duck",
        ] {
            assert!(d.contains_key(k), "{k}");
        }
        assert_eq!(spec("comp", &[]).get("ra"), 3.0);
        // 範囲の外は収める
        let mut m = matsuko_core::model::Fx {
            id: "a".into(),
            k: "comp".into(),
            ..Default::default()
        };
        m.p.insert("ra".into(), 99.into());
        assert_eq!(Spec::from_model(&m).unwrap().get("ra"), 20.0);
        m.off = true;
        assert!(Spec::from_model(&m).is_none());
    }

    #[test]
    fn eq_flat_is_transparent_and_peak_boosts_its_frequency() {
        let x = sine(1000.0, 0.5, 0.5);
        let y = run("eq", &[], x.clone());
        assert_eq!(x, y);
        let y = run("eq", &[("p1f", 1000.0), ("p1g", 6.0)], x.clone());
        let g = tail_peak(&y) / 0.5;
        assert!((20.0 * g.log10() - 6.0).abs() < 0.2, "{g}");
        // ローカットは低い音を下げる
        let y = run("eq", &[("lc", 200.0)], sine(50.0, 0.5, 0.5));
        assert!(tail_peak(&y) < 0.05);
    }

    #[test]
    fn compressor_follows_its_curve() {
        let y = run(
            "comp",
            &[("th", -20.0), ("ra", 4.0), ("kn", 0.0)],
            sine(500.0, 1.0, 1.0),
        );
        // 0 dB の入力 → −20 + 20/4 = −15 dB（ピークで測るので、波の谷のあいだに少し戻る）
        let db = 20.0 * tail_peak(&y).log10();
        assert!((-15.5..-13.0).contains(&db), "{db}");
        assert!(comp_curve(-40.0, -20.0, 4.0, 6.0) == 0.0);
    }

    #[test]
    fn limiter_never_goes_over_the_ceiling() {
        let y = run("lim", &[("gn", 12.0), ("ce", -1.0)], sine(300.0, 0.9, 0.5));
        assert!(peak(&y) <= db2(-1.0) as f32 + 1e-6);
        assert!(tail_peak(&y) > 0.8);
    }

    #[test]
    fn gate_closes_on_quiet_sound() {
        let y = run(
            "gate",
            &[("th", -30.0), ("rg", 40.0)],
            sine(300.0, 0.01, 1.0),
        );
        assert!(tail_peak(&y) < 0.01 * 0.02);
        let y = run("gate", &[("th", -30.0)], sine(300.0, 0.5, 1.0));
        assert!(tail_peak(&y) > 0.49);
    }

    #[test]
    fn deesser_only_touches_high_sounds() {
        let lo = run("dess", &[("th", -40.0)], sine(300.0, 0.5, 0.5));
        assert!((tail_peak(&lo) - 0.5).abs() < 0.02);
        let hi = run(
            "dess",
            &[("th", -40.0), ("am", 12.0)],
            sine(9000.0, 0.5, 0.5),
        );
        assert!(tail_peak(&hi) < 0.5 * 0.4);
    }

    #[test]
    fn delay_and_reverb_add_a_tail() {
        let mut x = vec![0.0; SR as usize * 2];
        x[0] = 1.0;
        x[1] = 1.0;
        let y = run(
            "dly",
            &[("tm", 100.0), ("fb", 50.0), ("mx", 100.0)],
            x.clone(),
        );
        let i = (SR as f64 * 0.1) as usize * 2;
        assert!((y[i] - 1.0).abs() < 1e-6 && (y[i * 2] - 0.5).abs() < 1e-6);
        let y = run("rev", &[], x);
        assert!(peak(&y[SR as usize / 2..]) > 1e-4);
    }

    #[test]
    fn ducking_lowers_while_the_key_sounds() {
        let mut f = Fx::new(&spec("duck", &[("am", -12.0)])).unwrap();
        let mut b = sine(200.0, 0.5, 1.0);
        let key = sine(1000.0, 0.5, 1.0);
        f.run(&mut b, Some(&key));
        let db = 20.0 * (tail_peak(&b) / 0.5).log10();
        assert!((db + 12.0).abs() < 0.3, "{db}");
        let mut b = sine(200.0, 0.5, 1.0);
        f.reset();
        let z = vec![0.0; b.len()];
        f.run(&mut b, Some(&z));
        assert!((tail_peak(&b) - 0.5).abs() < 1e-3);
    }

    #[test]
    fn chain_keeps_state_for_the_same_effect() {
        let mut c = Chain::default();
        let a = spec("dly", &[("mx", 100.0)]);
        c.update(std::slice::from_ref(&a));
        let mut x = vec![0.0; 2000];
        x[0] = 1.0;
        c.run(&mut x, 0.0, |_| None);
        let mut b = a.clone();
        b.p.insert("fb".into(), 0.0);
        c.update(&[b]);
        assert_eq!(c.fx.len(), 1);
        let mut y = vec![0.0; (SR as f64 * 0.31) as usize * 2];
        c.run(&mut y, 0.0, |_| None);
        assert!(peak(&y) > 0.9, "the echo from the first block survives");
    }
}
