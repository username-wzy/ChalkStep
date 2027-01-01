import { useEffect, useState } from "react";
import { ChevronDown, ListTree, X } from "lucide-react";

export interface OutlineStep {
  say: string;
  stage?: string;
  /** True once at least one question has been asked on this step. */
  asked: boolean;
}

interface PlanOutlineProps {
  steps: OutlineStep[];
  /** 0-based index of the step currently on the board. */
  cursor: number;
  /** True while the main line is suspended in a QA branch. */
  qaActive: boolean;
  /** Offline demo (or other read-only) mode: shows a hint instead of rewrite. */
  demoMode: boolean;
  disabled?: boolean;
  onJump: (index: number) => void;
}

/**
 * Top-bar progress capsule ("第 3 / 8 笔 ▾") that opens the full lesson
 * outline. Desktop shows a floating panel under the chip; narrow screens get
 * a bottom sheet. Steps already asked about carry a red "问过" marker.
 */
export function PlanOutline({
  steps,
  cursor,
  qaActive,
  demoMode,
  disabled = false,
  onJump,
}: PlanOutlineProps) {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open]);

  useEffect(() => {
    if (steps.length === 0 && open) setOpen(false);
  }, [open, steps.length]);

  if (steps.length === 0) return null;

  const close = () => setOpen(false);
  const total = steps.length;
  const current = Math.min(Math.max(cursor, 0), total - 1);

  return (
    <div className={`outline${open ? " is-open" : ""}`}>
      <button
        type="button"
        className="outline-chip"
        onClick={() => setOpen((value) => !value)}
        disabled={disabled}
        aria-haspopup="dialog"
        aria-expanded={open}
        title="打开整堂课目录，直接跳到任意一步"
      >
        <ListTree size={14} strokeWidth={2.2} />
        <span className="outline-chip-label">
          第 {current + 1} / {total} 笔
        </span>
        <ChevronDown size={13} strokeWidth={2.3} className="outline-caret" />
      </button>

      {open && (
        <>
          <div className="outline-scrim" aria-hidden="true" onClick={close} />
          <div className="outline-pop" role="dialog" aria-label="整堂课目录">
            <div className="outline-head">
              <div className="outline-head-copy">
                <p className="outline-title">整堂课目录</p>
                <p className="outline-sub">
                  {total} 笔 · 点一下直接跳过去{qaActive ? "（先回到主线）" : ""}
                </p>
              </div>
              <button type="button" className="outline-close" onClick={close} aria-label="关闭目录">
                <X size={15} strokeWidth={2.2} />
              </button>
            </div>

            <ol className="outline-list">
              {steps.map((item, index) => {
                const active = index === current;
                return (
                  <li key={index}>
                    <button
                      type="button"
                      className={`outline-item${active ? " is-current" : ""}${
                        index < current ? " is-past" : ""
                      }`}
                      onClick={() => {
                        close();
                        onJump(index);
                      }}
                      aria-current={active ? "step" : undefined}
                    >
                      <span className="outline-num">{index + 1}</span>
                      <span className="outline-copy">
                        <span className="outline-say">{item.say}</span>
                        <span className="outline-meta">
                          {item.stage && <span className="outline-stage">{item.stage}</span>}
                          {item.asked && (
                            <span className="outline-asked">
                              <i aria-hidden="true" />
                              问过
                            </span>
                          )}
                          {active && <span className="outline-now">当前</span>}
                        </span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ol>

            {demoMode && (
              <p className="outline-note">
                离线演示可回看与提问；接入模型后，提问过的步骤会解锁「重写后面」，从那里改写后续。
              </p>
            )}
          </div>
        </>
      )}
    </div>
  );
}
