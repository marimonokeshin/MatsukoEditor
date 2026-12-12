//! プロジェクトの型（保存形式 v2）。JSON の項目名はブラウザ版（src/matsuko-editor.html の P）に合わせる。
//! タイムラインの仕様は docs/timeline-spec.md。

use serde::{Deserialize, Deserializer, Serialize};

fn is_zero_u8(v: &u8) -> bool {
    *v == 0
}
/// 真偽の印：1・true を 1 に（ほかは 0）
fn flag<'de, D: Deserializer<'de>>(d: D) -> Result<u8, D::Error> {
    let v = Option::<serde_json::Value>::deserialize(d)?;
    Ok(match v {
        Some(serde_json::Value::Bool(true)) => 1,
        Some(serde_json::Value::Number(n)) if n.as_f64().is_some_and(|x| x != 0.0) => 1,
        _ => 0,
    })
}
/// null を既定値として読む（ブラウザ版の「元に戻す」で、ない値が null になって保存されていたことがある）
fn nd<'de, D: Deserializer<'de>, T: Default + Deserialize<'de>>(d: D) -> Result<T, D::Error> {
    Ok(Option::<T>::deserialize(d)?.unwrap_or_default())
}

/// 形が違っても読み込みを止めない項目（読めなければ None）
fn soft<'de, D: Deserializer<'de>, T: serde::de::DeserializeOwned>(
    d: D,
) -> Result<Option<T>, D::Error> {
    let v = serde_json::Value::deserialize(d)?;
    Ok(serde_json::from_value(v).ok())
}

/// キーフレーム：null の項目は読み飛ばす
fn kf_nd<'de, D: Deserializer<'de>>(
    d: D,
) -> Result<Option<std::collections::BTreeMap<String, Vec<crate::keyframes::Kf>>>, D::Error> {
    let m = Option::<std::collections::BTreeMap<String, Option<Vec<crate::keyframes::Kf>>>>::deserialize(d)?;
    Ok(m.map(|m| {
        m.into_iter()
            .filter_map(|(k, v)| v.map(|v| (k, v)))
            .collect()
    }))
}

/// 1つの番組（プロジェクト）
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct Project {
    /// 保存形式の版（2）
    #[serde(deserialize_with = "nd")]
    pub v: u32,
    /// 見本プロジェクトなら 1
    #[serde(deserialize_with = "nd")]
    pub sample: u8,
    #[serde(deserialize_with = "nd")]
    pub media: Vec<Media>,
    /// トラック。画面の上から V3, V2, V1, A1, A2, A3 の順
    #[serde(deserialize_with = "nd")]
    pub tracks: Vec<Track>,
    /// すべてのトラックのクリップ
    #[serde(deserialize_with = "nd")]
    pub clips: Vec<Clip>,
    /// 書き出し範囲のイン点（秒）
    #[serde(skip_serializing_if = "Option::is_none")]
    pub pin: Option<f64>,
    /// 書き出し範囲のアウト点（秒）
    #[serde(skip_serializing_if = "Option::is_none")]
    pub pout: Option<f64>,
    /// ミキサー（docs/audio-plan.md の段階 2）：バスと、マスターの音量
    #[serde(deserialize_with = "nd", skip_serializing_if = "Vec::is_empty")]
    pub buses: Vec<Bus>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub master: Option<Master>,
    /// マーカー（オーディオページの音声タイムライン）
    #[serde(deserialize_with = "nd", skip_serializing_if = "Vec::is_empty")]
    pub marks: Vec<TimeMark>,
}

/// マーカー：タイムラインの時間（秒）と名前
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct TimeMark {
    #[serde(deserialize_with = "nd")]
    pub t: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
}

/// バス：トラックの音をまとめて、音量・パンをかけてマスターへ
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct Bus {
    #[serde(deserialize_with = "nd")]
    pub id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    /// 音量（dB。−60 以下は無音）とパン（−100 左〜100 右）
    #[serde(skip_serializing_if = "Option::is_none")]
    pub vol: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub pan: Option<f64>,
    #[serde(deserialize_with = "nd", skip_serializing_if = "std::ops::Not::not")]
    pub mute: bool,
    /// エフェクト（上から順にかける。docs/audio-plan.md の段階 3）
    #[serde(deserialize_with = "nd", skip_serializing_if = "Vec::is_empty")]
    pub fx: Vec<Fx>,
    /// オートメーション（音量・パン。トラックと同じ形）
    #[serde(skip_serializing_if = "Option::is_none")]
    pub au: Option<Auto>,
}

/// マスター
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct Master {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub vol: Option<f64>,
    /// マスターのエフェクトは、フェーダーの後にかける
    #[serde(deserialize_with = "nd", skip_serializing_if = "Vec::is_empty")]
    pub fx: Vec<Fx>,
}

/// エフェクト：id・種類（eq・comp・lim・gate・dess・rev・dly・dn・duck）・止めているか・項目（fxdefs.json）。
/// ダッキングの key は、きっかけにするトラックの id
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct Fx {
    #[serde(deserialize_with = "nd")]
    pub id: String,
    #[serde(deserialize_with = "nd")]
    pub k: String,
    #[serde(deserialize_with = "nd", skip_serializing_if = "std::ops::Not::not")]
    pub off: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub key: Option<String>,
    #[serde(flatten)]
    pub p: serde_json::Map<String, serde_json::Value>,
}

/// センド：トラックの音（フェーダーの後）を、この量（dB）だけバスへも送る
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct Send {
    #[serde(deserialize_with = "nd")]
    pub b: String,
    #[serde(deserialize_with = "nd")]
    pub v: f64,
}

/// オートメーション：トラックの音量（dB）・パンを、タイムラインの秒で変える
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct Auto {
    #[serde(deserialize_with = "nd", skip_serializing_if = "Vec::is_empty")]
    pub vol: Vec<crate::keyframes::Kf>,
    #[serde(deserialize_with = "nd", skip_serializing_if = "Vec::is_empty")]
    pub pan: Vec<crate::keyframes::Kf>,
}

/// トラックの種類
#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize, PartialEq, Eq)]
pub enum TrackKind {
    /// 映像（番号の大きいトラックが上に重なる）
    #[default]
    #[serde(rename = "v")]
    Video,
    /// 音声
    #[serde(rename = "a")]
    Audio,
}

/// トラック
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct Track {
    /// V1・A1 など
    #[serde(deserialize_with = "nd")]
    pub id: String,
    #[serde(deserialize_with = "nd")]
    pub kind: TrackKind,
    /// 画面上の高さ（px）
    #[serde(deserialize_with = "nd")]
    pub h: f64,
    /// 補足の名前（「テロップ」「BGM」など）
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    /// 映像トラックを表示しない
    #[serde(deserialize_with = "nd", skip_serializing_if = "std::ops::Not::not")]
    pub hide: bool,
    /// 編集できないようにする
    #[serde(deserialize_with = "nd", skip_serializing_if = "std::ops::Not::not")]
    pub lock: bool,
    /// 音声トラックを鳴らさない
    #[serde(deserialize_with = "nd", skip_serializing_if = "std::ops::Not::not")]
    pub mute: bool,
    /// 音声トラックのソロ（ソロのトラックがあれば、ソロだけを鳴らす）
    #[serde(deserialize_with = "nd", skip_serializing_if = "std::ops::Not::not")]
    pub solo: bool,
    /// ミキサー：音量（dB。−60 以下は無音）、パン（−100〜100）、出力先のバス（なしでマスター）、センド、オートメーション
    #[serde(skip_serializing_if = "Option::is_none")]
    pub vol: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub pan: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub out: Option<String>,
    #[serde(deserialize_with = "nd", skip_serializing_if = "Vec::is_empty")]
    pub sends: Vec<Send>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub au: Option<Auto>,
    /// エフェクト（上から順にかける。docs/audio-plan.md の段階 3）
    #[serde(deserialize_with = "nd", skip_serializing_if = "Vec::is_empty")]
    pub fx: Vec<Fx>,
    /// 自動調整の役割：v 声・m BGM・s 効果音・x 対象外（なしで自動）
    #[serde(skip_serializing_if = "Option::is_none")]
    pub role: Option<String>,
    /// オーディオページの音声タイムラインでの高さ（px）
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ah: Option<f64>,
    /// オーディオページの音声タイムラインの表示：w 波形・s スペクトル・ws 両方
    #[serde(skip_serializing_if = "Option::is_none")]
    pub view: Option<String>,
}

/// 素材
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct Media {
    #[serde(deserialize_with = "nd")]
    pub id: String,
    /// 表示名
    #[serde(deserialize_with = "nd")]
    pub n: String,
    /// 種別：「映像」「音声」「テイク」「画像」「台本」
    #[serde(deserialize_with = "nd")]
    pub k: String,
    /// 長さ（秒）。画像は 0
    #[serde(deserialize_with = "nd")]
    pub d: f64,
    /// 記号（V-01 など）
    #[serde(deserialize_with = "nd")]
    pub c: String,
    /// 権利の状態：ok / wn / free / own
    #[serde(deserialize_with = "nd")]
    pub r: String,
    /// ファイル名
    #[serde(deserialize_with = "nd")]
    pub f: String,
    /// ソースモニターのイン点・アウト点（秒）
    #[serde(rename = "inP", skip_serializing_if = "Option::is_none")]
    pub in_point: Option<f64>,
    #[serde(rename = "outP", skip_serializing_if = "Option::is_none")]
    pub out_point: Option<f64>,
    /// 無音などの不要部分
    #[serde(deserialize_with = "nd", skip_serializing_if = "Vec::is_empty")]
    pub marks: Vec<Mark>,
    /// 読み込んだファイルなら 1（見本は 0）
    #[serde(deserialize_with = "nd")]
    pub file: u8,
    /// 映像の素材に音声がないとき 1
    #[serde(deserialize_with = "nd", rename = "noAudio")]
    pub no_audio: u8,
    /// デスクトップ版：素材ファイルのフルパスと、プロジェクトフォルダーからの相対パス（`/` 区切り）
    #[serde(skip_serializing_if = "Option::is_none")]
    pub path: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub rel: Option<String>,
    /// 表示用の色（ファイルのない見本の素材は、書き出しでこの色の画面になる）
    #[serde(deserialize_with = "nd", skip_serializing_if = "Vec::is_empty")]
    pub col: Vec<String>,
    /// 素材の元（Yahibo Media Browser の素材サイト。apps/editor/src/core/credits.ts と同じ形）
    #[serde(deserialize_with = "soft", skip_serializing_if = "Option::is_none")]
    pub cred: Option<Cred>,
}

/// 素材の元（素材サイトの名前・クレジットの書き方・ダウンロードしたページ・規約の写しの日時など）
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct Cred {
    #[serde(deserialize_with = "nd", skip_serializing_if = "String::is_empty")]
    pub site: String,
    #[serde(deserialize_with = "nd", skip_serializing_if = "String::is_empty")]
    pub sc: String,
    #[serde(deserialize_with = "nd")]
    pub name: String,
    #[serde(deserialize_with = "nd", skip_serializing_if = "String::is_empty")]
    pub su: String,
    #[serde(deserialize_with = "nd", skip_serializing_if = "String::is_empty")]
    pub credit: String,
    #[serde(deserialize_with = "nd", skip_serializing_if = "String::is_empty")]
    pub page: String,
    #[serde(deserialize_with = "nd", skip_serializing_if = "String::is_empty")]
    pub dl: String,
    #[serde(deserialize_with = "nd", skip_serializing_if = "Option::is_none")]
    pub at: Option<f64>,
    #[serde(deserialize_with = "nd", skip_serializing_if = "String::is_empty")]
    pub tid: String,
    #[serde(deserialize_with = "nd", skip_serializing_if = "Option::is_none")]
    pub tat: Option<f64>,
}

/// クリップの種類
#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum ClipType {
    /// 素材（映像トラックなら絵、音声トラックなら音）
    #[default]
    Media,
    /// テロップ
    Title,
    /// 調整レイヤー（色補正）
    Adj,
    /// トランジションのオブジェクト：下のトラック全体を、始まりの映像から終わりの映像へ切り替える（種類は tk）
    Trans,
}

/// トランジション：つなぎ目の後ろのクリップに持たせる（種類と、つなぎ目を中心にした長さ（秒））
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct Transition {
    #[serde(deserialize_with = "nd")]
    pub k: String,
    #[serde(deserialize_with = "nd")]
    pub d: f64,
}

/// クリップ
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct Clip {
    #[serde(deserialize_with = "nd")]
    pub id: String,
    /// 置いているトラックの id
    #[serde(deserialize_with = "nd")]
    pub tr: String,
    #[serde(deserialize_with = "nd", rename = "type")]
    pub kind: ClipType,
    /// タイムライン上の開始（秒）
    #[serde(deserialize_with = "nd")]
    pub start: f64,
    /// 素材の中の開始（秒）。テロップなどは 0 からの長さ
    #[serde(deserialize_with = "nd", rename = "in")]
    pub src_in: f64,
    /// 素材の中の終了（秒）
    #[serde(deserialize_with = "nd", rename = "out")]
    pub src_out: f64,
    /// 書き出し用：in のときの素材の秒と、再生速度（倍）。なしで in と 1
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ms: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub rate: Option<f64>,
    /// 素材の id（type が media のとき）
    #[serde(skip_serializing_if = "Option::is_none")]
    pub m: Option<String>,
    /// 同じ素材から作った映像と音声を結ぶ番号
    #[serde(skip_serializing_if = "Option::is_none")]
    pub link: Option<String>,
    /// 位置 X・Y（画面の幅・高さに対する %）、拡大率（%）、回転（°）、不透明度（%）
    #[serde(skip_serializing_if = "Option::is_none")]
    pub x: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub y: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub scale: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub rot: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub op: Option<f64>,
    /// 音量（dB）
    #[serde(skip_serializing_if = "Option::is_none")]
    pub vol: Option<f64>,
    /// 音声のフェードイン・フェードアウトの長さ（秒）
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fin: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fout: Option<f64>,
    /// フェードイン・フェードアウトの曲線（lin・pow・slow・fast・s。画面の core/clipAudio.ts）
    #[serde(deserialize_with = "nd", skip_serializing_if = "Option::is_none")]
    pub fic: Option<String>,
    #[serde(deserialize_with = "nd", skip_serializing_if = "Option::is_none")]
    pub foc: Option<String>,
    /// 音のエンベロープ（in と同じ目盛りの秒、dB。音量に足す）
    #[serde(deserialize_with = "nd", skip_serializing_if = "Vec::is_empty")]
    pub env: Vec<crate::keyframes::Kf>,
    /// 前のクリップとの音のクロスフェードの長さ（秒）
    #[serde(deserialize_with = "nd", skip_serializing_if = "Option::is_none")]
    pub xa: Option<f64>,
    /// 逆再生（1）
    #[serde(deserialize_with = "flag", skip_serializing_if = "is_zero_u8")]
    pub rev: u8,
    /// チャンネルの扱い（mono・swap・l・r）
    #[serde(deserialize_with = "nd", skip_serializing_if = "Option::is_none")]
    pub ch: Option<String>,
    /// 無音にする範囲（in と同じ目盛りの秒）
    #[serde(deserialize_with = "nd", skip_serializing_if = "Vec::is_empty")]
    pub sil: Vec<[f64; 2]>,
    /// このクリップの頭（前のクリップとのつなぎ目）のトランジション
    #[serde(skip_serializing_if = "Option::is_none")]
    pub xin: Option<Transition>,
    /// トランジションのオブジェクトの種類（xfade の名前）
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tk: Option<String>,
    /// 合成モード（normal・add・multiply・screen・overlay・hardlight・darken・lighten・difference。画面の core/blend.ts）
    #[serde(skip_serializing_if = "Option::is_none")]
    pub bm: Option<String>,
    /// テロップ：文字、種類（name / q / sub / credit）、大きさ（小 / 中 / 大）
    #[serde(skip_serializing_if = "Option::is_none")]
    pub label: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub st: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub sz: Option<String>,
    /// キーフレーム（M6）：x・y・scale・rot・op ごとの列（時刻は素材の秒）
    #[serde(deserialize_with = "kf_nd", skip_serializing_if = "Option::is_none")]
    pub kf: Option<std::collections::BTreeMap<String, Vec<crate::keyframes::Kf>>>,
    /// キーフレームの繰り返し：最初のキーフレームから、この秒数の周期で同じ動きを繰り返す
    #[serde(
        rename = "kfRep",
        default,
        deserialize_with = "nd",
        skip_serializing_if = "Option::is_none"
    )]
    pub kf_rep: Option<f64>,
    /// エフェクト（M6）：ぼかし（1080p の画面での px）、モザイクの大きさ（同）、周辺を暗く（0〜100）
    #[serde(rename = "fxBlur", skip_serializing_if = "Option::is_none")]
    pub fx_blur: Option<f64>,
    #[serde(rename = "fxMosaic", skip_serializing_if = "Option::is_none")]
    pub fx_mosaic: Option<f64>,
    #[serde(rename = "fxVig", skip_serializing_if = "Option::is_none")]
    pub fx_vig: Option<f64>,
    /// 調整レイヤーの範囲（M6）：画面の幅・高さに対する %（どちらも 100 か、なければ画面全体）。中心は x・y
    #[serde(rename = "maskW", skip_serializing_if = "Option::is_none")]
    pub mask_w: Option<f64>,
    #[serde(rename = "maskH", skip_serializing_if = "Option::is_none")]
    pub mask_h: Option<f64>,
    /// 調整レイヤーの範囲の形（rect・ellipse・path）と、境界のぼかし（1080p の px）。回転は rot
    #[serde(rename = "maskS", skip_serializing_if = "Option::is_none")]
    pub mask_s: Option<String>,
    #[serde(rename = "maskF", skip_serializing_if = "Option::is_none")]
    pub mask_f: Option<f64>,
    /// パスの形の点：[横, 縦]。範囲の中心からの位置を、幅・高さの半分に対する割合（-1〜1）で
    #[serde(
        rename = "maskP",
        default,
        deserialize_with = "nd",
        skip_serializing_if = "Vec::is_empty"
    )]
    pub mask_p: Vec<[f64; 2]>,
    /// 範囲の外側に掛ける（1）
    #[serde(
        rename = "maskI",
        default,
        deserialize_with = "num_flag",
        skip_serializing_if = "Option::is_none"
    )]
    pub mask_i: Option<f64>,
    /// シャドー（M6）：不透明度（%、0 でなし）、ずれ X・Y とぼかし（1080p の画面での px）、色（#rrggbb）
    #[serde(rename = "shOp", skip_serializing_if = "Option::is_none")]
    pub sh_op: Option<f64>,
    #[serde(rename = "shX", skip_serializing_if = "Option::is_none")]
    pub sh_x: Option<f64>,
    #[serde(rename = "shY", skip_serializing_if = "Option::is_none")]
    pub sh_y: Option<f64>,
    #[serde(rename = "shB", skip_serializing_if = "Option::is_none")]
    pub sh_b: Option<f64>,
    #[serde(rename = "shC", skip_serializing_if = "Option::is_none")]
    pub sh_c: Option<String>,
    /// モーションブラー：シャッター角（0〜360°）。キーフレームで動いているところだけ効く
    #[serde(skip_serializing_if = "Option::is_none")]
    pub mb: Option<f64>,
    /// 放射ブラー：量（%）と中心（絵の幅・高さに対する %）
    #[serde(rename = "rbA", skip_serializing_if = "Option::is_none")]
    pub rb_a: Option<f64>,
    #[serde(rename = "rbX", skip_serializing_if = "Option::is_none")]
    pub rb_x: Option<f64>,
    #[serde(rename = "rbY", skip_serializing_if = "Option::is_none")]
    pub rb_y: Option<f64>,
    /// レンズブラー：半径（1080p の画面での px）
    #[serde(rename = "lbR", skip_serializing_if = "Option::is_none")]
    pub lb_r: Option<f64>,
    /// リサイズ：付いているか（1）、幅・高さ（%）。拡大率と同じく、エフェクトのあとに掛ける
    #[serde(
        rename = "rsOn",
        default,
        deserialize_with = "num_flag",
        skip_serializing_if = "Option::is_none"
    )]
    pub rs_on: Option<f64>,
    #[serde(rename = "rsW", skip_serializing_if = "Option::is_none")]
    pub rs_w: Option<f64>,
    #[serde(rename = "rsH", skip_serializing_if = "Option::is_none")]
    pub rs_h: Option<f64>,
    /// 左右反転：付いているか（1）、左右（1）・上下（1）
    #[serde(
        rename = "flOn",
        default,
        deserialize_with = "num_flag",
        skip_serializing_if = "Option::is_none"
    )]
    pub fl_on: Option<f64>,
    #[serde(
        rename = "flH",
        default,
        deserialize_with = "num_flag",
        skip_serializing_if = "Option::is_none"
    )]
    pub fl_h: Option<f64>,
    #[serde(
        rename = "flV",
        default,
        deserialize_with = "num_flag",
        skip_serializing_if = "Option::is_none"
    )]
    pub fl_v: Option<f64>,
    /// 画像ループ：付いているか（1）、ずらし（絵の幅・高さに対する %）、枚数（1〜5）
    #[serde(
        rename = "lpOn",
        default,
        deserialize_with = "num_flag",
        skip_serializing_if = "Option::is_none"
    )]
    pub lp_on: Option<f64>,
    #[serde(rename = "lpX", skip_serializing_if = "Option::is_none")]
    pub lp_x: Option<f64>,
    #[serde(rename = "lpY", skip_serializing_if = "Option::is_none")]
    pub lp_y: Option<f64>,
    #[serde(rename = "lpN", skip_serializing_if = "Option::is_none")]
    pub lp_n: Option<f64>,
    /// クロマキー：付いているか（1）、キーの色（#rrggbb）、許容量・境界のぼかし・色かぶり除去（0〜100）
    #[serde(
        rename = "ckOn",
        default,
        deserialize_with = "num_flag",
        skip_serializing_if = "Option::is_none"
    )]
    pub ck_on: Option<f64>,
    #[serde(rename = "ckC", skip_serializing_if = "Option::is_none")]
    pub ck_c: Option<String>,
    #[serde(rename = "ckT", skip_serializing_if = "Option::is_none")]
    pub ck_t: Option<f64>,
    #[serde(rename = "ckB", skip_serializing_if = "Option::is_none")]
    pub ck_b: Option<f64>,
    #[serde(rename = "ckSp", skip_serializing_if = "Option::is_none")]
    pub ck_sp: Option<f64>,
    /// 発光：強さ（%）・半径（1080p の px）
    #[serde(rename = "glS", skip_serializing_if = "Option::is_none")]
    pub gl_s: Option<f64>,
    #[serde(rename = "glR", skip_serializing_if = "Option::is_none")]
    pub gl_r: Option<f64>,
    /// 閃光：量（%）・色
    #[serde(rename = "flA", skip_serializing_if = "Option::is_none")]
    pub fl_a: Option<f64>,
    #[serde(rename = "flC", skip_serializing_if = "Option::is_none")]
    pub fl_c: Option<String>,
    /// 斜めクリッピング：付いているか・角度（度）・位置（px）・境界のぼかし（px）
    #[serde(
        rename = "dcOn",
        default,
        deserialize_with = "num_flag",
        skip_serializing_if = "Option::is_none"
    )]
    pub dc_on: Option<f64>,
    #[serde(rename = "dcA", skip_serializing_if = "Option::is_none")]
    pub dc_a: Option<f64>,
    #[serde(rename = "dcP", skip_serializing_if = "Option::is_none")]
    pub dc_p: Option<f64>,
    #[serde(rename = "dcF", skip_serializing_if = "Option::is_none")]
    pub dc_f: Option<f64>,
    /// シャープ：量（%）
    #[serde(rename = "srA", skip_serializing_if = "Option::is_none")]
    pub sr_a: Option<f64>,
    /// フェード：イン・アウトの長さ（秒）
    #[serde(rename = "fdI", skip_serializing_if = "Option::is_none")]
    pub fd_i: Option<f64>,
    #[serde(rename = "fdO", skip_serializing_if = "Option::is_none")]
    pub fd_o: Option<f64>,
    /// 単色化：強さ（%）・色
    #[serde(rename = "moS", skip_serializing_if = "Option::is_none")]
    pub mo_s: Option<f64>,
    #[serde(rename = "moC", skip_serializing_if = "Option::is_none")]
    pub mo_c: Option<String>,
    /// 画像・動画合成：素材の id・不透明度（%）・合成のしかた
    #[serde(rename = "icM", skip_serializing_if = "Option::is_none")]
    pub ic_m: Option<String>,
    #[serde(rename = "icO", skip_serializing_if = "Option::is_none")]
    pub ic_o: Option<f64>,
    #[serde(rename = "icB", skip_serializing_if = "Option::is_none")]
    pub ic_b: Option<String>,
    /// 人物の切り抜き（段階 3）：マスクのファイル・掛け方（cut 背景を消す、blur 背景をぼかす、mono 背景を白黒、dark 背景を暗く）・量・反転（人物の側に掛ける）
    #[serde(skip_serializing_if = "Option::is_none")]
    pub sg: Option<SegRef>,
    #[serde(rename = "sgM", skip_serializing_if = "Option::is_none")]
    pub sg_m: Option<String>,
    #[serde(rename = "sgA", skip_serializing_if = "Option::is_none")]
    pub sg_a: Option<f64>,
    #[serde(
        rename = "sgI",
        default,
        deserialize_with = "num_flag",
        skip_serializing_if = "Option::is_none"
    )]
    pub sg_i: Option<f64>,
    /// 顔を隠す（段階 4）：顔のマスクのファイル（人物の切り抜きと同じ形）・隠し方（mosaic・blur・fill）・強さ・塗りの色
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fc: Option<SegRef>,
    #[serde(rename = "fcM", skip_serializing_if = "Option::is_none")]
    pub fc_m: Option<String>,
    #[serde(rename = "fcA", skip_serializing_if = "Option::is_none")]
    pub fc_a: Option<f64>,
    #[serde(rename = "fcC", skip_serializing_if = "Option::is_none")]
    pub fc_c: Option<String>,
}

/// 人物のマスクのファイル（プロジェクトの cache/mask/ の中）。フレームごとの w×h の白黒を並べたもの。
/// t0 は最初のフレームの素材の秒、n はフレームの数
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Default)]
#[serde(default)]
pub struct SegRef {
    pub f: String,
    pub w: u32,
    pub h: u32,
    pub fps: f64,
    pub t0: f64,
    pub n: u64,
}

/// 0/1 の印：数のほか、true/false・"1" でも受け取る（画面のチェックボックスの値）
fn num_flag<'de, D: serde::Deserializer<'de>>(d: D) -> Result<Option<f64>, D::Error> {
    let v: Option<serde_json::Value> = serde::Deserialize::deserialize(d)?;
    Ok(v.and_then(|v| match v {
        serde_json::Value::Bool(b) => Some(if b { 1.0 } else { 0.0 }),
        serde_json::Value::Number(n) => n.as_f64(),
        serde_json::Value::String(s) => s.parse().ok(),
        _ => None,
    }))
}

impl Clip {
    /// キーフレームのある値の列（なければ None）
    pub fn kf_of(&self, p: &str) -> Option<&[crate::keyframes::Kf]> {
        self.kf
            .as_ref()
            .and_then(|m| m.get(p))
            .filter(|l| !l.is_empty())
            .map(|l| l.as_slice())
    }
    /// モーションにキーフレームがあるか
    pub fn animated(&self) -> bool {
        ["x", "y", "scale", "rot", "op"]
            .iter()
            .any(|p| self.kf_of(p).is_some())
    }
    /// 素材の秒 s のときのモーションの値：x, y（%）, 拡大率（%）, 回転（°）, 不透明度（%）
    pub fn motion_at(&self, s: f64) -> [f64; 5] {
        let v = |p: &str, def: Option<f64>, d: f64| match self.kf_of(p) {
            Some(l) => crate::keyframes::interp(l, crate::keyframes::rep_time(l, s, self.kf_rep)),
            None => def.unwrap_or(d),
        };
        [
            v("x", self.x, 0.0),
            v("y", self.y, 0.0),
            v("scale", self.scale, 100.0),
            v("rot", self.rot, 0.0),
            v("op", self.op, 100.0),
        ]
    }
    /// 再生速度（倍）。書き出しの前に、画面が速さの一定な区間に分けて入れる（rate）
    pub fn rate(&self) -> f64 {
        self.rate
            .filter(|r| r.is_finite() && *r > 0.0)
            .unwrap_or(1.0)
    }
    /// クリップの秒 s のときの、素材の秒（ms は in のときの素材の秒）
    pub fn media_at(&self, s: f64) -> f64 {
        self.ms.unwrap_or(self.src_in) + (s - self.src_in) * self.rate()
    }
    /// クリップの長さ（秒）
    pub fn len(&self) -> f64 {
        (self.src_out - self.src_in).max(0.0)
    }
    /// フェードの長さ（イン, アウト）。足してクリップより長いときは、同じ割合で縮める（画面の fades と同じ）
    pub fn fades(&self) -> (f64, f64) {
        let l = self.len();
        let mut fi = self.fin.unwrap_or(0.0).max(0.0);
        let mut fo = self.fout.unwrap_or(0.0).max(0.0);
        if fi + fo > l && fi + fo > 0.0 {
            let k = l / (fi + fo);
            fi *= k;
            fo *= k;
        }
        (fi, fo)
    }
    /// タイムライン上の終了（秒）
    pub fn end(&self) -> f64 {
        self.start + self.len()
    }
    /// 時刻 t に映る・鳴るか（終わりの時刻は含まない）
    pub fn covers(&self, t: f64) -> bool {
        self.start <= t && t < self.end()
    }
}

/// 不要部分（無音など）
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct Mark {
    #[serde(deserialize_with = "nd")]
    pub a: f64,
    #[serde(deserialize_with = "nd")]
    pub b: f64,
    #[serde(deserialize_with = "nd")]
    pub k: String,
    /// 削除にしたら true
    #[serde(deserialize_with = "nd")]
    pub done: bool,
}

impl Project {
    pub fn from_json(s: &str) -> serde_json::Result<Self> {
        serde_json::from_str(s)
    }
    pub fn media(&self, id: &str) -> Option<&Media> {
        self.media.iter().find(|m| m.id == id)
    }
    pub fn track(&self, id: &str) -> Option<&Track> {
        self.tracks.iter().find(|t| t.id == id)
    }
}

#[cfg(test)]
mod null_tests {
    use super::*;
    #[test]
    fn nulls_from_undo_are_read_as_empty() {
        let p = Project::from_json(r#"{"v":2,"media":[{"id":"m1","n":"a","k":"映像","d":3,"r":"ok","marks":null,"col":null,"inP":null,"outP":null}],"tracks":[{"id":"V1","kind":"v","h":null}],"clips":[{"id":"c1","tr":"V1","type":"title","start":0,"in":0,"out":2,"kf":{"x":null,"y":[{"t":0,"v":1}]},"label":null}]}"#).unwrap();
        assert!(p.media[0].marks.is_empty());
        assert_eq!(p.clips[0].kf.as_ref().unwrap().len(), 1);
    }
    #[test]
    fn media_cred_round_trip_and_bad_shape_is_ignored() {
        let p = Project::from_json(r#"{"v":2,"media":[{"id":"m1","n":"a","k":"音声","d":3,"r":"free","cred":{"name":"DOVA-SYNDROME","credit":"BGM：DOVA-SYNDROME","at":5,"tat":null}},{"id":"m2","n":"b","k":"音声","d":1,"r":"ok","cred":"x"}],"tracks":[],"clips":[]}"#).unwrap();
        let c = p.media[0].cred.as_ref().unwrap();
        assert_eq!(c.name, "DOVA-SYNDROME");
        assert_eq!(c.at, Some(5.0));
        assert!(p.media[1].cred.is_none());
        let j = serde_json::to_string(&p.media[0]).unwrap();
        assert!(
            j.contains(r#""cred":{"name":"DOVA-SYNDROME","credit":"BGM：DOVA-SYNDROME","at":5.0}"#),
            "{j}"
        );
    }
    #[test]
    fn project_marks_round_trip() {
        let p = Project::from_json(r#"{"v":2,"media":[],"tracks":[],"clips":[],"marks":[{"t":1.5,"name":"サビ"},{"t":3}]}"#).unwrap();
        assert_eq!(p.marks.len(), 2);
        assert_eq!(p.marks[0].name.as_deref(), Some("サビ"));
        assert_eq!(p.marks[1].t, 3.0);
        let j = serde_json::to_string(&p).unwrap();
        assert!(
            j.contains("\"marks\":[{\"t\":1.5,\"name\":\"サビ\"},{\"t\":3.0}]"),
            "{j}"
        );
        let q = Project::from_json(&j).unwrap();
        assert_eq!(q.marks, p.marks);
        assert!(
            Project::from_json(r#"{"v":2,"media":[],"tracks":[],"clips":[],"marks":null}"#)
                .unwrap()
                .marks
                .is_empty()
        );
    }
    #[test]
    fn track_role_and_height_round_trip() {
        let p = Project::from_json(r#"{"v":2,"media":[],"tracks":[{"id":"A1","kind":"a","h":40,"role":"v","ah":96,"view":"ws"}],"clips":[]}"#).unwrap();
        assert_eq!(p.tracks[0].role.as_deref(), Some("v"));
        assert_eq!(p.tracks[0].ah, Some(96.0));
        assert_eq!(p.tracks[0].view.as_deref(), Some("ws"));
        let j = serde_json::to_string(&p.tracks[0]).unwrap();
        assert!(
            j.contains("\"role\":\"v\"")
                && j.contains("\"ah\":96")
                && j.contains("\"view\":\"ws\"")
        );
    }
}
