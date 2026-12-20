import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";

/** Logical blackboard size. All AI coordinates live in this 1000 × 600 space. */
export const BOARD_WIDTH = 1000;
export const BOARD_HEIGHT = 600;

/** Hard protocol limits. */
export const MAX_SAY_LENGTH = 40;
export const MAX_OPS = 2;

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

export interface ApiSettings {
  baseUrl: string;
  apiKey: string;
  model: string;
  /** Attach a PNG snapshot of the board on QA turns (needs a vision model). */
  includeScreenshot: boolean;
}

export type CoachErrorKind =
  | "config"
  | "auth"
  | "rate"
  | "network"
  | "server"
  | "protocol"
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
