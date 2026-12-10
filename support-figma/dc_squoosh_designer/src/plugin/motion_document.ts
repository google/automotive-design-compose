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

// Import Motion and Check Motion for a whole document: every page, without regard to the
// selection. The Figma API is passed in, so that this can be tested without Figma.

import {
  InspectedMotionGroup,
  inspectMotionTree,
  mergeMotionAuditResults,
  MOTION_IMPORT_MAX_AMBIENT_NODES,
} from "./motion_audit";
import { emptyMotionReexportResult } from "./motion_extractor";
import {
  compareLayerPanelOrder,
  MotionInventory,
  MotionInventoryGroup,
} from "./motion_inventory";
import {
  MotionIssue,
  motionIssuesFromAudit,
  motionIssuesFromWarnings,
} from "./motion_issues";
import {
  MotionAuditResult,
  MotionCapableNode,
  MotionReexportResult,
} from "./motion_types";

/** A page of the document: its top-level nodes. */
export interface MotionPage {
  name: string;
  children: readonly MotionCapableNode[];
}

/** The parts of the Figma API that the document walk needs. */
export interface MotionDocumentAccess {
  /** Loads every page of the document and returns them. Rejects when that is not possible. */
  loadAllPages: () => Promise<readonly MotionPage[]>;
  /** The page that is open now; used when the other pages cannot be loaded. */
  currentPage: () => MotionPage;
}

export interface MotionDocumentWalkOptions {
  /** Export every layer again before checking it. Without it the walk only reads. */
  reexport: boolean;
  /** Returns true for nodes that must be skipped together with their children. */
  skipSubtree?: (node: MotionCapableNode) => boolean;
  /** Upper bound on the nodes that the check visits in the whole document. */
  maxNodes?: number;
  /** Called before each page, with its index and the number of pages. */
  onProgress?: (pageIndex: number, pageCount: number) => void;
  /** Lets the host handle input and repaint. Called between top-level nodes when time is up. */
  yieldToHost?: () => Promise<void>;
  /** Time between two yields, in milliseconds. */
  yieldAfterMs?: number;
  /** Clock, for tests. */
  now?: () => number;
}

export interface MotionDocumentResult {
  audit: MotionAuditResult;
  /** `null` when the walk did not export. */
  reexport: MotionReexportResult | null;
  /** Every layer with Motion keyframes or an export, for the Motion list. */
  inventory: MotionInventory;
  /** False when only the current page could be looked at. */
  allPagesLoaded: boolean;
  pageCount: number;
}

/**
 * Puts the groups of a document walk into the order of the Motion list: by page, then as the
 * Layers panel shows the variants and frames. Groups of the same page that have the same scope are
 * joined; that only happens to layers without a variant or frame around them.
 */
function orderInventoryGroups(
  inspected: readonly InspectedMotionGroup[],
): MotionInventoryGroup[] {
  const sorted = [...inspected].sort(
    (a, b) =>
      a.group.pageIndex - b.group.pageIndex ||
      compareLayerPanelOrder(a.order, b.order),
  );
  const groups: MotionInventoryGroup[] = [];
  const byKey = new Map<string, MotionInventoryGroup>();
  for (const { group } of sorted) {
    const key = `${group.pageIndex}\u0000${group.id}`;
    const existing = byKey.get(key);
    if (!existing) {
      const copy = { ...group, rows: [...group.rows] };
      byKey.set(key, copy);
      groups.push(copy);
      continue;
    }
    existing.rows.push(...group.rows);
    existing.exportCount += group.exportCount;
    existing.hiddenExportCount += group.hiddenExportCount;
    existing.instanceExportCount += group.instanceExportCount;
    existing.overLimit = existing.overLimit || group.overLimit;
  }
  return groups;
}

/**
 * Walks every page of the document: checks its Figma Motion and lists it; with `reexport` every
 * layer is exported again first. One traversal does all of it (see `inspectMotionTree`).
 *
 * The top-level nodes of the pages are handled one by one, and the walk yields to the host between
 * them, so a large document does not freeze Figma. This gives the same result as one walk over the
 * whole document, because nothing the check looks at spans two top-level nodes.
 */
export async function walkMotionDocument(
  access: MotionDocumentAccess,
  options: MotionDocumentWalkOptions,
): Promise<MotionDocumentResult> {
  const now = options.now ?? (() => Date.now());
  const yieldAfterMs = options.yieldAfterMs ?? 40;

  let pages: readonly MotionPage[];
  let allPagesLoaded = true;
  try {
    pages = await access.loadAllPages();
  } catch {
    pages = [access.currentPage()];
    allPagesLoaded = false;
  }

  const audits: MotionAuditResult[] = [];
  const inspectedGroups: InspectedMotionGroup[] = [];
  const reexport: MotionReexportResult | null = options.reexport
    ? emptyMotionReexportResult()
    : null;
  let remainingNodes =
    options.maxNodes !== undefined && options.maxNodes >= 0
      ? options.maxNodes
      : Number.POSITIVE_INFINITY;
  let lastYield = now();

  for (let pageIndex = 0; pageIndex < pages.length; pageIndex++) {
    options.onProgress?.(pageIndex, pages.length);
    const page = pages[pageIndex];
    let pageName = "";
    try {
      pageName = page.name;
    } catch {
      // List the page without a name.
    }
    for (let unitIndex = 0; unitIndex < page.children.length; unitIndex++) {
      const inspection = inspectMotionTree(page.children[unitIndex], {
        maxNodes: remainingNodes,
        skipSubtree: options.skipSubtree,
        reexport: options.reexport,
        page: { index: pageIndex, name: pageName },
        rootIndex: unitIndex,
      });
      if (reexport && inspection.reexport) {
        const exported = inspection.reexport;
        reexport.apiAvailable = reexport.apiAvailable || exported.apiAvailable;
        reexport.added += exported.added;
        reexport.updated += exported.updated;
        reexport.unchanged += exported.unchanged;
        reexport.warnings.push(...exported.warnings);
      }
      const audit = inspection.audit;
      remainingNodes -= audit.nodesVisited;
      audits.push(audit);
      inspectedGroups.push(...inspection.groups);

      if (options.yieldToHost && now() - lastYield >= yieldAfterMs) {
        await options.yieldToHost();
        lastYield = now();
      }
    }
  }

  const audit = mergeMotionAuditResults(audits);
  return {
    audit,
    reexport,
    inventory: {
      groups: orderInventoryGroups(inspectedGroups),
      limit: MOTION_IMPORT_MAX_AMBIENT_NODES,
      truncated: audit.truncated,
      nodesVisited: audit.nodesVisited,
      allPagesLoaded,
    },
    allPagesLoaded,
    pageCount: pages.length,
  };
}

/**
 * The issues of a document walk for the Motion issues panel: what the export alone knows (stored
 * options that were replaced, layers that could not be read), then the findings of the check, then
 * a warning when only one page was looked at.
 */
export function motionIssuesFromDocumentWalk(
  result: MotionDocumentResult,
): MotionIssue[] {
  const issues: MotionIssue[] = [];
  if (result.reexport) {
    // The check reports animation styles and skipped tracks for the whole document, so only the
    // warnings that it cannot know are taken from the export.
    issues.push(
      ...motionIssuesFromWarnings(
        result.reexport.warnings.filter(
          (warning) =>
            warning.kind === undefined || warning.kind === "legacy_options",
        ),
      ),
    );
  }
  issues.push(...motionIssuesFromAudit(result.audit));
  if (!result.allPagesLoaded) {
    issues.push({
      severity: "warning",
      code: "pages_not_loaded",
      message:
        "Only the current page was looked at, because the other pages could not be loaded",
      hint: "Open the other pages one by one and press Import Motion or Check Motion again on each.",
    });
  }
  return issues;
}

/** One request for a document walk: Import Motion, Check Motion, or a refresh of the issues. */
export interface MotionWalkRequest {
  /** Export every layer again before checking (Import Motion); otherwise only check. */
  reexport: boolean;
  /** Show a toast with the result. */
  notify: boolean;
  /** Keeps this text in the status line, for an action that only wants the issues refreshed. */
  summaryOverride?: string;
}

/** True for a request whose own result must be shown: an import, or a check with a toast. */
function wantsOwnSummary(request: MotionWalkRequest): boolean {
  return (
    request.summaryOverride === undefined &&
    (request.reexport || request.notify)
  );
}

/**
 * Folds two waiting requests into one walk, so that no request is lost:
 * - it exports if either request exports, so an import is never replaced by a check;
 * - it shows a toast if either request asked for one;
 * - a status text that one request wants to keep stays only when the other request does not have
 *   a result of its own to show.
 */
export function mergeMotionWalkRequests(
  first: MotionWalkRequest,
  second: MotionWalkRequest,
): MotionWalkRequest {
  const merged: MotionWalkRequest = {
    reexport: first.reexport || second.reexport,
    notify: first.notify || second.notify,
  };
  if (!wantsOwnSummary(first) && !wantsOwnSummary(second)) {
    const summaryOverride = second.summaryOverride ?? first.summaryOverride;
    if (summaryOverride !== undefined) {
      merged.summaryOverride = summaryOverride;
    }
  }
  return merged;
}

/**
 * Runs document walks one at a time. A request that arrives while a walk runs waits; requests
 * that wait together are merged (see `mergeMotionWalkRequests`) and run as one walk afterwards.
 * A walk that fails does not stop the ones that wait.
 */
export function createMotionWalkQueue(
  run: (request: MotionWalkRequest) => Promise<void>,
): (request: MotionWalkRequest) => Promise<void> {
  let running = false;
  let pending: MotionWalkRequest | null = null;
  return async (request: MotionWalkRequest): Promise<void> => {
    if (running) {
      pending = pending ? mergeMotionWalkRequests(pending, request) : request;
      return;
    }
    running = true;
    let next: MotionWalkRequest | null = request;
    while (next) {
      const current: MotionWalkRequest = next;
      try {
        await run(current);
      } catch {
        // The runner reports its own failures; go on with what waits.
      }
      next = pending;
      pending = null;
    }
    running = false;
  };
}
