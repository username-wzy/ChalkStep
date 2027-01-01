import { describe, expect, it } from "vitest";
import {
  CoachProtocolError,
  coerceCoachPlan,
  coerceCoachTurn,
  extractJsonValue,
  parseCoachPlan,
  parseCoachReply,
} from "./protocol";
import { MAX_OPS, MAX_SAY_LENGTH, type CoachTurn } from "./types";

const rect = { type: "add_rect", x: 100, y: 100, w: 160, h: 70 } as const;

function json(value: unknown): string {
  return JSON.stringify(value);
}

describe("CoachProtocolError", () => {
  it("stores errors and raw text", () => {
    const err = new CoachProtocolError("协议出错", ["坏字段"], "{bad}");
    expect(err).toBeInstanceOf(Error);
    expect(err).toBeInstanceOf(CoachProtocolError);
    expect(err.name).toBe("CoachProtocolError");
    expect(err.message).toBe("协议出错");
    expect(err.errors).toEqual(["坏字段"]);
    expect(err.raw).toBe("{bad}");
  });

  it("defaults errors to [] and raw to empty string", () => {
    const err = new CoachProtocolError("只有消息");
    expect(err.errors).toEqual([]);
    expect(err.raw).toBe("");
  });
});

describe("extractJsonValue", () => {
  it("parses a whole JSON reply", () => {
    expect(extractJsonValue('{"say":"嗯","ops":[]}')).toEqual({ say: "嗯", ops: [] });
  });

  it("parses ```json fenced replies", () => {
    const raw = '```json\n{"say":"看这里","ops":[]}\n```';
    expect(extractJsonValue(raw)).toEqual({ say: "看这里", ops: [] });
  });

  it("parses plain ``` fences and fenced blocks embedded in chatter", () => {
    expect(extractJsonValue('好的：\n```\n{"a":1}\n```\n希望有帮助')).toEqual({ a: 1 });
    expect(extractJsonValue('```json {"a":2}```')).toEqual({ a: 2 });
  });

  it("handles chatter before and after the object", () => {
    const raw = '我来画一笔：{"say":"先试 n=1","ops":[{"type":"add_text","x":10,"y":20,"text":"1"}]} 就这些。';
    expect(extractJsonValue(raw)).toMatchObject({ say: "先试 n=1" });
  });

  it("keeps braces and escaped quotes inside JSON strings", () => {
    const raw = '前言 {"say":"这里 {不是} 结束 \\"啊\\" }","ops":[]} 后缀';
    expect(extractJsonValue(raw)).toEqual({ say: '这里 {不是} 结束 "啊" }', ops: [] });
  });

  it("handles backslashes before a closing quote inside strings", () => {
    const raw = '{"say":"路径 C:\\\\ {x}","ops":[]}';
    expect(extractJsonValue(raw)).toEqual({ say: "路径 C:\\ {x}", ops: [] });
  });

  it("skips a stray unbalanced or non-JSON brace in the prose", () => {
    expect(extractJsonValue('用 {x} 表示，然后 {"say":"好","ops":[]}')).toEqual({ say: "好", ops: [] });
    expect(extractJsonValue('集合 { 代表开头，{"say":"嗯","ops":[]}')).toEqual({ say: "嗯", ops: [] });
    expect(extractJsonValue('例如 {name} 和 {"say":"行","ops":[]}')).toEqual({ say: "行", ops: [] });
  });

  it("extracts from an unclosed fence", () => {
    expect(extractJsonValue('```json\n{"say":"嗯","ops":[]}')).toEqual({ say: "嗯", ops: [] });
  });

  it("returns null for garbage and non-strings", () => {
    expect(extractJsonValue("完全不是 JSON")).toBeNull();
    expect(extractJsonValue("")).toBeNull();
    expect(extractJsonValue("   ")).toBeNull();
    expect(extractJsonValue("{ broken json")).toBeNull();
    // @ts-expect-error deliberate runtime abuse
    expect(extractJsonValue(null)).toBeNull();
    // @ts-expect-error deliberate runtime abuse
    expect(extractJsonValue(42)).toBeNull();
  });
});

describe("parseCoachReply (strict)", () => {
  it("accepts a fully valid reply and produces canonical output", () => {
    const raw = json({
      say: "先别急着排序，看这个反例。",
      ops: [rect, { type: "add_arrow", from: "r1", to: " r2 ", text: "比较", color: "#1971C2" }],
      stage: " 试错 ",
      title: " 冒泡为什么慢 ",
      done: true,
      extra: "ignored",
    });
    const res = parseCoachReply(raw);
    expect(res.ok).toBe(true);
    expect(res.errors).toEqual([]);
    expect(res.warnings).toEqual([]);
    expect(res.turn).toEqual({
      say: "先别急着排序，看这个反例。",
      ops: [
        { type: "add_rect", x: 100, y: 100, w: 160, h: 70 },
        { type: "add_arrow", from: "r1", to: "r2", text: "比较", color: "#1971c2" },
      ],
      stage: "试错",
      title: "冒泡为什么慢",
      done: true,
    } satisfies CoachTurn);
  });

  it("accepts a fenced reply with surrounding chatter", () => {
    const raw = "好的，落笔：\n```json\n" + json({ say: "看这里", ops: [rect] }) + "\n```\n完毕";
    const res = parseCoachReply(raw);
    expect(res.ok).toBe(true);
    expect(res.turn?.say).toBe("看这里");
  });

  it("rejects non-JSON and empty input", () => {
    expect(parseCoachReply("我不会").ok).toBe(false);
    expect(parseCoachReply("   ").ok).toBe(false);
    const res = parseCoachReply("[]");
    expect(res.ok).toBe(false);
    expect(res.turn).toBeNull();
  });

  it("rejects a non-object JSON value", () => {
    expect(parseCoachReply('"just a string"').ok).toBe(false);
    expect(parseCoachReply("[1,2,3]").ok).toBe(false);
    expect(parseCoachReply("null").ok).toBe(false);
  });

  it("rejects say longer than MAX_SAY_LENGTH code points", () => {
    const exact = "字".repeat(MAX_SAY_LENGTH);
    expect(parseCoachReply(json({ say: exact, ops: [rect] })).ok).toBe(true);

    const tooLong = "字".repeat(MAX_SAY_LENGTH + 1);
    const res = parseCoachReply(json({ say: tooLong, ops: [rect] }));
    expect(res.ok).toBe(false);
    expect(res.turn).toBeNull();
    expect(res.errors.join()).toContain("say");
    expect(res.errors.join()).toContain(String(MAX_SAY_LENGTH));
  });

  it("counts emoji as one code point", () => {
    // MAX_SAY_LENGTH astral characters = 2× as many UTF-16 units, still within the cap.
    const say = "🧮".repeat(MAX_SAY_LENGTH);
    expect(parseCoachReply(json({ say, ops: [rect] })).ok).toBe(true);
  });

  it("rejects missing or blank say", () => {
    expect(parseCoachReply(json({ ops: [rect] })).ok).toBe(false);
    expect(parseCoachReply(json({ say: "   ", ops: [rect] })).ok).toBe(false);
    expect(parseCoachReply(json({ say: 123, ops: [rect] })).ok).toBe(false);
  });

  it("rejects more than MAX_OPS ops even when empty ops are allowed", () => {
    const ops = Array.from({ length: MAX_OPS + 1 }, () => rect);
    const res = parseCoachReply(json({ say: "超量了", ops }), { allowEmptyOps: true });
    expect(res.ok).toBe(false);
    expect(res.errors.join()).toContain(`最多 ${MAX_OPS} 个`);
  });

  it("rejects empty ops unless allowEmptyOps is set", () => {
    const bad = parseCoachReply(json({ say: "空的", ops: [] }));
    expect(bad.ok).toBe(false);
    expect(bad.errors.join()).toContain("不能为空");

    const good = parseCoachReply(json({ say: "空的", ops: [] }), { allowEmptyOps: true });
    expect(good.ok).toBe(true);
    expect(good.turn).toEqual({ say: "空的", ops: [] });
  });

  it("rejects missing / non-array ops", () => {
    expect(parseCoachReply(json({ say: "无 ops" })).ok).toBe(false);
    expect(parseCoachReply(json({ say: "ops 不是数组", ops: rect })).ok).toBe(false);
  });

  it("rejects unknown op types and non-object ops", () => {
    const unknown = parseCoachReply(json({ say: "咦", ops: [{ type: "draw_line", x: 1 }] }));
    expect(unknown.ok).toBe(false);
    expect(unknown.errors.join()).toContain("draw_line");

    const notObject = parseCoachReply(json({ say: "咦", ops: ["add_rect"] }));
    expect(notObject.ok).toBe(false);
    expect(notObject.errors.join()).toContain("不是 JSON 对象");
  });

  it("rejects a second bad op while reporting every error", () => {
    const res = parseCoachReply(
      json({ say: "两笔", ops: [rect, { type: "add_arrow", to: "r1" }] }),
    );
    expect(res.ok).toBe(false);
    expect(res.turn).toBeNull();
    expect(res.errors.some((e) => e.includes("from"))).toBe(true);
  });

  it("validates add_arrow endpoints", () => {
    const missingTo = parseCoachReply(json({ say: "箭头", ops: [{ type: "add_arrow", from: "r1" }] }));
    expect(missingTo.ok).toBe(false);
    expect(missingTo.errors.join()).toContain("to");

    const blankFrom = parseCoachReply(json({ say: "箭头", ops: [{ type: "add_arrow", from: " ", to: "r2" }] }));
    expect(blankFrom.ok).toBe(false);
    expect(blankFrom.errors.join()).toContain("from");

    const ok = parseCoachReply(json({ say: "箭头", ops: [{ type: "add_arrow", from: "r1", to: "r2" }] }));
    expect(ok.ok).toBe(true);
    expect(ok.turn?.ops[0]).toEqual({ type: "add_arrow", from: "r1", to: "r2" });
  });

  it("canonicalises erase ids and the id alias", () => {
    const alias = parseCoachReply(json({ say: "擦掉", ops: [{ type: "erase", id: " n1 " }] }));
    expect(alias.ok).toBe(true);
    expect(alias.turn?.ops[0]).toEqual({ type: "erase", ids: ["n1"] });

    const mixed = parseCoachReply(
      json({ say: "擦掉", ops: [{ type: "erase", ids: ["r1", " r2 ", "", "r1", 7, "e3"] }] }),
    );
    expect(mixed.ok).toBe(true);
    expect(mixed.turn?.ops[0]).toEqual({ type: "erase", ids: ["r1", "r2", "e3"] });

    const empty = parseCoachReply(json({ say: "擦掉", ops: [{ type: "erase", ids: [] }] }));
    expect(empty.ok).toBe(false);
    expect(empty.errors.join()).toContain("erase");
  });

  it("rejects zero / negative rect size but accepts numeric strings", () => {
    expect(parseCoachReply(json({ say: "零宽", ops: [{ type: "add_rect", x: 1, y: 1, w: 0, h: 40 }] })).ok).toBe(false);
    expect(parseCoachReply(json({ say: "负高", ops: [{ type: "add_ellipse", x: 1, y: 1, w: 40, h: -5 }] })).ok).toBe(false);
    expect(parseCoachReply(json({ say: "坏数", ops: [{ type: "add_rect", x: "abc", y: 1, w: 40, h: 40 }] })).ok).toBe(false);
    expect(parseCoachReply(json({ say: "空串", ops: [{ type: "add_rect", x: "", y: 1, w: 40, h: 40 }] })).ok).toBe(false);
    expect(parseCoachReply(json({ say: "布尔", ops: [{ type: "add_rect", x: true, y: 1, w: 40, h: 40 }] })).ok).toBe(false);

    const tolerant = parseCoachReply(
      json({ say: "字符串数字", ops: [{ type: "add_rect", x: "100", y: "50.566", w: "160", h: "70.129" }] }),
    );
    expect(tolerant.ok).toBe(true);
    expect(tolerant.turn?.ops[0]).toEqual({ type: "add_rect", x: 100, y: 50.57, w: 160, h: 70.13 });
    expect(tolerant.warnings).toEqual([]);
  });

  it("clamps out-of-bounds geometry with warnings and still succeeds", () => {
    const big = parseCoachReply(
      json({ say: "跑出去了", ops: [{ type: "add_rect", x: 950, y: 580, w: 300, h: 200 }] }),
    );
    expect(big.ok).toBe(true);
    expect(big.turn?.ops[0]).toEqual({ type: "add_rect", x: 700, y: 400, w: 300, h: 200 });
    expect(big.warnings.length).toBe(1);

    const tiny = parseCoachReply(
      json({ say: "太小了", ops: [{ type: "add_ellipse", x: -50, y: -20, w: 5, h: 10 }] }),
    );
    expect(tiny.ok).toBe(true);
    expect(tiny.turn?.ops[0]).toEqual({ type: "add_ellipse", x: 0, y: 0, w: 20, h: 20 });
    expect(tiny.warnings.length).toBe(1);

    const huge = parseCoachReply(
      json({ say: "太大了", ops: [{ type: "add_rect", x: 10, y: 10, w: 5000, h: 9999 }] }),
    );
    expect(huge.ok).toBe(true);
    expect(huge.turn?.ops[0]).toEqual({ type: "add_rect", x: 0, y: 0, w: 1000, h: 600 });
    expect(huge.warnings.length).toBe(1);
  });

  it("rounds coordinates to at most 2 decimals", () => {
    const res = parseCoachReply(
      json({ say: "小数", ops: [{ type: "add_rect", x: 10.126, y: 20.004, w: 100.129, h: 60.999 }] }),
    );
    expect(res.ok).toBe(true);
    expect(res.turn?.ops[0]).toEqual({ type: "add_rect", x: 10.13, y: 20, w: 100.13, h: 61 });
    expect(res.warnings).toEqual([]);
  });

  it("accepts only 3 or 6 digit hex colours and drops the rest with a warning", () => {
    const bad = parseCoachReply(json({ say: "红", ops: [{ ...rect, color: "red" }] }));
    expect(bad.ok).toBe(true);
    expect(bad.warnings.length).toBe(1);
    expect("color" in (bad.turn?.ops[0] ?? {})).toBe(false);

    const shortHex = parseCoachReply(json({ say: "短", ops: [{ ...rect, color: " #FFF " }] }));
    expect(shortHex.ok).toBe(true);
    expect(shortHex.warnings).toEqual([]);
    expect(shortHex.turn?.ops[0]).toMatchObject({ color: "#fff" });

    const upperHex = parseCoachReply(json({ say: "大写", ops: [{ ...rect, color: "#12AB34" }] }));
    expect(upperHex.turn?.ops[0]).toMatchObject({ color: "#12ab34" });

    for (const color of ["#abcd", "#12345", "#gggggg", "1971c2", 123]) {
      const res = parseCoachReply(json({ say: "色", ops: [{ ...rect, color }] }));
      expect(res.ok).toBe(true);
      expect(res.warnings.length).toBe(1);
      expect(res.turn?.ops[0]).not.toHaveProperty("color");
    }
  });

  it("truncates over-long text fields with warnings and drops non-string optional text", () => {
    const long = "字".repeat(85);
    const res = parseCoachReply(json({ say: "太长了", ops: [{ ...rect, text: long }] }));
    expect(res.ok).toBe(true);
    expect(Array.from((res.turn?.ops[0] as { text?: string }).text ?? "")).toHaveLength(80);
    expect(res.warnings.join()).toContain("80");

    const notString = parseCoachReply(json({ say: "数字文本", ops: [{ ...rect, text: 42 }] }));
    expect(notString.ok).toBe(true);
    expect(notString.turn?.ops[0]).not.toHaveProperty("text");
    expect(notString.warnings.length).toBe(1);
  });

  it("sanitises ids and truncates them to 24 chars", () => {
    const dirty = parseCoachReply(json({ say: "编号", ops: [{ ...rect, id: "r 1@#$abc" }] }));
    expect(dirty.turn?.ops[0]).toMatchObject({ id: "r1abc" });

    const longId = parseCoachReply(json({ say: "长编号", ops: [{ ...rect, id: "a".repeat(40) }] }));
    expect((longId.turn?.ops[0] as { id?: string }).id).toBe("a".repeat(24));

    const nonString = parseCoachReply(json({ say: "非串", ops: [{ ...rect, id: 7 }] }));
    expect(nonString.ok).toBe(true);
    expect(nonString.turn?.ops[0]).not.toHaveProperty("id");

    const useless = parseCoachReply(json({ say: "空编号", ops: [{ ...rect, id: "@#$" }] }));
    expect(useless.ok).toBe(true);
    expect(useless.turn?.ops[0]).not.toHaveProperty("id");
  });

  it("validates add_text text, clamps its position and fontSize", () => {
    const missing = parseCoachReply(json({ say: "写字", ops: [{ type: "add_text", x: 10, y: 10 }] }));
    expect(missing.ok).toBe(false);
    expect(missing.errors.join()).toContain("text");

    const blank = parseCoachReply(json({ say: "写字", ops: [{ type: "add_text", x: 10, y: 10, text: "  " }] }));
    expect(blank.ok).toBe(false);

    const badX = parseCoachReply(json({ say: "写字", ops: [{ type: "add_text", x: "左", y: 10, text: "hi" }] }));
    expect(badX.ok).toBe(false);
    expect(badX.errors.join()).toContain("x");

    const plain = parseCoachReply(json({ say: "写字", ops: [{ type: "add_text", x: 60, y: 40, text: " n=5 " }] }));
    expect(plain.ok).toBe(true);
    expect(plain.warnings).toEqual([]);
    expect(plain.turn?.ops[0]).toEqual({ type: "add_text", x: 60, y: 40, text: "n=5" });

    const styled = parseCoachReply(
      json({ say: "写字", ops: [{ type: "add_text", id: "t1", x: 60, y: 40, text: "n=5", color: "#e03131", fontSize: 30.4 }] }),
    );
    expect(styled.turn?.ops[0]).toEqual({
      type: "add_text",
      id: "t1",
      x: 60,
      y: 40,
      text: "n=5",
      color: "#e03131",
      fontSize: 30,
    });

    const smallFont = parseCoachReply(json({ say: "小字", ops: [{ type: "add_text", x: 10, y: 10, text: "a", fontSize: 4 }] }));
    expect(smallFont.turn?.ops[0]).toMatchObject({ fontSize: 12 });

    const bigFont = parseCoachReply(json({ say: "大字", ops: [{ type: "add_text", x: 10, y: 10, text: "a", fontSize: 999 }] }));
    expect(bigFont.turn?.ops[0]).toMatchObject({ fontSize: 64 });

    const stringFont = parseCoachReply(json({ say: "串字号", ops: [{ type: "add_text", x: 10, y: 10, text: "a", fontSize: "24" }] }));
    expect(stringFont.turn?.ops[0]).toMatchObject({ fontSize: 24 });
    expect(stringFont.warnings).toEqual([]);

    const badFont = parseCoachReply(json({ say: "坏字号", ops: [{ type: "add_text", x: 10, y: 10, text: "a", fontSize: "大" }] }));
    expect(badFont.ok).toBe(true);
    expect(badFont.turn?.ops[0]).not.toHaveProperty("fontSize");
    expect(badFont.warnings.length).toBe(1);

    const offBoard = parseCoachReply(json({ say: "跑偏", ops: [{ type: "add_text", x: 1500, y: -30, text: "角落" }] }));
    expect(offBoard.ok).toBe(true);
    expect(offBoard.turn?.ops[0]).toMatchObject({ x: 1000, y: 0 });
    expect(offBoard.warnings.length).toBe(1);
  });

  it("truncates over-long stage/title with warnings", () => {
    const res = parseCoachReply(
      json({ say: "阶段", ops: [rect], stage: "一二三四五六七八九十", title: "一二三四五六七八九十一二三四五六七八" }),
    );
    expect(res.ok).toBe(true);
    expect(res.turn?.stage).toBe("一二三四五六七八");
    expect(res.turn?.title).toBe("一二三四五六七八九十一二三四五六");
    expect(res.warnings).toHaveLength(2);

    const wrongTypes = parseCoachReply(json({ say: "类型", ops: [rect], stage: 5, title: ["x"] }));
    expect(wrongTypes.ok).toBe(true);
    expect(wrongTypes.turn).not.toHaveProperty("stage");
    expect(wrongTypes.turn).not.toHaveProperty("title");
    expect(wrongTypes.warnings).toHaveLength(2);
  });

  it("keeps done only when it is literally true", () => {
    const yes = parseCoachReply(json({ say: "收尾", ops: [rect], done: true }));
    expect(yes.turn?.done).toBe(true);

    for (const done of ["true", 1, false, null, {}]) {
      const res = parseCoachReply(json({ say: "继续", ops: [rect], done }));
      expect(res.ok).toBe(true);
      expect(res.turn).not.toHaveProperty("done");
    }
  });

  it("qa mode allows erase and strips done with a warning", () => {
    const withErase = parseCoachReply(
      json({ say: "擦掉旧的批注。", ops: [{ type: "erase", ids: ["r1"] }] }),
      { mode: "qa" },
    );
    expect(withErase.ok).toBe(true);
    expect(withErase.errors).toEqual([]);
    expect(withErase.turn?.ops).toEqual([{ type: "erase", ids: ["r1"] }]);

    const erasePlusText = parseCoachReply(
      json({ say: "边擦边写", ops: [{ type: "erase", ids: ["r1"] }, { type: "add_text", x: 10, y: 10, text: "a" }] }),
      { mode: "qa" },
    );
    expect(erasePlusText.ok).toBe(true);
    expect(erasePlusText.turn?.ops).toEqual([
      { type: "erase", ids: ["r1"] },
      { type: "add_text", x: 10, y: 10, text: "a" },
    ]);

    const withDone = parseCoachReply(
      json({ say: "答疑", ops: [{ type: "add_text", x: 10, y: 10, text: "a", color: "#e03131" }], done: true }),
      { mode: "qa" },
    );
    expect(withDone.ok).toBe(true);
    expect(withDone.turn).not.toHaveProperty("done");
    expect(withDone.warnings.length).toBe(1);
  });

  it("main mode keeps erase allowed", () => {
    const res = parseCoachReply(json({ say: "擦掉", ops: [{ type: "erase", ids: ["r1"] }] }), { mode: "main" });
    expect(res.ok).toBe(true);
    expect(res.turn?.ops[0]).toEqual({ type: "erase", ids: ["r1"] });
  });

  it("collects multiple protocol errors in one pass", () => {
    const res = parseCoachReply(json({ say: "字".repeat(MAX_SAY_LENGTH + 10), ops: [{ type: "add_arrow", from: "a" }, { type: "nope" }] }));
    expect(res.ok).toBe(false);
    expect(res.errors.length).toBeGreaterThanOrEqual(3);
    expect(res.turn).toBeNull();
  });
});

describe("coerceCoachTurn", () => {
  it("repairs a string reply with fences", () => {
    const raw = '```json\n' + json({ say: "嗯", ops: [rect] }) + "\n```";
    expect(coerceCoachTurn(raw)).toEqual({ say: "嗯", ops: [rect] });
  });

  it("drops invalid ops and keeps at most the first MAX_OPS valid ones", () => {
    const raw = {
      say: "先看 n=1。",
      ops: [
        { type: "nope" },
        { ...rect, text: "第一笔" },
        { type: "add_text", x: 40, y: 40, text: "旁注", fontSize: 500 },
        { type: "add_text", x: 60, y: 60, text: "第三笔" },
        { type: "add_text", x: 80, y: 80, text: "第四笔" },
        { type: "add_text", x: 100, y: 100, text: "第五笔" },
      ],
      stage: "一二三四五六七八九十",
      done: "yes",
    };
    const turn = coerceCoachTurn(raw);
    expect(turn).not.toBeNull();
    expect(turn?.say).toBe("先看 n=1。");
    const expected = [
      { type: "add_rect", x: 100, y: 100, w: 160, h: 70, text: "第一笔" },
      { type: "add_text", x: 40, y: 40, text: "旁注", fontSize: 64 },
      { type: "add_text", x: 60, y: 60, text: "第三笔" },
      { type: "add_text", x: 80, y: 80, text: "第四笔" },
    ].slice(0, MAX_OPS);
    expect(turn?.ops).toEqual(expected);
    expect(turn?.stage).toBe("一二三四五六七八");
    expect(turn).not.toHaveProperty("done");
  });

  it("truncates over-long say at a punctuation mark when possible", () => {
    const head = MAX_SAY_LENGTH - 4;
    const atHead = "甲".repeat(head) + "，" + "乙".repeat(MAX_SAY_LENGTH);
    expect(coerceCoachTurn({ say: atHead, ops: [rect] })?.say).toBe("甲".repeat(head));

    const atPunct = "甲".repeat(head) + "。" + "乙".repeat(MAX_SAY_LENGTH);
    const kept = coerceCoachTurn({ say: atPunct, ops: [rect] })?.say ?? "";
    expect(kept).toBe("甲".repeat(head) + "。");
    expect(Array.from(kept).length).toBeLessThanOrEqual(MAX_SAY_LENGTH);

    const flat = "甲".repeat(MAX_SAY_LENGTH + 5);
    const cut = coerceCoachTurn({ say: flat, ops: [rect] })?.say ?? "";
    expect(Array.from(cut)).toHaveLength(MAX_SAY_LENGTH);

    const long = "字".repeat(MAX_SAY_LENGTH * 2);
    const result = coerceCoachTurn({ say: long, ops: [rect] });
    expect(Array.from(result?.say ?? "").length).toBeLessThanOrEqual(MAX_SAY_LENGTH);
    expect(result?.say.length).toBeGreaterThan(0);
  });

  it("collapses whitespace in say", () => {
    const turn = coerceCoachTurn({ say: "  先看\n 这里  ", ops: [rect] });
    expect(turn?.say).toBe("先看 这里");
  });

  it("returns null when say is missing, empty or not a string", () => {
    expect(coerceCoachTurn({ ops: [rect] })).toBeNull();
    expect(coerceCoachTurn({ say: "   ", ops: [rect] })).toBeNull();
    expect(coerceCoachTurn({ say: 123, ops: [rect] })).toBeNull();
    expect(coerceCoachTurn({ say: null, ops: [rect] })).toBeNull();
    // A say of only whitespace-punctuation stays unusable
    expect(coerceCoachTurn({ say: "\n\t", ops: [rect] })).toBeNull();
  });

  it("returns null when ops are missing or all invalid (unless empty ops allowed)", () => {
    expect(coerceCoachTurn({ say: "嗯" })).toBeNull();
    expect(coerceCoachTurn({ say: "嗯", ops: [] })).toBeNull();
    expect(coerceCoachTurn({ say: "嗯", ops: [{ type: "bogus" }, { type: "add_rect", x: "a" }] })).toBeNull();
    expect(coerceCoachTurn({ say: "嗯", ops: "add_rect" })).toBeNull();

    expect(coerceCoachTurn({ say: "嗯", ops: [] }, { allowEmptyOps: true })).toEqual({ say: "嗯", ops: [] });
    expect(coerceCoachTurn({ say: "嗯" }, { allowEmptyOps: true })).toEqual({ say: "嗯", ops: [] });
  });

  it("returns null for non-object inputs without throwing", () => {
    expect(coerceCoachTurn(null)).toBeNull();
    expect(coerceCoachTurn(undefined)).toBeNull();
    expect(coerceCoachTurn(42)).toBeNull();
    expect(coerceCoachTurn([{ say: "嗯", ops: [rect] }])).toBeNull();
    expect(coerceCoachTurn("完全不是 JSON")).toBeNull();
    expect(coerceCoachTurn("")).toBeNull();
  });

  it("never throws on hostile objects", () => {
    const hostile: Record<string, unknown> = {};
    Object.defineProperty(hostile, "say", {
      enumerable: true,
      get() {
        throw new Error("boom");
      },
    });
    expect(() => coerceCoachTurn(hostile)).not.toThrow();
    expect(coerceCoachTurn(hostile)).toBeNull();
  });

  it("repairs mildly broken ops instead of dropping them", () => {
    const turn = coerceCoachTurn({
      say: "看边界",
      ops: {
        length: 1,
        0: { type: "add_ellipse", x: -10, y: 700, w: 3, h: 900, color: "orange" },
      },
    });
    // Array-like objects are not arrays: ops is rejected, so nothing survives.
    expect(turn).toBeNull();

    const real = coerceCoachTurn({
      say: "看边界",
      ops: [{ type: "add_ellipse", x: -10, y: 700, w: 3, h: 900, color: "orange" }],
    });
    expect(real).toEqual({
      say: "看边界",
      ops: [{ type: "add_ellipse", x: 0, y: 0, w: 20, h: 600 }],
    });
  });

  it("qa mode keeps erase ops during coercion", () => {
    expect(
      coerceCoachTurn({ say: "擦掉旧的。", ops: [{ type: "erase", ids: ["r1"] }] }, { mode: "qa" }),
    ).toEqual({ say: "擦掉旧的。", ops: [{ type: "erase", ids: ["r1"] }] });

    const mixed = coerceCoachTurn(
      {
        say: "圈这里",
        ops: [
          { type: "add_ellipse", x: 100, y: 100, w: 160, h: 70, color: "#e03131" },
          { type: "erase", ids: ["r1"] },
        ],
        done: true,
      },
      { mode: "qa" },
    );
    expect(mixed).toEqual({
      say: "圈这里",
      ops: [
        { type: "add_ellipse", x: 100, y: 100, w: 160, h: 70, color: "#e03131" },
        { type: "erase", ids: ["r1"] },
      ],
    });
  });
});

/* ------------------------------------------------------------------ */
/* Full lesson plan & revision                                          */
/* ------------------------------------------------------------------ */

describe("parseCoachPlan", () => {
  const step = (say: string, extra: Record<string, unknown> = {}): Record<string, unknown> => ({
    say,
    ops: [{ type: "add_text", x: 100, y: 100, text: "n", fontSize: 22, color: "#1971c2" }],
    stage: "试错",
    ...extra,
  });
  const fourSteps = () => [
    step("先摆出两堆看变化。", { stage: "摆数据" }),
    step("试着先合最大的两堆。"),
    step("撞墙了，换个角度。"),
    step("最后收尾，记住它。", { done: true }),
  ];
  const plan = (steps: unknown[], extra: Record<string, unknown> = {}) =>
    JSON.stringify({ title: "合并果子 · 贪心", steps, ...extra });

  it("accepts a valid 4~10 step plan and keeps title and stage", () => {
    const res = parseCoachPlan(plan(fourSteps()));
    expect(res.ok).toBe(true);
    expect(res.errors).toEqual([]);
    expect(res.plan?.title).toBe("合并果子 · 贪心");
    expect(res.plan?.steps).toHaveLength(4);
    expect(res.plan?.steps[0].stage).toBe("摆数据");
    expect(res.plan?.steps[0].done).toBeUndefined();
    expect(res.plan?.steps[3].done).toBe(true);
    expect(res.plan?.steps[1].stage).toBe("试错");
  });

  it("extracts the plan from fenced or chatty replies", () => {
    const body = plan(fourSteps());
    const fenced = "好的，整堂课如下：\n```json\n" + body + "\n```\n希望有帮助。";
    expect(parseCoachPlan(fenced).ok).toBe(true);
    const chatty = "先说思路：{不是 JSON}。\n" + body + "\n以上。";
    expect(parseCoachPlan(chatty).ok).toBe(true);
  });

  it("enforces step count bounds in strict mode", () => {
    const few = parseCoachPlan(plan(fourSteps().slice(0, 3)));
    expect(few.ok).toBe(false);
    expect(few.errors.join()).toContain("至少需要 4 步");

    const manySteps = [...Array.from({ length: 10 }, (_, i) => step(`第${i + 1}步。`)), step("多出来的一步。", { done: true })];
    const many = parseCoachPlan(plan(manySteps));
    expect(many.ok).toBe(false);
    expect(many.errors.join()).toContain("最多 10 步");
  });

  it("validates every step and prefixes the step number", () => {
    const steps = fourSteps();
    steps[1] = step("字".repeat(MAX_SAY_LENGTH + 1));
    const longSay = parseCoachPlan(plan(steps));
    expect(longSay.ok).toBe(false);
    expect(longSay.errors.join()).toContain("第 2 步");
    expect(longSay.errors.join()).toContain(String(MAX_SAY_LENGTH));

    const tooManyOps = fourSteps();
    tooManyOps[0] = {
      say: "一笔不够。",
      ops: Array.from({ length: MAX_OPS + 1 }, (_, i) => ({
        type: "add_text",
        x: i + 1,
        y: i + 1,
        text: `t${i}`,
      })),
    };
    const opsRes = parseCoachPlan(plan(tooManyOps));
    expect(opsRes.ok).toBe(false);
    expect(opsRes.errors.join()).toContain("第 1 步");
    expect(opsRes.errors.join()).toContain(`最多 ${MAX_OPS}`);

    const badOp = fourSteps();
    badOp[2] = { say: "坏操作。", ops: [{ type: "draw_line", x: 1 }] };
    const badOpRes = parseCoachPlan(plan(badOp));
    expect(badOpRes.ok).toBe(false);
    expect(badOpRes.errors.join()).toContain("第 3 步");
    expect(badOpRes.errors.join()).toContain("无法识别");
  });

  it("enforces done only on the last step and title length", () => {
    const earlyDone = fourSteps();
    earlyDone[1] = { ...step("提前收尾。"), done: true };
    const early = parseCoachPlan(plan(earlyDone));
    expect(early.ok).toBe(false);
    expect(early.errors.join()).toContain("第 2 步不是最后一步");

    const noDone = fourSteps();
    delete (noDone[3] as Record<string, unknown>).done;
    const missing = parseCoachPlan(plan(noDone));
    expect(missing.ok).toBe(false);
    expect(missing.errors.join()).toContain('最后一步缺少 "done": true');

    const longTitle = parseCoachPlan(plan(fourSteps(), { title: "题".repeat(17) }));
    expect(longTitle.ok).toBe(false);
    expect(longTitle.errors.join()).toContain("title 超过 16 字");

    const noTitle = parseCoachPlan(JSON.stringify({ steps: fourSteps() }));
    expect(noTitle.ok).toBe(true);
    expect(noTitle.plan?.title).toBeUndefined();
  });

  it("reports structural errors for non-object replies and bad steps", () => {
    const notArray = parseCoachPlan(JSON.stringify({ steps: "nope" }));
    expect(notArray.ok).toBe(false);
    expect(notArray.errors.join()).toContain("steps 必须是数组");

    const notJson = parseCoachPlan("我不会写 JSON");
    expect(notJson.ok).toBe(false);
    expect(notJson.errors.join()).toContain("找不到合法的 JSON 对象");

    const arrayReply = parseCoachPlan(JSON.stringify([step("a"), step("b")]));
    expect(arrayReply.ok).toBe(false);
    expect(arrayReply.errors.join()).toContain("找不到合法的 JSON 对象");
  });

  it("supports revision bounds: 1~10 steps", () => {
    const options = { minSteps: 1, maxSteps: 10 };
    const single = parseCoachPlan(plan([step("当前步重写。", { done: true })]), options);
    expect(single.ok).toBe(true);
    expect(single.plan?.steps).toHaveLength(1);

    const defaultRejectsSingle = parseCoachPlan(plan([step("只有一步。", { done: true })]));
    expect(defaultRejectsSingle.ok).toBe(false);

    const empty = parseCoachPlan(JSON.stringify({ steps: [] }), options);
    expect(empty.ok).toBe(false);

    const eleven = Array.from({ length: 11 }, (_, i) => step(`第${i + 1}步。`));
    eleven[10] = step("第11步。", { done: true });
    const tooMany = parseCoachPlan(plan(eleven), options);
    expect(tooMany.ok).toBe(false);
    expect(tooMany.errors.join()).toContain("最多 10 步");
  });
});

describe("coerceCoachPlan", () => {
  const goodStep = (say: string, extra: Record<string, unknown> = {}) => ({
    say,
    ops: [{ type: "add_text", x: 100, y: 100, text: "n", color: "#1971c2" }],
    ...extra,
  });

  it("salvages valid steps, skips broken ones, truncates title/say and moves done to the tail", () => {
    const raw = {
      title: "题".repeat(20),
      steps: [
        { say: "", ops: goodStep("x").ops }, // empty say -> skipped
        { say: "坏".repeat(MAX_SAY_LENGTH + 10), ops: goodStep("x").ops }, // truncated say
        goodStep("第二句。", { done: true }),
        { say: "没有操作。" }, // no ops -> skipped
      ],
    };
    const plan = coerceCoachPlan(raw, { minSteps: 1 });
    expect(plan).not.toBeNull();
    expect(plan?.steps).toHaveLength(2);
    expect(Array.from(plan?.steps[0].say ?? "").length).toBeLessThanOrEqual(MAX_SAY_LENGTH);
    expect(plan?.steps[0].done).toBeUndefined();
    expect(plan?.steps[1].say).toBe("第二句。");
    expect(plan?.steps[1].done).toBe(true);
    expect(Array.from(plan?.title ?? "").length).toBe(16);
  });

  it("forces done:true on the last step and caps the step count", () => {
    const raw = {
      steps: [goodStep("一。"), goodStep("二。"), goodStep("三。")],
    };
    const plan = coerceCoachPlan(raw, { minSteps: 1, maxSteps: 2 });
    expect(plan?.steps).toHaveLength(2);
    expect(plan?.steps[0].done).toBeUndefined();
    expect(plan?.steps[1].done).toBe(true);

    const noDone = coerceCoachPlan({ steps: [goodStep("只有一步。")] }, { minSteps: 1 });
    expect(noDone?.steps[0].done).toBe(true);
  });

  it("returns null when nothing usable can be recovered", () => {
    expect(coerceCoachPlan("not json", { minSteps: 1 })).toBeNull();
    expect(coerceCoachPlan("[]", { minSteps: 1 })).toBeNull();
    expect(coerceCoachPlan({ steps: [] }, { minSteps: 1 })).toBeNull();
    expect(coerceCoachPlan({ steps: [{ say: "坏" }] }, { minSteps: 1 })).toBeNull();
  });

  it("accepts raw JSON strings as input", () => {
    const raw = JSON.stringify({ steps: [goodStep("从字符串修复。", { done: true })] });
    const plan = coerceCoachPlan(raw, { minSteps: 1 });
    expect(plan?.steps[0].say).toBe("从字符串修复。");
    expect(plan?.steps[0].done).toBe(true);
  });
});

/* ------------------------------------------------------------------ */
/* Lenient JSON repair, tolerant ops and truncated-plan salvage         */
/* ------------------------------------------------------------------ */

describe("lenient JSON handling and plan salvage", () => {
  const okStep = (say: string, extra: Record<string, unknown> = {}): Record<string, unknown> => ({
    say,
    ops: [{ type: "add_text", x: 100, y: 100, text: "n", color: "#1971c2" }],
    ...extra,
  });

  it("accepts trailing commas, raw newlines inside strings and full-width structural punctuation", () => {
    const trailing =
      '{"say":"先看这里","ops":[{"type":"add_rect","x":100,"y":100,"w":160,"h":70,"color":"#1971c2",},],}';
    const res = parseCoachReply(trailing);
    expect(res.ok).toBe(true);
    expect(res.turn?.ops).toHaveLength(1);

    const rawNewline = '{"say":"换行","ops":[{"type":"add_text","x":10,"y":20,"text":"第一行\n第二行"}]}';
    const nl = parseCoachReply(rawNewline.replace("\\n", "\n"));
    expect(nl.ok).toBe(true);
    expect((nl.turn?.ops[0] as { text?: string }).text).toBe("第一行\n第二行");

    const fullWidth = "｛“say”：“好”，“ops”：[｛“type”：“add_text”，“x”：10，“y”：20，“text”：“嗯”｝]｝";
    const fw = parseCoachReply(fullWidth);
    expect(fw.ok).toBe(true);
    expect(fw.turn?.say).toBe("好");
  });

  it("skips a stray valid JSON object in prose and finds the real plan", () => {
    const steps = [1, 2, 3, 4].map((n) => okStep(`第${n}句。`, n === 4 ? { done: true } : {}));
    const raw = "先想一下草稿 {}。\n" + JSON.stringify({ steps });
    const res = parseCoachPlan(raw);
    expect(res.ok).toBe(true);
    expect(res.plan?.steps).toHaveLength(4);
  });

  it("coerces trailing-comma, long-say, wrapped and bare-array plans", () => {
    const steps = [1, 2, 3, 4, 5].map((n) =>
      okStep(
        n === 1
          ? "这一句特别长，明显超过了字幕的字数上限，所以必须被截断之后才能继续使用。".repeat(2)
          : `第${n}句。`,
        n === 5 ? { done: true } : {},
      ),
    );
    const trailing = '{"title":"小标题","steps":[' + steps.map((item) => JSON.stringify(item)).join(",") + ',],}';
    const plan1 = coerceCoachPlan(trailing, { minSteps: 4 });
    expect(plan1?.steps).toHaveLength(5);
    expect(Array.from(plan1?.steps[0].say ?? "").length).toBeLessThanOrEqual(MAX_SAY_LENGTH);
    expect(plan1?.steps[4].done).toBe(true);
    expect(plan1?.steps[0].done).toBeUndefined();

    const wrapped = JSON.stringify({ title: "外包装", plan: { steps } });
    const plan2 = coerceCoachPlan(wrapped, { minSteps: 4 });
    expect(plan2?.steps).toHaveLength(5);
    expect(plan2?.title).toBe("外包装");

    const bareArray = JSON.stringify(steps);
    expect(parseCoachPlan(bareArray).ok).toBe(false);
    const plan3 = coerceCoachPlan(bareArray, { minSteps: 4 });
    expect(plan3?.steps).toHaveLength(5);
    expect(plan3?.steps[4].done).toBe(true);
  });

  it("recovers complete steps from a plan truncated mid-JSON", () => {
    const steps = [1, 2, 3, 4, 5].map((n) => okStep(`第${n}句讲清楚。`, n === 5 ? { done: true } : {}));
    const full = JSON.stringify({ title: "截断测试", steps });
    const truncated = full.slice(0, full.indexOf("第5句") + 1);
    const plan = coerceCoachPlan(truncated, { minSteps: 4 });
    expect(plan).not.toBeNull();
    expect(plan?.title).toBe("截断测试");
    expect(plan?.steps).toHaveLength(4);
    expect(plan?.steps[3].say).toBe("第4句讲清楚。");
    expect(plan?.steps[3].done).toBe(true);
  });

  it("requires at least minSteps usable steps when coercing a plan", () => {
    const three = JSON.stringify({
      steps: [1, 2, 3].map((n) => okStep(`第${n}句。`, n === 3 ? { done: true } : {})),
    });
    expect(coerceCoachPlan(three, { minSteps: 4 })).toBeNull();
    expect(coerceCoachPlan(three, { minSteps: 1 })?.steps).toHaveLength(3);
  });

  it("tolerates op aliases and single-object ops, with stricter rules for strict parsing", () => {
    const alias = coerceCoachTurn({
      say: "别名",
      ops: { type: "rect", x: 10, y: 20, width: 120, height: 60, text: "2" },
    });
    expect(alias?.ops).toEqual([{ type: "add_rect", x: 10, y: 20, w: 120, h: 60, text: "2" }]);

    const aliasStrict = parseCoachReply(
      json({ say: "别名", ops: [{ type: "rect", x: 10, y: 20, width: 120, height: 60 }] }),
    );
    expect(aliasStrict.ok).toBe(true);
    expect(aliasStrict.warnings.join()).toContain("add_rect");
    expect(aliasStrict.warnings.join()).toContain("width");

    const singleStrict = parseCoachReply(json({ say: "单个", ops: rect }));
    expect(singleStrict.ok).toBe(false);
    const singleCoerced = coerceCoachTurn({ say: "单个", ops: rect });
    expect(singleCoerced?.ops).toEqual([{ type: "add_rect", x: 100, y: 100, w: 160, h: 70 }]);

    const textFallback = coerceCoachTurn({ say: "写字", ops: [{ type: "add_text", text: "没坐标" }] });
    expect(textFallback?.ops).toEqual([{ type: "add_text", x: 80, y: 80, text: "没坐标" }]);
  });
});
