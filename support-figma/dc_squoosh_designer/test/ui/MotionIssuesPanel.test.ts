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

import { MotionIssue } from "../../src/plugin/motion_issues";
import { MotionIssuesPanel } from "../../src/ui/MotionIssuesPanel";

// The markup the panel expects, as in src/ui.html.
const PANEL_MARKUP = `
  <button id="motion-issues-button" data-level="none" aria-expanded="false">
    <span id="motion-issues-count">0</span>
  </button>
  <div id="motion-issues-panel" hidden>
    <span id="motion-issues-summary"></span>
    <button id="motion-issues-recheck">Re-check</button>
    <button id="motion-issues-clear">Clear</button>
    <button id="motion-issues-close">Close</button>
    <div id="motion-issues-list"></div>
  </div>
  <button id="outside">Outside</button>
`;

const ISSUES: MotionIssue[] = [
  {
    severity: "warning",
    code: "not_exported",
    nodeId: "1:2",
    nodeName: "Pulse",
    message: "Has Motion keyframes but no DesignCompose export",
    hint: "Select it and press Import Motion if it should animate.",
  },
  {
    severity: "error",
    code: "over_node_limit",
    nodeId: "1:9",
    nodeName: "L9",
    message: "Dropped at import",
    hint: "Remove Motion from some layers in this variant or split it.",
  },
  {
    severity: "warning",
    code: "unsupported_track",
    nodeId: "1:3",
    nodeName: "Glow",
    property: "effects",
    message: "Unsupported Figma Motion track 'effects' skipped",
  },
  {
    severity: "info",
    code: "check_truncated",
    message: "The check stopped after 50000 layers",
  },
];

function el(id: string): HTMLElement {
  return document.getElementById(id)!;
}

function texts(selector: string): string[] {
  return Array.from(document.querySelectorAll(selector)).map(
    (node) => node.textContent ?? "",
  );
}

describe("MotionIssuesPanel", () => {
  let panel: MotionIssuesPanel;

  beforeEach(() => {
    document.body.innerHTML = PANEL_MARKUP;
    panel = new MotionIssuesPanel();
  });

  it("starts closed, neutral and empty", () => {
    expect(panel.isOpen()).toBe(false);
    expect(el("motion-issues-button").dataset.level).toBe("none");
    expect(el("motion-issues-button").title).toBe("No Motion issues");
    expect(el("motion-issues-button").getAttribute("aria-label")).toBe(
      "No Motion issues",
    );
    expect(el("motion-issues-count").textContent).toBe("0");
    expect(texts(".issues-item")).toEqual([]);
    expect(texts(".issues-empty")).toHaveLength(1);
  });

  it("shows the count and the most severe level on the indicator", () => {
    panel.setIssues(ISSUES, "check");

    expect(el("motion-issues-count").textContent).toBe("4");
    expect(el("motion-issues-button").dataset.level).toBe("error");
    expect(el("motion-issues-button").title).toBe(
      "Motion issues: 1 error, 2 warnings, 1 note. Click to show.",
    );
    expect(el("motion-issues-summary").textContent).toBe(
      "1 error, 2 warnings, 1 note, from the last Check Motion",
    );
  });

  it("turns amber for warnings only and neutral again when cleared", () => {
    panel.setIssues([ISSUES[0]], "import");
    expect(el("motion-issues-button").dataset.level).toBe("warning");
    expect(el("motion-issues-summary").textContent).toBe(
      "1 warning, from the last Import Motion",
    );

    el("motion-issues-clear").click();

    expect(panel.getIssues()).toEqual([]);
    expect(el("motion-issues-button").dataset.level).toBe("none");
    expect(el("motion-issues-count").textContent).toBe("0");
    expect(el("motion-issues-summary").textContent).toBe("No Motion issues");
  });

  it("lists issues grouped by severity with layer, track, reason and hint", () => {
    panel.setIssues(ISSUES, "check");

    expect(texts(".issues-group-title")).toEqual([
      "Errors (1)",
      "Warnings (2)",
      "Notes (1)",
    ]);
    const items = Array.from(document.querySelectorAll(".issues-item"));
    expect(items.map((item) => (item as HTMLElement).dataset.code)).toEqual([
      "over_node_limit",
      "not_exported",
      "unsupported_track",
      "check_truncated",
    ]);
    const glow = items[2];
    expect(glow.querySelector(".issues-item-node")!.textContent).toBe("Glow");
    expect(glow.querySelector(".issues-item-property")!.textContent).toBe(
      "effects",
    );
    expect(glow.querySelector(".issues-item-message")!.textContent).toBe(
      "Unsupported Figma Motion track 'effects' skipped",
    );
    expect(glow.querySelector(".issues-item-hint")).toBeNull();
    expect(items[1].querySelector(".issues-item-hint")!.textContent).toBe(
      "Select it and press Import Motion if it should animate.",
    );
    // An issue without a layer has no layer button.
    expect(items[3].querySelector(".issues-item-node")).toBeNull();
  });

  it("shows layer names as text, never as markup", () => {
    panel.setIssues([
      {
        severity: "warning",
        code: "not_exported",
        nodeId: "9:9",
        nodeName: "<img src=x onerror=alert(1)>",
        message: "<b>bold</b>",
      },
    ]);

    expect(document.querySelector(".issues-item img")).toBeNull();
    expect(document.querySelector(".issues-item b")).toBeNull();
    expect(document.querySelector(".issues-item-node")!.textContent).toBe(
      "<img src=x onerror=alert(1)>",
    );
  });

  it("emits focus-node with the node id when a layer name is clicked", () => {
    const focus = jest.fn();
    panel.on("focus-node", focus);
    panel.setIssues(ISSUES, "check");

    (document.querySelectorAll(".issues-item-node")[1] as HTMLElement).click();

    expect(focus).toHaveBeenCalledTimes(1);
    expect(focus).toHaveBeenCalledWith("1:2");
  });

  it("emits recheck from the Re-check button", () => {
    const recheck = jest.fn();
    panel.on("recheck", recheck);

    el("motion-issues-recheck").click();

    expect(recheck).toHaveBeenCalledTimes(1);
  });

  it("toggles with the indicator button and keeps aria-expanded in sync", () => {
    el("motion-issues-button").click();
    expect(panel.isOpen()).toBe(true);
    expect(el("motion-issues-panel").hidden).toBe(false);
    expect(el("motion-issues-button").getAttribute("aria-expanded")).toBe(
      "true",
    );

    el("motion-issues-button").click();
    expect(panel.isOpen()).toBe(false);
    expect(el("motion-issues-button").getAttribute("aria-expanded")).toBe(
      "false",
    );
  });

  it("closes with the close button, Escape and a click outside", () => {
    panel.open();
    el("motion-issues-close").click();
    expect(panel.isOpen()).toBe(false);

    panel.open();
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(panel.isOpen()).toBe(false);

    panel.open();
    el("outside").dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    expect(panel.isOpen()).toBe(false);
  });

  it("stays open for clicks inside the panel", () => {
    panel.setIssues(ISSUES, "check");
    panel.open();

    el("motion-issues-list").dispatchEvent(
      new MouseEvent("mousedown", { bubbles: true }),
    );
    el("motion-issues-recheck").dispatchEvent(
      new MouseEvent("mousedown", { bubbles: true }),
    );

    expect(panel.isOpen()).toBe(true);
  });

  it("keeps the panel open when new issues arrive", () => {
    panel.open();

    panel.setIssues(ISSUES, "check");

    expect(panel.isOpen()).toBe(true);
    expect(texts(".issues-item")).toHaveLength(4);
  });

  it("does nothing without its markup", () => {
    document.body.innerHTML = "";

    const detached = new MotionIssuesPanel();
    detached.setIssues(ISSUES, "check");
    detached.open();

    expect(detached.isOpen()).toBe(false);
    expect(detached.getIssues()).toHaveLength(4);
  });
});
