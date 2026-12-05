// @ts-nocheck
/* ================================================================
   エフェクト・テロップの値のキーフレーム（位置・拡大率・回転・不透明度のほかに）
   キーフレームの持ち方は動きと同じ（c.kf[鍵] = [{ t 素材の秒, v 値, e 変わり方 }]）。
   描くときは、その時刻の値を入れたクリップの写し（fxEval）で描く。
   重ねた 2 つ目からのエフェクト（c.fxx['stShadow~2'] など）の値は、クリップの c.kf['stShadow~2/shX'] のように「重ねた鍵/値の鍵」で持つ
   ================================================================ */
import { KF_PROPS, valueAt } from '../core/keyframes';
import { C } from './project';

/** キーフレームを付けられる値と、その名前 */
export var FX_KF = {
  spd: '再生速度',
  fsz: '文字サイズ', lh: '行間', ls: '文字の間隔',
  fxBlur: 'ぼかし', fxMosaic: 'モザイク', fxVig: '周辺を暗く',
  rbA: '放射ブラーの量', rbX: '放射ブラーの中心 X', rbY: '放射ブラーの中心 Y', lbR: 'レンズブラーの半径', rsW: 'リサイズ X', rsH: 'リサイズ Y', lpX: '画像ループのずらし X', lpY: '画像ループのずらし Y', mb: 'シャッター角',
  bdW: '縁取りの太さ', bdAng: '縁取りの角度',
  shOp: 'シャドーの不透明度', shX: 'シャドーのずれ X', shY: 'シャドーのずれ Y', shB: 'シャドーのぼかし',
  cpL: 'クリッピング 左', cpR: 'クリッピング 右', cpT: 'クリッピング 上', cpB: 'クリッピング 下',
  mkX: 'マスクの中心 X', mkY: 'マスクの中心 Y', mkW: 'マスクの幅', mkH: 'マスクの高さ', mkF: 'マスクの境界のぼかし',
  grOp: 'グラデーションの不透明度', grAng: 'グラデーションの角度', grX: 'グラデーションの中心 X', grY: 'グラデーションの中心 Y', grS: 'グラデーションの広がり', grAo: 'グラデーションの始まりの不透明度', grBo: 'グラデーションの終わりの不透明度',
  trX: '追跡 X', trY: '追跡 Y', trS: '追跡の大きさ', trR: '追跡の回転', maskW: '範囲の幅', maskH: '範囲の高さ', glS: '発光の強さ', glR: '発光の半径', flA: '閃光の量', dcA: '斜めクリッピングの角度', dcP: '斜めクリッピングの位置', dcF: '斜めクリッピングのぼかし', srA: 'シャープの量', moS: '単色化の強さ', icO: '合成の不透明度',
  bvW: '凸エッジの幅', bvL: '凸エッジの光の強さ',
  spW: '図形の幅', spH: '図形の高さ', spR: '図形の角丸', spSW: '図形のストローク', spIn: '星の内側の大きさ', spStAng: 'ストロークの角度',
};
/** 動き以外でキーフレームが付いている値 */
export function fxKfKeys(c) { if (!c || !c.kf) return []; return Object.keys(c.kf).filter(function (k) { return KF_PROPS.indexOf(k) < 0 && c.kf[k] && c.kf[k].length; }); }
/** 時刻 T の値を入れたクリップの写し（エフェクト・文字サイズなど）。キーフレームがなければそのまま */
export function fxEval(c, T) {
  var keys = fxKfKeys(c); if (!keys.length) return c;
  var o = Object.assign({}, c), fx = null;
  keys.forEach(function (k) {
    var v = valueAt(c, k, T), i = k.indexOf('/');
    if (i < 0) { o[k] = v; return; }
    var inst = k.slice(0, i), pk = k.slice(i + 1); if (!c.fxx || !c.fxx[inst]) return;
    if (!fx) { fx = Object.assign({}, c.fxx); o.fxx = fx; }
    fx[inst] = Object.assign({}, fx[inst]); fx[inst][pk] = v;
  });
  return o;
}
/** 数値の行の持ち主（クリップ、または重ねたエフェクトの写し 'クリップ::重ねた鍵'）と値の鍵から、キーフレームを持つクリップと鍵 */
export function kfTarget(host, key) {
  var id = String(host && host.id || ''), i = id.indexOf('::');
  if (i < 0) return { clip: host, k: key };
  return { clip: C(id.slice(0, i)), k: id.slice(i + 2) + '/' + key };
}
/** キーフレームの行の名前（重ねたエフェクトは「シャドーのずれ X 2」のように番号を付ける） */
export function kfName(p, base) {
  var i = String(p).indexOf('/'); if (i < 0) return (base && base[p]) || FX_KF[p] || p;
  var n = p.slice(0, i).split('~')[1], pk = p.slice(i + 1); return (FX_KF[pk] || pk) + ' ' + (n || '');
}
/** 時刻を選ばずに、重ねたエフェクトの今の値（キーフレームを付けるときの初めの値） */
export function instValue(c, k) { var i = k.indexOf('/'); var o = c.fxx && c.fxx[k.slice(0, i)]; return o ? o[k.slice(i + 1)] : null; }
