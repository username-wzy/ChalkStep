/**
 * ChalkStep coach protocol: tolerant JSON extraction, strict validation and a
 * last-resort repair pass. All geometry lives in the logical 1000 × 600 board.
 */
import {
  BOARD_HEIGHT,
  BOARD_WIDTH,
  MAX_OPS,
  MAX_PLAN_STEPS,
  MAX_SAY_LENGTH,
  MIN_PLAN_STEPS,
  type AddArrowOp,
  type AddEllipseOp,
  type AddRectOp,
  type AddTextOp,
  type CoachOp,
  type CoachPlan,
  type CoachStep,
  type CoachTurn,
  type EraseOp,
} from "./types";

export interface ParseCoachOptions {
  mode?: "main" | "qa";
  allowEmptyOps?: boolean;
}

export interface ParseCoachResult {
  ok: boolean;
  turn: CoachTurn | null;
  errors: string[];
  warnings: string[];
}

export class CoachProtocolError extends Error {
  errors: string[];
  raw: string;

  constructor(message: string, errors: string[] = [], raw = "") {
    super(message);
    this.name = "CoachProtocolError";
    this.errors = errors;
    this.raw = raw;
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

/* ------------------------------------------------------------------ */
/* Tunables                                                            */
/* ------------------------------------------------------------------ */

const MAX_TEXT_LENGTH = 80;
const MAX_STAGE_LENGTH = 8;
const MAX_TITLE_LENGTH = 16;
const MIN_SHAPE_W = 20;
const MIN_SHAPE_H = 20;
const MIN_FONT_SIZE = 12;
const MAX_FONT_SIZE = 64;
const MAX_ID_LENGTH = 24;
const HEX_COLOR_RE = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/;
const SAY_BREAK_CHARS = "。！？!?；;，,、：:";
const TRAILING_SOFT_PUNCT_RE = /[，,、；;：:\s]+$/u;

/* ------------------------------------------------------------------ */
/* Extraction                                                          */
/* ------------------------------------------------------------------ */

type ParseAttempt = { ok: true; value: unknown } | { ok: false };

/**
 * Best-effort clean-up for the common ways LLMs break JSON: trailing commas,
 * raw newlines inside strings, full-width structural punctuation and stray
 * comments. Only applied after a plain JSON.parse attempt fails.
 */
function repairLooseJson(input: string): string {
  const text = input.replace(/^\uFEFF/, "").replace(/[\u200B\uFEFF]/g, "");
  let out = "";
  let inString = false;
  let escaped = false;
  let fullWidthString = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (escaped) {
        out += ch;
        escaped = false;
        continue;
      }
      if (ch === "\\") {
        out += ch;
        escaped = true;
        continue;
      }
      if (ch === '"' || (fullWidthString && ch === "”")) {
        inString = false;
        fullWidthString = false;
        out += '"';
        continue;
      }
      if (ch === "\n") {
        out += "\\n";
        continue;
      }
      if (ch === "\r") {
        out += "\\r";
        continue;
      }
      if (ch === "\t") {
        out += "\\t";
        continue;
      }
      if (ch === "\u2028" || ch === "\u2029") {
        out += "\\n";
        continue;
      }
      if (ch.charCodeAt(0) < 0x20) continue;
      out += ch;
      continue;
    }

    // Outside a string: normalise full-width structural punctuation.
    let c = ch;
    if (c === "，") c = ",";
    else if (c === "：") c = ":";
    else if (c === "｛") c = "{";
    else if (c === "｝") c = "}";
    else if (c === "［") c = "[";
    else if (c === "］") c = "]";
    else if (c === "“" || c === "”") c = '"';

    if (c === "/" && (text[i + 1] === "/" || text[i + 1] === "*")) {
      if (text[i + 1] === "/") {
        while (i < text.length && text[i] !== "\n") i++;
      } else {
        const commentEnd = text.indexOf("*/", i + 2);
        i = commentEnd === -1 ? text.length : commentEnd + 1;
      }
      continue;
    }
    if (c === '"') {
      inString = true;
      fullWidthString = ch === "“" || ch === "”";
      out += c;
      continue;
    }
    if (c === ",") {
      // Drop trailing commas right before a closing bracket or brace.
      let j = i + 1;
      while (j < text.length && /\s/.test(text[j])) j++;
      const next = text[j];
      if (next === "]" || next === "}" || next === "］" || next === "｝") continue;
      out += c;
      continue;
    }
    out += c;
  }
  return out;
}

function tryParseJson(text: string): ParseAttempt {
  try {
    return { ok: true, value: JSON.parse(text) as unknown };
  } catch {
    // Fall through to the lenient pass below.
  }
  const repaired = repairLooseJson(text);
  if (repaired !== text) {
    try {
      return { ok: true, value: JSON.parse(repaired) as unknown };
    } catch {
      // Give up below.
    }
  }
  return { ok: false };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isUsefulJson(value: unknown): boolean {
  return typeof value === "object" && value !== null;
}

/** Returns the body of every triple-backtick fenced block in the text. */
function fencedBodies(raw: string): string[] {
  const bodies: string[] = [];
  const re = /```[ \t]*([A-Za-z0-9_-]*)[ \t]*\r?\n?([\s\S]*?)```/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(raw)) !== null) {
    bodies.push(match[2] ?? "");
  }
  return bodies;
}

/** Index of the bracket closing the container at `start`, or -1 if unbalanced. */
function findBalancedEnd(text: string, start: number): number {
  const stack: string[] = [];
  let inString = false;
  let escaped = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
    } else if (ch === "{" || ch === "[") {
      stack.push(ch === "{" ? "}" : "]");
    } else if (ch === "}" || ch === "]") {
      if (stack.pop() !== ch) return -1;
      if (stack.length === 0) return i;
    }
  }
  return -1;
}

/**
 * Scans for every balanced `{...}` / `[...]` that parses as JSON. Unbalanced
 * or non-JSON braces from prose only cost one failed attempt: the scan
 * resumes right after the opening bracket so the real object is still found.
 */
function scanBalancedValues(text: string): unknown[] {
  const values: unknown[] = [];
  let searchFrom = 0;
  while (searchFrom < text.length && values.length < 60) {
    const nextObj = text.indexOf("{", searchFrom);
    const nextArr = text.indexOf("[", searchFrom);
    let start: number;
    if (nextObj === -1) start = nextArr;
    else if (nextArr === -1) start = nextObj;
    else start = Math.min(nextObj, nextArr);
    if (start === -1) break;
    const end = findBalancedEnd(text, start);
    if (end !== -1) {
      const attempt = tryParseJson(text.slice(start, end + 1));
      if (attempt.ok && isUsefulJson(attempt.value)) values.push(attempt.value);
    }
    searchFrom = start + 1;
  }
  return values;
}

/**
 * Salvages a plan cut off mid-JSON (typically max_tokens truncation): keeps
 * every complete step object inside `"steps": [...]` and ignores the broken
 * tail. Returns null when no complete step can be recovered.
 */
function salvagePartialPlan(raw: string): Record<string, unknown> | null {
  const sources = [raw, ...fencedBodies(raw)];
  for (const source of sources) {
    const match = /"(?:steps|turns)"\s*:\s*\[/.exec(source);
    if (!match) continue;
    const start = match.index + match[0].length;
    const steps: unknown[] = [];
    let i = start;
    while (i < source.length) {
      while (i < source.length && /[\s,]/.test(source[i])) i++;
      if (i >= source.length || source[i] === "]") break;
      if (source[i] !== "{") break;
      const end = findBalancedEnd(source, i);
      if (end === -1) break;
      const attempt = tryParseJson(source.slice(i, end + 1));
      if (attempt.ok && isRecord(attempt.value)) steps.push(attempt.value);
      i = end + 1;
    }
    if (steps.length === 0) continue;
    let title: string | undefined;
    const titleMatch = /"title"\s*:\s*"((?:[^"\\]|\\.)*)"/.exec(source.slice(0, match.index));
    if (titleMatch) {
      const attempt = tryParseJson(`"${titleMatch[1]}"`);
      if (attempt.ok && typeof attempt.value === "string") title = attempt.value;
    }
    return title ? { title, steps } : { steps };
  }
  return null;
}

/** Every JSON value the model might have meant, in priority order. */
function extractJsonCandidates(raw: string): unknown[] {
  if (typeof raw !== "string") return [];
  const source = raw.replace(/^\uFEFF/, "");
  if (!source.trim()) return [];
  const values: unknown[] = [];
  const push = (value: unknown) => {
    if (isUsefulJson(value)) values.push(value);
  };

  // 1. The whole reply is already JSON.
  const whole = tryParseJson(source.trim());
  if (whole.ok) {
    push(whole.value);
    // A bare array is either a plan variant or garbage; never treat its
    // elements as standalone candidate objects.
    if (Array.isArray(whole.value)) return values;
  }

  // 2. Fenced blocks: parse the body itself, then scan inside it.
  for (const body of fencedBodies(source)) {
    const inner = body.replace(/^\uFEFF/, "").trim();
    if (!inner) continue;
    const fenced = tryParseJson(inner);
    if (fenced.ok) push(fenced.value);
    else for (const value of scanBalancedValues(inner)) push(value);
  }

  // 3. Balanced {...} / [...] anywhere in the text.
  for (const value of scanBalancedValues(source)) push(value);

  // 4. A plan cut off mid-JSON: keep the complete step objects.
  const salvaged = salvagePartialPlan(source);
  if (salvaged) push(salvaged);

  return values;
}

/**
 * Extracts the JSON value a model tried to send, tolerating code fences,
 * chatter before/after, braces inside strings and minor JSON syntax slips.
 * Returns the first object found, or null on failure.
 */
export function extractJsonValue(raw: string): unknown | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.replace(/^\uFEFF/, "").trim();
  if (!trimmed) return null;
  const whole = tryParseJson(trimmed);
  if (whole.ok && isUsefulJson(whole.value) && isRecord(whole.value)) return whole.value;
  for (const value of extractJsonCandidates(raw)) {
    if (isRecord(value)) return value;
  }
  return null;
}

/* ------------------------------------------------------------------ */
/* Small helpers                                                       */
/* ------------------------------------------------------------------ */

function countChars(text: string): number {
  return Array.from(text).length;
}

function sliceChars(text: string, max: number): string {
  return Array.from(text).slice(0, max).join("");
}

function clamp(value: number, min: number, max: number): number {
  if (max < min) return min;
  return Math.min(max, Math.max(min, value));
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function toFiniteNumber(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return null;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

/** Trims an over-long subtitle to `max` code points, preferring a punctuation break. */
function truncateSay(say: string, max: number): string {
  const chars = Array.from(say);
  if (chars.length <= max) return say;
  const head = chars.slice(0, max);
  let cut = max;
  const floor = Math.max(1, Math.floor(max / 2));
  for (let i = max - 1; i >= floor; i--) {
    if (SAY_BREAK_CHARS.includes(head[i])) {
      cut = i + 1;
      break;
    }
  }
  let out = head.slice(0, cut).join("").replace(TRAILING_SOFT_PUNCT_RE, "");
  if (!out) out = head.join("").trim();
  return out;
}

function readId(raw: Record<string, unknown>): string | undefined {
  if (typeof raw.id !== "string") return undefined;
  const cleaned = raw.id.replace(/[^A-Za-z0-9_-]/g, "").slice(0, MAX_ID_LENGTH);
  return cleaned || undefined;
}

function readColor(value: unknown, label: string, warnings: string[]): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value === "string") {
    const normalized = value.trim().toLowerCase();
    if (HEX_COLOR_RE.test(normalized)) return normalized;
  }
  warnings.push(`${label}的颜色不合法（只接受 3 或 6 位十六进制），已忽略`);
  return undefined;
}

function readText(
  value: unknown,
  field: string,
  required: boolean,
  label: string,
  issues: string[],
  warnings: string[],
): string | undefined {
  if (value === undefined || value === null) {
    if (required) issues.push(`${label}缺少 ${field}`);
    return undefined;
  }
  if (typeof value !== "string") {
    if (required) issues.push(`${label}的 ${field} 必须是字符串`);
    else warnings.push(`${label}的 ${field} 不是字符串，已忽略`);
    return undefined;
  }
  const trimmed = value.trim();
  if (!trimmed) {
    if (required) issues.push(`${label}的 ${field} 不能为空`);
    return undefined;
  }
  if (countChars(trimmed) > MAX_TEXT_LENGTH) {
    warnings.push(`${label}的 ${field} 超过 ${MAX_TEXT_LENGTH} 字，已截断`);
    return sliceChars(trimmed, MAX_TEXT_LENGTH).trim();
  }
  return trimmed;
}

/* ------------------------------------------------------------------ */
/* Op normalisation                                                    */
/* ------------------------------------------------------------------ */

interface OpOutcome {
  op: CoachOp | null;
  issues: string[];
  warnings: string[];
}

type OpType = CoachOp["type"];

const OP_TYPE_ALIASES: Record<string, OpType> = {
  add_rect: "add_rect",
  add_rectangle: "add_rect",
  rect: "add_rect",
  rectangle: "add_rect",
  box: "add_rect",
  add_ellipse: "add_ellipse",
  ellipse: "add_ellipse",
  circle: "add_ellipse",
  oval: "add_ellipse",
  add_arrow: "add_arrow",
  arrow: "add_arrow",
  add_text: "add_text",
  text: "add_text",
  label: "add_text",
  erase: "erase",
  delete: "erase",
  remove: "erase",
};

function canonicalOpType(value: unknown): OpType | null {
  if (typeof value !== "string") return null;
  return OP_TYPE_ALIASES[value.trim().toLowerCase()] ?? null;
}

function normalizeOp(raw: unknown, index: number, mode: NormalizeMode): OpOutcome {
  const issues: string[] = [];
  const warnings: string[] = [];
  const label = `第 ${index} 个操作`;

  if (!isRecord(raw)) {
    issues.push(`${label}不是 JSON 对象`);
    return { op: null, issues, warnings };
  }

  const rawType = raw.type;
  const type = canonicalOpType(rawType);
  if (!type) {
    issues.push(`${label}的 type ${typeof rawType === "string" && rawType ? `「${rawType}」` : "缺失"}无法识别`);
    return { op: null, issues, warnings };
  }
  if (rawType !== type) {
    warnings.push(`${label}的 type「${String(rawType)}」已按 ${type} 处理`);
  }

  if (type === "add_rect" || type === "add_ellipse") {
    let numeric = true;
    const nums: { x: number | null; y: number | null; w: number | null; h: number | null } = {
      x: null,
      y: null,
      w: null,
      h: null,
    };
    for (const key of ["x", "y", "w", "h"] as const) {
      let value = raw[key];
      if ((value === undefined || value === null) && key === "w" && raw.width !== undefined) {
        value = raw.width;
        warnings.push(`${label}（${type}）缺少 w，已按 width 处理`);
      }
      if ((value === undefined || value === null) && key === "h" && raw.height !== undefined) {
        value = raw.height;
        warnings.push(`${label}（${type}）缺少 h，已按 height 处理`);
      }
      const parsed = toFiniteNumber(value);
      if (parsed === null) {
        issues.push(`${label}（${type}）的 ${key} 不是有效数字`);
        numeric = false;
      } else {
        nums[key] = parsed;
      }
    }
    if (!numeric) return { op: null, issues, warnings };

    const rawX = nums.x as number;
    const rawY = nums.y as number;
    let rawW = nums.w as number;
    let rawH = nums.h as number;
    if (rawW <= 0 || rawH <= 0) {
      if (mode === "coerce" && rawW < 0 && rawH < 0) {
        rawW = Math.abs(rawW);
        rawH = Math.abs(rawH);
        warnings.push(`${label}（${type}）的宽高为负，已取绝对值`);
      } else {
        issues.push(`${label}（${type}）的宽高必须大于 0`);
        return { op: null, issues, warnings };
      }
    }

    const w = clamp(round2(rawW), MIN_SHAPE_W, BOARD_WIDTH);
    const h = clamp(round2(rawH), MIN_SHAPE_H, BOARD_HEIGHT);
    const x = clamp(round2(rawX), 0, BOARD_WIDTH - w);
    const y = clamp(round2(rawY), 0, BOARD_HEIGHT - h);
    if (
      Math.abs(w - rawW) > 0.005 ||
      Math.abs(h - rawH) > 0.005 ||
      Math.abs(x - rawX) > 0.005 ||
      Math.abs(y - rawY) > 0.005
    ) {
      warnings.push(`${label}（${type}）超出画板或尺寸过小，已收进安全范围`);
    }

    const id = readId(raw);
    const text = readText(raw.text, "text", false, label, issues, warnings);
    const color = readColor(raw.color, label, warnings);
    const extras = {
      ...(id ? { id } : {}),
      ...(text ? { text } : {}),
      ...(color ? { color } : {}),
    };
    const op: AddRectOp | AddEllipseOp =
      type === "add_rect"
        ? { type: "add_rect", ...extras, x, y, w, h }
        : { type: "add_ellipse", ...extras, x, y, w, h };
    return { op, issues, warnings };
  }

  if (type === "add_arrow") {
    const from = typeof raw.from === "string" ? raw.from.trim() : "";
    const to = typeof raw.to === "string" ? raw.to.trim() : "";
    if (!from) issues.push(`${label}（add_arrow）缺少 from 或 from 不是非空字符串`);
    if (!to) issues.push(`${label}（add_arrow）缺少 to 或 to 不是非空字符串`);
    if (!from || !to) return { op: null, issues, warnings };

    const id = readId(raw);
    const text = readText(raw.text, "text", false, label, issues, warnings);
    const color = readColor(raw.color, label, warnings);
    const op: AddArrowOp = {
      type: "add_arrow",
      ...(id ? { id } : {}),
      from,
      to,
      ...(text ? { text } : {}),
      ...(color ? { color } : {}),
    };
    return { op, issues, warnings };
  }

  if (type === "add_text") {
    const rawX = toFiniteNumber(raw.x);
    const rawY = toFiniteNumber(raw.y);
    if (mode === "strict") {
      if (rawX === null) issues.push(`${label}（add_text）的 x 不是有效数字`);
      if (rawY === null) issues.push(`${label}（add_text）的 y 不是有效数字`);
    } else {
      if (rawX === null) warnings.push(`${label}（add_text）缺少有效的 x，已放到默认位置`);
      if (rawY === null) warnings.push(`${label}（add_text）缺少有效的 y，已放到默认位置`);
    }
    const text = readText(raw.text, "text", true, label, issues, warnings);
    if (text === undefined) return { op: null, issues, warnings };
    if (mode === "strict" && (rawX === null || rawY === null)) {
      return { op: null, issues, warnings };
    }

    const actualX = rawX ?? 80;
    const actualY = rawY ?? 80;
    const x = clamp(round2(actualX), 0, BOARD_WIDTH);
    const y = clamp(round2(actualY), 0, BOARD_HEIGHT);
    if (Math.abs(x - actualX) > 0.005 || Math.abs(y - actualY) > 0.005) {
      warnings.push(`${label}（add_text）超出画板，已收进安全范围`);
    }

    const id = readId(raw);
    const color = readColor(raw.color, label, warnings);
    let fontSize: number | undefined;
    if (raw.fontSize !== undefined && raw.fontSize !== null) {
      const parsed = toFiniteNumber(raw.fontSize);
      if (parsed === null) warnings.push(`${label}的 fontSize 不是数字，已忽略`);
      else fontSize = clamp(Math.round(parsed), MIN_FONT_SIZE, MAX_FONT_SIZE);
    }

    const op: AddTextOp = {
      type: "add_text",
      ...(id ? { id } : {}),
      x,
      y,
      text,
      ...(color ? { color } : {}),
      ...(fontSize !== undefined ? { fontSize } : {}),
    };
    return { op, issues, warnings };
  }

  // erase: allowed in both modes. During QA the adapter only removes
  // coach/QA elements from the temporary branch view and never touches the
  // user's red pen or the saved main-line frames.
  const ids: string[] = [];
  const collect = (value: unknown) => {
    if (typeof value !== "string") return;
    const trimmed = value.trim();
    if (trimmed && !ids.includes(trimmed)) ids.push(trimmed);
  };
  if (Array.isArray(raw.ids)) {
    for (const item of raw.ids) collect(item);
  } else if (typeof raw.ids === "string") {
    collect(raw.ids);
  }
  if (typeof raw.id === "string") collect(raw.id);
  if (ids.length === 0) {
    issues.push(`${label}（erase）至少需要 1 个要擦除的 id`);
    return { op: null, issues, warnings };
  }
  const op: EraseOp = { type: "erase", ids };
  return { op, issues, warnings };
}

/* ------------------------------------------------------------------ */
/* Turn normalisation                                                  */
/* ------------------------------------------------------------------ */

type NormalizeMode = "strict" | "coerce";

interface NormalizeOutcome {
  turn: CoachTurn | null;
  errors: string[];
  warnings: string[];
}

function normalizeTurn(raw: unknown, options: ParseCoachOptions, mode: NormalizeMode): NormalizeOutcome {
  const errors: string[] = [];
  const warnings: string[] = [];
  const allowEmptyOps = options.allowEmptyOps === true;
  const qa = options.mode === "qa";
  // QA annotations stay surgical: at most 2 red marks per answer.
  const maxOps = qa ? 2 : MAX_OPS;

  if (!isRecord(raw)) {
    return { turn: null, errors: ["回复不是一个 JSON 对象"], warnings };
  }

  // --- say ---------------------------------------------------------
  let say = "";
  if (typeof raw.say !== "string") {
    if (mode === "strict") errors.push("缺少 say 字段，或 say 不是字符串");
  } else {
    const trimmed = mode === "coerce" ? raw.say.trim().replace(/\s+/g, " ") : raw.say.trim();
    const length = countChars(trimmed);
    if (length === 0) {
      if (mode === "strict") errors.push("say 不能为空");
    } else if (length > MAX_SAY_LENGTH) {
      if (mode === "strict") {
        errors.push(`say 超过 ${MAX_SAY_LENGTH} 字（当前 ${length} 字）`);
      } else {
        say = truncateSay(trimmed, MAX_SAY_LENGTH);
        warnings.push(`say 超过 ${MAX_SAY_LENGTH} 字，已截断`);
      }
    } else {
      say = trimmed;
    }
  }

  // --- ops ---------------------------------------------------------
  const ops: CoachOp[] = [];
  const opsIsArray = Array.isArray(raw.ops);
  const opsIsSingle = !opsIsArray && isRecord(raw.ops) && mode === "coerce";
  if (!opsIsArray && !opsIsSingle) {
    const message = raw.ops === undefined ? "缺少 ops 字段" : "ops 必须是数组";
    if (mode === "strict") errors.push(message);
    else warnings.push(message);
  } else {
    let rawOps: unknown[];
    if (opsIsSingle) {
      warnings.push("ops 不是数组，已按单个操作处理");
      rawOps = [raw.ops];
    } else {
      rawOps = raw.ops as unknown[];
    }
    if (rawOps.length > maxOps) {
      const message = `ops 最多 ${maxOps} 个操作（当前 ${rawOps.length} 个）`;
      if (mode === "strict") errors.push(message);
      else warnings.push(`${message}，只保留前 ${maxOps} 个`);
    }
    if (rawOps.length === 0 && !allowEmptyOps) {
      const message = "ops 不能为空，至少需要 1 个操作";
      if (mode === "strict") errors.push(message);
      else warnings.push(message);
    }
    // Strict mode already flags over-limit ops; coerce keeps scanning until
    // maxOps valid ops are recovered (invalid ones are skipped, never eating a slot).
    const limit = mode === "strict" ? Math.min(rawOps.length, maxOps) : rawOps.length;
    for (let i = 0; i < limit; i++) {
      if (ops.length >= maxOps) break;
      const outcome = normalizeOp(rawOps[i], i + 1, mode);
      warnings.push(...outcome.warnings);
      if (outcome.issues.length > 0) {
        if (mode === "strict") errors.push(...outcome.issues);
        else warnings.push(...outcome.issues);
      }
      if (outcome.op) ops.push(outcome.op);
    }
  }

  // --- stage / title / done ----------------------------------------
  const readShortLabel = (value: unknown, field: "stage" | "title", max: number): string | undefined => {
    if (value === undefined || value === null) return undefined;
    if (typeof value !== "string") {
      warnings.push(`${field} 不是字符串，已忽略`);
      return undefined;
    }
    const trimmed = value.trim().replace(/\s+/g, " ");
    if (!trimmed) return undefined;
    if (countChars(trimmed) > max) {
      warnings.push(`${field} 超过 ${max} 字，已截断`);
      return sliceChars(trimmed, max).trim();
    }
    return trimmed;
  };
  const stage = readShortLabel(raw.stage, "stage", MAX_STAGE_LENGTH);
  const title = readShortLabel(raw.title, "title", MAX_TITLE_LENGTH);

  let done = false;
  if (raw.done === true) {
    if (qa) warnings.push("答疑回合不应输出 done，已忽略");
    else done = true;
  }

  // --- verdict -----------------------------------------------------
  if (mode === "coerce") {
    if (!say) return { turn: null, errors: [], warnings };
    if (ops.length === 0 && !allowEmptyOps) return { turn: null, errors: [], warnings };
  } else if (errors.length > 0) {
    return { turn: null, errors, warnings };
  }

  const turn: CoachTurn = { say, ops };
  if (stage) turn.stage = stage;
  if (title) turn.title = title;
  if (done) turn.done = true;
  return { turn, errors: [], warnings };
}

/* ------------------------------------------------------------------ */
/* Public API                                                          */
/* ------------------------------------------------------------------ */

/**
 * Strict protocol check. Any protocol error yields `ok: false`; geometry
 * clamps and cosmetic fixes only produce warnings and still succeed.
 */
export function parseCoachReply(raw: string, options: ParseCoachOptions = {}): ParseCoachResult {
  if (typeof raw !== "string" || !raw.trim()) {
    return { ok: false, turn: null, errors: ["模型没有返回任何内容"], warnings: [] };
  }
  const candidates = extractJsonCandidates(raw);
  let sawObject = false;
  let firstErrors: string[] = [];
  for (const candidate of candidates) {
    if (!isRecord(candidate)) continue;
    sawObject = true;
    const outcome = normalizeTurn(candidate, options, "strict");
    if (outcome.errors.length === 0 && outcome.turn) {
      return { ok: true, turn: outcome.turn, errors: [], warnings: outcome.warnings };
    }
    if (firstErrors.length === 0) {
      firstErrors = outcome.errors.length > 0 ? outcome.errors : ["回复不符合教练协议"];
    }
  }
  if (!sawObject) {
    return { ok: false, turn: null, errors: ["回复里找不到合法的 JSON 对象"], warnings: [] };
  }
  return { ok: false, turn: null, errors: firstErrors, warnings: [] };
}

/**
 * Last-resort repair: never throws. Returns null when no usable turn can be
 * recovered (e.g. missing/empty say, or no valid ops left).
 */
export function coerceCoachTurn(raw: unknown, options: ParseCoachOptions = {}): CoachTurn | null {
  try {
    const candidates = typeof raw === "string" ? extractJsonCandidates(raw) : [raw];
    for (const candidate of candidates) {
      if (!isRecord(candidate)) continue;
      const turn = normalizeTurn(candidate, options, "coerce").turn;
      if (turn) return turn;
    }
    return null;
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ */
/* Full lesson plan & revision                                          */
/* ------------------------------------------------------------------ */

export interface ParseCoachPlanOptions {
  /** Defaults to MIN_PLAN_STEPS (4); revisions pass 1. */
  minSteps?: number;
  /** Defaults to MAX_PLAN_STEPS (10). */
  maxSteps?: number;
}

export interface ParseCoachPlanResult {
  ok: boolean;
  plan: CoachPlan | null;
  errors: string[];
  warnings: string[];
}

function clampInt(value: unknown, fallback: number, min: number, max: number): number {
  const n = typeof value === "number" && Number.isFinite(value) ? Math.trunc(value) : fallback;
  return Math.min(max, Math.max(min, n));
}

function normalizePlan(
  raw: unknown,
  options: ParseCoachPlanOptions,
  mode: NormalizeMode,
): { plan: CoachPlan | null; errors: string[]; warnings: string[] } {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (!isRecord(raw)) return { plan: null, errors: ["整份讲解不是一个 JSON 对象"], warnings };

  const minSteps = clampInt(options.minSteps, MIN_PLAN_STEPS, 1, MAX_PLAN_STEPS);
  const maxSteps = clampInt(options.maxSteps, MAX_PLAN_STEPS, minSteps, MAX_PLAN_STEPS);

  // --- title (optional) ---------------------------------------------
  let title: string | undefined;
  if (raw.title !== undefined && raw.title !== null) {
    if (typeof raw.title !== "string") {
      if (mode === "strict") errors.push("title 不是字符串");
      else warnings.push("title 不是字符串，已忽略");
    } else {
      const trimmed = raw.title.trim().replace(/\s+/g, " ");
      if (trimmed) {
        const length = countChars(trimmed);
        if (length > MAX_TITLE_LENGTH) {
          if (mode === "strict") {
            errors.push(`title 超过 ${MAX_TITLE_LENGTH} 字（当前 ${length} 字）`);
          } else {
            title = sliceChars(trimmed, MAX_TITLE_LENGTH).trim();
            warnings.push(`title 超过 ${MAX_TITLE_LENGTH} 字，已截断`);
          }
        } else {
          title = trimmed;
        }
      }
    }
  }

  // --- steps ----------------------------------------------------------
  const rawSteps = raw.steps;
  if (!Array.isArray(rawSteps)) {
    const message = rawSteps === undefined ? "缺少 steps 字段" : "steps 必须是数组";
    if (mode === "strict") return { plan: null, errors: [...errors, message], warnings };
    return { plan: null, errors: [], warnings: [...warnings, message] };
  }

  if (mode === "strict") {
    if (rawSteps.length < minSteps) errors.push(`steps 至少需要 ${minSteps} 步（当前 ${rawSteps.length} 步）`);
    if (rawSteps.length > maxSteps) errors.push(`steps 最多 ${maxSteps} 步（当前 ${rawSteps.length} 步）`);
  } else if (rawSteps.length > maxSteps) {
    warnings.push(`steps 超过 ${maxSteps} 步，只保留前 ${maxSteps} 步`);
  }
  if (rawSteps.length === 0) {
    if (mode === "strict") {
      return { plan: null, errors: errors.length > 0 ? errors : ["steps 不能为空"], warnings };
    }
    return { plan: null, errors: [], warnings: [...warnings, "steps 为空"] };
  }

  const steps: CoachStep[] = [];
  const limit = mode === "strict" ? Math.min(rawSteps.length, maxSteps) : rawSteps.length;
  for (let i = 0; i < limit; i++) {
    if (steps.length >= maxSteps) break;
    const rawStep = rawSteps[i];
    const label = `第 ${i + 1} 步`;
    const outcome = normalizeTurn(rawStep, {}, mode);
    for (const warning of outcome.warnings) warnings.push(`${label}：${warning}`);
    if (outcome.errors.length > 0) {
      const tagged = outcome.errors.map((message) => `${label}：${message}`);
      if (mode === "strict") errors.push(...tagged);
      else warnings.push(...tagged);
    }
    if (outcome.turn) {
      const step: CoachStep = { say: outcome.turn.say, ops: outcome.turn.ops };
      if (outcome.turn.stage) step.stage = outcome.turn.stage;
      steps.push(step);
    } else if (mode === "coerce") {
      warnings.push(`${label}无效，已跳过`);
    }
  }

  // --- done flags: only the very last step carries done: true --------
  if (mode === "strict") {
    const lastIndex = rawSteps.length - 1;
    for (let i = 0; i < rawSteps.length; i++) {
      const rawStep = rawSteps[i];
      if (i < lastIndex && isRecord(rawStep) && rawStep.done === true) {
        errors.push(`第 ${i + 1} 步不是最后一步，却带了 "done": true`);
      }
    }
    const last = rawSteps[lastIndex];
    if (!isRecord(last) || last.done !== true) errors.push('最后一步缺少 "done": true');
  }

  if (steps.length === 0) {
    if (mode === "strict") {
      return { plan: null, errors: errors.length > 0 ? errors : ["整份讲解没有可用步骤"], warnings };
    }
    return { plan: null, errors: [], warnings: [...warnings, "没有可用的步骤"] };
  }

  // In coerce mode (and for strict successes) keep done only on the tail.
  steps.forEach((step, index) => {
    if (index === steps.length - 1) step.done = true;
    else delete step.done;
  });

  if (mode === "coerce" && steps.length < minSteps) {
    return {
      plan: null,
      errors: [],
      warnings: [...warnings, `可用步骤只有 ${steps.length} 步，少于要求的 ${minSteps} 步`],
    };
  }

  if (mode === "strict" && errors.length > 0) return { plan: null, errors, warnings };

  const plan: CoachPlan = { steps };
  if (title) plan.title = title;
  return { plan, errors: [], warnings };
}

/** Normalises wrapped / bare-array plan variants before coercion. */
function toPlanShape(value: unknown): unknown {
  if (Array.isArray(value)) {
    if (
      value.length > 0 &&
      value.every((item) => isRecord(item) && ("say" in item || "ops" in item))
    ) {
      return { steps: value };
    }
    return value;
  }
  if (isRecord(value) && !Array.isArray(value.steps)) {
    for (const key of ["plan", "lesson", "data", "result"]) {
      const inner = value[key];
      if (isRecord(inner) && (Array.isArray(inner.steps) || isRecord(inner.steps))) {
        const merged: Record<string, unknown> = { ...inner };
        if (typeof value.title === "string" && typeof inner.title !== "string") merged.title = value.title;
        return merged;
      }
    }
  }
  return value;
}

/** Strict check for a full `{ title?, steps: [...] }` lesson plan. */
export function parseCoachPlan(raw: string, options: ParseCoachPlanOptions = {}): ParseCoachPlanResult {
  if (typeof raw !== "string" || !raw.trim()) {
    return { ok: false, plan: null, errors: ["模型没有返回任何内容"], warnings: [] };
  }
  const candidates = extractJsonCandidates(raw);
  let sawObject = false;
  let firstErrors: string[] = [];
  let stepsErrors: string[] | null = null;
  for (const candidate of candidates) {
    if (!isRecord(candidate)) continue;
    sawObject = true;
    const outcome = normalizePlan(candidate, options, "strict");
    if (outcome.errors.length === 0 && outcome.plan) {
      return { ok: true, plan: outcome.plan, errors: [], warnings: outcome.warnings };
    }
    if (firstErrors.length === 0) {
      firstErrors = outcome.errors.length > 0 ? outcome.errors : ["整份讲解不符合教练协议"];
    }
    if (Array.isArray(candidate.steps) && stepsErrors === null) {
      stepsErrors = outcome.errors.length > 0 ? outcome.errors : [];
    }
  }
  if (!sawObject) {
    return { ok: false, plan: null, errors: ["回复里找不到合法的 JSON 对象"], warnings: [] };
  }
  const errors = stepsErrors && stepsErrors.length > 0 ? stepsErrors : firstErrors;
  return {
    ok: false,
    plan: null,
    errors: errors.length > 0 ? errors : ["整份讲解不符合教练协议"],
    warnings: [],
  };
}

/**
 * Last-resort plan repair: never throws. Tolerates wrapped plans, bare step
 * arrays, truncated JSON and per-step issues; returns null when fewer than
 * `minSteps` usable steps can be recovered.
 */
export function coerceCoachPlan(raw: unknown, options: ParseCoachPlanOptions = {}): CoachPlan | null {
  try {
    const candidates = typeof raw === "string" ? extractJsonCandidates(raw) : [raw];
    for (const candidate of candidates) {
      const shaped = toPlanShape(candidate);
      if (!isRecord(shaped)) continue;
      const outcome = normalizePlan(shaped, options, "coerce");
      if (outcome.plan) return outcome.plan;
    }
    return null;
  } catch {
    return null;
  }
}
