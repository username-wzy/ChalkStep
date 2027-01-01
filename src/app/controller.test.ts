import { describe, expect, it, vi } from "vitest";
import { CoachApiError } from "../coach/client";
import type {
  ApiSettings,
  CoachPlan,
  CoachStep,
  CoachTurn,
  RedMarkContext,
  SceneElement,
} from "../coach/types";
import { createLessonController } from "./controller";
import type {
  BoardBridge,
  DemoBundle,
  LessonApi,
  LessonController,
  LessonDeps,
  SettingsStore,
} from "./types";

/* ------------------------------------------------------------------ */
/* Fixtures                                                            */
/* ------------------------------------------------------------------ */

const API_SETTINGS: ApiSettings = {
  baseUrl: "https://api.example.com/v1",
  apiKey: "sk-test",
  model: "tester-1",
  includeScreenshot: true,
  reasoningEffort: "auto",
};

const step = (say: string, id: string, extra: Partial<CoachStep> = {}): CoachStep => ({
  say,
  stage: "阶段",
  ops: [{ type: "add_text", id, x: 80, y: 80, text: id, fontSize: 24 }],
  ...extra,
});

const makePlan = (says: string[], title: string | null = "测试课"): CoachPlan => ({
  ...(title ? { title } : {}),
  steps: says.map((say, i) => ({
    ...step(say, `t${i + 1}`),
    ...(i === says.length - 1 ? { done: true } : {}),
  })),
});

const qaTurn = (say: string, id = "q1"): CoachTurn => ({
  say,
  stage: "答疑",
  ops: [{ type: "add_ellipse", id, x: 90, y: 90, w: 60, h: 40 }],
});

const redStroke = (id: string): SceneElement =>
  ({
    id,
    type: "freedraw",
    x: 10,
    y: 10,
    width: 20,
    height: 20,
    opacity: 100,
    isDeleted: false,
    points: [
      [0, 0],
      [20, 20],
    ],
    customData: { source: "user-red" },
  }) as unknown as SceneElement;

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
}

function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

interface FakeBoard {
  bridge: BoardBridge;
  calls: { applyScene: SceneElement[][]; setPen: boolean[]; fitView: number };
  getElements(): SceneElement[];
  setElements(elements: SceneElement[]): void;
}

function createFakeBoard(): FakeBoard {
  let elements: SceneElement[] = [];
  const calls = { applyScene: [] as SceneElement[][], setPen: [] as boolean[], fitView: 0 };
  const bridge: BoardBridge = {
    applyScene: (next) => {
      elements = [...next];
      calls.applyScene.push(elements);
    },
    getElements: () => [...elements],
    getAppState: () => ({ zoom: { value: 1 } }),
    fitView: () => {
      calls.fitView += 1;
    },
    setPen: (active) => {
      calls.setPen.push(active);
    },
  };
  return {
    bridge,
    calls,
    getElements: () => [...elements],
    setElements: (next) => {
      elements = [...next];
    },
  };
}

interface FakeApi {
  api: LessonApi;
  planCalls: Array<Parameters<LessonApi["requestPlan"]>[0]>;
  turnCalls: Array<Parameters<LessonApi["requestTurn"]>[0]>;
  revisionCalls: Array<Parameters<LessonApi["requestRevision"]>[0]>;
  pendingPlan: Array<Deferred<CoachPlan>>;
  pendingTurn: Array<Deferred<CoachTurn>>;
  pendingRevision: Array<Deferred<CoachPlan>>;
}

function createFakeApi(): FakeApi {
  const planCalls: FakeApi["planCalls"] = [];
  const turnCalls: FakeApi["turnCalls"] = [];
  const revisionCalls: FakeApi["revisionCalls"] = [];
  const pendingPlan: FakeApi["pendingPlan"] = [];
  const pendingTurn: FakeApi["pendingTurn"] = [];
  const pendingRevision: FakeApi["pendingRevision"] = [];
  const api: LessonApi = {
    requestPlan: (args) => {
      planCalls.push(args);
      const deferred = createDeferred<CoachPlan>();
      pendingPlan.push(deferred);
      return deferred.promise;
    },
    requestTurn: (args) => {
      turnCalls.push(args);
      const deferred = createDeferred<CoachTurn>();
      pendingTurn.push(deferred);
      return deferred.promise;
    },
    requestRevision: (args) => {
      revisionCalls.push(args);
      const deferred = createDeferred<CoachPlan>();
      pendingRevision.push(deferred);
      return deferred.promise;
    },
  };
  return { api, planCalls, turnCalls, revisionCalls, pendingPlan, pendingTurn, pendingRevision };
}

interface Timer {
  id: number;
  fn: () => void;
  ms: number;
}

interface Harness {
  controller: LessonController;
  actions: LessonController["actions"];
  state(): ReturnType<LessonController["getState"]>;
  board: FakeBoard;
  api: FakeApi;
  settingsStore: SettingsStore & { saved: ApiSettings[] };
  demo: DemoBundle & { buildAnswer: ReturnType<typeof vi.fn> };
  input: { focusCalls: number; blurCalls: number };
  captureCalls: Array<{ elements: readonly SceneElement[]; appState: Record<string, unknown> }>;
  timers: Timer[];
  runTimers(): void;
  flush(): Promise<void>;
}

function setup(overrides: Partial<LessonDeps> = {}, settings: ApiSettings = API_SETTINGS): Harness {
  const board = createFakeBoard();
  const api = createFakeApi();
  const settingsStore: Harness["settingsStore"] = {
    saved: [],
    load: () => ({ ...settings }),
    save: (next) => {
      settingsStore.saved.push(next);
    },
    canUseApi: (s) => Boolean(s.apiKey.trim()) && Boolean(s.model.trim()),
  };
  const demo: Harness["demo"] = {
    lesson: {
      title: "演示课",
      problem: "演示题",
      turns: [step("演示第一句", "d1"), step("演示第二句", "d2", { done: true })],
    },
    buildAnswer: vi.fn(
      (args: { stepIndex: number; question: string; redMarks: RedMarkContext | null }): CoachTurn => ({
        say: `演示答疑：${args.question}`,
        ops: [{ type: "add_text", id: "demo-qa", x: 40, y: 40, text: "答", fontSize: 22 }],
      }),
    ),
  };
  const input = {
    focusCalls: 0,
    blurCalls: 0,
    focus() {
      input.focusCalls += 1;
    },
    blur() {
      input.blurCalls += 1;
    },
  };
  const captureCalls: Harness["captureCalls"] = [];
  const timers: Timer[] = [];
  let timerId = 0;
  let idCounter = 0;

  const controller = createLessonController({
    board: board.bridge,
    input,
    api: api.api,
    settingsStore,
    demo,
    capture: async (elements, appState) => {
      captureCalls.push({ elements, appState });
      return "data:image/jpeg;base64,AAA";
    },
    makeId: () => `id-${++idCounter}`,
    sleep: async () => {},
    nextFrame: (callback) => callback(),
    schedule: (callback, ms) => {
      const id = ++timerId;
      timers.push({ id, fn: callback, ms });
      return id;
    },
    cancelSchedule: (handle) => {
      const index = timers.findIndex((timer) => timer.id === handle);
      if (index >= 0) timers.splice(index, 1);
    },
    ...overrides,
  });

  return {
    controller,
    actions: controller.actions,
    state: () => controller.getState(),
    board,
    api,
    settingsStore,
    demo,
    input,
    captureCalls,
    timers,
    runTimers() {
      const due = timers.splice(0, timers.length);
      for (const timer of due) timer.fn();
    },
    flush: () => new Promise<void>((resolve) => setTimeout(resolve, 0)),
  };
}

/** Starts an API lesson and resolves the pending plan immediately. */
async function startLesson(h: Harness, says: string[] = ["第一句", "第二句", "第三句"], title?: string) {
  const pending = h.actions.startApiLesson("合并果子");
  h.api.pendingPlan[0].resolve(makePlan(says, title));
  await pending;
}

async function askAndAnswer(h: Harness, question: string, turn: CoachTurn = qaTurn("圈这里解释")) {
  const pending = h.actions.askQuestion(question);
  // Asking first exports the board screenshot (async), then calls the model.
  await h.flush();
  h.api.pendingTurn[h.api.pendingTurn.length - 1].resolve(turn);
  await pending;
}

/* ------------------------------------------------------------------ */
/* Tests                                                               */
/* ------------------------------------------------------------------ */

describe("lesson controller: startApiLesson", () => {
  it("generates the whole lesson in one request and shows frame 0", async () => {
    const h = setup();
    const pending = h.actions.startApiLesson("  合并果子  ");
    expect(h.state().loading).toBe("start");
    expect(h.state().phase).toBe("IDLE");
    expect(h.api.planCalls).toHaveLength(1);
    expect(h.api.planCalls[0].context).toEqual({ problem: "合并果子" });
    expect(h.api.planCalls[0].settings).toEqual(API_SETTINGS);
    expect(h.board.calls.applyScene[0]).toEqual([]);
    expect(h.board.calls.setPen).toContain(false);

    h.api.pendingPlan[0].resolve(makePlan(["第一句", "第二句"], "果盘"));
    await pending;

    const s = h.state();
    expect(s.phase).toBe("STEPPING");
    expect(s.cursor).toBe(0);
    expect(s.frames).toHaveLength(2);
    expect(s.frames.map((f) => f.id)).toEqual(["id-1", "id-2"]);
    expect(s.frames[1].done).toBe(true);
    expect(s.lessonTitle).toBe("果盘");
    expect(s.problem).toBe("合并果子");
    expect(s.input).toBe("");
    expect(s.loading).toBeNull();
    expect(s.activeMode).toBe("api");
    expect(s.cursor).toBe(0);
    expect(h.board.getElements()).toEqual(s.frames[0].elements);
    expect(h.input.blurCalls).toBe(1);
  });

  it("falls back to a title derived from the problem when the plan has none", async () => {
    const h = setup();
    const pending = h.actions.startApiLesson("# AT_abc490_e 买 T 恤\n题目正文");
    h.api.pendingPlan[0].resolve(makePlan(["第一句", "第二句"], null));
    await pending;
    expect(h.state().lessonTitle).toBe("ATabc490e 买 T 恤");
  });

  it("opens settings with an info toast when no API key is configured", () => {
    const h = setup({}, { ...API_SETTINGS, apiKey: "" });
    void h.actions.startApiLesson("题目");
    expect(h.api.planCalls).toHaveLength(0);
    expect(h.state().phase).toBe("IDLE");
    expect(h.state().loading).toBeNull();
    expect(h.state().dialogs.settings).toBe(true);
    expect(h.state().toast).toMatchObject({ tone: "info" });
    expect(h.state().toast?.message).toContain("还没接模型");
    expect(h.timers).toHaveLength(1);
    expect(h.timers[0].ms).toBe(4200);
    h.runTimers();
    expect(h.state().toast).toBeNull();
  });

  it("ignores blank problem text", async () => {
    const h = setup();
    await h.actions.startApiLesson("   ");
    expect(h.api.planCalls).toHaveLength(0);
    expect(h.state().phase).toBe("IDLE");
  });

  it("surfaces failures as a retryable toast and retries on demand", async () => {
    const h = setup();
    const pending = h.actions.startApiLesson("题目");
    h.api.pendingPlan[0].reject(new CoachApiError("server", "boom"));
    await pending;
    expect(h.state().loading).toBeNull();
    expect(h.state().phase).toBe("IDLE");
    expect(h.state().toast).toEqual({
      message: "模型服务暂时出错，稍后重试一次",
      tone: "error",
      hasRetry: true,
    });
    // Retryable errors are sticky: no auto-dismiss timer was scheduled.
    expect(h.timers).toHaveLength(0);

    h.actions.retryToast();
    expect(h.state().toast).toBeNull();
    expect(h.state().loading).toBe("start");
    expect(h.api.planCalls).toHaveLength(2);
    h.api.pendingPlan[1].resolve(makePlan(["第一句", "第二句"]));
    await h.flush();
    expect(h.state().phase).toBe("STEPPING");
    expect(h.state().frames).toHaveLength(2);
  });

  it("drops an in-flight result after cancelRequest", async () => {
    const h = setup();
    const pending = h.actions.startApiLesson("题目");
    h.actions.cancelRequest();
    expect(h.state().loading).toBeNull();
    expect(h.api.planCalls[0].signal?.aborted).toBe(true);
    h.api.pendingPlan[0].resolve(makePlan(["第一句", "第二句"]));
    await pending;
    expect(h.state().phase).toBe("IDLE");
    expect(h.state().frames).toEqual([]);
    expect(h.state().toast).toBeNull();
  });

  it("treats an aborted error as silent", async () => {
    const h = setup();
    const pending = h.actions.startApiLesson("题目");
    h.api.pendingPlan[0].reject(new CoachApiError("aborted", "cancelled"));
    await pending;
    expect(h.state().toast).toBeNull();
    expect(h.state().loading).toBeNull();
  });
});

describe("lesson controller: demo lesson", () => {
  it("preloads every demo step without touching the network", async () => {
    const h = setup();
    await h.actions.startDemo();
    const s = h.state();
    expect(h.api.planCalls).toHaveLength(0);
    expect(s.phase).toBe("STEPPING");
    expect(s.activeMode).toBe("demo");
    expect(s.lessonTitle).toBe("演示课");
    expect(s.problem).toBe("演示题");
    expect(s.frames).toHaveLength(2);
    expect(s.cursor).toBe(0);
    expect(h.board.getElements()).toEqual(s.frames[0].elements);
  });

  it("answers questions and follow-ups with the scripted demo answers", async () => {
    const h = setup();
    await h.actions.startDemo();

    await h.actions.askQuestion("这里为什么？");
    expect(h.api.turnCalls).toHaveLength(0);
    expect(h.state().phase).toBe("QA_BRANCH");
    expect(h.state().qa?.say).toBe("演示答疑：这里为什么？");
    expect(h.demo.buildAnswer).toHaveBeenLastCalledWith({
      stepIndex: 0,
      question: "这里为什么？",
      redMarks: null,
    });

    await h.actions.askQuestion("再直白点");
    expect(h.state().qa?.round).toBe(2);
    expect(h.state().qa?.history).toHaveLength(2);
    expect(h.demo.buildAnswer).toHaveBeenLastCalledWith({
      stepIndex: 0,
      question: "再直白点",
      redMarks: null,
    });
  });

  it("defaults blank questions to a gentle prompt", async () => {
    const h = setup();
    await h.actions.startDemo();
    await h.actions.askQuestion("   ");
    expect(h.state().qa?.lastQuestion).toBe("这一步我没太跟上，能换个说法吗？");
  });
});

describe("lesson controller: navigation", () => {
  it("moves locally with nextStep / goBack / jumpTo without extra requests", async () => {
    const h = setup();
    await startLesson(h);
    expect(h.api.planCalls).toHaveLength(1);

    h.actions.nextStep();
    expect(h.state().cursor).toBe(1);
    expect(h.board.getElements()).toEqual(h.state().frames[1].elements);

    h.actions.nextStep();
    expect(h.state().cursor).toBe(2);
    // At the last *done* frame nextStep asks to clear the board instead of advancing.
    h.actions.nextStep();
    expect(h.state().cursor).toBe(2);
    expect(h.state().dialogs.reset).toBe(true);
    h.actions.cancelReset();

    h.actions.goBack();
    expect(h.state().cursor).toBe(1);
    expect(h.board.getElements()).toEqual(h.state().frames[1].elements);

    h.actions.jumpTo(0);
    expect(h.state().cursor).toBe(0);
    h.actions.jumpTo(2);
    expect(h.state().cursor).toBe(2);

    // Out-of-range jumps are ignored.
    h.actions.jumpTo(-1);
    h.actions.jumpTo(99);
    h.actions.jumpTo(1.5);
    expect(h.state().cursor).toBe(2);

    expect(h.api.planCalls).toHaveLength(1);
    expect(h.api.turnCalls).toHaveLength(0);
  });

  it("carries freshly drawn red marks to the next frame, dimmed", async () => {
    const h = setup();
    await startLesson(h);
    h.board.setElements([...h.state().frames[0].elements, redStroke("red-new")]);

    h.actions.nextStep();
    const applied = h.board.getElements();
    const carried = applied.find((el) => el.id === "red-new");
    expect(carried?.opacity).toBe(35);
    // The frame it was drawn on keeps a copy at its original opacity.
    const saved = h.state().frames[0].elements.find((el) => el.id === "red-new");
    expect(saved?.opacity).toBe(100);
  });

  it("goBack persists the current board state on the frame being left", async () => {
    const h = setup();
    await startLesson(h);
    h.actions.nextStep();
    h.board.setElements([...h.state().frames[1].elements, redStroke("red-on-two")]);
    h.actions.goBack();
    expect(h.state().cursor).toBe(0);
    // Frame 0 is restored as it was (the stroke belongs to frame 1 only).
    expect(h.board.getElements().some((el) => el.id === "red-on-two")).toBe(false);

    // Going forward again shows frame 1 as it was saved (including the red stroke).
    h.actions.nextStep();
    expect(h.board.getElements().some((el) => el.id === "red-on-two")).toBe(true);
  });

  it("toggles the red pen only during a lesson", async () => {
    const h = setup();
    h.actions.togglePen();
    expect(h.state().penActive).toBe(false);
    expect(h.board.calls.setPen).toHaveLength(0);

    await startLesson(h);
    h.actions.togglePen();
    expect(h.state().penActive).toBe(true);
    expect(h.board.calls.setPen.at(-1)).toBe(true);

    h.actions.onPenActiveChange(false);
    expect(h.state().penActive).toBe(false);
    h.actions.onPenActiveChange(true);
    h.actions.lowerPen();
    expect(h.state().penActive).toBe(false);
    expect(h.board.calls.setPen.at(-1)).toBe(false);
  });

  it("clearRed strips only user strokes from the live board and the saved frame", async () => {
    const h = setup();
    await startLesson(h);
    const coachCount = h.state().frames[0].elements.length;
    h.board.setElements([...h.state().frames[0].elements, redStroke("red-1"), redStroke("red-2")]);

    h.actions.clearRed();
    expect(h.board.getElements().map((el) => el.id)).not.toContain("red-1");
    expect(h.state().frames[0].elements.map((el) => el.id)).not.toContain("red-1");
    expect(h.board.getElements()).toHaveLength(coachCount);
    expect(h.state().frames[0].elements).toHaveLength(coachCount);
  });
});

describe("lesson controller: QA branch", () => {
  it("asks about the current step with board summary and screenshot", async () => {
    const h = setup();
    await startLesson(h, ["第一句", "第二句"]);

    const pending = h.actions.askQuestion("为什么从 2 开始？");
    expect(h.state().loading).toBe("qa");
    expect(h.state().penActive).toBe(false);
    await h.flush();
    expect(h.api.turnCalls).toHaveLength(1);

    const call = h.api.turnCalls[0];
    expect(call.settings).toEqual(API_SETTINGS);
    expect(call.context.phase).toBe("qa");
    expect(call.context.problem).toBe("合并果子");
    expect(call.context.step).toBe(1);
    expect(call.context.question).toBe("为什么从 2 开始？");
    expect(call.context.recentSays).toEqual(["第一句"]);
    expect(call.context.qaHistory).toEqual([]);
    expect(call.context.hasImage).toBe(true);
    expect(call.imageDataUrl).toBe("data:image/jpeg;base64,AAA");
    expect(h.captureCalls).toHaveLength(1);
    // The screenshot is exported bright (no dimmed elements).
    expect(h.captureCalls[0].elements.every((el) => el.opacity === 100)).toBe(true);

    h.api.pendingTurn[0].resolve(qaTurn("看红圈里"));
    await pending;

    const s = h.state();
    expect(s.phase).toBe("QA_BRANCH");
    expect(s.loading).toBeNull();
    expect(s.input).toBe("");
    expect(s.qa?.round).toBe(1);
    expect(s.qa?.say).toBe("看红圈里");
    expect(s.qa?.stage).toBe("答疑");
    expect(s.qa?.step).toBe(1);
    expect(s.qa?.lastQuestion).toBe("为什么从 2 开始？");
    expect(s.qa?.history).toEqual([{ question: "为什么从 2 开始？", answer: "看红圈里" }]);
    // The question is remembered on the step (unlocks rewrite), main-line frame snapshot is kept.
    expect(s.frames[0].qaHistory).toEqual([{ question: "为什么从 2 开始？", answer: "看红圈里" }]);
    expect(s.frames[0].elements.every((el) => el.opacity === 100)).toBe(true);
    expect(s.qa?.baseElements.some((el) => (el.customData as Record<string, unknown> | undefined)?.source === "qa")).toBe(false);

    const applied = h.board.getElements();
    expect(applied.some((el) => (el.customData as Record<string, unknown> | undefined)?.source === "qa")).toBe(true);
    expect(applied.some((el) => (el.customData as Record<string, unknown> | undefined)?.source === "coach" && el.opacity === 35)).toBe(true);
  });

  it("skips the screenshot when includeScreenshot is off", async () => {
    const h = setup({}, { ...API_SETTINGS, includeScreenshot: false });
    await startLesson(h, ["第一句", "第二句"]);
    const pending = h.actions.askQuestion("这里呢？");
    expect(h.captureCalls).toHaveLength(0);
    expect(h.api.turnCalls[0].context.hasImage).toBe(false);
    expect(h.api.turnCalls[0].imageDataUrl).toBeNull();
    h.api.pendingTurn[0].resolve(qaTurn("答"));
    await pending;
    expect(h.state().phase).toBe("QA_BRANCH");
  });

  it("follow-ups merge new red strokes, keep history and bump the round", async () => {
    const h = setup();
    await startLesson(h, ["第一句", "第二句"]);
    await askAndAnswer(h, "为什么从 2 开始？", qaTurn("看红圈里"));
    const appliedAfterAsk = h.board.getElements();

    const red = redStroke("red-during-qa");
    h.board.setElements([...appliedAfterAsk, red]);

    const followUp = h.actions.askQuestion("再直白一点");
    expect(h.state().loading).toBe("followup");
    await h.flush();
    expect(h.api.turnCalls).toHaveLength(2);
    const ctx = h.api.turnCalls[1].context;
    expect(ctx.step).toBe(1);
    expect(ctx.question).toBe("再直白一点");
    expect(ctx.recentSays).toEqual(["第一句"]);
    expect(ctx.qaHistory).toEqual([{ question: "为什么从 2 开始？", answer: "看红圈里" }]);
    const ids = ctx.board.elements.map((item) => item.id);
    expect(ids).not.toContain("q1"); // previous QA annotation is gone
    expect(ids).toContain("red-pen"); // the new red stroke is part of the scene
    expect(ids.some((id) => id.startsWith("t"))).toBe(true); // coach elements remain
    expect(ctx.hasImage).toBe(true);

    h.api.pendingTurn[1].resolve(qaTurn("换个说法", "q2"));
    await followUp;

    const s = h.state();
    expect(s.phase).toBe("QA_BRANCH");
    expect(s.qa?.round).toBe(2);
    expect(s.qa?.history).toHaveLength(2);
    expect(s.frames[0].qaHistory).toHaveLength(2);
    expect(s.frames[0].qaHistory[1]).toEqual({ question: "再直白一点", answer: "换个说法" });
  });

  it("exitQa restores the saved frame, keeps red strokes drawn during QA and drops QA marks", async () => {
    const h = setup();
    await startLesson(h, ["第一句", "第二句"]);
    await askAndAnswer(h, "为什么？", qaTurn("解释", "q1"));
    const red = redStroke("red-in-qa");
    h.board.setElements([...h.board.getElements(), red]);
    const followUp = h.actions.askFollowUp("再来");
    await h.flush();
    h.api.pendingTurn[1].resolve(qaTurn("再解释", "q2"));
    await followUp;

    h.actions.exitQa();
    const s = h.state();
    expect(s.phase).toBe("STEPPING");
    expect(s.qa).toBeNull();
    expect(s.loading).toBeNull();
    const applied = h.board.getElements();
    expect(applied.some((el) => (el.customData as Record<string, unknown> | undefined)?.source === "qa")).toBe(false);
    const kept = applied.find((el) => el.id === "red-in-qa");
    expect(kept?.opacity).toBe(100);
    expect(s.frames[0].elements.some((el) => el.id === "red-in-qa")).toBe(true);
    // The QA history stays on the step.
    expect(s.frames[0].qaHistory).toHaveLength(2);
  });

  it("jumping from a QA branch returns to the main line and keeps QA records", async () => {
    const h = setup();
    await startLesson(h, ["第一句", "第二句", "第三句"]);
    await askAndAnswer(h, "为什么？");

    h.actions.jumpTo(2);
    expect(h.state().phase).toBe("STEPPING");
    expect(h.state().qa).toBeNull();
    expect(h.state().cursor).toBe(2);
    expect(h.board.getElements()).toEqual(h.state().frames[2].elements);
    expect(h.state().frames[0].qaHistory).toHaveLength(1);

    // Jumping to the same step while in QA just returns to the main line.
    h.actions.jumpTo(0);
    await askAndAnswer(h, "又问一次");
    expect(h.state().phase).toBe("QA_BRANCH");
    h.actions.jumpTo(0);
    expect(h.state().phase).toBe("STEPPING");
    expect(h.state().cursor).toBe(0);
    expect(h.state().frames[0].qaHistory).toHaveLength(2);
  });

  it("re-asking on the same step passes the earlier Q&A history", async () => {
    const h = setup();
    await startLesson(h, ["第一句", "第二句"]);
    await askAndAnswer(h, "第一问", qaTurn("第一答"));
    h.actions.exitQa();
    h.board.setElements(h.state().frames[0].elements);

    const again = h.actions.askQuestion("第二问");
    await h.flush();
    expect(h.api.turnCalls[1].context.qaHistory).toEqual([{ question: "第一问", answer: "第一答" }]);
    expect(h.api.turnCalls[1].context.recentSays).toEqual(["第一句"]);
    h.api.pendingTurn[1].resolve(qaTurn("第二答"));
    await again;
    expect(h.state().qa?.history).toHaveLength(2);
    expect(h.state().frames[0].qaHistory).toHaveLength(2);
  });

  it("keeps the main line intact when a question fails and retries the same question", async () => {
    const h = setup();
    await startLesson(h, ["第一句", "第二句"]);
    const pending = h.actions.askQuestion("为什么？");
    await h.flush();
    h.api.pendingTurn[0].reject(new CoachApiError("network", "down"));
    await pending;
    expect(h.state().phase).toBe("STEPPING");
    expect(h.state().loading).toBeNull();
    expect(h.state().toast).toMatchObject({ tone: "error", hasRetry: true });
    expect(h.state().frames[0].qaHistory).toEqual([]);

    h.actions.retryToast();
    await h.flush();
    expect(h.api.turnCalls).toHaveLength(2);
    expect(h.api.turnCalls[1].context.question).toBe("为什么？");
    h.api.pendingTurn[1].resolve(qaTurn("答"));
    await h.flush();
    expect(h.state().phase).toBe("QA_BRANCH");
  });

  it("defaults a blank question and truncates overly long ones", async () => {
    const h = setup();
    await startLesson(h, ["第一句", "第二句"]);
    const longQuestion = "问".repeat(400);
    const pending = h.actions.askQuestion(longQuestion);
    await h.flush();
    expect(h.api.turnCalls[0].context.question).toHaveLength(300);
    h.api.pendingTurn[0].resolve(qaTurn("答"));
    await pending;

    const blank = h.actions.askQuestion("   ");
    await h.flush();
    expect(h.api.turnCalls[1].context.question).toBe("还是有点绕，能再直白一点吗？");
    h.api.pendingTurn[1].resolve(qaTurn("再答", "q2"));
    await blank;
  });
});

describe("lesson controller: rewrite", () => {
  it("refuses without Q&A history or in demo mode", async () => {
    const h = setup();
    await startLesson(h);
    await h.actions.rewriteFromHere();
    expect(h.api.revisionCalls).toHaveLength(0);

    const demo = setup();
    await demo.actions.startDemo();
    await demo.actions.askQuestion("问");
    await demo.actions.exitQa();
    await demo.actions.rewriteFromHere();
    expect(demo.api.revisionCalls).toHaveLength(0);
  });

  it("rewrites the current step and everything after it, keeping the prefix frames", async () => {
    const h = setup();
    await startLesson(h, ["第一句", "第二句", "第三句"]);
    h.actions.nextStep(); // cursor 1
    h.board.setElements(h.state().frames[1].elements);
    await askAndAnswer(h, "为什么？", qaTurn("解释"));
    h.actions.exitQa();
    expect(h.state().phase).toBe("STEPPING");
    expect(h.state().cursor).toBe(1);
    expect(h.state().frames[1].qaHistory).toHaveLength(1);

    const frame0Before = h.state().frames[0];
    const rewrite = h.actions.rewriteFromHere();
    expect(h.state().loading).toBe("rewrite");
    expect(h.api.revisionCalls).toHaveLength(1);
    const ctx = h.api.revisionCalls[0].context;
    expect(ctx.problem).toBe("合并果子");
    expect(ctx.title).toBe("测试课");
    expect(ctx.step).toBe(2);
    expect(ctx.prefix).toEqual([{ step: 1, stage: "阶段", say: "第一句" }]);
    expect(ctx.oldSteps).toEqual([
      { step: 2, stage: "阶段", say: "第二句" },
      { step: 3, stage: "阶段", say: "第三句" },
    ]);
    expect(ctx.qaHistory).toEqual([{ question: "为什么？", answer: "解释" }]);
    expect(ctx.board.elements.some((item) => item.id === "t1")).toBe(true);

    h.api.pendingRevision[0].resolve({
      title: "新标题",
      steps: [step("新第二句", "n1"), step("新第三句", "n2", { done: true })],
    });
    await rewrite;

    const s = h.state();
    expect(s.phase).toBe("STEPPING");
    expect(s.cursor).toBe(1);
    expect(s.loading).toBeNull();
    expect(s.qa).toBeNull();
    expect(s.frames).toHaveLength(3);
    expect(s.frames[0]).toBe(frame0Before);
    expect(s.frames[1].say).toBe("新第二句");
    expect(s.frames[1].step).toBe(2);
    expect(s.frames[1].qaHistory).toEqual([]);
    expect(s.frames[2].say).toBe("新第三句");
    expect(s.frames[2].step).toBe(3);
    expect(s.frames[2].done).toBe(true);
    expect(s.lessonTitle).toBe("新标题");
    expect(s.toast).toMatchObject({ tone: "info", message: "已从第 2 步重写完，后面一共 2 步。" });
    expect(h.board.getElements()).toEqual(s.frames[1].elements);
  });

  it("can be triggered directly from a QA branch using that branch's history", async () => {
    const h = setup();
    await startLesson(h, ["第一句", "第二句", "第三句"]);
    await askAndAnswer(h, "第一步就不懂", qaTurn("解释"));

    const rewrite = h.actions.rewriteFromHere();
    expect(h.api.revisionCalls).toHaveLength(1);
    expect(h.api.revisionCalls[0].context.step).toBe(1);
    expect(h.api.revisionCalls[0].context.prefix).toEqual([]);
    expect(h.api.revisionCalls[0].context.oldSteps).toHaveLength(3);
    expect(h.api.revisionCalls[0].context.qaHistory).toEqual([{ question: "第一步就不懂", answer: "解释" }]);

    h.api.pendingRevision[0].resolve({ steps: [step("重写第一句", "r1"), step("重写第二句", "r2", { done: true })] });
    await rewrite;
    const s = h.state();
    expect(s.phase).toBe("STEPPING");
    expect(s.qa).toBeNull();
    expect(s.cursor).toBe(0);
    expect(s.frames).toHaveLength(2);
    expect(s.lessonTitle).toBe("测试课"); // no new title → unchanged
    expect(s.frames[0].say).toBe("重写第一句");
  });

  it("leaves the lesson untouched on failure and retries", async () => {
    const h = setup();
    await startLesson(h, ["第一句", "第二句"]);
    await askAndAnswer(h, "为什么？");
    h.actions.exitQa();
    const framesBefore = h.state().frames;

    const rewrite = h.actions.rewriteFromHere();
    h.api.pendingRevision[0].reject(new CoachApiError("server", "boom"));
    await rewrite;
    expect(h.state().frames).toBe(framesBefore);
    expect(h.state().loading).toBeNull();
    expect(h.state().toast).toMatchObject({ tone: "error", hasRetry: true });

    h.actions.retryToast();
    expect(h.api.revisionCalls).toHaveLength(2);
    h.api.pendingRevision[1].resolve({ steps: [step("重写一", "r1"), step("重写二", "r2", { done: true })] });
    await h.flush();
    expect(h.state().frames).toHaveLength(2);
  });

  it("asks for API settings when rewriting without a configured model", async () => {
    const h = setup();
    await startLesson(h, ["第一句", "第二句"]);
    await askAndAnswer(h, "问");
    h.actions.exitQa();
    h.actions.saveSettings({ ...API_SETTINGS, apiKey: "" });

    await h.actions.rewriteFromHere();
    expect(h.api.revisionCalls).toHaveLength(0);
    expect(h.state().dialogs.settings).toBe(true);
    expect(h.state().toast?.message).toBe("改写后续需要先接入模型。");
  });
});

describe("lesson controller: submit, settings, reset, toast, dispose", () => {
  it("submit starts a lesson in IDLE and asks a question during a lesson", async () => {
    const h = setup();
    h.actions.setInput("题目");
    const submit = h.actions.submit();
    expect(h.api.planCalls).toHaveLength(1);
    h.api.pendingPlan[0].resolve(makePlan(["第一句", "第二句"]));
    await submit;

    h.board.setElements(h.state().frames[0].elements);
    const ask = h.actions.submit();
    expect(h.state().loading).toBe("qa");
    await h.flush();
    expect(h.api.turnCalls).toHaveLength(1);
    expect(h.api.turnCalls[0].context.question).toBe("这一步我没太跟上，能换个说法吗？");
    h.api.pendingTurn[0].resolve(qaTurn("答"));
    await ask;
    expect(h.state().phase).toBe("QA_BRANCH");
  });

  it("settings dialog saves, persists and reports both ready and demo-only states", () => {
    const h = setup();
    h.actions.openSettings();
    expect(h.state().dialogs.settings).toBe(true);
    const next = { ...API_SETTINGS, model: "next-model" };
    h.actions.saveSettings(next);
    expect(h.state().settings).toEqual(next);
    expect(h.state().dialogs.settings).toBe(false);
    expect(h.settingsStore.saved).toEqual([next]);
    expect(h.state().toast).toMatchObject({ tone: "info", message: "已保存：next-model 就绪。" });
    expect(h.timers).toHaveLength(1);
    expect(h.timers[0].ms).toBe(4200);
    h.runTimers();
    expect(h.state().toast).toBeNull();

    h.actions.saveSettings({ ...next, apiKey: "" });
    expect(h.state().toast?.message).toBe("已保存。还没填 Key，当前可以看离线演示。");
    h.actions.closeSettings();
    expect(h.state().dialogs.settings).toBe(false);
  });

  it("opening settings lowers the pen first and is blocked while busy", async () => {
    const h = setup();
    await startLesson(h);
    h.actions.onPenActiveChange(true);
    h.actions.openSettings();
    expect(h.state().penActive).toBe(false);
    expect(h.state().dialogs.settings).toBe(true);
    h.actions.closeSettings();

    const pending = h.actions.startApiLesson("新题");
    h.actions.openSettings();
    expect(h.state().dialogs.settings).toBe(false);
    h.actions.cancelRequest();
    h.api.pendingPlan[1].resolve(makePlan(["第一句", "第二句"]));
    await pending;
  });

  it("new problem asks before clearing; reset clears everything and refits", async () => {
    const h = setup();
    h.actions.requestNewProblem(); // empty board → just focus the input
    expect(h.input.focusCalls).toBe(1);
    expect(h.state().dialogs.reset).toBe(false);

    await startLesson(h);
    h.actions.requestNewProblem();
    expect(h.state().dialogs.reset).toBe(true);
    h.actions.cancelReset();
    expect(h.state().dialogs.reset).toBe(false);
    expect(h.state().phase).toBe("STEPPING");

    h.actions.requestNewProblem();
    const fitBefore = h.board.calls.fitView;
    const focusBefore = h.input.focusCalls;
    h.actions.confirmReset();
    const s = h.state();
    expect(s.phase).toBe("IDLE");
    expect(s.frames).toEqual([]);
    expect(s.cursor).toBe(-1);
    expect(s.qa).toBeNull();
    expect(s.activeMode).toBeNull();
    expect(s.lessonTitle).toBe("");
    expect(s.problem).toBe("");
    expect(s.input).toBe("");
    expect(s.dialogs.reset).toBe(false);
    expect(s.settings).toEqual(API_SETTINGS); // settings survive a reset
    expect(h.board.getElements()).toEqual([]);
    expect(h.board.calls.fitView).toBe(fitBefore + 1);
    expect(h.input.focusCalls).toBe(focusBefore + 1);
  });

  it("diagnostics dialog opens and closes", () => {
    const h = setup();
    h.actions.openDiagnostics();
    expect(h.state().dialogs.diagnostics).toBe(true);
    h.actions.closeDiagnostics();
    expect(h.state().dialogs.diagnostics).toBe(false);
  });

  it("dismissToast clears the toast and cancels its timer", async () => {
    const h = setup();
    h.actions.saveSettings({ ...API_SETTINGS, model: "m2" });
    expect(h.state().toast).not.toBeNull();
    expect(h.timers).toHaveLength(1);
    h.actions.dismissToast();
    expect(h.state().toast).toBeNull();
    expect(h.timers).toHaveLength(0);
  });

  it("notifies subscribers only when something actually changed", () => {
    const h = setup();
    const listener = vi.fn();
    h.controller.subscribe(listener);
    h.actions.setInput("a");
    expect(listener).toHaveBeenCalledTimes(1);
    h.actions.setInput("a");
    expect(listener).toHaveBeenCalledTimes(1);
    h.actions.cancelReset();
    expect(listener).toHaveBeenCalledTimes(1);
    const unsubscribe = h.controller.subscribe(listener);
    unsubscribe();
    h.actions.setInput("b");
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it("dispose aborts in-flight work and detaches listeners", async () => {
    const h = setup();
    const listener = vi.fn();
    h.controller.subscribe(listener);
    const pending = h.actions.startApiLesson("题目");
    h.controller.dispose();
    expect(h.api.planCalls[0].signal?.aborted).toBe(true);
    h.api.pendingPlan[0].resolve(makePlan(["第一句", "第二句"]));
    await pending;
    expect(h.state().phase).toBe("IDLE");
    expect(h.state().frames).toEqual([]);
    listener.mockClear();
    h.actions.setInput("after dispose");
    expect(listener).not.toHaveBeenCalled();
  });
});
