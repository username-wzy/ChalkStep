import { useEffect } from "react";
import { Eraser, X } from "lucide-react";

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  body: string;
  confirmLabel?: string;
  cancelLabel?: string;
  onCancel: () => void;
  onConfirm: () => void;
}

export function ConfirmDialog({
  open,
  title,
  body,
  confirmLabel = "擦掉，换一题",
  cancelLabel = "继续讲",
  onCancel,
  onConfirm,
}: ConfirmDialogProps) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        onCancel();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [open, onCancel]);

  if (!open) return null;

  return (
    <div
      className="modal-scrim"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onCancel();
      }}
    >
      <section className="confirm-card" role="alertdialog" aria-modal="true" aria-labelledby="confirm-title">
        <button type="button" className="icon-btn paper confirm-x" onClick={onCancel} aria-label="关闭">
          <X size={17} />
        </button>
        <div className="confirm-icon">
          <Eraser size={22} strokeWidth={1.9} />
        </div>
        <h2 id="confirm-title">{title}</h2>
        <p>{body}</p>
        <div className="confirm-actions">
          <button type="button" className="paper-btn ghost" onClick={onCancel}>
            {cancelLabel}
          </button>
          <button type="button" className="paper-btn danger" onClick={onConfirm}>
            {confirmLabel}
          </button>
        </div>
      </section>
    </div>
  );
}
