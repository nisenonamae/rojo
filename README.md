# 籠城

集中のためのブロッカー。iMac・Chromebook・Android を、統御アプリから操る。

- `extension/` … Chrome 拡張機能（iMac・Chromebook）。ロック中は集中窓でだけ Chrome を使う
- 統御アプリ（GitHub Pages）… これから
- `android/` … スマホ版（籠城中は禁止アプリ・ブラウザ・Playストアを一時停止。ネットは集中ブラウザだけ）

設定と記録は非公開の notion-daily の `rojo/` に置く。

## 拡張機能の入れ方

1. `chrome://extensions` を開き、「デベロッパー モード」をオン
2. 「パッケージ化されていない拡張機能を読み込む」で `extension` フォルダを選ぶ
3. 籠城の「詳細」→「シークレット モードでの実行を許可」をオン

## スマホ版の入れ方

1. https://github.com/nisenonamae/rojo/releases/download/android-latest/rojo.apk をスマホで開いてインストール
2. 籠城のアプリ情報 → ︙ → 「制限付き設定を許可」
3. 籠城を開き、画面の案内どおりに Shizuku と「籠城の見張り」（ユーザー補助）をオンにする

android/ を push すると GitHub Actions が自動でビルドし、上の URL の APK が新しくなる。
