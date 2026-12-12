// 画面本体（src/ui/）から、デスクトップ版だけの機能を呼ぶための窓口（window.MatsukoHost）。
// 型は src-tauri/src/*.rs と合わせる。画面本体はブラウザ版と同じファイルなので、
// この窓口があるときだけデスクトップ版の動き（プロジェクトフォルダー・FFmpeg）になる。
import { convertFileSrc, invoke, isTauri } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { getCurrentWebview } from '@tauri-apps/api/webview';

export interface EnvInfo {
  appVersion: string;
  os: string;
  arch: string;
  /** `ffmpeg -version` の1行目。同梱されていなければ null */
  ffmpeg: string | null;
  ffprobe: string | null;
}

/** 開いたプロジェクト */
export interface Opened {
  dir: string;
  name: string;
  /** project.json の中身（画面の P） */
  project: Record<string, unknown>;
  /** 見つからなかった素材の id */
  missing: string[];
  /** 結び付いたプロジェクトファイル（.matsuko） */
  pkg?: string | null;
}

export interface MediaInfo {
  kind: '映像' | '音声' | '画像';
  duration: number;
  width: number;
  height: number;
  fps: number;
  hasVideo: boolean;
  hasAudio: boolean;
  videoCodec: string;
  audioCodec: string;
  sampleRate: number;
  channels: number;
  needsProxy: boolean;
  /** プロキシを作る前でも、そのまま再生できそうか */
  playable: boolean;
  res: string;
}

export interface Probed {
  path: string;
  file: string;
  size: number;
  info: MediaInfo | null;
  error: string | null;
}

export interface JobReq {
  id: string;
  path: string;
  kind: string;
  duration: number;
  thumb?: boolean;
  peaks?: boolean;
  proxy?: boolean;
}

export interface JobEvent {
  id: string;
  kind: 'thumb' | 'peaks' | 'proxy';
  state: 'progress' | 'done' | 'error';
  p: number;
  data: Record<string, unknown> | null;
}

/** PC に入っているフォント。family は canvas の font に入れる名前、name は画面に出す名前 */
export interface SysFont {
  family: string;
  name: string;
}

/** Media Browser のダウンロードの記録（src-tauri/src/mediabrowser.rs の Rec） */
export interface MbRec { id: string; at: number; name: string; path: string; url: string; page: string; ctx: unknown; state: string; size: number }

export interface Host {
  desktop: true;
  envInfo(): Promise<EnvInfo>;
  /** PC に入っているフォント（テロップで使う） */
  systemFonts(): Promise<SysFont[]>;
  /** ほかのアプリ（Yahibo Studio Portal・Scenario Writer）を開く */
  openApp(name: string): Promise<void>;
  /** メインのウインドウ：閉じようとしたとき（fn が true を返したら閉じない）・閉じる */
  window: {
    onCloseRequested(fn: () => boolean): Promise<UnlistenFn>;
    close(): Promise<void>;
  };
  project: {
    /** 開いているプロジェクト（なければ null） */
    current: Opened | null;
    defaultLocation(): Promise<string>;
    pickLocation(): Promise<string | null>;
    create(name: string, parent: string | null, project: unknown): Promise<Opened>;
    openDialog(): Promise<Opened | null>;
    openLast(): Promise<Opened | null>;
    recent(): Promise<{ dir: string; name: string }[]>;
    openRecent(dir: string): Promise<Opened>;
    save(project: unknown): Promise<void>;
    /** 開いているプロジェクトを、素材ごと 1 つのファイル（.matsuko）に保存する（保存先はダイアログ）。保存した場所、やめたら null */
    pack(project: unknown, dest: string | null, force?: boolean): Promise<string | null>;
    /** 同期フォルダーのプロジェクトファイルの状態（ほかの人が使っているか・ほかの PC で保存されたか・競合したコピー） */
    pkgInfo(path: string): Promise<{ locked_by: { user: string; host: string; since: number } | null; changed: boolean; conflicts: string[] }>;
    /** ロックを取る（null：手放す） */
    pkgLock(path: string | null): Promise<void>;
    /** .matsuko を新しいプロジェクトフォルダーに取り出して開く（path がなければダイアログ）。やめたら null */
    unpack(path: string | null): Promise<Opened | null>;
    /** OS から開くように頼まれた .matsuko（なければ null） */
    takePending(): Promise<string | null>;
    /** Yahibo Studio Portal から開くように頼まれたプロジェクトのフォルダー（なければ null） */
    takePortal(): Promise<string | null>;
    takeGd(): Promise<[string, string] | null>;
    /** OS から .matsuko を開くように頼まれたとき（アプリを開いている間） */
    onOpenPackage(fn: () => void): Promise<UnlistenFn>;
    /** プロジェクトファイルを保存する・開くときの進み具合（phase：save・open、done・total：バイト数、name：いまのファイル） */
    onPackageProgress(fn: (p: { phase: string; done: number; total: number; name: string }) => void): Promise<UnlistenFn>;
  };
  media: {
    pick(multiple: boolean): Promise<string[]>;
    probe(paths: string[]): Promise<Probed[]>;
    process(items: JobReq[]): Promise<void>;
    cancel(ids: string[]): Promise<void>;
    onJob(fn: (e: JobEvent) => void): Promise<UnlistenFn>;
    /** ファイルのパスを画面（video / img）から読める URL にする */
    url(path: string): string;
  };
  /** 変更履歴（プロジェクトフォルダーの history.sqlite） */
  history: {
    add(at: number, kind: string, summary: string, project: unknown): Promise<number>;
    list(): Promise<{ id: number; at: number; kind: string; summary: string }[]>;
    get(id: number): Promise<unknown>;
    del(ids: number[]): Promise<void>;
  };
  /** macOS のメニューバー（ほかの OS では何もしない） */
  menu: {
    set(menus: unknown): Promise<boolean>;
    onAction(fn: (id: string) => void): Promise<UnlistenFn>;
  };
  /** 書き出し（FFmpeg） */
  export: {
    pick(name: string, ext: string): Promise<string | null>;
    start(req: Record<string, unknown>): Promise<void>;
    cancel(id: string): Promise<void>;
    onJob(fn: (e: { id: string; state: 'progress' | 'done' | 'error'; p: number; data: Record<string, unknown> | null }) => void): Promise<UnlistenFn>;
  };
  /** 台本連携：連携ファイル（○○.link.json）を選ぶ・読む・更新を見張る */
  script: {
    pick(): Promise<string | null>;
    read(path: string): Promise<string>;
    watch(path: string | null): Promise<void>;
    onChanged(fn: (path: string) => void): Promise<UnlistenFn>;
  };
  /** 色補正（M6）：LUT（.cube）を選ぶ・読む */
  color: {
    pickLut(): Promise<string | null>;
    readLut(path: string): Promise<string>;
  };
  /** 音声エンジン（docs/audio-plan.md）：音声トラックのクリップを渡して鳴らす。pos はいま聞こえている位置（秒）。鳴らしていなければ null */
  audio: {
    set(project: unknown): Promise<number>;
    play(t: number): Promise<void>;
    stop(): Promise<void>;
    pos(): Promise<number | null>;
    meters(): Promise<{ peaks: Record<string, [number, number]>; m: number | null; s: number | null; i: number | null } | null>;
    /** スペクトログラム：素材の a〜b 秒を cols 列 × bins 段の明るさ（0〜255、列ごと・低い音から） */
    spec(path: string, a: number, b: number, cols: number, bins: number): Promise<ArrayBuffer>;
    peaks(path: string, a: number, b: number, cols: number): Promise<ArrayBuffer>;
    /** 自動調整の解析：0.1 秒ごとの f32 の並び（core/analysis.ts の blocksFrom で読む） */
    analyze(path: string): Promise<ArrayBuffer>;
    /** 素材の準備（ノイズ除去の進み具合 dn：0〜1、残り left、失敗 error） */
    onPrep(fn: (e: { dn?: number; left?: number; error?: string }) => void): Promise<() => void>;
  };
  /** 録音（M6）：マイクの音を WAV でプロジェクトフォルダーの「録音」に書く */
  rec: {
    devices(): Promise<{ name: string; default: boolean }[]>;
    /** 始める。書くファイルの場所を返す */
    start(device: string | null, name: string): Promise<string>;
    stop(): Promise<{ path: string; seconds: number }>;
    cancel(): Promise<void>;
    /** 入力のゲイン（dB。-20〜+20）。録音中にも効く */
    gain(db: number): Promise<void>;
    /** 音の大きさ（0〜1 のピーク）と、始めてからの秒 */
    onLevel(fn: (e: { l: number; r: number; t: number; w?: number[] }) => void): Promise<UnlistenFn>;
  };
  /** 環境設定（docs/prefs-plan.md）：音の機器、エンコーダー、プラグインのフォルダー、キャッシュ */
  sys: {
    /** 設定を渡す（out_dev：音を出す機器の名前・buffer：サンプル・hwdec・encoder・threads。空・0 で自動） */
    set(opts: { out_dev: string; buffer: number; hwdec: boolean; encoder: string; threads: number; cloud: string }): Promise<void>;
    /** この PC のクラウドの同期フォルダー（OneDrive・Google ドライブ・iCloud Drive・Dropbox） */
    cloudFolders(): Promise<{ service: string; name: string; path: string }[]>;
    /** フォルダーの中身（フォルダーと .matsuko）。dir がなければ、前に保存した場所か「書類」 */
    fsList(dir?: string | null): Promise<{ dir: string; parent: string | null; exists: boolean; items: { name: string; path: string; dir: boolean; size: number; mt: number | null; locked_by: unknown }[] }>;
    /** よく使う場所（ホーム・デスクトップ・書類・ダウンロード） */
    fsPlaces(): Promise<{ id: string; name: string; path: string }[]>;
    /** 新しいフォルダー（name がなければ dir そのものを作る）。作ったフォルダーのパス */
    fsMkdir(dir: string, name?: string | null): Promise<string>;
    devices(): Promise<{ host: string; outputs: { name: string; default: boolean }[]; inputs: { name: string; default: boolean }[] }>;
    encoders(): Promise<string[]>;
    pickFolder(title: string): Promise<string | null>;
    testTone(): Promise<void>;
    pluginDirs(): Promise<string[]>;
    /** フォルダーの中のプラグイン。CLAP は別プロセスで開いて、中のプラグイン（plugins）を調べる。開けなければ error */
    pluginScan(dirs: string[]): Promise<
      {
        name: string;
        format: string;
        vendor: string;
        path: string;
        plugins: { id: string; name: string; vendor: string; version: string; features: string[] }[];
        error: string | null;
      }[]
    >;
    cacheInfo(): Promise<{ k: string; bytes: number; path: string }[]>;
    cacheClear(k: string): Promise<number>;
    /** 鳴らしているプラグイン：止めているもの（落ちたことがある。場所）と、開けなかったもの（場所#id → 理由） */
    plugStatus(): Promise<{ blocked: string[]; failed: Record<string, string> }>;
    /** 止めているものを解除する（開けなかったものも、もう一度試す） */
    plugUnblock(path: string): Promise<void>;
    /** 鳴らしているプラグインのパラメーターと遅れ（サンプル）（key は "トラックの id/エフェクトの id"。まだ開いていなければ null） */
    plugParams(key: string): Promise<{
      list: { id: number; name: string; module: string; min: number; max: number; def: number; stepped: boolean; automatable: boolean; readonly: boolean; v: number; text: string }[];
      latency: number;
    } | null>;
    plugText(key: string, id: number, v: number): Promise<string | null>;
    /** プラグインの画面を別の窓で開く（すでに開いていれば前に出す）。Windows・Mac だけ */
    plugGuiOpen(key: string, title: string): Promise<void>;
    plugGuiClose(key: string): Promise<void>;
    /** 画面で変えたパラメーター（[id, 値]）と、閉じた画面（open: false。そのときの状態 st は base64） */
    plugGuiPoll(): Promise<{ key: string; pv: [number, number][]; st: string | null; open: boolean }[]>;
  };
  /** トラッキング（M6）：素材の中の四角を追う。結果は onJob（data.pts：[素材の秒, 中心の横, 縦（割合）]、data.lost） */
  track: {
    start(req: { id: string; path: string; at: number; box: number[]; until: number; back: boolean; fps: number; ar: number; pose?: boolean; method?: string; cls?: number }): Promise<void>;
    cancel(id: string): Promise<void>;
    onJob(fn: (e: { id: string; state: 'progress' | 'done' | 'error'; p: number; data: Record<string, unknown> | null }) => void): Promise<UnlistenFn>;
  };
  /** 人物の切り抜き：素材の from〜to 秒から、人物のマスクをプロジェクトの cache/mask/<name> に作る。結果は onJob の data（{f, w, h, fps, t0, n}） */
  seg: {
    start(req: { id: string; path: string; from: number; to: number; fps: number; name: string }): Promise<void>;
    cancel(id: string): Promise<void>;
    onJob(fn: (e: { id: string; state: 'progress' | 'done' | 'error'; p: number; data: Record<string, unknown> | null }) => void): Promise<UnlistenFn>;
  };
  /** 顔を隠す：素材の from〜to 秒から顔を探し、番号と四角（j）と顔のマスク（f）を作る。mask は選んだ番号の顔だけのマスクを作り直し、その名前を返す */
  face: {
    start(req: { id: string; path: string; from: number; to: number; fps: number; ar: number; name: string }): Promise<void>;
    mask(req: { j: string; name: string; ids: number[] | null }): Promise<string>;
    cancel(id: string): Promise<void>;
    onJob(fn: (e: { id: string; state: 'progress' | 'done' | 'error'; p: number; data: Record<string, unknown> | null }) => void): Promise<UnlistenFn>;
  };
  /** 文字起こし：素材の from〜to 秒の音を whisper.cpp で文字にする。結果は onJob の data（{lines: [[素材の秒, 秒, 文字], ...], lang}） */
  asr: {
    start(req: { id: string; path: string; from: number; to: number; model: string; lang: string; gpu: boolean }): Promise<void>;
    cancel(id: string): Promise<void>;
    onJob(fn: (e: { id: string; state: 'progress' | 'done' | 'error'; p: number; data: Record<string, unknown> | null }) => void): Promise<UnlistenFn>;
  };
  /** AI 機能の部品（ONNX Runtime・モデル）：一覧・入れる・外す。進み具合は onJob */
  ai: {
    list(): Promise<{ id: string; name: string; desc: string; size: number; installed: boolean; available: boolean; needs: string[] }[]>;
    install(id: string): Promise<void>;
    cancel(id: string): Promise<void>;
    remove(id: string): Promise<void>;
    /** 素材の秒 at の 1 フレームから物を見つける（四角は絵の幅・高さに対する割合） */
    detect(req: { path: string; at: number; model: string; ar: number }): Promise<{ x: number; y: number; w: number; h: number; score: number; cls: number; name: string }[]>;
    onJob(fn: (e: { id: string; state: 'progress' | 'done' | 'error'; p: number; data: Record<string, unknown> | null }) => void): Promise<UnlistenFn>;
  };
  /** 画面の拡大率（WebView の表示倍率。CSS の zoom と違い、その大きさで描き直すので、線や文字がぼやけない） */
  zoom(scale: number): Promise<void>;
  /** 素材の再生ウィンドウ（アプリの外に出せる別のウィンドウ）。開いていれば、その素材に切り替える */
  player: {
    open(url: string, name: string, audio: boolean): Promise<void>;
    toggle(): Promise<boolean>;
  };
  /** 自動更新（M5）。enabled は、更新の署名の公開鍵を埋め込んだビルドか */
  update: {
    info(): Promise<{ enabled: boolean; current: string }>;
    check(): Promise<{ version: string; notes?: string | null; date?: string | null } | null>;
    install(): Promise<void>;
    onProgress(fn: (e: { p: number; done?: boolean }) => void): Promise<UnlistenFn>;
  };
  /** ログ（M5） */
  log: {
    write(level: 'info' | 'warn' | 'error', message: string): Promise<void>;
    open(): Promise<void>;
    save(): Promise<string | null>;
  };
  /** 書き出したファイルを、ダイアログで選んだ場所に保存する。やめたら false */
  saveFile(name: string, ext: string, data: Blob): Promise<boolean>;
  /** Yahibo Media Browser のダウンロードの記録（同じ PC の、同じアプリのデータ） */
  mbDownloads(): Promise<MbRec[]>;
  /** Media Browser のほかの保存先（クラウド・チーム）にある素材 */
  mbLibrary(): Promise<{ dests: unknown[]; items: unknown[] }>;
  mbTakeSent(): Promise<unknown[]>;
  mbFind(q: unknown): Promise<void>;
  /** OS からのドラッグ：入った・動いた・離れた・落とした */
  onFileDrag(fn: (e: { type: 'over' | 'leave' | 'drop'; paths?: string[]; x?: number; y?: number }) => void): Promise<void>;
}

/** Linux では内蔵サーバーの URL の頭（WebKitGTK は asset: の動画を再生できないため）。ほかの OS では null */
let mediaBase: string | null = null;

/** 画面本体を読み込む前に呼ぶ */
export async function initHost(): Promise<void> {
  mediaBase = await invoke<string | null>('media_base').catch(() => null);
}

function keep(o: Opened): Opened {
  host.project.current = o;
  return o;
}

const host: Host = {
  desktop: true,
  envInfo: () => invoke<EnvInfo>('env_info'),
  systemFonts: () => invoke<SysFont[]>('system_fonts'),
  openApp: (name) => invoke('app_open', { name }),
  window: {
    onCloseRequested: (fn) => getCurrentWindow().onCloseRequested((e) => { if (fn()) e.preventDefault(); }),
    close: () => getCurrentWindow().destroy(),
  },
  project: {
    current: null,
    defaultLocation: () => invoke('project_default_location'),
    pickLocation: () => invoke('project_pick_location'),
    create: (name, parent, project) => invoke<Opened>('project_create', { name, parent, project }).then(keep),
    openDialog: () => invoke<Opened | null>('project_open_dialog').then((o) => (o ? keep(o) : null)),
    openLast: () => invoke<Opened | null>('project_last').then((o) => (o ? keep(o) : null)),
    recent: () => invoke('project_recent'),
    openRecent: (dir) => invoke<Opened>('project_open_recent', { dir }).then(keep),
    save: (project) => invoke('project_save', { project }),
    pack: (project, dest, force) => invoke<string | null>('project_pack', { project, dest, force: !!force }),
    pkgInfo: (path) => invoke('pkg_info', { path }),
    pkgLock: (path) => invoke('pkg_lock', { path }),
    unpack: (path) => invoke<Opened | null>('project_unpack', { path }).then((o) => (o ? keep(o) : null)),
    takePending: () => invoke<string | null>('project_take_pending'),
    takePortal: () => invoke<string | null>('app_take_project'),
    takeGd: () => invoke<[string, string] | null>('app_take_gd'),
    onOpenPackage: (fn) => listen('open-package', () => fn()),
    onPackageProgress: (fn) => listen<{ phase: string; done: number; total: number; name: string }>('package-progress', (e) => fn(e.payload)),
  },
  media: {
    pick: (multiple) => invoke('media_pick', { multiple }),
    probe: (paths) => invoke('media_probe', { paths }),
    process: (items) => invoke('media_process', { items }),
    cancel: (ids) => invoke('media_cancel', { ids }),
    onJob: (fn) => listen<JobEvent>('media-job', (e) => fn(e.payload)),
    url: (path) => (mediaBase ? mediaBase + encodeURIComponent(path) : convertFileSrc(path)),
  },
  history: {
    add: (at, kind, summary, project) => invoke('history_add', { at, kind, summary, project }),
    list: () => invoke('history_list'),
    get: (id) => invoke('history_get', { id }),
    del: (ids) => invoke('history_delete', { ids }),
  },
  menu: {
    set: (menus) => invoke('menu_set', { menus }),
    onAction: (fn) => listen<string>('menu-action', (e) => fn(e.payload)),
  },
  export: {
    pick: (name, ext) => invoke('export_pick', { name, ext }),
    start: (req) => invoke('export_start', { req }),
    cancel: (id) => invoke('export_cancel', { id }),
    onJob: (fn) => listen('export-job', (e) => fn(e.payload as Parameters<typeof fn>[0])),
  },
  script: {
    pick: () => invoke('script_pick'),
    read: (path) => invoke('script_read', { path }),
    watch: (path) => invoke('script_watch', { path }),
    onChanged: (fn) => listen<{ path: string }>('script-changed', (e) => fn(e.payload.path)),
  },
  color: {
    pickLut: () => invoke('lut_pick'),
    readLut: (path) => invoke('lut_read', { path }),
  },
  rec: {
    devices: () => invoke('rec_devices'),
    start: (device, name) => invoke('rec_start', { device, name }),
    stop: () => invoke('rec_stop'),
    cancel: () => invoke('rec_cancel'),
    gain: (db: number) => invoke('rec_gain', { db }),
    onLevel: (fn) => listen<{ l: number; r: number; t: number; w?: number[] }>('rec-level', (e) => fn(e.payload)),
  },
  sys: {
    set: (opts) => invoke('settings_set', { opts }),
    devices: () => invoke('sys_devices'),
    encoders: () => invoke('sys_encoders'),
    pickFolder: (title) => invoke('sys_pick_folder', { title }),
    cloudFolders: () => invoke('cloud_folders'),
    /* 保存・開くの画面（ui/fileDialog.ts）：フォルダーの中身・よく使う場所・新しいフォルダー（fsbrowse.rs） */
    fsList: (dir) => invoke('fs_list', { dir: dir || null }),
    fsPlaces: () => invoke('fs_places'),
    fsMkdir: (dir, name) => invoke('fs_mkdir', { dir, name: name || null }),
    testTone: () => invoke('audio_test_tone'),
    pluginDirs: () => invoke('plugin_default_dirs'),
    pluginScan: (dirs) => invoke('plugin_scan', { dirs }),
    cacheInfo: () => invoke('cache_info'),
    cacheClear: (k) => invoke('cache_clear', { k }),
    plugStatus: () => invoke('plug_status'),
    plugUnblock: (path) => invoke('plug_unblock', { path }),
    plugParams: (key) => invoke('plug_params', { key }),
    plugText: (key, id, v) => invoke('plug_text', { key, id, v }),
    plugGuiOpen: (key, title) => invoke('plug_gui_open', { key, title }),
    plugGuiClose: (key) => invoke('plug_gui_close', { key }),
    plugGuiPoll: () => invoke('plug_gui_poll'),
  },
  track: {
    start: (req) => invoke('track_start', { req }),
    cancel: (id) => invoke('track_cancel', { id }),
    onJob: (fn) => listen('track-job', (e) => fn(e.payload as Parameters<typeof fn>[0])),
  },
  audio: {
    set: (project) => invoke('audio_set', { project }),
    play: (t) => invoke('audio_play', { t }),
    stop: () => invoke('audio_stop'),
    pos: () => invoke('audio_pos'),
    meters: () => invoke('audio_meters'),
    spec: (path, a, b, cols, bins) => invoke('audio_spec', { path, a, b, cols, bins }),
    peaks: (path, a, b, cols) => invoke('audio_peaks', { path, a, b, cols }),
    analyze: (path) => invoke('audio_analyze', { path }),
    onPrep: (fn) => listen('audio-prep', (e) => fn(e.payload as Parameters<typeof fn>[0])),
  },
  seg: {
    start: (req) => invoke('seg_start', { req }),
    cancel: (id) => invoke('seg_cancel', { id }),
    onJob: (fn) => listen('seg-job', (e) => fn(e.payload as Parameters<typeof fn>[0])),
  },
  asr: {
    start: (req) => invoke('asr_start', { req }),
    cancel: (id) => invoke('asr_cancel', { id }),
    onJob: (fn) => listen('asr-job', (e) => fn(e.payload as Parameters<typeof fn>[0])),
  },
  face: {
    start: (req) => invoke('face_start', { req }),
    mask: (req) => invoke('face_mask', { req }),
    cancel: (id) => invoke('face_cancel', { id }),
    onJob: (fn) => listen('face-job', (e) => fn(e.payload as Parameters<typeof fn>[0])),
  },
  ai: {
    list: () => invoke('ai_list'),
    install: (id) => invoke('ai_install', { id }),
    cancel: (id) => invoke('ai_cancel', { id }),
    remove: (id) => invoke('ai_remove', { id }),
    detect: (req) => invoke('ai_detect', req),
    onJob: (fn) => listen('ai-job', (e) => fn(e.payload as Parameters<typeof fn>[0])),
  },
  zoom: (scale) => getCurrentWebview().setZoom(scale),
  player: {
    open: (url, name, audio) => invoke('player_open', { url, name, audio }),
    toggle: () => invoke<boolean>('player_toggle'),
  },
  update: {
    info: () => invoke('update_info'),
    check: () => invoke('update_check'),
    install: () => invoke('update_install'),
    onProgress: (fn) => listen<{ p: number; done?: boolean }>('update-progress', (e) => fn(e.payload)),
  },
  log: {
    write: (level, message) => invoke('log_write', { level, message }),
    open: () => invoke('log_open'),
    save: () => invoke('log_save'),
  },
  mbDownloads: () => invoke<MbRec[]>('mb_downloads'),
  mbLibrary: () => invoke<{ dests: unknown[]; items: unknown[] }>('mb_library'),
  mbTakeSent: () => invoke<unknown[]>('mb_take_sent'),
  mbFind: (q) => invoke('mb_find', { q }),
  async saveFile(name, ext, data) {
    const path = await invoke<string | null>('save_pick', { name, ext });
    if (!path) return false;
    await invoke('save_write', new Uint8Array(await data.arrayBuffer()));
    return true;
  },
  async onFileDrag(fn) {
    // 落としたファイルは Rust が受けて "files-dropped" で知らせる（使ってよいファイルとして覚えてから）
    await listen<{ paths: string[]; x: number; y: number }>('files-dropped', (e) => fn({ type: 'drop', ...e.payload }));
    await getCurrentWebview().onDragDropEvent((e) => {
      const p = e.payload;
      if (p.type === 'enter' || p.type === 'over') fn({ type: 'over', x: p.position.x, y: p.position.y });
      // 落としたときも枠を消す（ファイルは "files-dropped" で受ける）
      else fn({ type: 'leave' });
    });
  },
};

export { host, isTauri };
