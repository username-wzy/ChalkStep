import { useEffect, useMemo, useState, type FormEvent } from "react";
import {
  Check,
  Eye,
  EyeOff,
  KeyRound,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import type { ApiSettings, ReasoningEffort } from "../coach/types";
import { API_PRESETS, validateSettings } from "../lib/storage";

interface SettingsModalProps {
  open: boolean;
  settings: ApiSettings;
  onClose: () => void;
  onSave: (next: ApiSettings) => void;
}

const REASONING_OPTIONS: Array<{ value: ReasoningEffort; label: string; tag: string }> = [
  { value: "auto", label: "自动", tag: "auto" },
  { value: "low", label: "低", tag: "low" },
  { value: "medium", label: "中", tag: "medium" },
  { value: "high", label: "高", tag: "high" },
  { value: "max", label: "最高", tag: "max" },
];

export function SettingsModal({ open, settings, onClose, onSave }: SettingsModalProps) {
  const [baseUrl, setBaseUrl] = useState(settings.baseUrl);
  const [apiKey, setApiKey] = useState(settings.apiKey);
  const [model, setModel] = useState(settings.model);
  const [includeScreenshot, setIncludeScreenshot] = useState(settings.includeScreenshot);
  const [reasoningEffort, setReasoningEffort] = useState<ReasoningEffort>(settings.reasoningEffort ?? "auto");
  const [showKey, setShowKey] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [open, onClose]);

  const activePreset = useMemo(
    () =>
      API_PRESETS.find(
        (preset) =>
          preset.baseUrl === baseUrl.trim() &&
          preset.model === model.trim() &&
          preset.includeScreenshot === includeScreenshot,
      )?.id ?? "",
    [baseUrl, model, includeScreenshot],
  );

  if (!open) return null;

  const applyPreset = (presetId: string) => {
    const preset = API_PRESETS.find((item) => item.id === presetId);
    if (!preset) return;
    setBaseUrl(preset.baseUrl);
    setModel(preset.model);
    setIncludeScreenshot(preset.includeScreenshot);
    setReasoningEffort("auto");
    setError(null);
  };

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    const next: ApiSettings = {
      baseUrl: baseUrl.trim(),
      apiKey: apiKey.trim(),
      model: model.trim(),
      includeScreenshot,
      reasoningEffort,
    };
    const validation = validateSettings(next);
    if (validation) {
      setError(validation);
      return;
    }
    onSave(next);
  };

  const localEndpoint = (() => {
    try {
      const host = new URL(baseUrl).hostname;
      return host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "[::1]";
    } catch {
      return false;
    }
  })();
  const willUseApi = Boolean(apiKey.trim() || localEndpoint);

  return (
    <div
      className="modal-scrim"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        className="settings-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-title"
      >
        <header className="settings-head">
          <div>
            <p className="eyebrow">
              <Sparkles size={13} strokeWidth={2.2} />
              OPENAI COMPATIBLE
            </p>
            <h2 id="settings-title">接入你的模型</h2>
          </div>
          <button type="button" className="icon-btn paper" onClick={onClose} aria-label="关闭设置">
            <X size={18} />
          </button>
        </header>

        <form className="settings-form" onSubmit={handleSubmit}>
          <div className="preset-block">
            <span className="field-label">快速填入</span>
            <div className="preset-row">
              {API_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  className={`preset-btn${activePreset === preset.id ? " active" : ""}`}
                  onClick={() => applyPreset(preset.id)}
                >
                  {preset.label}
                  {activePreset === preset.id && <Check size={13} strokeWidth={2.6} />}
                </button>
              ))}
            </div>
            <p className="field-hint">
              {API_PRESETS.find((preset) => preset.id === activePreset)?.note ??
                "自定义兼容接口：任何实现 /chat/completions 的服务都可以，比如 One API、Ollama、vLLM。"}
            </p>
          </div>

          <label className="field">
            <span className="field-label">Base URL</span>
            <input
              className="paper-input mono"
              value={baseUrl}
              onChange={(event) => {
                setBaseUrl(event.target.value);
                setError(null);
              }}
              placeholder="https://api.openai.com/v1"
              spellCheck={false}
              autoComplete="off"
            />
          </label>

          <div className="field-grid">
            <label className="field">
              <span className="field-label">模型名</span>
              <input
                className="paper-input mono"
                value={model}
                onChange={(event) => {
                  setModel(event.target.value);
                  setError(null);
                }}
                placeholder="gpt-4o-mini"
                spellCheck={false}
                autoComplete="off"
              />
            </label>
            <label className="field">
              <span className="field-label">
                API Key
                {localEndpoint && <em className="field-optional">本地服务可留空</em>}
              </span>
              <span className="key-input-wrap">
                <KeyRound size={15} className="key-icon" aria-hidden="true" />
                <input
                  className="paper-input mono with-icons"
                  type={showKey ? "text" : "password"}
                  value={apiKey}
                  onChange={(event) => {
                    setApiKey(event.target.value);
                    setError(null);
                  }}
                  placeholder="sk-..."
                  spellCheck={false}
                  autoComplete="off"
                  autoFocus
                />
                <button
                  type="button"
                  className="key-eye"
                  onClick={() => setShowKey((value) => !value)}
                  aria-label={showKey ? "隐藏 Key" : "显示 Key"}
                  title={showKey ? "隐藏 Key" : "显示 Key"}
                >
                  {showKey ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </span>
            </label>
          </div>

          <div className="vision-row">
            <div className="vision-copy">
              <span className="field-label">提问时附上画板截图</span>
              <p className="field-hint">
                让视觉模型直接看到你的红圈。纯文本模型请关掉；关掉后仍会发送红笔坐标与元素清单。
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={includeScreenshot}
              aria-label="提问时附上画板截图"
              className={`switch${includeScreenshot ? " on" : ""}`}
              onClick={() => setIncludeScreenshot((value) => !value)}
            >
              <span className="switch-thumb" />
            </button>
          </div>

          <div className="reasoning-block">
            <div className="vision-copy">
              <span className="field-label">推理档位</span>
              <p className="field-hint">
                对应请求里的 reasoning_effort。“自动”对 DeepSeek V4.1 Flash 用低档、对其他模型不传该参数；档位越高越慢、越费 token。
              </p>
            </div>
            <div className="effort-row" role="radiogroup" aria-label="推理档位">
              {REASONING_OPTIONS.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  role="radio"
                  aria-checked={reasoningEffort === option.value}
                  className={`effort-btn${reasoningEffort === option.value ? " active" : ""}`}
                  onClick={() => {
                    setReasoningEffort(option.value);
                    setError(null);
                  }}
                  title={option.value === "auto" ? "自动选择" : `reasoning_effort: ${option.value}`}
                >
                  <span>{option.label}</span>
                  <small>{option.tag}</small>
                </button>
              ))}
            </div>
          </div>

          {error && <p className="form-error" role="alert">{error}</p>}

          <div className="settings-note">
            <ShieldCheck size={15} strokeWidth={2} />
            <p>
              Key 只保存在这台设备的 localStorage 里，请求由浏览器直接发往你填的 Base URL，不经过任何中转服务器。
            </p>
          </div>

          <footer className="settings-foot">
            <button
              type="button"
              className="text-btn danger"
              onClick={() => {
                setApiKey("");
                setError(null);
              }}
              disabled={!apiKey}
            >
              <Trash2 size={14} />
              清除 Key
            </button>
            <div className="settings-foot-right">
              <span className={`mode-preview${willUseApi ? " api" : ""}`}>
                <i />
                {willUseApi ? "保存后接入模型" : "未填 Key · 保存后看离线演示"}
              </span>
              <button type="button" className="paper-btn ghost" onClick={onClose}>
                取消
              </button>
              <button type="submit" className="paper-btn primary">
                保存设置
              </button>
            </div>
          </footer>
        </form>
      </section>
    </div>
  );
}
