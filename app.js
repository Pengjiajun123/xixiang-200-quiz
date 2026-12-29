(function () {
  "use strict";

  const STORAGE_KEY = "xixiang_200_quiz_state_v1";
  const LETTERS = ["A", "B", "C", "D"];
  const ALL_QUESTIONS = window.QUIZ_QUESTIONS || [];
  const CHAPTERS = window.QUIZ_CHAPTERS || [];

  const state = {
    answers: {},     // { [id]: "A"|"B"|"C"|"D" }
    wrongBook: {},   // { [id]: true } — persistent错题本 until manually removed or full reset
    starred: {},     // { [id]: true }
    filterStatus: "all",     // "all" | "unanswered" | "wrong" | "correct" | "starred"
    filterChapter: "ALL",    // "ALL" | chapterKey
    searchQuery: "",
    viewMode: "single",      // "single" | "list"
    reciteMode: false,
    shuffled: false,
    shuffledIds: [],
    currentIndex: 0,
    autoNext: false,
  };

  let autoNextTimer = null;

  // Load persisted state
  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const saved = JSON.parse(raw);
      if (saved && typeof saved === "object") {
        state.answers = saved.answers || {};
        state.wrongBook = saved.wrongBook || {};
        state.starred = saved.starred || {};
        state.currentIndex = Number.isInteger(saved.currentIndex) ? saved.currentIndex : 0;
        state.autoNext = Boolean(saved.autoNext);
      }
    } catch (_) {
      // Ignore malformed storage
    }
  }

  function saveState() {
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          answers: state.answers,
          wrongBook: state.wrongBook,
          starred: state.starred,
          currentIndex: state.currentIndex,
          autoNext: state.autoNext,
        })
      );
    } catch (_) {
      // Ignore quota errors
    }
  }

  // DOM elements
  const els = {
    statAnswered: document.getElementById("statAnswered"),
    statCorrect: document.getElementById("statCorrect"),
    statWrong: document.getElementById("statWrong"),
    statRate: document.getElementById("statRate"),
    progressFill: document.getElementById("progressFill"),
    cntAll: document.getElementById("cntAll"),
    cntUnanswered: document.getElementById("cntUnanswered"),
    cntWrong: document.getElementById("cntWrong"),
    cntCorrect: document.getElementById("cntCorrect"),
    cntStarred: document.getElementById("cntStarred"),
    statusTabs: document.getElementById("statusTabs"),
    chapterSelect: document.getElementById("chapterSelect"),
    searchInput: document.getElementById("searchInput"),
    modeSingleBtn: document.getElementById("modeSingleBtn"),
    modeListBtn: document.getElementById("modeListBtn"),
    toggleReciteBtn: document.getElementById("toggleReciteBtn"),
    toggleShuffleBtn: document.getElementById("toggleShuffleBtn"),
    autoNextChk: document.getElementById("autoNextChk"),
    resetBtn: document.getElementById("resetBtn"),
    quizStage: document.getElementById("quizStage"),
    sheetGrid: document.getElementById("sheetGrid"),
    sheetCountText: document.getElementById("sheetCountText"),
    resetModal: document.getElementById("resetModal"),
    cancelResetBtn: document.getElementById("cancelResetBtn"),
    clearAnswersOnlyBtn: document.getElementById("clearAnswersOnlyBtn"),
    clearAllBtn: document.getElementById("clearAllBtn"),
  };

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function populateChapters() {
    const frag = document.createDocumentFragment();
    CHAPTERS.forEach((ch) => {
      const opt = document.createElement("option");
      opt.value = ch.key;
      opt.textContent = `${ch.title}（${ch.count}题）`;
      frag.appendChild(opt);
    });
    els.chapterSelect.appendChild(frag);
  }

  function getFilteredQuestions() {
    let list = ALL_QUESTIONS;

    if (state.shuffled && state.shuffledIds.length === ALL_QUESTIONS.length) {
      const byId = new Map(ALL_QUESTIONS.map((q) => [q.id, q]));
      list = state.shuffledIds.map((id) => byId.get(id)).filter(Boolean);
    }

    if (state.filterChapter !== "ALL") {
      list = list.filter((q) => q.chapterKey === state.filterChapter);
    }

    const qStr = state.searchQuery.trim().toLowerCase();
    if (qStr) {
      list = list.filter((q) => {
        const hay = (
          q.stem +
          " " +
          q.options.join(" ") +
          " " +
          q.explanation +
          " " +
          q.chapterTitle
        ).toLowerCase();
        return hay.includes(qStr);
      });
    }

    if (state.filterStatus === "unanswered") {
      list = list.filter((q) => !state.answers[q.id]);
    } else if (state.filterStatus === "wrong") {
      list = list.filter((q) => Boolean(state.wrongBook[q.id]));
    } else if (state.filterStatus === "correct") {
      list = list.filter((q) => state.answers[q.id] && state.answers[q.id] === q.answer);
    } else if (state.filterStatus === "starred") {
      list = list.filter((q) => Boolean(state.starred[q.id]));
    }

    return list;
  }

  function updateGlobalStats() {
    const total = ALL_QUESTIONS.length;
    let answered = 0;
    let correct = 0;
    let wrongNow = 0;

    ALL_QUESTIONS.forEach((q) => {
      const chosen = state.answers[q.id];
      if (chosen) {
        answered++;
        if (chosen === q.answer) correct++;
        else wrongNow++;
      }
    });

    const wrongBookCount = Object.keys(state.wrongBook).length;
    const starredCount = Object.keys(state.starred).length;

    els.statAnswered.textContent = `${answered} / ${total}`;
    els.statCorrect.textContent = String(correct);
    els.statWrong.textContent = String(wrongNow);
    els.statRate.textContent = answered > 0 ? `${Math.round((correct / answered) * 100)}%` : "--%";
    els.progressFill.style.width = `${total > 0 ? (answered / total) * 100 : 0}%`;

    els.cntAll.textContent = String(total);
    els.cntUnanswered.textContent = String(total - answered);
    els.cntWrong.textContent = String(wrongBookCount);
    els.cntCorrect.textContent = String(correct);
    els.cntStarred.textContent = String(starredCount);
  }

  function buildQuestionCardHtml(q, indexInList, totalInList, includeNavFooter) {
    const userChoice = state.answers[q.id] || null;
    const isAnswered = Boolean(userChoice);
    const showAnalysis = isAnswered || state.reciteMode;
    const isStarred = Boolean(state.starred[q.id]);
    const inWrongBook = Boolean(state.wrongBook[q.id]);

    const optionsHtml = q.options
      .map((optText, idx) => {
        const letter = LETTERS[idx];
        let cls = "opt-btn";
        let tagHtml = "";

        if (isAnswered) {
          if (letter === q.answer) {
            cls += " is-correct";
            tagHtml =
              userChoice === letter
                ? `<span class="opt-tag">✓ 回答正确</span>`
                : `<span class="opt-tag">✓ 正确答案</span>`;
          } else if (letter === userChoice) {
            cls += " is-wrong";
            tagHtml = `<span class="opt-tag">✗ 你的选择</span>`;
          } else {
            cls += " is-dimmed";
          }
        } else if (state.reciteMode && letter === q.answer) {
          cls += " is-correct";
          tagHtml = `<span class="opt-tag">✓ 正确答案</span>`;
        }

        const disabledAttr = isAnswered ? "disabled" : "";
        return `
          <button
            type="button"
            class="${cls}"
            data-action="pick"
            data-qid="${q.id}"
            data-choice="${letter}"
            ${disabledAttr}
          >
            <span class="opt-left">
              <span class="opt-key">${letter}</span>
              <span class="opt-text">${escapeHtml(optText)}</span>
            </span>
            ${tagHtml}
          </button>
        `;
      })
      .join("");

    let analysisHtml = "";
    if (showAnalysis) {
      const correctIdx = LETTERS.indexOf(q.answer);
      const correctFullText = `${q.answer}. ${q.options[correctIdx]}`;

      let bannerCls = "analysis-banner ";
      let bannerText = "";
      if (isAnswered) {
        if (userChoice === q.answer) {
          bannerCls += "banner-ok";
          bannerText = `✓ 回答正确！正确答案是 ${q.answer}`;
        } else {
          bannerCls += "banner-err";
          bannerText = `✗ 回答错误！你选了 ${userChoice}，正确答案是 ${q.answer}`;
        }
      } else {
        bannerCls += "banner-recite";
        bannerText = `背题模式 · 正确答案：${q.answer}`;
      }

      const tipHtml = q.tip
        ? `<div class="tip-callout"><strong>【易混考点对比速记】</strong>${escapeHtml(q.tip)}</div>`
        : "";

      const removeWrongBtn = inWrongBook
        ? `<button type="button" class="tool-btn" data-action="remove-wrong" data-qid="${q.id}">已入错题本 · 点击移出</button>`
        : "";

      const redoBtn = isAnswered
        ? `<button type="button" class="tool-btn" data-action="redo" data-qid="${q.id}">重做本题</button>`
        : "";

      analysisHtml = `
        <div class="analysis-box">
          <div class="${bannerCls}">
            <span>${bannerText}</span>
            <span>题号 #${q.id}</span>
          </div>
          <div class="analysis-body">
            <div class="analysis-row">
              <span class="analysis-label">【标准答案】</span>${escapeHtml(correctFullText)}
            </div>
            <div class="analysis-row">
              <span class="analysis-label">【教材出处】</span>《习近平新时代中国特色社会主义思想概论》 · ${escapeHtml(q.chapterTitle)}（${escapeHtml(q.sectionRef)}）
            </div>
            <div class="analysis-row">
              <span class="analysis-label">【答案解析】</span>${escapeHtml(q.explanation)}
            </div>
            ${tipHtml}
            <div class="analysis-actions">
              ${redoBtn}
              ${removeWrongBtn}
            </div>
          </div>
        </div>
      `;
    }

    let navFooterHtml = "";
    if (includeNavFooter) {
      const prevDisabled = indexInList <= 0 ? "disabled" : "";
      const nextDisabled = indexInList >= totalInList - 1 ? "disabled" : "";
      navFooterHtml = `
        <div class="nav-footer">
          <button type="button" class="nav-btn" data-action="prev" ${prevDisabled}>← 上一题</button>
          <span class="nav-pos">当前筛选进度：${indexInList + 1} / ${totalInList}</span>
          <button type="button" class="nav-btn nav-btn-primary" data-action="next" ${nextDisabled}>下一题 →</button>
        </div>
      `;
    }

    return `
      <article class="q-card" id="q-card-${q.id}">
        <div class="q-meta">
          <div class="q-badges">
            <span class="badge-num">第 ${q.id} 题</span>
            <span class="badge-chapter">${escapeHtml(q.chapterTitle)}</span>
          </div>
          <div class="q-tools">
            ${
              isAnswered
                ? `<button type="button" class="tool-btn" data-action="redo" data-qid="${q.id}">重做</button>`
                : ""
            }
            <button
              type="button"
              class="tool-btn ${isStarred ? "starred" : ""}"
              data-action="star"
              data-qid="${q.id}"
            >
              ${isStarred ? "★ 已收藏" : "☆ 收藏"}
            </button>
          </div>
        </div>
        <h3 class="q-stem">${q.id}. ${escapeHtml(q.stem)}</h3>
        <div class="options-list">
          ${optionsHtml}
        </div>
        ${analysisHtml}
        ${navFooterHtml}
      </article>
    `;
  }

  function renderAnswerSheet(filtered) {
    els.sheetCountText.textContent = `当前列表 ${filtered.length} 题`;
    const activeQ = filtered[state.currentIndex];
    const html = filtered
      .map((q, idx) => {
        const chosen = state.answers[q.id];
        let cls = "sheet-cell";
        if (chosen) {
          cls += chosen === q.answer ? " cell-ok" : " cell-err";
        }
        if (state.viewMode === "single" && activeQ && activeQ.id === q.id) {
          cls += " cell-current";
        }
        return `<button type="button" class="${cls}" data-idx="${idx}" data-qid="${q.id}">${q.id}</button>`;
      })
      .join("");
    els.sheetGrid.innerHTML = html;
  }

  function render() {
    updateGlobalStats();
    const filtered = getFilteredQuestions();

    if (state.currentIndex >= filtered.length) {
      state.currentIndex = Math.max(0, filtered.length - 1);
    }

    renderAnswerSheet(filtered);

    if (filtered.length === 0) {
      const msgMap = {
        wrong: "当前错题本为空，继续保持！",
        unanswered: "当前筛选范围内的题目已全部作答完毕！",
        correct: "当前筛选范围内还没有已答对的题目。",
        starred: "你还没有收藏任何题目，点击题目右上角“☆ 收藏”即可加入。",
        all: "没有找到匹配该筛选条件的题目。",
      };
      els.quizStage.innerHTML = `
        <div class="empty-card">
          <h3>暂无题目</h3>
          <p>${msgMap[state.filterStatus] || msgMap.all}</p>
        </div>
      `;
      return;
    }

    if (state.viewMode === "single") {
      const q = filtered[state.currentIndex];
      els.quizStage.innerHTML = buildQuestionCardHtml(q, state.currentIndex, filtered.length, true);
    } else {
      els.quizStage.innerHTML = filtered
        .map((q, idx) => buildQuestionCardHtml(q, idx, filtered.length, false))
        .join("");
    }
  }

  function pickAnswer(qid, letter) {
    if (autoNextTimer) {
      clearTimeout(autoNextTimer);
      autoNextTimer = null;
    }
    const q = ALL_QUESTIONS.find((item) => item.id === qid);
    if (!q) return;
    if (state.answers[qid]) return; // Already answered until Redo is clicked

    state.answers[qid] = letter;
    const isRight = letter === q.answer;
    if (!isRight) {
      state.wrongBook[qid] = true;
    }
    saveState();

    if (state.viewMode === "list") {
      // Update only this question card in place so scroll position never jumps
      updateGlobalStats();
      const filtered = getFilteredQuestions();
      renderAnswerSheet(filtered);
      const cardEl = document.getElementById(`q-card-${qid}`);
      if (cardEl) {
        const idx = filtered.findIndex((item) => item.id === qid);
        cardEl.outerHTML = buildQuestionCardHtml(q, idx, filtered.length, false);
      } else {
        render();
      }
      return;
    }

    render();

    if (isRight && state.autoNext && state.viewMode === "single") {
      autoNextTimer = setTimeout(() => {
        const filtered = getFilteredQuestions();
        if (state.currentIndex < filtered.length - 1) {
          state.currentIndex++;
          saveState();
          render();
        }
      }, 700);
    }
  }

  function redoQuestion(qid) {
    delete state.answers[qid];
    saveState();
    if (state.viewMode === "list") {
      const q = ALL_QUESTIONS.find((item) => item.id === qid);
      const cardEl = document.getElementById(`q-card-${qid}`);
      updateGlobalStats();
      const filtered = getFilteredQuestions();
      renderAnswerSheet(filtered);
      if (q && cardEl) {
        const idx = filtered.findIndex((item) => item.id === qid);
        if (idx !== -1) {
          cardEl.outerHTML = buildQuestionCardHtml(q, idx, filtered.length, false);
          return;
        }
      }
    }
    render();
  }

  function toggleStar(qid) {
    if (state.starred[qid]) delete state.starred[qid];
    else state.starred[qid] = true;
    saveState();
    if (state.viewMode === "list" && state.filterStatus !== "starred") {
      const q = ALL_QUESTIONS.find((item) => item.id === qid);
      const cardEl = document.getElementById(`q-card-${qid}`);
      updateGlobalStats();
      const filtered = getFilteredQuestions();
      if (q && cardEl) {
        const idx = filtered.findIndex((item) => item.id === qid);
        cardEl.outerHTML = buildQuestionCardHtml(q, idx, filtered.length, false);
        return;
      }
    }
    render();
  }

  function removeFromWrongBook(qid) {
    delete state.wrongBook[qid];
    saveState();
    render();
  }

  // Event delegation on quizStage
  els.quizStage.addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-action]");
    if (!btn) return;
    const action = btn.dataset.action;
    const qid = Number(btn.dataset.qid);

    if (action === "pick") {
      pickAnswer(qid, btn.dataset.choice);
    } else if (action === "redo") {
      redoQuestion(qid);
    } else if (action === "star") {
      toggleStar(qid);
    } else if (action === "remove-wrong") {
      removeFromWrongBook(qid);
    } else if (action === "prev") {
      if (state.currentIndex > 0) {
        state.currentIndex--;
        saveState();
        render();
        window.scrollTo({ top: 0, behavior: "smooth" });
      }
    } else if (action === "next") {
      const filtered = getFilteredQuestions();
      if (state.currentIndex < filtered.length - 1) {
        state.currentIndex++;
        saveState();
        render();
        window.scrollTo({ top: 0, behavior: "smooth" });
      }
    }
  });

  // Answer sheet click
  els.sheetGrid.addEventListener("click", (e) => {
    const cell = e.target.closest(".sheet-cell");
    if (!cell) return;
    const idx = Number(cell.dataset.idx);
    const qid = Number(cell.dataset.qid);
    if (state.viewMode === "single") {
      state.currentIndex = idx;
      saveState();
      render();
      window.scrollTo({ top: 0, behavior: "smooth" });
    } else {
      const target = document.getElementById(`q-card-${qid}`);
      if (target) {
        target.scrollIntoView({ behavior: "smooth", block: "start" });
      }
    }
  });

  // Filter status tabs
  els.statusTabs.addEventListener("click", (e) => {
    const tab = e.target.closest(".tab-btn");
    if (!tab) return;
    els.statusTabs.querySelectorAll(".tab-btn").forEach((b) => b.classList.remove("active"));
    tab.classList.add("active");
    state.filterStatus = tab.dataset.filter;
    state.currentIndex = 0;
    render();
  });

  // Chapter filter & Search
  els.chapterSelect.addEventListener("change", () => {
    state.filterChapter = els.chapterSelect.value;
    state.currentIndex = 0;
    render();
  });

  els.searchInput.addEventListener("input", () => {
    state.searchQuery = els.searchInput.value;
    state.currentIndex = 0;
    render();
  });

  // View mode switch
  els.modeSingleBtn.addEventListener("click", () => {
    state.viewMode = "single";
    els.modeSingleBtn.classList.add("active");
    els.modeListBtn.classList.remove("active");
    render();
  });

  els.modeListBtn.addEventListener("click", () => {
    state.viewMode = "list";
    els.modeListBtn.classList.add("active");
    els.modeSingleBtn.classList.remove("active");
    render();
  });

  // Recite mode
  els.toggleReciteBtn.addEventListener("click", () => {
    state.reciteMode = !state.reciteMode;
    els.toggleReciteBtn.textContent = `背题模式：${state.reciteMode ? "开" : "关"}`;
    els.toggleReciteBtn.classList.toggle("is-on", state.reciteMode);
    render();
  });

  // Shuffle mode
  els.toggleShuffleBtn.addEventListener("click", () => {
    state.shuffled = !state.shuffled;
    if (state.shuffled) {
      const ids = ALL_QUESTIONS.map((q) => q.id);
      for (let i = ids.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        const tmp = ids[i];
        ids[i] = ids[j];
        ids[j] = tmp;
      }
      state.shuffledIds = ids;
    }
    state.currentIndex = 0;
    els.toggleShuffleBtn.textContent = `乱序：${state.shuffled ? "开" : "关"}`;
    els.toggleShuffleBtn.classList.toggle("is-on", state.shuffled);
    render();
  });

  // Auto-next checkbox
  els.autoNextChk.addEventListener("change", () => {
    state.autoNext = els.autoNextChk.checked;
    saveState();
  });

  // Reset modal
  els.resetBtn.addEventListener("click", () => {
    els.resetModal.classList.remove("hidden");
  });

  els.cancelResetBtn.addEventListener("click", () => {
    els.resetModal.classList.add("hidden");
  });

  els.clearAnswersOnlyBtn.addEventListener("click", () => {
    state.answers = {};
    state.currentIndex = 0;
    saveState();
    els.resetModal.classList.add("hidden");
    render();
  });

  els.clearAllBtn.addEventListener("click", () => {
    state.answers = {};
    state.wrongBook = {};
    state.starred = {};
    state.currentIndex = 0;
    saveState();
    els.resetModal.classList.add("hidden");
    render();
  });

  // Keyboard shortcuts in Single mode
  document.addEventListener("keydown", (e) => {
    if (state.viewMode !== "single") return;
    if (!els.resetModal.classList.contains("hidden")) return;
    const tag = (e.target && e.target.tagName) || "";
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;

    const filtered = getFilteredQuestions();
    const q = filtered[state.currentIndex];
    if (!q) return;

    const key = e.key.toUpperCase();
    const keyMap = { "1": "A", "2": "B", "3": "C", "4": "D", A: "A", B: "B", C: "C", D: "D" };

    if (keyMap[key]) {
      e.preventDefault();
      pickAnswer(q.id, keyMap[key]);
    } else if (e.key === "ArrowLeft") {
      if (state.currentIndex > 0) {
        e.preventDefault();
        state.currentIndex--;
        saveState();
        render();
      }
    } else if (e.key === "ArrowRight" || (e.key === "Enter" && state.answers[q.id])) {
      if (state.currentIndex < filtered.length - 1) {
        e.preventDefault();
        state.currentIndex++;
        saveState();
        render();
      }
    } else if (key === "R") {
      e.preventDefault();
      redoQuestion(q.id);
    } else if (key === "S") {
      e.preventDefault();
      toggleStar(q.id);
    }
  });

  // Initialize
  loadState();
  els.autoNextChk.checked = state.autoNext;
  populateChapters();
  render();
})();
