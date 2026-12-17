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

import {
  checkMotionStaleness,
  emptyMotionReexportResult,
  extractNodeMotion,
  findMotionEntryRowOnVariant,
  hasAmbientExport,
  hasAnimationStyles,
  hasMotionApi,
  motionEntryRowMatches,
  readStoredMotionExport,
  reexportMotionNode,
} from "./motion_extractor";
import {
  compareLayerPanelOrder,
  MotionInventoryGroup,
  MotionInventoryRow,
  MotionRowFinding,
  motionRowStatusFromFindings,
  sortMotionRowFindings,
} from "./motion_inventory";
import { MOTION_UNAVAILABLE_STATUS_MESSAGE } from "./motion_issues";
import {
  ExtractedNodeMotion,
  MOTION_AUDIT_ISSUE_KINDS,
  MotionAuditIssue,
  MotionAuditIssueKind,
  MotionAuditOptions,
  MotionAuditResult,
  MotionCapableNode,
  MotionReexportOptions,
  MotionReexportResult,
} from "./motion_types";

export { MOTION_UNAVAILABLE_STATUS_MESSAGE };

export const MOTION_STALE_MESSAGE =
  "Motion keyframes changed after the last export";

export const MOTION_ANIMATION_STYLES_MESSAGE =
  "Uses Figma animation styles (presets, saved styles or text animation), which are not exported";

export const MOTION_ANIMATION_STYLES_HINT =
  "Recreate the animation with hand-made keyframes.";

/**
 * Number of nodes with an Ambient export that the importer keeps per variant, or per top-level
 * frame for layers outside components. Must match `MAX_AMBIENT_NODES_PER_VARIANT` in
 * `crates/dc_figma_import/src/animation_override.rs`.
 */
export const MOTION_IMPORT_MAX_AMBIENT_NODES = 64;

/** Number of node names listed per issue class in the summary. */
const MOTION_AUDIT_SUMMARY_NAMES = 3;

const ISSUE_KIND_LABELS: Record<MotionAuditIssueKind, string> = {
  not_exported: "not exported",
  stale: "out of date",
  orphan_export: "exported without Motion keyframes",
  animation_styles_unsupported: "with animation styles (not exported)",
  unsupported_tracks: "with tracks that are not exported",
  over_node_limit: `over the import limit of ${MOTION_IMPORT_MAX_AMBIENT_NODES} animated layers per variant or frame`,
};

type NodeFinding = Pick<MotionAuditIssue, "kind" | "message" | "hint">;

/** What the Motion check and the Motion list know about one node. */
export interface MotionNodeInspection {
  /** The findings of the check, without the import limit, which is counted per variant. */
  findings: NodeFinding[];
  /** True when part of the node's Motion data could not be read. */
  unreadable: boolean;
  /** The row of the Motion list; `null` for a node that has neither Motion nor an export. */
  row: MotionInventoryRow | null;
}

function unsupportedTracksMessage(
  skippedTracks: readonly string[],
  partialTracks: readonly string[],
): string | null {
  const parts: string[] = [];
  if (skippedTracks.length > 0) {
    parts.push(
      `Motion tracks that are not exported: ${skippedTracks.join(", ")}`,
    );
  }
  if (partialTracks.length > 0) {
    parts.push(
      `Motion tracks that are only partly exported: ${partialTracks.join(", ")}`,
    );
  }
  return parts.length > 0 ? parts.join("; ") : null;
}

/**
 * The row of the Motion list for a node, from what the check found on it.
 *
 * A node is listed when it has keyframes that can be exported, holds an export, or has a finding
 * (for example animation styles). The length and the properties are those of the stored export;
 * for a node without an export they are what Import Motion would write.
 */
function buildInventoryRow(
  node: MotionCapableNode,
  findings: readonly NodeFinding[],
  item: ExtractedNodeMotion | null,
  skippedTrackCount: number,
  hidden: boolean,
): MotionInventoryRow | null {
  const stored = readStoredMotionExport(node);
  if (findings.length === 0 && !item && !stored) return null;

  const rowFindings: MotionRowFinding[] = sortMotionRowFindings(
    findings.map((finding) => ({ ...finding })),
  );
  const row: MotionInventoryRow = {
    nodeId: node.id,
    name: node.name,
    status: motionRowStatusFromFindings(rowFindings),
    findings: rowFindings,
    properties: [],
    skippedTrackCount,
    durationMs: null,
    exported: stored !== null,
    repeat: null,
    hidden,
  };
  if (stored) {
    row.properties = stored.properties;
    row.durationMs = stored.durationMs;
    const repeat = stored.options.repeatType;
    if (!stored.repeatReadable) {
      row.repeat = "unreadable";
    } else if (repeat === "LoopForever") {
      row.repeat = "loop";
    } else if (repeat === "NoRepeat") {
      row.repeat = "once";
    } else {
      row.repeat = "count";
      row.repeatCount = repeat.Repeat;
    }
    if (node.type === "INSTANCE") row.repeatLock = "instance";
  } else {
    if (item) {
      const animation = item.nodeAnimation;
      row.properties = Object.keys(animation.timelines).sort();
      row.durationMs =
        animation.duration.secs * 1000 + animation.duration.nanos / 1e6;
    }
    row.repeatLock = "not_exported";
  }
  return row;
}

/**
 * Checks one node, without its children, and builds its row of the Motion list. `hidden` says
 * whether the node is hidden or below a hidden layer.
 *
 * Never throws: when a read fails, the findings made so far are returned with
 * `unreadable: true`. The checks are ordered so that the ones that cannot fail come first.
 */
export function inspectMotionNode(
  node: MotionCapableNode,
  enclosingComponent: MotionCapableNode | null,
  hidden = false,
): MotionNodeInspection {
  const audit: MotionNodeInspection = {
    findings: [],
    unreadable: false,
    row: null,
  };
  let item: ExtractedNodeMotion | null = null;
  let skippedTrackCount = 0;
  try {
    item = collectNodeFindings(node, enclosingComponent, audit.findings, {
      onTracks: (count) => {
        skippedTrackCount = count;
      },
    });
  } catch {
    audit.unreadable = true;
  }
  try {
    audit.row = buildInventoryRow(
      node,
      audit.findings,
      item,
      skippedTrackCount,
      hidden,
    );
  } catch {
    audit.unreadable = true;
  }
  return audit;
}

/**
 * Adds the findings about one node to `findings` and returns what the exporter would write for
 * it, or `null` when it has no keyframes that can be exported. May throw when a read fails; the
 * findings added before that are kept.
 */
function collectNodeFindings(
  node: MotionCapableNode,
  enclosingComponent: MotionCapableNode | null,
  findings: NodeFinding[],
  report: { onTracks: (skippedTrackCount: number) => void },
): ExtractedNodeMotion | null {
  if (hasAnimationStyles(node)) {
    findings.push({
      kind: "animation_styles_unsupported",
      message: MOTION_ANIMATION_STYLES_MESSAGE,
      hint: MOTION_ANIMATION_STYLES_HINT,
    });
  }

  // Ask the exporter what it would write for this node, so the audit and the export agree.
  const { item, skippedTracks, partialTracks } = extractNodeMotion(node);
  report.onTracks(skippedTracks.length + partialTracks.length);
  const tracksMessage = unsupportedTracksMessage(skippedTracks, partialTracks);
  if (tracksMessage) {
    findings.push({
      kind: "unsupported_tracks",
      message: tracksMessage,
      hint: "Animate a supported property instead, or remove these tracks.",
    });
  }

  // Ambient export: the stored payload carries a source hash, so staleness is exact.
  const staleness = checkMotionStaleness(node);
  if (staleness.hasStoredPayload) {
    if (!item) {
      findings.push({
        kind: "orphan_export",
        message:
          "Has an export but no Motion keyframes that can be exported any more",
        hint: "Press Clear on its row in the Motion list to remove the export.",
      });
    } else if (staleness.isStale) {
      // Import Motion does not export instances, so it cannot bring this export up to date.
      findings.push(
        node.type === "INSTANCE"
          ? {
              kind: "stale",
              message:
                "The export on this instance is older than its Motion keyframes, and Import Motion does not export instances",
              hint: "Export the main component. To remove the export of the instance, press Clear on its row in the Motion list.",
            }
          : {
              kind: "stale",
              message: MOTION_STALE_MESSAGE,
              hint: "Press Import Motion again.",
            },
      );
    }
    return item;
  }

  // Nothing exportable: either no keyframes, or only tracks already reported above.
  if (!item) return null;

  // Entry export: look for the `* -> V` row on the enclosing variant.
  const entryRow = enclosingComponent
    ? findMotionEntryRowOnVariant(enclosingComponent)
    : null;
  if (entryRow) {
    if (!motionEntryRowMatches(entryRow, item.nodeAnimation)) {
      findings.push({
        kind: "not_exported",
        message: `The Entry export on '${enclosingComponent?.name}' does not match this layer's Motion keyframes. Entry mode keeps one animated layer per variant`,
        hint: "Press Import Motion on the variant again if this is the layer that should animate.",
      });
    }
  } else if (node.type === "INSTANCE") {
    // Not known outside Figma: whether an instance reports the keyframes and the export data of
    // its main component. Word the finding so that it holds either way.
    findings.push({
      kind: "not_exported",
      message:
        "Instance has Motion keyframes but no DesignCompose export of its own",
      hint: "If the keyframes come from its main component, export the main component.",
    });
  } else {
    findings.push({
      kind: "not_exported",
      message: "Has Motion keyframes but no DesignCompose export",
      hint: "Press Import Motion if it should animate.",
    });
  }
  return item;
}

function compareNodeIds(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * The scope in which the importer counts Ambient exports against
 * `MOTION_IMPORT_MAX_AMBIENT_NODES`, given the scope inherited from the node's parent. Mirrors
 * `collect_ambient_cap_scopes` in `crates/dc_figma_import/src/animation_override.rs`, and is the
 * only place that encodes that rule:
 *
 * - a COMPONENT (a variant of a component set, or a standalone component) starts a new scope;
 * - the document, pages and sections have no scope;
 * - any other node keeps the inherited scope, or starts one when there is none. This makes the
 *   top-level frame the scope of layers outside components.
 */
function ambientLimitScope(
  node: MotionCapableNode,
  inherited: MotionCapableNode | null,
): MotionCapableNode | null {
  switch (node.type) {
    case "COMPONENT":
      return node;
    case "DOCUMENT":
    case "PAGE":
    case "SECTION":
      return null;
    default:
      return inherited ?? node;
  }
}

interface AmbientExport {
  nodeId: string;
  nodeName: string;
  /** True for a hidden layer or a layer below one. */
  hidden: boolean;
  /** True for a layer inside an instance. Such layers are counted but not listed. */
  insideInstance: boolean;
}

interface AmbientLimitScope {
  /** Node id of the variant or frame; empty for layers without such a scope. */
  id: string;
  /** `"variant"` for a component, `"frame"` for a top-level frame. */
  kind: "variant" | "frame";
  name: string;
  /** The name for the Motion list; a variant is named with its component set. */
  label: string;
  /** Position of the variant or frame in the document, see `compareLayerPanelOrder`. */
  order: number[];
  exports: Map<string, AmbientExport>;
  /** The rows of the Motion list in this scope, with their positions in the document. */
  rows: Array<{ row: MotionInventoryRow; order: number[] }>;
}

/**
 * Applies the importer's rule to Ambient exports of one scope: it keeps the first
 * `MOTION_IMPORT_MAX_AMBIENT_NODES` in plain string order of node id and drops the rest.
 */
function dropBeyondLimit(
  ambientExports: readonly AmbientExport[],
): AmbientExport[] {
  return [...ambientExports]
    .sort((a, b) => compareNodeIds(a.nodeId, b.nodeId))
    .slice(MOTION_IMPORT_MAX_AMBIENT_NODES);
}

/**
 * The visible Ambient exports of a scope that the importer drops.
 *
 * Whether hidden layers count depends on how the document is fetched: the importer leaves them out
 * when it is told to skip hidden nodes and counts them otherwise. A visible layer is reported when
 * it is dropped in either case, so that no drop goes unreported.
 */
function findDroppedAmbientExports(
  scope: Pick<AmbientLimitScope, "exports">,
): AmbientExport[] {
  const all = [...scope.exports.values()];
  const visible = all.filter((ambientExport) => !ambientExport.hidden);
  const dropped = new Map<string, AmbientExport>();
  for (const ambientExport of dropBeyondLimit(visible)) {
    dropped.set(ambientExport.nodeId, ambientExport);
  }
  for (const ambientExport of dropBeyondLimit(all)) {
    if (!ambientExport.hidden) {
      dropped.set(ambientExport.nodeId, ambientExport);
    }
  }
  return [...dropped.values()].sort((a, b) =>
    compareNodeIds(a.nodeId, b.nodeId),
  );
}

/** Options of `inspectMotionTree`. */
export interface MotionInspectOptions extends MotionAuditOptions {
  /** Export every layer again before it is checked (Import Motion). */
  reexport?: boolean;
  /** The page of the roots, for the Motion list. */
  page?: { index: number; name: string };
  /** Index of the first root among the children of its parent, for the order of the list. */
  rootIndex?: number;
}

/** A group of the Motion list with its position in the document. */
export interface InspectedMotionGroup {
  group: MotionInventoryGroup;
  /** See `compareLayerPanelOrder`. */
  order: number[];
}

/** Everything one walk over a node tree finds out. */
export interface MotionTreeInspection {
  audit: MotionAuditResult;
  /** `null` when the walk did not export. */
  reexport: MotionReexportResult | null;
  /** The groups of the Motion list, in the order they were met. */
  groups: InspectedMotionGroup[];
}

interface WalkContext {
  component: MotionCapableNode | null;
  limitScope: MotionCapableNode | null;
  /** Label and position of `limitScope`. */
  scopeLabel: string;
  scopeOrder: number[];
  parentType: string;
  parentName: string;
  hidden: boolean;
  insideInstance: boolean;
  /** True below a node for which `skipSubtree` failed: nothing is written there. */
  exportBlocked: boolean;
}

const UNREADABLE_EXPORT_REASON =
  "The Motion data of this layer could not be read, so it was not exported";

/**
 * The one walk over a node tree that Import Motion, Check Motion and the Motion list share. For
 * every node it optionally exports the node again, then checks it, counts it against the import
 * limit and lists it. Doing all of this in one traversal keeps the three from disagreeing about
 * which nodes exist, which are skipped and what they hold.
 *
 * - Never throws. Without `reexport` it only reads. A node whose Motion data or children cannot
 *   be read is counted in `unreadableNodes`; findings made before the failed read are kept. With
 *   `reexport`, a node that cannot be exported is named in a warning instead.
 * - When no visited node exposes the Motion API the audit has `apiAvailable: false`. The only
 *   issues it can then have are about the import limit, which needs plugin data only.
 * - An INSTANCE is checked but not exported, and its sublayers are neither exported, checked nor
 *   listed: they mirror the main component, which is where the export data lives. Their Ambient
 *   exports still count towards the import limit.
 * - `options.skipSubtree` excludes whole subtrees, such as the plugin's own preview frame. When
 *   the predicate fails on a node, the node is still checked but nothing is written to it or
 *   below it.
 * - `options.maxNodes` bounds the nodes that are checked and listed; the result is then
 *   `truncated`. Nodes beyond the budget are still exported when `reexport` is set, so Import
 *   Motion never leaves part of a document out.
 * - The importer keeps `MOTION_IMPORT_MAX_AMBIENT_NODES` Ambient exports per variant or top-level
 *   frame. The walk applies the same rule (see `ambientLimitScope` and
 *   `findDroppedAmbientExports`). A scope never spans two top-level nodes, so walking the
 *   top-level nodes of a page one by one and merging the results gives the same answer.
 */
export function inspectMotionTree(
  roots: MotionCapableNode | readonly MotionCapableNode[],
  options?: MotionInspectOptions,
): MotionTreeInspection {
  const maxNodes =
    options?.maxNodes !== undefined && options.maxNodes >= 0
      ? options.maxNodes
      : Number.POSITIVE_INFINITY;
  const skipSubtree = options?.skipSubtree;
  const pageIndex = options?.page?.index ?? 0;
  const pageName = options?.page?.name ?? "";
  const result: MotionAuditResult = {
    apiAvailable: false,
    nodesVisited: 0,
    unreadableNodes: 0,
    truncated: false,
    ambientExportCount: 0,
    issues: [],
  };
  const reexport: MotionReexportResult | null = options?.reexport
    ? emptyMotionReexportResult()
    : null;
  const limitScopes = new Map<string, AmbientLimitScope>();

  const scopeOf = (context: WalkContext): AmbientLimitScope => {
    const scopeNode = context.limitScope;
    const scopeId = scopeNode ? scopeNode.id : "";
    let scope = limitScopes.get(scopeId);
    if (!scope) {
      scope = {
        id: scopeId,
        kind: scopeNode?.type === "COMPONENT" ? "variant" : "frame",
        name: scopeNode ? scopeNode.name : "document",
        label: scopeNode ? context.scopeLabel : "",
        order: scopeNode ? context.scopeOrder : [],
        exports: new Map<string, AmbientExport>(),
        rows: [],
      };
      limitScopes.set(scopeId, scope);
    }
    return scope;
  };

  const visit = (
    node: MotionCapableNode,
    inherited: WalkContext,
    order: number[],
  ): void => {
    if (typeof node !== "object" || node === null) return;
    // Once the budget is used up, only an export still has work to do.
    if (result.truncated && !reexport) return;
    const context: WalkContext = { ...inherited };
    try {
      if (skipSubtree && skipSubtree(node)) return;
    } catch {
      // A predicate that cannot read the node does not exclude it from the check, but nothing is
      // written where the plugin could not tell what the node is.
      context.exportBlocked = true;
    }
    const counted = !result.truncated && result.nodesVisited < maxNodes;
    if (counted) {
      result.nodesVisited += 1;
    } else {
      result.truncated = true;
      if (!reexport) return;
    }

    let children: readonly MotionCapableNode[] | undefined;
    let unreadable = false;
    let exportFailed = false;
    try {
      const nodeId = node.id;
      const nodeName = node.name;
      const nodeType = node.type;
      if (nodeType === "COMPONENT") context.component = node;
      context.limitScope = ambientLimitScope(node, inherited.limitScope);
      if (context.limitScope === node) {
        context.scopeLabel =
          inherited.parentType === "COMPONENT_SET"
            ? `${inherited.parentName} / ${nodeName}`
            : nodeName;
        context.scopeOrder = order;
      }
      context.parentType = nodeType;
      context.parentName = nodeName;
      context.hidden = inherited.hidden || node.visible === false;

      if (
        reexport &&
        !context.exportBlocked &&
        !inherited.insideInstance &&
        nodeType !== "INSTANCE"
      ) {
        try {
          reexportMotionNode(node, reexport);
        } catch {
          exportFailed = true;
          reexport.warnings.push({
            nodeId,
            nodeName,
            property: "motion",
            reason: UNREADABLE_EXPORT_REASON,
          });
        }
      }

      if (counted) {
        if (!inherited.insideInstance && hasMotionApi(node)) {
          result.apiAvailable = true;
          const inspection = inspectMotionNode(
            node,
            context.component,
            context.hidden,
          );
          // A layer that the export already named is not counted a second time.
          unreadable = inspection.unreadable && !exportFailed;
          for (const finding of inspection.findings) {
            result.issues.push({ ...finding, nodeId, nodeName });
          }
          if (inspection.row) {
            scopeOf(context).rows.push({ row: inspection.row, order });
          }
        }
        if (hasAmbientExport(node)) {
          scopeOf(context).exports.set(nodeId, {
            nodeId,
            nodeName,
            hidden: context.hidden,
            insideInstance: inherited.insideInstance,
          });
        }
      }
      if (nodeType === "INSTANCE") context.insideInstance = true;
      children = node.children;
    } catch {
      if (counted) {
        unreadable = true;
      } else if (reexport && !exportFailed) {
        reexport.warnings.push({
          nodeId: "",
          nodeName: "",
          property: "motion",
          reason: UNREADABLE_EXPORT_REASON,
        });
      }
    }
    if (unreadable) result.unreadableNodes += 1;
    if (Array.isArray(children)) {
      for (let index = 0; index < children.length; index++) {
        visit(children[index], context, [...order, index]);
      }
    }
  };

  const rootList: readonly MotionCapableNode[] = Array.isArray(roots)
    ? roots
    : [roots as MotionCapableNode];
  const rootIndex = options?.rootIndex ?? 0;
  for (let index = 0; index < rootList.length; index++) {
    visit(
      rootList[index],
      {
        component: null,
        limitScope: null,
        scopeLabel: "",
        scopeOrder: [],
        parentType: "",
        parentName: "",
        hidden: false,
        insideInstance: false,
        exportBlocked: false,
      },
      [rootIndex + index],
    );
  }

  const groups: InspectedMotionGroup[] = [];
  for (const scope of limitScopes.values()) {
    const all = [...scope.exports.values()];
    const hiddenCount = all.filter((e) => e.hidden).length;
    const visibleCount = all.length - hiddenCount;
    result.ambientExportCount += visibleCount;
    const hiddenNote =
      hiddenCount > 0
        ? ` (plus ${hiddenCount} hidden, which count when hidden layers are imported)`
        : "";
    const dropped = findDroppedAmbientExports(scope);
    const droppedFindings = new Map<string, MotionRowFinding>();
    for (const droppedExport of dropped) {
      const finding: MotionRowFinding = {
        kind: "over_node_limit",
        message: `Dropped at import: ${scope.kind} '${scope.name}' has ${visibleCount} layers with an Ambient export${hiddenNote} and the importer keeps the first ${MOTION_IMPORT_MAX_AMBIENT_NODES} per variant or top-level frame, in order of node id`,
        hint: `Remove Motion from some layers in this ${scope.kind} or split it.`,
      };
      droppedFindings.set(droppedExport.nodeId, finding);
      result.issues.push({
        ...finding,
        nodeId: droppedExport.nodeId,
        nodeName: droppedExport.nodeName,
      });
    }

    const rows = [...scope.rows]
      .sort((a, b) => compareLayerPanelOrder(a.order, b.order))
      .map(({ row }) => {
        const limitFinding = droppedFindings.get(row.nodeId);
        if (!limitFinding) return row;
        const findings = sortMotionRowFindings([limitFinding, ...row.findings]);
        return {
          ...row,
          findings,
          status: motionRowStatusFromFindings(findings),
        };
      });
    groups.push({
      order: scope.order,
      group: {
        id: scope.id,
        pageIndex,
        pageName,
        name: scope.label,
        kind: scope.kind,
        exportCount: visibleCount,
        hiddenExportCount: hiddenCount,
        instanceExportCount: all.filter((e) => e.insideInstance && !e.hidden)
          .length,
        overLimit: dropped.length > 0,
        rows,
      },
    });
  }
  return { audit: result, reexport, groups };
}

/**
 * Walks a node tree (for example the current page) and reports Figma Motion that the DesignCompose
 * export does not carry. See `MOTION_AUDIT_ISSUE_KINDS` for the classes, and `inspectMotionTree`
 * for the walk.
 */
export function auditMotionTree(
  roots: MotionCapableNode | readonly MotionCapableNode[],
  options?: MotionAuditOptions,
): MotionAuditResult {
  return inspectMotionTree(roots, options).audit;
}

/**
 * Exports the Ambient Motion of every node in a tree again, without regard to the selection. See
 * `reexportMotionNode` for what happens to one node, and `inspectMotionTree` for the walk:
 * instances are skipped with everything inside them, and a node whose Motion data cannot be read
 * is reported as a warning and skipped.
 */
export function reexportMotionTree(
  root: MotionCapableNode,
  options?: MotionReexportOptions,
): MotionReexportResult {
  const inspection = inspectMotionTree(root, {
    skipSubtree: options?.skipSubtree,
    reexport: true,
  });
  return inspection.reexport ?? emptyMotionReexportResult();
}

/** Combines the results of auditing several trees, for example the top-level nodes of a page. */
export function mergeMotionAuditResults(
  results: readonly MotionAuditResult[],
): MotionAuditResult {
  const merged: MotionAuditResult = {
    apiAvailable: false,
    nodesVisited: 0,
    unreadableNodes: 0,
    truncated: false,
    ambientExportCount: 0,
    issues: [],
  };
  for (const result of results) {
    merged.apiAvailable = merged.apiAvailable || result.apiAvailable;
    merged.nodesVisited += result.nodesVisited;
    merged.unreadableNodes += result.unreadableNodes;
    merged.truncated = merged.truncated || result.truncated;
    merged.ambientExportCount += result.ambientExportCount;
    merged.issues.push(...result.issues);
  }
  return merged;
}

function auditCaveats(result: MotionAuditResult): string[] {
  const caveats: string[] = [];
  if (result.unreadableNodes > 0) {
    caveats.push(
      `${result.unreadableNodes} node${result.unreadableNodes === 1 ? "" : "s"} could not be read`,
    );
  }
  if (result.truncated) {
    caveats.push(`stopped after ${result.nodesVisited} nodes`);
  }
  return caveats;
}

/**
 * One-line summary for the Motion status area: counts per issue class with the first few node
 * names, for example `Motion check: 2 not exported (Icon, Card); 1 out of date (Needle)`.
 */
export function formatMotionAuditSummary(result: MotionAuditResult): string {
  const caveats = auditCaveats(result);
  if (!result.apiAvailable && result.issues.length === 0) {
    return caveats.length > 0
      ? `Motion check: no Figma Motion data found (${caveats.join("; ")})`
      : MOTION_UNAVAILABLE_STATUS_MESSAGE;
  }
  const caveatSuffix = caveats.length > 0 ? ` (${caveats.join("; ")})` : "";
  const parts: string[] = [];
  for (const kind of MOTION_AUDIT_ISSUE_KINDS) {
    const names = result.issues
      .filter((issue) => issue.kind === kind)
      .map((issue) => issue.nodeName);
    if (names.length === 0) continue;
    const shown = names.slice(0, MOTION_AUDIT_SUMMARY_NAMES);
    const more = names.length - shown.length;
    parts.push(
      `${names.length} ${ISSUE_KIND_LABELS[kind]} (${shown.join(", ")}${more > 0 ? `, +${more} more` : ""})`,
    );
  }
  return `Motion check: ${parts.length > 0 ? parts.join("; ") : "no issues"}${caveatSuffix}`;
}
