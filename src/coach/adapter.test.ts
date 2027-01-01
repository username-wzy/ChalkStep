import { describe, expect, it } from "vitest";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import {
  applyCoachOps,
  clearUserRedMarks,
  cloneElements,
  dimElements,
  getRedMarkContext,
  removeQaElements,
  summarizeBoard,
} from "./adapter";
import { BOARD_HEIGHT, BOARD_WIDTH, RED_PEN_COLOR } from "./types";
import type { CoachOp, CoachTurn, RedMarkContext } from "./types";

/* ------------------------------------------------------------------ */
/* Test helpers                                                         */
/* ------------------------------------------------------------------ */

function fakeEl(over: Record<string, any> = {}): ExcalidrawElement {
  return {
    id: over.id ?? `e-${Math.random().toString(36).slice(2)}`,
    type: "rectangle",
    x: 0,
    y: 0,
    width: 50,
    height: 40,
    angle: 0,
    strokeColor: "#1e1e1e",
    backgroundColor: "transparent",
    fillStyle: "solid",
    strokeWidth: 2,
    strokeStyle: "solid",
    roughness: 1,
    opacity: 100,
    roundness: null,
    seed: 1,
    version: 1,
    versionNonce: 1,
    updated: 1,
    isDeleted: false,
    groupIds: [],
    frameId: null,
    boundElements: null,
    link: null,
    locked: false,
    index: null,
    ...over,
  } as unknown as ExcalidrawElement;
}

function redStroke(id: string, x: number, y: number, pts: [number, number][]): ExcalidrawElement {
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  return fakeEl({
    id,
    type: "freedraw",
    x,
    y,
    width: Math.max(...xs) - Math.min(...xs),
    height: Math.max(...ys) - Math.min(...ys),
    points: pts,
    pressures: pts.map(() => 0.5),
    simulatePressure: true,
    lastCommittedPoint: null,
    customData: { source: "user-red" },
  });
}

const makeTurn = (ops: CoachOp[], extra: Partial<CoachTurn> = {}): CoachTurn => ({
  say: "测试一下",
  ops,
  ...extra,
});

const asAny = (el: ExcalidrawElement): Record<string, any> => el as unknown as Record<string, any>;

const byCoachId = (els: readonly ExcalidrawElement[], coachId: string): ExcalidrawElement[] =>
  els.filter((el) => asAny(el).customData?.coachId === coachId);

/* ------------------------------------------------------------------ */
/* applyCoachOps: main mode                                             */
/* ------------------------------------------------------------------ */

describe("applyCoachOps main mode", () => {
  it("dims existing elements, keeps them intact, adds rect + label sharing a group", () => {
    const oldEl = fakeEl({ id: "old-1", x: 10, y: 12, width: 80, height: 60, opacity: 100, strokeColor: "#2f9e44" });
    const existing = Object.freeze([Object.freeze(oldEl)]) as unknown as readonly ExcalidrawElement[];

    const turn = makeTurn([
      { type: "add_rect", id: "r1", x: 100, y: 120, w: 160, h: 80, text: "2", color: "#1971c2" },
    ]);
    const res = applyCoachOps(existing, turn, { mode: "main", step: 3 });

    expect(res.warnings).toEqual([]);
    expect(res.elements.length).toBe(3);

    // input untouched (also frozen, so any mutation would have thrown)
    expect(asAny(existing[0]).opacity).toBe(100);
    expect(existing.length).toBe(1);

    const [o, shape, label] = res.elements.map(asAny);
    expect(o).not.toBe(existing[0]);
    expect(o.id).toBe("old-1");
    expect(o.opacity).toBe(35);
    expect(o.x).toBe(10);
    expect(o.y).toBe(12);
    expect(o.strokeColor).toBe("#2f9e44");

    // rect
    expect(shape.id).toMatch(/^cs-/);
    expect(shape.id).not.toBe("r1");
    expect(shape.type).toBe("rectangle");
    expect(shape.x).toBe(100);
    expect(shape.y).toBe(120);
    expect(shape.width).toBe(160);
    expect(shape.height).toBe(80);
    expect(shape.angle).toBe(0);
    expect(shape.strokeColor).toBe("#1971c2");
    expect(shape.backgroundColor).not.toBe("transparent");
    expect(shape.backgroundColor).not.toBe("#1971c2");
    expect(shape.backgroundColor).toMatch(/^#[0-9a-f]{6}$/);
    expect(shape.fillStyle).toBe("solid");
    expect(shape.strokeStyle).toBe("solid");
    expect(shape.strokeWidth).toBe(2);
    expect(shape.roughness).toBe(1);
    expect(shape.roundness).toEqual({ type: 3 });
    expect(shape.opacity).toBe(100);
    expect(shape.locked).toBe(true);
    expect(shape.isDeleted).toBe(false);
    expect(shape.index).toBeNull();
    expect(shape.frameId).toBeNull();
    expect(shape.boundElements).toBeNull();
    expect(shape.link).toBeNull();
    expect(Number.isInteger(shape.seed)).toBe(true);
    expect(Number.isInteger(shape.versionNonce)).toBe(true);
    expect(shape.version).toBe(1);
    expect(shape.updated).toBeGreaterThan(0);
    expect(shape.groupIds).toHaveLength(1);
    expect(shape.groupIds[0]).toMatch(/^cs-g-/);
    expect(shape.customData).toEqual({
      source: "coach",
      coachId: "r1",
      part: "shape",
      step: 3,
      label: "2",
    });

    // label
    expect(label.id).toMatch(/^cs-/);
    expect(label.type).toBe("text");
    expect(label.text).toBe("2");
    expect(label.originalText).toBe("2");
    expect(label.fontSize).toBe(26);
    expect(label.fontFamily).toBe(1);
    expect(label.textAlign).toBe("center");
    expect(label.verticalAlign).toBe("top");
    expect(label.containerId).toBeNull();
    expect(label.autoResize).toBe(true);
    expect(label.lineHeight).toBe(1.25);
    expect(label.opacity).toBe(100);
    expect(label.locked).toBe(true);
    expect(label.backgroundColor).toBe("transparent");
    expect(label.groupIds).toEqual(shape.groupIds);
    expect(label.customData).toEqual({
      source: "coach",
      coachId: "r1",
      part: "label",
      step: 3,
      label: "2",
    });
    // centred inside the rect and not spilling out
    expect(label.x).toBeGreaterThanOrEqual(100);
    expect(label.y).toBeGreaterThanOrEqual(120);
    expect(label.x + label.width).toBeLessThanOrEqual(260);
    expect(label.y + label.height).toBeLessThanOrEqual(200);
    expect(Math.abs(label.x + label.width / 2 - 180)).toBeLessThanOrEqual(1);
    expect(Math.abs(label.y + label.height / 2 - 160)).toBeLessThanOrEqual(1);
  });

  it("respects dimExisting / dimOpacity", () => {
    const oldEl = fakeEl({ id: "old-1", opacity: 100 });
    const turn = makeTurn([{ type: "add_rect", id: "r1", x: 10, y: 10, w: 100, h: 60 }]);

    const keep = applyCoachOps([oldEl], turn, { mode: "main", dimExisting: false });
    expect(asAny(keep.elements[0]).opacity).toBe(100);

    const dim20 = applyCoachOps([oldEl], turn, { mode: "main", dimOpacity: 20 });
    expect(asAny(dim20.elements[0]).opacity).toBe(20);
    expect(asAny(dim20.elements[1]).opacity).toBe(100);

    const dimDefault = applyCoachOps([oldEl], turn, { mode: "main" });
    expect(asAny(dimDefault.elements[0]).opacity).toBe(35);
  });

  it("transparent ellipse background for red / qa, tinted otherwise", () => {
    const res = applyCoachOps(
      [],
      makeTurn([
        { type: "add_ellipse", id: "e-red", x: 100, y: 100, w: 120, h: 80, color: RED_PEN_COLOR },
        { type: "add_ellipse", id: "e-teal", x: 300, y: 100, w: 120, h: 80, color: "#0c8599" },
      ]),
      { mode: "main" },
    );
    expect(res.warnings).toEqual([]);
    const [redEllipse, tealEllipse] = res.elements.map(asAny);
    expect(redEllipse.backgroundColor).toBe("transparent");
    expect(redEllipse.roundness).toBeNull();
    expect(tealEllipse.backgroundColor).not.toBe("transparent");
    expect(tealEllipse.strokeColor).toBe("#0c8599");
  });

  it("erase cascades to arrows + labels, but never removes user red pen", () => {
    let els: ExcalidrawElement[] = [];
    els = applyCoachOps(
      els,
      makeTurn([
        { type: "add_rect", id: "p2", x: 64, y: 170, w: 98, h: 76, text: "2", color: "#1971c2" },
        { type: "add_rect", id: "p4", x: 226, y: 170, w: 98, h: 76, text: "4", color: "#1971c2" },
      ]),
      { mode: "main", step: 1, dimExisting: false },
    ).elements;
    els = applyCoachOps(
      els,
      makeTurn([{ type: "add_arrow", id: "a1", from: "p2", to: "p4", text: "2+4", color: "#e8590c" }]),
      { mode: "main", step: 2, dimExisting: false },
    ).elements;

    // p2 (shape+label), p4 (shape+label), arrow a1 (arrow+label)
    expect(els.length).toBe(6);
    expect(byCoachId(els, "p2").length).toBe(2);
    expect(byCoachId(els, "p4").length).toBe(2);
    expect(byCoachId(els, "a1").length).toBe(2);

    const arrow = asAny(byCoachId(els, "a1")[0]);
    expect(arrow.type).toBe("arrow");
    expect(arrow.x).toBe(168);
    expect(arrow.y).toBe(208);
    expect(arrow.width).toBe(52);
    expect(arrow.height).toBe(0);
    expect(arrow.points).toEqual([
      [0, 0],
      [52, 0],
    ]);
    expect(arrow.endArrowhead).toBe("triangle");
    expect(arrow.startArrowhead).toBeNull();
    expect(arrow.elbowed).toBe(false);
    expect(arrow.startBinding).toBeNull();
    expect(arrow.endBinding).toBeNull();
    expect(arrow.locked).toBe(true);
    expect(arrow.backgroundColor).toBe("transparent");
    expect(arrow.opacity).toBe(100);
    expect(arrow.customData).toMatchObject({
      source: "coach",
      coachId: "a1",
      part: "arrow",
      from: "p2",
      to: "p4",
      label: "2+4",
    });

    const arrowLabel = asAny(byCoachId(els, "a1")[1]);
    expect(arrowLabel.type).toBe("text");
    expect(arrowLabel.text).toBe("2+4");
    expect(arrowLabel.customData.part).toBe("label");
    expect(arrowLabel.groupIds).toEqual(arrow.groupIds);
    expect(arrowLabel.y + arrowLabel.height).toBeLessThanOrEqual(208); // sits above the line
    expect(Math.abs(arrowLabel.x + arrowLabel.width / 2 - 194)).toBeLessThanOrEqual(1);

    // erase p2 -> p2, its label, the arrow (from p2) and the arrow label all go
    const withRed = [...els, redStroke("red-1", 400, 300, [[0, 0], [30, 30]])];
    const afterErase = applyCoachOps(withRed, makeTurn([{ type: "erase", ids: ["p2"] }]), {
      mode: "main",
      step: 3,
      dimExisting: false,
    });
    expect(afterErase.warnings).toEqual([]);
    expect(byCoachId(afterErase.elements, "p2")).toHaveLength(0);
    expect(byCoachId(afterErase.elements, "a1")).toHaveLength(0);
    expect(byCoachId(afterErase.elements, "p4")).toHaveLength(2);
    expect(afterErase.elements.some((e) => asAny(e).id === "red-1")).toBe(true);
    expect(afterErase.elements.some((e) => asAny(e).customData?.coachId === "a1")).toBe(false);

    // erasing the arrow id directly only removes the arrow + label
    const afterArrowErase = applyCoachOps(els, makeTurn([{ type: "erase", ids: ["a1"] }]), {
      mode: "main",
      dimExisting: false,
    });
    expect(afterArrowErase.warnings).toEqual([]);
    expect(byCoachId(afterArrowErase.elements, "a1")).toHaveLength(0);
    expect(byCoachId(afterArrowErase.elements, "p2")).toHaveLength(2);
    expect(byCoachId(afterArrowErase.elements, "p4")).toHaveLength(2);

    // erasing a `to` target cascades too
    const afterToErase = applyCoachOps(els, makeTurn([{ type: "erase", ids: ["p4"] }]), {
      mode: "main",
      dimExisting: false,
    });
    expect(byCoachId(afterToErase.elements, "a1")).toHaveLength(0);
    expect(byCoachId(afterToErase.elements, "p2")).toHaveLength(2);
  });

  it("supports multi-line / long labels, shrinking and truncating inside small shapes", () => {
    const res = applyCoachOps(
      [],
      makeTurn([
        {
          type: "add_rect",
          id: "big",
          x: 40,
          y: 40,
          w: 320,
          h: 140,
          text: "先合 7+9=16\n再合 2+4=6\n总代价 16+6+22=44 > 41",
          color: "#e8590c",
        },
        { type: "add_rect", id: "tiny", x: 400, y: 40, w: 60, h: 40, text: "这段文字肯定放不进这么小的框里", color: "#0c8599" },
      ]),
      { mode: "main" },
    );
    expect(res.warnings).toEqual([]);
    const bigLabel = asAny(byCoachId(res.elements, "big")[1]);
    expect(bigLabel.text.split("\n").length).toBe(3);
    expect(bigLabel.x).toBeGreaterThanOrEqual(40);
    expect(bigLabel.x + bigLabel.width).toBeLessThanOrEqual(40 + 320);
    expect(bigLabel.y).toBeGreaterThanOrEqual(40);
    expect(bigLabel.y + bigLabel.height).toBeLessThanOrEqual(40 + 140);
    expect(bigLabel.fontSize).toBeGreaterThanOrEqual(14);
    expect(bigLabel.fontSize).toBeLessThanOrEqual(26);

    const tinyLabel = asAny(byCoachId(res.elements, "tiny")[1]);
    expect(tinyLabel.text).toContain("…");
    expect(tinyLabel.fontSize).toBe(14);
    expect(tinyLabel.x + tinyLabel.width).toBeLessThanOrEqual(400 + 60);
    expect(tinyLabel.y + tinyLabel.height).toBeLessThanOrEqual(40 + 40);
  });

  it("add_text wraps at 520px and clamps font size / position", () => {
    const longText =
      "合并果子每次选最小的两堆，用堆来维护这些果子的重量，取两次堆顶相加再放回堆里，直到只剩一堆为止。";
    const res = applyCoachOps(
      [],
      makeTurn([
        { type: "add_text", id: "t1", x: 900, y: 560, text: longText, fontSize: 24, color: "#1971c2" },
        { type: "add_text", id: "t2", x: 20, y: 20, text: "短句", fontSize: 999 },
      ]),
      { mode: "main" },
    );
    expect(res.warnings.some((w) => w.includes("移回画板内"))).toBe(true);
    const t1 = asAny(res.elements[0]);
    expect(t1.type).toBe("text");
    expect(t1.text.split("\n").length).toBeGreaterThan(1);
    expect(t1.originalText).toBe(t1.text);
    expect(t1.width).toBeLessThanOrEqual(524);
    expect(t1.x).toBeGreaterThanOrEqual(0);
    expect(t1.x + t1.width).toBeLessThanOrEqual(BOARD_WIDTH);
    expect(t1.y + t1.height).toBeLessThanOrEqual(BOARD_HEIGHT);
    expect(t1.textAlign).toBe("left");
    expect(t1.containerId).toBeNull();
    expect(t1.locked).toBe(true);
    expect(t1.customData).toMatchObject({ source: "coach", coachId: "t1", part: "shape" });
    expect(t1.customData.label).toBe(longText);

    const t2 = asAny(byCoachId(res.elements, "t2")[0]);
    expect(t2.fontSize).toBe(40);
  });

  it("text elements use autoResize + a conservative width margin so Excalifont is never clipped", () => {
    const res = applyCoachOps(
      [],
      makeTurn([
        { type: "add_text", id: "cost", x: 706, y: 150, text: "总代价\n6 + 13 + 22 = 41", fontSize: 26, color: "#1971c2" },
        { type: "add_rect", id: "card", x: 60, y: 380, w: 350, h: 132, text: "先合 7+9=16\n总代价 16+6+22=44 > 41", color: "#e8590c" },
      ]),
      { mode: "main" },
    );
    expect(res.warnings).toEqual([]);

    const cost = asAny(byCoachId(res.elements, "cost")[0]);
    expect(cost.type).toBe("text");
    // Manual line breaks preserved, never re-wrapped by Excalidraw
    expect(cost.text).toBe("总代价\n6 + 13 + 22 = 41");
    expect(cost.originalText).toBe(cost.text);
    expect(cost.autoResize).toBe(true);
    expect(cost.containerId).toBeNull();
    // 7 digits (.68) + 2 plus (.8) + 1 equals (.8) + 6 spaces (.32) = 9.08em → 236px raw,
    // our width adds the safety factor (×1.06) and 8px padding on top of that.
    const rawEm = 7 * 0.68 + 2 * 0.8 + 0.8 + 6 * 0.32;
    const naive = Math.ceil(rawEm * 26);
    expect(cost.width).toBeGreaterThanOrEqual(Math.ceil(naive * 1.05 + 8));
    expect(cost.width).toBeGreaterThanOrEqual(255);
    expect(cost.width).toBeLessThanOrEqual(280);
    expect(cost.height).toBe(Math.ceil(2 * 26 * 1.25 + 2));
    expect(cost.x + cost.width).toBeLessThanOrEqual(BOARD_WIDTH);

    // Shape label: generous width, still centred inside the card and never overflowing
    const label = asAny(byCoachId(res.elements, "card")[1]);
    expect(label.type).toBe("text");
    expect(label.autoResize).toBe(true);
    expect(label.textAlign).toBe("center");
    expect(label.fontSize).toBeGreaterThanOrEqual(18);
    expect(label.fontSize).toBeLessThanOrEqual(26);
    // The width covers the widest line with the same margin
    const line3 = "总代价 16+6+22=44 > 41";
    expect(label.width).toBeGreaterThan(Math.ceil(Array.from(line3).length * 0.55 * label.fontSize));
    expect(label.width).toBeLessThanOrEqual(350 - 20);
    expect(label.height).toBeLessThanOrEqual(132 - 12);
    expect(label.x).toBeGreaterThanOrEqual(60);
    expect(label.x + label.width).toBeLessThanOrEqual(60 + 350);
    expect(Math.abs(label.x + label.width / 2 - (60 + 175))).toBeLessThanOrEqual(1);

    // Same for an arrow label on a short connector
    const arrowRes = applyCoachOps(
      [
        fakeEl({ x: 64, y: 170, width: 98, height: 76, customData: { source: "coach", coachId: "n1", part: "shape" } }),
        fakeEl({ x: 226, y: 170, width: 98, height: 76, customData: { source: "coach", coachId: "n2", part: "shape" } }),
      ],
      makeTurn([{ type: "add_arrow", id: "arr", from: "n1", to: "n2", text: "2+4", color: "#e8590c" }]),
      { mode: "main", dimExisting: false },
    );
    expect(arrowRes.warnings).toEqual([]);
    const arrowLabel = asAny(byCoachId(arrowRes.elements, "arr")[1]);
    expect(arrowLabel.autoResize).toBe(true);
    expect(arrowLabel.width).toBeGreaterThanOrEqual(Math.ceil(17 * (3 * 0.68) * 1.05 + 8));
    expect(arrowLabel.width).toBeLessThanOrEqual(226 - 162); // fits in the gap between the boxes
    expect(arrowLabel.y + arrowLabel.height).toBeLessThanOrEqual(208);
  });

  it("defensively validates ops, clamps to the board and suffixes conflicting ids", () => {
    const existing = [
      fakeEl({ id: "x1", customData: { source: "coach", coachId: "dup", part: "shape", step: 1 } }),
      fakeEl({ id: "x2", customData: { source: "coach", coachId: "op-1", part: "shape", step: 1 } }),
    ];
    const ops: any[] = [
      { type: "add_rect", id: "dup", x: 10, y: 10, w: 50, h: 40 },
      { type: "add_rect", id: "dup", x: 60, y: 10, w: 50, h: 40 },
      { type: "add_rect", x: 120, y: 10, w: 50, h: 40 }, // no id, op-1 taken -> op-2
      { type: "add_rect", id: "nan", x: NaN, y: 0, w: 50, h: 40 },
      { type: "add_rect", id: "neg", x: 0, y: 0, w: -5, h: 40 },
      { type: "add_rect", id: "edge", x: 950, y: 580, w: 200, h: 100 },
      { type: "add_text", id: "t1", x: 10, y: 10, text: "你好", fontSize: 999 },
      { type: "add_text", id: "t2", x: 10, y: 10, text: "hi", fontSize: 2 },
      { type: "add_text", id: "t3", x: 10, y: 10, text: "   " },
      { type: "add_ellipse", id: "inf", x: Infinity, y: 0, w: 40, h: 40 },
      { type: "add_arrow", id: "arr", from: "nope", to: "dup", color: "#123456" },
      { type: "add_text", id: "t4", x: 10, y: 10, text: "调色板外", color: "#ff00ff" },
      { type: "add_text", id: "t5", x: 10, y: 10, text: "大小写", color: "#1971C2" },
      { type: "whatever", id: "u1" },
      null,
    ];
    const res = applyCoachOps(existing, { say: "x", ops } as unknown as CoachTurn, { mode: "main" });

    const ids = res.elements.map((el) => asAny(el).customData?.coachId).filter(Boolean);
    expect(ids).toContain("dup-2");
    expect(ids).toContain("dup-3");
    expect(ids).toContain("op-2");
    expect(ids).toContain("edge");
    expect(ids).toContain("t1");
    expect(ids).toContain("t2");
    expect(ids).toContain("t4");
    expect(ids).toContain("t5");
    expect(ids).not.toContain("nan");
    expect(ids).not.toContain("neg");
    expect(ids).not.toContain("inf");
    expect(ids).not.toContain("arr");
    expect(ids).not.toContain("t3");
    expect(ids).not.toContain("whatever");

    // unknown id in "dup" got suffixed twice, with warnings
    expect(res.warnings.filter((w) => w.includes('"dup"'))).toHaveLength(2);

    // clamped edge rect lives inside the board
    const edge = asAny(byCoachId(res.elements, "edge")[0]);
    expect(edge.x).toBe(800);
    expect(edge.y).toBe(500);
    expect(edge.x + edge.width).toBeLessThanOrEqual(BOARD_WIDTH);
    expect(edge.y + edge.height).toBeLessThanOrEqual(BOARD_HEIGHT);
    expect(res.warnings.some((w) => w.includes("edge"))).toBe(true);

    // font sizes clamped
    expect(asAny(byCoachId(res.elements, "t1")[0]).fontSize).toBe(40);
    expect(asAny(byCoachId(res.elements, "t2")[0]).fontSize).toBe(12);

    // colours: invalid falls back to a palette colour, uppercase palette accepted
    const t4 = asAny(byCoachId(res.elements, "t4")[0]);
    expect(t4.strokeColor).toBe("#1e1e1e");
    const t5 = asAny(byCoachId(res.elements, "t5")[0]);
    expect(t5.strokeColor).toBe("#1971c2");

    // warnings mention every dropped op
    expect(res.warnings.length).toBeGreaterThanOrEqual(8);

    // never throws on garbage input
    expect(() => applyCoachOps(null as any, null as any, null as any)).not.toThrow();
    const garbage = applyCoachOps(null as any, { say: "", ops: "nope" } as any, { mode: "main" });
    expect(garbage.elements).toEqual([]);
    expect(garbage.warnings.length).toBeGreaterThan(0);
  });

  it("drops arrows that are too short or reference unknown ids", () => {
    const res = applyCoachOps(
      [],
      makeTurn([
        { type: "add_rect", id: "a", x: 100, y: 100, w: 100, h: 60 },
        // same-turn arrow referencing a rect defined earlier in the same turn is fine
        { type: "add_arrow", id: "ok", from: "a", to: "a" },
      ]),
      { mode: "main" },
    );
    // from === to is rejected
    expect(byCoachId(res.elements, "ok")).toHaveLength(0);
    expect(res.warnings.length).toBeGreaterThan(0);

    // two close boxes -> gap after 6px padding leaves < 12px
    const close = applyCoachOps(
      [
        fakeEl({ x: 100, y: 100, width: 100, height: 60, customData: { source: "coach", coachId: "n1", part: "shape" } }),
        fakeEl({ x: 218, y: 100, width: 100, height: 60, customData: { source: "coach", coachId: "n2", part: "shape" } }),
      ],
      makeTurn([{ type: "add_arrow", id: "shorty", from: "n1", to: "n2" }]),
      { mode: "main", dimExisting: false },
    );
    expect(byCoachId(close.elements, "shorty")).toHaveLength(0);
    expect(close.warnings.some((w) => w.includes("过近"))).toBe(true);
  });
});

/* ------------------------------------------------------------------ */
/* applyCoachOps: qa mode                                               */
/* ------------------------------------------------------------------ */

describe("applyCoachOps qa mode", () => {
  function mainBoard(): ExcalidrawElement[] {
    let els = applyCoachOps(
      [],
      makeTurn([
        { type: "add_rect", id: "p2", x: 64, y: 170, w: 98, h: 76, text: "2", color: "#1971c2" },
        { type: "add_rect", id: "p4", x: 226, y: 170, w: 98, h: 76, text: "4", color: "#1971c2" },
      ]),
      { mode: "main", step: 2, dimExisting: false },
    ).elements;
    els = applyCoachOps(
      els,
      makeTurn([
        { type: "add_arrow", id: "a1", from: "p2", to: "p4", text: "2+4", color: "#e8590c" },
        { type: "add_text", id: "note", x: 700, y: 150, text: "原注释", fontSize: 24, color: "#2f9e44" },
      ]),
      { mode: "main", step: 3, dimExisting: false },
    ).elements;
    return els;
  }

  it("forces red, tags qa source/round, keeps main elements and strips old qa first", () => {
    const board = mainBoard();
    const qaTurn = makeTurn([
      { type: "add_ellipse", id: "q_c", x: 50, y: 150, w: 120, h: 110, color: "#1971c2", text: "?" },
      { type: "add_text", id: "q_t", x: 300, y: 320, text: "看这里\n两堆先合", fontSize: 20, color: "#2f9e44" },
    ]);
    const q1 = applyCoachOps(board, qaTurn, { mode: "qa", qaRound: 1, step: 4, dimExisting: false });
    expect(q1.warnings).toEqual([]);

    // main elements kept at original opacity (dimExisting false) and still coach-tagged
    for (const el of board) {
      const found = q1.elements.find((e) => asAny(e).id === asAny(el).id);
      expect(found).toBeTruthy();
      expect(asAny(found as ExcalidrawElement).opacity).toBe(100);
      expect(asAny(found as ExcalidrawElement).customData.source).toBe("coach");
    }

    const ellipse = asAny(byCoachId(q1.elements, "q_c")[0]);
    expect(ellipse.type).toBe("ellipse");
    expect(ellipse.strokeColor).toBe(RED_PEN_COLOR);
    expect(ellipse.backgroundColor).toBe("transparent");
    expect(ellipse.opacity).toBe(100);
    expect(ellipse.locked).toBe(true);
    expect(ellipse.customData).toMatchObject({
      source: "qa",
      coachId: "q_c",
      part: "shape",
      qaRound: 1,
      step: 4,
    });
    // label of the QA ellipse is forced red too (no tint / no darkening)
    const ellipseLabel = asAny(byCoachId(q1.elements, "q_c")[1]);
    expect(ellipseLabel.type).toBe("text");
    expect(ellipseLabel.strokeColor).toBe(RED_PEN_COLOR);
    expect(ellipseLabel.customData.part).toBe("label");
    expect(ellipseLabel.customData.source).toBe("qa");
    expect(ellipseLabel.groupIds).toEqual(ellipse.groupIds);

    const text = asAny(byCoachId(q1.elements, "q_t")[0]);
    expect(text.type).toBe("text");
    expect(text.strokeColor).toBe(RED_PEN_COLOR);
    expect(text.backgroundColor).toBe("transparent");
    expect(text.text).toBe("看这里\n两堆先合");
    expect(text.customData).toMatchObject({ source: "qa", coachId: "q_t", part: "shape", qaRound: 1 });

    // default dim applies in QA mode as well
    const qDim = applyCoachOps(board, qaTurn, { mode: "qa", qaRound: 1 });
    for (const el of board) {
      const found = qDim.elements.find((e) => asAny(e).id === asAny(el).id);
      expect(asAny(found as ExcalidrawElement).opacity).toBe(35);
    }

    // second QA round: old qa annotations are stripped, new ones added
    const q2 = applyCoachOps(
      q1.elements,
      makeTurn([{ type: "add_text", id: "q_note2", x: 320, y: 360, text: "第二轮", fontSize: 20, color: RED_PEN_COLOR }]),
      { mode: "qa", qaRound: 2 },
    );
    expect(q2.warnings).toEqual([]);
    expect(byCoachId(q2.elements, "q_c")).toHaveLength(0);
    expect(byCoachId(q2.elements, "q_t")).toHaveLength(0);
    const note2 = asAny(byCoachId(q2.elements, "q_note2")[0]);
    expect(note2.customData).toMatchObject({ source: "qa", qaRound: 2 });
    expect(note2.strokeColor).toBe(RED_PEN_COLOR);
    // main elements are all still there
    for (const el of board) {
      expect(q2.elements.some((e) => asAny(e).id === asAny(el).id)).toBe(true);
    }
    expect(q2.elements.some((e) => asAny(e).customData?.source === "qa" && asAny(e).customData?.coachId === "q_c")).toBe(false);

    // switching back to main also strips qa leftovers
    const backToMain = applyCoachOps(
      q1.elements,
      makeTurn([{ type: "add_text", id: "m_next", x: 64, y: 400, text: "继续", fontSize: 22, color: "#1e1e1e" }]),
      { mode: "main", step: 5, dimExisting: false },
    );
    expect(backToMain.elements.some((e) => asAny(e).customData?.source === "qa")).toBe(false);
    expect(byCoachId(backToMain.elements, "m_next")).toHaveLength(1);
  });

  it("qa mode can erase main-line elements inside the branch view and its own qa ops, but never user red pen", () => {
    const red = redStroke("red-x", 500, 400, [[0, 0], [20, 20]]);
    const board = [...mainBoard(), red];
    const res = applyCoachOps(board, makeTurn([{ type: "erase", ids: ["p2", "a1", "note", "red-x"] }]), {
      mode: "qa",
      qaRound: 1,
      dimExisting: false,
    });
    // p2 (+ label), its arrow a1 (+ label) and note are gone from the QA view.
    expect(byCoachId(res.elements, "p2")).toHaveLength(0);
    expect(byCoachId(res.elements, "a1")).toHaveLength(0);
    expect(byCoachId(res.elements, "note")).toHaveLength(0);
    // untouched main element and the user's red pen survive.
    expect(byCoachId(res.elements, "p4")).toHaveLength(2);
    expect(res.elements.some((e) => asAny(e).id === "red-x")).toBe(true);
    expect(res.warnings).toHaveLength(1);
    expect(res.warnings[0]).toContain("red-x");

    // the saved main board is never mutated by a QA erase.
    expect(byCoachId(board, "p2")).toHaveLength(2);

    const base = mainBoard();
    const selfErase = applyCoachOps(
      base,
      makeTurn([
        { type: "add_text", id: "q_tmp", x: 400, y: 300, text: "临时", fontSize: 20, color: RED_PEN_COLOR },
        { type: "erase", ids: ["q_tmp"] },
      ]),
      { mode: "qa", qaRound: 1, dimExisting: false },
    );
    expect(selfErase.warnings).toEqual([]);
    expect(byCoachId(selfErase.elements, "q_tmp")).toHaveLength(0);
    expect(selfErase.elements.length).toBe(base.length);
  });

  it("never erases user red pen in main mode", () => {
    const red = redStroke("red-x", 500, 400, [[0, 0], [20, 20]]);
    const res = applyCoachOps([red], makeTurn([{ type: "erase", ids: ["red-x", "user-red"] }]), {
      mode: "main",
      dimExisting: false,
    });
    expect(res.elements.some((e) => asAny(e).id === "red-x")).toBe(true);
    expect(res.elements.length).toBe(1);
    expect(res.warnings.length).toBe(2);
  });
});

/* ------------------------------------------------------------------ */
/* summarizeBoard                                                       */
/* ------------------------------------------------------------------ */

describe("summarizeBoard", () => {
  it("lists logical main elements only, truncates text and merges red pen last", () => {
    let els: ExcalidrawElement[] = [];
    els = applyCoachOps(
      els,
      makeTurn([
        { type: "add_rect", id: "p2", x: 64, y: 170, w: 98, h: 76, text: "2", color: "#1971c2" },
        { type: "add_rect", id: "p4", x: 226, y: 170, w: 98, h: 76, text: "4", color: "#1971c2" },
      ]),
      { mode: "main", step: 1, dimExisting: false },
    ).elements;
    const longLabel = "一二三四五六七八九十".repeat(4); // 40 chars
    els = applyCoachOps(
      els,
      makeTurn([
        { type: "add_arrow", id: "a1", from: "p2", to: "p4", text: "2+4", color: "#e8590c" },
        { type: "add_text", id: "long", x: 700, y: 100, text: longLabel, fontSize: 22, color: "#1e1e1e" },
      ]),
      { mode: "main", step: 2, dimExisting: false },
    ).elements;

    // before red pen: 4 logical items, no label duplicates
    const before = summarizeBoard(els);
    expect(before.map((i) => i.id)).toEqual(["p2", "p4", "a1", "long"]);
    expect(before[0]).toEqual({ id: "p2", type: "rect", x: 64, y: 170, w: 98, h: 76, text: "2", color: "#1971c2" });
    expect(before[2]).toMatchObject({ id: "a1", type: "arrow", x: 168, y: 208, w: 52, h: 0, text: "2+4", color: "#e8590c" });
    expect(before[3].type).toBe("text");
    expect(before[3].text).toBe("一二三四五六七八九十".repeat(3));
    expect(Array.from(before[3].text as string).length).toBe(30);
    expect(before[3].color).toBe("#1e1e1e");

    // add red pen strokes + a deleted element + a qa element
    const withRed: ExcalidrawElement[] = [
      ...els,
      redStroke("r1", 500, 300, [[0, 0], [30, 20], [10, 50]]),
      redStroke("r2", 20, 20, [[0, 0], [10, 60]]),
      fakeEl({ id: "deleted-1", isDeleted: true, customData: { source: "coach", coachId: "gone", part: "shape" } }),
      fakeEl({ id: "unrelated", x: 1, y: 1, width: 5, height: 5 }),
    ];
    const after = summarizeBoard(withRed);
    expect(after.map((i) => i.id)).toEqual(["p2", "p4", "a1", "long", "red-pen"]);
    const redItem = after[after.length - 1];
    expect(redItem).toEqual({ id: "red-pen", type: "draw", x: 20, y: 20, w: 510, h: 330 });

    // qa annotations show up as logical items but not their labels
    const qa = applyCoachOps(
      els,
      makeTurn([
        { type: "add_ellipse", id: "q_c", x: 50, y: 150, w: 130, h: 120 },
        { type: "add_text", id: "q_n", x: 60, y: 300, text: "答疑批注", fontSize: 20 },
      ]),
      { mode: "qa", qaRound: 1, dimExisting: false },
    );
    const sum = summarizeBoard(qa.elements);
    expect(sum.map((i) => i.id)).toEqual(["p2", "p4", "a1", "long", "q_c", "q_n"]);
    expect(sum[4]).toMatchObject({ id: "q_c", type: "ellipse", color: RED_PEN_COLOR });
    expect(sum[5]).toMatchObject({ id: "q_n", type: "text", text: "答疑批注", color: RED_PEN_COLOR });

    expect(summarizeBoard([])).toEqual([]);
  });
});

/* ------------------------------------------------------------------ */
/* Red marks                                                            */
/* ------------------------------------------------------------------ */

describe("getRedMarkContext", () => {
  it("returns null without non-deleted user-red elements (coach/qa are ignored)", () => {
    const coachOnly = applyCoachOps(
      [],
      makeTurn([{ type: "add_ellipse", id: "q_c", x: 0, y: 0, w: 100, h: 100 }]),
      { mode: "qa", qaRound: 1 },
    ).elements;
    expect(getRedMarkContext(coachOnly)).toBeNull();
    expect(getRedMarkContext([])).toBeNull();
    expect(getRedMarkContext([fakeEl({ id: "plain" })])).toBeNull();
    expect(getRedMarkContext([fakeEl({ id: "d", customData: { source: "user-red" }, isDeleted: true })])).toBeNull();
  });

  it("covers all strokes, expands by 8px and reports ids/strokes", () => {
    const els: ExcalidrawElement[] = [
      redStroke("r1", 100, 100, [[0, 0], [30, 40]]),
      redStroke("r2", 20, 20, [[0, 0], [10, 60]]),
      // decoys that must not influence the box
      fakeEl({ id: "c1", x: 0, y: 0, width: 500, height: 500, customData: { source: "coach", coachId: "p1", part: "shape" } }),
      fakeEl({ id: "q1", x: 0, y: 0, width: 500, height: 500, customData: { source: "qa", coachId: "qc", part: "shape" } }),
      fakeEl({ id: "r-del", x: 900, y: 500, width: 90, height: 90, isDeleted: true, customData: { source: "user-red" } }),
    ];
    const ctx = getRedMarkContext(els) as RedMarkContext;
    expect(ctx).toEqual({ x: 12, y: 12, w: 126, h: 136, ids: ["r1", "r2"], strokes: 2 });
  });

  it("uses freedraw points for the bbox and clamps to the board", () => {
    // points extend left/up of element x,y
    const ctx1 = getRedMarkContext([redStroke("r1", 100, 100, [[-10, -5], [30, 50]])]);
    // bbox x: 90..130, y: 95..150 → pad 8 → 82..138, 87..158
    expect(ctx1).toEqual({ x: 82, y: 87, w: 56, h: 71, ids: ["r1"], strokes: 1 });

    // overflowing the bottom-right corner gets clamped to 1000 × 600
    const ctx2 = getRedMarkContext([redStroke("r2", 980, 570, [[0, 0], [60, 60]])]);
    expect(ctx2).toEqual({ x: 972, y: 562, w: 28, h: 38, ids: ["r2"], strokes: 1 });

    // overflowing the top-left corner
    const ctx3 = getRedMarkContext([redStroke("r3", 2, 3, [[0, 0], [10, 10]])]);
    expect(ctx3).toEqual({ x: 0, y: 0, w: 20, h: 21, ids: ["r3"], strokes: 1 });
  });
});

/* ------------------------------------------------------------------ */
/* Cleanup / clone helpers                                              */
/* ------------------------------------------------------------------ */

describe("cleanup helpers", () => {
  const coach = fakeEl({ id: "c", opacity: 80, customData: { source: "coach", coachId: "c", part: "shape" } });
  const qa = fakeEl({ id: "q", opacity: 100, customData: { source: "qa", coachId: "q", part: "shape" } });
  const red = fakeEl({ id: "r", opacity: 100, customData: { source: "user-red" } });
  const deleted = fakeEl({ id: "d", opacity: 65, isDeleted: true, customData: { source: "coach", coachId: "d", part: "shape" } });
  const plain = fakeEl({ id: "p", opacity: 100 });
  const all = [coach, qa, red, deleted, plain];

  it("removeQaElements filters qa only and never mutates the input", () => {
    const out = removeQaElements(all);
    expect(out.map((e) => asAny(e).id)).toEqual(["c", "r", "d", "p"]);
    expect(out[0]).not.toBe(coach);
    expect(asAny(out[0]).customData).not.toBe(asAny(coach).customData);
    expect(all.map((e) => asAny(e).id)).toEqual(["c", "q", "r", "d", "p"]);
    expect(out).not.toBe(all);
  });

  it("clearUserRedMarks filters user-red only", () => {
    const out = clearUserRedMarks(all);
    expect(out.map((e) => asAny(e).id)).toEqual(["c", "q", "d", "p"]);
    expect(all).toHaveLength(5);
  });

  it("dimElements clones and sets opacity on non-deleted elements", () => {
    const out = dimElements(all);
    expect(out.map((e) => asAny(e).opacity)).toEqual([35, 35, 35, 65, 35]);
    expect(asAny(coach).opacity).toBe(80);
    expect(out[0]).not.toBe(coach);
    expect(out[0]).not.toBe(coach);

    const out50 = dimElements(all, 50);
    expect(out50.map((e) => asAny(e).opacity)).toEqual([50, 50, 50, 65, 50]);

    const outClamped = dimElements(all, 250);
    expect(outClamped.map((e) => asAny(e).opacity)).toEqual([100, 100, 100, 65, 100]);
  });

  it("cloneElements returns a deep, independent copy", () => {
    const copy = cloneElements(all);
    expect(copy).not.toBe(all);
    expect(copy).toEqual(all);
    expect(copy[0]).not.toBe(coach);
    expect(asAny(copy[0]).customData).not.toBe(asAny(coach).customData);
    asAny(copy[0]).opacity = 1;
    asAny(copy[0]).customData.coachId = "mutated";
    expect(asAny(coach).opacity).toBe(80);
    expect(asAny(coach).customData.coachId).toBe("c");
  });
});

/* ------------------------------------------------------------------ */
/* applyCoachOps: overlap avoidance                                     */
/* ------------------------------------------------------------------ */

describe("applyCoachOps overlap avoidance", () => {
  type B = { x: number; y: number; w: number; h: number };

  const boxesOf = (els: readonly ExcalidrawElement[]): Record<string, B> => {
    const map: Record<string, B> = {};
    for (const item of summarizeBoard(els)) {
      if (item.id === "red-pen") continue;
      map[item.id] = { x: item.x, y: item.y, w: item.w, h: item.h };
    }
    return map;
  };

  const overlapRatio = (a: B, b: B): number => {
    const ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
    const oy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
    if (ox <= 0 || oy <= 0) return 0;
    return (ox * oy) / Math.min(a.w * a.h, b.w * b.h);
  };

  it("nudges a new text box away from a shape it would cover", () => {
    const first = applyCoachOps([], makeTurn([{ type: "add_rect", id: "r1", x: 100, y: 100, w: 180, h: 80, text: "占位" }]), {
      mode: "main",
      step: 1,
    });
    const second = applyCoachOps(
      first.elements,
      makeTurn([{ type: "add_text", id: "t1", x: 120, y: 115, text: "这条批注压住了图形", fontSize: 24 }]),
      { mode: "main", step: 2 },
    );
    const boxes = boxesOf(second.elements);
    const r1 = boxes.r1 as B;
    const t1 = boxes.t1 as B;
    expect(overlapRatio(t1, r1)).toBeLessThanOrEqual(0.3);
    expect(t1.x !== 120 || t1.y !== 115).toBe(true);
  });

  it("leaves text written inside a frame exactly where it was put", () => {
    const first = applyCoachOps([], makeTurn([{ type: "add_rect", id: "frame", x: 80, y: 80, w: 400, h: 220 }]), {
      mode: "main",
      step: 1,
    });
    const second = applyCoachOps(
      first.elements,
      makeTurn([{ type: "add_text", id: "t1", x: 140, y: 150, text: "框里的批注", fontSize: 26 }]),
      { mode: "main", step: 2 },
    );
    const t1 = boxesOf(second.elements).t1 as B;
    expect(t1.x).toBe(140);
    expect(t1.y).toBe(150);
  });

  it("keeps an ellipse that circles existing shapes in place", () => {
    const first = applyCoachOps(
      [],
      makeTurn([
        { type: "add_rect", id: "b1", x: 80, y: 150, w: 84, h: 72, text: "3" },
        { type: "add_rect", id: "b2", x: 184, y: 150, w: 84, h: 72, text: "2" },
      ]),
      { mode: "main", step: 1 },
    );
    const second = applyCoachOps(
      first.elements,
      makeTurn([{ type: "add_ellipse", id: "g1", x: 70, y: 136, w: 204, h: 100 }]),
      { mode: "main", step: 2 },
    );
    const g1 = boxesOf(second.elements).g1 as B;
    expect(g1).toEqual({ x: 70, y: 136, w: 204, h: 100 });
  });

  it("moves a new shape that would partially cover an old one", () => {
    const first = applyCoachOps([], makeTurn([{ type: "add_rect", id: "r1", x: 100, y: 100, w: 160, h: 80, text: "旧" }]), {
      mode: "main",
      step: 1,
    });
    const second = applyCoachOps(
      first.elements,
      makeTurn([{ type: "add_rect", id: "r2", x: 160, y: 120, w: 150, h: 80, text: "新" }]),
      { mode: "main", step: 2 },
    );
    const boxes = boxesOf(second.elements);
    const r1 = boxes.r1 as B;
    const r2 = boxes.r2 as B;
    expect(overlapRatio(r2, r1)).toBeLessThanOrEqual(0.3);
    expect(r2.x !== 160 || r2.y !== 120).toBe(true);
  });

  it("keeps two new shapes added in the same step from overlapping each other", () => {
    const res = applyCoachOps(
      [],
      makeTurn([
        { type: "add_rect", id: "a", x: 100, y: 100, w: 140, h: 70, text: "甲" },
        { type: "add_rect", id: "b", x: 140, y: 120, w: 140, h: 70, text: "乙" },
      ]),
      { mode: "main", step: 1 },
    );
    const boxes = boxesOf(res.elements);
    expect(overlapRatio(boxes.a as B, boxes.b as B)).toBeLessThanOrEqual(0.3);
  });

  it("does not move QA annotations (the model points at exact spots)", () => {
    const base = applyCoachOps([], makeTurn([{ type: "add_rect", id: "r1", x: 100, y: 100, w: 180, h: 80, text: "占位" }]), {
      mode: "main",
      step: 1,
    });
    const qa = applyCoachOps(
      base.elements,
      makeTurn([{ type: "add_text", id: "q1", x: 120, y: 115, text: "这里", fontSize: 22 }]),
      { mode: "qa", qaRound: 1 },
    );
    const q1 = boxesOf(qa.elements).q1 as B;
    expect(q1.x).toBe(120);
    expect(q1.y).toBe(115);
  });

  it("labels a too-thin shape from the outside instead of dropping its text", () => {
    const res = applyCoachOps(
      [],
      makeTurn([{ type: "add_rect", id: "seg", x: 80, y: 80, w: 220, h: 24, text: "条1", color: "#2f9e44" }]),
      { mode: "main", step: 1 },
    );
    const parts = byCoachId(res.elements, "seg");
    expect(parts).toHaveLength(2); // bar + label
    const labelEl = parts.find((el) => asAny(el).customData?.part === "label");
    expect(labelEl).toBeTruthy();
    const label = asAny(labelEl as ExcalidrawElement);
    expect(label.text).toBe("条1");
    expect(label.x).toBeGreaterThanOrEqual(80 + 220); // sits to the right of the strip
    expect(res.warnings.join()).toContain("标在图形外侧");
  });

  it("can be switched off with avoidOverlap: false", () => {
    const first = applyCoachOps([], makeTurn([{ type: "add_rect", id: "r1", x: 100, y: 100, w: 180, h: 80 }]), {
      mode: "main",
      step: 1,
    });
    const second = applyCoachOps(
      first.elements,
      makeTurn([{ type: "add_text", id: "t1", x: 120, y: 115, text: "故意叠上去", fontSize: 24 }]),
      { mode: "main", step: 2, avoidOverlap: false },
    );
    const t1 = boxesOf(second.elements).t1 as B;
    expect(t1.x).toBe(120);
    expect(t1.y).toBe(115);
  });
});
