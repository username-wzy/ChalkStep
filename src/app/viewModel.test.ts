import { describe, expect, it } from "vitest";
import type { ApiSettings } from "../coach/types";
import {
  IDLE_SUBTITLE,
  INPUT_PLACEHOLDERS,
  LOADING_COPY,
  PRIMARY_LOADING_COPY,
} from "./copy";
import type { Frame, LessonState, QaInfo } from "./types";
import { selectViewModel } from "./viewModel";

const READY_SETTINGS: ApiSettings = {
  baseUrl: "https://api.example.com/v1",
  apiKey: "sk-test",
  model: "tester-1",
  includeScreenshot: true,
  reasoningEffort: "auto",
};

function makeFrame(step: number, over: Partial<Frame> = {}): Frame {
  return {
    id: `f${step}`,
    elements: [],
    say: `第 ${step} 句`,
    step,
    done: false,
    qaHistory: [],
    ...over,
  };
}

function makeState(over: Partial<LessonState> = {}): LessonState {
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
    settings: READY_SETTINGS,
    toast: null,
    dialogs: { settings: false, diagnostics: false, reset: false },
    ...over,
  };
}

describe("selectViewModel: idle", () => {
  it("empty board: idle caption, disabled primary, demo badge when no key", () => {
    const vm = selectViewModel(makeState({ settings: { ...READY_SETTINGS, apiKey: "" } }));
    expect(vm.isBusy).toBe(false);
    expect(vm.apiReady).toBe(false);
    expect(vm.subtitleText).toBe(IDLE_SUBTITLE);
    expect(vm.subtitleMuted).toBe(true);
    expect(vm.subtitleKicker).toBe("教练");
    expect(vm.subtitleStage).toBe("");
    expect(vm.badgeText).toBe("");
    expect(vm.modeBadge).toBe("demo");
    expect(vm.modeBadgeText).toBe("离线演示");
    expect(vm.primaryLabel).toBe("开始讲题");
    expect(vm.primaryDisabled).toBe(true);
    expect(vm.showOutline).toBe(false);
    expect(vm.inputPlaceholder).toBe(INPUT_PLACEHOLDERS.IDLE);
    expect(vm.rewriteUnlocked).toBe(false);
    expect(vm.canGoBack).toBe(false);
    expect(vm.canRequestNew).toBe(false);
    expect(vm.canTogglePen).toBe(false);
  });

  it("typed input enables the primary button and shows the configured model", () => {
    const vm = selectViewModel(makeState({ input: "合并果子" }));
    expect(vm.primaryDisabled).toBe(false);
    expect(vm.modeBadge).toBe("api");
    expect(vm.modeBadgeText).toBe("tester-1");
    expect(vm.modeBadgeTitle).toContain("tester-1");
    // "新题" stays disabled while the board is still empty.
    expect(vm.canRequestNew).toBe(false);
  });

  it("loading during start switches caption, kicker and primary copy", () => {
    const vm = selectViewModel(makeState({ loading: "start", input: "题目" }));
    expect(vm.isBusy).toBe(true);
    expect(vm.subtitleText).toBe(LOADING_COPY.start);
    expect(vm.subtitleMuted).toBe(false);
    expect(vm.subtitleKicker).toBe("备课中");
    expect(vm.primaryLabel).toBe(PRIMARY_LOADING_COPY.start);
    expect(vm.primaryDisabled).toBe(true);
  });
});

describe("selectViewModel: stepping", () => {
  const frames = [
    makeFrame(1, { say: "第一句", stage: "摆数据" }),
    makeFrame(2, { say: "第二句", stage: "试错" }),
    makeFrame(3, { say: "第三句", stage: "收尾", done: true }),
  ];

  it("shows the current caption, badge and next label", () => {
    const vm = selectViewModel(makeState({ phase: "STEPPING", frames, cursor: 0, activeMode: "api" }));
    expect(vm.currentFrame?.say).toBe("第一句");
    expect(vm.subtitleText).toBe("第一句");
    expect(vm.subtitleKicker).toBe("教练");
    expect(vm.subtitleStage).toBe("摆数据");
    // The whole lesson is cached up front, so every step before the last is "replay".
    expect(vm.badgeText).toBe("回看 · 第 1 / 3 笔 · 摆数据");
    expect(vm.badgeTone).toBe("normal");
    expect(vm.primaryLabel).toBe("懂了，下一步");
    expect(vm.primaryDisabled).toBe(false);
    expect(vm.primaryTitle).toBe("前进到已生成的下一步");
    expect(vm.showOutline).toBe(true);
    expect(vm.canGoBack).toBe(false);
    expect(vm.canTogglePen).toBe(true);
    expect(vm.canRequestNew).toBe(true);
    expect(vm.inputPlaceholder).toBe(INPUT_PLACEHOLDERS.STEPPING);
  });

  it("marks replays and the finished latest step", () => {
    const replay = selectViewModel(makeState({ phase: "STEPPING", frames, cursor: 1, activeMode: "api" }));
    expect(replay.badgeText).toBe("回看 · 第 2 / 3 笔 · 试错");
    expect(replay.badgeTone).toBe("normal");
    expect(replay.canGoBack).toBe(true);
    expect(replay.isDoneLatest).toBe(false);

    const done = selectViewModel(makeState({ phase: "STEPPING", frames, cursor: 2, activeMode: "api" }));
    expect(done.badgeText).toBe("第 3 / 3 笔 · 收尾 · 已讲完");
    expect(done.badgeTone).toBe("done");
    expect(done.isDoneLatest).toBe(true);
    expect(done.primaryLabel).toBe("讲完了 · 换一题");
    expect(done.primaryTitle).toBeUndefined();
    expect(done.atLatest).toBe(true);
  });

  it("outline steps mirror captions and asked flags", () => {
    const withQa = frames.map((f, i) =>
      i === 1 ? { ...f, qaHistory: [{ question: "q", answer: "a" }] } : f,
    );
    const vm = selectViewModel(makeState({ phase: "STEPPING", frames: withQa, cursor: 1, activeMode: "api" }));
    expect(vm.outlineSteps).toEqual([
      { say: "第一句", stage: "摆数据", asked: false },
      { say: "第二句", stage: "试错", asked: true },
      { say: "第三句", stage: "收尾", asked: false },
    ]);
  });

  it("unlocks rewrite only for API lessons whose current step was asked about", () => {
    const asked = frames.map((f, i) =>
      i === 0 ? { ...f, qaHistory: [{ question: "q", answer: "a" }] } : f,
    );
    expect(
      selectViewModel(makeState({ phase: "STEPPING", frames: asked, cursor: 0, activeMode: "api" }))
        .rewriteUnlocked,
    ).toBe(true);
    expect(
      selectViewModel(makeState({ phase: "STEPPING", frames: asked, cursor: 0, activeMode: "demo" }))
        .rewriteUnlocked,
    ).toBe(false);
    expect(
      selectViewModel(makeState({ phase: "STEPPING", frames, cursor: 1, activeMode: "api" }))
        .rewriteUnlocked,
    ).toBe(false);
  });
});

describe("selectViewModel: QA branch", () => {
  const frames = [makeFrame(1, { qaHistory: [{ question: "q", answer: "a" }] }), makeFrame(2)];
  const qa: QaInfo = {
    baseElements: [],
    frameIndex: 0,
    step: 1,
    round: 2,
    say: "红笔解释",
    lastQuestion: "q",
    history: [
      { question: "q1", answer: "a1" },
      { question: "q", answer: "红笔解释" },
    ],
  };

  it("shows the QA caption, pause badge and return-to-main button", () => {
    const vm = selectViewModel(
      makeState({ phase: "QA_BRANCH", frames, cursor: 0, qa, activeMode: "api" }),
    );
    expect(vm.subtitleText).toBe("红笔解释");
    expect(vm.subtitleKicker).toBe("答疑");
    expect(vm.subtitleStage).toBe("红笔批注"); // placeholder when the QA stage is empty
    expect(vm.badgeText).toBe("答疑第 2 轮 · 主线暂停");
    expect(vm.badgeTone).toBe("qa");
    expect(vm.primaryLabel).toBe("懂了，回到主线");
    expect(vm.primaryTitle).toBe("清除答疑批注，回到主线");
    expect(vm.inputPlaceholder).toBe(INPUT_PLACEHOLDERS.QA_BRANCH);
    expect(vm.canGoBack).toBe(false);
    expect(vm.rewriteUnlocked).toBe(true);
  });

  it("keeps a distinct QA stage and hides an identical one", () => {
    const withStage: QaInfo = { ...qa, stage: "圈住这里" };
    expect(
      selectViewModel(makeState({ phase: "QA_BRANCH", frames, cursor: 0, qa: withStage })).subtitleStage,
    ).toBe("圈住这里");
    expect(
      selectViewModel(makeState({ phase: "QA_BRANCH", frames, cursor: 0, qa: { ...qa, stage: "答疑" } }))
        .subtitleStage,
    ).toBe("");
  });
});

describe("selectViewModel: transient UI flags", () => {
  it("reports holdOpen when any dialog is open", () => {
    expect(selectViewModel(makeState()).holdOpen).toBe(false);
    expect(selectViewModel(makeState({ dialogs: { settings: true, diagnostics: false, reset: false } })).holdOpen).toBe(true);
    expect(selectViewModel(makeState({ dialogs: { settings: false, diagnostics: true, reset: false } })).holdOpen).toBe(true);
    expect(selectViewModel(makeState({ dialogs: { settings: false, diagnostics: false, reset: true } })).holdOpen).toBe(true);
  });

  it("uses a stable animation key per phase / cursor / QA round / loading kind", () => {
    const a = selectViewModel(makeState({ phase: "STEPPING", frames: [makeFrame(1)], cursor: 0 }));
    const b = selectViewModel(makeState({ loading: "qa" }));
    expect(a.subtitleAnimKey).toBe("STEPPING-0-0-");
    expect(b.subtitleAnimKey).toBe("IDLE--1-0-qa");
  });
});
