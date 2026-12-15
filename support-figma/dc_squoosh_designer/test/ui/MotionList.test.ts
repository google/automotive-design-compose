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

// The Motion list, against the real markup of src/ui.html.

import * as fs from "fs";
import * as path from "path";

import {
  MotionInventory,
  MotionInventoryGroup,
  MotionInventoryRow,
  MotionRowFinding,
} from "../../src/plugin/motion_inventory";
import { MotionAuditIssueKind } from "../../src/plugin/motion_types";
import {
  MOTION_LIST_COLLAPSE_ABOVE_ROWS,
  MOTION_LIST_MAX_ROWS_PER_GROUP,
  MotionList,
} from "../../src/ui/MotionList";

const UI_HTML = fs.readFileSync(
  path.join(__dirname, "..", "..", "src", "ui.html"),
  "utf-8",
);

function finding(kind: MotionAuditIssueKind): MotionRowFinding {
  return { kind, message: `${kind} message`, hint: `${kind} hint` };
}

function makeRow(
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
    durationMs: 2200,
    exported: true,
    repeat: "loop",
    hidden: false,
    ...overrides,
  };
}

function notImported(nodeId: string, name: string): MotionInventoryRow {
  return makeRow(nodeId, name, {
    status: "not_exported",
    findings: [finding("not_exported")],
    exported: false,
    repeat: null,
    repeatLock: "not_exported",
  });
}

function makeGroup(
  id: string,
  name: string,
  rows: MotionInventoryRow[],
  overrides: Partial<MotionInventoryGroup> = {},
): MotionInventoryGroup {
  return {
    id,
    pageIndex: 0,
    pageName: "Page 1",
    name,
    kind: "variant",
    exportCount: rows.filter((row) => row.exported && !row.hidden).length,
    hiddenExportCount: rows.filter((row) => row.exported && row.hidden).length,
    instanceExportCount: 0,
    overLimit: false,
    rows,
    ...overrides,
  };
}

function makeInventory(
  groups: MotionInventoryGroup[],
  overrides: Partial<MotionInventory> = {},
): MotionInventory {
  return {
    groups,
    limit: 64,
    truncated: false,
    nodesVisited: 100,
    allPagesLoaded: true,
    ...overrides,
  };
}

/** Three groups on two pages with one row of every status. */
function mixedInventory(): MotionInventory {
  return makeInventory([
    makeGroup("1:1", "Dial / State=Drive", [
      makeRow("1:2", "Needle", {
        properties: ["rotation", "translateX"],
        durationMs: 2200,
      }),
      makeRow("1:3", "Glow", {
        status: "stale",
        findings: [finding("stale")],
        repeat: "once",
        durationMs: 1500,
      }),
      notImported("1:4", "Shimmer"),
    ]),
    makeGroup("1:9", "Dial / State=Park", [
      makeRow("1:10", "Badge", {
        status: "issue",
        findings: [finding("unsupported_tracks")],
        skippedTrackCount: 2,
        repeat: "count",
        repeatCount: 3,
      }),
    ]),
    makeGroup(
      "2:1",
      "Welcome",
      [
        makeRow("2:2", "Logo", { hidden: true }),
        makeRow("2:3", "Toggle instance", { repeatLock: "instance" }),
      ],
      { pageIndex: 1, pageName: "Page 2", kind: "frame" },
    ),
  ]);
}

/** `groupCount` groups of `rowsPerGroup` imported rows each. */
function bigInventory(groupCount: number, rowsPerGroup: number) {
  const groups: MotionInventoryGroup[] = [];
  for (let g = 0; g < groupCount; g++) {
    const rows: MotionInventoryRow[] = [];
    for (let i = 0; i < rowsPerGroup; i++) {
      rows.push(makeRow(`${g + 10}:${i + 2}`, `Layer ${g}-${i}`));
    }
    groups.push(makeGroup(`${g + 10}:1`, `Screen ${g}`, rows));
  }
  return makeInventory(groups);
}

function el(id: string): HTMLElement {
  return document.getElementById(id)!;
}

function rowEl(nodeId: string): HTMLElement {
  const row = document.querySelector<HTMLElement>(
    `.motion-row[data-node-id="${nodeId}"]`,
  );
  if (!row) throw new Error(`no row for ${nodeId}`);
  return row;
}

function shownRowIds(): string[] {
  return Array.from(document.querySelectorAll<HTMLElement>(".motion-row")).map(
    (row) => row.dataset.nodeId!,
  );
}

function groupEl(key: string): HTMLElement {
  const group = document.querySelector<HTMLElement>(
    `.motion-group[data-group-key="${key}"]`,
  );
  if (!group) throw new Error(`no group ${key}`);
  return group;
}

function text(root: ParentNode, selector: string): string {
  return (root.querySelector(selector)?.textContent ?? "").trim();
}

function texts(root: ParentNode, selector: string): string[] {
  return Array.from(root.querySelectorAll(selector)).map((node) =>
    (node.textContent ?? "").trim(),
  );
}

function repeatSelect(nodeId: string): HTMLSelectElement {
  return rowEl(nodeId).querySelector<HTMLSelectElement>(
    ".motion-repeat-select",
  )!;
}

function clearButton(nodeId: string): HTMLButtonElement | null {
  return rowEl(nodeId).querySelector<HTMLButtonElement>(".motion-row-clear");
}

describe("MotionList", () => {
  let list: MotionList;
  let events: Array<[string, unknown]>;

  beforeEach(() => {
    document.documentElement.innerHTML = UI_HTML;
    list = new MotionList();
    events = [];
    for (const name of ["focus-node", "set-repeat", "clear-row", "refresh"]) {
      list.on(name, (payload) => events.push([name, payload]));
    }
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  describe("states without rows", () => {
    it("says that it is reading the document until the first list arrives", () => {
      expect(text(document, "#motion-list .motion-list-message")).toBe(
        "Reading the document\u2026",
      );
    });

    it("explains what to do when the document has no Figma Motion", () => {
      list.setInventory(makeInventory([]));

      expect(text(document, "#motion-list .motion-list-message")).toBe(
        "No Figma Motion in this document yet. Animate layers in Figma's Motion panel, then press Import Motion.",
      );
      expect(shownRowIds()).toEqual([]);
      expect(text(document, "#motion-list-summary")).toBe(
        "0 of 0 imported",
      );
    });

    it("says when the list stops at the node budget or covers one page only", () => {
      list.setInventory(
        makeInventory([], {
          truncated: true,
          nodesVisited: 50000,
          allPagesLoaded: false,
        }),
      );

      expect(texts(document, "#motion-list .motion-list-note")).toEqual([
        "The list stops after 50000 layers of the document. Layers beyond that are not listed or checked; Import Motion still imports them.",
        "Only the current page is listed, because the other pages could not be loaded.",
      ]);
    });
  });

  describe("rows", () => {
    beforeEach(() => list.setInventory(mixedInventory()));

    it("shows one row per layer, grouped by page and by variant or frame", () => {
      expect(texts(document, ".motion-page")).toEqual(["Page 1", "Page 2"]);
      expect(texts(document, ".motion-group-name")).toEqual([
        "Dial / State=Drive",
        "Dial / State=Park",
        "Welcome",
      ]);
      expect(texts(document, ".motion-group-kind")).toEqual([
        "variant",
        "variant",
        "frame",
      ]);
      expect(shownRowIds()).toEqual([
        "1:2",
        "1:3",
        "1:4",
        "1:10",
        "2:2",
        "2:3",
      ]);
      expect(text(document, "#motion-list-summary")).toBe(
        "5 of 6 imported",
      );
    });

    it("shows the status of a row as an icon with a text label and the findings as its tooltip", () => {
      const labels = Object.fromEntries(
        shownRowIds().map((id) => [
          id,
          text(rowEl(id), ".motion-row-status-label"),
        ]),
      );

      expect(labels).toEqual({
        "1:2": "Imported",
        "1:3": "Out of date",
        "1:4": "Not imported",
        "1:10": "Tracks skipped",
        "2:2": "Imported",
        "2:3": "Imported",
      });
      expect(rowEl("1:3").dataset.status).toBe("stale");
      expect(
        rowEl("1:3").querySelector(".motion-row-status svg"),
      ).not.toBeNull();
      expect(
        rowEl("1:3").querySelector<HTMLElement>(".motion-row-status")!.title,
      ).toBe("stale message. stale hint");
    });

    it("shows the animated properties by the names a designer knows, and the length", () => {
      expect(texts(rowEl("1:2"), ".motion-chip")).toEqual([
        "Rotation",
        "Position X",
      ]);
      expect(text(rowEl("1:2"), ".motion-row-length")).toBe("2.2 s");
      expect(text(rowEl("1:3"), ".motion-row-length")).toBe("1.5 s");
      expect(texts(rowEl("1:10"), ".motion-chip")).toEqual([
        "Opacity",
        "+2 not imported",
      ]);
    });

    it("shows the stored repeat of every imported layer in its own select", () => {
      expect(repeatSelect("1:2").value).toBe("loop");
      expect(repeatSelect("1:3").value).toBe("once");
      expect(repeatSelect("2:2").value).toBe("loop");
      expect(repeatSelect("1:2").getAttribute("aria-label")).toBe(
        "Repeat of Needle",
      );
      expect(
        Array.from(repeatSelect("1:2").options).map((o) => [o.value, o.text]),
      ).toEqual([
        ["loop", "Loop"],
        ["once", "Once"],
      ]);
    });

    it("shows a stored repeat count that it cannot write, without offering it as a choice", () => {
      const select = repeatSelect("1:10");

      expect(select.value).toBe("count");
      expect(
        Array.from(select.options).map((o) => [o.value, o.text, o.disabled]),
      ).toEqual([
        ["loop", "Loop", false],
        ["once", "Once", false],
        ["count", "3 times", true],
      ]);
    });

    it("has no repeat control and no Clear on a layer that is not imported", () => {
      const row = rowEl("1:4");

      expect(row.querySelector("select")).toBeNull();
      expect(clearButton("1:4")).toBeNull();
      const dash = row.querySelector<HTMLElement>(
        ".motion-row-repeat .motion-row-none",
      )!;
      expect(dash.textContent).toBe("\u2014");
      expect(dash.title).toBe("Press Import Motion first");
    });

    it("shows the repeat of an instance as text, not as a control", () => {
      const row = rowEl("2:3");

      expect(row.querySelector("select")).toBeNull();
      const label = row.querySelector<HTMLElement>(
        ".motion-row-repeat .motion-row-none",
      )!;
      expect(label.textContent).toBe("Loop");
      expect(label.title).toContain("main component");
    });

    it("tags hidden layers", () => {
      expect(text(rowEl("2:2"), ".motion-tag")).toBe("hidden");
      expect(rowEl("1:2").querySelector(".motion-tag")).toBeNull();
    });

    it("shows how many layers of a group are imported, against the limit", () => {
      expect(texts(document, ".motion-group-count")).toEqual([
        "2 of 64 imported layers",
        "1 of 64 imported layers",
        "1 of 64 imported layers (+1 hidden)",
      ]);
      expect(texts(document, ".motion-group-rows")).toEqual([
        "3 layers",
        "1 layer",
        "2 layers",
      ]);
    });
  });

  describe("the import limit", () => {
    it("marks a group over the limit in words, not only by colour", () => {
      list.setInventory(
        makeInventory([
          makeGroup(
            "1:1",
            "Sparks",
            [
              makeRow("1:2", "Kept"),
              makeRow("1:3", "Dropped", {
                status: "dropped",
                findings: [finding("over_node_limit")],
              }),
            ],
            { exportCount: 66, overLimit: true },
          ),
        ]),
      );

      const count = groupEl("0:1:1").querySelector<HTMLElement>(
        ".motion-group-count",
      )!;
      expect(count.textContent).toBe(
        "66 of 64 imported layers \u2014 over the limit",
      );
      expect(count.dataset.over).toBe("true");
      expect(groupEl("0:1:1").dataset.overLimit).toBe("true");
      expect(text(rowEl("1:3"), ".motion-row-status-label")).toBe("Over limit");
    });

    it("says when counted layers are inside instances and therefore not listed", () => {
      list.setInventory(
        makeInventory([
          makeGroup("1:1", "Screen", [makeRow("1:2", "Listed")], {
            exportCount: 5,
            instanceExportCount: 4,
          }),
        ]),
      );

      expect(text(groupEl("0:1:1"), ".motion-group-note")).toBe(
        "4 counted layers are inside instances and not listed. They use the import of their main component.",
      );
    });
  });

  describe("setting the repeat of a layer", () => {
    beforeEach(() => list.setInventory(mixedInventory()));

    it("asks to change that layer only, and waits for the answer", () => {
      const select = repeatSelect("1:2");
      select.value = "once";
      select.dispatchEvent(new Event("change"));

      expect(events).toEqual([
        ["set-repeat", { nodeId: "1:2", repeat: "once" }],
      ]);
      expect(select.disabled).toBe(true);
      // The other rows are untouched.
      expect(repeatSelect("1:3").disabled).toBe(false);
      expect(repeatSelect("1:3").value).toBe("once");
    });

    it("does not select the layer when its repeat control is clicked", () => {
      repeatSelect("1:2").click();

      expect(events).toEqual([]);
    });

    it("shows the answer of the plugin on that row only", () => {
      const select = repeatSelect("1:2");
      select.value = "once";
      select.dispatchEvent(new Event("change"));

      const refresh = list.applyRowUpdate(
        "1:2",
        makeRow("1:2", "Needle", { repeat: "once" }),
      );

      expect(refresh).toBe(false);
      expect(repeatSelect("1:2").value).toBe("once");
      expect(repeatSelect("1:2").disabled).toBe(false);
      expect(repeatSelect("2:2").value).toBe("loop");
    });

    it("keeps the keyboard focus on the control after the row is redrawn", () => {
      const select = repeatSelect("1:3");
      select.focus();

      list.applyRowUpdate("1:3", makeRow("1:3", "Glow", { repeat: "loop" }));

      expect(document.activeElement).toBe(repeatSelect("1:3"));
      expect(repeatSelect("1:3").value).toBe("loop");
      expect(text(rowEl("1:3"), ".motion-row-status-label")).toBe("Imported");
    });
  });

  describe("clearing the import of a layer", () => {
    beforeEach(() => {
      jest.useFakeTimers();
      list.setInventory(mixedInventory());
    });

    it("asks again before it removes anything", () => {
      clearButton("1:2")!.click();

      expect(events).toEqual([]);
      expect(clearButton("1:2")!.textContent).toBe("Remove?");
      expect(clearButton("1:2")!.dataset.confirm).toBe("true");
      // Only this row asks.
      expect(clearButton("1:3")!.dataset.confirm).toBe("false");
      expect(clearButton("1:3")!.querySelector("svg")).not.toBeNull();

      clearButton("1:2")!.click();

      expect(events).toEqual([["clear-row", "1:2"]]);
      expect(clearButton("1:2")!.dataset.confirm).toBe("false");
      expect(clearButton("1:2")!.querySelector("svg")).not.toBeNull();
    });

    it("gives up the question after a while", () => {
      clearButton("1:2")!.click();
      jest.advanceTimersByTime(4000);

      expect(clearButton("1:2")!.dataset.confirm).toBe("false");
      expect(clearButton("1:2")!.querySelector("svg")).not.toBeNull();
      clearButton("1:2")!.click();
      expect(events).toEqual([]);
    });

    it("moves the question when another row is asked to clear", () => {
      clearButton("1:2")!.click();
      clearButton("1:3")!.click();

      expect(clearButton("1:2")!.dataset.confirm).toBe("false");
      expect(clearButton("1:2")!.querySelector("svg")).not.toBeNull();
      expect(clearButton("1:3")!.textContent).toBe("Remove?");
      expect(events).toEqual([]);
    });

    it("turns the row into a not imported one when the layer still has keyframes", () => {
      const refresh = list.applyRowUpdate("1:2", notImported("1:2", "Needle"));

      expect(refresh).toBe(false);
      expect(text(rowEl("1:2"), ".motion-row-status-label")).toBe(
        "Not imported",
      );
      expect(clearButton("1:2")).toBeNull();
      expect(text(groupEl("0:1:1"), ".motion-group-count")).toBe(
        "1 of 64 imported layers",
      );
    });

    it("removes the row when the layer has nothing left to list", () => {
      list.applyRowUpdate("1:3", null);

      expect(shownRowIds()).not.toContain("1:3");
      expect(text(groupEl("0:1:1"), ".motion-group-count")).toBe(
        "1 of 64 imported layers",
      );
      expect(text(groupEl("0:1:1"), ".motion-group-rows")).toBe("2 layers");
    });

    it("removes a group when its last layer is gone", () => {
      list.applyRowUpdate("1:10", null);

      expect(shownRowIds()).not.toContain("1:10");
      expect(texts(document, ".motion-group-name")).toEqual([
        "Dial / State=Drive",
        "Welcome",
      ]);
      expect(text(el("motion-filter-all"), ".motion-filter-count")).toBe("5");
    });
  });

  describe("an edit in a group that is over the limit", () => {
    beforeEach(() => {
      list.setInventory(
        makeInventory([
          makeGroup(
            "1:1",
            "Sparks",
            [
              makeRow("1:2", "Kept"),
              makeRow("1:3", "Dropped", {
                status: "dropped",
                findings: [finding("over_node_limit")],
              }),
            ],
            { exportCount: 65, overLimit: true },
          ),
        ]),
      );
    });

    it("keeps a dropped row marked as dropped when only its repeat changed", () => {
      const refresh = list.applyRowUpdate(
        "1:3",
        makeRow("1:3", "Dropped", { repeat: "once" }),
      );

      expect(refresh).toBe(false);
      expect(rowEl("1:3").dataset.status).toBe("dropped");
      expect(repeatSelect("1:3").value).toBe("once");
    });

    it("asks for the document to be read again when an import is removed", () => {
      const refresh = list.applyRowUpdate("1:2", notImported("1:2", "Kept"));

      expect(refresh).toBe(true);
      expect(text(groupEl("0:1:1"), ".motion-group-count")).toContain(
        "64 of 64 imported layers",
      );
    });
  });

  describe("selection", () => {
    beforeEach(() => list.setInventory(mixedInventory()));

    it("selects the layer in Figma when its name or its row is clicked", () => {
      rowEl("1:3")
        .querySelector<HTMLElement>(".motion-row-name-button")!
        .click();
      rowEl("1:4").querySelector<HTMLElement>(".motion-row-length")!.click();

      expect(events).toEqual([
        ["focus-node", "1:3"],
        ["focus-node", "1:4"],
      ]);
    });

    it("marks the rows of the layers that are selected on the canvas", () => {
      list.setSelection(["1:3", "2:2", "9:9"]);

      expect(
        shownRowIds().filter((id) => rowEl(id).dataset.selected === "true"),
      ).toEqual(["1:3", "2:2"]);
      expect(rowEl("1:3").getAttribute("aria-current")).toBe("true");
      expect(rowEl("1:2").getAttribute("aria-current")).toBeNull();

      list.setSelection([]);

      expect(
        shownRowIds().filter((id) => rowEl(id).dataset.selected === "true"),
      ).toEqual([]);
    });

    it("scrolls the first selected row into view", () => {
      const scrolled: string[] = [];
      HTMLElement.prototype.scrollIntoView = function (this: HTMLElement) {
        scrolled.push(this.dataset.nodeId ?? "");
      };
      try {
        list.setSelection(["2:2", "1:3"]);
      } finally {
        delete (HTMLElement.prototype as { scrollIntoView?: unknown })
          .scrollIntoView;
      }

      expect(scrolled).toEqual(["1:3"]);
    });

    it("does not send anything when rows are only marked", () => {
      list.setSelection(["1:3"]);

      expect(events).toEqual([]);
    });
  });

  describe("filters", () => {
    beforeEach(() => list.setInventory(mixedInventory()));

    it("counts the rows of every filter", () => {
      expect(text(el("motion-filter-all"), ".motion-filter-count")).toBe("6");
      expect(text(el("motion-filter-issues"), ".motion-filter-count")).toBe(
        "3",
      );
      expect(
        text(el("motion-filter-not-exported"), ".motion-filter-count"),
      ).toBe("1");
      expect(el("motion-filter-all").getAttribute("aria-pressed")).toBe("true");
    });

    it("shows only rows that need attention under Issues, and hides empty groups", () => {
      el("motion-filter-issues").click();

      expect(shownRowIds()).toEqual(["1:3", "1:4", "1:10"]);
      expect(texts(document, ".motion-group-name")).toEqual([
        "Dial / State=Drive",
        "Dial / State=Park",
      ]);
      expect(el("motion-filter-issues").getAttribute("aria-pressed")).toBe(
        "true",
      );
      expect(el("motion-filter-all").getAttribute("aria-pressed")).toBe(
        "false",
      );
      expect(text(groupEl("0:1:1"), ".motion-group-rows")).toBe(
        "2 of 3 layers shown",
      );
    });

    it("shows only layers that were never imported under Not imported", () => {
      el("motion-filter-not-exported").click();

      expect(shownRowIds()).toEqual(["1:4"]);
    });

    it("filters by layer name, whatever the letter case", () => {
      const search = el("motion-search") as HTMLInputElement;
      search.value = "  GLO ";
      search.dispatchEvent(new Event("input"));

      expect(shownRowIds()).toEqual(["1:3"]);
    });

    it("offers a way back when nothing matches", () => {
      const search = el("motion-search") as HTMLInputElement;
      search.value = "no such layer";
      search.dispatchEvent(new Event("input"));

      expect(shownRowIds()).toEqual([]);
      expect(text(document, "#motion-list .motion-list-message")).toContain(
        "No layer matches the filter.",
      );

      document.querySelector<HTMLElement>(".motion-link")!.click();

      expect(shownRowIds()).toHaveLength(6);
      expect(search.value).toBe("");
    });

    it("keeps the filter when a new list arrives", () => {
      el("motion-filter-not-exported").click();

      list.setInventory(mixedInventory());

      expect(list.getFilter()).toBe("not_exported");
      expect(shownRowIds()).toEqual(["1:4"]);
    });
  });

  describe("collapsing", () => {
    it("starts with every group open when the list is short", () => {
      list.setInventory(bigInventory(4, MOTION_LIST_COLLAPSE_ABOVE_ROWS / 4));

      expect(shownRowIds()).toHaveLength(MOTION_LIST_COLLAPSE_ABOVE_ROWS);
    });

    it("starts collapsed when the list is long, and puts no rows on screen", () => {
      list.setInventory(bigInventory(25, 80));

      expect(document.querySelectorAll(".motion-group")).toHaveLength(25);
      expect(shownRowIds()).toEqual([]);
      expect(texts(document, ".motion-group-toggle").length).toBe(25);
      expect(
        groupEl("0:10:1")
          .querySelector(".motion-group-toggle")!
          .getAttribute("aria-expanded"),
      ).toBe("false");
    });

    it("keeps the group of the selected layer open in a long list", () => {
      list.setSelection(["12:5"]);

      list.setInventory(bigInventory(25, 80));

      expect(shownRowIds()).toHaveLength(80);
      expect(rowEl("12:5").dataset.selected).toBe("true");
    });

    it("opens the group of a layer that gets selected later", () => {
      list.setInventory(bigInventory(25, 80));

      list.setSelection(["13:7"]);

      expect(shownRowIds()).toHaveLength(80);
      expect(rowEl("13:7").dataset.selected).toBe("true");
    });

    it("draws the rows of a group when it is opened, and removes them when it is closed", () => {
      list.setInventory(bigInventory(25, 80));
      const toggle = () =>
        groupEl("0:11:1").querySelector<HTMLElement>(".motion-group-toggle")!;

      toggle().click();

      expect(shownRowIds()).toHaveLength(80);
      expect(toggle().getAttribute("aria-expanded")).toBe("true");
      expect(
        document.getElementById(toggle().getAttribute("aria-controls")!),
      ).not.toBeNull();

      toggle().click();

      expect(shownRowIds()).toEqual([]);
    });

    it("remembers which groups the designer opened when a new list arrives", () => {
      list.setInventory(bigInventory(25, 80));
      groupEl("0:11:1")
        .querySelector<HTMLElement>(".motion-group-toggle")!
        .click();

      list.setInventory(bigInventory(25, 80));

      expect(shownRowIds()).toHaveLength(80);
      expect(shownRowIds()[0]).toBe("11:2");
    });

    it("puts at most a fixed number of rows of one group on screen until asked for all", () => {
      const total = MOTION_LIST_MAX_ROWS_PER_GROUP + 50;
      list.setInventory(bigInventory(1, total));
      groupEl("0:10:1")
        .querySelector<HTMLElement>(".motion-group-toggle")!
        .click();

      expect(shownRowIds()).toHaveLength(MOTION_LIST_MAX_ROWS_PER_GROUP);
      const showAll = document.querySelector<HTMLElement>(".motion-show-all")!;
      expect(showAll.textContent).toBe(`Show all ${total} layers`);

      showAll.click();

      expect(shownRowIds()).toHaveLength(total);
      expect(document.querySelector(".motion-show-all")).toBeNull();
    });

    it("opens every group that has a match while a filter is on", () => {
      const inventory = bigInventory(25, 80);
      inventory.groups[3].rows[5] = notImported("13:7", "Layer 3-5");
      list.setInventory(inventory);

      el("motion-filter-not-exported").click();

      expect(shownRowIds()).toEqual(["13:7"]);
      expect(document.querySelectorAll(".motion-group")).toHaveLength(1);
    });
  });

  describe("a list that may be out of date", () => {
    it("shows a note with a Refresh button, and hides it when a new list arrives", () => {
      list.setInventory(mixedInventory());
      expect(el("motion-list-stale").hidden).toBe(true);

      list.setStale(true);

      expect(el("motion-list-stale").hidden).toBe(false);
      expect(el("motion-list-stale").textContent).toContain(
        "This list may be out of date.",
      );

      el("motion-refresh-button").click();

      expect(events).toEqual([["refresh", undefined]]);

      list.setInventory(mixedInventory());

      expect(el("motion-list-stale").hidden).toBe(true);
    });
  });

  it("reports how long the last drawing took", () => {
    list.setInventory(bigInventory(25, 80));

    expect(list.getLastRenderMs()).toBeGreaterThanOrEqual(0);
    expect(el("motion-list").dataset.renderMs).toMatch(/^\d+(\.\d)?$/);
  });

  it("decrements the old visibility bucket when a layer is hidden before Clear, and transfers counts on visibility change", () => {
    const group: MotionInventoryGroup = {
      id: "10:1",
      pageIndex: 0,
      pageName: "Page 1",
      name: "Card",
      kind: "frame",
      exportCount: 1,
      hiddenExportCount: 0,
      instanceExportCount: 0,
      overLimit: false,
      rows: [makeRow("10:2", "Badge", { hidden: false })],
    };
    list.setInventory(makeInventory([group]));

    // Layer becomes hidden while still exported: transfers 1 from exportCount to hiddenExportCount.
    list.applyRowUpdate("10:2", makeRow("10:2", "Badge", { hidden: true }));
    expect(text(groupEl("0:10:1"), ".motion-group-count")).toContain("0 of 64");

    // Layer becomes visible again, then is cleared while hidden: decrements exportCount (old.hidden=false).
    list.applyRowUpdate("10:2", makeRow("10:2", "Badge", { hidden: false }));
    list.applyRowUpdate(
      "10:2",
      makeRow("10:2", "Badge", {
        status: "not_exported",
        findings: [finding("not_exported")],
        exported: false,
        repeat: null,
        repeatLock: "not_exported",
        hidden: true,
      }),
    );
    expect(text(groupEl("0:10:1"), ".motion-group-count")).toContain("0 of 64");
  });

  it("keeps keyboard focus on a group toggle when toggling, and moves focus to newly revealed rows on Show all", () => {
    const total = MOTION_LIST_MAX_ROWS_PER_GROUP + 5;
    list.setInventory(bigInventory(1, total));
    const toggle = groupEl("0:10:1").querySelector<HTMLElement>(
      ".motion-group-toggle",
    )!;
    toggle.focus();
    toggle.click();

    expect(document.activeElement).toBe(
      groupEl("0:10:1").querySelector(".motion-group-toggle"),
    );

    const showAll = document.querySelector<HTMLElement>(".motion-show-all")!;
    showAll.focus();
    showAll.click();

    const rows = groupEl("0:10:1").querySelectorAll<HTMLElement>(
      ".motion-row .motion-row-name-button",
    );
    expect(document.activeElement).toBe(rows[MOTION_LIST_MAX_ROWS_PER_GROUP]);
  });

  it("explains hidden instance exports instead of saying the group cannot be listed", () => {
    const group: MotionInventoryGroup = {
      id: "10:1",
      pageIndex: 0,
      pageName: "Page 1",
      name: "Card",
      kind: "frame",
      exportCount: 0,
      hiddenExportCount: 1,
      instanceExportCount: 0,
      overLimit: false,
      rows: [],
    };
    list.setInventory(makeInventory([group]));

    expect(text(groupEl("0:10:1"), ".motion-group-note")).toBe(
      "1 hidden imported layer is inside instances and not listed. They use the import of their main component.",
    );
  });
});
