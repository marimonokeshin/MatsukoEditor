// 時間の表示と読み取り（オーディオページの音声タイムライン。docs/audio-timeline-plan.md）
// 形式：hms「00h00m13.20s」・tc「00:00:13:06」（タイムコード）・sec「13.200 秒」・smp「635904」（サンプル数）

export type TimeFmt = 'hms' | 'tc' | 'sec' | 'smp';
export const TIME_FMTS: [TimeFmt, string][] = [
  ['hms', '時・分・秒'],
  ['tc', 'タイムコード'],
  ['sec', '秒'],
  ['smp', 'サンプル'],
];

function p2(n: number): string {
  return (n < 10 ? '0' : '') + n;
}

/** t 秒を形式 f で文字にする（fps はタイムコードのフレーム数、sr はサンプルレート） */
export function fmtTime(t: number, f: TimeFmt, fps = 30, sr = 48000): string {
  t = Math.max(0, t || 0);
  if (f === 'sec') return t.toFixed(3) + ' 秒';
  if (f === 'smp') return String(Math.round(t * sr));
  if (f === 'tc') {
    const fr = Math.max(1, Math.round(fps));
    let n = Math.floor(t * fr + 1e-4);
    const ff = n % fr;
    n = Math.floor(n / fr);
    return p2(Math.floor(n / 3600)) + ':' + p2(Math.floor(n / 60) % 60) + ':' + p2(n % 60) + ':' + p2(ff);
  }
  /* 時・分・秒：秒は 100 分の 1 まで（切り捨て） */
  const cs = Math.floor(t * 100 + 1e-4), s = Math.floor(cs / 100);
  return p2(Math.floor(s / 3600)) + 'h' + p2(Math.floor(s / 60) % 60) + 'm' + p2(s % 60) + '.' + p2(cs % 100) + 's';
}

/** 文字を秒に直す（読めなければ null）。形式に合わない書き方（「1:02.5」「62.5」など）も読む */
export function parseTime(s: string, f: TimeFmt, fps = 30, sr = 48000): number | null {
  const x = String(s || '').trim().replace(/秒|\s/g, '');
  if (!x) return null;
  if (f === 'smp' && /^\d+$/.test(x)) return +x / sr;
  let m = /^(?:(\d+)h)?(?:(\d+)m)?(\d+(?:\.\d+)?)s?$/.exec(x);
  if (m && (m[1] || m[2] || /s$/.test(x) || f !== 'tc')) return (+(m[1] || 0)) * 3600 + (+(m[2] || 0)) * 60 + +m[3];
  m = /^(\d+):(\d+):(\d+):(\d+)$/.exec(x);
  if (m) return +m[1] * 3600 + +m[2] * 60 + +m[3] + +m[4] / Math.max(1, Math.round(fps));
  m = /^(?:(\d+):)?(\d+):(\d+(?:\.\d+)?)$/.exec(x);
  if (m) return (+(m[1] || 0)) * 3600 + +m[2] * 60 + +m[3];
  return null;
}

/** 目盛りの間隔（秒）：ラベルの間が minPx 以上になるいちばん細かいもの */
export const RULER_STEPS = [0.001, 0.002, 0.005, 0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800, 3600];
export function rulerStep(pps: number, minPx = 90): number {
  for (const s of RULER_STEPS) if (s * pps >= minPx) return s;
  return 3600;
}

/** 目盛りのラベル：間隔に合わせて桁を決める（「1:05」「1:05.5」「0:00.250」） */
export function rulerText(t: number, step: number): string {
  const dec = step >= 1 ? 0 : step >= 0.1 ? 1 : step >= 0.01 ? 2 : 3;
  const k = Math.pow(10, dec), n = Math.round(Math.max(0, t) * k), whole = Math.floor(n / k), frac = n % k;
  const h = Math.floor(whole / 3600), mi = Math.floor(whole / 60) % 60, se = whole % 60;
  let o = (h ? h + ':' + p2(mi) : String(mi)) + ':' + p2(se);
  if (dec) o += '.' + String(frac).padStart(dec, '0');
  return o;
}
