/**
 * Public entry point for the lesson session. Composes the framework-free
 * core (`session.ts`) with the action groups in `./actions/*`; no React, no
 * DOM. See `react.ts` for the React hook and `App.tsx` for the UI shell.
 */
import { createNavigationActions } from "./actions/navigation";
import { createQaActions } from "./actions/qa";
import { createRewriteActions } from "./actions/rewrite";
import { createStartActions } from "./actions/start";
import { createUiActions } from "./actions/ui";
import { createSessionCore } from "./session";
import type { LessonActions, LessonController, LessonDeps } from "./types";

export function createLessonController(deps: LessonDeps): LessonController {
  const core = createSessionCore(deps);

  const start = createStartActions(core);
  const qa = createQaActions(core, { startApiLesson: start.startApiLesson });
  const navigation = createNavigationActions(core, {
    startApiLesson: start.startApiLesson,
    exitQa: qa.exitQa,
  });
  const rewrite = createRewriteActions(core);
  const ui = createUiActions(core, {
    startApiLesson: start.startApiLesson,
    askQuestion: qa.askQuestion,
  });

  const actions: LessonActions = {
    setInput: ui.setInput,
    submit: ui.submit,
    startDemo: start.startDemo,
    startApiLesson: start.startApiLesson,
    askQuestion: qa.askQuestion,
    askFollowUp: qa.askFollowUp,
    exitQa: qa.exitQa,
    goBack: navigation.goBack,
    nextStep: navigation.nextStep,
    jumpTo: navigation.jumpTo,
    rewriteFromHere: rewrite.rewriteFromHere,
    togglePen: ui.togglePen,
    lowerPen: ui.lowerPen,
    onPenActiveChange: ui.onPenActiveChange,
    clearRed: navigation.clearRed,
    requestNewProblem: ui.requestNewProblem,
    confirmReset: ui.confirmReset,
    cancelReset: ui.cancelReset,
    openSettings: ui.openSettings,
    closeSettings: ui.closeSettings,
    saveSettings: ui.saveSettings,
    openDiagnostics: ui.openDiagnostics,
    closeDiagnostics: ui.closeDiagnostics,
    cancelRequest: ui.cancelRequest,
    dismissToast: ui.dismissToast,
    retryToast: ui.retryToast,
  };

  return {
    getState: core.getState,
    subscribe: core.subscribe,
    actions,
    dispose: core.dispose,
  };
}
