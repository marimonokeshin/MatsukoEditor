# Scenario Writer：Microsoft アカウントのログインと共同作成

## 決めたこと

- ログインは Microsoft アカウント。学校用・職場用（どの組織でも）と、個人の Microsoft アカウントの両方を使える。
- ログインしなくても、今までどおり招待コードで参加できる。ログインすると名前が自動で入り、別の端末でも同じ人になる。
- ゲストモード：管理者が「リンクを知っている人は閲覧できる」にすると、ログインなしでそのリンクから閲覧だけできる。
- 共同作成：同じ欄を何人でも同時に書ける。ほかの人のカーソル（どの欄の、どこを書いているか）が見える。変更はすぐ届く。

## 作り

```
ブラウザー（Scenario Writer）
 ├ team.js      … ログイン（Microsoft・PKCE）、招待コード、REST（メンバー・メモの履歴など）
 └ collab.js    … Yjs（CRDT）。画面の S と Yjs の文書を行き来させる。カーソルの表示
        │ WebSocket（/api/p/{id}/ws?t=チケット）
Cloudflare Pages Functions（functions/api）
 ├ /api/login    … Microsoft の ID トークンを確かめ、この人の pid と合い言葉を出す
 ├ /api/p/{id}/ticket … WebSocket に入るための 1 分だけのチケット（役割つき）
 ├ /api/p/{id}/share  … ゲストの閲覧リンク（管理者だけ）
 └ /api/p/{id}/ws     … Durable Object に渡す
Cloudflare Worker「yahibo-collab」（worker/）
 └ Durable Object Room … プロジェクトごとに 1 つ。Yjs の文書を持ち、保存し、全員に配る。
                          役割で書ける部分（企画書・構成・絵コンテ・台本・メモ）を確かめる
```

- Yjs の文書：`plan`（Y.Map）、`scenes`・`rows`・`cards`・`memos`（Y.Array の中に Y.Map）。文の欄は Y.Text。
- 画面の作りはそのまま。入力のたびに、変わった欄だけを Yjs に入れる（前後の同じ部分を除いた差分）。ほかの人の変更は S に戻し、表示中の欄をその場で書き換える（カーソルの位置は保つ）。
- 今の D1 の `sections/*` は、Durable Object の最初の中身（引き継ぎ）と、Portal・バックアップ用の写しとして残す。
- デスクトップ版は今までどおり手元だけ（共有は段階 S6）。

## 段階

| 段階 | 内容 | 確かめ方 |
|---|---|---|
| C1 | サーバー：ログイン（ID トークンの確認）・チケット・ゲストのリンク・Durable Object | wrangler で手元で動かす |
| C2 | 画面：Yjs とのつなぎ、同時編集、カーソルの表示 | 2 つのブラウザーで同じ欄を同時に書く |
| C3 | 画面：ログイン・ログアウト、ゲストモード（閲覧だけ）、共有の設定 | ブラウザーで操作 |
| C4 | 公開：Microsoft Entra のアプリの登録、Worker の公開、Pages の設定 | 本番で確かめる |

## 公開に要る設定（利用者がすること）

1. Microsoft Entra 管理センターで「アプリの登録」（手順は Yahibo-Scenario-Writer の docs/entra.md）。「アプリケーション (クライアント) ID」を教えてもらい、functions/_config.js に入れる（秘密の値ではない）。
2. Cloudflare で Worker「yahibo-collab」を公開する（Workers Builds でリポジトリの worker フォルダーをつなぐ）。
3. Pages の設定 → バインド → Durable Object：名前 `ROOM`、Worker `yahibo-collab`、クラス `Room`。
