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

// Tests for src/plugin/motion_extractor.ts: per-node export outcomes, animation style warnings,
// the Entry row and the write step of Import Motion. The older tests for the same module are in
// motion_extractor.test.ts.

import {
  buildMotionEntryTransition,
  extractMotionFromNodeTree,
  extractNodeMotion,
  findMotionEntryRowOnVariant,
  findMotionEntryTransition,
  mergeMotionEntryIntoSquooshJson,
  MOTION_ANIMATION_STYLES_PROPERTY,
  MOTION_ANIMATION_STYLES_UNSUPPORTED_REASON,
  motionEntryRowMatches,
  writeExtractedMotion,
} from "../../src/plugin/motion_extractor";
import {
  MotionCapableNode,
  MotionKeyframeValue,
  MotionManualKeyframeTracks,
} from "../../src/plugin/motion_types";
import { floatTrack, makeMotionNode, opacityTracks } from "./motion_test_nodes";

describe("Figma Motion export: animation style warnings", () => {
  it("warns about animation styles instead of skipping them silently", () => {
    const styledOnly = makeMotionNode({
      id: "10:2",
      name: "Title",
      type: "TEXT",
      manualKeyframeTracks: {},
      animationStyles: [{ id: "S:text-stagger" }],
    });
    const styledAndKeyed = makeMotionNode({
      id: "10:3",
      name: "Badge",
      manualKeyframeTracks: opacityTracks(),
      animationStyles: [{ id: "S:fade" }],
    });
    const plain = makeMotionNode({
      id: "10:4",
      name: "Plain",
      manualKeyframeTracks: opacityTracks(),
      animationStyles: [],
    });
    const root = makeMotionNode({
      id: "10:1",
      name: "Root",
      manualKeyframeTracks: {},
      children: [styledOnly, styledAndKeyed, plain],
    });

    const { items, warnings, apiAvailable } = extractMotionFromNodeTree(root);

    expect(apiAvailable).toBe(true);
    // Hand-made keyframes still export; the style itself never does.
    expect(items.map((i) => i.nodeId)).toEqual(["10:3", "10:4"]);
    expect(warnings).toEqual([
      {
        nodeId: "10:2",
        nodeName: "Title",
        property: MOTION_ANIMATION_STYLES_PROPERTY,
        reason: MOTION_ANIMATION_STYLES_UNSUPPORTED_REASON,
        kind: "animation_styles",
      },
      {
        nodeId: "10:3",
        nodeName: "Badge",
        property: MOTION_ANIMATION_STYLES_PROPERTY,
        reason: MOTION_ANIMATION_STYLES_UNSUPPORTED_REASON,
        kind: "animation_styles",
      },
    ]);
  });

  it("detects the Motion API from animationStyles alone", () => {
    const styledOnly: MotionCapableNode = {
      id: "11:1",
      name: "Title",
      type: "TEXT",
      animationStyles: [{ id: "S:fade" }],
    };

    const { items, warnings, apiAvailable } =
      extractMotionFromNodeTree(styledOnly);

    expect(apiAvailable).toBe(true);
    expect(items).toEqual([]);
    expect(warnings).toHaveLength(1);
  });
});

describe("Figma Motion export: per-track outcomes", () => {
  const gradient = {
    type: "GRADIENT",
    value: {},
  } as unknown as MotionKeyframeValue;
  const vectorTrack = {
    keyframes: [
      { timelinePosition: 0, value: { type: "VECTOR", value: { x: 0, y: 0 } } },
      { timelinePosition: 1, value: { type: "VECTOR", value: { x: 4, y: 8 } } },
    ],
  };
  const redFill = {
    keyframes: [
      {
        timelinePosition: 0,
        value: { type: "COLOR", value: { r: 1, g: 0, b: 0 } },
      },
    ],
  };

  // [case, tracks, exported timeline keys, skipped tracks, partial tracks]
  it.each([
    [
      "a scalar track",
      { STROKE_WEIGHT: floatTrack(1, 2) },
      ["strokeWeight"],
      [],
      [],
    ],
    [
      "a vector track",
      { TRANSLATION_XY: vectorTrack },
      ["translateX", "translateY"],
      [],
      [],
    ],
    ["a solid fill", { fills: { "0": redFill } }, ["fills.0.solid"], [], []],
    [
      "a supported track without keyframes",
      { WIDTH: { keyframes: [] } },
      [],
      [],
      [],
    ],
    [
      "an unknown track without keyframes",
      { EMPTY_UNKNOWN: { keyframes: [] } },
      [],
      [],
      [],
    ],
    [
      "an unsupported track",
      { ITEM_SPACING: floatTrack(0, 8) },
      [],
      ["ITEM_SPACING"],
      [],
    ],
    [
      "an unsupported record of tracks",
      { effects: { "0": floatTrack(0, 8) } },
      [],
      ["effects"],
      [],
    ],
    [
      "a supported track with only wrong-typed keyframes",
      { HEIGHT: vectorTrack },
      [],
      ["HEIGHT"],
      [],
    ],
    [
      "a fill with only non-colour keyframes",
      {
        fills: {
          "2": { keyframes: [{ timelinePosition: 0, value: gradient }] },
        },
      },
      [],
      ["fills[2]"],
      [],
    ],
    [
      "a track with one wrong-typed keyframe",
      {
        OPACITY: {
          keyframes: [
            { timelinePosition: 0, value: { type: "FLOAT", value: 0 } },
            { timelinePosition: 1, value: gradient },
          ],
        },
      },
      ["opacity"],
      [],
      ["OPACITY"],
    ],
    [
      "an axis track replaced by a two-axis track",
      { TRANSLATION_X: floatTrack(0, 111), TRANSLATION_XY: vectorTrack },
      ["translateX", "translateY"],
      ["TRANSLATION_X"],
      [],
    ],
    [
      "a two-axis track with one axis replaced",
      { SCALE_XY: vectorTrack, SCALE_Y: floatTrack(1, 2) },
      ["scaleX", "scaleY"],
      [],
      ["SCALE_XY"],
    ],
  ])("reports %s", (_name, tracks, timelineKeys, skipped, partial) => {
    const node = makeMotionNode({
      manualKeyframeTracks: tracks as unknown as MotionManualKeyframeTracks,
    });

    const { item, skippedTracks, partialTracks } = extractNodeMotion(node);

    expect(
      item ? Object.keys(item.nodeAnimation.timelines).sort() : [],
    ).toEqual(timelineKeys);
    expect(skippedTracks).toEqual(skipped);
    expect(partialTracks).toEqual(partial);
  });

  it("warns about every unsupported or wrong-typed track and keeps the rest", () => {
    const node = makeMotionNode({
      manualKeyframeTracks: {
        STROKE_WEIGHT: floatTrack(1, 2),
        HEIGHT: vectorTrack,
        ITEM_SPACING: floatTrack(0, 8),
        effects: { "0": floatTrack(0, 8) },
        fills: {
          "0": redFill,
          "2": { keyframes: [{ timelinePosition: 0, value: gradient }] },
        },
      } as unknown as MotionManualKeyframeTracks,
    });

    const { item, warnings, skippedTracks } = extractNodeMotion(node);

    expect(Object.keys(item!.nodeAnimation.timelines).sort()).toEqual([
      "fills.0.solid",
      "strokeWeight",
    ]);
    expect(skippedTracks).toEqual([
      "HEIGHT",
      "ITEM_SPACING",
      "effects",
      "fills[2]",
    ]);
    // One warning per unsupported track and one per wrong-typed keyframe.
    expect([...new Set(warnings.map((w) => w.property))].sort()).toEqual(
      skippedTracks,
    );
    expect(warnings).toHaveLength(5);
  });

  it("returns no item and no outcomes for a node without Motion tracks", () => {
    const node: MotionCapableNode = { id: "1:1", name: "Bare", type: "FRAME" };

    expect(extractNodeMotion(node)).toEqual({
      item: null,
      warnings: [],
      skippedTracks: [],
      partialTracks: [],
    });
  });

  it("returns no item when every track with keyframes is skipped", () => {
    const node = makeMotionNode({
      manualKeyframeTracks: { PATH_TRIM_END: floatTrack(0, 1) },
    });

    const { item, skippedTracks } = extractNodeMotion(node);

    expect(item).toBeNull();
    expect(skippedTracks).toEqual(["PATH_TRIM_END"]);
  });

  it("treats a track named like an inherited Object property as unsupported", () => {
    const node = makeMotionNode({
      manualKeyframeTracks: {
        toString: floatTrack(0, 1),
        constructor: floatTrack(0, 1),
      } as unknown as MotionManualKeyframeTracks,
    });

    const { item, warnings, skippedTracks } = extractNodeMotion(node);

    expect(item).toBeNull();
    expect(skippedTracks).toEqual(["constructor", "toString"]);
    expect(warnings.map((w) => w.reason)).toEqual([
      "Unsupported Figma Motion track 'constructor' skipped",
      "Unsupported Figma Motion track 'toString' skipped",
    ]);
  });

  it("does not look at the children of the node", () => {
    const child = makeMotionNode({
      id: "1:2",
      manualKeyframeTracks: opacityTracks(),
    });
    const parent = makeMotionNode({
      id: "1:1",
      manualKeyframeTracks: {},
      children: [child],
    });

    expect(extractNodeMotion(parent).item).toBeNull();
    expect(
      extractMotionFromNodeTree(parent).items.map((i) => i.nodeId),
    ).toEqual(["1:2"]);
  });
});

describe("Figma Motion export: Entry row", () => {
  function exportedAnimation(
    options?: Parameters<typeof extractNodeMotion>[1],
  ) {
    const node = makeMotionNode({ manualKeyframeTracks: opacityTracks() });
    return extractNodeMotion(node, options).item!.nodeAnimation;
  }

  it("builds the row that the Entry merge stores", () => {
    const nodeAnimation = exportedAnimation({
      repeatType: "NoRepeat",
      direction: "Reverse",
    });

    const merged = mergeMotionEntryIntoSquooshJson(
      "",
      "State=On",
      nodeAnimation,
    );

    const expectedRow = {
      from: "*",
      to: "State=On",
      name: "MotionEntry",
      spec: {
        initial_delay: { secs: 0, nanos: 0 },
        animation: {
          Smooth: {
            duration: { secs: 1, nanos: 0 },
            repeat_type: "NoRepeat",
            direction: "Reverse",
            easing: "Linear",
          },
        },
        interrupt_type: "Stop",
      },
      timelines: nodeAnimation.timelines,
    };
    expect(buildMotionEntryTransition("State=On", nodeAnimation)).toEqual(
      expectedRow,
    );
    expect(JSON.parse(merged.json).transitions).toEqual([expectedRow]);
    expect(findMotionEntryTransition(merged.json, "State=On")).toEqual(
      expectedRow,
    );
    expect(findMotionEntryTransition(merged.json, "State=Off")).toBeNull();
  });

  it("matches a stored row against the same keyframes", () => {
    const nodeAnimation = exportedAnimation();
    const row = buildMotionEntryTransition("State=On", nodeAnimation);

    expect(motionEntryRowMatches(row, nodeAnimation)).toBe(true);
  });

  it("matches regardless of the repeat and direction chosen at export", () => {
    const row = buildMotionEntryTransition(
      "State=On",
      exportedAnimation({ repeatType: "NoRepeat", direction: "Reverse" }),
    );

    expect(motionEntryRowMatches(row, exportedAnimation())).toBe(true);
  });

  it("does not match when the timelines differ", () => {
    const row = buildMotionEntryTransition("State=On", exportedAnimation());
    const other = extractNodeMotion(
      makeMotionNode({ manualKeyframeTracks: { OPACITY: floatTrack(0, 0.5) } }),
    ).item!.nodeAnimation;

    expect(motionEntryRowMatches(row, other)).toBe(false);
  });

  it("does not match when the duration differs", () => {
    const row = buildMotionEntryTransition("State=On", exportedAnimation());
    const longer = extractNodeMotion(
      makeMotionNode({
        manualKeyframeTracks: opacityTracks(),
        timelines: [{ id: "tl", duration: 2 }],
      }),
    ).item!.nodeAnimation;
    // Same keyframe values, but fractions and duration are relative to a 2 s timeline.
    expect(longer.duration).toEqual({ secs: 2, nanos: 0 });

    expect(motionEntryRowMatches(row, longer)).toBe(false);
    expect(
      motionEntryRowMatches({ ...row, timelines: longer.timelines }, longer),
    ).toBe(false);
  });

  it("does not match a row without spec or timelines", () => {
    expect(motionEntryRowMatches({}, exportedAnimation())).toBe(false);
  });
});

describe("Figma Motion export: writing extracted Motion", () => {
  function makeVariant(name: string, id: string) {
    const layer = makeMotionNode({
      id: `${id};layer`,
      name: "Layer",
      manualKeyframeTracks: opacityTracks(),
    });
    const variant = makeMotionNode({
      id,
      name,
      type: "COMPONENT",
      manualKeyframeTracks: {},
      children: [layer],
    });
    return { variant, layer };
  }

  it("stores Ambient exports on each animated node and leaves other plugin data alone", () => {
    const { variant, layer } = makeVariant("State=On", "20:1");
    variant.sharedData.squoosh = '{"transitions":[]}';
    const { items } = extractMotionFromNodeTree(variant);

    const written = writeExtractedMotion("ambient", items, null);

    expect(written).toEqual({ importedCount: 1, warnings: [] });
    expect(JSON.parse(layer.sharedData.squoosh_ambient)).toEqual(
      items[0].nodeAnimation,
    );
    expect(variant.sharedData.squoosh_ambient).toBeUndefined();
    expect(variant.sharedData.squoosh).toBe('{"transitions":[]}');
  });

  it("merges an Entry export into the selected variant", () => {
    const { variant, layer } = makeVariant("State=On", "20:1");
    const { items } = extractMotionFromNodeTree(variant);

    const written = writeExtractedMotion("entry", items, variant);

    expect(written).toEqual({ importedCount: 1, warnings: [] });
    expect(findMotionEntryRowOnVariant(variant)).toEqual(
      buildMotionEntryTransition("State=On", items[0].nodeAnimation),
    );
    expect(layer.sharedData.squoosh).toBeUndefined();
    expect(layer.sharedData.squoosh_ambient).toBeUndefined();
  });

  it("writes an animated component to its own Entry row, not to the fallback variant", () => {
    const component = makeMotionNode({
      id: "21:1",
      name: "State=Off",
      type: "COMPONENT",
      manualKeyframeTracks: opacityTracks(),
    });
    const { variant: fallback } = makeVariant("State=On", "20:1");
    const { items } = extractMotionFromNodeTree(component);

    writeExtractedMotion("entry", items, fallback);

    expect(findMotionEntryRowOnVariant(component)).not.toBeNull();
    expect(findMotionEntryRowOnVariant(fallback)).toBeNull();
  });

  it("warns and writes nothing in Entry mode without a component", () => {
    const layer = makeMotionNode({
      id: "22:1",
      name: "Loose",
      manualKeyframeTracks: opacityTracks(),
    });
    const { items } = extractMotionFromNodeTree(layer);

    const written = writeExtractedMotion("entry", items, null);

    expect(written).toEqual({
      importedCount: 0,
      warnings: [
        {
          nodeId: "22:1",
          nodeName: "Loose",
          property: "entry",
          reason: "Entry (*->V) mode requires a Component or Variant selection",
          kind: "entry_needs_component",
        },
      ],
    });
    expect(layer.sharedData).toEqual({});
  });

  it("keeps an existing `* -> V` transition with another name unless told to replace it", () => {
    const { variant } = makeVariant("State=On", "20:1");
    const existing = JSON.stringify({
      transitions: [{ from: "*", to: "State=On", name: "Default" }],
    });
    variant.sharedData.squoosh = existing;
    const { items } = extractMotionFromNodeTree(variant);

    const kept = writeExtractedMotion("entry", items, variant);

    expect(kept.importedCount).toBe(0);
    expect(kept.warnings).toHaveLength(1);
    expect(kept.warnings[0].reason).toContain("Collision on '* -> State=On'");
    expect(kept.warnings[0].kind).toBe("entry_collision");
    expect(variant.sharedData.squoosh).toBe(existing);

    const replaced = writeExtractedMotion("entry", items, variant, {
      replaceExistingWildcard: true,
    });

    expect(replaced.importedCount).toBe(1);
    expect(findMotionEntryRowOnVariant(variant)).not.toBeNull();
  });

  it("tells the collision from the pivot note when a merge returns both", () => {
    const { variant } = makeVariant("State=On", "20:1");
    variant.sharedData.squoosh = JSON.stringify({
      transitions: [{ from: "*", to: "State=On", name: "Default" }],
    });
    const { items } = extractMotionFromNodeTree(variant, {
      pivot: { x: 0, y: 0 },
    });

    const { warnings } = writeExtractedMotion("entry", items, variant);

    expect(warnings.map((w) => [w.kind, w.reason.split(" ")[0]])).toEqual([
      ["entry_note", "Non-center"],
      ["entry_collision", "Collision"],
    ]);
  });

  it("marks the pivot note as a note when there is no collision", () => {
    const { variant } = makeVariant("State=On", "20:1");
    const { items } = extractMotionFromNodeTree(variant, {
      pivot: { x: 0, y: 0 },
    });

    const written = writeExtractedMotion("entry", items, variant);

    expect(written.importedCount).toBe(1);
    expect(written.warnings.map((w) => w.kind)).toEqual(["entry_note"]);
  });

  it("finds no Entry row on a node without plugin data access", () => {
    expect(
      findMotionEntryRowOnVariant({
        id: "1:1",
        name: "Bare",
        type: "COMPONENT",
      }),
    ).toBeNull();
  });
});
