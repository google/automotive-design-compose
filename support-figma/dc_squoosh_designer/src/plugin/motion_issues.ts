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
  MotionExtractionWarning,
  MotionExtractionWarningKind,
} from "./motion_types";

export type MotionIssueSeverity = "error" | "warning" | "info";

export interface MotionIssue {
  severity: MotionIssueSeverity;
  /** Stable identifier of the kind of issue, for example `not_exported`. */
  code: string;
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

/** Order in which severities are listed, most severe first. */
export const MOTION_ISSUE_SEVERITIES: readonly MotionIssueSeverity[] = [
  "error",
  "warning",
  "info",
];

interface WarningPresentation {
  severity: MotionIssueSeverity;
  hint?: string;
}

const WARNING_PRESENTATION: Record<
  MotionExtractionWarningKind,
  WarningPresentation
> = {
  animation_styles: {
    severity: "warning",
    hint: "Recreate the animation with hand-made keyframes.",
  },
  unsupported_track: {
    severity: "warning",
    hint: "Animate a supported property instead, or remove this track.",
  },
  bad_keyframe: {
    severity: "warning",
    hint: "Check the value of this keyframe in Figma Motion.",
  },
  // Nothing was written for the layer, so the import did not do what was asked.
  entry_needs_component: {
    severity: "error",
    hint: "Select a component or a variant, then press Import Motion again.",
  },
  entry_collision: {
    severity: "warning",
    hint: "Rename or delete the existing transition, then press Import Motion again.",
  },
  entry_note: { severity: "info" },
};

/** Turns the warnings of an Import Motion run into issues. */
export function motionIssuesFromImport(result: {
  apiSeen: boolean;
  warnings: readonly MotionExtractionWarning[];
}): MotionIssue[] {
  const issues: MotionIssue[] = result.warnings.map((warning) => {
    const presentation: WarningPresentation = warning.kind
      ? WARNING_PRESENTATION[warning.kind]
      : { severity: "warning" };
    return {
      severity: presentation.severity,
      code: warning.kind ?? "import_warning",
      nodeId: warning.nodeId,
      nodeName: warning.nodeName,
      property: warning.property,
      message: warning.reason,
      ...(presentation.hint !== undefined ? { hint: presentation.hint } : {}),
    };
  });
  if (!result.apiSeen) {
    issues.push({
      severity: "info",
      code: "motion_unavailable",
      message: "Figma Motion is not available on the selection",
      hint: "Figma Motion must be available in this file to export Motion.",
    });
  }
  return issues;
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

function plural(count: number, singular: string): string {
  return `${count} ${singular}${count === 1 ? "" : "s"}`;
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
