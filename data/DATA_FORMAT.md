# 問題データの形式（新形式・schemaVersion 2）

アプリは `data/level1.js`〜`level5.js` を読み込みます。問題がまだないレベルは `questions` を空の配列にします。
`tmp5_` で始まる ID は画面確認用の仮の問題です。

## レベル

| レベル | 画面の表示名 | 目安 | データファイル |
|---|---|---|---|
| 1 | Level 1 | 中学1年程度 | `data/level1.js` |
| 2 | Level 2 | 中学2年程度 | `data/level2.js` |
| 3 | Level 3 | 中学3年程度 | `data/level3.js` |
| 4 | Level 4 | 高校1〜2年程度 | `data/level4.js` |
| 5 | Level 5 | 高校卒業程度 | `data/level5.js` |

検定試験の名前や級の呼び方は、画面・データ・README のどこにも書きません。

## 構成

- 1レベルは50問（`conversation` 25問、`talk` 25問）
- `talk` は画面では「説明文」と呼びます
- 選択肢は全レベル4つ

## ID と音声ファイル名

| 対象 | 形式 | 例 |
|---|---|---|
| 問題ID | `l{レベル}_{3桁の番号}` | `l1_001` |
| 英文の音声 | `{問題ID}_{2桁の文番号}.mp3` | `l1_001_01.mp3` |
| 質問の音声 | `{問題ID}_q.mp3` | `l1_001_q.mp3` |

- 音声は `audio/l1/` のようにレベル別のフォルダに置きます。
- ファイル名は ID と文の順番から決まるので、データには書きません。
- 公開した ID は変えません。削除した問題の番号も再利用しません（回答記録がずれるため）。
- 英文や文の順番を変えたら、その問題の音声を作り直します。

## ファイルの形

```js
window.LISTENUP_LEVELS = window.LISTENUP_LEVELS || {};
window.LISTENUP_LEVELS[1] = {
  "schemaVersion": 2,
  "level": 1,
  "questions": [
    {
      "id": "l1_001",
      "title": "昨日したこと",
      "type": "conversation",
      "lines": [
        { "speaker": "Man", "gender": "male", "text": "What did you do yesterday?", "ja": "昨日は何をしましたか。" },
        { "speaker": "Woman", "gender": "female", "text": "I played tennis with my sister.", "ja": "姉とテニスをしました。" }
      ],
      "question": { "text": "What did the woman do yesterday?", "ja": "女性は昨日何をしましたか。" },
      "choices": [
        { "text": "She played tennis.", "ja": "テニスをした。" },
        { "text": "She read a book.", "ja": "本を読んだ。" },
        { "text": "She cooked dinner.", "ja": "夕食を作った。" },
        { "text": "She went shopping.", "ja": "買い物に行った。" }
      ],
      "answer": 0,
      "explanation": "女性は「姉とテニスをした」と言っています。"
    }
  ]
};
```

## 項目

| 項目 | ルール |
|---|---|
| `id` | 全レベルで重複しない |
| `title` | 一覧に表示する日本語の題名。必須。答えが分かる言葉は入れない |
| `words` | 重要単語。省略可。例：`[{ "en": "medical", "ja": "医療の" }]` |
| `type` | `conversation`（会話）か `talk`（説明文） |
| `lines` | **1行に1文**。上から順に再生する。1行が音声ファイル1つになる |
| `speaker` | 同じ人は同じ名前。声の割り当てに使う |
| `gender` | `female` か `male` |
| `question` | 必須。`text` と `ja` |
| `choices` | 4つ。それぞれ `text` と `ja` |
| `answer` | 0〜3（0=A） |
| `explanation` | 日本語の解説 |
