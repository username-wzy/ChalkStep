import { describe, expect, it } from "vitest";
import { buildCoachMessages, buildCoachUserPrompt, buildSystemPrompt } from "./prompt";
import type { ChatImagePart, ChatTextPart, CoachRequestContext } from "./types";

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
      expect(prompt.length).toBeLessThanOrEqual(2600);
      expect(prompt).toContain("粉笔教练");
      expect(prompt).toContain("痛点");
      expect(prompt).toContain("试错");
      expect(prompt).toContain("转向");
      expect(prompt).toContain("≤40");
      expect(prompt).toContain("1~2");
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
