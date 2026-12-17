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
  describeMotionIssueCounts,
  MotionIssueCounts,
} from "../plugin/motion_issues";
import { isPluginTab, PLUGIN_TABS, PluginTab } from "../plugin/plugin_tabs";

/**
 * The two tabs of the plugin window: Transitions (the variant-transition editor) and Motion (what
 * was imported from Figma's Motion panel).
 *
 * Follows the WAI-ARIA tabs pattern: the tabs are `role="tab"` buttons in a `role="tablist"`, only
 * the selected tab is in the tab order, and the arrow keys, Home and End move between the tabs.
 *
 * Emits:
 * - `change` (tab: PluginTab): another tab was selected, by the designer or from code.
 */
export class TabBar extends EventEmitter {
  private tabs: Record<PluginTab, HTMLElement | null>;
  private panels: Record<PluginTab, HTMLElement | null>;
  private motionBadge: HTMLElement | null;
  private active: PluginTab = "transitions";

  constructor() {
    super();
    this.tabs = {
      transitions: document.getElementById("tab-transitions"),
      motion: document.getElementById("tab-motion"),
    };
    this.panels = {
      transitions: document.getElementById("panel-transitions"),
      motion: document.getElementById("panel-motion"),
    };
    this.motionBadge = document.getElementById("tab-motion-badge");

    for (const tab of PLUGIN_TABS) {
      const element = this.tabs[tab];
      if (!element) continue;
      element.addEventListener("click", () => this.select(tab));
      element.addEventListener("keydown", (e: KeyboardEvent) =>
        this.handleKey(e, tab),
      );
    }
    const switchMotionBtn = document.getElementById("empty-switch-motion-button");
    if (switchMotionBtn) {
      switchMotionBtn.addEventListener("click", () => this.select("motion"));
    }
    this.apply();
  }

  public getActive(): PluginTab {
    return this.active;
  }

  /**
   * Shows a tab. `silent` leaves out the `change` event, for a tab that the plugin main thread
   * already knows about. `focus` moves the keyboard focus to the tab.
   */
  public select(
    tab: unknown,
    options?: { silent?: boolean; focus?: boolean },
  ): void {
    if (!isPluginTab(tab)) return;
    const changed = tab !== this.active;
    this.active = tab;
    this.apply();
    if (options?.focus) this.tabs[tab]?.focus();
    if (changed && !options?.silent) this.emit("change", tab);
  }

  /** Shows the number of Motion issues on the Motion tab, coloured by the worst severity. */
  public setMotionIssueCounts(counts: MotionIssueCounts): void {
    const badge = this.motionBadge;
    if (!badge) return;
    badge.hidden = counts.total === 0;
    badge.textContent = String(counts.total);
    badge.dataset.level = counts.level;
    badge.title =
      counts.total > 0
        ? `Motion issues: ${describeMotionIssueCounts(counts)}`
        : "";
    const tab = this.tabs.motion;
    if (tab) {
      tab.setAttribute(
        "aria-label",
        counts.total > 0
          ? `Motion, ${describeMotionIssueCounts(counts)}`
          : "Motion",
      );
    }
  }

  private apply(): void {
    for (const tab of PLUGIN_TABS) {
      const selected = tab === this.active;
      const element = this.tabs[tab];
      if (element) {
        element.setAttribute("aria-selected", selected ? "true" : "false");
        element.tabIndex = selected ? 0 : -1;
      }
      const panel = this.panels[tab];
      if (panel) panel.hidden = !selected;
    }
    const transitionsActions = document.getElementById("tab-bar-transitions-actions");
    if (transitionsActions) transitionsActions.hidden = this.active !== "transitions";
    const motionActions = document.getElementById("tab-bar-motion-actions");
    if (motionActions) motionActions.hidden = this.active !== "motion";
  }

  private handleKey(e: KeyboardEvent, tab: PluginTab): void {
    const index = PLUGIN_TABS.indexOf(tab);
    let next: number;
    switch (e.key) {
      case "ArrowRight":
        next = (index + 1) % PLUGIN_TABS.length;
        break;
      case "ArrowLeft":
        next = (index + PLUGIN_TABS.length - 1) % PLUGIN_TABS.length;
        break;
      case "Home":
        next = 0;
        break;
      case "End":
        next = PLUGIN_TABS.length - 1;
        break;
      default:
        return;
    }
    e.preventDefault();
    this.select(PLUGIN_TABS[next], { focus: true });
  }
}
