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
  TransitionIndexGroup,
  TransitionIndexIssue,
  TransitionIndexResult,
  TransitionIndexRule,
  TransitionNavigationTarget,
} from "../plugin/transition_index";
import { EventEmitter } from "../timeline/EventEmitter";

type DrawerFilter = "all" | "issues";

const MAX_QUICKJUMP_ITEMS = 8;

const COMPONENT_SET_ICON =
  '<svg class="ti-group-icon" viewBox="0 0 14 14" fill="none" aria-hidden="true"><path d="M7 1.3 9.2 3.5 7 5.7 4.8 3.5 7 1.3ZM10.5 4.8 12.7 7 10.5 9.2 8.3 7 10.5 4.8ZM3.5 4.8 5.7 7 3.5 9.2 1.3 7 3.5 4.8ZM7 8.3 9.2 10.5 7 12.7 4.8 10.5 7 8.3Z" stroke="currentColor" stroke-width="1.15" stroke-linejoin="round"/></svg>';

const COMPONENT_ICON =
  '<svg class="ti-group-icon" viewBox="0 0 14 14" fill="none" aria-hidden="true"><path d="M7 1.6 12.4 7 7 12.4 1.6 7 7 1.6Z" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/></svg>';

const WARNING_ICON =
  '<svg class="ti-issue-icon" viewBox="0 0 12 12" fill="none" aria-hidden="true"><path d="M6 1.6 10.8 10.2H1.2L6 1.6Z" stroke="currentColor" stroke-width="1.15" stroke-linejoin="round"/><path d="M6 4.7v2.5" stroke="currentColor" stroke-width="1.15" stroke-linecap="round"/><circle cx="6" cy="8.7" r="0.65" fill="currentColor"/></svg>';

function plural(count: number, singular: string): string {
  return `${count} ${singular}${count === 1 ? "" : "s"}`;
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function ruleKey(group: TransitionIndexGroup, rule: TransitionIndexRule): string {
  return `${group.pageId}\u0000${group.componentSetId}\u0000${rule.variantId}\u0000${rule.ruleIndex}`;
}

function formatEndpoint(value: string): string {
  return value === "*" ? "Any (*)" : value;
}

function formatTiming(rule: TransitionIndexRule): string {
  const dur = `${rule.durationSecs.toFixed(2)}s`;
  if (rule.delaySecs > 0.0005) {
    return `+${rule.delaySecs.toFixed(2)}s \u00b7 ${dur}`;
  }
  return dur;
}

function issueShortLabel(issue: TransitionIndexIssue): string {
  switch (issue.kind) {
    case "invalid-json":
      return "Invalid JSON";
    case "orphan-from":
      return "Missing origin variant";
    case "orphan-to":
      return "Missing target variant";
    case "duplicate-rule":
      return "Duplicate rule";
  }
}

function copyText(text: string): Promise<boolean> {
  if (
    typeof navigator !== "undefined" &&
    navigator.clipboard &&
    typeof navigator.clipboard.writeText === "function"
  ) {
    return navigator.clipboard.writeText(text).then(
      () => true,
      () => fallbackCopy(text),
    );
  }
  return Promise.resolve(fallbackCopy(text));
}

function fallbackCopy(text: string): boolean {
  try {
    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.setAttribute("readonly", "");
    textarea.style.position = "fixed";
    textarea.style.opacity = "0";
    textarea.style.pointerEvents = "none";
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand("copy");
    textarea.remove();
    return ok;
  } catch {
    return false;
  }
}

function matchesQuery(
  group: TransitionIndexGroup,
  rule: TransitionIndexRule,
  query: string,
): boolean {
  if (!query) return true;
  return (
    group.pageName.toLowerCase().indexOf(query) !== -1 ||
    group.componentSetName.toLowerCase().indexOf(query) !== -1 ||
    rule.variantName.toLowerCase().indexOf(query) !== -1 ||
    rule.from.toLowerCase().indexOf(query) !== -1 ||
    rule.to.toLowerCase().indexOf(query) !== -1 ||
    rule.name.toLowerCase().indexOf(query) !== -1
  );
}

/**
 * Controls the "All Transitions" slide-over drawer, its tab-bar trigger button, and the
 * empty-state "In this file" quick-jump list.
 *
 * Emits:
 * - `scan`: request a fresh document scan from the plugin sandbox.
 * - `navigate` (target: TransitionNavigationTarget): jump to a component and rule.
 */
export class TransitionsIndexDrawer extends EventEmitter {
  private triggerButton: HTMLButtonElement | null;
  private triggerCount: HTMLElement | null;
  private triggerDot: HTMLElement | null;

  private backdrop: HTMLElement | null;
  private drawer: HTMLElement | null;
  private summaryEl: HTMLElement | null;
  private refreshButton: HTMLButtonElement | null;
  private closeButton: HTMLButtonElement | null;
  private searchInput: HTMLInputElement | null;
  private filterAllButton: HTMLButtonElement | null;
  private filterIssuesButton: HTMLButtonElement | null;
  private filterIssuesCount: HTMLElement | null;
  private staleBanner: HTMLElement | null;
  private staleRefreshButton: HTMLButtonElement | null;
  private noticeBanner: HTMLElement | null;
  private bodyEl: HTMLElement | null;

  private quickJumpSection: HTMLElement | null;
  private quickJumpList: HTMLElement | null;
  private quickJumpViewAll: HTMLButtonElement | null;

  private isOpen = false;
  private loading = false;
  private stale = false;
  private hasLoadedOnce = false;
  private errorMessage: string | null = null;
  private result: TransitionIndexResult | null = null;
  private filter: DrawerFilter = "all";
  private query = "";
  private expandedJsonKeys = new Set<string>();

  constructor() {
    super();
    this.triggerButton = document.getElementById(
      "transitions-index-button",
    ) as HTMLButtonElement | null;
    this.triggerCount = document.getElementById("transitions-index-count");
    this.triggerDot = document.getElementById("transitions-index-issue-dot");

    this.backdrop = document.getElementById("transitions-index-backdrop");
    this.drawer = document.getElementById("transitions-index-drawer");
    this.summaryEl = document.getElementById("transitions-index-summary");
    this.refreshButton = document.getElementById(
      "transitions-index-refresh",
    ) as HTMLButtonElement | null;
    this.closeButton = document.getElementById(
      "transitions-index-close",
    ) as HTMLButtonElement | null;
    this.searchInput = document.getElementById(
      "transitions-index-search",
    ) as HTMLInputElement | null;
    this.filterAllButton = document.getElementById(
      "transitions-filter-all",
    ) as HTMLButtonElement | null;
    this.filterIssuesButton = document.getElementById(
      "transitions-filter-issues",
    ) as HTMLButtonElement | null;
    this.filterIssuesCount = document.getElementById(
      "transitions-filter-issues-count",
    );
    this.staleBanner = document.getElementById("transitions-index-stale");
    this.staleRefreshButton = document.getElementById(
      "transitions-index-stale-refresh",
    ) as HTMLButtonElement | null;
    this.noticeBanner = document.getElementById("transitions-index-notice");
    this.bodyEl = document.getElementById("transitions-index-body");

    this.quickJumpSection = document.getElementById(
      "transitions-empty-quickjump",
    );
    this.quickJumpList = document.getElementById(
      "transitions-empty-quickjump-list",
    );
    this.quickJumpViewAll = document.getElementById(
      "transitions-empty-view-all",
    ) as HTMLButtonElement | null;

    this.bindEvents();
    this.renderTrigger();
    this.renderQuickJump();
  }

  private bindEvents(): void {
    this.triggerButton?.addEventListener("click", () => {
      if (this.isOpen) {
        this.close();
      } else {
        this.open();
      }
    });
    this.backdrop?.addEventListener("click", () => this.close());
    this.closeButton?.addEventListener("click", () => this.close());
    this.refreshButton?.addEventListener("click", () => this.triggerScan());
    this.staleRefreshButton?.addEventListener("click", () => this.triggerScan());
    this.quickJumpViewAll?.addEventListener("click", () => this.open());

    this.searchInput?.addEventListener("input", () => {
      this.query = (this.searchInput?.value || "").trim().toLowerCase();
      this.renderDrawer();
    });
    this.filterAllButton?.addEventListener("click", () => {
      if (this.filter === "all") return;
      this.filter = "all";
      this.renderDrawer();
    });
    this.filterIssuesButton?.addEventListener("click", () => {
      if (this.filter === "issues") return;
      this.filter = "issues";
      this.renderDrawer();
    });

    window.addEventListener("keydown", (e: KeyboardEvent) => {
      if (e.key === "Escape" && this.isOpen) {
        e.preventDefault();
        e.stopPropagation();
        this.close();
      }
    });
  }

  public getIsOpen(): boolean {
    return this.isOpen;
  }

  public open(): void {
    if (this.isOpen) return;
    this.isOpen = true;
    if (this.backdrop) this.backdrop.hidden = false;
    if (this.drawer) this.drawer.hidden = false;
    this.triggerButton?.setAttribute("aria-expanded", "true");
    if (!this.hasLoadedOnce || this.stale || this.errorMessage) {
      this.triggerScan();
    }
    this.renderDrawer();
    this.searchInput?.focus();
  }

  public close(): void {
    if (!this.isOpen) return;
    this.isOpen = false;
    if (this.backdrop) this.backdrop.hidden = true;
    if (this.drawer) this.drawer.hidden = true;
    this.triggerButton?.setAttribute("aria-expanded", "false");
  }

  /** Lazily requests a scan if no fresh result has been loaded yet. */
  public requestScanIfNeeded(): void {
    if (this.loading) return;
    if (!this.hasLoadedOnce || this.stale) {
      this.triggerScan();
    }
  }

  public triggerScan(): void {
    if (this.loading) return;
    this.loading = true;
    this.errorMessage = null;
    this.renderDrawer();
    this.emit("scan");
  }

  public setLoading(loading: boolean): void {
    this.loading = loading;
    if (loading) {
      this.errorMessage = null;
    }
    if (this.isOpen) {
      this.renderDrawer();
    }
  }

  public setResult(result: TransitionIndexResult): void {
    this.loading = false;
    this.stale = false;
    this.hasLoadedOnce = true;
    this.errorMessage = null;
    this.result = result;
    if (result.totalIssues === 0 && this.filter === "issues") {
      this.filter = "all";
    }
    this.renderTrigger();
    this.renderQuickJump();
    if (this.isOpen) {
      this.renderDrawer();
    }
  }

  public setError(message: string): void {
    this.loading = false;
    this.errorMessage = message;
    if (this.isOpen) {
      this.renderDrawer();
    }
  }

  public markStale(): void {
    this.stale = true;
    if (this.isOpen) {
      if (!this.loading) {
        this.triggerScan();
      } else {
        this.renderDrawer();
      }
    }
  }

  private renderTrigger(): void {
    if (!this.triggerButton) return;
    const result = this.result;
    if (this.triggerCount) {
      if (result) {
        this.triggerCount.textContent = String(result.totalRules);
        this.triggerCount.hidden = false;
      } else {
        this.triggerCount.hidden = true;
      }
    }
    if (this.triggerDot) {
      this.triggerDot.hidden = !(result && result.totalIssues > 0);
    }
    if (result) {
      const issueSuffix =
        result.totalIssues > 0 ? ` (${plural(result.totalIssues, "issue")})` : "";
      this.triggerButton.title = `Browse all transition rules in this file: ${plural(result.totalRules, "rule")} in ${plural(result.totalComponents, "component")}${issueSuffix}`;
    } else {
      this.triggerButton.title = "Browse all transition rules in this file";
    }
  }

  private renderQuickJump(): void {
    if (!this.quickJumpSection || !this.quickJumpList) return;
    const result = this.result;
    if (!result || result.groups.length === 0) {
      this.quickJumpSection.hidden = true;
      return;
    }

    this.quickJumpSection.hidden = false;
    if (this.quickJumpViewAll) {
      this.quickJumpViewAll.textContent = `View all ${plural(result.totalRules, "rule")} \u2192`;
    }

    const pageIds = new Set<string>();
    for (let i = 0; i < result.groups.length; i++) {
      pageIds.add(result.groups[i].pageId);
    }
    const multiPage = pageIds.size > 1;

    this.quickJumpList.textContent = "";
    const count = Math.min(MAX_QUICKJUMP_ITEMS, result.groups.length);
    for (let i = 0; i < count; i++) {
      const group = result.groups[i];
      const firstRule = group.rules[0];
      const btn = el("button", "ti-quick-item");
      btn.type = "button";
      btn.title = `${group.pageName} / ${group.componentSetName} \u2014 ${plural(group.rules.length, "rule")}`;

      const left = el("span", "ti-quick-left");
      const iconWrap = el("span", "ti-quick-icon");
      iconWrap.innerHTML = group.isStandalone
        ? COMPONENT_ICON
        : COMPONENT_SET_ICON;
      left.appendChild(iconWrap);
      left.appendChild(el("span", "ti-quick-name", group.componentSetName));
      if (multiPage) {
        left.appendChild(el("span", "ti-quick-page", group.pageName));
      }

      const right = el("span", "ti-quick-right");
      if (group.issueCount > 0) {
        const warn = el(
          "span",
          "ti-quick-issue",
          plural(group.issueCount, "issue"),
        );
        right.appendChild(warn);
      }
      right.appendChild(
        el("span", "ti-quick-count", plural(group.rules.length, "rule")),
      );

      btn.appendChild(left);
      btn.appendChild(right);
      btn.addEventListener("click", () => {
        if (!firstRule) return;
        this.emitNavigate(group, firstRule);
      });
      this.quickJumpList.appendChild(btn);
    }
  }

  private renderDrawer(): void {
    if (!this.drawer || !this.bodyEl) return;

    const result = this.result;
    if (this.refreshButton) {
      this.refreshButton.disabled = this.loading;
      this.refreshButton.classList.toggle("is-spinning", this.loading);
    }
    if (this.summaryEl) {
      if (this.loading && !result) {
        this.summaryEl.textContent = "Scanning document\u2026";
      } else if (result) {
        const base = `${plural(result.totalRules, "rule")} \u00b7 ${plural(result.totalComponents, "component")}`;
        this.summaryEl.textContent = this.loading ? `${base} \u00b7 Updating\u2026` : base;
      } else if (this.errorMessage) {
        this.summaryEl.textContent = "Scan failed";
      } else {
        this.summaryEl.textContent = "";
      }
    }

    const totalIssues = result ? result.totalIssues : 0;
    this.filterAllButton?.setAttribute(
      "aria-pressed",
      this.filter === "all" ? "true" : "false",
    );
    this.filterIssuesButton?.setAttribute(
      "aria-pressed",
      this.filter === "issues" ? "true" : "false",
    );
    if (this.filterIssuesCount) {
      this.filterIssuesCount.textContent = String(totalIssues);
    }

    if (this.staleBanner) {
      this.staleBanner.hidden = !(this.stale && !this.loading);
    }
    if (this.noticeBanner) {
      const notices: string[] = [];
      if (result && !result.allPagesLoaded) {
        notices.push(
          "Only the current page was scanned because other pages could not be loaded.",
        );
      }
      if (result && result.truncated) {
        notices.push(
          `Stopped after scanning ${result.nodesVisited.toLocaleString()} layers. Some components may not appear.`,
        );
      }
      this.noticeBanner.textContent = notices.join(" ");
      this.noticeBanner.hidden = notices.length === 0;
    }

    this.bodyEl.textContent = "";

    if (this.errorMessage && !result) {
      const wrap = el("div", "ti-state");
      wrap.appendChild(el("p", "ti-state-text ti-state-error", this.errorMessage));
      const retry = el("button", "ti-state-btn", "Retry");
      retry.type = "button";
      retry.addEventListener("click", () => this.triggerScan());
      wrap.appendChild(retry);
      this.bodyEl.appendChild(wrap);
      return;
    }

    if (this.loading && !result) {
      const wrap = el("div", "ti-state");
      wrap.appendChild(el("p", "ti-state-text", "Scanning document for transitions\u2026"));
      this.bodyEl.appendChild(wrap);
      return;
    }

    if (!result || result.groups.length === 0) {
      const wrap = el("div", "ti-state");
      wrap.appendChild(
        el(
          "p",
          "ti-state-text",
          "No saved transition rules in this file yet. Select a component set and save a transition to see it here.",
        ),
      );
      this.bodyEl.appendChild(wrap);
      return;
    }

    const filtered: Array<{
      group: TransitionIndexGroup;
      rules: TransitionIndexRule[];
    }> = [];
    for (let i = 0; i < result.groups.length; i++) {
      const group = result.groups[i];
      const rules = group.rules.filter((rule) => {
        if (this.filter === "issues" && rule.issues.length === 0) return false;
        return matchesQuery(group, rule, this.query);
      });
      if (rules.length > 0) {
        filtered.push({ group, rules });
      }
    }

    if (filtered.length === 0) {
      const wrap = el("div", "ti-state");
      wrap.appendChild(
        el(
          "p",
          "ti-state-text",
          this.filter === "issues" && !this.query
            ? "No transition issues found in this file."
            : "No transitions match your current filter.",
        ),
      );
      this.bodyEl.appendChild(wrap);
      return;
    }

    let lastPageId: string | null = null;
    for (let i = 0; i < filtered.length; i++) {
      const { group, rules } = filtered[i];
      if (group.pageId !== lastPageId) {
        lastPageId = group.pageId;
        this.bodyEl.appendChild(el("h3", "ti-page-heading", group.pageName));
      }
      this.bodyEl.appendChild(this.renderGroup(group, rules));
    }
  }

  private renderGroup(
    group: TransitionIndexGroup,
    rules: readonly TransitionIndexRule[],
  ): HTMLElement {
    const card = el("section", "ti-group");
    if (group.issueCount > 0) {
      card.dataset.hasIssues = "true";
    }

    const header = el("div", "ti-group-header");
    const titleWrap = el("div", "ti-group-title");
    const iconWrap = el("span", "ti-group-icon-wrap");
    iconWrap.innerHTML = group.isStandalone ? COMPONENT_ICON : COMPONENT_SET_ICON;
    titleWrap.appendChild(iconWrap);
    const nameEl = el("span", "ti-group-name", group.componentSetName);
    nameEl.title = group.componentSetName;
    titleWrap.appendChild(nameEl);
    if (group.isStandalone) {
      titleWrap.appendChild(el("span", "ti-group-kind", "Component"));
    }

    const meta = el("div", "ti-group-meta");
    if (group.issueCount > 0) {
      meta.appendChild(
        el("span", "ti-group-issue-badge", plural(group.issueCount, "issue")),
      );
    }
    meta.appendChild(
      el("span", "ti-group-count", plural(rules.length, "rule")),
    );

    header.appendChild(titleWrap);
    header.appendChild(meta);
    card.appendChild(header);

    for (let i = 0; i < rules.length; i++) {
      card.appendChild(this.renderRule(group, rules[i]));
    }
    return card;
  }

  private renderRule(
    group: TransitionIndexGroup,
    rule: TransitionIndexRule,
  ): HTMLElement {
    const key = ruleKey(group, rule);
    const expanded = this.expandedJsonKeys.has(key);
    const row = el("div", "ti-row");
    row.tabIndex = 0;
    row.setAttribute("role", "button");
    row.setAttribute(
      "aria-label",
      `Open ${group.componentSetName}: ${formatEndpoint(rule.from)} to ${formatEndpoint(rule.to)} (${rule.name})`,
    );

    const activate = () => this.emitNavigate(group, rule);
    row.addEventListener("click", activate);
    row.addEventListener("keydown", (e: KeyboardEvent) => {
      if (e.target !== row) return;
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        activate();
      }
    });

    const top = el("div", "ti-row-top");
    const route = el("div", "ti-row-route");
    const fromEl = el(
      "span",
      rule.from === "*" ? "ti-endpoint is-wildcard" : "ti-endpoint",
      formatEndpoint(rule.from),
    );
    fromEl.title = rule.from;
    const arrowEl = el("span", "ti-arrow", "\u2192");
    arrowEl.setAttribute("aria-hidden", "true");
    const toEl = el(
      "span",
      rule.to === "*" ? "ti-endpoint is-wildcard" : "ti-endpoint is-target",
      formatEndpoint(rule.to),
    );
    toEl.title = rule.to;
    route.appendChild(fromEl);
    route.appendChild(arrowEl);
    route.appendChild(toEl);

    const jsonBtn = el("button", "ti-json-btn", "{ }");
    jsonBtn.type = "button";
    jsonBtn.title = expanded ? "Hide raw rule JSON" : "Show raw rule JSON";
    jsonBtn.setAttribute("aria-expanded", expanded ? "true" : "false");
    jsonBtn.setAttribute("aria-label", jsonBtn.title);
    jsonBtn.addEventListener("click", (e: MouseEvent) => {
      e.stopPropagation();
      if (this.expandedJsonKeys.has(key)) {
        this.expandedJsonKeys.delete(key);
      } else {
        this.expandedJsonKeys.add(key);
      }
      this.renderDrawer();
    });

    top.appendChild(route);
    top.appendChild(jsonBtn);
    row.appendChild(top);

    const meta = el("div", "ti-row-meta");
    if (rule.name) {
      meta.appendChild(el("span", "ti-meta-name", rule.name));
    }
    const isInvalidOnly =
      rule.issues.length > 0 && rule.issues[0].kind === "invalid-json";
    if (!isInvalidOnly) {
      meta.appendChild(el("span", "ti-meta-sep", "\u00b7"));
      meta.appendChild(el("span", "ti-meta-timing", formatTiming(rule)));
      if (rule.easing) {
        meta.appendChild(el("span", "ti-meta-sep", "\u00b7"));
        meta.appendChild(el("span", "ti-meta-easing", rule.easing));
      }
      if (rule.customTrackCount > 0) {
        const kfText = `${plural(rule.customTrackCount, "track")} \u00b7 ${rule.customKeyframeCount} kf`;
        meta.appendChild(el("span", "ti-meta-chip", kfText));
      }
    }
    row.appendChild(meta);

    if (rule.issues.length > 0) {
      const issuesWrap = el("div", "ti-row-issues");
      for (let i = 0; i < rule.issues.length; i++) {
        const issue = rule.issues[i];
        const chip = el(
          "span",
          issue.kind === "invalid-json"
            ? "ti-issue-chip is-error"
            : "ti-issue-chip is-warning",
        );
        chip.title = issue.message;
        const iconSpan = el("span", "ti-issue-icon-wrap");
        iconSpan.innerHTML = WARNING_ICON;
        chip.appendChild(iconSpan);
        chip.appendChild(el("span", "ti-issue-label", issueShortLabel(issue)));
        issuesWrap.appendChild(chip);
      }
      row.appendChild(issuesWrap);
    }

    if (expanded) {
      const jsonWrap = el("div", "ti-json-wrap");
      jsonWrap.addEventListener("click", (e: MouseEvent) => e.stopPropagation());
      const copyBtn = el("button", "ti-json-copy", "Copy");
      copyBtn.type = "button";
      copyBtn.addEventListener("click", (e: MouseEvent) => {
        e.stopPropagation();
        void copyText(rule.rawJson).then((ok) => {
          copyBtn.textContent = ok ? "Copied" : "Failed";
          setTimeout(() => {
            copyBtn.textContent = "Copy";
          }, 1500);
        });
      });
      const pre = el("pre", "ti-json-pre", rule.rawJson);
      jsonWrap.appendChild(copyBtn);
      jsonWrap.appendChild(pre);
      row.appendChild(jsonWrap);
    }

    return row;
  }

  private emitNavigate(
    group: TransitionIndexGroup,
    rule: TransitionIndexRule,
  ): void {
    const target: TransitionNavigationTarget = {
      pageId: group.pageId,
      componentSetId: group.componentSetId,
      variantId: rule.variantId,
      variantName: rule.variantName,
      from: rule.from,
      to: rule.to,
      ruleName: rule.name,
      ruleIndex: rule.ruleIndex,
      focusCanvas: true,
    };
    this.emit("navigate", target);
  }
}
