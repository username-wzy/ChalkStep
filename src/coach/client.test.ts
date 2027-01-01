import { describe, expect, it, vi } from "vitest";
import {
  CoachApiError,
  describeCoachError,
  getCoachLog,
  requestCoachPlan,
  requestCoachRevision,
  requestCoachTurn,
  resolveChatEndpoint,
} from "./client";
import { CoachProtocolError } from "./protocol";
import { MAX_SAY_LENGTH } from "./types";
import type {
  ApiSettings,
  CoachErrorKind,
  CoachPlanRequestContext,
  CoachRequestContext,
  CoachRevisionRequestContext,
  CoachTurn,
} from "./types";

/* ------------------------------------------------------------------ */
/* Helpers                                                              */
/* ------------------------------------------------------------------ */

const REMOTE: ApiSettings = {
  baseUrl: "https://api.example.com/v1/",
  apiKey: "sk-test-123",
  model: "chalk-model",
  includeScreenshot: false,
};

const LOCAL: ApiSettings = {
  baseUrl: "http://localhost:11434/v1",
  apiKey: "",
  model: "qwen-local",
  includeScreenshot: false,
};

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function completion(content: unknown): Response {
  return jsonResponse({
    id: "chatcmpl-1",
    object: "chat.completion",
    choices: [{ index: 0, message: { role: "assistant", content } }],
  });
}

type FetchCall = [string, RequestInit];
type MockFetch = typeof fetch & { mock: { calls: FetchCall[] } };

function createFetch(...responses: Array<Response | Error | (() => Promise<Response>)>): MockFetch {
  const impl = vi.fn(async (_url: unknown, _init?: unknown): Promise<Response> => {
    const next = responses.shift();
    if (next === undefined) throw new Error("no more mocked responses");
    if (next instanceof Error) throw next;
    if (typeof next === "function") return next();
    return next;
  });
  return impl as unknown as MockFetch;
}

function makeCtx(overrides: Partial<CoachRequestContext> = {}): CoachRequestContext {
  return {
    phase: "main",
    problem: "两数之和",
    step: 1,
    board: { width: 1000, height: 600, elements: [] },
    recentSays: [],
    ...overrides,
  };
}

const RECT = { type: "add_rect", x: 100, y: 100, w: 160, h: 70 } as const;
const GOOD_TURN: CoachTurn = {
  say: "先看两个数相加。",
  ops: [{ ...RECT }],
  stage: "摆数据",
};

async function catchError(promise: Promise<unknown>): Promise<CoachApiError> {
  try {
    await promise;
  } catch (error) {
    return error as CoachApiError;
  }
  throw new Error("expected the promise to reject");
}

/* ------------------------------------------------------------------ */
/* resolveChatEndpoint                                                  */
/* ------------------------------------------------------------------ */

describe("resolveChatEndpoint", () => {
  it("appends /chat/completions to a base URL", () => {
    expect(resolveChatEndpoint("https://api.example.com/v1")).toBe(
      "https://api.example.com/v1/chat/completions",
    );
  });

  it("trims whitespace and trailing slashes", () => {
    expect(resolveChatEndpoint("  https://api.example.com/v1///  ")).toBe(
      "https://api.example.com/v1/chat/completions",
    );
    expect(resolveChatEndpoint("http://localhost:11434")).toBe(
      "http://localhost:11434/chat/completions",
    );
  });

  it("keeps URLs that already end in /chat/completions", () => {
    expect(resolveChatEndpoint("https://api.example.com/v1/chat/completions")).toBe(
      "https://api.example.com/v1/chat/completions",
    );
    expect(resolveChatEndpoint("https://api.example.com/v1/chat/completions/")).toBe(
      "https://api.example.com/v1/chat/completions",
    );
  });

  it("returns an empty string for blank input", () => {
    expect(resolveChatEndpoint("")).toBe("");
    expect(resolveChatEndpoint("   ")).toBe("");
  });
});

/* ------------------------------------------------------------------ */
/* Success paths                                                        */
/* ------------------------------------------------------------------ */

describe("requestCoachTurn success", () => {
  it("sends the OpenAI-compatible payload and returns the parsed turn", async () => {
    const fetchImpl = createFetch(completion(JSON.stringify(GOOD_TURN)));
    const result = await requestCoachTurn({ settings: REMOTE, context: makeCtx(), fetchImpl });

    expect(result).toEqual(GOOD_TURN);
    expect(fetchImpl.mock.calls).toHaveLength(1);

    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe("https://api.example.com/v1/chat/completions");
    expect(init.method).toBe("POST");

    const headers = init.headers as Record<string, string>;
    expect(headers["Content-Type"]).toBe("application/json");
    expect(headers.Authorization).toBe("Bearer sk-test-123");

    const body = JSON.parse(init.body as string) as Record<string, any>;
    expect(body.model).toBe("chalk-model");
    expect(body.temperature).toBe(0.6);
    expect(body.max_tokens).toBe(4000);
    expect(body.stream).toBe(false);
    expect(body).not.toHaveProperty("response_format");
    expect(Object.keys(body).sort()).toEqual(["max_tokens", "messages", "model", "stream", "temperature"]);
    expect(body.messages).toHaveLength(2);
    expect(body.messages[0].role).toBe("system");
    expect(body.messages[0].content).toContain("粉笔教练");
    expect(body.messages[1].role).toBe("user");
    expect(body.messages[1].content).toContain('"phase":"main"');
  });

  it("does not add Authorization when the key is empty on a local endpoint", async () => {
    for (const baseUrl of [
      "http://localhost:11434/v1",
      "http://127.0.0.1:8080/v1",
      "http://[::1]:11434/v1",
    ]) {
      const fetchImpl = createFetch(completion(JSON.stringify(GOOD_TURN)));
      const result = await requestCoachTurn({
        settings: { ...LOCAL, baseUrl },
        context: makeCtx(),
        fetchImpl,
      });
      expect(result).toEqual(GOOD_TURN);
      const [url, init] = fetchImpl.mock.calls[0];
      expect(url).toBe(resolveChatEndpoint(baseUrl));
      expect(init.headers as Record<string, string>).not.toHaveProperty("Authorization");
    }
  });

  it("parses a fenced reply without retrying", async () => {
    const fenced = "好的：\n```json\n" + JSON.stringify(GOOD_TURN) + "\n```\n";
    const fetchImpl = createFetch(completion(fenced));
    const result = await requestCoachTurn({ settings: REMOTE, context: makeCtx(), fetchImpl });
    expect(result).toEqual(GOOD_TURN);
    expect(fetchImpl.mock.calls).toHaveLength(1);
  });

  it("joins array content parts", async () => {
    const whole = JSON.stringify({
      say: "分片也能拼起来。",
      ops: [{ type: "add_text", x: 10, y: 10, text: "a", color: "#e03131" }],
    });
    const mid = Math.floor(whole.length / 2);
    const fetchImpl = createFetch(
      completion([
        { type: "text", text: whole.slice(0, mid) },
        { type: "text", text: whole.slice(mid) },
      ]),
    );
    const result = await requestCoachTurn({ settings: REMOTE, context: makeCtx(), fetchImpl });
    expect(result.say).toBe("分片也能拼起来。");
    expect(result.ops).toHaveLength(1);
  });

  it("attaches the QA screenshot as multimodal content", async () => {
    const fetchImpl = createFetch(completion(JSON.stringify(GOOD_TURN)));
    const ctx = makeCtx({
      phase: "qa",
      question: "这里为什么错？",
      redMarks: { x: 10, y: 20, w: 30, h: 40, ids: ["u1"], strokes: 1 },
      hasImage: true,
    });
    await requestCoachTurn({
      settings: REMOTE,
      context: ctx,
      imageDataUrl: "data:image/png;base64,AAAA",
      fetchImpl,
    });
    const body = JSON.parse(fetchImpl.mock.calls[0][1].body as string);
    expect(body.messages[0].content).toContain("【答疑模式】");
    expect(body.messages[1].content).toEqual([
      { type: "text", text: expect.stringContaining("已附上当前画板截图（含红笔圈画）") },
      { type: "image_url", image_url: { url: "data:image/png;base64,AAAA" } },
    ]);
  });
});

/* ------------------------------------------------------------------ */
/* Configuration validation                                             */
/* ------------------------------------------------------------------ */

describe("requestCoachTurn config validation", () => {
  it("rejects non-http(s) URLs, invalid URLs and empty fields before fetching", async () => {
    const cases: Array<[string, Partial<ApiSettings>]> = [
      ["empty base url", { baseUrl: "  " }],
      ["invalid url", { baseUrl: "not a url" }],
      ["ftp scheme", { baseUrl: "ftp://api.example.com/v1" }],
      ["empty model", { model: "   " }],
      ["missing key on remote host", { apiKey: "" }],
      ["missing key on LAN host", { baseUrl: "http://192.168.1.20:11434/v1", apiKey: "" }],
    ];
    for (const [, patch] of cases) {
      const fetchImpl = createFetch(completion(JSON.stringify(GOOD_TURN)));
      const error = await catchError(
        requestCoachTurn({ settings: { ...REMOTE, ...patch }, context: makeCtx(), fetchImpl }),
      );
      expect(error).toBeInstanceOf(CoachApiError);
      expect(error.kind).toBe("config");
      expect(fetchImpl.mock.calls).toHaveLength(0);
      expect(error.message).not.toContain("sk-");
    }
  });

  it("does not leak key material in config error messages", async () => {
    const error = await catchError(
      requestCoachTurn({
        settings: { ...REMOTE, baseUrl: "ftp://secret-host/v1", apiKey: "sk-super-secret" },
        context: makeCtx(),
        fetchImpl: createFetch(),
      }),
    );
    expect(error.message).not.toContain("sk-super-secret");
  });
});

/* ------------------------------------------------------------------ */
/* Retry, repair and coercion                                           */
/* ------------------------------------------------------------------ */

describe("requestCoachTurn protocol repair", () => {
  it("retries once with the errors and returns the repaired reply", async () => {
    const bad = JSON.stringify({ say: "字".repeat(MAX_SAY_LENGTH + 5), ops: [RECT] });
    const good = JSON.stringify({ say: "短句收回来。", ops: [RECT] });
    const fetchImpl = createFetch(completion(bad), completion(good));

    const result = await requestCoachTurn({ settings: REMOTE, context: makeCtx(), fetchImpl });
    expect(result.say).toBe("短句收回来。");
    expect(fetchImpl.mock.calls).toHaveLength(2);

    const [, firstInit] = fetchImpl.mock.calls[0];
    const [, secondInit] = fetchImpl.mock.calls[1];
    expect(JSON.parse(firstInit.body as string).messages).toHaveLength(2);

    const retryBody = JSON.parse(secondInit.body as string);
    expect(retryBody.messages).toHaveLength(4);
    expect(retryBody.messages[0].role).toBe("system");
    expect(retryBody.messages[1].role).toBe("user");
    expect(retryBody.messages[2]).toEqual({ role: "assistant", content: bad });
    expect(retryBody.messages[3].role).toBe("user");
    expect(retryBody.messages[3].content).toContain(String(MAX_SAY_LENGTH));
    expect(retryBody.messages[3].content).toContain("只返回修正后的 JSON");
    expect(retryBody.messages[3].content).toContain("say");
  });

  it("caps the echoed assistant reply at 2000 characters", async () => {
    const huge = "x".repeat(5000);
    const fetchImpl = createFetch(completion(huge), completion(JSON.stringify(GOOD_TURN)));
    const result = await requestCoachTurn({ settings: REMOTE, context: makeCtx(), fetchImpl });
    expect(result.say).toBe(GOOD_TURN.say);
    const retryBody = JSON.parse(fetchImpl.mock.calls[1][1].body as string);
    expect(retryBody.messages[2].content).toHaveLength(2000);
  });

  it("mentions the QA rules in the repair instruction", async () => {
    const badReply = JSON.stringify({
      say: "先说三点。",
      ops: [
        { type: "erase", ids: ["r1"] },
        { type: "add_ellipse", x: 100, y: 100, w: 160, h: 70, color: "#e03131" },
        { type: "add_text", x: 10, y: 10, text: "a", color: "#e03131" },
      ],
    });
    const fixed = JSON.stringify({
      say: "圈住这里：边界写反了。",
      ops: [
        { type: "add_ellipse", x: 100, y: 100, w: 160, h: 70, color: "#e03131" },
        { type: "add_text", x: 120, y: 190, text: "越界", color: "#e03131" },
      ],
    });
    const fetchImpl = createFetch(completion(badReply), completion(fixed));
    const result = await requestCoachTurn({
      settings: REMOTE,
      context: makeCtx({ phase: "qa", question: "这里对吗？" }),
      fetchImpl,
    });
    expect(result.say).toBe("圈住这里：边界写反了。");

    const retryBody = JSON.parse(fetchImpl.mock.calls[1][1].body as string);
    expect(retryBody.messages[3].content).toContain("erase");
    expect(retryBody.messages[3].content).toContain("#e03131");
    expect(retryBody.messages[3].content).toContain("done");
  });

  it("accepts erase-only replies in QA without a repair round-trip", async () => {
    const reply = JSON.stringify({
      say: "旧的批注我先擦掉。",
      ops: [{ type: "erase", ids: ["q_old"] }],
      stage: "答疑",
    });
    const fetchImpl = createFetch(completion(reply));
    const result = await requestCoachTurn({
      settings: REMOTE,
      context: makeCtx({ phase: "qa", question: "还是不懂" }),
      fetchImpl,
    });
    expect(fetchImpl.mock.calls).toHaveLength(1);
    expect(result.ops).toEqual([{ type: "erase", ids: ["q_old"] }]);
  });

  it("logs protocol diagnostics in a browser session and keeps a ring buffer", async () => {
    const g = globalThis as { window?: unknown };
    const hadWindow = "window" in g;
    const previous = g.window;
    g.window = {};
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const good = JSON.stringify({ say: "好了，先看这里。", ops: [RECT] });
      const fetchImpl = createFetch(completion("不是 JSON，只是随口一答"), completion(good));
      const result = await requestCoachTurn({ settings: REMOTE, context: makeCtx(), fetchImpl });
      expect(result.say).toBe("好了，先看这里。");
      expect(warnSpy).toHaveBeenCalled();
      const entry = getCoachLog().find((item) => item.event.includes("未通过校验"));
      expect(entry).toBeTruthy();
      expect(entry?.detail?.raw).toBe("不是 JSON，只是随口一答");
    } finally {
      warnSpy.mockRestore();
      if (hadWindow) g.window = previous;
      else delete g.window;
    }
  });

  it("coerces the second reply when it is still not strictly valid", async () => {
    const first = completion("抱歉，我这里没组织好。");
    const sloppy = {
      say:
        "这一回合的字幕确实有点太长了，我们先把前半句保留下来，后半句干脆砍掉再看看情况。".repeat(3),
      ops: [
        { ...RECT, x: 120, y: 80 },
        { type: "draw_line", x: 1 },
        { type: "add_text", x: 50, y: 50, text: "多余的第三笔" },
      ],
      done: true,
    };
    const fetchImpl = createFetch(first, completion(JSON.stringify(sloppy)));

    const result = await requestCoachTurn({ settings: REMOTE, context: makeCtx(), fetchImpl });
    expect(fetchImpl.mock.calls).toHaveLength(2);
    expect(Array.from(result.say).length).toBeLessThanOrEqual(MAX_SAY_LENGTH);
    expect(result.say.length).toBeGreaterThan(0);
    expect(sloppy.say.startsWith(result.say)).toBe(true);
    // Invalid draw_line is skipped; the two valid ops (rect + add_text) survive.
    expect(result.ops).toHaveLength(2);
    expect(result.ops[0]).toEqual({ type: "add_rect", x: 120, y: 80, w: 160, h: 70 });
    expect(result.ops[1]).toEqual({ type: "add_text", x: 50, y: 50, text: "多余的第三笔" });
    expect(result.done).toBe(true);
  });

  it("throws a protocol CoachApiError when both replies are unusable", async () => {
    const fetchImpl = createFetch(completion("我不会"), completion("还是不会"));
    const error = await catchError(
      requestCoachTurn({ settings: REMOTE, context: makeCtx(), fetchImpl }),
    );
    expect(error).toBeInstanceOf(CoachApiError);
    expect(error.kind).toBe("protocol");
    expect(error.status).toBe(200);
    expect(error.detail).toContain("找不到合法的 JSON 对象");
    expect(fetchImpl.mock.calls).toHaveLength(2);
    expect(describeCoachError(error)).toBe("教练这回合没说合规，再重试一次看看");
  });

  it("throws protocol when the coerced turn has no usable say or ops", async () => {
    const noSay = JSON.stringify({ ops: [RECT] });
    const fetchImpl = createFetch(completion(noSay), completion(noSay));
    const error = await catchError(
      requestCoachTurn({ settings: REMOTE, context: makeCtx(), fetchImpl }),
    );
    expect(error.kind).toBe("protocol");
    expect(error.detail).toContain("say");
  });

  it("does not coerce a first bad reply without asking the model once more", async () => {
    const badFirst = JSON.stringify({ say: "字".repeat(MAX_SAY_LENGTH + 1), ops: [RECT] });
    const stillBad = JSON.stringify({ say: "好", ops: [] });
    const fetchImpl = createFetch(completion(badFirst), completion(stillBad));
    const error = await catchError(
      requestCoachTurn({ settings: REMOTE, context: makeCtx(), fetchImpl }),
    );
    // First reply was strictly invalid, second is uncoercible (empty ops) -> protocol error.
    expect(error.kind).toBe("protocol");
    expect(error.detail).toContain("ops");
    expect(fetchImpl.mock.calls).toHaveLength(2);
  });
});

/* ------------------------------------------------------------------ */
/* HTTP, network and protocol error mapping                             */
/* ------------------------------------------------------------------ */

describe("requestCoachTurn error mapping", () => {
  it("maps 401/403 to auth and keeps a truncated body as detail", async () => {
    const body = "Incorrect API key provided: sk-secret-should-not-surface. " + "x".repeat(500);
    for (const status of [401, 403]) {
      const fetchImpl = createFetch(new Response(body, { status }));
      const error = await catchError(
        requestCoachTurn({ settings: REMOTE, context: makeCtx(), fetchImpl }),
      );
      expect(error.kind).toBe("auth");
      expect(error.status).toBe(status);
      expect(error.detail).toContain("Incorrect API key provided");
      expect(Array.from(error.detail as string).length).toBeLessThanOrEqual(300);
      expect(fetchImpl.mock.calls).toHaveLength(1);
      const text = describeCoachError(error);
      expect(text).not.toContain("sk-secret");
      expect(text).not.toContain("Incorrect");
    }
  });

  it("maps 429 to rate", async () => {
    const fetchImpl = createFetch(new Response("slow down", { status: 429 }));
    const error = await catchError(
      requestCoachTurn({ settings: REMOTE, context: makeCtx(), fetchImpl }),
    );
    expect(error.kind).toBe("rate");
    expect(error.status).toBe(429);
    expect(error.detail).toBe("slow down");
    expect(fetchImpl.mock.calls).toHaveLength(1);
  });

  it("maps 404 and other 4xx to config", async () => {
    for (const status of [404, 400, 422]) {
      const fetchImpl = createFetch(new Response("nope", { status }));
      const error = await catchError(
        requestCoachTurn({ settings: REMOTE, context: makeCtx(), fetchImpl }),
      );
      expect(error.kind).toBe("config");
      expect(error.status).toBe(status);
      expect(fetchImpl.mock.calls).toHaveLength(1);
    }
  });

  it("maps 5xx to server and truncates long details to 300 chars", async () => {
    const fetchImpl = createFetch(new Response("e".repeat(900), { status: 502 }));
    const error = await catchError(
      requestCoachTurn({ settings: REMOTE, context: makeCtx(), fetchImpl }),
    );
    expect(error.kind).toBe("server");
    expect(error.status).toBe(502);
    expect(error.detail).toHaveLength(300);
    expect(fetchImpl.mock.calls).toHaveLength(1);
  });

  it("maps fetch rejections to network", async () => {
    const fetchImpl = createFetch(new TypeError("Failed to fetch"));
    const error = await catchError(
      requestCoachTurn({ settings: REMOTE, context: makeCtx(), fetchImpl }),
    );
    expect(error.kind).toBe("network");
    expect(error.status).toBeUndefined();
    expect(describeCoachError(error)).toBe("连不上模型服务，检查地址、网络或跨域限制");
  });

  it("maps non-JSON bodies to protocol", async () => {
    const fetchImpl = createFetch(new Response("<html>bad gateway</html>", { status: 200 }));
    const error = await catchError(
      requestCoachTurn({ settings: REMOTE, context: makeCtx(), fetchImpl }),
    );
    expect(error.kind).toBe("protocol");
    expect(error.status).toBe(200);
  });

  it("maps missing choices or missing content to protocol", async () => {
    const payloads: unknown[] = [
      {},
      { choices: [] },
      { choices: [{ message: {} }] },
      { choices: [{ message: { content: "" } }] },
      { choices: [{ message: { content: "   " } }] },
      { choices: [{ message: { content: [{ type: "image_url", image_url: { url: "x" } }] } }] },
    ];
    for (const payload of payloads) {
      const fetchImpl = createFetch(jsonResponse(payload));
      const error = await catchError(
        requestCoachTurn({ settings: REMOTE, context: makeCtx(), fetchImpl }),
      );
      expect(error.kind).toBe("protocol");
      expect(error.status).toBe(200);
    }
  });
});

/* ------------------------------------------------------------------ */
/* Timeout and abort                                                    */
/* ------------------------------------------------------------------ */

describe("requestCoachTurn timeout and abort", () => {
  it("times out with kind timeout and aborts the underlying request", async () => {
    let seenSignal: AbortSignal | undefined;
    const hanging = vi.fn((_url: unknown, init?: unknown) => {
      seenSignal = (init as RequestInit).signal as AbortSignal;
      return new Promise<Response>(() => {});
    }) as unknown as MockFetch;

    const started = Date.now();
    const error = await catchError(
      requestCoachTurn({ settings: REMOTE, context: makeCtx(), fetchImpl: hanging, timeoutMs: 25 }),
    );
    expect(Date.now() - started).toBeLessThan(2000);
    expect(error).toBeInstanceOf(CoachApiError);
    expect(error.kind).toBe("timeout");
    expect(seenSignal?.aborted).toBe(true);
    expect(describeCoachError(error)).toBe("教练想了太久，重试一次看看");
  });

  it("maps an external abort to kind aborted and aborts the fetch signal", async () => {
    const controller = new AbortController();
    let seenSignal: AbortSignal | undefined;
    const hanging = vi.fn((_url: unknown, init?: unknown) => {
      seenSignal = (init as RequestInit).signal as AbortSignal;
      return new Promise<Response>((_, reject) => {
        seenSignal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")));
      });
    }) as unknown as MockFetch;

    const promise = requestCoachTurn({
      settings: REMOTE,
      context: makeCtx(),
      signal: controller.signal,
      fetchImpl: hanging,
      timeoutMs: 5000,
    });
    controller.abort();
    const error = await catchError(promise);
    expect(error.kind).toBe("aborted");
    expect(seenSignal?.aborted).toBe(true);
    expect(describeCoachError(error)).toBe("已取消本次请求");
  });

  it("rejects immediately when the signal is already aborted", async () => {
    const controller = new AbortController();
    controller.abort();
    const fetchImpl = createFetch(completion(JSON.stringify(GOOD_TURN)));
    const error = await catchError(
      requestCoachTurn({
        settings: REMOTE,
        context: makeCtx(),
        signal: controller.signal,
        fetchImpl,
      }),
    );
    expect(error.kind).toBe("aborted");
    expect(fetchImpl.mock.calls).toHaveLength(0);
  });

  it("cleans up the abort listener after success and after failure", async () => {
    const successController = new AbortController();
    const addSpy = vi.spyOn(successController.signal, "addEventListener");
    const removeSpy = vi.spyOn(successController.signal, "removeEventListener");
    await requestCoachTurn({
      settings: REMOTE,
      context: makeCtx(),
      signal: successController.signal,
      fetchImpl: createFetch(completion(JSON.stringify(GOOD_TURN))),
    });
    expect(addSpy).toHaveBeenCalledTimes(1);
    expect(removeSpy).toHaveBeenCalledTimes(1);
    expect(removeSpy.mock.calls[0][0]).toBe("abort");
    expect(removeSpy.mock.calls[0][1]).toBe(addSpy.mock.calls[0][1]);
    // Aborting after completion must be a harmless no-op.
    expect(() => successController.abort()).not.toThrow();

    const failController = new AbortController();
    const failRemove = vi.spyOn(failController.signal, "removeEventListener");
    await catchError(
      requestCoachTurn({
        settings: REMOTE,
        context: makeCtx(),
        signal: failController.signal,
        fetchImpl: createFetch(new Response("boom", { status: 500 })),
      }),
    );
    expect(failRemove).toHaveBeenCalledTimes(1);
    await new Promise((resolve) => setTimeout(resolve, 5));
  });

  it("does not fire a late timeout after a fast success", async () => {
    const fetchImpl = createFetch(completion(JSON.stringify(GOOD_TURN)));
    const result = await requestCoachTurn({
      settings: REMOTE,
      context: makeCtx(),
      fetchImpl,
      timeoutMs: 15,
    });
    expect(result).toEqual(GOOD_TURN);
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(fetchImpl.mock.calls).toHaveLength(1);
  });
});

/* ------------------------------------------------------------------ */
/* Reasoning effort & token budget handling                             */
/* ------------------------------------------------------------------ */

describe("reasoning effort and token budget handling", () => {
  const deepseek = (extra: Partial<ApiSettings> = {}): ApiSettings => ({
    ...REMOTE,
    model: "deepseek-flash",
    reasoningEffort: "auto",
    ...extra,
  });

  it("auto effort sends reasoning_effort low for DeepSeek V4/Flash and omits it elsewhere", async () => {
    const dsFetch = createFetch(completion(JSON.stringify(goodPlan())));
    await requestCoachPlan({ settings: deepseek(), context: makePlanCtx(), fetchImpl: dsFetch });
    const dsBody = JSON.parse(dsFetch.mock.calls[0][1].body as string);
    expect(dsBody.reasoning_effort).toBe("low");
    expect(dsBody.max_tokens).toBe(20000);

    for (const model of ["deepseek-v4-pro", "DeepSeek_Flash"]) {
      const fetchImpl = createFetch(completion(JSON.stringify(goodPlan())));
      await requestCoachPlan({ settings: deepseek({ model }), context: makePlanCtx(), fetchImpl });
      expect(JSON.parse(fetchImpl.mock.calls[0][1].body as string).reasoning_effort).toBe("low");
    }

    const otherFetch = createFetch(completion(JSON.stringify(goodPlan())));
    await requestCoachPlan({
      settings: deepseek({ model: "gpt-4o-mini" }),
      context: makePlanCtx(),
      fetchImpl: otherFetch,
    });
    expect(JSON.parse(otherFetch.mock.calls[0][1].body as string)).not.toHaveProperty("reasoning_effort");
  });

  it("passes explicit effort levels through for turns, plans and revisions", async () => {
    for (const effort of ["low", "medium", "high", "max"] as const) {
      const turnFetch = createFetch(completion(JSON.stringify(GOOD_TURN)));
      await requestCoachTurn({
        settings: deepseek({ reasoningEffort: effort }),
        context: makeCtx(),
        fetchImpl: turnFetch,
      });
      expect(JSON.parse(turnFetch.mock.calls[0][1].body as string).reasoning_effort).toBe(effort);
    }

    const planFetch = createFetch(completion(JSON.stringify(goodPlan())));
    await requestCoachPlan({
      settings: deepseek({ reasoningEffort: "high" }),
      context: makePlanCtx(),
      fetchImpl: planFetch,
    });
    expect(JSON.parse(planFetch.mock.calls[0][1].body as string).reasoning_effort).toBe("high");

    const revFetch = createFetch(
      completion(JSON.stringify({ title: "改写", steps: [{ say: "改这里。", ops: [{ ...PLAN_TXT }], done: true }] })),
    );
    await requestCoachRevision({
      settings: deepseek({ reasoningEffort: "max" }),
      context: makeRevisionCtx(),
      fetchImpl: revFetch,
    });
    expect(JSON.parse(revFetch.mock.calls[0][1].body as string).reasoning_effort).toBe("max");
  });

  it("drops reasoning_effort and retries once when the provider rejects it", async () => {
    const fetchImpl = createFetch(
      jsonResponse({ error: { message: "Unrecognized request argument: reasoning_effort" } }, 400),
      completion(JSON.stringify(goodPlan())),
    );
    const result = await requestCoachPlan({
      settings: deepseek({ reasoningEffort: "medium" }),
      context: makePlanCtx(),
      fetchImpl,
    });
    expect(result.steps).toHaveLength(4);
    expect(fetchImpl.mock.calls).toHaveLength(2);
    expect(JSON.parse(fetchImpl.mock.calls[0][1].body as string).reasoning_effort).toBe("medium");
    expect(JSON.parse(fetchImpl.mock.calls[1][1].body as string)).not.toHaveProperty("reasoning_effort");
  });

  it("lowers max_tokens through safe tiers when the provider caps the budget", async () => {
    const fetchImpl = createFetch(
      jsonResponse(
        { error: { message: "max_tokens is too large: 20000. This model supports at most 8192 completion tokens." } },
        400,
      ),
      jsonResponse(
        { error: { message: "max_tokens is too large: 16000. This model supports at most 8192 completion tokens." } },
        400,
      ),
      completion(JSON.stringify(goodPlan())),
    );
    const result = await requestCoachPlan({ settings: deepseek(), context: makePlanCtx(), fetchImpl });
    expect(result.steps).toHaveLength(4);
    expect(fetchImpl.mock.calls).toHaveLength(3);
    expect(JSON.parse(fetchImpl.mock.calls[0][1].body as string).max_tokens).toBe(20000);
    expect(JSON.parse(fetchImpl.mock.calls[1][1].body as string).max_tokens).toBe(16000);
    expect(JSON.parse(fetchImpl.mock.calls[2][1].body as string).max_tokens).toBe(8192);
    expect(JSON.parse(fetchImpl.mock.calls[2][1].body as string).reasoning_effort).toBe("low");
  });

  it("raises a reasoning error without retrying when thinking consumes the whole budget", async () => {
    const payload = {
      choices: [
        {
          index: 0,
          finish_reason: "length",
          message: { role: "assistant", content: "", reasoning_content: "让我一步步想……" },
        },
      ],
    };
    const fetchImpl = createFetch(jsonResponse(payload));
    const error = await catchError(
      requestCoachPlan({ settings: deepseek(), context: makePlanCtx(), fetchImpl }),
    );
    expect(error).toBeInstanceOf(CoachApiError);
    expect(error.kind).toBe("reasoning");
    expect(error.status).toBe(200);
    expect(error.detail).toContain("reasoning");
    expect(fetchImpl.mock.calls).toHaveLength(1);
    expect(describeCoachError(error)).toBe("推理档位太高把额度用光了，调低档位再试");
  });
});

/* ------------------------------------------------------------------ */
/* describeCoachError                                                   */
/* ------------------------------------------------------------------ */

describe("describeCoachError", () => {
  const expected: Record<CoachErrorKind, string> = {
    auth: "API Key 不对或没权限，去设置里检查一下",
    rate: "请求太频繁或额度用完，缓一下再试",
    network: "连不上模型服务，检查地址、网络或跨域限制",
    config: "模型配置不完整，先去「接入模型」填好",
    server: "模型服务暂时出错，稍后重试一次",
    protocol: "教练这回合没说合规，再重试一次看看",
    reasoning: "推理档位太高把额度用光了，调低档位再试",
    aborted: "已取消本次请求",
    timeout: "教练想了太久，重试一次看看",
  };

  it("maps every CoachApiError kind to its short hint without leaking detail", () => {
    for (const kind of Object.keys(expected) as CoachErrorKind[]) {
      const error = new CoachApiError(kind, "internal sk-secret detail", {
        status: 418,
        detail: "sk-secret detail",
      });
      const text = describeCoachError(error);
      expect(text).toBe(expected[kind]);
      expect(text).not.toContain("sk-secret");
      expect(Array.from(text).length).toBeLessThanOrEqual(40);
    }
  });

  it("maps CoachProtocolError and unknown values", () => {
    expect(describeCoachError(new CoachProtocolError("坏协议"))).toBe(expected.protocol);
    expect(describeCoachError(new Error("boom"))).toBe("出了点问题，稍后再试一次");
    expect(describeCoachError("oops")).toBe("出了点问题，稍后再试一次");
    expect(describeCoachError(null)).toBe("出了点问题，稍后再试一次");
    expect(describeCoachError(undefined)).toBe("出了点问题，稍后再试一次");
    expect(describeCoachError({ kind: "mystery" })).toBe("出了点问题，稍后再试一次");
    expect(describeCoachError({ kind: "toString" })).toBe("出了点问题，稍后再试一次");
  });

  it("recognises DOM-style abort and timeout errors and plain kind objects", () => {
    expect(describeCoachError(new DOMException("aborted", "AbortError"))).toBe(expected.aborted);
    expect(describeCoachError({ name: "TimeoutError" })).toBe(expected.timeout);
    expect(describeCoachError({ kind: "rate" })).toBe(expected.rate);
  });
});

/* ------------------------------------------------------------------ */
/* Full lesson plan request                                             */
/* ------------------------------------------------------------------ */

const PLAN_TXT = { type: "add_text", x: 100, y: 100, text: "n", fontSize: 22, color: "#1971c2" } as const;

function planSteps(count = 4): Array<Record<string, unknown>> {
  return Array.from({ length: count }, (_, i) => ({
    say: `第 ${i + 1} 句讲解。`,
    ops: [{ ...PLAN_TXT }],
    stage: "试错",
    ...(i === count - 1 ? { done: true } : {}),
  }));
}

function goodPlan(count = 4): Record<string, unknown> {
  return { title: "合并果子 · 贪心", steps: planSteps(count) };
}

function makePlanCtx(): CoachPlanRequestContext {
  return { problem: "合并果子：每次合并两堆，求最小总代价。" };
}

function makeRevisionCtx(overrides: Partial<CoachRevisionRequestContext> = {}): CoachRevisionRequestContext {
  return {
    problem: "合并果子：每次合并两堆，求最小总代价。",
    title: "合并果子 · 贪心",
    step: 3,
    board: {
      width: 1000,
      height: 600,
      elements: [{ id: "p2", type: "rect", x: 64, y: 170, w: 98, h: 76, text: "2", color: "#1971c2" }],
    },
    prefix: [
      { step: 1, stage: "摆数据", say: "先摆两堆。" },
      { step: 2, stage: "摆数据", say: "再把另外两堆摆上。" },
    ],
    qaHistory: [{ question: "为什么不是先合 7 和 9？", answer: "先合大的会多花 3 点代价。" }],
    oldSteps: [
      { step: 3, stage: "试错", say: "试试先合 2 和 4。" },
      { step: 4, stage: "落地", say: "所以答案是 41。" },
    ],
    ...overrides,
  };
}

describe("requestCoachPlan", () => {
  it("sends a one-shot plan request with 20000 max_tokens and returns the parsed plan", async () => {
    const fetchImpl = createFetch(completion(JSON.stringify(goodPlan())));
    const result = await requestCoachPlan({ settings: REMOTE, context: makePlanCtx(), fetchImpl });

    expect(result.title).toBe("合并果子 · 贪心");
    expect(result.steps).toHaveLength(4);
    expect(result.steps[3].done).toBe(true);
    expect(result.steps[0].done).toBeUndefined();

    expect(fetchImpl.mock.calls).toHaveLength(1);
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe("https://api.example.com/v1/chat/completions");
    const body = JSON.parse(init.body as string) as Record<string, any>;
    expect(body.model).toBe("chalk-model");
    expect(body.temperature).toBe(0.6);
    expect(body.max_tokens).toBe(20000);
    expect(body.stream).toBe(false);
    expect(Object.keys(body).sort()).toEqual(["max_tokens", "messages", "model", "stream", "temperature"]);
    expect(body.messages).toHaveLength(2);
    expect(body.messages[0].role).toBe("system");
    expect(body.messages[0].content).toContain("【整堂备课模式】");
    expect(body.messages[1].role).toBe("user");
    expect(body.messages[1].content).toContain('"problem"');
    expect(body.messages[1].content).toContain("合并果子");
  });

  it("extracts a plan wrapped in a code fence", async () => {
    const fenced = "给你整堂课：\n```json\n" + JSON.stringify(goodPlan(5)) + "\n```";
    const fetchImpl = createFetch(completion(fenced));
    const result = await requestCoachPlan({ settings: REMOTE, context: makePlanCtx(), fetchImpl });
    expect(result.steps).toHaveLength(5);
    expect(fetchImpl.mock.calls).toHaveLength(1);
  });

  it("repairs an invalid plan once and returns the fixed plan", async () => {
    const bad = JSON.stringify(goodPlan(3)); // too few steps
    const good = JSON.stringify(goodPlan(5));
    const fetchImpl = createFetch(completion(bad), completion(good));
    const result = await requestCoachPlan({ settings: REMOTE, context: makePlanCtx(), fetchImpl });

    expect(result.steps).toHaveLength(5);
    expect(fetchImpl.mock.calls).toHaveLength(2);
    const retryBody = JSON.parse(fetchImpl.mock.calls[1][1].body as string);
    expect(retryBody.max_tokens).toBe(20000);
    expect(retryBody.messages).toHaveLength(4);
    expect(retryBody.messages[2]).toEqual({ role: "assistant", content: bad });
    expect(retryBody.messages[3].role).toBe("user");
    expect(retryBody.messages[3].content).toContain("至少需要 4 步");
    expect(retryBody.messages[3].content).toContain("只返回修正后的 JSON");
    expect(retryBody.messages[3].content).toContain("4~10 步");
    expect(retryBody.messages[3].content).toContain("done");
  });

  it("falls back to coerceCoachPlan when the repaired plan is still not strict", async () => {
    const sloppy = {
      title: "题".repeat(20),
      steps: [
        { say: "字".repeat(MAX_SAY_LENGTH + 5), ops: [{ ...PLAN_TXT }] }, // say too long -> truncated
        { say: "", ops: [{ ...PLAN_TXT }] }, // invalid step -> skipped
        { say: "第二句。", ops: [{ ...PLAN_TXT }] },
        { say: "第三句。", ops: [{ ...PLAN_TXT }] },
        { say: "第四句。", ops: [{ ...PLAN_TXT }] },
      ],
    };
    const fetchImpl = createFetch(completion("不是 JSON"), completion(JSON.stringify(sloppy)));
    const result = await requestCoachPlan({ settings: REMOTE, context: makePlanCtx(), fetchImpl });
    expect(fetchImpl.mock.calls).toHaveLength(2);
    expect(result.steps).toHaveLength(4);
    expect(Array.from(result.steps[0].say).length).toBeLessThanOrEqual(MAX_SAY_LENGTH);
    expect(Array.from(result.title ?? "").length).toBe(16);
    expect(result.steps[3].done).toBe(true);
    expect(result.steps[0].done).toBeUndefined();
  });

  it("rescues a sloppy first plan locally (long says, missing done, trailing commas) without a retry", async () => {
    const steps = Array.from({ length: 5 }, (_, i) => ({
      say:
        i === 0
          ? "第一句明显超过了字幕的字数上限，模型经常会写这么长，所以本地先截断之后继续使用。".repeat(2)
          : `第 ${i + 1} 句。`,
      ops: [{ ...PLAN_TXT }],
      stage: "试错",
    }));
    const raw =
      "```json\n{\"title\":\"本地修复\",\"steps\":[" +
      steps.map((item) => JSON.stringify(item)).join(",") +
      ',],}\n```';
    const fetchImpl = createFetch(completion(raw));
    const result = await requestCoachPlan({ settings: REMOTE, context: makePlanCtx(), fetchImpl });
    expect(fetchImpl.mock.calls).toHaveLength(1);
    expect(result.title).toBe("本地修复");
    expect(result.steps).toHaveLength(5);
    expect(Array.from(result.steps[0].say).length).toBeLessThanOrEqual(MAX_SAY_LENGTH);
    expect(result.steps[0].done).toBeUndefined();
    expect(result.steps[4].done).toBe(true);
  });

  it("salvages the complete steps of a plan truncated mid-JSON", async () => {
    const full = JSON.stringify(goodPlan(5));
    const truncated = full.slice(0, full.indexOf("第 5 句") + 1);
    const fetchImpl = createFetch(completion(truncated));
    const result = await requestCoachPlan({ settings: REMOTE, context: makePlanCtx(), fetchImpl });
    expect(fetchImpl.mock.calls).toHaveLength(1);
    expect(result.steps).toHaveLength(4);
    expect(result.steps[3].say).toBe("第 4 句讲解。");
    expect(result.steps[3].done).toBe(true);
  });

  it("falls back to reasoning_content when content is empty", async () => {
    const payload = {
      choices: [
        {
          index: 0,
          finish_reason: "stop",
          message: { role: "assistant", content: "", reasoning_content: JSON.stringify(goodPlan(4)) },
        },
      ],
    };
    const fetchImpl = createFetch(jsonResponse(payload));
    const result = await requestCoachPlan({ settings: REMOTE, context: makePlanCtx(), fetchImpl });
    expect(fetchImpl.mock.calls).toHaveLength(1);
    expect(result.steps).toHaveLength(4);
    expect(result.steps[3].done).toBe(true);
  });

  it("throws a protocol error when both plan replies are unusable", async () => {
    const fetchImpl = createFetch(completion("我不会写教案"), completion("还是不会"));
    const error = await catchError(requestCoachPlan({ settings: REMOTE, context: makePlanCtx(), fetchImpl }));
    expect(error).toBeInstanceOf(CoachApiError);
    expect(error.kind).toBe("protocol");
    expect(error.status).toBe(200);
    expect(error.message).toBe("整堂课两次都没通过协议校验");
    expect(error.detail).toContain("找不到合法的 JSON 对象");
    expect(fetchImpl.mock.calls).toHaveLength(2);
    expect(describeCoachError(error)).toBe("教练这回合没说合规，再重试一次看看");
  });

  it("validates settings before fetching and respects abort and timeout", async () => {
    const badFetch = createFetch(completion(JSON.stringify(goodPlan())));
    const configError = await catchError(
      requestCoachPlan({ settings: { ...REMOTE, apiKey: "" }, context: makePlanCtx(), fetchImpl: badFetch }),
    );
    expect(configError.kind).toBe("config");
    expect(badFetch.mock.calls).toHaveLength(0);

    const controller = new AbortController();
    controller.abort();
    const abortedFetch = createFetch(completion(JSON.stringify(goodPlan())));
    const abortError = await catchError(
      requestCoachPlan({ settings: REMOTE, context: makePlanCtx(), signal: controller.signal, fetchImpl: abortedFetch }),
    );
    expect(abortError.kind).toBe("aborted");
    expect(abortedFetch.mock.calls).toHaveLength(0);

    const hanging = vi.fn(() => new Promise<Response>(() => {})) as unknown as MockFetch;
    const timeoutError = await catchError(
      requestCoachPlan({ settings: REMOTE, context: makePlanCtx(), fetchImpl: hanging, timeoutMs: 25 }),
    );
    expect(timeoutError.kind).toBe("timeout");
  });
});

/* ------------------------------------------------------------------ */
/* Revision (rewrite from current step) request                         */
/* ------------------------------------------------------------------ */

describe("requestCoachRevision", () => {
  const replacement = {
    title: "合并果子 · 换个讲法",
    steps: [
      {
        say: "换个讲法：先看为什么偏要合小的。",
        ops: [{ ...PLAN_TXT }],
        stage: "破局",
        done: true,
      },
    ],
  };

  it("sends the revision context with 20000 max_tokens and accepts a 1-step replacement", async () => {
    const fetchImpl = createFetch(completion(JSON.stringify(replacement)));
    const result = await requestCoachRevision({ settings: REMOTE, context: makeRevisionCtx(), fetchImpl });

    expect(result.title).toBe("合并果子 · 换个讲法");
    expect(result.steps).toHaveLength(1);
    expect(result.steps[0].done).toBe(true);

    expect(fetchImpl.mock.calls).toHaveLength(1);
    const body = JSON.parse(fetchImpl.mock.calls[0][1].body as string) as Record<string, any>;
    expect(body.max_tokens).toBe(20000);
    expect(body.messages[0].content).toContain("【改写后续模式】");
    const user = body.messages[1].content as string;
    const payloadLine = user.split("\n").find((line: string) => line.startsWith("{") && line.endsWith("}")) ?? "{}";
    const payload = JSON.parse(payloadLine) as Record<string, any>;
    expect(payload.step).toBe(3);
    expect(payload.title).toBe("合并果子 · 贪心");
    expect(payload.board.elements[0].id).toBe("p2");
    expect(payload.prefix).toHaveLength(2);
    expect(payload.prefix[1]).toEqual({ step: 2, stage: "摆数据", say: "再把另外两堆摆上。" });
    expect(payload.qa_history).toEqual([
      { question: "为什么不是先合 7 和 9？", answer: "先合大的会多花 3 点代价。" },
    ]);
    expect(payload.old_steps).toHaveLength(2);
    expect(payload.old_steps[0].step).toBe(3);
    expect(user).toContain("第 3 步");
    expect(user).toContain("1~10 步");
  });

  it("fills in a missing trailing done flag locally without a retry", async () => {
    const reply = JSON.stringify({ steps: [{ say: "改写这一步但漏了收尾标记。", ops: [{ ...PLAN_TXT }] }] });
    const fetchImpl = createFetch(completion(reply));
    const result = await requestCoachRevision({ settings: REMOTE, context: makeRevisionCtx(), fetchImpl });
    expect(fetchImpl.mock.calls).toHaveLength(1);
    expect(result.steps).toHaveLength(1);
    expect(result.steps[0].say).toBe("改写这一步但漏了收尾标记。");
    expect(result.steps[0].done).toBe(true);
  });

  it("repairs a revision reply that has no steps at all", async () => {
    const bad = JSON.stringify({ title: "只有标题" });
    const good = JSON.stringify(replacement);
    const fetchImpl = createFetch(completion(bad), completion(good));
    const result = await requestCoachRevision({ settings: REMOTE, context: makeRevisionCtx(), fetchImpl });
    expect(result.steps[0].done).toBe(true);
    expect(fetchImpl.mock.calls).toHaveLength(2);
    const retryBody = JSON.parse(fetchImpl.mock.calls[1][1].body as string);
    expect(retryBody.max_tokens).toBe(20000);
    expect(retryBody.messages[3].content).toContain("缺少 steps 字段");
    expect(retryBody.messages[3].content).toContain("1~10 步");
    expect(retryBody.messages[3].content).toContain("不要擦 board");
    expect(retryBody.messages[3].content).toContain("不要尾逗号");
  });

  it("coerces a sloppy second revision reply", async () => {
    const sloppy = {
      steps: [
        { say: "这半句被截断到四十字以内但依然可用。", ops: [{ ...PLAN_TXT }], done: true },
        { say: "被裁掉的后续。", ops: [{ ...PLAN_TXT }] },
        { say: "被裁掉的后续二。", ops: [{ ...PLAN_TXT }] },
        ...Array.from({ length: 9 }, (_, i) => ({ say: `多余${i}。`, ops: [{ ...PLAN_TXT }] })),
      ],
    };
    const fetchImpl = createFetch(completion("不是 JSON"), completion(JSON.stringify(sloppy)));
    const result = await requestCoachRevision({ settings: REMOTE, context: makeRevisionCtx(), fetchImpl });
    expect(result.steps).toHaveLength(10);
    expect(result.steps[9].done).toBe(true);
    expect(result.steps[0].done).toBeUndefined();
  });

  it("throws a protocol error when both revision replies are unusable", async () => {
    const fetchImpl = createFetch(completion("{}"), completion("还是不行"));
    const error = await catchError(
      requestCoachRevision({ settings: REMOTE, context: makeRevisionCtx(), fetchImpl }),
    );
    expect(error.kind).toBe("protocol");
    expect(error.message).toBe("改写内容两次都没通过协议校验");
    expect(fetchImpl.mock.calls).toHaveLength(2);
  });
});
