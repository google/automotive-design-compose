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

import { AnimatedNode } from "../timeline/types";
import { PreviewMode } from "../plugin/embedded_preview";

export type { PreviewMode };
export type PreviewScaleMode = "fit" | "1x";
export type PreviewBackdrop = "dark" | "light" | "grid";

const TARGET_FPS = 24;
const MIN_BAKE_FRAMES = 8;
const MAX_BAKE_FRAMES = 36;
const SCRUB_DEBOUNCE_MS = 55;
const IDLE_BAKE_DELAY_MS = 600;
const SCRUB_SLOT_INDEX = -1;
const WIDE_PANE_THRESHOLD_PX = 720;

export interface EmbeddedPreviewContext {
  hasComponent: boolean;
  duration: number;
  sourceVariantId: string | null;
}

export interface EmbeddedPreviewOptions {
  postMessage: (message: Record<string, unknown>) => void;
  getContext: () => EmbeddedPreviewContext;
  computeNodesAtTime: (time: number) => AnimatedNode[];
  onModeChange?: (mode: PreviewMode) => void;
  onLayoutChange?: () => void;
}

export interface PreviewFrameRenderedMessage {
  requestId: number;
  generation: number;
  frameIndex: number;
  time: number;
  bytes: Uint8Array | ArrayBuffer | number[];
  width: number;
  height: number;
}

export interface PreviewFrameErrorMessage {
  requestId: number;
  generation: number;
  frameIndex: number;
  error?: string;
}

interface CachedFrame {
  time: number;
  width: number;
  height: number;
  bitmap: ImageBitmap | null;
  image: HTMLImageElement | null;
  url: string | null;
}

/**
 * Computes a binary-subdivision playback bake order covering every frame index in `0..count-1`
 * without duplicates: start (`0`), end (`count - 1`), midpoint, quarters, and so on.
 */
export function buildProgressiveFrameOrder(count: number): number[] {
  if (!Number.isFinite(count) || count <= 0) return [];
  const n = Math.floor(count);
  if (n === 1) return [0];
  if (n === 2) return [0, 1];

  const order: number[] = [];
  const seen = new Set<number>();
  const add = (idx: number) => {
    if (idx >= 0 && idx < n && !seen.has(idx)) {
      seen.add(idx);
      order.push(idx);
    }
  };

  add(0);
  add(n - 1);
  const queue: Array<[number, number]> = [[0, n - 1]];
  while (queue.length > 0) {
    const [lo, hi] = queue.shift()!;
    if (hi - lo <= 1) continue;
    const mid = Math.floor((lo + hi) / 2);
    add(mid);
    queue.push([lo, mid]);
    queue.push([mid, hi]);
  }
  return order;
}

function computeBakeFrameCount(duration: number): number {
  const safeDuration =
    Number.isFinite(duration) && duration > 0 ? duration : 0.1;
  return Math.max(
    MIN_BAKE_FRAMES,
    Math.min(MAX_BAKE_FRAMES, Math.round(safeDuration * TARGET_FPS)),
  );
}

function disposeCachedFrame(entry: CachedFrame): void {
  if (entry.bitmap) {
    try {
      entry.bitmap.close();
    } catch {
      // Ignore already-closed bitmaps.
    }
    entry.bitmap = null;
  }
  if (entry.url && typeof URL !== "undefined" && typeof URL.revokeObjectURL === "function") {
    try {
      URL.revokeObjectURL(entry.url);
    } catch {
      // Ignore already-revoked object URLs.
    }
    entry.url = null;
  }
  entry.image = null;
}

function toUint8Array(data: Uint8Array | ArrayBuffer | number[]): Uint8Array {
  if (data instanceof Uint8Array) return data;
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  return new Uint8Array(data);
}

/**
 * Manages the embedded progressive-`exportAsync` preview pane, frame cache, scrubbing debounce,
 * progressive baking queue, backdrop/scale toggles, and the `In-UI | Canvas` mode switch.
 */
export class EmbeddedPreview {
  private readonly postMessage: (message: Record<string, unknown>) => void;
  private readonly getContext: () => EmbeddedPreviewContext;
  private readonly computeNodesAtTime: (time: number) => AnimatedNode[];
  private readonly onModeChange?: (mode: PreviewMode) => void;
  private readonly onLayoutChange?: () => void;

  private mode: PreviewMode = "embedded";
  private collapsed = false;
  private scaleMode: PreviewScaleMode = "fit";
  private backdrop: PreviewBackdrop = "dark";

  private generation = 0;
  private nextRequestId = 0;
  private inFlightRequestId: number | null = null;
  private currentTime = 0;

  private readonly cache = new Map<number, CachedFrame>();
  private lastDrawnEntry: CachedFrame | null = null;

  private bakeQueue: number[] = [];
  private bakeTotal = 0;
  private bakeGeneration = 0;
  private isBaking = false;

  private scrubTimer: number | null = null;
  private idleBakeTimer: number | null = null;
  private resizeObserver: ResizeObserver | null = null;

  // DOM elements
  private readonly pane: HTMLElement | null;
  private readonly resizer: HTMLElement | null;
  private readonly stage: HTMLElement | null;
  private readonly canvas: HTMLCanvasElement | null;
  private readonly emptyPlaceholder: HTMLElement | null;
  private readonly statusEl: HTMLElement | null;
  private readonly progressBar: HTMLElement | null;
  private readonly progressFill: HTMLElement | null;

  private readonly modeEmbeddedBtn: HTMLButtonElement | null;
  private readonly modeCanvasBtn: HTMLButtonElement | null;
  private readonly selectPreviewFrameBtn: HTMLButtonElement | null;
  private readonly centerToolbarBtn: HTMLButtonElement | null;
  private readonly centerMenuBtn: HTMLButtonElement | null;

  private readonly scaleFitBtn: HTMLButtonElement | null;
  private readonly scale1xBtn: HTMLButtonElement | null;
  private readonly backdropDarkBtn: HTMLButtonElement | null;
  private readonly backdropLightBtn: HTMLButtonElement | null;
  private readonly backdropGridBtn: HTMLButtonElement | null;
  private readonly rebakeBtn: HTMLButtonElement | null;
  private readonly centerHeaderBtn: HTMLButtonElement | null;
  private readonly collapseBtn: HTMLButtonElement | null;

  constructor(options: EmbeddedPreviewOptions) {
    this.postMessage = options.postMessage;
    this.getContext = options.getContext;
    this.computeNodesAtTime = options.computeNodesAtTime;
    this.onModeChange = options.onModeChange;
    this.onLayoutChange = options.onLayoutChange;

    this.pane = document.getElementById("embedded-preview-pane");
    this.resizer = document.getElementById("preview-resizer");
    this.stage = document.getElementById("embedded-preview-stage");
    this.canvas = document.getElementById(
      "embedded-preview-canvas",
    ) as HTMLCanvasElement | null;
    this.emptyPlaceholder = document.getElementById("embedded-preview-empty");
    this.statusEl = document.getElementById("embedded-preview-status");
    this.progressBar = document.getElementById("embedded-preview-progress");
    this.progressFill = document.getElementById(
      "embedded-preview-progress-fill",
    );

    this.modeEmbeddedBtn = document.getElementById(
      "preview-mode-embedded-button",
    ) as HTMLButtonElement | null;
    this.modeCanvasBtn = document.getElementById(
      "preview-mode-canvas-button",
    ) as HTMLButtonElement | null;
    this.selectPreviewFrameBtn = document.getElementById(
      "select-preview-frame-button",
    ) as HTMLButtonElement | null;
    this.centerToolbarBtn = document.getElementById(
      "center-preview-toolbar-button",
    ) as HTMLButtonElement | null;
    this.centerMenuBtn = document.getElementById(
      "center-preview-menu-button",
    ) as HTMLButtonElement | null;

    this.scaleFitBtn = document.getElementById(
      "preview-scale-fit-button",
    ) as HTMLButtonElement | null;
    this.scale1xBtn = document.getElementById(
      "preview-scale-1x-button",
    ) as HTMLButtonElement | null;
    this.backdropDarkBtn = document.getElementById(
      "preview-backdrop-dark-button",
    ) as HTMLButtonElement | null;
    this.backdropLightBtn = document.getElementById(
      "preview-backdrop-light-button",
    ) as HTMLButtonElement | null;
    this.backdropGridBtn = document.getElementById(
      "preview-backdrop-grid-button",
    ) as HTMLButtonElement | null;
    this.rebakeBtn = document.getElementById(
      "preview-rebake-button",
    ) as HTMLButtonElement | null;
    this.centerHeaderBtn = document.getElementById(
      "preview-center-button",
    ) as HTMLButtonElement | null;
    this.collapseBtn = document.getElementById(
      "preview-collapse-button",
    ) as HTMLButtonElement | null;

    this.bindEvents();
    this.syncStageBackdrop();
    this.syncScaleButtons();
    this.syncModeUI();
  }

  private bindEvents(): void {
    this.modeEmbeddedBtn?.addEventListener("click", () => {
      this.setMode("embedded", { expand: true });
    });
    this.modeCanvasBtn?.addEventListener("click", () => {
      this.setMode("canvas");
    });

    this.scaleFitBtn?.addEventListener("click", () => this.setScaleMode("fit"));
    this.scale1xBtn?.addEventListener("click", () => this.setScaleMode("1x"));

    this.backdropDarkBtn?.addEventListener("click", () =>
      this.setBackdrop("dark"),
    );
    this.backdropLightBtn?.addEventListener("click", () =>
      this.setBackdrop("light"),
    );
    this.backdropGridBtn?.addEventListener("click", () =>
      this.setBackdrop("grid"),
    );

    this.rebakeBtn?.addEventListener("click", () => this.rebake());

    const postCenter = () => {
      this.postMessage({ type: "center-preview-above-plugin" });
    };
    this.centerHeaderBtn?.addEventListener("click", postCenter);
    this.centerToolbarBtn?.addEventListener("click", postCenter);
    this.centerMenuBtn?.addEventListener("click", postCenter);

    this.collapseBtn?.addEventListener("click", () => this.setCollapsed(true));

    if (this.stage && typeof ResizeObserver !== "undefined") {
      this.resizeObserver = new ResizeObserver(() => {
        if (this.lastDrawnEntry && this.isVisible()) {
          this.drawFrame(this.lastDrawnEntry);
        }
      });
      this.resizeObserver.observe(this.stage);
    }
  }

  public getMode(): PreviewMode {
    return this.mode;
  }

  public isCollapsed(): boolean {
    return this.collapsed;
  }

  public isVisible(): boolean {
    if (this.mode !== "embedded" || this.collapsed) return false;
    if (!this.pane || this.pane.hidden) return false;
    const transitionsPanel = document.getElementById("panel-transitions");
    if (transitionsPanel && transitionsPanel.hidden) return false;
    const workspace = document.getElementById("transitions-workspace");
    if (workspace && workspace.hidden) return false;
    return true;
  }

  public setMode(
    mode: PreviewMode,
    options?: { silent?: boolean; expand?: boolean },
  ): void {
    const modeChanged = this.mode !== mode;
    const shouldExpand =
      mode === "embedded" && options?.expand === true && this.collapsed;
    if (shouldExpand) {
      this.collapsed = false;
    }
    this.mode = mode;
    this.syncModeUI();

    if (mode === "canvas") {
      this.clearTimers();
      this.isBaking = false;
      this.bakeQueue = [];
      this.inFlightRequestId = null;
      this.setProgress(0, false);
    } else if (this.isVisible()) {
      const ctx = this.getContext();
      if (ctx.hasComponent) {
        if (this.lastDrawnEntry) {
          this.drawFrame(this.lastDrawnEntry);
        }
        this.setTime(this.currentTime, false);
        const total = computeBakeFrameCount(ctx.duration);
        if (this.countBakedFrames() < total) {
          this.scheduleIdleBake();
        }
      }
    }

    if (modeChanged && !options?.silent) {
      this.onModeChange?.(mode);
    }
    if (modeChanged || shouldExpand) {
      this.onLayoutChange?.();
    }
  }

  public setCollapsed(collapsed: boolean): void {
    if (this.collapsed === collapsed) return;
    this.collapsed = collapsed;
    this.syncModeUI();
    if (collapsed) {
      this.clearTimers();
      this.isBaking = false;
      this.bakeQueue = [];
      this.inFlightRequestId = null;
      this.setProgress(0, false);
    } else if (this.mode === "embedded" && this.isVisible()) {
      const ctx = this.getContext();
      if (ctx.hasComponent) {
        if (this.lastDrawnEntry) {
          this.drawFrame(this.lastDrawnEntry);
        }
        this.setTime(this.currentTime, false);
        const total = computeBakeFrameCount(ctx.duration);
        if (this.countBakedFrames() < total) {
          this.scheduleIdleBake();
        }
      }
    }
    this.onLayoutChange?.();
  }

  public setScaleMode(scaleMode: PreviewScaleMode): void {
    this.scaleMode = scaleMode;
    this.syncScaleButtons();
    if (this.stage) {
      this.stage.dataset.scale = scaleMode;
    }
    if (this.lastDrawnEntry && this.isVisible()) {
      this.drawFrame(this.lastDrawnEntry);
    }
  }

  public setBackdrop(backdrop: PreviewBackdrop): void {
    this.backdrop = backdrop;
    this.syncStageBackdrop();
  }

  private syncModeUI(): void {
    const isEmbedded = this.mode === "embedded";
    const showPane = isEmbedded && !this.collapsed;

    if (this.pane) {
      this.pane.hidden = !showPane;
      this.pane.dataset.generation = String(this.generation);
    }
    if (this.resizer) {
      this.resizer.hidden = !showPane;
    }

    this.modeEmbeddedBtn?.classList.toggle("is-active", isEmbedded);
    this.modeEmbeddedBtn?.setAttribute("aria-pressed", String(isEmbedded));
    if (this.modeEmbeddedBtn) {
      this.modeEmbeddedBtn.title =
        isEmbedded && this.collapsed
          ? "Expand the in-UI preview pane"
          : "Render progressive preview frames inside this plugin window";
    }

    this.modeCanvasBtn?.classList.toggle("is-active", !isEmbedded);
    this.modeCanvasBtn?.setAttribute("aria-pressed", String(!isEmbedded));

    if (this.selectPreviewFrameBtn) {
      this.selectPreviewFrameBtn.hidden = isEmbedded;
    }
    if (this.centerToolbarBtn) {
      this.centerToolbarBtn.hidden = isEmbedded;
    }
  }

  private syncScaleButtons(): void {
    const isFit = this.scaleMode === "fit";
    this.scaleFitBtn?.classList.toggle("is-active", isFit);
    this.scaleFitBtn?.setAttribute("aria-pressed", String(isFit));
    this.scale1xBtn?.classList.toggle("is-active", !isFit);
    this.scale1xBtn?.setAttribute("aria-pressed", String(!isFit));
  }

  private syncStageBackdrop(): void {
    if (this.stage) {
      this.stage.dataset.backdrop = this.backdrop;
    }
    const buttons: Array<[HTMLButtonElement | null, PreviewBackdrop]> = [
      [this.backdropDarkBtn, "dark"],
      [this.backdropLightBtn, "light"],
      [this.backdropGridBtn, "grid"],
    ];
    for (const [btn, value] of buttons) {
      const active = this.backdrop === value;
      btn?.classList.toggle("is-active", active);
      btn?.setAttribute("aria-pressed", String(active));
    }
  }

  private clearTimers(): void {
    if (this.scrubTimer !== null) {
      window.clearTimeout(this.scrubTimer);
      this.scrubTimer = null;
    }
    if (this.idleBakeTimer !== null) {
      window.clearTimeout(this.idleBakeTimer);
      this.idleBakeTimer = null;
    }
  }

  private clearCache(): void {
    for (const entry of this.cache.values()) {
      disposeCachedFrame(entry);
    }
    this.cache.clear();
    this.lastDrawnEntry = null;
  }

  private countBakedFrames(): number {
    let count = 0;
    for (const key of this.cache.keys()) {
      if (key >= 0) count += 1;
    }
    return count;
  }

  private setStatus(text: string): void {
    if (this.statusEl) {
      this.statusEl.textContent = text;
      this.statusEl.title = text;
    }
  }

  private setProgress(fraction: number, visible: boolean): void {
    if (this.progressBar) {
      this.progressBar.hidden = !visible;
    }
    if (this.progressFill) {
      const pct = Math.max(0, Math.min(100, fraction * 100));
      this.progressFill.style.width = `${pct.toFixed(1)}%`;
    }
  }

  private showEmptyState(show: boolean): void {
    if (this.emptyPlaceholder) {
      this.emptyPlaceholder.hidden = !show;
    }
    if (this.canvas) {
      this.canvas.hidden = show;
    }
  }

  private getTargetMaxDim(): number {
    const width = this.pane?.clientWidth ?? 0;
    return width >= WIDE_PANE_THRESHOLD_PX ? 960 : 640;
  }

  /**
   * Invalidates all cached frames, closes GPU bitmaps / revokes object URLs, resets bake
   * progress, and schedules an idle bake when visible with a valid component.
   */
  public invalidate(): void {
    this.generation += 1;
    if (this.pane) {
      this.pane.dataset.generation = String(this.generation);
    }
    this.clearTimers();
    this.inFlightRequestId = null;
    this.isBaking = false;
    this.bakeQueue = [];
    this.bakeTotal = 0;
    this.clearCache();
    this.setProgress(0, false);

    const ctx = this.getContext();
    if (!ctx.hasComponent || !ctx.sourceVariantId) {
      this.setStatus("");
      this.showEmptyState(true);
      return;
    }

    this.setStatus("Updating…");
    this.showEmptyState(true);
    if (this.isVisible()) {
      this.scheduleIdleBake();
    }
  }

  /** Forces an immediate full re-bake of the active transition. */
  public rebake(): void {
    this.invalidate();
    if (this.idleBakeTimer !== null) {
      window.clearTimeout(this.idleBakeTimer);
      this.idleBakeTimer = null;
    }
    this.startBake();
  }

  private scheduleIdleBake(): void {
    if (this.idleBakeTimer !== null) {
      window.clearTimeout(this.idleBakeTimer);
    }
    this.idleBakeTimer = window.setTimeout(() => {
      this.idleBakeTimer = null;
      if (!this.isVisible()) return;
      const ctx = this.getContext();
      if (!ctx.hasComponent || !ctx.sourceVariantId) return;
      const total = computeBakeFrameCount(ctx.duration);
      if (!this.isBaking && this.countBakedFrames() < total) {
        this.startBake();
      }
    }, IDLE_BAKE_DELAY_MS);
  }

  /** Notifies the preview that playback started so unbaked frames begin filling in. */
  public onPlayStarted(): void {
    if (this.mode !== "embedded" || !this.isVisible()) return;
    const ctx = this.getContext();
    if (!ctx.hasComponent || !ctx.sourceVariantId) return;
    const total = computeBakeFrameCount(ctx.duration);
    if (!this.isBaking && this.countBakedFrames() < total) {
      this.startBake();
    }
  }

  /** Starts progressive baking of the active transition (max 1 in-flight request). */
  public startBake(): void {
    if (this.mode !== "embedded" || !this.isVisible()) return;
    const ctx = this.getContext();
    if (!ctx.hasComponent || !ctx.sourceVariantId) return;

    if (this.idleBakeTimer !== null) {
      window.clearTimeout(this.idleBakeTimer);
      this.idleBakeTimer = null;
    }

    const total = computeBakeFrameCount(ctx.duration);
    const order = buildProgressiveFrameOrder(total);
    const remaining = order.filter((idx) => !this.cache.has(idx));
    const baked = this.countBakedFrames();

    if (remaining.length === 0) {
      this.isBaking = false;
      this.bakeQueue = [];
      this.bakeTotal = total;
      this.setStatus(`Ready · ${baked} frames`);
      this.setProgress(0, false);
      return;
    }

    this.bakeQueue = remaining;
    this.bakeTotal = total;
    this.bakeGeneration = this.generation;
    this.isBaking = true;
    this.setStatus(`Baking ${baked}/${total}…`);
    this.setProgress(baked / total, true);

    if (this.inFlightRequestId === null) {
      this.pumpBakeQueue();
    }
  }

  private pumpBakeQueue(): void {
    if (!this.isBaking || this.bakeGeneration !== this.generation) return;
    if (this.inFlightRequestId !== null) return;
    if (!this.isVisible()) {
      this.isBaking = false;
      this.setProgress(0, false);
      return;
    }

    const ctx = this.getContext();
    if (!ctx.hasComponent || !ctx.sourceVariantId) {
      this.isBaking = false;
      this.setProgress(0, false);
      return;
    }

    while (this.bakeQueue.length > 0 && this.cache.has(this.bakeQueue[0])) {
      this.bakeQueue.shift();
    }

    if (this.bakeQueue.length === 0) {
      const baked = this.countBakedFrames();
      this.isBaking = false;
      this.setStatus(`Ready · ${baked} frames`);
      this.setProgress(0, false);
      return;
    }

    const frameIndex = this.bakeQueue.shift()!;
    const safeDuration =
      Number.isFinite(ctx.duration) && ctx.duration > 0 ? ctx.duration : 0;
    const time =
      this.bakeTotal > 1
        ? (frameIndex / (this.bakeTotal - 1)) * safeDuration
        : 0;
    this.requestFrame(frameIndex, time, ctx.sourceVariantId);
  }

  private requestFrame(
    frameIndex: number,
    time: number,
    sourceVariantId: string,
  ): void {
    const requestId = ++this.nextRequestId;
    this.inFlightRequestId = requestId;
    const nodes = this.computeNodesAtTime(time);
    this.postMessage({
      type: "render-preview-frame",
      requestId,
      generation: this.generation,
      frameIndex,
      time,
      sourceVariantId,
      nodes,
      maxDim: this.getTargetMaxDim(),
    });
  }

  private findClosestCachedFrame(
    time: number,
  ): { entry: CachedFrame; distance: number } | null {
    let best: CachedFrame | null = null;
    let bestDist = Infinity;
    for (const entry of this.cache.values()) {
      const dist = Math.abs(entry.time - time);
      if (dist < bestDist) {
        bestDist = dist;
        best = entry;
      }
    }
    return best ? { entry: best, distance: bestDist } : null;
  }

  /**
   * Updates the displayed preview frame for `time`. Immediately shows the closest cached frame
   * (zero blank flash) and, when scrubbing while paused without a close cached frame, schedules
   * a debounced exact-time render request.
   */
  public setTime(time: number, isPlaying: boolean): void {
    this.currentTime = Number.isFinite(time) ? time : 0;
    if (this.mode !== "embedded") return;

    const closest = this.findClosestCachedFrame(this.currentTime);
    if (closest && closest.entry !== this.lastDrawnEntry && this.isVisible()) {
      this.drawFrame(closest.entry);
    }

    if (isPlaying || !this.isVisible()) return;

    const ctx = this.getContext();
    if (!ctx.hasComponent || !ctx.sourceVariantId) return;

    const threshold = 0.5 / TARGET_FPS;
    if (closest && closest.distance <= threshold) {
      return;
    }

    if (this.scrubTimer !== null) {
      window.clearTimeout(this.scrubTimer);
    }
    const scheduledTime = this.currentTime;
    const scheduledGen = this.generation;
    this.scrubTimer = window.setTimeout(() => {
      this.scrubTimer = null;
      if (scheduledGen !== this.generation || !this.isVisible()) return;
      const latestCtx = this.getContext();
      if (!latestCtx.hasComponent || !latestCtx.sourceVariantId) return;

      const total = computeBakeFrameCount(latestCtx.duration);
      const safeDuration =
        Number.isFinite(latestCtx.duration) && latestCtx.duration > 0
          ? latestCtx.duration
          : 0;
      let targetSlot = SCRUB_SLOT_INDEX;
      if (safeDuration > 0 && total > 1) {
        const nearestIdx = Math.round(
          (scheduledTime / safeDuration) * (total - 1),
        );
        const clampedIdx = Math.max(0, Math.min(total - 1, nearestIdx));
        const slotTime = (clampedIdx / (total - 1)) * safeDuration;
        if (Math.abs(slotTime - scheduledTime) <= 0.002) {
          targetSlot = clampedIdx;
        }
      } else if (scheduledTime <= 0.002) {
        targetSlot = 0;
      }

      if (targetSlot >= 0 && this.cache.has(targetSlot)) return;
      this.requestFrame(targetSlot, scheduledTime, latestCtx.sourceVariantId);
    }, SCRUB_DEBOUNCE_MS);
  }

  /** Handles a rendered PNG frame arriving from the plugin sandbox. */
  public handleFrameRendered(msg: PreviewFrameRenderedMessage): void {
    if (msg.generation !== this.generation) return;
    if (
      this.inFlightRequestId !== null &&
      msg.requestId >= this.inFlightRequestId
    ) {
      this.inFlightRequestId = null;
    }

    const bytes = toUint8Array(msg.bytes);
    const blob = new Blob([bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer], {
      type: "image/png",
    });
    const expectedGen = msg.generation;
    const width = Math.max(1, msg.width || 1);
    const height = Math.max(1, msg.height || 1);

    const storeAndRender = (entry: CachedFrame) => {
      if (expectedGen !== this.generation) {
        disposeCachedFrame(entry);
        return;
      }
      const existing = this.cache.get(msg.frameIndex);
      if (existing) {
        if (this.lastDrawnEntry === existing) {
          this.lastDrawnEntry = null;
        }
        disposeCachedFrame(existing);
      }
      this.cache.set(msg.frameIndex, entry);

      if (this.isVisible()) {
        const closest = this.findClosestCachedFrame(this.currentTime);
        if (closest) {
          this.drawFrame(closest.entry);
        }
      }

      const baked = this.countBakedFrames();
      if (this.isBaking && this.bakeTotal > 0) {
        if (baked >= this.bakeTotal || this.bakeQueue.length === 0) {
          this.isBaking = false;
          this.setStatus(`Ready · ${baked} frames`);
          this.setProgress(0, false);
        } else {
          this.setStatus(`Baking ${baked}/${this.bakeTotal}…`);
          this.setProgress(baked / this.bakeTotal, true);
          if (this.inFlightRequestId === null) {
            this.pumpBakeQueue();
          }
        }
      } else if (this.bakeTotal > 0 && baked >= this.bakeTotal) {
        this.setStatus(`Ready · ${baked} frames`);
        this.setProgress(0, false);
      } else {
        this.setStatus(
          baked === 1 ? "1 frame" : baked > 1 ? `${baked} frames` : "Preview",
        );
      }
    };

    if (typeof createImageBitmap === "function") {
      createImageBitmap(blob)
        .then((bitmap) => {
          storeAndRender({
            time: msg.time,
            width,
            height,
            bitmap,
            image: null,
            url: null,
          });
        })
        .catch(() => {
          this.decodeWithImageElement(blob, msg.time, width, height, storeAndRender);
        });
    } else {
      this.decodeWithImageElement(blob, msg.time, width, height, storeAndRender);
    }
  }

  private decodeWithImageElement(
    blob: Blob,
    time: number,
    width: number,
    height: number,
    onReady: (entry: CachedFrame) => void,
  ): void {
    if (typeof URL === "undefined" || typeof URL.createObjectURL !== "function") {
      return;
    }
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      onReady({ time, width, height, bitmap: null, image: img, url });
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
    };
    img.src = url;
  }

  /** Handles a frame export failure from the plugin sandbox. */
  public handleFrameError(msg: PreviewFrameErrorMessage): void {
    if (msg.generation !== this.generation) return;
    if (this.inFlightRequestId === msg.requestId) {
      this.inFlightRequestId = null;
    }
    this.isBaking = false;
    this.bakeQueue = [];
    this.setProgress(0, false);
    this.setStatus("Preview error");
  }

  private drawFrame(entry: CachedFrame): void {
    const canvas = this.canvas;
    const stage = this.stage;
    if (!canvas || !stage) return;
    const source = entry.bitmap || entry.image;
    if (!source) return;

    const availW = Math.max(0, stage.clientWidth - 16);
    const availH = Math.max(0, stage.clientHeight - 16);
    if (availW <= 0 || availH <= 0) return;

    let dispW: number;
    let dispH: number;
    if (this.scaleMode === "1x") {
      dispW = entry.width;
      dispH = entry.height;
    } else {
      const fitScale = Math.min(
        2,
        availW / Math.max(1, entry.width),
        availH / Math.max(1, entry.height),
      );
      dispW = entry.width * fitScale;
      dispH = entry.height * fitScale;
    }

    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const backingW = Math.max(1, Math.round(dispW * dpr));
    const backingH = Math.max(1, Math.round(dispH * dpr));

    canvas.style.width = `${Math.max(1, Math.round(dispW))}px`;
    canvas.style.height = `${Math.max(1, Math.round(dispH))}px`;
    if (canvas.width !== backingW || canvas.height !== backingH) {
      canvas.width = backingW;
      canvas.height = backingH;
    }

    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, backingW, backingH);
    ctx.drawImage(source, 0, 0, backingW, backingH);
    this.lastDrawnEntry = entry;
    this.showEmptyState(false);
  }

  /** Re-syncs rendering and idle baking after the Transitions workspace becomes visible. */
  public notifyVisible(): void {
    if (this.mode !== "embedded" || !this.isVisible()) return;
    const ctx = this.getContext();
    if (!ctx.hasComponent || !ctx.sourceVariantId) return;
    if (this.lastDrawnEntry) {
      this.drawFrame(this.lastDrawnEntry);
    } else {
      this.setTime(this.currentTime, false);
    }
    const total = computeBakeFrameCount(ctx.duration);
    if (!this.isBaking && this.countBakedFrames() < total) {
      this.scheduleIdleBake();
    }
    this.onLayoutChange?.();
  }

  public dispose(): void {
    this.clearTimers();
    this.clearCache();
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
  }
}
