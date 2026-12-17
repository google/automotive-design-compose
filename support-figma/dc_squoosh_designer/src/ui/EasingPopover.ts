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
  applyEasing,
  getEasingCurvePath,
} from "./properties/PropertyElementBuilder";

const SVG_NS = "http://www.w3.org/2000/svg";
const PLOT_W = 144;
const PLOT_H = 82;
const PAD_X = 14;
const PAD_Y = 12;
const SAMPLES = 64;
const MIN_PREVIEW_MS = 220;
const MAX_PREVIEW_MS = 2200;
const DEFAULT_DURATION_SEC = 0.6;
const GAP_PX = 6;
const EDGE_PX = 8;

const EASING_LABELS: Record<string, string> = {
  Inherit: "Inherit",
  Linear: "Linear",
  Instant: "Instant",
  EaseIn: "Ease In",
  EaseOut: "Ease Out",
  EaseInOut: "Ease In Out",
  EaseInCubic: "Ease In Cubic",
  EaseOutCubic: "Ease Out Cubic",
  EaseInOutCubic: "Ease In Out Cubic",
};

const EASING_FORMULAS: Record<string, string> = {
  Linear: "f(t) = t",
  Instant: "0 (snaps at end)",
  EaseIn: "quad · t²",
  EaseOut: "quad · t(2 − t)",
  EaseInOut: "quad · ease-in-out",
  EaseInCubic: "cubic · t³",
  EaseOutCubic: "cubic · 1 − (1 − t)³",
  EaseInOutCubic: "cubic · ease-in-out",
};

export interface EasingPopoverOptions {
  /** Returns the real transition/segment duration in seconds for preview pacing. */
  getDurationSec?: () => number;
  /** Returns the effective easing preset when the `Inherit` option is inspected. */
  getInheritedEasing?: () => string;
}

interface OptionEntry {
  value: string;
  label: string;
  button: HTMLButtonElement;
}

function createSvgEl<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string>,
): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    el.setAttribute(k, v);
  }
  return el;
}

function formatEasingLabel(value: string, fallback: string): string {
  return EASING_LABELS[value] ?? fallback;
}

function evalEasing(t: number, preset: string): number {
  if (preset === "Instant") {
    return t < 1 ? 0 : 1;
  }
  const v = applyEasing(t, preset);
  return Number.isFinite(v) ? v : t;
}

function prefersReducedMotion(): boolean {
  return Boolean(
    typeof window !== "undefined" &&
      window.matchMedia &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches,
  );
}

class EasingPopoverController {
  private root: HTMLDivElement;
  private listEl: HTMLDivElement;
  private titleEl: HTMLDivElement;
  private subtitleEl: HTMLDivElement;
  private curvePath: SVGPathElement;
  private guideX: SVGLineElement;
  private guideY: SVGLineElement;
  private dotEl: SVGCircleElement;
  private trackFill: HTMLDivElement;
  private trackBead: HTMLDivElement;
  private durLabelEl: HTMLSpanElement;

  private activeSelect: HTMLSelectElement | null = null;
  private activeOptions: EasingPopoverOptions = {};
  private entries: OptionEntry[] = [];
  private highlightedIdx = -1;
  private previewedValue: string | null = null;
  private rafId = 0;

  constructor() {
    this.root = document.createElement("div");
    this.root.className = "easing-popover";
    this.root.setAttribute("role", "listbox");
    this.root.setAttribute("aria-label", "Easing curve presets");
    this.root.hidden = true;

    this.listEl = document.createElement("div");
    this.listEl.className = "easing-popover-list";

    const previewEl = document.createElement("div");
    previewEl.className = "easing-popover-preview";
    previewEl.title = "Click to replay easing preview";
    previewEl.addEventListener("mousedown", (e) => e.preventDefault());
    previewEl.addEventListener("click", () => {
      if (this.highlightedIdx >= 0 && this.entries[this.highlightedIdx]) {
        this.playPreview(this.entries[this.highlightedIdx].value);
      }
    });

    const headEl = document.createElement("div");
    headEl.className = "easing-popover-head";
    this.titleEl = document.createElement("div");
    this.titleEl.className = "easing-popover-title";
    this.subtitleEl = document.createElement("div");
    this.subtitleEl.className = "easing-popover-sub";
    headEl.appendChild(this.titleEl);
    headEl.appendChild(this.subtitleEl);

    const svg = createSvgEl("svg", {
      class: "easing-popover-plot",
      viewBox: `0 0 ${PLOT_W} ${PLOT_H}`,
      "aria-hidden": "true",
    });
    const x0 = PAD_X;
    const x1 = PLOT_W - PAD_X;
    const y0 = PLOT_H - PAD_Y;
    const y1 = PAD_Y;
    svg.appendChild(
      createSvgEl("line", {
        x1: String(x0),
        y1: String(y0),
        x2: String(x1),
        y2: String(y0),
        class: "easing-plot-axis",
      }),
    );
    svg.appendChild(
      createSvgEl("line", {
        x1: String(x0),
        y1: String(y1),
        x2: String(x0),
        y2: String(y0),
        class: "easing-plot-axis",
      }),
    );
    svg.appendChild(
      createSvgEl("line", {
        x1: String(x0),
        y1: String(y0),
        x2: String(x1),
        y2: String(y1),
        class: "easing-plot-diag",
      }),
    );
    this.guideX = createSvgEl("line", {
      x1: String(x0),
      y1: String(y1),
      x2: String(x0),
      y2: String(y0),
      class: "easing-plot-guide-x",
    });
    this.guideY = createSvgEl("line", {
      x1: String(x0),
      y1: String(y0),
      x2: String(x1),
      y2: String(y0),
      class: "easing-plot-guide-y",
    });
    this.curvePath = createSvgEl("path", {
      d: "",
      fill: "none",
      class: "easing-plot-curve",
    });
    this.dotEl = createSvgEl("circle", {
      cx: String(x0),
      cy: String(y0),
      r: "3.8",
      class: "easing-plot-dot",
    });
    svg.appendChild(this.guideX);
    svg.appendChild(this.guideY);
    svg.appendChild(this.curvePath);
    svg.appendChild(this.dotEl);

    const trackWrap = document.createElement("div");
    trackWrap.className = "easing-popover-track-wrap";
    const track = document.createElement("div");
    track.className = "easing-popover-track";
    this.trackFill = document.createElement("div");
    this.trackFill.className = "easing-popover-track-fill";
    this.trackBead = document.createElement("div");
    this.trackBead.className = "easing-popover-track-bead";
    track.appendChild(this.trackFill);
    track.appendChild(this.trackBead);

    const meta = document.createElement("div");
    meta.className = "easing-popover-meta";
    const startLbl = document.createElement("span");
    startLbl.textContent = "0s";
    this.durLabelEl = document.createElement("span");
    this.durLabelEl.textContent = `${DEFAULT_DURATION_SEC.toFixed(2)}s`;
    meta.appendChild(startLbl);
    meta.appendChild(this.durLabelEl);

    trackWrap.appendChild(track);
    trackWrap.appendChild(meta);

    previewEl.appendChild(headEl);
    previewEl.appendChild(svg);
    previewEl.appendChild(trackWrap);

    this.root.appendChild(this.listEl);
    this.root.appendChild(previewEl);
    document.body.appendChild(this.root);

    document.addEventListener("mousedown", this.handleDocMouseDown, true);
    window.addEventListener("resize", this.handleResize);
    window.addEventListener("blur", this.handleDismiss);
    document.addEventListener("scroll", this.handleScroll, true);
  }

  public isOpenFor(select: HTMLSelectElement): boolean {
    return !this.root.hidden && this.activeSelect === select;
  }

  public toggle(select: HTMLSelectElement, options: EasingPopoverOptions) {
    if (this.isOpenFor(select)) {
      this.close();
      return;
    }
    this.open(select, options);
  }

  public open(select: HTMLSelectElement, options: EasingPopoverOptions) {
    if (select.disabled) return;
    this.close();
    this.activeSelect = select;
    this.activeOptions = options;
    this.previewedValue = null;

    select.closest(".easing-select-wrap")?.classList.add("is-open");
    select.setAttribute("aria-expanded", "true");

    this.buildList(select);
    this.root.hidden = false;
    this.position(select);

    const selectedIdx = Math.max(
      0,
      this.entries.findIndex((e) => e.value === select.value),
    );
    this.setHighlight(selectedIdx, true);
  }

  public close() {
    this.stopAnimation();
    if (this.activeSelect) {
      this.activeSelect
        .closest(".easing-select-wrap")
        ?.classList.remove("is-open");
      this.activeSelect.setAttribute("aria-expanded", "false");
    }
    this.activeSelect = null;
    this.previewedValue = null;
    this.entries = [];
    this.highlightedIdx = -1;
    this.root.hidden = true;
  }

  public handleSelectKeyDown(
    select: HTMLSelectElement,
    options: EasingPopoverOptions,
    e: KeyboardEvent,
  ) {
    if (select.disabled) return;
    const isOpen = this.isOpenFor(select);
    if (e.key === "Escape") {
      if (isOpen) {
        e.preventDefault();
        e.stopPropagation();
        this.close();
      }
      return;
    }
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!isOpen) {
        this.open(select, options);
        return;
      }
      if (this.entries.length === 0) return;
      const dir = e.key === "ArrowDown" ? 1 : -1;
      const next =
        (this.highlightedIdx + dir + this.entries.length) % this.entries.length;
      this.setHighlight(next, true);
      return;
    }
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      if (!isOpen) {
        this.open(select, options);
      } else if (
        this.highlightedIdx >= 0 &&
        this.entries[this.highlightedIdx]
      ) {
        this.commit(this.entries[this.highlightedIdx].value);
      }
      return;
    }
    if (e.key === "Tab" && isOpen) {
      this.close();
    }
  }

  private resolveEffectivePreset(value: string): string {
    if (value === "Inherit") {
      return this.activeOptions.getInheritedEasing?.() || "Linear";
    }
    return value;
  }

  private getDurationSec(): number {
    const raw = this.activeOptions.getDurationSec?.();
    if (typeof raw === "number" && Number.isFinite(raw) && raw > 0) {
      return raw;
    }
    return DEFAULT_DURATION_SEC;
  }

  private buildList(select: HTMLSelectElement) {
    this.listEl.textContent = "";
    this.entries = [];
    const current = select.value;

    Array.from(select.options).forEach((opt) => {
      const value = opt.value;
      const label = formatEasingLabel(value, opt.textContent?.trim() || value);
      const effective = this.resolveEffectivePreset(value);

      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "easing-popover-item";
      if (value === current) btn.classList.add("is-selected");
      btn.setAttribute("role", "option");
      btn.setAttribute("aria-selected", value === current ? "true" : "false");

      const icon = createSvgEl("svg", {
        class: "easing-popover-icon",
        viewBox: "0 0 16 16",
        fill: "none",
        "aria-hidden": "true",
      });
      icon.appendChild(
        createSvgEl("path", {
          d: getEasingCurvePath(effective),
          stroke: "currentColor",
          "stroke-width": "1.5",
          "stroke-linecap": "round",
          "stroke-linejoin": "round",
        }),
      );

      const text = document.createElement("span");
      text.className = "easing-popover-label";
      text.textContent = label;

      const check = document.createElement("span");
      check.className = "easing-popover-check";
      check.textContent = value === current ? "✓" : "";
      check.setAttribute("aria-hidden", "true");

      btn.appendChild(icon);
      btn.appendChild(text);
      btn.appendChild(check);

      const idx = this.entries.length;
      btn.addEventListener("mousedown", (e) => e.preventDefault());
      btn.addEventListener("mouseenter", () => {
        if (this.highlightedIdx !== idx) {
          this.setHighlight(idx, true);
        }
      });
      btn.addEventListener("click", () => this.commit(value));

      this.listEl.appendChild(btn);
      this.entries.push({ value, label, button: btn });

      if (value === "Inherit" && select.options.length > 1) {
        const sep = document.createElement("div");
        sep.className = "easing-popover-sep";
        sep.setAttribute("role", "separator");
        this.listEl.appendChild(sep);
      }
    });
  }

  private setHighlight(idx: number, replay: boolean) {
    this.highlightedIdx = idx;
    this.entries.forEach((entry, i) => {
      entry.button.classList.toggle("is-highlighted", i === idx);
    });
    const entry = this.entries[idx];
    if (!entry) return;
    const btn = entry.button;
    const listTop = this.listEl.scrollTop;
    const listBottom = listTop + this.listEl.clientHeight;
    if (btn.offsetTop < listTop) {
      this.listEl.scrollTop = btn.offsetTop;
    } else if (btn.offsetTop + btn.offsetHeight > listBottom) {
      this.listEl.scrollTop =
        btn.offsetTop + btn.offsetHeight - this.listEl.clientHeight;
    }
    if (replay || this.previewedValue !== entry.value) {
      this.playPreview(entry.value);
    }
  }

  private playPreview(value: string) {
    this.stopAnimation();
    this.previewedValue = value;
    const isInherit = value === "Inherit";
    const effective = this.resolveEffectivePreset(value);

    this.titleEl.textContent = formatEasingLabel(effective, effective);
    if (isInherit) {
      this.subtitleEl.textContent = "Inherited from Transition";
    } else {
      this.subtitleEl.textContent = EASING_FORMULAS[effective] ?? effective;
    }

    const durSec = this.getDurationSec();
    this.durLabelEl.textContent = `${durSec.toFixed(2)}s`;

    // Build curve path
    const x0 = PAD_X;
    const x1 = PLOT_W - PAD_X;
    const y0 = PLOT_H - PAD_Y;
    const y1 = PAD_Y;
    let d = "";
    if (effective === "Instant") {
      d = `M${x0} ${y0}L${x1} ${y0}L${x1} ${y1}`;
    } else {
      for (let i = 0; i <= SAMPLES; i++) {
        const t = i / SAMPLES;
        const v = evalEasing(t, effective);
        const x = x0 + (x1 - x0) * t;
        const y = y0 - (y0 - y1) * v;
        d += `${i === 0 ? "M" : "L"}${x.toFixed(1)} ${y.toFixed(1)}`;
      }
    }
    this.curvePath.setAttribute("d", d);

    if (prefersReducedMotion()) {
      this.applyFrame(1, effective);
      return;
    }

    const previewMs = Math.max(
      MIN_PREVIEW_MS,
      Math.min(MAX_PREVIEW_MS, durSec * 1000),
    );
    let t0: number | null = null;
    this.applyFrame(0, effective);
    const step = (now: number) => {
      if (t0 === null) t0 = now;
      const t = Math.max(0, Math.min(1, (now - t0) / previewMs));
      this.applyFrame(t, effective);
      if (t < 1) {
        this.rafId = requestAnimationFrame(step);
      } else {
        this.rafId = 0;
      }
    };
    this.rafId = requestAnimationFrame(step);
  }

  private applyFrame(t: number, preset: string) {
    const v = evalEasing(t, preset);
    const x0 = PAD_X;
    const x1 = PLOT_W - PAD_X;
    const y0 = PLOT_H - PAD_Y;
    const y1 = PAD_Y;
    const x = x0 + (x1 - x0) * t;
    const y = y0 - (y0 - y1) * v;

    this.dotEl.setAttribute("cx", x.toFixed(1));
    this.dotEl.setAttribute("cy", y.toFixed(1));
    this.guideX.setAttribute("x1", x.toFixed(1));
    this.guideX.setAttribute("x2", x.toFixed(1));
    this.guideY.setAttribute("y1", y.toFixed(1));
    this.guideY.setAttribute("y2", y.toFixed(1));

    const pct = (Math.max(0, Math.min(1, v)) * 100).toFixed(1) + "%";
    this.trackFill.style.width = pct;
    this.trackBead.style.left = pct;
  }

  private stopAnimation() {
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    }
  }

  private commit(value: string) {
    const select = this.activeSelect;
    this.close();
    if (!select || select.disabled) return;
    if (select.value !== value) {
      select.value = value;
      select.dispatchEvent(new Event("change", { bubbles: true }));
    }
    select.focus({ preventScroll: true });
  }

  private position(select: HTMLSelectElement) {
    const anchor = select.closest(".easing-select-wrap") ?? select;
    const rect = anchor.getBoundingClientRect();
    const popRect = this.root.getBoundingClientRect();
    const w = popRect.width || 308;
    const h = popRect.height || 230;

    const spaceAbove = rect.top - EDGE_PX;
    const spaceBelow = window.innerHeight - rect.bottom - EDGE_PX;
    const openAbove = spaceAbove >= h + GAP_PX || spaceAbove >= spaceBelow;

    const top = openAbove
      ? Math.max(EDGE_PX, rect.top - h - GAP_PX)
      : Math.min(window.innerHeight - h - EDGE_PX, rect.bottom + GAP_PX);
    const left = Math.max(
      EDGE_PX,
      Math.min(window.innerWidth - w - EDGE_PX, rect.left),
    );

    this.root.style.top = `${Math.round(top)}px`;
    this.root.style.left = `${Math.round(left)}px`;
    this.root.classList.toggle("opens-above", openAbove);
  }

  private handleDocMouseDown = (e: MouseEvent) => {
    if (this.root.hidden) return;
    const target = e.target as Node | null;
    if (!target) return;
    if (this.root.contains(target)) return;
    if (
      this.activeSelect &&
      (target === this.activeSelect ||
        this.activeSelect.closest(".easing-select-wrap")?.contains(target))
    ) {
      return;
    }
    this.close();
  };

  private handleScroll = (e: Event) => {
    if (this.root.hidden) return;
    const target = e.target as Node | null;
    if (target && this.root.contains(target)) return;
    this.close();
  };

  private handleResize = () => {
    if (!this.root.hidden && this.activeSelect) {
      if (!this.activeSelect.isConnected || this.activeSelect.disabled) {
        this.close();
      } else {
        this.position(this.activeSelect);
      }
    }
  };

  private handleDismiss = () => {
    if (!this.root.hidden) this.close();
  };
}

let sharedController: EasingPopoverController | null = null;
const attachedSelects = new WeakSet<HTMLSelectElement>();

function getController(): EasingPopoverController {
  if (!sharedController) {
    sharedController = new EasingPopoverController();
  }
  return sharedController;
}

/**
 * Replaces a native `<select>` dropdown's popup with a compact anchored popover
 * containing the easing presets, their SVG icons, and a live animated curve preview.
 * Preserves the underlying `<select>` element, `.value`, `.disabled`, and `change` events.
 */
export function attachEasingPopover(
  select: HTMLSelectElement | null,
  options: EasingPopoverOptions = {},
): void {
  if (!select || attachedSelects.has(select)) return;
  attachedSelects.add(select);
  select.setAttribute("aria-haspopup", "listbox");
  select.setAttribute("aria-expanded", "false");

  select.addEventListener("mousedown", (e) => {
    if (e.button !== 0 || select.disabled) return;
    e.preventDefault();
    select.focus({ preventScroll: true });
    getController().toggle(select, options);
  });

  select.addEventListener("keydown", (e) => {
    getController().handleSelectKeyDown(select, options, e);
  });
}
