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

// The per-node properties PlaybackController sends to the Figma preview for a point in time.

import { DataMapper } from "../../src/services/DataMapper";
import { PlaybackController } from "../../src/timeline/PlaybackController";
import {
  AnimatedNode,
  AnimatedNodeProps,
  SerializedNode,
  VariantAnimationSpec,
} from "../../src/timeline/types";

const NEEDLE = { x: 100, y: 50, width: 40, height: 20 };
const NEEDLE_CENTER = {
  x: NEEDLE.x + NEEDLE.width / 2,
  y: NEEDLE.y + NEEDLE.height / 2,
};

function variantRoot(
  name: string,
  withNeedle: boolean,
  needleOverrides: Record<string, unknown> = {},
): SerializedNode {
  const identity = [
    [1, 0, 0],
    [0, 1, 0],
  ];
  const needle = {
    id: `${name}-needle`,
    name: "Needle",
    type: "RECTANGLE",
    x: NEEDLE.x,
    y: NEEDLE.y,
    width: NEEDLE.width,
    height: NEEDLE.height,
    opacity: 1,
    visible: true,
    // Unrotated, top-left at (100, 50) inside the root.
    absoluteTransform: [
      [1, 0, NEEDLE.x],
      [0, 1, NEEDLE.y],
    ],
    ...needleOverrides,
  };
  return {
    id: `${name}-id`,
    name,
    type: "COMPONENT",
    x: 0,
    y: 0,
    width: 200,
    height: 100,
    opacity: 1,
    visible: true,
    absoluteTransform: identity,
    children: withNeedle ? [needle] : [],
  } as unknown as SerializedNode;
}

/** A custom keyframe that turns Needle to `degrees` halfway through the transition. */
function rotationKeyframe(degrees: number): { [key: string]: string } {
  return {
    "Needle-rotation": JSON.stringify({
      targetEasing: "Linear",
      keyframes: [{ fraction: 0.5, value: degrees, easing: "Linear" }],
    }),
  };
}

/** A one-second linear transition with no delay, so fraction 0.5 is the midpoint in time. */
const ONE_SECOND_LINEAR: VariantAnimationSpec = {
  initial_delay: { secs: 0, nanos: 0 },
  animation: { Smooth: { duration: { secs: 1, nanos: 0 }, easing: "Linear" } },
  interrupt_type: "None",
};

/** The properties sent to the preview for Needle halfway through a State=A -> State=B pair. */
function needlePropsAtMidpoint(
  needleInFrom: boolean,
  needleInTo: boolean,
  customKeyframes: { [key: string]: string },
  needleOverrides: Record<string, unknown> = {},
): AnimatedNodeProps {
  const pair = DataMapper.transformPairToAnimationData(
    { name: "State=A", animation: null },
    { name: "State=B", animation: null },
    variantRoot("State=A", needleInFrom, needleOverrides),
    variantRoot("State=B", needleInTo, needleOverrides),
    ONE_SECOND_LINEAR,
    customKeyframes,
  );
  const controller = new PlaybackController({
    animationData: pair.animationData,
    serializedVariants: pair.pairSerializedVariants,
    variants: pair.pairVariants,
    pairMode: true,
  });

  const postMessage = jest
    .spyOn(window.parent, "postMessage")
    .mockImplementation(() => undefined);
  controller.seek(pair.totalTime / 2);

  const message = postMessage.mock.calls[postMessage.mock.calls.length - 1][0];
  const nodes = message.pluginMessage.animatedNodes as AnimatedNode[];
  return nodes.find((n) => n.nodeName === "Needle")!.props;
}

/**
 * Where the center of a node lands for the top-left, size and rotation the preview is given.
 * Rotation is counter-clockwise-positive degrees; the preview turns the node about its top-left.
 */
function centerOf(props: AnimatedNodeProps): { x: number; y: number } {
  const rad = -((props.rotation as number) * Math.PI) / 180;
  const halfW = (props.width as number) / 2;
  const halfH = (props.height as number) / 2;
  return {
    x: (props.x as number) + halfW * Math.cos(rad) - halfH * Math.sin(rad),
    y: (props.y as number) + halfW * Math.sin(rad) + halfH * Math.cos(rad),
  };
}

describe("PlaybackController preview rotation pivot", () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it("turns a layer that exists in both variants about its center", () => {
    const props = needlePropsAtMidpoint(true, true, rotationKeyframe(90));

    expect(props.rotation).toBeCloseTo(90, 5);
    expect(centerOf(props).x).toBeCloseTo(NEEDLE_CENTER.x, 5);
    expect(centerOf(props).y).toBeCloseTo(NEEDLE_CENTER.y, 5);
  });

  it("turns a layer that exists only in From about its center too", () => {
    const props = needlePropsAtMidpoint(true, false, rotationKeyframe(90));

    expect(props.rotation).toBeCloseTo(90, 5);
    expect(centerOf(props).x).toBeCloseTo(NEEDLE_CENTER.x, 5);
    expect(centerOf(props).y).toBeCloseTo(NEEDLE_CENTER.y, 5);
  });

  it("turns a layer that exists only in To about its center too", () => {
    const props = needlePropsAtMidpoint(false, true, rotationKeyframe(90));

    expect(props.rotation).toBeCloseTo(90, 5);
    expect(centerOf(props).x).toBeCloseTo(NEEDLE_CENTER.x, 5);
    expect(centerOf(props).y).toBeCloseTo(NEEDLE_CENTER.y, 5);
  });

  it("leaves the top-left of an unrotated one-variant layer where the variant has it", () => {
    const props = needlePropsAtMidpoint(true, false, {});

    expect(props.x).toBeCloseTo(NEEDLE.x, 5);
    expect(props.y).toBeCloseTo(NEEDLE.y, 5);
  });

  it("keeps the position of a one-variant layer that reports no size", () => {
    // Without a width and height there is no center to turn about.
    const props = needlePropsAtMidpoint(true, false, rotationKeyframe(90), {
      width: undefined,
      height: undefined,
    });

    expect(props.x).toBeCloseTo(NEEDLE.x, 5);
    expect(props.y).toBeCloseTo(NEEDLE.y, 5);
    expect(props.rotation).toBeCloseTo(90, 5);
  });
});
