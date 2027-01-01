/** Actions that start a fresh lesson (one-shot API plan or offline demo). */
import { buildPlanContext } from "../contexts";
import { buildFramesFromSteps, deriveTitle } from "../frames";
import { isAbortedError, type SessionCore } from "../session";

const DEMO_PREPARE_MS = 220;

export interface StartActions {
  startApiLesson(rawText?: string): Promise<void>;
  startDemo(): Promise<void>;
}

export function createStartActions(core: SessionCore): StartActions {
  const startApiLesson = async (rawText?: string): Promise<void> => {
    const state = core.getState();
    const text = (rawText ?? state.input).trim();
    if (!text) return;
    const currentSettings = state.settings;
    if (!core.deps.settingsStore.canUseApi(currentSettings)) {
      core.patchDialogs({ settings: true });
      core.showInfo("还没接模型：填个 API Key 就能开讲，或者先看离线演示。");
      return;
    }

    const { token, controller } = core.beginRun();
    core.clearToast();
    core.setState({
      loading: "start",
      penActive: false,
      activeMode: "api",
      phase: "IDLE",
      qa: null,
      frames: [],
      cursor: -1,
      problem: text,
      lessonTitle: "",
    });
    core.deps.board.setPen(false);
    core.applyScene([]);
    core.fitViewSoon();

    try {
      // One request for the whole lesson; playback afterwards is local.
      const plan = await core.deps.api.requestPlan({
        settings: currentSettings,
        context: buildPlanContext(text),
        signal: controller.signal,
      });
      if (!core.isCurrentRun(token)) return;
      const built = buildFramesFromSteps(plan.steps, [], 1, core.makeId);
      if (built.length === 0) throw new Error("整堂课没有生成任何步骤");
      core.setState({
        frames: built,
        cursor: 0,
        phase: "STEPPING",
        activeMode: "api",
        problem: text,
        lessonTitle: plan.title || deriveTitle(text),
        loading: null,
        input: "",
      });
      core.applyScene(built[0].elements);
      core.deps.input.blur();
    } catch (error) {
      if (!core.isCurrentRun(token)) return;
      core.setState({ loading: null });
      if (isAbortedError(error)) return;
      core.showError(error, () => void startApiLesson(text));
    }
  };

  const startDemo = async (): Promise<void> => {
    const { token } = core.beginRun();
    core.clearToast();
    core.setState({
      loading: "start",
      penActive: false,
      phase: "IDLE",
      qa: null,
      frames: [],
      cursor: -1,
    });
    core.deps.board.setPen(false);
    core.applyScene([]);
    core.fitViewSoon();

    await core.sleep(DEMO_PREPARE_MS);
    if (!core.isCurrentRun(token)) return;

    // Preload every step up front; the demo then plays back locally.
    const demo = core.deps.demo;
    const built = buildFramesFromSteps(demo.lesson.turns, [], 1, core.makeId);
    if (built.length === 0) {
      core.setState({ loading: null });
      return;
    }
    core.setState({
      frames: built,
      cursor: 0,
      activeMode: "demo",
      problem: demo.lesson.problem,
      lessonTitle: demo.lesson.title,
      phase: "STEPPING",
      loading: null,
      input: "",
    });
    core.applyScene(built[0].elements);
    core.deps.input.blur();
  };

  return { startApiLesson, startDemo };
}
