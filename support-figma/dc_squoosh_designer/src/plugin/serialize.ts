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
  MeterData,
  Paint,
  SerializedEffect,
  SerializedNode,
  ShadowValue,
  StrokeWeights,
} from "../timeline/types";
import { colorToHex } from "../utils/common";

function extractShadowFromEffect(effect: SerializedEffect): ShadowValue | null {
  if (effect.visible === false) return null;
  if (effect.type !== "DROP_SHADOW" && effect.type !== "INNER_SHADOW") {
    return null;
  }
  const color = effect.color ? colorToHex(effect.color) : "#00000040";
  return {
    offsetX: effect.offset?.x ?? 0,
    offsetY: effect.offset?.y ?? 0,
    blurRadius: effect.radius ?? 0,
    spreadRadius: effect.spread ?? 0,
    color,
    inset: effect.type === "INNER_SHADOW",
  };
}

function readJsonPluginData<T>(node: SceneNode, key: string): T | undefined {
  if (!("getPluginData" in node)) return undefined;
  try {
    const raw = node.getPluginData(key);
    if (!raw) return undefined;
    return JSON.parse(raw) as T;
  } catch {
    return undefined;
  }
}

export function serializeNode(node: SceneNode): SerializedNode {
  const result: SerializedNode = {
    id: node.id,
    name: node.name,
    type: node.type,
    x: node.x,
    y: node.y,
  };

  if ("absoluteTransform" in node) {
    result.absoluteTransform = node.absoluteTransform;
  }

  if ("opacity" in node) {
    result.opacity = node.opacity;
  }
  if ("visible" in node) {
    result.visible = node.visible;
  }

  if ("width" in node && "height" in node) {
    result.width = node.width;
    result.height = node.height;
  }

  if ("fills" in node && node.fills !== figma.mixed) {
    result.fills = node.fills as SerializedNode["fills"];
  }
  if ("strokes" in node && (node.strokes as unknown) !== figma.mixed) {
    result.strokes = node.strokes as SerializedNode["strokes"];
  }
  if ("strokeWeight" in node && node.strokeWeight !== figma.mixed) {
    result.strokeWeight = node.strokeWeight;
  }
  const hasIndividualStrokeWeights =
    "strokeTopWeight" in node ||
    "strokeRightWeight" in node ||
    "strokeBottomWeight" in node ||
    "strokeLeftWeight" in node;
  if (hasIndividualStrokeWeights) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const n = node as any;
    const uniform =
      typeof result.strokeWeight === "number" ? result.strokeWeight : 0;
    const top =
      typeof n.strokeTopWeight === "number" ? n.strokeTopWeight : uniform;
    const right =
      typeof n.strokeRightWeight === "number" ? n.strokeRightWeight : uniform;
    const bottom =
      typeof n.strokeBottomWeight === "number" ? n.strokeBottomWeight : uniform;
    const left =
      typeof n.strokeLeftWeight === "number" ? n.strokeLeftWeight : uniform;
    result.strokeTopWeight = top;
    result.strokeRightWeight = right;
    result.strokeBottomWeight = bottom;
    result.strokeLeftWeight = left;
    const strokeWeights: StrokeWeights = { top, right, bottom, left };
    result.strokeWeights = strokeWeights;
  }

  if (node.type === "TEXT") {
    if (node.fontSize !== figma.mixed) {
      result.fontSize = node.fontSize;
    }
    if ("fontWeight" in node && node.fontWeight !== figma.mixed) {
      result.fontWeight = node.fontWeight;
    }
    if (node.letterSpacing !== figma.mixed) {
      result.letterSpacing = node.letterSpacing;
    }
    if (Array.isArray(node.fills)) {
      const solidFill = (node.fills as readonly Paint[]).find(
        (f) => f.type === "SOLID" && f.visible !== false && f.color,
      );
      if (solidFill?.color) {
        result.textColor = colorToHex({
          r: solidFill.color.r,
          g: solidFill.color.g,
          b: solidFill.color.b,
          a: solidFill.opacity !== undefined ? solidFill.opacity : 1,
        });
      }
    }
  }

  if ("effects" in node && Array.isArray(node.effects)) {
    const serializedEffects = node.effects as readonly SerializedEffect[];
    result.effects = serializedEffects;
    const shadows = serializedEffects
      .map(extractShadowFromEffect)
      .filter((s): s is ShadowValue => s !== null);
    if (shadows.length > 0) {
      if (node.type === "TEXT") {
        result.textShadow = shadows[0];
      } else {
        result.boxShadow = shadows;
      }
    }
  }

  if ("getPluginData" in node) {
    const fallbackColor = node.getPluginData("squoosh_shader_fallback_color");
    if (fallbackColor) {
      result.shaderFallbackColor = fallbackColor;
    }
    const shaderUniforms = readJsonPluginData<
      Record<string, number | number[] | string>
    >(node, "squoosh_shader_uniforms");
    if (shaderUniforms && typeof shaderUniforms === "object") {
      result.shaderUniforms = shaderUniforms;
    }
    const meterData = readJsonPluginData<MeterData>(node, "squoosh_meter_data");
    if (meterData && typeof meterData === "object") {
      result.meterData = meterData;
    }
  }

  if ("cornerRadius" in node && node.cornerRadius !== figma.mixed) {
    result.cornerRadius = node.cornerRadius;
  }
  if ("topLeftRadius" in node) {
    result.topLeftRadius = node.topLeftRadius;
  }
  if ("topRightRadius" in node) {
    result.topRightRadius = node.topRightRadius;
  }
  if ("bottomLeftRadius" in node) {
    result.bottomLeftRadius = node.bottomLeftRadius;
  }
  if ("bottomRightRadius" in node) {
    result.bottomRightRadius = node.bottomRightRadius;
  }

  if (node.type === "ELLIPSE" && "arcData" in node) {
    result.arcData = node.arcData;
  }

  if (
    "children" in node &&
    node.type !== "INSTANCE" &&
    node.type !== "BOOLEAN_OPERATION"
  ) {
    result.children = node.children.map(serializeNode);
  }

  return result;
}
