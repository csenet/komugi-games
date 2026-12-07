# Komugi Design System（内部メモ）

こむぎのゲーム広場の UI ルール。詳しくは公開ページを見る。

- 色・部品の見本：`design/index.html`（https://csenet.github.io/komugi-games/design/）
- 設計思想・認知負荷・アクセシビリティ：`design/principles/index.html`
- 実体：`ds/komugi.css`（トークンと部品）、`ds/komugi.js`（テーマ切替と共通ナビ）

## 新しいページに入れる

```html
<link rel="stylesheet" href="../ds/komugi.css">
<script src="../ds/komugi.js" data-nav="tl"></script>
<style>
/* KDS theme: ゲーム名 — 雰囲気 */
:root{--k-accent:#...;--k-accent-2:#...;--k-on-accent:#...;--k-accent-text:#...}
:root[data-theme="dark"]{--k-bg:#...;--k-accent-text:#...}
</style>
```

`data-nav`: `tl|tr|bl|br|inline|none`。inline は `data-mount="#sel"`。`data-prepend`（先頭に入れる）、`data-compact`（600px 以下は「←」だけ）、`data-home`（広場への相対パス）。

## 守ること（短縮版）

1. UI の色は `--k-*` だけ。直書きは Canvas / SVG / 3D の絵の中だけ。
2. ライトもダークも確認する。文字のコントラストは 4.5:1 以上。
3. 「広場へ戻る」は共通ナビ1つ。ページ独自の戻るリンクは置かない。
4. 1画面に primary ボタンは1つ。押せる物は 44px 以上を目指す。
5. 色だけで意味を伝えない。音なしでも遊べる。点滅は1秒3回まで。
6. テーマの見本一覧は各ページの `/* KDS theme: … */` から自動で作られるので、この書式を崩さない。
