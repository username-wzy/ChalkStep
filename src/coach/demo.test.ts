import { describe, expect, it } from "vitest";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { buildDemoAnswer, DEMO_LESSON, DEMO_PROBLEM_TEXT } from "./demo";
import { applyCoachOps, getRedMarkContext } from "./adapter";
import { BOARD_HEIGHT, BOARD_WIDTH, RED_PEN_COLOR } from "./types";
import type { CoachOp, CoachTurn, RedMarkContext } from "./types";

const cpLen = (s: string): number => Array.from(s).length;
const asAny = (el: ExcalidrawElement): Record<string, any> => el as unknown as Record<string, any>;

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

function overlapArea(a: Box, b: Box): number {
  const x1 = Math.max(a.x, b.x);
  const y1 = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.w, b.x + b.w);
  const y2 = Math.min(a.y + a.h, b.y + b.h);
  return Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
}

function elBox(el: ExcalidrawElement): Box {
  return { x: el.x, y: el.y, w: el.width, h: el.height };
}

const FORBIDDEN = ["显然", "不难发现", "我们可以注意到", "首先", "其次", "最后", "综上"];

function expectWithinBoard(box: Box, label: string): void {
  const eps = 0.51;
  expect(box.x, `${label}.x`).toBeGreaterThanOrEqual(-eps);
  expect(box.y, `${label}.y`).toBeGreaterThanOrEqual(-eps);
  expect(box.x + box.w, `${label} right`).toBeLessThanOrEqual(BOARD_WIDTH + eps);
  expect(box.y + box.h, `${label} bottom`).toBeLessThanOrEqual(BOARD_HEIGHT + eps);
}

function opText(turn: CoachTurn): string {
  return turn.ops
    .filter((op): op is Extract<CoachOp, { type: "add_text" }> => op.type === "add_text")
    .map((op) => op.text)
    .join("\n");
}

/* ------------------------------------------------------------------ */
/* Demo lesson script                                                   */
/* ------------------------------------------------------------------ */

describe("DEMO_LESSON structure", () => {
  it("is the 合并果子 lesson with a complete problem statement", () => {
    expect(DEMO_LESSON.title).toBe("合并果子 · 贪心与最小堆");
    expect(DEMO_LESSON.problem).toBe(DEMO_PROBLEM_TEXT);
    expect(DEMO_PROBLEM_TEXT.length).toBeGreaterThan(120);
    expect(DEMO_PROBLEM_TEXT).toContain("合并果子");
    expect(DEMO_PROBLEM_TEXT).toContain("n");
    expect(DEMO_PROBLEM_TEXT).toContain("1 ≤ n ≤ 10000");
    expect(DEMO_PROBLEM_TEXT).toContain("1 ≤ ai ≤ 20000");
    expect(DEMO_PROBLEM_TEXT.split("\n").length).toBeGreaterThanOrEqual(5);
    expect(DEMO_LESSON.turns.length).toBeGreaterThanOrEqual(8);
    expect(DEMO_LESSON.turns.length).toBeLessThanOrEqual(12);
  });

  it("every turn obeys the protocol limits", () => {
    const turns = DEMO_LESSON.turns;
    const seenIds = new Set<string>();
    const seenNodes = new Set<string>();
    let doneCount = 0;

    turns.forEach((turn, idx) => {
      const where = `turn ${idx}`;
      // say: non-empty, <= 40 code points, no banned textbook words
      expect(typeof turn.say, where).toBe("string");
      expect(cpLen(turn.say), `${where} say`).toBeGreaterThan(0);
      expect(cpLen(turn.say), `${where} say="${turn.say}"`).toBeLessThanOrEqual(40);
      for (const word of FORBIDDEN) {
        expect(turn.say.includes(word), `${where} say contains "${word}"`).toBe(false);
      }
      // ops: 1..2
      expect(Array.isArray(turn.ops)).toBe(true);
      expect(turn.ops.length, where).toBeGreaterThanOrEqual(1);
      expect(turn.ops.length, where).toBeLessThanOrEqual(2);
      // stage
      expect(typeof turn.stage).toBe("string");
      expect(cpLen(turn.stage as string), `${where} stage`).toBeLessThanOrEqual(8);
      // done flags
      if (turn.done) doneCount += 1;

      for (const op of turn.ops) {
        switch (op.type) {
          case "add_rect":
          case "add_ellipse": {
            expect(op.id, where).toBeTruthy();
            const id = op.id as string;
            expect(seenIds.has(id), `${where} duplicate id ${id}`).toBe(false);
            seenIds.add(id);
            seenNodes.add(id);
            expect(Number.isFinite(op.x) && Number.isFinite(op.y)).toBe(true);
            expect(Number.isFinite(op.w) && Number.isFinite(op.h)).toBe(true);
            expect(op.w).toBeGreaterThan(0);
            expect(op.h).toBeGreaterThan(0);
            expect(op.x).toBeGreaterThanOrEqual(0);
            expect(op.y).toBeGreaterThanOrEqual(0);
            expect(op.x + op.w).toBeLessThanOrEqual(BOARD_WIDTH);
            expect(op.y + op.h).toBeLessThanOrEqual(BOARD_HEIGHT);
            break;
          }
          case "add_text": {
            expect(op.id, where).toBeTruthy();
            const id = op.id as string;
            expect(seenIds.has(id), `${where} duplicate id ${id}`).toBe(false);
            seenIds.add(id);
            seenNodes.add(id);
            expect(op.x).toBeGreaterThanOrEqual(0);
            expect(op.y).toBeGreaterThanOrEqual(0);
            expect(op.x).toBeLessThan(BOARD_WIDTH);
            expect(op.y).toBeLessThan(BOARD_HEIGHT);
            expect(op.text.trim().length).toBeGreaterThan(0);
            break;
          }
          case "add_arrow": {
            expect(op.id, where).toBeTruthy();
            const id = op.id as string;
            expect(seenIds.has(id), `${where} duplicate id ${id}`).toBe(false);
            seenIds.add(id);
            // arrow endpoints must already exist (earlier turn or earlier in this turn)
            expect(seenNodes.has(op.from), `${where} from ${op.from}`).toBe(true);
            expect(seenNodes.has(op.to), `${where} to ${op.to}`).toBe(true);
            seenNodes.add(id);
            break;
          }
          case "erase": {
            expect(Array.isArray(op.ids)).toBe(true);
            for (const id of op.ids) {
              expect(seenNodes.has(id), `${where} erase unknown ${id}`).toBe(true);
            }
            break;
          }
          default:
            throw new Error(`${where} unknown op ${(op as any).type}`);
        }
      }
    });

    // only the final turn is marked done
    expect(doneCount).toBe(1);
    expect(turns[turns.length - 1].done).toBe(true);
    turns.slice(0, -1).forEach((t) => expect(t.done).toBeFalsy());
    expect(turns[0].title).toBe("合并果子");
  });
});

describe("DEMO_LESSON rendered through applyCoachOps", () => {
  it("plays back with no warnings, stays on the board, and lays out cleanly", () => {
    let board: ExcalidrawElement[] = [];
    const warnings: string[] = [];
    const finalBoard: ExcalidrawElement[][] = [];

    DEMO_LESSON.turns.forEach((turn, idx) => {
      const res = applyCoachOps(board, turn, {
        mode: "main",
        step: idx + 1,
        dimExisting: false,
      });
      warnings.push(...res.warnings.map((w) => `turn ${idx}: ${w}`));
      board = res.elements;
      finalBoard.push(board);

      // everything stays inside 1000 × 600
      for (const el of board) {
        if (asAny(el).isDeleted) continue;
        expectWithinBoard(elBox(el), `turn ${idx} element ${asAny(el).id}`);
      }

      // main elements never overlap each other with positive area
      const mains = board.filter((el) => {
        const part = asAny(el).customData?.part;
        return part === "shape" || part === "arrow";
      });
      for (let i = 0; i < mains.length; i++) {
        for (let j = i + 1; j < mains.length; j++) {
          const a = elBox(mains[i]);
          const b = elBox(mains[j]);
          expect(
            overlapArea(a, b),
            `turn ${idx}: ${asAny(mains[i]).customData.coachId} ${JSON.stringify(a)} overlaps ${asAny(mains[j]).customData.coachId} ${JSON.stringify(b)}`,
          ).toBe(0);
        }
      }

      // labels never spill onto other logical elements, and sit inside their own shape
      const labels = board.filter((el) => asAny(el).customData?.part === "label");
      for (const label of labels) {
        const ownId = asAny(label).customData.coachId;
        const lb = elBox(label);
        expectWithinBoard(lb, `turn ${idx} label ${ownId}`);
        for (const main of board) {
          if (asAny(main).customData?.coachId === ownId) {
            if (asAny(main).type === "text" || asAny(main).type === "arrow") continue;
            // shape label stays inside its own shape
            expect(lb.x).toBeGreaterThanOrEqual(main.x - 1);
            expect(lb.y).toBeGreaterThanOrEqual(main.y - 1);
            expect(lb.x + lb.w).toBeLessThanOrEqual(main.x + main.width + 1);
            expect(lb.y + lb.h).toBeLessThanOrEqual(main.y + main.height + 1);
          } else {
            expect(overlapArea(lb, elBox(main)), `turn ${idx}: label ${ownId} covers ${asAny(main).customData?.coachId}`).toBe(0);
          }
        }
      }
    });

    expect(warnings).toEqual([]);

    // final logical board: what remains after the erases
    const ids = board
      .filter((el) => {
        const part = asAny(el).customData?.part;
        return part === "shape" || part === "arrow";
      })
      .map((el) => asAny(el).customData.coachId);
    expect(ids).toEqual(["title", "tag", "p9", "p13", "a3", "t_cost", "r_counter", "t_code", "r_heap"]);
    for (const gone of ["p2", "p4", "p7", "p6", "a1", "a2"]) {
      expect(ids).not.toContain(gone);
    }

    // key geometry: the three arrows are horizontal, with labels above the line
    const arrows = board.filter((el) => asAny(el).customData?.part === "arrow").map(asAny);
    expect(arrows.map((a) => a.customData.coachId)).toEqual(["a3"]);
    const a3 = arrows[0];
    expect(a3.height).toBe(0);
    expect(a3.x).toBe(220);
    expect(a3.width).toBe(324);
    expect(a3.points).toEqual([
      [0, 0],
      [324, 0],
    ]);
  });

  it("every intermediate board stays clean too", () => {
    // re-run and sanity check a couple of specific frames
    const step = (board: ExcalidrawElement[], idx: number) =>
      applyCoachOps(board, DEMO_LESSON.turns[idx], { mode: "main", step: idx + 1, dimExisting: false });

    let b: ExcalidrawElement[] = [];
    for (let i = 0; i <= 3; i++) b = step(b, i).elements;
    // after turn 4: four piles + one arrow with its label
    const coachIds = (els: ExcalidrawElement[]) =>
      Array.from(new Set(els.map((e) => asAny(e).customData?.coachId).filter(Boolean)));
    expect(coachIds(b)).toEqual(["title", "tag", "p2", "p4", "p7", "p9", "a1"]);
    const a1 = b.find((e) => asAny(e).customData?.coachId === "a1" && asAny(e).type === "arrow") as ExcalidrawElement;
    expect([a1.x, a1.y, a1.width, a1.height]).toEqual([168, 208, 52, 0]);
    const a1Label = b.find((e) => asAny(e).customData?.coachId === "a1" && asAny(e).type === "text") as ExcalidrawElement;
    expect(asAny(a1Label).text).toBe("2+4");
    expect(a1Label.y + a1Label.height).toBeLessThanOrEqual(208);
    // label sits in the gap between the two piles
    expect(a1Label.x).toBeGreaterThanOrEqual(162);
    expect(a1Label.x + a1Label.width).toBeLessThanOrEqual(226);

    for (let i = 4; i <= 5; i++) b = step(b, i).elements;
    expect(coachIds(b)).toEqual(["title", "tag", "p7", "p9", "p6", "a2"]);
    b = step(b, 6).elements;
    expect(coachIds(b)).toEqual(["title", "tag", "p9", "p13"]);
    for (let i = 7; i <= 8; i++) b = step(b, i).elements;
    expect(coachIds(b)).toEqual(["title", "tag", "p9", "p13", "a3", "t_cost", "r_counter"]);
    const rCounter = b.find((e) => asAny(e).customData?.coachId === "r_counter" && asAny(e).type === "rectangle") as ExcalidrawElement;
    expect(rCounter.customData).toMatchObject({ label: "先合 7+9=16\n再合 2+4=6\n总代价 16+6+22=44 > 41" });

    b = step(b, 9).elements;
    expect(coachIds(b)).toEqual(["title", "tag", "p9", "p13", "a3", "t_cost", "r_counter", "t_code", "r_heap"]);
    const rHeapLabel = b.find((e) => asAny(e).customData?.coachId === "r_heap" && asAny(e).type === "text") as ExcalidrawElement;
    expect(asAny(rHeapLabel).text).toContain("-2");
    expect(asAny(rHeapLabel).text).toContain("堆顶");
    expect(asAny(rHeapLabel).fontSize).toBeGreaterThanOrEqual(14);
    expect(rHeapLabel.x).toBeGreaterThanOrEqual(64);
    expect(rHeapLabel.x + rHeapLabel.width).toBeLessThanOrEqual(64 + 520);
    expect(rHeapLabel.y + rHeapLabel.height).toBeLessThanOrEqual(408 + 92);
  });
});

/* ------------------------------------------------------------------ */
/* buildDemoAnswer                                                      */
/* ------------------------------------------------------------------ */

const QUESTIONS = [
  "为什么先合 7 和 9 不行？",
  "priority_queue 为什么要存负数？",
  "贪心为什么是对的？",
  "这里怎么想到的？",
  "随便问问",
  "堆顶是什么？",
];

const RED_CASES: Array<{ name: string; red: RedMarkContext }> = [
  { name: "middle", red: { x: 300, y: 200, w: 80, h: 50, ids: ["u1"], strokes: 1 } },
  { name: "bottom-right", red: { x: 900, y: 540, w: 90, h: 50, ids: ["u2"], strokes: 2 } },
  { name: "top-left", red: { x: 0, y: 0, w: 40, h: 40, ids: ["u3"], strokes: 1 } },
  { name: "big", red: { x: 100, y: 80, w: 700, h: 450, ids: ["u4"], strokes: 3 } },
  { name: "tiny", red: { x: 497, y: 301, w: 2, h: 2, ids: ["u5"], strokes: 1 } },
];

function buildFinalBoard(): ExcalidrawElement[] {
  let board: ExcalidrawElement[] = [];
  DEMO_LESSON.turns.forEach((turn, idx) => {
    board = applyCoachOps(board, turn, { mode: "main", step: idx + 1, dimExisting: false }).elements;
  });
  return board;
}

describe("buildDemoAnswer", () => {
  const finalBoard = buildFinalBoard();
  const boardMains: Box[] = finalBoard
    .filter((el) => {
      const part = asAny(el).customData?.part;
      return part === "shape" || part === "arrow";
    })
    .map((el) => elBox(el));

  it("always returns a legal red-only QA turn for every step / question / red-pen state", () => {
    const redStates: Array<{ name: string; red: RedMarkContext | null }> = [
      { name: "none", red: null },
      ...RED_CASES,
    ];

    for (let stepIndex = 0; stepIndex < DEMO_LESSON.turns.length; stepIndex++) {
      for (const question of QUESTIONS) {
        for (const state of redStates) {
          const red = state.red;
          const where = `step ${stepIndex} q="${question}" red=${red ? `${red.x},${red.y},${red.w},${red.h}` : "none"}`;
          const ans = buildDemoAnswer({ stepIndex, question, redMarks: red });

          expect(ans.done, where).toBeFalsy();
          expect(ans.stage, where).toBe("答疑");
          expect(ans.title, where).toBeUndefined();
          expect(cpLen(ans.say), `${where} say="${ans.say}"`).toBeGreaterThan(0);
          expect(cpLen(ans.say), `${where} say="${ans.say}"`).toBeLessThanOrEqual(40);
          for (const word of FORBIDDEN) {
            expect(ans.say.includes(word), where).toBe(false);
          }
          expect(ans.ops.length, where).toBeGreaterThanOrEqual(1);
          expect(ans.ops.length, where).toBeLessThanOrEqual(2);

          for (const op of ans.ops) {
            expect(op.type, where).not.toBe("erase");
            if (op.type === "add_rect" || op.type === "add_ellipse" || op.type === "add_text" || op.type === "add_arrow") {
              expect(op.color, where).toBe(RED_PEN_COLOR);
            }
          }

          // the adapter accepts it with zero warnings on the final board
          const applied = applyCoachOps(finalBoard, ans, { mode: "qa", qaRound: 1, dimExisting: false });
          expect(applied.warnings, where).toEqual([]);

          const qaEls = applied.elements.filter((e) => asAny(e).customData?.source === "qa");
          for (const el of qaEls) {
            expect(asAny(el).strokeColor, where).toBe(RED_PEN_COLOR);
            expect(asAny(el).customData.qaRound, where).toBe(1);
            expectWithinBoard(elBox(el), `${where} qa element ${asAny(el).id}`);
          }
          // previous board content untouched
          for (const main of finalBoard) {
            expect(applied.elements.some((e) => asAny(e).id === asAny(main).id), where).toBe(true);
          }

          const noteEl = qaEls.find((e) => asAny(e).customData?.coachId === "qa_note") as ExcalidrawElement;
          expect(noteEl, where).toBeTruthy();
          expect(noteEl.type, where).toBe("text");
          expect(asAny(noteEl).fontSize, where).toBe(20);

          if (red) {
            const ops = ans.ops;
            expect(ops[0].type, where).toBe("add_ellipse");
            expect(ops[1].type, where).toBe("add_text");
            const circle = ops[0] as Extract<CoachOp, { type: "add_ellipse" }>;
            const rx1 = Math.max(0, Math.min(BOARD_WIDTH, red.x));
            const ry1 = Math.max(0, Math.min(BOARD_HEIGHT, red.y));
            const rx2 = Math.max(0, Math.min(BOARD_WIDTH, red.x + red.w));
            const ry2 = Math.max(0, Math.min(BOARD_HEIGHT, red.y + red.h));
            expect(circle.x, where).toBeLessThanOrEqual(rx1);
            expect(circle.y, where).toBeLessThanOrEqual(ry1);
            expect(circle.x + circle.w, where).toBeGreaterThanOrEqual(rx2);
            expect(circle.y + circle.h, where).toBeGreaterThanOrEqual(ry2);
            expectWithinBoard({ x: circle.x, y: circle.y, w: circle.w, h: circle.h }, `${where} circle`);

            // the note is clamped to the board and to x ∈ [20, 760]
            const noteOp = ops[1] as Extract<CoachOp, { type: "add_text" }>;
            expect(noteOp.x, where).toBeGreaterThanOrEqual(20);
            expect(noteOp.x, where).toBeLessThanOrEqual(760);
            expect(noteOp.y, where).toBeGreaterThanOrEqual(20);
            expect(noteOp.y, where).toBeLessThanOrEqual(560);
            expect(noteOp.text, where).toBe(asAny(noteEl).text);
            // text width stays within the board
            expect(elBox(noteEl).x + elBox(noteEl).w, where).toBeLessThanOrEqual(BOARD_WIDTH);

            // moderate red marks: the note sits fully below or above the circle
            if (state.name === "middle" || state.name === "bottom-right" || state.name === "top-left") {
              const nb = elBox(noteEl);
              const below = nb.y >= circle.y + circle.h;
              const above = nb.y + nb.h <= circle.y;
              expect(below || above, `${where} note must not overlap the circle`).toBe(true);
            }
          } else {
            // default slot: lower-right blank area, clear of every lesson element
            const ops = ans.ops;
            expect(ops[0].type, where).toBe("add_text");
            const noteOp = ops[0] as Extract<CoachOp, { type: "add_text" }>;
            expect([noteOp.x, noteOp.y], where).toEqual([600, 480]);
            const nb = elBox(noteEl);
            for (const main of boardMains) {
              expect(overlapArea(nb, main), `${where} note overlaps a board element`).toBe(0);
            }
            if (ops.length === 2) {
              expect(ops[1].type, where).toBe("add_ellipse");
              const hi = ops[1] as Extract<CoachOp, { type: "add_ellipse" }>;
              expectWithinBoard({ x: hi.x, y: hi.y, w: hi.w, h: hi.h }, `${where} highlight`);
            }
          }
        }
      }
    }
  });

  it("routes answers by keyword and step index", () => {
    const ask = (stepIndex: number, question: string): CoachTurn =>
      buildDemoAnswer({ stepIndex, question, redMarks: null });

    // min-heap / negative / priority_queue keywords come first
    const heap = ask(0, "priority_queue 为什么要存负数？");
    expect(heap.say).toContain("小根堆");
    expect(opText(heap)).toContain("priority_queue");
    expect(opText(heap)).toContain("相反数");
    expect(ask(9, "这里用的大根堆吗").say).toBe(heap.say);
    expect(ask(4, "最小堆怎么维护").say).toBe(heap.say);
    expect(ask(4, "PRIORITY_QUEUE 呢").say).toBe(heap.say);

    // greedy / why / counter-example / order / 7 / 9, or steps 7~8
    for (const q of ["为什么先合 7 和 9 不行？", "贪心为什么是对的？", "有没有反例？", "顺序有影响吗", "7 和 9 先合会怎样", "9 先合呢"]) {
      const a = ask(0, q);
      expect(a.say, q).toContain("44");
      expect(opText(a), q).toContain("16+6+22=44");
      expect(opText(a), q).toContain("7+9=16");
    }
    for (const stepIndex of [7, 8]) {
      const a = ask(stepIndex, "随便问问");
      expect(a.say).toContain("44");
    }
    expect(ask(9, "贪心为什么对？").say).toContain("44");

    // early steps: merge the two currently smallest piles
    const early = ask(0, "这题从哪下手？");
    expect(early.say).toContain("最小的两堆");
    expect(early.say).not.toContain("44");
    expect(ask(1, "没听懂").say).toBe(early.say);
    expect(ask(2, "再来一遍").say).toBe(early.say);

    // steps 3~6: 2+4=6, then keep merging the smallest two of 6/7/9
    const mid = ask(3, "这一步在干嘛？");
    expect(mid.say).toContain("2+4=6");
    expect(mid.say).toContain("最小的两堆");
    for (const stepIndex of [4, 5, 6]) {
      expect(ask(stepIndex, "继续讲讲").say).toBe(mid.say);
    }

    // everything else: generic hint
    const generic = ask(9, "还有别的吗？");
    expect(generic.say).toContain("总代价最小");
    expect(generic.say).not.toBe(early.say);

    // every answer still keeps the QA contract
    for (const turn of [heap, early, mid, generic]) {
      expect(turn.stage).toBe("答疑");
      expect(turn.done).toBeFalsy();
      expect(cpLen(turn.say)).toBeLessThanOrEqual(40);
      expect(turn.ops.length).toBeGreaterThanOrEqual(1);
      expect(turn.ops.length).toBeLessThanOrEqual(2);
    }
  });

  it("draws round red annotations around the pen marks and clears old QA marks on the next round", () => {
    const board = buildFinalBoard();
    const red: RedMarkContext = { x: 300, y: 200, w: 80, h: 50, ids: ["u1"], strokes: 1 };
    const turn1 = buildDemoAnswer({ stepIndex: 5, question: "这里为什么这么合？", redMarks: red });
    const r1 = applyCoachOps(board, turn1, { mode: "qa", qaRound: 1 });
    expect(r1.warnings).toEqual([]);

    const circle = r1.elements.find((e) => asAny(e).customData?.coachId === "qa_circle") as ExcalidrawElement;
    expect(circle.type).toBe("ellipse");
    expect([circle.x, circle.y, circle.width, circle.height]).toEqual([290, 190, 100, 70]);
    expect(asAny(circle).backgroundColor).toBe("transparent");
    expect(asAny(circle).strokeColor).toBe(RED_PEN_COLOR);

    // second QA round replaces the first one
    const turn2 = buildDemoAnswer({ stepIndex: 5, question: "priority_queue 呢", redMarks: null });
    const r2 = applyCoachOps(r1.elements, turn2, { mode: "qa", qaRound: 2 });
    expect(r2.warnings).toEqual([]);
    expect(r2.elements.some((e) => asAny(e).customData?.coachId === "qa_circle")).toBe(false);
    expect(r2.elements.some((e) => asAny(e).customData?.coachId === "qa_hi")).toBe(false);
    const note2 = r2.elements.find((e) => asAny(e).customData?.coachId === "qa_note") as ExcalidrawElement;
    expect(asAny(note2).customData).toMatchObject({ source: "qa", qaRound: 2, part: "shape" });
    expect(asAny(note2).text).toContain("priority_queue");

    // real red strokes on the board flow into buildDemoAnswer via getRedMarkContext
    const redStroke = {
      id: "stroke-1",
      type: "freedraw",
      x: 480,
      y: 180,
      width: 60,
      height: 40,
      points: [
        [0, 0],
        [60, 40],
      ],
      customData: { source: "user-red" },
    } as unknown as ExcalidrawElement;
    const withPen = [...board, redStroke];
    const ctx = getRedMarkContext(withPen) as RedMarkContext;
    expect(ctx).toEqual({ x: 472, y: 172, w: 76, h: 56, ids: ["stroke-1"], strokes: 1 });
    const turn3 = buildDemoAnswer({ stepIndex: 6, question: "为什么", redMarks: ctx });
    const r3 = applyCoachOps(withPen, turn3, { mode: "qa", qaRound: 1 });
    expect(r3.warnings).toEqual([]);
    const circle3 = r3.elements.find((e) => asAny(e).customData?.coachId === "qa_circle") as ExcalidrawElement;
    expect(circle3.x).toBeLessThanOrEqual(472);
    expect(circle3.x + circle3.width).toBeGreaterThanOrEqual(472 + 76);
    expect(circle3.y).toBeLessThanOrEqual(172);
    expect(circle3.y + circle3.height).toBeGreaterThanOrEqual(172 + 56);
    expect(r3.elements.some((e) => asAny(e).id === "stroke-1")).toBe(true);
  });
});
