// Yahibo Studio Portal（Web 版）のようこそ画面。イメージ図は docs/mockups/portal-welcome/
// - はじめて開いたときだけ出す（localStorage の ysp.welcome）。「スキップ」「×」「はじめる」のどれで閉じても、次からは出さない
// - ログインを押したら、ログインのあとこの画面の続きから出す
// - URL に ? がついて来たとき（ほかのページからのリンク）は出さない
// - 上の帯の「？」で、もう一度開ける
import { h, logo } from './view';

export type WStep = 'intro' | 'guide' | 'login' | 'install';
export const WKEY = 'ysp.welcome';

/** 出す画面の並び。ログインが使えないサーバーでは、ログインの画面を出さない */
export function wlSteps(login: boolean, desk = false): WStep[] {
  /* デスクトップ版（main.ts）は、もうインストールしているので、インストールの画面を出さない */
  const s: WStep[] = login ? ['intro', 'guide', 'login', 'install'] : ['intro', 'guide', 'install'];
  return desk ? s.filter((x) => x !== 'install') : s;
}

/** 開いたときに出す画面（'' は出さない）。saved は localStorage の値 */
export function wlStart(saved: string | null, search: string): WStep | '' {
  if (saved === 'login') return 'install';
  if (saved) return '';
  return search && search !== '?' ? '' : 'intro';
}

/** 次・前の画面（'' は閉じる） */
export function wlMove(steps: WStep[], cur: WStep, d: 1 | -1): WStep | '' {
  const i = steps.indexOf(cur);
  if (i < 0) return d > 0 ? steps[steps.length - 1] : steps[0];
  return steps[i + d] || (d > 0 ? '' : cur);
}

export type Prov = 'ms' | 'google';
const PROV_NAME: Record<Prov, string> = { ms: 'Microsoft', google: 'Google' };
export const provName = (p: string) => PROV_NAME[p as Prov] || p;
const MS_MARK = '<span class="wl-sq" aria-hidden="true"><i style="background:#f25022"></i><i style="background:#7fba00"></i><i style="background:#00a4ef"></i><i style="background:#ffb900"></i></span>';
const G_MARK = '<svg class="wl-g" viewBox="0 0 18 18" width="18" height="18" aria-hidden="true"><path fill="#4285F4" d="M17.6 9.2c0-.6-.1-1.2-.2-1.8H9v3.4h4.8a4.1 4.1 0 0 1-1.8 2.7v2.2h2.9c1.7-1.6 2.7-3.9 2.7-6.5z"/><path fill="#34A853" d="M9 18c2.4 0 4.5-.8 6-2.2l-2.9-2.2c-.8.5-1.8.9-3.1.9-2.4 0-4.4-1.6-5.1-3.7H.9v2.3A9 9 0 0 0 9 18z"/><path fill="#FBBC05" d="M3.9 10.8a5.4 5.4 0 0 1 0-3.5V4.9H.9a9 9 0 0 0 0 8.1z"/><path fill="#EA4335" d="M9 3.6c1.3 0 2.5.5 3.5 1.4l2.6-2.6A9 9 0 0 0 .9 4.9l3 2.3C4.6 5.2 6.6 3.6 9 3.6z"/></svg>';
/** Microsoft・Google で続けるボタン（act：data-a、data-v にサービス） */
export function provBtns(provs: Prov[], act: string, verb = ' で続ける'): string {
  return provs.map((p) => '<button type="button" class="wl-ms" data-a="' + act + '" data-v="' + p + '">' + (p === 'ms' ? MS_MARK : G_MARK) + PROV_NAME[p] + verb + '</button>').join('');
}

export interface WCtx {
  step: WStep;
  steps: WStep[];
  user: { ms?: boolean; name?: string; email?: string };
  /** ログインに使えるサービス（サーバーの設定があるもの） */
  provs: Prov[];
  /** ブラウザがインストールできると知らせた（beforeinstallprompt） */
  inst: boolean;
  /** アプリとして開いている */
  standalone: boolean;
  ios: boolean;
  guide: string;
  download: string;
  /** デスクトップ版の Portal */
  desk?: boolean;
}

const SV = (d: string, st = '') => '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"' + (st ? ' style="' + st + '"' : '') + '>' + d + '</svg>';
const TEAM = SV('<circle cx="9" cy="8" r="3"/><circle cx="17" cy="9" r="2.5"/><path d="M3 19c0-3 2.7-5 6-5s6 2 6 5M15 14.2c.6-.1 1.3-.2 2-.2 2.8 0 4.5 1.7 4.5 4.5"/>');
const USER = SV('<circle cx="12" cy="8" r="3.5"/><path d="M5 20c0-3.6 3.1-6 7-6s7 2.4 7 6"/>');
const SHARE = SV('<path d="M12 3v12M8 7l4-4 4 4M6 11H5v10h14V11h-1"/>');
const OUT = SV('<path d="M7 17 17 7M9 7h8v8"/>');

function intro(): string {
  const ft = (ic: string, t: string, s: string) => '<div class="wl-ft">' + ic + '<div><b>' + t + '</b><span>' + s + '</span></div></div>';
  return '<div class="wl-hero">' + logo('wl-lgo') + '<div><h2 id="wlT">Yahibo Studio へようこそ</h2><p>企画から編集まで、チームで映像を制作できます</p></div></div>' +
    ft('<span class="lg sw wl-ic" aria-hidden="true">S</span>', 'Scenario Writer', '企画書・構成・絵コンテ・台本を作成します') +
    ft('<span class="lg me wl-ic" aria-hidden="true">M</span>', 'Matsuko Editor', '動画を編集して書き出します。台本と紐づけられます') +
    ft('<span class="lg wl-ic wl-tm">' + TEAM + '</span>', 'チームで同時に編集', '招待コードでメンバーを招待し、役割ごとに作業できます');
}

function guide(c: WCtx): string {
  const g = (hash: string, ic: string, t: string) => '<a class="wl-gd" href="' + h(c.guide + hash) + '" target="_blank" rel="noopener">' + ic + '<b>' + t + '</b>' + OUT + '</a>';
  return '<h3 id="wlT">使い方</h3><p class="wl-lead">はじめての方向けの手順と、アプリごとの使い方を確認できます</p>' +
    g('#start', '<span class="lg wl-ic s wl-tm" aria-hidden="true">1</span>', 'はじめての方へ') +
    g('#scenario', '<span class="lg sw wl-ic s" aria-hidden="true">S</span>', 'Scenario Writer の使い方') +
    g('#editor', '<span class="lg me wl-ic s" aria-hidden="true">M</span>', 'Matsuko Editor の使い方') +
    g('#team', '<span class="lg wl-ic s wl-tm">' + USER + '</span>', 'チームとプロジェクトの使い方');
}

function login(c: WCtx): string {
  const u = c.user;
  const by = c.provs.map((p) => PROV_NAME[p]).join('・') || 'Microsoft';
  return '<h3 id="wlT">ログイン</h3><p class="wl-lead">' + by + ' のアカウントで、Yahibo アカウントを作成・ログインできます</p>' +
    '<ul class="wl-bl"><li>プロジェクトをチームで共有し、同時に編集できます</li><li>別のパソコンやスマホから、同じプロジェクトを開けます</li><li>招待コードでプロジェクトに参加できます</li></ul>' +
    (u.ms
      ? '<div class="wl-ok"><span aria-hidden="true">✓</span>ログインしています：' + h(u.name || '') + (u.email ? '（' + h(u.email) + '）' : '') + '</div>'
      : provBtns(c.provs, 'wl-login'));
}

function install(c: WCtx): string {
  const row = (right: string) => '<div class="wl-ins">' + logo('wl-pwa') + '<div class="grow"><b>Yahibo Studio Portal</b><span>' + h(location.host) + '</span></div>' + right + '</div>';
  let body: string;
  if (c.standalone) body = row('<span class="chip">インストールしています</span>');
  else if (c.ios) {
    return '<h3 id="wlT">ホーム画面に追加</h3><p class="wl-lead">iPhone・iPad の Safari で追加します</p>' +
      '<ol class="wl-stp"><li>下の ' + SHARE + '（共有）をタップします</li><li>「ホーム画面に追加」を選択します</li><li>右上の「追加」をタップします</li></ol>';
  } else if (c.inst) body = row('<button class="b pri" data-a="install">インストール</button>');
  else body = row('<span class="wl-mu">ブラウザのメニューの「インストール」から追加できます</span>');
  return '<h3 id="wlT">アプリとしてインストール</h3><p class="wl-lead">ブラウザの枠なしで、ほかのアプリと同じように起動できます</p>' + body +
    '<p class="wl-dl">デスクトップ版（Windows・Mac・Linux）は「<a href="' + h(c.download) + '" target="_blank" rel="noopener">ダウンロード</a>」から入手します</p>';
}

export function welcome(c: WCtx): string {
  const i = c.steps.indexOf(c.step), n = c.steps.length, last = i === n - 1;
  const body = c.step === 'intro' ? intro() : c.step === 'guide' ? guide(c) : c.step === 'login' ? login(c) : install(c);
  const later = c.step === 'login' && !c.user.ms;
  const right = (i === 0 ? '<button class="b wl-q" data-a="wl-close">スキップ</button>' : '<button class="b wl-q" data-a="wl-back">戻る</button>') +
    (later ? '<button class="b" data-a="wl-next">あとで</button>' : '<button class="b pri" data-a="' + (last ? 'wl-close' : 'wl-next') + '">' + (last ? 'はじめる' : '次へ') + '</button>');
  return '<div class="ov wl-ov"><div class="wl" role="dialog" aria-modal="true" aria-labelledby="wlT">' +
    '<div class="wl-h"><span class="wl-st">' + (i + 1) + ' / ' + n + '</span><button class="wl-x" data-a="wl-close" title="閉じる" aria-label="閉じる">' + SV('<path d="M6 6l12 12M18 6 6 18"/>') + '</button></div>' +
    '<div class="wl-b">' + body + '</div>' +
    '<div class="wl-f"><span class="wl-dots" aria-hidden="true">' + c.steps.map((s) => '<i' + (s === c.step ? ' class="on"' : '') + '></i>').join('') + '</span>' + right + '</div></div></div>';
}

/** 上の帯の「？」（ようこそ画面を開く） */
export const HELP_BTN = '<button class="wl-help" data-a="wl-open" title="ようこそ画面" aria-label="ようこそ画面">?</button>';
