/**
 * ChalkStep coach protocol: tolerant JSON extraction, strict validation and a
 * last-resort repair pass. All geometry lives in the logical 1000 × 600 board.
 */
import {
  BOARD_HEIGHT,
  BOARD_WIDTH,
  MAX_OPS,
  MAX_SAY_LENGTH,
  type AddArrowOp,
  type AddEllipseOp,
  type AddRectOp,
  type AddTextOp,
  type CoachOp,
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

function tryParseJson(text: string): ParseAttempt {
  try {
    return { ok: true, value: JSON.parse(text) as unknown };
  } catch {
    return { ok: false };
  }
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

/**
 * Scans for the first balanced `{...}` (string and escape aware) that parses
 * as JSON. A stray `{` in prose only costs one failed attempt; the scan then
 * resumes right after it so the real object is still found.
 */
function scanBalancedObject(text: string): unknown | null {
  let searchFrom = 0;
  while (searchFrom < text.length) {
    const start = text.indexOf("{", searchFrom);
    if (start === -1) return null;
    let depth = 0;
    let inString = false;
    let escaped = false;
    let closedAt = -1;
    for (let i = start; i < text.length; i++) {
      const ch = text[i];
      if (inString) {
        if (escaped) escaped = false;
        else if (ch === "\\") escaped = true;
        else if (ch === '"') inString = false;
        continue;
      }
      if (ch === '"') inString = true;
      else if (ch === "{") depth++;
      else if (ch === "}") {
        depth--;
        if (depth === 0) {
          closedAt = i;
          break;
        }
      }
    }
    if (closedAt !== -1) {
      const attempt = tryParseJson(text.slice(start, closedAt + 1));
      if (attempt.ok && isUsefulJson(attempt.value)) return attempt.value;
    }
    searchFrom = start + 1;
  }
  return null;
}

/**
 * Extracts the JSON value a model tried to send, tolerating code fences,
 * chatter before/after, and braces inside strings. Returns null on failure.
 */
export function extractJsonValue(raw: string): unknown | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // 1. The whole reply is already JSON.
  const whole = tryParseJson(trimmed);
  if (whole.ok && isUsefulJson(whole.value)) return whole.value;

  // 2. Fenced blocks (```json ... ``` or plain ``` ... ```).
  for (const body of fencedBodies(raw)) {
    const inner = body.trim();
    if (!inner) continue;
    const fenced = tryParseJson(inner);
    if (fenced.ok && isUsefulJson(fenced.value)) return fenced.value;
    const scanned = scanBalancedObject(inner);
    if (scanned !== null) return scanned;
  }

  // 3. First balanced {...} anywhere in the text.
  return scanBalancedObject(raw);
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

function normalizeOp(raw: unknown, index: number): OpOutcome {
  const issues: string[] = [];
  const warnings: string[] = [];
  const label = `第 ${index} 个操作`;

  if (!isRecord(raw)) {
    issues.push(`${label}不是 JSON 对象`);
    return { op: null, issues, warnings };
  }

  const type = raw.type;
  if (
    type !== "add_rect" &&
    type !== "add_ellipse" &&
    type !== "add_arrow" &&
    type !== "add_text" &&
    type !== "erase"
  ) {
    issues.push(`${label}的 type ${typeof type === "string" && type ? `「${type}」` : "缺失"}无法识别`);
    return { op: null, issues, warnings };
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
      const parsed = toFiniteNumber(raw[key]);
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
    const rawW = nums.w as number;
    const rawH = nums.h as number;
    if (rawW <= 0 || rawH <= 0) {
      issues.push(`${label}（${type}）的宽高必须大于 0`);
      return { op: null, issues, warnings };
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
    let numeric = true;
    const rawX = toFiniteNumber(raw.x);
    const rawY = toFiniteNumber(raw.y);
    if (rawX === null) {
      issues.push(`${label}（add_text）的 x 不是有效数字`);
      numeric = false;
    }
    if (rawY === null) {
      issues.push(`${label}（add_text）的 y 不是有效数字`);
      numeric = false;
    }
    const text = readText(raw.text, "text", true, label, issues, warnings);
    if (!numeric || rawX === null || rawY === null || text === undefined) {
      return { op: null, issues, warnings };
    }

    const x = clamp(round2(rawX), 0, BOARD_WIDTH);
    const y = clamp(round2(rawY), 0, BOARD_HEIGHT);
    if (Math.abs(x - rawX) > 0.005 || Math.abs(y - rawY) > 0.005) {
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
  const rawOps = raw.ops;
  if (!Array.isArray(rawOps)) {
    const message = rawOps === undefined ? "缺少 ops 字段" : "ops 必须是数组";
    if (mode === "strict") errors.push(message);
    else warnings.push(message);
  } else {
    if (rawOps.length > MAX_OPS) {
      const message = `ops 最多 ${MAX_OPS} 个操作（当前 ${rawOps.length} 个）`;
      if (mode === "strict") errors.push(message);
      else warnings.push(`${message}，只保留前 ${MAX_OPS} 个`);
    }
    if (rawOps.length === 0 && !allowEmptyOps) {
      const message = "ops 不能为空，至少需要 1 个操作";
      if (mode === "strict") errors.push(message);
      else warnings.push(message);
    }
    // Strict mode already flags >2; coerce keeps scanning until two valid ops
    // are recovered (invalid ones are skipped, never allowed to eat a slot).
    const limit = mode === "strict" ? Math.min(rawOps.length, MAX_OPS) : rawOps.length;
    for (let i = 0; i < limit; i++) {
      if (ops.length >= MAX_OPS) break;
      const outcome = normalizeOp(rawOps[i], i + 1);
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
  const value = extractJsonValue(raw);
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return { ok: false, turn: null, errors: ["回复里找不到合法的 JSON 对象"], warnings: [] };
  }
  const outcome = normalizeTurn(value, options, "strict");
  if (outcome.errors.length > 0 || !outcome.turn) {
    return {
      ok: false,
      turn: null,
      errors: outcome.errors.length > 0 ? outcome.errors : ["回复不符合教练协议"],
      warnings: outcome.warnings,
    };
  }
  return { ok: true, turn: outcome.turn, errors: [], warnings: outcome.warnings };
}

/**
 * Last-resort repair: never throws. Returns null when no usable turn can be
 * recovered (e.g. missing/empty say, or no valid ops left).
 */
export function coerceCoachTurn(raw: unknown, options: ParseCoachOptions = {}): CoachTurn | null {
  try {
    let value: unknown = raw;
    if (typeof raw === "string") value = extractJsonValue(raw);
    if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
    return normalizeTurn(value, options, "coerce").turn;
  } catch {
    return null;
  }
}
