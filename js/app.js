/*
 * ListenUp — 画面と操作
 *
 * 問題データは data/level1.js〜level5.js（window.LISTENUP_LEVELS）から読み込む。
 * 音声は js/speech.js（window.Speech）が担当する。
 * 回答の記録はブラウザの localStorage に、問題IDごとに保存する。
 * 保存できない環境でも、画面を開いている間は回答を保持して動き続ける。
 */
(function () {
  "use strict";

  var LEVELS = [
    { n: 1, note: "中学1年程度", desc: "自己紹介や学校生活など、身近な話題の短い英文を聞きます。" },
    { n: 2, note: "中学2年程度", desc: "予定や週末の出来事など、日常のやり取りを聞きます。" },
    { n: 3, note: "中学3年程度", desc: "学校行事や旅行など、少し長めの会話や説明を聞きます。" },
    { n: 4, note: "高校1〜2年程度", desc: "アナウンスや体験談など、まとまった内容を聞き取ります。" },
    { n: 5, note: "高校卒業程度", desc: "社会的な話題も含む、情報量の多い英文を聞きます。" }
  ];
  var TYPES = { conversation: "会話文", talk: "説明文" };
  var LETTERS = ["A", "B", "C", "D"];
  var SETTINGS_KEY = "listenup:settings:v1";
  var ANSWERS_KEY = "listenup:answers:v1";

  var Speech = window.Speech;
  var root = document.getElementById("app");
  var answers = {};
  var settings = loadSettings();
  var dataInfo = { errors: [], levels: {}, byId: {} };
  var liveRegion = null;
  var dialog = null;
  var listenersReady = false;
  var saveFailed = false;      // 回答をブラウザに保存・読み込みできなかったか

  /* ================= 小さな道具 ================= */

  function h(tag, attrs, children) {
    var el = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        var v = attrs[k];
        if (v === null || v === undefined || v === false) return;
        if (k === "class") el.className = v;
        else if (k === "text") el.textContent = v;
        else if (k.slice(0, 2) === "on" && typeof v === "function") el.addEventListener(k.slice(2), v);
        else if (v === true) el.setAttribute(k, "");
        else el.setAttribute(k, v);
      });
    }
    if (children !== undefined && children !== null) {
      (Array.isArray(children) ? children : [children]).forEach(function (c) {
        if (c === null || c === undefined || c === false) return;
        el.appendChild(typeof c === "string" ? document.createTextNode(c) : c);
      });
    }
    return el;
  }

  function loadSettings() {
    var d = { rate: 1, femaleVoice: "auto", maleVoice: "auto" };
    try {
      var s = JSON.parse(localStorage.getItem(SETTINGS_KEY) || "null");
      if (s && typeof s === "object") {
        if ([0.75, 1, 1.25].indexOf(s.rate) >= 0) d.rate = s.rate;
        if (typeof s.femaleVoice === "string") d.femaleVoice = s.femaleVoice;
        if (typeof s.maleVoice === "string") d.maleVoice = s.maleVoice;
      }
    } catch (e) { /* 保存できない環境では既定値で動く */ }
    return d;
  }

  function saveSettings() {
    try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch (e) { /* 無視 */ }
  }

  function announce(msg) {
    if (!liveRegion) return;
    liveRegion.textContent = "";
    setTimeout(function () { liveRegion.textContent = msg; }, 30);
  }

  function reducedMotion() {
    try { return window.matchMedia("(prefers-reduced-motion: reduce)").matches; } catch (e) { return false; }
  }

  /* ================= データ検証 ================= */

  function isStr(v) { return typeof v === "string" && v.trim() !== ""; }

  function validateQuestion(q, label, errors) {
    if (!q || typeof q !== "object") { errors.push(label + "：問題が正しい形式ではありません。"); return; }
    if (!isStr(q.id)) errors.push(label + "：id がありません。");
    if (!isStr(q.title)) errors.push(label + "：title（題名）がありません。");
    if (!TYPES[q.type]) errors.push(label + "：type は conversation か talk にしてください。");
    if (!Array.isArray(q.lines) || q.lines.length === 0) {
      errors.push(label + "：lines（読み上げる英文）がありません。");
    } else {
      q.lines.forEach(function (ln, i) {
        if (!ln || !isStr(ln.speaker) || !isStr(ln.text) || !isStr(ln.ja) ||
            (ln.gender !== "female" && ln.gender !== "male")) {
          errors.push(label + "：lines[" + i + "] は speaker・gender（female か male）・text・ja がすべて必要です。");
        }
      });
    }
    if (!q.question || !isStr(q.question.text) || !isStr(q.question.ja)) {
      errors.push(label + "：question（質問の英文と日本語訳）が必要です。");
    }
    if (!Array.isArray(q.choices) || q.choices.length !== 4) {
      errors.push(label + "：choices は4つ必要です。");
    } else {
      q.choices.forEach(function (c, i) {
        if (!c || !isStr(c.text) || !isStr(c.ja)) {
          errors.push(label + "：choices[" + i + "] は text と ja が必要です。");
        }
      });
    }
    if (typeof q.answer !== "number" || q.answer % 1 !== 0 || q.answer < 0 || q.answer > 3) {
      errors.push(label + "：answer は 0〜3 の整数にしてください。");
    }
    if (!isStr(q.explanation)) errors.push(label + "：explanation（解説）がありません。");
  }

  function validateData(data) {
    var errors = [], levels = {}, byId = {};
    LEVELS.forEach(function (def) {
      var d = data && data[def.n];
      if (!d || !Array.isArray(d.questions)) {
        errors.push("data/level" + def.n + ".js を読み込めませんでした。");
        return;
      }
      var list = [];
      d.questions.forEach(function (q, i) {
        var label = "Level " + def.n + " の " + (i + 1) + "番目";
        var before = errors.length;
        validateQuestion(q, label, errors);
        if (q && byId[q.id]) errors.push(label + "：id「" + q.id + "」が重複しています。");
        if (errors.length !== before) return;
        var it = { level: def.n, q: q, index: list.length, no: "問" + (i + 1) };
        list.push(it);
        byId[q.id] = it;
      });
      levels[def.n] = list;
    });
    return { errors: errors, levels: levels, byId: byId };
  }

  /* ================= 回答の状態 ================= */

  function getRec(dayKey, qid) {
    if (!answers[dayKey]) answers[dayKey] = {};
    if (!answers[dayKey][qid]) answers[dayKey][qid] = { choice: null, revealed: false };
    return answers[dayKey][qid];
  }

  function peekRec(dayKey, qid) {
    return (answers[dayKey] && answers[dayKey][qid]) || null;
  }

  /* ================= 回答の保存（localStorage） ================= */

  // 保存してある記録を { 問題ID: { choice, revealed } } の形で返す
  function readStore() {
    try {
      var v = JSON.parse(localStorage.getItem(ANSWERS_KEY) || "{}");
      return v && typeof v === "object" ? v : {};
    } catch (e) {
      saveFailed = true;
      return {};
    }
  }

  // 指定した問題の記録を保存する。未回答に戻っている問題は記録を削除する。
  // 書く直前に読み直すので、別のタブで解いた他の問題の記録は消えない。
  function persist(dayKey, qids) {
    var all = readStore();
    qids.forEach(function (qid) {
      var r = peekRec(dayKey, qid);
      if (r && (r.choice !== null || r.revealed)) all[qid] = { choice: r.choice, revealed: r.revealed };
      else delete all[qid];
    });
    try {
      localStorage.setItem(ANSWERS_KEY, JSON.stringify(all));
      saveFailed = false;
    } catch (e) {
      saveFailed = true;
    }
  }

  function loadSaved() {
    var all = readStore();
    Object.keys(dataInfo.byId).forEach(function (id) {
      var r = all[id];
      if (!r) return;
      var c = r.choice;
      var rec = getRec(dataInfo.byId[id].level, id);
      rec.choice = (c === 0 || c === 1 || c === 2 || c === 3) ? c : null;
      rec.revealed = r.revealed === true;
    });
  }

  function saveNotice() {
    return saveFailed ? h("div", { class: "notice is-error", role: "alert", text:
      "このブラウザでは回答の記録を保存できません。ページを閉じると記録が消えます。" }) : null;
  }

  /* ================= ルーティング ================= */

  function parseRoute() {
    var parts = location.hash.replace(/^#\/?/, "").split("/").filter(Boolean);
    if (parts[0] === "about" || parts[0] === "howto") return { name: parts[0] };
    if (parts[0] === "q" && parts[1]) return { name: "question", id: parts[1] };
    if (parts[0] === "level" && parts[1]) return { name: "home", level: parseInt(parts[1], 10) };
    return { name: "home" };
  }

  function render(opts) {
    var keep = !!(opts && opts.keepScroll);
    var y = window.scrollY || 0;
    var r = parseRoute();
    var node = null;

    if (dataInfo.errors.length) {
      node = renderDataError();
    } else if (r.name === "question") {
      node = renderQuestion(r.id);
    } else if (r.name === "about" || r.name === "howto") {
      node = renderInfo(r.name);
    }
    if (!node) node = renderHome();

    root.replaceChildren(node);
    updatePlayUI();

    if (keep) {
      window.scrollTo(0, y);
    } else {
      window.scrollTo(0, 0);
      var target = r.level ? document.getElementById("level-" + r.level) : null;
      if (target) scrollToLevel(target);
      var f = target ? target.querySelector("h2") : document.querySelector("[data-focus]");
      if (f && typeof f.focus === "function") f.focus({ preventScroll: true });
    }
  }

  /* ================= ホーム ================= */

  function renderDataError() {
    document.title = "データエラー｜ListenUp";
    var items = dataInfo.errors.slice(0, 12).map(function (m) { return h("li", { text: m }); });
    if (dataInfo.errors.length > 12) {
      items.push(h("li", { text: "ほか " + (dataInfo.errors.length - 12) + " 件" }));
    }
    return h("div", { class: "page" }, [
      h("h1", { class: "hero-title", tabindex: "-1", "data-focus": "", text: "問題データに問題があります" }),
      h("div", { class: "notice is-error", role: "alert" }, [
        h("p", { text: "data フォルダの問題データの形式を確認してください。内容は書き換えていません。" }),
        h("ul", null, items)
      ]),
      h("p", { class: "home-note", text: "形式の説明は data/DATA_FORMAT.md にあります。" })
    ]);
  }

  function renderHome() {
    document.title = "ListenUp｜英語リスニング練習";
    var page = h("div", { class: "page" });
    page.appendChild(buildHeader());
    page.appendChild(h("div", { class: "hero" }, [
      h("h1", { class: "hero-title home-title", tabindex: "-1", "data-focus": "" }, [h("span", { text: "無料のレベル別" }), h("span", { text: "リスニング練習" })]),
      h("p", { class: "hero-sub home-sub", text: "中学1年から高校卒業程度まで、5つのレベルで英語を聞く力を練習できます。音声は何度でも聞き直せます。レベルを選んで、聞きたい問題の題名を押してください。" })
    ]));

    if (!Speech || !Speech.supported) {
      page.appendChild(h("div", { class: "notice is-error", role: "alert", text:
        "このブラウザは音声の読み上げに対応していません。Chrome や Safari の最新版でお試しください。" }));
    }
    if (saveFailed) page.appendChild(saveNotice());
    page.appendChild(h("h2", { class: "toc-title" }, [
      h("span", { class: "toc-icon", "aria-hidden": "true" }), "レベル選択"
    ]));
    page.appendChild(h("nav", { class: "toc", "aria-label": "レベルの目次" }, LEVELS.map(function (def) {
      // 同じ目次を続けて押しても移動できるように、押すたびにスクロールする
      return h("a", { href: "#/level/" + def.n, onclick: function () {
        var el = document.getElementById("level-" + def.n);
        if (el && location.hash === "#/level/" + def.n) scrollToLevel(el);
      } }, [
        h("span", { class: "toc-head" }, [h("strong", { text: "Level " + def.n }), h("span", { class: "toc-note", text: def.note })]),
        h("span", { class: "toc-desc", text: def.desc })
      ]);
    })));
    LEVELS.forEach(function (def) { page.appendChild(buildLevel(def)); });
    page.appendChild(h("p", { class: "home-note", text:
      "音声は、お使いの端末の読み上げ機能で再生します。「再生」ボタンを押したときだけ流れ、何度でも聞き直せます。回答の記録は、この端末のブラウザに保存されます。" }));
    return page;
  }

  function scrollToLevel(el) {
    var head = document.querySelector(".site-head");
    if (head) el.style.scrollMarginTop = (head.offsetHeight + 12) + "px";
    if (el.scrollIntoView) el.scrollIntoView();
  }

  // 左にアイコンとサイト名、右に各ページへのボタン
  function buildHeader() {
    return h("header", { class: "site-head" }, [
      h("a", { class: "brand", href: "#/" }, [
        h("span", { class: "site-icon", "aria-hidden": "true" }),
        h("span", { text: "ListenUp" })
      ]),
      h("nav", { class: "site-nav", "aria-label": "サイトメニュー" }, [
        h("a", { class: "btn-ghost", href: "#/about" }, "このサイトについて"),
        h("a", { class: "btn-ghost", href: "#/howto" }, "使い方")
      ])
    ]);
  }

  var INFO = {
    about: { title: "このサイトについて", lines: [
      "ListenUpは、無料で使えるレベル別の英語リスニング練習サイトです。",
      "レベルは1（中学1年程度）から5（高校卒業程度）まであります。",
      "ログインは必要ありません。回答の記録は、お使いの端末のブラウザに保存されます。"
    ] },
    howto: { title: "使い方", lines: [
      "レベルを選び、問題の題名を押します。",
      "「音声を再生」を押して聞き、4つの選択肢から答えを選びます。何度でも聞き直せます。",
      "「英文・和訳・解説を見る」を押して確認します。",
      "音声は、お使いの端末の読み上げ機能で再生します。"
    ] }
  };

  function renderInfo(name) {
    var info = INFO[name];
    document.title = info.title + "｜ListenUp";
    return h("div", { class: "page" }, [
      buildHeader(),
      h("section", { class: "qcard info" }, [
        h("h1", { class: "step-title", tabindex: "-1", "data-focus": "", text: info.title })
      ].concat(info.lines.map(function (t) { return h("p", { text: t }); }))),
      h("a", { class: "btn btn-secondary btn-block", href: "#/" }, "トップへ戻る")
    ]);
  }

  // レベルのアイコンを入れる場所（画像は css/style.css の .level-icon で指定する）
  function levelIcon(n) {
    return h("span", { class: "level-icon", "data-level": String(n), "aria-hidden": "true" });
  }

  function buildLevel(def) {
    var list = dataInfo.levels[def.n] || [];
    var box = h("section", { class: "level", id: "level-" + def.n }, [
      h("h2", { tabindex: "-1" }, [levelIcon(def.n), "Level " + def.n, h("small", { text: def.note })])
    ]);
    box.appendChild(h("p", { class: "level-desc", text: def.desc }));
    if (!list.length) box.appendChild(h("p", { class: "level-empty", text: "問題は準備中です。" }));
    Object.keys(TYPES).forEach(function (type) {
      var items = list.filter(function (it) { return it.q.type === type; });
      if (!items.length) return;
      box.appendChild(h("h3", { text: TYPES[type] }));
      box.appendChild(h("ul", { class: "qlist" }, items.map(function (it) {
        var r = peekRec(def.n, it.q.id);
        var mark = "", label = "未回答", cls = "qmark";
        if (r && r.choice !== null) {
          var ok = r.choice === it.q.answer;
          mark = ok ? "○" : "×"; label = ok ? "正解" : "不正解"; cls += ok ? " ok" : " ng";
        } else if (r && r.revealed) { mark = "–"; label = "答えを確認"; }
        return h("li", null, h("a", { href: "#/q/" + it.q.id }, [
          h("span", { class: "qno", text: it.no }),
          h("span", { class: "qtitle", text: it.q.title }),
          h("span", { class: cls, "aria-hidden": "true", text: mark }),
          h("span", { class: "sr-only", text: label })
        ]));
      })));
    });
    return box;
  }

  /* ================= 問題画面 ================= */

  function buildRateButtons() {
    return h("div", { class: "rates", role: "group", "aria-label": "再生の速さ" }, [0.75, 1, 1.25].map(function (v) {
      return h("button", {
        type: "button", "aria-pressed": settings.rate === v ? "true" : "false",
        onclick: function (e) {
          settings.rate = v;
          saveSettings();
          if (Speech) Speech.stop();
          var all = e.currentTarget.parentNode.children;
          for (var i = 0; i < all.length; i++) all[i].setAttribute("aria-pressed", all[i] === e.currentTarget ? "true" : "false");
        }
      }, v + "倍");
    }));
  }

  function buildTranscript(q) {
    var speakers = {};
    q.lines.forEach(function (ln) { speakers[ln.speaker] = true; });
    var multi = Object.keys(speakers).length > 1;

    var box = h("section", { class: "transcript", "aria-label": "英文と日本語訳" }, [
      h("h3", { text: "英文と日本語訳" })
    ]);
    q.lines.forEach(function (ln) {
      box.appendChild(h("div", { class: "tline" }, [
        multi ? h("span", { class: "speaker", text: ln.speaker }) : null,
        h("p", { class: "t-en", lang: "en", text: ln.text }),
        h("p", { class: "t-ja", text: ln.ja })
      ]));
    });
    if (q.question) {
      box.appendChild(h("div", { class: "tline" }, [
        h("span", { class: "speaker", text: "Question" }),
        h("p", { class: "t-en", lang: "en", text: q.question.text }),
        h("p", { class: "t-ja", text: q.question.ja })
      ]));
    }
    return box;
  }

  function renderQuestion(id) {
    var it = dataInfo.byId[id];
    if (!it) return null;
    var dayKey = it.level;
    var list_ = dataInfo.levels[it.level];
    var q = it.q;
    var rec = getRec(dayKey, q.id);
    var answered = rec.choice !== null;
    var locked = answered || rec.revealed;

    document.title = q.title + "｜ListenUp";

    /* 選択肢 */
    var list = h("ul", { class: "choices" });
    q.choices.forEach(function (c, i) {
      var isChosen = rec.choice === i;
      var isAnswer = q.answer === i;
      var cls = "choice";
      if (locked) cls += " is-locked";
      if (locked && isAnswer) cls += " is-correct";
      if (answered && isChosen && !isAnswer) cls += " is-wrong";
      var tag = null;
      if (locked && isAnswer) tag = answered && isChosen ? "正解・あなたの回答" : "正解";
      else if (answered && isChosen) tag = "あなたの回答";

      list.appendChild(h("li", null,
        h("button", {
          class: cls,
          type: "button",
          "aria-pressed": isChosen ? "true" : "false",
          "aria-disabled": locked ? "true" : null,
          onclick: function () { choose(dayKey, it, i); }
        }, [
          h("span", { class: "letter", "aria-hidden": "true", text: LETTERS[i] }),
          h("span", { class: "ctext" }, [
            h("span", { class: "sr-only", text: "選択肢" + LETTERS[i] + "：" }),
            h("span", { class: "c-en", lang: "en", text: c.text }),
            rec.revealed ? h("span", { class: "c-ja", text: c.ja }) : null
          ]),
          tag ? h("span", { class: "tag", text: tag }) : null
        ])));
    });

    /* 結果（解説は「確認する」の中に表示） */
    var feedback = null;
    if (answered) {
      var ok = rec.choice === q.answer;
      feedback = h("div", { class: "feedback " + (ok ? "ok" : "ng"), id: "feedback" }, [
        h("p", { class: "fb-title", text: ok ? "○ 正解です！" : "× 不正解です。正解は " + LETTERS[q.answer] + " です。" })
      ]);
    }

    var retryButton = locked ? h("button", {
      class: "btn btn-quiet", type: "button", onclick: function () { retry(dayKey, q); }
    }, "この問題をやり直す") : null;

    /* 確認する */
    var review = h("section", { class: "qcard" }, [
      h("h2", { class: "step-title", text: "確認する" })
    ]);
    if (!rec.revealed) {
      if (!answered) review.appendChild(h("p", { class: "instruction", text: "答える前に開くと、この問題は「答えを確認」になります。" }));
      review.appendChild(h("button", {
        class: "btn btn-secondary btn-block", type: "button", "aria-expanded": "false",
        onclick: function () { reveal(dayKey, q); }
      }, "英文・和訳・解説を見る"));
    } else {
      if (!answered) review.appendChild(h("p", { class: "instruction", text: "正解は " + LETTERS[q.answer] + " です。" }));
      review.appendChild(buildTranscript(q));
      if (q.words && q.words.length) {
        review.appendChild(h("h3", { class: "review-head", text: "重要単語" }));
        review.appendChild(h("dl", { class: "words" }, q.words.map(function (w) {
          return h("div", null, [h("dt", { lang: "en", text: w.en }), h("dd", { text: w.ja })]);
        })));
      }
      review.appendChild(h("h3", { class: "review-head", text: "解説" }));
      review.appendChild(h("p", { text: q.explanation }));
    }

    var card = h("section", { class: "qcard" }, [
      h("div", { class: "sec-head" }, [
        h("span", { class: "chip", text: TYPES[q.type] }),
        h("span", { class: "sec-title", text: q.title }),
        h("span", { class: "qnum", text: it.no })
      ]),
      h("h2", { class: "step-title", text: "聞いて答える" }),
      h("p", { class: "instruction", text: "音声を聞いて、質問の答えとして最も適切なものを選びましょう。" }),
      h("div", { class: "audio" }, [
        h("button", { id: "play-btn", class: "play", type: "button", onclick: function () { togglePlay(q); } }, [
          h("span", { class: "play-ico", "aria-hidden": "true" }),
          h("span", { class: "play-label", text: "音声を再生" })
        ]),
        buildRateButtons(),
        h("p", { id: "audio-msg", class: "audio-msg", role: "status" }),
        h("p", { class: "hint", text: "何度でも聞けます。" + (Speech && Speech.supported ? "" : "（この環境では再生できません）") })
      ]),
      h("p", { class: "choices-label", text: "CHOICES　答えを選んでください" }),
      list,
      feedback,
      retryButton ? h("div", { class: "actions" }, retryButton) : null
    ]);

    var back = "#/level/" + it.level;
    var before = list_[it.index - 1], after = list_[it.index + 1];
    var prev = before
      ? h("a", { class: "btn btn-secondary", href: "#/q/" + before.q.id, text: "‹ 前の問題" })
      : h("a", { class: "btn btn-secondary", href: back, text: "一覧へ" });
    var next = after
      ? h("a", { class: "btn btn-primary", href: "#/q/" + after.q.id, text: "次の問題 ›" })
      : h("a", { class: "btn btn-primary", href: back, text: "一覧へ" });

    return h("div", { class: "wrap" }, [
      h("div", { class: "page has-navbar" }, [
        h("div", { class: "topbar" }, [
          h("a", { class: "btn-ghost", href: back }, "‹ 一覧へ"),
          h("h1", { class: "topbar-title", tabindex: "-1", "data-focus": "", text: "Level " + it.level }),
          h("button", { class: "btn-ghost", type: "button", onclick: openSettings, "aria-label": "音声の設定" }, "⚙ 設定")
        ]),
        saveNotice(),
        card,
        review
      ]),
      h("div", { class: "navbar" }, h("div", { class: "navbar-in" }, [prev, next]))
    ]);
  }

  /* ================= 操作 ================= */

  function choose(dayKey, it, i) {
    var rec = getRec(dayKey, it.q.id);
    if (rec.choice !== null || rec.revealed) return;
    rec.choice = i;
    persist(dayKey, [it.q.id]);
    var ok = i === it.q.answer;
    render({ keepScroll: true });
    announce(ok ? "正解です。" : "不正解です。正解は " + LETTERS[it.q.answer] + " です。");
    var fb = document.getElementById("feedback");
    if (fb && typeof fb.scrollIntoView === "function") {
      fb.scrollIntoView({ block: "nearest", behavior: reducedMotion() ? "auto" : "smooth" });
    }
  }

  function reveal(dayKey, q) {
    var rec = getRec(dayKey, q.id);
    rec.revealed = true;
    persist(dayKey, [q.id]);
    render({ keepScroll: true });
    announce("英文、日本語訳、解説を表示しました。");
  }

  function retry(dayKey, q) {
    if (answers[dayKey]) delete answers[dayKey][q.id];
    persist(dayKey, [q.id]);
    render({ keepScroll: true });
    announce("この問題をやり直せます。");
  }

  /* ================= 音声の操作と表示 ================= */

  function audioErrorText(code) {
    switch (code) {
      case "no-start":
        return "音声が始まりませんでした。端末の音量やマナーモードを確認するか、「設定」で別の声を選んでください。";
      case "not-allowed":
        return "ブラウザが音声の再生を許可していません。もう一度、再生ボタンを押してください。";
      case "synthesis-unavailable":
      case "synthesis-failed":
        return "音声を作れませんでした。「設定」で別の声を選ぶか、通信状況を確認してください。";
      case "language-unavailable":
      case "voice-unavailable":
        return "選んだ声が使えません。「設定」で別の声を選んでください。";
      case "unsupported":
        return "このブラウザは音声の読み上げに対応していません。";
      default:
        return "再生できませんでした。もう一度お試しください。";
    }
  }

  function togglePlay(q) {
    if (!Speech || !Speech.supported) {
      var m = document.getElementById("audio-msg");
      if (m) m.textContent = audioErrorText("unsupported");
      return;
    }
    if (Speech.getState() === "playing") { Speech.stop(); return; }
    var plan = Speech.buildPlan({ lines: q.lines, question: q.question || null, key: q.id }, settings);
    Speech.play(plan, settings.rate);
  }

  function updatePlayUI() {
    var btn = document.getElementById("play-btn");
    if (!btn || !Speech) return;
    var playing = Speech.getState() === "playing";
    if (playing) btn.classList.add("is-playing"); else btn.classList.remove("is-playing");
    var label = btn.querySelector ? btn.querySelector(".play-label") : null;
    if (label) label.textContent = playing ? "停止（再生中）" : "音声を再生";
    btn.setAttribute("aria-label", playing ? "音声を停止する" : "音声を再生する");
    var msg = document.getElementById("audio-msg");
    if (msg) msg.textContent = (!playing && lastAudioError) ? audioErrorText(lastAudioError) : "";
  }

  var lastAudioError = null;

  /* ================= 音声の設定 ================= */

  function ensureDialog() {
    if (dialog) return dialog;
    dialog = h("dialog", { class: "settings", "aria-label": "音声の設定" });
    dialog.addEventListener("click", function (e) { if (e.target === dialog) closeSettings(); });
    document.body.appendChild(dialog);
    return dialog;
  }

  function closeSettings() {
    Speech && Speech.stop();
    if (dialog && typeof dialog.close === "function") dialog.close();
    else if (dialog) dialog.removeAttribute("open");
  }

  function voiceSelect(id, gender, current, onChange) {
    var voices = Speech.englishVoices();
    var preferred = voices.filter(function (v) { return Speech.isPreferred(v, gender); })
      .sort(function (a, b) { return Speech.prefRank(a, gender) - Speech.prefRank(b, gender); });
    var others = voices.filter(function (v) { return !Speech.isPreferred(v, gender); });

    function opt(v) {
      var o = h("option", { value: Speech.voiceKey(v), text: v.name + "（" + v.lang + "）" });
      if (Speech.voiceKey(v) === current) o.selected = true;
      return o;
    }
    var sel = h("select", { id: id }, [
      (function () {
        var o = h("option", { value: "auto", text: "自動（おすすめ・ランダム）" });
        if (current === "auto") o.selected = true;
        return o;
      })()
    ]);
    if (preferred.length) sel.appendChild(h("optgroup", { label: "おすすめ" }, preferred.map(opt)));
    if (others.length) sel.appendChild(h("optgroup", { label: "その他の英語音声" }, others.map(opt)));
    sel.addEventListener("change", function () { onChange(sel.value); });
    return sel;
  }

  function sampleVoice(gender) {
    var plan = Speech.buildPlan({
      lines: [{ speaker: "Sample", gender: gender, text: "Hello. This is a sample of the voice used in this app." }],
      question: null
    }, settings);
    Speech.play(plan, settings.rate);
  }

  function buildSettings() {
    var dlg = ensureDialog();
    var inner = h("div", { class: "dlg-in" });

    inner.appendChild(h("h2", { text: "音声の設定" }));

    if (!Speech || !Speech.supported) {
      inner.appendChild(h("p", { class: "dlg-note", text: "このブラウザは音声の読み上げに対応していません。" }));
    } else {
      [["female", "女性の声", "femaleVoice", "set-female"], ["male", "男性の声", "maleVoice", "set-male"]]
        .forEach(function (row) {
          var gender = row[0];
          var sel = voiceSelect(row[3], gender, settings[row[2]], function (val) {
            settings[row[2]] = val;
            saveSettings();
          });
          inner.appendChild(h("div", { class: "field" }, [
            h("label", { for: row[3], text: row[1] }),
            h("div", { class: "field-row" }, [
              sel,
              h("button", { class: "btn btn-secondary", type: "button", onclick: function () { sampleVoice(gender); } }, "試す")
            ])
          ]));
        });

      var count = Speech.englishVoices().length;
      inner.appendChild(h("p", { class: "dlg-note", text: count === 0
        ? "英語の音声が見つかりません。読み込み中の可能性があります。数秒待つか、ページを再読み込みしてください。"
        : "この端末で使える英語の音声：" + count + " 件。「自動」のときは、問題ごとに、おすすめの声から話者の性別に合う声がランダムに選ばれます（同じ問題の中では同じ声）。同性の2人には別の声を割り当てます。" }));
    }

    inner.appendChild(h("button", { class: "btn btn-primary btn-block dlg-close", type: "button", onclick: closeSettings }, "閉じる"));
    dlg.replaceChildren(inner);
  }

  function openSettings() {
    buildSettings();
    var dlg = ensureDialog();
    if (typeof dlg.showModal === "function") {
      if (!dlg.open) dlg.showModal();
    } else {
      dlg.setAttribute("open", "");
    }
  }

  /* ================= 起動・終了 ================= */

  function setupListeners() {
    if (listenersReady) return;
    listenersReady = true;

    liveRegion = h("div", { id: "sr-live", class: "sr-only", "aria-live": "polite" });
    document.body.appendChild(liveRegion);

    window.addEventListener("hashchange", function () {
      if (Speech) Speech.stop();
      lastAudioError = null;
      render();
    });

    if (Speech) {
      Speech.onChange(function (state, err) {
        lastAudioError = err || null;
        updatePlayUI();
      });
      Speech.onVoicesChanged(function () {
        if (dialog && dialog.open) buildSettings();
      });
    }

    // 画面を閉じたり、別のアプリに切り替えたりしたときは音声を止める
    document.addEventListener("visibilitychange", function () {
      if (document.hidden && Speech) Speech.stop();
    });
    window.addEventListener("pagehide", function () { if (Speech) Speech.stop(); });
  }

  // 問題データ(window.LISTENUP_LEVELS)は、このファイルより先に読み込む（index.html の順番）。
  function start() {
    setupListeners();
    dataInfo = validateData(window.LISTENUP_LEVELS);
    loadSaved();
    render();
  }

  start();
})();
