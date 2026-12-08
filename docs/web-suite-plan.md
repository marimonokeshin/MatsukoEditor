# Web 版を 1 つのサイト（Yahibo Portal）にまとめる計画

## 目標

- Web 版の入り口を **Yahibo Portal の 1 つのサイト** にする。そこから Matsuko Editor・Scenario Writer のすべてに行ける。
- どのアプリにも、アプリ名の左に **ホームのアイコン** を置き、Portal に戻れるようにする。
- ログイン（Microsoft アカウント）・プロジェクト・共同作成は、サイト全体で 1 つ。

## 今の形（2026-12 時点）

| もの | 場所 | 中身 |
|---|---|---|
| Matsuko Editor（Web 版） | https://matsuko-editor.pages.dev/ | `apps/editor` の `npm run build:web` の `dist-pages`。保存はブラウザーの中（そのサイトだけ） |
| Scenario Writer（Web 版） | https://yahibo-scenario-writer.pages.dev/ | Yahibo-Scenario-Writer リポジトリ。D1（DB）・Durable Object（ROOM）・`/api/`・ログイン |
| Yahibo Portal（Web 版） | まだ公開していない | `src/yahibo-portal.html`（`apps/editor/src/portal/web.ts` から作る） |
| Yahibo Portal（デスクトップ版） | アプリ | Web 版へのリンク：`src-tauri/src/apps.rs` の `WEB_APPS`、`src/portal/main.ts` の `WEB` |

## 最後の形

1 つの Cloudflare Pages のサイト（名前は W2 で決める。例：`yahibo.pages.dev` か独自ドメイン）：

| パス | 中身 |
|---|---|
| `/` | Yahibo Portal |
| `/scenario/` | Scenario Writer（`?p=プロジェクト`・`?v=ゲストのキー` は今と同じ） |
| `/editor/` | Matsuko Editor |
| `/api/` | 共通の API（ログイン・プロジェクト・共同作成） |

- ホームのアイコンは、どのアプリでも `/` に行く。
- サイトのリポジトリは、今の Yahibo-Scenario-Writer を使い続ける（D1・Durable Object・Worker の設定をそのまま使える）。MatsukoEditor から 3 つの HTML を自動で取ってくる。
- 前のアドレス（`matsuko-editor.pages.dev`・`yahibo-scenario-writer.pages.dev`）は、新しいパスに転送する（`?p=` などは引き継ぐ）。

## 段階

| 段階 | 内容 | 状態 |
|---|---|---|
| W1 | Portal の Web 版を作る。Editor・Scenario Writer の Web 版に、Portal へのホームのアイコン | 済み（Portal はまだ公開していない） |
| W2 | サイトの名前（アドレス）を決める。Microsoft Entra のアプリの登録は、このアドレスで行う | 決めること |
| W3 | Portal を公開する（今は `yahibo-scenario-writer.pages.dev/portal/`）。ホームのアイコンが使えるようになる | 頼まれたら |
| W4 | 1 つのサイトに並べ替える：`/`・`/scenario/`・`/editor/`・`/api/`。API の呼び出しを `/api/` に、ログインの戻り先を `/` にそろえる。同期のワークフローで 3 つの HTML を取ってくる | |
| W5 | ブラウザーの中のデータを引き継ぐ（下の「気をつけること」） | |
| W6 | 前のアドレスを転送にする。デスクトップ版 Portal の Web 版のリンク（`WEB_APPS`・`WEB`）を新しいアドレスにする | |

## 気をつけること

- **ブラウザーの保存はサイトごと**：アドレス（オリジン）が変わると、そのブラウザーに保存したものが見えなくなる。
  - Matsuko Editor の Web 版：プロジェクトはブラウザーの中にある → 前のサイトで「プロジェクトファイルを保存」して、新しいサイトで開く。または、引き継ぎ用のページ（前のサイトから新しいサイトへ渡す）を作る。
  - Scenario Writer：ログインしていない人は、ブラウザーの鍵（`ysw.team`）で見分けている → アドレスが変わると別の人になる。ログインしてもらうか、引き継ぎ用のページで鍵を渡す。
  - ログインした人は、どのアドレスでも同じ人（サーバーで見分けるので）。
- **ログインの戻り先**：Entra に登録するリダイレクト URI は、最後のアドレス（W2）にする。途中で変えるときは、Entra にも足す。
- **Matsuko Editor の Web 版の公開のしかた**：今の `matsuko-editor.pages.dev` を、どのリポジトリ・設定で公開しているかを確かめてから W4 を行う。
- **パス**：今は Scenario Writer・Portal が `api/`・`../api/` の相対のパスで API を呼ぶ。W4 で `/api/` にそろえる。Editor の `PORTAL_URL`（`ui/render.ts`）と Scenario Writer の `YSW.portal`（team.js）も `/` にする。
- **デスクトップ版は変わらない**：デスクトップ版には上の帯がなく（Editor）、サーバーにつながない（Scenario Writer）ので、ホームのアイコンは出さない。デスクトップ版の Portal はアプリとして別にある。

## ホームのアイコン（W1）

- Matsuko Editor：`ui/render.ts` の `head()`。ブラウザー版の上の帯の、アプリ名の左。行き先は `PORTAL_URL`。
- Scenario Writer：`src/yahibo-scenario-writer.html` の `portalHome()`。サーバーにつながるとき（`window.YSW` があるとき）だけ。行き先は `YSW.portal`（team.js。今は同じサイトの `/portal/`）。
