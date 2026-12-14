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
  ArcData,
  StrokeWeights,
  ShadowValue,
  Transform2D,
  Transform2DMatrix,
  Transform2DObject,
  MeterData,
} from "../timeline/types";
import {
  colorToHex,
  hexToRgba,
  interpolateColor,
  transparentColor,
  wrapAngleDeltaDegrees,
  wrapAngleDeltaRadians,
} from "./common";

export type GradientStopLike = {
  position: number;
  color: string;
  opacity?: number;
};

const IDENTITY_TRANSFORM_2D: Transform2DMatrix = [
  [1, 0, 0],
  [0, 1, 0],
];

const ZERO_STROKE_WEIGHTS: StrokeWeights = {
  top: 0,
  right: 0,
  bottom: 0,
  left: 0,
};

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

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
  return typeof value === "string" && hexToRgba(value) !== null;
}

export function isGradientStopArray(
  value: unknown,
): value is GradientStopLike[] {
  return (
    Array.isArray(value) &&
    value.every(
      (item) =>
        item !== null &&
        typeof item === "object" &&
        typeof (item as GradientStopLike).position === "number" &&
        typeof (item as GradientStopLike).color === "string",
    )
  );
}

function transparentStops(stops: GradientStopLike[]): GradientStopLike[] {
  return stops.map((s) => ({
    position: s.position,
    color: transparentColor(s.color),
    ...(s.opacity !== undefined ? { opacity: 0 } : {}),
  }));
}

function liftSolidToStops(
  solidColor: string,
  templateStops: GradientStopLike[],
): GradientStopLike[] {
  if (templateStops.length === 0) {
    return [
      { position: 0, color: solidColor },
      { position: 1, color: solidColor },
    ];
  }
  return templateStops.map((s) => ({
    position: s.position,
    color: solidColor,
  }));
}

function interpolateSingleStop(
  a: GradientStopLike,
  b: GradientStopLike,
  t: number,
): GradientStopLike {
  const result: GradientStopLike = {
    position: lerp(a.position, b.position, t),
    color: interpolateColor(a.color, b.color, t),
  };
  if (a.opacity !== undefined || b.opacity !== undefined) {
    result.opacity = lerp(a.opacity ?? 1, b.opacity ?? 1, t);
  }
  return result;
}

function sampleStopAt(
  sorted: GradientStopLike[],
  pos: number,
): GradientStopLike {
  if (pos <= sorted[0].position) {
    return { ...sorted[0], position: pos };
  }
  const last = sorted[sorted.length - 1];
  if (pos >= last.position) {
    return { ...last, position: pos };
  }
  for (let i = 0; i < sorted.length - 1; i++) {
    const a = sorted[i];
    const b = sorted[i + 1];
    if (pos <= b.position) {
      const span = b.position - a.position;
      const t = Math.abs(span) <= 1e-6 ? 0 : (pos - a.position) / span;
      const sampled = interpolateSingleStop(a, b, t);
      return { ...sampled, position: pos };
    }
  }
  return { ...last, position: pos };
}

/**
 * Interpolates gradient color stops, resampling across the union of sorted stop
 * positions when stop counts differ (matching HAR BackgroundInterpolator).
 */
export function interpolateGradientStops(
  startValue: unknown,
  endValue: unknown,
  easedProgress: number,
): GradientStopLike[] | undefined {
  try {
    let raw1 =
      typeof startValue === "string"
        ? isHexColorString(startValue)
          ? startValue
          : JSON.parse(startValue)
        : startValue;
    let raw2 =
      typeof endValue === "string"
        ? isHexColorString(endValue)
          ? endValue
          : JSON.parse(endValue)
        : endValue;

    // Cross-variant solid <-> gradient lifting
    if (isHexColorString(raw1) && isGradientStopArray(raw2)) {
      raw1 = liftSolidToStops(raw1, raw2);
    } else if (isGradientStopArray(raw1) && isHexColorString(raw2)) {
      raw2 = liftSolidToStops(raw2, raw1);
    }

    const has1 = Array.isArray(raw1);
    const has2 = Array.isArray(raw2);
    if (!has1 && !has2) {
      return undefined;
    }

    const stops1: GradientStopLike[] = has1 ? raw1 : [];
    const stops2: GradientStopLike[] = has2 ? raw2 : [];

    if (stops1.length === 0 && stops2.length === 0) {
      return [];
    }
    if (stops1.length === 0) {
      const fromTransparent = transparentStops(stops2);
      return fromTransparent.map((s1, i) =>
        interpolateSingleStop(s1, stops2[i], easedProgress),
      );
    }
    if (stops2.length === 0) {
      const toTransparent = transparentStops(stops1);
      return stops1.map((s1, i) =>
        interpolateSingleStop(s1, toTransparent[i], easedProgress),
      );
    }

    if (stops1.length === stops2.length) {
      return stops1.map((stop1, index) =>
        interpolateSingleStop(stop1, stops2[index], easedProgress),
      );
    }

    // Unequal stop counts: resample both gradients across combined sorted positions.
    const sorted1 = [...stops1].sort((a, b) => a.position - b.position);
    const sorted2 = [...stops2].sort((a, b) => a.position - b.position);
    const rawPositions = [
      ...sorted1.map((s) => s.position),
      ...sorted2.map((s) => s.position),
    ].sort((a, b) => a - b);

    const positions: number[] = [];
    for (const p of rawPositions) {
      if (
        positions.length === 0 ||
        Math.abs(p - positions[positions.length - 1]) > 1e-5
      ) {
        positions.push(p);
      }
    }

    return positions.map((pos) => {
      const sampled1 = sampleStopAt(sorted1, pos);
      const sampled2 = sampleStopAt(sorted2, pos);
      return interpolateSingleStop(sampled1, sampled2, easedProgress);
    });
  } catch (e) {
    console.error("Error interpolating gradient stops", e);
  }
  return undefined;
}

export function interpolateGradientPositions(
  startValue: unknown,
  endValue: unknown,
  easedProgress: number,
): Array<{ x: number; y: number }> | undefined {
  try {
    const pos1 =
      typeof startValue === "string" ? JSON.parse(startValue) : startValue;
    const pos2 = typeof endValue === "string" ? JSON.parse(endValue) : endValue;
    if (
      pos1 &&
      pos2 &&
      Array.isArray(pos1) &&
      Array.isArray(pos2) &&
      pos1.length === pos2.length
    ) {
      return pos1.map((p1: { x: number; y: number }, index: number) => {
        const p2 = pos2[index] as { x: number; y: number };
        return {
          x: lerp(p1.x, p2.x, easedProgress),
          y: lerp(p1.y, p2.y, easedProgress),
        };
      });
    }
  } catch (e) {
    console.error("Error interpolating gradient positions", e);
  }
  return undefined;
}

/**
 * Interpolates Figma ArcData (clockwise radians), wrapping startingAngle modulo 2π
 * and aligning opposite-direction sweeps (matching HAR ShapeInterpolator::align_arc_endpoints).
 */
export function interpolateArcData(
  startValue: unknown,
  endValue: unknown,
  easedProgress: number,
): ArcData | undefined {
  try {
    const arc1 =
      typeof startValue === "string"
        ? (JSON.parse(startValue) as ArcData)
        : (startValue as ArcData | null | undefined);
    const arc2 =
      typeof endValue === "string"
        ? (JSON.parse(endValue) as ArcData)
        : (endValue as ArcData | null | undefined);
    if (!arc1 || !arc2) {
      return (easedProgress >= 0.5 ? arc2 : arc1) ?? undefined;
    }
    if (easedProgress <= 0) {
      return { ...arc1 };
    }
    if (easedProgress >= 1) {
      return { ...arc2 };
    }

    const fromStart = arc1.startingAngle;
    const fromSweep = arc1.endingAngle - arc1.startingAngle;
    const toStart = arc2.startingAngle;
    const toSweep = arc2.endingAngle - arc2.startingAngle;

    let alignedFromStart: number;
    let alignedFromSweep: number;
    if (fromSweep * toSweep < 0) {
      const flippedStart = fromStart + fromSweep;
      const delta = wrapAngleDeltaRadians(toStart - flippedStart);
      alignedFromStart = toStart - delta;
      alignedFromSweep = -fromSweep;
    } else {
      const delta = wrapAngleDeltaRadians(toStart - fromStart);
      alignedFromStart = toStart - delta;
      alignedFromSweep = fromSweep;
    }

    const startingAngle = lerp(alignedFromStart, toStart, easedProgress);
    const sweep = lerp(alignedFromSweep, toSweep, easedProgress);
    return {
      startingAngle,
      endingAngle: startingAngle + sweep,
      innerRadius: lerp(arc1.innerRadius, arc2.innerRadius, easedProgress),
    };
  } catch (e) {
    console.error("Error interpolating arc", e);
  }
  return undefined;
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

export function interpolateStrokeWeights(
  startValue: unknown,
  endValue: unknown,
  easedProgress: number,
): StrokeWeights | undefined {
  try {
    const w1 = toStrokeWeights(startValue);
    const w2 = toStrokeWeights(endValue);
    if (!w1 && !w2) return undefined;
    const f = w1 ?? ZERO_STROKE_WEIGHTS;
    const t = w2 ?? ZERO_STROKE_WEIGHTS;
    return {
      top: lerp(f.top, t.top, easedProgress),
      right: lerp(f.right, t.right, easedProgress),
      bottom: lerp(f.bottom, t.bottom, easedProgress),
      left: lerp(f.left, t.left, easedProgress),
    };
  } catch (e) {
    console.error("Error interpolating stroke weights", e);
  }
  return undefined;
}

function readNumericField(
  obj: Record<string, unknown>,
  ...keys: string[]
): number | undefined {
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === "number") return val;
  }
  return undefined;
}

function normalizeShadow(raw: unknown): ShadowValue | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  const offsetX = readNumericField(obj, "offsetX", "offset_x");
  const offsetY = readNumericField(obj, "offsetY", "offset_y");
  const blurRadius = readNumericField(obj, "blurRadius", "blur_radius");
  if (
    offsetX === undefined &&
    offsetY === undefined &&
    blurRadius === undefined &&
    obj.color === undefined
  ) {
    return null;
  }
  const spreadRadius =
    readNumericField(obj, "spreadRadius", "spread_radius") ?? 0;
  let color = "#000000";
  if (typeof obj.color === "string") {
    color = obj.color;
  } else if (obj.color && typeof obj.color === "object") {
    const c = obj.color as { r: number; g: number; b: number; a?: number };
    const isNormalized =
      c.r <= 1 && c.g <= 1 && c.b <= 1 && (c.a === undefined || c.a <= 1);
    color = isNormalized
      ? colorToHex(c)
      : colorToHex({
          r: c.r / 255,
          g: c.g / 255,
          b: c.b / 255,
          a: c.a !== undefined ? c.a / 255 : 1,
        });
  }
  return {
    offsetX: offsetX ?? 0,
    offsetY: offsetY ?? 0,
    blurRadius: blurRadius ?? 0,
    spreadRadius,
    color,
    inset: Boolean(obj.inset),
  };
}

function transparentShadow(template: ShadowValue): ShadowValue {
  return {
    offsetX: template.offsetX,
    offsetY: template.offsetY,
    blurRadius: 0,
    spreadRadius: 0,
    color: transparentColor(template.color),
    inset: template.inset,
  };
}

function interpolateSingleShadow(
  from: ShadowValue,
  to: ShadowValue,
  t: number,
): ShadowValue {
  return {
    offsetX: lerp(from.offsetX, to.offsetX, t),
    offsetY: lerp(from.offsetY, to.offsetY, t),
    blurRadius: lerp(from.blurRadius, to.blurRadius, t),
    spreadRadius: lerp(from.spreadRadius, to.spreadRadius, t),
    color: interpolateColor(from.color, to.color, t),
    inset: t < 0.5 ? Boolean(from.inset) : Boolean(to.inset),
  };
}

export function interpolateTextShadow(
  startValue: unknown,
  endValue: unknown,
  easedProgress: number,
): ShadowValue | undefined {
  try {
    const s1 = normalizeShadow(tryParseJson(startValue));
    const s2 = normalizeShadow(tryParseJson(endValue));
    if (!s1 && !s2) return undefined;
    if (s1 && s2) {
      return interpolateSingleShadow(s1, s2, easedProgress);
    }
    if (s1 && !s2) {
      if (easedProgress <= 0) return s1;
      if (easedProgress >= 1) return undefined;
      return interpolateSingleShadow(s1, transparentShadow(s1), easedProgress);
    }
    if (!s1 && s2) {
      if (easedProgress <= 0) return undefined;
      if (easedProgress >= 1) return s2;
      return interpolateSingleShadow(transparentShadow(s2), s2, easedProgress);
    }
  } catch (e) {
    console.error("Error interpolating text shadow", e);
  }
  return undefined;
}

export function interpolateBoxShadows(
  startValue: unknown,
  endValue: unknown,
  easedProgress: number,
): ShadowValue[] | undefined {
  try {
    const raw1 = tryParseJson(startValue);
    const raw2 = tryParseJson(endValue);
    const list1: ShadowValue[] = Array.isArray(raw1)
      ? raw1.map(normalizeShadow).filter((s): s is ShadowValue => s !== null)
      : [];
    const list2: ShadowValue[] = Array.isArray(raw2)
      ? raw2.map(normalizeShadow).filter((s): s is ShadowValue => s !== null)
      : [];

    if (list1.length === 0 && list2.length === 0) {
      return [];
    }
    if (easedProgress <= 0) return list1;
    if (easedProgress >= 1) return list2;

    const maxLen = Math.max(list1.length, list2.length);
    const out: ShadowValue[] = [];
    for (let i = 0; i < maxLen; i++) {
      const f = list1[i];
      const t = list2[i];
      if (f && t) {
        if (Boolean(f.inset) === Boolean(t.inset)) {
          out.push(interpolateSingleShadow(f, t, easedProgress));
        } else {
          // Crossfade inset <-> outset mismatch (matching HAR BoxShadowInterpolator)
          out.push(
            interpolateSingleShadow(f, transparentShadow(f), easedProgress),
          );
          out.push(
            interpolateSingleShadow(transparentShadow(t), t, easedProgress),
          );
        }
      } else if (f) {
        out.push(
          interpolateSingleShadow(f, transparentShadow(f), easedProgress),
        );
      } else if (t) {
        out.push(
          interpolateSingleShadow(transparentShadow(t), t, easedProgress),
        );
      }
    }
    return out;
  } catch (e) {
    console.error("Error interpolating box shadows", e);
  }
  return undefined;
}

const TRANSFORM_EPSILON = 1e-6;

interface DecomposedTransform2D {
  scaleX: number;
  scaleY: number;
  angle: number;
  shear: number;
  tx: number;
  ty: number;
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

function isTransform2DObject(v: unknown): v is Transform2DObject {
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

function decomposeTransform2D(
  m: Transform2DMatrix,
): DecomposedTransform2D | null {
  const [m00, m01, m02] = m[0];
  const [m10, m11, m12] = m[1];
  const det = m00 * m11 - m01 * m10;
  if (!Number.isFinite(det) || Math.abs(det) <= TRANSFORM_EPSILON) {
    return null;
  }
  let sx = Math.hypot(m00, m10);
  if (sx <= TRANSFORM_EPSILON) return null;
  let c0x = m00 / sx;
  let c0y = m10 / sx;
  if (det < 0) {
    sx = -sx;
    c0x = -c0x;
    c0y = -c0y;
  }
  let shear = c0x * m01 + c0y * m11;
  const c1x = m01 - c0x * shear;
  const c1y = m11 - c0y * shear;
  const sy = Math.hypot(c1x, c1y);
  if (sy <= TRANSFORM_EPSILON) return null;
  shear /= sy;
  const angle = Math.atan2(c0y, c0x);
  if (
    !Number.isFinite(sx) ||
    !Number.isFinite(sy) ||
    !Number.isFinite(angle) ||
    !Number.isFinite(shear) ||
    !Number.isFinite(m02) ||
    !Number.isFinite(m12)
  ) {
    return null;
  }
  return {
    scaleX: sx,
    scaleY: sy,
    angle,
    shear,
    tx: m02,
    ty: m12,
  };
}

function recomposeTransform2D(d: DecomposedTransform2D): Transform2DMatrix {
  const s = Math.sin(d.angle);
  const c = Math.cos(d.angle);
  return [
    [c * d.scaleX, (c * d.shear - s) * d.scaleY, d.tx],
    [s * d.scaleX, (s * d.shear + c) * d.scaleY, d.ty],
  ];
}

function lerpMatrix2D(
  f: Transform2DMatrix,
  t: Transform2DMatrix,
  p: number,
): Transform2DMatrix {
  return [
    [
      lerp(f[0][0], t[0][0], p),
      lerp(f[0][1], t[0][1], p),
      lerp(f[0][2], t[0][2], p),
    ],
    [
      lerp(f[1][0], t[1][0], p),
      lerp(f[1][1], t[1][1], p),
      lerp(f[1][2], t[1][2], p),
    ],
  ];
}

export function interpolateTransform2D(
  startValue: unknown,
  endValue: unknown,
  easedProgress: number,
): Transform2D | undefined {
  try {
    const raw1 = tryParseJson(startValue);
    const raw2 = tryParseJson(endValue);
    const m1 = toTransformMatrix(raw1);
    const m2 = toTransformMatrix(raw2);
    if (!m1 && !m2) return undefined;

    const f = m1 ?? IDENTITY_TRANSFORM_2D;
    const t = m2 ?? IDENTITY_TRANSFORM_2D;
    const returnAsObject =
      isTransform2DObject(raw1) || isTransform2DObject(raw2);

    let resultMatrix: Transform2DMatrix;
    const fd = decomposeTransform2D(f);
    const td = decomposeTransform2D(t);

    if (fd && td) {
      const rawDelta = td.angle - fd.angle;
      let angleDelta: number;
      if (Math.abs(rawDelta) > Math.PI) {
        const wrapped = wrapAngleDeltaRadians(rawDelta);
        angleDelta = wrapped === -Math.PI ? Math.PI : wrapped;
      } else {
        angleDelta = rawDelta;
      }
      resultMatrix = recomposeTransform2D({
        scaleX: lerp(fd.scaleX, td.scaleX, easedProgress),
        scaleY: lerp(fd.scaleY, td.scaleY, easedProgress),
        angle: fd.angle + angleDelta * easedProgress,
        shear: lerp(fd.shear, td.shear, easedProgress),
        tx: lerp(fd.tx, td.tx, easedProgress),
        ty: lerp(fd.ty, td.ty, easedProgress),
      });
    } else {
      resultMatrix = lerpMatrix2D(f, t, easedProgress);
    }

    if (returnAsObject) {
      return {
        m00: resultMatrix[0][0],
        m01: resultMatrix[0][1],
        m02: resultMatrix[0][2],
        m10: resultMatrix[1][0],
        m11: resultMatrix[1][1],
        m12: resultMatrix[1][2],
      };
    }
    return resultMatrix;
  } catch (e) {
    console.error("Error interpolating 2D transform", e);
  }
  return undefined;
}

function normalizeMeterData(raw: unknown): MeterData | null {
  const parsed = tryParseJson(raw);
  if (!parsed || typeof parsed !== "object") return null;
  const o = parsed as Record<string, unknown>;
  const value = readNumericField(o, "value");
  const startAngle = readNumericField(o, "startAngle", "start_angle");
  const endAngle = readNumericField(o, "endAngle", "end_angle");
  if (
    value === undefined &&
    startAngle === undefined &&
    endAngle === undefined
  ) {
    return null;
  }
  return {
    value: value ?? 0,
    startAngle: startAngle ?? 0,
    endAngle: endAngle ?? 0,
    cornerRadius: readNumericField(o, "cornerRadius", "corner_radius") ?? 0,
    discrete: Boolean(o.discrete),
    discreteValue: readNumericField(o, "discreteValue", "discrete_value") ?? 0,
  };
}

/**
 * Interpolates MeterData with shortest-path modulo-360 startAngle wrap
 * and linear sweep interpolation (matching HAR MeterDataInterpolator).
 */
export function interpolateMeterData(
  startValue: unknown,
  endValue: unknown,
  easedProgress: number,
): MeterData | undefined {
  try {
    const m1 = normalizeMeterData(startValue);
    const m2 = normalizeMeterData(endValue);
    if (!m1 && !m2) return undefined;
    if (!m1) return easedProgress <= 0 ? undefined : m2!;
    if (!m2) return easedProgress >= 1 ? undefined : m1;
    if (easedProgress <= 0) return { ...m1 };
    if (easedProgress >= 1) return { ...m2 };

    const deltaStart = wrapAngleDeltaDegrees(m2.startAngle - m1.startAngle);
    const startAngle = m1.startAngle + deltaStart * easedProgress;
    const fromSweep = m1.endAngle - m1.startAngle;
    const toSweep = m2.endAngle - m2.startAngle;
    const sweep = lerp(fromSweep, toSweep, easedProgress);

    return {
      value: lerp(m1.value, m2.value, easedProgress),
      startAngle,
      endAngle: startAngle + sweep,
      cornerRadius: lerp(m1.cornerRadius, m2.cornerRadius, easedProgress),
      discrete: easedProgress < 0.5 ? m1.discrete : m2.discrete,
      discreteValue: lerp(m1.discreteValue, m2.discreteValue, easedProgress),
    };
  } catch (e) {
    console.error("Error interpolating meterData", e);
  }
  return undefined;
}

export function isColorProperty(propertyName: string): boolean {
  return (
    propertyName.endsWith(".solid") ||
    propertyName === "textColor" ||
    propertyName === "shaderFallbackColor"
  );
}

export function defaultNumericEndpoint(propertyName: string): number {
  if (propertyName === "scaleX" || propertyName === "scaleY") {
    return 1;
  }
  return 0;
}
