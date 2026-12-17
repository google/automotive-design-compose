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

// The Motion list: every layer of the document that has Figma Motion keyframes or an export, as
// the plugin main thread sends it to the UI. This file holds the data model and the pure helpers
// that both sides use; it reads no nodes.

import { MotionIssue, MotionIssueSource } from "./motion_issues";
import { MotionAuditIssueKind } from "./motion_types";

/**
 * The state of a listed layer. A layer has one status; when several apply the worst one wins, in
 * the order of `MOTION_ROW_STATUSES`.
 *
 * - `dropped`: the layer has an export that the importer drops, because its variant or frame has
 *   more exported layers than the importer keeps.
 * - `not_exported`: the layer has Motion keyframes but no export.
 * - `stale`: the Motion keyframes changed after the last export.
 * - `issue`: something else about the layer is reported (animation styles, tracks that are not
 *   exported, an export without keyframes).
 * - `ok`: the export matches the keyframes.
 */
export type MotionRowStatus =
  | "dropped"
  | "not_exported"
  | "stale"
  | "issue"
  | "ok";

/** The statuses, worst first. */
export const MOTION_ROW_STATUSES: readonly MotionRowStatus[] = [
  "dropped",
  "not_exported",
  "stale",
  "issue",
  "ok",
];

const STATUS_OF_FINDING: Record<MotionAuditIssueKind, MotionRowStatus> = {
  over_node_limit: "dropped",
  not_exported: "not_exported",
  stale: "stale",
  orphan_export: "issue",
  animation_styles_unsupported: "issue",
  unsupported_tracks: "issue",
};

/**
 * How the stored export of a layer repeats, as the importer reads it:
 *
 * - `loop`: repeats forever.
 * - `once`: plays once.
 * - `count`: repeats a fixed number of times (see `repeatCount`). The plugin has no control that
 *   writes this, but a stored value is shown and kept.
 * - `unreadable`: the stored value cannot be read by the importer.
 */
export type MotionRowRepeat = "loop" | "once" | "count" | "unreadable";

/** The repeat values that the Motion list can write. */
export type MotionRepeatChoice = "loop" | "once";

export function isMotionRepeatChoice(
  value: unknown,
): value is MotionRepeatChoice {
  return value === "loop" || value === "once";
}

/** Why the repeat of a listed layer cannot be changed. */
export type MotionRepeatLock =
  /** The layer has no export yet. */
  | "not_exported"
  /** The layer is an instance; instances use the export of their main component. */
  | "instance";

/** One finding of the Motion check about a listed layer. */
export interface MotionRowFinding {
  kind: MotionAuditIssueKind;
  message: string;
  hint: string;
}

/** One listed layer. A layer has exactly one exported animation, which holds all its properties. */
export interface MotionInventoryRow {
  nodeId: string;
  name: string;
  status: MotionRowStatus;
  /** What the Motion check found on this layer; the finding of the status comes first. */
  findings: MotionRowFinding[];
  /**
   * The animated properties, as the timeline keys of the export (`opacity`, `translateX`,
   * `fills.0.solid`): those of the stored export, or for a layer without an export those that
   * Import Motion would write.
   */
  properties: string[];
  /** Number of Motion tracks of the layer that are not exported, or only partly. */
  skippedTrackCount: number;
  /**
   * Length of one cycle in milliseconds: of the stored export, or for a layer without an export
   * the length that Import Motion would write. `null` when it is not known.
   */
  durationMs: number | null;
  /** True when the layer holds an export. */
  exported: boolean;
  /** The repeat of the stored export; `null` for a layer without an export. */
  repeat: MotionRowRepeat | null;
  /** The number of repeats when `repeat` is `count`. */
  repeatCount?: number;
  /** Set when the repeat cannot be changed here. */
  repeatLock?: MotionRepeatLock;
  /** True for a hidden layer or a layer below one. */
  hidden: boolean;
}

/**
 * The listed layers of one scope of the import limit: a variant (or standalone component), or a
 * top-level frame for layers outside components. The importer counts exports per scope.
 */
export interface MotionInventoryGroup {
  /** Node id of the variant or frame; empty for layers that have no such scope. */
  id: string;
  pageIndex: number;
  pageName: string;
  /** Name of the variant or frame; a variant is named `Component set / Variant`. */
  name: string;
  kind: "variant" | "frame";
  /** Visible layers with an export in this scope, including layers inside instances. */
  exportCount: number;
  /** Hidden layers with an export in this scope. They count when hidden layers are imported. */
  hiddenExportCount: number;
  /** How many of the counted exports are on layers inside instances, which are not listed. */
  instanceExportCount: number;
  /** True when the importer drops at least one export of this scope. */
  overLimit: boolean;
  rows: MotionInventoryRow[];
}

export interface MotionInventory {
  /** The groups in document order: by page, then as the Layers panel shows them. */
  groups: MotionInventoryGroup[];
  /** Number of exports that the importer keeps per group. */
  limit: number;
  /** True when the walk stopped at its node budget; layers beyond it are not listed. */
  truncated: boolean;
  nodesVisited: number;
  /** False when only the current page could be looked at. */
  allPagesLoaded: boolean;
}

/** Message from the plugin main thread to its UI after Import Motion, Check and on open. */
export interface MotionInventoryMessage {
  type: "motion-inventory";
  inventory: MotionInventory;
  /** One line for the status text. */
  summary: string;
  issues: MotionIssue[];
  source: MotionIssueSource;
}

/** Message from the plugin main thread to its UI after an edit of one listed layer. */
export interface MotionRowUpdateMessage {
  type: "motion-row-update";
  nodeId: string;
  /** The row as it is now; `null` when the layer has nothing left to list. */
  row: MotionInventoryRow | null;
  /** The issues of this layer as they are now, without the import limit. */
  issues: MotionIssue[];
  /** One line for the status text. */
  summary: string;
}

/** The worst status among the findings of a layer; `ok` without findings. */
export function motionRowStatusFromFindings(
  findings: readonly Pick<MotionRowFinding, "kind">[],
): MotionRowStatus {
  const present = new Set(
    findings.map((finding) => STATUS_OF_FINDING[finding.kind]),
  );
  return MOTION_ROW_STATUSES.find((status) => present.has(status)) ?? "ok";
}

/** The findings ordered so that the one behind the status of the row comes first. */
export function sortMotionRowFindings(
  findings: readonly MotionRowFinding[],
): MotionRowFinding[] {
  const rank = (finding: MotionRowFinding) =>
    MOTION_ROW_STATUSES.indexOf(STATUS_OF_FINDING[finding.kind]);
  return findings
    .map((finding, index) => ({ finding, index }))
    .sort((a, b) => rank(a.finding) - rank(b.finding) || a.index - b.index)
    .map((entry) => entry.finding);
}

const STATUS_LABELS: Record<MotionRowStatus, string> = {
  dropped: "Over limit",
  not_exported: "Not imported",
  stale: "Out of date",
  issue: "Has issue",
  ok: "Imported",
};

const ISSUE_LABELS: Partial<Record<MotionAuditIssueKind, string>> = {
  orphan_export: "No keyframes",
  animation_styles_unsupported: "Animation styles",
  unsupported_tracks: "Tracks skipped",
};

/** Short label of the status of a row, for example `Out of date`. */
export function motionRowStatusLabel(
  row: Pick<MotionInventoryRow, "status" | "findings">,
): string {
  if (row.status === "issue") {
    const first = row.findings[0];
    return (first && ISSUE_LABELS[first.kind]) || STATUS_LABELS.issue;
  }
  return STATUS_LABELS[row.status];
}

/** The status of a row in full sentences: every finding with what to do about it. */
export function describeMotionRowStatus(
  row: Pick<MotionInventoryRow, "status" | "findings">,
): string {
  if (row.findings.length === 0) {
    return row.status === "ok"
      ? "Imported. The import matches the Motion keyframes of this layer."
      : STATUS_LABELS[row.status];
  }
  return row.findings
    .map((finding) =>
      finding.hint ? `${finding.message}. ${finding.hint}` : finding.message,
    )
    .join("\n");
}

const PROPERTY_LABELS: Record<string, string> = {
  translateX: "Position X",
  translateY: "Position Y",
  rotation: "Rotation",
  scaleX: "Scale X",
  scaleY: "Scale Y",
  opacity: "Opacity",
  width: "Width",
  height: "Height",
  cornerRadius: "Corner radius",
  topLeftRadius: "Top left radius",
  topRightRadius: "Top right radius",
  bottomLeftRadius: "Bottom left radius",
  bottomRightRadius: "Bottom right radius",
  strokeWeight: "Stroke weight",
};

/**
 * The name a designer knows for a timeline key of the export, for example `translateX` ->
 * `Position X` and `fills.1.solid` -> `Fill 2`. An unknown key is returned as it is.
 */
export function motionPropertyLabel(key: string): string {
  const known = PROPERTY_LABELS[key];
  if (known) return known;
  const paint = /^(fills|strokes)\.(\d+)\.solid$/.exec(key);
  if (paint) {
    const name = paint[1] === "fills" ? "Fill" : "Stroke";
    const index = Number(paint[2]);
    return index === 0 ? name : `${name} ${index + 1}`;
  }
  return key;
}

/** A length for the list, for example `2.2 s`; an em dash when it is not known. */
export function formatMotionDuration(durationMs: number | null): string {
  if (durationMs === null || !Number.isFinite(durationMs) || durationMs < 0) {
    return "\u2014";
  }
  const seconds = Math.round(durationMs / 10) / 100;
  return `${String(seconds)} s`;
}

/** The label of a stored repeat, for example `Loop` or `3 times`. */
export function motionRepeatLabel(
  row: Pick<MotionInventoryRow, "repeat" | "repeatCount">,
): string {
  switch (row.repeat) {
    case "loop":
      return "Loop";
    case "once":
      return "Once";
    case "count": {
      const count = row.repeatCount ?? 0;
      return `${count} time${count === 1 ? "" : "s"}`;
    }
    case "unreadable":
      return "Unreadable";
    default:
      return "\u2014";
  }
}

/** The label of the export count of a group, for example `12 of 64 imported layers`. */
export function motionGroupCountLabel(
  group: Pick<MotionInventoryGroup, "exportCount" | "hiddenExportCount">,
  limit: number,
): string {
  const hidden =
    group.hiddenExportCount > 0 ? ` (+${group.hiddenExportCount} hidden)` : "";
  return `${group.exportCount} of ${limit} imported layers${hidden}`;
}

/** Number of listed layers. */
export function countMotionInventoryRows(
  inventory: Pick<MotionInventory, "groups">,
): number {
  return inventory.groups.reduce((sum, group) => sum + group.rows.length, 0);
}

/**
 * Compares two positions in the document so that they sort the way the Layers panel shows them.
 * A position is the list of child indices from the page down to the node. Figma keeps children
 * back to front and the Layers panel lists the front-most layer first, so a larger index comes
 * first; a parent comes before the layers inside it.
 */
export function compareLayerPanelOrder(
  a: readonly number[],
  b: readonly number[],
): number {
  const shared = Math.min(a.length, b.length);
  for (let i = 0; i < shared; i++) {
    if (a[i] !== b[i]) return b[i] - a[i];
  }
  return a.length - b.length;
}
