import { describe, expect, it } from "vitest";
import {
  buildCoachMessages,
  buildCoachUserPrompt,
  buildPlanMessages,
  buildPlanUserPrompt,
  buildRevisionMessages,
  buildRevisionUserPrompt,
  buildSystemPrompt,
} from "./prompt";
import { MAX_OPS, MAX_SAY_LENGTH } from "./types";
import type {
  ChatImagePart,
  ChatTextPart,
  CoachPlanRequestContext,
  CoachRequestContext,
  CoachRevisionRequestContext,
} from "./types";

function extractPayload(prompt: string): Record<string, any> {
  const line = prompt.split("\n").find((entry) => entry.startsWith("{") && entry.includes('"phase"'));
  expect(line).toBeTruthy();
  return JSON.parse(line as string) as Record<string, any>;
}

function makeCtx(overrides: Partial<CoachRequestContext> = {}): CoachRequestContext {
  return {
    phase: "qa",
    problem: "给定一个数组，求第 k 大的数。",
    step: 3,
    board: {
      width: 1000,
      height: 600,
      elements: [
        { id: "r1", type: "rect", x: 100, y: 100, w: 160, h: 70, text: "快排划分", color: "#1971c2" },
        { id: "t1", type: "text", x: 320, y: 110, w: 80, h: 30, text: "k=3", color: "#1e1e1e" },
      ],
    },
    recentSays: ["s1", "s2", "s3", "s4", "s5", "s6", "s7", "s8", "s9"],
    question: "为什么这里要交换？",
    redMarks: { x: 300, y: 200, w: 80, h: 60, ids: ["u1", "u2"], strokes: 2 },
    qaHistory: [1, 2, 3, 4, 5].map((n) => ({ question: `q${n}`, answer: `a${n}` })),
    hasImage: true,
    ...overrides,
  };
}

describe("buildSystemPrompt", () => {
  const main = buildSystemPrompt("main");
  const qa = buildSystemPrompt("qa");

  it("is a substantial Chinese persona prompt, not a bare format spec", () => {
    for (const prompt of [main, qa]) {
      expect(prompt.length).toBeGreaterThanOrEqual(600);
      expect(prompt.length).toBeLessThanOrEqual(3000);
      expect(prompt).toContain("粉笔教练");
      expect(prompt).toContain("真的听懂");
      expect(prompt).toContain("电报体");
      expect(prompt).toContain(`≤${MAX_SAY_LENGTH}`);
      expect(prompt).toContain(`1~${MAX_OPS}`);
      expect(prompt).toContain("1000×600");
      expect(prompt).toContain("stage");
      expect(prompt).toContain("title");
      expect(prompt).toContain("done");
    }
  });

  it("lists the banned textbook / AI phrasing", () => {
    for (const prompt of [main, qa]) {
      for (const word of [
        "显然",
        "不难发现",
        "我们可以注意到",
        "综上所述",
        "值得注意的是",
        "首先",
        "其次",
        "最后",
        "让我们",
        "总之",
        "总的来说",
      ]) {
        expect(prompt).toContain(word);
      }
      expect(prompt).toContain("emoji");
      expect(prompt).toContain("Markdown");
      expect(prompt).toContain("LaTeX");
      expect(prompt).toContain("代码块");
    }
  });

  it("documents all five op shapes and the full palette", () => {
    for (const prompt of [main, qa]) {
      for (const type of ["add_rect", "add_ellipse", "add_arrow", "add_text", "erase"]) {
        expect(prompt).toContain(`"type":"${type}"`);
      }
      expect(prompt).toContain('"ids":["r1","e2"]');
      for (const color of ["#1e1e1e", "#1971c2", "#0c8599", "#2f9e44", "#e8590c", "#5f3dc4", "#e03131", "#f08c00"]) {
        expect(prompt).toContain(color);
      }
      expect(prompt).toContain("安全边距 40");
      expect(prompt).toContain("字幕");
    }
  });

  it("main mode drives the lesson forward without asking questions", () => {
    expect(main).toContain("【主线模式】");
    expect(main).toContain("不提问");
    expect(main).toContain("不输出选项");
    expect(main).toContain("第一回合");
    expect(main).toContain('"done": true');
    expect(main).toContain("recent_says");
    expect(main).not.toContain("【答疑模式】");
    expect(main).not.toContain("禁止 erase");
  });

  it("qa mode enforces red pen, allows erase for its own notes, forbids done, and points at red marks", () => {
    expect(qa).toContain("【答疑模式】");
    expect(qa).toContain("已挂起");
    expect(qa).toContain("不推进主线");
    expect(qa).toContain("所有笔迹必须用红色 #e03131");
    expect(qa).not.toContain("禁止 erase");
    expect(qa).toContain("也可以 erase");
    expect(qa).toContain("用户红笔");
    expect(qa).toContain('不要输出 "done": true');
    expect(qa).toContain("红笔圈画");
    expect(qa).toContain("截图");
    expect(qa).toContain("question");
    expect(qa).toContain("qa_history");
    expect(qa).not.toContain("【主线模式】");
    expect(qa).not.toContain("直接落下一笔");
  });

  it("treats anything other than qa as main", () => {
    expect(buildSystemPrompt("main" as "main" | "qa")).toBe(main);
  });
});

describe("buildCoachUserPrompt", () => {
  it("serialises the request context with the agreed English keys", () => {
    const prompt = buildCoachUserPrompt(makeCtx());
    const payload = extractPayload(prompt);
    expect(Object.keys(payload)).toEqual(
      expect.arrayContaining([
        "phase",
        "problem",
        "step",
        "board",
        "recent_says",
        "question",
        "red_marks",
        "qa_history",
        "image_attached",
      ]),
    );
    expect(payload.phase).toBe("qa");
    expect(payload.problem).toBe("给定一个数组，求第 k 大的数。");
    expect(payload.step).toBe(3);
    expect(payload.image_attached).toBe(true);
    expect(payload.question).toBe("为什么这里要交换？");
    expect(payload.red_marks).toEqual({ x: 300, y: 200, w: 80, h: 60, ids: ["u1", "u2"], strokes: 2 });
    expect(payload.board).toEqual(makeCtx().board);
    expect(payload.recent_says).toEqual(["s4", "s5", "s6", "s7", "s8", "s9"]);
    expect(payload.qa_history).toHaveLength(4);
    expect(payload.qa_history[0]).toEqual({ question: "q2", answer: "a2" });
    expect(payload.qa_history[3]).toEqual({ question: "q5", answer: "a5" });
  });

  it("keeps only the last 6 recent says and last 4 qa rounds", () => {
    const prompt = buildCoachUserPrompt(makeCtx());
    expect(prompt).not.toContain('"s1"');
    expect(prompt).not.toContain('"s3"');
    expect(prompt).not.toContain('"q1"');
    expect(prompt).not.toContain('"a1"');
    expect(prompt).toContain('"q5"');
  });

  it("announces the attached screenshot when hasImage is true", () => {
    const prompt = buildCoachUserPrompt(makeCtx({ hasImage: true }));
    expect(prompt).toContain("已附上当前画板截图（含红笔圈画）");
    expect(extractPayload(prompt).image_attached).toBe(true);
  });

  it("tells the model there is no screenshot when hasImage is absent", () => {
    const prompt = buildCoachUserPrompt(makeCtx({ hasImage: false }));
    expect(prompt).not.toContain("已附上当前画板截图");
    expect(prompt).toContain("没有附图");
    expect(extractPayload(prompt).image_attached).toBe(false);
  });

  it("handles a minimal main-mode context with optional fields omitted", () => {
    const ctx: CoachRequestContext = {
      phase: "main",
      problem: "两数之和",
      step: 1,
      board: { width: 1000, height: 600, elements: [] },
      recentSays: [],
    };
    const prompt = buildCoachUserPrompt(ctx);
    const payload = extractPayload(prompt);
    expect(payload.phase).toBe("main");
    expect(payload.image_attached).toBe(false);
    expect(payload.question).toBeNull();
    expect(payload.red_marks).toBeNull();
    expect(payload.recent_says).toEqual([]);
    expect(payload.qa_history).toEqual([]);
    expect(prompt).not.toContain("已附上当前画板截图");
    expect(prompt).not.toContain("【答疑模式】");
    expect(prompt).toContain("不提问");
    expect(prompt).toContain("recent_says");
  });

  it("truncates very long problems and questions", () => {
    const ctx = makeCtx({ problem: "题".repeat(2000), question: "问".repeat(1000) });
    const payload = extractPayload(buildCoachUserPrompt(ctx));
    expect(Array.from(payload.problem as string).length).toBeLessThanOrEqual(1201);
    expect(Array.from(payload.question as string).length).toBeLessThanOrEqual(601);
  });

  it("passes a caller-supplied done flag through to the payload", () => {
    const ctx = { ...makeCtx({ phase: "main" }), done: true } as CoachRequestContext;
    const payload = extractPayload(buildCoachUserPrompt(ctx));
    expect(payload.done).toBe(true);
  });
});

describe("buildCoachMessages", () => {
  it("returns [system, user] with plain text when no image is given", () => {
    const ctx = makeCtx({ phase: "main", question: undefined, redMarks: null, qaHistory: [] });
    const messages = buildCoachMessages(ctx);
    expect(messages).toHaveLength(2);
    expect(messages[0].role).toBe("system");
    expect(messages[0].content).toBe(buildSystemPrompt("main"));
    expect(messages[1].role).toBe("user");
    expect(typeof messages[1].content).toBe("string");
    const text = messages[1].content as string;
    expect(text).toContain('"phase":"main"');
    expect(text).toContain("只输出一个 JSON 对象");
    expect(text).not.toContain("已附上当前画板截图");
  });

  it("uses the qa system prompt for qa context", () => {
    const messages = buildCoachMessages(makeCtx({ hasImage: false }), null);
    expect(messages[0].content).toBe(buildSystemPrompt("qa"));
  });

  it("returns multimodal content when an image is attached, even if hasImage was not set", () => {
    const ctx = makeCtx({ hasImage: undefined });
    const url = "data:image/png;base64,iVBORw0KGgo=";
    const messages = buildCoachMessages(ctx, url);
    expect(messages[1].role).toBe("user");
    expect(Array.isArray(messages[1].content)).toBe(true);
    const parts = messages[1].content as Array<ChatTextPart | ChatImagePart>;
    expect(parts).toHaveLength(2);
    expect(parts[0].type).toBe("text");
    const text = (parts[0] as ChatTextPart).text;
    expect(text).toContain("已附上当前画板截图（含红笔圈画）");
    expect(extractPayload(text).image_attached).toBe(true);
    expect(parts[1]).toEqual({ type: "image_url", image_url: { url } });
  });

  it("ignores ctx.hasImage when no image data is actually supplied", () => {
    for (const image of [undefined, null, "", "   "]) {
      const messages = buildCoachMessages(makeCtx({ hasImage: true }), image);
      expect(typeof messages[1].content).toBe("string");
      const text = messages[1].content as string;
      expect(text).not.toContain("已附上当前画板截图");
      expect(extractPayload(text).image_attached).toBe(false);
    }
  });

  it("keeps the image text instruction for main mode too", () => {
    const ctx = makeCtx({ phase: "main", question: undefined, redMarks: null, qaHistory: [] });
    const messages = buildCoachMessages(ctx, "data:image/png;base64,AAAA");
    const parts = messages[1].content as Array<ChatTextPart | ChatImagePart>;
    expect(extractPayload((parts[0] as ChatTextPart).text).image_attached).toBe(true);
    expect((parts[0] as ChatTextPart).text).toContain("已附上当前画板截图");
  });
});

/* ------------------------------------------------------------------ */
/* Plan & revision prompts                                              */
/* ------------------------------------------------------------------ */

function extractAnyJsonLine(prompt: string): Record<string, any> {
  const line = prompt.split("\n").find((entry) => entry.startsWith("{") && entry.endsWith("}"));
  expect(line).toBeTruthy();
  return JSON.parse(line as string) as Record<string, any>;
}

describe("buildSystemPrompt: plan and revision", () => {
  const plan = buildSystemPrompt("plan");
  const revision = buildSystemPrompt("revision");

  it("plan mode asks for the whole lesson in one JSON object", () => {
    expect(plan).toContain("【整堂备课模式】");
    expect(plan).toContain("4~10 步");
    expect(plan).toContain('"steps"');
    expect(plan).toContain('"title"');
    expect(plan).toContain('最后一步带 "done": true');
    expect(plan).toContain("摆出数据");
    expect(plan).toContain("撞墙");
    expect(plan).toContain("机制");
    expect(plan).toContain(`≤${MAX_SAY_LENGTH}`);
    expect(plan).toContain(`1~${MAX_OPS}`);
    expect(plan).toContain("1000×600");
    expect(plan).toContain("安全边距 40");
    for (const type of ["add_rect", "add_ellipse", "add_arrow", "add_text", "erase"]) {
      expect(plan).toContain(`"type":"${type}"`);
    }
    for (const color of ["#1e1e1e", "#1971c2", "#0c8599", "#2f9e44", "#e8590c", "#5f3dc4", "#e03131", "#f08c00"]) {
      expect(plan).toContain(color);
    }
    expect(plan).toContain("显然");
    expect(plan).not.toContain("【答疑模式】");
    expect(plan).not.toContain("【主线模式】");
    expect(plan.length).toBeGreaterThanOrEqual(600);
    expect(plan.length).toBeLessThanOrEqual(4800);
  });

  it("revision mode keeps the confirmed prefix untouched and uses Q&A + old steps", () => {
    expect(revision).toContain("【改写后续模式】");
    expect(revision).toContain("当前步");
    expect(revision).toContain("1~10 步");
    expect(revision).toContain("prefix");
    expect(revision).toContain("qa_history");
    expect(revision).toContain("old_steps");
    expect(revision).toContain("board");
    expect(revision).toContain("不要重讲 prefix");
    expect(revision).toContain("不要试图 erase board");
    expect(revision).toContain("最后一步带 \"done\": true");
    expect(revision).toContain("1000×600");
    expect(revision).not.toContain("【答疑模式】");
    expect(revision).not.toContain("【整堂备课模式】");
    expect(revision.length).toBeGreaterThanOrEqual(600);
    expect(revision.length).toBeLessThanOrEqual(4800);
  });

  it("qa prompt only reasons about the current step (no future spoilers)", () => {
    const qa = buildSystemPrompt("qa");
    expect(qa).toContain("不要猜测或剧透");
    expect(qa).toContain("没有后续步骤");
    expect(qa).toContain("只回答 question");
  });
});

describe("buildPlanUserPrompt & buildPlanMessages", () => {
  it("serialises the problem and the one-shot rules", () => {
    const ctx: CoachPlanRequestContext = { problem: "合并果子：每次合并两堆，求最小总代价。" };
    const prompt = buildPlanUserPrompt(ctx);
    const payload = extractAnyJsonLine(prompt);
    expect(payload.problem).toBe(ctx.problem);
    expect(payload.board).toEqual({ width: 1000, height: 600, elements: [] });
    expect(prompt).toContain("一次备完整堂课");
    expect(prompt).toContain("4~10 步");
    expect(prompt).toContain('"done": true');
    // no step-by-step phase context leaks into a plan request
    expect(payload).not.toHaveProperty("phase");
    expect(payload).not.toHaveProperty("question");
    expect(payload).not.toHaveProperty("red_marks");
  });

  it("truncates over-long problems", () => {
    const prompt = buildPlanUserPrompt({ problem: "题".repeat(2000) });
    const payload = extractAnyJsonLine(prompt);
    expect(Array.from(payload.problem as string).length).toBeLessThanOrEqual(1201);
  });

  it("builds [system(plan), user] messages", () => {
    const messages = buildPlanMessages({ problem: "两数之和" });
    expect(messages).toHaveLength(2);
    expect(messages[0]).toEqual({ role: "system", content: buildSystemPrompt("plan") });
    expect(messages[1].role).toBe("user");
    expect(typeof messages[1].content).toBe("string");
    expect(messages[1].content as string).toContain("两数之和");
  });
});

describe("buildRevisionUserPrompt & buildRevisionMessages", () => {
  function makeRevisionCtx(overrides: Partial<CoachRevisionRequestContext> = {}): CoachRevisionRequestContext {
    return {
      problem: "合并果子：每次合并两堆，求最小总代价。",
      title: "合并果子 · 贪心",
      step: 3,
      board: {
        width: 1000,
        height: 600,
        elements: [
          { id: "p2", type: "rect", x: 64, y: 170, w: 98, h: 76, text: "2", color: "#1971c2" },
          { id: "p4", type: "rect", x: 226, y: 170, w: 98, h: 76, text: "4", color: "#1971c2" },
        ],
      },
      prefix: Array.from({ length: 14 }, (_, i) => ({
        step: i + 1,
        stage: "摆数据",
        say: `前缀第${i + 1}句`,
      })),
      qaHistory: [1, 2, 3, 4, 5].map((n) => ({ question: `q${n}`, answer: `a${n}` })),
      oldSteps: Array.from({ length: 14 }, (_, i) => ({
        step: i + 3,
        stage: "试错",
        say: `旧步骤${i + 3}：` + "旧".repeat(100),
      })),
      ...overrides,
    };
  }

  it("serialises step, base board, prefix, QA history and old steps", () => {
    const ctx = makeRevisionCtx();
    const prompt = buildRevisionUserPrompt(ctx);
    const payload = extractAnyJsonLine(prompt);

    expect(Object.keys(payload)).toEqual(
      expect.arrayContaining(["problem", "title", "step", "board", "prefix", "qa_history", "old_steps"]),
    );
    expect(payload.problem).toBe(ctx.problem);
    expect(payload.title).toBe("合并果子 · 贪心");
    expect(payload.step).toBe(3);
    expect(payload.board).toEqual(ctx.board);
    expect(payload.prefix).toHaveLength(12);
    expect(payload.prefix[0]).toEqual({ step: 1, stage: "摆数据", say: "前缀第1句" });
    expect(prompt).not.toContain("前缀第13句");
    expect(payload.qa_history).toHaveLength(4);
    expect(payload.qa_history[0]).toEqual({ question: "q2", answer: "a2" });
    expect(payload.qa_history[3]).toEqual({ question: "q5", answer: "a5" });
    expect(prompt).not.toContain('"q1"');
    expect(payload.old_steps).toHaveLength(12);
    expect(payload.old_steps[0].step).toBe(3);
    expect(Array.from(payload.old_steps[0].say as string).length).toBeLessThanOrEqual(81);

    expect(prompt).toContain("第 3 步");
    expect(prompt).toContain("1~10 步");
    expect(prompt).toContain("不要重讲、不要擦");
    expect(prompt).toContain('最后一步带 "done": true');
  });

  it("handles a missing title and empty prefix / QA history", () => {
    const ctx = makeRevisionCtx({ title: undefined, prefix: [], qaHistory: [], step: 1 });
    const prompt = buildRevisionUserPrompt(ctx);
    const payload = extractAnyJsonLine(prompt);
    expect(payload.title).toBeNull();
    expect(payload.prefix).toEqual([]);
    expect(payload.qa_history).toEqual([]);
    expect(payload.step).toBe(1);
    expect(prompt).toContain("第 1 步");
  });

  it("truncates long problem and step summaries", () => {
    const ctx = makeRevisionCtx({
      problem: "题".repeat(2000),
      prefix: [{ step: 1, stage: "很长的阶段名字超过十六个字", say: "句".repeat(200) }],
      oldSteps: [{ step: 4, say: "旧".repeat(200) }],
    });
    const payload = extractAnyJsonLine(buildRevisionUserPrompt(ctx));
    expect(Array.from(payload.problem as string).length).toBeLessThanOrEqual(1201);
    expect(Array.from(payload.prefix[0].say as string).length).toBeLessThanOrEqual(81);
    expect(Array.from(payload.prefix[0].stage as string).length).toBeLessThanOrEqual(17);
    expect(Array.from(payload.old_steps[0].say as string).length).toBeLessThanOrEqual(81);
  });

  it("builds [system(revision), user] messages", () => {
    const messages = buildRevisionMessages(makeRevisionCtx());
    expect(messages).toHaveLength(2);
    expect(messages[0]).toEqual({ role: "system", content: buildSystemPrompt("revision") });
    expect(messages[1].role).toBe("user");
    expect(typeof messages[1].content).toBe("string");
    expect(messages[1].content as string).toContain("合并果子");
  });
});
