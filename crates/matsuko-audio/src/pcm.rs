//! 素材の音：48kHz・ステレオ・f32（little-endian）を左右交互に並べたもの

use std::collections::HashMap;
use std::path::Path;
use std::sync::{Arc, Mutex, OnceLock, Weak};

/// エンジンのサンプリング周波数
pub const SR: u32 = 48_000;

enum Data {
    Map(memmap2::Mmap),
    Vec(Vec<f32>),
}

pub struct Pcm {
    data: Data,
    frames: usize,
}

impl std::fmt::Debug for Pcm {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "Pcm({} frames)", self.frames)
    }
}

impl Pcm {
    /// 左右交互のサンプルから作る（テスト・録音中の音など）
    pub fn from_vec(v: Vec<f32>) -> Self {
        let frames = v.len() / 2;
        Self {
            data: Data::Vec(v),
            frames,
        }
    }

    /// キャッシュのファイル（f32le・ステレオ）をメモリマップして開く
    pub fn open(path: &Path) -> std::io::Result<Self> {
        let f = std::fs::File::open(path)?;
        let len = f.metadata()?.len() as usize;
        if len < 8 {
            return Ok(Self::from_vec(vec![]));
        }
        // キャッシュのファイルは書き終えてから名前を変えるので、開いたあとに書き換わることはない
        let map = unsafe { memmap2::Mmap::map(&f)? };
        Ok(Self {
            data: Data::Map(map),
            frames: len / 8,
        })
    }

    fn samples(&self) -> &[f32] {
        match &self.data {
            Data::Vec(v) => v,
            Data::Map(m) => {
                // メモリマップはページの境目から始まるので、f32 の並びとして読める（little-endian の環境だけを対象にする）
                let n = self.frames * 2;
                unsafe { std::slice::from_raw_parts(m.as_ptr() as *const f32, n) }
            }
        }
    }

    pub fn frames(&self) -> usize {
        self.frames
    }

    /// i 番目のフレーム（範囲の外は無音）
    #[inline]
    pub fn frame(&self, i: i64) -> (f32, f32) {
        if i < 0 || i as usize >= self.frames {
            return (0.0, 0.0);
        }
        let s = self.samples();
        let k = i as usize * 2;
        (s[k], s[k + 1])
    }

    /// 小数の位置のフレーム（前後を直線でつなぐ）
    #[inline]
    pub fn at(&self, pos: f64) -> (f32, f32) {
        let i = pos.floor();
        let u = (pos - i) as f32;
        let i = i as i64;
        let a = self.frame(i);
        if u < 1e-6 {
            return a;
        }
        let b = self.frame(i + 1);
        (a.0 + (b.0 - a.0) * u, a.1 + (b.1 - a.1) * u)
    }

    /// i 番目のフレームから buf（左右交互）の長さぶんを読む（範囲の外は無音）
    pub fn read_into(&self, i: usize, buf: &mut [f32]) {
        let s = self.samples();
        let a = (i * 2).min(s.len());
        let b = (a + buf.len()).min(s.len());
        buf[..b - a].copy_from_slice(&s[a..b]);
        buf[b - a..].fill(0.0);
    }

    /// i 番目のフレームの左右の平均
    #[inline]
    pub fn mono(&self, i: i64) -> f32 {
        let (l, r) = self.frame(i);
        (l + r) * 0.5
    }
}

/// 逆さにした音（逆再生用）。同じ素材は 1 つを使い回す（使われている間）
pub fn reversed(p: &Arc<Pcm>) -> Arc<Pcm> {
    type Reg = Mutex<HashMap<usize, (Weak<Pcm>, Weak<Pcm>)>>;
    static R: OnceLock<Reg> = OnceLock::new();
    let key = Arc::as_ptr(p) as usize;
    let mut r = R.get_or_init(Default::default).lock().unwrap();
    if let Some((src, rev)) = r.get(&key) {
        if let (Some(s), Some(v)) = (src.upgrade(), rev.upgrade()) {
            if Arc::ptr_eq(&s, p) {
                return v;
            }
        }
    }
    let n = p.frames;
    let mut v = Vec::with_capacity(n * 2);
    for i in (0..n).rev() {
        let (l, rr) = p.frame(i as i64);
        v.push(l);
        v.push(rr);
    }
    let out = Arc::new(Pcm::from_vec(v));
    r.retain(|_, (s, _)| s.strong_count() > 0);
    r.insert(key, (Arc::downgrade(p), Arc::downgrade(&out)));
    out
}
