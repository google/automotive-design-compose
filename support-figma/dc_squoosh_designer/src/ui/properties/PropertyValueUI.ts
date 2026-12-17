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
  MeterData,
  ShadowValue,
  StrokeWeights,
  Transform2DMatrix,
} from "../../timeline/types";
import { interpolateColor } from "../../utils/common";
import {
  isColorProperty,
  isHexColorString,
  toStrokeWeights,
  toTransformMatrix,
  tryParseJson,
} from "../../utils/propertyHelpers";
import {
  applyEasing,
  combineHexAndAlpha,
  splitHexAndAlpha,
} from "./PropertyElementBuilder";

export interface PropertyMeta {
  title: string;
  unit?: string;
  step?: string;
  min?: number;
  max?: number;
  emptyLabel?: string;
}

const FONT_WEIGHT_NAMES: Record<number, string> = {
  100: "Thin",
  200: "Extra Light",
  300: "Light",
  400: "Regular",
  500: "Medium",
  600: "Semi Bold",
  700: "Bold",
  800: "Extra Bold",
  900: "Black",
};

const EXACT_META: Record<string, PropertyMeta> = {
  x: { title: "X Position", unit: "px", step: "1" },
  y: { title: "Y Position", unit: "px", step: "1" },
  width: { title: "Width", unit: "px", step: "1", min: 0 },
  height: { title: "Height", unit: "px", step: "1", min: 0 },
  rotation: { title: "Rotation", unit: "°", step: "1" },
  opacity: { title: "Opacity", emptyLabel: "0%" },
  scaleX: { title: "Scale X", unit: "×", step: "0.05", emptyLabel: "1×" },
  scaleY: { title: "Scale Y", unit: "×", step: "0.05", emptyLabel: "1×" },
  visible: { title: "Visibility", emptyLabel: "Visible" },
  cornerRadius: { title: "Corner Radius", unit: "px", step: "1", min: 0 },
  topLeftRadius: { title: "Top-Left Radius", unit: "px", step: "1", min: 0 },
  topRightRadius: { title: "Top-Right Radius", unit: "px", step: "1", min: 0 },
  bottomRightRadius: { title: "Bottom-Right Radius", unit: "px", step: "1", min: 0 },
  bottomLeftRadius: { title: "Bottom-Left Radius", unit: "px", step: "1", min: 0 },
  strokeWeight: { title: "Stroke Weight", unit: "px", step: "0.5", min: 0 },
  strokeTopWeight: { title: "Top Stroke", unit: "px", step: "0.5", min: 0 },
  strokeRightWeight: { title: "Right Stroke", unit: "px", step: "0.5", min: 0 },
  strokeBottomWeight: { title: "Bottom Stroke", unit: "px", step: "0.5", min: 0 },
  strokeLeftWeight: { title: "Left Stroke", unit: "px", step: "0.5", min: 0 },
  strokeWeights: { title: "Stroke Weights", unit: "px", emptyLabel: "None (0 px)" },
  arcData: { title: "Arc Data", emptyLabel: "None" },
  meterData: { title: "Meter Data", emptyLabel: "None" },
  fontSize: { title: "Font Size", unit: "px", step: "1", min: 1 },
  fontWeight: { title: "Font Weight", step: "100", min: 100, max: 900, emptyLabel: "Default" },
  letterSpacing: { title: "Letter Spacing", unit: "px", step: "0.25" },
  textColor: { title: "Text Color", emptyLabel: "None" },
  shaderFallbackColor: { title: "Fallback Color", emptyLabel: "None" },
  boxShadow: { title: "Box Shadow", emptyLabel: "None" },
  shadows: { title: "Box Shadow", emptyLabel: "None" },
  textShadow: { title: "Text Shadow", emptyLabel: "None" },
  shadow: { title: "Text Shadow", emptyLabel: "None" },
  transform: { title: "Transform", emptyLabel: "Identity" },
};

export function getPropertyMeta(property: string): PropertyMeta {
  if (EXACT_META[property]) return EXACT_META[property];
  if (property.endsWith(".gradient.stops")) return { title: "Gradient Stops", emptyLabel: "None" };
  if (property.endsWith(".gradient.positions")) return { title: "Gradient Handles", emptyLabel: "None" };
  if (property.endsWith(".gradient.opacity")) return { title: "Gradient Opacity", emptyLabel: "0%" };
  if (property.endsWith(".solid.opacity")) {
    return {
      title: property.startsWith("strokes.") ? "Stroke Opacity" : "Fill Opacity",
      emptyLabel: "0%",
    };
  }
  if (property.endsWith(".opacity")) {
    return {
      title: property.startsWith("strokes.") ? "Stroke Opacity" : "Fill Opacity",
      emptyLabel: "0%",
    };
  }
  if (property.endsWith(".solid")) {
    return {
      title: property.startsWith("strokes.") ? "Stroke Color" : "Fill Color",
      emptyLabel: "None",
    };
  }
  if (property.endsWith(".imageTransform")) return { title: "Image Transform", emptyLabel: "Identity" };
  if (property.startsWith("shaderUniform.")) {
    return { title: `Uniform · ${property.slice("shaderUniform.".length)}` };
  }
  return { title: property };
}

export function isMissingValue(val: unknown): boolean {
  return (
    val === undefined ||
    val === null ||
    val === "" ||
    val === "undefined" ||
    val === "null" ||
    (typeof val === "number" && !Number.isFinite(val))
  );
}

export function fmtNum(n: number, maxDecimals = 2): string {
  if (!Number.isFinite(n)) return "0";
  const rounded = Number(n.toFixed(maxDecimals));
  return Object.is(rounded, -0) ? "0" : String(rounded);
}

export function isOpacityProperty(property: string): boolean {
  return property === "opacity" || property.endsWith(".opacity");
}

function isShadowListProperty(property: string): boolean {
  return property === "boxShadow" || property === "shadows";
}

function isSingleShadowProperty(property: string): boolean {
  return property === "textShadow" || property === "shadow";
}

function isTransformProperty(property: string): boolean {
  return property === "transform" || property.endsWith(".imageTransform");
}

function isGradientPositionsProperty(property: string): boolean {
  return property.endsWith(".gradient.positions");
}

function isColorLike(property: string, value?: unknown): boolean {
  if (isColorProperty(property)) return true;
  if (property.startsWith("shaderUniform.") && isHexColorString(value)) return true;
  return false;
}

function parseShadowObject(raw: unknown): ShadowValue | null {
  if (isMissingValue(raw)) return null;
  const parsed = tryParseJson(raw);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const o = parsed as Record<string, unknown>;
  const num = (a: string, b?: string): number | undefined => {
    const v = o[a] ?? (b ? o[b] : undefined);
    return typeof v === "number" && Number.isFinite(v) ? v : undefined;
  };
  const offsetX = num("offsetX", "offset_x");
  const offsetY = num("offsetY", "offset_y");
  const blurRadius = num("blurRadius", "blur_radius");
  if (offsetX === undefined && offsetY === undefined && blurRadius === undefined && o.color === undefined) {
    return null;
  }
  let color = "#00000080";
  if (typeof o.color === "string") {
    color = o.color;
  } else if (o.color && typeof o.color === "object") {
    const c = o.color as { r?: number; g?: number; b?: number; a?: number };
    const r = Number(c.r ?? 0);
    const g = Number(c.g ?? 0);
    const b = Number(c.b ?? 0);
    const a = c.a !== undefined ? Number(c.a) : 1;
    const norm = r <= 1 && g <= 1 && b <= 1 && a <= 1;
    const toHex = (v: number) =>
      Math.max(0, Math.min(255, Math.round(norm ? v * 255 : v)))
        .toString(16)
        .padStart(2, "0");
    const alphaPct = Math.round(Math.max(0, Math.min(1, norm ? a : a / 255)) * 100);
    color = combineHexAndAlpha(`#${toHex(r)}${toHex(g)}${toHex(b)}`, alphaPct);
  }
  return {
    offsetX: offsetX ?? 0,
    offsetY: offsetY ?? 0,
    blurRadius: blurRadius ?? 0,
    spreadRadius: num("spreadRadius", "spread_radius") ?? 0,
    color,
    inset: Boolean(o.inset),
  };
}

function parseShadowList(raw: unknown): ShadowValue[] {
  if (isMissingValue(raw)) return [];
  const parsed = tryParseJson(raw);
  if (Array.isArray(parsed)) {
    return parsed.map(parseShadowObject).filter((s): s is ShadowValue => s !== null);
  }
  const single = parseShadowObject(parsed);
  return single ? [single] : [];
}

function parseArcData(raw: unknown): ArcData | null {
  if (isMissingValue(raw)) return null;
  const parsed = tryParseJson(raw);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const o = parsed as Record<string, unknown>;
  const s = Number(o.startingAngle ?? o.starting_angle);
  const e = Number(o.endingAngle ?? o.ending_angle);
  const r = Number(o.innerRadius ?? o.inner_radius ?? 0);
  if (!Number.isFinite(s) && !Number.isFinite(e)) return null;
  return {
    startingAngle: Number.isFinite(s) ? s : 0,
    endingAngle: Number.isFinite(e) ? e : 0,
    innerRadius: Number.isFinite(r) ? r : 0,
  };
}

function parseMeterData(raw: unknown): MeterData | null {
  if (isMissingValue(raw)) return null;
  const parsed = tryParseJson(raw);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const o = parsed as Record<string, unknown>;
  const num = (a: string, b?: string) => {
    const v = o[a] ?? (b ? o[b] : undefined);
    return typeof v === "number" && Number.isFinite(v) ? v : undefined;
  };
  const value = num("value");
  const startAngle = num("startAngle", "start_angle");
  const endAngle = num("endAngle", "end_angle");
  if (value === undefined && startAngle === undefined && endAngle === undefined) return null;
  return {
    value: value ?? 0,
    startAngle: startAngle ?? 0,
    endAngle: endAngle ?? 0,
    cornerRadius: num("cornerRadius", "corner_radius") ?? 0,
    discrete: Boolean(o.discrete),
    discreteValue: num("discreteValue", "discrete_value") ?? 0,
  };
}

function parseGradientPositions(raw: unknown): Array<{ x: number; y: number }> | null {
  if (isMissingValue(raw)) return null;
  const parsed = tryParseJson(raw);
  if (!Array.isArray(parsed) || parsed.length === 0) return null;
  const pts = parsed
    .filter((p) => p && typeof p === "object" && Number.isFinite(Number((p as { x?: unknown }).x)))
    .map((p) => ({
      x: Number((p as { x: number }).x),
      y: Number((p as { y?: number }).y ?? 0),
    }));
  return pts.length > 0 ? pts : null;
}

function makeEmptySpan(label = "None"): HTMLElement {
  const span = document.createElement("span");
  span.className = "prop-empty";
  span.textContent = label;
  return span;
}

function makeColorPill(colorStr: string): HTMLElement {
  const { hex6, alphaPct } = splitHexAndAlpha(colorStr);
  const pill = document.createElement("span");
  pill.className = "prop-pill";

  const swatch = document.createElement("span");
  swatch.className = "prop-swatch";
  swatch.style.backgroundColor = colorStr;
  pill.appendChild(swatch);

  const label = document.createElement("span");
  label.className = "prop-mono";
  label.textContent = alphaPct < 100 ? `${hex6} ${alphaPct}%` : hex6;
  pill.appendChild(label);
  pill.title = `${hex6} (${alphaPct}% opacity)`;
  return pill;
}

function makeShadowPill(shadow: ShadowValue, includeKindAndSpread: boolean): HTMLElement {
  const { hex6, alphaPct } = splitHexAndAlpha(shadow.color);
  const pill = document.createElement("span");
  pill.className = "prop-pill";

  const swatch = document.createElement("span");
  swatch.className = "prop-swatch";
  swatch.style.backgroundColor = shadow.color;
  pill.appendChild(swatch);

  const parts: string[] = [];
  if (includeKindAndSpread) {
    parts.push(shadow.inset ? "Inner" : "Drop");
  }
  parts.push(`${fmtNum(shadow.offsetX, 1)}, ${fmtNum(shadow.offsetY, 1)}`);
  parts.push(`blur ${fmtNum(shadow.blurRadius, 1)}`);
  if (includeKindAndSpread && shadow.spreadRadius !== 0) {
    parts.push(`spread ${fmtNum(shadow.spreadRadius, 1)}`);
  }

  const text = document.createElement("span");
  text.textContent = parts.join(" · ");
  pill.appendChild(text);
  pill.title = `${shadow.inset ? "Inner" : "Drop"} shadow — ${hex6} (${alphaPct}%), X ${fmtNum(shadow.offsetX)}, Y ${fmtNum(shadow.offsetY)}, Blur ${fmtNum(shadow.blurRadius)}, Spread ${fmtNum(shadow.spreadRadius)}`;
  return pill;
}

function makeStrokeWeightsEl(weights: StrokeWeights): HTMLElement {
  const span = document.createElement("span");
  span.className = "prop-inline-val";
  const allEqual =
    weights.top === weights.right &&
    weights.right === weights.bottom &&
    weights.bottom === weights.left;
  if (allEqual) {
    if (weights.top === 0) return makeEmptySpan("0 px (all)");
    span.textContent = `${fmtNum(weights.top, 1)} px`;
    const tag = document.createElement("span");
    tag.className = "prop-muted-tag";
    tag.textContent = "all";
    span.appendChild(tag);
  } else {
    span.textContent = `T ${fmtNum(weights.top, 1)} · R ${fmtNum(weights.right, 1)} · B ${fmtNum(weights.bottom, 1)} · L ${fmtNum(weights.left, 1)} px`;
  }
  span.title = `Top ${fmtNum(weights.top)}px, Right ${fmtNum(weights.right)}px, Bottom ${fmtNum(weights.bottom)}px, Left ${fmtNum(weights.left)}px`;
  return span;
}

function makeTransformEl(matrix: Transform2DMatrix): HTMLElement {
  const [[m00, m01, m02], [m10, m11, m12]] = matrix;
  const eps = 1e-4;
  const isIdentity =
    Math.abs(m00 - 1) < eps &&
    Math.abs(m01) < eps &&
    Math.abs(m02) < eps &&
    Math.abs(m10) < eps &&
    Math.abs(m11 - 1) < eps &&
    Math.abs(m12) < eps;
  if (isIdentity) return makeEmptySpan("Identity");

  const sx = Math.hypot(m00, m10);
  const sy = Math.hypot(m01, m11);
  const angleDeg = (Math.atan2(m10, m00) * 180) / Math.PI;
  const parts: string[] = [];
  if (Math.abs(sx - 1) > eps || Math.abs(sy - 1) > eps) {
    parts.push(`scale ${fmtNum(sx, 2)}×${fmtNum(sy, 2)}`);
  }
  if (Math.abs(angleDeg) > 0.05) {
    parts.push(`rot ${fmtNum(angleDeg, 1)}°`);
  }
  if (Math.abs(m02) > eps || Math.abs(m12) > eps) {
    parts.push(`offset ${fmtNum(m02, 2)}, ${fmtNum(m12, 2)}`);
  }
  const span = document.createElement("span");
  span.className = "prop-pill";
  span.textContent = parts.length > 0 ? parts.join(" · ") : "Custom";
  span.title = `[[${fmtNum(m00, 3)}, ${fmtNum(m01, 3)}, ${fmtNum(m02, 3)}], [${fmtNum(m10, 3)}, ${fmtNum(m11, 3)}, ${fmtNum(m12, 3)}]]`;
  return span;
}

export function renderSingleSegmentEndpoint(
  container: HTMLElement,
  property: string,
  value: unknown,
) {
  container.innerHTML = "";
  const meta = getPropertyMeta(property);

  if (isShadowListProperty(property)) {
    const list = parseShadowList(value);
    if (list.length === 0) {
      container.appendChild(makeEmptySpan("None"));
      return;
    }
    const stack = document.createElement("span");
    stack.className = "prop-stack";
    list.forEach((s) => stack.appendChild(makeShadowPill(s, true)));
    container.appendChild(stack);
    return;
  }

  if (isSingleShadowProperty(property)) {
    const shadow = parseShadowObject(value);
    container.appendChild(shadow ? makeShadowPill(shadow, false) : makeEmptySpan("None"));
    return;
  }

  if (property === "strokeWeights") {
    const weights = toStrokeWeights(value);
    container.appendChild(weights ? makeStrokeWeightsEl(weights) : makeEmptySpan("None"));
    return;
  }

  if (property.startsWith("cornerRadius")) {
    if (isMissingValue(value)) {
      container.appendChild(makeEmptySpan("0 px"));
      return;
    }
    const parsed = tryParseJson(value);
    if (Array.isArray(parsed)) {
      const nums = parsed.map((n) => (Number.isFinite(Number(n)) ? Number(n) : 0));
      const allEq = nums.length > 0 && nums.every((n) => n === nums[0]);
      container.textContent = allEq
        ? `${fmtNum(nums[0], 1)} px`
        : `${nums.map((n) => fmtNum(n, 1)).join(", ")} px`;
      return;
    }
    const num = Number(parsed);
    container.textContent = Number.isFinite(num) ? `${fmtNum(num, 1)} px` : "0 px";
    return;
  }

  if (property === "arcData") {
    const arc = parseArcData(value);
    if (!arc) {
      container.appendChild(makeEmptySpan("None"));
      return;
    }
    const startDeg = (arc.startingAngle * 180) / Math.PI;
    const endDeg = (arc.endingAngle * 180) / Math.PI;
    const pill = document.createElement("span");
    pill.className = "prop-pill";
    pill.textContent = `${fmtNum(startDeg, 1)}°–${fmtNum(endDeg, 1)}° · inner ${Math.round(arc.innerRadius * 100)}%`;
    pill.title = `Start ${fmtNum(arc.startingAngle, 3)} rad, End ${fmtNum(arc.endingAngle, 3)} rad, Inner radius ${fmtNum(arc.innerRadius, 3)}`;
    container.appendChild(pill);
    return;
  }

  if (property === "meterData") {
    const m = parseMeterData(value);
    if (!m) {
      container.appendChild(makeEmptySpan("None"));
      return;
    }
    const parts = [
      `${fmtNum(m.value, 1)}`,
      `${fmtNum(m.startAngle, 0)}°–${fmtNum(m.endAngle, 0)}°`,
    ];
    if (m.cornerRadius > 0) parts.push(`r ${fmtNum(m.cornerRadius, 1)}`);
    if (m.discrete && m.discreteValue > 0) parts.push(`step ${fmtNum(m.discreteValue, 1)}`);
    const pill = document.createElement("span");
    pill.className = "prop-pill";
    pill.textContent = parts.join(" · ");
    container.appendChild(pill);
    return;
  }

  if (isGradientPositionsProperty(property)) {
    const pts = parseGradientPositions(value);
    if (!pts) {
      container.appendChild(makeEmptySpan("None"));
      return;
    }
    const names = ["Start", "End", "Width"];
    const pill = document.createElement("span");
    pill.className = "prop-pill";
    pill.textContent = pts
      .slice(0, 2)
      .map((p, i) => `${names[i] ?? `P${i + 1}`} ${Math.round(p.x * 100)}%,${Math.round(p.y * 100)}%`)
      .join(" · ");
    pill.title = pts
      .map((p, i) => `${names[i] ?? `P${i + 1}`}: (${fmtNum(p.x, 3)}, ${fmtNum(p.y, 3)})`)
      .join("  |  ");
    container.appendChild(pill);
    return;
  }

  if (isTransformProperty(property)) {
    const mat = isMissingValue(value) ? null : toTransformMatrix(value);
    container.appendChild(mat ? makeTransformEl(mat) : makeEmptySpan("Identity"));
    return;
  }

  if (isColorLike(property, value)) {
    if (typeof value === "string" && (value.startsWith("#") || value.startsWith("rgb"))) {
      container.appendChild(makeColorPill(value));
    } else {
      container.appendChild(makeEmptySpan("None (transparent)"));
    }
    return;
  }

  if (isOpacityProperty(property)) {
    if (isMissingValue(value)) {
      container.appendChild(makeEmptySpan("0% (none)"));
      return;
    }
    const num = Number(value);
    container.textContent = Number.isFinite(num)
      ? `${fmtNum(num * 100, 1)}%`
      : "0%";
    return;
  }

  if (property === "visible" || typeof value === "boolean") {
    if (isMissingValue(value)) {
      container.appendChild(makeEmptySpan(property === "visible" ? "Visible" : "None"));
      return;
    }
    const truthy = Boolean(value);
    const pill = document.createElement("span");
    pill.className = `prop-pill ${truthy ? "is-positive" : "is-muted"}`;
    pill.textContent =
      property === "visible"
        ? truthy
          ? "Visible"
          : "Hidden"
        : truthy
          ? "True"
          : "False";
    container.appendChild(pill);
    return;
  }

  if (property === "fontWeight") {
    if (isMissingValue(value)) {
      container.appendChild(makeEmptySpan("Default"));
      return;
    }
    const num = Math.round(Number(value));
    if (Number.isFinite(num)) {
      const name = FONT_WEIGHT_NAMES[num];
      container.textContent = name ? `${num} (${name})` : String(num);
    } else {
      container.textContent = String(value);
    }
    return;
  }

  // Generic / numeric / unknown
  if (isMissingValue(value)) {
    container.appendChild(makeEmptySpan(meta.emptyLabel ?? "None"));
    return;
  }
  const parsed = tryParseJson(value);
  if (typeof parsed === "number") {
    const suffix = meta.unit ? (meta.unit === "°" || meta.unit === "×" ? meta.unit : ` ${meta.unit}`) : "";
    container.textContent = `${fmtNum(parsed)}${suffix}`;
    return;
  }
  if (Array.isArray(parsed)) {
    if (parsed.length === 0) {
      container.appendChild(makeEmptySpan("None"));
      return;
    }
    if (parsed.every((v) => typeof v === "number")) {
      container.textContent = parsed.map((n) => fmtNum(n as number)).join(", ");
      return;
    }
    container.textContent = `${parsed.length} item${parsed.length === 1 ? "" : "s"}`;
    container.title = JSON.stringify(parsed);
    return;
  }
  if (parsed && typeof parsed === "object") {
    const entries = Object.entries(parsed as Record<string, unknown>);
    if (entries.length === 0) {
      container.appendChild(makeEmptySpan("None"));
      return;
    }
    const summary = entries
      .slice(0, 4)
      .map(([k, v]) => `${k}: ${typeof v === "number" ? fmtNum(v, 2) : String(v ?? "none")}`)
      .join(" · ");
    const pill = document.createElement("span");
    pill.className = "prop-pill";
    pill.textContent = entries.length > 4 ? `${summary} …` : summary;
    pill.title = JSON.stringify(parsed, null, 2);
    container.appendChild(pill);
    return;
  }
  container.textContent = String(parsed);
}

/**
 * Populates the Segment Properties `Value` box for any property type except `.gradient.stops`
 * (which is handled by `PropertyElementBuilder.buildDetailedGradientPreview`).
 */
export function renderSegmentValue(
  property: string,
  startValue: unknown,
  endValue: unknown,
  easing: string,
  startContainer: HTMLElement,
  endContainer: HTMLElement,
  extraContainer: HTMLElement | null,
): void {
  renderSingleSegmentEndpoint(startContainer, property, startValue);
  renderSingleSegmentEndpoint(endContainer, property, endValue);

  if (!extraContainer) return;
  extraContainer.innerHTML = "";
  extraContainer.hidden = true;

  if (isColorLike(property, startValue) || isColorLike(property, endValue)) {
    const hasStart = typeof startValue === "string" && startValue.startsWith("#");
    const hasEnd = typeof endValue === "string" && endValue.startsWith("#");
    if (hasStart || hasEnd) {
      const fromHex = hasStart ? (startValue as string) : `${(endValue as string).slice(0, 7)}00`;
      const toHex = hasEnd ? (endValue as string) : `${(startValue as string).slice(0, 7)}00`;
      const steps: string[] = [];
      for (let i = 0; i <= 10; i++) {
        steps.push(interpolateColor(fromHex, toHex, applyEasing(i / 10, easing)));
      }
      const strip = document.createElement("div");
      strip.className = "prop-color-strip";
      const fill = document.createElement("div");
      fill.className = "prop-color-strip-fill";
      fill.style.background = `linear-gradient(to right, ${steps.join(", ")})`;
      strip.appendChild(fill);
      extraContainer.appendChild(strip);
      extraContainer.hidden = false;
    }
  }
}

function makeLabeledNumber(
  labelText: string,
  value: number,
  options: {
    unit?: string;
    step?: string;
    min?: number;
    max?: number;
    disabled?: boolean;
    onChange: (next: number) => void;
  },
): HTMLElement {
  const wrap = document.createElement("label");
  wrap.className = "prop-mini-field";
  const lbl = document.createElement("span");
  lbl.className = "prop-mini-label";
  lbl.textContent = labelText;
  wrap.appendChild(lbl);

  const unitWrap = document.createElement("div");
  unitWrap.className = "input-unit-wrap";
  const input = document.createElement("input");
  input.type = "number";
  input.step = options.step ?? "1";
  if (options.min !== undefined) input.min = String(options.min);
  if (options.max !== undefined) input.max = String(options.max);
  input.value = fmtNum(value, 2);
  input.disabled = Boolean(options.disabled);
  input.addEventListener("change", () => {
    const parsed = parseFloat(input.value);
    if (!Number.isFinite(parsed)) {
      input.value = fmtNum(value, 2);
      return;
    }
    let clamped = parsed;
    if (options.min !== undefined) clamped = Math.max(options.min, clamped);
    if (options.max !== undefined) clamped = Math.min(options.max, clamped);
    options.onChange(clamped);
  });
  unitWrap.appendChild(input);

  if (options.unit) {
    const suf = document.createElement("span");
    suf.className = "input-unit-suffix";
    suf.setAttribute("aria-hidden", "true");
    suf.textContent = options.unit;
    unitWrap.appendChild(suf);
  }
  wrap.appendChild(unitWrap);
  return wrap;
}

function makeColorRow(
  colorStr: string,
  disabled: boolean,
  onChange: (nextHex: string) => void,
  onClear?: () => void,
): HTMLElement {
  const { hex6, alphaPct } = splitHexAndAlpha(colorStr);
  const row = document.createElement("div");
  row.className = onClear ? "prop-color-row has-clear" : "prop-color-row";

  const swatch = document.createElement("input");
  swatch.type = "color";
  swatch.className = "grad-swatch-input";
  swatch.value = hex6.toLowerCase();
  swatch.disabled = disabled;
  swatch.title = "Pick color";

  const hexInput = document.createElement("input");
  hexInput.type = "text";
  hexInput.className = "grad-hex-input";
  hexInput.value = hex6;
  hexInput.maxLength = 7;
  hexInput.disabled = disabled;
  hexInput.title = "Hex color (#RRGGBB)";

  const alphaWrap = document.createElement("div");
  alphaWrap.className = "input-unit-wrap";
  const alphaInput = document.createElement("input");
  alphaInput.type = "number";
  alphaInput.min = "0";
  alphaInput.max = "100";
  alphaInput.step = "1";
  alphaInput.value = String(alphaPct);
  alphaInput.disabled = disabled;
  alphaInput.title = "Opacity (%)";
  const suf = document.createElement("span");
  suf.className = "input-unit-suffix";
  suf.setAttribute("aria-hidden", "true");
  suf.textContent = "%";
  alphaWrap.appendChild(alphaInput);
  alphaWrap.appendChild(suf);

  const emit = () => {
    const pct = parseFloat(alphaInput.value);
    const next = combineHexAndAlpha(
      hexInput.value,
      Number.isFinite(pct) ? pct : alphaPct,
    );
    const split = splitHexAndAlpha(next);
    swatch.value = split.hex6.toLowerCase();
    hexInput.value = split.hex6;
    alphaInput.value = String(split.alphaPct);
    onChange(next);
  };

  swatch.addEventListener("change", () => {
    hexInput.value = swatch.value.toUpperCase();
    emit();
  });
  hexInput.addEventListener("change", emit);
  alphaInput.addEventListener("change", emit);

  row.appendChild(swatch);
  row.appendChild(hexInput);
  row.appendChild(alphaWrap);

  if (onClear) {
    const clearBtn = document.createElement("button");
    clearBtn.type = "button";
    clearBtn.className = "grad-remove-btn";
    clearBtn.textContent = "−";
    clearBtn.title = "Remove";
    clearBtn.disabled = disabled;
    clearBtn.addEventListener("click", onClear);
    row.appendChild(clearBtn);
  }
  return row;
}

function makeEmptyEditorState(
  label: string,
  addButtonLabel: string | null,
  disabled: boolean,
  onAdd: () => void,
): HTMLElement {
  const box = document.createElement("div");
  box.className = "prop-empty-box";
  box.appendChild(makeEmptySpan(label));
  if (addButtonLabel && !disabled) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "grad-add-btn";
    btn.style.marginTop = "0";
    btn.textContent = addButtonLabel;
    btn.addEventListener("click", onAdd);
    box.appendChild(btn);
  }
  return box;
}

function makeShadowCard(
  shadow: ShadowValue,
  includeKindAndSpread: boolean,
  disabled: boolean,
  onChange: (next: ShadowValue) => void,
  onRemove?: () => void,
): HTMLElement {
  const card = document.createElement("div");
  card.className = "prop-shadow-card";

  const topRow = document.createElement("div");
  topRow.className = "prop-shadow-top";

  if (includeKindAndSpread) {
    const kind = document.createElement("select");
    kind.className = "prop-shadow-kind";
    kind.disabled = disabled;
    kind.innerHTML =
      '<option value="drop">Drop</option><option value="inner">Inner</option>';
    kind.value = shadow.inset ? "inner" : "drop";
    kind.addEventListener("change", () =>
      onChange({ ...shadow, inset: kind.value === "inner" }),
    );
    topRow.appendChild(kind);
  }

  const colorRow = makeColorRow(
    shadow.color,
    disabled,
    (color) => onChange({ ...shadow, color }),
    onRemove,
  );
  colorRow.style.flex = "1 1 auto";
  topRow.appendChild(colorRow);
  card.appendChild(topRow);

  const grid = document.createElement("div");
  grid.className = includeKindAndSpread
    ? "prop-mini-grid cols-4"
    : "prop-mini-grid cols-3";
  grid.appendChild(
    makeLabeledNumber("X", shadow.offsetX, {
      step: "1",
      disabled,
      onChange: (offsetX) => onChange({ ...shadow, offsetX }),
    }),
  );
  grid.appendChild(
    makeLabeledNumber("Y", shadow.offsetY, {
      step: "1",
      disabled,
      onChange: (offsetY) => onChange({ ...shadow, offsetY }),
    }),
  );
  grid.appendChild(
    makeLabeledNumber("Blur", shadow.blurRadius, {
      step: "1",
      min: 0,
      disabled,
      onChange: (blurRadius) => onChange({ ...shadow, blurRadius }),
    }),
  );
  if (includeKindAndSpread) {
    grid.appendChild(
      makeLabeledNumber("Spread", shadow.spreadRadius, {
        step: "1",
        disabled,
        onChange: (spreadRadius) => onChange({ ...shadow, spreadRadius }),
      }),
    );
  }
  card.appendChild(grid);
  return card;
}

/**
 * Renders a structured keyframe value editor for complex/typed properties.
 * Returns `true` if this helper rendered the editor (caller should hide the plain scalar input),
 * or `false` if the caller should use its standard scalar/gradient/cornerRadius editor.
 */
export function buildStructuredKeyframeEditor(
  container: HTMLElement,
  property: string,
  value: unknown,
  disabled: boolean,
  onCommit: (nextValue: number | string | boolean | object | undefined) => void,
): boolean {
  container.innerHTML = "";

  // Color properties (with swatch + hex + opacity %)
  if (isColorLike(property, value)) {
    const hasColor =
      typeof value === "string" && (value.startsWith("#") || value.startsWith("rgb"));
    if (!hasColor) {
      container.appendChild(
        makeEmptyEditorState("None (transparent)", "+ Set color", disabled, () =>
          onCommit("#0D99FF"),
        ),
      );
      return true;
    }
    container.appendChild(
      makeColorRow(
        value as string,
        disabled,
        (next) => onCommit(next),
        disabled ? undefined : () => onCommit(undefined),
      ),
    );
    return true;
  }

  // Opacity properties (slider + 0-100%)
  if (isOpacityProperty(property)) {
    const rawNum = isMissingValue(value) ? 0 : Number(value);
    const pct = Number.isFinite(rawNum)
      ? Math.max(0, Math.min(100, Math.round(rawNum * 100)))
      : 0;
    const row = document.createElement("div");
    row.className = "prop-slider-row";

    const range = document.createElement("input");
    range.type = "range";
    range.min = "0";
    range.max = "100";
    range.step = "1";
    range.value = String(pct);
    range.disabled = disabled;

    const unitWrap = document.createElement("div");
    unitWrap.className = "input-unit-wrap";
    unitWrap.style.width = "76px";
    const numInput = document.createElement("input");
    numInput.type = "number";
    numInput.min = "0";
    numInput.max = "100";
    numInput.step = "1";
    numInput.value = String(pct);
    numInput.disabled = disabled;
    const suf = document.createElement("span");
    suf.className = "input-unit-suffix";
    suf.textContent = "%";
    unitWrap.appendChild(numInput);
    unitWrap.appendChild(suf);

    range.addEventListener("input", () => {
      numInput.value = range.value;
    });
    range.addEventListener("change", () => {
      const next = Math.max(0, Math.min(1, parseFloat(range.value) / 100));
      onCommit(Number(next.toFixed(3)));
    });
    numInput.addEventListener("change", () => {
      const parsed = parseFloat(numInput.value);
      const clamped = Number.isFinite(parsed) ? Math.max(0, Math.min(100, parsed)) : pct;
      numInput.value = fmtNum(clamped, 1);
      range.value = String(Math.round(clamped));
      onCommit(Number((clamped / 100).toFixed(3)));
    });

    row.appendChild(range);
    row.appendChild(unitWrap);
    container.appendChild(row);
    return true;
  }

  // Visibility segmented toggle
  if (property === "visible") {
    const isVisible = isMissingValue(value) ? true : Boolean(value);
    const group = document.createElement("div");
    group.className = "prop-seg-toggle";
    const mkBtn = (label: string, active: boolean, next: boolean) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = active ? "is-active" : "";
      btn.textContent = label;
      btn.disabled = disabled;
      btn.addEventListener("click", () => {
        if (!disabled && active !== true) onCommit(next);
      });
      return btn;
    };
    group.appendChild(mkBtn("Visible", isVisible, true));
    group.appendChild(mkBtn("Hidden", !isVisible, false));
    container.appendChild(group);
    return true;
  }

  // Font weight preset select + custom number
  if (property === "fontWeight") {
    const current = isMissingValue(value) ? 400 : Math.round(Number(value) || 400);
    const row = document.createElement("div");
    row.className = "prop-mini-grid cols-2";
    const select = document.createElement("select");
    select.disabled = disabled;
    const weights = Object.keys(FONT_WEIGHT_NAMES).map(Number);
    weights.forEach((w) => {
      const opt = document.createElement("option");
      opt.value = String(w);
      opt.textContent = `${w} · ${FONT_WEIGHT_NAMES[w]}`;
      select.appendChild(opt);
    });
    if (!FONT_WEIGHT_NAMES[current]) {
      const opt = document.createElement("option");
      opt.value = String(current);
      opt.textContent = `${current} · Custom`;
      select.appendChild(opt);
    }
    select.value = String(current);
    select.addEventListener("change", () => onCommit(parseInt(select.value, 10)));

    row.appendChild(select);
    row.appendChild(
      makeLabeledNumber("Weight", current, {
        step: "100",
        min: 100,
        max: 900,
        disabled,
        onChange: (w) => onCommit(Math.round(w)),
      }),
    );
    container.appendChild(row);
    return true;
  }

  // Stroke weights (T / R / B / L)
  if (property === "strokeWeights") {
    const weights = toStrokeWeights(value);
    if (!weights && isMissingValue(value)) {
      container.appendChild(
        makeEmptyEditorState("None (0 px)", "+ Set weights", disabled, () =>
          onCommit({ top: 1, right: 1, bottom: 1, left: 1 }),
        ),
      );
      return true;
    }
    const w = weights ?? { top: 0, right: 0, bottom: 0, left: 0 };
    const grid = document.createElement("div");
    grid.className = "prop-mini-grid cols-4";
    (["top", "right", "bottom", "left"] as const).forEach((edge) => {
      const label = edge[0].toUpperCase();
      grid.appendChild(
        makeLabeledNumber(label, w[edge], {
          unit: "px",
          step: "0.5",
          min: 0,
          disabled,
          onChange: (val) => onCommit({ ...w, [edge]: val }),
        }),
      );
    });
    container.appendChild(grid);
    return true;
  }

  // Box shadow list
  if (isShadowListProperty(property)) {
    const list = parseShadowList(value);
    if (list.length === 0) {
      container.appendChild(
        makeEmptyEditorState("No shadows", "+ Add shadow", disabled, () =>
          onCommit([
            {
              offsetX: 0,
              offsetY: 4,
              blurRadius: 12,
              spreadRadius: 0,
              color: "#00000066",
              inset: false,
            },
          ]),
        ),
      );
      return true;
    }
    const stack = document.createElement("div");
    stack.className = "prop-editor-stack";
    list.forEach((shadow, idx) => {
      stack.appendChild(
        makeShadowCard(
          shadow,
          true,
          disabled,
          (next) => {
            const updated = [...list];
            updated[idx] = next;
            onCommit(updated);
          },
          disabled
            ? undefined
            : () => {
                const updated = list.filter((_, i) => i !== idx);
                onCommit(updated);
              },
        ),
      );
    });
    if (!disabled) {
      const addBtn = document.createElement("button");
      addBtn.type = "button";
      addBtn.className = "grad-add-btn";
      addBtn.textContent = "+ Add shadow";
      addBtn.addEventListener("click", () => {
        onCommit([
          ...list,
          {
            offsetX: 0,
            offsetY: 4,
            blurRadius: 12,
            spreadRadius: 0,
            color: "#00000066",
            inset: false,
          },
        ]);
      });
      stack.appendChild(addBtn);
    }
    container.appendChild(stack);
    return true;
  }

  // Single text shadow
  if (isSingleShadowProperty(property)) {
    const shadow = parseShadowObject(value);
    if (!shadow) {
      container.appendChild(
        makeEmptyEditorState("No text shadow", "+ Add shadow", disabled, () =>
          onCommit({
            offsetX: 0,
            offsetY: 2,
            blurRadius: 8,
            spreadRadius: 0,
            color: "#00000080",
            inset: false,
          }),
        ),
      );
      return true;
    }
    container.appendChild(
      makeShadowCard(
        shadow,
        false,
        disabled,
        (next) => onCommit(next),
        disabled ? undefined : () => onCommit(undefined),
      ),
    );
    return true;
  }

  // Arc data (degrees + inner %)
  if (property === "arcData") {
    const arc = parseArcData(value);
    if (!arc) {
      container.appendChild(
        makeEmptyEditorState("No arc data", "+ Set arc", disabled, () =>
          onCommit(
            JSON.stringify({
              startingAngle: 0,
              endingAngle: Math.PI * 2,
              innerRadius: 0,
            }),
          ),
        ),
      );
      return true;
    }
    const grid = document.createElement("div");
    grid.className = "prop-mini-grid cols-3";
    const toRad = (deg: number) => (deg * Math.PI) / 180;
    const commitArc = (next: ArcData) =>
      onCommit(typeof value === "string" ? JSON.stringify(next) : next);
    grid.appendChild(
      makeLabeledNumber("Start", (arc.startingAngle * 180) / Math.PI, {
        unit: "°",
        step: "5",
        disabled,
        onChange: (deg) => commitArc({ ...arc, startingAngle: toRad(deg) }),
      }),
    );
    grid.appendChild(
      makeLabeledNumber("End", (arc.endingAngle * 180) / Math.PI, {
        unit: "°",
        step: "5",
        disabled,
        onChange: (deg) => commitArc({ ...arc, endingAngle: toRad(deg) }),
      }),
    );
    grid.appendChild(
      makeLabeledNumber("Inner", arc.innerRadius * 100, {
        unit: "%",
        step: "1",
        min: 0,
        max: 100,
        disabled,
        onChange: (pct) => commitArc({ ...arc, innerRadius: pct / 100 }),
      }),
    );
    container.appendChild(grid);
    return true;
  }

  // Meter data
  if (property === "meterData") {
    const m = parseMeterData(value);
    if (!m) {
      container.appendChild(
        makeEmptyEditorState("No meter data", "+ Set meter", disabled, () =>
          onCommit({
            value: 0,
            startAngle: 0,
            endAngle: 180,
            cornerRadius: 0,
            discrete: false,
            discreteValue: 0,
          }),
        ),
      );
      return true;
    }
    const grid = document.createElement("div");
    grid.className = "prop-mini-grid cols-3";
    grid.appendChild(
      makeLabeledNumber("Value", m.value, {
        step: "1",
        disabled,
        onChange: (v) => onCommit({ ...m, value: v }),
      }),
    );
    grid.appendChild(
      makeLabeledNumber("Start", m.startAngle, {
        unit: "°",
        step: "5",
        disabled,
        onChange: (startAngle) => onCommit({ ...m, startAngle }),
      }),
    );
    grid.appendChild(
      makeLabeledNumber("End", m.endAngle, {
        unit: "°",
        step: "5",
        disabled,
        onChange: (endAngle) => onCommit({ ...m, endAngle }),
      }),
    );
    grid.appendChild(
      makeLabeledNumber("Radius", m.cornerRadius, {
        unit: "px",
        step: "1",
        min: 0,
        disabled,
        onChange: (cornerRadius) => onCommit({ ...m, cornerRadius }),
      }),
    );
    grid.appendChild(
      makeLabeledNumber("Step", m.discreteValue, {
        step: "1",
        min: 0,
        disabled: disabled || !m.discrete,
        onChange: (discreteValue) => onCommit({ ...m, discreteValue }),
      }),
    );
    const discWrap = document.createElement("label");
    discWrap.className = "prop-mini-field";
    const discLbl = document.createElement("span");
    discLbl.className = "prop-mini-label";
    discLbl.textContent = "Discrete";
    const discBtn = document.createElement("button");
    discBtn.type = "button";
    discBtn.className = `prop-inline-toggle ${m.discrete ? "is-active" : ""}`;
    discBtn.textContent = m.discrete ? "On" : "Off";
    discBtn.disabled = disabled;
    discBtn.addEventListener("click", () =>
      onCommit({ ...m, discrete: !m.discrete }),
    );
    discWrap.appendChild(discLbl);
    discWrap.appendChild(discBtn);
    grid.appendChild(discWrap);
    container.appendChild(grid);
    return true;
  }

  // Gradient handle positions
  if (isGradientPositionsProperty(property)) {
    const pts = parseGradientPositions(value);
    if (!pts) {
      container.appendChild(
        makeEmptyEditorState("None", "+ Set handles", disabled, () =>
          onCommit([
            { x: 0, y: 0.5 },
            { x: 1, y: 0.5 },
            { x: 0, y: 1 },
          ]),
        ),
      );
      return true;
    }
    const names = ["Start", "End", "Width"];
    const stack = document.createElement("div");
    stack.className = "prop-editor-stack";
    pts.forEach((pt, idx) => {
      const row = document.createElement("div");
      row.className = "prop-handle-row";
      const tag = document.createElement("span");
      tag.className = "prop-handle-name";
      tag.textContent = names[idx] ?? `Point ${idx + 1}`;
      row.appendChild(tag);
      row.appendChild(
        makeLabeledNumber("X", pt.x * 100, {
          unit: "%",
          step: "1",
          disabled,
          onChange: (pct) => {
            const next = pts.map((p, i) =>
              i === idx ? { ...p, x: Number((pct / 100).toFixed(4)) } : p,
            );
            onCommit(next);
          },
        }),
      );
      row.appendChild(
        makeLabeledNumber("Y", pt.y * 100, {
          unit: "%",
          step: "1",
          disabled,
          onChange: (pct) => {
            const next = pts.map((p, i) =>
              i === idx ? { ...p, y: Number((pct / 100).toFixed(4)) } : p,
            );
            onCommit(next);
          },
        }),
      );
      stack.appendChild(row);
    });
    container.appendChild(stack);
    return true;
  }

  // 2x3 Affine transform / imageTransform
  if (isTransformProperty(property)) {
    const mat = isMissingValue(value) ? null : toTransformMatrix(value);
    const m: Transform2DMatrix = mat ?? [
      [1, 0, 0],
      [0, 1, 0],
    ];
    const stack = document.createElement("div");
    stack.className = "prop-editor-stack";

    const header = document.createElement("div");
    header.className = "prop-transform-head";
    header.appendChild(makeTransformEl(m));
    if (!disabled) {
      const reset = document.createElement("button");
      reset.type = "button";
      reset.className = "grad-add-btn";
      reset.style.marginTop = "0";
      reset.textContent = "Reset identity";
      reset.addEventListener("click", () =>
        onCommit([
          [1, 0, 0],
          [0, 1, 0],
        ]),
      );
      header.appendChild(reset);
    }
    stack.appendChild(header);

    const grid = document.createElement("div");
    grid.className = "prop-mini-grid cols-3";
    const labels = [
      ["a (m00)", "b (m01)", "tx (m02)"],
      ["c (m10)", "d (m11)", "ty (m12)"],
    ];
    for (let r = 0; r < 2; r++) {
      for (let c = 0; c < 3; c++) {
        grid.appendChild(
          makeLabeledNumber(labels[r][c], m[r][c], {
            step: "0.05",
            disabled,
            onChange: (val) => {
              const next: Transform2DMatrix = [
                [...m[0]] as [number, number, number],
                [...m[1]] as [number, number, number],
              ];
              next[r][c] = val;
              onCommit(next);
            },
          }),
        );
      }
    }
    stack.appendChild(grid);
    container.appendChild(stack);
    return true;
  }

  return false;
}
