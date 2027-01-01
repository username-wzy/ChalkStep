import { useEffect, useMemo } from "react";
import { X } from "lucide-react";
import { getCoachLog } from "../coach/client";

interface DiagnosticsModalProps {
  open: boolean;
  onClose: () => void;
}

/**
 * Shows the in-memory request diagnostics (last 40 entries) so a protocol
 * failure can be inspected without opening DevTools. Never persisted.
 */
export function DiagnosticsModal({ open, onClose }: DiagnosticsModalProps) {
  const entries = useMemo(() => (open ? [...getCoachLog()].reverse() : []), [open]);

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

  if (!open) return null;

  return (
    <div
      className="modal-scrim"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        className="settings-card diagnostics-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="diagnostics-title"
      >
        <header className="settings-head">
          <div>
            <p className="eyebrow">
              <span className="eyebrow-dot" aria-hidden="true" />
              请求诊断
            </p>
            <h2 id="diagnostics-title">最近发生了什么</h2>
          </div>
          <button type="button" className="icon-btn paper" onClick={onClose} aria-label="关闭诊断">
            <X size={16} strokeWidth={2.2} />
          </button>
        </header>

        <div className="diagnostics-body">
          {entries.length === 0 ? (
            <p className="diagnostics-empty">还没有请求记录。发起一次讲题或提问后再来看。</p>
          ) : (
            entries.map((entry, index) => (
              <article className="diagnostics-entry" key={`${entry.at}-${index}`}>
                <header className="diagnostics-entry-head">
                  <span className="diagnostics-event">{entry.event}</span>
                  <time>{new Date(entry.at).toLocaleTimeString()}</time>
                </header>
                {entry.detail ? (
                  <pre className="diagnostics-detail">{JSON.stringify(entry.detail, null, 2)}</pre>
                ) : null}
              </article>
            ))
          )}
          <p className="diagnostics-note">
            记录只保存在当前页面内存里，刷新即清空。raw / firstRaw / secondRaw 是模型原始回复的截断片段（最多 600 字），只用于排查格式问题。
          </p>
        </div>
      </section>
    </div>
  );
}
