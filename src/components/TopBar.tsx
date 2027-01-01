import { ArrowLeft, RotateCcw, Settings2 } from "lucide-react";
import { PlanOutline, type OutlineStep } from "./PlanOutline";
import type { Phase } from "../app/types";

interface TopBarProps {
  phase: Phase;
  lessonTitle: string;
  busy: boolean;
  canGoBack: boolean;
  canRequestNew: boolean;
  apiReady: boolean;
  modelName: string;
  showOutline: boolean;
  outlineSteps: OutlineStep[];
  cursor: number;
  demoMode: boolean;
  onJump: (index: number) => void;
  onBack: () => void;
  onNewProblem: () => void;
  onOpenSettings: () => void;
}

export function TopBar({
  phase,
  lessonTitle,
  busy,
  canGoBack,
  canRequestNew,
  apiReady,
  modelName,
  showOutline,
  outlineSteps,
  cursor,
  demoMode,
  onJump,
  onBack,
  onNewProblem,
  onOpenSettings,
}: TopBarProps) {
  return (
    <header className="topbar">
      <div className="brand" aria-label="ChalkStep">
        <span className="brand-mark" aria-hidden="true">
          <svg viewBox="0 0 36 36" role="presentation">
            <rect x="3" y="3" width="30" height="30" rx="9" fill="#f4d35e" />
            <path
              d="M9 22.5c3.2-6.8 6.8-7.6 8.7-2.8 1.4 3.6 4.1 3.3 5.4-.6 1-3 2.6-4.4 4.9-4.6"
              fill="none"
              stroke="#14221b"
              strokeWidth="2.7"
              strokeLinecap="round"
            />
            <circle cx="27.4" cy="11.4" r="2.1" fill="#e03131" />
          </svg>
        </span>
        <span className="brand-copy">
          <span className="brand-name">ChalkStep</span>
          <span className="brand-tag">一笔一句 · 算法教练</span>
        </span>
      </div>

      <div className="top-center">
        <div className="lesson-meta" title={lessonTitle || "新题 · 空画板"}>
          <span
            className={`lesson-status-dot${phase === "QA_BRANCH" ? " qa" : phase === "IDLE" ? " idle" : ""}`}
          />
          <span className="lesson-title">{lessonTitle || "新题 · 空画板"}</span>
          {phase === "QA_BRANCH" && <span className="lesson-flag">主线已挂起</span>}
        </div>
        {showOutline && (
          <PlanOutline
            steps={outlineSteps}
            cursor={Math.max(0, cursor)}
            qaActive={phase === "QA_BRANCH"}
            demoMode={demoMode}
            disabled={busy}
            onJump={onJump}
          />
        )}
      </div>

      <nav className="top-actions" aria-label="讲解控制">
        <button
          type="button"
          className="top-btn"
          onClick={onBack}
          disabled={!canGoBack}
          title="回到上一笔（查看历史帧）"
        >
          <ArrowLeft size={16} strokeWidth={2.1} />
          <span>上一步</span>
        </button>
        <button
          type="button"
          className="top-btn"
          onClick={onNewProblem}
          disabled={!canRequestNew}
          title="清空画板，换一道题"
        >
          <RotateCcw size={15} strokeWidth={2.1} />
          <span>新题</span>
        </button>
        <button
          type="button"
          className={`top-btn settings-trigger${apiReady ? " is-ready" : ""}`}
          onClick={onOpenSettings}
          disabled={busy}
          title="配置 OpenAI 兼容模型"
        >
          <Settings2 size={16} strokeWidth={2.1} />
          <span className="settings-trigger-label">{apiReady ? modelName : "接入模型"}</span>
          <i className="settings-status-dot" aria-hidden="true" />
        </button>
      </nav>
    </header>
  );
}
