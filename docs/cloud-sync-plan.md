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

## 段階 3 の結果（済・本物の PC と本物の Google ではまだ試していない）

- デスクトップ版の Google ドライブ（`src/ui/onedrive.ts`・`src/ui/gdrive.ts`・`src-tauri/src/gdapi.rs`）
  - 同期フォルダーではなく、ブラウザ版と同じ「Matsuko Editor」フォルダーに、アプリから直接保存・読み込みする。一覧・ロック・版の確かめは、ブラウザ版と同じ JS（gdrive.ts）。
  - 保存：プロジェクトを `アプリのキャッシュ/gdrive/<名前>.matsuko` にまとめてから、Rust が 8 MiB ずつ送る（resumable upload）。進み具合は `gd-progress`。
  - 開く：Rust がキャッシュに落としてから、ふつうの `.matsuko` と同じように開く。
  - OneDrive は今までどおり同期フォルダー（Microsoft のログインの更新が、登録したページでしか使えないため）。
- デスクトップ版のログインの受け渡し
  1. アプリが確認コード c と暗号の鍵 k を作り、いつものブラウザーで `/app/?gdesk=c#k=k` を開く（鍵は `#` の後ろなので、サーバーには届かない）。
  2. Web 版の Portal が Google にログインし、鍵を k で暗号にして `/api/handoff` に置く（10 分で消える。1 回読んだら消える）。
  3. アプリは `/api/handoff?c=` を待ち、受け取ったら k で戻して `matsuko.gd` に保存する。更新はサイトの `/api/gtoken`。
- Portal
  - Web 版：ホームに「Matsuko Editor（クラウド）」の一覧。押すと `/editor/?cloud=<od|gd>&id=` で開く。
  - デスクトップ版：ホームとプロジェクトに「クラウド / Google ドライブ」の一覧。押すと Editor が開いて、そのプロジェクトを読み込む（`app_open_gd`）。
- サーバー：D1 に表 `handoffs` を足し、API に `/api/handoff` を足しただけ（ほかは変えていない）。
- 確かめたこと：ふりの Google で、受け渡しの画面・暗号（アプリ側の鍵で戻せること）・Portal の一覧・Web 版 Editor がそのファイルを取りに行くこと。
- まだ：本物の PC でのログインの受け渡し・保存・開くこと。

## 段階 4 の結果（済・本物の OneDrive・Google ドライブと本物の PC ではまだ試していない）

- 共有（Matsuko Editor の「ファイル」→「チームに共有…」）
  - クラウドに保存したプロジェクトを、チームのプロジェクト（Scenario Writer）のメンバーに共有する。台本を紐づけたプロジェクトを先に出す。
  - メンバーが Yahibo アカウントに紐づけたクラウドのメールアドレスに、編集者として共有する（Google ドライブ：permissions、OneDrive：invite。招待のメールは送らない）。紐づけていない人は「クラウドの紐づけがありません」と出す。
  - 書けるメンバー（閲覧者だけの人を除く）が、自分のファイルを共有できる。共有をやめられるのは、持ち主と管理者。クラウドのファイルは消さない。
- 編集する人は 1 人（サーバーの `edshares`）
  - 開くときに「編集を始める」。ほかの人が編集中（2 分以内に知らせがある）・閲覧者なら、読み取り専用で開く。
  - 編集中は 30 秒ごとに知らせる。読み取り専用のあいだは 30 秒ごとに調べ、新しい版が保存されたら「新しい版が保存されました」→「読み込み直す」。
  - 「編集を引き継ぐ」：ほかの人が編集中でも引き継げる。引き継がれた人には「〇〇さんが編集を引き継ぎました」と出して、読み取り専用にする。
  - 保存の前に、ほかの人が編集中でないか・新しい版がないかを確かめる。ほかの人のファイルは ID で上書きする。保存したら回数（ver）を上げる。
  - 閉じるときに、編集を手放す。
- 開く場所
  - Portal（Web 版）：「Matsuko Editor（チームで共有）」の一覧 → `/editor/?share=<プロジェクト>&cloud=<od|gd>&id=`。
  - Portal（デスクトップ版）：「チームで共有」の一覧。Google ドライブはアプリで開く（`app_open_gd` の名前に `share:<プロジェクト>`）。OneDrive はブラウザ版で開く（デスクトップ版の OneDrive は同期フォルダーのため）。
  - Google ドライブ：共有されたファイルは、一度ファイルを選ぶまで読めない（drive.file の決まり）。ブラウザ版は Picker、デスクトップ版はブラウザー版で選んでもらう。
  - OneDrive：ほかの人のファイルを読み書きするために、ログインを Files.ReadWrite.All に広げる（`matsuko.od` の `all`）。開くときに、まだならもう一度ログインしてもらう。
- サーバー：D1 に表 `edshares` を足し、API に `/api/p/<id>/edshare`（GET・POST）と `/api/edshares`（GET）を足しただけ。
- 確かめたこと：サーバーの処理を本物の SQLite で（権限・編集中・引き継ぎ・保存の回数）。2 つのブラウザで、共有 → 一覧 → 選ぶ → 読み取り専用 → 新しい版の知らせ → 引き継ぎ → 保存（ふりの Google ドライブ）。
- まだ：本物の Google ドライブ・OneDrive での共有と、ほかの人のファイルの読み書き。デスクトップ版での共有。
