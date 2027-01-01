import { RotateCcw, X } from "lucide-react";
import { getCoachLog } from "../coach/client";
import type { ToastState } from "../app/types";

interface ToastProps {
  toast: ToastState | null;
  onDiagnose: () => void;
  onRetry: () => void;
  onDismiss: () => void;
}

/** Error / info toast floating over the board. */
export function Toast({ toast, onDiagnose, onRetry, onDismiss }: ToastProps) {
  if (!toast) return null;
  // The diagnostics entry only makes sense for errors where the client logged something.
  const canDiagnose = toast.tone === "error" && getCoachLog().length > 0;
  return (
    <div className={`toast ${toast.tone}`} role="alert" data-board-ui>
      <span className="toast-mark" aria-hidden="true">
        {toast.tone === "error" ? "!" : "i"}
      </span>
      <span className="toast-text">{toast.message}</span>
      {canDiagnose && (
        <button
          type="button"
          data-board-ui
          className="toast-action toast-diag"
          onClick={onDiagnose}
          title="查看模型原始回复片段和校验错误"
        >
          原因
        </button>
      )}
      {toast.hasRetry && (
        <button type="button" data-board-ui className="toast-action toast-retry" onClick={onRetry}>
          <RotateCcw size={13} strokeWidth={2.2} />
          重试
        </button>
      )}
      <button
        type="button"
        data-board-ui
        className="toast-close"
        onClick={onDismiss}
        aria-label="关闭提示"
      >
        <X size={14} strokeWidth={2.2} />
      </button>
    </div>
  );
}
