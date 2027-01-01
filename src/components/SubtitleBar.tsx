import { LoaderCircle, PenLine, Sparkles } from "lucide-react";

interface SubtitleBarProps {
  loading: boolean;
  qa: boolean;
  muted: boolean;
  kicker: string;
  text: string;
  stage: string;
  /** Changes whenever the caption should replay its entrance animation. */
  animKey: string;
}

/** Cinema-style caption bar under the board. */
export function SubtitleBar({ loading, qa, muted, kicker, text, stage, animKey }: SubtitleBarProps) {
  return (
    <div
      className={`subtitle-bar${muted ? " muted" : ""}${loading ? " loading" : ""}${qa && !loading ? " qa" : ""}`}
      aria-live="polite"
    >
      <span className="subtitle-kicker">
        {loading ? (
          <LoaderCircle size={13} className="spin" strokeWidth={2.4} />
        ) : qa ? (
          <PenLine size={13} strokeWidth={2.4} />
        ) : (
          <Sparkles size={13} strokeWidth={2.2} />
        )}
        {kicker}
      </span>
      <p className="subtitle-text" key={animKey}>
        {text}
      </p>
      {stage && <span className="subtitle-stage">{stage}</span>}
    </div>
  );
}
