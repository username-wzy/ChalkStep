/** Local playback actions: back / forward / outline jump / "next" button / clear red. */
import { clearUserRedMarks, cloneElements, removeQaElements } from "../../coach/adapter";
import {
  selectCarriedRedMarks,
  updateFrame,
} from "../scene";
import type { SessionCore } from "../session";

export interface NavigationActions {
  goBack(): void;
  navigateForward(): void;
  jumpTo(target: number): void;
  nextStep(): void;
  clearRed(): void;
}

export interface NavigationActionDeps {
  startApiLesson(rawText?: string): Promise<void>;
  exitQa(): void;
}

export function createNavigationActions(
  core: SessionCore,
  deps: NavigationActionDeps,
): NavigationActions {
  const goBack = (): void => {
    const state = core.getState();
    if (state.loading || state.phase !== "STEPPING") return;
    const cur = state.cursor;
    if (cur <= 0) return;
    const currentFrame = state.frames[cur];
    if (!currentFrame) return;

    core.clearToast();
    core.setPen(false);
    const sceneNow = removeQaElements(core.sceneFromBoard(currentFrame.elements));
    const updated = updateFrame(state.frames, cur, { elements: cloneElements(sceneNow) });
    const prev = cur - 1;
    core.setState({ frames: updated, cursor: prev, input: "" });
    core.applyScene(updated[prev].elements);
  };

  const navigateForward = (): void => {
    const state = core.getState();
    const cur = state.cursor;
    const all = state.frames;
    const nextFrame = all[cur + 1];
    if (!nextFrame) return;
    const currentFrame = all[cur];
    const sceneNow = removeQaElements(
      core.deps.board.getElements() ??
        (currentFrame ? cloneElements(currentFrame.elements) : []),
    );
    const updated = updateFrame(all, cur, { elements: cloneElements(sceneNow) });
    core.clearToast();
    core.setPen(false);
    // Bring along any new red circles made on the earlier frame, dimmed.
    const carried = selectCarriedRedMarks(sceneNow, nextFrame.elements, 35);
    core.setState({ frames: updated, qa: null, cursor: cur + 1, input: "" });
    core.applyScene([...cloneElements(nextFrame.elements), ...carried]);
  };

  /** Outline jump: works across the whole cached lesson, even from a QA branch. */
  const jumpTo = (target: number): void => {
    const state = core.getState();
    if (state.loading || state.phase === "IDLE") return;
    if (!Number.isInteger(target) || target < 0 || target >= state.frames.length) return;

    const wasQa = state.phase === "QA_BRANCH";
    const qaFrame = wasQa ? state.qa?.frameIndex ?? -1 : -1;
    if (wasQa) {
      // Keep red strokes drawn during QA on that step, drop temp QA marks.
      deps.exitQa();
      // Clicking the step we are already on simply returns to the main line.
      if (target === qaFrame) return;
    }
    const afterQa = core.getState();
    const now = afterQa.cursor;
    if (target === now) return;
    const all = afterQa.frames;
    const currentFrame = all[now];
    if (!currentFrame) return;

    const sceneNow = removeQaElements(core.sceneFromBoard(currentFrame.elements));
    const updated = updateFrame(all, now, { elements: cloneElements(sceneNow) });
    core.clearToast();
    core.setPen(false);
    core.setState({ frames: updated, input: "" });

    const targetFrame = updated[target];
    if (!targetFrame) return;
    let nextScene = cloneElements(targetFrame.elements);
    if (target > now) {
      // Carry freshly drawn red circles forward, dimmed, like navigateForward.
      nextScene = [
        ...nextScene,
        ...selectCarriedRedMarks(sceneNow, targetFrame.elements, 35),
      ];
    }
    core.setState({ cursor: target });
    core.applyScene(nextScene);
  };

  const nextStep = (): void => {
    const state = core.getState();
    if (state.loading) return;
    if (state.phase === "QA_BRANCH") {
      deps.exitQa();
      return;
    }
    if (state.phase === "IDLE") {
      void deps.startApiLesson(state.input);
      return;
    }
    const cur = state.cursor;
    const all = state.frames;
    const frame = all[cur];
    if (!frame) return;
    if (cur < all.length - 1) {
      navigateForward();
      return;
    }
    if (frame.done) core.patchDialogs({ reset: true });
  };

  const clearRed = (): void => {
    const state = core.getState();
    if (state.loading || state.phase !== "STEPPING") return;
    core.clearToast();
    const cur = state.cursor;
    const currentFrame = state.frames[cur];
    const scene = removeQaElements(
      core.sceneFromBoard(currentFrame ? currentFrame.elements : []),
    );
    const cleaned = clearUserRedMarks(scene);
    if (cur >= 0) {
      core.setState({
        frames: updateFrame(state.frames, cur, { elements: cloneElements(cleaned) }),
      });
    }
    core.applyScene(cleaned);
  };

  return { goBack, navigateForward, jumpTo, nextStep, clearRed };
}
