# Scenario Writer のデスクトップ版と Yahibo Studio Portal（同梱の計画）

Matsuko Editor のインストーラーで、次の 3 つを一度にインストールできるようにする。

| アプリ | 役割 |
|---|---|
| Matsuko Editor | 動画編集（今までどおり） |
| Scenario Writer | 企画書・構成・絵コンテ・台本を書く。チームで共有する |
| Yahibo Studio Portal | 管理アプリ。アプリの起動と更新、チームとプロジェクトの管理 |

イメージ図は `docs/mockups/suite/`（`mock.html` と各画面の PNG）。

## 決めたこと

- Yahibo Studio Portal は新しく作る。役割は「アプリの起動と更新」と「チームとプロジェクトの管理」。
- Scenario Writer のデスクトップ版のデータは、ブラウザ版と同じ Cloudflare（Pages Functions ＋ D1）で共有する。つながらないときは手元に保存し、つながったら送る。

## 作り（案）

### 1 つのプログラムで 3 つのアプリ

- 3 つは、Matsuko Editor と同じ 1 つのプログラム（Tauri）にまとめ、起動するときの引数で分ける。
  - `Matsuko Editor.exe`：動画編集
  - `Matsuko Editor.exe --app=scenario`：Scenario Writer
  - `Matsuko Editor.exe --app=portal`：Yahibo Studio Portal
- アプリごとに窓・タスクバーのアイコン・名前を変える。同じアプリを 2 回起動したときは、開いている窓を前に出す。
- まとめる理由：
  - インストーラーが 1 つで済み、大きさもほとんど増えない（WebView と Rust の部分を共有するため）。
  - 自動更新が 1 回で 3 つとも新しくなる。今の更新の仕組み（`latest.json`・署名）をそのまま使える。
  - 版の番号が 1 つなので、アプリどうしで形が合わなくなることがない。
- Scenario Writer の画面は、MatsukoEditor の `src/yahibo-scenario-writer.html` をアプリの中に入れて使う（ネットにつながらなくても開ける）。
- Portal の画面は、Matsuko Editor と同じ書き方（`apps/editor/src/portal/`）で新しく作る。

### インストーラー

| OS | すること |
|---|---|
| Windows（NSIS） | スタートメニューに 3 つ、デスクトップに 3 つのショートカットを作る（引数つき）。インストールの最後の画面で、どれをデスクトップに置くか選べる。削除のときは 3 つとも消す |
| Mac（dmg） | `Matsuko Editor.app` のほかに、`Scenario Writer.app` と `Yahibo Studio Portal.app` を入れる。2 つは小さな起動用のアプリで、`Matsuko Editor.app` を引数つきで開く |
| Linux（deb） | 3 つの `.desktop`（アプリの一覧に出る項目）を入れる |
| Linux（AppImage） | 1 つのファイルのまま。起動すると Portal が開き、そこからほかの 2 つを開く |

- インストーラーの名前は今のまま（`Matsuko-Editor_X.Y.Z_…`）にして、今入れている人の自動更新が続くようにする。

### Yahibo Studio Portal

- **ホーム**：Matsuko Editor・Scenario Writer を開くボタン、最近のプロジェクト、版と更新。
- **更新**：3 つの版（同じ番号）、更新の確認・インストール。更新するときは、開いているアプリを閉じるよう知らせる。
- **チーム**：
  - サーバー（Cloudflare Pages のアドレス）につなぐ。
  - プロジェクトの一覧・作成・削除。
  - メンバーと役割、招待コードの発行。
- **設定**：起動したときに Portal を開く、言語（日本語）。

### サーバー（Yahibo-Scenario-Writer の Functions）の変更

- **複数のプロジェクト**：今は 1 つの公開先で 1 つ。これをプロジェクトごとに分ける。
  - 保存の場所を `projects/{id}/…` にする。
  - 今あるデータは、最初のプロジェクトとして引き継ぐ。
- **デスクトップ版から使えるようにする**：アプリの中からの通信を受け付ける（CORS で `tauri://localhost` と `http://tauri.localhost` を許す）。
- **人の見分け**：今のブラウザごとの鍵をそのまま使い、アプリの中に保存する。
  - Portal と Scenario Writer は同じ鍵を使うので、同じ人になる。
  - 別の端末から同じ人として使う方法（引き継ぎのコード）は、あとの段階で考える。
- **手元への保存**：つながらないときの変更はアプリのデータのフォルダーに置き、つながったら順に送る。
  - 同じ部分を 2 人が変えていたときは、あとから送ったほうが勝つ（今のブラウザ版と同じ）。
  - 負けたほうの内容は「変更履歴」から戻せるようにする。

### Matsuko Editor とのつながり（あとの段階）

- Matsuko Editor の台本ページで、Scenario Writer のプロジェクトを選んで台本を取り込む。今は `.swdx` ファイルで取り込んでいる（`core/swdx.ts`）。
- 台本を直したら、Matsuko Editor の台本ページに「更新があります」と出す（今の `.swdx` の再読み込みと同じ形）。

## 段階

| 段階 | 内容 | 確かめ方 |
|---|---|---|
| S1（済） | 1 つのプログラムで 3 つのアプリ：`--app` の引数、窓の名前・アイコン、二重起動のとき前に出す。Scenario Writer の HTML を同梱し、手元だけで動く | Linux の CI ・ブラウザでの確認、Windows・Mac の実機 |
| S2（済） | インストーラー：Windows のショートカット、Mac の起動用アプリ、Linux の .desktop。削除のときに消す | Release のファイルを実機でインストール・削除 |
| S3（済） | Portal のホームと更新 | 更新の知らせ（古い版から新しい版へ） |
| S4（済） | サーバー：複数のプロジェクト、CORS、今のデータの引き継ぎ | wrangler と D1 で、ローカルで試す |
| S5 | Portal のチームとプロジェクトの管理 | 2 つの端末で、作成・招待・役割の変更 |
| S6 | Scenario Writer のデスクトップ版の共有と、手元への保存（つながらないとき） | ネットを切って変更し、つないで届くこと |
| S7 | Matsuko Editor の台本ページから、Scenario Writer のプロジェクトを取り込む | 台本の取り込みと更新の知らせ（済み：台本のページの「チームのプロジェクトから取り込む…」。サーバーは読むだけ（`/api/projects`・`/api/p/<id>/sync`）。1 分ごとに変わったか調べる。書き戻しはしない） |

## 段階 S1 でしたこと

- `src-tauri/src/apps.rs`：引数（`--app=scenario` / `--app=portal`）で開く窓を決める。2 回目の起動は tauri-plugin-single-instance で動いているほうに渡し、その窓を前に出す（.matsuko が渡されたら Matsuko Editor で開く）。命令 `app_open`・`app_version`
- `tauri.conf.json`：窓 "main" は自動では作らず（`create: false`）、apps.rs が作る
- Portal：`portal.html`・`src/portal/`（ホームと版の表示だけ。S3 で広げる）
- Scenario Writer：`scripts/build-scenario.mjs` が、リポジトリ直下の `src/yahibo-scenario-writer.html` から `dist/scenario.html` を作る。JSZip・pdf.js は同梱し（`dist/sw/`）、Google Fonts の読み込みは削除する。`src/scenario/desktop.js` が、この PC の中だけで動く `window.claude` を作る（保存は WebView の localStorage、ファイルの保存は `save_pick`・`save_write`）
- 窓の権限：`capabilities/apps.json`（scenario・portal は core:default だけ）
- まだのこと：アプリごとのアイコン（タスクバー）、Mac のメニュー（Matsuko Editor のメニューがほかの窓でも出る）

## 段階 S2 でしたこと

- Windows（`src-tauri/windows/hooks.nsh`）：スタートメニューとデスクトップに「Scenario Writer」「Yahibo Studio Portal」のショートカット（`--app=…` 付き）を作る。自動更新で入れた人にも 1 回だけ作る（レジストリの `SuiteShortcuts` で覚える）。削除のときは消す。最後の画面で選ぶ形は、まだ作っていない（いつも作る）
- Mac（`scripts/mac-suite.sh`、CI で tauri build のあと）：起動用の `Scenario Writer.app`・`Yahibo Studio Portal.app`（中身は `src-tauri/macos/launcher.sh`）を作り、3 つを入れた dmg を create-dmg で作り直す。背景は `installer/dmg-background-suite.png`。起動用のアプリは、同じフォルダーの Matsuko Editor.app を `--app=…` で起動する。自動更新は Matsuko Editor.app だけを新しくする（起動用のアプリは変わらない）
- Linux（deb）：`src-tauri/linux/matsuko-*.desktop` を `/usr/share/applications/` に入れる
- Linux（AppImage）：引数がなければ Yahibo Studio Portal を開く（`apps::at_start`）
- アイコンは、まだ 3 つとも Matsuko Editor のもの

## 段階 S3 でしたこと

- Portal（`src/portal/`）：ページは「ホーム」と「更新」
  - ホーム：アプリを開く、最近のプロジェクト（Matsuko Editor の最近のプロジェクトと、Scenario Writer のデスクトップ版のプロジェクト。新しい順に 8 つ）、更新
  - Matsuko Editor のプロジェクトを押すと、エディターの窓を開いてそのプロジェクトを開く（`app_open_project` → 画面が `app_take_project` で受け取る。保存していない変更があるときの確認は、今までの「開く」と同じ）
  - Scenario Writer のプロジェクトは、localStorage の `yswd:sections/plan`・`sections/scenes` から番組名・進捗・更新の時刻を読む（`src/portal/recent.ts`、テストつき）
  - 更新：開いたときに確認し、新しい版があれば「更新」に印を出す。変更点、確認の窓（3 つとも閉じて再起動）、進み具合
- `project_recent` に、プロジェクトのファイルを最後に変えた時刻（`mt`）を足した
- 「チーム」「設定」のページは、S5 などで足す

## Windows で別々のアプリにする（S3 のあと）

- インストーラーは 1 つのまま。同じプログラムを「Scenario Writer.exe」「Yahibo Studio Portal.exe」の名前でも置く（windows/hooks.nsh）。
- プログラムの名前から開くアプリを決める。それぞれ別のプロセスで動き、タスクバーも別になる（apps.rs）。ほかのアプリを開くときは、そのプログラムを起動する。
- スタートメニューは「Matsuko Editor」フォルダに 3 つ。Windows の「アプリ」の一覧にも 3 つ並ぶ。Scenario Writer・Yahibo Studio Portal を一覧から削除すると、そのアプリだけが消え、次の更新でも作り直さない。
- アイコンは仮：Scenario Writer は白の地に黒の S、Yahibo Studio Portal は紫の地に白の P（icons/scenario・icons/portal）。Mac の起動用アプリ・Linux の .desktop・窓のアイコンにも使う。
- Mac・Linux は今までどおり、Matsuko Editor のプロセスに同居する。

## まだ決めていないこと

- アイコン：Scenario Writer と Yahibo Studio Portal のアイコン（イメージ図では仮の形）。
- Portal を「起動したときに開く」の初期値（案：オフ。Matsuko Editor を開く人が多いため）。
- サーバーのアドレス：Portal に最初から入れておくか（案：今の Cloudflare Pages のアドレスを最初から入れ、変えられるようにする）。

## タイトルバーと上の帯を一体にする（デスクトップ版）

- 3 つのアプリとも、画面の上の帯がタイトルバーを兼ねる（画面は `apps/editor/src/titlebar.js`、窓は `apps.rs` の `frame`）。
  - Mac：OS の信号（閉じる・しまう・拡大）を帯の左に重ねる（`TitleBarStyle::Overlay`）。帯の左をあける。
  - Windows・Linux：OS の枠をなくし、帯の右に「最小化・最大化・閉じる」を出す。
  - 帯の、ボタン・入力欄でないところをドラッグすると窓が動き、ダブルクリックで最大化する。
- Windows：Yahibo Studio Portal などから更新したとき、インストーラーは Matsuko Editor.exe を起動し直すので、`--app=…` を付けてもらい、起動した Matsuko Editor.exe がそのアプリのプログラムを起動し直す（`apps::restart_arg`・`already_running`）。
