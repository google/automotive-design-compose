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

import { AnimationData, Node, Keyframe, Timeline } from "./types";
import { EventEmitter } from "./EventEmitter";
import { PlaybackController } from "./PlaybackController";
import {
  getAnimationSegment,
  resolveVariantActiveDuration,
  resolveVariantSpec,
} from "./utils";

/**
 * Renders the timeline grid, including keyframes, tracks, and current time indicator.
 * Handles interactions like dragging keyframes, selecting ranges, and scrolling.
 */
export class TimelineGridView {
  private container: HTMLElement;
  private data: AnimationData;
  private eventEmitter: EventEmitter;
  private draggedKeyframe: HTMLElement | null = null;
  private dragTooltip: HTMLElement | null = null;
  private timelineRect: DOMRect | null = null;
  private selectedKeyframeIds: Set<string> = new Set();
  private selectionRange: { start: number; end: number } | null = null;
  private currentTimeline: HTMLElement | null = null;
  private clickHandler: (event: MouseEvent) => void;
  private mouseDownHandler: (event: MouseEvent) => void;
  private mouseMoveHandler: (event: MouseEvent) => void;
  private mouseUpHandler: (event: MouseEvent) => void;
  private dblClickHandler: (event: MouseEvent) => void;
  private contextMenuHandler: (event: MouseEvent) => void;
  private zoom: number = 1;
  private wasDragging: boolean = false;
  private selectedTimelineId: string | null = null;

  private selectedTimeline: HTMLElement | null = null;

  private playbackController: PlaybackController;
  constructor(
    container: HTMLElement,
    data: AnimationData,
    eventEmitter: EventEmitter,
    playbackController: PlaybackController,
  ) {
    this.container = container;
    this.data = data;
    this.eventEmitter = eventEmitter;
    this.playbackController = playbackController;
    this.clickHandler = this.handleClick.bind(this);
    this.mouseDownHandler = this.handleMouseDown.bind(this);
    this.mouseMoveHandler = this.handleMouseMove.bind(this);
    this.mouseUpHandler = this.handleMouseUp.bind(this);
    this.dblClickHandler = this.handleDblClick.bind(this);
    this.contextMenuHandler = this.handleContextMenu.bind(this);
    this.render();
    this.addEventListeners();

    this.eventEmitter.on(
      "keyframe:position-corrected",
      (...args: unknown[]) => {
        const keyframeId = args[0] as string;
        const correctedPosition = args[1] as number;
        const keyframeElement = this.container.querySelector(
          `[data-keyframe-id="${keyframeId}"]`,
        ) as HTMLElement;
        if (keyframeElement) {
          keyframeElement.style.left = `${correctedPosition * 100}%`;
        }
      },
    );

    this.eventEmitter.on("keyframe:select_in_view", (...args: unknown[]) => {
      const keyframeId = args[0] as string;
      this.clearAllSelections(true);
      this.selectedKeyframeIds.add(keyframeId);
      this.eventEmitter.emit("keyframe:selected", keyframeId);
      this.updateKeyframeSelections();

      const keyframeEl = this.container.querySelector(
        `[data-keyframe-id="${keyframeId}"]`,
      ) as HTMLElement;
      if (keyframeEl) {
        const timelineEl = keyframeEl.closest(".timeline") as HTMLElement;
        if (timelineEl) {
          this.selectTimelineElement(timelineEl);
        }
      }
    });
  }

  private selectTimelineElement(timeline: HTMLElement | null): void {
    const nextId = timeline?.dataset.timelineId ?? null;
    if (this.selectedTimeline === timeline && this.selectedTimelineId === nextId) {
      return;
    }
    this.selectedTimeline?.classList.remove("selected");
    this.selectedTimeline = timeline;
    this.selectedTimelineId = nextId;
    if (timeline) {
      timeline.classList.add("selected");
    }
    this.eventEmitter.emit("timeline:selected", nextId);
  }

  /** Returns the ID of the currently selected timeline row, if any. */
  public getSelectedTimelineId(): string | null {
    return this.selectedTimelineId;
  }

  /** Returns the current normalized segment selection range (0-1), if any. */
  public getSelectionRange(): { start: number; end: number } | null {
    return this.selectionRange ? { ...this.selectionRange } : null;
  }

  /**
   * Selects a timeline row and the segment containing `position` (defaults to the first segment).
   */
  public selectTimelineById(timelineId: string, position = 0.0001): void {
    const timeline = this.container.querySelector(
      `.timeline[data-timeline-id="${timelineId}"]`,
    ) as HTMLElement | null;
    if (!timeline) return;

    this.clearAllSelections(true);
    this.selectTimelineElement(timeline);

    const timelineData = this.findTimeline(timelineId);
    if (!timelineData) return;

    const clamped = Math.max(0, Math.min(1, position));
    this.selectionRange = this.calculateSelectionRange(timeline, clamped);
    if (this.selectionRange) {
      this.eventEmitter.emit(
        "section:selected",
        timelineId,
        this.selectionRange.start,
        this.selectionRange.end,
      );
    }
    this.updateSelection(timeline);
  }

  private getTrackRect(timeline: HTMLElement | null): DOMRect | null {
    const kfContainer = timeline?.querySelector(
      ".keyframe-container",
    ) as HTMLElement | null;
    return (kfContainer ?? timeline)?.getBoundingClientRect() ?? null;
  }

  private clientXToPosition(clientX: number, rect: DOMRect): number {
    return Math.max(
      0,
      Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)),
    );
  }

  private addEventListeners(): void {
    this.container.addEventListener("click", this.clickHandler);
    this.container.addEventListener("mousedown", this.mouseDownHandler);
    this.container.addEventListener("mousemove", this.mouseMoveHandler);
    this.container.addEventListener("mouseup", this.mouseUpHandler);
    this.container.addEventListener("dblclick", this.dblClickHandler);
    this.container.addEventListener("contextmenu", this.contextMenuHandler);
  }

  private handleContextMenu(event: MouseEvent): void {
    event.preventDefault();
    const target = event.target as HTMLElement;
    if (target.classList.contains("keyframe")) {
      const keyframeId = target.dataset.keyframeId;
      if (keyframeId) {
        this.eventEmitter.emit("keyframe:toggle-lock", keyframeId);
      }
    }
  }

  private handleDblClick(event: MouseEvent): void {
    const target = event.target as HTMLElement;
    if (target.classList.contains("keyframe")) {
      const keyframeId = target.dataset.keyframeId;
      if (keyframeId) {
        const keyframe = this.findKeyframe(keyframeId);
        if (keyframe && !keyframe.locked) {
          const timeline = this.findTimelineByKeyframe(keyframeId);
          if (timeline) {
            this.eventEmitter.emit("keyframe:remove", keyframeId);
            this.eventEmitter.emit(
              "keyframe:save-on-remove",
              timeline.id,
              keyframe.position,
            );
          }
        }
      }
    } else if (
      target.classList.contains("timeline-track") ||
      target.classList.contains("keyframe-container")
    ) {
      const timeline = target.closest(".timeline") as HTMLElement;
      const timelineId = timeline.dataset.timelineId;
      if (timelineId && timelineId !== "variant-change") {
        const rect = this.getTrackRect(timeline);
        if (rect) {
          const clampedPosition = this.clientXToPosition(event.clientX, rect);
          this.eventEmitter.emit("keyframe:add", timelineId, clampedPosition);
        }
      }
    }
  }

  private handleClick(event: MouseEvent): void {
    const target = event.target as HTMLElement;
    const isKeyframe = target.classList.contains("keyframe");

    if (this.wasDragging) {
      this.wasDragging = false;
      return;
    }

    const timeline = target.closest(".timeline") as HTMLElement | null;

    if (!isKeyframe) {
      if (!event.shiftKey) {
        this.clearAllSelections(Boolean(timeline));
      }

      if (timeline) {
        this.selectTimelineElement(timeline);
        const timelineId = timeline.dataset.timelineId;
        if (!timelineId) return;

        const timelineData = this.findTimeline(timelineId);
        if (!timelineData) return;

        const rect = this.getTrackRect(timeline);
        if (!rect) return;
        const clickPosition = this.clientXToPosition(event.clientX, rect);

        this.selectionRange = this.calculateSelectionRange(
          timeline,
          clickPosition,
        );

        if (this.selectionRange) {
          this.eventEmitter.emit(
            "section:selected",
            timelineId,
            this.selectionRange.start,
            this.selectionRange.end,
          );
        }

        this.updateSelection(timeline);
      }
    } else if (timeline) {
      this.selectTimelineElement(timeline);
    }
  }

  /**
   * Calculates the start and end positions for a selection range based on a click position
   * and existing keyframes/delays within a timeline.
   * @param clickedTimeline The HTML element of the timeline that was clicked.
   * @param clickPosition The normalized click position (0-1) within the timeline.
   * @returns An object containing the start and end positions of the calculated selection range.
   */
  private getBoundaryPoints(clickedTimeline: HTMLElement): number[] {
    const timelineId = clickedTimeline.dataset.timelineId;
    if (!timelineId) return [0, 1];

    const timelineData = this.findTimeline(timelineId);
    if (!timelineData) return [0, 1];

    const boundaryPoints = new Set<number>();
    boundaryPoints.add(0);
    boundaryPoints.add(1);

    timelineData.keyframes.forEach((kf) => boundaryPoints.add(kf.position));

    const keyframeTimes = this.playbackController.getKeyframeTimes();
    if (keyframeTimes && keyframeTimes.length > 1) {
      for (let i = 0; i < keyframeTimes.length - 1; i++) {
        const startKeyframe = keyframeTimes[i];
        const endKeyframe = keyframeTimes[i + 1];
        const segmentStartTime = startKeyframe.time;
        const segmentEndTime = endKeyframe.time;
        const segmentDuration = segmentEndTime - segmentStartTime;

        const duration = resolveVariantActiveDuration(
          this.playbackController.getVariant(endKeyframe.index),
        );

        const segmentDelay = segmentDuration - duration;

        if (segmentDelay > 0.001 && this.data.duration > 0) {
          const delayStartPos = segmentStartTime / this.data.duration;
          const delayEndPos =
            (segmentStartTime + segmentDelay) / this.data.duration;
          boundaryPoints.add(delayStartPos);
          boundaryPoints.add(delayEndPos);
        }
      }
    }

    return Array.from(boundaryPoints).sort((a, b) => a - b);
  }

  private calculateSelectionRange(
    clickedTimeline: HTMLElement,
    clickPosition: number,
  ): { start: number; end: number } {
    const sortedBoundaries = this.getBoundaryPoints(clickedTimeline);

    let start = 0;
    let end = 1;
    for (let i = 0; i < sortedBoundaries.length - 1; i++) {
      const segmentStart = sortedBoundaries[i];
      const segmentEnd = sortedBoundaries[i + 1];
      if (clickPosition >= segmentStart && clickPosition < segmentEnd) {
        start = segmentStart;
        end = segmentEnd;
        break;
      }
    }
    if (clickPosition >= sortedBoundaries[sortedBoundaries.length - 1]) {
      start = sortedBoundaries[sortedBoundaries.length - 2];
      end = sortedBoundaries[sortedBoundaries.length - 1];
    }

    return { start, end };
  }

  private handleMouseDown(event: MouseEvent): void {
    this.wasDragging = false;
    const target = event.target as HTMLElement;
    if (target.classList.contains("keyframe")) {
      this.handleKeyframeMouseDown(event, target);
    } else if (
      target.classList.contains("timeline-track") ||
      target.classList.contains("keyframe-container")
    ) {
      this.handleTimelineMouseDown(event, target);
    }
  }

  /**
   * Handles the mouse down event on a timeline track.
   * This method is responsible for initiating range selection on the timeline.
   * @param event The mouse down event.
   * @param target The timeline track element that was clicked.
   */
  private handleTimelineMouseDown(
    event: MouseEvent,
    target: HTMLElement,
  ): void {
    this.currentTimeline = target.closest(".timeline");
    this.timelineRect = this.getTrackRect(this.currentTimeline);
    if (this.timelineRect) {
      const position = this.clientXToPosition(event.clientX, this.timelineRect);
      this.selectionRange = { start: position, end: position };
    }
  }

  /**
   * Handles the mouse down event on a keyframe.
   * This method is responsible for selecting and initiating dragging of keyframes.
   * @param event The mouse down event.
   * @param target The keyframe element that was clicked.
   */
  private handleKeyframeMouseDown(
    event: MouseEvent,
    target: HTMLElement,
  ): void {
    const keyframeId = target.dataset.keyframeId;
    if (!keyframeId) return;
    const keyframe = this.findKeyframe(keyframeId);
    if (keyframe && !keyframe.locked) {
      this.draggedKeyframe = target;
      this.timelineRect = this.getTrackRect(
        target.closest(".timeline") as HTMLElement | null,
      );
      document.body.classList.add("dragging");
      this.showDragTooltip(target, keyframe.position);
    }

    // Handle keyframe selection
    if (!this.selectedKeyframeIds.has(keyframeId)) {
      this.clearAllSelections(true); // Clear all selections before selecting a new keyframe
      this.selectedKeyframeIds.add(keyframeId);
      this.eventEmitter.emit("keyframe:selected", keyframeId);
    } else if (event.shiftKey) {
      this.selectedKeyframeIds.delete(keyframeId);
      this.eventEmitter.emit("keyframe:deselected", keyframeId);
    }
    this.updateKeyframeSelections();
  }

  private findKeyframe(keyframeId: string) {
    const find = (nodes: Node[]): Keyframe | null => {
      for (const node of nodes) {
        for (const timeline of node.timelines) {
          const keyframe = timeline.keyframes.find(
            (kf) => kf.id === keyframeId,
          );
          if (keyframe) {
            return keyframe;
          }
        }
        const found = find(node.children);
        if (found) {
          return found;
        }
      }
      return null;
    };
    return find(this.data.nodes);
  }

  private findTimelineByKeyframe(keyframeId: string): Timeline | null {
    const find = (nodes: Node[]): Timeline | null => {
      for (const node of nodes) {
        for (const timeline of node.timelines) {
          const keyframe = timeline.keyframes.find(
            (kf) => kf.id === keyframeId,
          );
          if (keyframe) {
            return timeline;
          }
        }
        const found = find(node.children);
        if (found) {
          return found;
        }
      }
      return null;
    };
    return find(this.data.nodes);
  }

  /**
   * Clears all selected keyframes and timelines.
   * @param silent If true, suppresses the "selection:cleared" event.
   */
  public clearAllSelections(silent: boolean = false): void {
    this.container.querySelectorAll(".timeline").forEach((timelineEl) => {
      const selectionDiv = timelineEl.querySelector(
        ".selection",
      ) as HTMLElement;
      if (selectionDiv) {
        selectionDiv.style.width = "0%";
        selectionDiv.style.left = "0%";
      }
      timelineEl.classList.remove("selected");
    });
    this.container.querySelectorAll(".keyframe.segment-endpoint").forEach((el) => {
      el.classList.remove("segment-endpoint");
    });
    this.selectedKeyframeIds.clear();
    this.selectTimelineElement(null);
    this.selectionRange = null;
    this.updateKeyframeSelections();
    if (!silent) {
      this.eventEmitter.emit("selection:cleared");
    }
  }

  private findTimeline(timelineId: string): Timeline | null {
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
    return find(this.data.nodes);
  }

  private handleMouseMove(event: MouseEvent): void {
    if (this.draggedKeyframe && this.timelineRect) {
      this.handleKeyframeDrag(event);
    } else if (
      this.timelineRect &&
      this.selectionRange &&
      this.currentTimeline
    ) {
      this.handleRangeSelectionDrag(event);
    }
  }

  /**
   * Handles the dragging of a keyframe.
   * @param event The mouse move event.
   */
  private handleKeyframeDrag(event: MouseEvent): void {
    this.wasDragging = true;
    const keyframeId = this.draggedKeyframe!.dataset.keyframeId;
    if (!keyframeId) return;

    const keyframe = this.findKeyframe(keyframeId);
    if (
      !keyframe ||
      keyframe.position === 0 ||
      keyframe.position === 1 ||
      keyframe.locked
    ) {
      return;
    }

    const newPosition =
      (event.clientX - this.timelineRect!.left) / this.timelineRect!.width;
    let clampedPos = Math.max(0, Math.min(1, newPosition));

    const keyframeTimes = this.playbackController.getKeyframeTimes();
    if (keyframeTimes && keyframeTimes.length > 1) {
      for (let i = 0; i < keyframeTimes.length - 1; i++) {
        const segmentStart = keyframeTimes[i];
        const segmentEnd = keyframeTimes[i + 1];

        const duration = resolveVariantActiveDuration(
          this.playbackController.getVariant(segmentEnd.index),
        );

        const delayDuration = segmentEnd.time - segmentStart.time - duration;

        if (delayDuration > 0.001) {
          const delayStartPos = segmentStart.time / this.data.duration;
          const activeStartPos =
            (segmentStart.time + delayDuration) / this.data.duration;

          if (newPosition > delayStartPos && newPosition < activeStartPos) {
            const currentPos =
              parseFloat(this.draggedKeyframe!.style.left) / 100;
            if (currentPos > activeStartPos) {
              clampedPos = activeStartPos;
            } else {
              clampedPos = delayStartPos;
            }
          }
        }
      }
    }

    this.draggedKeyframe!.style.left = `${clampedPos * 100}%`;
    this.showDragTooltip(this.draggedKeyframe!, clampedPos);
    this.eventEmitter.emit("keyframe:move", keyframeId, clampedPos);
  }

  private showDragTooltip(keyframeEl: HTMLElement, position: number): void {
    if (!this.dragTooltip) {
      const tip = document.createElement("div");
      tip.className = "keyframe-drag-tooltip";
      document.body.appendChild(tip);
      this.dragTooltip = tip;
    }
    const duration = this.data?.duration ?? 0;
    this.dragTooltip.textContent = `${(position * duration).toFixed(2)}s`;
    let centerX = 0;
    let topY = 4;
    if (this.timelineRect && this.timelineRect.width > 0) {
      centerX = this.timelineRect.left + position * this.timelineRect.width;
      topY = Math.max(4, this.timelineRect.top - 22);
    } else {
      const rect = keyframeEl.getBoundingClientRect();
      centerX = rect.left + rect.width / 2;
      topY = Math.max(4, rect.top - 24);
    }
    this.dragTooltip.style.left = `${centerX}px`;
    this.dragTooltip.style.top = `${topY}px`;
  }

  private hideDragTooltip(): void {
    if (this.dragTooltip) {
      this.dragTooltip.remove();
      this.dragTooltip = null;
    }
  }

  /**
   * Handles the dragging for range selection.
   * @param event The mouse move event.
   */
  private handleRangeSelectionDrag(event: MouseEvent): void {
    if (!this.wasDragging && this.currentTimeline) {
      this.selectTimelineElement(this.currentTimeline);
      const selectionDiv = this.currentTimeline.querySelector(
        ".selection",
      ) as HTMLElement | null;
      if (selectionDiv) {
        selectionDiv.classList.add("dragging");
      }
    }
    this.wasDragging = true;
    const position =
      (event.clientX - this.timelineRect!.left) / this.timelineRect!.width;
    this.selectionRange!.end = position;
    this.updateSelection(this.currentTimeline!);
  }

  /**
   * Returns the ID of the single selected keyframe, if any.
   */
  public getSelectedKeyframeId(): string | null {
    if (this.selectedKeyframeIds.size > 0) {
      return this.selectedKeyframeIds.values().next().value ?? null;
    }
    return null;
  }

  /**
   * Returns a list of all selected keyframe IDs.
   */
  public getSelectedKeyframeIds(): string[] {
    return Array.from(this.selectedKeyframeIds);
  }

  private handleMouseUp(event: MouseEvent): void {
    if (this.draggedKeyframe) {
      if (this.wasDragging) {
        const keyframeId = this.draggedKeyframe.dataset.keyframeId;
        const finalPosition = parseFloat(this.draggedKeyframe.style.left) / 100;
        if (keyframeId) {
          this.eventEmitter.emit(
            "keyframe:move_end",
            keyframeId,
            finalPosition,
          );
        }
      }
      this.draggedKeyframe = null;
      this.timelineRect = null;
      this.hideDragTooltip();
      document.body.classList.remove("dragging");
      this.updateKeyframeSelections();
    } else if (this.selectionRange) {
      if (this.currentTimeline) {
        const selectionDiv = this.currentTimeline.querySelector(
          ".selection",
        ) as HTMLElement;
        if (selectionDiv) {
          selectionDiv.classList.remove("dragging");
        }

        const timelineId = this.currentTimeline.dataset.timelineId;
        if (timelineId) {
          const timelineData = this.findTimeline(timelineId);
          if (timelineData) {
            const selectionStart = Math.min(
              this.selectionRange.start,
              this.selectionRange.end,
            );
            const selectionEnd = Math.max(
              this.selectionRange.start,
              this.selectionRange.end,
            );
            const selectedKeyframes = timelineData.keyframes.filter(
              (kf) =>
                kf.position >= selectionStart && kf.position <= selectionEnd,
            );

            if (selectedKeyframes.length > 0) {
              if (!event.shiftKey) {
                this.clearAllSelections();
              }
              this.eventEmitter.emit("keyframes:selected", selectedKeyframes);
              selectedKeyframes.forEach((kf) =>
                this.selectedKeyframeIds.add(kf.id),
              );
              this.updateKeyframeSelections();
            } else {
              // No keyframes selected, check if selection is within a single section
              const boundaryPoints = new Set<number>();
              boundaryPoints.add(0);
              boundaryPoints.add(1);
              timelineData.keyframes.forEach((kf) =>
                boundaryPoints.add(kf.position),
              );

              const keyframeTimes = this.playbackController.getKeyframeTimes();
              if (keyframeTimes && keyframeTimes.length > 1) {
                for (let i = 0; i < keyframeTimes.length - 1; i++) {
                  const startKeyframe = keyframeTimes[i];
                  const endKeyframe = keyframeTimes[i + 1];
                  const segmentStartTime = startKeyframe.time;
                  const segmentEndTime = endKeyframe.time;
                  const segmentDuration = segmentEndTime - segmentStartTime;

                  const duration = resolveVariantActiveDuration(
                    this.playbackController.getVariant(endKeyframe.index),
                  );

                  const segmentDelay = segmentDuration - duration;

                  if (segmentDelay > 0.001) {
                    const delayStartPos = segmentStartTime / this.data.duration;
                    const delayEndPos =
                      (segmentStartTime + segmentDelay) / this.data.duration;
                    boundaryPoints.add(delayStartPos);
                    boundaryPoints.add(delayEndPos);
                  }
                }
              }

              const sortedBoundaries = Array.from(boundaryPoints).sort(
                (a, b) => a - b,
              );
              let containingSection: { start: number; end: number } | null =
                null;
              for (let i = 0; i < sortedBoundaries.length - 1; i++) {
                const sectionStart = sortedBoundaries[i];
                const sectionEnd = sortedBoundaries[i + 1];
                if (
                  selectionStart >= sectionStart &&
                  selectionEnd <= sectionEnd
                ) {
                  containingSection = { start: sectionStart, end: sectionEnd };
                  break;
                }
              }

              if (containingSection) {
                this.eventEmitter.emit(
                  "section:selected",
                  timelineId,
                  containingSection.start,
                  containingSection.end,
                );
                this.selectionRange = containingSection;
                this.updateSelection(this.currentTimeline);
              } else {
                this.clearAllSelections();
              }
            }
          }
        }
      }
      this.currentTimeline = null;
      if (!this.wasDragging) {
        this.selectionRange = null;
      }
    }
  }

  private restoreSelectionOnTimeline(): void {
    // Drop any selected keyframe IDs that no longer exist in the rebuilt tree.
    for (const id of Array.from(this.selectedKeyframeIds)) {
      if (!this.findKeyframe(id)) {
        this.selectedKeyframeIds.delete(id);
      }
    }
    this.updateKeyframeSelections();

    if (!this.selectedTimelineId) return;
    const timelineEl = this.container.querySelector(
      `[data-timeline-id="${this.selectedTimelineId}"]`,
    ) as HTMLElement | null;

    if (!timelineEl) {
      this.selectedTimeline = null;
      this.selectedTimelineId = null;
      this.selectionRange = null;
      return;
    }

    this.selectedTimeline = timelineEl;
    timelineEl.classList.add("selected");
    if (this.selectionRange) {
      const boundaries = this.getBoundaryPoints(timelineEl);
      const hasStart = boundaries.some(
        (b) => Math.abs(b - this.selectionRange!.start) < 0.001,
      );
      const hasEnd = boundaries.some(
        (b) => Math.abs(b - this.selectionRange!.end) < 0.001,
      );
      if (!hasStart || !hasEnd) {
        const mid = (this.selectionRange.start + this.selectionRange.end) / 2;
        this.selectionRange = this.calculateSelectionRange(timelineEl, mid);
      }
      this.updateSelection(timelineEl);
    }
  }

  /**
   * Updates the zoom level and re-renders the grid.
   * @param zoom The new zoom level.
   */
  public setZoom(zoom: number): void {
    this.zoom = zoom;
    this.container.innerHTML = `<div class="grid-content-wrapper" style="width: ${100 * this.zoom}%">${this.renderNodes(this.data.nodes)}</div>`;
    this.restoreSelectionOnTimeline();
  }

  /**
   * Updates the animation data and re-renders the grid.
   * @param data The new animation data.
   */
  public setData(data: AnimationData): void {
    this.data = data;
    this.render();
    this.restoreSelectionOnTimeline();
  }

  private render(): void {
    this.container.innerHTML = `<div class="grid-content-wrapper" style="width: ${100 * this.zoom}%">${this.renderNodes(this.data.nodes)}</div>`;
  }

  private renderNodes(nodes: Node[]): string {
    return `${nodes.map((node) => this.renderNode(node)).join("")}`;
  }

  private renderNode(node: Node): string {
    const totalDuration = this.data.duration;
    const keyframeTimes = this.playbackController.getKeyframeTimes();
    return `
      <div class="timeline-node" data-node-id="${node.id}">
        <div class="node-name-placeholder" aria-hidden="true"></div>
        ${node.timelines
          .map((timeline) => {
            const keyframes = timeline.keyframes;
            let delayBars = "";
            if (keyframeTimes && keyframeTimes.length > 1) {
              for (let i = 0; i < keyframeTimes.length - 1; i++) {
                const segment = getAnimationSegment(
                  keyframeTimes[i].time / totalDuration,
                  keyframeTimes,
                  totalDuration,
                  this.playbackController.getVariants(),
                );
                if (segment && segment.delay > 0) {
                  delayBars += `<div class="delay-bar" style="left: ${
                    segment.startPos * 100
                  }%; width: ${
                    (segment.delayEndPos - segment.startPos) * 100
                  }%"></div>`;
                }
              }
            }

            let easingPills = "";
            if (timeline.id !== "variant-change" && keyframes.length >= 2) {
              for (let k = 0; k < keyframes.length - 1; k++) {
                const startKf = keyframes[k];
                const endKf = keyframes[k + 1];
                const span = endKf.position - startKf.position;
                if (span < 0.14) continue;
                const hasCustomEasing = Boolean(
                  endKf.easing && endKf.easing !== "Inherit",
                );
                let label = hasCustomEasing ? (endKf.easing as string) : "";
                if (!label) {
                  const variants = this.playbackController.getVariants();
                  const midPos = (startKf.position + endKf.position) / 2;
                  const seg = getAnimationSegment(
                    midPos,
                    keyframeTimes,
                    this.data.duration,
                    variants,
                  );
                  const targetVariant =
                    seg && seg.endIndex < keyframeTimes.length
                      ? variants[keyframeTimes[seg.endIndex].index]
                      : variants[variants.length - 1];
                  const spec = resolveVariantSpec(
                    targetVariant?.animation,
                    targetVariant?.name,
                  );
                  label = spec?.animation?.Smooth?.easing || "Linear";
                }
                const midPercent =
                  ((startKf.position + endKf.position) / 2) * 100;
                const pillClass = hasCustomEasing
                  ? "segment-easing-pill"
                  : "segment-easing-pill inherited";
                easingPills += `<span class="${pillClass}" style="left: ${midPercent}%">${label}</span>`;
              }
            }

            let specialUI = "";
            if (timeline.property.endsWith(".arc")) {
              specialUI = `<div class="arc-editor"></div>`;
            }

            return `
            <div class="timeline" data-timeline-id="${timeline.id}">
              <div class="timeline-track">
                <div class="keyframe-container">
                  <div class="track-rail"></div>
                  ${delayBars}
                  <div class="selection"></div>
                  ${easingPills}
                  ${keyframes
                    .map(
                      (keyframe) => `
                    <div class="keyframe ${keyframe.locked ? "locked" : ""} ${keyframe.isMissing ? "missing" : ""}" style="left: ${keyframe.position * 100}%" data-keyframe-id="${keyframe.id}"></div>
                  `,
                    )
                    .join("")}
                  ${specialUI}
                </div>
              </div>
            </div>
          `;
          })
          .join("")}
        ${node.children.length > 0 ? this.renderNodes(node.children) : ""}
      </div>
    `;
  }

  private updateSelection(timeline: HTMLElement): void {
    this.container.querySelectorAll(".keyframe.segment-endpoint").forEach((el) => {
      el.classList.remove("segment-endpoint");
    });
    if (!this.selectionRange) {
      return;
    }
    const selectionDiv = timeline.querySelector(".selection") as HTMLElement;
    const start = Math.min(this.selectionRange.start, this.selectionRange.end);
    const end = Math.max(this.selectionRange.start, this.selectionRange.end);
    if (selectionDiv) {
      selectionDiv.style.left = `${start * 100}%`;
      selectionDiv.style.width = `${(end - start) * 100}%`;
    }
    if (end - start > 0.0005 && !selectionDiv?.classList.contains("dragging")) {
      const timelineId = timeline.dataset.timelineId;
      const timelineData = timelineId ? this.findTimeline(timelineId) : null;
      if (timelineData) {
        for (const kf of timelineData.keyframes) {
          if (
            Math.abs(kf.position - start) < 0.002 ||
            Math.abs(kf.position - end) < 0.002
          ) {
            const el = timeline.querySelector(
              `[data-keyframe-id="${kf.id}"]`,
            );
            el?.classList.add("segment-endpoint");
          }
        }
      }
    }
  }

  private updateKeyframeSelections(): void {
    this.container.querySelectorAll(".keyframe").forEach((el) => {
      el.classList.remove("selected");
    });
    this.selectedKeyframeIds.forEach((id) => {
      const el = this.container.querySelector(`[data-keyframe-id="${id}"]`);
      if (el) {
        el.classList.add("selected");
      }
    });
  }

  /**
   * Toggles the visibility of a node in the grid (expands/collapses).
   * @param nodeId The ID of the node to toggle.
   * @param isCollapsed Whether the node should be collapsed.
   */
  public toggleNodeVisibility(nodeId: string, isCollapsed: boolean): void {
    const nodeElement = this.container.querySelector(
      `[data-node-id="${nodeId}"]`,
    );
    if (nodeElement) {
      if (isCollapsed) {
        nodeElement.classList.add("collapsed");
      } else {
        nodeElement.classList.remove("collapsed");
      }
    }
  }

  /**
   * Scrolls the grid to bring a specific node into view.
   * @param nodeId The ID of the node to scroll to.
   */
  public scrollToNode(nodeId: string): void {
    const nodeElement = this.container.querySelector(
      `[data-node-id="${nodeId}"]`,
    );
    if (nodeElement) {
      nodeElement.scrollIntoView({ behavior: "smooth" });
    }
  }

  /**
   * Cleans up event listeners and DOM elements.
   */
  public destroy(): void {
    this.hideDragTooltip();
    this.container.removeEventListener("click", this.clickHandler);
    this.container.removeEventListener("mousedown", this.mouseDownHandler);
    this.container.removeEventListener("mousemove", this.mouseMoveHandler);
    this.container.removeEventListener("mouseup", this.mouseUpHandler);
    this.container.removeEventListener("dblclick", this.dblClickHandler);
    this.container.removeEventListener("contextmenu", this.contextMenuHandler);
    this.container.innerHTML = "";
  }
}
