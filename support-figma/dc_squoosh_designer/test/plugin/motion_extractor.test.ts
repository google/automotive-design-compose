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
  applyNodeAnimationToNode,
  checkMotionStaleness,
  computeMotionTracksHash,
  emptyMotionReexportResult,
  extractMotionFromNodeTree,
  hasMotionApi,
  mapMotionEasing,
  mergeMotionEntryIntoSquooshJson,
  MOTION_STALE_STATUS_MESSAGE,
  reexportMotionNode,
  secondsToDcDuration,
} from "../../src/plugin/motion_extractor";
import { MotionCapableNode, MotionEasingType } from "../../src/plugin/motion_types";

function makeMockPluginNode(
  overrides: Partial<MotionCapableNode> & { sharedData?: Record<string, string> },
): MotionCapableNode & { sharedData: Record<string, string> } {
  const sharedData: Record<string, string> = { ...(overrides.sharedData ?? {}) };
  return {
    id: overrides.id ?? "1:1",
    name: overrides.name ?? "MockNode",
    type: overrides.type ?? "FRAME",
    manualKeyframeTracks: overrides.manualKeyframeTracks,
    animations: overrides.animations,
    timelines: overrides.timelines,
    children: overrides.children,
    sharedData,
    getSharedPluginData: (_ns: string, key: string) => sharedData[key] ?? "",
    setSharedPluginData: (_ns: string, key: string, value: string) => {
      sharedData[key] = value;
    },
  };
}

describe("Figma Motion Extractor", () => {
  it("detects Motion API presence safely at runtime", () => {
    expect(hasMotionApi({ id: "1", name: "Plain", type: "FRAME" })).toBe(false);
    expect(hasMotionApi({ id: "2", manualKeyframeTracks: {} })).toBe(true);
    expect(hasMotionApi({ id: "3", animations: [] })).toBe(true);
    expect(hasMotionApi(null)).toBe(false);
  });

  it("maps all 14 MotionEasingType variants cleanly including springs and HOLD", () => {
    const simpleExpectations: Array<[MotionEasingType, string]> = [
      ["LINEAR", "Linear"],
      ["EASE_IN", "EaseIn"],
      ["EASE_OUT", "EaseOut"],
      ["EASE_IN_AND_OUT", "EaseInOut"],
      ["EASE_IN_BACK", "EaseInBack"],
      ["EASE_OUT_BACK", "EaseOutBack"],
      ["EASE_IN_AND_OUT_BACK", "EaseInOutBack"],
      ["HOLD", "Hold"],
    ];
    for (const [figmaType, dcName] of simpleExpectations) {
      expect(mapMotionEasing({ type: figmaType }, 0.4)).toBe(dcName);
    }

    expect(
      mapMotionEasing(
        {
          type: "CUSTOM_CUBIC_BEZIER",
          easingFunctionCubicBezier: { x1: 0.42, y1: 0, x2: 0.58, y2: 1 },
        },
        0.5,
      ),
    ).toEqual({ Bezier: { p0: 0.42, p1: 0, p2: 0.58, p3: 1 } });

    expect(mapMotionEasing({ type: "GENTLE" }, 0.5)).toEqual({
      Spring: { mass: 1, stiffness: 100, damping: 15, initial_velocity: 0 },
    });
    expect(mapMotionEasing({ type: "QUICK" }, 0.5)).toEqual({
      Spring: { mass: 1, stiffness: 300, damping: 20, initial_velocity: 0 },
    });
    expect(mapMotionEasing({ type: "BOUNCY" }, 0.5)).toEqual({
      Spring: { mass: 1, stiffness: 600, damping: 15, initial_velocity: 0 },
    });
    expect(mapMotionEasing({ type: "SLOW" }, 0.5)).toEqual({
      Spring: { mass: 1, stiffness: 80, damping: 20, initial_velocity: 0 },
    });

    expect(
      mapMotionEasing(
        {
          type: "CUSTOM_SPRING",
          easingFunctionSpring: { mass: 1.5, stiffness: 250, damping: 18 },
        },
        0.4,
      ),
    ).toEqual({
      Spring: { mass: 1.5, stiffness: 250, damping: 18, initial_velocity: 0 },
    });

    expect(
      mapMotionEasing(
        {
          type: "CUSTOM_SPRING",
          easingFunctionSpring: { bounce: 0.35 },
        },
        0.75,
      ),
    ).toEqual({
      Spring: { bounce: 0.35, duration_secs: 0.75 },
    });
  });

  it("extracts SET/OFFSET/SCALE keyframes, VECTOR tracks, normalized RGBA fills, direction, trigger, and source_hash", () => {
    const child = makeMockPluginNode({
      id: "20:21",
      name: "ShimmerBand",
      type: "RECTANGLE",
      timelines: [{ id: "tl-1", duration: 2.0 }],
      manualKeyframeTracks: {
        TRANSLATION_XY: {
          baseValue: { type: "VECTOR", value: { x: 10, y: 20 } },
          keyframes: [
            {
              timelinePosition: 0.0,
              value: { type: "VECTOR", value: { x: 0, y: 0 } },
              keyframeOperation: "OFFSET",
              easing: { type: "LINEAR" },
            },
            {
              timelinePosition: 1.0,
              value: { type: "VECTOR", value: { x: 40, y: -10 } },
              keyframeOperation: "OFFSET",
              easing: { type: "HOLD" },
            },
            {
              timelinePosition: 2.0,
              value: { type: "VECTOR", value: { x: 100, y: 50 } },
              keyframeOperation: "SET",
              easing: { type: "QUICK" },
            },
          ],
        },
        SCALE_XY: {
          baseValue: { type: "VECTOR", value: { x: 0.5, y: 0.5 } },
          keyframes: [
            {
              timelinePosition: 0.0,
              value: { type: "VECTOR", value: { x: 1.0, y: 1.0 } },
              keyframeOperation: "SCALE",
            },
            {
              timelinePosition: 2.0,
              value: { type: "VECTOR", value: { x: 2.0, y: 3.0 } },
              keyframeOperation: "SCALE",
              easing: {
                type: "CUSTOM_SPRING",
                easingFunctionSpring: { bounce: 0.4 },
              },
            },
          ],
        },
        fills: {
          "0": {
            keyframes: [
              {
                timelinePosition: 0.0,
                value: { type: "COLOR", value: { r: 0.2, g: 0.4, b: 0.6, a: 0.5 } },
              },
              {
                timelinePosition: 2.0,
                value: { type: "COLOR", value: { r: 1.0, g: 0.0, b: 0.0 } },
                easing: { type: "EASE_IN_AND_OUT" },
              },
            ],
          },
        },
        effects: {
          "0": {
            keyframes: [
              { timelinePosition: 0.0, value: { type: "FLOAT", value: 4 } },
            ],
          },
        },
      },
    });

    const root = makeMockPluginNode({
      id: "20:2",
      name: "State=Active",
      type: "COMPONENT",
      children: [child],
    });

    const res = extractMotionFromNodeTree(root, {
      repeatType: "LoopForever",
      direction: "Alternate",
      sourceFileVersion: "v99",
    });
    expect(res.apiAvailable).toBe(true);
    expect(res.warnings).toHaveLength(1);
    expect(res.warnings[0]).toMatchObject({
      nodeId: "20:21",
      property: "effects",
    });

    expect(res.items).toHaveLength(1);
    const anim = res.items[0].nodeAnimation;
    expect(anim.duration).toEqual(secondsToDcDuration(2.0));
    expect(anim.repeat_type).toBe("LoopForever");
    expect(anim.direction).toBe("Alternate");
    expect(anim.trigger).toBe("OnVisible");
    expect(anim.pivot).toEqual({ x: 0.5, y: 0.5 });
    expect(anim.source_hash).toMatch(/^fnv1a64:v1:[0-9a-f]{16}$/);
    expect(anim.source_file_version).toBe("v99");

    // TRANSLATION_XY -> translateX / translateY with OFFSET & SET
    expect(anim.timelines.translateX.keyframes).toEqual([
      { fraction: 0.0, value_json: 10, easing: "Linear" },
      { fraction: 0.5, value_json: 50, easing: "Hold" },
      {
        fraction: 1.0,
        value_json: 100,
        easing: {
          Spring: { mass: 1, stiffness: 300, damping: 20, initial_velocity: 0 },
        },
      },
    ]);
    expect(anim.timelines.translateY.keyframes.map((k) => k.value_json)).toEqual([
      20, 10, 50,
    ]);

    // SCALE_XY -> scaleX / scaleY with SCALE & derived CUSTOM_SPRING duration_secs=2.0
    expect(anim.timelines.scaleX.keyframes).toEqual([
      { fraction: 0.0, value_json: 0.5, easing: "Linear" },
      {
        fraction: 1.0,
        value_json: 1.0,
        easing: { Spring: { bounce: 0.4, duration_secs: 2.0 } },
      },
    ]);
    expect(anim.timelines.scaleY.keyframes.map((k) => k.value_json)).toEqual([
      0.5, 1.5,
    ]);

    // fills.0.solid preserves [0.0, 1.0] floats for Rust CustomKeyframeValueJson::Color
    expect(anim.timelines["fills.0.solid"].keyframes).toEqual([
      {
        fraction: 0.0,
        value_json: { r: 0.2, g: 0.4, b: 0.6, a: 0.5 },
        easing: "Linear",
      },
      {
        fraction: 1.0,
        value_json: { r: 1.0, g: 0.0, b: 0.0, a: 1.0 },
        easing: "EaseInOut",
      },
    ]);
  });

  it("computes deterministic fnv1a64:v1 tracks hash independent of key order and -0, and flags staleness", () => {
    const nodeA = makeMockPluginNode({
      id: "1:1",
      timelines: [
        { id: "b", duration: 2.0 },
        { id: "a", duration: 1.0 },
      ],
      manualKeyframeTracks: {
        ROTATION: {
          keyframes: [
            { timelinePosition: -0, value: { type: "FLOAT", value: -0 } },
            { timelinePosition: 1, value: { type: "FLOAT", value: 90 } },
          ],
        },
        OPACITY: {
          keyframes: [
            { timelinePosition: 0, value: { type: "FLOAT", value: 0 } },
            { timelinePosition: 1, value: { type: "FLOAT", value: 1 } },
          ],
        },
      },
    });

    const nodeB = makeMockPluginNode({
      id: "9:9", // ID must not perturb tracks hash
      timelines: [
        { id: "a", duration: 1.0 },
        { id: "b", duration: 2.0 },
      ],
      manualKeyframeTracks: {
        OPACITY: {
          keyframes: [
            { timelinePosition: 0, value: { type: "FLOAT", value: 0 } },
            { timelinePosition: 1, value: { type: "FLOAT", value: 1 } },
          ],
        },
        ROTATION: {
          keyframes: [
            { timelinePosition: 0, value: { type: "FLOAT", value: 0 } },
            { timelinePosition: 1, value: { type: "FLOAT", value: 90 } },
          ],
        },
      },
    });

    const hashA = computeMotionTracksHash(nodeA, {
      repeatType: "LoopForever",
      direction: "Alternate",
      pivot: { x: 0.5, y: 0.5 },
    });
    const hashB = computeMotionTracksHash(nodeB, {
      repeatType: "LoopForever",
      direction: "Alternate",
      pivot: { x: 0.5, y: 0.5 },
    });
    expect(hashA).toMatch(/^fnv1a64:v1:[0-9a-f]{16}$/);
    expect(hashA).toBe(hashB);

    // Changing direction changes the hash.
    const hashReverse = computeMotionTracksHash(nodeA, {
      repeatType: "LoopForever",
      direction: "Reverse",
      pivot: { x: 0.5, y: 0.5 },
    });
    expect(hashReverse).not.toBe(hashA);

    // Export stamps source_hash; fresh check is not stale.
    const { items } = extractMotionFromNodeTree(nodeA, {
      repeatType: "LoopForever",
      direction: "Alternate",
    });
    applyNodeAnimationToNode(nodeA, items[0].nodeAnimation);
    const freshCheck = checkMotionStaleness(nodeA);
    expect(freshCheck.isStale).toBe(false);
    expect(freshCheck.statusMessage).toBeNull();
    expect(freshCheck.storedHash).toBe(hashA);

    // Mutating a live keyframe triggers "Out of date — press Import Motion again".
    nodeA.manualKeyframeTracks!.ROTATION!.keyframes[1].value = {
      type: "FLOAT",
      value: 180,
    };
    const staleCheck = checkMotionStaleness(nodeA);
    expect(staleCheck.isStale).toBe(true);
    expect(staleCheck.statusMessage).toBe(MOTION_STALE_STATUS_MESSAGE);
    expect(staleCheck.statusMessage).toBe(
      "Out of date — press Import Motion again",
    );
    expect(staleCheck.liveHash).not.toBe(staleCheck.storedHash);
  });

  it("writes squoosh_ambient without clobbering existing squoosh data", () => {
    const existingMatrix = JSON.stringify({
      transitions: [{ from: "State=Idle", to: "State=Active", name: "AlertPop" }],
    });
    const node = makeMockPluginNode({
      id: "20:21",
      name: "Shimmer",
      sharedData: { squoosh: existingMatrix },
      manualKeyframeTracks: {
        OPACITY: {
          keyframes: [
            { timelinePosition: 0.0, value: { type: "FLOAT", value: 0.2 } },
            { timelinePosition: 0.5, value: { type: "FLOAT", value: 1.0 } },
          ],
        },
      },
    });

    const { items } = extractMotionFromNodeTree(node);
    applyNodeAnimationToNode(node, items[0].nodeAnimation);

    expect(node.sharedData.squoosh).toBe(existingMatrix);
    const saved = JSON.parse(node.sharedData.squoosh_ambient);
    expect(saved.duration).toEqual({ secs: 0, nanos: 500_000_000 });
    expect(saved.repeat_type).toBe("LoopForever");
    expect(saved.direction).toBe("Normal");
    expect(saved.trigger).toBe("OnVisible");
    expect(saved.source_hash).toMatch(/^fnv1a64:v1:[0-9a-f]{16}$/);
    expect(saved.timelines.opacity.keyframes).toHaveLength(2);
  });

  it("hardens * -> V entry merge: Stop interrupt_type, PlaybackDirection, wildcard collision preservation, and pivot warning", () => {
    const existingMatrix = JSON.stringify({
      default_spec: {
        initial_delay: { secs: 0, nanos: 0 },
        animation: {
          Smooth: {
            duration: { secs: 0, nanos: 300_000_000 },
            repeat_type: "NoRepeat",
            easing: "Linear",
          },
        },
      },
      transitions: [
        {
          from: "State=Idle",
          to: "State=Active",
          name: "AlertPop",
          spec: {
            initial_delay: { secs: 0, nanos: 0 },
            animation: {
              Smooth: {
                duration: { secs: 0, nanos: 500_000_000 },
                repeat_type: "NoRepeat",
                easing: "EaseInOut",
              },
            },
          },
        },
      ],
    });

    const node = makeMockPluginNode({
      id: "20:2",
      name: "State=Active",
      type: "COMPONENT",
      manualKeyframeTracks: {
        OPACITY: {
          keyframes: [
            { timelinePosition: 0, value: { type: "FLOAT", value: 0 } },
            { timelinePosition: 0.6, value: { type: "FLOAT", value: 1 } },
          ],
        },
      },
    });
    const { items } = extractMotionFromNodeTree(node, {
      repeatType: "NoRepeat",
      direction: "Reverse",
      pivot: { x: 0.2, y: 0.8 },
    });

    const mergedFirst = mergeMotionEntryIntoSquooshJson(
      existingMatrix,
      "State=Active",
      items[0].nodeAnimation,
    );
    expect(mergedFirst.collisionDetected).toBe(false);
    expect(mergedFirst.warnings).toHaveLength(1);
    expect(mergedFirst.warnings[0]).toContain("Non-center pivot");
    const parsedFirst = JSON.parse(mergedFirst.json);
    expect(parsedFirst.default_spec).toBeDefined();
    expect(parsedFirst.transitions).toHaveLength(2);
    expect(parsedFirst.transitions[0].name).toBe("AlertPop");
    expect(parsedFirst.transitions[1]).toMatchObject({
      from: "*",
      to: "State=Active",
      name: "MotionEntry",
      spec: {
        interrupt_type: "Stop",
        animation: {
          Smooth: {
            direction: "Reverse",
          },
        },
      },
    });

    // Re-importing same animationName updates idempotently without duplicating rows.
    const mergedSecond = mergeMotionEntryIntoSquooshJson(
      mergedFirst.json,
      "State=Active",
      items[0].nodeAnimation,
    );
    expect(mergedSecond.collisionDetected).toBe(false);
    expect(JSON.parse(mergedSecond.json).transitions).toHaveLength(2);

    // Existing designer Default * -> State=Active row triggers collision warning & is preserved!
    const matrixWithDefaultWildcard = JSON.stringify({
      transitions: [
        {
          from: "*",
          to: "State=Active",
          name: "Default",
          spec: {
            initial_delay: { secs: 0, nanos: 0 },
            animation: {
              Smooth: {
                duration: { secs: 0, nanos: 250_000_000 },
                repeat_type: "NoRepeat",
                easing: "EaseOut",
              },
            },
          },
        },
      ],
    });

    const preserved = mergeMotionEntryIntoSquooshJson(
      matrixWithDefaultWildcard,
      "State=Active",
      { ...items[0].nodeAnimation, pivot: { x: 0.5, y: 0.5 } },
    );
    expect(preserved.collisionDetected).toBe(true);
    expect(preserved.replacedExisting).toBe(false);
    expect(preserved.warnings.some((w) => w.includes("Collision on '* -> State=Active'"))).toBe(true);
    const preservedMatrix = JSON.parse(preserved.json);
    expect(preservedMatrix.transitions).toHaveLength(1);
    expect(preservedMatrix.transitions[0].name).toBe("Default");

    // Explicit replaceExistingWildcard=true replaces the existing * -> V row without duplication.
    const replaced = mergeMotionEntryIntoSquooshJson(
      matrixWithDefaultWildcard,
      "State=Active",
      { ...items[0].nodeAnimation, pivot: { x: 0.5, y: 0.5 } },
      { replaceExistingWildcard: true },
    );
    expect(replaced.collisionDetected).toBe(true);
    expect(replaced.replacedExisting).toBe(true);
    const replacedMatrix = JSON.parse(replaced.json);
    expect(replacedMatrix.transitions).toHaveLength(1);
    expect(replacedMatrix.transitions[0].name).toBe("MotionEntry");
  });

  it("unwraps legacy array-wrapped squoosh_ambient payloads in checkMotionStaleness", () => {
    const node = makeMockPluginNode({
      id: "1:50",
      name: "LegacyArray",
      manualKeyframeTracks: {
        ROTATION: {
          keyframes: [
            { timelinePosition: 0, value: { type: "FLOAT", value: 0 } },
            { timelinePosition: 1, value: { type: "FLOAT", value: 90 } },
          ],
        },
      },
    });
    const { items } = extractMotionFromNodeTree(node, {
      repeatType: "LoopForever",
      direction: "Normal",
    });
    node.setSharedPluginData!(
      "designcompose",
      "squoosh_ambient",
      JSON.stringify([items[0].nodeAnimation]),
    );

    const status = checkMotionStaleness(node);
    expect(status.isStale).toBe(false);
    expect(status.statusMessage).toBeNull();
  });

  it("clamps CUSTOM_SPRING bounce >= 1.0 and falls back invalid explicit spring to Linear with warnings", () => {
    const bounceWarnings: string[] = [];
    const clamped = mapMotionEasing(
      { type: "CUSTOM_SPRING", easingFunctionSpring: { bounce: 1.0 } },
      0.5,
      (r) => bounceWarnings.push(r),
    );
    expect(clamped).toEqual({
      Spring: { bounce: 0.999, duration_secs: 0.5 },
    });
    expect(bounceWarnings).toHaveLength(1);

    const invalidWarnings: string[] = [];
    const fallback = mapMotionEasing(
      {
        type: "CUSTOM_SPRING",
        easingFunctionSpring: { mass: 1, stiffness: 100, damping: 0 },
      },
      0.5,
      (r) => invalidWarnings.push(r),
    );
    expect(fallback).toBe("Linear");
    expect(invalidWarnings).toHaveLength(1);
  });

  it("preserves stored pivot, initial_delay, and source_file_version across reexportMotionNode", () => {
    const node = makeMockPluginNode({
      id: "1:99",
      name: "PreservedMeta",
      manualKeyframeTracks: {
        OPACITY: {
          keyframes: [
            { timelinePosition: 0, value: { type: "FLOAT", value: 0 } },
            { timelinePosition: 1, value: { type: "FLOAT", value: 1 } },
          ],
        },
      },
    });
    node.setSharedPluginData!(
      "designcompose",
      "squoosh_ambient",
      JSON.stringify({
        duration: { secs: 1, nanos: 0 },
        initial_delay: { secs: 0, nanos: 250000000 },
        repeat_type: "LoopForever",
        direction: "Alternate",
        trigger: "OnVisible",
        pivot: { x: 0.25, y: 0.75 },
        source_file_version: "v42",
        timelines: {},
      }),
    );

    const result = emptyMotionReexportResult();
    const outcome = reexportMotionNode(node, result);
    expect(outcome).toBe("updated");
    const saved = JSON.parse(
      node.getSharedPluginData!("designcompose", "squoosh_ambient"),
    );
    expect(saved.pivot).toEqual({ x: 0.25, y: 0.75 });
    expect(saved.initial_delay).toEqual({ secs: 0, nanos: 250000000 });
    expect(saved.source_file_version).toBe("v42");
    expect(saved.direction).toBe("Alternate");
  });
});
