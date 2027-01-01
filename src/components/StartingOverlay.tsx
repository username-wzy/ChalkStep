/** Chalk-dot loading state shown while the first lesson plan is being generated. */
export function StartingOverlay() {
  return (
    <div className="starting-layer">
      <div className="chalk-dots" aria-hidden="true">
        <span />
        <span />
        <span />
      </div>
      <p>正在备整堂课，想好全部步骤再开讲…</p>
    </div>
  );
}
