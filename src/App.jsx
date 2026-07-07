import subjects from "./subjects";
import "./App.css";
import { useEffect, useMemo, useRef, useState } from "react";
import Papa from "papaparse";
import ReactMarkdown from "react-markdown";

/**
 * =====================
 * App.js v8 + Random Session Fix
 * - 기존 구조/기능 유지
 * - 랜덤 모드만 "고정된 시험 순서" 방식으로 수정
 * - 앱 종료/복귀 후에도 랜덤 순서 유지
 * - 이전 -> 다음 시 새 랜덤 문제로 바뀌지 않음
 * =====================
 */

const PROGRESS_KEY = "jos_progress_v6";
const LEARNING_MODE_KEY = "jos_learning_mode_v1";

// 두문자퀴즈: 한 세트에 보여줄 카드 개수
const ACRONYM_PAGE_SIZE = 32;

// 메인화면에 "오디오모드로 시작" 버튼을 보여줄지 여부
// (기능은 그대로 두고 버튼만 숨김 — 나중에 true로 바꾸면 다시 노출됨)
const SHOW_AUDIO_MODE_BUTTON = false;

// =====================
// SM-2 간격반복 시스템
// =====================
const SM2_KEY = "jos_sm2_v1";
function loadSM2() {
  try {
    const raw = localStorage.getItem(SM2_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch { return {}; }
}
function saveSM2(data) {
  try { localStorage.setItem(SM2_KEY, JSON.stringify(data)); } catch {}
}

// quality: 0=몰랐음, 3=헷갈림, 5=알았음
function sm2Update(card, quality) {
  let { interval = 1, repetitions = 0, easeFactor = 2.5 } = card || {};
  if (quality < 3) {
    repetitions = 0;
    interval = 1;
  } else {
    if (repetitions === 0) interval = 1;
    else if (repetitions === 1) interval = 6;
    else interval = Math.round(interval * easeFactor);
    repetitions += 1;
  }
  easeFactor = Math.max(1.3, easeFactor + 0.1 - (5 - quality) * (0.08 + (5 - quality) * 0.02));
  const nextDueDate = Date.now() + interval * 24 * 60 * 60 * 1000;
  return { interval, repetitions, easeFactor, nextDue: nextDueDate };
}

function makeSM2Key(p) {
  if (!p) return "";
  return `${p.subjectId}|${(p.question || "").slice(0, 60)}`;
}

/* --- Helper Functions --- */
function saveProgress(data) {
  try {
    localStorage.setItem(PROGRESS_KEY, JSON.stringify({ ...data, ts: Date.now() }));
  } catch {}
}
function loadProgress() {
  try {
    const raw = localStorage.getItem(PROGRESS_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}
function loadLearningMode() {
  try {
    const raw = localStorage.getItem(LEARNING_MODE_KEY);
    if (raw == null) return false;
    return raw === "true";
  } catch {
    return false;
  }
}
function saveLearningMode(v) {
  try {
    localStorage.setItem(LEARNING_MODE_KEY, String(!!v));
  } catch {}
}

// 오디오 관련 상수
const AUDIO_PLAYLISTS_KEY = "audioPlaylists_v1";
const AUDIO_REPEAT_KEY = "audioRepeat_v1";
const AUDIO_ORDER_KEY = "audioOrder_v1";
const AUDIO_PLAYLIST_SEL_KEY = "audioPlaylistSel_v1";

const loadAudioPlaylists = () => {
  try {
    const raw = localStorage.getItem(AUDIO_PLAYLISTS_KEY);
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
};
const saveAudioPlaylists = (arr) => {
  try {
    localStorage.setItem(AUDIO_PLAYLISTS_KEY, JSON.stringify(arr));
  } catch {}
};

function App() {
  // ============================================================
  // [STEP 1] State 선언
  // ============================================================

  // 1. 기본 UI 및 데이터
  const [page, setPage] = useState("select");
  const [selectedSubjects, setSelectedSubjects] = useState([]);
  const [problems, setProblems] = useState([]);
  const [problem, setProblem] = useState(null);
  const [mode, setMode] = useState("random");
  const [currentIndex, setCurrentIndex] = useState(0);
  const [history, setHistory] = useState([]);

  // 랜덤 고정 시험 세션
  const [randomOrder, setRandomOrder] = useState([]);
  const [randomCursor, setRandomCursor] = useState(0);

  // 기존 UI 호환용(남은 문제 표시)
  const [randomBag, setRandomBag] = useState([]);

  // 2. 화면 표시 옵션
  const [showHint, setShowHint] = useState(false);
  const [showAnswer, setShowAnswer] = useState(false);
  const [showNote, setShowNote] = useState(false);
  const [showAllOnce, setShowAllOnce] = useState(false); // 1회성 정답보기
  const [noteText, setNoteText] = useState("");
  const [learningMode, setLearningMode] = useState(() => loadLearningMode());

  // 3. 저장/북마크

  // 4. 스타일
  const [styleOpen, setStyleOpen] = useState(false);
  const [darkMode, setDarkMode] = useState(false);
  const [fontSize, setFontSize] = useState(16);
  const [baseWeight, setBaseWeight] = useState(400);
  const [boldWeight, setBoldWeight] = useState(800);

  const [lineHeightPx, setLineHeightPx] = useState(() => {
    try {
      const v = localStorage.getItem("lineHeightPx");
      if (v != null) return Number(v) || 24;
      const old = localStorage.getItem("lineHeight");
      const fs = Number(localStorage.getItem("fontSize")) || 16;
      const mult = Number(old);
      if (old != null && Number.isFinite(mult) && mult > 0) return Math.round(fs * mult);
      return 24;
    } catch {
      return 24;
    }
  });

  // 5. 네비게이션 & 팝업
  const [lastQuizProblem, setLastQuizProblem] = useState(null);
  const [jumpOpen, setJumpOpen] = useState(false);
  const [jumpTarget, setJumpTarget] = useState("quiz"); // "quiz" | "audio"
  const [jumpIndex, setJumpIndex] = useState(0);
  const [jumpNumberText, setJumpNumberText] = useState("");
  const [jumpQuery, setJumpQuery] = useState("");

  // 6. 오디오 모드 상태
  const [audioModeOrder, setAudioModeOrder] = useState(() => {
    try {
      return localStorage.getItem(AUDIO_ORDER_KEY) === "sequential" ? "sequential" : "random";
    } catch {
      return "random";
    }
  });
  const [audioRepeatCount, setAudioRepeatCount] = useState(() => {
    try {
      return Number(localStorage.getItem(AUDIO_REPEAT_KEY)) || 3;
    } catch {
      return 3;
    }
  });
  const [audioModePlaylists, setAudioModePlaylists] = useState(() => loadAudioPlaylists());
  const [audioModePlaylistSel, setAudioModePlaylistSel] = useState(() => {
    try {
      return localStorage.getItem(AUDIO_PLAYLIST_SEL_KEY) || "all";
    } catch {
      return "all";
    }
  });

  const [audioQueue, setAudioQueue] = useState([]);
  const [audioQueueIndex, setAudioQueueIndex] = useState(0);
  const [audioModeProblem, setAudioModeProblem] = useState(null);
  const [audioModeRunning, setAudioModeRunning] = useState(false);
  const [audioRepeatDone, setAudioRepeatDone] = useState(0);
  const [audioExitOpen, setAudioExitOpen] = useState(false);

  // 7. 오디오 플레이어 상태
  const [audioLoop, setAudioLoop] = useState(false); // 1곡 무한 반복
  const [audioPlaying, setAudioPlaying] = useState(false);
  const [audioError, setAudioError] = useState("");

  // 8. 재생목록 팝업 및 관리자 상태 (NEW)
  const [addToPlaylistOpen, setAddToPlaylistOpen] = useState(false);
  const [targetProblemForPlaylist, setTargetProblemForPlaylist] = useState(null);
  const [managerOpen, setManagerOpen] = useState(false); // 목록 관리자 모달
  const [managerViewId, setManagerViewId] = useState(null); // 관리자에서 상세조회 중인 ID

  // 9. 두문자퀴즈 상태 (낱말카드형 8개 그리드)
  const [acronymProblems, setAcronymProblems] = useState([]); // 이번 세션에서 로드된 전체 문제
  const [acronymOrder, setAcronymOrder] = useState([]); // 표시 순서(랜덤 고정 or 순차 인덱스)
  const [acronymSetIndex, setAcronymSetIndex] = useState(0); // 현재 세트(8개 묶음) 인덱스
  const [acronymRevealed, setAcronymRevealed] = useState(() => new Map()); // key -> 단계(0=문제, 1=힌트, 2=정답)

  const [hydrated, setHydrated] = useState(false);

  // =====================
  // SM-2 / 오답세션 상태
  // =====================
  const [sm2Data, setSm2Data] = useState(() => loadSM2());
  const [sessionWrongs, setSessionWrongs] = useState([]); // 이번 세션 오답 목록
  const [reviewMode, setReviewMode] = useState(false);    // 오답 재학습 모드 중?
  const [reviewQueue, setReviewQueue] = useState([]);     // 오답 재학습 큐
  const [reviewIndex, setReviewIndex] = useState(0);
  const [sessionStats, setSessionStats] = useState({ easy: 0, hard: 0, again: 0 });
  const [showSessionEnd, setShowSessionEnd] = useState(false); // 세션 종료 화면

  // ============================================================
  // [STEP 2] Refs 선언
  // ============================================================

  const backHandlingRef = useRef(false);
  const goPrevByHistoryRef = useRef(null);

  const modeRef = useRef(mode);
  const problemsRef = useRef(problems);
  const currentIndexRef = useRef(currentIndex);
  const historyRef = useRef(history);
  const randomBagRef = useRef(randomBag);
  const randomOrderRef = useRef(randomOrder);
  const randomCursorRef = useRef(randomCursor);
  const pageRef = useRef(page);
  const lastQuizProblemRef = useRef(lastQuizProblem);
  const learningModeRef = useRef(learningMode);
  const selectedSubjectsRef = useRef(selectedSubjects);

  const audioQueueRef = useRef(audioQueue);
  const audioQueueIndexRef = useRef(audioQueueIndex);
  const audioModeOrderRef = useRef(audioModeOrder);
  const audioModeRunningRef = useRef(audioModeRunning);
  const audioModePlaylistsRef = useRef(audioModePlaylists);
  const audioModePlaylistSelRef = useRef(audioModePlaylistSel);
  const audioModeProblemRef = useRef(audioModeProblem);
  const audioRepeatDoneRef = useRef(audioRepeatDone);
  const audioRepeatCountRef = useRef(audioRepeatCount);

  const acronymProblemsRef = useRef(acronymProblems);
  const acronymOrderRef = useRef(acronymOrder);
  const acronymSetIndexRef = useRef(acronymSetIndex);

  const audioRef = useRef(null);

  const audioUnlockedRef = useRef(false);
  const audioUnlockingRef = useRef(false);

  const ensureAudioUnlocked = async () => {
    const el = audioRef.current;
    if (!el) return false;
    if (audioUnlockedRef.current) return true;
    if (audioUnlockingRef.current) return false;
    audioUnlockingRef.current = true;
    try {
      const prevMuted = el.muted;
      const prevVol = el.volume;
      try {
        el.muted = true;
        el.volume = 0;
        el.playsInline = true;
      } catch {}
      try {
        const p = el.play();
        if (p && typeof p.then === "function") await p;
      } catch {}
      try {
        el.pause();
      } catch {}
      try {
        el.currentTime = 0;
      } catch {}
      try {
        el.muted = prevMuted;
        el.volume = prevVol;
      } catch {}
      audioUnlockedRef.current = true;
      return true;
    } finally {
      audioUnlockingRef.current = false;
    }
  };

  useEffect(() => {
    const handler = () => {
      ensureAudioUnlocked();
    };
    window.addEventListener("pointerdown", handler, { passive: true });
    window.addEventListener("touchend", handler, { passive: true });
    return () => {
      window.removeEventListener("pointerdown", handler);
      window.removeEventListener("touchend", handler);
    };
  }, []);

  const styleWrapRef = useRef(null);

  const touchStartXRef = useRef(null);
  const touchStartYRef = useRef(null);
  const touchStartTRef = useRef(null);
  const audioTouchStartXRef = useRef(null);
  const audioTouchStartYRef = useRef(null);
  const audioTouchStartTRef = useRef(null);
  const acronymTouchStartXRef = useRef(null);
  const acronymTouchStartYRef = useRef(null);
  const acronymTouchStartTRef = useRef(null);

  // ============================================================
  // [STEP 3] useEffect (동기화)
  // ============================================================

  useEffect(() => {
    modeRef.current = mode;
  }, [mode]);
  useEffect(() => {
    problemsRef.current = problems;
  }, [problems]);
  useEffect(() => {
    currentIndexRef.current = currentIndex;
  }, [currentIndex]);
  useEffect(() => {
    historyRef.current = history;
  }, [history]);
  useEffect(() => {
    randomBagRef.current = randomBag;
  }, [randomBag]);
  useEffect(() => {
    randomOrderRef.current = randomOrder;
  }, [randomOrder]);
  useEffect(() => {
    randomCursorRef.current = randomCursor;
  }, [randomCursor]);
  useEffect(() => {
    pageRef.current = page;
  }, [page]);
  useEffect(() => {
    lastQuizProblemRef.current = lastQuizProblem;
  }, [lastQuizProblem]);
  useEffect(() => {
    learningModeRef.current = learningMode;
    saveLearningMode(learningMode);
  }, [learningMode]);
  useEffect(() => {
    selectedSubjectsRef.current = selectedSubjects;
  }, [selectedSubjects]);

  useEffect(() => {
    audioQueueRef.current = audioQueue;
  }, [audioQueue]);
  useEffect(() => {
    audioQueueIndexRef.current = audioQueueIndex;
  }, [audioQueueIndex]);
  useEffect(() => {
    audioModeOrderRef.current = audioModeOrder;
  }, [audioModeOrder]);
  useEffect(() => {
    audioModeRunningRef.current = audioModeRunning;
  }, [audioModeRunning]);
  useEffect(() => {
    audioModeProblemRef.current = audioModeProblem;
  }, [audioModeProblem]);
  useEffect(() => {
    audioRepeatDoneRef.current = audioRepeatDone;
  }, [audioRepeatDone]);
  useEffect(() => {
    audioRepeatCountRef.current = audioRepeatCount;
  }, [audioRepeatCount]);
  useEffect(() => {
    acronymProblemsRef.current = acronymProblems;
  }, [acronymProblems]);
  useEffect(() => {
    acronymOrderRef.current = acronymOrder;
  }, [acronymOrder]);
  useEffect(() => {
    acronymSetIndexRef.current = acronymSetIndex;
  }, [acronymSetIndex]);
  useEffect(() => {
    audioModePlaylistsRef.current = audioModePlaylists;
    saveAudioPlaylists(audioModePlaylists);
  }, [audioModePlaylists]);
  useEffect(() => {
    audioModePlaylistSelRef.current = audioModePlaylistSel;
  }, [audioModePlaylistSel]);
  useEffect(() => {
    try {
      localStorage.setItem(AUDIO_REPEAT_KEY, String(audioRepeatCount));
    } catch {}
  }, [audioRepeatCount]);
  useEffect(() => {
    try {
      localStorage.setItem(AUDIO_ORDER_KEY, audioModeOrder);
    } catch {}
  }, [audioModeOrder]);
  useEffect(() => {
    try {
      localStorage.setItem(AUDIO_PLAYLIST_SEL_KEY, audioModePlaylistSel);
    } catch {}
  }, [audioModePlaylistSel]);

  // ============================================================
  // [STEP 4] Core Logic
  // ============================================================

  // --- Random Session Helpers ---
  const shuffleIndices = (arr) => {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  };

  const makeFixedRandomOrder = (n) => {
    if (!n || n <= 0) return [];
    return shuffleIndices(Array.from({ length: n }, (_, i) => i));
  };

  const buildRandomBagFromSession = (order, cursor) => {
    if (!Array.isArray(order) || !order.length) return [];
    const safeCursor = Math.max(0, Math.min(Number(cursor) || 0, order.length - 1));
    return order.slice(safeCursor + 1);
  };

  const isValidRandomOrder = (order, length) => {
    if (!Array.isArray(order) || order.length !== length) return false;
    const s = new Set(order);
    if (s.size !== length) return false;
    for (let i = 0; i < length; i++) {
      if (!s.has(i)) return false;
    }
    return true;
  };

  const reconstructHistoryFromRandomSession = (all, order, cursor) => {
    if (!Array.isArray(all) || !Array.isArray(order) || !order.length) return [];
    const safeCursor = Math.max(0, Math.min(Number(cursor) || 0, order.length - 1));
    return order.slice(0, safeCursor).map((idx) => all[idx]).filter(Boolean);
  };

  const applyRandomSession = (all, order, cursor) => {
    const safeCursor = Math.max(0, Math.min(Number(cursor) || 0, Math.max(0, order.length - 1)));
    const nextProblemObj = all[order[safeCursor]] || all[0] || null;
    const nextHistory = reconstructHistoryFromRandomSession(all, order, safeCursor);
    const nextBag = buildRandomBagFromSession(order, safeCursor);

    setRandomOrder(order);
    setRandomCursor(safeCursor);
    randomOrderRef.current = order;
    randomCursorRef.current = safeCursor;

    setHistory(nextHistory);
    setRandomBag(nextBag);
    randomBagRef.current = nextBag;

    setProblem(nextProblemObj);
    setLastQuizProblem(nextProblemObj);
    return nextProblemObj;
  };

  const makeProblemKey = (p) => {
    if (!p) return "";
    const sid = (p.subjectId ?? "").toString();
    const q = (p.question ?? "").toString();
    return `${sid}|${q}`;
  };

  const getAudioSrc = (p) => {
    if (!p) return "";
    const raw = (p.audio ?? p.Audio ?? "").toString().trim();
    if (!raw || raw.toLowerCase() === "nan") return "";
    return raw;
  };

  // 문제/세트 이동 시 화면을 맨 위로 스크롤
  const scrollToTop = () => {
    try {
      window.scrollTo({ top: 0, left: 0, behavior: "auto" });
    } catch {
      try {
        window.scrollTo(0, 0);
      } catch {}
    }
  };

  const findProblemTitleByKey = (key) => {
    if (!key) return "알 수 없음";
    const [sid, q] = key.split("|");

    const found = (problemsRef.current || []).find(
      (p) => String(p.subjectId) === sid && String(p.question) === q
    );
    if (found) return stripMarkdown(found.question);

    return `문제 (과목${sid}) ...${q.slice(0, 10)}`;
  };

  // --- Audio Player Logic ---
  const stopAudio = (reset = true) => {
    const el = audioRef.current;
    if (!el) {
      setAudioPlaying(false);
      return;
    }
    try {
      el.pause();
      if (reset) el.currentTime = 0;
    } catch {}
    setAudioPlaying(false);
  };

  const playAudio = async (src, opts = {}) => {
    const el = audioRef.current;
    if (!el || !src) return false;

    setAudioError("");
    try {
      await ensureAudioUnlocked();

      const abs = new URL(src, window.location.href).href;
      if (el.src !== abs) {
        el.src = src;
        try {
          el.load();
        } catch {}
      }

      try {
        el.muted = false;
        el.volume = 1;
        el.loop = !!audioLoop;
        el.playsInline = true;
      } catch {}

      const p = el.play();
      if (p && typeof p.then === "function") await p;
      setAudioPlaying(true);
      return true;
    } catch (err) {
      console.error("Play error:", err);
      setAudioPlaying(false);
      setAudioError(String(err?.name || err?.message || err));
      return false;
    }
  };

  const buildAudioQueueFrom = (baseProblems, playlistSel) => {
    const audioOnly = (baseProblems || []).filter((p) => !!getAudioSrc(p));
    if (!audioOnly.length) return [];
    if (!playlistSel || playlistSel === "all") return audioOnly;

    const pl = (audioModePlaylists || []).find((x) => x?.id === playlistSel);
    if (!pl || !Array.isArray(pl.items) || !pl.items.length) return audioOnly;

    const setKeys = new Set(pl.items);
    const filtered = audioOnly.filter((p) => setKeys.has(makeProblemKey(p)));

    return filtered.length ? filtered : audioOnly;
  };

  const setAudioProblemByIndex = (idx, queue, autoplay = false) => {
    const q = queue || audioQueueRef.current || [];
    if (!q.length) return;

    const nextIdx = Math.max(0, Math.min(Number(idx) || 0, q.length - 1));
    const next = q[nextIdx];
    if (!next) return;

    setAudioQueueIndex(nextIdx);
    setAudioModeProblem(next);
    setAudioRepeatDone(0);
    audioRepeatDoneRef.current = 0;

    stopAudio(true);

    if (autoplay) {
      const src = getAudioSrc(next);
      if (src) setTimeout(() => playAudio(src), 50);
    }
  };

  const nextAudioProblem = (autoPlay = false) => {
    const q = audioQueueRef.current || [];
    if (!q.length) return;

    let nextIndex = 0;

    if (audioModeOrderRef.current === "sequential") {
      nextIndex = (audioQueueIndexRef.current + 1) % q.length;
    } else {
      if (q.length > 1) {
        const cur = audioQueueIndexRef.current;
        let tries = 0;
        do {
          nextIndex = Math.floor(Math.random() * q.length);
          tries++;
        } while (nextIndex === cur && tries < 10);
      }
    }

    setAudioProblemByIndex(nextIndex, q, autoPlay);
  };

  const prevAudioProblem = (autoPlay = false) => {
    const q = audioQueueRef.current || [];
    if (!q.length) return;
    const prevIdx = (audioQueueIndexRef.current - 1 + q.length) % q.length;
    setAudioProblemByIndex(prevIdx, q, autoPlay);
  };

  // --- Mode Switching ---
  const startAudioModeFromLoaded = (baseProblems) => {
    const queue = buildAudioQueueFrom(baseProblems, audioModePlaylistSelRef.current);
    setAudioQueue(queue);
    audioQueueRef.current = queue;

    if (!queue.length) {
      alert("재생할 오디오 문제가 없습니다. (선택된 과목 확인)");
      return;
    }
    const initIdx = Math.min(audioQueueIndexRef.current || 0, queue.length - 1);
    setAudioProblemByIndex(initIdx, queue, false);
    setPage("audio");
    setStyleOpen(false);
    try {
      window.history.pushState({ page: "audio" }, "");
    } catch {}
  };

  const startAudioMode = async () => {
    if (!selectedSubjectsRef.current?.length) {
      alert("먼저 과목을 선택하세요.");
      return;
    }
    const loaded = await loadProblemsByIds(selectedSubjectsRef.current, null, false);
    startAudioModeFromLoaded(loaded || problemsRef.current || []);
  };

  const convertToAudioMode = () => {
    if (!(problemsRef.current || []).length) {
      startAudioMode();
      return;
    }
    startAudioModeFromLoaded(problemsRef.current || []);
  };

  const closeAudioMode = () => {
    setAudioModeRunning(false);
    setAudioExitOpen(true);
    stopAudio(true);
  };

  // --- 두문자퀴즈 모드 ---
  const startAcronymMode = async () => {
    if (!selectedSubjectsRef.current?.length) {
      alert("먼저 과목을 선택하세요.");
      return;
    }
    const loaded = await loadProblemsByIds(selectedSubjectsRef.current, null, false);
    const all = loaded || problemsRef.current || [];
    if (!all.length) return;

    // 힌트가 비어있는 문제는 두문자퀴즈 대상에서 제외
    const withHint = all.filter((p) => (p?.hint ?? "").toString().trim().length > 0);
    if (!withHint.length) {
      alert("힌트가 있는 문제가 없습니다. (두문자퀴즈는 힌트가 있는 문제만 사용합니다)");
      return;
    }

    const order =
      modeRef.current === "sequential"
        ? Array.from({ length: withHint.length }, (_, i) => i)
        : makeFixedRandomOrder(withHint.length);

    setAcronymProblems(withHint);
    acronymProblemsRef.current = withHint;
    setAcronymOrder(order);
    acronymOrderRef.current = order;
    setAcronymSetIndex(0);
    acronymSetIndexRef.current = 0;
    setAcronymRevealed(new Map());

    setPage("acronym");
    setStyleOpen(false);
    try {
      window.history.pushState({ page: "acronym" }, "");
    } catch {}
  };

  const acronymTotalSets = Math.max(1, Math.ceil((acronymOrder.length || 0) / ACRONYM_PAGE_SIZE));

  const goNextAcronymSet = () => {
    const total = Math.max(1, Math.ceil((acronymOrderRef.current.length || 0) / ACRONYM_PAGE_SIZE));
    setAcronymSetIndex((prev) => {
      const next = Math.min(prev + 1, total - 1);
      if (next !== prev) {
        setAcronymRevealed(new Map());
        scrollToTop();
      }
      return next;
    });
  };

  const goPrevAcronymSet = () => {
    setAcronymSetIndex((prev) => {
      const next = Math.max(prev - 1, 0);
      if (next !== prev) {
        setAcronymRevealed(new Map());
        scrollToTop();
      }
      return next;
    });
  };

  // 문제풀기 모드: 0(문제) -> 1(문제+힌트) -> 2(정답) -> 0 순환
  // 익히기 모드: 힌트는 항상 노출된 상태이므로 0(문제+힌트) <-> 1(정답)만 토글
  const toggleAcronymCard = (p) => {
    const key = makeProblemKey(p);
    if (!key) return;
    setAcronymRevealed((prev) => {
      const next = new Map(prev);
      const cur = next.get(key) || 0;
      const maxStage = learningModeRef.current ? 1 : 2;
      const nextStage = cur >= maxStage ? 0 : cur + 1;
      next.set(key, nextStage);
      return next;
    });
  };

  const exitAcronymMode = () => {
    setPage("select");
    try {
      window.history.pushState({ page: "select" }, "");
    } catch {}
  };

  const chooseAudioExit = (to) => {
    setAudioExitOpen(false);
    stopAudio(true);
    setAudioModeRunning(false);

    if (to === "back") {
      const last = lastQuizProblemRef.current;
      if (last) {
        setProblem(last);
        setPage("quiz");
        try {
          window.history.pushState({ page: "quiz" }, "");
        } catch {}
      } else {
        setPage("select");
      }
      return;
    }
    setPage("select");
  };

  // --- Playlist Logic (Manager & Add) ---
  const openAddToPlaylist = (p) => {
    if (!p) return;
    setTargetProblemForPlaylist(p);
    setAddToPlaylistOpen(true);
  };

  const createPlaylistAndAdd = () => {
    const name = window.prompt("새 재생목록 이름을 입력하세요:");
    if (!name) return;
    const id = `pl_${Date.now()}`;
    const key = makeProblemKey(targetProblemForPlaylist);

    const newPl = { id, name, items: [key] };
    const nextList = [newPl, ...audioModePlaylists];

    setAudioModePlaylists(nextList);
    setAddToPlaylistOpen(false);
    alert(`"${name}" 목록을 만들고 추가했습니다.`);
  };

  const addToExistingPlaylist = (plId) => {
    const key = makeProblemKey(targetProblemForPlaylist);
    const nextList = audioModePlaylists.map((pl) => {
      if (pl.id === plId) {
        const newItems = pl.items.includes(key) ? pl.items : [...pl.items, key];
        return { ...pl, items: newItems };
      }
      return pl;
    });
    setAudioModePlaylists(nextList);
    setAddToPlaylistOpen(false);
    alert("추가되었습니다.");
  };

  const deletePlaylist = (plId) => {
    if (!window.confirm("정말 이 목록을 삭제할까요?")) return;
    const nextList = audioModePlaylists.filter((pl) => pl.id !== plId);
    setAudioModePlaylists(nextList);

    if (audioModePlaylistSel === plId) {
      setAudioModePlaylistSel("all");
    }
    if (managerViewId === plId) setManagerViewId(null);
  };

  const deleteItemFromPlaylist = (plId, key) => {
    const nextList = audioModePlaylists.map((pl) => {
      if (pl.id === plId) {
        return { ...pl, items: pl.items.filter((k) => k !== key) };
      }
      return pl;
    });
    setAudioModePlaylists(nextList);
  };

  // --- Audio Event Handlers ---
  const handleAudioEnded = () => {
    if (audioLoop) return;

    if (pageRef.current !== "audio" || !audioModeRunningRef.current) {
      setAudioPlaying(false);
      return;
    }

    const cur = audioModeProblemRef.current;
    const src = getAudioSrc(cur);
    if (!src) {
      setAudioPlaying(false);
      nextAudioProblem(true);
      return;
    }

    const done = audioRepeatDoneRef.current || 0;
    const target = audioRepeatCountRef.current || 1;

    if (done + 1 < target) {
      setAudioRepeatDone(done + 1);
      audioRepeatDoneRef.current = done + 1;
      try {
        const el = audioRef.current;
        if (el) el.currentTime = 0;
        if (el) el.loop = false;
      } catch {}
      playAudio(src);
      return;
    }

    setAudioRepeatDone(0);
    audioRepeatDoneRef.current = 0;
    nextAudioProblem(true);
  };

  // --- Styles & ETC ---
  useEffect(() => {
    if (page !== "audio") {
      stopAudio(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page]);

  useEffect(() => {
    const el = audioRef.current;
    if (!el) return;
    el.loop = !!audioLoop;
  }, [audioLoop]);

  useEffect(() => {
    if (!styleOpen) return;
    const handler = (e) => {
      const box = styleWrapRef.current;
      if (!box) return;
      if (box.contains(e.target)) return;
      setStyleOpen(false);
    };
    document.addEventListener("mousedown", handler);
    document.addEventListener("touchstart", handler, { passive: true });
    return () => {
      document.removeEventListener("mousedown", handler);
      document.removeEventListener("touchstart", handler);
    };
  }, [styleOpen]);

  const toMarkdown = (text) => {
    if (!text) return "";
    const normalized = String(text).replace(/\r\n/g, "\n").replace(/\r/g, "\n");
    return normalized.replace(/\n/g, "  \n");
  };

  const stripMarkdown = (text) => {
    if (!text) return "";
    return String(text)
      .replace(/\r\n/g, "\n")
      .replace(/\r/g, "\n")
      .replace(/\*\*/g, "")
      .replace(/\*/g, "")
      .replace(/`/g, "")
      .replace(/\n+/g, " ")
      .trim();
  };

  const applyRevealDefaults = (nextLearningMode = learningModeRef.current) => {
    if (nextLearningMode) {
      setShowHint(true);
      setShowAnswer(true);
      setShowNote(true);
      setShowAllOnce(true); // 익히기 모드: 이미 펼쳐진 상태이므로 "가리기" 표시
    } else {
      setShowHint(false);
      setShowAnswer(false);
      setShowNote(false);
      setShowAllOnce(false); // 문제풀이 모드: "정답 보기" 표시
    }
  };

  // =====================
  // SM-2 핸들러
  // =====================
  const rateProblem = (quality, currentProblem) => {
    // quality: 5=알았음, 3=헷갈림, 0=몰랐음
    const p = currentProblem || problem;
    if (!p) return;
    const key = makeSM2Key(p);
    const prev = sm2Data[key] || {};
    const next = sm2Update(prev, quality);
    const updated = { ...sm2Data, [key]: next };
    setSm2Data(updated);
    saveSM2(updated);

    // 세션 통계 업데이트 (일반 문제풀이 중에만)
    if (!reviewMode) {
      setSessionStats(prev => ({
        easy: prev.easy + (quality === 5 ? 1 : 0),
        hard: prev.hard + (quality === 3 ? 1 : 0),
        again: prev.again + (quality === 0 ? 1 : 0),
      }));

      // 오답(0,3) → 세션 오답 목록에 추가 (중복 제외)
      if (quality < 5) {
        setSessionWrongs(prev => {
          const k = makeSM2Key(p);
          if (prev.some(x => makeSM2Key(x) === k)) return prev;
          return [...prev, p];
        });
      }
    }
  };

  const startReviewSession = () => {
    if (!sessionWrongs.length) return;
    const queue = [...sessionWrongs];
    setReviewQueue(queue);
    setReviewIndex(0);
    setReviewMode(true);
    setProblem(queue[0]);
    setLastQuizProblem(queue[0]);
    applyRevealDefaults();
    setShowNote(false);
    setShowSessionEnd(false);
    setPage("quiz");
    try { window.history.pushState({ page: "quiz" }, ""); } catch {}
  };

  // 재학습 중 평가: quality 5=알았음(큐에서 제거), 3/0=남김(큐 끝에 재추가)
  // skip=true 이면 평가 없이 그냥 다음으로
  const nextReviewProblem = (quality = null) => {
    setReviewQueue(prevQueue => {
      let newQueue = [...prevQueue];
      const currentKey = makeSM2Key(problem);

      if (quality === 5) {
        // 알았음 → 큐에서 완전히 제거 & sessionWrongs에서도 제거
        newQueue = newQueue.filter(p => makeSM2Key(p) !== currentKey);
        setSessionWrongs(prev => prev.filter(p => makeSM2Key(p) !== currentKey));
      } else if (quality === 0 || quality === 3) {
        // 헷갈림/모름 → 현재 위치에서 제거 후 큐 끝에 재추가 (중복 제거 후)
        newQueue = newQueue.filter(p => makeSM2Key(p) !== currentKey);
        newQueue.push(problem);
      }
      // skip(null) → 큐 변경 없음, 그냥 다음으로

      if (!newQueue.length) {
        // 큐가 비었으면 재학습 완료
        setReviewMode(false);
        setShowSessionEnd(true);
        return [];
      }

      // 다음 인덱스 계산 (큐가 줄었을 수도 있으므로 clamp)
      const nextIdx = Math.min(reviewIndex, newQueue.length - 1);
      setReviewIndex(nextIdx);
      setProblem(newQueue[nextIdx]);
      setLastQuizProblem(newQueue[nextIdx]);
      applyRevealDefaults();
      setShowNote(false);

      return newQueue;
    });
  };

  const getSM2Status = (p) => {
    if (!p) return null;
    return sm2Data[makeSM2Key(p)] || null;
  };

  // Load Settings
  useEffect(() => {
    const sDark = localStorage.getItem("darkMode");
    const s1 = localStorage.getItem("fontSize");
    const s2 = localStorage.getItem("baseWeight");
    const s3 = localStorage.getItem("boldWeight");
    const s4 = localStorage.getItem("lineHeightPx");
    const s4old = localStorage.getItem("lineHeight");
    if (sDark) setDarkMode(sDark === "true");
    if (s1) setFontSize(Number(s1));
    if (s2) setBaseWeight(Number(s2));
    if (s3) setBoldWeight(Number(s3));
    if (s4) setLineHeightPx(Number(s4));
    else if (s4old) {
      const fs = s1 ? Number(s1) : 16;
      const mult = Number(s4old);
      if (Number.isFinite(mult) && mult > 0) setLineHeightPx(Math.round(fs * mult));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => localStorage.setItem("darkMode", String(darkMode)), [darkMode]);
  useEffect(() => localStorage.setItem("fontSize", String(fontSize)), [fontSize]);
  useEffect(() => localStorage.setItem("baseWeight", String(baseWeight)), [baseWeight]);
  useEffect(() => localStorage.setItem("boldWeight", String(boldWeight)), [boldWeight]);
  useEffect(() => localStorage.setItem("lineHeightPx", String(lineHeightPx)), [lineHeightPx]);
  useEffect(() => {
  }, []);

  useEffect(() => {
    if (!problem) return;
    const key = `note_${problem.subjectId || "none"}_${problem.question || ""}`;
    setNoteText(localStorage.getItem(key) || "");
  }, [problem]);

  useEffect(() => {
    if (!problem) return;
    const key = `note_${problem.subjectId || "none"}_${problem.question || ""}`;
    localStorage.setItem(key, noteText || "");
  }, [noteText, problem]);

  // Data Loading
  const loadProblemsByIds = async (ids, resume = null, goQuiz = true) => {
    if (!ids || ids.length === 0) {
      alert("과목을 하나 이상 선택하세요");
      return;
    }

    let all = [];
    for (const id of ids) {
      const filename = `/Problem${String(id).padStart(2, "0")}.csv`;
      try {
        const res = await fetch(filename);
        if (!res.ok) throw new Error("404");
        const text = await res.text();
        const parsed = Papa.parse(text, { header: true, skipEmptyLines: true }).data.map((p) => {
          const q = p.question ?? p.Question ?? "";
          const h = p.hint ?? p.Hint ?? "";
          const a = p.answer ?? p.Answer ?? "";
          const au = p.audio ?? p.Audio ?? "";
          return {
            question: q,
            hint: h,
            answer: a,
            audio: au,
            subjectId: id,
          };
        });
        all = all.concat(parsed);
      } catch (e) {
        console.error(`Failed to load ${filename}`);
      }
    }

    if (!all.length) {
      alert("불러온 문제가 없습니다.");
      return;
    }

    setProblems(all);

    let nextObj = null;

    if (modeRef.current === "sequential") {
      setRandomOrder([]);
      setRandomCursor(0);
      randomOrderRef.current = [];
      randomCursorRef.current = 0;
      setRandomBag([]);
      randomBagRef.current = [];
      setHistory([]);

      if (resume?.subjectId && resume?.question) {
        const found = all.find(
          (p) =>
            Number(p.subjectId) === Number(resume.subjectId) &&
            String(p.question) === String(resume.question)
        );
        if (found) nextObj = found;
      }

      if (!nextObj) nextObj = all[0];

      const idx = all.findIndex(
        (p) =>
          Number(p.subjectId) === Number(nextObj.subjectId) &&
          String(p.question) === String(nextObj.question)
      );
      setCurrentIndex(idx >= 0 ? idx : 0);
    } else {
      let nextOrder = [];
      let nextCursor = 0;

      const resumeOrder = resume?.randomOrder;
      const resumeCursor = Number.isFinite(Number(resume?.randomCursor))
        ? Number(resume.randomCursor)
        : null;

      const resumeQuestionIndex =
        resume?.subjectId != null && resume?.question != null
          ? all.findIndex(
              (p) =>
                Number(p.subjectId) === Number(resume.subjectId) &&
                String(p.question) === String(resume.question)
            )
          : -1;

      if (isValidRandomOrder(resumeOrder, all.length)) {
        nextOrder = resumeOrder.slice();
        if (
          resumeCursor != null &&
          resumeCursor >= 0 &&
          resumeCursor < nextOrder.length
        ) {
          nextCursor = resumeCursor;
        } else if (resumeQuestionIndex >= 0) {
          const foundCursor = nextOrder.findIndex((idx) => idx === resumeQuestionIndex);
          nextCursor = foundCursor >= 0 ? foundCursor : 0;
        } else {
          nextCursor = 0;
        }
      } else {
        nextOrder = makeFixedRandomOrder(all.length);
        if (resumeQuestionIndex >= 0) {
          const foundCursor = nextOrder.findIndex((idx) => idx === resumeQuestionIndex);
          nextCursor = foundCursor >= 0 ? foundCursor : 0;
        } else {
          nextCursor = 0;
        }
      }

      nextObj = applyRandomSession(all, nextOrder, nextCursor);
      setCurrentIndex(0);
    }

    setProblem(nextObj);
    setLastQuizProblem(nextObj);
    applyRevealDefaults();
    setShowNote(false);
    if (goQuiz) setPage("quiz");
    try {
      window.history.pushState({ page: "quiz" }, "");
    } catch {}
    return all;
  };

  const loadProblems = async () => {
    await loadProblemsByIds(selectedSubjects, null, true);
  };

  useEffect(() => {
    const p = loadProgress();
    if (!p?.selectedSubjects?.length) {
      setHydrated(true);
      return;
    }

    setSelectedSubjects(p.selectedSubjects);
    if (p.mode === "random" || p.mode === "sequential") setMode(p.mode);

    if (p.page === "quiz" && (p.question || typeof p.index === "number")) {
      setTimeout(() => {
        loadProblemsByIds(
          p.selectedSubjects,
          {
            subjectId: p.subjectId,
            question: p.question,
            randomOrder: p.randomOrder,
            randomCursor: p.randomCursor,
          },
          true
        );
        setHydrated(true);
      }, 0);
    } else {
      setHydrated(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    saveProgress({
      selectedSubjects,
      mode,
      page,
      index: currentIndex,
      subjectId: problem?.subjectId ?? null,
      question: problem?.question ?? null,
      randomOrder: mode === "random" ? randomOrder : [],
      randomCursor: mode === "random" ? randomCursor : 0,
    });
  }, [
    hydrated,
    selectedSubjects,
    mode,
    page,
    currentIndex,
    problem?.subjectId,
    problem?.question,
    randomOrder,
    randomCursor,
  ]);

  // Navigation
  const goPrevByHistory = () => {
    setShowNote(false);

    if (modeRef.current === "random") {
      const all = problemsRef.current || [];
      const order = randomOrderRef.current || [];
      const cursor = Number(randomCursorRef.current) || 0;
      if (!all.length || !order.length || cursor <= 0) return;

      const prevCursor = cursor - 1;
      const prevProblemObj = all[order[prevCursor]];
      const nextHistory = reconstructHistoryFromRandomSession(all, order, prevCursor);
      const nextBag = buildRandomBagFromSession(order, prevCursor);

      setRandomCursor(prevCursor);
      randomCursorRef.current = prevCursor;
      setHistory(nextHistory);
      setRandomBag(nextBag);
      randomBagRef.current = nextBag;
      setProblem(prevProblemObj);
      setLastQuizProblem(prevProblemObj);
      applyRevealDefaults();
      return;
    }

    setHistory((prev) => {
      if (!prev.length) return prev;
      const last = prev[prev.length - 1];
      const rest = prev.slice(0, -1);
      setProblem(last);
      setLastQuizProblem(last);
      if (modeRef.current === "sequential") {
        const arr = problemsRef.current || [];
        const idx = arr.findIndex((p) => p.question === last.question);
        if (idx >= 0) setCurrentIndex(idx);
      }
      applyRevealDefaults();
      return rest;
    });
  };
  goPrevByHistoryRef.current = goPrevByHistory;

  useEffect(() => {
    const onPop = () => {
      if (backHandlingRef.current) return;
      backHandlingRef.current = true;
      try {
        const curPage = pageRef.current;
        const curHist = historyRef.current;
        const curLastQuiz = lastQuizProblemRef.current;
        if (curPage === "quiz") {
          if (curHist && curHist.length > 0) {
            goPrevByHistoryRef.current && goPrevByHistoryRef.current();
            window.history.pushState({ page: "quiz" }, "");
          } else {
            setPage("select");
            window.history.pushState({ page: "select" }, "");
          }
        } else if (curPage === "saved") {
          if (curLastQuiz) {
            setProblem(curLastQuiz);
            setPage("quiz");
            applyRevealDefaults();
            window.history.pushState({ page: "quiz" }, "");
          } else {
            setPage("select");
            window.history.pushState({ page: "select" }, "");
          }
        } else if (curPage === "acronym") {
          setPage("select");
          window.history.pushState({ page: "select" }, "");
        }
      } finally {
        setTimeout(() => {
          backHandlingRef.current = false;
        }, 0);
      }
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const nextProblem = () => {
    if (!problems.length) return;

    let next = null;

    if (mode === "sequential") {
      if (problem) setHistory((prev) => [...prev, problem]);
      const nextIdx = (currentIndex + 1) % problems.length;
      setCurrentIndex(nextIdx);
      next = problems[nextIdx];
    } else {
      const order = randomOrderRef.current || [];
      const cursor = Number(randomCursorRef.current) || 0;

      if (!order.length) {
        const freshOrder = makeFixedRandomOrder(problems.length);
        const freshCursor = 0;
        next = problems[freshOrder[freshCursor]] || problems[0];
        setRandomOrder(freshOrder);
        setRandomCursor(freshCursor);
        randomOrderRef.current = freshOrder;
        randomCursorRef.current = freshCursor;
        const nextBag = buildRandomBagFromSession(freshOrder, freshCursor);
        setRandomBag(nextBag);
        randomBagRef.current = nextBag;
        setHistory([]);
      } else {
        if (cursor >= order.length - 1) {
          alert("마지막 문제입니다.");
          return;
        }

        if (problem) setHistory((prev) => [...prev, problem]);

        const nextCursor = cursor + 1;
        next = problems[order[nextCursor]];
        setRandomCursor(nextCursor);
        randomCursorRef.current = nextCursor;

        const nextBag = buildRandomBagFromSession(order, nextCursor);
        setRandomBag(nextBag);
        randomBagRef.current = nextBag;
      }
    }

    setProblem(next);
    setLastQuizProblem(next);
    applyRevealDefaults();
    setShowNote(false);
    scrollToTop();
    try {
      window.history.pushState({ page: "quiz" }, "");
    } catch {}
  };

  const prevProblem = () => {
    if (modeRef.current === "sequential") {
      const arr = problemsRef.current || [];
      if (!arr.length) return;
      const prevIdx = (Number(currentIndexRef.current) - 1 + arr.length) % arr.length;
      setCurrentIndex(prevIdx);
      const prev = arr[prevIdx];
      if (!prev) return;
      setProblem(prev);
      setLastQuizProblem(prev);
      applyRevealDefaults();
      setShowNote(false);
      scrollToTop();
      try {
        window.history.pushState({ page: "quiz" }, "");
      } catch {}
      return;
    }

    const all = problemsRef.current || [];
    const order = randomOrderRef.current || [];
    const cursor = Number(randomCursorRef.current) || 0;
    if (!all.length || !order.length || cursor <= 0) return;

    const prevCursor = cursor - 1;
    const prev = all[order[prevCursor]];
    const nextHistory = reconstructHistoryFromRandomSession(all, order, prevCursor);
    const nextBag = buildRandomBagFromSession(order, prevCursor);

    setRandomCursor(prevCursor);
    randomCursorRef.current = prevCursor;
    setHistory(nextHistory);
    setRandomBag(nextBag);
    randomBagRef.current = nextBag;
    setProblem(prev);
    setLastQuizProblem(prev);
    applyRevealDefaults();
    setShowNote(false);
    scrollToTop();
    try {
      window.history.pushState({ page: "quiz" }, "");
    } catch {}
  };

  const openJump = () => {
    const isAudio = pageRef.current === "audio";
    const arr = isAudio ? audioQueueRef.current || [] : problemsRef.current || [];
    if (!arr.length) return;

    setJumpTarget(isAudio ? "audio" : "quiz");

    const idx = (() => {
      if (isAudio) return Number(audioQueueIndexRef.current) || 0;

      if (modeRef.current === "random") {
        return Number(randomCursorRef.current) || 0;
      }

      if (!problem) return 0;
      const found = arr.findIndex((p) => p.question === problem.question);
      return found;
    })();

    const safeIdx = idx >= 0 ? idx : 0;
    setJumpIndex(safeIdx);
    setJumpNumberText(String(safeIdx + 1));
    setJumpQuery("");
    setJumpOpen(true);
  };

  const jumpToIndex = (idx) => {
    const isAudio = jumpTarget === "audio";
    const arr = isAudio ? audioQueueRef.current || [] : problemsRef.current || [];
    if (!arr.length) return;

    const nextIdx = Math.max(0, Math.min(Number(idx) || 0, arr.length - 1));

    if (isAudio) {
      setAudioProblemByIndex(nextIdx, arr, audioModeRunningRef.current);
      setJumpOpen(false);
      return;
    }

    const next = arr[nextIdx];
    if (!next) return;

    if (modeRef.current === "sequential") {
      if (problem) setHistory((prev) => [...prev, problem]);
      setProblem(next);
      setLastQuizProblem(next);
      setCurrentIndex(nextIdx);
    } else {
      const order = randomOrderRef.current || [];
      if (!order.length) return;

      const nextCursor = nextIdx;
      const nextProblemObj = arr[order[nextCursor]];
      const nextHistory = reconstructHistoryFromRandomSession(arr, order, nextCursor);
      const nextBag = buildRandomBagFromSession(order, nextCursor);

      setRandomCursor(nextCursor);
      randomCursorRef.current = nextCursor;
      setHistory(nextHistory);
      setRandomBag(nextBag);
      randomBagRef.current = nextBag;
      setProblem(nextProblemObj);
      setLastQuizProblem(nextProblemObj);
    }

    applyRevealDefaults();
    setShowNote(false);
    try {
      window.history.pushState({ page: "quiz" }, "");
    } catch {}
    setJumpOpen(false);
  };

  const onTouchStartQuiz = (e) => {
    if (!e.touches || e.touches.length !== 1) return;
    const t = e.touches[0];
    touchStartXRef.current = t.clientX;
    touchStartYRef.current = t.clientY;
    touchStartTRef.current = Date.now();
  };
  const onTouchEndQuiz = (e) => {
    const sx = touchStartXRef.current;
    const sy = touchStartYRef.current;
    const st = touchStartTRef.current;
    touchStartXRef.current = null;
    touchStartYRef.current = null;
    touchStartTRef.current = null;
    if (sx == null || sy == null || st == null) return;
    const t = e.changedTouches && e.changedTouches[0] ? e.changedTouches[0] : null;
    if (!t) return;
    const dx = t.clientX - sx;
    const dy = t.clientY - sy;
    if (Date.now() - st > 800) return;
    if (Math.abs(dx) < 60) return;
    if (Math.abs(dy) > 70) return;
    if (Math.abs(dx) < Math.abs(dy) * 1.2) return;
    if (dx < 0) nextProblem();
    else prevProblem();
  };

  const onTouchStartAudio = (e) => {
    if (!e.touches || e.touches.length !== 1) return;
    const t = e.touches[0];
    audioTouchStartXRef.current = t.clientX;
    audioTouchStartYRef.current = t.clientY;
    audioTouchStartTRef.current = Date.now();
  };
  const onTouchEndAudio = (e) => {
    const sx = audioTouchStartXRef.current;
    const sy = audioTouchStartYRef.current;
    const st = audioTouchStartTRef.current;
    audioTouchStartXRef.current = null;
    audioTouchStartYRef.current = null;
    audioTouchStartTRef.current = null;
    if (sx == null || sy == null || st == null) return;
    const t = e.changedTouches && e.changedTouches[0] ? e.changedTouches[0] : null;
    if (!t) return;
    const dx = t.clientX - sx;
    const dy = t.clientY - sy;
    if (Date.now() - st > 800) return;
    if (Math.abs(dx) < 60) return;
    if (Math.abs(dy) > 70) return;
    if (dx < 0) nextAudioProblem(audioModeRunningRef.current);
    else prevAudioProblem();
  };

  const jumpList = useMemo(() => {
    const isAudio = jumpTarget === "audio";
    const arr = isAudio ? audioQueueRef.current || [] : problems || [];
    if (!arr.length) return [];
    const q = jumpQuery.trim().toLowerCase();
    if (q) {
      const res = [];
      for (let i = 0; i < arr.length; i++) {
        const p = arr[i];
        const hay = `${stripMarkdown(p.question)} ${stripMarkdown(p.hint)} ${stripMarkdown(
          p.answer
        )}`.toLowerCase();
        if (hay.includes(q)) {
          res.push({ idx: i, p });
          if (res.length >= 120) break;
        }
      }
      return res;
    }
    const start = Math.max(0, jumpIndex - 40);
    const end = Math.min(arr.length, jumpIndex + 40);
    const res = [];
    for (let i = start; i < end; i++) res.push({ idx: i, p: arr[i] });
    return res;
  }, [problems, jumpQuery, jumpIndex, jumpTarget]);

  const allSelected = selectedSubjects.length === subjects.length;
  const toggleSelectAll = () =>
    setSelectedSubjects(allSelected ? [] : subjects.map((s) => s.id));

  const subjectName = useMemo(() => {
    if (!problem?.subjectId) return "";
    const found = subjects.find((s) => s.id === problem.subjectId);
    return found ? found.name : `과목 ${problem.subjectId}`;
  }, [problem]);

  const toggleLearningMode = () => {
    setLearningMode((prev) => {
      const next = !prev;
      if (next) {
        setShowHint(true);
        setShowAnswer(true);
        setShowNote(true);
        setShowAllOnce(true);
      } else {
        setShowHint(false);
        setShowAnswer(false);
        setShowNote(false);
        setShowAllOnce(false);
      }
      return next;
    });
  };

  const handleModeSwitch = () => {
    if (page === "audio") {
      closeAudioMode();
      chooseAudioExit("back");
      setStyleOpen(false);
    } else {
      convertToAudioMode();
    }
  };

  const blindStripeBg = useMemo(
    () =>
      darkMode
        ? "repeating-linear-gradient(135deg, rgba(255,255,255,0.14) 0px, rgba(255,255,255,0.14) 10px, rgba(255,255,255,0.06) 10px, rgba(255,255,255,0.06) 20px)"
        : "repeating-linear-gradient(135deg, rgba(0,0,0,0.18) 0px, rgba(0,0,0,0.18) 10px, rgba(0,0,0,0.04) 10px, rgba(0,0,0,0.04) 20px)",
    [darkMode]
  );

  // 두문자퀴즈: 현재 세트(8개)에 해당하는 문제 목록
  const acronymCurrentCards = useMemo(() => {
    const start = acronymSetIndex * ACRONYM_PAGE_SIZE;
    const idxSlice = acronymOrder.slice(start, start + ACRONYM_PAGE_SIZE);
    return idxSlice.map((idx) => acronymProblems[idx]).filter(Boolean);
  }, [acronymOrder, acronymSetIndex, acronymProblems]);

  const onTouchStartAcronym = (e) => {
    if (!e.touches || e.touches.length !== 1) return;
    const t = e.touches[0];
    acronymTouchStartXRef.current = t.clientX;
    acronymTouchStartYRef.current = t.clientY;
    acronymTouchStartTRef.current = Date.now();
  };
  const onTouchEndAcronym = (e) => {
    const sx = acronymTouchStartXRef.current;
    const sy = acronymTouchStartYRef.current;
    const st = acronymTouchStartTRef.current;
    acronymTouchStartXRef.current = null;
    acronymTouchStartYRef.current = null;
    acronymTouchStartTRef.current = null;
    if (sx == null || sy == null || st == null) return;
    const t = e.changedTouches && e.changedTouches[0] ? e.changedTouches[0] : null;
    if (!t) return;
    const dx = t.clientX - sx;
    const dy = t.clientY - sy;
    if (Date.now() - st > 800) return;
    if (Math.abs(dx) < 60) return;
    if (Math.abs(dy) > 70) return;
    if (Math.abs(dx) < Math.abs(dy) * 1.2) return;
    if (dx < 0) goNextAcronymSet();
    else goPrevAcronymSet();
  };

  return (
    <div
      className={`container ${darkMode ? "dark" : ""}`}
      style={{
        "--fontSize": `${fontSize}px`,
        "--baseWeight": baseWeight,
        "--boldWeight": boldWeight,
        "--lineHeightPx": `${lineHeightPx}px`,
      }}
    >
      <audio
        ref={audioRef}
        preload="auto"
        onPlay={() => setAudioPlaying(true)}
        onPause={() => setAudioPlaying(false)}
        onEnded={handleAudioEnded}
        onError={() => {
          setAudioPlaying(false);
          setAudioError("오디오 에러");
        }}
        playsInline
      />

      <div className="card">
        <div className="top-bar">
          <button className="mini-btn" onClick={() => setPage("select")}>
            메인
          </button>
          <button className="mini-btn" onClick={openJump} disabled={!problems.length}>
            ⏩이동
          </button>
          <button className="mini-btn" onClick={toggleLearningMode}>
            {learningMode ? "익히기" : "문제풀기"}
          </button>
          <div className="style-wrap" ref={styleWrapRef}>
            <button className="mini-btn" onClick={() => setStyleOpen((p) => !p)}>
              🎨 설정 {styleOpen ? "▲" : "▼"}
            </button>
            {styleOpen && (
              <div className="style-panel">
                <div className="style-row">
                  <span>다크모드</span>
                  <button className="toggle-btn" onClick={() => setDarkMode((p) => !p)}>
                    {darkMode ? "ON" : "OFF"}
                  </button>
                </div>
                <div className="style-row">
                  <span>모드전환</span>
                  <button className="toggle-btn" onClick={handleModeSwitch}>
                    {page === "audio" ? "문제풀이로" : "오디오로"}
                  </button>
                </div>
                <div className="style-row">
                  <span>글자 크기</span>
                  <input
                    type="range"
                    min="12"
                    max="26"
                    value={fontSize}
                    onChange={(e) => setFontSize(Number(e.target.value))}
                  />
                </div>
                <div className="style-row">
                  <span>글자 굵기</span>
                  <input
                    type="range"
                    min="300"
                    max="700"
                    step="50"
                    value={baseWeight}
                    onChange={(e) => setBaseWeight(Number(e.target.value))}
                  />
                </div>
                <div className="style-row">
                  <span>줄 간격(px)</span>
                  <div className="lh-controls">
                    <button
                      className="icon-btn"
                      onClick={() => setLineHeightPx((v) => Math.max(16, v - 1))}
                    >
                      −
                    </button>
                    <input
                      className="num-input"
                      type="number"
                      inputMode="numeric"
                      min="16"
                      max="40"
                      step="1"
                      value={lineHeightPx}
                      onChange={(e) => {
                        const n = Number(e.target.value);
                        if (Number.isFinite(n)) setLineHeightPx(Math.max(16, Math.min(40, n)));
                      }}
                    />
                    <button
                      className="icon-btn"
                      onClick={() => setLineHeightPx((v) => Math.min(40, v + 1))}
                    >
                      +
                    </button>
                  </div>
                  <input
                    type="range"
                    min="16"
                    max="40"
                    step="1"
                    value={lineHeightPx}
                    onChange={(e) => setLineHeightPx(Number(e.target.value))}
                  />
                  <span className="style-value">{lineHeightPx}px</span>
                </div>
              </div>
            )}
          </div>
        </div>

        {page === "select" && (
          <>
            <h2>📚 과목 선택</h2>

            {/* 오답 재학습 버튼 */}
            {sessionWrongs.length > 0 && (
              <button className="review-start-btn review-start-standalone" onClick={startReviewSession}>
                🔁 오답 재학습 ({sessionWrongs.length}문제)
              </button>
            )}

            <div className="mode-select">
              <label>
                <input
                  type="radio"
                  checked={mode === "random"}
                  onChange={() => setMode("random")}
                />
                랜덤
              </label>
              <label>
                <input
                  type="radio"
                  checked={mode === "sequential"}
                  onChange={() => setMode("sequential")}
                />
                차례대로
              </label>
            </div>
            <button className="toggle-all" onClick={toggleSelectAll}>
              {allSelected ? "전체 해제" : "전체 선택"}
            </button>
            <div className="subjects">
              {subjects.map((s) => (
                <div key={s.id} className="subject-item">
                  <label>
                    <input
                      type="checkbox"
                      checked={selectedSubjects.includes(s.id)}
                      onChange={() =>
                        setSelectedSubjects((prev) =>
                          prev.includes(s.id)
                            ? prev.filter((id) => id !== s.id)
                            : [...prev, s.id]
                        )
                      }
                    />
                    {s.name}
                  </label>
                </div>
              ))}
            </div>
            <button className="primary-btn" onClick={loadProblems}>
              문제 시작
            </button>
            {SHOW_AUDIO_MODE_BUTTON && (
              <button className="primary-btn outline" onClick={startAudioMode}>
                🔊 오디오모드로 시작
              </button>
            )}
            <button className="primary-btn outline" onClick={startAcronymMode}>
              🔤 두문자퀴즈로 시작
            </button>
            <p className="signature">Made by JOS</p>
          </>
        )}

        {page === "quiz" && problem && (
          <div onTouchStart={onTouchStartQuiz} onTouchEnd={onTouchEndQuiz}>
            {/* 오답 재학습 모드 배너 */}
            {reviewMode && (
              <div className="review-mode-banner">
                🔁 오답 재학습 중 — {reviewIndex + 1}/{reviewQueue.length}
                <button className="mini-btn" style={{ marginLeft: 8 }} onClick={() => { setReviewMode(false); setShowSessionEnd(false); }}>
                  종료
                </button>
              </div>
            )}
            <div className="quiz-head">
              <h2>
                {reviewMode ? "🔁 오답" : "📘 문제"}
                {!reviewMode && mode === "random" && (
                  <span style={{ fontSize: "0.8em", marginLeft: "8px", color: "var(--muted)" }}>
                    (남은 {randomBag.length})
                  </span>
                )}
                {!reviewMode && (() => {
                  const s = getSM2Status(problem);
                  if (!s) return null;
                  const daysLeft = Math.ceil((s.nextDue - Date.now()) / 86400000);
                  return (
                    <span style={{ fontSize: "0.72em", marginLeft: "8px", color: daysLeft <= 0 ? "#dc2626" : "var(--muted)" }}>
                      {daysLeft <= 0 ? "⏰복습필요" : `✓ ${s.repetitions}회`}
                    </span>
                  );
                })()}
              </h2>
              {subjectName && <div className="subject-badge">{subjectName}</div>}
            </div>

            <div className="question markdown">
              <ReactMarkdown>{toMarkdown(problem.question)}</ReactMarkdown>
            </div>

            {/* 정답보기/가리기 버튼 — 항상 표시 (익히기 모드 포함) */}
            <button
              className="reveal-all-btn"
              onClick={() => {
                const next = !showAllOnce;
                setShowAllOnce(next);
                if (learningMode) {
                  // 익히기 모드: 토글로 가리기/보이기
                  setShowHint(next);
                  setShowAnswer(next);
                  setShowNote(next);
                } else {
                  // 문제풀이 모드: 펼치기/닫기
                  setShowHint(next);
                  setShowAnswer(next);
                  setShowNote(next);
                }
              }}
            >
              {showAllOnce ? "🙈 정답 가리기" : "👁 정답 보기"}
            </button>

            <div className="blind-block" onClick={() => setShowHint((p) => !p)}>
              <div className="blind-title" style={{ padding: "8px 10px", lineHeight: "1.2" }}>
                <span>💡 힌트</span>
                <span className="blind-state">{showHint ? "열림" : "가림"}</span>
              </div>
              <div
                className={`blind-body ${showHint ? "open" : "closed"}`}
                style={showHint ? undefined : { backgroundImage: blindStripeBg }}
              >
                <div className="blind-content markdown">
                  <ReactMarkdown>{toMarkdown(problem.hint)}</ReactMarkdown>
                </div>
              </div>
            </div>

            <div className="blind-block" onClick={() => setShowAnswer((p) => !p)}>
              <div className="blind-title">
                <span>✅ 정답</span>
                <span className="blind-state">{showAnswer ? "열림" : "가림"}</span>
              </div>
              <div
                className={`blind-body ${showAnswer ? "open" : "closed"}`}
                style={showAnswer ? undefined : { backgroundImage: blindStripeBg }}
              >
                <div className="blind-content markdown">
                  <ReactMarkdown>{toMarkdown(problem.answer)}</ReactMarkdown>
                  {audioError && <div className="audio-error">{audioError}</div>}
                </div>
              </div>
            </div>

            {/* SM-2 자가평가 버튼 — 정답 바로 아래 */}
            {showAnswer && !reviewMode && (
              <div className="sm2-rate-row">
                <span className="sm2-rate-label">📊 이 문제를 얼마나 알았나요?</span>
                <div className="sm2-btns">
                  <button className="sm2-btn again" onClick={() => { rateProblem(0, problem); nextProblem(); }}>
                    🔴 몰랐음
                  </button>
                  <button className="sm2-btn hard" onClick={() => { rateProblem(3, problem); nextProblem(); }}>
                    🟡 헷갈림
                  </button>
                  <button className="sm2-btn easy" onClick={() => { rateProblem(5, problem); nextProblem(); }}>
                    🟢 알았음
                  </button>
                </div>
                {(() => { const s = getSM2Status(problem); return s ? <span className="sm2-due-info">다음 복습: {Math.ceil((s.nextDue - Date.now()) / 86400000)}일 후 (반복 {s.repetitions}회)</span> : null; })()}
              </div>
            )}

            {/* 오답 재학습 모드의 평가 버튼 — 정답 바로 아래 */}
            {showAnswer && reviewMode && (
              <div className="sm2-rate-row">
                <span className="sm2-rate-label">📊 오답 재학습 — 남은 {reviewQueue.length}문제</span>
                <div className="sm2-btns">
                  <button className="sm2-btn again" onClick={() => { rateProblem(0, problem); nextReviewProblem(0); }}>
                    🔴 그래도 모름
                  </button>
                  <button className="sm2-btn hard" onClick={() => { rateProblem(3, problem); nextReviewProblem(3); }}>
                    🟡 그래도 헷갈림
                  </button>
                  <button className="sm2-btn easy" onClick={() => { rateProblem(5, problem); nextReviewProblem(5); }}>
                    🟢 이제 알았음
                  </button>
                </div>
              </div>
            )}

            {/* 메모 */}
            <div className="note-header" onClick={() => setShowNote((p) => !p)}>
              <span>📝 메모</span>
              <span className="note-toggle">{showNote ? "▲" : "▼"}</span>
            </div>
            {showNote && (
              <div className="note-area">
                <textarea value={noteText} onChange={(e) => setNoteText(e.target.value)} />
              </div>
            )}

            {/* 오디오 접이식 칸 */}
            {getAudioSrc(problem) && (
              <details className="audio-details-box">
                <summary className="audio-details-summary">🔊 오디오</summary>
                <div className="audio-details-body" onClick={(e) => e.stopPropagation()}>
                  {(() => {
                    const src = getAudioSrc(problem);
                    return (
                      <div className="audio-controls">
                        <button
                          className="audio-btn"
                          onClick={() => audioPlaying ? stopAudio(false) : playAudio(src)}
                        >
                          {audioPlaying ? "⏸ 일시정지" : "▶ 재생"}
                        </button>
                        <button
                          className={"audio-btn " + (audioLoop ? "audio-loop-on" : "")}
                          onClick={() => setAudioLoop((v) => !v)}
                        >
                          🔁 반복 {audioLoop ? "ON" : "OFF"}
                        </button>
                      </div>
                    );
                  })()}
                  {audioError && <div className="audio-error">{audioError}</div>}
                </div>
              </details>
            )}

            <hr />
            <div className="nav-row">
              <button
                className="ghost-btn"
                onClick={reviewMode ? () => nextReviewProblem(null) : prevProblem}
                disabled={reviewMode ? false : (mode === "random" ? randomCursor <= 0 : false)}
              >
                {reviewMode ? "건너뛰기" : "← 이전"}
              </button>
              <button className="primary-btn" onClick={reviewMode ? () => nextReviewProblem(null) : nextProblem}>
                {reviewMode ? `다음 오답 →` : "다음 →"}
              </button>
            </div>

            <p className="signature">Made by JOS</p>
          </div>
        )}

        {/* 세션 종료 화면 */}
        {showSessionEnd && (
          <div className="session-end-overlay" onClick={() => setShowSessionEnd(false)}>
            <div className="session-end-panel" onClick={e => e.stopPropagation()}>
              <div className="session-end-title">🎉 오답 재학습 완료!</div>
              <div className="session-end-stats">
                <div className="end-stat">
                  <span className="end-stat-num easy-num">{sessionStats.easy}</span>
                  <span className="end-stat-label">알았음</span>
                </div>
                <div className="end-stat">
                  <span className="end-stat-num hard-num">{sessionStats.hard}</span>
                  <span className="end-stat-label">헷갈림</span>
                </div>
                <div className="end-stat">
                  <span className="end-stat-num again-num">{sessionStats.again}</span>
                  <span className="end-stat-label">몰랐음</span>
                </div>
              </div>
              <div className="session-end-actions">
                <button className="primary-btn" onClick={() => { setShowSessionEnd(false); setSessionStats({ easy:0,hard:0,again:0 }); setPage("select"); }}>
                  메인으로
                </button>
                <button className="ghost-btn" onClick={() => { setShowSessionEnd(false); nextProblem(); }}>
                  계속 문제 풀기
                </button>
              </div>
            </div>
          </div>
        )}

        {page === "audio" && audioModeProblem && (
          <div className="audio-page" onTouchStart={onTouchStartAudio} onTouchEnd={onTouchEndAudio}>
            <div className="audio-head">
              <div className="audio-title">🔊 오디오 모드</div>
              <div className="audio-subtitle">
                {audioQueue.length ? `${audioQueueIndex + 1} / ${audioQueue.length}` : ""}
              </div>
            </div>

            <div className="audio-body">
              <div className="audio-section">
                <div className="audio-sec-title">📘 문제</div>
                <div className="markdown">
                  <ReactMarkdown>{toMarkdown(audioModeProblem.question)}</ReactMarkdown>
                </div>
              </div>
              <div className="audio-section">
                <div className="audio-sec-title">💡 힌트</div>
                <div className="markdown">
                  <ReactMarkdown>{toMarkdown(audioModeProblem.hint)}</ReactMarkdown>
                </div>
              </div>
              <div className="audio-section">
                <div className="audio-sec-title">✅ 정답</div>
                <div className="markdown">
                  <ReactMarkdown>{toMarkdown(audioModeProblem.answer)}</ReactMarkdown>
                </div>
              </div>
            </div>

            <div className="audio-controls-bar audio-controls-bottom" onClick={(e) => e.stopPropagation()}>
              <div className="audio-row">
                <select
                  value={audioModePlaylistSel}
                  onChange={(e) => {
                    const sel = e.target.value;
                    setAudioModePlaylistSel(sel);
                    const rebuilt = buildAudioQueueFrom(problemsRef.current || [], sel);
                    setAudioQueue(rebuilt);
                    audioQueueRef.current = rebuilt;
                    if (rebuilt.length) setAudioProblemByIndex(0, rebuilt, false);
                  }}
                >
                  <option value="all">전체 문제</option>
                  {audioModePlaylists.map((pl) => (
                    <option key={pl.id} value={pl.id}>
                      {pl.name}
                    </option>
                  ))}
                </select>
                <div style={{ display: "flex", gap: 5 }}>
                  <button className="mini-btn" onClick={() => openAddToPlaylist(audioModeProblem)}>
                    ➕담기
                  </button>
                  <button className="mini-btn" onClick={() => setManagerOpen(true)}>
                    📂목록관리
                  </button>
                </div>
              </div>

              <div className="audio-row">
                <label className="radio">
                  <input
                    type="radio"
                    checked={audioModeOrder === "random"}
                    onChange={() => setAudioModeOrder("random")}
                  />
                  랜덤
                </label>
                <label className="radio">
                  <input
                    type="radio"
                    checked={audioModeOrder === "sequential"}
                    onChange={() => setAudioModeOrder("sequential")}
                  />
                  순차
                </label>

                <button
                  className={"mini-btn " + (audioLoop || audioModeRunning ? "audio-loop-on" : "")}
                  style={{ minWidth: 120 }}
                  onClick={() => {
                    if (!audioLoop && !audioModeRunning) {
                      setAudioRepeatDone(0);
                      setAudioLoop(true);
                      setAudioModeRunning(false);
                      return;
                    }
                    if (audioLoop) {
                      setAudioRepeatDone(0);
                      setAudioLoop(false);
                      setAudioModeRunning(true);
                      return;
                    }
                    setAudioRepeatDone(0);
                    setAudioModeRunning(false);
                    setAudioLoop(false);
                  }}
                >
                  {!audioLoop && !audioModeRunning
                    ? "🔁 반복: OFF"
                    : audioLoop
                    ? "🔁 반복: ON"
                    : `🔁 N회자동 (${audioRepeatDone}/${audioRepeatCount})`}
                </button>

                {audioModeRunning && (
                  <div className="repeat-stepper">
                    <span className="stepper-label">N회</span>
                    <button
                      className="mini-btn stepper"
                      onClick={() => {
                        setAudioRepeatDone(0);
                        setAudioRepeatCount((v) =>
                          Math.max(1, Math.min(20, (Number(v) || 1) - 1))
                        );
                      }}
                    >
                      −
                    </button>
                    <input
                      className="audio-repeat"
                      type="number"
                      inputMode="numeric"
                      min="1"
                      max="20"
                      value={audioRepeatCount}
                      onChange={(e) => {
                        const v = Math.max(1, Math.min(20, Number(e.target.value) || 1));
                        setAudioRepeatCount(v);
                        setAudioRepeatDone(0);
                      }}
                    />
                    <button
                      className="mini-btn stepper"
                      onClick={() => {
                        setAudioRepeatDone(0);
                        setAudioRepeatCount((v) =>
                          Math.max(1, Math.min(20, (Number(v) || 1) + 1))
                        );
                      }}
                    >
                      +
                    </button>
                  </div>
                )}
              </div>

              <div className="audio-row">
                <button
                  className="audio-btn"
                  onClick={() => {
                    const src = getAudioSrc(audioModeProblem);
                    if (audioPlaying) stopAudio(false);
                    else playAudio(src);
                  }}
                >
                  {audioPlaying ? "⏸" : "▶"}
                </button>
                <button
                  className="audio-btn"
                  onClick={() => {
                    setAudioRepeatDone(0);
                    prevAudioProblem(false);
                  }}
                >
                  ◀
                </button>
                <button
                  className="audio-btn"
                  onClick={() => {
                    setAudioRepeatDone(0);
                    nextAudioProblem(false);
                  }}
                >
                  ▶
                </button>

                <div className="audio-status">
                  <span
                    className={`badge ${audioModeRunning ? "on" : "off"}`}
                    onClick={() => {
                      setAudioModeRunning((v) => {
                        const next = !v;
                        audioModeRunningRef.current = next;
                        return next;
                      });
                    }}
                  >
                    자동 {audioModeRunning ? "ON" : "OFF"}
                  </span>

                  <button
                    className="mini-btn"
                    onClick={() => {
                      setJumpTarget("audio");
                      setJumpOpen(true);
                    }}
                  >
                    🔎빠른이동
                  </button>
                </div>
              </div>

              {audioError && <div className="audio-error">{audioError}</div>}
            </div>

            {audioExitOpen && (
              <div className="modal-backdrop" onClick={() => setAudioExitOpen(false)}>
                <div className="modal" onClick={(e) => e.stopPropagation()}>
                  <div className="modal-title">오디오모드 종료</div>
                  <div className="modal-actions">
                    <button className="primary-btn" onClick={() => chooseAudioExit("back")}>
                      이전 문제로
                    </button>
                    <button className="primary-btn outline" onClick={() => chooseAudioExit("home")}>
                      처음으로
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {page === "acronym" && (
          <div
            className="acronym-page"
            onTouchStart={onTouchStartAcronym}
            onTouchEnd={onTouchEndAcronym}
          >
            <div className="quiz-head">
              <span className="subject-badge">
                🔤 두문자퀴즈 · {acronymSetIndex + 1}/{acronymTotalSets} 세트
              </span>
              <button className="mini-btn" onClick={toggleLearningMode}>
                {learningMode ? "익히기" : "문제풀기"}
              </button>
            </div>

            <div className="acronym-list">
              {acronymCurrentCards.map((p) => {
                const key = makeProblemKey(p);
                const stage = acronymRevealed.get(key) || 0;
                // 익히기 모드: 힌트 항상 노출, stage>=1이면 정답
                // 문제풀기 모드: stage>=1이면 힌트 노출, stage>=2이면 정답
                const showAnswer = learningMode ? stage >= 1 : stage >= 2;
                const showHint = learningMode ? true : stage >= 1;
                return (
                  <div
                    key={key}
                    className={`acronym-item ${showAnswer ? "revealed" : ""}`}
                    onClick={() => toggleAcronymCard(p)}
                  >
                    {showAnswer ? (
                      <div className="acronym-row answer-row">
                        <span className="acronym-row-label">정답</span>
                        <div className="acronym-row-text markdown">
                          <ReactMarkdown>{toMarkdown(p.answer)}</ReactMarkdown>
                        </div>
                      </div>
                    ) : (
                      <>
                        <div className="acronym-row question-row">
                          <span className="acronym-row-label">문제</span>
                          <span className="acronym-row-text">{stripMarkdown(p.question)}</span>
                        </div>
                        {showHint && (
                          <div className="acronym-row hint-row">
                            <span className="acronym-row-label">힌트</span>
                            <span className="acronym-row-text">{stripMarkdown(p.hint)}</span>
                          </div>
                        )}
                      </>
                    )}
                  </div>
                );
              })}
              {!acronymCurrentCards.length && (
                <p style={{ color: "var(--muted)", textAlign: "center" }}>
                  표시할 카드가 없습니다.
                </p>
              )}
            </div>

            <div className="nav-row">
              <button
                className="ghost-btn"
                onClick={goPrevAcronymSet}
                disabled={acronymSetIndex === 0}
              >
                ◀ 이전 세트
              </button>
              <button
                className="ghost-btn"
                onClick={goNextAcronymSet}
                disabled={acronymSetIndex >= acronymTotalSets - 1}
              >
                다음 세트 ▶
              </button>
            </div>

            <button className="save-btn" onClick={exitAcronymMode} style={{ marginTop: 10 }}>
              ← 과목 선택으로
            </button>
          </div>
        )}

        {jumpOpen && (
          <div className="jump-overlay" onClick={() => setJumpOpen(false)}>
            <div className="jump-panel" onClick={(e) => e.stopPropagation()}>
              <div className="jump-head">
                <b>빠른 이동 {jumpTarget === "audio" ? "(오디오)" : ""}</b>
                <button className="mini-btn" onClick={() => setJumpOpen(false)}>
                  닫기
                </button>
              </div>
              <div className="jump-row">
                <input
                  type="range"
                  min="0"
                  max={Math.max(
                    0,
                    (jumpTarget === "audio" ? audioQueue.length || 0 : problems.length || 0) - 1
                  )}
                  value={jumpIndex}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    setJumpIndex(v);
                    setJumpNumberText(String(v + 1));
                  }}
                />
                <span>
                  {jumpIndex + 1}/
                  {jumpTarget === "audio" ? audioQueue.length || 0 : problems.length || 0}
                </span>
              </div>
              <div className="jump-row">
                <input
                  className="jump-input"
                  inputMode="numeric"
                  value={jumpNumberText}
                  onChange={(e) => setJumpNumberText(e.target.value)}
                  placeholder="번호"
                />
                <button
                  className="mini-btn"
                  onClick={() => jumpToIndex((Number(jumpNumberText) || 1) - 1)}
                >
                  이동
                </button>
              </div>
              <div className="jump-row" style={{ marginTop: 6 }}>
                <input
                  className="jump-input"
                  value={jumpQuery}
                  onChange={(e) => setJumpQuery(e.target.value)}
                  placeholder="검색 (문제/힌트/정답)"
                />
              </div>
              <div className="jump-list">
                {jumpList.map(({ idx, p }) => (
                  <div
                    key={idx}
                    className={`jump-item ${idx === jumpIndex ? "active" : ""}`}
                    onClick={() => jumpToIndex(idx)}
                  >
                    <span className="jump-no">{idx + 1}</span>
                    <span className="jump-text">{stripMarkdown(p.question)}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {addToPlaylistOpen && targetProblemForPlaylist && (
          <div className="modal-backdrop" onClick={() => setAddToPlaylistOpen(false)}>
            <div className="modal" onClick={(e) => e.stopPropagation()}>
              <div className="modal-title">재생목록에 추가</div>
              <div className="modal-desc">
                "{stripMarkdown(targetProblemForPlaylist.question).slice(0, 20)}..."
                <br />
                어떤 목록에 넣을까요?
              </div>
              <div className="modal-list">
                <button className="list-btn new" onClick={createPlaylistAndAdd}>
                  + 새 목록 만들기
                </button>
                {audioModePlaylists.map((pl) => (
                  <button key={pl.id} className="list-btn" onClick={() => addToExistingPlaylist(pl.id)}>
                    {pl.name} ({pl.items.length})
                  </button>
                ))}
              </div>
              <button
                className="ghost-btn"
                onClick={() => setAddToPlaylistOpen(false)}
                style={{ marginTop: 10 }}
              >
                취소
              </button>
            </div>
          </div>
        )}

        {managerOpen && (
          <div className="modal-backdrop" onClick={() => setManagerOpen(false)}>
            <div className="modal manager-modal" onClick={(e) => e.stopPropagation()}>
              {!managerViewId && (
                <>
                  <div className="modal-title">📂 재생목록 관리</div>
                  <div className="modal-list">
                    {audioModePlaylists.length === 0 && (
                      <p style={{ color: "#666", textAlign: "center" }}>
                        생성된 목록이 없습니다.
                      </p>
                    )}
                    {audioModePlaylists.map((pl) => (
                      <div key={pl.id} className="manager-row">
                        <span className="manager-name" onClick={() => setManagerViewId(pl.id)}>
                          {pl.name} ({pl.items.length}곡)
                        </span>
                        <button className="del-btn" onClick={() => deletePlaylist(pl.id)}>
                          삭제
                        </button>
                      </div>
                    ))}
                  </div>
                  <button className="ghost-btn" onClick={() => setManagerOpen(false)} style={{ marginTop: 10 }}>
                    닫기
                  </button>
                </>
              )}

              {managerViewId &&
                (() => {
                  const pl = audioModePlaylists.find((x) => x.id === managerViewId);
                  if (!pl) {
                    setManagerViewId(null);
                    return null;
                  }
                  return (
                    <>
                      <div className="modal-title">"{pl.name}" 목록 편집</div>
                      <div className="modal-list detail-list">
                        {pl.items.length === 0 && <p>비어있음</p>}
                        {pl.items.map((key) => (
                          <div key={key} className="manager-row">
                            <span className="manager-name small">{findProblemTitleByKey(key)}</span>
                            <button className="del-btn" onClick={() => deleteItemFromPlaylist(pl.id, key)}>
                              삭제
                            </button>
                          </div>
                        ))}
                      </div>
                      <div className="modal-actions">
                        <button className="ghost-btn" onClick={() => setManagerViewId(null)}>
                          ← 뒤로
                        </button>
                      </div>
                    </>
                  );
                })()}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export default App;