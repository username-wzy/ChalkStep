/**
 * Builders for the request payloads sent to the coach model. Pure functions
 * of session facts, so they can be unit-tested without React or a network.
 */
import { summarizeBoard } from "../coach/adapter";
import {
  BOARD_HEIGHT,
  BOARD_WIDTH,
  type BoardItem,
  type CoachPlanRequestContext,
  type CoachRequestContext,
  type CoachRevisionRequestContext,
  type QaExchange,
  type RedMarkContext,
  type SceneElement,
} from "../coach/types";
import { toStepSummary } from "./scene";
import type { Frame } from "./types";

/** The last `count` main-line captions up to and including `cursor`. */
export function recentSays(frames: readonly Frame[], cursor: number, count: number): string[] {
  return frames.slice(Math.max(0, cursor - count + 1), cursor + 1).map((item) => item.say);
}

export function buildPlanContext(problem: string): CoachPlanRequestContext {
  return { problem };
}

export interface QaContextInput {
  problem: string;
  /** 1-based step number shown to the model. */
  step: number;
  scene: readonly SceneElement[];
  says: readonly string[];
  question: string;
  redMarks: RedMarkContext | null;
  qaHistory: readonly QaExchange[];
  hasImage: boolean;
}

export function buildQaContext(input: QaContextInput): CoachRequestContext {
  return {
    phase: "qa",
    problem: input.problem,
    step: input.step,
    board: {
      width: BOARD_WIDTH,
      height: BOARD_HEIGHT,
      elements: summarizeBoard(input.scene),
    },
    recentSays: [...input.says],
    question: input.question,
    redMarks: input.redMarks,
    qaHistory: input.qaHistory.map((item) => ({ ...item })),
    hasImage: input.hasImage,
  };
}

export interface RevisionContextInput {
  problem: string;
  lessonTitle: string;
  frame: Frame;
  /** Frames strictly before the current step; their board snapshot is the base. */
  prefixFrames: readonly Frame[];
  baseElements: readonly SceneElement[];
  qaHistory: readonly QaExchange[];
  /** Frames from the current step to the end of the old lesson. */
  continuationFrames: readonly Frame[];
}

export function buildRevisionContext(input: RevisionContextInput): CoachRevisionRequestContext {
  return {
    problem: input.problem,
    ...(input.lessonTitle ? { title: input.lessonTitle } : {}),
    step: input.frame.step,
    board: {
      width: BOARD_WIDTH,
      height: BOARD_HEIGHT,
      elements: summarizeBoard(input.baseElements) as BoardItem[],
    },
    prefix: input.prefixFrames.map(toStepSummary),
    qaHistory: input.qaHistory.map((item) => ({ ...item })),
    oldSteps: input.continuationFrames.map(toStepSummary),
  };
}
