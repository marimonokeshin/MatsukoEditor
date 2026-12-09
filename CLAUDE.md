# Matsuko Editor：作業の決まり

動画編集ソフト Matsuko Editor（デスクトップ版は Tauri、ブラウザ版は 1 つの HTML）。このファイルは、どのモデル・どのセッションでも同じように作業するための決まり。

## 話し方・書き方

- ユーザーとは**日本語**で話す。報告は「何をしたか・確かめたこと・確かめていないこと」をはっきり書く。
- ドキュメント・コメント・コミットのメッセージも日本語。やさしい言葉で書く（例：「削除」「解除」「〜にする」）。
- **「外す」という言葉は使わない**（「削除」か「解除」）。
- 「インストール・削除」と書く（「インストール／アンインストール」にしない）。

## 画面（UI）の決まり

- **説明の文（ヒントの文）を画面に書かない**。見出し・ラベル・状態（「解析中…」など）・トースト・ツールチップ（title・aria-label）はよい。
- 環境設定の AI 機能の説明は「対応：…　負荷：…」だけにする。
- アイコンだけのボタンには、必ず title と aria-label に名前を入れる（util.ts の `ibtn`）。
- 画面全体を縮めて表示していることがある（ui/fit.ts の SCALE）。マウスの座標は、要素の `clientWidth / getBoundingClientRect().width` を掛けて要素の px に直す。
- `<select>` は ui/spectrum.ts が独自の見た目に置き換えて隠す。中身の select に値を入れて `change` を送れば、今までどおり動く。
- CSS のクラス名は、既にあるもの（`.sel`・`.seg`・`.b`・`.ib`・`.tabs` など）とぶつけない。

## リポジトリ

- 正本は **marimonokeshin/MatsukoEditor の main**。セッションのリポジトリ（482q7g2rx9-cloud/Yahibo-Matsuko）は前の場所で、セッションのブランチの置き場として使う。
- 手元に正本の remote がなければ足す：`git remote add new https://github.com/marimonokeshin/MatsukoEditor.git`（取れなければ add_repo で marimonokeshin/MatsukoEditor を足す）。
- 置き場所：
  - `apps/editor/src/core/`：計算（型つきの TypeScript、テストつき）
  - `apps/editor/src/ui/`：画面（`// @ts-nocheck`、`var` と文字列の HTML で書く ES5 風）
  - `apps/editor/src-tauri/`：デスクトップ版（Tauri のコマンド）
  - `crates/matsuko-audio/`：音声エンジン（Rust）
  - `crates/matsuko-core/`：プロジェクトの型（Rust）
  - `docs/`：計画・仕様・リリースノート。`docs/mockups/`：イメージ図
  - `src/matsuko-editor.html`：ブラウザ版（**生成物**。`npm run build:web` で作る。手で直さない）

## 画面のコードの仕組み（ui/）

- `S`（state.ts）が画面の状態、`P`（project.ts）がプロジェクト。`draw()`（render.ts）でページ全体を描き直す。
- 変更の手順：`mark()`（元に戻すの区切り。変える**前に 1 回**）→ 値を変える → `changed()`（保存して描き直す）。動かしていないドラッグは `HIST.pop()` で取り消す。
- ボタン：`data-a="名前" data-v="値"` → `ACT[名前](値)`（actions.ts）。オーディオページの操作は、mixer.ts の `init` の中で `Object.assign(ACT, …)` する（ACT はページの init より後に作られるため）。
- 入力：`data-in="名前"` を `change` / `input` のリスナーで受ける。
- プロジェクトの形を変えるとき（クリップ・トラックに項目を足すなど）は、全部をそろえる：
  - `apps/editor/src/core/model.ts`（TS の型）
  - `crates/matsuko-core/src/model.rs`（Rust の型。`#[serde(default)]` と `deserialize_with = "nd"`）
  - 音声エンジンに渡す項目なら `ui/nativeAudio.ts` の `KEEP`
  - 書き出しの分割で消すべき項目なら `ui/exporter.ts`（`splitSpeedClips`・`splitFxClips`）
- **TypeScript と Rust で同じ計算**にしているもの（片方を変えたら、もう片方とテストも直す）：

  | TypeScript | Rust |
  |---|---|
  | core/clipAudio.ts | crates/matsuko-audio/src/mix.rs（Item） |
  | core/spectro.ts | crates/matsuko-audio/src/spec.rs |
  | core/analysis.ts | crates/matsuko-audio/src/analyze.rs |
  | core/fxdsp.ts（core/fxdefs.json） | crates/matsuko-audio/src/fx.rs |
  | core/model.ts | crates/matsuko-core/src/model.rs |

## 変えたあとに毎回すること

1. `apps/editor` で：
   - `npm run build:web`
   - `npm test`
   - `npx tsc --noEmit -p .`
2. Rust を変えたら（リポジトリ直下で）：
   - `cargo fmt --all`
   - `cargo clippy -q --all-targets`
   - `cargo test -q`
   - `apps/editor/src-tauri` でも `cargo fmt` と `cargo clippy -q`
   - 時間がかかるので、120 秒を超えそうならバックグラウンドで動かす。
   - crates/matsuko-core/src/asr.rs の `manual_range_contains` の警告は前からあるもの。
3. 画面を変えたら、ブラウザで実際に操作して確かめる（下の「ブラウザでの確認」）。
4. コミットする。メッセージは日本語。末尾にはセッションが指示する `Co-Authored-By:` と `Claude-Session:` の行を付ける。
5. push する：
   - 正本：`git push new HEAD:main`
   - セッションのブランチ：`git push origin HEAD:<セッションのブランチ>`
6. Lite と Yahibo Studio のサイトを同期する：
   ```
   gh api -X POST repos/marimonokeshin/MatsukoEditorLite/actions/workflows/sync.yml/dispatches -f ref=main
   ```
   ```
   gh api -X POST repos/marimonokeshin/YahiboStudio/actions/workflows/sync.yml/dispatches -f ref=main
   ```
   - サイトの同期は、アプリが変わっていれば「使い方」（/guide/）の画像も自動で撮り直す。終わったら、実行に警告（撮れなかった画像）がないかを見る。警告があれば、YahiboStudio の `scripts/guide-shots.mjs` を今の画面に合わせて直す。
   - 機能を足した・名前を変えたときは、YahiboStudio の `scripts/guide-content.mjs`（使い方の文）も直す。
7. ブラウザ版のアーティファクトを更新する：Artifact ツールで、file_path `src/matsuko-editor.html`、url `https://claude.ai/artifact/AKnZspF79dLuZ7XB734G1t`。
8. 日本語で報告する。

- **プルリクエストは、頼まれたときだけ**作る。
- **秘密の値（鍵・パスワード）をチャットで聞かない**。

## Scenario Writer（台本アプリ）：今あるプロジェクトを壊さない

台本アプリ（`src/yahibo-scenario-writer.html`）は、もう使われているプロジェクトがある。変更・更新は、**今あるプロジェクトがそのまま開けて、中身が消えない・変わらない**ことをいちばんに考えて、慎重に進める。

- プロジェクトの中身が入っている場所（どれも、前の版で保存したものを新しい版で読む）：
  - このブラウザの保存：localStorage の `ysw-project-1`（`snap()` で作り、`apply()` で読む。`v:1`）
  - プロジェクトのファイル（`snap()` の JSON）
  - 共同作業：サイト（marimonokeshin/YahiboStudio）の D1 の `docs` の表（`sections/<項目>` に JSON）と、Yjs（collab/）
  - ほか：テンプレート `mtpl`、テーマ `mtheme`・`maccent`
- 守ること：
  - 項目の名前（`plan`・`scenes`・`rows`・`memos`・`cards`・`link`、行の `id` など）や、保存の鍵の名前は**変えない・削除しない**。
  - 足すのは「なくても動く項目」だけにする。古いデータに項目がないときは、読むときに初期値を入れる。知らない項目は消さずに残す。
  - 形を変えるしかないときは、先にユーザーに相談する。そのときは `v` を上げ、古い形を読んで新しい形に直す処理を付ける（古い形も読めるまま）。
  - 保存・読み込み・同期の処理（`snap`・`apply`・`store`・`restore`・`subscribe` など）は、頼まれた変更に要るときだけ触る。見た目だけの変更では触らない。
  - サイトの D1 は、`CREATE TABLE IF NOT EXISTS` と `ALTER TABLE … ADD COLUMN` だけにする。表や列の削除・名前の変更・中身をまとめて書き換える処理はしない。
  - 読み込みに失敗したときに、空のデータで上書きして保存しない。
- 変えたあとに確かめること（ブラウザで）：
  - 変える**前**の版（`git show HEAD~1:src/yahibo-scenario-writer.html` など）で、中身を入れたプロジェクトを作って保存する（企画書・構成・絵コンテの画像・台本の行・メモ・担当）。
  - 新しい版で同じ保存を開き、中身がすべて同じことを `snap()` の JSON で比べる。プロジェクトのファイルの読み込みも同じように比べる。
  - 共同作業の処理を変えたときは、2 つのブラウザで同じプロジェクトを開いて確かめる。
- 報告では、プロジェクトのデータに触ったか・触っていないかを、はっきり書く。

## リリース（頼まれたときだけ）

1. 版の番号を上げる：
   - `apps/editor/package.json`
   - `apps/editor/src-tauri/tauri.conf.json`
   - `apps/editor/package-lock.json`（先頭 12 行の中の 2 か所）
2. `docs/release-notes/vX.Y.Z.md` を書く（形は `docs/release-notes/v0.24.0.md` に合わせる）。
3. コミット「Release Alpha X.Y.Z: version and release notes」→ main とセッションのブランチに push する。
4. ビルドを始める：
   ```
   gh api -X POST repos/marimonokeshin/MatsukoEditor/actions/workflows/editor.yml/dispatches -f ref=main -f 'inputs[release]=vX.Y.Z'
   ```
5. 終わるまでバックグラウンドで見守る。**ビルド中は main に push しない**。
6. 確かめる：
   - Release のファイルが 12 個ある。
   - `latest.json` の署名の長さが 436 / 436 / 448 / 448。
7. 細かい仕組みは `docs/release.md`。

## ブラウザでの確認（Playwright）

- `apps/editor/dist-pages` で `python3 -m http.server 8765` を動かし、`http://localhost:8765/` を開く（Chromium と Playwright は入っている）。
- 操作は、`data-a` のボタンを作って押す方法が確実：
  ```js
  const act = async (a, v) => {
    await p.evaluate(([a, v]) => {
      const d = document.createElement('button');
      d.dataset.a = a;
      if (v != null) d.dataset.v = v;
      document.body.appendChild(d);
      d.click();
      d.remove();
    }, [a, v]);
    await p.waitForTimeout(300);
  };
  ```
  - 見本のプロジェクト：`act('sample')` のあと、確認の窓の主ボタンを押す。
  - ページの移動：`act('go', 'audio')`
- 音のファイルは Python（wave）で作り、`p.setInputFiles('#fileIn', パス)` で読み込み、`act('addtl', 素材の id)` で置く。見本の素材には音のファイルがない。
- 隠れた `<select>` は、`value` を入れて `change` を送る。
- マウスで操作する確認は、画面の縮小（SCALE）を考えて、要素の `boundingBox()` からの割合で位置を決める。
- スクリーンショットを見て確かめる。テストのファイルや画像はスクラッチの場所に置き、リポジトリに入れない。

## 計画

- 音声まわりの全体の計画：`docs/audio-plan.md`（段階 1〜7）
- オーディオページの音声タイムライン：`docs/audio-timeline-plan.md`（段階 A〜E）。イメージ図は `docs/mockups/audio-timeline/`
