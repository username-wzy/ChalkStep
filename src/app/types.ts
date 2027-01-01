/**
 * Domain types for a coaching session. No React, no DOM: the controller,
 * the view-model selectors and the UI components all speak this vocabulary.
 */
import type {
  ApiSettings,
  CoachPlan,
  CoachPlanRequestContext,
  CoachRequestContext,
  CoachRevisionRequestContext,
  CoachStep,
  CoachTurn,
  QaExchange,
  RedMarkContext,
  SceneElement,
} from "../coach/types";

export type Phase = "IDLE" | "STEPPING" | "QA_BRANCH";
export type LoadingKind = "start" | "qa" | "followup" | "rewrite";
export type ActiveMode = "demo" | "api" | null;

/** One rendered step of the lesson: a full board snapshot plus its caption. */
export interface Frame {
  id: string;
  elements: SceneElement[];
  say: string;
  stage?: string;
  done: boolean;
  step: number;
  /** Q&A asked on this step; non-empty unlocks "rewrite from here". */
  qaHistory: QaExchange[];
}

/** State of the temporary QA branch hanging off a main-line step. */
export interface QaInfo {
  baseElements: SceneElement[];
  frameIndex: number;
  step: number;
  round: number;
  say: string;
  stage?: string;
  lastQuestion: string;
  history: QaExchange[];
}

export interface ToastState {
  message: string;
  tone: "error" | "info";
  hasRetry?: boolean;
}

export interface DialogsState {
  settings: boolean;
  diagnostics: boolean;
  reset: boolean;
}

/** Everything the lesson session knows. Rendered snapshots derive from it. */
export interface LessonState {
  phase: Phase;
  frames: Frame[];
  cursor: number;
  qa: QaInfo | null;
  activeMode: ActiveMode;
  lessonTitle: string;
  problem: string;
  loading: LoadingKind | null;
  input: string;
  penActive: boolean;
  settings: ApiSettings;
  toast: ToastState | null;
  dialogs: DialogsState;
}

/* ------------------------------------------------------------------ */
/* Ports (dependencies injected into the controller)                    */
/* ------------------------------------------------------------------ */

/** Imperative bridge to the Excalidraw canvas. */
export interface BoardBridge {
  applyScene(elements: readonly SceneElement[]): void;
  getElements(): SceneElement[] | null;
  getAppState(): unknown | null;
  fitView(): void;
  setPen(active: boolean): void;
}

/** Focus control for the composer input (kept out of the controller's DOM-free core). */
export interface InputPort {
  focus(): void;
  blur(): void;
}

export interface LessonApi {
  requestPlan(args: {
    settings: ApiSettings;
    context: CoachPlanRequestContext;
    signal?: AbortSignal;
  }): Promise<CoachPlan>;
  requestTurn(args: {
    settings: ApiSettings;
    context: CoachRequestContext;
    imageDataUrl?: string | null;
    signal?: AbortSignal;
  }): Promise<CoachTurn>;
  requestRevision(args: {
    settings: ApiSettings;
    context: CoachRevisionRequestContext;
    signal?: AbortSignal;
  }): Promise<CoachPlan>;
}

export interface SettingsStore {
  load(): ApiSettings;
  save(settings: ApiSettings): void;
  canUseApi(settings: ApiSettings): boolean;
}

export interface DemoBundle {
  lesson: { title: string; problem: string; turns: CoachStep[] };
  buildAnswer(args: {
    stepIndex: number;
    question: string;
    redMarks: RedMarkContext | null;
  }): CoachTurn;
}

/** Exports the board as a JPEG data URL (or null when there is nothing to draw). */
export type SnapshotCapture = (
  elements: readonly SceneElement[],
  appState: Record<string, unknown>,
) => Promise<string | null>;

export interface LessonDeps {
  board: BoardBridge;
  input: InputPort;
  /** The model client (real one, or a fake in tests). */
  api: LessonApi;
  /** Settings persistence + usability check. */
  settingsStore: SettingsStore;
  /** Offline demo lesson and its scripted answers. */
  demo: DemoBundle;
  /** Board screenshot exporter used for vision questions. */
  capture: SnapshotCapture;
  /** Defaults to crypto.randomUUID / Math.random. */
  makeId?: () => string;
  /** Defaults to window.setTimeout. */
  sleep?: (ms: number) => Promise<void>;
  /** Defaults to requestAnimationFrame (falls back to setTimeout). */
  nextFrame?: (callback: () => void) => void;
  /** Defaults to global setTimeout / clearTimeout. */
  schedule?: (callback: () => void, ms: number) => unknown;
  cancelSchedule?: (handle: unknown) => void;
}

/* ------------------------------------------------------------------ */
/* Controller contract                                                  */
/* ------------------------------------------------------------------ */

/** Every user intent the UI can trigger. All logic lives in the controller. */
export type LessonActions = {
  setInput(value: string): void;
  submit(): Promise<void>;
  startDemo(): Promise<void>;
  startApiLesson(rawText?: string): Promise<void>;
  askQuestion(rawInput?: string): Promise<void>;
  askFollowUp(rawInput?: string): Promise<void>;
  exitQa(): void;
  goBack(): void;
  nextStep(): void;
  jumpTo(target: number): void;
  rewriteFromHere(): Promise<void>;
  togglePen(): void;
  lowerPen(): void;
  onPenActiveChange(active: boolean): void;
  clearRed(): void;
  requestNewProblem(): void;
  confirmReset(): void;
  cancelReset(): void;
  openSettings(): void;
  closeSettings(): void;
  saveSettings(next: ApiSettings): void;
  openDiagnostics(): void;
  closeDiagnostics(): void;
  cancelRequest(): void;
  dismissToast(): void;
  retryToast(): void;
};

export interface LessonController {
  getState(): LessonState;
  subscribe(listener: () => void): () => void;
  actions: LessonActions;
  /** Aborts in-flight work and drops timers; useful for tests and unmount. */
  dispose(): void;
}
