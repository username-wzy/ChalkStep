/**
 * OpenAI-compatible chat client for the ChalkStep coach: settings validation,
 * one-shot repair retry, graceful degradation via coercion, timeout, abort
 * handling and lightweight browser-session diagnostics.
 *
 * Exports three structured requests:
 * - `requestCoachTurn`     single QA turn (max_tokens 700, 60s timeout)
 * - `requestCoachPlan`     whole lesson in one shot (max_tokens 4500, 120s)
 * - `requestCoachRevision` rewrite from the current step (max_tokens 4500, 120s)
 */
import type {
  ApiSettings,
  ChatMessage,
  CoachErrorKind,
  CoachPlan,
  CoachPlanRequestContext,
  CoachRequestContext,
  CoachRevisionRequestContext,
  CoachTurn,
} from "./types";
import {
  MAX_PLAN_STEPS,
  MAX_REVISION_STEPS,
  MIN_PLAN_STEPS,
  MIN_REVISION_STEPS,
} from "./types";
import {
  CoachProtocolError,
  coerceCoachPlan,
  coerceCoachTurn,
  parseCoachPlan,
  parseCoachReply,
} from "./protocol";
import { buildCoachMessages, buildPlanMessages, buildRevisionMessages } from "./prompt";

const DEFAULT_TURN_TIMEOUT_MS = 60_000;
const DEFAULT_PLAN_TIMEOUT_MS = 120_000;
const TURN_MAX_TOKENS = 700;
const PLAN_MAX_TOKENS = 4500;
const MAX_DETAIL_LENGTH = 300;
const MAX_RETRY_RAW_LENGTH = 2000;
const MAX_LOG_ENTRIES = 40;
const MAX_LOG_RAW_LENGTH = 600;

/* ------------------------------------------------------------------ */
/* Diagnostics                                                          */
/* ------------------------------------------------------------------ */

export interface CoachLogEntry {
  at: string;
  event: string;
  detail?: Record<string, unknown>;
}

const logEntries: CoachLogEntry[] = [];

function diagnosticsEnabled(): boolean {
  // Unit tests run in Node; browser sessions get the log in DevTools.
  return typeof window !== "undefined";
}

function logCoach(
  level: "info" | "warn" | "error",
  event: string,
  detail?: Record<string, unknown>,
): void {
  if (!diagnosticsEnabled()) return;
  const entry: CoachLogEntry = {
    at: new Date().toISOString(),
    event,
    ...(detail ? { detail } : {}),
  };
  logEntries.push(entry);
  if (logEntries.length > MAX_LOG_ENTRIES) logEntries.shift();
  const prefix = `[ChalkStep] ${event}`;
  if (level === "error") console.error(prefix, detail ?? "");
  else if (level === "warn") console.warn(prefix, detail ?? "");
  else console.info(prefix, detail ?? "");
}

/** Recent request diagnostics, newest last (also mirrored to the console). */
export function getCoachLog(): CoachLogEntry[] {
  return logEntries.map((entry) => ({
    ...entry,
    ...(entry.detail ? { detail: { ...entry.detail } } : {}),
  }));
}

export class CoachApiError extends Error {
  kind: CoachErrorKind;
  status?: number;
  detail?: string;

  constructor(kind: CoachErrorKind, message: string, opts: { status?: number; detail?: string } = {}) {
    super(message);
    this.name = "CoachApiError";
    this.kind = kind;
    this.status = opts.status;
    this.detail = opts.detail;
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

/* ------------------------------------------------------------------ */
/* Settings                                                             */
/* ------------------------------------------------------------------ */

/**
 * Normalises a base URL into an OpenAI-compatible chat completions endpoint.
 * Trailing slashes are dropped; a URL already ending in `/chat/completions`
 * is used as-is, anything else gets `/chat/completions` appended.
 */
export function resolveChatEndpoint(baseUrl: string): string {
  const trimmed = typeof baseUrl === "string" ? baseUrl.trim().replace(/\/+$/, "") : "";
  if (!trimmed) return "";
  if (/\/chat\/completions$/i.test(trimmed)) return trimmed;
  return `${trimmed}/chat/completions`;
}

function isLoopbackHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return host === "localhost" || host === "127.0.0.1" || host === "[::1]" || host === "::1";
}

interface ResolvedConfig {
  endpoint: string;
  apiKey: string;
  model: string;
}

function resolveConfig(settings: ApiSettings): ResolvedConfig {
  const baseUrl = typeof settings?.baseUrl === "string" ? settings.baseUrl.trim() : "";
  const model = typeof settings?.model === "string" ? settings.model.trim() : "";
  const apiKey = typeof settings?.apiKey === "string" ? settings.apiKey.trim() : "";

  if (!baseUrl) throw new CoachApiError("config", "还没有填写模型服务地址");

  let url: URL;
  try {
    url = new URL(baseUrl);
  } catch {
    throw new CoachApiError("config", "模型服务地址不是合法的 URL");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new CoachApiError("config", "模型服务地址必须以 http:// 或 https:// 开头");
  }
  if (!model) throw new CoachApiError("config", "还没有填写模型名称");
  if (!apiKey && !isLoopbackHost(url.hostname)) {
    throw new CoachApiError("config", "还没有填写 API Key（只有本机地址可以留空）");
  }

  return { endpoint: resolveChatEndpoint(baseUrl), apiKey, model };
}

/* ------------------------------------------------------------------ */
/* Response helpers                                                     */
/* ------------------------------------------------------------------ */

function truncateChars(text: string, max: number): string {
  const chars = Array.from(text);
  if (chars.length <= max) return text;
  return chars.slice(0, max).join("");
}

function snippetOf(text: string, max: number): string {
  return truncateChars(text.trim(), max);
}

/** Pulls the assistant text out of an OpenAI-compatible response payload. */
function extractContent(payload: unknown): string | null {
  if (typeof payload !== "object" || payload === null) return null;
  const choices = (payload as { choices?: unknown }).choices;
  if (!Array.isArray(choices) || choices.length === 0) return null;
  const first = choices[0] as {
    message?: { content?: unknown; reasoning_content?: unknown; reasoning?: unknown };
  } | null | undefined;
  const message = first?.message;
  const content = message?.content;
  let text: string | null = null;
  if (typeof content === "string") {
    text = content;
  } else if (Array.isArray(content)) {
    const pieces: string[] = [];
    for (const part of content) {
      if (typeof part === "string") {
        pieces.push(part);
      } else if (part && typeof part === "object") {
        const piece = part as { text?: unknown; type?: unknown };
        if (typeof piece.text === "string" && piece.type !== "image_url") pieces.push(piece.text);
      }
    }
    text = pieces.join("");
  }
  if (text !== null && text.trim()) return text;
  // Some reasoning models / relays leave `content` empty and put the only
  // text in `reasoning_content`. Only fall back when content gave us nothing.
  const reasoning = message?.reasoning_content ?? message?.reasoning;
  if (typeof reasoning === "string" && reasoning.trim()) return reasoning;
  return text;
}

function extractFinishReason(payload: unknown): string | undefined {
  if (typeof payload !== "object" || payload === null) return undefined;
  const choices = (payload as { choices?: unknown }).choices;
  if (!Array.isArray(choices) || choices.length === 0) return undefined;
  const first = choices[0] as { finish_reason?: unknown } | null | undefined;
  return typeof first?.finish_reason === "string" ? first.finish_reason : undefined;
}

function buildHttpError(status: number, rawBody: string): CoachApiError {
  const detail = snippetOf(rawBody, MAX_DETAIL_LENGTH);
  const opts: { status: number; detail?: string } = detail ? { status, detail } : { status };
  if (status === 401 || status === 403) {
    return new CoachApiError("auth", `API Key 不对或没有权限（HTTP ${status}）`, opts);
  }
  if (status === 429) {
    return new CoachApiError("rate", `请求太频繁或额度用完（HTTP ${status}）`, opts);
  }
  if (status === 404) {
    return new CoachApiError("config", `模型或接口地址不对（HTTP ${status}）`, opts);
  }
  if (status >= 400 && status < 500) {
    return new CoachApiError("config", `模型服务拒绝了这次请求（HTTP ${status}）`, opts);
  }
  return new CoachApiError("server", `模型服务暂时出错（HTTP ${status}）`, opts);
}

function errorList(errors: string[]): string {
  return errors.length > 0
    ? errors.map((message, index) => `${index + 1}. ${message}`).join("\n")
    : "1. 回复不符合教练协议";
}

function buildTurnRepairInstruction(errors: string[], mode: "main" | "qa"): string {
  const rules =
    mode === "qa"
      ? "say 必填且 ≤40 字；ops 为 1~2 个合法操作，全部用 #e03131，可 erase 自己多余的批注，不要输出 done。"
      : "say 必填且 ≤40 字；ops 为 1~2 个合法操作。";
  return [
    "你上一条回复没有通过协议校验，问题：",
    errorList(errors),
    `请只返回修正后的 JSON 对象，不要解释，不要 Markdown 代码块，也不要重复原回复。${rules}`,
  ].join("\n");
}

function buildPlanRepairInstruction(errors: string[], kind: "plan" | "revision"): string {
  const hygiene =
    "JSON 必须严格合法：不要尾逗号、不要注释、ops 必须是数组；字符串里的换行写成 \\n；不要 Markdown 代码块、不要解释，也不要重复原回复。";
  const rules =
    kind === "plan"
      ? `只返回修正后的 JSON 对象 {"title":"…","steps":[…]}：steps 4~10 步（若上次被截断，宁可写 5~6 步）；每步 say ≤40 字（含标点）、ops 为 1~2 个合法操作；只有最后一步带 "done": true。${hygiene}`
      : `只返回修正后的 JSON 对象 {"title":"…","steps":[…]}：steps 1~10 步，第 1 个替换步就是当前步；每步 say ≤40 字（含标点）、ops 为 1~2 个合法操作；不要擦 board 上已有的元素；只有最后一步带 "done": true。${hygiene}`;
  return [
    "你上一条回复没有通过协议校验，问题：",
    errorList(errors),
    rules,
  ].join("\n");
}

/* ------------------------------------------------------------------ */
/* Structured request engine                                            */
/* ------------------------------------------------------------------ */

type RequestKind = "turn" | "plan" | "revision";

interface ParsedResult<T> {
  ok: boolean;
  value: T | null;
  errors: string[];
}

interface StructuredRequest<T> {
  kind: RequestKind;
  mode: "main" | "qa";
  settings: ApiSettings;
  messages: ChatMessage[];
  maxTokens: number;
  timeoutMs: number;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
  parse: (raw: string) => ParsedResult<T>;
  coerce: (raw: string) => T | null;
  repairInstruction: (errors: string[]) => string;
  protocolMessage: string;
  /** Try local coercion before spending a repair request (used by plans). */
  preferCoerceFirst?: boolean;
}

interface StructuredArgs {
  settings: ApiSettings;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

function resolveTimeout(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? Math.max(1, value) : fallback;
}

async function runStructured<T>(request: StructuredRequest<T>): Promise<T> {
  const {
    kind,
    mode,
    settings,
    messages: baseMessages,
    maxTokens,
    timeoutMs,
    signal,
    fetchImpl,
    parse,
    coerce,
    repairInstruction,
    protocolMessage,
    preferCoerceFirst = false,
  } = request;

  const config = resolveConfig(settings);

  const doFetch: typeof fetch | undefined =
    fetchImpl ?? (typeof fetch === "function" ? fetch : undefined);
  if (!doFetch) throw new CoachApiError("network", "当前环境不支持网络请求");
  if (signal?.aborted) throw new CoachApiError("aborted", "已取消本次请求");

  const controller = new AbortController();
  let timedOut = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onExternalAbort: (() => void) | undefined;

  const abortPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      timedOut = true;
      reject(new CoachApiError("timeout", "教练想了太久，请求超时"));
      controller.abort();
    }, timeoutMs);
    if (signal) {
      onExternalAbort = () => {
        reject(new CoachApiError("aborted", "已取消本次请求"));
        controller.abort();
      };
      if (signal.aborted) onExternalAbort();
      else signal.addEventListener("abort", onExternalAbort, { once: true });
    }
  });
  // The race below always observes this promise; this only guards odd timings.
  void abortPromise.catch(() => {});

  const translateFetchError = (error: unknown): CoachApiError => {
    if (error instanceof CoachApiError) return error;
    if (timedOut) return new CoachApiError("timeout", "教练想了太久，请求超时");
    if (signal?.aborted || controller.signal.aborted) {
      return new CoachApiError("aborted", "已取消本次请求");
    }
    const detail = error instanceof Error ? error.message : typeof error === "string" ? error : "";
    return new CoachApiError(
      "network",
      "连不上模型服务，请检查地址、网络或跨域限制",
      detail ? { detail: snippetOf(detail, MAX_DETAIL_LENGTH) } : {},
    );
  };

  const callCompletion = async (
    messages: ChatMessage[],
  ): Promise<{ raw: string; status: number; finishReason?: string }> => {
    const body = {
      model: config.model,
      messages,
      temperature: 0.6,
      max_tokens: maxTokens,
      stream: false,
    };
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (config.apiKey) headers.Authorization = `Bearer ${config.apiKey}`;

    let response: Response;
    try {
      response = await doFetch(config.endpoint, {
        method: "POST",
        headers,
        body: JSON.stringify(body),
        signal: controller.signal,
      });
    } catch (error) {
      throw translateFetchError(error);
    }

    if (!response.ok) {
      let rawBody = "";
      try {
        rawBody = await response.text();
      } catch {
        rawBody = "";
      }
      logCoach("error", "模型服务返回 HTTP 错误", {
        kind,
        status: response.status,
        body: snippetOf(rawBody, MAX_LOG_RAW_LENGTH),
      });
      throw buildHttpError(response.status, rawBody);
    }

    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      logCoach("error", "模型服务返回的不是 JSON", { kind, status: response.status });
      throw new CoachApiError("protocol", "模型服务返回的不是合法 JSON", { status: response.status });
    }
    const content = extractContent(payload);
    if (content === null || !content.trim()) {
      logCoach("error", "模型服务没有返回 choices[0].message.content", {
        kind,
        status: response.status,
        body: snippetOf(JSON.stringify(payload), MAX_LOG_RAW_LENGTH),
      });
      throw new CoachApiError("protocol", "模型服务没有返回 choices[0].message.content", {
        status: response.status,
      });
    }
    const finishReason = extractFinishReason(payload);
    if (finishReason === "length") {
      logCoach("warn", "模型输出被 max_tokens 截断", { kind, maxTokens, finishReason });
    }
    return { raw: content, status: response.status, ...(finishReason ? { finishReason } : {}) };
  };

  const execute = async (): Promise<T> => {
    const first = await callCompletion(baseMessages);
    const firstParsed = parse(first.raw);
    if (firstParsed.ok && firstParsed.value !== null) return firstParsed.value;

    // A parseable reply with only minor rule slips (say a bit long, missing
    // trailing done, trailing commas, truncation) is repaired locally instead
    // of paying for a repair round-trip that may fail again.
    if (preferCoerceFirst) {
      const rescuedFirst = coerce(first.raw);
      if (rescuedFirst !== null) {
        logCoach("warn", "首轮回复有小问题，已本地兜底修复（未重试）", {
          kind,
          mode,
          errors: firstParsed.errors,
          finishReason: first.finishReason,
          raw: snippetOf(first.raw, MAX_LOG_RAW_LENGTH),
        });
        return rescuedFirst;
      }
    }

    logCoach("warn", "教练回复未通过校验，发起纠正重试", {
      kind,
      mode,
      errors: firstParsed.errors,
      finishReason: first.finishReason,
      truncated: first.finishReason === "length",
      raw: snippetOf(first.raw, MAX_LOG_RAW_LENGTH),
    });

    // One repair round-trip with the model's bad reply and the exact errors.
    const repairMessages: ChatMessage[] = [
      ...baseMessages,
      { role: "assistant", content: truncateChars(first.raw, MAX_RETRY_RAW_LENGTH) },
      { role: "user", content: repairInstruction(firstParsed.errors) },
    ];
    const second = await callCompletion(repairMessages);
    const secondParsed = parse(second.raw);
    if (secondParsed.ok && secondParsed.value !== null) return secondParsed.value;

    // Still not valid: try to salvage what the model actually sent.
    const rescued = coerce(second.raw);
    if (rescued !== null) {
      logCoach("warn", "纠正后仍不合规，已兜底修复", {
        kind,
        mode,
        errors: secondParsed.errors,
        finishReason: second.finishReason,
        raw: snippetOf(second.raw, MAX_LOG_RAW_LENGTH),
      });
      return rescued;
    }

    logCoach("error", "教练回复两次都不符合协议", {
      kind,
      mode,
      firstErrors: firstParsed.errors,
      secondErrors: secondParsed.errors,
      firstFinishReason: first.finishReason,
      secondFinishReason: second.finishReason,
      firstRaw: snippetOf(first.raw, MAX_LOG_RAW_LENGTH),
      secondRaw: snippetOf(second.raw, MAX_LOG_RAW_LENGTH),
    });

    const detailParts = [...(secondParsed.errors.length > 0 ? secondParsed.errors : firstParsed.errors)];
    if (first.finishReason === "length" || second.finishReason === "length") {
      detailParts.push("模型输出可能被 max_tokens 截断");
    }
    const detailText = detailParts.join("; ");
    const opts: { status: number; detail?: string } = { status: second.status };
    const detail = snippetOf(detailText, MAX_DETAIL_LENGTH);
    if (detail) opts.detail = detail;
    throw new CoachApiError("protocol", protocolMessage, opts);
  };

  try {
    return await Promise.race([execute(), abortPromise]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    if (signal && onExternalAbort) signal.removeEventListener("abort", onExternalAbort);
  }
}

/* ------------------------------------------------------------------ */
/* Public requests                                                      */
/* ------------------------------------------------------------------ */

export interface RequestCoachTurnArgs {
  settings: ApiSettings;
  context: CoachRequestContext;
  imageDataUrl?: string | null;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
  /** Timeout override (ms). Defaults to 60 000. */
  timeoutMs?: number;
}

/**
 * Asks the model for one QA / single coach turn and returns a validated
 * `CoachTurn`. A protocol violation triggers one repair round-trip; if the
 * repaired reply is still not strictly valid, `coerceCoachTurn` is used.
 */
export async function requestCoachTurn(args: RequestCoachTurnArgs): Promise<CoachTurn> {
  const { settings, context, imageDataUrl, signal, fetchImpl } = args;
  const timeoutMs = resolveTimeout(args.timeoutMs, DEFAULT_TURN_TIMEOUT_MS);
  resolveConfig(settings);
  if (!context || typeof context !== "object") {
    throw new CoachApiError("config", "缺少教练上下文");
  }
  const mode: "main" | "qa" = context.phase === "qa" ? "qa" : "main";
  const messages = buildCoachMessages(context, imageDataUrl ?? null);

  return runStructured<CoachTurn>({
    kind: "turn",
    mode,
    settings,
    messages,
    maxTokens: TURN_MAX_TOKENS,
    timeoutMs,
    signal,
    fetchImpl,
    parse: (raw) => {
      const result = parseCoachReply(raw, { mode });
      return { ok: result.ok, value: result.turn, errors: result.errors };
    },
    coerce: (raw) => coerceCoachTurn(raw, { mode }),
    repairInstruction: (errors) => buildTurnRepairInstruction(errors, mode),
    protocolMessage: "模型回复两次都不符合教练协议",
  });
}

export interface RequestCoachPlanArgs {
  settings: ApiSettings;
  context: CoachPlanRequestContext;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
  /** Timeout override (ms). Defaults to 120 000. */
  timeoutMs?: number;
}

/** Generates the whole lesson in one shot: title + 4~10 steps. */
export async function requestCoachPlan(args: RequestCoachPlanArgs): Promise<CoachPlan> {
  const { settings, context, signal, fetchImpl } = args;
  const timeoutMs = resolveTimeout(args.timeoutMs, DEFAULT_PLAN_TIMEOUT_MS);
  resolveConfig(settings);
  if (!context || typeof context !== "object") {
    throw new CoachApiError("config", "缺少题目");
  }
  const messages = buildPlanMessages(context);
  const options = { minSteps: MIN_PLAN_STEPS, maxSteps: MAX_PLAN_STEPS };

  return runStructured<CoachPlan>({
    kind: "plan",
    mode: "main",
    settings,
    messages,
    maxTokens: PLAN_MAX_TOKENS,
    timeoutMs,
    signal,
    fetchImpl,
    parse: (raw) => {
      const result = parseCoachPlan(raw, options);
      return { ok: result.ok, value: result.plan, errors: result.errors };
    },
    coerce: (raw) => coerceCoachPlan(raw, options),
    repairInstruction: (errors) => buildPlanRepairInstruction(errors, "plan"),
    protocolMessage: "整堂课两次都没通过协议校验",
    preferCoerceFirst: true,
  });
}

export interface RequestCoachRevisionArgs {
  settings: ApiSettings;
  context: CoachRevisionRequestContext;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
  /** Timeout override (ms). Defaults to 120 000. */
  timeoutMs?: number;
}

/** Rewrites the current step and everything after it: 1~10 replacement steps. */
export async function requestCoachRevision(args: RequestCoachRevisionArgs): Promise<CoachPlan> {
  const { settings, context, signal, fetchImpl } = args;
  const timeoutMs = resolveTimeout(args.timeoutMs, DEFAULT_PLAN_TIMEOUT_MS);
  resolveConfig(settings);
  if (!context || typeof context !== "object") {
    throw new CoachApiError("config", "缺少改写上下文");
  }
  const messages = buildRevisionMessages(context);
  const options = { minSteps: MIN_REVISION_STEPS, maxSteps: MAX_REVISION_STEPS };

  return runStructured<CoachPlan>({
    kind: "revision",
    mode: "main",
    settings,
    messages,
    maxTokens: PLAN_MAX_TOKENS,
    timeoutMs,
    signal,
    fetchImpl,
    parse: (raw) => {
      const result = parseCoachPlan(raw, options);
      return { ok: result.ok, value: result.plan, errors: result.errors };
    },
    coerce: (raw) => coerceCoachPlan(raw, options),
    repairInstruction: (errors) => buildPlanRepairInstruction(errors, "revision"),
    protocolMessage: "改写内容两次都没通过协议校验",
    preferCoerceFirst: true,
  });
}

/* ------------------------------------------------------------------ */
/* User-facing error copy                                               */
/* ------------------------------------------------------------------ */

const ERROR_MESSAGES: Record<CoachErrorKind, string> = {
  auth: "API Key 不对或没权限，去设置里检查一下",
  rate: "请求太频繁或额度用完，缓一下再试",
  network: "连不上模型服务，检查地址、网络或跨域限制",
  config: "模型配置不完整，先去「接入模型」填好",
  server: "模型服务暂时出错，稍后重试一次",
  protocol: "教练这回合没说合规，再重试一次看看",
  aborted: "已取消本次请求",
  timeout: "教练想了太久，重试一次看看",
};

/** Maps any coach failure to one short, safe Chinese hint for the UI. */
export function describeCoachError(error: unknown): string {
  if (error instanceof CoachProtocolError) return ERROR_MESSAGES.protocol;
  if (error instanceof CoachApiError) return ERROR_MESSAGES[error.kind] ?? ERROR_MESSAGES.protocol;
  if (error && typeof error === "object") {
    const candidate = error as { kind?: unknown; name?: unknown };
    if (
      typeof candidate.kind === "string" &&
      Object.prototype.hasOwnProperty.call(ERROR_MESSAGES, candidate.kind)
    ) {
      return ERROR_MESSAGES[candidate.kind as CoachErrorKind];
    }
    if (candidate.name === "AbortError") return ERROR_MESSAGES.aborted;
    if (candidate.name === "TimeoutError") return ERROR_MESSAGES.timeout;
  }
  return "出了点问题，稍后再试一次";
}
