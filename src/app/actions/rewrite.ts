/** Action: rewrite the current step and everything after it. */
import { cloneElements } from "../../coach/adapter";
import { buildRevisionContext } from "../contexts";
import { buildFramesFromSteps } from "../frames";
import { isAbortedError, type SessionCore } from "../session";

export interface RewriteActions {
  rewriteFromHere(): Promise<void>;
}

/**
 * Rewrites the current step and everything after it. Prefix frames (and their
 * marks) stay untouched; on success the old continuation and this step's Q&A
 * are replaced. Failure or cancel leaves the current view as-is.
 */
export function createRewriteActions(core: SessionCore): RewriteActions {
  const rewriteFromHere = async (): Promise<void> => {
    const state = core.getState();
    if (state.loading) return;
    if (state.phase !== "STEPPING" && state.phase !== "QA_BRANCH") return;
    if (state.activeMode !== "api") return;

    const cur = state.cursor;
    const frame = state.frames[cur];
    if (!frame) return;
    const qaNow = state.phase === "QA_BRANCH" ? state.qa : null;
    const qaHistory = qaNow ? qaNow.history : frame.qaHistory ?? [];
    if (qaHistory.length === 0) return;

    const currentSettings = state.settings;
    if (!core.deps.settingsStore.canUseApi(currentSettings)) {
      core.patchDialogs({ settings: true });
      core.showInfo("改写后续需要先接入模型。");
      return;
    }

    const prefixFrames = state.frames.slice(0, cur);
    const baseElements = cur > 0 ? cloneElements(prefixFrames[cur - 1].elements) : [];
    const context = buildRevisionContext({
      problem: state.problem,
      lessonTitle: state.lessonTitle,
      frame,
      prefixFrames,
      baseElements,
      qaHistory,
      continuationFrames: state.frames.slice(cur),
    });

    const { token, controller } = core.beginRun();
    core.clearToast();
    core.setState({ penActive: false, loading: "rewrite" });
    core.deps.board.setPen(false);

    try {
      const plan = await core.deps.api.requestRevision({
        settings: currentSettings,
        context,
        signal: controller.signal,
      });
      if (!core.isCurrentRun(token)) return;
      if (!Array.isArray(plan.steps) || plan.steps.length === 0) {
        throw new Error("改写结果为空");
      }
      const rebuilt = buildFramesFromSteps(plan.steps, baseElements, cur + 1, core.makeId);
      const nextFrames = [...core.getState().frames.slice(0, cur), ...rebuilt];
      core.setState({
        frames: nextFrames,
        cursor: cur,
        qa: null,
        phase: "STEPPING",
        loading: null,
        input: "",
        ...(plan.title ? { lessonTitle: plan.title } : {}),
      });
      core.applyScene(nextFrames[cur].elements);
      core.showInfo(`已从第 ${cur + 1} 步重写完，后面一共 ${rebuilt.length} 步。`);
    } catch (error) {
      if (!core.isCurrentRun(token)) return;
      core.setState({ loading: null });
      if (isAbortedError(error)) return;
      core.showError(error, () => void rewriteFromHere());
    }
  };

  return { rewriteFromHere };
}
