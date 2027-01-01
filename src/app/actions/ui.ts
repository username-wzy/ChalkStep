/** Shell / settings / pen / toast actions that do not belong to a lesson phase. */
import type { ApiSettings } from "../../coach/types";
import type { SessionCore } from "../session";

export interface UiActions {
  setInput(value: string): void;
  submit(): Promise<void>;
  togglePen(): void;
  lowerPen(): void;
  onPenActiveChange(active: boolean): void;
  requestNewProblem(): void;
  confirmReset(): void;
  cancelReset(): void;
  openSettings(): void;
  closeSettings(): void;
  saveSettings(next: ApiSettings): void;
  openDiagnostics(): void;
  closeDiagnostics(): void;
  cancelRequest(): void;
  dismissToast(): void;
  retryToast(): void;
}

export interface UiActionDeps {
  startApiLesson(rawText?: string): Promise<void>;
  askQuestion(rawInput?: string): Promise<void>;
}

export function createUiActions(core: SessionCore, deps: UiActionDeps): UiActions {
  const setInput = (value: string): void => {
    core.setState({ input: value });
  };

  const submit = async (): Promise<void> => {
    const state = core.getState();
    if (state.loading) return;
    if (state.phase === "IDLE") await deps.startApiLesson(state.input);
    else await deps.askQuestion();
  };

  const togglePen = (): void => {
    const state = core.getState();
    if (state.loading || state.phase === "IDLE") return;
    core.clearToast();
    core.setPen(!state.penActive);
  };

  const lowerPen = (): void => {
    if (core.getState().penActive) core.setPen(false);
  };

  const onPenActiveChange = (active: boolean): void => {
    if (core.getState().penActive !== active) core.setState({ penActive: active });
  };

  const requestNewProblem = (): void => {
    const state = core.getState();
    if (state.loading) return;
    const hasWork =
      state.phase !== "IDLE" || (core.deps.board.getElements()?.length ?? 0) > 0;
    if (hasWork) core.patchDialogs({ reset: true });
    else core.deps.input.focus();
  };

  const confirmReset = (): void => {
    core.cancelRun();
    core.clearToast();
    core.setPen(false);
    const state = core.getState();
    core.setState({
      dialogs: { ...state.dialogs, reset: false },
      phase: "IDLE",
      frames: [],
      cursor: -1,
      qa: null,
      activeMode: null,
      lessonTitle: "",
      problem: "",
      input: "",
    });
    core.applyScene([]);
    core.afterPaint(() => {
      core.deps.board.fitView();
      core.deps.input.focus();
    });
  };

  const cancelReset = (): void => {
    core.patchDialogs({ reset: false });
  };

  const openSettings = (): void => {
    if (core.getState().loading) return;
    if (core.getState().penActive) core.setPen(false);
    core.patchDialogs({ settings: true });
  };

  const closeSettings = (): void => {
    core.patchDialogs({ settings: false });
  };

  const saveSettings = (next: ApiSettings): void => {
    const state = core.getState();
    core.setState({
      settings: next,
      dialogs: { ...state.dialogs, settings: false },
    });
    core.deps.settingsStore.save(next);
    if (core.deps.settingsStore.canUseApi(next)) {
      core.showInfo(`已保存：${next.model} 就绪。`);
    } else {
      core.showInfo("已保存。还没填 Key，当前可以看离线演示。");
    }
  };

  const openDiagnostics = (): void => {
    core.patchDialogs({ diagnostics: true });
  };

  const closeDiagnostics = (): void => {
    core.patchDialogs({ diagnostics: false });
  };

  const cancelRequest = (): void => {
    core.cancelRun();
  };

  const dismissToast = (): void => {
    core.clearToast();
  };

  const retryToast = (): void => {
    const action = core.takeRetry();
    core.clearToast();
    action?.();
  };

  return {
    setInput,
    submit,
    togglePen,
    lowerPen,
    onPenActiveChange,
    requestNewProblem,
    confirmReset,
    cancelReset,
    openSettings,
    closeSettings,
    saveSettings,
    openDiagnostics,
    closeDiagnostics,
    cancelRequest,
    dismissToast,
    retryToast,
  };
}
