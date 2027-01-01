import type { RefObject } from "react";
import { ArrowRight, Check, CircleHelp, LoaderCircle, Play, RotateCcw, Sparkles } from "lucide-react";
import type { Phase } from "../app/types";

export interface ComposerProps {
  inputRef: RefObject<HTMLInputElement>;
  input: string;
  busy: boolean;
  placeholder: string;
  ariaLabel: string;
  phase: Phase;
  modeBadge: "demo" | "api";
  modeBadgeText: string;
  modeBadgeTitle: string;
  isDoneLatest: boolean;
  rewriteUnlocked: boolean;
  primaryLabel: string;
  primaryDisabled: boolean;
  primaryTitle?: string;
  onInputChange: (value: string) => void;
  onSubmit: () => void;
  onAsk: () => void;
  onRewrite: () => void;
  onCancel: () => void;
  onNext: () => void;
  onDemo: () => void;
}

/** Input row under the board: question box, ask / rewrite / demo / primary. */
export function Composer({
  inputRef,
  input,
  busy,
  placeholder,
  ariaLabel,
  phase,
  modeBadge,
  modeBadgeText,
  modeBadgeTitle,
  isDoneLatest,
  rewriteUnlocked,
  primaryLabel,
  primaryDisabled,
  primaryTitle,
  onInputChange,
  onSubmit,
  onAsk,
  onRewrite,
  onCancel,
  onNext,
  onDemo,
}: ComposerProps) {
  return (
    <form
      className="composer"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}
    >
      <div className={`input-shell${busy ? " is-busy" : ""}`}>
        <span className={`mode-pill ${modeBadge}`} title={modeBadgeTitle}>
          <i aria-hidden="true" />
          {modeBadgeText}
        </span>
        <input
          ref={inputRef}
          className="composer-input"
          value={input}
          onChange={(event) => onInputChange(event.target.value)}
          placeholder={placeholder}
          disabled={busy}
          aria-label={ariaLabel}
          maxLength={2000}
          autoComplete="off"
          spellCheck={false}
        />
      </div>

      <div className="composer-actions">
        {busy ? (
          <button type="button" className="btn ghost" onClick={onCancel}>
            取消
          </button>
        ) : phase !== "IDLE" ? (
          <button
            type="button"
            className="btn ghost ask-btn"
            onClick={onAsk}
            title={phase === "QA_BRANCH" ? "继续追问（不会推进主线）" : "暂停主线，就地答疑"}
          >
            <CircleHelp size={16} strokeWidth={2.1} />
            <span>{phase === "QA_BRANCH" ? "再问一句" : "这里不懂 / 提问"}</span>
          </button>
        ) : null}

        {phase !== "IDLE" && rewriteUnlocked && !busy ? (
          <button
            type="button"
            className="btn ghost rewrite-btn"
            onClick={onRewrite}
            title="保留前面已确认的步骤与红圈，从当前这一步起重写后面的讲解"
          >
            <Sparkles size={15} strokeWidth={2.1} />
            <span>重写后面</span>
          </button>
        ) : null}

        {phase === "IDLE" && !busy && (
          <button
            type="button"
            className="btn ghost demo-btn"
            onClick={onDemo}
            title="不用 API Key，先看一段合并果子的离线演示"
          >
            <Play size={14} fill="currentColor" strokeWidth={0} />
            看演示
          </button>
        )}

        <button
          type="button"
          className={`btn primary primary-btn${isDoneLatest ? " is-done" : ""}`}
          onClick={onNext}
          disabled={primaryDisabled}
          title={primaryTitle}
        >
          {busy ? (
            <LoaderCircle size={17} className="spin" strokeWidth={2.3} />
          ) : phase === "QA_BRANCH" ? (
            <Check size={17} strokeWidth={2.5} />
          ) : isDoneLatest ? (
            <RotateCcw size={16} strokeWidth={2.3} />
          ) : (
            <ArrowRight size={17} strokeWidth={2.4} />
          )}
          <span>{primaryLabel}</span>
        </button>
      </div>
    </form>
  );
}
