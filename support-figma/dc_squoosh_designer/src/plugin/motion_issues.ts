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

// The issue model shared by the plugin main thread and its UI: every warning or error about
// Figma Motion (from Import Motion and from Check Motion) is shown to the designer as one of these.

import {
  MotionAuditIssueKind,
  MotionAuditResult,
  MotionExtractionWarning,
  MotionExtractionWarningKind,
} from "./motion_types";

export type MotionIssueSeverity = "error" | "warning" | "info";

/**
 * Stable identifier of the kind of issue. Import Motion and Check Motion use the same code for the
 * same condition.
 */
export type MotionIssueCode =
  /** A layer has Motion keyframes but no export. */
  | "not_exported"
  /** The export of a layer is older than its keyframes. */
  | "stale"
  /** A layer has an export but no keyframes that can be exported. */
  | "orphan_export"
  /** A layer uses Figma animation styles, which are not exported. */
  | "animation_styles"
  /** A layer has keyframes on tracks that are not exported, or only partly. */
  | "unsupported_tracks"
  /** A keyframe whose value does not fit its track was left out. */
  | "bad_keyframe"
  /** The importer drops the export of a layer because its variant or frame has too many. */
  | "over_node_limit"
  /**
   * The stored repeat or direction of a layer was rewritten: an unknown repeat name became play
   * once, or a value that the importer cannot read became the default.
   */
  | "legacy_options"
  | "entry_needs_component"
  | "entry_collision"
  | "entry_note"
  /** A warning from the exporter that has no kind of its own. */
  | "import_warning"
  /** Figma Motion is not available in this file. */
  | "motion_unavailable"
  /** Some layers could not be read, so the result may be incomplete. */
  | "unreadable_nodes"
  /** The check stopped before it had seen every layer. */
  | "check_truncated"
  /** Only the current page could be looked at. */
  | "pages_not_loaded"
  /** The check itself failed. */
  | "check_failed"
  /** Import Motion failed; part of the document may already be exported. */
  | "import_failed";

export interface MotionIssue {
  severity: MotionIssueSeverity;
  code: MotionIssueCode;
  /** The layer the issue is about, if any. The UI can select it. */
  nodeId?: string;
  nodeName?: string;
  /** The Motion track or setting the issue is about, if any. */
  property?: string;
  /** What is wrong, in plain language. */
  message: string;
  /** What the designer can do about it. */
  hint?: string;
}

/** Which action produced the issues shown in the panel. */
export type MotionIssueSource = "import" | "check";

/** Message from the plugin main thread to its UI about the state of Figma Motion. */
export interface MotionStatusMessage {
  type: "motion-status";
  /** One line for the status text next to the Motion buttons. */
  summary: string;
  /** Replaces the issue list when present; the list is left alone when absent. */
  issues?: MotionIssue[];
  source?: MotionIssueSource;
}

export const MOTION_UNAVAILABLE_STATUS_MESSAGE =
  "Figma Motion is not available in this file; nothing was checked";

/** Order in which severities are listed, most severe first. */
export const MOTION_ISSUE_SEVERITIES: readonly MotionIssueSeverity[] = [
  "error",
  "warning",
  "info",
];

function plural(count: number, singular: string): string {
  return `${count} ${singular}${count === 1 ? "" : "s"}`;
}

/** The note that Figma Motion is not available. */
export function motionUnavailableIssue(): MotionIssue {
  return {
    severity: "info",
    code: "motion_unavailable",
    message: MOTION_UNAVAILABLE_STATUS_MESSAGE,
    hint: "Figma Motion must be available in this file to check or export Motion.",
  };
}

interface IssuePresentation {
  severity: MotionIssueSeverity;
  code: MotionIssueCode;
  hint?: string;
}

const WARNING_PRESENTATION: Record<
  MotionExtractionWarningKind,
  IssuePresentation
> = {
  animation_styles: {
    severity: "warning",
    code: "animation_styles",
    hint: "Recreate the animation with hand-made keyframes.",
  },
  unsupported_track: {
    severity: "warning",
    code: "unsupported_tracks",
    hint: "Animate a supported property instead, or remove this track.",
  },
  bad_keyframe: {
    severity: "warning",
    code: "bad_keyframe",
    hint: "Check the value of this keyframe in Figma Motion.",
  },
  // Nothing was written for the layer, so the import did not do what was asked.
  entry_needs_component: {
    severity: "error",
    code: "entry_needs_component",
    hint: "Select a component or a variant, then press Import Motion again.",
  },
  entry_collision: {
    severity: "warning",
    code: "entry_collision",
    hint: "Rename or delete the existing transition, then press Import Motion again.",
  },
  entry_note: { severity: "info", code: "entry_note" },
  legacy_options: { severity: "info", code: "legacy_options" },
};

/** Turns warnings of the exporter into issues. */
export function motionIssuesFromWarnings(
  warnings: readonly MotionExtractionWarning[],
): MotionIssue[] {
  return warnings.map((warning) => {
    const presentation: IssuePresentation = warning.kind
      ? WARNING_PRESENTATION[warning.kind]
      : { severity: "warning", code: "import_warning" };
    return {
      severity: presentation.severity,
      code: presentation.code,
      nodeId: warning.nodeId,
      nodeName: warning.nodeName,
      property: warning.property,
      message: warning.reason,
      ...(presentation.hint !== undefined ? { hint: presentation.hint } : {}),
    };
  });
}

/** Turns the warnings of an Import Motion run on the selection into issues. */
export function motionIssuesFromImport(result: {
  apiSeen: boolean;
  warnings: readonly MotionExtractionWarning[];
}): MotionIssue[] {
  const issues = motionIssuesFromWarnings(result.warnings);
  if (!result.apiSeen) {
    issues.push(motionUnavailableIssue());
  }
  return issues;
}

const AUDIT_PRESENTATION: Record<
  MotionAuditIssueKind,
  { severity: MotionIssueSeverity; code: MotionIssueCode }
> = {
  not_exported: { severity: "warning", code: "not_exported" },
  stale: { severity: "warning", code: "stale" },
  orphan_export: { severity: "warning", code: "orphan_export" },
  animation_styles_unsupported: {
    severity: "warning",
    code: "animation_styles",
  },
  unsupported_tracks: { severity: "warning", code: "unsupported_tracks" },
  // An export that the importer drops is lost without any other signal, so it is an error.
  over_node_limit: { severity: "error", code: "over_node_limit" },
};

/** Turns findings of the Motion check about one layer into issues. */
export function motionIssuesFromFindings(
  nodeId: string,
  nodeName: string,
  findings: readonly {
    kind: MotionAuditIssueKind;
    message: string;
    hint: string;
  }[],
): MotionIssue[] {
  return findings.map((finding) => ({
    ...AUDIT_PRESENTATION[finding.kind],
    nodeId,
    nodeName,
    message: finding.message,
    hint: finding.hint,
  }));
}

/**
 * The result of a Motion audit as issues: one per finding, followed by notes about the scope of
 * the check.
 */
export function motionIssuesFromAudit(
  result: MotionAuditResult,
): MotionIssue[] {
  const issues: MotionIssue[] = result.issues.flatMap((issue) =>
    motionIssuesFromFindings(issue.nodeId, issue.nodeName, [issue]),
  );
  if (!result.apiAvailable && !result.truncated) {
    issues.push(motionUnavailableIssue());
  }
  if (result.unreadableNodes > 0) {
    issues.push({
      severity: "warning",
      code: "unreadable_nodes",
      message: `${plural(result.unreadableNodes, "layer")} could not be read, so this check may be incomplete`,
      hint: "Press Check Motion again.",
    });
  }
  if (result.truncated) {
    issues.push({
      severity: "info",
      code: "check_truncated",
      message: `The check stopped after ${plural(result.nodesVisited, "layer")}; the rest was not checked`,
    });
  }
  return issues;
}

/**
 * The issues of one layer after an edit of its row in the Motion list replace the ones listed for
 * it before. Issues about the import limit stay: they depend on the other layers of the variant.
 */
export function replaceMotionNodeIssues(
  issues: readonly MotionIssue[],
  nodeId: string,
  nodeIssues: readonly MotionIssue[],
): MotionIssue[] {
  return [
    ...issues.filter(
      (issue) => issue.nodeId !== nodeId || issue.code === "over_node_limit",
    ),
    ...nodeIssues,
  ];
}

export interface MotionIssueCounts {
  error: number;
  warning: number;
  info: number;
  total: number;
  /** The most severe severity present, or `"none"` for an empty list. */
  level: MotionIssueSeverity | "none";
}

export function countMotionIssues(
  issues: readonly MotionIssue[],
): MotionIssueCounts {
  const counts: MotionIssueCounts = {
    error: 0,
    warning: 0,
    info: 0,
    total: issues.length,
    level: "none",
  };
  for (const issue of issues) {
    counts[issue.severity] += 1;
  }
  counts.level =
    MOTION_ISSUE_SEVERITIES.find((severity) => counts[severity] > 0) ?? "none";
  return counts;
}

/** Short label of the issue counts, for example `2 errors, 1 warning`; `No Motion issues` if empty. */
export function describeMotionIssueCounts(counts: MotionIssueCounts): string {
  const parts: string[] = [];
  if (counts.error > 0) parts.push(plural(counts.error, "error"));
  if (counts.warning > 0) parts.push(plural(counts.warning, "warning"));
  if (counts.info > 0) parts.push(plural(counts.info, "note"));
  return parts.length > 0 ? parts.join(", ") : "No Motion issues";
}

/** The issues grouped by severity, most severe first, keeping their order. Empty groups are left out. */
export function groupMotionIssues(
  issues: readonly MotionIssue[],
): Array<{ severity: MotionIssueSeverity; issues: MotionIssue[] }> {
  return MOTION_ISSUE_SEVERITIES.map((severity) => ({
    severity,
    issues: issues.filter((issue) => issue.severity === severity),
  })).filter((group) => group.issues.length > 0);
}
