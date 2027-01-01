/**
 * Pure scene / frame operations used by the lesson controller. They never
 * touch the DOM and never mutate their inputs (elements are shallow-copied
 * when an opacity override is needed).
 */
import { cloneElements } from "../coach/adapter";
import type { PlanStepSummary, QaExchange, SceneElement } from "../coach/types";
import type { Frame } from "./types";

const SOURCE_USER_RED = "user-red";

export function sourceOf(element: SceneElement): string | undefined {
  const data = element.customData as Record<string, unknown> | undefined;
  return typeof data?.source === "string" ? data.source : undefined;
}

/** Replaces the board snapshot of one frame, leaving every other frame intact. */
export function updateFrame(
  frames: readonly Frame[],
  index: number,
  patch: Partial<Pick<Frame, "elements" | "qaHistory">>,
): Frame[] {
  return frames.map((item, i) => (i === index ? { ...item, ...patch } : item));
}

export function appendFrameQa(
  frames: readonly Frame[],
  index: number,
  history: readonly QaExchange[],
): Frame[] {
  return updateFrame(frames, index, { qaHistory: history.map((item) => ({ ...item })) });
}

/**
 * Red strokes drawn on a frame that should follow the user forward (or back)
 * to another frame: anything `user-red` on `scene` whose id is not already in
 * `targetElements`, dimmed so it reads as "earlier scribble".
 */
export function selectCarriedRedMarks(
  scene: readonly SceneElement[],
  targetElements: readonly SceneElement[],
  opacity = 35,
): SceneElement[] {
  const targetIds = new Set(targetElements.map((el) => el.id));
  return scene
    .filter((el) => !el.isDeleted && sourceOf(el) === SOURCE_USER_RED && !targetIds.has(el.id))
    .map((el) => cloneElements([el])[0])
    .filter((el): el is SceneElement => Boolean(el))
    .map((el) => ({ ...el, opacity }) as SceneElement);
}

/**
 * Base scene for a QA follow-up: the previous QA base plus red strokes the
 * user added during the QA branch. Temporary QA annotations are dropped.
 */
export function mergeQaBaseElements(
  qaBaseElements: readonly SceneElement[],
  scene: readonly SceneElement[],
): SceneElement[] {
  const merged = new Map<string, SceneElement>();
  for (const el of qaBaseElements) merged.set(el.id, el);
  for (const el of scene) {
    if (el.isDeleted || sourceOf(el) !== SOURCE_USER_RED) continue;
    if (!merged.has(el.id)) merged.set(el.id, { ...el, opacity: 35 } as SceneElement);
  }
  return Array.from(merged.values());
}

/**
 * When leaving a QA branch, restore the saved frame snapshot plus red strokes
 * the user drew during QA (dropped: temporary QA annotations).
 */
export function restoreFrameWithQaExtras(
  frameElements: readonly SceneElement[],
  scene: readonly SceneElement[],
): SceneElement[] {
  const knownIds = new Set(frameElements.map((el) => el.id));
  const extras = scene
    .filter((el) => !el.isDeleted && sourceOf(el) === SOURCE_USER_RED && !knownIds.has(el.id))
    .map((el) => ({ ...el, opacity: 100 }) as SceneElement);
  return [...cloneElements(frameElements), ...cloneElements(extras)];
}

/** Full-opacity copy of a scene for the vision-model screenshot. */
export function brightenElements(elements: readonly SceneElement[]): SceneElement[] {
  return elements.map((el) => ({ ...el, opacity: 100 }) as SceneElement);
}

export function toStepSummary(frame: Frame): PlanStepSummary {
  return {
    step: frame.step,
    ...(frame.stage ? { stage: frame.stage } : {}),
    say: frame.say,
  };
}
