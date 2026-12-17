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

import { TimelineEditor } from "../timeline/TimelineEditor";
import { PlaybackController } from "../timeline/PlaybackController";
import { Keyframe, Timeline, Node, Variant } from "../timeline/types";
import {
  getAnimationSegment,
  isKeyframeValueEditable,
  isSavedCustomKeyframe,
  resolveVariantSpec,
} from "../timeline/utils";
import { interpolateColor } from "../utils/common";
import { isColorProperty } from "../utils/propertyHelpers";
import { serializeKeyframes } from "../timeline/serialization";
import {
  PropertyElementBuilder,
  combineHexAndAlpha,
  getEasingCurvePath,
  parseGradientStops,
  splitHexAndAlpha,
} from "./properties/PropertyElementBuilder";
import {
  buildStructuredKeyframeEditor,
  fmtNum,
  getPropertyMeta,
  isMissingValue,
  renderSegmentValue,
  renderSingleSegmentEndpoint,
} from "./properties/PropertyValueUI";

/**
 * Manages the properties panel, displaying details for selected keyframes and animation sections.
 * It allows editing keyframe values, easing, and positions, as well as inspecting animation segment properties.
 */
export class PropertiesPanel {
  private timelineEditor: TimelineEditor;
  private playbackController: PlaybackController;
  private currentVariants: Variant[] = [];
  private onDraftKeyframesChanged:
    | ((timelineId: string, serialized: string | null) => void)
    | null = null;
  
  // Elements
  private removeKeyframeButton: HTMLButtonElement;
  private removeAllKeyframesButton: HTMLButtonElement;
  private keyframeTimeInput: HTMLInputElement;
  private keyframeFractionInput: HTMLInputElement;
  private keyframePositionPercentInput: HTMLInputElement | null;
  private sectionEasingSelect: HTMLSelectElement;
  private sectionResetEasingButton: HTMLButtonElement | null;

  private selectedKeyframeInfo: {
    keyframeId: string;
    segment: {
      startPos: number;
      endPos: number;
      activeStartPos: number;
      activeDuration: number;
    } | null;
  } | null = null;

  private selectedSectionInfo: {
    timelineId: string;
    start: number;
    end: number;
  } | null = null;
  private lastSectionPlayheadKey: string | null = null;
  private lastJumpTargetTime: number = 0;

  constructor(
    timelineEditor: TimelineEditor,
    playbackController: PlaybackController,
    onDraftKeyframesChanged?: (
      timelineId: string,
      serialized: string | null,
    ) => void,
  ) {
    this.timelineEditor = timelineEditor;
    this.playbackController = playbackController;
    this.onDraftKeyframesChanged = onDraftKeyframesChanged ?? null;

    this.removeKeyframeButton = document.getElementById(
      "remove-keyframe-button",
    ) as HTMLButtonElement;
    this.removeAllKeyframesButton = document.getElementById(
      "remove-all-keyframes-button",
    ) as HTMLButtonElement;
    this.keyframeTimeInput = document.getElementById(
      "keyframe-time-input",
    ) as HTMLInputElement;
    this.keyframeFractionInput = document.getElementById(
      "keyframe-fraction-input",
    ) as HTMLInputElement;
    this.keyframePositionPercentInput = document.getElementById(
      "keyframe-position-percent-input",
    ) as HTMLInputElement | null;
    this.sectionEasingSelect = document.getElementById(
      "section-easing",
    ) as HTMLSelectElement;
    this.sectionResetEasingButton = document.getElementById(
      "section-reset-easing-button",
    ) as HTMLButtonElement | null;

    this.setupEventListeners();
    this.resetKeyframePropertiesPanel();
  }

  /**
   * Updates the list of current variants.
   * @param variants The new list of variants.
   */
  public setCurrentVariants(variants: Variant[]) {
    this.currentVariants = variants;
    this.lastSectionPlayheadKey = null;
  }

  private setupEventListeners() {
      const saveKeyframePosition = () => {
      if (!this.selectedKeyframeInfo) return;
      const data = this.timelineEditor.getData();
      if (!data) return;
      const findResult = this.playbackController.findKeyframeAndTimelineData(
        data.nodes,
        this.selectedKeyframeInfo.keyframeId,
      );
      if (findResult) {
        this.stageCustomKeyframeDraft(
          findResult.timeline.id,
          findResult.keyframe.id,
        );
      }
    };

    this.keyframeTimeInput.addEventListener("change", saveKeyframePosition);
    this.keyframeFractionInput.addEventListener("change", saveKeyframePosition);
    this.keyframePositionPercentInput?.addEventListener("change", saveKeyframePosition);

     // Add event listeners for keyframe time/fraction changes
    this.keyframeTimeInput.addEventListener("input", () =>
      this.handleKeyframeTimeOrFractionChanged(true),
    );
    this.keyframeFractionInput.addEventListener("input", () =>
      this.handleKeyframeTimeOrFractionChanged(false),
    );
    this.keyframePositionPercentInput?.addEventListener("input", () => {
      const pct = parseFloat(this.keyframePositionPercentInput!.value);
      if (Number.isNaN(pct)) return;
      const frac = Math.max(0, Math.min(1, pct / 100));
      this.keyframeFractionInput.value = frac.toFixed(3);
      this.handleKeyframeTimeOrFractionChanged(false);
    });

        this.removeKeyframeButton.onclick = () => {
      const selectedKeyframeId = this.timelineEditor.getSelectedKeyframeId();
      if (selectedKeyframeId) {
        const data = this.timelineEditor.getData();
        if (!data) return;
        const findResult = this.playbackController.findKeyframeAndTimelineData(
          data.nodes,
          selectedKeyframeId,
        );
        if (findResult) {
          const { timeline, keyframe } = findResult;
          const keyframePosition = keyframe.position; // Capture position before removal
          this.timelineEditor.emit("keyframe:remove", selectedKeyframeId);
          this.resetKeyframePropertiesPanel();
          this.stageCustomKeyframeDraft(timeline.id, undefined, keyframePosition); // Pass position
        }
      }
    };

    this.removeAllKeyframesButton.onclick = () => {
      const selectedKeyframeIds = this.timelineEditor.getSelectedKeyframeIds();
      if (selectedKeyframeIds.length > 0) {
        const data = this.timelineEditor.getData();
        if (!data) return;
        const keyframesToRemove = selectedKeyframeIds.map((id) => {
          const findResult =
            this.playbackController.findKeyframeAndTimelineData(data.nodes, id);
          return findResult;
        });

        keyframesToRemove.forEach((findResult) => {
          if (findResult) {
            const { timeline, keyframe } = findResult;
            if (keyframe.locked) return; // Skip locked keyframes
            const keyframePosition = keyframe.position; // Capture position before removal
            this.timelineEditor.emit("keyframe:remove", keyframe.id);
            this.stageCustomKeyframeDraft(
              timeline.id,
              undefined,
              keyframePosition,
            ); // Pass position
          }
        });

        this.resetKeyframePropertiesPanel();
      }
    };

        const keyframeValueInput = document.getElementById(
      "keyframe-property-value",
    ) as HTMLInputElement;
    keyframeValueInput.addEventListener("change", () => {
      const selectedKeyframeId = this.timelineEditor.getSelectedKeyframeId();
      if (!selectedKeyframeId) return;

      const data = this.timelineEditor.getData();
      if (!data) return;

      const findResult = this.playbackController.findKeyframeAndTimelineData(
        data.nodes,
        selectedKeyframeId,
      );
      if (findResult) {
        const { keyframe, timeline } = findResult;
        if (keyframeValueInput.type === "number") {
          const parsed = parseFloat(keyframeValueInput.value);
          if (!Number.isFinite(parsed)) {
            keyframeValueInput.value = isMissingValue(keyframe.value)
              ? ""
              : fmtNum(Number(keyframe.value), 2);
            return;
          }
          const rounded = Number(parsed.toFixed(2));
          keyframe.value = rounded;
          keyframeValueInput.value = fmtNum(rounded, 2);
        } else {
          const raw = keyframeValueInput.value.trim();
          if (
            (raw.startsWith("{") && raw.endsWith("}")) ||
            (raw.startsWith("[") && raw.endsWith("]"))
          ) {
            try {
              keyframe.value = JSON.parse(raw);
            } catch {
              keyframe.value = raw;
            }
          } else {
            keyframe.value = raw;
          }
        }
        this.timelineEditor.setData(data);
        this.stageCustomKeyframeDraft(timeline.id, keyframe.id);
        this.playbackController.seek(this.playbackController.currentTime);
      }
    });

    const keyframeColorInput = document.getElementById(
      "keyframe-property-color-value",
    ) as HTMLInputElement;
    keyframeColorInput.addEventListener("change", () => {
      const selectedKeyframeId = this.timelineEditor.getSelectedKeyframeId();
      if (!selectedKeyframeId) return;

      const data = this.timelineEditor.getData();
      if (!data) return;

      const findResult = this.playbackController.findKeyframeAndTimelineData(
        data.nodes,
        selectedKeyframeId,
      );
      if (findResult) {
        const { keyframe, timeline } = findResult;
        keyframe.value = keyframeColorInput.value;
        this.timelineEditor.setData(data);
        this.stageCustomKeyframeDraft(timeline.id, keyframe.id);
        this.playbackController.seek(this.playbackController.currentTime);
      }
    });

    this.sectionEasingSelect.addEventListener("change", () => {
      if (!this.selectedSectionInfo) return;

      const data = this.timelineEditor.getData();
      if (!data) return;

      const timelineData = this.findTimelineData(
        this.selectedSectionInfo.timelineId,
      );
      if (!timelineData) return;

      const endingKeyframe = timelineData.keyframes.find(
        (kf) => Math.abs(kf.position - this.selectedSectionInfo!.end) < 0.001,
      );
      if (endingKeyframe) {
        endingKeyframe.easing =
          this.sectionEasingSelect.value === "Inherit"
            ? "Inherit"
            : this.sectionEasingSelect.value;
        this.timelineEditor.setData(data);
        this.stageCustomKeyframeDraft(timelineData.id);
        this.timelineEditor.setData(data);
        // Re-run the update to refresh the UI, including the gradient preview
        this.updateAnimationSectionProperties(
          this.selectedSectionInfo.timelineId,
          this.selectedSectionInfo.start,
          this.selectedSectionInfo.end,
        );
        this.playbackController.seek(this.playbackController.currentTime);
      }
    });
    
    this.sectionResetEasingButton?.addEventListener("click", () => {
      if (this.sectionEasingSelect.disabled) return;
      const inheritOption = this.sectionEasingSelect.querySelector(
        'option[value="Inherit"]',
      ) as HTMLOptionElement | null;
      this.sectionEasingSelect.value =
        inheritOption && !inheritOption.hidden ? "Inherit" : "Linear";
      this.sectionEasingSelect.dispatchEvent(new Event("change"));
    });

    document
      .getElementById("section-playhead-jump")
      ?.addEventListener("click", () => {
        this.playbackController.seek(this.lastJumpTargetTime);
      });

    // Event listeners for gradient editor
    const gradientEditor = document.getElementById(
      "keyframe-property-gradient-editor",
    ) as HTMLElement;
    gradientEditor.addEventListener("change", (event) => {
      const target = event.target as HTMLInputElement;
      const stopRow = target.closest(".gradient-stop") as HTMLElement | null;
      if (!stopRow) return;

      const selectedKeyframeId = this.timelineEditor.getSelectedKeyframeId();
      if (!selectedKeyframeId) return;

      const data = this.timelineEditor.getData();
      if (!data) return;

      const findResult = this.playbackController.findKeyframeAndTimelineData(
        data.nodes,
        selectedKeyframeId,
      );
      if (!findResult) return;

      const { keyframe, timeline } = findResult;
      const stops = parseGradientStops(keyframe.value);
      if (!stops) return;

      const stopElements = Array.from(
        gradientEditor.querySelectorAll(".gradient-stop"),
      );
      const index = stopElements.indexOf(stopRow);
      if (index === -1 || !stops[index]) return;

      const current = stops[index];
      const { hex6, alphaPct } = splitHexAndAlpha(current.color);
      const field = target.dataset.field;

      if (field === "swatch" || target.type === "color") {
        current.color = combineHexAndAlpha(target.value, alphaPct);
      } else if (field === "hex") {
        current.color = combineHexAndAlpha(target.value, alphaPct);
      } else if (field === "pos") {
        const pct = parseFloat(target.value);
        if (Number.isFinite(pct)) {
          current.position = Math.max(0, Math.min(1, pct / 100));
        }
      } else if (field === "alpha") {
        const pct = parseFloat(target.value);
        if (Number.isFinite(pct)) {
          current.color = combineHexAndAlpha(hex6, pct);
        }
      } else if (target.type === "number") {
        const pos = parseFloat(target.value);
        if (Number.isFinite(pos)) {
          current.position = Math.max(0, Math.min(1, pos));
        }
      }

      keyframe.value = JSON.stringify(stops);
      this.timelineEditor.setData(data);
      this.stageCustomKeyframeDraft(timeline.id, keyframe.id);
      PropertyElementBuilder.buildGradientEditor(gradientEditor, keyframe);
      this.playbackController.seek(this.playbackController.currentTime);
    });

    gradientEditor.addEventListener("click", (event) => {
      const target = (event.target as HTMLElement).closest("button") as HTMLElement | null;
      if (!target) return;
      const action = target.dataset.action;
      const isInit = action === "init-gradient";
      const isAdd = action === "add-stop" || target.textContent === "Add Stop";
      const isRemove =
        action === "remove-stop" ||
        target.textContent === "-" ||
        target.textContent === "−";
      if (!isInit && !isAdd && !isRemove) return;

      const selectedKeyframeId = this.timelineEditor.getSelectedKeyframeId();
      if (!selectedKeyframeId) return;

      const data = this.timelineEditor.getData();
      if (!data) return;

      const findResult = this.playbackController.findKeyframeAndTimelineData(
        data.nodes,
        selectedKeyframeId,
      );
      if (!findResult) return;

      const { keyframe, timeline } = findResult;
      if (isInit) {
        keyframe.value = JSON.stringify([
          { position: 0, color: "#0D99FF" },
          { position: 1, color: "#7B61FF" },
        ]);
        this.timelineEditor.setData(data);
        this.stageCustomKeyframeDraft(timeline.id, keyframe.id);
        PropertyElementBuilder.buildGradientEditor(gradientEditor, keyframe);
        this.playbackController.seek(this.playbackController.currentTime);
        return;
      }

      const stops = parseGradientStops(keyframe.value);
      if (!stops) return;

      if (isAdd) {
        // Place new stop at midpoint of the largest gap.
        const sorted = [...stops].sort((a, b) => a.position - b.position);
        let bestPos = 0.5;
        let maxGap = -1;
        let newColor = sorted[sorted.length - 1]?.color || "#FFFFFF";
        for (let i = 0; i < sorted.length - 1; i++) {
          const gap = sorted[i + 1].position - sorted[i].position;
          if (gap > maxGap) {
            maxGap = gap;
            bestPos = (sorted[i].position + sorted[i + 1].position) / 2;
            newColor = interpolateColor(sorted[i].color, sorted[i + 1].color, 0.5);
          }
        }
        stops.push({ position: Number(bestPos.toFixed(3)), color: newColor });
        stops.sort((a, b) => a.position - b.position);
        keyframe.value = JSON.stringify(stops);
        this.timelineEditor.setData(data);
        this.stageCustomKeyframeDraft(timeline.id, keyframe.id);
        PropertyElementBuilder.buildGradientEditor(gradientEditor, keyframe);
        this.playbackController.seek(this.playbackController.currentTime);
      } else if (isRemove && stops.length > 2) {
        const stopElements = Array.from(
          gradientEditor.querySelectorAll(".gradient-stop"),
        );
        const index = stopElements.indexOf(
          target.closest(".gradient-stop") as HTMLElement,
        );
        if (index !== -1) {
          stops.splice(index, 1);
          keyframe.value = JSON.stringify(stops);
          this.timelineEditor.setData(data);
          this.stageCustomKeyframeDraft(timeline.id, keyframe.id);
          PropertyElementBuilder.buildGradientEditor(gradientEditor, keyframe);
          this.playbackController.seek(this.playbackController.currentTime);
        }
      }
    });

    // Arc editor changes are wired via buildStructuredKeyframeEditor's onCommit callback.

    const cornerRadiusEditor = document.getElementById(
      "keyframe-property-corner-radius-editor",
    ) as HTMLElement;
    cornerRadiusEditor.addEventListener("change", (event) => {
      const target = event.target as HTMLInputElement;
      if (target.type === "number") {
        const selectedKeyframeId = this.timelineEditor.getSelectedKeyframeId();
        if (!selectedKeyframeId) return;

        const data = this.timelineEditor.getData();
        if (!data) return;

        const findResult = this.playbackController.findKeyframeAndTimelineData(
          data.nodes,
          selectedKeyframeId,
        );
        if (findResult) {
          const { keyframe, timeline } = findResult;
          const readCorner = (id: string) => {
            const v = parseFloat((document.getElementById(id) as HTMLInputElement).value);
            return Number.isFinite(v) ? Math.max(0, v) : 0;
          };
          const tl = readCorner("corner-radius-top-left");
          const tr = readCorner("corner-radius-top-right");
          const br = readCorner("corner-radius-bottom-right");
          const bl = readCorner("corner-radius-bottom-left");
          keyframe.value = [tl, tr, br, bl];
          this.timelineEditor.setData(data);
          this.stageCustomKeyframeDraft(timeline.id, keyframe.id);
          this.playbackController.seek(this.playbackController.currentTime);
        }
      }
    });
  }

  private handleKeyframeTimeOrFractionChanged(isTimeChanged: boolean) {
    if (!this.selectedKeyframeInfo || !this.selectedKeyframeInfo.segment)
      return;

    const data = this.timelineEditor.getData();
    if (!data) return;

    const findResult = this.playbackController.findKeyframeAndTimelineData(
      data.nodes,
      this.selectedKeyframeInfo.keyframeId,
    );
    if (!findResult) return;

    const { keyframe } = findResult;
    if (keyframe.locked) return; // Should be disabled, but double check

    const totalDuration = data.duration;
    const segment = this.selectedKeyframeInfo.segment;
    let newPosition: number;

    if (isTimeChanged) {
      const newTime = parseFloat(this.keyframeTimeInput.value);
      if (isNaN(newTime)) return;

      newPosition = newTime / totalDuration;

      // Clamp position to within the ACTIVE part of the segment
      newPosition = Math.max(
        segment.activeStartPos,
        Math.min(segment.endPos, newPosition),
      );

      let newFraction = 0;
      if (segment.activeDuration > 0.0001) {
        newFraction =
          (newPosition - segment.activeStartPos) / segment.activeDuration;
      }
      const clampedFrac = Math.max(0, Math.min(1, newFraction));
      this.keyframeFractionInput.value = clampedFrac.toFixed(3);
      if (this.keyframePositionPercentInput) {
        this.keyframePositionPercentInput.value = String(
          Math.round(clampedFrac * 100),
        );
      }
      this.keyframeTimeInput.value = (newPosition * totalDuration).toFixed(2); // Update with clamped value
    } else {
      // Fraction changed
      let newFraction = parseFloat(this.keyframeFractionInput.value);
      if (isNaN(newFraction)) return;

      newFraction = Math.max(0, Math.min(1, newFraction)); // Clamp fraction

      newPosition =
        segment.activeStartPos + newFraction * segment.activeDuration;

      this.keyframeTimeInput.value = (newPosition * totalDuration).toFixed(2);
      this.keyframeFractionInput.value = newFraction.toFixed(3); // Update with clamped value
      if (
        this.keyframePositionPercentInput &&
        document.activeElement !== this.keyframePositionPercentInput
      ) {
        this.keyframePositionPercentInput.value = String(
          Math.round(newFraction * 100),
        );
      }
    }

    // Update the data model and the timeline UI
    keyframe.position = newPosition;
    this.timelineEditor.setData(data);
  }

  private findTimelineData(timelineId: string): Timeline | null {
    const find = (nodes: Node[]): Timeline | null => {
      for (const node of nodes) {
        for (const timeline of node.timelines) {
          if (timeline.id === timelineId) {
            return timeline;
          }
        }
        if (node.children && node.children.length > 0) {
          const found = find(node.children);
          if (found) {
            return found;
          }
        }
      }
      return null;
    };
    if (!this.timelineEditor.getData()) return null;
    return find(this.timelineEditor.getData()!.nodes);
  }

  /**
   * Resets the right inspector card to its calm empty state when nothing is selected on the timeline.
   */
  public resetKeyframePropertiesPanel() {
    this.selectedKeyframeInfo = null;
    this.selectedSectionInfo = null;
    this.lastSectionPlayheadKey = null;
    const kfPanel = document.getElementById("keyframe-properties");
    if (kfPanel) {
      kfPanel.hidden = false;
      kfPanel.dataset.kind = "empty";
    }
    const title = document.getElementById("keyframe-panel-title");
    if (title) title.textContent = "Keyframe / Segment";
    const kindIcon = document.getElementById("keyframe-kind-icon");
    if (kindIcon) kindIcon.classList.remove("is-keyframe-custom");
    const kindBadge = document.getElementById("keyframe-kind-badge");
    if (kindBadge) {
      kindBadge.hidden = true;
      kindBadge.classList.remove("is-keyframe", "is-locked");
    }
    const emptyState = document.getElementById("keyframe-empty-state");
    if (emptyState) emptyState.hidden = false;
    const single = document.getElementById("single-keyframe-properties");
    if (single) single.hidden = true;
    const multi = document.getElementById("multi-keyframes-list");
    if (multi) multi.hidden = true;
    const section = document.getElementById("animation-section-properties");
    if (section) section.hidden = true;
    if (this.removeAllKeyframesButton) {
      this.removeAllKeyframesButton.hidden = true;
    }
    if (this.removeKeyframeButton) {
      this.removeKeyframeButton.disabled = true;
      this.removeKeyframeButton.hidden = true;
    }
  }

  /**
   * Updates the panel to show properties for a selected animation section.
   * @param timelineId The ID of the timeline.
   * @param start The start position of the section (0-1).
   * @param end The end position of the section (0-1).
   */
  public updateAnimationSectionProperties(
    timelineId: string,
    start: number,
    end: number,
  ) {
    this.selectedSectionInfo = { timelineId, start, end };
    document.getElementById("keyframe-properties")!.hidden = true;
    document.getElementById("animation-section-properties")!.hidden = false;

    const data = this.timelineEditor.getData();
    if (!data) return;
    const totalDuration = data.duration;
    const startTime = start * totalDuration;
    const endTime = end * totalDuration;
    const duration = endTime - startTime;

    const startValue = this.playbackController.getInterpolatedValue(
      timelineId,
      startTime,
    );
    const endValue = this.playbackController.getInterpolatedValue(
      timelineId,
      endTime,
    );

    document.getElementById("section-start-time")!.textContent =
      `${startTime.toFixed(2)}`;
    document.getElementById("section-end-time")!.textContent =
      `${endTime.toFixed(2)}`;
    document.getElementById("section-duration")!.textContent =
      `${duration.toFixed(2)}s`;

    const timelineData = this.findTimelineData(timelineId);
    const sectionBadge = document.getElementById("section-route-badge");
    if (sectionBadge) {
      sectionBadge.textContent = timelineData
        ? `${getPropertyMeta(timelineData.property).title} · ${startTime.toFixed(2)}s–${endTime.toFixed(2)}s`
        : `${startTime.toFixed(2)}s–${endTime.toFixed(2)}s`;
    }

    const startValueContainer = document.getElementById("section-start-value")!;
    const endValueContainer = document.getElementById("section-end-value")!;
    const valueSep = document.getElementById("section-value-sep");
    const valueExtra = document.getElementById("section-value-extra");
    if (valueSep) valueSep.hidden = false;
    if (valueExtra) {
      valueExtra.innerHTML = "";
      valueExtra.hidden = true;
    }

    if (
      timelineData &&
      (timelineData.property.startsWith("fills.") ||
        timelineData.property.startsWith("strokes.")) &&
      timelineData.property.endsWith(".gradient.stops")
    ) {
      PropertyElementBuilder.buildDetailedGradientPreview(
        startValueContainer,
        startValue,
        endValue,
        this.sectionEasingSelect.value,
      );
      endValueContainer.innerHTML = "";
      if (valueSep) valueSep.hidden = true;
    } else {
      renderSegmentValue(
        timelineData?.property ?? "",
        startValue,
        endValue,
        this.sectionEasingSelect.value,
        startValueContainer,
        endValueContainer,
        valueExtra,
      );
    }

    const keyframeTimes = this.playbackController.getKeyframeTimes();
    const segment = getAnimationSegment(
      start,
      keyframeTimes,
      totalDuration,
      this.currentVariants,
    );

    let sectionType = "Animation"; // Default
    if (segment) {
      const timelineData = this.findTimelineData(timelineId);
      if (timelineData) {
        // A section is ONLY a delay if it is the specific initial delay part of a segment.
        const isTheDelaySection =
          segment.delay > 0 &&
          Math.abs(start - segment.startPos) < 0.0001 &&
          Math.abs(end - segment.delayEndPos) < 0.0001;

        if (isTheDelaySection) {
          sectionType = "Delay";
        } else {
          // It's an animation section. Now determine if it's a "Variant animation" or a regular "Animation".
          const startKeyframe = timelineData.keyframes.find(
            (kf) => Math.abs(kf.position - start) < 0.0001,
          );
          const endKeyframe = timelineData.keyframes.find(
            (kf) => Math.abs(kf.position - end) < 0.0001,
          );

          const hasCustomKeyframesWithinSection = timelineData.keyframes.some(
            (kf) =>
              !kf.locked &&
              kf.position > start + 0.0001 && // Strictly after start
              kf.position < end - 0.0001, // Strictly before end
          );

          if (
            (startKeyframe && !startKeyframe.locked) ||
            (endKeyframe && !endKeyframe.locked) ||
            hasCustomKeyframesWithinSection
          ) {
            sectionType = "Animation";
          } else {
            sectionType = "Variant animation";
          }
        }
      }
    }

    document.getElementById("section-type")!.textContent = sectionType;

    // Get references to the easing label and select element
    const easingLabel = document.querySelector(
      'label[for="section-easing"]',
    ) as HTMLLabelElement;
    const easingSelect = this.sectionEasingSelect;
    const easingRow = document.getElementById("section-easing-row");
    const easingHint = document.getElementById("section-easing-hint");
    const easingHintText = document.getElementById("section-easing-hint-text");
    const setSectionHint = (html: string) => {
      if (easingHint) easingHint.hidden = false;
      if (easingHintText) {
        easingHintText.innerHTML = html;
      } else if (easingHint) {
        easingHint.textContent = html.replace(/<[^>]+>/g, "");
      }
    };

    if (sectionType === "Delay") {
      if (easingLabel) easingLabel.style.display = "none";
      if (easingRow) easingRow.style.display = "none";
      easingSelect.style.display = "none";
      easingSelect.disabled = true;
      setSectionHint(
        "Initial delay segment — no property motion occurs before the active animation begins.",
      );
    } else {
      if (easingLabel) easingLabel.style.display = "block";
      if (easingRow) easingRow.style.display = "flex";
      easingSelect.style.display = "block";
      easingSelect.disabled = false;
      setSectionHint(
        "Double-click a segment to insert a custom keyframe. <strong>Inherit</strong> follows Transition Settings easing.",
      );
    }

    // Handle easing selector logic
    if (timelineId === "variant-change") {
      // For the main variant timeline, show the inherited easing and disable changes.
      if (segment) {
        const animSourceVariantIndex = keyframeTimes[segment.endIndex].index;
        const animSourceVariant = this.currentVariants[animSourceVariantIndex];
        const resolvedSpec = resolveVariantSpec(
          animSourceVariant?.animation,
          animSourceVariant?.name,
        );
        const easing =
          resolvedSpec?.animation?.Smooth?.easing || "Linear";
        this.sectionEasingSelect.value = easing;
      }
      this.sectionEasingSelect.disabled = true;
      if (sectionType !== "Delay") {
        setSectionHint(
          "Master transition row — change the rule's default Easing in Transition Settings on the left.",
        );
      }
    } else {
      // For property timelines, use the active controller's keyframe times and duration.
      const timelineData = this.findTimelineData(timelineId);
      if (timelineData) {
        const activeKeyframeTimes = this.playbackController.getKeyframeTimes();
        const totalTime = data.duration || this.playbackController.getTotalTime() || 1;

        const isStartAVariantKeyframeBoundary = activeKeyframeTimes.some(
          (kt) => Math.abs(kt.time / totalTime - start) < 0.0001,
        );
        const isEndAVariantKeyframeBoundary = activeKeyframeTimes.some(
          (kt) => Math.abs(kt.time / totalTime - end) < 0.0001,
        );

        // Only consider UNLOCKED keyframes when checking for intermediate keyframes
        const hasIntermediateUnlockedKeyframes = timelineData.keyframes.some(
          (kf) =>
            !kf.locked && // Only consider unlocked keyframes
            kf.position > start + 0.0001 &&
            kf.position < end - 0.0001,
        );

        const canInherit =
          isStartAVariantKeyframeBoundary &&
          isEndAVariantKeyframeBoundary &&
          !hasIntermediateUnlockedKeyframes;
        const inheritOption = this.sectionEasingSelect.querySelector(
          'option[value="Inherit"]',
        ) as HTMLOptionElement;

        if (inheritOption) {
          inheritOption.hidden = !canInherit;
        }

        const endingKeyframe = timelineData.keyframes.find(
          (kf) => Math.abs(kf.position - end) < 0.001,
        );

        if (endingKeyframe?.easing && endingKeyframe.easing !== "Inherit") {
          this.sectionEasingSelect.value = endingKeyframe.easing;
        } else {
          // Default to Inherit if it's a pure section, otherwise Linear
          this.sectionEasingSelect.value = canInherit ? "Inherit" : "Linear";
        }

        // If for some reason "Inherit" is selected but not allowed, default to "Linear"
        if (!canInherit && this.sectionEasingSelect.value === "Inherit") {
          this.sectionEasingSelect.value = "Linear";
        }
      } else {
        this.sectionEasingSelect.value = "Inherit"; // Should not happen, but as a fallback
      }
    }

    const sectionCurveIcon = document.getElementById("section-easing-curve-icon");
    if (sectionCurveIcon) {
      const path = sectionCurveIcon.querySelector("path");
      if (path) {
        const chosen = this.sectionEasingSelect.value;
        const effective =
          chosen === "Inherit"
            ? (document.getElementById("easing") as HTMLSelectElement | null)
                ?.value || "Linear"
            : chosen;
        path.setAttribute("d", getEasingCurvePath(effective));
      }
    }
    if (this.sectionResetEasingButton) {
      const isInherited = this.sectionEasingSelect.value === "Inherit";
      this.sectionResetEasingButton.disabled =
        this.sectionEasingSelect.disabled || isInherited;
    }

    this.updateSectionPlayheadValue(this.playbackController.currentTime, true);
  }

  /**
   * Updates the live `At <t>s` playhead readout row inside Segment Properties.
   * Shows the interpolated value when the playhead is inside the selected segment,
   * or an explicit `Outside this segment` state with a one-click jump otherwise.
   */
  public updateSectionPlayheadValue(time?: number, force = false) {
    const sectionPanel = document.getElementById(
      "animation-section-properties",
    );
    if (!this.selectedSectionInfo || !sectionPanel || sectionPanel.hidden) {
      return;
    }
    const timeEl = document.getElementById("section-playhead-time");
    const valEl = document.getElementById("section-playhead-value");
    const outsideEl = document.getElementById("section-playhead-outside");
    const jumpBtn = document.getElementById("section-playhead-jump");
    if (!timeEl || !valEl || !outsideEl) return;

    const data = this.timelineEditor.getData();
    const totalDuration = data?.duration ?? 0;
    const { timelineId, start, end } = this.selectedSectionInfo;
    const startTime = start * totalDuration;
    const endTime = end * totalDuration;
    const rawTime =
      typeof time === "number" && Number.isFinite(time)
        ? time
        : this.playbackController.currentTime;
    const t = Math.max(0, rawTime);
    const eps = 0.0005;
    const inside = t >= startTime - eps && t <= endTime + eps;
    const timeTagEl = document.getElementById("section-playhead-time-tag");
    const displayTime = t.toFixed(2);
    const key = `${timelineId}|${startTime.toFixed(4)}|${endTime.toFixed(4)}|${t.toFixed(5)}|${inside ? 1 : 0}`;
    if (!force && this.lastSectionPlayheadKey === key) return;
    this.lastSectionPlayheadKey = key;

    timeEl.textContent = displayTime;
    if (!inside) {
      valEl.innerHTML = "";
      valEl.hidden = true;
      if (timeTagEl) timeTagEl.hidden = true;
      const target = t < startTime ? startTime : endTime;
      this.lastJumpTargetTime = target;
      if (jumpBtn) {
        jumpBtn.textContent = `Jump to ${target.toFixed(2)}s`;
      }
      outsideEl.hidden = false;
      return;
    }

    outsideEl.hidden = true;
    valEl.hidden = false;
    if (timeTagEl) timeTagEl.hidden = false;
    const clampedT = Math.max(startTime, Math.min(endTime, t));
    const timelineData = this.findTimelineData(timelineId);
    const prop = timelineData?.property ?? "";
    const currentValue = this.playbackController.getInterpolatedValue(
      timelineId,
      clampedT,
    );
    if (
      (prop.startsWith("fills.") || prop.startsWith("strokes.")) &&
      prop.endsWith(".gradient.stops")
    ) {
      PropertyElementBuilder.buildGradientSwatch(valEl, currentValue);
    } else {
      renderSingleSegmentEndpoint(valEl, prop, currentValue);
    }
  }

  /**
   * Updates the panel to show a summary for multiple selected keyframes.
   * @param keyframes The list of selected keyframes.
   */
  public updateMultiKeyframeProperties(keyframes: Keyframe[]) {
    document.getElementById("keyframe-properties")!.hidden = false;
    const emptyState = document.getElementById("keyframe-empty-state");
    if (emptyState) emptyState.hidden = true;
    document.getElementById("keyframe-panel-title")!.textContent =
      "Keyframes";
    const kfPanelMulti = document.getElementById("keyframe-properties");
    if (kfPanelMulti) kfPanelMulti.dataset.kind = "custom";
    const kindIconMulti = document.getElementById("keyframe-kind-icon");
    if (kindIconMulti) kindIconMulti.classList.add("is-keyframe-custom");
    const kindBadge = document.getElementById("keyframe-kind-badge");
    if (kindBadge) {
      kindBadge.hidden = true;
      kindBadge.classList.remove("is-keyframe", "is-locked");
    }
    this.removeKeyframeButton.hidden = true;
    document.getElementById("single-keyframe-properties")!.hidden = true;
    document.getElementById("animation-section-properties")!.hidden = true;
    const multiKeyframesList = document.getElementById("multi-keyframes-list")!;
    multiKeyframesList.hidden = false;
    multiKeyframesList.innerHTML = "";
    this.removeKeyframeButton.disabled = true; // Disable remove button for multiple selections
    this.removeAllKeyframesButton.hidden = false;
    const ul = document.createElement("ul");
    ul.style.listStyle = "none";
    ul.style.padding = "0";
    ul.style.margin = "0";

    keyframes.forEach((kf) => {
      const findResult = this.playbackController.findKeyframeAndTimelineData(
        this.timelineEditor.getData()!.nodes,
        kf.id,
      );
      if (findResult) {
        const { node, timeline } = findResult;
        const li = document.createElement("li");
        const keyframeElement = document.createElement("a");
        keyframeElement.href = "#";

        const totalDuration = this.timelineEditor.getData()!.duration;
        const keyframeTimeInSeconds = kf.position * totalDuration;
        const keyframeTimes = this.playbackController.getKeyframeTimes();
        const variantKeyframe = keyframeTimes.find(
          (kt: KeyframeTime) =>
            Math.abs(kt.time / totalDuration - kf.position) < 0.001,
        );

        let displayText = `${node.name} -> ${timeline.property} (ID: ${kf.id}, Time: ${keyframeTimeInSeconds.toFixed(2)}s`;
        if (variantKeyframe) {
          displayText += `, Variant: ${variantKeyframe.name}`;
        }
        displayText += ")";

        keyframeElement.textContent = displayText;
        keyframeElement.onclick = (e) => {
          e.preventDefault();
          // First, update the selection in the timeline view itself.
          // This will clear the multi-selection and select only this keyframe.
          this.timelineEditor.emit("keyframe:select_in_view", kf.id);
          // Then, update the properties panel to show the details for the newly selected keyframe.
          this.updateKeyframeProperties(kf);
        };
        li.appendChild(keyframeElement);
        ul.appendChild(li);
      }
    });
    multiKeyframesList.appendChild(ul);
  }

  /**
   * Updates the panel to show detailed properties for a single selected keyframe.
   * @param keyframe The selected keyframe.
   */
  public updateKeyframeProperties(keyframe: Keyframe) {
    this.selectedSectionInfo = null;
    this.lastSectionPlayheadKey = null;
    document.getElementById("keyframe-properties")!.hidden = false;
    const emptyState = document.getElementById("keyframe-empty-state");
    if (emptyState) emptyState.hidden = true;
    document.getElementById("keyframe-panel-title")!.textContent = "Keyframe";
    document.getElementById("single-keyframe-properties")!.hidden = false;
    document.getElementById("multi-keyframes-list")!.hidden = true;
    if (this.removeAllKeyframesButton) {
      this.removeAllKeyframesButton.hidden = true;
    }
    document.getElementById("animation-section-properties")!.hidden = true;

    this.selectedKeyframeInfo = null; // Reset
    const data = this.timelineEditor.getData();
    if (!data) return;

    const findResult = this.playbackController.findKeyframeAndTimelineData(
      data.nodes,
      keyframe.id,
    );
    if (findResult) {
      const { node, timeline } = findResult;
      const titleEl = document.getElementById("keyframe-panel-title");
      if (titleEl) {
        titleEl.textContent = "Keyframe";
      }
      const nodeNameElement = document.getElementById("keyframe-node-name");
      if (nodeNameElement) {
        if (timeline.id === "variant-change") {
          const variantIndex = keyframe.value as number;
          nodeNameElement.textContent = this.currentVariants[variantIndex]
            ? this.currentVariants[variantIndex].name
            : node.name;
        } else {
          nodeNameElement.textContent = node.name;
        }
        nodeNameElement.onclick = null;
      }

      document.getElementById("keyframe-id")!.textContent = keyframe.id;

      const totalDuration = this.timelineEditor.getData()!.duration;
      const keyframeTimeInSeconds = keyframe.position * totalDuration;
      this.keyframeTimeInput.value = keyframeTimeInSeconds.toFixed(2);

      const keyframeTimes = this.playbackController.getKeyframeTimes();
      const segment = getAnimationSegment(
        keyframe.position,
        keyframeTimes,
        totalDuration,
        this.currentVariants,
      );

      if (segment) {
        let fraction = 0;
        // If the keyframe is within the delay period, its fraction is 0.
        if (keyframe.position < segment.activeStartPos) {
          fraction = 0;
        } else {
          if (segment.activeDuration > 0.0001) {
            fraction =
              (keyframe.position - segment.activeStartPos) /
              segment.activeDuration;
          }
        }

        // Clamp fraction between 0 and 1 for safety.
        fraction = Math.max(0, Math.min(1, fraction));
        this.keyframeFractionInput.value = fraction.toFixed(3);
        if (this.keyframePositionPercentInput) {
          this.keyframePositionPercentInput.value = String(
            Math.round(fraction * 100),
          );
        }

        this.selectedKeyframeInfo = {
          keyframeId: keyframe.id,
          segment: {
            startPos: segment.startPos,
            endPos: segment.endPos,
            activeStartPos: segment.activeStartPos,
            activeDuration: segment.activeDuration,
          },
        };
      } else {
        this.keyframeFractionInput.value = "N/A";
        if (this.keyframePositionPercentInput) {
          this.keyframePositionPercentInput.value = "";
        }
      }

      const keyframeTime = keyframeTimes.find(
        (kt: KeyframeTime) =>
          Math.abs(
            kt.time / this.timelineEditor.getData()!.duration -
              keyframe.position,
          ) < 0.001,
      );
      if (keyframeTime) {
        document.getElementById("keyframe-variant-name")!.textContent =
          keyframeTime.name;
      } else {
        document.getElementById("keyframe-variant-name")!.textContent = "-";
      }

      document.getElementById("keyframe-property-name")!.textContent =
        timeline.property;

      const valueInput = document.getElementById(
        "keyframe-property-value",
      ) as HTMLInputElement;

      const colorInput = document.getElementById(
        "keyframe-property-color-value",
      ) as HTMLInputElement;

      const gradientEditor = document.getElementById(
        "keyframe-property-gradient-editor",
      ) as HTMLElement;
      const arcEditor = document.getElementById(
        "keyframe-property-arc-editor",
      ) as HTMLElement;
      const cornerRadiusEditor = document.getElementById(
        "keyframe-property-corner-radius-editor",
      ) as HTMLElement;

      // Helper to create a boolean editor if it doesn't exist
      let booleanEditor = document.getElementById("keyframe-property-boolean-editor") as HTMLInputElement;
      if (!booleanEditor) {
          const container = document.createElement("div");
          container.id = "keyframe-property-boolean-editor";
          container.style.display = "none";
          const checkbox = document.createElement("input");
          checkbox.type = "checkbox";
          checkbox.id = "keyframe-property-boolean-value";
          container.appendChild(checkbox);
          // Insert it after the color input
          colorInput.parentNode?.insertBefore(container, colorInput.nextSibling);
          booleanEditor = container;
          
          checkbox.addEventListener("change", () => {
              const selectedKeyframeId = this.timelineEditor.getSelectedKeyframeId();
              const currentData = this.timelineEditor.getData();
              if (!selectedKeyframeId || !currentData) return;
              const currentResult = this.playbackController.findKeyframeAndTimelineData(
                  currentData.nodes,
                  selectedKeyframeId,
              );
              if (currentResult) {
                  currentResult.keyframe.value = checkbox.checked;
                  this.timelineEditor.setData(currentData);
                  this.stageCustomKeyframeDraft(currentResult.timeline.id, currentResult.keyframe.id);
                  this.playbackController.seek(this.playbackController.currentTime);
              }
          });
      }
      const booleanCheckbox = booleanEditor.querySelector("input") as HTMLInputElement;

      const scalarWrap = document.getElementById("keyframe-scalar-wrap");
      const valueUnit = document.getElementById("keyframe-value-unit");
      const structuredEditor = document.getElementById(
        "keyframe-property-structured-editor",
      );

      // Compute lock status before building structured editors so they render cleanly disabled/enabled.
      const isLocked = (keyframe.locked === true) || (timeline.id === "variant-change");
      // The value of an anchor comes from its variant, also when the layer is missing there:
      // Save keeps only custom keyframes, so an edit to an anchor would be lost.
      const isValueLocked = !isKeyframeValueEditable(keyframe, timeline.id);

      // Hide all value editors by default
      if (scalarWrap) scalarWrap.style.display = "none";
      valueInput.style.display = "none";
      if (structuredEditor) {
        structuredEditor.style.display = "none";
        structuredEditor.innerHTML = "";
      }
      colorInput.style.display = "none";
      gradientEditor.style.display = "none";
      arcEditor.style.display = "none";
      cornerRadiusEditor.style.display = "none";
      booleanEditor.style.display = "none";

      const commitStructuredValue = (nextVal: Keyframe["value"]) => {
        const latestData = this.timelineEditor.getData();
        if (!latestData) return;
        const latest = this.playbackController.findKeyframeAndTimelineData(
          latestData.nodes,
          keyframe.id,
        );
        if (!latest) return;
        latest.keyframe.value = nextVal;
        this.timelineEditor.setData(latestData);
        this.stageCustomKeyframeDraft(latest.timeline.id, latest.keyframe.id);
        this.playbackController.seek(this.playbackController.currentTime);
        this.updateKeyframeProperties(latest.keyframe);
      };

      const meta = getPropertyMeta(timeline.property);
      const isGradientStops =
        (timeline.property.startsWith("fills.") ||
          timeline.property.startsWith("strokes.")) &&
        timeline.property.endsWith(".gradient.stops");

      if (isGradientStops) {
        gradientEditor.style.display = "block";
        PropertyElementBuilder.buildGradientEditor(gradientEditor, {
          ...keyframe,
          locked: isValueLocked,
        });
        valueInput.type = "text";
        valueInput.value = isMissingValue(keyframe.value)
          ? "None"
          : typeof keyframe.value === "string"
            ? keyframe.value
            : JSON.stringify(keyframe.value);
      } else if (timeline.property === "cornerRadius") {
        cornerRadiusEditor.style.display = "block";
        const raw = keyframe.value;
        const fallback = typeof raw === "number" && Number.isFinite(raw) ? raw : 0;
        const values = Array.isArray(raw)
          ? [0, 1, 2, 3].map((i) => {
              const n = Number(raw[i]);
              return Number.isFinite(n) ? n : 0;
            })
          : [fallback, fallback, fallback, fallback];
        (
          document.getElementById("corner-radius-top-left") as HTMLInputElement
        ).value = fmtNum(values[0], 2);
        (
          document.getElementById("corner-radius-top-right") as HTMLInputElement
        ).value = fmtNum(values[1], 2);
        (
          document.getElementById(
            "corner-radius-bottom-right",
          ) as HTMLInputElement
        ).value = fmtNum(values[2], 2);
        (
          document.getElementById(
            "corner-radius-bottom-left",
          ) as HTMLInputElement
        ).value = fmtNum(values[3], 2);
        valueInput.type = "text";
        valueInput.value = values.join(", ");
      } else if (
        structuredEditor &&
        buildStructuredKeyframeEditor(
          timeline.property === "arcData" ? arcEditor : structuredEditor,
          timeline.property,
          keyframe.value,
          isValueLocked,
          commitStructuredValue,
        )
      ) {
        if (timeline.property === "arcData") {
          arcEditor.style.display = "block";
        } else {
          structuredEditor.style.display = "block";
        }
        // Keep hidden legacy inputs synchronized for tests and contract compatibility.
        if (isColorProperty(timeline.property)) {
          colorInput.value =
            typeof keyframe.value === "string" && keyframe.value.startsWith("#")
              ? keyframe.value.slice(0, 7)
              : "#000000";
        }
        if (timeline.property === "visible") {
          booleanCheckbox.checked = isMissingValue(keyframe.value)
            ? true
            : Boolean(keyframe.value);
        }
        if (typeof keyframe.value === "number" && Number.isFinite(keyframe.value)) {
          valueInput.type = "number";
          valueInput.value = String(keyframe.value);
        } else if (isMissingValue(keyframe.value)) {
          valueInput.type = "text";
          valueInput.value = meta.emptyLabel ?? "None";
        } else if (typeof keyframe.value === "object") {
          valueInput.type = "text";
          valueInput.value = JSON.stringify(keyframe.value);
        } else {
          valueInput.type = "text";
          valueInput.value = String(keyframe.value);
        }
      } else {
        if (scalarWrap) scalarWrap.style.display = "flex";
        valueInput.style.display = "block";
        if (valueUnit) valueUnit.textContent = meta.unit ?? "";
        if (isMissingValue(keyframe.value)) {
          valueInput.type = meta.step ? "number" : "text";
          if (meta.step) valueInput.step = meta.step;
          valueInput.value = "";
          valueInput.placeholder = meta.emptyLabel ?? "None";
        } else if (typeof keyframe.value === "number") {
          valueInput.type = "number";
          valueInput.step = meta.step ?? "0.01";
          if (meta.min !== undefined) valueInput.min = String(meta.min);
          else valueInput.removeAttribute("min");
          if (meta.max !== undefined) valueInput.max = String(meta.max);
          else valueInput.removeAttribute("max");
          valueInput.value = fmtNum(keyframe.value, 2);
        } else if (typeof keyframe.value === "object") {
          valueInput.type = "text";
          valueInput.value = JSON.stringify(keyframe.value);
        } else {
          valueInput.type = "text";
          valueInput.value = String(keyframe.value);
        }
      }

      const lockedCheckbox = document.getElementById(
        "keyframe-locked-status",
      ) as HTMLInputElement | null;
      if (lockedCheckbox) {
        lockedCheckbox.checked = keyframe.locked || false;
      }
      const isAnchor = Boolean(keyframe.locked);
      const kfPanelEl = document.getElementById("keyframe-properties");
      if (kfPanelEl) kfPanelEl.dataset.kind = isAnchor ? "anchor" : "custom";
      const kindIcon = document.getElementById("keyframe-kind-icon");
      if (kindIcon) kindIcon.classList.toggle("is-keyframe-custom", !isAnchor);
      const kindBadge = document.getElementById("keyframe-kind-badge");
      if (kindBadge) {
        const propTitle = getPropertyMeta(timeline.property).title;
        kindBadge.hidden = false;
        kindBadge.textContent = isAnchor
          ? `${propTitle} · Anchor`
          : `${propTitle} · Custom`;
        kindBadge.classList.toggle("is-locked", isAnchor);
        kindBadge.classList.toggle("is-keyframe", !isAnchor);
      }

      // Position and removal are always locked for variant keyframes (including missing ones)
      this.removeKeyframeButton.disabled = isLocked;
      this.removeKeyframeButton.hidden = isLocked;
      const anchorHint = document.getElementById("keyframe-anchor-hint");
      if (anchorHint) {
        anchorHint.hidden = !isLocked;
      }
      const customHint = document.getElementById("keyframe-custom-hint");
      if (customHint) {
        customHint.hidden = isLocked;
      }
      this.keyframeTimeInput.disabled = isLocked;
      this.keyframeFractionInput.disabled =
        isLocked || this.selectedKeyframeInfo?.segment === null;
      if (this.keyframePositionPercentInput) {
        this.keyframePositionPercentInput.disabled =
          isLocked || this.selectedKeyframeInfo?.segment === null;
      }

      valueInput.disabled = isValueLocked;
      colorInput.disabled = isValueLocked;
      if (booleanCheckbox) booleanCheckbox.disabled = isValueLocked;
      if (cornerRadiusEditor.style.display === "block") {
        const inputs = cornerRadiusEditor.querySelectorAll("input");
        inputs.forEach((el) => ((el as HTMLInputElement).disabled = isValueLocked));
      }

    }
  }

  private buildGradientEditor(container: HTMLElement, keyframe: Keyframe) {
    container.innerHTML = "";
    const stops =
      typeof keyframe.value === "string"
        ? JSON.parse(keyframe.value)
        : keyframe.value;

    // Create and add the gradient preview bar
    const preview = document.createElement("div");
    preview.className = "gradient-preview";
    preview.style.width = "100%";
    preview.style.height = "20px";
    preview.style.border = "1px solid var(--figma-color-border)";
    preview.style.marginBottom = "8px";
    const gradientCss = `linear-gradient(to right, ${stops
      .map(
        (s: { color: string; position: number }) =>
          `${s.color} ${s.position * 100}%`,
      )
      .join(", ")})`;
    preview.style.background = gradientCss;
    container.appendChild(preview);

    const editor = document.createElement("div");
    editor.className = "gradient-editor";

    const stopsContainer = document.createElement("div");
    stopsContainer.className = "gradient-stops";

    stops.forEach(
      (stop: { position: number; color: string }, _index: number) => {
        const stopEl = document.createElement("div");
        stopEl.className = "gradient-stop";

        const colorInput = document.createElement("input");
        colorInput.type = "color";
        colorInput.value = stop.color.slice(0, 7);
        colorInput.disabled = keyframe.locked;

        const positionInput = document.createElement("input");
        positionInput.type = "number";
        positionInput.step = "0.01";
        positionInput.min = "0";
        positionInput.max = "1";
        positionInput.value = stop.position.toFixed(2);
        positionInput.disabled = keyframe.locked;

        const removeBtn = document.createElement("button");
        removeBtn.textContent = "-";
        removeBtn.disabled = keyframe.locked;

        stopEl.appendChild(colorInput);
        stopEl.appendChild(positionInput);
        stopEl.appendChild(removeBtn);
        stopsContainer.appendChild(stopEl);
      },
    );

    editor.appendChild(stopsContainer);

    if (!keyframe.locked) {
      const addBtn = document.createElement("button");
      addBtn.textContent = "Add Stop";
      editor.appendChild(addBtn);
    }

    container.appendChild(editor);
  }

  private buildArcEditor(container: HTMLElement, keyframe: Keyframe) {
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
    startingAngleInput.disabled = keyframe.locked;

    const endingAngleLabel = document.createElement("label");
    endingAngleLabel.textContent = "Ending Angle";
    const endingAngleInput = document.createElement("input");
    endingAngleInput.type = "number";
    endingAngleInput.step = "0.1";
    endingAngleInput.value = arc.endingAngle.toFixed(2);
    endingAngleInput.disabled = keyframe.locked;

    const innerRadiusLabel = document.createElement("label");
    innerRadiusLabel.textContent = "Inner Radius";
    const innerRadiusInput = document.createElement("input");
    innerRadiusInput.type = "number";
    innerRadiusInput.step = "0.1";
    innerRadiusInput.value = arc.innerRadius.toFixed(2);
    innerRadiusInput.disabled = keyframe.locked;

    editor.appendChild(startingAngleLabel);
    editor.appendChild(startingAngleInput);
    editor.appendChild(endingAngleLabel);
    editor.appendChild(endingAngleInput);
    editor.appendChild(innerRadiusLabel);
    editor.appendChild(innerRadiusInput);

    container.appendChild(editor);
  }

  private buildDetailedGradientPreview(
    container: HTMLElement,
    startValue: unknown,
    endValue: unknown,
    easing: string,
  ) {
    container.innerHTML = "";

    const parseStops = (
      val: unknown,
    ): Array<{ position: number; color: string }> | null => {
      if (val === undefined || val === null || val === "" || val === "undefined") {
        return null;
      }
      if (Array.isArray(val)) {
        return val.length > 0 ? val : null;
      }
      if (typeof val === "string") {
        try {
          const parsed = JSON.parse(val);
          return Array.isArray(parsed) && parsed.length > 0 ? parsed : null;
        } catch {
          return null;
        }
      }
      return null;
    };

    const startStops = parseStops(startValue);
    const endStops = parseStops(endValue);

    const toCssLinearGradient = (
      stops: Array<{ position: number; color: string }>,
    ): string => {
      const parts = stops.map(
        (s) => `${s.color} ${Math.round((s.position ?? 0) * 100)}%`,
      );
      return `linear-gradient(to right, ${parts.join(", ")})`;
    };

    const hasStartArray = startStops !== null;
    const hasEndArray = endStops !== null;
    if (!hasStartArray && !hasEndArray) {
      container.textContent = "None (transparent)";
      return;
    }
    if (!hasStartArray || !hasEndArray || startStops.length !== endStops.length) {
      const wrap = document.createElement("div");
      wrap.style.display = "flex";
      wrap.style.alignItems = "center";
      wrap.style.gap = "8px";

      const makeSwatch = (
        stops: Array<{ position: number; color: string }> | null,
      ) => {
        if (!stops || stops.length === 0) {
          const span = document.createElement("span");
          span.textContent = "None (transparent)";
          return span;
        }
        const bar = document.createElement("div");
        bar.style.width = "72px";
        bar.style.height = "16px";
        bar.style.borderRadius = "3px";
        bar.style.border = "1px solid var(--figma-color-border)";
        bar.style.background = toCssLinearGradient(stops);
        bar.title = `${stops.length}-stop gradient`;
        return bar;
      };

      wrap.appendChild(makeSwatch(hasStartArray ? startStops : null));
      const arrow = document.createElement("span");
      arrow.textContent = "→";
      wrap.appendChild(arrow);
      wrap.appendChild(makeSwatch(hasEndArray ? endStops : null));
      container.appendChild(wrap);
      return;
    }

    const previewContainer = document.createElement("div");
    previewContainer.style.display = "flex";
    previewContainer.style.gap = "10px";

    // Per-stop gradients
    const stopsContainer = document.createElement("div");
    stopsContainer.style.flexGrow = "1";
    startStops.forEach(
      (startStop: { position: number; color: string }, index: number) => {
        const endStop = endStops[index];
        const stopRow = document.createElement("div");
        stopRow.style.display = "flex";
        stopRow.style.alignItems = "center";
        stopRow.style.marginBottom = "4px";

        const gradient = document.createElement("div");
        gradient.style.width = "100px";
        gradient.style.height = "20px";
        gradient.style.border = "1px solid var(--figma-color-border)";

        const gradientSteps: string[] = [];
        const numSteps = 10;
        for (let i = 0; i <= numSteps; i++) {
          const linearProgress = i / numSteps;
          const easedProgress = this._applyEasing(linearProgress, easing);
          const interpolatedColor = interpolateColor(
            startStop.color,
            endStop.color,
            easedProgress,
          );
          gradientSteps.push(interpolatedColor);
        }
        gradient.style.background = `linear-gradient(to right, ${gradientSteps.join(
          ", ",
        )})`;
        stopRow.appendChild(gradient);

        const text = document.createElement("span");
        text.textContent = ` ${startStop.color} -> ${endStop.color}`;
        text.style.marginLeft = "8px";
        stopRow.appendChild(text);

        stopsContainer.appendChild(stopRow);
      },
    );
    previewContainer.appendChild(stopsContainer);

    // Overall vertical gradients
    const overallGradientContainer = document.createElement("div");
    overallGradientContainer.style.display = "flex";
    overallGradientContainer.style.gap = "5px";

    const startGradient = document.createElement("div");
    startGradient.style.width = "30px";
    startGradient.style.height = "100px";
    startGradient.style.border = "1px solid var(--figma-color-border)";
    const startGradientCss = `linear-gradient(to bottom, ${startStops
      .map(
        (s: { color: string; position: number }) =>
          `${s.color} ${s.position * 100}%`,
      )
      .join(", ")})`;
    startGradient.style.background = startGradientCss;
    overallGradientContainer.appendChild(startGradient);

    const endGradient = document.createElement("div");
    endGradient.style.width = "30px";
    endGradient.style.height = "100px";
    endGradient.style.border = "1px solid var(--figma-color-border)";
    const endGradientCss = `linear-gradient(to bottom, ${endStops
      .map(
        (s: { color: string; position: number }) =>
          `${s.color} ${s.position * 100}%`,
      )
      .join(", ")})`;
    endGradient.style.background = endGradientCss;
    overallGradientContainer.appendChild(endGradient);

    previewContainer.appendChild(overallGradientContainer);

    container.appendChild(previewContainer);
  }

  /**
   * Stages changes to a custom keyframe or section easing into the active in-memory draft.
   * Nothing is written to Figma until the user explicitly clicks Save.
   * @param timelineId The ID of the timeline.
   * @param changedKeyframeId Optional ID of the changed keyframe.
   * @param removedKeyframePosition Optional position of a removed keyframe.
   */
  public stageCustomKeyframeDraft(
    timelineId: string,
    changedKeyframeId?: string,
    removedKeyframePosition?: number,
  ) {
    const data = this.timelineEditor.getData();
    if (!data) return;

    const timelineData = this.findTimelineData(timelineId);
    if (!timelineData) return;

    const totalDuration = data.duration;
    const keyframeTimes = this.playbackController.getKeyframeTimes();

    let targetPosition: number;
    if (removedKeyframePosition !== undefined) {
      targetPosition = removedKeyframePosition;
    } else if (changedKeyframeId) {
      const changedKeyframe = timelineData.keyframes.find(
        (kf) => kf.id === changedKeyframeId,
      );
      if (!changedKeyframe) return;
      targetPosition = changedKeyframe.position;
    } else if (this.selectedSectionInfo) {
      targetPosition = this.selectedSectionInfo.start;
    } else {
      targetPosition = 0.5;
    }

    const segment = getAnimationSegment(
      targetPosition,
      keyframeTimes,
      totalDuration,
      this.currentVariants,
    );
    if (!segment) {
      console.warn("Could not find segment for keyframe.");
      return;
    }

    const endingVariantKeyframe =
      timelineData.keyframes.find(
        (kf) => kf.locked && Math.abs(kf.position - segment.endPos) < 0.001,
      ) ||
      timelineData.keyframes.find(
        (kf) => Math.abs(kf.position - segment.endPos) < 0.001,
      );

    if (!endingVariantKeyframe) {
      console.warn("Ending variant keyframe not found in timeline data.");
      return;
    }

    // Collect all *unlocked* keyframes within this segment
    const customKeyframesInSegment = timelineData.keyframes
      .filter(
        (kf) =>
          isSavedCustomKeyframe(kf) &&
          kf.position >= segment.startPos &&
          kf.position <= segment.endPos,
      )
      .map((kf) => {
        let fraction = 0;
        if (segment.activeDuration > 0.0001) {
          fraction =
            (kf.position - segment.activeStartPos) / segment.activeDuration;
        }

        return {
          fraction: Math.max(0, Math.min(1, fraction)),
          value: kf.value,
          easing: kf.easing,
        };
      });

    const targetEasing = endingVariantKeyframe.easing || "Inherit";
    const serializedCustomKeyframes = serializeKeyframes(
      customKeyframesInSegment,
      targetEasing,
    );

    // Update the in-memory data field on the ending variant keyframe for immediate preview scrubbing
    if (!endingVariantKeyframe.data) {
      endingVariantKeyframe.data = {};
    }
    endingVariantKeyframe.data.keyframes = serializedCustomKeyframes;

    this.onDraftKeyframesChanged?.(timelineId, serializedCustomKeyframes);
  }

  /**
   * Stages deletion of a custom timeline into the active in-memory draft.
   * Persists to Figma strictly when the user clicks Save.
   * @param timelineId The ID of the timeline to delete.
   */
  public stageCustomTimelineDeletion(timelineId: string) {
    this.onDraftKeyframesChanged?.(timelineId, null);
  }
}