# AETHER BROOM

高度 360m の浮遊遺跡群で繰り広げる 3D 空中箒魔法アクションゲーム。
外部アセット・外部API・有料APIを一切使用せず、Three.js（プロシージャルモデル＆GLSLシェーダー）、Web Audio API（リアルタイム合成BGM＆効果音）、Zero-GC メモリプール設計により完全ローカルで完結します。

## 特徴

- **完全ローカル完結**: 3Dモデル・テクスチャ・パーティクル・BGM/SE をすべてブラウザ上でプロシージャル生成。
- **高効率レンダリング＆Zero-GC**: インスタンシング描画・静的ジオメトリ統合・密配列スワップ削除プール・半解像度選択 Bloom（WebGL2 4x MSAA）を統合。
- **全4ウェーブ＆ボス2種**: スカウト／スナイパー／ブレイド／ワーデン、および大魔女「Arc Witch」（NORMAL）・太陽熾天使魔女「SOLARIS」（HARD）を収録。
- **空テーマ3種 & ロードアウト**: AZURE DAY / CRIMSON DUSK / STARLIT NIGHT のリアルタイム切替、Primary（Bolt / Spread）・Heavy（Lance / Meteor）・Mobility（Roll / Blink）の組み合わせが可能。

## セットアップ＆コマンド一覧

**前提環境**: Node.js 20+

```bash
# 依存パッケージのインストール
npm install

# 開発サーバー起動 (http://localhost:3000)
npm run dev

# TypeScript 型チェック (tsc --noEmit)
npm run lint

# 単体テスト実行 (node --test)
npm test

# 本番ビルド出力 (dist/)
npm run build
```

## 操作方法・ロードアウト・難易度

### 操作一覧

| アクション | キーボード + マウス | ゲームパッド |
| --- | --- | --- |
| 移動（前後左右） | `W` `A` `S` `D` / 矢印キー | 左スティック |
| 照準・旋回 | マウス移動（または中ドラッグ） | 右スティック |
| 上昇 / 下降 | `Space` / `C` または `Ctrl` | `A` / `B` |
| 魔力ブースト | `Shift` | `L3`（押し込み） / 十字キー上 |
| 回避（Roll / Blink） | `Q` / `E` | `LB` / `RB` |
| プライマリ魔法（Bolt / Spread） | 左クリック (`LMB`) | `RT` |
| ホーミング弾（Homing） | `F` / `1` | `X` |
| ヘビー魔法（Lance / Meteor） | `R` / `2` | `Y` |
| イージスバリア（タイミング入力で Just Guard） | 右クリック (`RMB`) | `LT` |
| ロックオン切替 | `Tab` / 中クリック (`MMB`) | `R3`（右スティック押し込み） |
| ポーズ / 決定 | `Esc` / `P` | `Start` / `A` |

### ロードアウト＆難易度

- **Primary**: `Bolt`（高速精密魔法弾） / `Spread`（3方向拡散弾）
- **Heavy**: `Lance`（貫通直線レーザー「Starlight Lance」） / `Meteor`（広範囲爆発「Meteor Flare」）
- **Mobility**: `Roll`（バレルロール回避） / `Blink`（30m瞬間転移「Astral Blink」）
- **Difficulty**: `NORMAL`（最終ウェーブ: Arc Witch） / `HARD`（最終ウェーブ: SOLARIS ＋ 強化編成）
