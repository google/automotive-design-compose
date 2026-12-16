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
  MotionInventoryMessage,
  MotionRowUpdateMessage,
} from "../plugin/motion_inventory";
import {
  MotionIssueCounts,
  MotionStatusMessage,
  replaceMotionNodeIssues,
} from "../plugin/motion_issues";
import { MotionIssuesPanel } from "./MotionIssuesPanel";
import { MotionList } from "./MotionList";
import { TabBar } from "./TabBar";

/** The part of the control panel that the Motion tab drives. */
export interface MotionControls {
  /** Shows the one-line status of the last Motion action. */
  setMotionStatus(message: string): void;
  /** Says how many layers are selected on the canvas. */
  setMotionSelectionCount(count: number): void;
}

/** A message between the plugin UI and the plugin main thread. */
export type PluginMessage = { type: string } & Record<string, unknown>;

/**
 * Connects the parts of the Motion tab with each other and with the plugin main thread: the tab
 * bar, the status line, the issues panel and the Motion list.
 *
 * Messages to the main thread:
 * - `set-active-tab { tab }`: the designer chose a tab.
 * - `check-motion { silent? }`: read the document again; `silent` leaves out the toast.
 * - `focus-motion-node { nodeId }`: select a layer on the canvas.
 * - `set-motion-repeat { nodeId, repeat }`: set the repeat of the import of one layer.
 * - `clear-motion-row { nodeId }`: remove the import of one layer.
 * - `reimport-motion-row { nodeId }`: import the Motion keyframes of one layer.
 */
export class MotionTab {
  private tabBar: TabBar;
  private issuesPanel: MotionIssuesPanel;
  private list: MotionList;
  private controls: MotionControls;
  private post: (message: PluginMessage) => void;

  constructor(parts: {
    tabBar: TabBar;
    issuesPanel: MotionIssuesPanel;
    list: MotionList;
    controls: MotionControls;
    post: (message: PluginMessage) => void;
  }) {
    this.tabBar = parts.tabBar;
    this.issuesPanel = parts.issuesPanel;
    this.list = parts.list;
    this.controls = parts.controls;
    this.post = parts.post;

    this.tabBar.on("change", (tab: unknown) => {
      // The issues panel belongs to the Motion tab.
      if (tab !== "motion") this.issuesPanel.close();
      this.post({ type: "set-active-tab", tab });
    });
    this.issuesPanel.on("recheck", () => this.post({ type: "check-motion" }));
    this.issuesPanel.on("focus-node", (nodeId: unknown) =>
      this.post({ type: "focus-motion-node", nodeId }),
    );
    this.issuesPanel.on("counts", (counts: unknown) =>
      this.tabBar.setMotionIssueCounts(counts as MotionIssueCounts),
    );
    this.list.on("focus-node", (nodeId: unknown) =>
      this.post({ type: "focus-motion-node", nodeId }),
    );
    this.list.on("set-repeat", (change: unknown) => {
      const { nodeId, repeat } = change as { nodeId: string; repeat: string };
      this.post({ type: "set-motion-repeat", nodeId, repeat });
    });
    this.list.on("clear-row", (nodeId: unknown) =>
      this.post({ type: "clear-motion-row", nodeId }),
    );
    this.list.on("reimport-row", (nodeId: unknown) =>
      this.post({ type: "reimport-motion-row", nodeId }),
    );
    this.list.on("refresh", () => this.refresh());
  }

  /** Reads the document again for the list and the issues, without a toast. */
  private refresh(): void {
    this.post({ type: "check-motion", silent: true });
  }

  /**
   * Handles a message of the plugin main thread that is about the tabs or about Motion. Returns
   * false for any other message.
   */
  public handleMessage(message: PluginMessage): boolean {
    switch (message.type) {
      case "init": {
        // The tab that was shown the last time; the main thread already knows it.
        this.tabBar.select(message.activeTab, { silent: true });
        return true;
      }
      case "motion-status": {
        const status = message as unknown as MotionStatusMessage;
        this.controls.setMotionStatus(status.summary || "");
        if (Array.isArray(status.issues)) {
          this.issuesPanel.setIssues(status.issues, status.source);
        }
        return true;
      }
      case "motion-show-issues": {
        this.tabBar.select("motion");
        this.issuesPanel.open();
        return true;
      }
      case "motion-inventory": {
        const update = message as unknown as MotionInventoryMessage;
        this.controls.setMotionStatus(update.summary || "");
        this.issuesPanel.setIssues(update.issues, update.source);
        this.list.setInventory(update.inventory);
        return true;
      }
      case "motion-row-update": {
        const update = message as unknown as MotionRowUpdateMessage;
        this.controls.setMotionStatus(update.summary || "");
        this.issuesPanel.setIssues(
          replaceMotionNodeIssues(
            this.issuesPanel.getIssues(),
            update.nodeId,
            update.issues,
          ),
          this.issuesPanel.getSource(),
        );
        // An edit that changes what the importer drops needs the whole document read again.
        if (this.list.applyRowUpdate(update.nodeId, update.row)) {
          this.refresh();
        }
        return true;
      }
      case "motion-selection": {
        const nodeIds: unknown = message.nodeIds;
        this.list.setSelection(
          Array.isArray(nodeIds)
            ? nodeIds.filter((id): id is string => typeof id === "string")
            : [],
        );
        this.controls.setMotionSelectionCount(
          typeof message.count === "number" ? message.count : 0,
        );
        return true;
      }
      case "motion-list-stale": {
        this.list.setStale(true);
        return true;
      }
      default:
        return false;
    }
  }
}
