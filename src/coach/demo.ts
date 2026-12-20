import { BOARD_HEIGHT, BOARD_WIDTH, RED_PEN_COLOR } from "./types";
import type { CoachOp, CoachTurn, RedMarkContext } from "./types";

/* ------------------------------------------------------------------ */
/* Types & constants                                                    */
/* ------------------------------------------------------------------ */

export interface DemoLesson {
  title: string;
  problem: string;
  turns: CoachTurn[];
}

export interface DemoAnswerInput {
  /** 0-based index of the main-line step the student is looking at (0..9). */
  stepIndex: number;
  question: string;
  redMarks: RedMarkContext | null;
}

const RED = RED_PEN_COLOR;

export const DEMO_PROBLEM_TEXT = [
  "【合并果子】",
  "果园里打下了很多果子，按种类分成了 n 堆。现在要把所有果子合成一堆。",
  "每次合并可以选两堆果子并到一起，消耗的体力等于这两堆果子的重量之和。",
  "经过 n-1 次合并后只剩下一堆，总共消耗的体力就是每次合并所耗体力之和。",
  "请设计一个合并顺序，让总消耗体力最小，并输出这个最小值。",
  "例如有 3 堆果子：1、2、9。先把 1 和 2 合并成 3，耗体力 3；再把 3 和 9 合并成 12，耗体力 12；总消耗 3 + 12 = 15，这是最小的。",
  "输入：第一行一个整数 n（1 ≤ n ≤ 10000），表示果子堆数；第二行 n 个正整数 ai（1 ≤ ai ≤ 20000），表示每堆果子的数目，用空格分隔。",
  "输出：一个整数，即最小的体力耗费值（保证在 32 位有符号整数范围内）。",
].join("\n");

/* ------------------------------------------------------------------ */
/* Offline demo lesson: 合并果子 (greedy + min-heap)                     */
/* ------------------------------------------------------------------ */

export const DEMO_LESSON: DemoLesson = {
  title: "合并果子 · 贪心与最小堆",
  problem: DEMO_PROBLEM_TEXT,
  turns: [
    {
      stage: "读题",
      title: "合并果子",
      say: "四堆果子 2、4、7、9，先摆上黑板看清楚。",
      ops: [
        {
          type: "add_text",
          id: "title",
          x: 64,
          y: 44,
          text: "合并果子 · 每次合并最小的两堆",
          fontSize: 32,
          color: "#1e1e1e",
        },
        {
          type: "add_rect",
          id: "tag",
          x: 730,
          y: 48,
          w: 220,
          h: 56,
          text: "贪心 + 最小堆",
          color: "#5f3dc4",
        },
      ],
    },
    {
      stage: "摆数据",
      say: "先盯住最小的两堆：2 和 4。",
      ops: [
        { type: "add_rect", id: "p2", x: 64, y: 170, w: 98, h: 76, text: "2", color: "#1971c2" },
        { type: "add_rect", id: "p4", x: 226, y: 170, w: 98, h: 76, text: "4", color: "#1971c2" },
      ],
    },
    {
      stage: "摆数据",
      say: "再把 7 和 9 摆上去，四堆就齐了。",
      ops: [
        { type: "add_rect", id: "p7", x: 388, y: 170, w: 98, h: 76, text: "7", color: "#1971c2" },
        { type: "add_rect", id: "p9", x: 550, y: 170, w: 98, h: 76, text: "9", color: "#1971c2" },
      ],
    },
    {
      stage: "试错",
      say: "试试先合 2 和 4，代价是 2+4=6。",
      ops: [
        { type: "add_arrow", id: "a1", from: "p2", to: "p4", text: "2+4", color: "#e8590c" },
      ],
    },
    {
      stage: "算代价",
      say: "合完剩 6、7、9 三堆，还是挑最小的两堆。",
      ops: [
        { type: "erase", ids: ["p2", "p4"] },
        { type: "add_rect", id: "p6", x: 64, y: 170, w: 130, h: 76, text: "6", color: "#0c8599" },
      ],
    },
    {
      stage: "算代价",
      say: "眼下最小的是 6 和 7，合一次代价 13。",
      ops: [
        { type: "add_arrow", id: "a2", from: "p6", to: "p7", text: "6+7", color: "#e8590c" },
      ],
    },
    {
      stage: "算代价",
      say: "6 和 7 并成 13，台上只剩 13 和 9。",
      ops: [
        { type: "erase", ids: ["p6", "p7"] },
        { type: "add_rect", id: "p13", x: 64, y: 170, w: 150, h: 76, text: "13", color: "#0c8599" },
      ],
    },
    {
      stage: "算总账",
      say: "三次合并：6 + 13 + 22，拢共 41。",
      ops: [
        { type: "add_arrow", id: "a3", from: "p13", to: "p9", text: "13+9", color: "#e8590c" },
        {
          type: "add_text",
          id: "t_cost",
          x: 706,
          y: 150,
          text: "总代价\n6 + 13 + 22 = 41",
          fontSize: 26,
          color: "#1971c2",
        },
      ],
    },
    {
      stage: "反例",
      say: "先合 7 和 9，再合 2 和 4，总代价 44，比 41 大。",
      ops: [
        {
          type: "add_rect",
          id: "r_counter",
          x: 630,
          y: 290,
          w: 350,
          h: 132,
          text: "先合 7+9=16\n再合 2+4=6\n总代价 16+6+22=44 > 41",
          color: "#e8590c",
        },
      ],
    },
    {
      stage: "落地",
      say: "C++ 的 priority_queue 存负数，堆顶最小。",
      ops: [
        {
          type: "add_text",
          id: "t_code",
          x: 64,
          y: 350,
          text: "C++ priority_queue 默认是大根堆",
          fontSize: 24,
          color: "#1e1e1e",
        },
        {
          type: "add_rect",
          id: "r_heap",
          x: 64,
          y: 408,
          w: 520,
          h: 92,
          text: "存入 -2  -4  -7  -9  →  堆顶 -9\n堆顶就是原来的最小值",
          color: "#0c8599",
        },
      ],
      done: true,
    },
  ],
};

/* ------------------------------------------------------------------ */
/* Offline demo QA: keyword-based answers drawn in red                  */
/* ------------------------------------------------------------------ */

interface DemoAnswer {
  say: string;
  lines: string[];
}

const ANSWER_HEAP: DemoAnswer = {
  say: "priority_queue 默认大根堆，存负数就成小根堆。",
  lines: ["priority_queue", "默认大根堆，", "存相反数后，", "堆顶就是最小值。"],
};

const ANSWER_COUNTER: DemoAnswer = {
  say: "先合 7 和 9，总代价 44，比 41 大。",
  lines: ["先合 7+9=16，再合 2+4=6，", "最后 6+16=22，", "总代价 16+6+22=44 > 41。"],
};

const ANSWER_EARLY: DemoAnswer = {
  say: "每次都只合当前最小的两堆，代价才最小。",
  lines: ["每次都挑当前最小的两堆", "合并，代价和才最小。"],
};

const ANSWER_MID: DemoAnswer = {
  say: "2+4=6，剩下 6、7、9，继续合最小的两堆。",
  lines: ["2+4=6，剩下 6、7、9，", "继续挑最小的两堆合。"],
};

const ANSWER_GENERIC: DemoAnswer = {
  say: "每次把最小的两堆合起来，总代价最小。",
  lines: ["每次把最小的两堆合并，", "总代价就是最小的。"],
};

function isFiniteNum(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v);
}

function clamp(v: number, lo: number, hi: number): number {
  if (!Number.isFinite(v)) return lo;
  return Math.min(hi, Math.max(lo, v));
}

function pickAnswer(stepIndex: number, question: string): DemoAnswer {
  const q = question.toLowerCase();
  if (/负|大根|小根|最小堆|堆顶|priority/.test(q)) return ANSWER_HEAP;
  if (/贪心|为什么|反例|顺序|7|9/.test(q) || stepIndex === 7 || stepIndex === 8) {
    return ANSWER_COUNTER;
  }
  if (stepIndex <= 2) return ANSWER_EARLY;
  if (stepIndex >= 3 && stepIndex <= 6) return ANSWER_MID;
  return ANSWER_GENERIC;
}

/**
 * Conservative width estimate mirroring the adapter (see `layoutText` there):
 * digits/letters 0.68em, ASCII symbols 0.8em, CJK 1em, then ×1.06 + 8px.
 * Only used here to clamp the note inside the board.
 */
function estimateTextWidth(text: string, fontSize: number): number {
  let maxLine = 0;
  for (const line of text.split("\n")) {
    let w = 0;
    for (const ch of Array.from(line)) {
      const code = ch.codePointAt(0) ?? 0;
      if (ch === " " || ch === "\t") w += 0.32 * fontSize;
      else if (code > 0x2e7f) w += 1.0 * fontSize;
      else if (code >= 0x2000) w += 0.9 * fontSize;
      else if (ch === "·") w += 0.6 * fontSize;
      else if (code > 0x7f || /[0-9A-Za-z]/.test(ch)) w += 0.68 * fontSize;
      else w += 0.8 * fontSize;
    }
    maxLine = Math.max(maxLine, w);
  }
  return Math.ceil(maxLine * 1.06 + 8);
}

function sanitizeRedMarks(input: RedMarkContext | null | undefined): RedMarkContext | null {
  if (!input || typeof input !== "object") return null;
  const rx = isFiniteNum(input.x) ? input.x : 0;
  const ry = isFiniteNum(input.y) ? input.y : 0;
  const rw = isFiniteNum(input.w) ? Math.max(0, input.w) : 0;
  const rh = isFiniteNum(input.h) ? Math.max(0, input.h) : 0;
  if (!isFiniteNum(input.x) || !isFiniteNum(input.y)) return null;
  const x1 = clamp(rx, 0, BOARD_WIDTH);
  const y1 = clamp(ry, 0, BOARD_HEIGHT);
  const x2 = clamp(rx + rw, 0, BOARD_WIDTH);
  const y2 = clamp(ry + rh, 0, BOARD_HEIGHT);
  return {
    x: Math.min(x1, x2),
    y: Math.min(y1, y2),
    w: Math.abs(x2 - x1),
    h: Math.abs(y2 - y1),
    ids: Array.isArray(input.ids) ? input.ids.filter((v) => typeof v === "string") : [],
    strokes: isFiniteNum(input.strokes) ? input.strokes : 0,
  };
}

/** Red ellipse around the user's pen strokes (10px padding, clamped to board). */
function circleOpAround(red: RedMarkContext): { x: number; y: number; w: number; h: number } {
  const left = Math.max(0, Math.floor(red.x) - 10);
  const top = Math.max(0, Math.floor(red.y) - 10);
  const right = Math.min(BOARD_WIDTH, Math.ceil(red.x + red.w) + 10);
  const bottom = Math.min(BOARD_HEIGHT, Math.ceil(red.y + red.h) + 10);
  const w = Math.min(BOARD_WIDTH, Math.max(24, right - left));
  const h = Math.min(BOARD_HEIGHT, Math.max(24, bottom - top));
  const x = Math.max(0, Math.min(left, BOARD_WIDTH - w));
  const y = Math.max(0, Math.min(top, BOARD_HEIGHT - h));
  return { x, y, w, h };
}

const NOTE_FONT_SIZE = 20;
const NOTE_LINE_HEIGHT = 1.25;

export function buildDemoAnswer(input: DemoAnswerInput): CoachTurn {
  const safeInput: Partial<DemoAnswerInput> =
    input && typeof input === "object" ? input : {};
  const stepIndex = isFiniteNum(safeInput.stepIndex) ? Math.trunc(safeInput.stepIndex) : 0;
  const question = typeof safeInput.question === "string" ? safeInput.question : "";
  const redMarks = sanitizeRedMarks(safeInput.redMarks);
  const answer = pickAnswer(stepIndex, question);
  const noteText = answer.lines.join("\n");
  const ops: CoachOp[] = [];

  if (redMarks) {
    const circle = circleOpAround(redMarks);
    ops.push({
      type: "add_ellipse",
      id: "qa_circle",
      x: circle.x,
      y: circle.y,
      w: circle.w,
      h: circle.h,
      color: RED,
    });

    const estW = estimateTextWidth(noteText, NOTE_FONT_SIZE);
    const th = Math.ceil(answer.lines.length * NOTE_FONT_SIZE * NOTE_LINE_HEIGHT + 2);
    // x ∈ [20, 760], and the rendered note must stay inside the board
    const xMax = Math.max(20, Math.min(760, BOARD_WIDTH - 12 - estW));
    const x = clamp(Math.round(circle.x), 20, xMax);
    let y = circle.y + circle.h + 10;
    if (y + th > BOARD_HEIGHT - 12) y = circle.y - 10 - th;
    // keep the note inside y ∈ [20, 560] and never past the bottom edge
    const yMax = Math.max(20, Math.min(560, BOARD_HEIGHT - 20 - th));
    y = clamp(Math.round(y), 20, yMax);
    ops.push({
      type: "add_text",
      id: "qa_note",
      x,
      y,
      text: noteText,
      fontSize: NOTE_FONT_SIZE,
      color: RED,
    });
  } else {
    // Lower-right blank area is free for every step of the demo lesson.
    ops.push({
      type: "add_text",
      id: "qa_note",
      x: 600,
      y: 480,
      text: noteText,
      fontSize: NOTE_FONT_SIZE,
      color: RED,
    });
    const highlight = highlightForStep(stepIndex);
    if (highlight) {
      ops.push({
        type: "add_ellipse",
        id: "qa_hi",
        x: highlight.x,
        y: highlight.y,
        w: highlight.w,
        h: highlight.h,
        color: RED,
      });
    }
  }

  return {
    say: answer.say,
    ops,
    stage: "答疑",
  };
}

/** Optional red highlight around the key element of a step (no pen marks case). */
function highlightForStep(
  stepIndex: number,
): { x: number; y: number; w: number; h: number } | null {
  if (stepIndex === 7) {
    // circle the "总代价 6 + 13 + 22 = 41" note (706..965 × 150..217)
    return { x: 694, y: 138, w: 286, h: 92 };
  }
  if (stepIndex === 8) {
    // circle the counter-example card (630..980 × 290..422)
    return { x: 618, y: 278, w: 376, h: 156 };
  }
  return null;
}
