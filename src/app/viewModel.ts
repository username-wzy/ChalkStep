/**
 * Derives everything the UI displays from the session state. Pure and
 * framework-free: components receive the result, they never re-derive rules.
 */
import { canUseApi } from "../lib/storage";
import {
  IDLE_SUBTITLE,
  INPUT_ARIA_LABELS,
  INPUT_PLACEHOLDERS,
  LOADING_COPY,
  PRIMARY_LOADING_COPY,
} from "./copy";
import type { Frame, LessonState } from "./types";

export interface OutlineStep {
  say: string;
  stage?: string;
  /** True once at least one question has been asked on this step. */
  asked: boolean;
}

export type BadgeTone = "normal" | "qa" | "done";

export interface LessonViewModel {
  isBusy: boolean;
  apiReady: boolean;
  currentFrame: Frame | null;
  atLatest: boolean;
  isDoneLatest: boolean;
  subtitleText: string;
  subtitleMuted: boolean;
  subtitleKicker: string;
  subtitleStage: string;
  subtitleAnimKey: string;
  badgeText: string;
  badgeTone: BadgeTone;
  modeBadge: "demo" | "api";
  modeBadgeText: string;
  modeBadgeTitle: string;
  primaryLabel: string;
  primaryDisabled: boolean;
  primaryTitle: string | undefined;
  rewriteUnlocked: boolean;
  outlineSteps: OutlineStep[];
  showOutline: boolean;
  inputPlaceholder: string;
  inputAriaLabel: string;
  holdOpen: boolean;
  canGoBack: boolean;
  canRequestNew: boolean;
  canTogglePen: boolean;
  settingsReady: boolean;
}

function describeSubtitle(state: LessonState, currentFrame: Frame | null): string {
  if (state.loading) return LOADING_COPY[state.loading];
  if (state.phase === "QA_BRANCH" && state.qa) return state.qa.say;
  if (currentFrame && state.phase === "STEPPING") return currentFrame.say;
  return IDLE_SUBTITLE;
}

function describeKicker(state: LessonState): string {
  if (state.loading) {
    if (state.loading === "rewrite") return "重写中";
    return state.loading === "start" ? "备课中" : "落笔中";
  }
  return state.phase === "QA_BRANCH" ? "答疑" : "教练";
}

function describeStage(state: LessonState, currentFrame: Frame | null, kicker: string): string {
  const raw = state.loading
    ? ""
    : state.phase === "QA_BRANCH" && state.qa
      ? state.qa.stage || "红笔批注"
      : currentFrame && state.phase === "STEPPING"
        ? currentFrame.stage || ""
        : "";
  // Avoid showing the same word twice (e.g. kicker "答疑" + stage "答疑").
  return raw && raw !== kicker ? raw : "";
}

function describeBadge(
  state: LessonState,
  currentFrame: Frame | null,
): { text: string; tone: BadgeTone } {
  if (state.phase === "QA_BRANCH" && state.qa) {
    return { text: `答疑第 ${state.qa.round} 轮 · 主线暂停`, tone: "qa" };
  }
  if (state.phase === "STEPPING" && currentFrame) {
    const replay = state.cursor < state.frames.length - 1;
    const stepPart = `第 ${state.cursor + 1} / ${state.frames.length} 笔`;
    const parts = [replay ? `回看 · ${stepPart}` : stepPart];
    if (currentFrame.stage) parts.push(currentFrame.stage);
    let tone: BadgeTone = "normal";
    if (currentFrame.done && !replay) {
      parts.push("已讲完");
      tone = "done";
    }
    return { text: parts.join(" · "), tone };
  }
  return { text: "", tone: "normal" };
}

export function selectViewModel(state: LessonState): LessonViewModel {
  const currentFrame = state.cursor >= 0 ? state.frames[state.cursor] ?? null : null;
  const atLatest = state.cursor >= 0 && state.cursor === state.frames.length - 1;
  const isDoneLatest = state.phase === "STEPPING" && atLatest && Boolean(currentFrame?.done);
  const isBusy = state.loading !== null;
  const apiReady = canUseApi(state.settings);

  const subtitleKicker = describeKicker(state);
  const badge = describeBadge(state, currentFrame);

  const modeBadge: "demo" | "api" = state.activeMode ?? (apiReady ? "api" : "demo");
  const modeBadgeText =
    modeBadge === "demo" ? "离线演示" : state.settings.model.trim() || "已接入模型";
  const modeBadgeTitle =
    modeBadge === "demo"
      ? "当前使用内置离线演示课程（合并果子）"
      : `当前接入：${state.settings.model} @ ${state.settings.baseUrl}`;

  let primaryLabel: string;
  if (state.loading) primaryLabel = PRIMARY_LOADING_COPY[state.loading];
  else if (state.phase === "QA_BRANCH") primaryLabel = "懂了，回到主线";
  else if (state.phase === "IDLE") primaryLabel = "开始讲题";
  else if (isDoneLatest) primaryLabel = "讲完了 · 换一题";
  else primaryLabel = "懂了，下一步";

  const primaryDisabled = isBusy || (state.phase === "IDLE" && state.input.trim().length === 0);

  // Only steps the user actually asked about unlock the manual rewrite entry,
  // and only API lessons can rewrite (the offline demo is read-only).
  const rewriteUnlocked =
    state.activeMode === "api" &&
    state.cursor >= 0 &&
    (state.phase === "STEPPING" || state.phase === "QA_BRANCH") &&
    (currentFrame?.qaHistory.length ?? 0) > 0;

  const outlineSteps: OutlineStep[] = state.frames.map((item) => ({
    say: item.say,
    ...(item.stage ? { stage: item.stage } : {}),
    asked: item.qaHistory.length > 0,
  }));

  const showOutline =
    state.frames.length > 0 && (state.phase === "STEPPING" || state.phase === "QA_BRANCH");

  const primaryTitle =
    state.phase === "QA_BRANCH"
      ? "清除答疑批注，回到主线"
      : state.phase === "STEPPING" && !atLatest
        ? "前进到已生成的下一步"
        : undefined;

  return {
    isBusy,
    apiReady,
    currentFrame,
    atLatest,
    isDoneLatest,
    subtitleText: describeSubtitle(state, currentFrame),
    subtitleMuted: state.phase === "IDLE" && !state.loading,
    subtitleKicker,
    subtitleStage: describeStage(state, currentFrame, subtitleKicker),
    subtitleAnimKey: `${state.phase}-${state.cursor}-${state.qa?.round ?? 0}-${state.loading ?? ""}`,
    badgeText: badge.text,
    badgeTone: badge.tone,
    modeBadge,
    modeBadgeText,
    modeBadgeTitle,
    primaryLabel,
    primaryDisabled,
    primaryTitle,
    rewriteUnlocked,
    outlineSteps,
    showOutline,
    inputPlaceholder: INPUT_PLACEHOLDERS[state.phase],
    inputAriaLabel: INPUT_ARIA_LABELS[state.phase],
    holdOpen: state.dialogs.settings || state.dialogs.reset || state.dialogs.diagnostics,
    canGoBack: !isBusy && state.phase === "STEPPING" && state.cursor > 0,
    canRequestNew: !isBusy && !(state.phase === "IDLE" && state.frames.length === 0),
    canTogglePen: !isBusy && state.phase !== "IDLE",
    settingsReady: apiReady,
  };
}
