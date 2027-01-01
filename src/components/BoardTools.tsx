import { Eraser, PenLine } from "lucide-react";

interface BoardToolsProps {
  /** Board tools are only offered once a lesson is active. */
  showTools: boolean;
  /** Floating hint shown while the red pen is up. */
  showPenBanner: boolean;
  penActive: boolean;
  showClearRed: boolean;
  disabled: boolean;
  onTogglePen: () => void;
  onClearRed: () => void;
}

/** Red-pen hint, pencil toggle and "clear red marks" button on the board. */
export function BoardTools({
  showTools,
  showPenBanner,
  penActive,
  showClearRed,
  disabled,
  onTogglePen,
  onClearRed,
}: BoardToolsProps) {
  return (
    <>
      {showPenBanner && (
        <div className="pen-banner" aria-live="polite">
          <span className="red-dot" />
          红笔已拿起 · 在图上圈出不懂的地方
          <kbd>Esc</kbd>
          放下
        </div>
      )}

      {showTools && (
        <div className="board-tools" data-board-ui>
          <button
            type="button"
            data-board-ui
            className={`board-tool pen-tool${penActive ? " is-active" : ""}`}
            onClick={onTogglePen}
            disabled={disabled}
            aria-pressed={penActive}
            title={penActive ? "放下红笔（Esc）" : "拿起红笔，在画板上圈画"}
          >
            <PenLine size={16} strokeWidth={2.2} />
            <span>{penActive ? "红笔圈画中" : "红笔圈画"}</span>
          </button>
          {showClearRed && (
            <button
              type="button"
              data-board-ui
              className="board-tool"
              onClick={onClearRed}
              disabled={disabled}
              title="清掉自己画的红笔，保留教练的板书"
            >
              <Eraser size={15} strokeWidth={2.1} />
              <span>清红笔</span>
            </button>
          )}
        </div>
      )}
    </>
  );
}
