import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";

/** Logical blackboard size. All AI coordinates live in this 1000 × 600 space. */
export const BOARD_WIDTH = 1000;
export const BOARD_HEIGHT = 600;

/** Hard protocol limits. */
/** 字幕上限：够放 1~2 句完整口语，又不至于变成一段讲稿。 */
export const MAX_SAY_LENGTH = 64;
/** 每步一笔：一次可以画完一组相关图形（例如一排柱子）。 */
export const MAX_OPS = 4;
export const MIN_PLAN_STEPS = 4;
export const MAX_PLAN_STEPS = 10;
export const MIN_REVISION_STEPS = 1;
export const MAX_REVISION_STEPS = 10;

/** Red pen colour, shared by the tool rail, adapter and QA annotations. */
export const RED_PEN_COLOR = "#e03131";

/**
 * Coach palette. Models may only choose from these colours (the normaliser
 * maps anything else to a safe fallback).
 */
export const COACH_PALETTE = [
  "#1e1e1e",
  "#1971c2",
  "#0c8599",
  "#2f9e44",
  "#e8590c",
  "#5f3dc4",
  "#e03131",
  "#f08c00",
] as const;
export type CoachColor = (typeof COACH_PALETTE)[number];

export type SceneElement = ExcalidrawElement;

/** ------------------------------------------------------------------ */
/** Protocol: the tiny JSON language the model is allowed to speak.     */
/** ------------------------------------------------------------------ */

export interface AddRectOp {
  type: "add_rect";
  id?: string;
  x: number;
  y: number;
  w: number;
  h: number;
  text?: string;
  color?: string;
}

export interface AddEllipseOp {
  type: "add_ellipse";
  id?: string;
  x: number;
  y: number;
  w: number;
  h: number;
  text?: string;
  color?: string;
}

export interface AddArrowOp {
  type: "add_arrow";
  id?: string;
  from: string;
  to: string;
  text?: string;
  color?: string;
}

export interface AddTextOp {
  type: "add_text";
  id?: string;
  x: number;
  y: number;
  text: string;
  color?: string;
  fontSize?: number;
}

export interface EraseOp {
  type: "erase";
  ids: string[];
}

export type CoachOp = AddRectOp | AddEllipseOp | AddArrowOp | AddTextOp | EraseOp;

/** One turn = one subtitle line + at most two atomic blackboard operations. */
export interface CoachTurn {
  say: string;
  ops: CoachOp[];
  /** Optional short phase label shown in the HUD, e.g. "试错". */
  stage?: string;
  /** Optional short lesson title, usually only on the very first turn. */
  title?: string;
  /** True when this turn finishes the main line. */
  done?: boolean;
}

/** One step of a full lesson plan (same shape as a turn, without a title). */
export interface CoachStep {
  say: string;
  ops: CoachOp[];
  stage?: string;
  /** Only the last step carries `done: true`. */
  done?: boolean;
}

/** The whole lesson generated in one shot: a title plus 4~10 steps. */
export interface CoachPlan {
  title?: string;
  steps: CoachStep[];
}

/** Compact description of one step, used for prefix / old-steps context. */
export interface PlanStepSummary {
  step: number;
  stage?: string;
  say: string;
}

/** ------------------------------------------------------------------ */
/** Context sent to the model (and used by the offline demo).           */
/** ------------------------------------------------------------------ */

export type BoardItemType = "rect" | "ellipse" | "arrow" | "text" | "draw" | "other";

export interface BoardItem {
  id: string;
  type: BoardItemType;
  x: number;
  y: number;
  w: number;
  h: number;
  text?: string;
  color?: string;
}

/** Bounding box of all user red-pen strokes, in logical board coordinates. */
export interface RedMarkContext {
  x: number;
  y: number;
  w: number;
  h: number;
  ids: string[];
  strokes: number;
}

export interface QaExchange {
  question: string;
  answer: string;
}

/** Request context for the one-shot full-lesson request. */
export interface CoachPlanRequestContext {
  problem: string;
}

/** Request context for rewriting the remaining steps from the current one. */
export interface CoachRevisionRequestContext {
  problem: string;
  title?: string;
  /** 1-based number of the step being rewritten. */
  step: number;
  /** Board state right before the rewritten step (the previous frame). */
  board: {
    width: number;
    height: number;
    elements: BoardItem[];
  };
  /** Already-confirmed steps before the rewritten one. */
  prefix: PlanStepSummary[];
  /** Questions and answers collected on the step being rewritten. */
  qaHistory: QaExchange[];
  /** Old steps from the rewritten one to the end of the lesson. */
  oldSteps: PlanStepSummary[];
}

export interface CoachRequestContext {
  phase: "main" | "qa";
  problem: string;
  /** 1-based number of the step currently on the board. */
  step: number;
  board: {
    width: number;
    height: number;
    elements: BoardItem[];
  };
  recentSays: string[];
  question?: string;
  redMarks?: RedMarkContext | null;
  qaHistory?: QaExchange[];
  /** Whether a board screenshot is attached to the request. */
  hasImage?: boolean;
}

/** ------------------------------------------------------------------ */
/** Settings & API client.                                              */
/** ------------------------------------------------------------------ */

/** Reasoning effort levels sent as `reasoning_effort` (auto = model default). */
export type ReasoningEffort = "auto" | "low" | "medium" | "high" | "max";

export interface ApiSettings {
  baseUrl: string;
  apiKey: string;
  model: string;
  /** Attach a PNG snapshot of the board on QA turns (needs a vision model). */
  includeScreenshot: boolean;
  /** Reasoning effort: "auto" lets the client pick a sensible default. */
  reasoningEffort?: ReasoningEffort;
}

export type CoachErrorKind =
  | "config"
  | "auth"
  | "rate"
  | "network"
  | "server"
  | "protocol"
  | "reasoning"
  | "aborted"
  | "timeout";

export interface ChatTextPart {
  type: "text";
  text: string;
}

export interface ChatImagePart {
  type: "image_url";
  image_url: { url: string };
}

export type ChatContent = string | Array<ChatTextPart | ChatImagePart>;

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: ChatContent;
}
