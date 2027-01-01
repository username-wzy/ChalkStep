import { describe, expect, it } from "vitest";
import type { QaExchange, SceneElement } from "../coach/types";
import {
  appendFrameQa,
  brightenElements,
  mergeQaBaseElements,
  restoreFrameWithQaExtras,
  selectCarriedRedMarks,
  sourceOf,
  toStepSummary,
  updateFrame,
} from "./scene";
import type { Frame } from "./types";

const asScene = (value: Record<string, unknown>) => value as unknown as SceneElement;

const coach = (id: string, over: Record<string, unknown> = {}) =>
  asScene({ id, type: "text", customData: { source: "coach", coachId: id }, ...over });

const userRed = (id: string, over: Record<string, unknown> = {}) =>
  asScene({ id, type: "freedraw", customData: { source: "user-red" }, opacity: 100, ...over });

const qaMark = (id: string) =>
  asScene({ id, type: "text", customData: { source: "qa", coachId: id }, opacity: 100 });

function makeFrame(over: Partial<Frame> = {}): Frame {
  return {
    id: "f1",
    elements: [],
    say: "第 1 句",
    done: false,
    step: 1,
    qaHistory: [],
    ...over,
  };
}

describe("sourceOf", () => {
  it("reads customData.source and tolerates missing data", () => {
    expect(sourceOf(userRed("u1"))).toBe("user-red");
    expect(sourceOf(asScene({ id: "x" }))).toBeUndefined();
    expect(sourceOf(asScene({ id: "y", customData: { source: 1 } }))).toBeUndefined();
  });
});

describe("updateFrame / appendFrameQa", () => {
  const frames = [makeFrame({ id: "a", step: 1 }), makeFrame({ id: "b", step: 2, say: "第 2 句" })];

  it("patches only the target frame and leaves the others by reference", () => {
    const els = [coach("c1")];
    const next = updateFrame(frames, 1, { elements: els });
    expect(next[0]).toBe(frames[0]);
    expect(next[1].elements).toBe(els);
    expect(frames[1].elements).toEqual([]);
  });

  it("ignores out-of-range indices", () => {
    const next = updateFrame(frames, 9, { elements: [] });
    expect(next[0]).toBe(frames[0]);
    expect(next[1]).toBe(frames[1]);
  });

  it("appends Q&A history as fresh copies", () => {
    const history: QaExchange[] = [{ question: "q", answer: "a" }];
    const next = appendFrameQa(frames, 0, history);
    expect(next[0].qaHistory).toEqual(history);
    expect(next[0].qaHistory[0]).not.toBe(history[0]);
    expect(next[1]).toBe(frames[1]);
  });
});

describe("selectCarriedRedMarks", () => {
  it("carries only red strokes missing from the target frame, dimmed and cloned", () => {
    const red = userRed("r-new");
    const scene = [coach("c1"), userRed("r-old"), red];
    const target = [coach("c1"), userRed("r-old", { opacity: 35 })];
    const carried = selectCarriedRedMarks(scene, target, 35);
    expect(carried.map((el) => el.id)).toEqual(["r-new"]);
    expect(carried[0].opacity).toBe(35);
    expect(carried[0]).not.toBe(red);
  });

  it("skips deleted strokes and respects the opacity argument", () => {
    const scene = [userRed("gone", { isDeleted: true }), userRed("alive")];
    const carried = selectCarriedRedMarks(scene, [], 60);
    expect(carried.map((el) => el.id)).toEqual(["alive"]);
    expect(carried[0].opacity).toBe(60);
  });
});

describe("mergeQaBaseElements", () => {
  it("keeps the QA base, adds new user strokes at 35% and drops QA annotations", () => {
    const base = [coach("c1"), userRed("old")];
    const scene = [qaMark("q1"), userRed("old"), userRed("new", { opacity: 100 }), userRed("dead", { isDeleted: true })];
    const merged = mergeQaBaseElements(base, scene);
    expect(merged.map((el) => el.id)).toEqual(["c1", "old", "new"]);
    expect(merged.find((el) => el.id === "new")?.opacity).toBe(35);
    expect(merged.find((el) => el.id === "q1")).toBeUndefined();
  });
});

describe("restoreFrameWithQaExtras", () => {
  it("restores the frame snapshot plus red strokes drawn during QA at full opacity", () => {
    const frameEls = [coach("c1")];
    const scene = [coach("c1"), qaMark("q1"), userRed("red-qa", { opacity: 35 }), userRed("c1")];
    const restored = restoreFrameWithQaExtras(frameEls, scene);
    expect(restored.map((el) => el.id)).toEqual(["c1", "red-qa"]);
    expect(restored[1].opacity).toBe(100);
    expect(restored[2]).toBeUndefined();
  });

  it("returns a cloned copy of the frame when nothing extra was drawn", () => {
    const frameEls = [coach("c1")];
    const restored = restoreFrameWithQaExtras(frameEls, frameEls);
    expect(restored).toEqual(frameEls);
    expect(restored[0]).not.toBe(frameEls[0]);
  });
});

describe("brightenElements / toStepSummary", () => {
  it("forces opacity 100 on shallow copies", () => {
    const els = [coach("c1", { opacity: 35 })];
    const bright = brightenElements(els);
    expect(bright[0].opacity).toBe(100);
    expect(els[0].opacity).toBe(35);
  });

  it("includes stage only when the frame has one", () => {
    expect(toStepSummary(makeFrame({ step: 2, say: "s", stage: "试错" }))).toEqual({
      step: 2,
      stage: "试错",
      say: "s",
    });
    expect(toStepSummary(makeFrame({ step: 3, say: "t" }))).toEqual({ step: 3, say: "t" });
  });
});
