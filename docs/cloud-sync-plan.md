# クラウドでの同期と共同作業の計画（Matsuko Editor・Scenario Writer）

## 決めたこと（ユーザーの答え）

- Google ドライブのログイン：**長く保つ**。サーバーがクライアント シークレットで受け渡しだけを行い、更新の鍵（リフレッシュトークン）を受け取る。鍵はブラウザ・PC にだけ置き、サーバーには保存しない。
- デスクトップ版の Scenario Writer：**サイトの画面をアプリで開く**（ネットにつながっていないときは、今の PC の中だけの形）。
- Matsuko Editor の Google ドライブ：**デスクトップ版も API で保存**（ブラウザ版と同じ「Matsuko Editor」フォルダー）。OneDrive は今のまま同期フォルダーと API。
- Matsuko Editor のチームでの共同作業：**1 人が編集・ほかは読み取り**。共有はアプリが OneDrive・Google ドライブの共有をかける。

## 段階

| 段階 | 内容 |
|---|---|
| 1 | Google ドライブのログインを長く保つ（`/api/gtoken`・`core/gauth.ts`・サイトの `sw-cloud.js`）。Google ドライブを使うすべてのメニューに「再ログイン」 |
| 2 | デスクトップ版の Scenario Writer をサイトとつなぐ（サイトの画面をアプリの窓で開く。ログインは Portal と共有） |
| 3 | Matsuko Editor：デスクトップ版の Google ドライブを API で保存・読み込み。Portal にクラウドの Editor のプロジェクトを出す |
| 4 | Matsuko Editor：チームの共同作業（共有・編集中の表示・新しい版の知らせ・編集の引き継ぎ） |

## 段階 1 の結果（済）

- サーバー（YahiboStudio の `functions/api/[[path]].js`）：
  - `POST /api/gtoken`：`{code, verifier}` か `{refresh_token}` を受け、クライアント シークレット（Cloudflare Pages の環境変数 `GOOGLE_CLIENT_SECRET`）を足して Google に送り、トークンを返すだけ。D1 には何も書かない。シークレットがなければ 501。
  - `/api/ping` に `gcode`（シークレットがあるか。値は出さない）を足した。
- 共通の Google ログイン（`apps/editor/src/core/gauth.ts`）：Matsuko Editor（`ui/gdrive.ts`）・Media Browser（`media/cloud.ts`）・Portal（`portal/web.ts`）が使う。Scenario Writer（サイトの `public/sw-cloud.js`）にも同じ形の処理。
  - `gcode` があるとき：コードと PKCE でログインし、`access_type=offline` で更新の鍵を受け取る。切れたら `/api/gtoken` で自動で更新する。
  - ないとき：今までどおりアクセストークンだけ（約 1 時間）。
  - 鍵の置き場所は今までと同じ localStorage の `matsuko.gd`（`rt` を足しただけ。前の形もそのまま読める）。
- 再ログイン：
  - Portal の「アカウント」の「クラウド」：OneDrive・Google ドライブの状態と「ログイン」「再ログイン」「ログインの解除」「紐づけを解除」。
  - Matsuko Editor：保存・開く・素材の読み込みでログインが切れたら「再ログイン」の窓を出し、ログインしたら続きをやり直す。環境設定の「クラウド」にも「再ログイン」。
  - Media Browser：切れたら「再ログイン」の窓と、クラウドのページに「再ログイン」。
  - Scenario Writer：自動保存でログインが切れたら、どのページでも画面の下に「再ログイン」を出す。
- ログインの戻り先は、Microsoft・Google とも `/auth/`。
- まだ：本物の Google アカウントでのログインと、1 時間たったあとの自動の更新。

## 段階 2 の結果（済・本物の PC ではまだ試していない）

- デスクトップ版の Scenario Writer（`src-tauri/src/swsite.rs`）
  - scenario.html（`src/scenario/desktop.js`）は、起動のときにサイトの `/api/ping` を確かめ、つながればサイトの `/scenario/` に移る。決まるまで画面は起動しない。
  - 「この PC のプロジェクト」：サイトの画面の上の帯のボタン → `__ysw/local` への移動を Rust が止め、`scenario.html?local=1` を開く。`ysw.mode` を `local` にして覚える。雲のボタンで `site` に戻す。
  - Portal の「最近」から、この PC のプロジェクトを開くときは `ysw.openLocal` を付けて `app_open_scenario('local')`。
  - サイトの画面からはアプリの命令を呼ばない（遠くのページに命令を許すと、すべての命令の許可の仕組みが変わるため）。タイトルバーの操作だけ `capabilities/scenario-site.json` で許す。
  - サイトの `/app/` への移動は、デスクトップ版の Portal を開く。ほかのサイトは、いつものブラウザーで開く。クラウドのログインの小さな窓（Microsoft・Google）だけ、アプリの中で開く。
  - ダウンロードは「ダウンロード」のフォルダーに保存し、画面に知らせる。
- ログインの共有
  - 共有のファイル：OS のデータの場所の `Yahibo Studio/account.json`（pid・tok・名前・メール・方法）。
  - Portal：ログイン・ログアウトのたびに `acct_set`。起動のとき・窓が前に出たときに、ログインしていなければ `acct_get` で受け取る。
  - サイトの画面：読み込みのたびに、まだログインしていなくて、前に入れたもの（`ysw.desklast`）と違えば、共有のログインにして読み込み直す（前の `ysw.team` は `ysw.team.prev` に残す）。
  - Scenario Writer の窓でログインするとき（team.js の `deskLogin`）：Portal と同じく、いつものブラウザーで `/app/?desk=` を開き、確認コードを出して `/api/desk` を待つ。受け取ったら `__ysw/acct?d=` で Portal と共有する。
- Portal のチームのプロジェクトは、ブラウザーではなく Scenario Writer の窓で開く（`app_open_scenario`。Windows で別のプログラムのときは `--sw-url`）。
- 気をつけること：Google のクラウドのログインは、アプリの中の窓を断ることがある（とくに Mac）。そのときは段階 3 の受け渡しで直す。
