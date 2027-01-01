import type { ApiSettings, ReasoningEffort } from "../coach/types";

const STORAGE_KEY = "chalkstep.settings.v1";

export interface ApiPreset {
  id: string;
  label: string;
  baseUrl: string;
  model: string;
  includeScreenshot: boolean;
  note: string;
}

export const API_PRESETS: ApiPreset[] = [
  {
    id: "openai",
    label: "OpenAI",
    baseUrl: "https://api.openai.com/v1",
    model: "gpt-4o-mini",
    includeScreenshot: true,
    note: "gpt-4o-mini 支持看图，可直传红笔截图。",
  },
  {
    id: "deepseek",
    label: "DeepSeek",
    baseUrl: "https://api.deepseek.com/v1",
    model: "deepseek-flash",
    includeScreenshot: true,
    note: "DeepSeek V4.1 Flash 支持看图与推理档位（low / high / max）；自动档对它用 low，更快。",
  },
  {
    id: "qwen",
    label: "通义千问",
    baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    model: "qwen-plus",
    includeScreenshot: false,
    note: "纯文本可用 qwen-plus；用 qwen-vl-max 等视觉模型时可开截图。",
  },
];

export const DEFAULT_SETTINGS: ApiSettings = {
  baseUrl: API_PRESETS[0].baseUrl,
  apiKey: "",
  model: API_PRESETS[0].model,
  includeScreenshot: true,
  reasoningEffort: "auto",
};

const REASONING_EFFORTS: readonly ReasoningEffort[] = ["auto", "low", "medium", "high", "max"];

function isReasoningEffort(value: unknown): value is ReasoningEffort {
  return typeof value === "string" && (REASONING_EFFORTS as readonly string[]).includes(value);
}

function isLocalHostname(hostname: string): boolean {
  return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]" || hostname === "::1";
}

/** Settings are usable when base URL + model exist and a key (or local endpoint) is present. */
export function canUseApi(settings: ApiSettings): boolean {
  if (!settings.model.trim()) return false;
  try {
    const url = new URL(settings.baseUrl.trim());
    if (url.protocol !== "http:" && url.protocol !== "https:") return false;
    return Boolean(settings.apiKey.trim()) || isLocalHostname(url.hostname);
  } catch {
    return false;
  }
}

export function validateSettings(settings: ApiSettings): string | null {
  const baseUrl = settings.baseUrl.trim();
  if (!baseUrl) return "先填 Base URL";
  try {
    const url = new URL(baseUrl);
    if (url.protocol !== "http:" && url.protocol !== "https:") return "Base URL 需要以 http:// 或 https:// 开头";
  } catch {
    return "Base URL 格式不太对，检查一下";
  }
  if (!settings.model.trim()) return "模型名不能为空";
  return null;
}

export function loadSettings(): ApiSettings {
  try {
    if (typeof window === "undefined") return { ...DEFAULT_SETTINGS };
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<ApiSettings> | null;
    if (!parsed || typeof parsed !== "object") return { ...DEFAULT_SETTINGS };
    return {
      baseUrl: typeof parsed.baseUrl === "string" ? parsed.baseUrl : DEFAULT_SETTINGS.baseUrl,
      apiKey: typeof parsed.apiKey === "string" ? parsed.apiKey : "",
      model: typeof parsed.model === "string" ? parsed.model : DEFAULT_SETTINGS.model,
      includeScreenshot:
        typeof parsed.includeScreenshot === "boolean" ? parsed.includeScreenshot : DEFAULT_SETTINGS.includeScreenshot,
      reasoningEffort: isReasoningEffort(parsed.reasoningEffort) ? parsed.reasoningEffort : "auto",
    };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(settings: ApiSettings): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Storage can be blocked (private mode / quota). The session still works in memory.
  }
}

export function maskKey(key: string): string {
  const trimmed = key.trim();
  if (!trimmed) return "未填写";
  if (trimmed.length <= 8) return "••••••••";
  return `${trimmed.slice(0, 3)}••••${trimmed.slice(-4)}`;
}
