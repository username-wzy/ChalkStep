/**
 * Turns coach steps into board frames. Pure apart from generating frame ids
 * (injectable for deterministic tests).
 */
import { applyCoachOps, cloneElements } from "../coach/adapter";
import type { CoachStep, SceneElement } from "../coach/types";
import type { Frame } from "./types";

export function createId(): string {
  try {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
      return crypto.randomUUID();
    }
  } catch {
    /* fall through to the random fallback */
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

/**
 * Renders a list of steps onto the board, starting from `baseElements` (the
 * confirmed prefix board). Each returned frame is a complete snapshot:
 * previous elements dim to 35 and the step's own ops sit at 100.
 */
export function buildFramesFromSteps(
  steps: readonly CoachStep[],
  baseElements: readonly SceneElement[],
  startStep: number,
  makeId: () => string = createId,
): Frame[] {
  let elements = cloneElements(baseElements);
  const frames: Frame[] = [];
  steps.forEach((step, index) => {
    const result = applyCoachOps(elements, step, { mode: "main", step: startStep + index });
    elements = result.elements;
    frames.push({
      id: makeId(),
      elements,
      say: step.say,
      ...(step.stage ? { stage: step.stage } : {}),
      done: Boolean(step.done),
      step: startStep + index,
      qaHistory: [],
    });
  });
  return frames;
}

/** Short title derived from the first line of the pasted problem. */
export function deriveTitle(problem: string): string {
  const clean = problem
    .split(/\r?\n/)[0]
    .replace(/[#>*`_~]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  const chars = Array.from(clean || "新题");
  return chars.length > 20 ? `${chars.slice(0, 20).join("")}…` : chars.join("");
}
