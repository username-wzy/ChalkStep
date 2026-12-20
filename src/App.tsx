import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  CircleHelp,
  Eraser,
  LoaderCircle,
  Maximize2,
  Minus,
  PenLine,
  Play,
  Plus,
  RotateCcw,
  Settings2,
  Sparkles,
  X,
} from "lucide-react";
import { BoardCanvas, type BoardHandle } from "./components/BoardCanvas";
import { SettingsModal } from "./components/SettingsModal";
import { ConfirmDialog } from "./components/ConfirmDialog";
import {
  BOARD_HEIGHT,
  BOARD_WIDTH,
  type ApiSettings,
  type CoachRequestContext,
  type CoachTurn,
  type QaExchange,
  type SceneElement,
} from "./coach/types";
import { requestCoachTurn, describeCoachError } from "./coach/client";
import {
  applyCoachOps,
  clearUserRedMarks,
  cloneElements,
  dimElements,
  getRedMarkContext,
  removeQaElements,
  summarizeBoard,
} from "./coach/adapter";
import { DEMO_LESSON, buildDemoAnswer } from "./coach/demo";
import { canUseApi, loadSettings, saveSettings } from "./lib/storage";
import { captureBoardSnapshot } from "./lib/capture";

type Phase = "IDLE" | "STEPPING" | "QA_BRANCH";
type LoadingKind = "start" | "next" | "qa" | "followup";
type ActiveMode = "demo" | "api" | null;

interface Frame {
  id: string;
  elements: SceneElement[];
  say: string;
  stage?: string;
  done: boolean;
  step: number;
}

interface QaInfo {
  baseElements: SceneElement[];
  frameIndex: number;
  step: number;
  round: number;
  say: string;
  stage?: string;
  lastQuestion: string;
  history: QaExchange[];
}

interface ToastState {
  message: string;
  tone: "error" | "info";
  hasRetry?: boolean;
}

const LOADING_COPY: Record<LoadingKind, string> = {
  start: "教练在审题，准备落第一笔…",
  next: "教练正在落下一笔…",
  qa: "教练在看你圈的地方…",
  followup: "教练在想怎么答得更直白…",
};

const PRIMARY_LOADING_COPY: Record<LoadingKind, string> = {
  start: "正在看题…",
  next: "正在落笔…",
  qa: "正在看红圈…",
  followup: "正在想…",
};

const IDLE_SUBTITLE = "黑板空着。把题丢进来，我们一笔一笔拆。";

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

function makeId(): string {
  try {
    return crypto.randomUUID();
  } catch {
    return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  }
}

function sourceOf(element: SceneElement): string | undefined {
  const data = element.customData as Record<string, unknown> | undefined;
  return typeof data?.source === "string" ? data.source : undefined;
}

function isAbortedError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const candidate = error as { kind?: string; name?: string };
  return candidate.kind === "aborted" || candidate.name === "AbortError";
}

function deriveTitle(problem: string): string {
  const clean = problem
    .split(/\r?\n/)[0]
    .replace(/[#>*`_~]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  const chars = Array.from(clean || "新题");
  return chars.length > 20 ? `${chars.slice(0, 20).join("")}…` : chars.join("");
}

export default function App() {
  const boardRef = useRef<BoardHandle | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  // ----- core state + mirror refs (async actions always read refs) -----
  const [phase, setPhase] = useState<Phase>("IDLE");
  const phaseRef = useRef<Phase>("IDLE");
  const [frames, setFramesState] = useState<Frame[]>([]);
  const framesRef = useRef<Frame[]>([]);
  const [cursor, setCursorState] = useState(-1);
  const cursorRef = useRef(-1);
  const [qa, setQaState] = useState<QaInfo | null>(null);
  const qaRef = useRef<QaInfo | null>(null);
  const [activeMode, setActiveModeState] = useState<ActiveMode>(null);
  const activeModeRef = useRef<ActiveMode>(null);
  const [lessonTitle, setLessonTitleState] = useState("");
  const lessonTitleRef = useRef("");
  const [problem, setProblemState] = useState("");
  const problemRef = useRef("");
  const [loading, setLoadingState] = useState<LoadingKind | null>(null);
  const loadingRef = useRef<LoadingKind | null>(null);

  const [input, setInput] = useState("");
  const [penActive, setPenActiveState] = useState(false);
  const penActiveRef = useRef(false);
  const [redCount, setRedCount] = useState(0);
  const [zoom, setZoom] = useState(1);

  const [settings, setSettings] = useState<ApiSettings>(() => loadSettings());
  const settingsRef = useRef(settings);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [resetOpen, setResetOpen] = useState(false);
  const [toast, setToast] = useState<ToastState | null>(null);
  const retryActionRef = useRef<(() => void) | null>(null);
  const runTokenRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);

  const isBusy = loading !== null;
  const apiReady = canUseApi(settings);

  const setPhaseSync = useCallback((next: Phase) => {
    phaseRef.current = next;
    setPhase(next);
  }, []);
  const setFramesSync = useCallback((next: Frame[]) => {
    framesRef.current = next;
    setFramesState(next);
  }, []);
  const setCursorSync = useCallback((next: number) => {
    cursorRef.current = next;
    setCursorState(next);
  }, []);
  const setQaSync = useCallback((next: QaInfo | null) => {
    qaRef.current = next;
    setQaState(next);
  }, []);
  const setActiveModeSync = useCallback((next: ActiveMode) => {
    activeModeRef.current = next;
    setActiveModeState(next);
  }, []);
  const setLessonTitleSync = useCallback((next: string) => {
    lessonTitleRef.current = next;
    setLessonTitleState(next);
  }, []);
  const setProblemSync = useCallback((next: string) => {
    problemRef.current = next;
    setProblemState(next);
  }, []);
  const setLoadingSync = useCallback((next: LoadingKind | null) => {
    loadingRef.current = next;
    setLoadingState(next);
  }, []);

  const clearToast = useCallback(() => {
    retryActionRef.current = null;
    setToast(null);
  }, []);

  const showError = useCallback((error: unknown, retry?: () => void) => {
    retryActionRef.current = retry ?? null;
    setToast({
      message: describeCoachError(error),
      tone: "error",
      hasRetry: Boolean(retry),
    });
  }, []);

  const showInfo = useCallback((message: string) => {
    retryActionRef.current = null;
    setToast({ message, tone: "info" });
  }, []);

  const handlePenActiveChange = useCallback((active: boolean) => {
    penActiveRef.current = active;
    setPenActiveState(active);
  }, []);

  const setPenSync = useCallback((active: boolean) => {
    penActiveRef.current = active;
    setPenActiveState(active);
    boardRef.current?.setPen(active);
  }, []);

  const beginRun = useCallback(() => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    runTokenRef.current += 1;
    return { token: runTokenRef.current, controller };
  }, []);

  const cancelRequest = useCallback(() => {
    runTokenRef.current += 1;
    abortRef.current?.abort();
    abortRef.current = null;
    setLoadingSync(null);
  }, [setLoadingSync]);

  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);

  useEffect(() => {
    document.title = lessonTitle ? `${lessonTitle} · ChalkStep` : "ChalkStep · 一笔一句的算法教练";
  }, [lessonTitle]);

  // Auto-dismiss informational / non-retryable toasts. Retryable errors stay
  // until the user retries, dismisses, or starts another action.
  useEffect(() => {
    if (!toast) return;
    if (toast.tone === "error" && toast.hasRetry) return;
    const timer = window.setTimeout(() => setToast(null), toast.tone === "info" ? 4200 : 5200);
    return () => window.clearTimeout(timer);
  }, [toast]);

  // Let Esc lower the red pen when no dialog is open.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (settingsOpen || resetOpen) return;
      if (penActiveRef.current) setPenSync(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [resetOpen, setPenSync, settingsOpen]);

  // ---------------------------------------------------------------- actions

  function applyScene(elements: readonly SceneElement[]) {
    boardRef.current?.applyScene(elements);
  }

  function fitViewSoon() {
    requestAnimationFrame(() => boardRef.current?.fitView());
  }

  async function startApiLesson(rawText: string) {
    const text = rawText.trim();
    if (!text) return;
    const currentSettings = settingsRef.current;
    if (!canUseApi(currentSettings)) {
      setSettingsOpen(true);
      showInfo("还没接模型：填个 API Key 就能开讲，或者先看离线演示。");
      return;
    }

    const { token, controller } = beginRun();
    clearToast();
    setLoadingSync("start");
    setPenSync(false);
    setActiveModeSync("api");
    setPhaseSync("IDLE");
    setQaSync(null);
    setFramesSync([]);
    setCursorSync(-1);
    setProblemSync(text);
    setLessonTitleSync("");
    applyScene([]);
    fitViewSoon();

    const context: CoachRequestContext = {
      phase: "main",
      problem: text,
      step: 0,
      board: { width: BOARD_WIDTH, height: BOARD_HEIGHT, elements: [] },
      recentSays: [],
    };

    try {
      const turn = await requestCoachTurn({
        settings: currentSettings,
        context,
        signal: controller.signal,
      });
      if (token !== runTokenRef.current) return;

      const result = applyCoachOps([], turn, { mode: "main", step: 1 });
      const frame: Frame = {
        id: makeId(),
        elements: result.elements,
        say: turn.say,
        stage: turn.stage,
        done: Boolean(turn.done),
        step: 1,
      };
      setFramesSync([frame]);
      setCursorSync(0);
      setPhaseSync("STEPPING");
      setActiveModeSync("api");
      setLoadingSync(null);
      if (turn.title) setLessonTitleSync(turn.title);
      setInput("");
      applyScene(result.elements);
      inputRef.current?.blur();
    } catch (error) {
      if (token !== runTokenRef.current) return;
      setLoadingSync(null);
      if (isAbortedError(error)) return;
      showError(error, () => void startApiLesson(text));
    }
  }

  async function startDemo() {
    const { token } = beginRun();
    clearToast();
    setPenSync(false);
    setLoadingSync("start");
    setPhaseSync("IDLE");
    setQaSync(null);
    setFramesSync([]);
    setCursorSync(-1);
    applyScene([]);
    fitViewSoon();

    await sleep(260);
    if (token !== runTokenRef.current) return;

    const firstTurn = DEMO_LESSON.turns[0];
    if (!firstTurn) {
      setLoadingSync(null);
      return;
    }
    const result = applyCoachOps([], firstTurn, { mode: "main", step: 1 });
    const frame: Frame = {
      id: makeId(),
      elements: result.elements,
      say: firstTurn.say,
      stage: firstTurn.stage,
      done: Boolean(firstTurn.done),
      step: 1,
    };
    setFramesSync([frame]);
    setCursorSync(0);
    setActiveModeSync("demo");
    setProblemSync(DEMO_LESSON.problem);
    setLessonTitleSync(DEMO_LESSON.title);
    setPhaseSync("STEPPING");
    setLoadingSync(null);
    setInput("");
    applyScene(result.elements);
    inputRef.current?.blur();
  }

  async function requestNext() {
    const cur = cursorRef.current;
    const frame = framesRef.current[cur];
    if (!frame) return;
    const mode = activeModeRef.current ?? "api";

    const sceneNow = removeQaElements(boardRef.current?.getElements() ?? cloneElements(frame.elements));
    // Keep the user's red circles in this frame's snapshot so going back
    // later still shows what they marked.
    setFramesSync(
      framesRef.current.map((item, index) =>
        index === cur ? { ...item, elements: cloneElements(sceneNow) } : item,
      ),
    );
    const baseElements = cloneElements(sceneNow);

    const { token, controller } = beginRun();
    clearToast();
    setPenSync(false);
    setLoadingSync("next");
    const nextStepNo = cur + 2;

    try {
      let turn: CoachTurn;
      if (mode === "demo") {
        const nextIndex = cur + 1;
        await sleep(280);
        if (token !== runTokenRef.current) return;
        if (nextIndex >= DEMO_LESSON.turns.length) {
          setFramesSync(
            framesRef.current.map((item, index) =>
              index === cur ? { ...item, done: true } : item,
            ),
          );
          setLoadingSync(null);
          showInfo("演示到这里就讲完啦，可以换一题或继续提问。");
          return;
        }
        turn = DEMO_LESSON.turns[nextIndex];
      } else {
        const context: CoachRequestContext = {
          phase: "main",
          problem: problemRef.current,
          step: cur + 1,
          board: {
            width: BOARD_WIDTH,
            height: BOARD_HEIGHT,
            elements: summarizeBoard(baseElements),
          },
          recentSays: framesRef.current
            .slice(Math.max(0, cur - 4), cur + 1)
            .map((item) => item.say),
        };
        turn = await requestCoachTurn({
          settings: settingsRef.current,
          context,
          signal: controller.signal,
        });
        if (token !== runTokenRef.current) return;
      }

      const result = applyCoachOps(baseElements, turn, { mode: "main", step: nextStepNo });
      const newFrame: Frame = {
        id: makeId(),
        elements: result.elements,
        say: turn.say,
        stage: turn.stage,
        done: Boolean(turn.done),
        step: nextStepNo,
      };
      setFramesSync([...framesRef.current.slice(0, cur + 1), newFrame]);
      setCursorSync(cur + 1);
      setPhaseSync("STEPPING");
      setLoadingSync(null);
      if (turn.title) setLessonTitleSync(turn.title);
      applyScene(result.elements);
    } catch (error) {
      if (token !== runTokenRef.current) return;
      setLoadingSync(null);
      if (isAbortedError(error)) return;
      showError(error, () => void requestNext());
    }
  }

  async function askQuestion(rawInput?: string) {
    if (loadingRef.current) return;
    const phaseNow = phaseRef.current;
    if (phaseNow === "IDLE") {
      await startApiLesson(rawInput ?? input);
      return;
    }
    if (phaseNow === "QA_BRANCH") {
      await askFollowUp(rawInput);
      return;
    }

    const cur = cursorRef.current;
    const currentFrame = framesRef.current[cur];
    if (!currentFrame) return;

    const question = (
      rawInput !== undefined ? rawInput : input
    ).trim() || "这一步我没太跟上，能换个说法吗？";
    const safeQuestion = Array.from(question).slice(0, 300).join("");
    const mode = activeModeRef.current ?? "api";

    const scene = removeQaElements(
      boardRef.current?.getElements() ?? cloneElements(currentFrame.elements),
    );
    const redMarks = getRedMarkContext(scene);
    setFramesSync(
      framesRef.current.map((item, index) =>
        index === cur ? { ...item, elements: cloneElements(scene) } : item,
      ),
    );
    const baseElements = dimElements(scene, 35);

    const { token, controller } = beginRun();
    clearToast();
    setPenSync(false);
    setLoadingSync("qa");

    try {
      let turn: CoachTurn;
      if (mode === "demo") {
        await sleep(300);
        if (token !== runTokenRef.current) return;
        turn = buildDemoAnswer({ stepIndex: cur, question: safeQuestion, redMarks });
      } else {
        let imageDataUrl: string | null = null;
        if (settingsRef.current.includeScreenshot) {
          const appState = boardRef.current?.getAppState();
          if (appState) {
            const bright = scene.map((el) => ({ ...el, opacity: 100 }));
            imageDataUrl = await captureBoardSnapshot(
              bright,
              appState as unknown as Record<string, unknown>,
            );
            if (token !== runTokenRef.current) return;
          }
        }
        const context: CoachRequestContext = {
          phase: "qa",
          problem: problemRef.current,
          step: cur + 1,
          board: {
            width: BOARD_WIDTH,
            height: BOARD_HEIGHT,
            elements: summarizeBoard(scene),
          },
          recentSays: framesRef.current
            .slice(Math.max(0, cur - 4), cur + 1)
            .map((item) => item.say),
          question: safeQuestion,
          redMarks,
          hasImage: Boolean(imageDataUrl),
        };
        turn = await requestCoachTurn({
          settings: settingsRef.current,
          context,
          imageDataUrl,
          signal: controller.signal,
        });
        if (token !== runTokenRef.current) return;
      }

      const result = applyCoachOps(baseElements, turn, {
        mode: "qa",
        step: currentFrame.step,
        qaRound: 1,
        dimExisting: false,
      });
      const qaInfo: QaInfo = {
        // Keep coach elements erased during this QA branch erased across
        // follow-ups; the saved main-line frame stays untouched.
        baseElements: removeQaElements(result.elements),
        frameIndex: cur,
        step: currentFrame.step,
        round: 1,
        say: turn.say,
        stage: turn.stage,
        lastQuestion: safeQuestion,
        history: [{ question: safeQuestion, answer: turn.say }],
      };
      setQaSync(qaInfo);
      setPhaseSync("QA_BRANCH");
      setLoadingSync(null);
      setInput("");
      applyScene(result.elements);
    } catch (error) {
      if (token !== runTokenRef.current) return;
      setLoadingSync(null);
      if (isAbortedError(error)) return;
      showError(error, () => void askQuestion(question));
    }
  }

  async function askFollowUp(rawInput?: string) {
    const qaNow = qaRef.current;
    if (!qaNow) return;
    const cur = qaNow.frameIndex;
    const frame = framesRef.current[cur];
    const question = (
      rawInput !== undefined ? rawInput : input
    ).trim() || "还是有点绕，能再直白一点吗？";
    const safeQuestion = Array.from(question).slice(0, 300).join("");
    const mode = activeModeRef.current ?? "api";

    const scene = boardRef.current?.getElements() ?? [];
    // Base = previous QA base + any red strokes the user added during QA.
    // Previous temporary QA annotations are dropped.
    const baseMap = new Map<string, SceneElement>();
    for (const el of qaNow.baseElements) baseMap.set(el.id, el);
    for (const el of scene) {
      if (el.isDeleted || sourceOf(el) !== "user-red") continue;
      if (!baseMap.has(el.id)) baseMap.set(el.id, { ...el, opacity: 35 });
    }
    const newBase = Array.from(baseMap.values());
    const redMarks = getRedMarkContext(newBase);

    const { token, controller } = beginRun();
    clearToast();
    setPenSync(false);
    setLoadingSync("followup");

    try {
      let turn: CoachTurn;
      if (mode === "demo") {
        await sleep(280);
        if (token !== runTokenRef.current) return;
        turn = buildDemoAnswer({
          stepIndex: Math.max(0, qaNow.step - 1),
          question: safeQuestion,
          redMarks,
        });
      } else {
        let imageDataUrl: string | null = null;
        if (settingsRef.current.includeScreenshot) {
          const appState = boardRef.current?.getAppState();
          if (appState) {
            const bright = newBase.map((el) => ({ ...el, opacity: 100 }));
            imageDataUrl = await captureBoardSnapshot(
              bright,
              appState as unknown as Record<string, unknown>,
            );
            if (token !== runTokenRef.current) return;
          }
        }
        const context: CoachRequestContext = {
          phase: "qa",
          problem: problemRef.current,
          step: qaNow.step,
          board: {
            width: BOARD_WIDTH,
            height: BOARD_HEIGHT,
            elements: summarizeBoard(newBase),
          },
          recentSays: framesRef.current
            .slice(Math.max(0, cur - 3), cur + 1)
            .map((item) => item.say),
          question: safeQuestion,
          redMarks,
          qaHistory: qaNow.history,
          hasImage: Boolean(imageDataUrl),
        };
        turn = await requestCoachTurn({
          settings: settingsRef.current,
          context,
          imageDataUrl,
          signal: controller.signal,
        });
        if (token !== runTokenRef.current) return;
      }

      const qaRound = qaNow.round + 1;
      const result = applyCoachOps(newBase, turn, {
        mode: "qa",
        step: qaNow.step,
        qaRound,
        dimExisting: false,
      });
      const nextQa: QaInfo = {
        ...qaNow,
        baseElements: removeQaElements(result.elements),
        round: qaRound,
        say: turn.say,
        stage: turn.stage,
        lastQuestion: safeQuestion,
        history: [...qaNow.history, { question: safeQuestion, answer: turn.say }],
      };
      setQaSync(nextQa);
      setLoadingSync(null);
      setInput("");
      applyScene(result.elements);
    } catch (error) {
      if (token !== runTokenRef.current) return;
      setLoadingSync(null);
      if (isAbortedError(error)) return;
      showError(error, () => void askFollowUp(safeQuestion));
    }
  }

  function exitQa() {
    const qaNow = qaRef.current;
    if (!qaNow) return;
    const frame = framesRef.current[qaNow.frameIndex];
    const scene = boardRef.current?.getElements() ?? [];
    const frameElements = frame ? frame.elements : [];
    const knownFrameIds = new Set(frameElements.map((el) => el.id));
    // Preserve red strokes drawn while in QA branch, drop temporary QA marks.
    const extras = scene
      .filter(
        (el) =>
          !el.isDeleted &&
          sourceOf(el) === "user-red" &&
          !knownFrameIds.has(el.id),
      )
      .map((el) => ({ ...el, opacity: 100 }));

    const restored = [...cloneElements(frameElements), ...cloneElements(extras)];
    setFramesSync(
      framesRef.current.map((item, index) =>
        index === qaNow.frameIndex ? { ...item, elements: restored } : item,
      ),
    );
    setQaSync(null);
    setPhaseSync("STEPPING");
    setLoadingSync(null);
    clearToast();
    setInput("");
    applyScene(restored);
  }

  function goBack() {
    if (loadingRef.current || phaseRef.current !== "STEPPING") return;
    const cur = cursorRef.current;
    if (cur <= 0) return;
    const currentFrame = framesRef.current[cur];
    if (!currentFrame) return;

    setPenSync(false);
    clearToast();
    const sceneNow = removeQaElements(
      boardRef.current?.getElements() ?? cloneElements(currentFrame.elements),
    );
    const updated = framesRef.current.map((item, index) =>
      index === cur ? { ...item, elements: cloneElements(sceneNow) } : item,
    );
    setFramesSync(updated);
    const prev = cur - 1;
    setCursorSync(prev);
    setInput("");
    applyScene(updated[prev].elements);
  }

  function navigateForward() {
    const cur = cursorRef.current;
    const all = framesRef.current;
    const nextFrame = all[cur + 1];
    if (!nextFrame) return;
    const currentFrame = all[cur];
    const sceneNow = removeQaElements(
      boardRef.current?.getElements() ?? (currentFrame ? cloneElements(currentFrame.elements) : []),
    );
    const updated = all.map((item, index) =>
      index === cur ? { ...item, elements: cloneElements(sceneNow) } : item,
    );
    setFramesSync(updated);
    clearToast();
    setPenSync(false);
    setQaSync(null);
    setCursorSync(cur + 1);
    setInput("");

    // Bring along any new red circles made on the earlier frame, dimmed.
    const nextIds = new Set(nextFrame.elements.map((el) => el.id));
    const carried = sceneNow
      .filter((el) => sourceOf(el) === "user-red" && !nextIds.has(el.id))
      .map((el) => ({ ...el, opacity: 35 }));
    applyScene([...cloneElements(nextFrame.elements), ...cloneElements(carried)]);
  }

  function handleNext() {
    if (loadingRef.current) return;
    const phaseNow = phaseRef.current;
    if (phaseNow === "QA_BRANCH") {
      exitQa();
      return;
    }
    if (phaseNow === "IDLE") {
      void startApiLesson(input);
      return;
    }
    const cur = cursorRef.current;
    const all = framesRef.current;
    const frame = all[cur];
    if (!frame) return;
    if (cur < all.length - 1) {
      navigateForward();
      return;
    }
    if (frame.done) {
      setResetOpen(true);
      return;
    }
    void requestNext();
  }

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (loadingRef.current) return;
    if (phaseRef.current === "IDLE") {
      void startApiLesson(input);
    } else {
      void askQuestion();
    }
  }

  function togglePen() {
    if (loadingRef.current || phaseRef.current === "IDLE") return;
    clearToast();
    setPenSync(!penActiveRef.current);
  }

  function handleClearRed() {
    if (loadingRef.current || phaseRef.current !== "STEPPING") return;
    clearToast();
    const cur = cursorRef.current;
    const currentFrame = framesRef.current[cur];
    const scene = removeQaElements(
      boardRef.current?.getElements() ?? (currentFrame ? cloneElements(currentFrame.elements) : []),
    );
    const cleaned = clearUserRedMarks(scene);
    if (cur >= 0) {
      setFramesSync(
        framesRef.current.map((item, index) =>
          index === cur ? { ...item, elements: cloneElements(cleaned) } : item,
        ),
      );
    }
    applyScene(cleaned);
  }

  function resetLesson() {
    runTokenRef.current += 1;
    abortRef.current?.abort();
    abortRef.current = null;
    setLoadingSync(null);
    setPenSync(false);
    clearToast();
    setResetOpen(false);
    setPhaseSync("IDLE");
    setFramesSync([]);
    setCursorSync(-1);
    setQaSync(null);
    setActiveModeSync(null);
    setLessonTitleSync("");
    setProblemSync("");
    setInput("");
    applyScene([]);
    requestAnimationFrame(() => {
      boardRef.current?.fitView();
      inputRef.current?.focus();
    });
  }

  function handleNewProblem() {
    if (loadingRef.current) return;
    const hasWork =
      phaseRef.current !== "IDLE" || (boardRef.current?.getElements().length ?? 0) > 0;
    if (hasWork) setResetOpen(true);
    else {
      inputRef.current?.focus();
    }
  }

  function handleSaveSettings(next: ApiSettings) {
    settingsRef.current = next;
    setSettings(next);
    saveSettings(next);
    setSettingsOpen(false);
    if (canUseApi(next)) {
      showInfo(`已保存：${next.model} 就绪。`);
    } else {
      showInfo("已保存。还没填 Key，当前可以看离线演示。");
    }
  }

  // ------------------------------------------------------------ derived UI

  const currentFrame = cursor >= 0 ? frames[cursor] ?? null : null;
  const atLatest = cursor >= 0 && cursor === frames.length - 1;
  const isDoneLatest = phase === "STEPPING" && atLatest && Boolean(currentFrame?.done);

  const subtitleText = loading
    ? LOADING_COPY[loading]
    : phase === "QA_BRANCH" && qa
      ? qa.say
      : currentFrame && phase === "STEPPING"
        ? currentFrame.say
        : IDLE_SUBTITLE;
  const subtitleMuted = phase === "IDLE" && !loading;
  const subtitleKicker = loading
    ? "落笔中"
    : phase === "QA_BRANCH"
      ? "答疑"
      : "教练";
  const rawSubtitleStage = loading
    ? ""
    : phase === "QA_BRANCH" && qa
      ? qa.stage || "红笔批注"
      : currentFrame && phase === "STEPPING"
        ? currentFrame.stage || ""
        : "";
  // Avoid showing the same word twice (e.g. kicker "答疑" + stage "答疑").
  const subtitleStage =
    rawSubtitleStage && rawSubtitleStage !== subtitleKicker ? rawSubtitleStage : "";

  let badgeText = "";
  let badgeTone: "normal" | "qa" | "done" = "normal";
  if (phase === "QA_BRANCH" && qa) {
    badgeText = `答疑第 ${qa.round} 轮 · 主线暂停`;
    badgeTone = "qa";
  } else if (phase === "STEPPING" && currentFrame) {
    const replay = cursor < frames.length - 1;
    const total = activeMode === "demo" ? DEMO_LESSON.turns.length : null;
    const stepPart = `第 ${cursor + 1}${total ? ` / ${total}` : ""} 笔`;
    const parts = [replay ? `回看 · ${stepPart}` : stepPart];
    if (currentFrame.stage) parts.push(currentFrame.stage);
    if (currentFrame.done && !replay) {
      parts.push("已讲完");
      badgeTone = "done";
    }
    badgeText = parts.join(" · ");
  }

  const modeBadge = activeMode ?? (apiReady ? "api" : "demo");
  const modeBadgeText =
    modeBadge === "demo" ? "离线演示" : settings.model.trim() || "已接入模型";
  const modeBadgeTitle =
    modeBadge === "demo"
      ? "当前使用内置离线演示课程（合并果子）"
      : `当前接入：${settings.model} @ ${settings.baseUrl}`;

  const primaryLabel = loading
    ? PRIMARY_LOADING_COPY[loading]
    : phase === "QA_BRANCH"
      ? "懂了，回到主线"
      : phase === "IDLE"
        ? "开始讲题"
        : isDoneLatest
          ? "讲完了 · 换一题"
          : "懂了，下一步";

  const primaryDisabled =
    isBusy || (phase === "IDLE" && input.trim().length === 0);

  const inputPlaceholder =
    phase === "IDLE"
      ? "把算法题贴进来，比如：合并果子，每次合并两堆，求最小总代价…"
      : phase === "QA_BRANCH"
        ? "还想追问什么？也可以再圈一处（不填就直接追问）"
        : "哪里没跟上？先圈一下，再补一句（不填也行）";

  const holdOpen = settingsOpen || resetOpen;

  const retryToast = () => {
    const action = retryActionRef.current;
    clearToast();
    action?.();
  };

  return (
    <div className="app-shell">
      <div className="ambient ambient-one" aria-hidden="true" />
      <div className="ambient ambient-two" aria-hidden="true" />

      <header className="topbar">
        <div className="brand" aria-label="ChalkStep">
          <span className="brand-mark" aria-hidden="true">
            <svg viewBox="0 0 36 36" role="presentation">
              <rect x="3" y="3" width="30" height="30" rx="9" fill="#f4d35e" />
              <path
                d="M9 22.5c3.2-6.8 6.8-7.6 8.7-2.8 1.4 3.6 4.1 3.3 5.4-.6 1-3 2.6-4.4 4.9-4.6"
                fill="none"
                stroke="#14221b"
                strokeWidth="2.7"
                strokeLinecap="round"
              />
              <circle cx="27.4" cy="11.4" r="2.1" fill="#e03131" />
            </svg>
          </span>
          <span className="brand-copy">
            <span className="brand-name">ChalkStep</span>
            <span className="brand-tag">一笔一句 · 算法教练</span>
          </span>
        </div>

        <div className="lesson-meta" title={lessonTitle || "新题 · 空画板"}>
          <span className={`lesson-status-dot${phase === "QA_BRANCH" ? " qa" : phase === "IDLE" ? " idle" : ""}`} />
          <span className="lesson-title">{lessonTitle || "新题 · 空画板"}</span>
          {phase === "QA_BRANCH" && <span className="lesson-flag">主线已挂起</span>}
        </div>

        <nav className="top-actions" aria-label="讲解控制">
          <button
            type="button"
            className="top-btn"
            onClick={goBack}
            disabled={isBusy || phase !== "STEPPING" || cursor <= 0}
            title="回到上一笔（查看历史帧）"
          >
            <ArrowLeft size={16} strokeWidth={2.1} />
            <span>上一步</span>
          </button>
          <button
            type="button"
            className="top-btn"
            onClick={handleNewProblem}
            disabled={isBusy || (phase === "IDLE" && frames.length === 0)}
            title="清空画板，换一道题"
          >
            <RotateCcw size={15} strokeWidth={2.1} />
            <span>新题</span>
          </button>
          <button
            type="button"
            className={`top-btn settings-trigger${apiReady ? " is-ready" : ""}`}
            onClick={() => {
              if (isBusy) return;
              if (penActiveRef.current) setPenSync(false);
              setSettingsOpen(true);
            }}
            disabled={isBusy}
            title="配置 OpenAI 兼容模型"
          >
            <Settings2 size={16} strokeWidth={2.1} />
            <span className="settings-trigger-label">{apiReady ? settings.model : "接入模型"}</span>
            <i className="settings-status-dot" aria-hidden="true" />
          </button>
        </nav>
      </header>

      <main className="stage">
        <section className="board-shell" aria-label="算法黑板">
          <BoardCanvas
            ref={boardRef}
            penActive={penActive}
            onPenActiveChange={handlePenActiveChange}
            onRedCountChange={setRedCount}
            onZoomChange={setZoom}
          >
            {loading && <div className="canvas-shield" aria-hidden="true" />}

            {phase === "IDLE" && !loading && (
              <div className="empty-layer">
                <div className="empty-inner">
                  <div className="empty-copy">
                    <p className="empty-eyebrow">
                      <span className="eyebrow-rule" />
                      极简黑板式算法教练
                    </p>
                    <h1>
                      别听一屏大道理，
                      <br />
                      <span className="headline-mark">先看一笔。</span>
                    </h1>
                    <p className="empty-lead">
                      教练每次只画 1～2 笔、只说一句话。卡住了，就拿起红笔在图上圈出来，直接问。
                    </p>
                    <div className="empty-actions">
                      <button
                        type="button"
                        className="empty-demo-btn"
                        data-board-ui
                        onClick={() => void startDemo()}
                      >
                        <span className="empty-demo-icon">
                          <Play size={14} fill="currentColor" strokeWidth={0} />
                        </span>
                        看一段演示
                        <span className="empty-demo-meta">合并果子 · {DEMO_LESSON.turns.length} 笔</span>
                      </button>
                      <span className="empty-hint">
                        或在下方输入题目，回车开讲
                      </span>
                    </div>
                  </div>

                  <div className="empty-sketch" aria-hidden="true">
                    <svg viewBox="0 0 348 264" role="presentation">
                      <rect
                        x="10"
                        y="8"
                        width="328"
                        height="248"
                        rx="20"
                        fill="#fffdf7"
                        stroke="#e6dcc8"
                        strokeWidth="1.6"
                      />
                      <text x="34" y="42" className="sketch-kicker">
                        教练的板书节奏
                      </text>
                      <path
                        d="M33 54c42-4 94-4 146 0"
                        fill="none"
                        stroke="#e8dfcc"
                        strokeWidth="2"
                        strokeLinecap="round"
                      />

                      <g transform="rotate(-2 174 126)">
                        <path
                          d="M38 98c1-5 6-7 13-7h48c8 0 12 2 12 8v38c0 6-4 8-12 8H52c-9 0-14-3-14-9z"
                          fill="#e7f0fa"
                          stroke="#1971c2"
                          strokeWidth="2.4"
                          strokeLinejoin="round"
                        />
                        <text x="75" y="125" textAnchor="middle" className="sketch-node">
                          痛点
                        </text>

                        <path
                          d="M148 99c1-5 6-7 13-7h46c8 0 12 2 12 8v38c0 6-4 8-12 8h-46c-9 0-14-3-14-9z"
                          fill="#fff3df"
                          stroke="#e8590c"
                          strokeWidth="2.4"
                          strokeLinejoin="round"
                        />
                        <text x="184" y="125" textAnchor="middle" className="sketch-node">
                          试错
                        </text>

                        <path
                          d="M256 99c1-5 6-7 13-7h44c8 0 12 2 12 8v38c0 6-4 8-12 8h-44c-9 0-14-3-14-9z"
                          fill="#e6f4f1"
                          stroke="#0c8599"
                          strokeWidth="2.4"
                          strokeLinejoin="round"
                        />
                        <text x="290" y="125" textAnchor="middle" className="sketch-node">
                          转向
                        </text>
                      </g>

                      <path
                        d="M126 112c7-3 12-2 17 1m-6-6 6 6-7 4"
                        fill="none"
                        stroke="#55635b"
                        strokeWidth="2.2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                      <path
                        d="M233 112c7-3 12-2 17 1m-6-6 6 6-7 4"
                        fill="none"
                        stroke="#55635b"
                        strokeWidth="2.2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />

                      {/* hand-drawn red circle around “试错” */}
                      <path
                        d="M140 120c-6-24 20-40 52-38 29 2 46 17 43 38-3 22-27 34-56 32-27-2-43-15-39-38"
                        fill="none"
                        stroke="#e03131"
                        strokeWidth="4"
                        strokeLinecap="round"
                        opacity="0.92"
                      />
                      <path
                        d="M143 107c8-17 32-27 59-23 22 3 35 14 35 28"
                        fill="none"
                        stroke="#e03131"
                        strokeWidth="2.2"
                        strokeLinecap="round"
                        opacity="0.72"
                      />
                      <text x="243" y="81" className="sketch-question">
                        ?
                      </text>

                      <text x="34" y="196" className="sketch-caption">
                        一次只走一步，说完就停。
                      </text>
                      <g transform="rotate(-3 100 222)">
                        <rect x="34" y="209" width="108" height="28" rx="7" fill="#fff1b8" />
                        <text x="88" y="228" textAnchor="middle" className="sketch-sticky">
                          卡住就圈出来
                        </text>
                      </g>
                      <path
                        d="M188 222c30 5 63 5 98-1"
                        fill="none"
                        stroke="#d8cdb6"
                        strokeWidth="2"
                        strokeLinecap="round"
                        strokeDasharray="3 7"
                      />
                      <g transform="rotate(24 300 214)">
                        <rect x="284" y="208" width="42" height="9" rx="4.5" fill="#e03131" />
                        <path d="M326 208l8 3v4l-8 3z" fill="#f3c1b8" />
                        <rect x="274" y="208" width="12" height="9" rx="3" fill="#2c3a33" />
                      </g>
                    </svg>
                  </div>
                </div>
              </div>
            )}

            {phase === "IDLE" && loading === "start" && (
              <div className="starting-layer">
                <div className="chalk-dots" aria-hidden="true">
                  <span />
                  <span />
                  <span />
                </div>
                <p>正在读题，第一笔马上落下…</p>
              </div>
            )}

            {penActive && !loading && !toast && phase !== "IDLE" && (
              <div className="pen-banner" aria-live="polite">
                <span className="red-dot" />
                红笔已拿起 · 在图上圈出不懂的地方
                <kbd>Esc</kbd>
                放下
              </div>
            )}

            {phase !== "IDLE" && (
              <div className="board-tools" data-board-ui>
                <button
                  type="button"
                  data-board-ui
                  className={`board-tool pen-tool${penActive ? " is-active" : ""}`}
                  onClick={togglePen}
                  disabled={isBusy}
                  aria-pressed={penActive}
                  title={penActive ? "放下红笔（Esc）" : "拿起红笔，在画板上圈画"}
                >
                  <PenLine size={16} strokeWidth={2.2} />
                  <span>{penActive ? "红笔圈画中" : "红笔圈画"}</span>
                </button>
                {redCount > 0 && phase !== "QA_BRANCH" && (
                  <button
                    type="button"
                    data-board-ui
                    className="board-tool"
                    onClick={handleClearRed}
                    disabled={isBusy}
                    title="清掉自己画的红笔，保留教练的板书"
                  >
                    <Eraser size={15} strokeWidth={2.1} />
                    <span>清红笔</span>
                  </button>
                )}
              </div>
            )}

            {badgeText && (
              <div className={`board-badge ${badgeTone}`}>
                <i />
                {badgeText}
              </div>
            )}

            <div className="zoom-rail" data-board-ui>
              <button
                type="button"
                data-board-ui
                onClick={() => boardRef.current?.zoomBy(1 / 1.15)}
                disabled={isBusy}
                aria-label="缩小画板"
                title="缩小"
              >
                <Minus size={15} strokeWidth={2.2} />
              </button>
              <button
                type="button"
                data-board-ui
                className="zoom-value"
                onClick={() => boardRef.current?.fitView()}
                disabled={isBusy}
                title="点击适应画板"
              >
                {Math.round(zoom * 100)}%
              </button>
              <button
                type="button"
                data-board-ui
                onClick={() => boardRef.current?.zoomBy(1.15)}
                disabled={isBusy}
                aria-label="放大画板"
                title="放大"
              >
                <Plus size={15} strokeWidth={2.2} />
              </button>
              <span className="zoom-divider" aria-hidden="true" />
              <button
                type="button"
                data-board-ui
                onClick={() => boardRef.current?.fitView()}
                disabled={isBusy}
                aria-label="适应画板"
                title="适应画板"
              >
                <Maximize2 size={14} strokeWidth={2.1} />
              </button>
            </div>

            {toast && (
              <div className={`toast ${toast.tone}`} role="alert" data-board-ui>
                <span className="toast-mark" aria-hidden="true">
                  {toast.tone === "error" ? "!" : "i"}
                </span>
                <span className="toast-text">{toast.message}</span>
                {toast.hasRetry && (
                  <button
                    type="button"
                    data-board-ui
                    className="toast-action"
                    onClick={retryToast}
                  >
                    <RotateCcw size={13} strokeWidth={2.2} />
                    重试
                  </button>
                )}
                <button
                  type="button"
                  data-board-ui
                  className="toast-close"
                  onClick={clearToast}
                  aria-label="关闭提示"
                >
                  <X size={14} strokeWidth={2.2} />
                </button>
              </div>
            )}
          </BoardCanvas>
        </section>
      </main>

      <footer className="dock">
        <div
          className={`subtitle-bar${subtitleMuted ? " muted" : ""}${loading ? " loading" : ""}${phase === "QA_BRANCH" && !loading ? " qa" : ""}`}
          aria-live="polite"
        >
          <span className="subtitle-kicker">
            {loading ? (
              <LoaderCircle size={13} className="spin" strokeWidth={2.4} />
            ) : phase === "QA_BRANCH" ? (
              <PenLine size={13} strokeWidth={2.4} />
            ) : (
              <Sparkles size={13} strokeWidth={2.2} />
            )}
            {subtitleKicker}
          </span>
          <p className="subtitle-text" key={`${phase}-${cursor}-${qa?.round ?? 0}-${loading ?? ""}`}>
            {subtitleText}
          </p>
          {subtitleStage && <span className="subtitle-stage">{subtitleStage}</span>}
        </div>

        <form className="composer" onSubmit={handleSubmit}>
          <div className={`input-shell${isBusy ? " is-busy" : ""}`}>
            <span className={`mode-pill ${modeBadge}`} title={modeBadgeTitle}>
              <i aria-hidden="true" />
              {modeBadgeText}
            </span>
            <input
              ref={inputRef}
              className="composer-input"
              value={input}
              onChange={(event) => setInput(event.target.value)}
              placeholder={inputPlaceholder}
              disabled={isBusy}
              aria-label={phase === "IDLE" ? "输入算法题目" : "补充问题"}
              maxLength={2000}
              autoComplete="off"
              spellCheck={false}
            />
          </div>

          <div className="composer-actions">
            {isBusy ? (
              <button type="button" className="btn ghost" onClick={cancelRequest}>
                取消
              </button>
            ) : phase !== "IDLE" ? (
              <button
                type="button"
                className="btn ghost ask-btn"
                onClick={() => void askQuestion()}
                title={phase === "QA_BRANCH" ? "继续追问（不会推进主线）" : "暂停主线，就地答疑"}
              >
                <CircleHelp size={16} strokeWidth={2.1} />
                <span>{phase === "QA_BRANCH" ? "再问一句" : "这里不懂 / 提问"}</span>
              </button>
            ) : null}

            {phase === "IDLE" && !isBusy && (
              <button
                type="button"
                className="btn ghost demo-btn"
                onClick={() => void startDemo()}
                title="不用 API Key，先看一段合并果子的离线演示"
              >
                <Play size={14} fill="currentColor" strokeWidth={0} />
                看演示
              </button>
            )}

            <button
              type="button"
              className={`btn primary primary-btn${isDoneLatest ? " is-done" : ""}`}
              onClick={handleNext}
              disabled={primaryDisabled}
              title={
                phase === "QA_BRANCH"
                  ? "清除答疑批注，回到主线"
                  : phase === "STEPPING" && !atLatest
                    ? "前进到已生成的下一步"
                    : undefined
              }
            >
              {isBusy ? (
                <LoaderCircle size={17} className="spin" strokeWidth={2.3} />
              ) : phase === "QA_BRANCH" ? (
                <Check size={17} strokeWidth={2.5} />
              ) : isDoneLatest ? (
                <RotateCcw size={16} strokeWidth={2.3} />
              ) : (
                <ArrowRight size={17} strokeWidth={2.4} />
              )}
              <span>{primaryLabel}</span>
            </button>
          </div>
        </form>
      </footer>

      {settingsOpen && (
        <SettingsModal
          open
          settings={settings}
          onClose={() => setSettingsOpen(false)}
          onSave={handleSaveSettings}
        />
      )}
      <ConfirmDialog
        open={resetOpen}
        title="擦掉这块黑板？"
        body="当前讲解、历史步骤和红笔圈画都会清空，API 设置会保留。"
        confirmLabel="擦掉，换一题"
        cancelLabel="继续讲"
        onCancel={() => setResetOpen(false)}
        onConfirm={resetLesson}
      />
      {holdOpen && <span className="sr-only" aria-live="polite">对话框已打开</span>}
    </div>
  );
}
