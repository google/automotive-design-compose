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

import { EventEmitter } from "../timeline/EventEmitter";
import {
  countMotionIssues,
  describeMotionIssueCounts,
  groupMotionIssues,
  MotionIssue,
  MotionIssueSeverity,
  MotionIssueSource,
} from "../plugin/motion_issues";

const SEVERITY_TITLES: Record<MotionIssueSeverity, string> = {
  error: "Errors",
  warning: "Warnings",
  info: "Notes",
};

const SOURCE_LABELS: Record<MotionIssueSource, string> = {
  import: "from the last Import Motion",
  check: "from the last Check",
};

// Static markup; never mixed with text that comes from the document.
const SEVERITY_ICONS: Record<MotionIssueSeverity, string> = {
  error:
    '<svg viewBox="0 0 16 16" fill="none" aria-hidden="true"><circle cx="8" cy="8" r="6.2" stroke="currentColor" stroke-width="1.3"/><path d="M8 4.6v4" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/><circle cx="8" cy="11" r="0.8" fill="currentColor"/></svg>',
  warning:
    '<svg viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M8 2.2 14.3 13.5H1.7L8 2.2Z" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/><path d="M8 6.4v3.4" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/><circle cx="8" cy="11.6" r="0.8" fill="currentColor"/></svg>',
  info: '<svg viewBox="0 0 16 16" fill="none" aria-hidden="true"><circle cx="8" cy="8" r="6.2" stroke="currentColor" stroke-width="1.3"/><path d="M8 7.4v4" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/><circle cx="8" cy="5" r="0.8" fill="currentColor"/></svg>',
};

/**
 * The Motion issues indicator (a button with a count badge) and the panel it opens, which lists
 * every warning and error about Figma Motion from the last Import Motion or Check Motion.
 *
 * Emits:
 * - `focus-node` (nodeId: string): the designer clicked the layer name of an issue.
 * - `recheck`: the designer asked for a new page-wide check.
 * - `counts` (counts: MotionIssueCounts): the listed issues changed.
 */
const INDICATOR_ICONS = {
  none: '<svg viewBox="0 0 14 14" width="13" height="13" fill="none" aria-hidden="true"><path d="m2.8 7.2 2.8 2.8 5.6-5.8" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  warning:
    '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" aria-hidden="true"><path d="M8 2.2 14.3 13.5H1.7L8 2.2Z" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/><path d="M8 6.4v3.4" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/><circle cx="8" cy="11.6" r="0.8" fill="currentColor"/></svg>',
  error:
    '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" aria-hidden="true"><circle cx="8" cy="8" r="6.2" stroke="currentColor" stroke-width="1.4"/><path d="M8 4.6v4" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/><circle cx="8" cy="11" r="0.8" fill="currentColor"/></svg>',
  info: '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" aria-hidden="true"><circle cx="8" cy="8" r="6.2" stroke="currentColor" stroke-width="1.4"/><path d="M8 7.4v4" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/><circle cx="8" cy="5" r="0.8" fill="currentColor"/></svg>',
};

const EMPTY_CHECK_ICON =
  '<svg class="issues-empty-icon" viewBox="0 0 18 18" fill="none" aria-hidden="true"><circle cx="9" cy="9" r="8" fill="currentColor"/><path d="m5.6 9.2 2.3 2.3 4.6-4.8" stroke="var(--dc-bg-card, #1a1a1a)" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';

export class MotionIssuesPanel extends EventEmitter {
  private button: HTMLButtonElement | null;
  private buttonIcon: HTMLElement | null;
  private buttonLabel: HTMLElement | null;
  private badge: HTMLElement | null;
  private clearButton: HTMLButtonElement | null;
  private panel: HTMLElement | null;
  private summary: HTMLElement | null;
  private list: HTMLElement | null;
  private issues: MotionIssue[] = [];
  private source: MotionIssueSource | undefined;

  constructor() {
    super();
    this.button = document.getElementById(
      "motion-issues-button",
    ) as HTMLButtonElement | null;
    this.buttonIcon = document.getElementById("motion-issues-icon");
    this.buttonLabel = document.getElementById("motion-issues-label");
    this.badge = document.getElementById("motion-issues-count");
    this.clearButton = document.getElementById(
      "motion-issues-clear",
    ) as HTMLButtonElement | null;
    this.panel = document.getElementById("motion-issues-panel");
    this.summary = document.getElementById("motion-issues-summary");
    this.list = document.getElementById("motion-issues-list");

    if (this.button) {
      this.button.onclick = () => this.toggle();
    }
    const recheck = document.getElementById("motion-issues-recheck");
    if (recheck) recheck.onclick = () => this.emit("recheck");
    const clear = document.getElementById("motion-issues-clear");
    if (clear) clear.onclick = () => this.setIssues([]);
    const close = document.getElementById("motion-issues-close");
    if (close) close.onclick = () => this.close();

    document.addEventListener("keydown", (e: KeyboardEvent) => {
      if (e.key === "Escape" && this.isOpen()) {
        this.close();
        this.button?.focus();
      }
    });
    // Close on a click outside the panel and its button.
    document.addEventListener("mousedown", (e: MouseEvent) => {
      if (!this.isOpen()) return;
      const target = e.target as Node | null;
      if (!target) return;
      if (this.panel?.contains(target) || this.button?.contains(target)) {
        return;
      }
      this.close();
    });

    this.render();
  }

  /** Replaces the listed issues. `source` says which action produced them. */
  public setIssues(
    issues: readonly MotionIssue[],
    source?: MotionIssueSource,
  ): void {
    this.issues = [...issues];
    this.source = issues.length > 0 ? source : undefined;
    this.render();
  }

  public getIssues(): readonly MotionIssue[] {
    return this.issues;
  }

  /** Which action produced the listed issues; `undefined` for an empty list. */
  public getSource(): MotionIssueSource | undefined {
    return this.source;
  }

  public isOpen(): boolean {
    return this.panel !== null && !this.panel.hidden;
  }

  public open(): void {
    if (!this.panel) return;
    this.panel.hidden = false;
    this.button?.setAttribute("aria-expanded", "true");
  }

  public close(): void {
    if (!this.panel) return;
    this.panel.hidden = true;
    this.button?.setAttribute("aria-expanded", "false");
  }

  public toggle(): void {
    if (this.isOpen()) {
      this.close();
    } else {
      this.open();
    }
  }

  private render(): void {
    const counts = countMotionIssues(this.issues);
    const label = describeMotionIssueCounts(counts);
    this.emit("counts", counts);

    if (this.button) {
      this.button.dataset.level = counts.level;
      const title =
        counts.total > 0 ? `Motion issues: ${label}. Click to show.` : label;
      this.button.title = title;
      this.button.setAttribute("aria-label", title);
    }
    if (this.badge) {
      this.badge.textContent = String(counts.total);
    }
    if (this.buttonIcon) {
      const iconKey = counts.total === 0 ? "none" : counts.level;
      this.buttonIcon.innerHTML =
        INDICATOR_ICONS[iconKey as keyof typeof INDICATOR_ICONS] ??
        INDICATOR_ICONS.none;
    }
    if (this.buttonLabel) {
      this.buttonLabel.textContent =
        counts.total === 0
          ? "No issues"
          : `${counts.total} ${counts.total === 1 ? "issue" : "issues"}`;
    }
    if (this.clearButton) {
      this.clearButton.hidden = counts.total === 0;
    }
    if (this.summary) {
      this.summary.textContent =
        counts.total > 0 && this.source
          ? `${label}, ${SOURCE_LABELS[this.source]}`
          : label;
    }
    if (!this.list) return;

    this.list.textContent = "";
    if (this.issues.length === 0) {
      const empty = document.createElement("div");
      empty.className = "issues-empty issues-empty-card";
      empty.innerHTML =
        EMPTY_CHECK_ICON +
        '<div><p class="issues-empty-title">No Motion issues found</p>' +
        '<p class="issues-empty-sub">All animated layers are valid and synced.</p></div>';
      this.list.appendChild(empty);
      return;
    }
    for (const group of groupMotionIssues(this.issues)) {
      const title = document.createElement("h4");
      title.className = "issues-group-title";
      title.textContent = `${SEVERITY_TITLES[group.severity]} (${group.issues.length})`;
      this.list.appendChild(title);

      const items = document.createElement("ul");
      items.className = "issues-list";
      for (const issue of group.issues) {
        items.appendChild(this.renderIssue(issue));
      }
      this.list.appendChild(items);
    }
  }

  private renderIssue(issue: MotionIssue): HTMLElement {
    const item = document.createElement("li");
    item.className = "issues-item";
    item.dataset.severity = issue.severity;
    item.dataset.code = issue.code;

    const icon = document.createElement("span");
    icon.className = "issues-item-icon";
    icon.innerHTML = SEVERITY_ICONS[issue.severity];
    icon.title = SEVERITY_TITLES[issue.severity];
    item.appendChild(icon);

    const body = document.createElement("div");
    body.className = "issues-item-body";

    if (issue.nodeName || issue.nodeId || issue.property) {
      const head = document.createElement("div");
      head.className = "issues-item-head";
      const name = issue.nodeName || issue.nodeId;
      if (name) {
        if (issue.nodeId) {
          const nodeId = issue.nodeId;
          const nodeButton = document.createElement("button");
          nodeButton.className = "issues-item-node";
          nodeButton.textContent = name;
          nodeButton.title = "Select this layer in Figma";
          nodeButton.onclick = () => this.emit("focus-node", nodeId);
          head.appendChild(nodeButton);
        } else {
          const nodeName = document.createElement("strong");
          nodeName.textContent = name;
          head.appendChild(nodeName);
        }
      }
      if (issue.property) {
        const property = document.createElement("span");
        property.className = "issues-item-property";
        property.textContent = issue.property;
        head.appendChild(property);
      }
      body.appendChild(head);
    }

    const message = document.createElement("div");
    message.className = "issues-item-message";
    message.textContent = issue.message;
    body.appendChild(message);

    if (issue.hint) {
      const hint = document.createElement("div");
      hint.className = "issues-item-hint";
      hint.textContent = issue.hint;
      body.appendChild(hint);
    }

    item.appendChild(body);
    return item;
  }
}
