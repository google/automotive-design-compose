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

// The messages between the plugin UI and the plugin main thread for the tabs and the Motion list:
// MotionTab with the real tab bar, issues panel, Motion list and control panel on the markup of
// src/ui.html.

import * as fs from "fs";
import * as path from "path";

import {
  MotionInventory,
  MotionInventoryRow,
} from "../../src/plugin/motion_inventory";
import { MotionIssue } from "../../src/plugin/motion_issues";
import { PlaybackController } from "../../src/timeline/PlaybackController";
import { ControlPanel } from "../../src/ui/ControlPanel";
import { MotionIssuesPanel } from "../../src/ui/MotionIssuesPanel";
import { MotionList } from "../../src/ui/MotionList";
import { MotionTab, PluginMessage } from "../../src/ui/MotionTab";
import { TabBar } from "../../src/ui/TabBar";

jest.mock("../../src/timeline/PlaybackController");

const UI_HTML = fs.readFileSync(
  path.join(__dirname, "..", "..", "src", "ui.html"),
  "utf-8",
);

function row(
  nodeId: string,
  name: string,
  overrides: Partial<MotionInventoryRow> = {},
): MotionInventoryRow {
  return {
    nodeId,
    name,
    status: "ok",
    findings: [],
    properties: ["opacity"],
    skippedTrackCount: 0,
    durationMs: 1000,
    exported: true,
    repeat: "loop",
    hidden: false,
    ...overrides,
  };
}

function inventory(overLimit = false): MotionInventory {
  return {
    groups: [
      {
        id: "1:1",
        pageIndex: 0,
        pageName: "Page 1",
        name: "Screen",
        kind: "frame",
        exportCount: overLimit ? 65 : 2,
        hiddenExportCount: 0,
        instanceExportCount: 0,
        overLimit,
        rows: [
          row("1:2", "Needle", {
            status: "stale",
            findings: [{ kind: "stale", message: "stale", hint: "import" }],
          }),
          row("1:3", "Glow"),
        ],
      },
    ],
    limit: 64,
    truncated: false,
    nodesVisited: 3,
    allPagesLoaded: true,
  };
}

const STALE_ISSUE: MotionIssue = {
  severity: "warning",
  code: "stale",
  nodeId: "1:2",
  nodeName: "Needle",
  message: "stale",
};
const OTHER_ISSUE: MotionIssue = {
  severity: "warning",
  code: "not_exported",
  nodeId: "9:9",
  nodeName: "Other",
  message: "not exported",
};

function el(id: string): HTMLElement {
  return document.getElementById(id)!;
}

describe("MotionTab: tabs and Motion list messages", () => {
  let sent: PluginMessage[];
  let motionTab: MotionTab;

  /** Delivers a message of the plugin main thread to the UI. */
  function receive(message: PluginMessage) {
    expect(motionTab.handleMessage(message)).toBe(true);
  }

  function sentOfType(type: string) {
    return sent.filter((message) => message.type === type);
  }

  beforeEach(() => {
    document.documentElement.innerHTML = UI_HTML;
    sent = [];
    const MockPlaybackController = PlaybackController as jest.MockedClass<
      typeof PlaybackController
    >;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const playbackController = new MockPlaybackController({} as any);
    playbackController.on = jest.fn();
    motionTab = new MotionTab({
      tabBar: new TabBar(),
      issuesPanel: new MotionIssuesPanel(),
      list: new MotionList(),
      controls: new ControlPanel(playbackController),
      post: (message) => sent.push(message),
    });
    receive({ type: "init", activeTab: "transitions" });
    receive({
      type: "motion-inventory",
      inventory: inventory(),
      summary: "Motion check: 1 out of date (Needle)",
      issues: [STALE_ISSUE, OTHER_ISSUE],
      source: "check",
    });
  });

  it("leaves messages that are not about the tabs or Motion to others", () => {
    expect(motionTab.handleMessage({ type: "update" })).toBe(false);
    expect(motionTab.handleMessage({ type: "clear-timeline" })).toBe(false);
    expect(sent).toEqual([]);
  });

  it("shows the tab that the main thread remembered, without echoing it back", () => {
    receive({ type: "init", activeTab: "motion" });

    expect(el("panel-motion").hidden).toBe(false);
    expect(el("panel-transitions").hidden).toBe(true);
    expect(sentOfType("set-active-tab")).toEqual([]);
  });

  it("tells the main thread which tab the designer chose", () => {
    el("tab-motion").click();
    el("tab-transitions").click();

    expect(sentOfType("set-active-tab")).toEqual([
      { type: "set-active-tab", tab: "motion" },
      { type: "set-active-tab", tab: "transitions" },
    ]);
  });

  it("shows the list, the status line and the issues of one message together", () => {
    expect(el("motion-status").textContent).toBe(
      "Motion check: 1 out of date (Needle)",
    );
    expect(el("motion-issues-count").textContent).toBe("2");
    expect(el("tab-motion-badge").textContent).toBe("2");
    expect(el("tab-motion-badge").hidden).toBe(false);
    expect(document.querySelectorAll(".motion-row")).toHaveLength(2);
  });

  it("opens the Motion tab and the issues panel for the toast button", () => {
    receive({ type: "motion-show-issues" });

    expect(el("panel-motion").hidden).toBe(false);
    expect(el("motion-issues-panel").hidden).toBe(false);

    el("tab-transitions").click();

    expect(el("motion-issues-panel").hidden).toBe(true);
  });

  it("sends the repeat of one row with the id of its layer", () => {
    const select = document.querySelector<HTMLSelectElement>(
      '.motion-row[data-node-id="1:3"] .motion-repeat-select',
    )!;
    select.value = "once";
    select.dispatchEvent(new Event("change"));

    expect(sent).toEqual([
      { type: "set-motion-repeat", nodeId: "1:3", repeat: "once" },
    ]);
  });

  it("sends a row click as a request to select that layer", () => {
    document
      .querySelector<HTMLElement>(
        '.motion-row[data-node-id="1:2"] .motion-row-name-button',
      )!
      .click();

    expect(sent).toEqual([{ type: "focus-motion-node", nodeId: "1:2" }]);
  });

  it("sends the second click on Clear with the id of its layer", () => {
    const clear = () =>
      document.querySelector<HTMLElement>(
        '.motion-row[data-node-id="1:3"] .motion-row-clear',
      )!;
    clear().click();
    expect(sent).toEqual([]);
    clear().click();

    expect(sent).toEqual([{ type: "clear-motion-row", nodeId: "1:3" }]);
  });

  it("replaces the row, the status line and the issues of the edited layer only", () => {
    receive({
      type: "motion-row-update",
      nodeId: "1:2",
      row: row("1:2", "Needle", { repeat: "once" }),
      issues: [],
      summary: "Repeat set to Once on 'Needle'",
    });

    expect(el("motion-status").textContent).toBe(
      "Repeat set to Once on 'Needle'",
    );
    // The issue of the edited layer is gone; the one of the other layer stays.
    expect(el("motion-issues-count").textContent).toBe("1");
    expect(el("motion-issues-list").textContent).toContain("Other");
    expect(el("motion-issues-list").textContent).not.toContain("Needle");
    expect(
      document.querySelector<HTMLElement>('.motion-row[data-node-id="1:2"]')!
        .dataset.status,
    ).toBe("ok");
    // No walk over the document for an edit of one row.
    expect(sentOfType("check-motion")).toEqual([]);
  });

  it("asks for a silent refresh when an import is cleared in a group over the limit", () => {
    receive({
      type: "motion-inventory",
      inventory: inventory(true),
      summary: "",
      issues: [],
      source: "check",
    });
    sent.length = 0;

    receive({
      type: "motion-row-update",
      nodeId: "1:3",
      row: null,
      issues: [],
      summary: "Cleared the import of 'Glow'",
    });

    expect(sent).toEqual([{ type: "check-motion", silent: true }]);
  });

  it("marks the selected rows and switches Clear selected off without a selection", () => {
    receive({ type: "motion-selection", count: 1, nodeIds: ["1:3"] });

    expect(
      document.querySelector<HTMLElement>('.motion-row[data-node-id="1:3"]')!
        .dataset.selected,
    ).toBe("true");
    expect((el("clear-ambient-button") as HTMLButtonElement).disabled).toBe(
      false,
    );

    receive({ type: "motion-selection", count: 0, nodeIds: [] });

    expect(document.querySelector('.motion-row[data-selected="true"]')).toBe(
      null,
    );
    expect((el("clear-ambient-button") as HTMLButtonElement).disabled).toBe(
      true,
    );
  });

  it("asks for a check with a toast from Re-check in the issues panel", () => {
    el("motion-issues-recheck").click();

    expect(sent).toEqual([{ type: "check-motion" }]);
  });

  it("sends a click on the layer of an issue as a request to select it", () => {
    el("motion-issues-button").click();
    document.querySelector<HTMLElement>(".issues-item-node")!.click();

    expect(sent).toEqual([{ type: "focus-motion-node", nodeId: "1:2" }]);
  });

  it("shows that the list may be out of date, and Refresh checks silently", () => {
    receive({ type: "motion-list-stale" });

    expect(el("motion-list-stale").hidden).toBe(false);

    el("motion-refresh-button").click();

    expect(sent).toEqual([{ type: "check-motion", silent: true }]);
  });

  it("keeps the list when only the status line is updated", () => {
    receive({
      type: "motion-status",
      summary: "Importing Motion\u2026 page 1 of 2",
    });

    expect(el("motion-status").textContent).toBe(
      "Importing Motion\u2026 page 1 of 2",
    );
    expect(document.querySelectorAll(".motion-row")).toHaveLength(2);
    expect(el("motion-issues-count").textContent).toBe("2");
  });

  it("keeps an over_node_limit error when Repeat is edited on a dropped layer", () => {
    const overLimitIssue: MotionIssue = {
      severity: "error",
      code: "over_node_limit",
      nodeId: "1:3",
      nodeName: "Glow",
      message: "Over the 64-layer limit",
    };
    const droppedRow = row("1:3", "Glow", {
      status: "dropped",
      findings: [
        {
          kind: "over_node_limit",
          message: "Over the 64-layer limit",
          hint: "Remove Motion from some layers.",
        },
      ],
    });
    const inv = inventory(true);
    inv.groups[0].rows[1] = droppedRow;
    receive({
      type: "motion-inventory",
      inventory: inv,
      summary: "",
      issues: [overLimitIssue],
      source: "check",
    });

    receive({
      type: "motion-row-update",
      nodeId: "1:3",
      row: row("1:3", "Glow", { repeat: "once" }),
      issues: [],
      summary: "Repeat set to Once on 'Glow'",
    });

    expect(
      document.querySelector<HTMLElement>('.motion-row[data-node-id="1:3"]')!
        .dataset.status,
    ).toBe("dropped");
    expect(el("motion-issues-count").textContent).toBe("1");
    expect(el("tab-motion-badge").textContent).toBe("1");
    expect(el("tab-motion-badge").dataset.level).toBe("error");
    expect(el("motion-issues-list").textContent).toContain("Glow");
  });
});
