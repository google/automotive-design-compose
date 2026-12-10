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

// Tests for the document-wide Import Motion and Check Motion: reexportMotionTree in
// src/plugin/motion_audit.ts, readStoredMotionOptions in src/plugin/motion_extractor.ts, and
// src/plugin/motion_document.ts.

import { reexportMotionTree } from "../../src/plugin/motion_audit";
import {
  createMotionWalkQueue,
  mergeMotionWalkRequests,
  MotionDocumentAccess,
  motionIssuesFromDocumentWalk,
  MotionPage,
  MotionWalkRequest,
  walkMotionDocument,
} from "../../src/plugin/motion_document";
import { readStoredMotionOptions } from "../../src/plugin/motion_extractor";
import { MotionCapableNode } from "../../src/plugin/motion_types";
import {
  exportAmbient,
  floatTrack,
  makeMotionNode,
  MockMotionNode,
  opacityTracks,
} from "./motion_test_nodes";

/** The stored Ambient export of a node, parsed. */
function stored(node: MockMotionNode): Record<string, unknown> {
  return JSON.parse(node.sharedData.squoosh_ambient);
}

/** A layer with keyframes and a stored export that has the given repeat and direction. */
function makeExportedLayer(
  id: string,
  options: { repeat_type?: unknown; direction?: unknown },
): MockMotionNode {
  const layer = makeMotionNode({
    id,
    name: `Layer ${id}`,
    manualKeyframeTracks: opacityTracks(),
  });
  exportAmbient(layer);
  const payload = stored(layer);
  delete payload.repeat_type;
  delete payload.direction;
  layer.sharedData.squoosh_ambient = JSON.stringify({
    ...payload,
    ...options,
  });
  return layer;
}

function makePage(name: string, children: MotionCapableNode[]): MotionPage {
  return { name, children };
}

function accessTo(pages: MotionPage[]): MotionDocumentAccess {
  return {
    loadAllPages: jest.fn(async () => pages),
    currentPage: jest.fn(() => pages[0]),
  };
}

describe("Stored Motion options", () => {
  it("gives a layer without an export the defaults: loop, normal direction", () => {
    const layer = makeMotionNode({ manualKeyframeTracks: opacityTracks() });

    expect(readStoredMotionOptions(layer)).toEqual({
      hasExport: false,
      repeatType: "LoopForever",
      direction: "Normal",
      invalid: [],
    });
  });

  it.each([
    [{ repeat_type: "NoRepeat", direction: "Reverse" }, "NoRepeat", "Reverse"],
    [
      { repeat_type: "LoopForever", direction: "Alternate" },
      "LoopForever",
      "Alternate",
    ],
    [
      { repeat_type: { Repeat: 3 }, direction: "Normal" },
      { Repeat: 3 },
      "Normal",
    ],
    // Spellings that the importer also reads.
    [
      { repeat_type: "loopforever", direction: "PLAYBACK_DIRECTION_ALTERNATE" },
      "LoopForever",
      "Alternate",
    ],
    [{ repeat_type: "NOREPEAT", direction: "reverse" }, "NoRepeat", "Reverse"],
  ])("keeps the stored values %j", (options, repeatType, direction) => {
    expect(readStoredMotionOptions(makeExportedLayer("1:1", options))).toEqual({
      hasExport: true,
      repeatType,
      direction,
      invalid: [],
    });
  });

  it("reads a missing value the way the importer does: once, normal direction", () => {
    expect(readStoredMotionOptions(makeExportedLayer("1:1", {}))).toEqual({
      hasExport: true,
      repeatType: "NoRepeat",
      direction: "Normal",
      invalid: [],
    });
  });

  it.each([["PingPong"], ["Once"], ["Loop"], ["LoopForever "], [""]])(
    "reads the repeat name %j as once, because the importer plays it once",
    (name) => {
      expect(
        readStoredMotionOptions(
          makeExportedLayer("1:1", { repeat_type: name, direction: "Reverse" }),
        ),
      ).toEqual({
        hasExport: true,
        repeatType: "NoRepeat",
        repeatPlayedOnceName: name,
        direction: "Reverse",
        invalid: [],
      });
    },
  );

  it.each([["NoRepeat"], ["norepeat"], ["LOOPFOREVER"], ["loopForever"]])(
    "does not flag the known repeat name %j",
    (name) => {
      const result = readStoredMotionOptions(
        makeExportedLayer("1:1", { repeat_type: name }),
      );

      expect(result.repeatPlayedOnceName).toBeUndefined();
      expect(result.invalid).toEqual([]);
    },
  );

  it.each([
    [{ repeat_type: { Repeat: -1 } }, ['repeat {"Repeat":-1}']],
    [{ repeat_type: { Repeat: 1.5 } }, ['repeat {"Repeat":1.5}']],
    [{ repeat_type: { Repeat: 4294967296 } }, ['repeat {"Repeat":4294967296}']],
    [{ repeat_type: { Count: 2 } }, ['repeat {"Count":2}']],
    [{ repeat_type: [3] }, ["repeat [3]"]],
    [{ repeat_type: true }, ["repeat true"]],
    [{ repeat_type: null }, ["repeat null"]],
    [
      { repeat_type: "LoopForever", direction: "Sideways" },
      ['direction "Sideways"'],
    ],
    [{ repeat_type: 7, direction: null }, ["repeat 7", "direction null"]],
  ])(
    "replaces values that the importer cannot read %j by the defaults and names them",
    (options, invalid) => {
      const result = readStoredMotionOptions(makeExportedLayer("1:1", options));

      expect(result.invalid).toEqual(invalid);
      expect(result.repeatPlayedOnceName).toBeUndefined();
      if (invalid.some((text) => text.startsWith("repeat"))) {
        expect(result.repeatType).toBe("LoopForever");
      }
      if (invalid.some((text) => text.startsWith("direction"))) {
        expect(result.direction).toBe("Normal");
      }
    },
  );

  it("keeps the largest repeat count that the importer reads", () => {
    expect(
      readStoredMotionOptions(
        makeExportedLayer("1:1", { repeat_type: { Repeat: 4294967295 } }),
      ),
    ).toMatchObject({ repeatType: { Repeat: 4294967295 }, invalid: [] });
  });

  it("uses the defaults for an export that cannot be read", () => {
    const layer = makeMotionNode({
      manualKeyframeTracks: opacityTracks(),
      sharedData: { squoosh_ambient: "{not json" },
    });

    expect(readStoredMotionOptions(layer)).toEqual({
      hasExport: true,
      repeatType: "LoopForever",
      direction: "Normal",
      invalid: ["an export that cannot be read"],
    });
  });

  it("reads the first entry of an export stored as an array", () => {
    const layer = makeExportedLayer("1:1", {});
    layer.sharedData.squoosh_ambient = JSON.stringify([
      { ...stored(layer), repeat_type: "NoRepeat", direction: "Alternate" },
    ]);

    expect(readStoredMotionOptions(layer)).toEqual({
      hasExport: true,
      repeatType: "NoRepeat",
      direction: "Alternate",
      invalid: [],
    });
  });
});

describe("Document-wide Motion export", () => {
  it("exports a new layer with the defaults", () => {
    const layer = makeMotionNode({
      id: "1:2",
      name: "New",
      manualKeyframeTracks: opacityTracks(),
    });
    const frame = makeMotionNode({
      id: "1:1",
      manualKeyframeTracks: {},
      children: [layer],
    });

    const result = reexportMotionTree(frame);

    expect(result).toEqual({
      apiAvailable: true,
      added: 1,
      updated: 0,
      unchanged: 0,
      warnings: [],
    });
    expect(stored(layer)).toMatchObject({
      repeat_type: "LoopForever",
      direction: "Normal",
      trigger: "OnVisible",
    });
    expect(frame.sharedData.squoosh_ambient).toBeUndefined();
  });

  it("keeps the repeat and the direction of every layer when it exports again", () => {
    const once = makeExportedLayer("1:2", {
      repeat_type: "NoRepeat",
      direction: "Reverse",
    });
    const alternate = makeExportedLayer("1:3", {
      repeat_type: "LoopForever",
      direction: "Alternate",
    });
    const counted = makeExportedLayer("1:4", {
      repeat_type: { Repeat: 2 },
      direction: "Normal",
    });
    // Edit the keyframes of every layer, as a designer would between two exports.
    for (const layer of [once, alternate, counted]) {
      layer.manualKeyframeTracks = { ROTATION: floatTrack(0, 90) };
    }
    const frame = makeMotionNode({
      id: "1:1",
      manualKeyframeTracks: {},
      children: [once, alternate, counted],
    });

    const result = reexportMotionTree(frame);

    expect(result).toMatchObject({ added: 0, updated: 3, unchanged: 0 });
    expect(result.warnings).toEqual([]);
    expect(stored(once)).toMatchObject({
      repeat_type: "NoRepeat",
      direction: "Reverse",
    });
    expect(stored(alternate)).toMatchObject({
      repeat_type: "LoopForever",
      direction: "Alternate",
    });
    expect(stored(counted)).toMatchObject({
      repeat_type: { Repeat: 2 },
      direction: "Normal",
    });
    // The new keyframes are in the export.
    for (const layer of [once, alternate, counted]) {
      expect(Object.keys(stored(layer).timelines as object)).toEqual([
        "rotation",
      ]);
    }
  });

  it("does not write a layer whose export is already up to date", () => {
    const layer = makeMotionNode({
      id: "1:2",
      manualKeyframeTracks: opacityTracks(),
    });
    exportAmbient(layer);
    const before = layer.sharedData.squoosh_ambient;
    const write = jest.spyOn(layer, "setSharedPluginData");

    const result = reexportMotionTree(layer);

    expect(result).toMatchObject({ added: 0, updated: 0, unchanged: 1 });
    expect(write).not.toHaveBeenCalled();
    expect(layer.sharedData.squoosh_ambient).toBe(before);
  });

  it("keeps a layer with an unknown repeat name playing once and says so", () => {
    const legacy = makeExportedLayer("1:2", { repeat_type: "PingPong" });

    const result = reexportMotionTree(legacy);

    expect(result).toMatchObject({ added: 0, updated: 1, unchanged: 0 });
    expect(stored(legacy)).toMatchObject({
      repeat_type: "NoRepeat",
      direction: "Normal",
    });
    expect(result.warnings).toEqual([
      {
        nodeId: "1:2",
        nodeName: "Layer 1:2",
        property: "squoosh_ambient",
        reason:
          'The stored export had repeat "PingPong". The importer plays every repeat name other than "LoopForever" once, so the layer keeps playing once and the export now says "NoRepeat"',
        kind: "legacy_options",
      },
    ]);

    // The export now holds a name the importer knows: nothing more to write or to report.
    const again = reexportMotionTree(legacy);

    expect(again).toMatchObject({ added: 0, updated: 0, unchanged: 1 });
    expect(again.warnings).toEqual([]);
  });

  it("replaces a stored repeat that the importer cannot read by the default and says so", () => {
    const broken = makeExportedLayer("1:2", {
      repeat_type: 7,
      direction: "Alternate",
    });

    const result = reexportMotionTree(broken);

    expect(result).toMatchObject({ added: 0, updated: 1, unchanged: 0 });
    expect(stored(broken)).toMatchObject({
      repeat_type: "LoopForever",
      direction: "Alternate",
    });
    expect(result.warnings).toEqual([
      {
        nodeId: "1:2",
        nodeName: "Layer 1:2",
        property: "squoosh_ambient",
        reason:
          "The stored export had repeat 7, which is not valid. The default was used instead (Repeat: Loop, Direction: Normal)",
        kind: "legacy_options",
      },
    ]);
  });

  it("keeps a valid direction when the repeat name is unknown", () => {
    const legacy = makeExportedLayer("1:2", {
      repeat_type: "PingPong",
      direction: "Alternate",
    });

    reexportMotionTree(legacy);

    expect(stored(legacy)).toMatchObject({
      repeat_type: "NoRepeat",
      direction: "Alternate",
    });
  });

  it("leaves an export without keyframes alone", () => {
    const orphan = makeExportedLayer("1:2", { repeat_type: "PingPong" });
    orphan.manualKeyframeTracks = {};
    const before = orphan.sharedData.squoosh_ambient;

    const result = reexportMotionTree(orphan);

    expect(result).toMatchObject({ added: 0, updated: 0, unchanged: 0 });
    expect(result.warnings).toEqual([]);
    expect(orphan.sharedData.squoosh_ambient).toBe(before);
  });

  it("does not export instances or anything inside them", () => {
    const sublayer = makeMotionNode({
      id: "I1:2;9:9",
      manualKeyframeTracks: opacityTracks(),
    });
    const existing = makeExportedLayer("I1:2;9:8", { repeat_type: "NoRepeat" });
    const before = existing.sharedData.squoosh_ambient;
    const instance = makeMotionNode({
      id: "1:2",
      type: "INSTANCE",
      manualKeyframeTracks: opacityTracks(),
      children: [sublayer, existing],
    });
    const frame = makeMotionNode({
      id: "1:1",
      manualKeyframeTracks: {},
      children: [instance],
    });

    const result = reexportMotionTree(frame);

    expect(result).toMatchObject({ added: 0, updated: 0, unchanged: 0 });
    expect(instance.sharedData.squoosh_ambient).toBeUndefined();
    expect(sublayer.sharedData.squoosh_ambient).toBeUndefined();
    expect(existing.sharedData.squoosh_ambient).toBe(before);
  });

  it("skips the subtrees it is told to skip", () => {
    const clone = makeMotionNode({
      id: "1:3",
      manualKeyframeTracks: opacityTracks(),
    });
    const preview = makeMotionNode({
      id: "1:2",
      manualKeyframeTracks: {},
      children: [clone],
    });
    const frame = makeMotionNode({
      id: "1:1",
      manualKeyframeTracks: {},
      children: [preview],
    });

    const result = reexportMotionTree(frame, {
      skipSubtree: (node) => node.id === "1:2",
    });

    expect(result).toMatchObject({ added: 0 });
    expect(clone.sharedData.squoosh_ambient).toBeUndefined();
  });

  it("reports a layer it cannot read and goes on with the others", () => {
    const broken = makeMotionNode({ id: "1:2", name: "Broken" });
    Object.defineProperty(broken, "manualKeyframeTracks", {
      enumerable: true,
      get: () => {
        throw new Error("node was removed");
      },
    });
    const healthy = makeMotionNode({
      id: "1:3",
      manualKeyframeTracks: opacityTracks(),
    });
    const frame = makeMotionNode({
      id: "1:1",
      manualKeyframeTracks: {},
      children: [broken, healthy],
    });

    const result = reexportMotionTree(frame);

    expect(result).toMatchObject({ added: 1 });
    expect(result.warnings).toEqual([
      {
        nodeId: "1:2",
        nodeName: "Broken",
        property: "motion",
        reason:
          "The Motion data of this layer could not be read, so it was not exported",
      },
    ]);
  });

  it("warns about animation styles and unsupported tracks as the selection export does", () => {
    const layer = makeMotionNode({
      id: "1:2",
      name: "Styled",
      manualKeyframeTracks: {
        OPACITY: floatTrack(0, 1),
        effects: { "0": floatTrack(0, 8) },
      },
      animationStyles: [{ id: "S:fade" }],
    });

    const result = reexportMotionTree(layer);

    expect(result.warnings.map((w) => w.kind)).toEqual([
      "animation_styles",
      "unsupported_track",
    ]);
    expect(result.added).toBe(1);
  });
});

describe("Document walk", () => {
  function makeDocument() {
    const fresh = makeMotionNode({
      id: "1:2",
      name: "Fresh",
      manualKeyframeTracks: opacityTracks(),
    });
    const frameOne = makeMotionNode({
      id: "1:1",
      name: "Screen",
      manualKeyframeTracks: {},
      children: [fresh],
    });
    const alternate = makeExportedLayer("2:2", {
      repeat_type: "LoopForever",
      direction: "Alternate",
    });
    alternate.manualKeyframeTracks = { ROTATION: floatTrack(0, 90) };
    const legacy = makeExportedLayer("2:3", { repeat_type: "PingPong" });
    const frameTwo = makeMotionNode({
      id: "2:1",
      name: "Other screen",
      manualKeyframeTracks: {},
      children: [alternate, legacy],
    });
    const pages = [
      makePage("Page 1", [frameOne]),
      makePage("Page 2", [frameTwo]),
    ];
    return { pages, fresh, alternate, legacy };
  }

  it("exports the layers of every page, whatever is selected", async () => {
    const { pages, fresh, alternate, legacy } = makeDocument();
    const access = accessTo(pages);
    const progress: Array<[number, number]> = [];

    const result = await walkMotionDocument(access, {
      reexport: true,
      onProgress: (pageIndex, pageCount) =>
        progress.push([pageIndex, pageCount]),
    });

    expect(access.loadAllPages).toHaveBeenCalledTimes(1);
    expect(access.currentPage).not.toHaveBeenCalled();
    expect(result.allPagesLoaded).toBe(true);
    expect(result.pageCount).toBe(2);
    expect(progress).toEqual([
      [0, 2],
      [1, 2],
    ]);
    expect(result.reexport).toMatchObject({
      apiAvailable: true,
      added: 1,
      updated: 2,
      unchanged: 0,
    });
    expect(stored(fresh)).toMatchObject({
      repeat_type: "LoopForever",
      direction: "Normal",
    });
    expect(stored(alternate)).toMatchObject({
      repeat_type: "LoopForever",
      direction: "Alternate",
    });
    // The unknown repeat name is played once by the importer, so it stays once.
    expect(stored(legacy)).toMatchObject({
      repeat_type: "NoRepeat",
      direction: "Normal",
    });
    // After the export nothing is out of date; only the rewritten option is left to report.
    expect(result.audit.issues).toEqual([]);
    expect(
      motionIssuesFromDocumentWalk(result).map((i) => [
        i.severity,
        i.code,
        i.nodeId,
      ]),
    ).toEqual([["info", "legacy_options", "2:3"]]);
  });

  it("only reads when it is asked to check", async () => {
    const { pages, fresh, alternate } = makeDocument();
    const before = alternate.sharedData.squoosh_ambient;

    const result = await walkMotionDocument(accessTo(pages), {
      reexport: false,
    });

    expect(result.reexport).toBeNull();
    expect(fresh.sharedData.squoosh_ambient).toBeUndefined();
    expect(alternate.sharedData.squoosh_ambient).toBe(before);
    expect(result.audit.issues.map((i) => [i.kind, i.nodeId])).toEqual([
      ["not_exported", "1:2"],
      ["stale", "2:2"],
      ["stale", "2:3"],
    ]);
  });

  it("falls back to the current page and says so when the pages cannot be loaded", async () => {
    const { pages, fresh, alternate } = makeDocument();
    const before = alternate.sharedData.squoosh_ambient;
    const access: MotionDocumentAccess = {
      loadAllPages: jest.fn(async () => {
        throw new Error("cannot load pages");
      }),
      currentPage: jest.fn(() => pages[0]),
    };

    const result = await walkMotionDocument(access, { reexport: true });

    expect(result.allPagesLoaded).toBe(false);
    expect(result.pageCount).toBe(1);
    expect(result.reexport).toMatchObject({ added: 1, updated: 0 });
    expect(fresh.sharedData.squoosh_ambient).toBeDefined();
    expect(alternate.sharedData.squoosh_ambient).toBe(before);
    expect(motionIssuesFromDocumentWalk(result)).toEqual([
      {
        severity: "warning",
        code: "pages_not_loaded",
        message:
          "Only the current page was looked at, because the other pages could not be loaded",
        hint: expect.any(String),
      },
    ]);
  });

  it("yields to the host between top-level nodes when its time is up", async () => {
    const units = [1, 2, 3, 4].map((i) =>
      makeMotionNode({ id: `1:${i}`, manualKeyframeTracks: opacityTracks() }),
    );
    let time = 0;
    const yieldToHost = jest.fn(async () => undefined);

    await walkMotionDocument(accessTo([makePage("Page 1", units)]), {
      reexport: false,
      yieldToHost,
      yieldAfterMs: 20,
      // Every top-level node takes 15 ms.
      now: () => (time += 15) - 15,
    });

    // 15 ms after the first node: no yield. 30 ms after the second: yield, and so on.
    expect(yieldToHost).toHaveBeenCalledTimes(2);
  });

  it("shares one node budget between all pages", async () => {
    const pageOne = makePage(
      "Page 1",
      [1, 2].map((i) =>
        makeMotionNode({ id: `1:${i}`, manualKeyframeTracks: opacityTracks() }),
      ),
    );
    const pageTwo = makePage("Page 2", [
      makeMotionNode({ id: "2:1", manualKeyframeTracks: opacityTracks() }),
    ]);

    const result = await walkMotionDocument(accessTo([pageOne, pageTwo]), {
      reexport: false,
      maxNodes: 2,
    });

    expect(result.audit.nodesVisited).toBe(2);
    expect(result.audit.truncated).toBe(true);
    expect(result.audit.issues.map((i) => i.nodeId)).toEqual(["1:1", "1:2"]);
    expect(motionIssuesFromDocumentWalk(result).map((i) => i.code)).toEqual([
      "not_exported",
      "not_exported",
      "check_truncated",
    ]);
  });

  it("reports that Motion is not available for a document without the Motion API", async () => {
    const plain: MotionCapableNode = {
      id: "1:1",
      name: "Plain",
      type: "FRAME",
    };

    const result = await walkMotionDocument(
      accessTo([makePage("Page 1", [plain])]),
      { reexport: true },
    );

    expect(result.reexport).toMatchObject({ apiAvailable: false, added: 0 });
    expect(motionIssuesFromDocumentWalk(result).map((i) => i.code)).toEqual([
      "motion_unavailable",
    ]);
  });

  it("lists what the export left out once, not once for the export and once for the check", async () => {
    const layer = makeMotionNode({
      id: "1:2",
      name: "Styled",
      manualKeyframeTracks: {
        OPACITY: {
          keyframes: [
            { timelinePosition: 0, value: { type: "FLOAT", value: 0 } },
            {
              timelinePosition: 1,
              value: { type: "VECTOR", value: { x: 1, y: 1 } },
            },
            { timelinePosition: 2, value: { type: "FLOAT", value: 1 } },
          ],
        },
        effects: { "0": floatTrack(0, 8) },
      },
      animationStyles: [{ id: "S:fade" }],
    });
    const frame = makeMotionNode({
      id: "1:1",
      manualKeyframeTracks: {},
      children: [layer],
    });

    const result = await walkMotionDocument(
      accessTo([makePage("Page 1", [frame])]),
      { reexport: true },
    );

    expect(result.reexport).toMatchObject({ added: 1 });
    expect(
      motionIssuesFromDocumentWalk(result).map((i) => [
        i.code,
        i.nodeId,
        i.message,
      ]),
    ).toEqual([
      ["animation_styles", "1:2", expect.stringContaining("not exported")],
      [
        "unsupported_tracks",
        "1:2",
        "Motion tracks that are not exported: effects; Motion tracks that are only partly exported: OPACITY",
      ],
    ]);
  });
});

describe("Document walk requests", () => {
  const check: MotionWalkRequest = { reexport: false, notify: true };
  const silentCheck: MotionWalkRequest = { reexport: false, notify: false };
  const importAll: MotionWalkRequest = { reexport: true, notify: true };
  const refresh: MotionWalkRequest = {
    reexport: false,
    notify: false,
    summaryOverride: "Cleared squoosh_ambient on 2 nodes",
  };

  it.each([
    ["an import and a later check stay an import", importAll, check, importAll],
    [
      "a check and a later import become an import",
      check,
      importAll,
      importAll,
    ],
    [
      "a check with a toast keeps its toast and its own result after a refresh",
      check,
      refresh,
      check,
    ],
    [
      "a refresh gives way to a later check with a toast",
      refresh,
      check,
      check,
    ],
    [
      "a refresh keeps its status text next to a silent check",
      silentCheck,
      refresh,
      refresh,
    ],
    [
      "an import shows its own result after a refresh",
      refresh,
      importAll,
      importAll,
    ],
    [
      "the later of two refreshes keeps its text",
      { ...refresh, summaryOverride: "Cleared squoosh_ambient on 1 node" },
      refresh,
      refresh,
    ],
  ])("merges two waiting requests: %s", (_name, first, second, merged) => {
    expect(mergeMotionWalkRequests(first, second)).toEqual(merged);
  });

  /** A runner whose walks finish only when the test says so. */
  function makeRunner() {
    const started: MotionWalkRequest[] = [];
    const finish: Array<(error?: Error) => void> = [];
    const run = jest.fn(
      (request: MotionWalkRequest) =>
        new Promise<void>((resolve, reject) => {
          started.push(request);
          finish.push((error) => (error ? reject(error) : resolve()));
        }),
    );
    return { run, started, finish };
  }

  /** Lets the queue go on after a walk has finished. */
  async function settle(): Promise<void> {
    for (let i = 0; i < 5; i++) {
      await Promise.resolve();
    }
  }

  it("runs a check that arrives during an import once, afterwards", async () => {
    const { run, started, finish } = makeRunner();
    const submit = createMotionWalkQueue(run);

    const done = submit(importAll);
    submit(check);
    expect(started).toEqual([importAll]);

    finish[0]();
    await settle();
    expect(started).toEqual([importAll, check]);

    finish[1]();
    await done;
    expect(run).toHaveBeenCalledTimes(2);
  });

  it("does not replace a waiting import by a later check", async () => {
    const { run, started, finish } = makeRunner();
    const submit = createMotionWalkQueue(run);

    const done = submit(silentCheck);
    submit(importAll);
    submit(check);

    finish[0]();
    await settle();
    expect(started).toEqual([silentCheck, importAll]);

    finish[1]();
    await done;
    expect(run).toHaveBeenCalledTimes(2);
  });

  it("goes on with what waits when a walk fails, and runs again later", async () => {
    const { run, started, finish } = makeRunner();
    const submit = createMotionWalkQueue(run);

    const done = submit(importAll);
    submit(check);

    finish[0](new Error("walk failed"));
    await settle();
    expect(started).toEqual([importAll, check]);

    finish[1]();
    await done;

    const later = submit(silentCheck);
    expect(started).toEqual([importAll, check, silentCheck]);
    finish[2]();
    await later;
  });
});
