import { Maximize2, Minus, Plus } from "lucide-react";

interface ZoomRailProps {
  zoom: number;
  disabled: boolean;
  onZoomBy: (factor: number) => void;
  onFit: () => void;
}

/** Bottom-right zoom controls on the board. */
export function ZoomRail({ zoom, disabled, onZoomBy, onFit }: ZoomRailProps) {
  return (
    <div className="zoom-rail" data-board-ui>
      <button
        type="button"
        data-board-ui
        onClick={() => onZoomBy(1 / 1.15)}
        disabled={disabled}
        aria-label="缩小画板"
        title="缩小"
      >
        <Minus size={15} strokeWidth={2.2} />
      </button>
      <button
        type="button"
        data-board-ui
        className="zoom-value"
        onClick={onFit}
        disabled={disabled}
        title="点击适应画板"
      >
        {Math.round(zoom * 100)}%
      </button>
      <button
        type="button"
        data-board-ui
        onClick={() => onZoomBy(1.15)}
        disabled={disabled}
        aria-label="放大画板"
        title="放大"
      >
        <Plus size={15} strokeWidth={2.2} />
      </button>
      <span className="zoom-divider" aria-hidden="true" />
      <button
        type="button"
        data-board-ui
        onClick={onFit}
        disabled={disabled}
        aria-label="适应画板"
        title="适应画板"
      >
        <Maximize2 size={14} strokeWidth={2.1} />
      </button>
    </div>
  );
}
