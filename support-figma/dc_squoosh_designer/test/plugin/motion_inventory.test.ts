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

// Tests for the Motion list as the plugin main thread builds it: src/plugin/motion_inventory.ts,
// the rows and groups of inspectMotionTree, the list of walkMotionDocument, and the edits of one
// row (setStoredMotionRepeat, clearAmbientExport).

import {
  auditMotionTree,
  inspectMotionNode,
  inspectMotionTree,
  MOTION_IMPORT_MAX_AMBIENT_NODES,
} from "../../src/plugin/motion_audit";
import {
  MotionDocumentAccess,
  MotionPage,
  walkMotionDocument,
} from "../../src/plugin/motion_document";
import {
  clearAmbientExport,
  setStoredMotionRepeat,
} from "../../src/plugin/motion_extractor";
import {
  compareLayerPanelOrder,
  countMotionInventoryRows,
  describeMotionRowStatus,
  formatMotionDuration,
  isMotionRepeatChoice,
  motionGroupCountLabel,
  MotionInventoryGroup,
  MotionInventoryRow,
  motionPropertyLabel,
  motionRepeatLabel,
  MotionRowFinding,
  motionRowStatusFromFindings,
  motionRowStatusLabel,
  sortMotionRowFindings,
} from "../../src/plugin/motion_inventory";
import {
  MotionIssue,
  motionIssuesFromFindings,
  replaceMotionNodeIssues,
} from "../../src/plugin/motion_issues";
import {
  MotionAuditIssueKind,
  MotionCapableNode,
} from "../../src/plugin/motion_types";
import {
  exportAmbient,
  floatTrack,
  makeMotionNode,
  MockMotionNode,
  opacityTracks,
} from "./motion_test_nodes";

function stored(node: MockMotionNode): Record<string, unknown> {
  return JSON.parse(node.sharedData.squoosh_ambient);
}

/** Replaces values of the stored export of a layer, the way an older plugin could have left it. */
function patchStored(node: MockMotionNode, patch: Record<string, unknown>) {
  node.sharedData.squoosh_ambient = JSON.stringify({
    ...stored(node),
    ...patch,
  });
}

/** A layer with opacity keyframes; `exported` gives it an up-to-date export. */
function animated(
  id: string,
  name: string,
  options?: { exported?: boolean; visible?: boolean; type?: string },
): MockMotionNode {
  const node = makeMotionNode({
    id,
    name,
    manualKeyframeTracks: opacityTracks(),
    ...(options?.type ? { type: options.type } : {}),
    ...(options?.visible !== undefined ? { visible: options.visible } : {}),
  });
  if (options?.exported) exportAmbient(node);
  return node;
}

function container(
  id: string,
  name: string,
  type: string,
  children: MotionCapableNode[],
): MockMotionNode {
  return makeMotionNode({
    id,
    name,
    type,
    manualKeyframeTracks: {},
    children,
  });
}

function groupsOf(roots: MotionCapableNode | MotionCapableNode[]) {
  return inspectMotionTree(roots).groups.map((inspected) => inspected.group);
}

function rowIds(group: MotionInventoryGroup): string[] {
  return group.rows.map((row) => row.nodeId);
}

function finding(kind: MotionAuditIssueKind): MotionRowFinding {
  return { kind, message: `${kind} message`, hint: `${kind} hint` };
}

describe("Motion row status", () => {
  it.each<[MotionAuditIssueKind[], string]>([
    [[], "ok"],
    [["unsupported_tracks"], "issue"],
    [["animation_styles_unsupported", "stale"], "stale"],
    [["stale", "not_exported"], "not_exported"],
    [["orphan_export", "over_node_limit"], "dropped"],
    [
      ["not_exported", "stale", "unsupported_tracks", "over_node_limit"],
      "dropped",
    ],
  ])("findings %j give the status %s: the worst one wins", (kinds, status) => {
    expect(motionRowStatusFromFindings(kinds.map(finding))).toBe(status);
  });

  it("puts the finding behind the status first and keeps the rest in order", () => {
    const sorted = sortMotionRowFindings(
      [
        "unsupported_tracks",
        "animation_styles_unsupported",
        "stale",
        "over_node_limit",
      ].map((kind) => finding(kind as MotionAuditIssueKind)),
    );

    expect(sorted.map((f) => f.kind)).toEqual([
      "over_node_limit",
      "stale",
      "unsupported_tracks",
      "animation_styles_unsupported",
    ]);
  });

  it.each<[string, MotionAuditIssueKind[], string]>([
    ["ok", [], "Imported"],
    ["stale", ["stale"], "Out of date"],
    ["not_exported", ["not_exported"], "Not imported"],
    ["dropped", ["over_node_limit"], "Over limit"],
    ["issue", ["orphan_export"], "No keyframes"],
    ["issue", ["animation_styles_unsupported"], "Animation styles"],
    ["issue", ["unsupported_tracks"], "Tracks skipped"],
  ])("labels the status %s with findings %j as %s", (status, kinds, label) => {
    expect(
      motionRowStatusLabel({
        status: status as MotionInventoryRow["status"],
        findings: kinds.map(finding),
      }),
    ).toBe(label);
  });

  it("describes a row by all its findings, each with what to do", () => {
    expect(
      describeMotionRowStatus({
        status: "stale",
        findings: [finding("stale"), finding("unsupported_tracks")],
      }),
    ).toBe(
      "stale message. stale hint\nunsupported_tracks message. unsupported_tracks hint",
    );
    expect(describeMotionRowStatus({ status: "ok", findings: [] })).toBe(
      "Imported. The import matches the Motion keyframes of this layer.",
    );
  });
});

describe("Motion list labels", () => {
  it.each([
    ["translateX", "Position X"],
    ["translateY", "Position Y"],
    ["rotation", "Rotation"],
    ["scaleX", "Scale X"],
    ["opacity", "Opacity"],
    ["cornerRadius", "Corner radius"],
    ["topLeftRadius", "Top left radius"],
    ["strokeWeight", "Stroke weight"],
    ["fills.0.solid", "Fill"],
    ["fills.2.solid", "Fill 3"],
    ["strokes.0.solid", "Stroke"],
    ["strokes.1.solid", "Stroke 2"],
    ["somethingNew", "somethingNew"],
  ])("names the timeline key %s as %s", (key, label) => {
    expect(motionPropertyLabel(key)).toBe(label);
  });

  it.each<[number | null, string]>([
    [2200, "2.2 s"],
    [300, "0.3 s"],
    [2000, "2 s"],
    [1250, "1.25 s"],
    [1234.5, "1.23 s"],
    [0, "0 s"],
    [null, "\u2014"],
    [Number.NaN, "\u2014"],
    [-5, "\u2014"],
  ])("formats %p ms as %s", (ms, text) => {
    expect(formatMotionDuration(ms)).toBe(text);
  });

  it("labels the stored repeat", () => {
    expect(motionRepeatLabel({ repeat: "loop" })).toBe("Loop");
    expect(motionRepeatLabel({ repeat: "once" })).toBe("Once");
    expect(motionRepeatLabel({ repeat: "count", repeatCount: 3 })).toBe(
      "3 times",
    );
    expect(motionRepeatLabel({ repeat: "count", repeatCount: 1 })).toBe(
      "1 time",
    );
    expect(motionRepeatLabel({ repeat: "unreadable" })).toBe("Unreadable");
    expect(motionRepeatLabel({ repeat: null })).toBe("\u2014");
  });

  it("labels the export count of a group, with the hidden layers apart", () => {
    expect(
      motionGroupCountLabel({ exportCount: 12, hiddenExportCount: 0 }, 64),
    ).toBe("12 of 64 imported layers");
    expect(
      motionGroupCountLabel({ exportCount: 66, hiddenExportCount: 3 }, 64),
    ).toBe("66 of 64 imported layers (+3 hidden)");
  });

  it("accepts only the repeats that the list can write", () => {
    expect(isMotionRepeatChoice("loop")).toBe(true);
    expect(isMotionRepeatChoice("once")).toBe(true);
    expect(isMotionRepeatChoice("count")).toBe(false);
    expect(isMotionRepeatChoice("LoopForever")).toBe(false);
    expect(isMotionRepeatChoice(undefined)).toBe(false);
  });

  it("orders positions the way the Layers panel lists them", () => {
    const positions = [[0], [1], [1, 0], [1, 2], [1, 2, 0], [2]];

    expect([...positions].sort(compareLayerPanelOrder)).toEqual([
      // The front-most child (largest index) first; a parent before its children.
      [2],
      [1],
      [1, 2],
      [1, 2, 0],
      [1, 0],
      [0],
    ]);
  });
});

describe("Motion list rows", () => {
  it("lists a layer with keyframes that was never imported, with what Import Motion would write", () => {
    const layer = makeMotionNode({
      id: "1:2",
      name: "Pulse",
      manualKeyframeTracks: {
        OPACITY: floatTrack(0, 1),
        TRANSLATION_X: floatTrack(0, 10),
      },
      timelines: [{ id: "t", duration: 2.2 }],
    });

    const [group] = groupsOf(layer);

    expect(group.rows).toEqual([
      {
        nodeId: "1:2",
        name: "Pulse",
        status: "not_exported",
        findings: [
          {
            kind: "not_exported",
            message: "Has Motion keyframes but no DesignCompose export",
            hint: "Press Import Motion if it should animate.",
          },
        ],
        properties: ["opacity", "translateX"],
        skippedTrackCount: 0,
        durationMs: 2200,
        exported: false,
        repeat: null,
        repeatLock: "not_exported",
        hidden: false,
      },
    ]);
  });

  it("lists an imported layer as ok, with the repeat of its import", () => {
    const layer = animated("1:2", "Pulse", { exported: true });

    const [group] = groupsOf(layer);

    expect(group.rows).toHaveLength(1);
    expect(group.rows[0]).toMatchObject({
      nodeId: "1:2",
      status: "ok",
      findings: [],
      properties: ["opacity"],
      exported: true,
      repeat: "loop",
    });
    expect(group.rows[0].repeatLock).toBeUndefined();
  });

  it.each<[unknown, string, number | undefined]>([
    ["LoopForever", "loop", undefined],
    ["loopforever", "loop", undefined],
    ["NoRepeat", "once", undefined],
    // The importer plays an unknown name once.
    ["PingPong", "once", undefined],
    [{ Repeat: 3 }, "count", 3],
    [7, "unreadable", undefined],
    [{ Repeat: -1 }, "unreadable", undefined],
  ])(
    "shows the stored repeat %j as %s, the way the importer reads it",
    (repeatType, repeat, repeatCount) => {
      const layer = animated("1:2", "Pulse", { exported: true });
      patchStored(layer, { repeat_type: repeatType });

      const row = groupsOf(layer)[0].rows[0];

      expect(row.repeat).toBe(repeat);
      expect(row.repeatCount).toBe(repeatCount);
    },
  );

  it("shows a missing stored repeat as once, and an unreadable import as unreadable", () => {
    const missing = animated("1:2", "Missing", { exported: true });
    const payload = stored(missing);
    delete payload.repeat_type;
    missing.sharedData.squoosh_ambient = JSON.stringify(payload);
    const broken = animated("1:3", "Broken", { exported: true });
    broken.sharedData.squoosh_ambient = "{not json";

    const rows = groupsOf(
      container("1:1", "Frame", "FRAME", [missing, broken]),
    )[0].rows;

    expect(rows.find((row) => row.nodeId === "1:2")!.repeat).toBe("once");
    expect(rows.find((row) => row.nodeId === "1:3")!.repeat).toBe("unreadable");
  });

  it("shows the length and the properties of the import, not of the newer keyframes", () => {
    const layer = makeMotionNode({
      id: "1:2",
      name: "Needle",
      manualKeyframeTracks: opacityTracks(),
      timelines: [{ id: "t", duration: 1 }],
    });
    exportAmbient(layer);
    // The designer edits Motion after the import.
    layer.manualKeyframeTracks = { ROTATION: floatTrack(0, 90) };
    layer.timelines = [{ id: "t", duration: 3 }];

    const row = groupsOf(layer)[0].rows[0];

    expect(row.status).toBe("stale");
    expect(row.properties).toEqual(["opacity"]);
    expect(row.durationMs).toBe(1000);
  });

  it("lists an import whose keyframes are gone, and still lets its repeat be set", () => {
    const layer = animated("1:2", "Old pulse", { exported: true });
    layer.manualKeyframeTracks = {};

    const row = groupsOf(layer)[0].rows[0];

    expect(row).toMatchObject({
      status: "issue",
      exported: true,
      repeat: "loop",
      properties: ["opacity"],
    });
    expect(row.findings.map((f) => f.kind)).toEqual(["orphan_export"]);
    expect(row.repeatLock).toBeUndefined();
  });

  it("lists a layer that only has tracks that are not exported, and counts them", () => {
    const layer = makeMotionNode({
      id: "1:2",
      name: "Glow",
      manualKeyframeTracks: {
        effects: { "0": floatTrack(0, 1) },
        OPACITY: floatTrack(0, 1),
      },
    });
    exportAmbient(layer);

    const row = groupsOf(layer)[0].rows[0];

    expect(row.skippedTrackCount).toBe(1);
    expect(row.status).toBe("issue");
    expect(row.properties).toEqual(["opacity"]);
  });

  it("lists a layer that uses animation styles without keyframes", () => {
    const layer = makeMotionNode({
      id: "1:2",
      name: "Title",
      manualKeyframeTracks: {},
      animationStyles: [{ id: "fade" }],
    });

    const row = groupsOf(layer)[0].rows[0];

    expect(row).toMatchObject({
      status: "issue",
      exported: false,
      properties: [],
      durationMs: null,
      repeat: null,
      repeatLock: "not_exported",
    });
  });

  it("does not list layers without Motion and without an import", () => {
    const plain = makeMotionNode({ id: "1:2", manualKeyframeTracks: {} });
    const frame = container("1:1", "Frame", "FRAME", [plain]);

    expect(groupsOf(frame)).toEqual([]);
  });

  it("marks hidden layers and the layers below them", () => {
    const below = animated("1:3", "Below", { exported: true });
    const hiddenFrame = makeMotionNode({
      id: "1:2",
      name: "Hidden frame",
      manualKeyframeTracks: {},
      visible: false,
      children: [below],
    });
    const shown = animated("1:4", "Shown", { exported: true });
    const frame = container("1:1", "Screen", "FRAME", [hiddenFrame, shown]);

    const [group] = groupsOf(frame);

    expect(
      Object.fromEntries(group.rows.map((row) => [row.nodeId, row.hidden])),
    ).toEqual({ "1:3": true, "1:4": false });
    expect(group.exportCount).toBe(1);
    expect(group.hiddenExportCount).toBe(1);
  });

  it("lists an instance with its repeat locked, and counts but does not list its sublayers", () => {
    const sublayer = animated("I1:2;9:9", "Sublayer", { exported: true });
    const instance = makeMotionNode({
      id: "1:2",
      name: "Toggle",
      type: "INSTANCE",
      manualKeyframeTracks: opacityTracks(),
      children: [sublayer],
    });
    exportAmbient(instance);
    const frame = container("1:1", "Screen", "FRAME", [instance]);

    const [group] = groupsOf(frame);

    expect(rowIds(group)).toEqual(["1:2"]);
    expect(group.rows[0]).toMatchObject({
      exported: true,
      repeatLock: "instance",
    });
    expect(group.exportCount).toBe(2);
    expect(group.instanceExportCount).toBe(1);
  });
});

describe("Motion list groups", () => {
  it("groups by the scope of the import limit: a variant, or a top-level frame", () => {
    const on = container("2:2", "State=On", "COMPONENT", [
      animated("2:3", "Knob", { exported: true }),
    ]);
    const off = container("2:4", "State=Off", "COMPONENT", [
      animated("2:5", "Knob", { exported: true }),
    ]);
    const set = container("2:1", "Toggle", "COMPONENT_SET", [on, off]);
    const standalone = container("3:1", "Badge", "COMPONENT", [
      animated("3:2", "Dot"),
    ]);
    const screen = container("4:1", "Screen", "FRAME", [
      container("4:2", "Card", "FRAME", [animated("4:3", "Deep")]),
    ]);
    const section = container("5:1", "Section", "SECTION", [
      container("5:2", "In section", "FRAME", [animated("5:3", "Layer")]),
    ]);
    const page = container("0:1", "Page 1", "PAGE", [
      set,
      standalone,
      screen,
      section,
    ]);

    const groups = groupsOf(page);

    expect(
      groups.map((group) => [group.id, group.name, group.kind, rowIds(group)]),
    ).toEqual([
      // A variant is named with its component set.
      ["2:2", "Toggle / State=On", "variant", ["2:3"]],
      ["2:4", "Toggle / State=Off", "variant", ["2:5"]],
      ["3:1", "Badge", "variant", ["3:2"]],
      // Layers outside components belong to their top-level frame, however deep they are.
      ["4:1", "Screen", "frame", ["4:3"]],
      // A section is not a scope; the frame inside it is.
      ["5:2", "In section", "frame", ["5:3"]],
    ]);
  });

  it("counts the imports of a group the way the check does", () => {
    const layers = [
      animated("1:2", "A", { exported: true }),
      animated("1:3", "B", { exported: true }),
      animated("1:4", "C"),
    ];
    const frame = container("1:1", "Screen", "FRAME", layers);

    const inspection = inspectMotionTree(frame);

    expect(inspection.groups[0].group.exportCount).toBe(2);
    expect(inspection.audit.ambientExportCount).toBe(2);
    expect(inspection.groups[0].group.overLimit).toBe(false);
  });

  it("orders the rows as the Layers panel shows them", () => {
    const frame = container("1:1", "Screen", "FRAME", [
      animated("1:2", "Back"),
      container("1:3", "Middle", "FRAME", [
        animated("1:4", "Middle back"),
        animated("1:5", "Middle front"),
      ]),
      animated("1:6", "Front"),
    ]);

    expect(rowIds(groupsOf(frame)[0])).toEqual(["1:6", "1:5", "1:4", "1:2"]);
  });

  it("marks exactly the layers that the check reports as dropped, and the group as over the limit", () => {
    const layers: MockMotionNode[] = [];
    for (let i = 0; i < MOTION_IMPORT_MAX_AMBIENT_NODES + 2; i++) {
      // Ids sort as plain strings, as in the importer.
      layers.push(
        animated(`1:${String(100 + i)}`, `L${i}`, { exported: true }),
      );
    }
    layers[0].manualKeyframeTracks = { ROTATION: floatTrack(0, 90) };
    const variant = container("1:1", "State=On", "COMPONENT", layers);

    const inspection = inspectMotionTree(variant);
    const group = inspection.groups[0].group;
    const droppedByCheck = inspection.audit.issues
      .filter((issue) => issue.kind === "over_node_limit")
      .map((issue) => issue.nodeId)
      .sort();

    expect(droppedByCheck).toHaveLength(2);
    expect(group.overLimit).toBe(true);
    expect(group.exportCount).toBe(MOTION_IMPORT_MAX_AMBIENT_NODES + 2);
    expect(
      group.rows
        .filter((row) => row.status === "dropped")
        .map((row) => row.nodeId)
        .sort(),
    ).toEqual(droppedByCheck);
    const droppedRow = group.rows.find((row) => row.status === "dropped")!;
    expect(droppedRow.findings[0].kind).toBe("over_node_limit");
    // A layer that is kept has its own status.
    expect(group.rows.find((row) => row.nodeId === "1:100")!.status).toBe(
      "stale",
    );
  });

  it("gives the same findings as the check for every listed layer", () => {
    const frame = container("1:1", "Screen", "FRAME", [
      animated("1:2", "New"),
      animated("1:3", "Fine", { exported: true }),
      (() => {
        const stale = animated("1:4", "Stale", { exported: true });
        stale.manualKeyframeTracks = { ROTATION: floatTrack(0, 90) };
        return stale;
      })(),
    ]);

    const inspection = inspectMotionTree(frame);
    const fromRows = inspection.groups
      .flatMap((g) => g.group.rows)
      .flatMap((row) => row.findings.map((f) => [f.kind, row.nodeId]))
      .sort();
    const fromCheck = auditMotionTree(frame)
      .issues.map((issue) => [issue.kind, issue.nodeId])
      .sort();

    expect(fromRows).toEqual(fromCheck);
    expect(fromRows).toEqual([
      ["not_exported", "1:2"],
      ["stale", "1:4"],
    ]);
  });
});

describe("One walk for Import Motion, Check Motion and the list", () => {
  function makePages(): {
    pages: MotionPage[];
    layers: Record<string, MockMotionNode>;
  } {
    const layers = {
      a: animated("1:2", "A"),
      b: animated("1:3", "B"),
      c: animated("2:2", "C"),
      d: animated("3:2", "D", { exported: true }),
    };
    const pages: MotionPage[] = [
      {
        name: "First",
        children: [
          container("1:1", "Back screen", "FRAME", [layers.a, layers.b]),
          container("2:1", "Front screen", "FRAME", [layers.c]),
        ],
      },
      {
        name: "Second",
        children: [container("3:1", "Other", "FRAME", [layers.d])],
      },
    ];
    return { pages, layers };
  }

  function accessTo(pages: MotionPage[]): MotionDocumentAccess {
    return {
      loadAllPages: async () => pages,
      currentPage: () => pages[0],
    };
  }

  it("lists every page, in page order and then as the Layers panel shows the frames", async () => {
    const { pages } = makePages();

    const { inventory } = await walkMotionDocument(accessTo(pages), {
      reexport: false,
    });

    expect(
      inventory.groups.map((group) => [
        group.pageIndex,
        group.pageName,
        group.name,
        rowIds(group),
      ]),
    ).toEqual([
      [0, "First", "Front screen", ["2:2"]],
      [0, "First", "Back screen", ["1:3", "1:2"]],
      [1, "Second", "Other", ["3:2"]],
    ]);
    expect(inventory.limit).toBe(MOTION_IMPORT_MAX_AMBIENT_NODES);
    expect(inventory.truncated).toBe(false);
    expect(inventory.allPagesLoaded).toBe(true);
    expect(countMotionInventoryRows(inventory)).toBe(4);
  });

  it("lists what Import Motion just wrote: every layer imported and looping", async () => {
    const { pages, layers } = makePages();

    const { inventory, reexport } = await walkMotionDocument(accessTo(pages), {
      reexport: true,
    });

    expect(reexport).toMatchObject({ added: 3, updated: 0, unchanged: 1 });
    const rows = inventory.groups.flatMap((group) => group.rows);
    expect(rows.map((row) => [row.status, row.exported, row.repeat])).toEqual(
      Array(4).fill(["ok", true, "loop"]),
    );
    expect(stored(layers.a).repeat_type).toBe("LoopForever");
    expect(inventory.groups.map((group) => group.exportCount)).toEqual([
      1, 2, 1,
    ]);
  });

  it("stops listing at the node budget and says so, but Import Motion still exports every layer", async () => {
    const { pages, layers } = makePages();

    const result = await walkMotionDocument(accessTo(pages), {
      reexport: true,
      // The first frame and its first layer.
      maxNodes: 2,
    });

    expect(result.audit.truncated).toBe(true);
    expect(result.audit.nodesVisited).toBe(2);
    expect(result.inventory.truncated).toBe(true);
    expect(result.inventory.nodesVisited).toBe(2);
    expect(countMotionInventoryRows(result.inventory)).toBe(1);
    // Nothing is left out of the import.
    expect(result.reexport).toMatchObject({ added: 3, unchanged: 1 });
    for (const layer of [layers.a, layers.b, layers.c]) {
      expect(stored(layer).repeat_type).toBe("LoopForever");
    }
  });

  it("stops reading at the node budget when it only checks", async () => {
    const { pages } = makePages();
    const visited: string[] = [];

    const result = await walkMotionDocument(accessTo(pages), {
      reexport: false,
      maxNodes: 2,
      skipSubtree: (node) => {
        visited.push(node.id);
        return false;
      },
    });

    expect(result.audit.truncated).toBe(true);
    expect(countMotionInventoryRows(result.inventory)).toBe(1);
    // After the budget is used up, the next layer and each further top-level node is looked at
    // once to find that out; nothing below them is read.
    expect(visited).toEqual(["1:1", "1:2", "1:3", "2:1", "3:1"]);
  });

  it("checks a layer for which the skip test fails, but writes nothing to it or below it", () => {
    const child = animated("1:3", "Child");
    const parent = makeMotionNode({
      id: "1:2",
      name: "Parent",
      manualKeyframeTracks: opacityTracks(),
      children: [child],
    });
    const sibling = animated("1:4", "Sibling");
    const frame = container("1:1", "Screen", "FRAME", [parent, sibling]);

    const inspection = inspectMotionTree(frame, {
      reexport: true,
      skipSubtree: (node) => {
        if (node.id === "1:2") throw new Error("cannot read");
        return false;
      },
    });

    expect(parent.sharedData.squoosh_ambient).toBeUndefined();
    expect(child.sharedData.squoosh_ambient).toBeUndefined();
    expect(sibling.sharedData.squoosh_ambient).toBeDefined();
    expect(inspection.reexport).toMatchObject({ added: 1 });
    // Both are still listed, as not imported.
    expect(
      inspection.audit.issues.map((issue) => [issue.kind, issue.nodeId]),
    ).toEqual([
      ["not_exported", "1:2"],
      ["not_exported", "1:3"],
    ]);
  });

  it("names a layer that cannot be exported once, not also in the count of unreadable layers", () => {
    const broken = makeMotionNode({ id: "1:2", name: "Broken" });
    Object.defineProperty(broken, "manualKeyframeTracks", {
      enumerable: true,
      get: () => {
        throw new Error("removed");
      },
    });
    const frame = container("1:1", "Screen", "FRAME", [broken]);

    const withExport = inspectMotionTree(frame, { reexport: true });
    const checkOnly = inspectMotionTree(frame);

    expect(withExport.reexport!.warnings).toEqual([
      {
        nodeId: "1:2",
        nodeName: "Broken",
        property: "motion",
        reason:
          "The Motion data of this layer could not be read, so it was not exported",
      },
    ]);
    expect(withExport.audit.unreadableNodes).toBe(0);
    expect(checkOnly.audit.unreadableNodes).toBe(1);
  });
});

describe("Setting the repeat of one listed layer", () => {
  function makeScreen() {
    const target = animated("1:2", "Target", { exported: true });
    const child = animated("1:3", "Child of target", { exported: true });
    target.children = [child];
    const sibling = animated("1:4", "Sibling", { exported: true });
    const frame = container("1:1", "Screen", "FRAME", [target, sibling]);
    return { target, child, sibling, frame };
  }

  it("writes only that layer", () => {
    const { target, child, sibling } = makeScreen();
    const childBefore = child.sharedData.squoosh_ambient;
    const siblingBefore = sibling.sharedData.squoosh_ambient;

    const result = setStoredMotionRepeat(target, "NoRepeat");

    expect(result).toEqual({ ok: true, written: true, warnings: [] });
    expect(stored(target).repeat_type).toBe("NoRepeat");
    expect(child.sharedData.squoosh_ambient).toBe(childBefore);
    expect(sibling.sharedData.squoosh_ambient).toBe(siblingBefore);
  });

  it("is shown by the list, and leaves the layer up to date", () => {
    const { target, frame } = makeScreen();

    setStoredMotionRepeat(target, "NoRepeat");

    const rows = groupsOf(frame)[0].rows;
    expect(
      Object.fromEntries(rows.map((row) => [row.nodeId, row.repeat])),
    ).toEqual({ "1:2": "once", "1:3": "loop", "1:4": "loop" });
    expect(rows.every((row) => row.status === "ok")).toBe(true);
  });

  it.each(["Reverse", "Alternate"])(
    "keeps the stored direction %s",
    (direction) => {
      const { target } = makeScreen();
      patchStored(target, { direction });

      setStoredMotionRepeat(target, "NoRepeat");

      expect(stored(target)).toMatchObject({
        repeat_type: "NoRepeat",
        direction,
      });
    },
  );

  it("survives the next Import Motion", () => {
    const { target, frame } = makeScreen();
    setStoredMotionRepeat(target, "NoRepeat");

    const { reexport } = inspectMotionTree(frame, { reexport: true });

    expect(reexport).toMatchObject({ added: 0, updated: 0, unchanged: 3 });
    expect(stored(target).repeat_type).toBe("NoRepeat");
  });

  it("does not write when the repeat is already the wanted one", () => {
    const { target } = makeScreen();
    const write = jest.spyOn(target, "setSharedPluginData");

    const result = setStoredMotionRepeat(target, "LoopForever");

    expect(result).toEqual({ ok: true, written: false, warnings: [] });
    expect(write).not.toHaveBeenCalled();
  });

  it("brings an out-of-date import up to date with the new repeat", () => {
    const { target, frame } = makeScreen();
    target.manualKeyframeTracks = { ROTATION: floatTrack(0, 90) };
    expect(
      groupsOf(frame)[0].rows.find((r) => r.nodeId === "1:2")!.status,
    ).toBe("stale");

    setStoredMotionRepeat(target, "NoRepeat");

    const row = groupsOf(frame)[0].rows.find((r) => r.nodeId === "1:2")!;
    expect(row).toMatchObject({
      status: "ok",
      repeat: "once",
      properties: ["rotation"],
    });
  });

  it("replaces a stored repeat count or an unknown name without a note", () => {
    const { target } = makeScreen();
    patchStored(target, { repeat_type: { Repeat: 3 } });
    expect(setStoredMotionRepeat(target, "LoopForever").warnings).toEqual([]);
    expect(stored(target).repeat_type).toBe("LoopForever");

    patchStored(target, { repeat_type: "PingPong" });
    expect(setStoredMotionRepeat(target, "LoopForever").warnings).toEqual([]);
    expect(stored(target).repeat_type).toBe("LoopForever");
  });

  it("changes only the repeat inside an import whose keyframes are gone", () => {
    const { target } = makeScreen();
    patchStored(target, { direction: "Alternate" });
    target.manualKeyframeTracks = {};
    const before = stored(target);

    const result = setStoredMotionRepeat(target, "NoRepeat");

    expect(result).toMatchObject({ ok: true, written: true });
    expect(stored(target)).toEqual({ ...before, repeat_type: "NoRepeat" });
  });

  it("refuses a layer that has no import", () => {
    const layer = animated("1:2", "Never imported");

    const result = setStoredMotionRepeat(layer, "NoRepeat");

    expect(result).toEqual({
      ok: false,
      written: false,
      reason: "no_export",
      warnings: [],
    });
    expect(layer.sharedData.squoosh_ambient).toBeUndefined();
  });

  it("refuses an import that cannot be read when there is nothing to export again", () => {
    const layer = makeMotionNode({
      id: "1:2",
      manualKeyframeTracks: {},
      sharedData: { squoosh_ambient: "{not json" },
    });

    const result = setStoredMotionRepeat(layer, "NoRepeat");

    expect(result).toMatchObject({ ok: false, reason: "unreadable" });
    expect(layer.sharedData.squoosh_ambient).toBe("{not json");
  });
});

describe("Clearing the import of one listed layer", () => {
  it("removes the import of that layer only", () => {
    const child = animated("1:3", "Child", { exported: true });
    const target = animated("1:2", "Target", { exported: true });
    target.children = [child];
    const childBefore = child.sharedData.squoosh_ambient;

    expect(clearAmbientExport(target)).toBe(true);

    expect(target.sharedData.squoosh_ambient).toBe("");
    expect(child.sharedData.squoosh_ambient).toBe(childBefore);
  });

  it("reports a layer without an import as nothing to clear", () => {
    const layer = animated("1:2", "Never imported");

    expect(clearAmbientExport(layer)).toBe(false);
    expect(layer.sharedData.squoosh_ambient).toBeUndefined();
  });

  it("leaves a layer with keyframes listed as not imported, and drops one without", () => {
    const withKeyframes = animated("1:2", "Still animated", { exported: true });
    const orphan = animated("1:3", "Orphan", { exported: true });
    orphan.manualKeyframeTracks = {};

    clearAmbientExport(withKeyframes);
    clearAmbientExport(orphan);

    expect(inspectMotionNode(withKeyframes, null).row).toMatchObject({
      status: "not_exported",
      exported: false,
      repeat: null,
    });
    expect(inspectMotionNode(orphan, null).row).toBeNull();
  });
});

describe("Issues of one layer after an edit of its row", () => {
  const limit: MotionIssue = {
    severity: "error",
    code: "over_node_limit",
    nodeId: "1:2",
    message: "dropped",
  };
  const stale: MotionIssue = {
    severity: "warning",
    code: "stale",
    nodeId: "1:2",
    message: "stale",
  };
  const other: MotionIssue = {
    severity: "warning",
    code: "stale",
    nodeId: "1:9",
    message: "other layer",
  };
  const general: MotionIssue = {
    severity: "info",
    code: "check_truncated",
    message: "stopped",
  };

  it("replaces the issues of that layer and keeps everything else", () => {
    const fresh: MotionIssue = {
      severity: "warning",
      code: "unsupported_tracks",
      nodeId: "1:2",
      message: "tracks",
    };

    expect(
      replaceMotionNodeIssues([limit, stale, other, general], "1:2", [fresh]),
    ).toEqual([limit, other, general, fresh]);
  });

  it("removes the issues of a layer that has none left", () => {
    expect(replaceMotionNodeIssues([stale, other], "1:2", [])).toEqual([other]);
  });

  it("turns the findings of one layer into issues", () => {
    expect(
      motionIssuesFromFindings("1:2", "Needle", [
        { kind: "stale", message: "m", hint: "h" },
        { kind: "over_node_limit", message: "m2", hint: "h2" },
      ]),
    ).toEqual([
      {
        severity: "warning",
        code: "stale",
        nodeId: "1:2",
        nodeName: "Needle",
        message: "m",
        hint: "h",
      },
      {
        severity: "error",
        code: "over_node_limit",
        nodeId: "1:2",
        nodeName: "Needle",
        message: "m2",
        hint: "h2",
      },
    ]);
  });
});
