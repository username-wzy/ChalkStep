import { exportToBlob } from "@excalidraw/excalidraw";
import type { SceneElement } from "../coach/types";

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error("Failed to read snapshot"));
    reader.readAsDataURL(blob);
  });
}

/**
 * Exports a clean, bright JPEG snapshot of the given scene for vision models.
 * The snapshot deliberately ignores the live appState transform and exports
 * only the supplied elements on a white background.
 */
export async function captureBoardSnapshot(
  elements: readonly SceneElement[],
  appState: Record<string, unknown>,
): Promise<string | null> {
  const active = elements.filter((el) => !el.isDeleted);
  if (active.length === 0) return null;

  try {
    const blob = await exportToBlob({
      elements: active as never,
      appState: {
        ...appState,
        exportBackground: true,
        viewBackgroundColor: "#ffffff",
        exportWithDarkMode: false,
        exportEmbedScene: false,
        exportScale: 1,
      } as never,
      files: null,
      mimeType: "image/jpeg",
      quality: 0.86,
      maxWidthOrHeight: 1100,
      exportPadding: 24,
    });
    return await blobToDataUrl(blob);
  } catch (error) {
    console.warn("[ChalkStep] 画板截图失败，将只发送文字上下文。", error);
    return null;
  }
}
