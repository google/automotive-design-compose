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

import { DataMapper } from "../../src/services/DataMapper";
import { SerializedNode, Variant } from "../../src/timeline/types";
import { resolveVariantCustomKeyframeData } from "../../src/timeline/utils";

describe("DataMapper", () => {
  describe("calculateKeyframeData", () => {
    it("should calculate keyframe times correctly for multiple variants with delays and durations", () => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const variants: Variant[] = [
        {
          name: "State 1",
          animation: {
            spec: {
              initial_delay: { secs: 1, nanos: 0 }, // 1s
              animation: {
                Smooth: {
                  duration: { secs: 2, nanos: 0 }, // 2s
                  easing: "Linear",
                },
              },
            },
          } as any,
        },
        {
          name: "State 2",
          animation: {
            spec: {
              initial_delay: { secs: 0, nanos: 500000000 }, // 0.5s
              animation: {
                Smooth: {
                  duration: { secs: 1, nanos: 0 }, // 1s
                  easing: "EaseIn",
                },
              },
            },
          } as any,
        },
        {
          name: "State 3",
          animation: null,
        },
      ];

      const result = DataMapper.calculateKeyframeData(variants);

      // Loop 1: Index 0 -> 1. Delay 1s, Duration 2s. Time increases by 3.
      // Loop 2: Index 1 -> 2. Delay 0.5s, Duration 1s. Time increases by 1.5.
      // Total time should be 4.5.

      expect(result.keyframeTimes).toHaveLength(4); // 3 variants + loop back
      expect(result.keyframeTimes[0].time).toBe(0);
      expect(result.keyframeTimes[1].time).toBe(1.5);
      expect(result.keyframeTimes[2].time).toBe(1.5);
      expect(result.totalTime).toBe(4.5);
      expect(result.keyframeTimes[3].time).toBe(4.5);
      expect(result.keyframeTimes[3].isLoop).toBe(true);
    });

    it("should assign default 0.3s duration for each variant in a sequence without animation specs", () => {
      const variants: Variant[] = [
        { name: "P", animation: null },
        { name: "R", animation: null },
        { name: "N", animation: null },
        { name: "D", animation: null },
      ];
      const result = DataMapper.calculateKeyframeData(variants);
      expect(result.keyframeTimes).toHaveLength(5);
      expect(result.keyframeTimes[0].time).toBeCloseTo(0);
      expect(result.keyframeTimes[1].time).toBeCloseTo(0.3);
      expect(result.keyframeTimes[2].time).toBeCloseTo(0.6);
      expect(result.keyframeTimes[3].time).toBeCloseTo(0.9);
      expect(result.totalTime).toBeCloseTo(1.2);
    });

    it("should handle single variant", () => {
      const variants: Variant[] = [{ name: "Single", animation: null }];
      const result = DataMapper.calculateKeyframeData(variants);
      expect(result.keyframeTimes).toHaveLength(2);
      expect(result.keyframeTimes[0].name).toBe("Single");
      expect(result.keyframeTimes[0].time).toBe(0);
      expect(result.keyframeTimes[0].index).toBe(0);
      expect(result.keyframeTimes[1].name).toBe("Single");
      expect(result.keyframeTimes[1].time).toBe(1); // Defaults to 1
      expect(result.keyframeTimes[1].index).toBe(0);
      expect(result.keyframeTimes[1].isLoop).toBe(true);
      expect(result.totalTime).toBe(1); // Defaults to 1
    });

    it("should respect activeTransitionsMap when selecting custom transition spec", () => {
      const variants: Variant[] = [
        {
          name: "State A",
          animation: {
            transitions: [
              {
                from: "*",
                to: "State A",
                name: "Default",
                spec: {
                  animation: {
                    Smooth: {
                      duration: { secs: 0, nanos: 300000000 },
                      easing: "Linear",
                    },
                  },
                },
              },
              {
                from: "*",
                to: "State A",
                name: "SportMode",
                spec: {
                  animation: {
                    Smooth: {
                      duration: { secs: 1, nanos: 500000000 },
                      easing: "EaseOut",
                    },
                  },
                },
              },
            ],
          } as any,
        },
        {
          name: "State B",
          animation: null,
        },
      ];

      const defaultResult = DataMapper.calculateKeyframeData(variants, {
        "State A": 0,
      });
      const customResult = DataMapper.calculateKeyframeData(variants, {
        "State A": 1,
      });

      expect(defaultResult.totalTime).toBeCloseTo(0.3); // 0.3s default
      expect(customResult.totalTime).toBeCloseTo(1.5); // 1.5s custom
    });

    it("should override anim.spec when anim.transitions is present and custom transition is selected", () => {
      const variants: Variant[] = [
        {
          name: "State A",
          animation: {
            spec: {
              animation: {
                Smooth: {
                  duration: { secs: 0, nanos: 300000000 },
                  easing: "Linear",
                },
              },
            },
            transitions: [
              {
                from: "*",
                to: "State A",
                name: "Default",
                spec: {
                  animation: {
                    Smooth: {
                      duration: { secs: 0, nanos: 300000000 },
                      easing: "Linear",
                    },
                  },
                },
              },
              {
                from: "*",
                to: "State A",
                name: "SportMode",
                spec: {
                  animation: {
                    Smooth: {
                      duration: { secs: 1, nanos: 500000000 },
                      easing: "EaseOut",
                    },
                  },
                },
              },
            ],
          } as any,
        },
        {
          name: "State B",
          animation: null,
        },
      ];

      const customResult = DataMapper.calculateKeyframeData(variants, {
        "State A": 1,
      });
      expect(customResult.totalTime).toBeCloseTo(1.5);
    });

    it("should resolve per-transition customKeyframeData when specified on transition", () => {
      const variants: Variant[] = [
        {
          name: "State A",
          animation: {
            customKeyframeData: { "node1-x": "0:0;1:100" },
            transitions: [
              {
                from: "*",
                to: "State A",
                name: "Default",
                customKeyframeData: { "node1-x": "0:0;1:100" },
              },
              {
                from: "*",
                to: "State A",
                name: "SportMode",
                customKeyframeData: { "node1-y": "0:50;1:200" },
              },
            ],
          } as any,
        },
        { name: "State B", animation: null },
      ];

      const kfDefault = resolveVariantCustomKeyframeData(
        variants[0].animation,
        "State A",
        { "State A": 0 },
      );
      const kfSport = resolveVariantCustomKeyframeData(
        variants[0].animation,
        "State A",
        { "State A": 1 },
      );

      expect(kfDefault).toEqual({ "node1-x": "0:0;1:100" });
      expect(kfSport).toEqual({ "node1-y": "0:50;1:200" });
    });
  });

  describe("single-pair timeline projection", () => {
    const makeSerialized = (
      id: string,
      name: string,
      x: number,
      extraOpacity?: number,
    ): SerializedNode => ({
      id,
      name,
      type: "COMPONENT",
      x: 0,
      y: 0,
      width: 200,
      height: 100,
      opacity: 1,
      visible: true,
      absoluteTransform: [
        [1, 0, 0],
        [0, 1, 0],
      ],
      children: [
        {
          id: `${id}-pill`,
          name: "Pill",
          type: "RECTANGLE",
          x,
          y: 10,
          width: 40,
          height: 20,
          opacity: 1,
          visible: true,
          absoluteTransform: [
            [1, 0, x],
            [0, 1, 10],
          ],
        },
        {
          id: `${id}-badge`,
          name: "Badge",
          type: "RECTANGLE",
          x: 5,
          y: 5,
          width: 10,
          height: 10,
          opacity: extraOpacity ?? 1,
          visible: true,
          absoluteTransform: [
            [1, 0, 5],
            [0, 1, 5],
          ],
        },
      ],
    });

    it("calculatePairKeyframeData returns exactly 2 anchors with no loop-back point", () => {
      const pair: Variant[] = [
        { name: "Gear=P", animation: null },
        {
          name: "Gear=D",
          animation: {
            spec: {
              initial_delay: { secs: 0, nanos: 200000000 },
              animation: {
                Smooth: {
                  duration: { secs: 0, nanos: 500000000 },
                  easing: "EaseOut",
                },
              },
            },
          },
        },
      ];

      const { keyframeTimes, totalTime } =
        DataMapper.calculatePairKeyframeData(pair);

      expect(keyframeTimes).toHaveLength(2);
      expect(keyframeTimes[0]).toEqual({ time: 0, name: "Gear=P", index: 0 });
      expect(keyframeTimes[1].name).toBe("Gear=D");
      expect(keyframeTimes[1].index).toBe(1);
      expect(keyframeTimes[1].isLoop).toBeUndefined();
      expect(totalTime).toBeCloseTo(0.7);
      expect(keyframeTimes[1].time).toBeCloseTo(0.7);
    });

    it("transformPairToAnimationData scopes timelines strictly to properties changing in the active pair and applies draft custom keyframes", () => {
      const fromV: Variant = { name: "Gear=P", animation: null };
      const toV: Variant = { name: "Gear=D", animation: null };
      // Pill moves x: 10 -> 150 between P and D; Badge stays identical (opacity 1 -> 1).
      const fromSer = makeSerialized("p", "Gear=P", 10, 1);
      const toSer = makeSerialized("d", "Gear=D", 150, 1);

      const activeSpec = {
        initial_delay: { secs: 0, nanos: 200000000 }, // 0.2s delay
        animation: {
          Smooth: {
            duration: { secs: 0, nanos: 800000000 }, // 0.8s active -> 1.0s total
            easing: "EaseInOut",
          },
        },
        interrupt_type: "None",
      };
      const customKfPayload = JSON.stringify({
        targetEasing: "EaseOut",
        keyframes: [{ fraction: 0.5, value: 99, easing: "EaseIn" }],
      });

      const result = DataMapper.transformPairToAnimationData(
        fromV,
        toV,
        fromSer,
        toSer,
        activeSpec,
        { "Pill-x": customKfPayload },
      );

      expect(result.totalTime).toBeCloseTo(1.0);
      expect(result.animationData.duration).toBeCloseTo(1.0);
      const root = result.animationData.nodes[0];
      expect(root.name).toBe("Gear=P → Gear=D");

      const pill = root.children.find((c) => c.name === "Pill")!;
      const badge = root.children.find((c) => c.name === "Badge")!;
      // Badge didn't change between Gear=P and Gear=D, so it gets no noise timelines.
      expect(badge.timelines).toHaveLength(0);

      const xTimeline = pill.timelines.find((t) => t.property === "x")!;
      // Locked start (0), unlocked custom at delay + 0.5 * active = 0.2 + 0.4 = 0.6, locked end (1).
      expect(xTimeline.keyframes).toHaveLength(3);
      expect(xTimeline.keyframes[0]).toMatchObject({
        position: 0,
        value: 10,
        locked: true,
      });
      expect(xTimeline.keyframes[1].position).toBeCloseTo(0.6);
      expect(xTimeline.keyframes[1].value).toBe(99);
      expect(xTimeline.keyframes[1].locked).toBe(false);
      expect(xTimeline.keyframes[2]).toMatchObject({
        position: 1,
        value: 150,
        locked: true,
        easing: "EaseOut",
      });
    });

    it("transformPairToAnimationData handles custom timeline on unchanged property, asymmetric node presence, single-variant pair, and object-valued arcData", () => {
      const fromSer = makeSerialized("p", "Gear=P", 10, 1);
      const toSer = makeSerialized("d", "Gear=D", 10, 1);

      // Add a child present only in target variant (asymmetric nodePresence)
      toSer.children!.push({
        id: "d-glow",
        name: "Glow",
        type: "RECTANGLE",
        x: 0,
        y: 0,
        width: 20,
        height: 20,
        opacity: 0.8,
        visible: true,
        absoluteTransform: [
          [1, 0, 0],
          [0, 1, 0],
        ],
      });

      // Add differing object-valued arcData on Pill
      fromSer.children![0].arcData = {
        startingAngle: 0,
        endingAngle: 1.5,
        innerRadius: 0.5,
      };
      toSer.children![0].arcData = {
        startingAngle: 0,
        endingAngle: 3.14,
        innerRadius: 0.5,
      };

      const badgeCustom = JSON.stringify({
        targetEasing: "Inherit",
        keyframes: [{ fraction: 0.5, value: 0.25, easing: "Linear" }],
      });

      const pairResult = DataMapper.transformPairToAnimationData(
        { name: "Gear=P", animation: null },
        { name: "Gear=D", animation: null },
        fromSer,
        toSer,
        undefined,
        { "Badge-opacity": badgeCustom },
      );

      const root = pairResult.animationData.nodes[0];
      const pill = root.children.find((c) => c.name === "Pill")!;
      const badge = root.children.find((c) => c.name === "Badge")!;
      const glow = root.children.find((c) => c.name === "Glow")!;

      // Object-valued arcData diff detected on Pill
      expect(pill.timelines.some((t) => t.property === "arcData")).toBe(true);
      // Custom timeline attached on unchanged Badge property
      const badgeOpacity = badge.timelines.find(
        (t) => t.property === "opacity",
      )!;
      expect(badgeOpacity.isCustom).toBe(true);
      expect(badgeOpacity.keyframes).toHaveLength(3);
      // Asymmetric presence detected on Glow (missing at start -> opacity 0 -> 0.8)
      const glowOpacity = glow.timelines.find((t) => t.property === "opacity")!;
      expect(glowOpacity.keyframes[0]).toMatchObject({
        value: 0,
        isMissing: true,
      });
      expect(glowOpacity.keyframes[1]).toMatchObject({
        value: 0.8,
        isMissing: false,
      });

      // Single-variant (from === to) keeps root name without duplicate arrow
      const solo = DataMapper.transformPairToAnimationData(
        { name: "Solo", animation: null },
        { name: "Solo", animation: null },
        fromSer,
        fromSer,
      );
      expect(solo.animationData.nodes[0].name).toBe("Solo");
    });

    it("handles ancestor-descendant duplicate names without stack overflow", () => {
      const fromSer = {
        id: "v1",
        name: "state=A",
        type: "COMPONENT",
        x: 0,
        y: 0,
        children: [
          {
            id: "a1",
            name: "App icon",
            type: "FRAME",
            x: 0,
            y: 0,
            opacity: 1,
            children: [
              {
                id: "a2",
                name: "App icon",
                type: "FRAME",
                x: 4,
                y: 4,
                absoluteTransform: [
                  [1, 0, 4],
                  [0, 1, 4],
                ] as [[number, number, number], [number, number, number]],
                opacity: 1,
              },
            ],
          },
        ],
      };
      const toSer = {
        id: "v2",
        name: "state=B",
        type: "COMPONENT",
        x: 0,
        y: 0,
        children: [
          {
            id: "b1",
            name: "App icon",
            type: "FRAME",
            x: 0,
            y: 0,
            opacity: 0.5,
            children: [
              {
                id: "b2",
                name: "App icon",
                type: "FRAME",
                x: 12,
                y: 4,
                absoluteTransform: [
                  [1, 0, 12],
                  [0, 1, 4],
                ] as [[number, number, number], [number, number, number]],
                opacity: 1,
              },
            ],
          },
        ],
      };

      const result = DataMapper.transformPairToAnimationData(
        { name: "state=A", animation: null },
        { name: "state=B", animation: null },
        fromSer,
        toSer,
      );

      const root = result.animationData.nodes[0];
      expect(root.children.length).toBeGreaterThanOrEqual(1);
      expect(root.children[0].id).toBe("App icon");
      expect(root.children[0].children).toHaveLength(0);
    });

    it("skips INSTANCE and BOOLEAN_OPERATION children while keeping flat IDs for unique layers", () => {
      const fromSer = {
        id: "v1",
        name: "state=A",
        type: "COMPONENT",
        x: 0,
        y: 0,
        children: [
          {
            id: "u1",
            name: "Pill",
            type: "FRAME",
            x: 0,
            y: 0,
            opacity: 1,
          },
          {
            id: "i1",
            name: "NestedIcon",
            type: "INSTANCE",
            x: 0,
            y: 0,
            children: [
              { id: "ic1", name: "InnerVector", type: "VECTOR", x: 0, y: 0 },
            ],
          },
          {
            id: "b1",
            name: "MaskShape",
            type: "BOOLEAN_OPERATION",
            x: 0,
            y: 0,
            children: [
              { id: "bc1", name: "SubPath", type: "VECTOR", x: 0, y: 0 },
            ],
          },
        ],
      };
      const toSer = {
        id: "v2",
        name: "state=B",
        type: "COMPONENT",
        x: 0,
        y: 0,
        children: [
          {
            id: "u2",
            name: "Pill",
            type: "FRAME",
            x: 0,
            y: 0,
            opacity: 0.5,
          },
          {
            id: "i2",
            name: "NestedIcon",
            type: "INSTANCE",
            x: 0,
            y: 0,
            children: [
              { id: "ic2", name: "InnerVector", type: "VECTOR", x: 10, y: 0 },
            ],
          },
          {
            id: "b2",
            name: "MaskShape",
            type: "BOOLEAN_OPERATION",
            x: 0,
            y: 0,
            children: [
              { id: "bc2", name: "SubPath", type: "VECTOR", x: 5, y: 0 },
            ],
          },
        ],
      };

      const result = DataMapper.transformPairToAnimationData(
        { name: "state=A", animation: null },
        { name: "state=B", animation: null },
        fromSer,
        toSer,
      );

      const root = result.animationData.nodes[0];
      const pill = root.children.find((c) => c.name === "Pill")!;
      const inst = root.children.find((c) => c.name === "NestedIcon")!;
      const bool = root.children.find((c) => c.name === "MaskShape")!;
      expect(pill.id).toBe("Pill");
      expect(pill.timelines.some((t) => t.id === "Pill-opacity")).toBe(true);
      expect(inst.children).toHaveLength(0);
      expect(bool.children).toHaveLength(0);
    });
  });

  describe("variant anchors of paint, visibility and corner properties", () => {
    const frame = (
      name: string,
      children: Record<string, unknown>[],
    ): SerializedNode =>
      ({
        id: `${name}-id`,
        name,
        type: "COMPONENT",
        x: 0,
        y: 0,
        width: 200,
        height: 100,
        opacity: 1,
        visible: true,
        absoluteTransform: [
          [1, 0, 0],
          [0, 1, 0],
        ],
        children,
      }) as unknown as SerializedNode;

    const layer = (
      name: string,
      props: Record<string, unknown> = {},
    ): Record<string, unknown> => ({
      id: `${name}-id`,
      name,
      type: "RECTANGLE",
      x: 0,
      y: 0,
      width: 40,
      height: 20,
      opacity: 1,
      visible: true,
      absoluteTransform: [
        [1, 0, 0],
        [0, 1, 0],
      ],
      ...props,
    });

    const pair = (
      from: SerializedNode,
      to: SerializedNode,
      customKeyframes?: { [key: string]: string },
    ) =>
      DataMapper.transformPairToAnimationData(
        { name: "State=A", animation: null },
        { name: "State=B", animation: null },
        from,
        to,
        undefined,
        customKeyframes,
      ).animationData.nodes[0];

    it("anchors an image paint's opacity change at the paint's own opacity, opaque when unset", () => {
      const root = pair(
        frame("State=A", [
          layer("Photo", { fills: [{ type: "IMAGE", scaleMode: "FILL" }] }),
          layer("Chip", {
            fills: [{ type: "SOLID", color: { r: 1, g: 0, b: 0 } }],
          }),
        ]),
        frame("State=B", [
          layer("Photo", {
            fills: [{ type: "IMAGE", scaleMode: "FILL", opacity: 0.4 }],
          }),
          layer("Chip", {
            fills: [
              { type: "SOLID", color: { r: 1, g: 0, b: 0 }, opacity: 0.4 },
            ],
          }),
        ]),
      );

      const photo = root.children.find((c) => c.name === "Photo")!;
      const photoOpacity = photo.timelines.find(
        (t) => t.property === "fills.0.opacity",
      )!;
      expect(photoOpacity.keyframes.map((kf) => kf.value)).toEqual([1, 0.4]);

      // A solid paint keeps its one typed opacity timeline.
      const chip = root.children.find((c) => c.name === "Chip")!;
      expect(chip.timelines.map((t) => t.property)).toEqual([
        "fills.0.solid.opacity",
      ]);
    });

    it("rebuilds a custom cornerRadius or visible timeline with its variant anchors", () => {
      const custom = (value: unknown) =>
        JSON.stringify({
          targetEasing: "Inherit",
          keyframes: [{ fraction: 0.5, value, easing: "Linear" }],
        });

      const root = pair(
        frame("State=A", [
          layer("Card", {
            cornerRadius: 4,
            topLeftRadius: 4,
            topRightRadius: 4,
            bottomRightRadius: 4,
            bottomLeftRadius: 4,
          }),
          layer("Badge"),
        ]),
        frame("State=B", [
          layer("Card", {
            topLeftRadius: 12,
            topRightRadius: 12,
            bottomRightRadius: 0,
            bottomLeftRadius: 0,
          }),
          layer("Badge"),
        ]),
        {
          "Card-cornerRadius": custom(20),
          "Badge-visible": custom(false),
        },
      );

      const card = root.children.find((c) => c.name === "Card")!;
      const radius = card.timelines.find((t) => t.property === "cornerRadius")!;
      // Uniform radius is a number; mixed corners are [TL, TR, BR, BL].
      expect(
        radius.keyframes.map((kf) => [kf.value, kf.locked === true]),
      ).toEqual([
        [4, true],
        [20, false],
        [[12, 12, 0, 0], true],
      ]);

      const badge = root.children.find((c) => c.name === "Badge")!;
      const visible = badge.timelines.find((t) => t.property === "visible")!;
      expect(
        visible.keyframes.map((kf) => [kf.value, kf.locked === true]),
      ).toEqual([
        [true, true],
        [false, false],
        [true, true],
      ]);
    });

    it("lists cornerRadius and visible among the timelines DataMapper builds on its own", () => {
      const corners = (r: number) => ({
        cornerRadius: r,
        topLeftRadius: r,
        topRightRadius: r,
        bottomRightRadius: r,
        bottomLeftRadius: r,
      });
      const root = pair(
        frame("State=A", [layer("Card", corners(4))]),
        frame("State=B", [layer("Card", corners(12)), layer("Glow")]),
      );

      // A uniform radius change is one cornerRadius timeline next to the four corner ones.
      const card = root.children.find((c) => c.name === "Card")!;
      expect(card.timelines.map((t) => t.property).sort()).toEqual([
        "bottomLeftRadius",
        "bottomRightRadius",
        "cornerRadius",
        "topLeftRadius",
        "topRightRadius",
      ]);

      // A layer that exists in one variant only gets a visible timeline like its other
      // properties, anchored at the value of the variant that has it.
      const glow = root.children.find((c) => c.name === "Glow")!;
      const visible = glow.timelines.find((t) => t.property === "visible")!;
      expect(visible.keyframes.map((kf) => [kf.value, kf.isMissing])).toEqual([
        [true, true],
        [true, false],
      ]);
    });
  });

  describe("resolveMissingAnchorValue", () => {
    // Per-variant values of one property of one layer; undefined where the layer is missing.
    it("anchors a layer that exists only in From at From's value", () => {
      expect(
        DataMapper.resolveMissingAnchorValue([40, undefined], 1, "width"),
      ).toBe(40);
    });

    it("anchors a layer that exists only in To at To's value", () => {
      expect(
        DataMapper.resolveMissingAnchorValue([undefined, 40], 0, "width"),
      ).toBe(40);
    });

    it("prefers the next variant that has the layer over an earlier one", () => {
      expect(
        DataMapper.resolveMissingAnchorValue([10, undefined, 30], 1, "width"),
      ).toBe(30);
      expect(
        DataMapper.resolveMissingAnchorValue(
          [10, undefined, undefined],
          2,
          "x",
        ),
      ).toBe(10);
    });

    it("fades a missing layer out instead of holding its opacity", () => {
      expect(
        DataMapper.resolveMissingAnchorValue([0.8, undefined], 1, "opacity"),
      ).toBe(0);
    });

    it("falls back to 0 when no variant has a value", () => {
      expect(
        DataMapper.resolveMissingAnchorValue(
          [undefined, undefined],
          0,
          "width",
        ),
      ).toBe(0);
    });
  });
});
