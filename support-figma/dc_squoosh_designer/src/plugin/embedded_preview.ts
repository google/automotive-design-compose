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
import { loadFontsForNode } from "./fonts";
import {
  cloneChildren,
  tagOriginalNodeId,
  updateFigmaPreview,
} from "./preview";

export const EMBEDDED_PREVIEW_FRAME_NAME = "__DC_EmbeddedPreview__";
export const PREVIEW_MODE_STORAGE_KEY = "previewMode";

const OFF_CANVAS_OFFSET = -100000;
const MIN_STRIP_HEIGHT_PX = 80;
const VIEWPORT_PADDING_PX = 24;

export type PreviewMode = "embedded" | "canvas";

export function isPreviewMode(value: unknown): value is PreviewMode {
  return value === "embedded" || value === "canvas";
}

export interface EmbeddedRenderRequest {
  requestId: number;
  generation: number;
  frameIndex: number;
  time: number;
  sourceVariantId: string;
  nodes: AnimatedNode[];
  maxDim: number;
  currentGeneration: () => number;
}

export interface EmbeddedRenderResult {
  bytes: Uint8Array;
  width: number;
  height: number;
}

let cachedFrame: FrameNode | null = null;
let cachedFrameId: string | null = null;
let stagedVariantId: string | null = null;
let stagedPageId: string | null = null;

function recordRemovedSubtree(
  node: BaseNode,
  onRemove?: (id: string) => void,
): void {
  if (!onRemove) return;
  try {
    onRemove(node.id);
    if ("children" in node) {
      for (const child of node.children) {
        recordRemovedSubtree(child, onRemove);
      }
    }
  } catch {
    // Ignore nodes that are already removed or inaccessible.
  }
}

/**
 * Returns true if `node` is the hidden off-canvas embedded preview frame or one of its descendants.
 */
export function isEmbeddedPreviewNode(
  node: BaseNode | null | undefined,
): boolean {
  let current: BaseNode | null | undefined = node;
  while (current) {
    if (
      current.name === EMBEDDED_PREVIEW_FRAME_NAME ||
      (cachedFrameId !== null && current.id === cachedFrameId)
    ) {
      return true;
    }
    current = current.parent;
  }
  return false;
}

/** Marks the staged source variant stale so the next render rebuilds the off-canvas frame. */
export function invalidateEmbeddedPreviewStage(): void {
  stagedVariantId = null;
}

function mergeMissingVariantChildren(
  source: SceneNode,
  target: FrameNode | ComponentNode | InstanceNode | GroupNode,
): void {
  if (!("children" in source) || !("children" in target)) return;
  for (const sourceChild of source.children) {
    let targetChild = target.findChild((c) => c.name === sourceChild.name);
    if (!targetChild && "clone" in sourceChild) {
      const cloned = sourceChild.clone();
      tagOriginalNodeId(cloned, sourceChild);
      target.appendChild(cloned);
      targetChild = cloned;
    }
    if (targetChild && "children" in targetChild) {
      mergeMissingVariantChildren(
        sourceChild,
        targetChild as FrameNode | ComponentNode | InstanceNode | GroupNode,
      );
    }
  }
}

function removeStrayFrames(
  keepId: string | null,
  onRemove?: (id: string) => void,
): void {
  try {
    const children = [...figma.currentPage.children];
    for (const child of children) {
      if (
        child.type === "FRAME" &&
        child.name === EMBEDDED_PREVIEW_FRAME_NAME &&
        child.id !== keepId
      ) {
        recordRemovedSubtree(child, onRemove);
        child.remove();
      }
    }
  } catch {
    // Safe if the page is unavailable or changing.
  }
}

/**
 * Ensures the single off-canvas `"__DC_EmbeddedPreview__"` frame exists and matches `sourceVariant`.
 * Rebuilds only when the source variant changes, the stage is invalidated, or the active page changes.
 */
export async function ensureEmbeddedPreviewFrame(
  sourceVariant: ComponentNode,
  onRemove?: (id: string) => void,
): Promise<FrameNode> {
  const currentPageId = figma.currentPage.id;
  if (
    cachedFrame &&
    !cachedFrame.removed &&
    stagedVariantId === sourceVariant.id &&
    stagedPageId === currentPageId
  ) {
    return cachedFrame;
  }

  let frame: FrameNode | null = null;
  if (cachedFrame && !cachedFrame.removed && stagedPageId === currentPageId) {
    frame = cachedFrame;
  } else {
    disposeEmbeddedPreviewFrame(onRemove);
    frame = figma.createFrame();
    frame.name = EMBEDDED_PREVIEW_FRAME_NAME;
    frame.x = OFF_CANVAS_OFFSET;
    frame.y = OFF_CANVAS_OFFSET;
    frame.locked = true;
    frame.visible = true;
  }

  removeStrayFrames(frame.id, onRemove);

  // Clear previous staged children before cloning.
  for (const child of [...frame.children]) {
    recordRemovedSubtree(child, onRemove);
    child.remove();
  }

  frame.x = OFF_CANVAS_OFFSET;
  frame.y = OFF_CANVAS_OFFSET;
  frame.locked = true;
  frame.visible = true;
  frame.resize(
    Math.max(1, sourceVariant.width),
    Math.max(1, sourceVariant.height),
  );

  if (sourceVariant.fills !== figma.mixed) {
    frame.fills = [...sourceVariant.fills];
  }
  if (sourceVariant.cornerRadius !== figma.mixed) {
    frame.cornerRadius = sourceVariant.cornerRadius;
  } else {
    frame.topLeftRadius = sourceVariant.topLeftRadius;
    frame.topRightRadius = sourceVariant.topRightRadius;
    frame.bottomLeftRadius = sourceVariant.bottomLeftRadius;
    frame.bottomRightRadius = sourceVariant.bottomRightRadius;
  }
  frame.clipsContent = sourceVariant.clipsContent;
  frame.effects = [...sourceVariant.effects];
  frame.strokes = [...sourceVariant.strokes];
  if (typeof sourceVariant.strokeWeight === "number") {
    frame.strokeWeight = sourceVariant.strokeWeight;
  }

  await loadFontsForNode(sourceVariant);
  await cloneChildren(sourceVariant.children, frame);

  // Merge missing layers from sibling variants so cross-variant enter/exit animations render.
  if (sourceVariant.parent && sourceVariant.parent.type === "COMPONENT_SET") {
    for (const sibling of sourceVariant.parent.children) {
      if (sibling.id !== sourceVariant.id) {
        mergeMissingVariantChildren(sibling, frame);
      }
    }
  }

  cachedFrame = frame;
  cachedFrameId = frame.id;
  stagedVariantId = sourceVariant.id;
  stagedPageId = currentPageId;
  return frame;
}

/**
 * Stages `sourceVariantId`, applies animated node properties, and exports a PNG snapshot.
 * Returns `null` if superseded by a newer generation or if the source variant no longer exists.
 */
export async function renderEmbeddedFrame(
  req: EmbeddedRenderRequest,
  onRemove?: (id: string) => void,
): Promise<EmbeddedRenderResult | null> {
  if (req.generation !== req.currentGeneration()) return null;

  const sourceNode = await figma.getNodeByIdAsync(req.sourceVariantId);
  if (req.generation !== req.currentGeneration()) return null;
  if (!sourceNode || sourceNode.removed || sourceNode.type !== "COMPONENT") {
    return null;
  }

  const frame = await ensureEmbeddedPreviewFrame(sourceNode, onRemove);
  if (req.generation !== req.currentGeneration()) return null;

  await updateFigmaPreview(frame.id, req.nodes);
  if (req.generation !== req.currentGeneration()) return null;

  const width = Math.max(1, frame.width);
  const height = Math.max(1, frame.height);
  const scale = Math.min(
    2,
    Math.max(0.25, req.maxDim / Math.max(width, height, 1)),
  );
  const bytes = await frame.exportAsync({
    format: "PNG",
    constraint: { type: "SCALE", value: scale },
  });
  if (req.generation !== req.currentGeneration()) return null;

  return { bytes, width, height };
}

/**
 * Removes the off-canvas embedded preview frame and any stray `"__DC_EmbeddedPreview__"` frames
 * on the current page. Synchronous so it can run safely inside `figma.on("close")`.
 */
export function disposeEmbeddedPreviewFrame(
  onRemove?: (id: string) => void,
): void {
  const prev = cachedFrame;
  cachedFrame = null;
  cachedFrameId = null;
  stagedVariantId = null;
  stagedPageId = null;

  if (prev) {
    try {
      if (!prev.removed) {
        recordRemovedSubtree(prev, onRemove);
        prev.remove();
      }
    } catch {
      // Safe if already removed or page changed.
    }
  }
  removeStrayFrames(null, onRemove);
}

/**
 * Pans and zooms the Figma viewport so `node` sits centered in the uncovered strip above the
 * plugin window. Falls back to `scrollAndZoomIntoView` if the strip is too narrow or UI position
 * cannot be queried.
 */
export function centerNodeAbovePlugin(
  node: SceneNode,
  uiWidth: number,
  uiHeight: number,
): void {
  const fallback = () => {
    try {
      figma.viewport.scrollAndZoomIntoView([node]);
    } catch {
      // Ignore viewport errors if node is no longer on the current page.
    }
  };

  try {
    if (typeof figma.ui.getPosition !== "function") {
      fallback();
      return;
    }
    const pos = figma.ui.getPosition();
    const bounds = figma.viewport.bounds;
    const zoom = figma.viewport.zoom;
    if (
      !pos ||
      !pos.canvasSpace ||
      !Number.isFinite(pos.canvasSpace.y) ||
      !bounds ||
      !Number.isFinite(zoom) ||
      zoom <= 0 ||
      uiWidth <= 0 ||
      uiHeight <= 0
    ) {
      fallback();
      return;
    }

    const vpWidthPx = bounds.width * zoom;
    const vpHeightPx = bounds.height * zoom;
    const stripHeightPx = Math.min(
      vpHeightPx,
      (pos.canvasSpace.y - bounds.y) * zoom,
    );
    if (!Number.isFinite(stripHeightPx) || stripHeightPx < MIN_STRIP_HEIGHT_PX) {
      fallback();
      return;
    }

    const box =
      "absoluteBoundingBox" in node && node.absoluteBoundingBox
        ? node.absoluteBoundingBox
        : {
            x: node.x,
            y: node.y,
            width: "width" in node ? node.width : 100,
            height: "height" in node ? node.height : 100,
          };

    const availW = Math.max(40, vpWidthPx - VIEWPORT_PADDING_PX * 2);
    const availH = Math.max(40, stripHeightPx - VIEWPORT_PADDING_PX * 2);
    const targetZoom = Math.min(
      2,
      Math.max(
        0.05,
        Math.min(
          availW / Math.max(box.width, 1),
          availH / Math.max(box.height, 1),
        ),
      ),
    );

    const nodeCenterX = box.x + box.width / 2;
    const nodeCenterY = box.y + box.height / 2;
    const newCenterY =
      nodeCenterY + (vpHeightPx - stripHeightPx) / (2 * targetZoom);

    figma.viewport.zoom = targetZoom;
    figma.viewport.center = { x: nodeCenterX, y: newCenterY };
  } catch {
    fallback();
  }
}
