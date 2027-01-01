import { describe, expect, it } from "vitest";
import type { SceneElement } from "../coach/types";
import {
  buildPlanContext,
  buildQaContext,
  buildRevisionContext,
  recentSays,
} from "./contexts";
import type { Frame } from "./types";

const coachElement = (id: string, x: number, y: number) =>
  ({
    id,
    type: "rectangle",
    x,
    y,
    width: 80,
    height: 40,
    isDeleted: false,
    customData: { source: "coach", coachId: id, part: "shape", label: `节点${id}` },
  }) as unknown as SceneElement;

function frame(step: number, say: string, over: Partial<Frame> = {}): Frame {
  return {
    id: `f${step}`,
    elements: [],
    say,
    step,
    done: false,
    qaHistory: [],
    ...over,
  };
}

describe("recentSays", () => {
  const frames = [1, 2, 3, 4, 5, 6].map((n) => frame(n, `第${n}句`));

  it("returns the last N captions up to and including the cursor", () => {
    expect(recentSays(frames, 2, 5)).toEqual(["第1句", "第2句", "第3句"]);
    expect(recentSays(frames, 4, 5)).toEqual(["第1句", "第2句", "第3句", "第4句", "第5句"]);
    expect(recentSays(frames, 5, 4)).toEqual(["第3句", "第4句", "第5句", "第6句"]);
  });
});

describe("buildPlanContext", () => {
  it("wraps the problem text", () => {
    expect(buildPlanContext("两数之和")).toEqual({ problem: "两数之和" });
  });
});

describe("buildQaContext", () => {
  it("summarises the board and copies every field", () => {
    const history = [{ question: "旧问", answer: "旧答" }];
    const context = buildQaContext({
      problem: "题目",
      step: 2,
      scene: [coachElement("a", 10, 20)],
      says: ["s1", "s2"],
      question: "为什么？",
      redMarks: { x: 1, y: 2, w: 3, h: 4, ids: ["u1"], strokes: 1 },
      qaHistory: history,
      hasImage: true,
    });
    expect(context.phase).toBe("qa");
    expect(context.problem).toBe("题目");
    expect(context.step).toBe(2);
    expect(context.question).toBe("为什么？");
    expect(context.hasImage).toBe(true);
    expect(context.recentSays).toEqual(["s1", "s2"]);
    expect(context.redMarks).toEqual({ x: 1, y: 2, w: 3, h: 4, ids: ["u1"], strokes: 1 });
    expect(context.qaHistory).toEqual([{ question: "旧问", answer: "旧答" }]);
    expect(context.qaHistory?.[0]).not.toBe(history[0]);
    expect(context.board.width).toBe(1000);
    expect(context.board.height).toBe(600);
    expect(context.board.elements).toHaveLength(1);
    expect(context.board.elements[0]).toMatchObject({ id: "a", type: "rect", x: 10, y: 20 });
  });
});

describe("buildRevisionContext", () => {
  it("passes prefix summaries, Q&A, old steps and the base board", () => {
    const prefix = [frame(1, "开场", { stage: "摆数据" }), frame(2, "试错中", { stage: "试错" })];
    const continuation = [frame(3, "破局"), frame(4, "落地", { done: true })];
    const context = buildRevisionContext({
      problem: "题目",
      lessonTitle: "标题",
      frame: continuation[0],
      prefixFrames: prefix,
      baseElements: [coachElement("p2", 64, 170)],
      qaHistory: [{ question: "q", answer: "a" }],
      continuationFrames: continuation,
    });
    expect(context.problem).toBe("题目");
    expect(context.title).toBe("标题");
    expect(context.step).toBe(3);
    expect(context.prefix).toEqual([
      { step: 1, stage: "摆数据", say: "开场" },
      { step: 2, stage: "试错", say: "试错中" },
    ]);
    expect(context.oldSteps).toEqual([
      { step: 3, say: "破局" },
      { step: 4, say: "落地" },
    ]);
    expect(context.qaHistory).toEqual([{ question: "q", answer: "a" }]);
    expect(context.board.elements.map((item) => item.id)).toEqual(["p2"]);
    expect(context.board.width).toBe(1000);
  });

  it("omits the title when the lesson has none", () => {
    const context = buildRevisionContext({
      problem: "题目",
      lessonTitle: "",
      frame: frame(1, "s"),
      prefixFrames: [],
      baseElements: [],
      qaHistory: [],
      continuationFrames: [frame(1, "s", { done: true })],
    });
    expect(context).not.toHaveProperty("title");
    expect(context.prefix).toEqual([]);
  });
});
