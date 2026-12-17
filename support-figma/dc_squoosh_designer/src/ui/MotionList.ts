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
  countMotionInventoryRows,
  describeMotionRowStatus,
  formatMotionDuration,
  MotionInventory,
  MotionInventoryGroup,
  MotionInventoryRow,
  motionGroupCountLabel,
  motionPropertyLabel,
  MotionRepeatChoice,
  motionRepeatLabel,
  MotionRowFinding,
  MotionRowStatus,
  motionRowStatusFromFindings,
  motionRowStatusLabel,
  sortMotionRowFindings,
} from "../plugin/motion_inventory";

/** Which rows the list shows. */
export type MotionListFilter = "all" | "issues" | "not_exported";

/** With more listed layers than this, groups start collapsed. */
export const MOTION_LIST_COLLAPSE_ABOVE_ROWS = 200;

/** At most this many rows of a group are put on screen until "Show all" is pressed. */
export const MOTION_LIST_MAX_ROWS_PER_GROUP = 300;

/** How long the "Remove?" step of a row's Clear button waits for the second click. */
const CLEAR_CONFIRM_MS = 4000;

const EMPTY_TEXT =
  "No Figma Motion in this document yet. Animate layers in Figma's Motion panel, then press Import Motion.";

const FILTERS: readonly MotionListFilter[] = ["all", "issues", "not_exported"];

const FILTER_BUTTON_IDS: Record<MotionListFilter, string> = {
  all: "motion-filter-all",
  issues: "motion-filter-issues",
  not_exported: "motion-filter-not-exported",
};

const REPEAT_LOCK_TITLES = {
  not_exported: "Import this layer first",
  instance:
    "An instance uses the import of its main component. Change the repeat there.",
};

// Static markup; never mixed with text that comes from the document. The shapes differ, so that a
// status can be told without its colour.
const STATUS_ICONS: Record<MotionRowStatus, string> = {
  ok: '<svg viewBox="0 0 16 16" fill="none" aria-hidden="true"><circle cx="8" cy="8" r="6.2" stroke="currentColor" stroke-width="1.3"/><path d="m5.2 8.2 2 2 3.7-4" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  stale:
    '<svg viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M13.2 8A5.2 5.2 0 1 1 11 3.8" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/><path d="M11.2 1.6v2.6H8.6" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/><path d="M8 5.4V8l1.8 1.2" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  not_exported:
    '<svg viewBox="0 0 16 16" fill="none" aria-hidden="true"><circle cx="8" cy="8" r="6.2" stroke="currentColor" stroke-width="1.3" stroke-dasharray="2.4 2.2"/><path d="M8 5v4.2M6.2 7.6 8 9.4l1.8-1.8" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  issue:
    '<svg viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M8 2.2 14.3 13.5H1.7L8 2.2Z" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/><path d="M8 6.4v3.4" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/><circle cx="8" cy="11.6" r="0.8" fill="currentColor"/></svg>',
  dropped:
    '<svg viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M5.4 1.8h5.2l3.6 3.6v5.2l-3.6 3.6H5.4l-3.6-3.6V5.4l3.6-3.6Z" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/><path d="m5.8 5.8 4.4 4.4m0-4.4-4.4 4.4" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>',
};

const CHEVRON_ICON =
  '<svg class="motion-chevron" viewBox="0 0 12 12" aria-hidden="true"><path d="M4.2 2.4 7.8 6l-3.6 3.6" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';

function groupKey(group: MotionInventoryGroup): string {
  return `${group.pageIndex}:${group.id}`;
}

function plural(count: number, singular: string): string {
  return `${count} ${singular}${count === 1 ? "" : "s"}`;
}

function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const created = document.createElement(tag);
  created.className = className;
  if (text !== undefined) created.textContent = text;
  return created;
}

/**
 * The Motion list: every layer of the document that has Figma Motion keyframes or an import, with
 * what was imported for it and the repeat of that import.
 *
 * The list shows; it does not edit Motion. The only things that can be changed here are the repeat
 * of one layer's import, and whether a layer has an import at all (Clear).
 *
 * Emits:
 * - `focus-node` (nodeId: string): select this layer on the canvas.
 * - `set-repeat` ({ nodeId, repeat }): set the repeat of this layer's import.
 * - `clear-row` (nodeId: string): remove the import of this layer.
 * - `reimport-row` (nodeId: string): import the Motion keyframes of this layer.
 * - `refresh`: read the document again.
 */
export class MotionList extends EventEmitter {
  private container: HTMLElement | null;
  private searchInput: HTMLInputElement | null;
  private staleBanner: HTMLElement | null;
  private summary: HTMLElement | null;
  private filterButtons: Record<MotionListFilter, HTMLElement | null>;

  private inventory: MotionInventory | null = null;
  private filter: MotionListFilter = "all";
  private query = "";
  /** Whether a group is expanded, once that is decided (by default or by the designer). */
  private expanded = new Map<string, boolean>();
  /** Groups for which "Show all" was pressed. */
  private uncapped = new Set<string>();
  private selected = new Set<string>();
  /** The row whose Clear button waits for its second click. */
  private confirmingClear: string | null = null;
  private confirmTimer: ReturnType<typeof setTimeout> | null = null;
  /** Rows whose repeat was sent to the plugin and not yet answered. */
  private savingRepeat = new Set<string>();
  /** Rows whose re-import was sent to the plugin and not yet answered. */
  private reimportingRows = new Set<string>();
  private lastRenderMs = 0;

  constructor() {
    super();
    this.container = document.getElementById("motion-list");
    this.searchInput = document.getElementById(
      "motion-search",
    ) as HTMLInputElement | null;
    this.staleBanner = document.getElementById("motion-list-stale");
    this.summary = document.getElementById("motion-list-summary");
    this.filterButtons = {
      all: document.getElementById(FILTER_BUTTON_IDS.all),
      issues: document.getElementById(FILTER_BUTTON_IDS.issues),
      not_exported: document.getElementById(FILTER_BUTTON_IDS.not_exported),
    };

    for (const filter of FILTERS) {
      const button = this.filterButtons[filter];
      if (button) button.onclick = () => this.setFilter(filter);
    }
    if (this.searchInput) {
      this.searchInput.oninput = () => {
        this.query = (this.searchInput?.value ?? "").trim().toLowerCase();
        this.render();
      };
    }
    const refresh = document.getElementById("motion-refresh-button");
    if (refresh) refresh.onclick = () => this.emit("refresh");

    this.render();
  }

  /** Replaces the list. Collapsed groups, the filter and the search text are kept. */
  public setInventory(inventory: MotionInventory): void {
    this.inventory = inventory;
    this.savingRepeat.clear();
    this.reimportingRows.clear();
    this.cancelClearConfirm();
    const collapse =
      countMotionInventoryRows(inventory) > MOTION_LIST_COLLAPSE_ABOVE_ROWS;
    const known = new Set<string>();
    for (const group of inventory.groups) {
      const key = groupKey(group);
      known.add(key);
      if (!this.expanded.has(key)) {
        this.expanded.set(
          key,
          !collapse || group.rows.some((row) => this.selected.has(row.nodeId)),
        );
      }
    }
    for (const key of [...this.expanded.keys()]) {
      if (!known.has(key)) this.expanded.delete(key);
    }
    for (const key of [...this.uncapped]) {
      if (!known.has(key)) this.uncapped.delete(key);
    }
    this.setStale(false);
    this.render();
  }

  public getInventory(): MotionInventory | null {
    return this.inventory;
  }

  /**
   * Replaces one row after an edit of it; `row` is `null` when the layer has nothing left to
   * list. A row that the importer drops stays marked as dropped while it has an import, because
   * the limit depends on the other layers of the group.
   *
   * Returns true when the counts of the group may have changed what the importer drops, so that
   * the document should be read again.
   */
  public applyRowUpdate(
    nodeId: string,
    row: MotionInventoryRow | null,
  ): boolean {
    this.savingRepeat.delete(nodeId);
    this.reimportingRows.delete(nodeId);
    if (this.confirmingClear === nodeId) this.cancelClearConfirm();
    const inventory = this.inventory;
    if (!inventory) return false;
    let needsRefresh = false;
    for (const group of inventory.groups) {
      const index = group.rows.findIndex((r) => r.nodeId === nodeId);
      if (index < 0) continue;
      const old = group.rows[index];
      let next = row;
      if (next && next.exported && old.status === "dropped") {
        const limit = old.findings.find((f) => f.kind === "over_node_limit");
        if (limit) {
          const findings: MotionRowFinding[] = sortMotionRowFindings([
            limit,
            ...next.findings,
          ]);
          next = {
            ...next,
            findings,
            status: motionRowStatusFromFindings(findings),
          };
        }
      }
      const wasCounted = old.exported;
      const isCounted = next !== null && next.exported;
      if (wasCounted && !isCounted) {
        if (old.hidden) {
          group.hiddenExportCount = Math.max(0, group.hiddenExportCount - 1);
        } else {
          group.exportCount = Math.max(0, group.exportCount - 1);
        }
        // Which layers the importer drops depends on how many have an import.
        needsRefresh = group.overLimit;
      } else if (!wasCounted && isCounted && next) {
        if (next.hidden) {
          group.hiddenExportCount += 1;
        } else {
          group.exportCount += 1;
        }
        needsRefresh = group.overLimit || group.exportCount > inventory.limit;
      } else if (
        wasCounted &&
        isCounted &&
        next &&
        old.hidden !== next.hidden
      ) {
        if (old.hidden) {
          group.hiddenExportCount = Math.max(0, group.hiddenExportCount - 1);
          group.exportCount += 1;
        } else {
          group.exportCount = Math.max(0, group.exportCount - 1);
          group.hiddenExportCount += 1;
        }
        needsRefresh = group.overLimit;
      }
      if (next) {
        group.rows[index] = next;
      } else {
        group.rows.splice(index, 1);
      }
      this.renderToolbar();
      if (
        group.rows.length === 0 &&
        group.exportCount === 0 &&
        group.hiddenExportCount === 0
      ) {
        // Nothing of this group is left to show.
        inventory.groups.splice(inventory.groups.indexOf(group), 1);
        this.render();
      } else if (!this.redrawGroup(group)) {
        this.render();
      }
      return needsRefresh;
    }
    return needsRefresh;
  }

  /** Marks the rows of the layers that are selected on the canvas and shows the first one. */
  public setSelection(nodeIds: readonly string[]): void {
    const next = new Set(nodeIds);
    const changed =
      next.size !== this.selected.size ||
      [...next].some((id) => !this.selected.has(id));
    this.selected = next;
    if (!changed) return;
    const first = this.findFirstSelected();
    if (first && this.expanded.get(groupKey(first.group)) === false) {
      this.expanded.set(groupKey(first.group), true);
      if (!this.redrawGroup(first.group)) this.render();
    }
    this.markSelectedRows();
    if (first && this.container) {
      const rowElement = this.findRowElement(first.row.nodeId);
      if (rowElement && typeof rowElement.scrollIntoView === "function") {
        rowElement.scrollIntoView({ block: "nearest" });
      }
    }
  }

  /** Shows or hides the note that the document changed after the list was built. */
  public setStale(stale: boolean): void {
    if (this.staleBanner) this.staleBanner.hidden = !stale;
  }

  public setFilter(filter: MotionListFilter): void {
    this.filter = filter;
    this.render();
  }

  public getFilter(): MotionListFilter {
    return this.filter;
  }

  /** Time the last rendering of the list took, in milliseconds. */
  public getLastRenderMs(): number {
    return this.lastRenderMs;
  }

  private findFirstSelected(): {
    group: MotionInventoryGroup;
    row: MotionInventoryRow;
  } | null {
    if (!this.inventory || this.selected.size === 0) return null;
    for (const group of this.inventory.groups) {
      for (const row of group.rows) {
        if (this.selected.has(row.nodeId)) return { group, row };
      }
    }
    return null;
  }

  private findRowElement(nodeId: string): HTMLElement | null {
    if (!this.container) return null;
    for (const row of Array.from(
      this.container.querySelectorAll<HTMLElement>(".motion-row"),
    )) {
      if (row.dataset.nodeId === nodeId) return row;
    }
    return null;
  }

  private matches(row: MotionInventoryRow): boolean {
    if (
      this.filter === "issues" &&
      (row.status === "ok" || row.status === "not_exported")
    ) {
      return false;
    }
    if (this.filter === "not_exported" && row.status !== "not_exported") {
      return false;
    }
    return (
      this.query.length === 0 || row.name.toLowerCase().includes(this.query)
    );
  }

  private isFiltering(): boolean {
    return this.filter !== "all" || this.query.length > 0;
  }

  private cancelClearConfirm(): void {
    this.confirmingClear = null;
    if (this.confirmTimer !== null) {
      clearTimeout(this.confirmTimer);
      this.confirmTimer = null;
    }
  }

  /** Releases pending timers held by this list instance. */
  public dispose(): void {
    this.cancelClearConfirm();
  }

  /** Where the keyboard focus is inside the list, so that it survives a rendering. */
  private focusedControl():
    | { kind: "row"; nodeId: string; role: string }
    | { kind: "group-toggle"; groupKey: string }
    | { kind: "show-all"; groupKey: string }
    | null {
    const active = document.activeElement as HTMLElement | null;
    if (!active || !this.container || !this.container.contains(active)) {
      return null;
    }
    if (active.classList.contains("motion-group-toggle")) {
      const section = active.closest<HTMLElement>(".motion-group");
      if (section?.dataset.groupKey) {
        return { kind: "group-toggle", groupKey: section.dataset.groupKey };
      }
      return null;
    }
    if (active.classList.contains("motion-show-all")) {
      const section = active.closest<HTMLElement>(".motion-group");
      if (section?.dataset.groupKey) {
        return { kind: "show-all", groupKey: section.dataset.groupKey };
      }
      return null;
    }
    const row = active.closest<HTMLElement>(".motion-row");
    const role = active.dataset.role;
    if (!row || !row.dataset.nodeId || !role) return null;
    return { kind: "row", nodeId: row.dataset.nodeId, role };
  }

  private restoreFocus(
    focused:
      | { kind: "row"; nodeId: string; role: string }
      | { kind: "group-toggle"; groupKey: string }
      | { kind: "show-all"; groupKey: string }
      | null,
  ) {
    if (!focused || !this.container) return;
    if (focused.kind === "group-toggle") {
      const section = Array.from(
        this.container.querySelectorAll<HTMLElement>(".motion-group"),
      ).find((candidate) => candidate.dataset.groupKey === focused.groupKey);
      section?.querySelector<HTMLElement>(".motion-group-toggle")?.focus();
      return;
    }
    if (focused.kind === "show-all") {
      const section = Array.from(
        this.container.querySelectorAll<HTMLElement>(".motion-group"),
      ).find((candidate) => candidate.dataset.groupKey === focused.groupKey);
      if (!section) return;
      const rows = section.querySelectorAll<HTMLElement>(
        ".motion-row .motion-row-name-button",
      );
      const target =
        rows[MOTION_LIST_MAX_ROWS_PER_GROUP] ??
        section.querySelector<HTMLElement>(".motion-group-toggle");
      target?.focus();
      return;
    }
    const row = this.findRowElement(focused.nodeId);
    const control = row
      ? Array.from(row.querySelectorAll<HTMLElement>("[data-role]")).find(
          (candidate) => candidate.dataset.role === focused.role,
        )
      : undefined;
    control?.focus();
  }

  /** Draws the row of a layer again, by drawing its group or, failing that, the whole list. */
  private redrawRow(nodeId: string): void {
    const group = this.inventory?.groups.find((candidate) =>
      candidate.rows.some((row) => row.nodeId === nodeId),
    );
    if (!group || !this.redrawGroup(group)) this.render();
  }

  /** Sets the selection marks on the rows that are on screen, without drawing them again. */
  private markSelectedRows(): void {
    if (!this.container) return;
    for (const row of Array.from(
      this.container.querySelectorAll<HTMLElement>(".motion-row"),
    )) {
      const selected = this.selected.has(row.dataset.nodeId ?? "");
      row.dataset.selected = selected ? "true" : "false";
      if (selected) {
        row.setAttribute("aria-current", "true");
      } else {
        row.removeAttribute("aria-current");
      }
    }
  }

  /**
   * Draws one group again in place, which keeps an edit of one row cheap in a long list. Returns
   * false when the whole list has to be drawn instead: while a filter is on (the group may have
   * to appear or go away), or when the group is not on screen.
   */
  private redrawGroup(group: MotionInventoryGroup): boolean {
    const container = this.container;
    const inventory = this.inventory;
    if (!container || !inventory || this.isFiltering()) return false;
    const key = groupKey(group);
    const current = Array.from(
      container.querySelectorAll<HTMLElement>(".motion-group"),
    ).find((section) => section.dataset.groupKey === key);
    if (!current) return false;
    const started =
      typeof performance !== "undefined" ? performance.now() : Date.now();
    const focused = this.focusedControl();
    current.replaceWith(
      this.renderGroup(
        group,
        inventory.groups.indexOf(group),
        group.rows,
        inventory.limit,
      ),
    );
    this.restoreFocus(focused);
    const finished =
      typeof performance !== "undefined" ? performance.now() : Date.now();
    this.lastRenderMs = finished - started;
    container.dataset.renderMs = this.lastRenderMs.toFixed(1);
    return true;
  }

  private render(): void {
    const started =
      typeof performance !== "undefined" ? performance.now() : Date.now();
    this.renderToolbar();
    const container = this.container;
    if (!container) return;
    const focused = this.focusedControl();
    const scrollTop = container.scrollTop;
    container.textContent = "";

    const inventory = this.inventory;
    if (!inventory) {
      container.appendChild(
        element("p", "motion-list-message", "Reading the document\u2026"),
      );
    } else if (inventory.groups.length === 0) {
      container.appendChild(element("p", "motion-list-message", EMPTY_TEXT));
    } else {
      this.renderGroups(container, inventory);
    }
    if (inventory) this.renderNotes(container, inventory);

    container.scrollTop = scrollTop;
    this.restoreFocus(focused);
    const finished =
      typeof performance !== "undefined" ? performance.now() : Date.now();
    this.lastRenderMs = finished - started;
    container.dataset.renderMs = this.lastRenderMs.toFixed(1);
  }

  private renderToolbar(): void {
    const rows = this.inventory
      ? this.inventory.groups.flatMap((group) => group.rows)
      : [];
    const counts: Record<MotionListFilter, number> = {
      all: rows.length,
      issues: rows.filter(
        (row) => row.status !== "ok" && row.status !== "not_exported",
      ).length,
      not_exported: rows.filter((row) => row.status === "not_exported").length,
    };
    for (const filter of FILTERS) {
      const button = this.filterButtons[filter];
      if (!button) continue;
      button.setAttribute(
        "aria-pressed",
        filter === this.filter ? "true" : "false",
      );
      const count = button.querySelector(".motion-filter-count");
      if (count) count.textContent = String(counts[filter]);
    }
    if (this.summary) {
      const imported = rows.filter((row) => row.exported).length;
      this.summary.textContent = this.inventory
        ? `${imported} of ${rows.length} imported`
        : "";
    }
  }

  private renderGroups(container: HTMLElement, inventory: MotionInventory) {
    const filtering = this.isFiltering();
    let shownGroups = 0;
    let lastPage: number | null = null;

    const head = element("div", "motion-list-head");
    head.setAttribute("aria-hidden", "true");
    for (const [className, label] of [
      ["motion-row-status", ""],
      ["motion-row-name", "Layer"],
      ["motion-row-props", "Properties"],
      ["motion-row-length", ""],
      ["motion-row-repeat", "Repeat"],
      ["motion-row-actions", ""],
    ]) {
      head.appendChild(element("span", className, label));
    }
    container.appendChild(head);

    inventory.groups.forEach((group, groupIndex) => {
      const visibleRows = group.rows.filter((row) => this.matches(row));
      if (filtering && visibleRows.length === 0) return;
      shownGroups += 1;
      if (group.pageIndex !== lastPage) {
        lastPage = group.pageIndex;
        const page = element(
          "h3",
          "motion-page",
          group.pageName || `Page ${group.pageIndex + 1}`,
        );
        page.title = "Page";
        container.appendChild(page);
      }
      container.appendChild(
        this.renderGroup(group, groupIndex, visibleRows, inventory.limit),
      );
    });

    if (shownGroups === 0) {
      const message = element(
        "p",
        "motion-list-message",
        "No layer matches the filter. ",
      );
      const reset = element("button", "motion-link", "Show all layers");
      reset.onclick = () => {
        this.query = "";
        if (this.searchInput) this.searchInput.value = "";
        this.setFilter("all");
      };
      message.appendChild(reset);
      container.appendChild(message);
    }
  }

  private renderGroup(
    group: MotionInventoryGroup,
    groupIndex: number,
    visibleRows: MotionInventoryRow[],
    limit: number,
  ): HTMLElement {
    const key = groupKey(group);
    const filtering = this.isFiltering();
    // While a filter is on, every group with a match is open.
    const expanded = filtering || this.expanded.get(key) !== false;
    const section = element("section", "motion-group");
    section.dataset.groupKey = key;
    section.dataset.overLimit = group.overLimit ? "true" : "false";

    const header = element("div", "motion-group-header");
    const bodyId = `motion-group-body-${groupIndex}`;
    const toggle = element("button", "motion-group-toggle");
    toggle.innerHTML = CHEVRON_ICON;
    toggle.setAttribute("aria-expanded", expanded ? "true" : "false");
    toggle.setAttribute("aria-controls", bodyId);
    toggle.title = expanded ? "Collapse" : "Expand";
    toggle.disabled = filtering;
    toggle.appendChild(
      element(
        "span",
        "motion-group-name",
        group.id === "" ? "Layers outside frames" : group.name || "(unnamed)",
      ),
    );
    if (group.id !== "") {
      toggle.appendChild(
        element(
          "span",
          "motion-group-kind",
          group.kind === "variant" ? "variant" : "frame",
        ),
      );
    }
    toggle.onclick = () => {
      this.expanded.set(key, !expanded);
      if (!this.redrawGroup(group)) this.render();
    };
    header.appendChild(toggle);

    const matching =
      filtering && visibleRows.length !== group.rows.length
        ? `${visibleRows.length} of ${plural(group.rows.length, "layer")} shown`
        : plural(group.rows.length, "layer");
    header.appendChild(element("span", "motion-group-rows", matching));

    const dropped = group.rows.filter((row) => row.status === "dropped").length;
    const count = element(
      "span",
      "motion-group-count",
      `${motionGroupCountLabel(group, limit)}${group.overLimit ? " \u2014 over the limit" : ""}`,
    );
    count.dataset.over = group.overLimit ? "true" : "false";
    count.title = group.overLimit
      ? `DesignCompose imports at most ${limit} animated layers per variant or top-level frame. The layers marked "Over limit" are dropped${dropped > 0 ? ` (${dropped} listed here)` : ""}. Remove Motion from some layers or split this ${group.kind}.`
      : `DesignCompose imports at most ${limit} animated layers per variant or top-level frame.`;
    header.appendChild(count);
    section.appendChild(header);

    if (!expanded) return section;

    const body = element("div", "motion-group-body");
    body.id = bodyId;
    body.setAttribute("role", "list");
    const capped =
      !this.uncapped.has(key) &&
      visibleRows.length > MOTION_LIST_MAX_ROWS_PER_GROUP;
    const rows = capped
      ? visibleRows.slice(0, MOTION_LIST_MAX_ROWS_PER_GROUP)
      : visibleRows;
    for (const row of rows) {
      body.appendChild(this.renderRow(row));
    }
    if (capped) {
      const more = element(
        "button",
        "motion-show-all",
        `Show all ${visibleRows.length} layers`,
      );
      more.title = `Only the first ${MOTION_LIST_MAX_ROWS_PER_GROUP} are shown`;
      more.onclick = () => {
        this.uncapped.add(key);
        if (!this.redrawGroup(group)) this.render();
      };
      body.appendChild(more);
    }
    if (group.instanceExportCount > 0) {
      body.appendChild(
        element(
          "p",
          "motion-group-note",
          `${plural(group.instanceExportCount, "counted layer")} ${group.instanceExportCount === 1 ? "is" : "are"} inside instances and not listed. They use the import of their main component.`,
        ),
      );
    }
    if (group.rows.length === 0 && group.instanceExportCount === 0) {
      const message =
        group.hiddenExportCount > 0
          ? `${plural(group.hiddenExportCount, "hidden imported layer")} ${group.hiddenExportCount === 1 ? "is" : "are"} inside instances and not listed. They use the import of their main component.`
          : "The imported layers of this group cannot be listed.";
      body.appendChild(element("p", "motion-group-note", message));
    }
    section.appendChild(body);
    return section;
  }

  private renderRow(row: MotionInventoryRow): HTMLElement {
    const item = element("div", "motion-row");
    item.setAttribute("role", "listitem");
    item.dataset.nodeId = row.nodeId;
    item.dataset.status = row.status;
    const selected = this.selected.has(row.nodeId);
    item.dataset.selected = selected ? "true" : "false";
    if (selected) item.setAttribute("aria-current", "true");

    const statusLabel = motionRowStatusLabel(row);
    const status = element("span", "motion-row-status");
    status.innerHTML = STATUS_ICONS[row.status];
    status.title = describeMotionRowStatus(row);
    status.appendChild(element("span", "motion-row-status-label", statusLabel));
    item.appendChild(status);

    const nameCell = element("span", "motion-row-name");
    const name = element(
      "button",
      "motion-row-name-button",
      row.name || "(unnamed)",
    );
    name.dataset.role = "name";
    name.title = "Select this layer in Figma";
    name.onclick = (e: MouseEvent) => {
      e.stopPropagation();
      this.emit("focus-node", row.nodeId);
    };
    nameCell.appendChild(name);
    if (row.hidden) {
      const hidden = element("span", "motion-tag", "hidden");
      hidden.title =
        "This layer is hidden. DesignCompose does not import hidden layers unless it is told to.";
      nameCell.appendChild(hidden);
    }
    item.appendChild(nameCell);

    const props = element("span", "motion-row-props");
    for (const key of row.properties) {
      props.appendChild(
        element("span", "motion-chip", motionPropertyLabel(key)),
      );
    }
    if (row.skippedTrackCount > 0) {
      const skipped = element(
        "span",
        "motion-chip motion-chip-muted",
        `+${row.skippedTrackCount} not imported`,
      );
      skipped.title =
        "Motion tracks of this layer that are not imported, or only partly. See the Motion issues.";
      props.appendChild(skipped);
    }
    if (row.properties.length === 0 && row.skippedTrackCount === 0) {
      props.appendChild(element("span", "motion-row-none", "\u2014"));
    }
    item.appendChild(props);

    const length = element(
      "span",
      row.durationMs === null
        ? "motion-row-length motion-row-none"
        : "motion-row-length",
      formatMotionDuration(row.durationMs),
    );
    length.title = row.exported
      ? "Length of one cycle of the imported animation"
      : "Length of one cycle that Import Motion would write";
    item.appendChild(length);

    item.appendChild(this.renderRepeat(row));
    item.appendChild(this.renderActions(row));

    // A click on the row, outside its controls, selects the layer.
    item.onclick = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && target.closest("select, button")) return;
      this.emit("focus-node", row.nodeId);
    };
    return item;
  }

  private renderRepeat(row: MotionInventoryRow): HTMLElement {
    const cell = element("span", "motion-row-repeat");
    if (row.repeatLock || row.repeat === null) {
      const none = element(
        "span",
        "motion-row-none",
        row.repeat === null ? "\u2014" : motionRepeatLabel(row),
      );
      none.title = row.repeatLock
        ? REPEAT_LOCK_TITLES[row.repeatLock]
        : REPEAT_LOCK_TITLES.not_exported;
      cell.appendChild(none);
      return cell;
    }

    const select = element("select", "motion-repeat-select");
    select.dataset.role = "repeat";
    select.setAttribute("aria-label", `Repeat of ${row.name}`);
    select.title =
      "How the imported animation of this layer repeats. Applies to all its properties together. Changing it writes only this layer.";
    const options: Array<[string, string]> = [
      ["loop", "Loop"],
      ["once", "Once"],
    ];
    if (row.repeat !== "loop" && row.repeat !== "once") {
      // A stored value that the list cannot write: shown, and kept until another one is chosen.
      options.push([row.repeat, motionRepeatLabel(row)]);
    }
    for (const [value, label] of options) {
      const option = document.createElement("option");
      option.value = value;
      option.textContent = label;
      if (value !== "loop" && value !== "once") option.disabled = true;
      select.appendChild(option);
    }
    select.value = row.repeat;
    select.disabled = this.savingRepeat.has(row.nodeId);
    select.onclick = (e: MouseEvent) => e.stopPropagation();
    select.onchange = () => {
      const repeat = select.value;
      if (repeat !== "loop" && repeat !== "once") return;
      this.savingRepeat.add(row.nodeId);
      select.disabled = true;
      const choice: MotionRepeatChoice = repeat;
      this.emit("set-repeat", { nodeId: row.nodeId, repeat: choice });
    };
    cell.appendChild(select);
    return cell;
  }

  private renderActions(row: MotionInventoryRow): HTMLElement {
    const cell = element("span", "motion-row-actions");
    if (!row.exported) {
      if (row.status === "not_exported" && row.repeatLock !== "instance") {
        const pending = this.reimportingRows.has(row.nodeId);
        const reimport = element(
          "button",
          "motion-row-reimport",
          pending ? "Importing\u2026" : "Re-import",
        );
        reimport.dataset.role = "reimport";
        reimport.disabled = pending;
        reimport.title = "Import the Figma Motion keyframes of this layer";
        reimport.setAttribute(
          "aria-label",
          `Re-import Motion for ${row.name}`,
        );
        reimport.onclick = (e: MouseEvent) => {
          e.stopPropagation();
          if (this.reimportingRows.has(row.nodeId)) return;
          this.reimportingRows.add(row.nodeId);
          this.emit("reimport-row", row.nodeId);
          this.redrawRow(row.nodeId);
        };
        cell.appendChild(reimport);
      }
      return cell;
    }
    const confirming = this.confirmingClear === row.nodeId;
    const clear = element("button", "motion-row-clear");
    if (confirming) {
      clear.textContent = "Remove?";
    } else {
      clear.innerHTML =
        '<svg width="11" height="11" viewBox="0 0 12 12" fill="none" aria-hidden="true">' +
        '<path d="M2.6 2.6 9.4 9.4M9.4 2.6 2.6 9.4" stroke="currentColor" stroke-width="1.35" stroke-linecap="round"/>' +
        "</svg>";
    }
    clear.dataset.role = "clear";
    clear.dataset.confirm = confirming ? "true" : "false";
    clear.title = confirming
      ? "Press again to remove what was imported for this layer"
      : "Remove what was imported for this layer. The Motion keyframes in Figma stay.";
    clear.setAttribute(
      "aria-label",
      confirming
        ? `Confirm: remove the import of ${row.name}`
        : `Clear the import of ${row.name}`,
    );
    clear.onclick = (e: MouseEvent) => {
      e.stopPropagation();
      if (this.confirmingClear === row.nodeId) {
        this.cancelClearConfirm();
        this.emit("clear-row", row.nodeId);
        this.redrawRow(row.nodeId);
        return;
      }
      const previous = this.confirmingClear;
      this.cancelClearConfirm();
      if (previous !== null) this.redrawRow(previous);
      this.confirmingClear = row.nodeId;
      this.confirmTimer = setTimeout(() => {
        this.confirmTimer = null;
        if (this.confirmingClear === row.nodeId) {
          this.confirmingClear = null;
          this.redrawRow(row.nodeId);
        }
      }, CLEAR_CONFIRM_MS);
      this.redrawRow(row.nodeId);
    };
    cell.appendChild(clear);
    return cell;
  }

  private renderNotes(container: HTMLElement, inventory: MotionInventory) {
    if (inventory.truncated) {
      container.appendChild(
        element(
          "p",
          "motion-list-note",
          `The list stops after ${inventory.nodesVisited} layers of the document. Layers beyond that are not listed or checked; Import Motion still imports them.`,
        ),
      );
    }
    if (!inventory.allPagesLoaded) {
      container.appendChild(
        element(
          "p",
          "motion-list-note",
          "Only the current page is listed, because the other pages could not be loaded.",
        ),
      );
    }
  }
}
