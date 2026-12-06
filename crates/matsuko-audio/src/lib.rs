//! Matsuko Editor の音声エンジン（docs/audio-plan.md の段階 1）。
//!
//! - `pcm`：素材の音（48kHz・ステレオ・f32）。キャッシュのファイルをメモリマップして読む
//! - `decode`：FFmpeg で素材をキャッシュのファイルにする
//! - `stretch`：速さを変えても音の高さを保つ（WSOLA）
//! - `mix`：プロジェクトのクリップを並べて混ぜる。プレビュー（cpal）と書き出しで同じものを使う
//! - `feed`：プレビュー用に、出力の機器の周波数に直して渡す
//! - `loud`：ラウドネス（LUFS）
//! - `render`：書き出し用に、範囲を混ぜてファイルにする

pub mod analyze;
pub mod decode;
pub mod denoise;
pub mod feed;
pub mod fx;
pub mod loud;
pub mod mix;
pub mod pcm;
pub mod peaks;
pub mod render;
pub mod spec;
pub mod stretch;

pub use mix::{Item, Mix, Mixer};
pub use pcm::{Pcm, SR};
