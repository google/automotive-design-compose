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
  extractNodeMotion,
  findMotionEntryRowOnVariant,
  hasAmbientExport,
  hasAnimationStyles,
  hasMotionApi,
  motionEntryRowMatches,
} from "./motion_extractor";
import { MOTION_UNAVAILABLE_STATUS_MESSAGE } from "./motion_issues";
import {
  MOTION_AUDIT_ISSUE_KINDS,
  MotionAuditIssue,
  MotionAuditIssueKind,
  MotionAuditOptions,
  MotionAuditResult,
  MotionCapableNode,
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

interface NodeAudit {
  findings: NodeFinding[];
  /** True when part of the node's Motion data could not be read. */
  unreadable: boolean;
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
 * Audits one node. Never throws: when a read fails, the findings made so far are returned with
 * `unreadable: true`. The checks are ordered so that the ones that cannot fail come first.
 */
function auditNode(
  node: MotionCapableNode,
  enclosingComponent: MotionCapableNode | null,
): NodeAudit {
  const audit: NodeAudit = {
    findings: [],
    unreadable: false,
  };
  try {
    if (hasAnimationStyles(node)) {
      audit.findings.push({
        kind: "animation_styles_unsupported",
        message: MOTION_ANIMATION_STYLES_MESSAGE,
        hint: MOTION_ANIMATION_STYLES_HINT,
      });
    }

    // Ask the exporter what it would write for this node, so the audit and the export agree.
    const { item, skippedTracks, partialTracks } = extractNodeMotion(node);
    const tracksMessage = unsupportedTracksMessage(
      skippedTracks,
      partialTracks,
    );
    if (tracksMessage) {
      audit.findings.push({
        kind: "unsupported_tracks",
        message: tracksMessage,
        hint: "Animate a supported property instead, or remove these tracks.",
      });
    }

    // Ambient export: the stored payload carries a source hash, so staleness is exact.
    const staleness = checkMotionStaleness(node);
    if (staleness.hasStoredPayload) {
      if (!item) {
        audit.findings.push({
          kind: "orphan_export",
          message:
            "Has an export but no Motion keyframes that can be exported any more",
          hint: "Select it and press Clear Motion to remove the export.",
        });
      } else if (staleness.isStale) {
        // Import Motion does not export instances, so it cannot bring this export up to date.
        audit.findings.push(
          node.type === "INSTANCE"
            ? {
                kind: "stale",
                message:
                  "The export on this instance is older than its Motion keyframes, and Import Motion does not export instances",
                hint: "Export the main component. To remove the export of the instance, select it and press Clear Motion.",
              }
            : {
                kind: "stale",
                message: MOTION_STALE_MESSAGE,
                hint: "Press Import Motion again.",
              },
        );
      }
      return audit;
    }

    // Nothing exportable: either no keyframes, or only tracks already reported above.
    if (!item) return audit;

    // Entry export: look for the `* -> V` row on the enclosing variant.
    const entryRow = enclosingComponent
      ? findMotionEntryRowOnVariant(enclosingComponent)
      : null;
    if (entryRow) {
      if (!motionEntryRowMatches(entryRow, item.nodeAnimation)) {
        audit.findings.push({
          kind: "not_exported",
          message: `The Entry export on '${enclosingComponent?.name}' does not match this layer's Motion keyframes. Entry mode keeps one animated layer per variant`,
          hint: "Press Import Motion on the variant again if this is the layer that should animate.",
        });
      }
    } else if (node.type === "INSTANCE") {
      // Not known outside Figma: whether an instance reports the keyframes and the export data of
      // its main component. Word the finding so that it holds either way.
      audit.findings.push({
        kind: "not_exported",
        message:
          "Instance has Motion keyframes but no DesignCompose export of its own",
        hint: "If the keyframes come from its main component, export the main component.",
      });
    } else {
      audit.findings.push({
        kind: "not_exported",
        message: "Has Motion keyframes but no DesignCompose export",
        hint: "Press Import Motion if it should animate.",
      });
    }
  } catch {
    audit.unreadable = true;
  }
  return audit;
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
}

interface AmbientLimitScope {
  /** `"variant"` for a component, `"frame"` for a top-level frame. */
  kind: "variant" | "frame";
  name: string;
  exports: Map<string, AmbientExport>;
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
function findDroppedAmbientExports(scope: AmbientLimitScope): AmbientExport[] {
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

/**
 * Walks a node tree (for example the current page) and reports Figma Motion that the DesignCompose
 * export does not carry. See `MOTION_AUDIT_ISSUE_KINDS` for the classes.
 *
 * - Reads nodes only and never throws. A node whose Motion data or children cannot be read is
 *   counted in `unreadableNodes`; findings made before the failed read are kept.
 * - When no visited node exposes the Motion API the result has `apiAvailable: false`. The only
 *   issues it can then have are about the import limit, which needs plugin data only.
 * - The sublayers of an INSTANCE are not audited: they mirror the main component, which is where
 *   the export data lives. Their Ambient exports still count towards the import limit.
 * - `options.skipSubtree` excludes whole subtrees, such as the plugin's own preview frame.
 * - The importer keeps `MOTION_IMPORT_MAX_AMBIENT_NODES` Ambient exports per variant or top-level
 *   frame. The audit applies the same rule (see `ambientLimitScope` and
 *   `findDroppedAmbientExports`). A scope never spans two top-level nodes, so auditing the
 *   top-level nodes of a page one by one and merging the results gives the same answer.
 */
export function auditMotionTree(
  roots: MotionCapableNode | readonly MotionCapableNode[],
  options?: MotionAuditOptions,
): MotionAuditResult {
  const maxNodes =
    options?.maxNodes !== undefined && options.maxNodes >= 0
      ? options.maxNodes
      : Number.POSITIVE_INFINITY;
  const skipSubtree = options?.skipSubtree;
  const result: MotionAuditResult = {
    apiAvailable: false,
    nodesVisited: 0,
    unreadableNodes: 0,
    truncated: false,
    ambientExportCount: 0,
    issues: [],
  };
  const limitScopes = new Map<string, AmbientLimitScope>();

  const visit = (
    node: MotionCapableNode,
    inherited: {
      component: MotionCapableNode | null;
      limitScope: MotionCapableNode | null;
      hidden: boolean;
      insideInstance: boolean;
    },
  ): void => {
    if (result.truncated || typeof node !== "object" || node === null) return;
    try {
      if (skipSubtree && skipSubtree(node)) return;
    } catch {
      // A predicate that cannot read the node does not exclude it.
    }
    if (result.nodesVisited >= maxNodes) {
      result.truncated = true;
      return;
    }
    result.nodesVisited += 1;

    const context = { ...inherited };
    let children: readonly MotionCapableNode[] | undefined;
    let unreadable = false;
    try {
      const nodeId = node.id;
      const nodeName = node.name;
      const nodeType = node.type;
      if (nodeType === "COMPONENT") context.component = node;
      context.limitScope = ambientLimitScope(node, inherited.limitScope);
      context.hidden = inherited.hidden || node.visible === false;
      if (!inherited.insideInstance && hasMotionApi(node)) {
        result.apiAvailable = true;
        const audit = auditNode(node, context.component);
        unreadable = audit.unreadable;
        for (const finding of audit.findings) {
          result.issues.push({ ...finding, nodeId, nodeName });
        }
      }
      if (hasAmbientExport(node)) {
        const scopeNode = context.limitScope;
        const scopeId = scopeNode ? scopeNode.id : "";
        let scope = limitScopes.get(scopeId);
        if (!scope) {
          scope = {
            kind: scopeNode?.type === "COMPONENT" ? "variant" : "frame",
            name: scopeNode ? scopeNode.name : "document",
            exports: new Map<string, AmbientExport>(),
          };
          limitScopes.set(scopeId, scope);
        }
        scope.exports.set(nodeId, {
          nodeId,
          nodeName,
          hidden: context.hidden,
        });
      }
      if (nodeType === "INSTANCE") context.insideInstance = true;
      children = node.children;
    } catch {
      unreadable = true;
    }
    if (unreadable) result.unreadableNodes += 1;
    if (Array.isArray(children)) {
      for (const child of children) {
        visit(child, context);
      }
    }
  };

  const rootList: readonly MotionCapableNode[] = Array.isArray(roots)
    ? roots
    : [roots as MotionCapableNode];
  for (const root of rootList) {
    visit(root, {
      component: null,
      limitScope: null,
      hidden: false,
      insideInstance: false,
    });
  }

  for (const scope of limitScopes.values()) {
    const all = [...scope.exports.values()];
    const hiddenCount = all.filter((e) => e.hidden).length;
    const visibleCount = all.length - hiddenCount;
    result.ambientExportCount += visibleCount;
    const hiddenNote =
      hiddenCount > 0
        ? ` (plus ${hiddenCount} hidden, which count when hidden layers are imported)`
        : "";
    for (const dropped of findDroppedAmbientExports(scope)) {
      result.issues.push({
        kind: "over_node_limit",
        nodeId: dropped.nodeId,
        nodeName: dropped.nodeName,
        message: `Dropped at import: ${scope.kind} '${scope.name}' has ${visibleCount} layers with an Ambient export${hiddenNote} and the importer keeps the first ${MOTION_IMPORT_MAX_AMBIENT_NODES} per variant or top-level frame, in order of node id`,
        hint: `Remove Motion from some layers in this ${scope.kind} or split it.`,
      });
    }
  }
  return result;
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
