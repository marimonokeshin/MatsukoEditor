# Yahibo Studio のサイトの計画（Web 版を 1 つのサイトにまとめる）

## 目標

- サービス名は **Yahibo Studio**（2026-12-08 に決定）。アプリ群（Matsuko Editor・Scenario Writer・Yahibo Studio Portal）をまとめた名前。
- サービス名をドメインにした **1 つのサイト** を作る。
- そのサイトに、次の全部をまとめる：
  - サービスとアプリの紹介（トップ）
  - 使い方のドキュメント
  - デスクトップ版のダウンロード
  - Web 版のアプリ（Yahibo Studio Portal・Scenario Writer・Matsuko Editor）
- どのアプリにも、アプリ名の左に **ホームのアイコン**。押すと Portal に戻る。
- ログイン（Microsoft アカウント）・プロジェクト・共同作成は、サイト全体で 1 つ。

参考にする形：
- トップ：Adobe Express（https://www.adobe.com/jp/express/）。大きな見出しと「ブラウザーで始める」、アプリの紹介。
- ダウンロード：Blockbench（https://blockbench.net/downloads）。使っている OS の版を大きく出し、ほかの OS の版を下に並べる。

イメージ図：`docs/mockups/web-site/`
- `site.html`（`#top`・`#downloads`・`#docs` で切り替え。`?light` で明るい色）
- `top.png`・`top-light.png`・`downloads.png`・`docs.png`

## サイトの形

ドメインは `yahibo.〇〇`（〇〇は取るときに決める）。それまでは仮に `yahibostudio.pages.dev`（Pages のプロジェクト名 `yahibostudio`）を使う。

サイトのリポジトリ：**marimonokeshin/Yahibostudio**（2026-12-08 に作成）。公開するものは `public/`。

| パス | 中身 | 作り |
|---|---|---|
| `/` | トップ：サービスの紹介、アプリ、はじめかた | 静的なページ |
| `/downloads/` | ダウンロード：使っている OS の版を大きく。Windows・Mac（Apple シリコン・Intel）・Linux（AppImage・.deb）。版の番号とリリースノート | 最新のリリースから自動で作る |
| `/docs/` | 使い方：はじめに・Scenario Writer・Matsuko Editor・よくある質問・リリースノート。左に目次、右に「このページ」、検索 | Markdown から作る |
| `/news/` | お知らせ（リリースの知らせなど） | Markdown から作る |
| `/app/` | Yahibo Studio Portal（ログイン後のホーム：アプリ・プロジェクト） | `src/yahibo-portal.html` |
| `/scenario/` | Scenario Writer（`?p=プロジェクト`・`?v=ゲストのキー`） | `src/yahibo-scenario-writer.html` |
| `/editor/` | Matsuko Editor | `apps/editor` の `dist-pages` |
| `/api/` | ログイン・プロジェクト・共同作成 | Pages Functions・D1・Worker（今の Yahibo-Scenario-Writer のもの） |

上の帯は、トップ・使い方・ダウンロード・お知らせで同じものを使う：
- 左：ロゴ・「Yahibo Studio」、「アプリ」「使い方」「ダウンロード」「お知らせ」
- 右：「ログイン」・「アプリを開く」（`/app/` へ）。ログインしていれば、名前と「アプリを開く」

アプリ（`/app/`・`/scenario/`・`/editor/`）の中では、この帯は出さない。アプリ名の左のホームのアイコンで `/app/` に戻る。

## 作り方

- **サイトのリポジトリ**：marimonokeshin/Yahibostudio。Yahibo-Scenario-Writer のサーバー（`functions/`）・同時編集（`collab/`）・`team.js` を移した。D1 は今のデータベースを同じ名前 `DB` でつなげば、プロジェクト・メンバーをそのまま使える。
- **アプリ**：MatsukoEditor の main から、同期のワークフローで 3 つを取ってくる（今の `sync.yml` を広げる）。
  - Portal：`src/yahibo-portal.html` → `app/index.html`
  - Scenario Writer：`src/yahibo-scenario-writer.html` → `scenario/index.html`
  - Matsuko Editor：`dist-pages` → `editor/`
- **ダウンロード**：同期のときに、GitHub の最新のリリースからファイル名・大きさ・版・日付を読み、`downloads/` のページを作る。
  - 使っている OS は、ページの中で見分けて、その版を大きく出す。
  - 中身はリリースのファイルへの直接のリンク。
- **使い方・お知らせ**：MatsukoEditor の `docs/guide/`（新しく作る）に Markdown で書く。同期のときに HTML にする。
  - リリースノートは、今の `docs/release-notes/` をそのまま使う。
  - 画面の図は、Playwright で撮ったものを使う。
- **見た目**：色とボタンは Yahibo Studio Portal・Matsuko Editor と同じ（暗い色が基本、明るい色にも合わせる）。スマホでも見られるようにする。

## 段階

| 段階 | 内容 | 状態 |
|---|---|---|
| W1 | Portal の Web 版。Editor・Scenario Writer の Web 版に、Portal へのホームのアイコン | 済み（Portal はまだ公開していない） |
| W2 | サービス名は Yahibo Studio に決まった。**ドメイン `yahibo.〇〇` を取る**。Cloudflare に足し、Pages のサイトにつなぐ。Microsoft Entra のアプリの登録は、このドメインで行う（それまでは `yahibostudio.pages.dev`） | 決めること |
| W3 | サイトを並べ替える：`/app/`・`/scenario/`・`/editor/`・`/api/`。API の呼び出しを `/api/` に、ログインの戻り先を `/scenario/` の 1 つにそろえる。同期で 3 つのアプリを取ってくる | 済み（Yahibostudio。Pages のプロジェクトを作るのはまだ） |
| W4 | トップとダウンロードのページ（イメージ図の形）。ダウンロードは最新のリリースから自動で作る | 済み（使い方・お知らせの欄は W5 で足す） |
| W5 | 使い方とお知らせ：`docs/guide/` の Markdown から作る。最初のページ：はじめに・アカウントとログイン・インストール・Scenario Writer の各ページ・Matsuko Editor の各ページ・よくある質問 | |
| W6 | ブラウザーの中のデータの引き継ぎ（下の「気をつけること」） | |
| W7 | 前のアドレスを転送にする。デスクトップ版の Portal のリンク（`WEB_APPS`・`WEB`）と、アプリの中の「使い方」「バージョン情報」のリンクを新しいドメインにする | |

## 気をつけること

- **ブラウザーの保存はドメインごと**。ドメインが変わると、そのブラウザーに保存したものが見えなくなる。
  - Matsuko Editor の Web 版：プロジェクトはブラウザーの中にある。前のサイトで「プロジェクトファイルを保存」して新しいサイトで開くか、引き継ぎ用のページを作る。
  - Scenario Writer：ログインしていない人は、ブラウザーの鍵（`ysw.team`）で見分けている。ドメインが変わると別の人になるので、ログインしてもらうか、引き継ぎ用のページで鍵を渡す。
  - ログインした人は、どのドメインでも同じ人（サーバーで見分けるため）。
- **ログインの戻り先**：Entra に登録するリダイレクト URI は、決めたドメインにする。そのため、W2 を Entra の登録より先に行うとよい。
- **ドメインの費用**：ドメインを取るには、年ごとの費用がかかる（Cloudflare Registrar など）。決まるまでは、`yahibo-studio.pages.dev`（Pages のプロジェクト名）でも同じ形で作れる。
- **Matsuko Editor の Web 版の今の公開のしかた**：`matsuko-editor.pages.dev` を、どのリポジトリ・設定で公開しているかを確かめてから W3 を行う。
- **デスクトップ版は変わらない**：ホームのアイコンは出さない（デスクトップ版の Portal はアプリとして別にある）。

## ホームのアイコン（W1）

- Matsuko Editor：`ui/render.ts` の `head()`。ブラウザー版の上の帯の、アプリ名の左。行き先は `PORTAL_URL`。
- Scenario Writer：`src/yahibo-scenario-writer.html` の `portalHome()`。サーバーにつながるとき（`window.YSW` があるとき）だけ出る。行き先は `YSW.portal`（team.js）。
- W3 で、どちらも `/app/` にした（Matsuko Editor は、サイトの `/editor/` で開いたときだけ。ほかでは `https://yahibostudio.pages.dev/app/`）。
