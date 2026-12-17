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
  StrokeWeights,
  Transform2DMatrix,
  Transform2DObject,
} from "../timeline/types";

export function tryParseJson(value: unknown): unknown {
  if (typeof value !== "string") return value;
  const trimmed = value.trim();
  if (
    (trimmed.startsWith("[") && trimmed.endsWith("]")) ||
    (trimmed.startsWith("{") && trimmed.endsWith("}"))
  ) {
    try {
      return JSON.parse(trimmed);
    } catch {
      return value;
    }
  }
  return value;
}

export function isHexColorString(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})?$/i.test(value.trim())
  );
}

export function isColorProperty(propertyName: string): boolean {
  return (
    propertyName.endsWith(".solid") ||
    propertyName === "textColor" ||
    propertyName === "shaderFallbackColor"
  );
}

export function toStrokeWeights(value: unknown): StrokeWeights | null {
  if (value === undefined || value === null) return null;
  if (typeof value === "number") {
    return { top: value, right: value, bottom: value, left: value };
  }
  const parsed = tryParseJson(value);
  if (
    parsed &&
    typeof parsed === "object" &&
    "top" in parsed &&
    "right" in parsed &&
    "bottom" in parsed &&
    "left" in parsed
  ) {
    const sw = parsed as StrokeWeights;
    return {
      top: Number(sw.top) || 0,
      right: Number(sw.right) || 0,
      bottom: Number(sw.bottom) || 0,
      left: Number(sw.left) || 0,
    };
  }
  return null;
}

function isFlatTransform2D(
  v: unknown,
): v is [number, number, number, number, number, number] {
  return (
    Array.isArray(v) &&
    v.length === 6 &&
    v.every((n) => typeof n === "number")
  );
}

function isTransform2DMatrix(v: unknown): v is Transform2DMatrix {
  return (
    Array.isArray(v) &&
    v.length === 2 &&
    Array.isArray(v[0]) &&
    v[0].length === 3 &&
    Array.isArray(v[1]) &&
    v[1].length === 3
  );
}

export function isTransform2DObject(v: unknown): v is Transform2DObject {
  return (
    v !== null &&
    typeof v === "object" &&
    "m00" in v &&
    "m01" in v &&
    "m02" in v &&
    "m10" in v &&
    "m11" in v &&
    "m12" in v
  );
}

export function toTransformMatrix(v: unknown): Transform2DMatrix | null {
  const parsed = tryParseJson(v);
  if (isTransform2DMatrix(parsed)) return parsed;
  if (isFlatTransform2D(parsed)) {
    return [
      [parsed[0], parsed[1], parsed[2]],
      [parsed[3], parsed[4], parsed[5]],
    ];
  }
  if (isTransform2DObject(parsed)) {
    return [
      [parsed.m00, parsed.m01, parsed.m02],
      [parsed.m10, parsed.m11, parsed.m12],
    ];
  }
  return null;
}
