//! ノイズ除去（DeepFilterNet3。docs/audio-plan.md の段階 3）。
//!
//! 素材のキャッシュ（48kHz・ステレオ）を読み、ノイズを除いたものを別のキャッシュのファイルに書く。
//! 強さ（%）は、除いた音と元の音を混ぜる割合。ミキサーは、そのトラックのクリップでこのファイルを使う。
//!
//! 計算（libDF・DeepFilterNet の enhance と同じ）：
//! - STFT：窓 960・ずらし 480（Vorbis 窓）。左右それぞれ
//! - 特徴：ERB 32 帯域のパワー（dB を平均で正規化）と、低い 96 本の複素数（大きさで正規化）。左右は平均する
//! - モデル（enc・erb_dec・df_dec の 3 つの ONNX。動かすのは呼ぶ側。`Model`）：ERB ごとの掛け具合 m と、
//!   低い 96 本の 5 フレームぶんの複素フィルター（deep filtering）
//! - 出力は 2 フレーム遅れているので、2 フレーム前にずらす
//!
//! 長い素材は 30 秒ずつモデルに渡す（前の 3 秒を重ねて、中の状態を温める）。

#![allow(clippy::needless_range_loop)]

use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

use realfft::num_complex::Complex32;
use realfft::{ComplexToReal, RealFftPlanner, RealToComplex};

use crate::pcm::{Pcm, SR};

pub const N: usize = 960;
pub const H: usize = 480;
pub const NF: usize = N / 2 + 1;
pub const NE: usize = 32;
pub const ND: usize = 96;
pub const ORDER: usize = 5;
const SHIFT: usize = 2;
const ALPHA: f32 = 0.99;
const SEG: usize = 3000;
const WARM: usize = 300;

/// モデル。erb は S×32、spec は [実部 S×96, 虚部 S×96]。m（S×32）と coefs（S×96×5×2）を返す
pub trait Model {
    fn run(&mut self, erb: &[f32], spec: &[f32], s: usize) -> Result<(Vec<f32>, Vec<f32>), String>;
}

/// ERB の帯域ごとの本数
pub fn erb_bands() -> Vec<usize> {
    let f2e = |f: f64| 9.265 * (1.0 + f / (24.7 * 9.265)).ln();
    let e2f = |e: f64| 24.7 * 9.265 * ((e / 9.265).exp() - 1.0);
    let (lo, hi) = (f2e(0.0), f2e(SR as f64 / 2.0));
    let step = (hi - lo) / NE as f64;
    let width = SR as f64 / N as f64;
    let (mut prev, mut over) = (0isize, 0isize);
    let mut erb = vec![0usize; NE];
    for i in 1..=NE {
        let fb = (e2f(lo + i as f64 * step) / width).round() as isize;
        let mut nb = fb - prev - over;
        if nb < 2 {
            over = 2 - nb;
            nb = 2;
        } else {
            over = 0;
        }
        erb[i - 1] = nb as usize;
        prev = fb;
    }
    erb[NE - 1] += 1;
    let sum: usize = erb.iter().sum();
    if sum > NF {
        erb[NE - 1] -= sum - NF;
    }
    erb
}

struct Stft {
    win: Vec<f32>,
    fwd: Arc<dyn RealToComplex<f32>>,
    inv: Arc<dyn ComplexToReal<f32>>,
    amem: [Vec<f32>; 2],
    smem: [Vec<f32>; 2],
    buf: Vec<f32>,
    spec: Vec<Complex32>,
}
impl Stft {
    fn new() -> Self {
        let mut p = RealFftPlanner::<f32>::new();
        let win = (0..N)
            .map(|i| {
                let s = (std::f64::consts::PI * (i as f64 + 0.5) / N as f64).sin();
                (0.5 * std::f64::consts::PI * s * s).sin() as f32
            })
            .collect();
        Self {
            win,
            fwd: p.plan_fft_forward(N),
            inv: p.plan_fft_inverse(N),
            amem: [vec![0.0; N - H], vec![0.0; N - H]],
            smem: [vec![0.0; N - H], vec![0.0; N - H]],
            buf: vec![0.0; N],
            spec: vec![Complex32::default(); NF],
        }
    }
    /// x（H 個）の次のフレーム
    fn analysis(&mut self, ch: usize, x: &[f32], out: &mut [Complex32]) {
        let wn = 1.0 / (N * N / (2 * H)) as f32;
        let m = &mut self.amem[ch];
        for i in 0..N - H {
            self.buf[i] = m[i] * self.win[i];
        }
        for i in 0..H {
            self.buf[N - H + i] = x[i] * self.win[N - H + i];
        }
        m.copy_from_slice(x);
        self.fwd.process(&mut self.buf, out).unwrap();
        for v in out.iter_mut() {
            *v *= wn;
        }
    }
    /// 1 フレームを戻して、H 個を out に書く
    fn synthesis(&mut self, ch: usize, x: &[Complex32], out: &mut [f32]) {
        self.spec.copy_from_slice(x);
        self.spec[0].im = 0.0;
        self.spec[NF - 1].im = 0.0;
        self.inv.process(&mut self.spec, &mut self.buf).unwrap();
        let m = &mut self.smem[ch];
        for i in 0..H {
            out[i] = self.buf[i] * self.win[i] + m[i];
        }
        for i in 0..N - H {
            m[i] = self.buf[H + i] * self.win[H + i];
        }
    }
}

/// in（左右交互）のノイズを除いて、同じ長さを out に書く。strength は 0〜1。progress は 0〜1
pub fn denoise(
    input: &Pcm,
    strength: f32,
    model: &mut dyn Model,
    out: &mut dyn Write,
    cancel: &AtomicBool,
    mut progress: impl FnMut(f64),
) -> Result<(), String> {
    let n = input.frames();
    let erb = erb_bands();
    // 終わりにモデルとずらしの分の無音を足す
    let total = (n + N * 3).div_ceil(H);
    let mut st = Stft::new();
    let mut ne: Vec<f32> = (0..NE)
        .map(|i| -60.0 - 30.0 * i as f32 / (NE - 1) as f32)
        .collect();
    let mut nu: Vec<f32> = (0..ND)
        .map(|i| 0.001 - 0.0009 * i as f32 / (ND - 1) as f32)
        .collect();
    // 特徴の履歴（WARM フレームぶん）と、雑音の入ったスペクトルの履歴（左右。ORDER−1 フレームぶん）
    let mut fe: Vec<[f32; NE]> = vec![];
    let mut fs: Vec<[Complex32; ND]> = vec![];
    let mut xs: [Vec<Vec<Complex32>>; 2] = [vec![], vec![]];
    let mut emitted = 0usize; // 書いたサンプル（フレーム数）
    let mut skip = N - H; // 合成の先頭の遅れ
    let mut tbuf = vec![0f32; H * 2];
    let mut obuf: Vec<f32> = Vec::with_capacity(H * 2 * 2);
    let mut x = [vec![0f32; H], vec![0f32; H]];
    let mut ys = [vec![0f32; H], vec![0f32; H]];
    let mut a = 0;
    let s = strength.clamp(0.0, 1.0);
    // 出力のフレーム t' のスペクトル：e（除いたもの。t'+2 のもの）と x（t'）を混ぜて戻す
    let mut emit = |st: &mut Stft,
                    e: Option<[&[Complex32]; 2]>,
                    xt: [&[Complex32]; 2],
                    out: &mut dyn Write|
     -> Result<bool, String> {
        let mut y = vec![Complex32::default(); NF];
        for ch in 0..2 {
            for f in 0..NF {
                let ev = e.map_or(Complex32::default(), |e| e[ch][f]);
                y[f] = ev * s + xt[ch][f] * (1.0 - s);
            }
            st.synthesis(ch, &y, &mut ys[ch]);
        }
        obuf.clear();
        for i in 0..H {
            if skip > 0 {
                skip -= 1;
                continue;
            }
            if emitted >= n {
                break;
            }
            obuf.push(ys[0][i]);
            obuf.push(ys[1][i]);
            emitted += 1;
        }
        let bytes: Vec<u8> = obuf.iter().flat_map(|v| v.to_le_bytes()).collect();
        out.write_all(&bytes).map_err(|e| e.to_string())?;
        Ok(emitted >= n)
    };
    let mut ex: [Vec<Vec<Complex32>>; 2] = [vec![], vec![]]; // 出力を待っている雑音のスペクトル（t'）
    let mut eq: [Vec<Vec<Complex32>>; 2] = [vec![], vec![]]; // 除いたもの（t）
    while a < total {
        if cancel.load(Ordering::Relaxed) {
            return Err("中止しました".into());
        }
        let b = (a + SEG).min(total);
        let w = fe.len().min(WARM);
        let fe0 = fe.len() - w;
        let mut sfe: Vec<[f32; NE]> = fe[fe0..].to_vec();
        let mut sfs: Vec<[Complex32; ND]> = fs[fe0..].to_vec();
        let mut segx: [Vec<Vec<Complex32>>; 2] = [vec![], vec![]];
        for t in a..b {
            input.read_into(t * H, &mut tbuf);
            for i in 0..H {
                x[0][i] = tbuf[i * 2];
                x[1][i] = tbuf[i * 2 + 1];
            }
            let mut xc = [
                vec![Complex32::default(); NF],
                vec![Complex32::default(); NF],
            ];
            for ch in 0..2 {
                st.analysis(ch, &x[ch], &mut xc[ch]);
            }
            // ERB
            let mut fr = [0f32; NE];
            let mut k0 = 0;
            for (k, &w) in erb.iter().enumerate() {
                let mut p = 0f32;
                for f in k0..k0 + w {
                    p += (xc[0][f].norm_sqr() + xc[1][f].norm_sqr()) * 0.5;
                }
                k0 += w;
                let db = 10.0 * (p / w as f32 + 1e-10).log10();
                ne[k] = db * (1.0 - ALPHA) + ne[k] * ALPHA;
                fr[k] = (db - ne[k]) / 40.0;
            }
            let mut fc = [Complex32::default(); ND];
            for f in 0..ND {
                let v = (xc[0][f] + xc[1][f]) * 0.5;
                nu[f] = v.norm() * (1.0 - ALPHA) + nu[f] * ALPHA;
                fc[f] = v / nu[f].sqrt();
            }
            sfe.push(fr);
            sfs.push(fc);
            let [x0, x1] = xc;
            segx[0].push(x0);
            segx[1].push(x1);
        }
        // モデル
        let sn = sfe.len();
        let erbin: Vec<f32> = sfe.iter().flatten().copied().collect();
        let mut specin = vec![0f32; sn * ND * 2];
        for (t, row) in sfs.iter().enumerate() {
            for f in 0..ND {
                specin[t * ND + f] = row[f].re;
                specin[sn * ND + t * ND + f] = row[f].im;
            }
        }
        let (m, co) = model.run(&erbin, &specin, sn)?;
        if m.len() < sn * NE || co.len() < sn * ND * ORDER * 2 {
            return Err("ノイズ除去のモデルの出力の形が違います".into());
        }
        // 除いたスペクトル
        for j in 0..b - a {
            let r = w + j;
            for ch in 0..2 {
                let cur = &segx[ch][j];
                let mut e = vec![Complex32::default(); NF];
                let mut f0 = 0;
                for (k, &bw) in erb.iter().enumerate() {
                    let g = m[r * NE + k];
                    for f in f0..f0 + bw {
                        e[f] = cur[f] * g;
                    }
                    f0 += bw;
                }
                for f in 0..ND {
                    let mut acc = Complex32::default();
                    for o in 0..ORDER {
                        // o = ORDER−1 が今のフレーム
                        let back = ORDER - 1 - o;
                        let xv = if back == 0 {
                            cur[f]
                        } else if back <= j {
                            segx[ch][j - back][f]
                        } else {
                            let h = &xs[ch];
                            let i = h.len() as isize - (back - j) as isize;
                            if i >= 0 {
                                h[i as usize][f]
                            } else {
                                Complex32::default()
                            }
                        };
                        let c = (r * ND + f) * ORDER * 2 + o * 2;
                        acc += xv * Complex32::new(co[c], co[c + 1]);
                    }
                    e[f] = acc;
                }
                eq[ch].push(e);
                ex[ch].push(cur.clone());
            }
        }
        // 出力：t' = t − 2
        while !ex[0].is_empty() && eq[0].len() > SHIFT {
            let xt = [ex[0].remove(0), ex[1].remove(0)];
            let et = [&eq[0][SHIFT][..], &eq[1][SHIFT][..]];
            let done = emit(&mut st, Some(et), [&xt[0], &xt[1]], out)?;
            eq[0].remove(0);
            eq[1].remove(0);
            if done {
                progress(1.0);
                return Ok(());
            }
        }
        // 履歴を残す
        fe.extend(sfe.drain(w..));
        fs.extend(sfs.drain(w..));
        if fe.len() > WARM {
            let d = fe.len() - WARM;
            fe.drain(..d);
            fs.drain(..d);
        }
        for ch in 0..2 {
            xs[ch].append(&mut segx[ch]);
            if xs[ch].len() > ORDER {
                let d = xs[ch].len() - ORDER;
                xs[ch].drain(..d);
            }
        }
        progress(b as f64 / total as f64);
        a = b;
    }
    // 残り（除いたものがない終わりの 2 フレーム）
    while !ex[0].is_empty() {
        let xt = [ex[0].remove(0), ex[1].remove(0)];
        let et = if eq[0].len() > SHIFT {
            Some([&eq[0][SHIFT][..], &eq[1][SHIFT][..]])
        } else {
            None
        };
        let done = emit(&mut st, et, [&xt[0], &xt[1]], out)?;
        if !eq[0].is_empty() {
            eq[0].remove(0);
            eq[1].remove(0);
        }
        if done {
            break;
        }
    }
    progress(1.0);
    Ok(())
}

/// ノイズを除いたキャッシュのファイル（素材のキャッシュの隣）
pub fn cache_path(src_cache: &Path, strength: u8) -> PathBuf {
    src_cache.with_extension(format!("dn{strength}.f32"))
}

/// なければ作って、そのパスを返す
pub fn ensure(
    src_cache: &Path,
    strength: u8,
    model: &mut dyn Model,
    cancel: &AtomicBool,
    progress: impl FnMut(f64),
) -> Result<PathBuf, String> {
    let dst = cache_path(src_cache, strength);
    if dst.is_file() {
        return Ok(dst);
    }
    let pcm = Pcm::open(src_cache).map_err(|e| e.to_string())?;
    let part = dst.with_extension(format!("part{}", std::process::id()));
    let f = std::fs::File::create(&part).map_err(|e| e.to_string())?;
    let mut w = std::io::BufWriter::new(f);
    let r = denoise(
        &pcm,
        strength as f32 / 100.0,
        model,
        &mut w,
        cancel,
        progress,
    )
    .and_then(|_| w.flush().map_err(|e| e.to_string()));
    drop(w);
    if let Err(e) = r {
        let _ = std::fs::remove_file(&part);
        return Err(e);
    }
    std::fs::rename(&part, &dst).map_err(|e| e.to_string())?;
    Ok(dst)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 掛け具合 1、フィルターは今のフレームだけ 1：元の音に戻る
    struct Ident;
    impl Model for Ident {
        fn run(&mut self, _: &[f32], _: &[f32], s: usize) -> Result<(Vec<f32>, Vec<f32>), String> {
            let mut co = vec![0.0; s * ND * ORDER * 2];
            for t in 0..s {
                for f in 0..ND {
                    co[(t * ND + f) * ORDER * 2 + (ORDER - 1) * 2] = 1.0;
                }
            }
            Ok((vec![1.0; s * NE], co))
        }
    }

    fn signal(frames: usize) -> Pcm {
        Pcm::from_vec(
            (0..frames)
                .flat_map(|i| {
                    let t = i as f32 / SR as f32;
                    [
                        (t * 440.0 * std::f32::consts::TAU).sin() * 0.3,
                        (t * 660.0 * std::f32::consts::TAU).sin() * 0.2,
                    ]
                })
                .collect(),
        )
    }
    fn run(p: &Pcm, s: f32, m: &mut dyn Model) -> Vec<f32> {
        let mut out = vec![];
        denoise(p, s, m, &mut out, &AtomicBool::new(false), |_| {}).unwrap();
        out.chunks_exact(4)
            .map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]]))
            .collect()
    }

    #[test]
    fn bands_cover_all_bins() {
        let e = erb_bands();
        assert_eq!(e.iter().sum::<usize>(), NF);
        assert_eq!(&e[..3], &[2, 2, 2]);
        assert_eq!(e[NE - 1], 67);
    }

    #[test]
    fn zero_strength_gives_back_the_input() {
        let p = signal(SR as usize * 2 + 123);
        let y = run(&p, 0.0, &mut Ident);
        assert_eq!(y.len(), (SR as usize * 2 + 123) * 2);
        let x = signal(SR as usize * 2 + 123);
        let mut tb = vec![0f32; y.len()];
        x.read_into(0, &mut tb);
        let err = y
            .iter()
            .zip(&tb)
            .fold(0f32, |m, (a, b)| m.max((a - b).abs()));
        assert!(err < 1e-4, "{err}");
    }

    #[test]
    fn identity_model_is_shifted_by_two_frames() {
        // Ident は遅れのないモデルなので、出力は 2 フレーム（960 サンプル）早くなる
        let p = signal(SR as usize * 7);
        let y = run(&p, 1.0, &mut Ident);
        let mut tb = vec![0f32; y.len()];
        p.read_into(0, &mut tb);
        let d = SHIFT * H * 2;
        let err = (SR as usize..SR as usize * 6)
            .map(|i| (y[i * 2] - tb[i * 2 + d]).abs())
            .fold(0f32, f32::max);
        assert!(err < 1e-4, "{err}");
    }

    #[test]
    fn long_input_is_cut_into_segments() {
        // 30 秒を超えると区切ってモデルを呼ぶ
        struct Count(usize, Ident);
        impl Model for Count {
            fn run(
                &mut self,
                a: &[f32],
                b: &[f32],
                s: usize,
            ) -> Result<(Vec<f32>, Vec<f32>), String> {
                self.0 += 1;
                self.1.run(a, b, s)
            }
        }
        let p = signal(SR as usize * 40);
        let mut c = Count(0, Ident);
        let y = run(&p, 0.0, &mut c);
        assert_eq!(c.0, 2);
        assert_eq!(y.len(), SR as usize * 40 * 2);
    }
}
