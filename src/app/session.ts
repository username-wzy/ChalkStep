/**
 * Session core: the state container plus shared plumbing (toast queue, run
 * tokens, board bridge helpers). Action modules in `./actions/*` build on
 * this core; `controller.ts` assembles them into the public controller.
 */
import { describeCoachError } from "../coach/client";
import { cloneElements } from "../coach/adapter";
import type { SceneElement } from "../coach/types";
import { brightenElements } from "./scene";
import type {
  DialogsState,
  LessonDeps,
  LessonState,
  ToastState,
} from "./types";

const INFO_TOAST_MS = 4200;
const ERROR_TOAST_MS = 5200;

export interface SessionCore {
  readonly deps: LessonDeps;
  getState(): LessonState;
  setState(patch: Partial<LessonState>): void;
  patchDialogs(patch: Partial<DialogsState>): void;
  subscribe(listener: () => void): () => void;

  clearToast(): void;
  showError(error: unknown, retry?: () => void): void;
  showInfo(message: string): void;
  /** Retry callback of the currently visible error toast (if any). */
  takeRetry(): (() => void) | null;

  beginRun(): { token: number; controller: AbortController };
  isCurrentRun(token: number): boolean;
  cancelRun(): void;

  makeId(): string;
  sleep(ms: number): Promise<void>;

  applyScene(elements: readonly SceneElement[]): void;
  fitViewSoon(): void;
  /** Runs `callback` on the next animation frame (tests inject a sync one). */
  afterPaint(callback: () => void): void;
  sceneFromBoard(fallback: readonly SceneElement[]): SceneElement[];
  /** Bright board snapshot for vision models, or null when unavailable. */
  captureBoard(scene: readonly SceneElement[]): Promise<string | null>;
  setPen(active: boolean): void;

  dispose(): void;
}

export function isAbortedError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const candidate = error as { kind?: string; name?: string };
  return candidate.kind === "aborted" || candidate.name === "AbortError";
}

function createInitialState(settings: LessonState["settings"]): LessonState {
  return {
    phase: "IDLE",
    frames: [],
    cursor: -1,
    qa: null,
    activeMode: null,
    lessonTitle: "",
    problem: "",
    loading: null,
    input: "",
    penActive: false,
    settings,
    toast: null,
    dialogs: { settings: false, diagnostics: false, reset: false },
  };
}

export function createSessionCore(deps: LessonDeps): SessionCore {
  const makeId = deps.makeId ?? (() => {
    try {
      if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
        return crypto.randomUUID();
      }
    } catch {
      /* fall through */
    }
    return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  });
  const sleep =
    deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const schedule = deps.schedule ?? ((callback: () => void, ms: number) => setTimeout(callback, ms));
  const cancelSchedule =
    deps.cancelSchedule ?? ((handle: unknown) => clearTimeout(handle as ReturnType<typeof setTimeout>));
  const nextFrame =
    deps.nextFrame ??
    ((callback: () => void) => {
      if (typeof requestAnimationFrame === "function") requestAnimationFrame(callback);
      else setTimeout(callback, 0);
    });

  /* ------------------------------------------------------------ store */

  let state: LessonState = createInitialState(deps.settingsStore.load());
  // Wrapped entries so the same listener subscribed twice can be removed once.
  const listeners = new Set<{ notify: () => void }>();

  const getState = (): LessonState => state;

  const setState = (patch: Partial<LessonState>): void => {
    let changed = false;
    for (const key of Object.keys(patch) as Array<keyof LessonState>) {
      if (!Object.is(state[key], patch[key])) {
        changed = true;
        break;
      }
    }
    if (!changed) return;
    state = { ...state, ...patch };
    for (const entry of Array.from(listeners)) entry.notify();
  };

  const patchDialogs = (patch: Partial<DialogsState>): void => {
    let changed = false;
    for (const key of Object.keys(patch) as Array<keyof DialogsState>) {
      if (patch[key] !== undefined && state.dialogs[key] !== patch[key]) {
        changed = true;
        break;
      }
    }
    if (!changed) return;
    setState({ dialogs: { ...state.dialogs, ...patch } });
  };

  const subscribe = (listener: () => void): (() => void) => {
    const entry = { notify: listener };
    listeners.add(entry);
    return () => {
      listeners.delete(entry);
    };
  };

  /* ----------------------------------------------------------- toasts */

  let retryAction: (() => void) | null = null;
  let toastTimer: unknown = null;

  const clearToastTimer = (): void => {
    if (toastTimer !== null) {
      cancelSchedule(toastTimer);
      toastTimer = null;
    }
  };

  const clearToast = (): void => {
    clearToastTimer();
    retryAction = null;
    setState({ toast: null });
  };

  const showToast = (toast: ToastState, retry?: () => void): void => {
    clearToastTimer();
    retryAction = retry ?? null;
    setState({ toast });
    // Retryable errors stay until the user retries, dismisses or acts again.
    if (!(toast.tone === "error" && toast.hasRetry)) {
      const delay = toast.tone === "info" ? INFO_TOAST_MS : ERROR_TOAST_MS;
      toastTimer = schedule(() => {
        toastTimer = null;
        retryAction = null;
        setState({ toast: null });
      }, delay);
    }
  };

  const showError = (error: unknown, retry?: () => void): void => {
    showToast({ message: describeCoachError(error), tone: "error", hasRetry: Boolean(retry) }, retry);
  };

  const showInfo = (message: string): void => {
    showToast({ message, tone: "info" });
  };

  const takeRetry = (): (() => void) | null => retryAction;

  /* --------------------------------------------------- run bookkeeping */

  let runToken = 0;
  let abortController: AbortController | null = null;

  const beginRun = (): { token: number; controller: AbortController } => {
    abortController?.abort();
    const controller = new AbortController();
    abortController = controller;
    runToken += 1;
    return { token: runToken, controller };
  };

  const isCurrentRun = (token: number): boolean => token === runToken;

  const cancelRun = (): void => {
    runToken += 1;
    abortController?.abort();
    abortController = null;
    setState({ loading: null });
  };

  /* ------------------------------------------------------------ board */

  const applyScene = (elements: readonly SceneElement[]): void => {
    deps.board.applyScene(elements);
  };

  const fitViewSoon = (): void => {
    nextFrame(() => deps.board.fitView());
  };

  const afterPaint = (callback: () => void): void => {
    nextFrame(callback);
  };

  const sceneFromBoard = (fallback: readonly SceneElement[]): SceneElement[] =>
    deps.board.getElements() ?? cloneElements(fallback);

  const captureBoard = async (scene: readonly SceneElement[]): Promise<string | null> => {
    const appState = deps.board.getAppState();
    if (!appState) return null;
    return deps.capture(brightenElements(scene), appState as Record<string, unknown>);
  };

  const setPen = (active: boolean): void => {
    if (state.penActive !== active) setState({ penActive: active });
    deps.board.setPen(active);
  };

  const dispose = (): void => {
    runToken += 1;
    abortController?.abort();
    abortController = null;
    clearToastTimer();
    listeners.clear();
  };

  return {
    deps,
    getState,
    setState,
    patchDialogs,
    subscribe,
    clearToast,
    showError,
    showInfo,
    takeRetry,
    beginRun,
    isCurrentRun,
    cancelRun,
    makeId,
    sleep,
    applyScene,
    fitViewSoon,
    afterPaint,
    sceneFromBoard,
    captureBoard,
    setPen,
    dispose,
  };
}
