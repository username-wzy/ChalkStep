import { useEffect, useMemo, useRef, useState } from "react";
import { BoardCanvas, type BoardHandle } from "./components/BoardCanvas";
import { TopBar } from "./components/TopBar";
import { EmptyState } from "./components/EmptyState";
import { StartingOverlay } from "./components/StartingOverlay";
import { BoardTools } from "./components/BoardTools";
import { BoardBadge } from "./components/BoardBadge";
import { ZoomRail } from "./components/ZoomRail";
import { Toast } from "./components/Toast";
import { Dock } from "./components/Dock";
import { SettingsModal } from "./components/SettingsModal";
import { ConfirmDialog } from "./components/ConfirmDialog";
import { DiagnosticsModal } from "./components/DiagnosticsModal";
import { DEMO_LESSON } from "./coach/demo";
import { RESET_DIALOG } from "./app/copy";
import { useLessonController, useLessonState } from "./app/react";
import { selectViewModel } from "./app/viewModel";
import type { BoardBridge, InputPort } from "./app/types";

/**
 * Thin composition shell: wires the lesson controller to presentational
 * components. State and business logic live in `src/app/`, markup in
 * `src/components/`.
 */
export default function App() {
  const boardRef = useRef<BoardHandle | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [redCount, setRedCount] = useState(0);
  const [zoom, setZoom] = useState(1);

  const boardBridge = useMemo<BoardBridge>(
    () => ({
      applyScene: (elements) => boardRef.current?.applyScene(elements),
      getElements: () => boardRef.current?.getElements() ?? null,
      getAppState: () => boardRef.current?.getAppState() ?? null,
      fitView: () => boardRef.current?.fitView(),
      setPen: (active) => boardRef.current?.setPen(active),
    }),
    [],
  );
  const inputPort = useMemo<InputPort>(
    () => ({
      focus: () => inputRef.current?.focus(),
      blur: () => inputRef.current?.blur(),
    }),
    [],
  );

  const controller = useLessonController(boardBridge, inputPort);
  const { actions } = controller;
  const state = useLessonState(controller);
  const vm = useMemo(() => selectViewModel(state), [state]);

  useEffect(() => {
    document.title = state.lessonTitle
      ? `${state.lessonTitle} · ChalkStep`
      : "ChalkStep · 一笔一句的算法教练";
  }, [state.lessonTitle]);

  // Let Esc lower the red pen when no dialog is open.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (vm.holdOpen) return;
      if (state.penActive) actions.lowerPen();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [actions, state.penActive, vm.holdOpen]);

  return (
    <div className="app-shell">
      <div className="ambient ambient-one" aria-hidden="true" />
      <div className="ambient ambient-two" aria-hidden="true" />

      <TopBar
        phase={state.phase}
        lessonTitle={state.lessonTitle}
        busy={vm.isBusy}
        canGoBack={vm.canGoBack}
        canRequestNew={vm.canRequestNew}
        apiReady={vm.apiReady}
        modelName={state.settings.model}
        showOutline={vm.showOutline}
        outlineSteps={vm.outlineSteps}
        cursor={state.cursor}
        demoMode={state.activeMode === "demo"}
        onJump={actions.jumpTo}
        onBack={actions.goBack}
        onNewProblem={actions.requestNewProblem}
        onOpenSettings={actions.openSettings}
      />

      <main className="stage">
        <section className="board-shell" aria-label="算法黑板">
          <BoardCanvas
            ref={boardRef}
            penActive={state.penActive}
            onPenActiveChange={actions.onPenActiveChange}
            onRedCountChange={setRedCount}
            onZoomChange={setZoom}
          >
            {vm.isBusy && <div className="canvas-shield" aria-hidden="true" />}

            {state.phase === "IDLE" && !vm.isBusy && (
              <EmptyState
                demoStepCount={DEMO_LESSON.turns.length}
                onStartDemo={() => void actions.startDemo()}
              />
            )}

            {state.phase === "IDLE" && state.loading === "start" && <StartingOverlay />}

            <BoardTools
              showTools={state.phase !== "IDLE"}
              showPenBanner={
                state.penActive && !state.loading && !state.toast && state.phase !== "IDLE"
              }
              penActive={state.penActive}
              showClearRed={redCount > 0 && state.phase !== "QA_BRANCH"}
              disabled={vm.isBusy}
              onTogglePen={actions.togglePen}
              onClearRed={actions.clearRed}
            />

            <BoardBadge text={vm.badgeText} tone={vm.badgeTone} />

            <ZoomRail
              zoom={zoom}
              disabled={vm.isBusy}
              onZoomBy={(factor) => boardRef.current?.zoomBy(factor)}
              onFit={() => boardRef.current?.fitView()}
            />

            <Toast
              toast={state.toast}
              onDiagnose={actions.openDiagnostics}
              onRetry={actions.retryToast}
              onDismiss={actions.dismissToast}
            />
          </BoardCanvas>
        </section>
      </main>

      <Dock
        subtitle={{
          loading: vm.isBusy,
          qa: state.phase === "QA_BRANCH",
          muted: vm.subtitleMuted,
          kicker: vm.subtitleKicker,
          text: vm.subtitleText,
          stage: vm.subtitleStage,
          animKey: vm.subtitleAnimKey,
        }}
        composer={{
          inputRef,
          input: state.input,
          busy: vm.isBusy,
          placeholder: vm.inputPlaceholder,
          ariaLabel: vm.inputAriaLabel,
          phase: state.phase,
          modeBadge: vm.modeBadge,
          modeBadgeText: vm.modeBadgeText,
          modeBadgeTitle: vm.modeBadgeTitle,
          isDoneLatest: vm.isDoneLatest,
          rewriteUnlocked: vm.rewriteUnlocked,
          primaryLabel: vm.primaryLabel,
          primaryDisabled: vm.primaryDisabled,
          primaryTitle: vm.primaryTitle,
          onInputChange: actions.setInput,
          onSubmit: () => void actions.submit(),
          onAsk: () => void actions.askQuestion(),
          onRewrite: () => void actions.rewriteFromHere(),
          onCancel: actions.cancelRequest,
          onNext: actions.nextStep,
          onDemo: () => void actions.startDemo(),
        }}
      />

      {state.dialogs.settings && (
        <SettingsModal
          open
          settings={state.settings}
          onClose={actions.closeSettings}
          onSave={actions.saveSettings}
        />
      )}
      {state.dialogs.diagnostics && (
        <DiagnosticsModal open onClose={actions.closeDiagnostics} />
      )}
      <ConfirmDialog
        open={state.dialogs.reset}
        title={RESET_DIALOG.title}
        body={RESET_DIALOG.body}
        confirmLabel={RESET_DIALOG.confirmLabel}
        cancelLabel={RESET_DIALOG.cancelLabel}
        onCancel={actions.cancelReset}
        onConfirm={actions.confirmReset}
      />
      {vm.holdOpen && (
        <span className="sr-only" aria-live="polite">
          对话框已打开
        </span>
      )}
    </div>
  );
}
