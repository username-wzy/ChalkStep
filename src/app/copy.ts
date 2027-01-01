/** User-facing copy for the lesson shell, kept out of logic and markup. */
import type { LoadingKind, Phase } from "./types";

export const LOADING_COPY: Record<LoadingKind, string> = {
  start: "教练在备整堂课，把每一步都想好再开讲…",
  qa: "教练在看你圈的地方…",
  followup: "教练在想怎么答得更直白…",
  rewrite: "教练在重写这一步往后的板书…",
};

export const PRIMARY_LOADING_COPY: Record<LoadingKind, string> = {
  start: "正在备整堂课…",
  qa: "正在看红圈…",
  followup: "正在想…",
  rewrite: "正在重写…",
};

export const IDLE_SUBTITLE = "黑板空着。把题丢进来，我们一笔一笔拆。";

export const INPUT_PLACEHOLDERS: Record<Phase, string> = {
  IDLE: "把算法题贴进来，比如：合并果子，每次合并两堆，求最小总代价…",
  QA_BRANCH: "还想追问什么？也可以再圈一处（不填就直接追问）",
  STEPPING: "哪里没跟上？先圈一下，再补一句（不填也行）",
};

export const INPUT_ARIA_LABELS: Record<Phase, string> = {
  IDLE: "输入算法题目",
  QA_BRANCH: "补充问题",
  STEPPING: "补充问题",
};

export const RESET_DIALOG = {
  title: "擦掉这块黑板？",
  body: "当前讲解、历史步骤和红笔圈画都会清空，API 设置会保留。",
  confirmLabel: "擦掉，换一题",
  cancelLabel: "继续讲",
} as const;

export const MAX_QUESTION_LENGTH = 300;
