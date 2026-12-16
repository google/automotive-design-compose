/**
 * Copyright 2026 Google LLC
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

export const MIN_WINDOW_WIDTH = 960;
export const MIN_WINDOW_HEIGHT = 600;
const MAX_WINDOW_WIDTH = 3000;
const MAX_WINDOW_HEIGHT = 3000;
const MIN_TIMELINE_HEIGHT = 140;
const MIN_TIMELINE_HEIGHT_WITH_PREVIEW = 120;
const MIN_EDITOR_HEIGHT = 170;
const MIN_PREVIEW_HEIGHT = 110;
const DEFAULT_PREVIEW_HEIGHT = 185;
const MAX_PREVIEW_RATIO = 0.5;

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function clampWindowSize(
  width: number,
  height: number,
): { width: number; height: number } {
  return {
    width: Math.round(clamp(width, MIN_WINDOW_WIDTH, MAX_WINDOW_WIDTH)),
    height: Math.round(clamp(height, MIN_WINDOW_HEIGHT, MAX_WINDOW_HEIGHT)),
  };
}

/**
 * Manages resizing of the timeline/inspector split and the entire plugin window.
 * Enforces minimum window and pane bounds so the timeline header stays pinned and usable.
 */
export class ResizeManager {
  private resizeHandle: HTMLElement;
  private timelineResizer: HTMLElement;
  private timelineContainer: HTMLElement;
  private previewPane: HTMLElement | null;
  private previewResizer: HTMLElement | null;
  private editorEl: HTMLElement | null;
  private isWindowResizing = false;
  private hasManualEditorHeight = false;
  private enforceTimer: number | null = null;

  constructor(
    resizeHandle: HTMLElement,
    timelineResizer: HTMLElement,
    timelineContainer: HTMLElement,
    previewPane?: HTMLElement | null,
    previewResizer?: HTMLElement | null,
  ) {
    this.resizeHandle = resizeHandle;
    this.timelineResizer = timelineResizer;
    this.timelineContainer = timelineContainer;
    this.previewPane = previewPane ?? null;
    this.previewResizer = previewResizer ?? null;
    this.editorEl = document.getElementById("editor");
    this.setupEventListeners();
  }

  private setupEventListeners() {
    this.resizeHandle.addEventListener("pointerdown", (e: PointerEvent) => {
      e.preventDefault();
      this.isWindowResizing = true;
      try {
        this.resizeHandle.setPointerCapture(e.pointerId);
      } catch {
        // Ignore in environments without pointer capture (e.g. synthetic events).
      }
      const startX = e.clientX;
      const startY = e.clientY;
      const startWidth = window.innerWidth;
      const startHeight = window.innerHeight;
      let latest = clampWindowSize(startWidth, startHeight);

      const sendLatest = this.throttle(() => {
        if (!this.isWindowResizing) return;
        this.postResizeMessage(latest.width, latest.height);
      }, 40);

      const handlePointerMove = (ev: PointerEvent) => {
        if (!this.isWindowResizing) return;
        latest = clampWindowSize(
          startWidth + (ev.clientX - startX),
          startHeight + (ev.clientY - startY),
        );
        sendLatest();
      };

      const handlePointerUp = () => {
        this.isWindowResizing = false;
        this.postResizeMessage(latest.width, latest.height);
        this.postResizePersistMessage(latest.width, latest.height);
        window.removeEventListener("pointermove", handlePointerMove);
        window.removeEventListener("pointerup", handlePointerUp);
        window.removeEventListener("pointercancel", handlePointerUp);
      };

      window.addEventListener("pointermove", handlePointerMove);
      window.addEventListener("pointerup", handlePointerUp);
      window.addEventListener("pointercancel", handlePointerUp);
    });

    this.timelineResizer.addEventListener("pointerdown", (e: PointerEvent) => {
      const editor = this.editorEl;
      const parent = this.timelineContainer.parentElement;
      if (!editor || !parent) return;
      e.preventDefault();
      let isResizing = true;
      try {
        this.timelineResizer.setPointerCapture(e.pointerId);
      } catch {
        // Ignore in synthetic events.
      }
      const startY = e.clientY;
      const startEditorHeight = editor.offsetHeight;
      const resizerHeight = this.timelineResizer.offsetHeight || 8;

      const handlePointerMove = (ev: PointerEvent) => {
        if (!isResizing) return;
        const maxEditor = Math.max(
          MIN_EDITOR_HEIGHT,
          parent.clientHeight -
            this.getPreviewOccupiedHeight() -
            this.getMinTimelineHeight() -
            resizerHeight,
        );
        const nextEditor = clamp(
          startEditorHeight - (ev.clientY - startY),
          MIN_EDITOR_HEIGHT,
          maxEditor,
        );
        this.hasManualEditorHeight = true;
        editor.style.height = `${Math.round(nextEditor)}px`;
        editor.style.maxHeight = "none";
      };

      const handlePointerUp = () => {
        isResizing = false;
        window.removeEventListener("pointermove", handlePointerMove);
        window.removeEventListener("pointerup", handlePointerUp);
        window.removeEventListener("pointercancel", handlePointerUp);
      };

      window.addEventListener("pointermove", handlePointerMove);
      window.addEventListener("pointerup", handlePointerUp);
      window.addEventListener("pointercancel", handlePointerUp);
    });

    if (this.previewResizer && this.previewPane) {
      const previewResizer = this.previewResizer;
      const previewPane = this.previewPane;
      previewResizer.addEventListener("pointerdown", (e: PointerEvent) => {
        const parent = this.timelineContainer.parentElement;
        if (!parent || !this.isPreviewVisible()) return;
        e.preventDefault();
        let isResizing = true;
        try {
          previewResizer.setPointerCapture(e.pointerId);
        } catch {
          // Ignore in synthetic events.
        }
        const startY = e.clientY;
        const startPreviewHeight =
          previewPane.offsetHeight || DEFAULT_PREVIEW_HEIGHT;
        const previewResizerH = previewResizer.offsetHeight || 6;
        const timelineResizerH = this.timelineResizer.offsetHeight || 7;

        const handlePointerMove = (ev: PointerEvent) => {
          if (!isResizing) return;
          const maxByRatio = parent.clientHeight * MAX_PREVIEW_RATIO;
          const maxBySpace =
            parent.clientHeight -
            MIN_TIMELINE_HEIGHT_WITH_PREVIEW -
            MIN_EDITOR_HEIGHT -
            previewResizerH -
            timelineResizerH;
          const maxPreview = Math.max(
            MIN_PREVIEW_HEIGHT,
            Math.min(maxByRatio, maxBySpace),
          );
          const nextPreview = clamp(
            startPreviewHeight + (ev.clientY - startY),
            MIN_PREVIEW_HEIGHT,
            maxPreview,
          );
          previewPane.style.height = `${Math.round(nextPreview)}px`;
          this.reclampHeights();
        };

        const handlePointerUp = () => {
          isResizing = false;
          window.removeEventListener("pointermove", handlePointerMove);
          window.removeEventListener("pointerup", handlePointerUp);
          window.removeEventListener("pointercancel", handlePointerUp);
        };

        window.addEventListener("pointermove", handlePointerMove);
        window.addEventListener("pointerup", handlePointerUp);
        window.addEventListener("pointercancel", handlePointerUp);
      });
    }

    window.addEventListener("resize", () => {
      this.reclampHeights();
      if (this.isWindowResizing || document.hidden) return;
      const w = window.innerWidth;
      const h = window.innerHeight;
      if (w <= 0 || h <= 0) return;
      if (w < MIN_WINDOW_WIDTH || h < MIN_WINDOW_HEIGHT) {
        if (this.enforceTimer !== null) window.clearTimeout(this.enforceTimer);
        this.enforceTimer = window.setTimeout(() => {
          this.enforceTimer = null;
          const clamped = clampWindowSize(
            window.innerWidth,
            window.innerHeight,
          );
          if (
            window.innerWidth < clamped.width ||
            window.innerHeight < clamped.height
          ) {
            this.postResizeMessage(clamped.width, clamped.height);
          }
        }, 120);
      }
    });
  }

  private isPreviewVisible(): boolean {
    return !!(this.previewPane && !this.previewPane.hidden);
  }

  private getMinTimelineHeight(): number {
    return this.isPreviewVisible()
      ? MIN_TIMELINE_HEIGHT_WITH_PREVIEW
      : MIN_TIMELINE_HEIGHT;
  }

  private getPreviewOccupiedHeight(): number {
    if (!this.isPreviewVisible() || !this.previewPane) return 0;
    const paneH = this.previewPane.offsetHeight || DEFAULT_PREVIEW_HEIGHT;
    const resizerH = this.previewResizer?.offsetHeight || 6;
    return paneH + resizerH;
  }

  /**
   * Re-clamps the embedded preview pane and inspector heights so the timeline always keeps a
   * usable height with its header pinned when resizing or toggling the preview pane.
   */
  public reclampHeights(): void {
    const editor = this.editorEl;
    const parent = this.timelineContainer.parentElement;
    if (!editor || !parent) return;
    const parentH = parent.clientHeight;
    if (parentH <= 0) return;

    const timelineResizerH = this.timelineResizer.offsetHeight || 7;
    const previewVisible = this.isPreviewVisible();
    const minTimeline = this.getMinTimelineHeight();
    this.timelineContainer.style.minHeight = `${minTimeline}px`;

    if (previewVisible && this.previewPane) {
      const previewResizerH = this.previewResizer?.offsetHeight || 6;
      const maxByRatio = parentH * MAX_PREVIEW_RATIO;
      const maxBySpace =
        parentH -
        minTimeline -
        MIN_EDITOR_HEIGHT -
        previewResizerH -
        timelineResizerH;
      const maxPreview = Math.max(
        MIN_PREVIEW_HEIGHT,
        Math.min(maxByRatio, maxBySpace),
      );
      const currentPreview = this.previewPane.style.height
        ? parseFloat(this.previewPane.style.height)
        : this.previewPane.offsetHeight || DEFAULT_PREVIEW_HEIGHT;
      if (Number.isFinite(currentPreview) && currentPreview > maxPreview) {
        this.previewPane.style.height = `${Math.round(maxPreview)}px`;
      }
      const clampedPreviewH = this.previewPane.style.height
        ? parseFloat(this.previewPane.style.height)
        : this.previewPane.offsetHeight || DEFAULT_PREVIEW_HEIGHT;
      const maxEditor = Math.max(
        MIN_EDITOR_HEIGHT,
        parentH - clampedPreviewH - previewResizerH - minTimeline - timelineResizerH,
      );
      editor.style.maxHeight = `${Math.round(maxEditor)}px`;
      if (editor.style.height) {
        const currentEditor = parseFloat(editor.style.height);
        if (Number.isFinite(currentEditor) && currentEditor > maxEditor) {
          editor.style.height = `${Math.round(maxEditor)}px`;
        }
      }
      return;
    }

    if (!this.hasManualEditorHeight) {
      editor.style.maxHeight = "";
    }
    if (!editor.style.height) return;
    const maxEditor = Math.max(
      MIN_EDITOR_HEIGHT,
      parentH - minTimeline - timelineResizerH,
    );
    const current = parseFloat(editor.style.height);
    if (Number.isFinite(current) && current > maxEditor) {
      editor.style.height = `${Math.round(maxEditor)}px`;
    }
  }

  private throttle<T extends unknown[]>(
    callback: (...args: T) => void,
    delay: number,
  ) {
    let timeout: number | null = null;
    return (...args: T) => {
      if (timeout) return;
      timeout = window.setTimeout(() => {
        callback(...args);
        timeout = null;
      }, delay);
    };
  }

  private postResizeMessage(width: number, height: number) {
    const clamped = clampWindowSize(width, height);
    parent.postMessage(
      {
        pluginMessage: {
          type: "resize",
          width: clamped.width,
          height: clamped.height,
        },
      },
      "*",
    );
  }

  private postResizePersistMessage(width: number, height: number) {
    const clamped = clampWindowSize(width, height);
    parent.postMessage(
      {
        pluginMessage: {
          type: "persist-size",
          width: clamped.width,
          height: clamped.height,
        },
      },
      "*",
    );
  }
}
