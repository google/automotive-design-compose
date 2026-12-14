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
  Node,
  Timeline,
  Keyframe,
  Variant,
  KeyframeTime,
  SerializedNode,
  AnimationNode,
} from "../timeline/types";
import { getAnimationSegment, resolveVariantSpec } from "../timeline/utils";
import {
  interpolateColor,
  transparentColor,
  decomposeMatrix,
  wrapAngleDeltaDegrees,
} from "./common";
import { getNodePropertyValue } from "./nodeProperty";
import {
  lerp,
  tryParseJson,
  isHexColorString,
  isGradientStopArray,
  toStrokeWeights,
  isColorProperty,
  defaultNumericEndpoint,
  interpolateGradientStops,
  interpolateGradientPositions,
  interpolateArcData,
  interpolateStrokeWeights,
  interpolateTextShadow,
  interpolateBoxShadows,
  interpolateTransform2D,
  interpolateMeterData,
} from "./propertyInterpolators";

// Easing functions
export const Easing = {
  linear: (t: number) => t,
  easeInQuad: (t: number) => t * t,
  easeOutQuad: (t: number) => t * (2 - t),
  easeInOutQuad: (t: number) => (t < 0.5 ? 2 * t * t : -1 + (4 - 2 * t) * t),
  easeInCubic: (t: number) => t * t * t,
  easeOutCubic: (t: number) => --t * t * t + 1,
  easeInOutCubic: (t: number) =>
    t < 0.5 ? 4 * t * t * t : (t - 1) * (2 * t - 2) * (2 * t - 2) + 1,
  instant: (_t: number) => 0,
};

export type EasingType =
  | "Linear"
  | "EaseIn"
  | "EaseOut"
  | "EaseInOut"
  | "EaseInCubic"
  | "EaseOutCubic"
  | "EaseInOutCubic"
  | "Instant";

export type EasingFunction = (t: number) => number;

export type InterpolatedValue = number | string | boolean | object | undefined;

/**
 * Service providing interpolation logic for various property types.
 * It handles standard easing functions and specific interpolation strategies for gradients, colors, and transforms.
 */
export class InterpolationService {
  /**
   * Calculates the interpolated value of a property at a specific time.
   * It determines the active keyframes and applies the appropriate easing and interpolation.
   * @param timeline The timeline for the property.
   * @param time The current time in seconds.
   * @param totalTime The total duration of the animation.
   * @param keyframeTimes The list of keyframe times.
   * @param serializedVariants The serialized node data for all variants.
   * @param variants The list of variants.
   * @param node The current node.
   * @returns The interpolated value.
   */
  static getInterpolatedValue(
    timeline: Timeline,
    time: number,
    totalTime: number,
    keyframeTimes: KeyframeTime[],
    serializedVariants: SerializedNode[],
    variants: Variant[],
    node: Node,
  ): InterpolatedValue {
    const propertyName = timeline.property;
    const sortedKeyframes = [...timeline.keyframes].sort(
      (a, b) => a.position - b.position,
    );

    const position = time / totalTime;

    // Check if time falls exactly on a keyframe
    for (const kf of sortedKeyframes) {
      if (Math.abs(kf.position - position) < 0.00001) {
        return this.resolveKeyframeValue(
          kf,
          time,
          keyframeTimes,
          serializedVariants,
          node,
          propertyName,
        );
      }
    }

    let kf1: Keyframe | null = null;
    let kf2: Keyframe | null = null;

    for (let i = 0; i < sortedKeyframes.length; i++) {
      if (position <= sortedKeyframes[i].position) {
        kf2 = sortedKeyframes[i];
        kf1 = sortedKeyframes[i - 1] || null;
        break;
      }
    }
    if (!kf2 && sortedKeyframes.length > 0) {
      kf1 = sortedKeyframes[sortedKeyframes.length - 1];
      kf2 = sortedKeyframes[sortedKeyframes.length - 1];
    }
    if (!kf1 && sortedKeyframes.length > 0) {
      kf1 = sortedKeyframes[0];
      kf2 = sortedKeyframes[0];
    }

    if (!kf1 || !kf2) return 0;

    const kf1Time = kf1.position * totalTime;
    const kf2Time = kf2.position * totalTime;

    const startValue = this.resolveKeyframeValue(
      kf1,
      kf1Time,
      keyframeTimes,
      serializedVariants,
      node,
      propertyName,
    );
    const endValue = this.resolveKeyframeValue(
      kf2,
      kf2Time,
      keyframeTimes,
      serializedVariants,
      node,
      propertyName,
    );

    let easingFunction: EasingFunction = Easing.linear;

    // Handle easing type, defaulting to Linear if undefined or Inherit
    let easingToUse: EasingType = "Linear"; // Default to Linear
    if (kf2.easing && kf2.easing !== "Inherit") {
      easingToUse = kf2.easing;
    } else {
      const segment = getAnimationSegment(
        kf1Time / totalTime,
        keyframeTimes,
        totalTime,
        variants,
      );
      if (segment && segment.endIndex < keyframeTimes.length) {
        const variantIndex = keyframeTimes[segment.endIndex].index;
        if (variantIndex < variants.length) {
          const targetVariant = variants[variantIndex];
          const resolvedSpec = resolveVariantSpec(
            targetVariant?.animation,
            targetVariant?.name,
          );
          if (resolvedSpec?.animation?.Smooth?.easing) {
            easingToUse = resolvedSpec.animation.Smooth.easing as EasingType;
          }
        }
      }
    }

    switch (easingToUse) {
      case "EaseIn":
        easingFunction = Easing.easeInQuad;
        break;
      case "EaseOut":
        easingFunction = Easing.easeOutQuad;
        break;
      case "EaseInOut":
        easingFunction = Easing.easeInOutQuad;
        break;
      case "EaseInCubic":
        easingFunction = Easing.easeInCubic;
        break;
      case "EaseOutCubic":
        easingFunction = Easing.easeOutCubic;
        break;
      case "EaseInOutCubic":
        easingFunction = Easing.easeInOutCubic;
        break;
      case "Instant":
        easingFunction = Easing.instant;
        break;
    }

    let progress = 0;
    if (kf1Time !== kf2Time) {
      let segmentStartTime = 0;
      let segmentDelay = 0;
      const segment = getAnimationSegment(
        kf1Time / totalTime,
        keyframeTimes,
        totalTime,
        variants,
      );
      if (segment) {
        segmentDelay = segment.delay;
        segmentStartTime = segment.startTime;
      }

      const activeSegmentStart = segmentStartTime + segmentDelay;

      const effectiveKf1Time = Math.max(kf1Time, activeSegmentStart);
      const effectiveKf2Time = Math.max(kf2Time, activeSegmentStart);
      const effectiveTime = Math.max(time, activeSegmentStart);

      const activeDuration = effectiveKf2Time - effectiveKf1Time;

      if (activeDuration > 0) {
        progress = (effectiveTime - effectiveKf1Time) / activeDuration;
      } else {
        progress = effectiveTime >= effectiveKf2Time ? 1 : 0;
      }
    }
    progress = Math.max(0, Math.min(1, progress));

    const easedProgress = easingFunction(progress);

    return this.interpolate(startValue, endValue, easedProgress, propertyName);
  }

  private static resolveKeyframeValue(
    kf: Keyframe,
    time: number,
    keyframeTimes: KeyframeTime[],
    serializedVariants: SerializedNode[],
    node: Node,
    propertyName: string,
  ): InterpolatedValue {
    if (kf.locked) {
      // If the keyframe represents a missing state, use the pre-calculated fallback value
      // instead of querying the variant (which would return default/0).
      if (kf.isMissing) {
        return kf.value;
      }

      const variantIndex = keyframeTimes.find(
        (kt) => Math.abs(kt.time - time) < 0.001,
      )?.index;
      if (variantIndex !== undefined) {
        const variant = serializedVariants[variantIndex];
        const nodesMap = new Map();
        this.collectAnimationNodes(
          variant as unknown as AnimationNode,
          null,
          true,
          nodesMap,
        );
        return getNodePropertyValue(nodesMap.get(node.name), propertyName);
      }
    }
    return kf.value;
  }

  /**
   * Generic interpolation function that handles different data types.
   * Supports numbers, arrays of numbers, colors, gradient structures, and arc data.
   * @param startValue The start value.
   * @param endValue The end value.
   * @param easedProgress The progress value after easing (0-1).
   * @param propertyName The name of the property being interpolated (used for type hinting).
   * @returns The interpolated value.
   */
  public static interpolate(
    startValue: unknown,
    endValue: unknown,
    easedProgress: number,
    propertyName: string,
  ): InterpolatedValue {
    if (propertyName.endsWith(".gradient.positions")) {
      return interpolateGradientPositions(startValue, endValue, easedProgress);
    }
    if (propertyName.endsWith(".gradient.stops")) {
      return interpolateGradientStops(startValue, endValue, easedProgress);
    }
    if (propertyName === "arcData") {
      return interpolateArcData(startValue, endValue, easedProgress);
    }
    if (propertyName === "strokeWeights") {
      return interpolateStrokeWeights(startValue, endValue, easedProgress);
    }
    if (propertyName === "textShadow" || propertyName === "shadow") {
      return interpolateTextShadow(startValue, endValue, easedProgress);
    }
    if (propertyName === "boxShadow" || propertyName === "shadows") {
      return interpolateBoxShadows(startValue, endValue, easedProgress);
    }
    if (
      propertyName === "transform" ||
      propertyName.endsWith(".imageTransform")
    ) {
      return interpolateTransform2D(startValue, endValue, easedProgress);
    }
    if (propertyName === "meterData") {
      return interpolateMeterData(startValue, endValue, easedProgress);
    }

    // Handle missing (undefined / null) endpoints via zero-alpha or identity defaults
    const startMissing = startValue === undefined || startValue === null;
    const endMissing = endValue === undefined || endValue === null;
    if (startMissing && endMissing) {
      return undefined;
    }
    if (startMissing || endMissing) {
      if (easedProgress <= 0) {
        return startValue as InterpolatedValue;
      }
      if (easedProgress >= 1) {
        return endValue as InterpolatedValue;
      }
      const present = startMissing ? endValue : startValue;
      if (isHexColorString(present)) {
        const transparent = transparentColor(present);
        return startMissing
          ? interpolateColor(transparent, present, easedProgress)
          : interpolateColor(present, transparent, easedProgress);
      }
      const parsedPresent = tryParseJson(present);
      if (isGradientStopArray(parsedPresent)) {
        return interpolateGradientStops(startValue, endValue, easedProgress);
      }
      if (typeof present === "number") {
        const def = defaultNumericEndpoint(propertyName);
        return startMissing
          ? lerp(def, present, easedProgress)
          : lerp(present, def, easedProgress);
      }
      if (Array.isArray(present) && typeof present[0] === "number") {
        const zeros = present.map(() => 0);
        return startMissing
          ? zeros.map((z, i) => lerp(z, present[i] as number, easedProgress))
          : present.map((v, i) => lerp(v as number, zeros[i], easedProgress));
      }
      return (easedProgress < 0.5 ? startValue : endValue) as InterpolatedValue;
    }

    // Cross-variant solid color <-> gradient stops lifting
    const parsedStart = tryParseJson(startValue);
    const parsedEnd = tryParseJson(endValue);
    if (
      (isHexColorString(parsedStart) && isGradientStopArray(parsedEnd)) ||
      (isGradientStopArray(parsedStart) && isHexColorString(parsedEnd))
    ) {
      if (easedProgress <= 0) {
        return startValue as InterpolatedValue;
      }
      if (easedProgress >= 1) {
        return endValue as InterpolatedValue;
      }
      return interpolateGradientStops(parsedStart, parsedEnd, easedProgress);
    }

    // Cross-variant uniform strokeWeight (number) <-> individual strokeWeights object
    if (
      (typeof startValue === "number" &&
        toStrokeWeights(endValue) !== null &&
        typeof endValue !== "number") ||
      (typeof endValue === "number" &&
        toStrokeWeights(startValue) !== null &&
        typeof startValue !== "number")
    ) {
      return interpolateStrokeWeights(startValue, endValue, easedProgress);
    }

    if (typeof startValue === "number" && typeof endValue === "number") {
      if (propertyName === "rotation") {
        // Shortest-path wrap across +-180 deg when both endpoints are decomposed angles in [-180, 180].
        // Preserve explicit multi-revolution deltas when either endpoint exceeds +-180 deg.
        const bothWrapped =
          Math.abs(startValue) <= 180 && Math.abs(endValue) <= 180;
        const rawDelta = endValue - startValue;
        const delta =
          bothWrapped && Math.abs(rawDelta) > 180
            ? wrapAngleDeltaDegrees(rawDelta)
            : rawDelta;
        return startValue + delta * easedProgress;
      }
      return lerp(startValue, endValue, easedProgress);
    } else if (
      Array.isArray(startValue) &&
      Array.isArray(endValue) &&
      startValue.length === endValue.length &&
      typeof startValue[0] === "number"
    ) {
      return startValue.map((v, i) =>
        lerp(v as number, endValue[i] as number, easedProgress),
      );
    } else if (
      typeof startValue === "boolean" &&
      typeof endValue === "boolean"
    ) {
      // For boolean properties, treat as an instant change at 50% of the progress
      return easedProgress >= 0.5 ? endValue : startValue;
    } else if (typeof startValue === "string" && typeof endValue === "string") {
      if (
        isColorProperty(propertyName) ||
        (propertyName.startsWith("shaderUniform.") &&
          isHexColorString(startValue) &&
          isHexColorString(endValue))
      ) {
        return interpolateColor(startValue, endValue, easedProgress);
      }
    }

    return startValue as InterpolatedValue;
  }

  private static collectAnimationNodes(
    node: AnimationNode,
    parentAbsTransform: AnimationNode | null,
    isRoot: boolean,
    map: Map<string, AnimationNode>,
  ) {
    if (node.visible === false) return;

    const nodeAbsTransform = decomposeMatrix(node.absoluteTransform);
    let relativeLeft, relativeTop;
    if (isRoot) {
      relativeLeft = 0;
      relativeTop = 0;
    } else {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const parentTrans = (parentAbsTransform as any) || {
        translateX: 0,
        translateY: 0,
      };
      relativeLeft = nodeAbsTransform.translateX - parentTrans.translateX;
      relativeTop = nodeAbsTransform.translateY - parentTrans.translateY;
    }
    map.set(isRoot ? "__ROOT__" : node.name, {
      ...node,
      relativeLeft,
      relativeTop,
      decomposedTransform: nodeAbsTransform,
    });
    if (node.children)
      node.children.forEach((child: AnimationNode) =>
        this.collectAnimationNodes(
          child,
          nodeAbsTransform as unknown as AnimationNode,
          false,
          map,
        ),
      );
  }
}
