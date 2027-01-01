/**
 * React binding for the lesson controller. This is the only place where the
 * framework-free controller is connected to React and to the real browser
 * implementations of the ports.
 */
import { useMemo, useSyncExternalStore } from "react";
import {
  requestCoachPlan,
  requestCoachRevision,
  requestCoachTurn,
} from "../coach/client";
import { DEMO_LESSON, buildDemoAnswer } from "../coach/demo";
import { captureBoardSnapshot } from "../lib/capture";
import { canUseApi, loadSettings, saveSettings } from "../lib/storage";
import { createLessonController } from "./controller";
import type {
  BoardBridge,
  InputPort,
  LessonController,
  LessonDeps,
  LessonState,
} from "./types";

const defaultApi: LessonDeps["api"] = {
  requestPlan: requestCoachPlan,
  requestTurn: requestCoachTurn,
  requestRevision: requestCoachRevision,
};

const defaultSettingsStore: NonNullable<LessonDeps["settingsStore"]> = {
  load: loadSettings,
  save: saveSettings,
  canUseApi,
};

const defaultDemo: NonNullable<LessonDeps["demo"]> = {
  lesson: DEMO_LESSON,
  buildAnswer: buildDemoAnswer,
};

const defaultCapture: NonNullable<LessonDeps["capture"]> = (elements, appState) =>
  captureBoardSnapshot(elements, appState);

/**
 * Creates (once) the lesson controller for this component. `board` and
 * `input` must be stable references (useMemo / refs), not fresh literals.
 */
export function useLessonController(
  board: BoardBridge,
  input: InputPort,
  overrides: Partial<LessonDeps> = {},
): LessonController {
  return useMemo(
    () =>
      createLessonController({
        api: defaultApi,
        settingsStore: defaultSettingsStore,
        demo: defaultDemo,
        capture: defaultCapture,
        ...overrides,
        board,
        input,
      }),
    // `overrides` is only read on first creation (tests pass stable fakes).
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [board, input],
  );
}

/** Subscribes the calling component to the controller's state. */
export function useLessonState(controller: LessonController): LessonState {
  return useSyncExternalStore(controller.subscribe, controller.getState, controller.getState);
}
