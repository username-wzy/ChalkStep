import { SubtitleBar } from "./SubtitleBar";
import { Composer, type ComposerProps } from "./Composer";

type SubtitleProps = Parameters<typeof SubtitleBar>[0];

interface DockProps {
  subtitle: SubtitleProps;
  composer: ComposerProps;
}

/** Footer stacking the caption bar above the composer. */
export function Dock({ subtitle, composer }: DockProps) {
  return (
    <footer className="dock">
      <SubtitleBar {...subtitle} />
      <Composer {...composer} />
    </footer>
  );
}
