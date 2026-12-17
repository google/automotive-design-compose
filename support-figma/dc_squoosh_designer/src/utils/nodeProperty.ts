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

import { AnimationNode } from "../timeline/types";
import { colorToHex } from "./common";

type RawGradientStop = {
  position: number;
  color?: { r: number; g: number; b: number; a?: number };
};

function mapGradientStops(stops: unknown): unknown {
  if (!Array.isArray(stops)) return undefined;
  return stops.map((stop: RawGradientStop) =>
    stop.color
      ? { position: stop.position, color: colorToHex(stop.color) }
      : stop,
  );
}

function getCornerRadius(
  specific: unknown,
  fallback: unknown,
): number | unknown {
  if (specific !== undefined) return specific;
  return typeof fallback === "number" ? fallback : 0;
}

/**
 * The node's corner radius as one value: a number when all corners agree, `[TL, TR, BR, BL]`
 * when they differ (the order the preview and both runtimes use), and undefined for a node
 * that has no corner radius at all.
 */
function getUniformOrCornerRadii(
  node: AnimationNode,
): number | number[] | undefined {
  if (typeof node.cornerRadius === "number") return node.cornerRadius;
  const corners = [
    node.topLeftRadius,
    node.topRightRadius,
    node.bottomRightRadius,
    node.bottomLeftRadius,
  ];
  if (!corners.every((c) => typeof c === "number")) return undefined;
  const radii = corners as number[];
  return radii.every((r) => r === radii[0]) ? radii[0] : radii;
}

function getStrokeEdgeWeight(
  specific: unknown,
  uniform: unknown,
): number | undefined {
  if (typeof specific === "number") return specific;
  return typeof uniform === "number" ? uniform : undefined;
}

function getStrokeWeightsValue(node: AnimationNode): unknown {
  if (node.strokeWeights && typeof node.strokeWeights === "object") {
    return node.strokeWeights;
  }
  if (
    node.strokeTopWeight !== undefined ||
    node.strokeRightWeight !== undefined ||
    node.strokeBottomWeight !== undefined ||
    node.strokeLeftWeight !== undefined
  ) {
    const uniform =
      typeof node.strokeWeight === "number" ? node.strokeWeight : 0;
    return {
      top:
        typeof node.strokeTopWeight === "number"
          ? node.strokeTopWeight
          : uniform,
      right:
        typeof node.strokeRightWeight === "number"
          ? node.strokeRightWeight
          : uniform,
      bottom:
        typeof node.strokeBottomWeight === "number"
          ? node.strokeBottomWeight
          : uniform,
      left:
        typeof node.strokeLeftWeight === "number"
          ? node.strokeLeftWeight
          : uniform,
    };
  }
  return undefined;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function getFillPropertyValue(fills: any, propertyName: string): unknown {
  const parts = propertyName.split(".");
  const index = parseInt(parts[1], 10);
  const fill = fills && fills[index];
  if (!fill) return 0;

  const fillProp = parts.slice(2).join(".");
  const isSolid = fill.type === "SOLID";
  const isGradient =
    typeof fill.type === "string" && fill.type.startsWith("GRADIENT_");
  switch (fillProp) {
    case "solid":
      return isSolid && fill.color ? colorToHex(fill.color) : undefined;
    case "solid.opacity":
      return isSolid ? (fill.opacity !== undefined ? fill.opacity : 1) : undefined;
    case "gradient.opacity":
      return isGradient
        ? fill.opacity !== undefined
          ? fill.opacity
          : 1
        : undefined;
    case "gradient.positions":
      return isGradient ? fill.gradientHandlePositions : undefined;
    case "gradient.stops":
      return isGradient ? mapGradientStops(fill.gradientStops) : undefined;
    case "imageTransform":
      return fill.imageTransform;
    case "opacity":
      // Generic paint opacity, for paints without a typed key (IMAGE, VIDEO). SOLID and
      // gradient paints are read through `solid.opacity` / `gradient.opacity`, so that one
      // opacity change never shows up as two timelines. Figma leaves `opacity` off a fully
      // opaque paint, so an absent value is 1, not 0.
      if (isSolid || isGradient) return undefined;
      return fill.opacity !== undefined ? fill.opacity : 1;
    case "arc":
      return fill.arcData;
    default:
      return 0;
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function getStrokePropertyValue(strokes: any, propertyName: string): unknown {
  const parts = propertyName.split(".");
  const index = parseInt(parts[1], 10);
  const stroke = strokes && strokes[index];
  if (!stroke) return 0;

  const strokeProp = parts.slice(2).join(".");
  switch (strokeProp) {
    case "solid":
      return stroke.color ? colorToHex(stroke.color) : undefined;
    case "opacity":
      return stroke.opacity !== undefined ? stroke.opacity : 1;
    case "gradient.stops":
      return mapGradientStops(stroke.gradientStops);
    case "gradient.positions":
      return stroke.gradientHandlePositions;
    case "arc":
      // An arc has no numeric identity: a stroke without one has no arc at all, the same as
      // `fills.<i>.arc` and `arcData`.
      return stroke.arcData;
    default:
      return 0;
  }
}

/**
 * Retrieves a specific property value from an animation node.
 * Supports dot notation for nested fills, strokes, and shaderUniform properties.
 */
export function getNodePropertyValue(
  node: AnimationNode,
  propertyName: string,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
): any {
  if (!node) return 0;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const n = node as any;
  switch (propertyName) {
    case "x":
      return n.relativeLeft;
    case "y":
      return n.relativeTop;
    case "rotation":
      return n.decomposedTransform?.angle;
    case "width":
      return node.width;
    case "height":
      return node.height;
    case "opacity":
      return node.opacity !== undefined ? node.opacity : 1;
    case "visible":
      return node.visible !== false;
    case "cornerRadius":
      return getUniformOrCornerRadii(node);
    case "topLeftRadius":
      return getCornerRadius(node.topLeftRadius, node.cornerRadius);
    case "topRightRadius":
      return getCornerRadius(node.topRightRadius, node.cornerRadius);
    case "bottomLeftRadius":
      return getCornerRadius(node.bottomLeftRadius, node.cornerRadius);
    case "bottomRightRadius":
      return getCornerRadius(node.bottomRightRadius, node.cornerRadius);
    case "arcData":
      return node.arcData ? node.arcData : undefined;
    case "strokeWeight":
      return typeof node.strokeWeight === "number" ? node.strokeWeight : 0;
    case "strokeTopWeight":
      return getStrokeEdgeWeight(node.strokeTopWeight, node.strokeWeight);
    case "strokeRightWeight":
      return getStrokeEdgeWeight(node.strokeRightWeight, node.strokeWeight);
    case "strokeBottomWeight":
      return getStrokeEdgeWeight(node.strokeBottomWeight, node.strokeWeight);
    case "strokeLeftWeight":
      return getStrokeEdgeWeight(node.strokeLeftWeight, node.strokeWeight);
    case "strokeWeights":
      return getStrokeWeightsValue(node);
    case "textColor":
      return typeof node.textColor === "string" ? node.textColor : undefined;
    case "fontSize":
      return typeof node.fontSize === "number" ? node.fontSize : undefined;
    case "fontWeight":
      return typeof node.fontWeight === "number" ? node.fontWeight : undefined;
    case "letterSpacing": {
      if (typeof node.letterSpacing === "number") return node.letterSpacing;
      if (
        node.letterSpacing &&
        typeof node.letterSpacing === "object" &&
        "value" in node.letterSpacing
      ) {
        return (node.letterSpacing as { value: number }).value;
      }
      return undefined;
    }
    case "boxShadow":
      return Array.isArray(node.boxShadow) ? node.boxShadow : undefined;
    case "textShadow":
      return node.textShadow && typeof node.textShadow === "object"
        ? node.textShadow
        : undefined;
    case "shaderFallbackColor":
      return typeof node.shaderFallbackColor === "string"
        ? node.shaderFallbackColor
        : undefined;
    case "meterData":
      return node.meterData && typeof node.meterData === "object"
        ? node.meterData
        : undefined;
    default: {
      if (propertyName.startsWith("shaderUniform.")) {
        return n.shaderUniforms?.[propertyName.slice("shaderUniform.".length)];
      }
      if (propertyName.startsWith("fills.")) {
        return getFillPropertyValue(n.fills, propertyName);
      }
      if (propertyName.startsWith("strokes.")) {
        return getStrokePropertyValue(n.strokes, propertyName);
      }
      return 0;
    }
  }
}
