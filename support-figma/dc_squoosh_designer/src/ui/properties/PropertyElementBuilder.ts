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

import { Keyframe } from "../../timeline/types";
import { InterpolationService } from "../../utils/InterpolationService";

const easingFunctions: { [key: string]: (t: number) => number } = {
  Linear: (t: number) => t,
  EaseIn: (t: number) => t * t,
  EaseOut: (t: number) => t * (2 - t),
  EaseInOut: (t: number) => (t < 0.5 ? 2 * t * t : -1 + (4 - 2 * t) * t),
  EaseInCubic: (t: number) => t * t * t,
  EaseOutCubic: (t: number) => --t * t * t + 1,
  EaseInOutCubic: (t: number) =>
    t < 0.5 ? 4 * t * t * t : (t - 1) * (2 * t - 2) * (2 * t - 2) + 1,
  Instant: (_t: number) => 0,
};

export function applyEasing(progress: number, easing: string): number {
  const easeFn = easingFunctions[easing];
  return easeFn ? easeFn(progress) : easingFunctions.Linear(progress);
}

/** Returns an SVG path `d` string in a 16x16 viewBox visualizing the given easing name. */
export function getEasingCurvePath(easing: string): string {
  switch (easing) {
    case "Instant":
      return "M2.5 13.5H8V2.5H13.5";
    case "EaseIn":
      return "M2.5 13.5C7 13.5 11.2 9.5 13.5 2.5";
    case "EaseOut":
      return "M2.5 13.5C4.8 6.5 9 2.5 13.5 2.5";
    case "EaseInOut":
      return "M2.5 13.5C7.2 13.5 8.8 2.5 13.5 2.5";
    case "EaseInCubic":
      return "M2.5 13.5C8.8 13.5 12 10.2 13.5 2.5";
    case "EaseOutCubic":
      return "M2.5 13.5C4 5.8 7.2 2.5 13.5 2.5";
    case "EaseInOutCubic":
      return "M2.5 13.5C9.5 13.5 6.5 2.5 13.5 2.5";
    case "Linear":
    default:
      return "M2.5 13.5L13.5 2.5";
  }
}

export interface GradientStopData {
  position: number;
  color: string;
}

export function parseGradientStops(val: unknown): GradientStopData[] | null {
  if (val === undefined || val === null || val === "" || val === "undefined") {
    return null;
  }
  let parsed: unknown = val;
  if (typeof val === "string") {
    try {
      parsed = JSON.parse(val);
    } catch {
      return null;
    }
  }
  if (!Array.isArray(parsed) || parsed.length === 0) {
    return null;
  }
  const valid = parsed.filter(
    (s): s is GradientStopData =>
      Boolean(s) &&
      typeof s === "object" &&
      typeof (s as GradientStopData).color === "string" &&
      typeof (s as GradientStopData).position === "number",
  );
  return valid.length > 0 ? valid : null;
}

export function splitHexAndAlpha(color: string): {
  hex6: string;
  alphaPct: number;
} {
  const trimmed = (color || "#000000").trim();
  const rgbaMatch = trimmed.match(
    /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*([\d.]+))?\s*\)$/i,
  );
  if (rgbaMatch) {
    const toHex = (n: string) =>
      Math.max(0, Math.min(255, parseInt(n, 10)))
        .toString(16)
        .padStart(2, "0");
    const alpha =
      rgbaMatch[4] !== undefined ? parseFloat(rgbaMatch[4]) : 1;
    return {
      hex6: `#${toHex(rgbaMatch[1])}${toHex(rgbaMatch[2])}${toHex(rgbaMatch[3])}`.toUpperCase(),
      alphaPct: Math.round(Math.max(0, Math.min(1, alpha)) * 100),
    };
  }
  let hex = trimmed.startsWith("#") ? trimmed.slice(1) : trimmed;
  if (hex.length === 3 || hex.length === 4) {
    hex = hex
      .split("")
      .map((c) => c + c)
      .join("");
  }
  if (hex.length >= 6 && /^[0-9a-fA-F]{6}/.test(hex)) {
    const rgb = hex.slice(0, 6).toUpperCase();
    let alphaPct = 100;
    if (hex.length >= 8 && /^[0-9a-fA-F]{2}/.test(hex.slice(6, 8))) {
      alphaPct = Math.round((parseInt(hex.slice(6, 8), 16) / 255) * 100);
    }
    return { hex6: `#${rgb}`, alphaPct };
  }
  return { hex6: "#000000", alphaPct: 100 };
}

export function combineHexAndAlpha(hex6: string, alphaPct: number): string {
  const clean = splitHexAndAlpha(hex6).hex6;
  const clampedPct = Math.max(0, Math.min(100, Math.round(alphaPct)));
  if (clampedPct >= 100) return clean;
  const alphaByte = Math.round((clampedPct / 100) * 255)
    .toString(16)
    .padStart(2, "0")
    .toUpperCase();
  return `${clean}${alphaByte}`;
}

function toCssLinearGradient(stops: GradientStopData[]): string {
  const sorted = [...stops].sort((a, b) => a.position - b.position);
  if (sorted.length === 1) {
    return sorted[0].color;
  }
  return `linear-gradient(to right, ${sorted
    .map((s) => `${s.color} ${(Math.max(0, Math.min(1, s.position)) * 100).toFixed(1)}%`)
    .join(", ")})`;
}

export class PropertyElementBuilder {
  static buildGradientEditor(container: HTMLElement, keyframe: Keyframe) {
    container.innerHTML = "";
    const isLocked = keyframe.locked === true;
    const stops = parseGradientStops(keyframe.value);
    if (!stops) {
      const box = document.createElement("div");
      box.className = "prop-empty-box";
      const empty = document.createElement("span");
      empty.className = "prop-empty";
      empty.textContent = "None (no gradient stops)";
      box.appendChild(empty);
      if (!isLocked) {
        const initBtn = document.createElement("button");
        initBtn.type = "button";
        initBtn.className = "grad-add-btn";
        initBtn.style.marginTop = "0";
        initBtn.dataset.action = "init-gradient";
        initBtn.textContent = "+ Add gradient";
        box.appendChild(initBtn);
      }
      container.appendChild(box);
      return;
    }

    // Gradient preview bar + hanging pentagon stop pins (Image 4)
    const barWrap = document.createElement("div");
    barWrap.className = "grad-bar-wrap";

    const barTrack = document.createElement("div");
    barTrack.className = "grad-bar-track gradient-preview";
    const barFill = document.createElement("div");
    barFill.className = "grad-bar-fill";
    barFill.style.background = toCssLinearGradient(stops);
    barTrack.appendChild(barFill);
    barWrap.appendChild(barTrack);

    const pinsLayer = document.createElement("div");
    pinsLayer.className = "grad-pins-layer";
    stops.forEach((stop) => {
      const { hex6 } = splitHexAndAlpha(stop.color);
      const pin = document.createElement("div");
      pin.className = "grad-stop-pin";
      pin.style.left = `${Math.max(0, Math.min(1, stop.position)) * 100}%`;
      pin.innerHTML =
        `<svg viewBox="0 0 12 15" width="12" height="15" aria-hidden="true">` +
        `<path d="M6 1L11 5.2V12.5C11 13.3 10.3 14 9.5 14H2.5C1.7 14 1 13.3 1 12.5V5.2L6 1Z" fill="${hex6}" stroke="#ffffff" stroke-width="1.3" stroke-linejoin="round"/>` +
        `</svg>`;
      pinsLayer.appendChild(pin);
    });
    barWrap.appendChild(pinsLayer);
    container.appendChild(barWrap);

    const editor = document.createElement("div");
    editor.className = "gradient-editor";

    const stopsContainer = document.createElement("div");
    stopsContainer.className = "gradient-stops";

    stops.forEach((stop, index) => {
      const { hex6, alphaPct } = splitHexAndAlpha(stop.color);
      const stopEl = document.createElement("div");
      stopEl.className = "gradient-stop grad-stop-row";
      stopEl.dataset.stopIndex = String(index);

      const swatchInput = document.createElement("input");
      swatchInput.type = "color";
      swatchInput.className = "grad-swatch-input";
      swatchInput.dataset.field = "swatch";
      swatchInput.value = hex6.toLowerCase();
      swatchInput.disabled = isLocked;
      swatchInput.title = `Stop ${index + 1} color picker`;

      const hexInput = document.createElement("input");
      hexInput.type = "text";
      hexInput.className = "grad-hex-input";
      hexInput.dataset.field = "hex";
      hexInput.value = hex6;
      hexInput.maxLength = 7;
      hexInput.disabled = isLocked;
      hexInput.title = `Stop ${index + 1} hex color`;

      const posWrap = document.createElement("div");
      posWrap.className = "input-unit-wrap";
      const posInput = document.createElement("input");
      posInput.type = "number";
      posInput.className = "grad-pos-input";
      posInput.dataset.field = "pos";
      posInput.step = "1";
      posInput.min = "0";
      posInput.max = "100";
      posInput.value = String(Math.round(stop.position * 100));
      posInput.disabled = isLocked;
      posInput.title = `Stop ${index + 1} position (%)`;
      const posSuffix = document.createElement("span");
      posSuffix.className = "input-unit-suffix";
      posSuffix.setAttribute("aria-hidden", "true");
      posSuffix.textContent = "%";
      posWrap.appendChild(posInput);
      posWrap.appendChild(posSuffix);

      const alphaWrap = document.createElement("div");
      alphaWrap.className = "input-unit-wrap";
      const alphaInput = document.createElement("input");
      alphaInput.type = "number";
      alphaInput.className = "grad-alpha-input";
      alphaInput.dataset.field = "alpha";
      alphaInput.step = "1";
      alphaInput.min = "0";
      alphaInput.max = "100";
      alphaInput.value = String(alphaPct);
      alphaInput.disabled = isLocked;
      alphaInput.title = `Stop ${index + 1} opacity (%)`;
      const alphaSuffix = document.createElement("span");
      alphaSuffix.className = "input-unit-suffix";
      alphaSuffix.setAttribute("aria-hidden", "true");
      alphaSuffix.textContent = "%";
      alphaWrap.appendChild(alphaInput);
      alphaWrap.appendChild(alphaSuffix);

      const removeBtn = document.createElement("button");
      removeBtn.type = "button";
      removeBtn.className = "grad-remove-btn";
      removeBtn.dataset.action = "remove-stop";
      removeBtn.textContent = "−";
      removeBtn.title =
        stops.length <= 2
          ? "Gradients keep at least 2 stops"
          : `Remove stop ${index + 1}`;
      removeBtn.disabled = isLocked || stops.length <= 2;

      stopEl.appendChild(swatchInput);
      stopEl.appendChild(hexInput);
      stopEl.appendChild(posWrap);
      stopEl.appendChild(alphaWrap);
      stopEl.appendChild(removeBtn);
      stopsContainer.appendChild(stopEl);
    });

    editor.appendChild(stopsContainer);

    if (!isLocked) {
      const addBtn = document.createElement("button");
      addBtn.type = "button";
      addBtn.className = "grad-add-btn";
      addBtn.dataset.action = "add-stop";
      addBtn.textContent = "+ Add stop";
      editor.appendChild(addBtn);
    }

    container.appendChild(editor);
  }

  static buildArcEditor(container: HTMLElement, keyframe: Keyframe) {
    container.innerHTML = "";
    const arc =
      typeof keyframe.value === "string"
        ? JSON.parse(keyframe.value)
        : keyframe.value;

    const editor = document.createElement("div");
    editor.className = "form-grid";
    editor.style.gridTemplateColumns = "100px 1fr";

    const startingAngleLabel = document.createElement("label");
    startingAngleLabel.textContent = "Starting Angle";
    const startingAngleInput = document.createElement("input");
    startingAngleInput.type = "number";
    startingAngleInput.step = "0.1";
    startingAngleInput.value = arc.startingAngle.toFixed(2);
    startingAngleInput.disabled = keyframe.locked === true;

    const endingAngleLabel = document.createElement("label");
    endingAngleLabel.textContent = "Ending Angle";
    const endingAngleInput = document.createElement("input");
    endingAngleInput.type = "number";
    endingAngleInput.step = "0.1";
    endingAngleInput.value = arc.endingAngle.toFixed(2);
    endingAngleInput.disabled = keyframe.locked === true;

    const innerRadiusLabel = document.createElement("label");
    innerRadiusLabel.textContent = "Inner Radius";
    const innerRadiusInput = document.createElement("input");
    innerRadiusInput.type = "number";
    innerRadiusInput.step = "0.1";
    innerRadiusInput.value = arc.innerRadius.toFixed(2);
    innerRadiusInput.disabled = keyframe.locked === true;

    editor.appendChild(startingAngleLabel);
    editor.appendChild(startingAngleInput);
    editor.appendChild(endingAngleLabel);
    editor.appendChild(endingAngleInput);
    editor.appendChild(innerRadiusLabel);
    editor.appendChild(innerRadiusInput);

    container.appendChild(editor);
  }

  static buildGradientSwatch(container: HTMLElement, value: unknown) {
    container.innerHTML = "";
    const stops = parseGradientStops(value);
    if (!stops || stops.length === 0) {
      const span = document.createElement("span");
      span.textContent = "None (transparent)";
      span.style.color = "var(--dc-text-muted, #8e8e8e)";
      container.appendChild(span);
      return;
    }
    const bar = document.createElement("div");
    bar.style.display = "inline-block";
    bar.style.width = "100px";
    bar.style.maxWidth = "120px";
    bar.style.height = "16px";
    bar.style.borderRadius = "3px";
    bar.style.border = "1px solid var(--dc-border-strong, #424242)";
    bar.style.background = toCssLinearGradient(stops);
    bar.title = stops
      .map((s) => `${s.color} @ ${Math.round(s.position * 100)}%`)
      .join(", ");
    container.appendChild(bar);
  }

  static buildDetailedGradientPreview(
    container: HTMLElement,
    startValue: unknown,
    endValue: unknown,
    _easing: string,
  ) {
    container.innerHTML = "";
    const startStops = parseGradientStops(startValue);
    const endStops = parseGradientStops(endValue);

    if (!startStops && !endStops) {
      container.textContent = "None (transparent)";
      return;
    }

    const wrap = document.createElement("div");
    wrap.style.display = "flex";
    wrap.style.alignItems = "center";
    wrap.style.flexWrap = "wrap";
    wrap.style.gap = "8px";
    wrap.style.width = "100%";

    const makeSwatch = (stops: GradientStopData[] | null) => {
      if (!stops || stops.length === 0) {
        const span = document.createElement("span");
        span.textContent = "None (transparent)";
        span.style.color = "var(--dc-text-muted, #8e8e8e)";
        return span;
      }
      const bar = document.createElement("div");
      bar.style.flex = "1 1 68px";
      bar.style.minWidth = "56px";
      bar.style.maxWidth = "120px";
      bar.style.height = "16px";
      bar.style.borderRadius = "3px";
      bar.style.border = "1px solid var(--dc-border-strong, #424242)";
      bar.style.background = toCssLinearGradient(stops);
      bar.title = stops
        .map((s) => `${s.color} @ ${Math.round(s.position * 100)}%`)
        .join(", ");
      return bar;
    };

    wrap.appendChild(makeSwatch(startStops));
    const arrow = document.createElement("span");
    arrow.className = "range-arrow";
    arrow.textContent = "→";
    wrap.appendChild(arrow);
    wrap.appendChild(makeSwatch(endStops));

    if (startStops && endStops && startStops.length !== endStops.length) {
      const resampled = InterpolationService.interpolate(
        startStops,
        endStops,
        0.5,
        "fills.0.gradient.stops",
      );
      const count = Array.isArray(resampled)
        ? resampled.length
        : Math.max(startStops.length, endStops.length);
      const note = document.createElement("span");
      note.style.fontSize = "10.5px";
      note.style.color = "var(--dc-text-muted, #8e8e8e)";
      note.textContent = `(${startStops.length}→${endStops.length}, resampled to ${count})`;
      wrap.appendChild(note);
    }

    container.appendChild(wrap);
  }
}
