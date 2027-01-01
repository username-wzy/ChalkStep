import type { BadgeTone } from "../app/viewModel";

interface BoardBadgeProps {
  text: string;
  tone: BadgeTone;
}

/** Top-right pill describing the current step ("第 3 / 8 笔 · 试错"). */
export function BoardBadge({ text, tone }: BoardBadgeProps) {
  if (!text) return null;
  return (
    <div className={`board-badge ${tone}`}>
      <i />
      {text}
    </div>
  );
}
