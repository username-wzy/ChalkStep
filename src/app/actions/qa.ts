/** QA branch actions: ask on the current step, follow up, return to main line. */
import {
  applyCoachOps,
  cloneElements,
  dimElements,
  getRedMarkContext,
  removeQaElements,
} from "../../coach/adapter";
import type { CoachTurn, QaExchange } from "../../coach/types";
import { buildQaContext, recentSays } from "../contexts";
import { MAX_QUESTION_LENGTH } from "../copy";
import {
  appendFrameQa,
  mergeQaBaseElements,
  restoreFrameWithQaExtras,
  updateFrame,
} from "../scene";
import { isAbortedError, type SessionCore } from "../session";
import type { QaInfo } from "../types";

const DEFAULT_QUESTION = "这一步我没太跟上，能换个说法吗？";
const FOLLOWUP_QUESTION = "还是有点绕，能再直白一点吗？";
const DEMO_THINK_MS = 280;
const QA_THINK_MS = 300;
/** How many recent captions go to the model: first ask / follow-up. */
const QA_RECENT_SAYS = 5;
const FOLLOWUP_RECENT_SAYS = 4;

export interface QaActions {
  askQuestion(rawInput?: string): Promise<void>;
  askFollowUp(rawInput?: string): Promise<void>;
  exitQa(): void;
}

export interface QaActionDeps {
  startApiLesson(rawText?: string): Promise<void>;
}

function normalizeQuestion(rawInput: string | undefined, fallbackInput: string, fallback: string): string {
  const question = (rawInput !== undefined ? rawInput : fallbackInput).trim() || fallback;
  return Array.from(question).slice(0, MAX_QUESTION_LENGTH).join("");
}

export function createQaActions(core: SessionCore, deps: QaActionDeps): QaActions {
  const askQuestion = async (rawInput?: string): Promise<void> => {
    const state = core.getState();
    if (state.loading) return;
    if (state.phase === "IDLE") {
      await deps.startApiLesson(rawInput ?? state.input);
      return;
    }
    if (state.phase === "QA_BRANCH") {
      await askFollowUp(rawInput);
      return;
    }

    const cur = state.cursor;
    const currentFrame = state.frames[cur];
    if (!currentFrame) return;
    // Prior Q&A on this step (e.g. asked, returned to main, asking again).
    const priorQa = currentFrame.qaHistory ?? [];
    const question = normalizeQuestion(rawInput, state.input, DEFAULT_QUESTION);
    const mode = state.activeMode ?? "api";

    const scene = removeQaElements(core.sceneFromBoard(currentFrame.elements));
    const redMarks = getRedMarkContext(scene);
    core.setState({ frames: updateFrame(state.frames, cur, { elements: cloneElements(scene) }) });
    const baseElements = dimElements(scene, 35);

    const { token, controller } = core.beginRun();
    core.clearToast();
    core.setState({ penActive: false, loading: "qa" });
    core.deps.board.setPen(false);

    try {
      let turn: CoachTurn;
      if (mode === "demo") {
        await core.sleep(QA_THINK_MS);
        if (!core.isCurrentRun(token)) return;
        turn = core.deps.demo.buildAnswer({ stepIndex: cur, question, redMarks });
      } else {
        let imageDataUrl: string | null = null;
        if (core.getState().settings.includeScreenshot) {
          imageDataUrl = await core.captureBoard(scene);
          if (!core.isCurrentRun(token)) return;
        }
        const latest = core.getState();
        turn = await core.deps.api.requestTurn({
          settings: latest.settings,
          context: buildQaContext({
            problem: latest.problem,
            step: cur + 1,
            scene,
            says: recentSays(latest.frames, cur, QA_RECENT_SAYS),
            question,
            redMarks,
            qaHistory: priorQa,
            hasImage: Boolean(imageDataUrl),
          }),
          imageDataUrl,
          signal: controller.signal,
        });
        if (!core.isCurrentRun(token)) return;
      }

      const result = applyCoachOps(baseElements, turn, {
        mode: "qa",
        step: currentFrame.step,
        qaRound: 1,
        dimExisting: false,
      });
      const exchange: QaExchange = { question, answer: turn.say };
      const nextHistory = [...priorQa, exchange];
      // Remember the Q&A on this step: it unlocks "rewrite from here".
      core.setState({ frames: appendFrameQa(core.getState().frames, cur, nextHistory) });
      const qaInfo: QaInfo = {
        // Keep coach elements erased during this QA branch erased across
        // follow-ups; the saved main-line frame stays untouched.
        baseElements: removeQaElements(result.elements),
        frameIndex: cur,
        step: currentFrame.step,
        round: 1,
        say: turn.say,
        ...(turn.stage ? { stage: turn.stage } : {}),
        lastQuestion: question,
        history: nextHistory,
      };
      core.setState({ qa: qaInfo, phase: "QA_BRANCH", loading: null, input: "" });
      core.applyScene(result.elements);
    } catch (error) {
      if (!core.isCurrentRun(token)) return;
      core.setState({ loading: null });
      if (isAbortedError(error)) return;
      core.showError(error, () => void askQuestion(question));
    }
  };

  const askFollowUp = async (rawInput?: string): Promise<void> => {
    const state = core.getState();
    const qaNow = state.qa;
    if (!qaNow) return;
    const cur = qaNow.frameIndex;
    const question = normalizeQuestion(rawInput, state.input, FOLLOWUP_QUESTION);
    const mode = state.activeMode ?? "api";

    const scene = core.deps.board.getElements() ?? [];
    // Base = previous QA base + any red strokes the user added during QA.
    // Previous temporary QA annotations are dropped.
    const newBase = mergeQaBaseElements(qaNow.baseElements, scene);
    const redMarks = getRedMarkContext(newBase);

    const { token, controller } = core.beginRun();
    core.clearToast();
    core.setState({ penActive: false, loading: "followup" });
    core.deps.board.setPen(false);

    try {
      let turn: CoachTurn;
      if (mode === "demo") {
        await core.sleep(DEMO_THINK_MS);
        if (!core.isCurrentRun(token)) return;
        turn = core.deps.demo.buildAnswer({
          stepIndex: Math.max(0, qaNow.step - 1),
          question,
          redMarks,
        });
      } else {
        let imageDataUrl: string | null = null;
        if (core.getState().settings.includeScreenshot) {
          imageDataUrl = await core.captureBoard(newBase);
          if (!core.isCurrentRun(token)) return;
        }
        const latest = core.getState();
        turn = await core.deps.api.requestTurn({
          settings: latest.settings,
          context: buildQaContext({
            problem: latest.problem,
            step: qaNow.step,
            scene: newBase,
            says: recentSays(latest.frames, cur, FOLLOWUP_RECENT_SAYS),
            question,
            redMarks,
            qaHistory: qaNow.history,
            hasImage: Boolean(imageDataUrl),
          }),
          imageDataUrl,
          signal: controller.signal,
        });
        if (!core.isCurrentRun(token)) return;
      }

      const qaRound = qaNow.round + 1;
      const result = applyCoachOps(newBase, turn, {
        mode: "qa",
        step: qaNow.step,
        qaRound,
        dimExisting: false,
      });
      const exchange: QaExchange = { question, answer: turn.say };
      const nextHistory = [...qaNow.history, exchange];
      core.setState({ frames: appendFrameQa(core.getState().frames, cur, nextHistory) });
      const nextQa: QaInfo = {
        ...qaNow,
        baseElements: removeQaElements(result.elements),
        round: qaRound,
        say: turn.say,
        ...(turn.stage ? { stage: turn.stage } : {}),
        lastQuestion: question,
        history: nextHistory,
      };
      core.setState({ qa: nextQa, loading: null, input: "" });
      core.applyScene(result.elements);
    } catch (error) {
      if (!core.isCurrentRun(token)) return;
      core.setState({ loading: null });
      if (isAbortedError(error)) return;
      core.showError(error, () => void askFollowUp(question));
    }
  };

  const exitQa = (): void => {
    const state = core.getState();
    const qaNow = state.qa;
    if (!qaNow) return;
    const frame = state.frames[qaNow.frameIndex];
    const scene = core.deps.board.getElements() ?? [];
    // Preserve red strokes drawn while in QA branch, drop temporary QA marks.
    const restored = restoreFrameWithQaExtras(frame ? frame.elements : [], scene);
    core.setState({
      frames: updateFrame(state.frames, qaNow.frameIndex, { elements: restored }),
      qa: null,
      phase: "STEPPING",
      loading: null,
      input: "",
    });
    core.clearToast();
    core.applyScene(restored);
  };

  return { askQuestion, askFollowUp, exitQa };
}
