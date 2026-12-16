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

// Figplug-UI-Kit: Main thread
// This file holds the main code for the plugin. It has access to the Figma document.
// You can access browser APIs in the <script> tag inside "ui.html" which has a
// full browser environment (see https://www.figma.com/plugin-docs/how-plugins-run).

import { hexToRgb, EPSILON } from "./utils/common";
import { AnimatedNode, SerializedNode, Variant } from "./timeline/types";
import { runSandboxTests } from "./timeline/sandbox_tests";
import {
  serializeKeyframes,
  deserializeKeyframes,
} from "./timeline/serialization";

// Config
const PERSIST_WINDOW_SIZE = true; // Set to false to disable saving window size
const PREFERRED_WIDTH = 1040;
const PREFERRED_HEIGHT = 640;
const MIN_WIDTH = 960;
const MIN_HEIGHT = 600;
const MAX_WIDTH = 3000;
const MAX_HEIGHT = 3000;

function clampWindowSize(width: unknown, height: unknown): { width: number; height: number } {
  const w = typeof width === "number" && Number.isFinite(width) ? width : PREFERRED_WIDTH;
  const h = typeof height === "number" && Number.isFinite(height) ? height : PREFERRED_HEIGHT;
  return {
    width: Math.round(Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, w))),
    height: Math.round(Math.max(MIN_HEIGHT, Math.min(MAX_HEIGHT, h))),
  };
}

import { resolveComponentContext, isDescendantOf } from "./plugin/context";
import { loadFontsForNode } from "./plugin/fonts";
import { serializeNode } from "./plugin/serialize";
import { compareNodes } from "./plugin/compare";
import {
  cloneChildren,
  updateFigmaPreview,
  tagOriginalNodeId,
} from "./plugin/preview";
import {
  centerNodeAbovePlugin,
  disposeEmbeddedPreviewFrame,
  invalidateEmbeddedPreviewStage,
  isEmbeddedPreviewNode,
  isPreviewMode,
  PREVIEW_MODE_STORAGE_KEY,
  PreviewMode,
  renderEmbeddedFrame,
} from "./plugin/embedded_preview";
import {
  checkMotionStaleness,
  clearAmbientExport,
  extractMotionFromNodeTree,
  hasMotionApi,
  MOTION_STALE_STATUS_MESSAGE,
  setStoredMotionRepeat,
  writeExtractedMotion,
} from "./plugin/motion_extractor";
import {
  formatMotionAuditSummary,
  inspectMotionNode,
} from "./plugin/motion_audit";
import { ENTRY_MODE_UI_ENABLED } from "./plugin/motion_config";
import {
  createMotionWalkQueue,
  MotionDocumentAccess,
  motionIssuesFromDocumentWalk,
  MotionPage,
  MotionWalkRequest,
  walkMotionDocument,
} from "./plugin/motion_document";
import {
  countMotionIssues,
  describeMotionIssueCounts,
  MotionIssue,
  MotionIssueSource,
  motionIssuesFromFindings,
  motionIssuesFromImport,
  motionIssuesFromWarnings,
  MotionStatusMessage,
} from "./plugin/motion_issues";
import {
  isMotionRepeatChoice,
  MotionInventory,
  MotionInventoryMessage,
  MotionInventoryRow,
  MotionRowUpdateMessage,
} from "./plugin/motion_inventory";
import {
  formatMotionImportSummary,
  formatMotionReexportSummary,
} from "./plugin/motion_status";
import {
  DcPlaybackDirectionJson,
  DcRepeatTypeJson,
  MotionCapableNode,
  MotionExtractionWarning,
} from "./plugin/motion_types";
import {
  DEFAULT_PLUGIN_TAB,
  isPluginTab,
  PLUGIN_TAB_STORAGE_KEY,
  PluginTab,
} from "./plugin/plugin_tabs";
import {
  TRANSITION_INDEX_MAX_NODES,
  walkTransitionIndex,
} from "./plugin/transition_index";
import {
  TransitionSelectionMessage,
  TransitionSelectionState,
} from "./plugin/transition_selection";

// Upper bound on nodes visited by one document-wide Motion check, to keep the plugin responsive
// on very large documents. The summary says so when the walk stops early.
const MOTION_AUDIT_MAX_NODES = 50000;

let hasSavedSize = false;
let windowSize = { width: PREFERRED_WIDTH, height: PREFERRED_HEIGHT };

// The tab that the UI shows. The transition editor follows the selection only while its own tab
// is shown.
let activeTab: PluginTab = DEFAULT_PLUGIN_TAB;

// True from the first document change after the Motion list was sent until the list is sent
// again. The UI is told once.
let motionListStale = false;

// IDs of preview children removed by the plugin, so that their DELETE documentchange events
// are not mistaken for user edits that make the Motion list stale.
const removedPreviewNodeIds = new Set<string>();

// Incremented whenever a per-row edit or selection clear mutates Motion data, so an in-flight
// yielded document walk does not overwrite the UI with pre-edit state.
let motionMutationGeneration = 0;

// At most this many selected layers are named to the Motion list.
const MOTION_SELECTION_MAX_IDS = 500;

// Counts the calls of `updateSelection` that load the transition editor, so that a call that was
// overtaken by a newer selection does not answer.
let transitionSelectionRequest = 0;

// The transition editor is loaded for the first time when the UI listens and the plugin has
// finished starting, whichever comes later.
let uiReady = false;
let startupDone = false;

let animationNodeId: string | null = null;
let activeComponentSetId: string | null = null;
let isSelectingPreviewFrame = false;
const isUpdatingPreview = false;

interface PendingEmbeddedRender {
  requestId: number;
  generation: number;
  frameIndex: number;
  time: number;
  sourceVariantId: string;
  nodes: AnimatedNode[];
  maxDim: number;
}

let previewMode: PreviewMode = "embedded";
let latestEmbeddedGeneration = 0;
let embeddedSessionSeq = 0;
let embeddedRenderInFlight = false;
let pendingEmbeddedRender: PendingEmbeddedRender | null = null;

function recordRemovedPreviewNode(id: string): void {
  removedPreviewNodeIds.add(id);
}

/**
 * True for the plugin's own preview content: the preview frame and the clones of variant layers
 * that the plugin puts into it. Clones would otherwise be reported as Motion that was never
 * exported.
 */
function isPreviewContent(node: MotionCapableNode): boolean {
  if (animationNodeId !== null && node.id === animationNodeId) return true;
  const sceneNode = node as unknown as BaseNode;
  if (isEmbeddedPreviewNode(sceneNode)) return true;
  return (
    "getPluginData" in sceneNode &&
    sceneNode.getPluginData("originalNodeId") !== ""
  );
}

/**
 * Sends the Motion status line to the UI. When `issues` is given it replaces the list in the
 * Motion issues panel; otherwise the panel is left as it is.
 */
function postMotionStatus(
  summary: string,
  issues?: MotionIssue[],
  source?: MotionIssueSource,
): void {
  const message: MotionStatusMessage = {
    type: "motion-status",
    summary,
    ...(issues !== undefined ? { issues } : {}),
    ...(source !== undefined ? { source } : {}),
  };
  figma.ui.postMessage(message);
}

/**
 * Sends the Motion list together with the status line and the issues of the walk that built it.
 */
function postMotionInventory(
  inventory: MotionInventory,
  summary: string,
  issues: MotionIssue[],
  source: MotionIssueSource,
): void {
  const message: MotionInventoryMessage = {
    type: "motion-inventory",
    inventory,
    summary,
    issues,
    source,
  };
  motionListStale = false;
  figma.ui.postMessage(message);
}

/** Tells the Motion list which layers are selected on the canvas, so that it can mark them. */
function postMotionSelection(): void {
  const selection = figma.currentPage.selection;
  if (selection.some((selected) => isEmbeddedPreviewNode(selected))) {
    return;
  }
  figma.ui.postMessage({
    type: "motion-selection",
    count: selection.length,
    nodeIds: selection
      .slice(0, MOTION_SELECTION_MAX_IDS)
      .map((node) => node.id),
  });
}

/**
 * Tells the Transitions tab whether the selection is one that the transition editor can work on.
 * The tab switches its controls off and shows a hint when it is not.
 */
function postTransitionSelection(state: TransitionSelectionState): void {
  const message: TransitionSelectionMessage = {
    type: "transition-selection",
    ...state,
  };
  figma.ui.postMessage(message);
}

/** Tells the UI, once, that the document changed after the Motion list was built. */
function markMotionListStale(): void {
  if (motionListStale) return;
  motionListStale = true;
  figma.ui.postMessage({ type: "motion-list-stale" });
}

/**
 * True for a document change that can make the Motion list wrong: a layer was added, removed,
 * renamed, shown, hidden or moved to another parent, or a property changed that looks like
 * Motion. Changes of plugin data and of the plugin's own preview layers do not count.
 *
 * Whether Figma reports edits in its Motion panel as document changes is not known, so the list
 * cannot promise to notice them.
 */
function isMotionRelevantChange(change: DocumentChange): boolean {
  if (change.type === "DELETE") {
    return !removedPreviewNodeIds.delete(change.id);
  }
  if (change.type !== "CREATE" && change.type !== "PROPERTY_CHANGE") {
    return false;
  }
  try {
    if (isPreviewContent(change.node as unknown as MotionCapableNode)) {
      return false;
    }
  } catch {
    // A node that cannot be read is treated like any other.
  }
  if (change.type === "CREATE") return true;
  return (change.properties as readonly string[]).some(
    (property) =>
      property === "name" ||
      property === "visible" ||
      property === "parent" ||
      /keyframe|animation|motion|timeline/i.test(property),
  );
}

/** The nearest COMPONENT at or above a node, as the document walk tracks it. */
function enclosingComponentOf(node: BaseNode): MotionCapableNode | null {
  let current: BaseNode | null = node;
  while (current) {
    if (current.type === "COMPONENT") {
      return current as unknown as MotionCapableNode;
    }
    current = current.parent;
  }
  return null;
}

/** True for a hidden layer or a layer below one. */
function isHiddenOnCanvas(node: BaseNode): boolean {
  let current: BaseNode | null = node;
  while (current) {
    if ("visible" in current && current.visible === false) return true;
    current = current.parent;
  }
  return false;
}

/**
 * After an edit of one row of the Motion list: reads that layer again and sends its row and its
 * issues to the UI. No other layer is read.
 */
function postMotionRowUpdate(
  node: SceneNode,
  summary: string,
  extraIssues: MotionIssue[] = [],
): void {
  const motionNode = node as unknown as MotionCapableNode;
  let row: MotionInventoryRow | null = null;
  let issues = extraIssues;
  if (hasMotionApi(motionNode)) {
    const inspection = inspectMotionNode(
      motionNode,
      enclosingComponentOf(node),
      isHiddenOnCanvas(node),
    );
    row = inspection.row;
    issues = [
      ...extraIssues,
      ...motionIssuesFromFindings(node.id, node.name, inspection.findings),
    ];
  }
  const message: MotionRowUpdateMessage = {
    type: "motion-row-update",
    nodeId: node.id,
    row,
    issues,
    summary,
  };
  figma.ui.postMessage(message);
}

/**
 * The layer behind a row of the Motion list. When it is gone, the row is removed from the list
 * and `null` is returned.
 */
async function findMotionRowNode(nodeId: unknown): Promise<SceneNode | null> {
  if (typeof nodeId !== "string" || nodeId.length === 0) return null;
  let node: BaseNode | null = null;
  try {
    node = await figma.getNodeByIdAsync(nodeId);
  } catch {
    node = null;
  }
  if (
    !node ||
    node.removed ||
    node.type === "DOCUMENT" ||
    node.type === "PAGE"
  ) {
    const message: MotionRowUpdateMessage = {
      type: "motion-row-update",
      nodeId,
      row: null,
      issues: [],
      summary: "This layer no longer exists",
    };
    figma.ui.postMessage(message);
    return null;
  }
  return node as SceneNode;
}

/**
 * Sets the repeat of one listed layer. Only the export of that layer is written; the direction of
 * its export is kept.
 */
async function setMotionRowRepeat(
  nodeId: unknown,
  repeat: unknown,
): Promise<void> {
  if (!isMotionRepeatChoice(repeat)) return;
  const node = await findMotionRowNode(nodeId);
  if (!node) return;
  const motionNode = node as unknown as MotionCapableNode;
  let summary: string;
  let issues: MotionIssue[] = [];
  try {
    if (node.type === "INSTANCE") {
      summary = `'${node.name}' is an instance; change the repeat on its main component`;
    } else if (isPreviewContent(motionNode)) {
      summary = `'${node.name}' is a preview layer of the plugin and is not imported`;
    } else {
      motionMutationGeneration += 1;
      const result = setStoredMotionRepeat(
        motionNode,
        repeat === "loop" ? "LoopForever" : "NoRepeat",
      );
      if (result.ok) {
        summary = `Repeat set to ${repeat === "loop" ? "Loop" : "Once"} on '${node.name}'`;
      } else if (result.reason === "no_export") {
        summary = `'${node.name}' is not imported yet; press Import Motion first`;
      } else {
        summary = `The import of '${node.name}' cannot be read; press Import Motion`;
      }
      // As after Import Motion: only the notes that the check cannot know.
      issues = motionIssuesFromWarnings(
        result.warnings.filter(
          (warning) =>
            warning.kind === undefined || warning.kind === "legacy_options",
        ),
      );
    }
  } catch (e) {
    console.error("Setting the Motion repeat failed:", e);
    summary = `The repeat of '${node.name}' could not be changed; see the console for details`;
  }
  postMotionRowUpdate(node, summary, issues);
}

/** Removes the export of one listed layer; the layers inside it keep theirs. */
async function clearMotionRow(nodeId: unknown): Promise<void> {
  const node = await findMotionRowNode(nodeId);
  if (!node) return;
  let summary: string;
  try {
    motionMutationGeneration += 1;
    summary = clearAmbientExport(node as unknown as MotionCapableNode)
      ? `Cleared the import of '${node.name}'`
      : `'${node.name}' has no import to clear`;
  } catch (e) {
    console.error("Clearing the Motion import failed:", e);
    summary = `The import of '${node.name}' could not be cleared; see the console for details`;
  }
  postMotionRowUpdate(node, summary);
}

/**
 * Imports the Figma Motion keyframes of one listed layer into its `squoosh_ambient` data,
 * without touching its children or other layers.
 */
async function reimportMotionRow(nodeId: unknown): Promise<void> {
  const node = await findMotionRowNode(nodeId);
  if (!node) return;
  const motionNode = node as unknown as MotionCapableNode;
  let summary: string;
  let issues: MotionIssue[] = [];
  try {
    if (node.type === "INSTANCE") {
      summary = `'${node.name}' is an instance; import Motion on its main component`;
    } else if (isPreviewContent(motionNode)) {
      summary = `'${node.name}' is a preview layer of the plugin and is not imported`;
    } else {
      const { items, warnings, apiAvailable } =
        extractMotionFromNodeTree(motionNode);
      const rowItems = items.filter((item) => item.nodeId === node.id);
      const rowWarnings = warnings.filter(
        (warning) => warning.nodeId === node.id,
      );
      if (!apiAvailable) {
        summary = "Figma Motion is not available in this file; nothing was imported";
      } else if (rowItems.length === 0) {
        summary = `'${node.name}' has no exportable Motion keyframes`;
      } else {
        motionMutationGeneration += 1;
        const written = writeExtractedMotion("ambient", rowItems, null);
        rowWarnings.push(...written.warnings);
        summary =
          written.importedCount > 0
            ? `Imported Motion for '${node.name}'`
            : `'${node.name}' could not be imported`;
      }
      issues = motionIssuesFromWarnings(
        rowWarnings.filter(
          (warning) =>
            warning.kind === undefined || warning.kind === "legacy_options",
        ),
      );
    }
  } catch (e) {
    console.error("Re-importing the Motion row failed:", e);
    summary = `Motion for '${node.name}' could not be imported; see the console for details`;
  }
  postMotionRowUpdate(node, summary, issues);
}

/**
 * Shows one toast for a Motion action: an error toast when there are errors, a toast marked with
 * a warning sign when there are warnings, a plain one otherwise. Toasts about issues name their
 * number and get a "Show" button that opens the Motion issues panel.
 */
function notifyMotionResult(
  summary: string,
  issues: readonly MotionIssue[],
): void {
  const counts = countMotionIssues(issues);
  const level = counts.level;
  if (level !== "error" && level !== "warning") {
    figma.notify(summary);
    return;
  }
  const text = `${level === "error" ? "" : "\u26A0 "}${summary} \u2014 ${describeMotionIssueCounts(counts)}`;
  try {
    figma.notify(text, {
      error: level === "error",
      button: {
        text: "Show",
        action: () => {
          figma.ui.postMessage({ type: "motion-show-issues" });
        },
      },
    });
  } catch {
    // Older Figma versions without notification buttons.
    figma.notify(text, { error: level === "error" });
  }
}

const motionDocumentAccess: MotionDocumentAccess = {
  loadAllPages: async () => {
    await figma.loadAllPagesAsync();
    return figma.root.children as unknown as readonly MotionPage[];
  },
  currentPage: () => figma.currentPage as unknown as MotionPage,
};

/** Lets Figma handle input and repaint during a long walk. */
function yieldToFigma(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/** The text shown while a document walk runs, and in its failure message. */
function motionWalkLabel(request: MotionWalkRequest): string {
  return request.reexport ? "Importing Motion" : "Checking Motion";
}

/**
 * Walks the whole document for Import Motion or Check Motion and shows the result in the status
 * line and in the Motion issues panel. Never throws.
 */
async function executeMotionDocumentWalk(
  options: MotionWalkRequest,
): Promise<void> {
  const label = motionWalkLabel(options);
  const startGeneration = motionMutationGeneration;
  let summary: string;
  let issues: MotionIssue[];
  let inventory: MotionInventory | null = null;
  try {
    const result = await walkMotionDocument(motionDocumentAccess, {
      reexport: options.reexport,
      skipSubtree: isPreviewContent,
      maxNodes: MOTION_AUDIT_MAX_NODES,
      yieldToHost: yieldToFigma,
      onProgress: (pageIndex, pageCount) => {
        if (options.summaryOverride === undefined) {
          postMotionStatus(
            `${label}\u2026 page ${pageIndex + 1} of ${pageCount}`,
          );
        }
      },
    });
    summary = result.reexport
      ? formatMotionReexportSummary(result.reexport)
      : formatMotionAuditSummary(result.audit);
    issues = motionIssuesFromDocumentWalk(result);
    inventory = result.inventory;
  } catch (e) {
    console.error(`${label} failed:`, e);
    summary = options.reexport
      ? `${label} failed; part of the document may already be exported. See the console for details`
      : `${label} failed; see the console for details`;
    issues = [
      {
        severity: "error",
        code: options.reexport ? "import_failed" : "check_failed",
        message: summary,
        ...(options.reexport ? { hint: "Press Import Motion again." } : {}),
      },
    ];
  }
  if (options.notify) {
    notifyMotionResult(summary, issues);
  }
  const source: MotionIssueSource = options.reexport ? "import" : "check";
  if (inventory && motionMutationGeneration !== startGeneration) {
    // A per-row edit or clear ran while this walk was yielded; re-walk silently instead of
    // overwriting the UI with a pre-edit snapshot.
    void runMotionAudit({ notify: false });
  } else if (inventory) {
    postMotionInventory(
      inventory,
      options.summaryOverride ?? summary,
      issues,
      source,
    );
  } else {
    // The walk failed: the list stays as it was.
    postMotionStatus(options.summaryOverride ?? summary, issues, source);
  }
  // After an export, reload the transition editor only when it has one layer to show; with
  // another selection it would only raise its "select a single layer" message.
  if (options.reexport && figma.currentPage.selection.length === 1) {
    updateSelection();
  }
}

// Only one document walk runs at a time. Requests that arrive meanwhile wait and are merged; an
// Import is never replaced by a later check.
const runMotionDocumentWalk = createMotionWalkQueue(executeMotionDocumentWalk);

// Incremented whenever transition plugin data is written, so a scan that was in flight across a
// save does not leave the drawer showing pre-save rules.
let transitionIndexMutationGeneration = 0;

// Lazy, serialized document scan for the "All Transitions" drawer and empty-state quick-jump.
const runTransitionIndexScan = createMotionWalkQueue(async () => {
  const startGeneration = transitionIndexMutationGeneration;
  figma.ui.postMessage({ type: "transitions-index-loading" });
  try {
    const result = await walkTransitionIndex(motionDocumentAccess, {
      skipSubtree: isPreviewContent,
      maxNodes: TRANSITION_INDEX_MAX_NODES,
      yieldToHost: yieldToFigma,
    });
    if (transitionIndexMutationGeneration !== startGeneration) {
      void runTransitionIndexScan({ reexport: false, notify: false });
      return;
    }
    figma.ui.postMessage({ type: "transitions-index-result", result });
  } catch (e) {
    console.error("Scanning transitions index failed:", e);
    figma.ui.postMessage({
      type: "transitions-index-error",
      message: "Could not scan transitions in this document.",
    });
  }
});

/** Check Motion: checks the whole document. */
function runMotionAudit(options: { notify: boolean }): Promise<void> {
  return runMotionDocumentWalk({
    reexport: false,
    notify: options.notify,
  });
}

/**
 * Import Motion: exports the Motion of every layer in the document again. Each layer keeps the
 * repeat and the direction of its stored export.
 */
function importMotionDocument(): Promise<void> {
  return runMotionDocumentWalk({
    reexport: true,
    notify: true,
  });
}

/** Selects a layer named in the Motion issues panel and brings it into view. */
async function focusMotionNode(nodeId: unknown): Promise<void> {
  if (typeof nodeId !== "string" || nodeId.length === 0) return;
  let node: BaseNode | null = null;
  try {
    node = await figma.getNodeByIdAsync(nodeId);
  } catch {
    node = null;
  }
  if (
    !node ||
    node.removed ||
    node.type === "DOCUMENT" ||
    node.type === "PAGE"
  ) {
    figma.notify("This layer no longer exists");
    return;
  }
  try {
    let page: BaseNode | null = node;
    while (page && page.type !== "PAGE") {
      page = page.parent;
    }
    if (page && page.type === "PAGE" && page.id !== figma.currentPage.id) {
      await figma.setCurrentPageAsync(page);
    }
    figma.currentPage.selection = [node as SceneNode];
    figma.viewport.scrollAndZoomIntoView([node as SceneNode]);
  } catch {
    figma.notify("This layer could not be selected");
  }
}

/**
 * Import Motion in Entry mode: writes the keyframes of the selection as a `* -> V` transition on
 * the selected component, with the repeat and the direction chosen in the UI.
 */
async function importMotionEntryFromSelection(msg: {
  repeatType?: unknown;
  direction?: unknown;
  replaceExistingWildcard?: unknown;
}): Promise<void> {
  const selection = figma.currentPage.selection;
  if (selection.some((selected) => isEmbeddedPreviewNode(selected))) {
    return;
  }
  if (selection.length === 0) {
    const summary = "Select a component or a variant to import its Motion";
    figma.notify(summary);
    postMotionStatus(summary);
    return;
  }

  const repeatType: DcRepeatTypeJson =
    msg.repeatType === "NoRepeat" ? "NoRepeat" : "LoopForever";
  const direction: DcPlaybackDirectionJson =
    msg.direction === "Reverse" || msg.direction === "Alternate"
      ? msg.direction
      : "Normal";

  let importedCount = 0;
  let apiSeen = false;
  const allWarnings: MotionExtractionWarning[] = [];

  for (const node of selection) {
    const { items, warnings, apiAvailable } = extractMotionFromNodeTree(
      node as unknown as MotionCapableNode,
      { repeatType, direction },
    );
    apiSeen = apiSeen || apiAvailable;
    allWarnings.push(...warnings);

    const { singleComponent } = await resolveComponentContext(node);
    const selectedComponent =
      node.type === "COMPONENT" ? node : singleComponent;
    const fallbackVariant = selectedComponent
      ? (selectedComponent as unknown as MotionCapableNode)
      : null;
    const written = writeExtractedMotion("entry", items, fallbackVariant, {
      replaceExistingWildcard: msg.replaceExistingWildcard === true,
    });
    allWarnings.push(...written.warnings);
    importedCount += written.importedCount;
  }

  const summary = formatMotionImportSummary({
    importedCount,
    mode: "entry",
    apiSeen,
    warnings: allWarnings,
  });
  const issues = motionIssuesFromImport({ apiSeen, warnings: allWarnings });
  notifyMotionResult(summary, issues);
  postMotionStatus(summary, issues, "import");
  if (importedCount > 0 && figma.currentPage.selection.length === 1) {
    updateSelection();
  }
}

async function prepareAndPopulatePreviewFrame(): Promise<void> {
  let componentSet: ComponentSetNode | null = null;
  let singleComponent: ComponentNode | null = null;

  if (activeComponentSetId) {
    const activeNode = await figma.getNodeByIdAsync(activeComponentSetId);
    if (activeNode && activeNode.type === "COMPONENT_SET") {
      componentSet = activeNode;
    } else if (activeNode && activeNode.type === "COMPONENT") {
      singleComponent = activeNode;
    }
  }

  if (!componentSet && !singleComponent) {
    const selection = figma.currentPage.selection;
    if (selection.length === 1 && selection[0].id !== animationNodeId && !isEmbeddedPreviewNode(selection[0])) {
      const res = await resolveComponentContext(selection[0]);
      componentSet = res.componentSet;
      singleComponent = res.singleComponent;
      if (componentSet) activeComponentSetId = componentSet.id;
      else if (singleComponent) activeComponentSetId = singleComponent.id;
    }
  }

  if (!componentSet && !singleComponent) return;

  let primaryTarget: SceneNode | null = null;
  if (componentSet && componentSet.children.length > 0) {
    primaryTarget = componentSet.children[0] as SceneNode;
  } else if (singleComponent) {
    primaryTarget = singleComponent;
  }

  if (primaryTarget) {
    await loadFontsForNode(primaryTarget);
  }

  let frame: FrameNode | ComponentNode | InstanceNode | null = null;
  if (animationNodeId) {
    frame = (await figma.getNodeByIdAsync(animationNodeId)) as
      | FrameNode
      | ComponentNode
      | InstanceNode;
  }

  if (!frame) {
    let defaultFrame = figma.currentPage.findOne(
      (n) => n.name === "PreviewFrame" && n.type === "FRAME",
    ) as FrameNode;
    if (!defaultFrame) {
      defaultFrame = figma.createFrame();
      defaultFrame.name = "PreviewFrame";
      if (primaryTarget && "width" in primaryTarget) {
        defaultFrame.x = primaryTarget.x + primaryTarget.width + 20;
        defaultFrame.y = primaryTarget.y;
      }
    }
    frame = defaultFrame;
    animationNodeId = frame.id;
    figma.ui.postMessage({
      type: "preview-frame-selected",
      name: frame.name,
    });
  }

  if (!frame || !("children" in frame)) {
    figma.notify(
      "The selected preview frame is not a valid container (e.g., a frame or component).",
    );
    return;
  }

  if (
    frame.type === "COMPONENT_SET" ||
    (frame.parent && frame.parent.type === "COMPONENT_SET") ||
    (componentSet && frame.id === componentSet.id) ||
    (singleComponent && frame.id === singleComponent.id)
  ) {
    figma.notify(
      "A component set or variant cannot be used as a preview frame. Please select a separate frame.",
    );
    return;
  }

  for (const child of frame.children) {
    removedPreviewNodeIds.add(child.id);
    child.remove();
  }

  if (primaryTarget && "width" in primaryTarget) {
    frame.resize(primaryTarget.width, primaryTarget.height);
  }

  if ("fills" in frame && primaryTarget && "fills" in primaryTarget) {
    frame.fills = primaryTarget.fills;
  }

  if (componentSet) {
    const mergeChildren = (
      source: SceneNode,
      target: FrameNode | ComponentNode | InstanceNode | GroupNode,
    ) => {
      if (!("children" in source) || !("children" in target)) return;

      for (const sourceChild of source.children) {
        let targetChild = target.findChild((c) => c.name === sourceChild.name);

        if (!targetChild) {
          if ("clone" in sourceChild) {
            targetChild = (sourceChild as any).clone();
            if (targetChild) {
              tagOriginalNodeId(targetChild, sourceChild);
              target.appendChild(targetChild);
            }
          }
        }

        mergeChildren(
          sourceChild,
          targetChild as FrameNode | ComponentNode | InstanceNode | GroupNode,
        );
      }
    };

    for (const variant of componentSet.children) {
      mergeChildren(variant as SceneNode, frame);
    }
  } else if (singleComponent) {
    await cloneChildren(singleComponent.children, frame);
  }
  figma.ui.postMessage({ type: "animation-ready" });
}

/** Upgrades legacy pipe-delimited custom keyframe strings in-place to JSON. */
function upgradeCustomKeyframeMap(
  map: { [key: string]: string } | undefined,
): boolean {
  if (!map) return false;
  let didUpgrade = false;
  for (const [key, value] of Object.entries(map)) {
    if (
      typeof value === "string" &&
      !value.startsWith("{") &&
      value.indexOf("|") !== -1
    ) {
      const deserialized = deserializeKeyframes(value);
      map[key] = serializeKeyframes(
        deserialized.keyframes,
        deserialized.targetEasing,
      );
      didUpgrade = true;
    }
  }
  return didUpgrade;
}

/**
 * Resolves the active component set or standalone component for persistence (`save-data` /
 * `reset-data`). Checks `activeComponentSetId` first so edits stay saveable even while the user
 * inspects a cloned layer inside the Preview Frame, falling back to the current canvas selection.
 */
async function resolveActiveComponentForPersistence(): Promise<{
  componentSet: ComponentSetNode | null;
  singleComponent: ComponentNode | null;
}> {
  if (activeComponentSetId) {
    const activeNode = await figma.getNodeByIdAsync(activeComponentSetId);
    if (activeNode) {
      if (activeNode.type === "COMPONENT_SET") {
        return { componentSet: activeNode, singleComponent: null };
      }
      if (activeNode.type === "COMPONENT") {
        return { componentSet: null, singleComponent: activeNode };
      }
    }
  }
  const selection = figma.currentPage.selection;
  if (selection.some((selected) => isEmbeddedPreviewNode(selected))) {
    return { componentSet: null, singleComponent: null };
  }
  if (selection.length === 1) {
    return resolveComponentContext(selection[0]);
  }
  return { componentSet: null, singleComponent: null };
}

async function updateSelection() {
  if (isSelectingPreviewFrame) {
    const selection = figma.currentPage.selection;
    if (selection.length === 1) {
      const selected = selection[0];
      if (isEmbeddedPreviewNode(selected)) {
        return;
      }
      if (
        selected.type === "COMPONENT_SET" ||
        (selected.parent && selected.parent.type === "COMPONENT_SET")
      ) {
        figma.notify(
          "Please select a separate preview frame on the canvas (not your component set or variant).",
        );
        return;
      }
      animationNodeId = selected.id;
      isSelectingPreviewFrame = false;
      figma.ui.postMessage({ type: "selection-mode-ended" });
      figma.ui.postMessage({
        type: "preview-frame-selected",
        name: selected.name,
      });
      figma.notify(`Preview frame set to "${selected.name}"`);
      await prepareAndPopulatePreviewFrame();
    }
    return;
  }

  const selection = figma.currentPage.selection;
  if (selection.some((selected) => isEmbeddedPreviewNode(selected))) {
    return;
  }

  // Report staleness status if any selected node's live Motion tracks diverged from squoosh_ambient.
  // Only the status line changes; the Motion issues panel keeps the result of the last check.
  const staleDetected = selection.some(
    (selected) =>
      checkMotionStaleness(selected as unknown as MotionCapableNode).isStale,
  );
  if (staleDetected) {
    postMotionStatus(MOTION_STALE_STATUS_MESSAGE);
  }

  // On the Motion tab a click on a listed layer selects it on the canvas. Loading the transition
  // editor for that selection would rebuild the preview frame and raise the editor's messages,
  // so the editor is loaded when its tab is shown again (see `set-active-tab`).
  postMotionSelection();
  if (activeTab !== "transitions") return;
  const request = ++transitionSelectionRequest;

  // Check if selection is inside the preview frame
  if (animationNodeId && selection.length > 0) {
    const selectedNode = selection[0];
    if (isDescendantOf(selectedNode, animationNodeId)) {
      // Optionally, we could send a message to the UI to highlight the corresponding node in the timeline
      // But for now, we just prevent deselecting/changing the current component context.

      // If the selected node corresponds to an original node, we might want to notify the UI?
      if ("getPluginData" in selectedNode) {
        const originalNodeId = selectedNode.getPluginData("originalNodeId");
        if (originalNodeId) {
          // We can still notify the UI about which node was clicked in the preview
          // so it can highlight the corresponding timeline track, WITHOUT resetting the whole timeline view.
          figma.ui.postMessage({
            type: "preview-node-selected",
            originalNodeId,
          });
        }
      }
      return;
    }
  }

  // Check if selection is a preview node (old logic, can likely be merged or removed if the above covers it)
  // keeping it for safety if animationNodeId is somehow lost or managed differently?
  // Actually, the block above relies on animationNodeId being set.
  // The old block below relies on `originalNodeId` plugin data being present.
  if (selection.length === 1) {
    const node = selection[0];
    if ("getPluginData" in node) {
      const originalNodeId = node.getPluginData("originalNodeId");
      if (originalNodeId) {
        // If we are here, it means we probably didn't catch it with the ancestor check
        // (maybe animationNodeId is unset but the node still has data?)
        // In this case, we ALSO want to avoid resetting the timeline.
        figma.ui.postMessage({ type: "preview-node-selected", originalNodeId });
        return;
      }
    }
  }

  if (selection.length !== 1) {
    // The Transitions tab switches its controls off and says what to select.
    postTransitionSelection({
      valid: false,
      count: selection.length,
      reason: selection.length === 0 ? "none" : "multiple",
    });
    figma.ui.postMessage({ type: "clear-timeline" });
    return;
  }

  const node = selection[0];
  const { componentSet, singleComponent } = await resolveComponentContext(node);
  // The selection can change while the component is looked up; only the newest call may answer.
  if (request !== transitionSelectionRequest) return;
  let selectedVariantName: string | null = null;

  if (componentSet) {
    activeComponentSetId = componentSet.id;
    if (node.type === "INSTANCE") {
      const main = await (node as InstanceNode).getMainComponentAsync();
      if (request !== transitionSelectionRequest) return;
      selectedVariantName = main ? main.name : null;
    } else if (node.type === "COMPONENT") {
      selectedVariantName = node.name;
    }
  } else if (singleComponent) {
    activeComponentSetId = singleComponent.id;
    selectedVariantName = singleComponent.name;
  }

  if (!componentSet && !singleComponent) {
    postTransitionSelection({
      valid: false,
      count: 1,
      reason: "not_component",
      name: node.name,
    });
    figma.ui.postMessage({ type: "clear-timeline" });
    return;
  }
  postTransitionSelection({ valid: true, count: 1 });

  const variants: Variant[] = [];
  const serializedVariants: SerializedNode[] = [];

  let variantsNodeList: SceneNode[] = [];
  let componentName = "";

  if (componentSet) {
    // Reverse the children array to match Figma's UI order
    variantsNodeList = [...componentSet.children].reverse();
    componentName = componentSet.name;
  } else if (singleComponent) {
    variantsNodeList = [singleComponent];
    componentName = singleComponent.name;
  }

  let upgradedVariantsCount = 0;

  for (const variantNode of variantsNodeList) {
    if (variantNode.type === "COMPONENT") {
      const variantName = variantNode.name;
      const animationDataString = variantNode.getSharedPluginData(
        "designcompose",
        "squoosh",
      );
      let animationData = null;
      if (animationDataString) {
        try {
          animationData = JSON.parse(animationDataString);
        } catch (err) {
          console.warn(
            `Ignoring malformed squoosh JSON on variant "${variantName}":`,
            err,
          );
          figma.notify(
            `Malformed transition JSON on "${variantName}". Inspect it in All rules.`,
            { error: true },
          );
        }
      }
      let upgraded = false;

      if (animationData) {
        if (upgradeCustomKeyframeMap(animationData.customKeyframeData)) {
          upgraded = true;
        }
        if (Array.isArray(animationData.transitions)) {
          for (const transition of animationData.transitions) {
            if (upgradeCustomKeyframeMap(transition?.customKeyframeData)) {
              upgraded = true;
            }
          }
        }
      }

      if (upgraded) {
        variantNode.setSharedPluginData(
          "designcompose",
          "squoosh",
          JSON.stringify(animationData),
        );
        upgradedVariantsCount++;
      }

      variants.push({
        name: variantName,
        animation: animationData,
      });
      serializedVariants.push(serializeNode(variantNode));
    } else {
      console.warn(
        `Skipping unexpected node type in component set children: ${variantNode.type}`,
      );
    }
  }

  if (upgradedVariantsCount > 0) {
    figma.notify(
      `Upgraded legacy animation data to JSON format for ${upgradedVariantsCount} variant(s).`,
    );
  }

  invalidateEmbeddedPreviewStage();
  figma.ui.postMessage({
    type: "update",
    componentName: componentName,
    variants: variants,
    serializedVariants: serializedVariants,
    selectedVariantName: selectedVariantName,
  });
}

(async () => {
  try {
    if (PERSIST_WINDOW_SIZE) {
      try {
        const savedSize = await figma.clientStorage.getAsync("windowSize");
        if (savedSize && savedSize.width && savedSize.height) {
          hasSavedSize = true;
          windowSize = {
            width: Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, savedSize.width)),
            height: Math.max(
              MIN_HEIGHT,
              Math.min(MAX_HEIGHT, savedSize.height),
            ),
          };
        }
      } catch (err) {
        console.error("Error getting window size:", err);
      }
    }

    try {
      const savedTab = await figma.clientStorage.getAsync(
        PLUGIN_TAB_STORAGE_KEY,
      );
      if (isPluginTab(savedTab)) activeTab = savedTab;
    } catch (err) {
      console.error("Error getting the last shown tab:", err);
    }

    try {
      const savedPreviewMode = await figma.clientStorage.getAsync(
        PREVIEW_MODE_STORAGE_KEY,
      );
      if (isPreviewMode(savedPreviewMode)) previewMode = savedPreviewMode;
    } catch (err) {
      console.error("Error getting preview mode:", err);
    }

    disposeEmbeddedPreviewFrame(recordRemovedPreviewNode);
    figma.on("close", () => {
      disposeEmbeddedPreviewFrame(recordRemovedPreviewNode);
    });

    figma.showUI(__html__, {
      width: windowSize.width,
      height: windowSize.height,
      themeColors: true,
    });

    figma.ui.onmessage = (msg) => {
      // Log all messages except for the spammy 'update-figma-preview'
      if (msg.type !== "update-figma-preview") {
      }

      if (msg.type === "ready") {
        figma.ui.postMessage({
          type: "init",
          hasSavedSize,
          width: windowSize.width,
          height: windowSize.height,
          persistenceEnabled: PERSIST_WINDOW_SIZE,
          activeTab,
          previewMode,
        });
        const initialSelection = figma.currentPage.selection;
        if (initialSelection.length !== 1) {
          postTransitionSelection({
            valid: false,
            count: initialSelection.length,
            reason: initialSelection.length === 0 ? "none" : "multiple",
          });
        }
        // The UI is listening now: report Motion in this document that is missing from the export.
        runMotionAudit({ notify: false });
        postMotionSelection();
        uiReady = true;
        if (startupDone) updateSelection();
      }

      if (msg.type === "set-active-tab" && isPluginTab(msg.tab)) {
        const shown: PluginTab = msg.tab;
        const changed = shown !== activeTab;
        activeTab = shown;
        figma.clientStorage
          .setAsync(PLUGIN_TAB_STORAGE_KEY, shown)
          .catch((err) => console.error("Error saving the shown tab:", err));
        if (shown === "transitions") {
          // Load the transition editor for what is selected now.
          if (changed) updateSelection();
        } else if (isSelectingPreviewFrame) {
          // Picking a preview frame belongs to the Transitions tab.
          isSelectingPreviewFrame = false;
          figma.ui.postMessage({ type: "selection-mode-ended" });
        }
      }

      if (msg.type === "check-motion") {
        // `silent` refreshes the list and the issues without a toast.
        runMotionAudit({ notify: msg.silent !== true });
      }

      if (msg.type === "set-motion-repeat") {
        setMotionRowRepeat(msg.nodeId, msg.repeat);
      }

      if (msg.type === "clear-motion-row") {
        clearMotionRow(msg.nodeId);
      }

      if (msg.type === "reimport-motion-row") {
        reimportMotionRow(msg.nodeId);
      }

      if (msg.type === "scan-transitions-index") {
        runTransitionIndexScan({ reexport: false, notify: false });
      }

      if (msg.type === "navigate-to-transition") {
        (async () => {
          const {
            pageId,
            componentSetId,
            variantId,
            variantName,
            from,
            to,
            ruleName,
            ruleIndex,
            focusCanvas,
          } = msg;
          try {
            if (
              typeof pageId === "string" &&
              pageId.length > 0 &&
              pageId !== figma.currentPage.id
            ) {
              const pageNode = await figma.getNodeByIdAsync(pageId);
              if (pageNode && pageNode.type === "PAGE") {
                await figma.setCurrentPageAsync(pageNode);
              }
            }
            let targetNode: BaseNode | null = null;
            if (typeof componentSetId === "string" && componentSetId.length > 0) {
              targetNode = await figma.getNodeByIdAsync(componentSetId);
            }
            if (
              (!targetNode || targetNode.removed) &&
              typeof variantId === "string" &&
              variantId.length > 0
            ) {
              targetNode = await figma.getNodeByIdAsync(variantId);
            }
            if (
              !targetNode ||
              targetNode.removed ||
              targetNode.type === "DOCUMENT" ||
              targetNode.type === "PAGE"
            ) {
              figma.notify("This component no longer exists.");
              figma.ui.postMessage({ type: "transitions-index-stale" });
              return;
            }
            let parentPage: BaseNode | null = targetNode;
            while (parentPage && parentPage.type !== "PAGE") {
              parentPage = parentPage.parent;
            }
            if (
              parentPage &&
              parentPage.type === "PAGE" &&
              parentPage.id !== figma.currentPage.id
            ) {
              await figma.setCurrentPageAsync(parentPage);
            }
            figma.ui.postMessage({
              type: "select-transition-rule",
              variantName: typeof variantName === "string" ? variantName : "",
              from: typeof from === "string" ? from : undefined,
              to: typeof to === "string" ? to : undefined,
              ruleName: typeof ruleName === "string" ? ruleName : undefined,
              ruleIndex: typeof ruleIndex === "number" ? ruleIndex : undefined,
            });
            figma.currentPage.selection = [targetNode as SceneNode];
            if (focusCanvas !== false) {
              figma.viewport.scrollAndZoomIntoView([targetNode as SceneNode]);
            }
            await updateSelection();
          } catch (e) {
            console.error("Failed to navigate to transition:", e);
            figma.notify("Could not jump to this component.");
          }
        })();
      }

      if (msg.type === "focus-motion-node") {
        focusMotionNode(msg.nodeId);
      }

      if (msg.type === "select-node") {
        (async () => {
          const node = await figma.getNodeByIdAsync(msg.nodeId);
          if (node) {
            figma.currentPage.selection = [node as SceneNode];
          }
        })();
      }

      if (msg.type === "resize") {
        const { width, height } = clampWindowSize(msg.width, msg.height);
        windowSize = { width, height };
        figma.ui.resize(width, height);
      }

      if (msg.type === "run-sandbox-tests") {
        (async () => {
          const results = await runSandboxTests();
          figma.ui.postMessage({ type: "sandbox-tests-complete", results });
        })();
      }

      if (msg.type === "persist-size" && PERSIST_WINDOW_SIZE) {
        try {
          const clamped = clampWindowSize(msg.width, msg.height);
          windowSize = clamped;
          figma.clientStorage.setAsync("windowSize", clamped);
        } catch (err) {
          console.error("Error saving window size:", err);
        }
      }

      if (msg.type === "save-data") {
        (async () => {
          const { frameName, data } = msg;
          const { componentSet, singleComponent } =
            await resolveActiveComponentForPersistence();

          let variant: SceneNode | undefined;
          if (componentSet) {
            variant = componentSet.children.find(
              (child) => child.name === frameName,
            );
          } else if (singleComponent && singleComponent.name === frameName) {
            variant = singleComponent;
          }

          if (variant) {
            variant.setSharedPluginData("designcompose", "squoosh", data);
            transitionIndexMutationGeneration += 1;
            figma.ui.postMessage({ type: "transitions-index-stale" });
            if (!msg.silent) {
              figma.notify(`Saved transitions for "${frameName}".`);
            }
          } else {
            figma.notify(
              `Could not save "${frameName}": active component was not found.`,
              { error: true },
            );
          }
        })();
      }
      if (msg.type === "import-motion") {
        if (ENTRY_MODE_UI_ENABLED && msg.mode === "entry") {
          importMotionEntryFromSelection(msg);
        } else {
          importMotionDocument();
        }
      }
      if (msg.type === "clear-ambient-motion") {
        const selection = figma.currentPage.selection;
        let cleared = 0;
        const clearRecursive = (n: SceneNode) => {
          const existing = n.getSharedPluginData(
            "designcompose",
            "squoosh_ambient",
          );
          if (existing) {
            n.setSharedPluginData("designcompose", "squoosh_ambient", "");
            cleared += 1;
          }
          if ("children" in n) {
            for (const child of n.children) {
              clearRecursive(child);
            }
          }
        };
        for (const node of selection) {
          clearRecursive(node);
        }
        if (cleared > 0) {
          motionMutationGeneration += 1;
        }
        const summary = `Cleared the Motion import of ${cleared} layer${cleared === 1 ? "" : "s"}`;
        figma.notify(summary);
        // The document changed, so refresh the issues; the status line keeps the result of the
        // clear.
        runMotionDocumentWalk({
          reexport: false,
          notify: false,
          summaryOverride: summary,
        });
      }
      if (msg.type === "update-node-transform") {
        (async () => {
          const { nodeId, transformDelta, newSize } = msg;
          const node = await figma.getNodeByIdAsync(nodeId);

          if (
            node &&
            "relativeTransform" in node &&
            "rotation" in node &&
            "resize" in node
          ) {
            const transform = node.relativeTransform;
            const newTransform: [
              [number, number, number],
              [number, number, number],
            ] = [
              [transform[0][0], transform[0][1], transform[0][2]],
              [transform[1][0], transform[1][1], transform[1][2]],
            ];
            newTransform[0][2] += transformDelta.dx;
            newTransform[1][2] += transformDelta.dy;
            node.relativeTransform = newTransform;

            node.rotation += -transformDelta.dAngle;
            node.resize(newSize.width, newSize.height);
          } else {
            console.error("Node not found or does not support transformation", {
              nodeId,
              node,
            });
          }
          figma.commitUndo();
        })();
      }
      if (msg.type === "set-preview-mode" && isPreviewMode(msg.mode)) {
        previewMode = msg.mode;
        figma.clientStorage
          .setAsync(PREVIEW_MODE_STORAGE_KEY, previewMode)
          .catch((err) => console.error("Error saving preview mode:", err));
        if (previewMode === "canvas") {
          embeddedSessionSeq += 1;
          pendingEmbeddedRender = null;
          disposeEmbeddedPreviewFrame(recordRemovedPreviewNode);
        }
      }
      if (msg.type === "render-preview-frame") {
        if (previewMode !== "embedded") return;
        const generation =
          typeof msg.generation === "number" ? msg.generation : -1;
        if (generation < latestEmbeddedGeneration) return;
        if (generation > latestEmbeddedGeneration) {
          latestEmbeddedGeneration = generation;
          pendingEmbeddedRender = null;
        }
        pendingEmbeddedRender = {
          requestId: typeof msg.requestId === "number" ? msg.requestId : 0,
          generation,
          frameIndex: typeof msg.frameIndex === "number" ? msg.frameIndex : -1,
          time: typeof msg.time === "number" ? msg.time : 0,
          sourceVariantId:
            typeof msg.sourceVariantId === "string" ? msg.sourceVariantId : "",
          nodes: Array.isArray(msg.nodes) ? (msg.nodes as AnimatedNode[]) : [],
          maxDim: typeof msg.maxDim === "number" ? msg.maxDim : 640,
        };
        if (!embeddedRenderInFlight) {
          embeddedRenderInFlight = true;
          (async () => {
            try {
              while (pendingEmbeddedRender !== null) {
                const next = pendingEmbeddedRender;
                pendingEmbeddedRender = null;
                if (
                  previewMode !== "embedded" ||
                  next.generation !== latestEmbeddedGeneration
                ) {
                  continue;
                }
                try {
                  const sessionSeq = embeddedSessionSeq;
                  const rendered = await renderEmbeddedFrame(
                    {
                      requestId: next.requestId,
                      generation: next.generation,
                      frameIndex: next.frameIndex,
                      time: next.time,
                      sourceVariantId: next.sourceVariantId,
                      nodes: next.nodes,
                      maxDim: next.maxDim,
                      currentGeneration: () =>
                        previewMode === "embedded" &&
                        embeddedSessionSeq === sessionSeq
                          ? latestEmbeddedGeneration
                          : -1,
                    },
                    recordRemovedPreviewNode,
                  );
                  if (
                    rendered &&
                    previewMode === "embedded" &&
                    embeddedSessionSeq === sessionSeq &&
                    next.generation === latestEmbeddedGeneration
                  ) {
                    figma.ui.postMessage({
                      type: "preview-frame-rendered",
                      requestId: next.requestId,
                      generation: next.generation,
                      frameIndex: next.frameIndex,
                      time: next.time,
                      bytes: rendered.bytes,
                      width: rendered.width,
                      height: rendered.height,
                    });
                  }
                } catch (err) {
                  console.error("Error rendering embedded preview frame:", err);
                  if (
                    previewMode === "embedded" &&
                    next.generation === latestEmbeddedGeneration
                  ) {
                    figma.ui.postMessage({
                      type: "preview-frame-error",
                      requestId: next.requestId,
                      generation: next.generation,
                      frameIndex: next.frameIndex,
                      error:
                        err instanceof Error ? err.message : String(err),
                    });
                  }
                }
              }
            } finally {
              embeddedRenderInFlight = false;
            }
          })();
        }
      }
      if (msg.type === "center-preview-above-plugin") {
        (async () => {
          let target: SceneNode | null = null;
          if (previewMode === "canvas") {
            if (animationNodeId) {
              const node = await figma.getNodeByIdAsync(animationNodeId);
              if (
                node &&
                !node.removed &&
                node.type !== "DOCUMENT" &&
                node.type !== "PAGE"
              ) {
                target = node as SceneNode;
              }
            }
            if (!target) {
              target = figma.currentPage.findOne(
                (n) => n.name === "PreviewFrame" && n.type === "FRAME",
              );
            }
          }
          if (!target && activeComponentSetId) {
            const node = await figma.getNodeByIdAsync(activeComponentSetId);
            if (
              node &&
              !node.removed &&
              node.type !== "DOCUMENT" &&
              node.type !== "PAGE"
            ) {
              target = node as SceneNode;
            }
          }
          if (!target && figma.currentPage.selection.length > 0) {
            const first = figma.currentPage.selection[0];
            if (!isEmbeddedPreviewNode(first)) {
              target = first;
            }
          }
          if (target) {
            centerNodeAbovePlugin(target, windowSize.width, windowSize.height);
          } else {
            figma.notify("No preview frame or component found to center.");
          }
        })();
      }
      if (msg.type === "prepare-animation") {
        if (previewMode === "embedded") return;
        (async () => {
          await prepareAndPopulatePreviewFrame();
        })();
      }
      if (msg.type === "animate-figma-nodes") {
        if (previewMode === "embedded") return;
        (async () => {
          if (!animationNodeId) return;
          const { animatedNodes } = msg;
          await updateFigmaPreview(animationNodeId, animatedNodes);
        })();
      }
      if (msg.type === "update-figma-preview") {
        if (previewMode === "embedded" && msg.mode !== "canvas") {
          figma.ui.postMessage({ type: "preview-update-complete" });
          return;
        }
        (async () => {
          if (animationNodeId) {
            const { animatedNodes } = msg;
            await updateFigmaPreview(animationNodeId, animatedNodes);
          }
          figma.ui.postMessage({ type: "preview-update-complete" });
        })();
      }
      if (msg.type === "debug-compare-nodes") {
        (async () => {
          if (!animationNodeId) {
            console.error("Debug Compare: animationNodeId not set.");
            return;
          }
          const previewFrame = await figma.getNodeByIdAsync(animationNodeId);
          if (
            !previewFrame ||
            (previewFrame.type !== "FRAME" &&
              previewFrame.type !== "COMPONENT" &&
              previewFrame.type !== "INSTANCE")
          ) {
            console.error(
              "Debug Compare: PreviewFrame not found or not a frame.",
            );
            return;
          }

          const toVariantData = msg.toVariant;
          const targetVariantNode = await figma.getNodeByIdAsync(
            toVariantData.id,
          );

          if (!targetVariantNode || targetVariantNode.type !== "COMPONENT") {
            console.error(
              "Debug Compare: Target variant node not found or not a component.",
            );
            return;
          }
          await compareNodes(previewFrame, targetVariantNode);
        })();
      }
      if (msg.type === "clear-preview") {
        (async () => {
          if (!animationNodeId) return;
          const frame = await figma.getNodeByIdAsync(animationNodeId);
          if (frame && "children" in frame) {
            for (const child of frame.children) {
              removedPreviewNodeIds.add(child.id);
              child.remove();
            }
          }
          animationNodeId = null;
          figma.ui.postMessage({ type: "preview-frame-cleared" });
        })();
      }
      if (msg.type === "reset-data") {
        (async () => {
          const { componentSet, singleComponent } =
            await resolveActiveComponentForPersistence();

          let variants: SceneNode[] = [];
          if (componentSet) {
            variants = [...componentSet.children];
          } else if (singleComponent) {
            variants = [singleComponent];
          }

          if (variants.length === 0) {
            figma.notify(
              "Could not reset component: active component was not found.",
              { error: true },
            );
            return;
          }

          if (variants.length > 0) {
            const defaultAnimation = {
              spec: {
                initial_delay: { secs: 0, nanos: 0 },
                animation: {
                  Smooth: {
                    duration: { secs: 0, nanos: 300000000 },
                    easing: "Linear",
                  },
                },
                interrupt_type: "None",
              },
            };
            for (const variant of variants) {
              if (variant.type === "COMPONENT") {
                variant.setSharedPluginData(
                  "designcompose",
                  "squoosh",
                  JSON.stringify(defaultAnimation),
                );
              }
            }
            transitionIndexMutationGeneration += 1;
            figma.ui.postMessage({ type: "transitions-index-stale" });
            figma.notify("All animation data reset to default.");
            updateSelection(); // Reload UI
          }
        })();
      }
      if (msg.type === "select-preview-frame") {
        isSelectingPreviewFrame = !isSelectingPreviewFrame;
        if (isSelectingPreviewFrame) {
          const selection = figma.currentPage.selection;
          if (
            selection.length === 1 &&
            selection[0].type !== "COMPONENT_SET" &&
            !(
              selection[0].parent &&
              selection[0].parent.type === "COMPONENT_SET"
            )
          ) {
            animationNodeId = selection[0].id;
            isSelectingPreviewFrame = false;
            figma.ui.postMessage({ type: "selection-mode-ended" });
            figma.ui.postMessage({
              type: "preview-frame-selected",
              name: selection[0].name,
            });
            figma.notify(`Preview frame set to "${selection[0].name}"`);
            (async () => {
              await prepareAndPopulatePreviewFrame();
            })();
          } else {
            figma.ui.postMessage({ type: "selection-mode-started" });
          }
        } else {
          figma.ui.postMessage({ type: "selection-mode-ended" });
          (async () => {
            if (animationNodeId) {
              const node = await figma.getNodeByIdAsync(animationNodeId);
              if (node) {
                figma.ui.postMessage({
                  type: "preview-frame-selected",
                  name: node.name,
                });
              } else {
                animationNodeId = null;
                figma.ui.postMessage({ type: "preview-frame-cleared" });
              }
            }
          })();
        }
      }
    };

    figma.on("selectionchange", () => {
      updateSelection();
    });

    await figma.loadAllPagesAsync();

    figma.on("documentchange", (event) => {
      if (isUpdatingPreview) return; // Ignore programmatic changes

      if (event.documentChanges.some(isMotionRelevantChange)) {
        markMotionListStale();
      }

      for (const change of event.documentChanges) {
        if (change.type === "PROPERTY_CHANGE") {
          const node = change.node;

          // Check if node is selected
          const isSelected = figma.currentPage.selection.some(
            (n) => n.id === node.id,
          );
          if (!isSelected) continue;

          if ("getPluginData" in node) {
            const originalNodeId = node.getPluginData("originalNodeId") || null;
            const serialized = serializeNode(node);
            figma.ui.postMessage({
              type: "preview-node-changed",
              originalNodeId,
              nodeProps: serialized,
            });
          }
        }
      }
    });

    // Initial update, once the UI listens (see the `ready` message).
    startupDone = true;
    if (uiReady) updateSelection();
  } catch (e) {
    console.error("Error in main thread:", e);
  }
})();
