//! ノイズ除去のモデル（DeepFilterNet3 の 3 つの ONNX）を ONNX Runtime で動かす。
//! 前後の計算（STFT・特徴・掛け方）は matsuko-audio の denoise.rs

use matsuko_audio::denoise::{Model, ND, NE};
use ort::session::Session;
use ort::value::Tensor;
use tauri::AppHandle;

pub struct Dfn {
    enc: Session,
    erb: Session,
    df: Session,
}

/// インストールしてあるか（ONNX Runtime とモデル）
pub fn installed(app: &AppHandle) -> bool {
    let root = crate::ai::ai_root(app);
    root.join("dfn").join("df_dec.onnx").is_file() && crate::ai::ort_installed(app)
}

impl Dfn {
    pub fn open(app: &AppHandle) -> Result<Self, String> {
        Ok(Self {
            enc: crate::ai::session_file(app, "dfn", "enc.onnx")?,
            erb: crate::ai::session_file(app, "dfn", "erb_dec.onnx")?,
            df: crate::ai::session_file(app, "dfn", "df_dec.onnx")?,
        })
    }
}

type Out = (Vec<i64>, Vec<f32>);
fn tensor(o: &Out) -> Result<Tensor<f32>, String> {
    let shape: Vec<usize> = o.0.iter().map(|&d| d.max(0) as usize).collect();
    Tensor::from_array((shape, o.1.clone())).map_err(|e| e.to_string())
}

impl Model for Dfn {
    fn run(&mut self, erb: &[f32], spec: &[f32], s: usize) -> Result<(Vec<f32>, Vec<f32>), String> {
        let err = |e: ort::Error| format!("ノイズ除去の計算に失敗しました：{e}");
        let fe =
            Tensor::from_array(([1usize, 1, s, NE], erb.to_vec())).map_err(|e| e.to_string())?;
        let fs =
            Tensor::from_array(([1usize, 2, s, ND], spec.to_vec())).map_err(|e| e.to_string())?;
        let r = self
            .enc
            .run(ort::inputs!["feat_erb" => fe, "feat_spec" => fs])
            .map_err(err)?;
        let get = |n: &str| -> Result<Out, String> {
            let (sh, d) = r[n]
                .try_extract_tensor::<f32>()
                .map_err(|e| e.to_string())?;
            Ok((sh.to_vec(), d.to_vec()))
        };
        let (e0, e1, e2, e3, emb, c0) = (
            get("e0")?,
            get("e1")?,
            get("e2")?,
            get("e3")?,
            get("emb")?,
            get("c0")?,
        );
        drop(r);
        let m = {
            let r = self
                .erb
                .run(ort::inputs![
                    "emb" => tensor(&emb)?,
                    "e3" => tensor(&e3)?,
                    "e2" => tensor(&e2)?,
                    "e1" => tensor(&e1)?,
                    "e0" => tensor(&e0)?
                ])
                .map_err(err)?;
            r[0].try_extract_tensor::<f32>()
                .map_err(|e| e.to_string())?
                .1
                .to_vec()
        };
        let co = {
            let r = self
                .df
                .run(ort::inputs!["emb" => tensor(&emb)?, "c0" => tensor(&c0)?])
                .map_err(err)?;
            r[0].try_extract_tensor::<f32>()
                .map_err(|e| e.to_string())?
                .1
                .to_vec()
        };
        Ok((m, co))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::AtomicBool;

    /// 本物のモデルで確かめる（DFN_DIR にモデル、ORT_LIB に ONNX Runtime のライブラリ、DFN_WAV_F32 にモノラルの f32 の声）
    #[test]
    #[ignore]
    fn removes_white_noise_from_speech() {
        let (Ok(dir), Ok(lib), Ok(wav)) = (
            std::env::var("DFN_DIR"),
            std::env::var("ORT_LIB"),
            std::env::var("DFN_WAV_F32"),
        ) else {
            return;
        };
        let env = ort::init_from(&lib)
            .unwrap()
            .with_name("t")
            .build()
            .unwrap();
        let open = |f: &str| {
            Session::builder(&env)
                .unwrap()
                .commit_from_file(std::path::Path::new(&dir).join(f))
                .unwrap()
        };
        let mut m = Dfn {
            enc: open("enc.onnx"),
            erb: open("erb_dec.onnx"),
            df: open("df_dec.onnx"),
        };
        let b = std::fs::read(wav).unwrap();
        let x: Vec<f32> = b
            .chunks_exact(4)
            .map(|c| f32::from_le_bytes([c[0], c[1], c[2], c[3]]))
            .collect();
        let pk = x.iter().fold(0f32, |a, v| a.max(v.abs()));
        let clean: Vec<f32> = x.iter().map(|v| v / pk * 0.5).collect();
        // 決まった疑似乱数の白色雑音
        let mut s = 1u64;
        let noisy: Vec<f32> = clean
            .iter()
            .map(|v| {
                let mut g = 0.0;
                for _ in 0..12 {
                    s = s
                        .wrapping_mul(6364136223846793005)
                        .wrapping_add(1442695040888963407);
                    g += (s >> 40) as f32 / (1u64 << 24) as f32;
                }
                v + (g - 6.0) * 0.05
            })
            .collect();
        let pcm = matsuko_audio::Pcm::from_vec(noisy.iter().flat_map(|v| [*v, *v]).collect());
        let mut out = vec![];
        let t = std::time::Instant::now();
        matsuko_audio::denoise::denoise(
            &pcm,
            1.0,
            &mut m,
            &mut out,
            &AtomicBool::new(false),
            |_| {},
        )
        .unwrap();
        let y: Vec<f32> = out
            .chunks_exact(8)
            .map(|c| f32::from_le_bytes([c[0], c[1], c[2], c[3]]))
            .collect();
        let snr = |r: &[f32], z: &[f32]| {
            let a: f64 = r.iter().map(|v| (*v as f64).powi(2)).sum();
            let e: f64 = r.iter().zip(z).map(|(p, q)| ((p - q) as f64).powi(2)).sum();
            10.0 * (a / e).log10()
        };
        let (i, o) = (snr(&clean, &noisy), snr(&clean, &y));
        eprintln!(
            "snr {i:.1} -> {o:.1} dB in {:?} for {:.1} s",
            t.elapsed(),
            clean.len() as f64 / 48000.0
        );
        assert!(o > i + 8.0);
    }
}
