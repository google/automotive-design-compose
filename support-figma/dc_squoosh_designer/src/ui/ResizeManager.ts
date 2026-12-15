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
const MIN_EDITOR_HEIGHT = 170;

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
  private editorEl: HTMLElement | null;
  private isWindowResizing = false;
  private enforceTimer: number | null = null;

  constructor(
    resizeHandle: HTMLElement,
    timelineResizer: HTMLElement,
    timelineContainer: HTMLElement,
  ) {
    this.resizeHandle = resizeHandle;
    this.timelineResizer = timelineResizer;
    this.timelineContainer = timelineContainer;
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
          parent.clientHeight - MIN_TIMELINE_HEIGHT - resizerHeight,
        );
        const nextEditor = clamp(
          startEditorHeight - (ev.clientY - startY),
          MIN_EDITOR_HEIGHT,
          maxEditor,
        );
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

    window.addEventListener("resize", () => {
      this.reclampEditorHeight();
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

  private reclampEditorHeight() {
    const editor = this.editorEl;
    const parent = this.timelineContainer.parentElement;
    if (!editor || !parent || !editor.style.height) return;
    const resizerHeight = this.timelineResizer.offsetHeight || 8;
    const maxEditor = Math.max(
      MIN_EDITOR_HEIGHT,
      parent.clientHeight - MIN_TIMELINE_HEIGHT - resizerHeight,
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
