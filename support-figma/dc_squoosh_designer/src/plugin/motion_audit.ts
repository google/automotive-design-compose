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
  hasAnimationStyles,
  hasMotionApi,
  MOTION_ANIMATION_STYLES_UNSUPPORTED_REASON,
  MOTION_STALE_STATUS_MESSAGE,
  motionEntryRowMatches,
} from "./motion_extractor";
import {
  formatMotionDetailLines,
  MOTION_STATUS_MAX_DETAIL_LINES,
} from "./motion_status";
import {
  MOTION_AUDIT_ISSUE_KINDS,
  MotionAuditIssue,
  MotionAuditIssueKind,
  MotionAuditOptions,
  MotionAuditResult,
  MotionCapableNode,
} from "./motion_types";

export const MOTION_UNAVAILABLE_STATUS_MESSAGE =
  "Figma Motion is not available in this file; nothing was checked";

/**
 * Number of nodes with an Ambient export that the importer keeps per document. Must match
 * `MAX_AMBIENT_NODES_PER_DOC` in `crates/dc_figma_import/src/animation_override.rs`, which keeps
 * the first nodes in string order of their node id and drops the rest.
 */
export const MOTION_IMPORT_MAX_AMBIENT_NODES = 64;

/** Number of node names listed per issue class in the summary. */
const MOTION_AUDIT_SUMMARY_NAMES = 3;

const ISSUE_KIND_LABELS: Record<MotionAuditIssueKind, string> = {
  not_exported: "not exported",
  stale: "out of date",
  animation_styles_unsupported: "with animation styles (not exported)",
  unsupported_tracks: "with tracks that are not exported",
  over_node_limit: `over the import limit of ${MOTION_IMPORT_MAX_AMBIENT_NODES} animated nodes`,
};

type NodeFinding = Pick<MotionAuditIssue, "kind" | "message">;

interface NodeAudit {
  findings: NodeFinding[];
  /** True when the node holds an Ambient export. */
  hasAmbientExport: boolean;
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
    hasAmbientExport: false,
    unreadable: false,
  };
  try {
    if (hasAnimationStyles(node)) {
      audit.findings.push({
        kind: "animation_styles_unsupported",
        message: MOTION_ANIMATION_STYLES_UNSUPPORTED_REASON,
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
      });
    }

    // Ambient export: the stored payload carries a source hash, so staleness is exact.
    const staleness = checkMotionStaleness(node);
    if (staleness.hasStoredPayload) {
      audit.hasAmbientExport = true;
      if (staleness.isStale) {
        audit.findings.push({
          kind: "stale",
          message: item
            ? MOTION_STALE_STATUS_MESSAGE
            : `${MOTION_STALE_STATUS_MESSAGE} (or use Clear Motion if the keyframes were removed)`,
        });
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
          message: `The Entry export on '${enclosingComponent?.name}' does not match this node's Motion keyframes. Entry mode keeps one animated node per variant; re-export this node if it is the one that should animate`,
        });
      }
    } else if (node.type === "INSTANCE") {
      // Not known outside Figma: whether an instance reports the keyframes and the export data of
      // its main component. Word the finding so that it holds either way.
      audit.findings.push({
        kind: "not_exported",
        message:
          "Instance has Motion keyframes but no DesignCompose export of its own; if the keyframes come from its main component, export the main component",
      });
    } else {
      audit.findings.push({
        kind: "not_exported",
        message:
          "Has Motion keyframes but no DesignCompose export was found; use Import Motion if it should animate",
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
 * Scope in which the importer counts Ambient exports against `MOTION_IMPORT_MAX_AMBIENT_NODES`.
 * Nodes with the same key share one limit. The importer currently applies one limit to the whole
 * document, so every node gets the same key. This is the only place that encodes that rule.
 */
function ambientLimitScopeKey(
  _node: MotionCapableNode,
  _enclosingComponent: MotionCapableNode | null,
): string {
  return "document";
}

interface AmbientExport {
  nodeId: string;
  nodeName: string;
}

/**
 * Applies the importer's rule to the Ambient exports of one scope: it keeps the first
 * `MOTION_IMPORT_MAX_AMBIENT_NODES` in string order of node id and drops the rest.
 */
function findDroppedAmbientExports(
  ambientExports: readonly AmbientExport[],
): AmbientExport[] {
  return [...ambientExports]
    .sort((a, b) => compareNodeIds(a.nodeId, b.nodeId))
    .slice(MOTION_IMPORT_MAX_AMBIENT_NODES);
}

/**
 * Walks a node tree (for example the current page) and reports Figma Motion that the DesignCompose
 * export does not carry. See `MOTION_AUDIT_ISSUE_KINDS` for the classes.
 *
 * - Reads nodes only and never throws. A node whose Motion data or children cannot be read is
 *   counted in `unreadableNodes`; findings made before the failed read are kept.
 * - When no visited node exposes the Motion API the result has `apiAvailable: false` and no
 *   issues.
 * - Children of an INSTANCE are not visited: they mirror the main component, which is where the
 *   export data lives.
 * - `options.skipSubtree` excludes whole subtrees, such as the plugin's own preview frame.
 * - The importer keeps `MOTION_IMPORT_MAX_AMBIENT_NODES` Ambient exports per document. The audit
 *   applies the importer's ordering to the Ambient exports it visited. Given one page of a larger
 *   document it can therefore miss nodes that the importer drops, but never reports one wrongly.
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
  const ambientExportsByScope = new Map<string, Map<string, AmbientExport>>();

  const visit = (
    node: MotionCapableNode,
    enclosingComponent: MotionCapableNode | null,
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

    let component = enclosingComponent;
    let children: readonly MotionCapableNode[] | undefined;
    let unreadable = false;
    try {
      const nodeId = node.id;
      const nodeName = node.name;
      const nodeType = node.type;
      if (nodeType === "COMPONENT") component = node;
      if (hasMotionApi(node)) {
        result.apiAvailable = true;
        const audit = auditNode(node, component);
        unreadable = audit.unreadable;
        for (const finding of audit.findings) {
          result.issues.push({ ...finding, nodeId, nodeName });
        }
        if (audit.hasAmbientExport) {
          const scopeKey = ambientLimitScopeKey(node, component);
          let scope = ambientExportsByScope.get(scopeKey);
          if (!scope) {
            scope = new Map<string, AmbientExport>();
            ambientExportsByScope.set(scopeKey, scope);
          }
          scope.set(nodeId, { nodeId, nodeName });
        }
      }
      if (nodeType !== "INSTANCE") children = node.children;
    } catch {
      unreadable = true;
    }
    if (unreadable) result.unreadableNodes += 1;
    if (Array.isArray(children)) {
      for (const child of children) {
        visit(child, component);
      }
    }
  };

  const rootList: readonly MotionCapableNode[] = Array.isArray(roots)
    ? roots
    : [roots as MotionCapableNode];
  for (const root of rootList) {
    visit(root, null);
  }

  for (const scope of ambientExportsByScope.values()) {
    result.ambientExportCount += scope.size;
    for (const dropped of findDroppedAmbientExports([...scope.values()])) {
      result.issues.push({
        kind: "over_node_limit",
        nodeId: dropped.nodeId,
        nodeName: dropped.nodeName,
        message: `Exported, but dropped at import: this page has ${scope.size} nodes with an Ambient export and the importer keeps the first ${MOTION_IMPORT_MAX_AMBIENT_NODES} per document, in order of node id (this node: ${dropped.nodeId}). Every variant's copy of a layer counts, and so do other pages`,
      });
    }
  }
  return result;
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
  const caveatSuffix = caveats.length > 0 ? ` (${caveats.join("; ")})` : "";
  if (!result.apiAvailable) {
    return caveats.length > 0
      ? `Motion check: no Figma Motion data found${caveatSuffix}`
      : MOTION_UNAVAILABLE_STATUS_MESSAGE;
  }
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

/**
 * Lines for the status tooltip: one per issue (`<node name>: <message>`), capped at `maxLines`,
 * followed by notes about the scope of the check.
 */
export function formatMotionAuditDetails(
  result: MotionAuditResult,
  maxLines: number = MOTION_STATUS_MAX_DETAIL_LINES,
): string[] {
  const lines = formatMotionDetailLines(
    result.issues.map((issue) => ({
      nodeName: issue.nodeName,
      text: issue.message,
    })),
    maxLines,
  );
  if (result.ambientExportCount > 0) {
    lines.push(
      `Note: ${result.ambientExportCount} Ambient export${result.ambientExportCount === 1 ? "" : "s"} on this page; the importer keeps ${MOTION_IMPORT_MAX_AMBIENT_NODES} per document`,
    );
  }
  for (const caveat of auditCaveats(result)) {
    lines.push(`Note: ${caveat}`);
  }
  return lines;
}
