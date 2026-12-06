// @ts-nocheck
/* プラグインのパラメーターの一覧（デスクトップ版。Rust の plug_params から）。ミキサーと音声タイムラインで使う。
   key は "トラックの id/エフェクトの id" */
import { plugAutoOf } from '../core/mix';
import { T } from './project';

export var PLC = {};
export function plugParam(track, fx, id) {
  var L = PLC[track + '/' + fx]; if (!L) return null;
  for (var i = 0; i < L.length; i++) if (L[i].id === +id) return L[i];
  return null;
}
function num(v) { return String(+(+v).toFixed(3)); }
/** オートメーションの対象（'p:…'）の名前 */
export function plugAutoName(key) {
  var q = plugAutoOf(key); if (!q) return '';
  var tr = T(q.track), f = tr && (tr.fx || []).filter(function (x) { return x.id === q.fx; })[0], p = plugParam(q.track, q.fx, q.param);
  return (f ? (f.n || 'プラグイン') + ' ' : '') + (p ? p.name : 'パラメーター ' + q.param);
}
/** 割合（0〜1）→ 値の文字 */
export function plugAutoText(key, v) {
  var q = plugAutoOf(key), p = q && plugParam(q.track, q.fx, q.param);
  if (!p) return Math.round(v * 100) + '%';
  var x = p.min + v * (p.max - p.min); if (p.stepped) x = Math.round(x);
  return num(x);
}
/** オートメーションがないときの線の高さ（割合）：画面で変えた値か、プラグインの今の値 */
export function plugAutoBase(key) {
  var q = plugAutoOf(key), p = q && plugParam(q.track, q.fx, q.param); if (!p || p.max <= p.min) return 0.5;
  var tr = T(q.track), f = tr && (tr.fx || []).filter(function (x) { return x.id === q.fx; })[0];
  var v = f && f.pv && f.pv[p.id] != null ? f.pv[p.id] : p.v;
  return (v - p.min) / (p.max - p.min);
}
