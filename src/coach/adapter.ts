import {
  BOARD_HEIGHT,
  BOARD_WIDTH,
  COACH_PALETTE,
  RED_PEN_COLOR,
} from "./types";
import type {
  BoardItem,
  BoardItemType,
  CoachTurn,
  RedMarkContext,
} from "./types";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";

/* ------------------------------------------------------------------ */
/* Public contract                                                     */
/* ------------------------------------------------------------------ */

export interface ApplyCoachOpsOptions {
  mode: "main" | "qa";
  /** 1-based main-line frame number, written into customData.step. */
  step?: number;
  /** 1-based QA round, written into customData.qaRound. */
  qaRound?: number;
  /** Dim retained existing elements (default true). */
  dimExisting?: boolean;
  /** Opacity used when dimming (default 35). */
  dimOpacity?: number;
  /**
   * Nudge new main-line shapes / text boxes away from elements already on
   * the board (default true). Off for QA so annotations stay where the model
   * pointed them.
   */
  avoidOverlap?: boolean;
}

export interface ApplyCoachOpsResult {
  elements: ExcalidrawElement[];
  warnings: string[];
}

/* ------------------------------------------------------------------ */
/* Small utilities                                                     */
/* ------------------------------------------------------------------ */

type AnyElement = Record<string, any>;
type Box = { x: number; y: number; w: number; h: number };

interface CoachCustomData {
  source: string;
  coachId?: string;
  part?: "shape" | "label" | "arrow";
  step?: number;
  qaRound?: number;
  label?: string;
  from?: string;
  to?: string;
  [key: string]: unknown;
}

const SOURCE_COACH = "coach";
const SOURCE_QA = "qa";
const SOURCE_USER_RED = "user-red";

const DEFAULT_DIM_OPACITY = 35;
const TEXT_LINE_HEIGHT = 1.25;

const DEFAULT_COLORS = {
  rect: "#1971c2",
  ellipse: "#0c8599",
  arrow: "#e8590c",
  text: "#1e1e1e",
} as const;

const asAny = (el: ExcalidrawElement): AnyElement => el as unknown as AnyElement;

function isFiniteNumber(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v);
}

function num(v: unknown, fallback: number): number {
  return isFiniteNumber(v) ? v : fallback;
}

function clamp(v: number, lo: number, hi: number): number {
  if (!Number.isFinite(v)) return lo;
  return Math.min(hi, Math.max(lo, v));
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

function randomInt(): number {
  return Math.floor(Math.random() * 0x7fffffff) + 1;
}

function randomId(): string {
  try {
    const c = (globalThis as any).crypto;
    if (c && typeof c.randomUUID === "function") return String(c.randomUUID());
  } catch {
    /* ignore, fall through to Math.random */
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}-${Math.random()
    .toString(36)
    .slice(2, 10)}`;
}

const newExcalidrawId = () => `cs-${randomId()}`;
const newGroupId = () => `cs-g-${randomId()}`;

/* ------------------------------------------------------------------ */
/* Colour helpers                                                      */
/* ------------------------------------------------------------------ */

const PALETTE_MAP: Map<string, string> = new Map(
  COACH_PALETTE.map((c) => [String(c).toLowerCase(), String(c)]),
);

function normalizeHex(input: unknown): string | null {
  if (typeof input !== "string") return null;
  let s = input.trim().toLowerCase();
  if (/^#[0-9a-f]{3}$/.test(s)) {
    s = `#${s[1]}${s[1]}${s[2]}${s[2]}${s[3]}${s[3]}`;
  }
  return /^#[0-9a-f]{6}$/.test(s) ? s : null;
}

function hexToRgb(hex: string): [number, number, number] {
  const h = normalizeHex(hex) ?? "#1e1e1e";
  return [
    parseInt(h.slice(1, 3), 16),
    parseInt(h.slice(3, 5), 16),
    parseInt(h.slice(5, 7), 16),
  ];
}

function rgbToHex(r: number, g: number, b: number): string {
  const c = (v: number) =>
    clamp(Math.round(v), 0, 255).toString(16).padStart(2, "0");
  return `#${c(r)}${c(g)}${c(b)}`;
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  const d = max - min;
  if (d === 0) return [0, 0, l];
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h: number;
  if (max === rn) h = (gn - bn) / d + (gn < bn ? 6 : 0);
  else if (max === gn) h = (bn - rn) / d + 2;
  else h = (rn - gn) / d + 4;
  h /= 6;
  return [h, s, l];
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  if (s === 0) {
    const v = l * 255;
    return [v, v, v];
  }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const hue2rgb = (t: number) => {
    let tt = t;
    if (tt < 0) tt += 1;
    if (tt > 1) tt -= 1;
    if (tt < 1 / 6) return p + (q - p) * 6 * tt;
    if (tt < 1 / 2) return q;
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
    return p;
  };
  return [hue2rgb(h + 1 / 3) * 255, hue2rgb(h) * 255, hue2rgb(h - 1 / 3) * 255];
}

/** Mix `amount` of the colour into white (0.1 → 10% colour, 90% white). */
function tintWithWhite(hex: string, amount: number): string {
  const [r, g, b] = hexToRgb(hex);
  const a = clamp(amount, 0, 1);
  return rgbToHex(r * a + 255 * (1 - a), g * a + 255 * (1 - a), b * a + 255 * (1 - a));
}

/** Push the lightness down until it is readable ink on a light tint. */
function readableInk(hex: string): string {
  const [r, g, b] = hexToRgb(hex);
  const [h, s, l] = rgbToHsl(r, g, b);
  if (l <= 0.44) return rgbToHex(r, g, b);
  const [r2, g2, b2] = hslToRgb(h, s, 0.44);
  return rgbToHex(r2, g2, b2);
}

/* ------------------------------------------------------------------ */
/* Text measurement & wrapping                                         */
/* ------------------------------------------------------------------ */

interface TextLayout {
  lines: string[];
  fontSize: number;
  width: number;
  height: number;
}

const FONT_STACK =
  '"Noto Sans SC", "Microsoft YaHei", "PingFang SC", "Helvetica Neue", Arial, sans-serif';
const MEASURE_WEIGHT = 500;
const CJK_RE = /[\u2e80-\u9fff\uf900-\ufaff\uff00-\uffef\u3000-\u303f]/;
/** Extra width added to every text element (px). */
const TEXT_PAD = 8;
/**
 * Global safety factor applied on top of `max(canvas measure, em estimate)`.
 * Excalidraw renders text with Excalifont (Latin/digits are wider than
 * Noto Sans SC) in an offscreen canvas strictly sized to element width, so
 * any under-estimate clips glyphs. Being generous here is what prevents that.
 */
const TEXT_WIDTH_SAFETY = 1.06;

let measureCtx: CanvasRenderingContext2D | null | undefined;

function getMeasureCtx(): CanvasRenderingContext2D | null {
  if (measureCtx !== undefined) return measureCtx;
  measureCtx = null;
  try {
    if (typeof document !== "undefined" && typeof document.createElement === "function") {
      const canvas = document.createElement("canvas");
      const ctx = canvas.getContext ? canvas.getContext("2d") : null;
      if (ctx && typeof ctx.measureText === "function") measureCtx = ctx;
    }
  } catch {
    measureCtx = null;
  }
  return measureCtx;
}

/**
 * Conservative em-width estimate, tuned for Excalifont (hand-drawn Latin and
 * digits are noticeably wider than Noto Sans SC) plus the full-width CJK
 * fallback: digits/letters 0.68em, ASCII symbols 0.8em, spaces 0.32em,
 * arrows/general punctuation 0.9em, CJK / full-width 1em.
 */
function estimateCharWidth(ch: string, fontSize: number): number {
  const code = ch.codePointAt(0) ?? 0;
  if (ch === " " || ch === "\u00a0" || ch === "\t") return 0.32 * fontSize;
  if (code > 0x2e7f) return 1.0 * fontSize; // CJK / full-width
  if (code >= 0x2000) return 0.9 * fontSize; // arrows, general punctuation, math symbols
  if (ch === "·") return 0.6 * fontSize;
  if (code > 0x7f) return 0.68 * fontSize; // Latin-1 letters
  if (/[0-9A-Za-z]/.test(ch)) return 0.68 * fontSize;
  return 0.8 * fontSize; // ASCII symbols: + = - > < _ etc.
}

function estimateLineWidth(text: string, fontSize: number): number {
  let w = 0;
  for (const ch of Array.from(text)) w += estimateCharWidth(ch, fontSize);
  return w;
}

/**
 * Width of a single line. Uses the larger of the browser canvas measurement
 * (when a DOM is available) and the conservative em estimate, then applies a
 * safety factor so Excalidraw's Excalifont rendering never overflows.
 */
function lineWidth(text: string, fontSize: number): number {
  if (!text) return 0;
  const estimate = estimateLineWidth(text, fontSize);
  let measured = 0;
  const ctx = getMeasureCtx();
  if (ctx) {
    try {
      ctx.font = `${MEASURE_WEIGHT} ${fontSize}px ${FONT_STACK}`;
      const w = ctx.measureText(text).width;
      if (Number.isFinite(w) && w > 0) measured = w;
    } catch {
      /* fall through to estimate */
    }
  }
  return Math.max(measured, estimate) * TEXT_WIDTH_SAFETY;
}

function tokenize(paragraph: string): string[] {
  const tokens: string[] = [];
  let buf = "";
  const flush = () => {
    if (buf) {
      tokens.push(buf);
      buf = "";
    }
  };
  for (const ch of Array.from(paragraph)) {
    if (ch === " ") {
      flush();
      tokens.push(" ");
    } else if (CJK_RE.test(ch)) {
      flush();
      tokens.push(ch);
    } else {
      buf += ch;
    }
  }
  flush();
  return tokens;
}

function breakToken(tok: string, fontSize: number, limit: number): string[] {
  const parts: string[] = [];
  let chunk = "";
  for (const ch of Array.from(tok)) {
    if (chunk !== "" && lineWidth(chunk + ch, fontSize) > limit) {
      parts.push(chunk);
      chunk = "";
    }
    chunk += ch;
  }
  if (chunk) parts.push(chunk);
  return parts;
}

function wrapText(text: string, fontSize: number, maxWidth: number): string[] {
  const limit = Math.max(fontSize, maxWidth);
  const paragraphs = String(text)
    .replace(/\r\n?/g, "\n")
    .replace(/\t/g, " ")
    .split("\n");
  const lines: string[] = [];
  for (const para of paragraphs) {
    if (para.trim() === "") {
      lines.push("");
      continue;
    }
    const tokens = tokenize(para);
    let current = "";
    const placeToken = (tok: string) => {
      if (lineWidth(tok, fontSize) > limit) {
        const parts = breakToken(tok, fontSize, limit);
        for (let i = 0; i < parts.length - 1; i++) lines.push(parts[i]);
        current = parts[parts.length - 1] ?? "";
      } else {
        current = tok;
      }
    };
    for (const tok of tokens) {
      if (tok === " ") {
        if (current !== "") current += " ";
        continue;
      }
      if (current === "") {
        placeToken(tok);
        continue;
      }
      const candidate = current + tok;
      if (lineWidth(candidate, fontSize) <= limit) {
        current = candidate;
      } else {
        lines.push(current.replace(/\s+$/, ""));
        current = "";
        placeToken(tok);
      }
    }
    lines.push(current.replace(/\s+$/, ""));
  }
  return lines.length ? lines : [""];
}

function layoutFromLines(lines: string[], fontSize: number): TextLayout {
  let maxW = 0;
  for (const line of lines) maxW = Math.max(maxW, lineWidth(line, fontSize));
  return {
    lines,
    fontSize,
    width: Math.max(TEXT_PAD, Math.ceil(maxW + TEXT_PAD)),
    height: Math.ceil(lines.length * fontSize * TEXT_LINE_HEIGHT + 2),
  };
}

/** Total element width never exceeds `maxWidth`. */
function layoutText(text: string, fontSize: number, maxWidth: number): TextLayout {
  const limit = Math.max(4, maxWidth - TEXT_PAD);
  return layoutFromLines(wrapText(text, fontSize, limit), fontSize);
}

function ellipsizeLine(
  line: string,
  fontSize: number,
  maxWidth: number,
  force: boolean,
): string {
  const ell = "…";
  const ellW = lineWidth(ell, fontSize);
  const chars = Array.from(line);
  let dropped = false;
  const widthOf = (arr: string[]) => lineWidth(arr.join(""), fontSize);
  while (chars.length > 0) {
    const needEll = force || dropped;
    if (widthOf(chars) + (needEll ? ellW : 0) <= maxWidth) break;
    chars.pop();
    dropped = true;
  }
  let out = chars.join("").replace(/\s+$/, "");
  if (force || dropped) {
    if (out !== "" && lineWidth(out + ell, fontSize) <= maxWidth) {
      out += ell;
    } else if (out === "" || lineWidth(out + ell, fontSize) > maxWidth) {
      return ellW <= maxWidth ? ell : "";
    }
  }
  return out;
}

/**
 * Fit a text label inside a shape box (w × h). Starts at `startFontSize`
 * and shrinks by 2px down to 14px; beyond that it truncates with an ellipsis.
 * Returns null when nothing can fit.
 */
function fitShapeLabel(
  text: string,
  boxW: number,
  boxH: number,
  startFontSize: number,
): TextLayout | null {
  const availW = Math.max(8, boxW - 20);
  const availH = Math.max(8, boxH - 12);
  const wrapMax = Math.max(4, availW - TEXT_PAD);
  const startFs = Math.max(14, Math.round(startFontSize));
  const paragraphCount = String(text).replace(/\r\n?/g, "\n").split("\n").length;
  // Pass 1: prefer shrinking the font so the author's manual line breaks stay intact.
  for (let fs = startFs; fs >= 14; fs -= 2) {
    const layout = layoutText(text, fs, availW);
    if (layout.lines.length !== paragraphCount) continue;
    if (layout.width <= availW && layout.height <= availH) return layout;
  }
  // Pass 2: allow extra wrapping inside the box.
  for (let fs = startFs; fs >= 14; fs -= 2) {
    const layout = layoutText(text, fs, availW);
    if (layout.width <= availW && layout.height <= availH) return layout;
  }
  // Pass 3: truncate at the minimum size with an ellipsis.
  const fs = 14;
  const maxLines = Math.floor((availH - 2) / (fs * TEXT_LINE_HEIGHT));
  if (maxLines < 1) return null;
  const all = wrapText(text, fs, wrapMax);
  const kept = all.slice(0, maxLines);
  const truncated = all.length > maxLines;
  const lines = kept.map((line, i) =>
    ellipsizeLine(line, fs, wrapMax, truncated && i === kept.length - 1),
  );
  const layout = layoutFromLines(lines, fs);
  if (layout.width <= availW && layout.height <= availH) return layout;
  return null;
}

/* ------------------------------------------------------------------ */
/* Element helpers                                                     */
/* ------------------------------------------------------------------ */

function deepClone<T>(value: T): T {
  if (typeof structuredClone === "function") {
    try {
      return structuredClone(value);
    } catch {
      /* fall through to JSON clone */
    }
  }
  return JSON.parse(JSON.stringify(value)) as T;
}

export function cloneElements<T extends readonly ExcalidrawElement[]>(
  elements: T,
): ExcalidrawElement[] {
  if (!Array.isArray(elements)) return [];
  return deepClone(elements) as unknown as ExcalidrawElement[];
}

function isDeletedElement(el: unknown): boolean {
  return !!el && typeof el === "object" && (el as AnyElement).isDeleted === true;
}

function cdOf(el: unknown): CoachCustomData | null {
  if (!el || typeof el !== "object") return null;
  const cd = (el as AnyElement).customData;
  return cd && typeof cd === "object" ? (cd as CoachCustomData) : null;
}

function sourceOf(el: unknown): string | null {
  const cd = cdOf(el);
  return cd && typeof cd.source === "string" ? cd.source : null;
}

function kindOfElement(el: ExcalidrawElement): BoardItemType {
  switch ((el as AnyElement).type) {
    case "rectangle":
      return "rect";
    case "ellipse":
      return "ellipse";
    case "arrow":
    case "line":
      return "arrow";
    case "text":
      return "text";
    case "freedraw":
      return "draw";
    default:
      return "other";
  }
}

function elementBBox(el: ExcalidrawElement): Box | null {
  if (!el || typeof el !== "object") return null;
  const raw = el as AnyElement;
  const x = num(raw.x, NaN);
  const y = num(raw.y, NaN);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  const pts = raw.points;
  if (Array.isArray(pts) && pts.length > 0) {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const p of pts) {
      if (!Array.isArray(p)) continue;
      const px = num(p[0], NaN);
      const py = num(p[1], NaN);
      if (!Number.isFinite(px) || !Number.isFinite(py)) continue;
      minX = Math.min(minX, x + px);
      maxX = Math.max(maxX, x + px);
      minY = Math.min(minY, y + py);
      maxY = Math.max(maxY, y + py);
    }
    if (Number.isFinite(minX)) {
      return { x: minX, y: minY, w: Math.max(0, maxX - minX), h: Math.max(0, maxY - minY) };
    }
  }
  return { x, y, w: Math.abs(num(raw.width, 0)), h: Math.abs(num(raw.height, 0)) };
}

function unionBox(a: Box, b: Box): Box {
  const x1 = Math.min(a.x, b.x);
  const y1 = Math.min(a.y, b.y);
  const x2 = Math.max(a.x + a.w, b.x + b.w);
  const y2 = Math.max(a.y + a.h, b.y + b.h);
  return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
}

function boxCenter(box: Box): { x: number; y: number } {
  return { x: box.x + box.w / 2, y: box.y + box.h / 2 };
}

/** Intersection of the ray (center → toward) with the box border. */
function borderPoint(box: Box, center: { x: number; y: number }, toward: { x: number; y: number }): { x: number; y: number } {
  const dx = toward.x - center.x;
  const dy = toward.y - center.y;
  const hw = Math.max(0, box.w / 2);
  const hh = Math.max(0, box.h / 2);
  let t = Infinity;
  if (Math.abs(dx) > 1e-9) t = Math.min(t, hw / Math.abs(dx));
  if (Math.abs(dy) > 1e-9) t = Math.min(t, hh / Math.abs(dy));
  if (!Number.isFinite(t)) return { x: center.x, y: center.y };
  t = Math.min(1, Math.max(0, t));
  return { x: center.x + dx * t, y: center.y + dy * t };
}

function makeBaseElement(
  id: string,
  type: string,
  props: {
    x: number;
    y: number;
    width: number;
    height: number;
    strokeColor: string;
    backgroundColor: string;
    groupIds: string[];
    strokeWidth?: number;
    roughness?: number;
    opacity?: number;
    locked?: boolean;
  },
): AnyElement {
  return {
    id,
    type,
    x: props.x,
    y: props.y,
    width: props.width,
    height: props.height,
    angle: 0,
    strokeColor: props.strokeColor,
    backgroundColor: props.backgroundColor,
    fillStyle: "solid",
    strokeWidth: props.strokeWidth ?? 2,
    strokeStyle: "solid",
    roughness: props.roughness ?? 1,
    opacity: props.opacity ?? 100,
    roundness: null,
    seed: randomInt(),
    version: 1,
    versionNonce: randomInt(),
    updated: Date.now(),
    isDeleted: false,
    groupIds: props.groupIds,
    frameId: null,
    boundElements: null,
    link: null,
    locked: props.locked ?? true,
    index: null,
  };
}

/* ------------------------------------------------------------------ */
/* Logical nodes                                                       */
/* ------------------------------------------------------------------ */

interface LogicalNode {
  id: string;
  source: string;
  kind: BoardItemType;
  mainElements: ExcalidrawElement[];
  box: Box | null;
  from?: string;
  to?: string;
}

function buildNodeMap(elements: readonly ExcalidrawElement[]): Map<string, LogicalNode> {
  const nodes = new Map<string, LogicalNode>();
  for (const el of elements) {
    if (isDeletedElement(el)) continue;
    const cd = cdOf(el);
    if (!cd) continue;
    const src = typeof cd.source === "string" ? cd.source : "";
    if (src !== SOURCE_COACH && src !== SOURCE_QA) continue;
    const coachId = typeof cd.coachId === "string" && cd.coachId ? cd.coachId : null;
    if (!coachId) continue;
    let node = nodes.get(coachId);
    if (!node) {
      node = { id: coachId, source: src, kind: "other", mainElements: [], box: null };
      nodes.set(coachId, node);
    }
    if (cd.part === "label") continue; // labels ride along with their main element
    node.mainElements.push(el);
    node.kind = kindOfElement(el);
    if (typeof cd.from === "string" && cd.from) node.from = cd.from;
    if (typeof cd.to === "string" && cd.to) node.to = cd.to;
    const b = elementBBox(el);
    if (b) node.box = node.box ? unionBox(node.box, b) : b;
  }
  return nodes;
}

/* ------------------------------------------------------------------ */
/* applyCoachOps                                                       */
/* ------------------------------------------------------------------ */

export function applyCoachOps(
  existing: readonly ExcalidrawElement[],
  turn: CoachTurn,
  options: ApplyCoachOpsOptions,
): ApplyCoachOpsResult {
  const warnings: string[] = [];
  const opts: Partial<ApplyCoachOpsOptions> =
    options && typeof options === "object" ? options : {};
  const mode: "main" | "qa" = opts.mode === "qa" ? "qa" : "main";
  const source = mode === "qa" ? SOURCE_QA : SOURCE_COACH;
  const dimOpacity = clamp(num(opts.dimOpacity, DEFAULT_DIM_OPACITY), 0, 100);
  const step = isFiniteNumber(opts.step) ? opts.step : undefined;
  const qaRound = isFiniteNumber(opts.qaRound) ? opts.qaRound : undefined;

  /* 1. Deep clone + strip old QA annotations (they never survive a turn). */
  const elements: ExcalidrawElement[] = [];
  for (const el of cloneElements(Array.isArray(existing) ? existing : [])) {
    if (!el || typeof el !== "object") continue;
    if (sourceOf(el) === SOURCE_QA) continue;
    elements.push(el);
  }

  /* 2. Dim retained existing elements. */
  if (opts.dimExisting !== false) {
    for (const el of elements) {
      if (!isDeletedElement(el)) asAny(el).opacity = dimOpacity;
    }
  }

  /* 3. Logical id bookkeeping. */
  const nodes = buildNodeMap(elements);
  const reserved = new Set<string>(nodes.keys());
  const erasedCoachIds = new Set<string>();
  const removedElementIds = new Set<string>();
  const newElements: ExcalidrawElement[] = [];
  let autoIdCounter = 0;

  /* 3.5 Occupancy map: new elements must not land on existing ones. */
  const avoidOverlap = mode === "main" && opts.avoidOverlap !== false;
  const shapeBoxes: Box[] = [];
  const solidBoxes: Box[] = [];
  if (avoidOverlap) {
    for (const el of elements) {
      if (isDeletedElement(el)) continue;
      const src = sourceOf(el);
      if (src !== SOURCE_COACH && src !== SOURCE_QA && src !== SOURCE_USER_RED) continue;
      const box = elementBBox(el);
      if (!box || box.w <= 0 || box.h <= 0) continue;
      if (src === SOURCE_USER_RED) {
        solidBoxes.push(box);
        continue;
      }
      const cd = cdOf(el);
      if (!cd || cd.part === "label") continue;
      const elType = (el as AnyElement).type;
      // Arrow bounding boxes are mostly empty space; they never block placement.
      if (elType === "arrow" || elType === "line") continue;
      solidBoxes.push(box);
      if (elType === "rectangle" || elType === "ellipse") shapeBoxes.push(box);
    }
  }

  const OVERLAP_RATIO = 0.3;
  const placementOverlap = (a: Box, b: Box): number => {
    const ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
    const oy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
    return ox > 0 && oy > 0 ? ox * oy : 0;
  };
  const containsBox = (outer: Box, inner: Box): boolean =>
    inner.x >= outer.x - 1 &&
    inner.y >= outer.y - 1 &&
    inner.x + inner.w <= outer.x + outer.w + 1 &&
    inner.y + inner.h <= outer.y + outer.h + 1;

  const collidesWithSolid = (box: Box): boolean => {
    const area = box.w * box.h;
    for (const other of solidBoxes) {
      const inter = placementOverlap(box, other);
      if (inter <= 0) continue;
      const minArea = Math.min(area, other.w * other.h);
      if (minArea > 0 && inter > OVERLAP_RATIO * minArea) return true;
    }
    return false;
  };

  /** A new shape drawn around 1–4 existing shapes is a deliberate annotation (e.g. circling two bars). */
  const isFramingShape = (box: Box): boolean => {
    if (shapeBoxes.length === 0) return false;
    const area = box.w * box.h;
    let contained = 0;
    let containedArea = 0;
    for (const other of shapeBoxes) {
      const inter = placementOverlap(box, other);
      const otherArea = other.w * other.h;
      const minArea = Math.min(area, otherArea);
      if (containsBox(box, other) && !containsBox(other, box)) {
        contained += 1;
        containedArea += otherArea;
      } else if (inter > OVERLAP_RATIO * minArea && !containsBox(other, box)) {
        return false; // clipped / partial overlap is a real collision
      }
    }
    if (contained === 0 || contained > 4) return false;
    return area <= containedArea * 3 + 4000;
  };

  const shapePlacementOk = (box: Box): boolean => !collidesWithSolid(box) || isFramingShape(box);

  const textPlacementOk = (box: Box): boolean => {
    for (const shape of shapeBoxes) {
      if (containsBox(shape, box)) return true; // writing inside a frame
    }
    return !collidesWithSolid(box);
  };

  /** Grid search for the nearest free spot; keeps the original box if nothing fits. */
  const findFreeBox = (initial: Box, ok: (box: Box) => boolean): Box => {
    if (ok(initial)) return initial;
    const offsets: Array<{ dx: number; dy: number; cost: number }> = [];
    for (let dy = 0; dy <= 448; dy += 16) {
      for (let dx = 0; dx <= 624; dx += 24) {
        if (dx === 0 && dy === 0) continue;
        for (const sx of dx === 0 ? [0] : [dx, -dx]) {
          offsets.push({ dx: sx, dy, cost: Math.abs(sx) + dy * 1.15 });
        }
      }
    }
    offsets.sort((a, b) => a.cost - b.cost);
    for (const { dx, dy } of offsets) {
      const cand: Box = { ...initial, x: initial.x + dx, y: initial.y + dy };
      if (cand.x < 8 || cand.y < 8) continue;
      if (cand.x + cand.w > BOARD_WIDTH - 8 || cand.y + cand.h > BOARD_HEIGHT - 8) continue;
      if (ok(cand)) return cand;
    }
    return initial;
  };

  const registerOccupied = (box: Box, kind: "shape" | "text") => {
    if (!avoidOverlap) return;
    solidBoxes.push(box);
    if (kind === "shape") shapeBoxes.push(box);
  };

  const allocateCoachId = (raw: unknown, where: string): string => {
    const hasRaw = typeof raw === "string" && raw.trim() !== "";
    let base = hasRaw ? (raw as string).trim() : "";
    if (!base) {
      do {
        autoIdCounter += 1;
        base = `op-${autoIdCounter}`;
      } while (reserved.has(base));
    }
    let candidate = base;
    if (reserved.has(candidate)) {
      let n = 2;
      while (reserved.has(`${base}-${n}`)) n += 1;
      candidate = `${base}-${n}`;
      warnings.push(`${where}：逻辑 id "${base}" 已被占用，改用 "${candidate}"`);
    }
    reserved.add(candidate);
    return candidate;
  };

  const makeCustomData = (
    coachId: string,
    part: "shape" | "label" | "arrow",
    extra: Partial<CoachCustomData> = {},
  ): CoachCustomData => {
    const cd: CoachCustomData = { source, coachId, part };
    if (step !== undefined) cd.step = step;
    if (mode === "qa" && qaRound !== undefined) cd.qaRound = qaRound;
    if (extra.label !== undefined) cd.label = extra.label;
    if (extra.from !== undefined) cd.from = extra.from;
    if (extra.to !== undefined) cd.to = extra.to;
    return cd;
  };

  const resolveColor = (input: unknown, fallback: string, where: string): string => {
    if (mode === "qa") return RED_PEN_COLOR;
    if (input === undefined || input === null || input === "") return fallback;
    const hex = normalizeHex(input);
    if (hex && PALETTE_MAP.has(hex)) return PALETTE_MAP.get(hex) as string;
    warnings.push(`${where}：颜色 ${JSON.stringify(input)} 不在调色板内，回退为 ${fallback}`);
    return fallback;
  };

  const buildTextElement = (args: {
    coachId: string;
    part: "shape" | "label";
    x: number;
    y: number;
    layout: TextLayout;
    color: string;
    align: "left" | "center";
    groupId: string;
    label?: string;
  }): AnyElement => {
    const text = args.layout.lines.join("\n");
    return {
      ...makeBaseElement(newExcalidrawId(), "text", {
        x: args.x,
        y: args.y,
        width: args.layout.width,
        height: args.layout.height,
        strokeColor: args.color,
        backgroundColor: "transparent",
        strokeWidth: 1,
        roughness: 1,
        opacity: 100,
        groupIds: [args.groupId],
        locked: true,
      }),
      roundness: null,
      fontSize: args.layout.fontSize,
      fontFamily: 1,
      text,
      originalText: text,
      textAlign: args.align,
      verticalAlign: "top",
      containerId: null,
      // Manual line breaks are kept as-is; autoResize lets Excalidraw fit the
      // outline to the text instead of re-wrapping/clipping it at `width`.
      autoResize: true,
      lineHeight: TEXT_LINE_HEIGHT,
      customData: makeCustomData(
        args.coachId,
        args.part,
        args.label !== undefined ? { label: args.label } : {},
      ),
    };
  };

  /* ---------------------------------------------------------------- */
  /* Op handlers                                                       */
  /* ---------------------------------------------------------------- */

  const handleErase = (op: AnyElement, where: string) => {
    if (!Array.isArray(op.ids)) {
      warnings.push(`${where}：ids 不是数组，已忽略`);
      return;
    }
    for (const raw of op.ids as unknown[]) {
      if (typeof raw !== "string" || raw.trim() === "") {
        warnings.push(`${where}：无效的 id ${JSON.stringify(raw)}，已忽略`);
        continue;
      }
      const id = raw.trim();
      // Already erased directly or cascaded from an earlier id in this op.
      if (erasedCoachIds.has(id)) continue;
      const target = nodes.get(id);
      if (!target) {
        warnings.push(`${where}：找不到要擦除的 "${id}"，已忽略`);
        continue;
      }
      const queue: string[] = [id];
      while (queue.length > 0) {
        const cur = queue.shift() as string;
        if (erasedCoachIds.has(cur)) continue;
        const node = nodes.get(cur);
        if (!node) continue;
        erasedCoachIds.add(cur);
        nodes.delete(cur);
        // Cascade: arrows that start or end at the erased node go too.
        for (const other of Array.from(nodes.values())) {
          if (other.kind !== "arrow") continue;
          if (other.mainElements.length === 0) continue;
          if (other.from === cur || other.to === cur) {
            queue.push(other.id);
          }
        }
      }
    }
  };

  const handleShape = (op: AnyElement, kind: "rect" | "ellipse", where: string) => {
    const rx = op.x;
    const ry = op.y;
    const rw = op.w;
    const rh = op.h;
    if (!isFiniteNumber(rx) || !isFiniteNumber(ry) || !isFiniteNumber(rw) || !isFiniteNumber(rh)) {
      warnings.push(`${where}：坐标必须是有限数字，已丢弃`);
      return;
    }
    if (rw <= 0 || rh <= 0) {
      warnings.push(`${where}：宽高必须为正数（w=${rw}, h=${rh}），已丢弃`);
      return;
    }
    let w = Math.min(rw, BOARD_WIDTH);
    let h = Math.min(rh, BOARD_HEIGHT);
    if (w !== rw || h !== rh) {
      warnings.push(`${where}：尺寸超出画板，已裁剪为 ${w}×${h}`);
    }
    let x = clamp(rx, 0, BOARD_WIDTH - w);
    let y = clamp(ry, 0, BOARD_HEIGHT - h);
    if (x !== rx || y !== ry) {
      warnings.push(`${where}：位置超出画板，已移动到 (${x}, ${y})`);
    }
    if (avoidOverlap) {
      const placed = findFreeBox({ x, y, w, h }, shapePlacementOk);
      x = placed.x;
      y = placed.y;
    }
    const stroke = resolveColor(
      op.color,
      kind === "rect" ? DEFAULT_COLORS.rect : DEFAULT_COLORS.ellipse,
      where,
    );
    const transparentBg =
      kind === "ellipse" && (mode === "qa" || stroke.toLowerCase() === RED_PEN_COLOR);
    const backgroundColor = transparentBg
      ? "transparent"
      : tintWithWhite(stroke, mode === "qa" ? 0.1 : 0.12);
    const coachId = allocateCoachId(op.id, where);
    const groupId = newGroupId();
    const rawLabel = typeof op.text === "string" && op.text.trim() !== "" ? op.text : undefined;
    const shapeEl = {
      ...makeBaseElement(newExcalidrawId(), kind === "rect" ? "rectangle" : "ellipse", {
        x,
        y,
        width: w,
        height: h,
        strokeColor: stroke,
        backgroundColor,
        strokeWidth: 2,
        roughness: 1,
        opacity: 100,
        groupIds: [groupId],
        locked: true,
      }),
      roundness: kind === "rect" ? { type: 3 } : null,
      customData: makeCustomData(coachId, "shape", rawLabel !== undefined ? { label: rawLabel } : {}),
    } as unknown as ExcalidrawElement;
    newElements.push(shapeEl);
    nodes.set(coachId, {
      id: coachId,
      source,
      kind,
      mainElements: [shapeEl],
      box: { x, y, w, h },
    });
    registerOccupied({ x, y, w, h }, "shape");
    if (rawLabel !== undefined) {
      const fitted = fitShapeLabel(rawLabel, w, h, kind === "rect" ? 26 : 24);
      const labelColor = mode === "qa" ? RED_PEN_COLOR : readableInk(stroke);
      if (!fitted) {
        // Thin bars (e.g. a 24px-tall "segment" strip) can never fit text
        // inside; label them from the outside instead of dropping the label.
        const side = layoutText(rawLabel, 20, 180);
        let sx = x + w + 8;
        let sy = Math.round(y + (h - side.height) / 2);
        if (sx + side.width > BOARD_WIDTH - 8) sx = x - 8 - side.width;
        if (sx < 8) {
          sx = Math.round(x + (w - side.width) / 2);
          sy = y - 6 - side.height;
        }
        if (sy < 8) sy = y + h + 6;
        sx = Math.round(clamp(sx, 8, Math.max(8, BOARD_WIDTH - 8 - side.width)));
        sy = Math.round(clamp(sy, 8, Math.max(8, BOARD_HEIGHT - 8 - side.height)));
        warnings.push(`${where}：图形太矮放不下标签，已标在图形外侧`);
        const sideEl = buildTextElement({
          coachId,
          part: "label",
          x: sx,
          y: sy,
          layout: side,
          color: labelColor,
          align: "left",
          groupId,
          label: rawLabel,
        });
        newElements.push(sideEl as unknown as ExcalidrawElement);
        return;
      }
      const lx = Math.round(x + (w - fitted.width) / 2);
      const ly = Math.round(y + (h - fitted.height) / 2);
      const labelEl = buildTextElement({
        coachId,
        part: "label",
        x: lx,
        y: ly,
        layout: fitted,
        color: labelColor,
        align: "center",
        groupId,
        label: rawLabel,
      });
      newElements.push(labelEl as unknown as ExcalidrawElement);
    }
  };

  const handleText = (op: AnyElement, where: string) => {
    if (!isFiniteNumber(op.x) || !isFiniteNumber(op.y)) {
      warnings.push(`${where}：坐标必须是有限数字，已丢弃`);
      return;
    }
    if (typeof op.text !== "string" || op.text.trim() === "") {
      warnings.push(`${where}：文本为空，已丢弃`);
      return;
    }
    const fs = clamp(Math.round(isFiniteNumber(op.fontSize) ? op.fontSize : 22), 12, 40);
    let layout = layoutText(op.text, fs, 520);
    if (layout.height > BOARD_HEIGHT) {
      const maxLines = Math.max(1, Math.floor((BOARD_HEIGHT - 2) / (fs * TEXT_LINE_HEIGHT)));
      const kept = layout.lines.slice(0, maxLines);
      kept[kept.length - 1] = ellipsizeLine(kept[kept.length - 1], fs, 520, true);
      layout = layoutFromLines(kept, fs);
      warnings.push(`${where}：文本过长，已截断为 ${maxLines} 行`);
    }
    let x = op.x;
    let y = op.y;
    if (x < 0) x = 0;
    if (y < 0) y = 0;
    if (x + layout.width > BOARD_WIDTH) x = Math.max(0, BOARD_WIDTH - layout.width);
    if (y + layout.height > BOARD_HEIGHT) y = Math.max(0, BOARD_HEIGHT - layout.height);
    if (x !== op.x || y !== op.y) {
      warnings.push(`${where}：文本超出画板，已移回画板内`);
    }
    x = Math.round(x);
    y = Math.round(y);
    if (avoidOverlap) {
      const placed = findFreeBox(
        { x, y, w: layout.width, h: layout.height },
        textPlacementOk,
      );
      x = Math.round(placed.x);
      y = Math.round(placed.y);
    }
    const color = resolveColor(op.color, DEFAULT_COLORS.text, where);
    const coachId = allocateCoachId(op.id, where);
    const groupId = newGroupId();
    const textEl = buildTextElement({
      coachId,
      part: "shape",
      x,
      y,
      layout,
      color,
      align: "left",
      groupId,
      label: op.text,
    }) as unknown as ExcalidrawElement;
    newElements.push(textEl);
    nodes.set(coachId, {
      id: coachId,
      source,
      kind: "text",
      mainElements: [textEl],
      box: { x, y, w: layout.width, h: layout.height },
    });
    registerOccupied({ x, y, w: layout.width, h: layout.height }, "text");
  };

  const handleArrow = (op: AnyElement, where: string) => {
    const fromRaw = typeof op.from === "string" ? op.from.trim() : "";
    const toRaw = typeof op.to === "string" ? op.to.trim() : "";
    if (!fromRaw || !toRaw) {
      warnings.push(`${where}：缺少 from / to，已丢弃`);
      return;
    }
    if (fromRaw === toRaw) {
      warnings.push(`${where}：起点与终点相同（"${fromRaw}"），已丢弃`);
      return;
    }
    const fromNode = nodes.get(fromRaw);
    if (!fromNode || !fromNode.box) {
      warnings.push(`${where}：找不到起点 "${fromRaw}"，已丢弃`);
      return;
    }
    const toNode = nodes.get(toRaw);
    if (!toNode || !toNode.box) {
      warnings.push(`${where}：找不到终点 "${toRaw}"，已丢弃`);
      return;
    }
    const color = resolveColor(op.color, DEFAULT_COLORS.arrow, where);
    const cFrom = boxCenter(fromNode.box);
    const cTo = boxCenter(toNode.box);
    const dx = cTo.x - cFrom.x;
    const dy = cTo.y - cFrom.y;
    const centerDist = Math.hypot(dx, dy);
    if (centerDist < 1e-6) {
      warnings.push(`${where}：起止图形重叠，无法连线，已丢弃`);
      return;
    }
    const ux = dx / centerDist;
    const uy = dy / centerDist;
    const gap = 6;
    const pFrom = borderPoint(fromNode.box, cFrom, cTo);
    const pTo = borderPoint(toNode.box, cTo, cFrom);
    let sx = pFrom.x + ux * gap;
    let sy = pFrom.y + uy * gap;
    let ex = pTo.x - ux * gap;
    let ey = pTo.y - uy * gap;
    const lenBeforeClamp = Math.hypot(ex - sx, ey - sy);
    if (lenBeforeClamp < 12) {
      warnings.push(`${where}：两端距离过近（${round2(lenBeforeClamp)}px），已丢弃`);
      return;
    }
    sx = clamp(sx, 0, BOARD_WIDTH);
    sy = clamp(sy, 0, BOARD_HEIGHT);
    ex = clamp(ex, 0, BOARD_WIDTH);
    ey = clamp(ey, 0, BOARD_HEIGHT);
    if (Math.hypot(ex - sx, ey - sy) < 12) {
      warnings.push(`${where}：两端距离过近，已丢弃`);
      return;
    }
    const coachId = allocateCoachId(op.id, where);
    const groupId = newGroupId();
    const minX = Math.min(sx, ex);
    const minY = Math.min(sy, ey);
    const width = Math.abs(ex - sx);
    const height = Math.abs(ey - sy);
    const rawLabel = typeof op.text === "string" && op.text.trim() !== "" ? op.text : undefined;
    const x = round2(minX);
    const y = round2(minY);
    const arrowEl = {
      ...makeBaseElement(newExcalidrawId(), "arrow", {
        x,
        y,
        width: round2(width),
        height: round2(height),
        strokeColor: color,
        backgroundColor: "transparent",
        strokeWidth: 2,
        roughness: 1,
        opacity: 100,
        groupIds: [groupId],
        locked: true,
      }),
      roundness: null,
      points: [
        [round2(sx - minX), round2(sy - minY)],
        [round2(ex - minX), round2(ey - minY)],
      ],
      lastCommittedPoint: null,
      startBinding: null,
      endBinding: null,
      startArrowhead: null,
      endArrowhead: "triangle",
      elbowed: false,
      customData: makeCustomData(coachId, "arrow", {
        from: fromNode.id,
        to: toNode.id,
        ...(rawLabel !== undefined ? { label: rawLabel } : {}),
      }),
    } as unknown as ExcalidrawElement;
    newElements.push(arrowEl);
    nodes.set(coachId, {
      id: coachId,
      source,
      kind: "arrow",
      mainElements: [arrowEl],
      box: { x: minX, y: minY, w: width, h: height },
      from: fromNode.id,
      to: toNode.id,
    });
    if (rawLabel !== undefined) {
      const fs = 17;
      const layout = layoutText(rawLabel, fs, 220);
      const midX = (sx + ex) / 2;
      let lx = midX - layout.width / 2;
      let ly = Math.min(sy, ey) - 10 - layout.height;
      if (ly < 4) ly = Math.max(sy, ey) + 10;
      if (ly + layout.height > BOARD_HEIGHT - 4) {
        ly = Math.max(4, BOARD_HEIGHT - 4 - layout.height);
      }
      lx = clamp(lx, 4, Math.max(4, BOARD_WIDTH - 4 - layout.width));
      ly = clamp(ly, 4, Math.max(4, BOARD_HEIGHT - 4 - layout.height));
      const labelColor = mode === "qa" ? RED_PEN_COLOR : readableInk(color);
      const labelEl = buildTextElement({
        coachId,
        part: "label",
        x: Math.round(lx),
        y: Math.round(ly),
        layout,
        color: labelColor,
        align: "center",
        groupId,
        label: rawLabel,
      });
      newElements.push(labelEl as unknown as ExcalidrawElement);
    }
  };

  /* ---------------------------------------------------------------- */
  /* Process ops                                                       */
  /* ---------------------------------------------------------------- */

  const rawOps: unknown[] =
    turn && typeof turn === "object" && Array.isArray((turn as AnyElement).ops)
      ? ((turn as AnyElement).ops as unknown[])
      : [];
  if (!turn || typeof turn !== "object" || !Array.isArray((turn as AnyElement).ops)) {
    warnings.push("turn.ops 缺失或格式错误，已按空操作处理");
  }

  for (let i = 0; i < rawOps.length; i++) {
    const op = rawOps[i] as AnyElement | null | undefined;
    if (!op || typeof op !== "object") {
      warnings.push(`操作 #${i + 1} 不是对象，已忽略`);
      continue;
    }
    const type = op.type;
    const typeLabel = typeof type === "string" ? type : "?";
    const idLabel = typeof op.id === "string" && op.id.trim() ? ` "${op.id.trim()}"` : "";
    const where = `操作 #${i + 1}（${typeLabel}${idLabel}）`;
    switch (type) {
      case "erase":
        handleErase(op, where);
        break;
      case "add_rect":
        handleShape(op, "rect", where);
        break;
      case "add_ellipse":
        handleShape(op, "ellipse", where);
        break;
      case "add_text":
        handleText(op, where);
        break;
      case "add_arrow":
        handleArrow(op, where);
        break;
      default:
        warnings.push(`未知操作类型 ${JSON.stringify(type)}，已忽略`);
    }
  }

  /* ---------------------------------------------------------------- */
  /* Assemble output                                                   */
  /* ---------------------------------------------------------------- */

  const isErased = (el: ExcalidrawElement): boolean => {
    if (removedElementIds.has(asAny(el).id)) return true;
    if (sourceOf(el) === SOURCE_USER_RED) return false;
    const cd = cdOf(el);
    if (!cd) return false;
    if (typeof cd.coachId === "string" && erasedCoachIds.has(cd.coachId)) return true;
    if (typeof cd.from === "string" && erasedCoachIds.has(cd.from)) return true;
    if (typeof cd.to === "string" && erasedCoachIds.has(cd.to)) return true;
    return false;
  };

  const out: ExcalidrawElement[] = [];
  for (const el of elements) if (!isErased(el)) out.push(el);
  for (const el of newElements) if (!isErased(el)) out.push(el);

  return { elements: out, warnings };
}

/* ------------------------------------------------------------------ */
/* Read-only helpers                                                   */
/* ------------------------------------------------------------------ */

function truncateText(raw: string, max = 30): string {
  const cleaned = raw.replace(/\s+/g, " ").trim();
  return Array.from(cleaned).slice(0, max).join("");
}

export function summarizeBoard(elements: readonly ExcalidrawElement[]): BoardItem[] {
  const items: BoardItem[] = [];
  if (!Array.isArray(elements)) return items;
  let redBox: Box | null = null;
  let redCount = 0;

  for (const el of elements) {
    if (!el || typeof el !== "object" || isDeletedElement(el)) continue;
    const raw = asAny(el);
    const src = sourceOf(el) ?? "";
    if (src === SOURCE_USER_RED) {
      const b = elementBBox(el);
      if (b) {
        redBox = redBox ? unionBox(redBox, b) : b;
        redCount += 1;
      }
      continue;
    }
    if (src !== SOURCE_COACH && src !== SOURCE_QA) continue;
    const cd = cdOf(el);
    if (!cd) continue;
    const part = cd.part;
    if (part !== undefined && part !== null && part !== "shape" && part !== "arrow") continue;
    const b = elementBBox(el);
    if (!b) continue;

    const item: BoardItem = {
      id: typeof cd.coachId === "string" && cd.coachId ? cd.coachId : String(raw.id ?? ""),
      type: kindOfElement(el),
      x: Math.round(b.x),
      y: Math.round(b.y),
      w: Math.round(b.w),
      h: Math.round(b.h),
    };
    const rawText =
      typeof cd.label === "string" && cd.label.trim() !== ""
        ? cd.label
        : raw.type === "text" && typeof raw.text === "string"
          ? raw.text
          : "";
    const text = truncateText(rawText);
    if (text) item.text = text;
    if (typeof raw.strokeColor === "string") item.color = raw.strokeColor;
    items.push(item);
  }

  if (redBox && redCount > 0) {
    items.push({
      id: "red-pen",
      type: "draw",
      x: Math.round(redBox.x),
      y: Math.round(redBox.y),
      w: Math.round(redBox.w),
      h: Math.round(redBox.h),
    });
  }
  return items;
}

export function getRedMarkContext(elements: readonly ExcalidrawElement[]): RedMarkContext | null {
  if (!Array.isArray(elements)) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const ids: string[] = [];
  for (const el of elements) {
    if (!el || typeof el !== "object" || isDeletedElement(el)) continue;
    if (sourceOf(el) !== SOURCE_USER_RED) continue;
    const b = elementBBox(el);
    if (!b) continue;
    minX = Math.min(minX, b.x);
    minY = Math.min(minY, b.y);
    maxX = Math.max(maxX, b.x + b.w);
    maxY = Math.max(maxY, b.y + b.h);
    const id = asAny(el).id;
    if (typeof id === "string") ids.push(id);
  }
  if (!Number.isFinite(minX) || ids.length === 0) return null;
  const pad = 8;
  const left = clamp(Math.floor(minX - pad), 0, BOARD_WIDTH);
  const top = clamp(Math.floor(minY - pad), 0, BOARD_HEIGHT);
  const right = clamp(Math.ceil(maxX + pad), 0, BOARD_WIDTH);
  const bottom = clamp(Math.ceil(maxY + pad), 0, BOARD_HEIGHT);
  return {
    x: left,
    y: top,
    w: Math.max(0, right - left),
    h: Math.max(0, bottom - top),
    ids,
    strokes: ids.length,
  };
}

export function removeQaElements(elements: readonly ExcalidrawElement[]): ExcalidrawElement[] {
  return cloneElements(Array.isArray(elements) ? elements : []).filter(
    (el) => el && typeof el === "object" && sourceOf(el) !== SOURCE_QA,
  );
}

export function clearUserRedMarks(elements: readonly ExcalidrawElement[]): ExcalidrawElement[] {
  return cloneElements(Array.isArray(elements) ? elements : []).filter(
    (el) => el && typeof el === "object" && sourceOf(el) !== SOURCE_USER_RED,
  );
}

export function dimElements(
  elements: readonly ExcalidrawElement[],
  opacity: number = DEFAULT_DIM_OPACITY,
): ExcalidrawElement[] {
  const value = clamp(num(opacity, DEFAULT_DIM_OPACITY), 0, 100);
  const cloned = cloneElements(Array.isArray(elements) ? elements : []);
  for (const el of cloned) {
    if (!el || typeof el !== "object") continue;
    if (isDeletedElement(el)) continue;
    asAny(el).opacity = value;
  }
  return cloned;
}
