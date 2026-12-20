import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { Excalidraw, CaptureUpdateAction } from "@excalidraw/excalidraw";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import {
  BOARD_HEIGHT,
  BOARD_WIDTH,
  RED_PEN_COLOR,
  type SceneElement,
} from "../coach/types";

type AppState = ReturnType<ExcalidrawImperativeAPI["getAppState"]>;

export interface BoardHandle {
  applyScene: (elements: readonly SceneElement[]) => void;
  getElements: () => SceneElement[];
  getAppState: () => AppState | null;
  fitView: () => void;
  zoomBy: (factor: number) => void;
  setPen: (active: boolean) => void;
}

interface BoardCanvasProps {
  penActive: boolean;
  onPenActiveChange: (active: boolean) => void;
  onRedCountChange: (count: number) => void;
  onZoomChange?: (zoom: number) => void;
  children?: ReactNode;
}

const UI_OPTIONS = {
  canvasActions: {
    changeViewBackgroundColor: false,
    clearCanvas: false,
    export: false as const,
    loadScene: false,
    saveToActiveFile: false,
    toggleTheme: false,
    saveAsImage: false,
  },
  tools: { image: false },
};

function cloneScene(elements: readonly SceneElement[]): SceneElement[] {
  try {
    return structuredClone(elements) as SceneElement[];
  } catch {
    return JSON.parse(JSON.stringify(elements)) as SceneElement[];
  }
}

function sourceOf(element: SceneElement): string | undefined {
  const data = element.customData as Record<string, unknown> | undefined;
  return typeof data?.source === "string" ? data.source : undefined;
}

export const BoardCanvas = forwardRef<BoardHandle, BoardCanvasProps>(function BoardCanvas(
  { penActive, onPenActiveChange, onRedCountChange, onZoomChange, children },
  ref,
) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const apiRef = useRef<ExcalidrawImperativeAPI | null>(null);
  const [apiReady, setApiReady] = useState(false);

  const elementsRef = useRef<SceneElement[]>([]);
  const knownIdsRef = useRef<Set<string>>(new Set());
  const pointerDownRef = useRef(false);
  const finalizeTimerRef = useRef<number | null>(null);
  const penActiveRef = useRef(penActive);
  const redCountRef = useRef(0);
  const zoomRef = useRef(1);
  const [zoom, setZoom] = useState(1);

  const onPenActiveChangeRef = useRef(onPenActiveChange);
  const onRedCountChangeRef = useRef(onRedCountChange);
  const onZoomChangeRef = useRef(onZoomChange);
  onPenActiveChangeRef.current = onPenActiveChange;
  onRedCountChangeRef.current = onRedCountChange;
  onZoomChangeRef.current = onZoomChange;

  const publishZoom = useCallback((value: number) => {
    zoomRef.current = value;
    setZoom(value);
    onZoomChangeRef.current?.(value);
  }, []);

  const syncRedCount = useCallback((elements: readonly SceneElement[]) => {
    const count = elements.filter((el) => !el.isDeleted && sourceOf(el) === "user-red").length;
    if (count !== redCountRef.current) {
      redCountRef.current = count;
      onRedCountChangeRef.current(count);
    }
  }, []);

  const fitView = useCallback(() => {
    const api = apiRef.current;
    const host = hostRef.current;
    if (!api || !host) return;
    const vw = host.clientWidth;
    const vh = host.clientHeight;
    if (vw < 80 || vh < 80) return;

    const padX = vw < 640 ? 16 : 34;
    const padY = vw < 640 ? 18 : 24;
    let nextZoom = Math.min((vw - padX * 2) / BOARD_WIDTH, (vh - padY * 2) / BOARD_HEIGHT);
    nextZoom = Math.max(0.32, Math.min(1.06, nextZoom));

    const scrollX = vw / nextZoom / 2 - BOARD_WIDTH / 2;
    const scrollY = vh / nextZoom / 2 - BOARD_HEIGHT / 2;

    api.updateScene({
      appState: { zoom: { value: nextZoom }, scrollX, scrollY } as never,
      captureUpdate: CaptureUpdateAction.NEVER,
    });
    publishZoom(nextZoom);
  }, [publishZoom]);

  const zoomBy = useCallback((factor: number) => {
    const api = apiRef.current;
    const host = hostRef.current;
    if (!api || !host) return;
    const state = api.getAppState();
    const vw = host.clientWidth;
    const vh = host.clientHeight;
    const oldZoom = state.zoom.value || 1;
    const nextZoom = Math.max(0.35, Math.min(2.4, oldZoom * factor));
    if (Math.abs(nextZoom - oldZoom) < 0.001) return;

    const centerSceneX = vw / 2 / oldZoom - state.scrollX;
    const centerSceneY = vh / 2 / oldZoom - state.scrollY;
    const scrollX = vw / 2 / nextZoom - centerSceneX;
    const scrollY = vh / 2 / nextZoom - centerSceneY;

    api.updateScene({
      appState: { zoom: { value: nextZoom }, scrollX, scrollY } as never,
      captureUpdate: CaptureUpdateAction.NEVER,
    });
    publishZoom(nextZoom);
  }, [publishZoom]);

  const setPen = useCallback((active: boolean) => {
    const api = apiRef.current;
    penActiveRef.current = active;
    onPenActiveChangeRef.current(active);
    if (!api) return;

    if (active) {
      // Make sure every user stroke lands in red, at full opacity, with a
      // marker-like width — even if Excalidraw remembered another style.
      api.updateScene({
        appState: {
          currentItemStrokeColor: RED_PEN_COLOR,
          currentItemBackgroundColor: "transparent",
          currentItemStrokeWidth: 3,
          currentItemOpacity: 100,
          currentItemRoughness: 1,
          currentItemStrokeStyle: "solid",
          currentItemFillStyle: "solid",
        } as never,
        captureUpdate: CaptureUpdateAction.NEVER,
      });
      api.setActiveTool({ type: "freedraw" });
    } else {
      api.setActiveTool({ type: "selection" });
    }
  }, []);

  const applyScene = useCallback((elements: readonly SceneElement[]) => {
    const cloned = cloneScene(elements).filter((el) => !el.isDeleted);
    for (const el of cloned) knownIdsRef.current.add(el.id);
    elementsRef.current = cloned;
    syncRedCount(cloned);
    apiRef.current?.updateScene({
      elements: cloned,
      captureUpdate: CaptureUpdateAction.NEVER,
    });
  }, [syncRedCount]);

  const getElements = useCallback((): SceneElement[] => {
    return cloneScene(elementsRef.current.filter((el) => !el.isDeleted));
  }, []);

  const getAppState = useCallback((): AppState | null => {
    return apiRef.current?.getAppState() ?? null;
  }, []);

  useImperativeHandle(
    ref,
    () => ({ applyScene, getElements, getAppState, fitView, zoomBy, setPen }),
    [applyScene, getElements, getAppState, fitView, zoomBy, setPen],
  );

  /**
   * Marks freshly drawn user strokes as red-pen annotations. Runs only after a
   * pointer gesture has finished, so we never clone an in-progress freedraw
   * element out from under Excalidraw.
   */
  const finalizeUserElements = useCallback(() => {
    const current = elementsRef.current;
    let patched: SceneElement[] | null = null;
    let changed = false;

    for (let i = 0; i < current.length; i += 1) {
      const el = current[i];
      if (el.isDeleted || knownIdsRef.current.has(el.id)) continue;
      knownIdsRef.current.add(el.id);

      const source = sourceOf(el);
      if (source === "coach" || source === "qa" || source === "user-red") continue;

      if (!patched) patched = current.map((item) => ({ ...item }));
      const data = (el.customData as Record<string, unknown> | undefined) ?? {};
      patched[i] = {
        ...el,
        strokeColor: RED_PEN_COLOR,
        opacity: 100,
        // Lock user annotations too: they stay put while the red pen is down,
        // and are cleared explicitly via "清红笔" instead of accidental drags.
        locked: true,
        customData: {
          ...data,
          source: "user-red",
          createdAt: Date.now(),
        },
      } as SceneElement;
      changed = true;
    }

    if (changed && patched) {
      elementsRef.current = patched;
      syncRedCount(patched);
      apiRef.current?.updateScene({
        elements: patched,
        captureUpdate: CaptureUpdateAction.NEVER,
      });
    }
  }, [syncRedCount]);

  const scheduleFinalize = useCallback(
    (delay = 0) => {
      if (finalizeTimerRef.current !== null) window.clearTimeout(finalizeTimerRef.current);
      finalizeTimerRef.current = window.setTimeout(() => {
        finalizeTimerRef.current = null;
        finalizeUserElements();
      }, delay);
    },
    [finalizeUserElements],
  );

  const handleChange = useCallback(
    (elements: readonly SceneElement[], appState: AppState) => {
      elementsRef.current = elements as SceneElement[];
      syncRedCount(elements);

      const freedrawActive = appState.activeTool?.type === "freedraw";
      if (freedrawActive !== penActiveRef.current) {
        penActiveRef.current = freedrawActive;
        onPenActiveChangeRef.current(freedrawActive);
      }

      const nextZoom = appState.zoom?.value ?? 1;
      if (Math.abs(nextZoom - zoomRef.current) > 0.004) {
        publishZoom(nextZoom);
      }

      if (!pointerDownRef.current) {
        for (const el of elements) {
          if (!el.isDeleted && !knownIdsRef.current.has(el.id)) {
            scheduleFinalize(0);
            break;
          }
        }
      }
    },
    [publishZoom, scheduleFinalize, syncRedCount],
  );

  const handleExcalidrawApi = useCallback((api: ExcalidrawImperativeAPI) => {
    apiRef.current = api;
    setApiReady(true);
  }, []);

  // Fit the 1000 × 600 logical board into the available paper area, once the
  // API is ready and whenever the paper changes size.
  useEffect(() => {
    if (!apiReady) return;
    const host = hostRef.current;
    if (!host) return;

    let timer: number | null = null;
    const runFit = (delay: number) => {
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        timer = null;
        fitView();
      }, delay);
    };

    runFit(40);
    const observer = new ResizeObserver(() => runFit(110));
    observer.observe(host);
    return () => {
      observer.disconnect();
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [apiReady, fitView]);

  // Finish classifying a red stroke even if the pointer is released outside
  // the paper.
  useEffect(() => {
    const onPointerUp = () => {
      if (!pointerDownRef.current) return;
      pointerDownRef.current = false;
      scheduleFinalize(30);
    };
    window.addEventListener("pointerup", onPointerUp, true);
    window.addEventListener("pointercancel", onPointerUp, true);
    return () => {
      window.removeEventListener("pointerup", onPointerUp, true);
      window.removeEventListener("pointercancel", onPointerUp, true);
      if (finalizeTimerRef.current !== null) window.clearTimeout(finalizeTimerRef.current);
    };
  }, [scheduleFinalize]);

  const initialData = useMemo(
    () => ({
      appState: {
        viewBackgroundColor: "#ffffff",
        currentItemStrokeColor: RED_PEN_COLOR,
        currentItemBackgroundColor: "transparent",
        currentItemStrokeWidth: 3,
        currentItemOpacity: 100,
        currentItemRoughness: 1,
        currentItemStrokeStyle: "solid",
        currentItemFillStyle: "solid",
      } as never,
      scrollToContent: false,
    }),
    [],
  );

  const handlePointerDownCapture = (_event: ReactPointerEvent<HTMLDivElement>) => {
    pointerDownRef.current = true;
  };

  const handleOverlayPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    // Clicks on our floating overlays (tool rail, zoom buttons) should not be
    // mistaken for the start of a canvas gesture. Excalidraw's own DOM lives
    // inside this host, so only elements explicitly marked data-board-ui count.
    const target = event.target as HTMLElement | null;
    if (target?.closest?.("[data-board-ui]")) {
      pointerDownRef.current = false;
    }
  };

  return (
    <div
      ref={hostRef}
      className="board-canvas"
      onPointerDownCapture={handlePointerDownCapture}
      onPointerDown={handleOverlayPointerDown}
    >
      <Excalidraw
        excalidrawAPI={handleExcalidrawApi}
        initialData={initialData}
        onChange={handleChange as never}
        langCode="zh-CN"
        theme="light"
        UIOptions={UI_OPTIONS}
      />
      {children}
    </div>
  );
});
