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

import { Node, Timeline } from "./types";
import { EventEmitter } from "./EventEmitter";
import { getPropertyMeta } from "../ui/properties/PropertyValueUI";

export const SUPPORTED_CUSTOM_PROPERTIES: readonly string[] = [
  "x",
  "y",
  "rotation",
  "opacity",
  "width",
  "height",
  "visible",
  "cornerRadius",
  "topLeftRadius",
  "topRightRadius",
  "bottomLeftRadius",
  "bottomRightRadius",
  "strokeWeight",
  "strokeTopWeight",
  "strokeRightWeight",
  "strokeBottomWeight",
  "strokeLeftWeight",
  "arcData",
  "fills.0.solid",
  "fills.0.solid.opacity",
  "fills.0.gradient.stops",
  "fills.0.gradient.opacity",
  "fills.0.gradient.positions",
  "strokes.0.solid",
  "strokes.0.opacity",
  "fontSize",
  "fontWeight",
  "letterSpacing",
  "textColor",
  "textShadow",
  "boxShadow",
];

const SUPPORTED_PROPERTY_SET = new Set<string>(SUPPORTED_CUSTOM_PROPERTIES);

export function isSupportedCustomProperty(name: string): boolean {
  return SUPPORTED_PROPERTY_SET.has(name);
}

const LOCK_ICON_SVG =
  '<svg class="property-lock-icon" width="10" height="10" viewBox="0 0 12 12" fill="none" aria-hidden="true">' +
  '<rect x="2.5" y="5.5" width="7" height="5" rx="1" stroke="currentColor" stroke-width="1.2"/>' +
  '<path d="M4 5.5V4a2 2 0 1 1 4 0v1.5" stroke="currentColor" stroke-width="1.2"/>' +
  "</svg>";

function getPropertyIconSvg(property: string): string {
  const p = property || "";
  if (p === "x" || p === "width") {
    return (
      '<svg class="property-icon" width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">' +
      '<path d="M2 2.5v7M10 2.5v7M3.5 6h5M4.8 4.4 3.2 6l1.6 1.6M7.2 4.4 8.8 6 7.2 7.6" stroke="currentColor" stroke-width="1.1" stroke-linecap="round" stroke-linejoin="round"/>' +
      "</svg>"
    );
  }
  if (p === "y" || p === "height") {
    return (
      '<svg class="property-icon" width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">' +
      '<path d="M2.5 2h7M2.5 10h7M6 3.5v5M4.4 4.8 6 3.2l1.6 1.6M4.4 7.2 6 8.8l1.6-1.6" stroke="currentColor" stroke-width="1.1" stroke-linecap="round" stroke-linejoin="round"/>' +
      "</svg>"
    );
  }
  if (p === "rotation") {
    return (
      '<svg class="property-icon" width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">' +
      '<path d="M9.6 6A3.6 3.6 0 1 1 8.5 3.4M8.7 1.7v2h-2" stroke="currentColor" stroke-width="1.15" stroke-linecap="round" stroke-linejoin="round"/>' +
      "</svg>"
    );
  }
  if (p === "opacity" || p.endsWith(".opacity")) {
    return (
      '<svg class="property-icon" width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">' +
      '<circle cx="6" cy="6" r="4.2" stroke="currentColor" stroke-width="1.15"/>' +
      '<path d="M6 1.8a4.2 4.2 0 0 0 0 8.4V1.8Z" fill="currentColor" opacity="0.65"/>' +
      "</svg>"
    );
  }
  if (
    p.startsWith("fills.") ||
    p.startsWith("strokes.") ||
    p === "textColor" ||
    p.toLowerCase().includes("color")
  ) {
    return (
      '<svg class="property-icon" width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">' +
      '<path d="m7.7 2.1 2.2 2.2a.8.8 0 0 1 0 1.1L8.8 6.5 5.5 3.2l1.1-1.1a.8.8 0 0 1 1.1 0ZM6.2 3.9 2.4 7.7 2 10l2.3-.4 3.8-3.8" stroke="currentColor" stroke-width="1.1" stroke-linecap="round" stroke-linejoin="round"/>' +
      "</svg>"
    );
  }
  if (p === "cornerRadius" || p.endsWith("Radius")) {
    return (
      '<svg class="property-icon" width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">' +
      '<path d="M2.5 9.5V5.8A3.3 3.3 0 0 1 5.8 2.5h3.7" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/>' +
      "</svg>"
    );
  }
  if (p.startsWith("font") || p === "letterSpacing") {
    return (
      '<svg class="property-icon" width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">' +
      '<path d="M2.5 3h7M6 3v6.5M4.4 9.5h3.2" stroke="currentColor" stroke-width="1.15" stroke-linecap="round"/>' +
      "</svg>"
    );
  }
  if (p === "arcData") {
    return (
      '<svg class="property-icon" width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">' +
      '<path d="M6 2a4 4 0 1 1-4 4h4V2Z" stroke="currentColor" stroke-width="1.15" stroke-linejoin="round"/>' +
      "</svg>"
    );
  }
  if (p === "visible") {
    return (
      '<svg class="property-icon" width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">' +
      '<path d="M1.6 6S3.3 3 6 3s4.4 3 4.4 3-1.7 3-4.4 3S1.6 6 1.6 6Z" stroke="currentColor" stroke-width="1.1"/>' +
      '<circle cx="6" cy="6" r="1.2" fill="currentColor"/>' +
      "</svg>"
    );
  }
  if (p.endsWith("Shadow")) {
    return (
      '<svg class="property-icon" width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">' +
      '<rect x="2" y="2" width="5.5" height="5.5" rx="1" stroke="currentColor" stroke-width="1.1"/>' +
      '<path d="M5.5 9.5H9a1 1 0 0 0 1-1V5" stroke="currentColor" stroke-width="1.1" stroke-linecap="round"/>' +
      "</svg>"
    );
  }
  if (p.startsWith("stroke") && p.includes("Weight")) {
    return (
      '<svg class="property-icon" width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">' +
      '<path d="M2 3.2h8M2 6h8M2 9h8" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/>' +
      "</svg>"
    );
  }
  return (
    '<svg class="property-icon" width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">' +
    '<path d="M6 2.3 9.7 6 6 9.7 2.3 6 6 2.3Z" stroke="currentColor" stroke-width="1.1" stroke-linejoin="round"/>' +
    "</svg>"
  );
}

function getNodeTypeIconSvg(nodeType?: string): string {
  switch (nodeType) {
    case "COMPONENT":
    case "COMPONENT_SET":
    case "INSTANCE":
      return (
        '<svg class="node-type-icon is-component" width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">' +
        '<path d="M6 1.2 10.8 6 6 10.8 1.2 6 6 1.2Z" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/>' +
        "</svg>"
      );
    case "TEXT":
      return (
        '<svg class="node-type-icon" width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">' +
        '<path d="M2.5 3h7M6 3v6.5M4.5 9.5h3" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/>' +
        "</svg>"
      );
    case "ELLIPSE":
      return (
        '<svg class="node-type-icon" width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">' +
        '<circle cx="6" cy="6" r="4" stroke="currentColor" stroke-width="1.2"/>' +
        "</svg>"
      );
    case "FRAME":
    case "GROUP":
      return (
        '<svg class="node-type-icon" width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">' +
        '<path d="M4 1.5v9M8 1.5v9M1.5 4h9M1.5 8h9" stroke="currentColor" stroke-width="1.1" stroke-linecap="round"/>' +
        "</svg>"
      );
    default:
      return (
        '<svg class="node-type-icon" width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">' +
        '<rect x="2.2" y="2.2" width="7.6" height="7.6" rx="1.4" stroke="currentColor" stroke-width="1.2"/>' +
        "</svg>"
      );
  }
}

/**
 * Renders and manages the tree view of animation nodes (layers).
 * Allows expanding/collapsing nodes, adding new property timelines, and selecting nodes.
 */
export class NodeTreeView {
  private container: HTMLElement;
  private nodes: Node[];
  private eventEmitter: EventEmitter;
  private selectedNodeId: string | null = null;
  private selectedTimelineId: string | null = null;
  private editingTimelineId: string | null = null;
  private editingPreviousProperty: string | null = null;
  private activeDropdown: HTMLElement | null = null;
  private activeDropdownOptions: string[] = [];
  private activeDropdownIndex = 0;
  private clickHandler: (event: MouseEvent) => void;
  private blurHandler: (event: FocusEvent) => void;
  private keydownHandler: (event: KeyboardEvent) => void;
  private inputHandler: (event: Event) => void;
  private documentMouseDownHandler: (event: MouseEvent) => void;

  constructor(
    container: HTMLElement,
    nodes: Node[],
    eventEmitter: EventEmitter,
  ) {
    this.container = container;
    this.nodes = nodes;
    this.eventEmitter = eventEmitter;
    this.clickHandler = this.handleClick.bind(this);
    this.blurHandler = this.handleBlur.bind(this);
    this.keydownHandler = this.handleKeydown.bind(this);
    this.inputHandler = this.handleInput.bind(this);
    this.documentMouseDownHandler = this.handleDocumentMouseDown.bind(this);
    this.render();
    this.addEventListeners();
  }

  private addEventListeners(): void {
    this.container.addEventListener("click", this.clickHandler);
    this.container.addEventListener("blur", this.blurHandler, true);
    this.container.addEventListener("keydown", this.keydownHandler, true);
    this.container.addEventListener("input", this.inputHandler, true);
    document.addEventListener("mousedown", this.documentMouseDownHandler, true);
  }

  private handleDocumentMouseDown(event: MouseEvent): void {
    if (!this.editingTimelineId) return;
    const target = event.target as HTMLElement | null;
    if (!target) return;
    if (
      this.activeDropdown?.contains(target) ||
      target.closest(".property-picker-input")
    ) {
      return;
    }
    this.cancelOrCleanupEditing();
  }

  private handleBlur(event: FocusEvent): void {
    const target = event.target as HTMLElement;
    if (!target.classList.contains("property-picker-input")) return;
    // Defer slightly so a click on a dropdown option runs first via mousedown.
    setTimeout(() => {
      if (!this.editingTimelineId) return;
      const active = document.activeElement;
      if (
        active &&
        (this.activeDropdown?.contains(active) ||
          active.classList.contains("property-picker-input"))
      ) {
        return;
      }
      this.cancelOrCleanupEditing();
    }, 0);
  }

  private handleInput(event: Event): void {
    const target = event.target as HTMLInputElement;
    if (!target.classList.contains("property-picker-input")) return;
    this.openPropertyDropdown(target, target.value);
  }

  private handleKeydown(event: KeyboardEvent): void {
    const target = event.target as HTMLInputElement;
    if (!target.classList.contains("property-picker-input")) return;

    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (!this.activeDropdown) {
        this.openPropertyDropdown(target, target.value);
      } else if (this.activeDropdownOptions.length > 0) {
        this.activeDropdownIndex =
          (this.activeDropdownIndex + 1) % this.activeDropdownOptions.length;
        this.updateDropdownHighlight();
      }
      return;
    }

    if (event.key === "ArrowUp") {
      event.preventDefault();
      if (this.activeDropdown && this.activeDropdownOptions.length > 0) {
        this.activeDropdownIndex =
          (this.activeDropdownIndex - 1 + this.activeDropdownOptions.length) %
          this.activeDropdownOptions.length;
        this.updateDropdownHighlight();
      }
      return;
    }

    if (event.key === "Escape") {
      event.preventDefault();
      this.cancelOrCleanupEditing();
      return;
    }

    if (event.key === "Enter") {
      event.preventDefault();
      const typed = target.value.trim();
      const typedLower = typed.toLowerCase();
      const chosen =
        this.activeDropdownOptions.includes(typed)
          ? typed
          : this.activeDropdownOptions.find(
              (p) =>
                p.toLowerCase() === typedLower ||
                getPropertyMeta(p).title.toLowerCase() === typedLower,
            ) ?? this.activeDropdownOptions[this.activeDropdownIndex];
      if (chosen) {
        this.commitTimelineProperty(chosen);
      } else {
        this.cancelOrCleanupEditing();
      }
    }
  }

  private findTimelineAndNode(
    timelineId: string,
  ): { node: Node; timeline: Timeline } | null {
    const search = (
      nodes: Node[],
    ): { node: Node; timeline: Timeline } | null => {
      for (const node of nodes) {
        const timeline = node.timelines.find((t) => t.id === timelineId);
        if (timeline) return { node, timeline };
        const found = search(node.children);
        if (found) return found;
      }
      return null;
    };
    return search(this.nodes);
  }

  private getAvailablePropertiesForNode(
    node: Node,
    excludeTimelineId?: string,
  ): string[] {
    const used = new Set<string>();
    for (const t of node.timelines) {
      if (t.id !== excludeTimelineId && t.property !== "New Property") {
        used.add(t.property);
      }
    }
    return SUPPORTED_CUSTOM_PROPERTIES.filter((prop) => !used.has(prop));
  }

  private closePropertyDropdown(): void {
    if (this.activeDropdown) {
      this.activeDropdown.remove();
      this.activeDropdown = null;
    }
    this.activeDropdownOptions = [];
    this.activeDropdownIndex = 0;
  }

  private openPropertyDropdown(input: HTMLInputElement, filterText = ""): void {
    if (!this.editingTimelineId) return;
    const found = this.findTimelineAndNode(this.editingTimelineId);
    if (!found) return;

    const available = this.getAvailablePropertiesForNode(
      found.node,
      this.editingTimelineId,
    );
    const query = filterText.trim().toLowerCase();
    const filtered =
      query && query !== "new property"
        ? available.filter(
            (p) =>
              p.toLowerCase().includes(query) ||
              getPropertyMeta(p).title.toLowerCase().includes(query),
          )
        : available;

    this.closePropertyDropdown();
    this.activeDropdownOptions = filtered;
    this.activeDropdownIndex = 0;

    const menu = document.createElement("div");
    menu.className = "property-picker-menu";
    menu.setAttribute("role", "listbox");

    if (filtered.length === 0) {
      const empty = document.createElement("div");
      empty.className = "property-picker-empty";
      empty.textContent = "No matching properties";
      menu.appendChild(empty);
    } else {
      filtered.forEach((prop, idx) => {
        const meta = getPropertyMeta(prop);
        const item = document.createElement("div");
        item.className =
          "property-picker-option" + (idx === 0 ? " active" : "");
        item.dataset.property = prop;
        item.setAttribute("role", "option");
        item.setAttribute("aria-selected", idx === 0 ? "true" : "false");
        item.title = meta.title !== prop ? `${meta.title} (${prop})` : prop;
        const iconWrap = document.createElement("span");
        iconWrap.className = "property-picker-icon-wrap";
        iconWrap.innerHTML = getPropertyIconSvg(prop);
        item.appendChild(iconWrap);
        const label = document.createElement("span");
        label.className = "property-picker-label";
        label.textContent = meta.title;
        item.appendChild(label);
        if (meta.title.toLowerCase() !== prop.toLowerCase()) {
          const key = document.createElement("span");
          key.className = "property-picker-key";
          key.textContent = prop;
          item.appendChild(key);
        }
        item.addEventListener("mousedown", (e) => {
          e.preventDefault();
          e.stopPropagation();
          this.commitTimelineProperty(prop);
        });
        item.addEventListener("mouseenter", () => {
          this.activeDropdownIndex = idx;
          this.updateDropdownHighlight();
        });
        menu.appendChild(item);
      });
    }

    document.body.appendChild(menu);
    const rect = input.getBoundingClientRect();
    const menuWidth = Math.max(rect.width, 224);
    const maxHeight = 236;
    const spaceBelow = window.innerHeight - rect.bottom - 8;
    const openUpward = spaceBelow < 120 && rect.top > spaceBelow;
    const clampedLeft = Math.max(
      4,
      Math.min(rect.left, window.innerWidth - menuWidth - 8),
    );

    menu.style.left = `${clampedLeft}px`;
    menu.style.width = `${menuWidth}px`;
    if (openUpward) {
      menu.style.bottom = `${window.innerHeight - rect.top + 4}px`;
      menu.style.maxHeight = `${Math.min(maxHeight, rect.top - 8)}px`;
    } else {
      menu.style.top = `${rect.bottom + 4}px`;
      menu.style.maxHeight = `${Math.min(maxHeight, Math.max(80, spaceBelow))}px`;
    }

    this.activeDropdown = menu;
  }

  private updateDropdownHighlight(): void {
    if (!this.activeDropdown) return;
    const items = this.activeDropdown.querySelectorAll(
      ".property-picker-option",
    );
    items.forEach((item, idx) => {
      const isActive = idx === this.activeDropdownIndex;
      item.classList.toggle("active", isActive);
      item.setAttribute("aria-selected", isActive ? "true" : "false");
      if (isActive && typeof item.scrollIntoView === "function") {
        item.scrollIntoView({ block: "nearest" });
      }
    });
  }

  private commitTimelineProperty(propertyName: string): void {
    const timelineId = this.editingTimelineId;
    if (!timelineId) return;
    const found = this.findTimelineAndNode(timelineId);
    const available = found
      ? this.getAvailablePropertiesForNode(found.node, timelineId)
      : [];

    this.closePropertyDropdown();
    this.editingTimelineId = null;
    this.editingPreviousProperty = null;

    if (!isSupportedCustomProperty(propertyName) || !available.includes(propertyName)) {
      if (found && !isSupportedCustomProperty(found.timeline.property)) {
        this.eventEmitter.emit("timeline:delete", timelineId);
      } else {
        this.render();
      }
      return;
    }

    if (found && found.timeline.property === propertyName) {
      this.render();
      return;
    }

    this.eventEmitter.emit("timeline:rename", timelineId, propertyName);
  }

  private cancelOrCleanupEditing(): void {
    const timelineId = this.editingTimelineId;
    const prevProp = this.editingPreviousProperty;
    this.closePropertyDropdown();
    this.editingTimelineId = null;
    this.editingPreviousProperty = null;

    if (!timelineId) return;
    const found = this.findTimelineAndNode(timelineId);
    if (
      found &&
      (!prevProp ||
        prevProp === "New Property" ||
        !isSupportedCustomProperty(found.timeline.property))
    ) {
      this.eventEmitter.emit("timeline:delete", timelineId);
    } else {
      this.render();
    }
  }

  private handleClick(event: MouseEvent): void {
    const target = event.target as HTMLElement;
    if (target.closest(".property-picker-input")) {
      const input = target.closest(".property-picker-input") as HTMLInputElement;
      if (!this.activeDropdown) {
        this.openPropertyDropdown(input, input.value);
      }
      return;
    }

    const nodeElement = target.closest("li");
    if (!nodeElement) {
      return;
    }
    const nodeId = nodeElement.dataset.nodeId;

    if (target.classList.contains("delete-timeline")) {
      const timelineLi = target.closest("li.property") as HTMLElement;
      if (timelineLi && timelineLi.dataset.timelineId) {
        const timelineId = timelineLi.dataset.timelineId;
        this.closePropertyDropdown();
        if (this.editingTimelineId === timelineId) {
          this.editingTimelineId = null;
          this.editingPreviousProperty = null;
        }
        this.eventEmitter.emit("timeline:delete", timelineId);
      }
      return;
    }

    if (target.closest(".edit-timeline")) {
      const timelineLi = target.closest("li.property") as HTMLElement;
      const timelineId = timelineLi?.dataset.timelineId;
      if (timelineId && timelineLi.classList.contains("custom-property")) {
        this.setEditingTimeline(timelineId);
      }
      return;
    }

    if (target.classList.contains("add-timeline")) {
      if (nodeId) {
        const node = this.findNodeById(nodeId);
        if (node && this.getAvailablePropertiesForNode(node).length > 0) {
          this.eventEmitter.emit("timeline:add", nodeId, "New Property");
        }
      }
      return;
    }

    const propertyLi = target.closest("li.property") as HTMLElement | null;
    if (propertyLi && propertyLi.dataset.timelineId) {
      const timelineId = propertyLi.dataset.timelineId;
      if (
        propertyLi.classList.contains("custom-property") &&
        this.selectedTimelineId === timelineId &&
        target.closest(".property-label")
      ) {
        this.setEditingTimeline(timelineId);
        return;
      }
      this.eventEmitter.emit("timeline:select-from-tree", timelineId);
      return;
    }

    const nodeNameEl = target.closest(".node-name");
    if (nodeNameEl && !target.closest(".add-timeline")) {
      const liElement = nodeNameEl.closest("li");
      if (liElement && liElement.classList.contains("has-children")) {
        liElement.classList.toggle("collapsed");
        if (nodeId) {
          this.eventEmitter.emit(
            "node:toggle",
            nodeId,
            liElement.classList.contains("collapsed"),
          );
        }
      }
    }

    if (nodeId && this.selectedNodeId !== nodeId) {
      if (this.selectedNodeId) {
        const prevSelected = this.container.querySelector(
          `[data-node-id="${this.selectedNodeId}"]`,
        );
        if (prevSelected) {
          prevSelected.classList.remove("selected");
        }
      }
      nodeElement.classList.add("selected");
      this.selectedNodeId = nodeId;
      this.eventEmitter.emit("node:select", this.findNodeById(nodeId));
    }
  }

  /**
   * Focuses the property selector and immediately opens the dropdown of valid unused properties.
   * @param timelineId The ID of the timeline to edit.
   */
  public setEditingTimeline(timelineId: string): void {
    const found = this.findTimelineAndNode(timelineId);
    if (!found || !found.timeline.isCustom) return;
    this.editingTimelineId = timelineId;
    this.editingPreviousProperty = found.timeline.property;
    this.render();
    const input = this.container.querySelector(
      `[data-timeline-id="${timelineId}"] input.property-picker-input`,
    ) as HTMLInputElement | null;
    if (input) {
      input.focus();
      input.select();
      this.openPropertyDropdown(
        input,
        found.timeline.property === "New Property" ? "" : "",
      );
    }
  }

  /**
   * Updates the displayed name of the root node in the tree.
   * @param name The new root node name.
   */
  public updateRootNodeName(name: string): void {
    if (this.nodes.length > 0) {
      this.nodes[0].name = name;
      const rootLi = this.container.querySelector(
        'li[data-node-id="__ROOT__"]',
      );
      if (rootLi) {
        const nameText = rootLi.querySelector(".node-name-text");
        if (nameText) {
          nameText.textContent = name;
          nameText.setAttribute("title", name);
        } else {
          const nodeNameSpan = rootLi.querySelector(".node-name");
          if (nodeNameSpan) {
            const arrow = nodeNameSpan.querySelector(".toggle-arrow");
            nodeNameSpan.textContent = ` ${name}`;
            if (arrow) {
              nodeNameSpan.prepend(arrow);
            }
          }
        }
      }
    }
  }

  /** Highlights the matching property row in the left layer tree. */
  public setSelectedTimeline(timelineId: string | null): void {
    this.selectedTimelineId = timelineId;
    this.applySelectedTimelineHighlight();
  }

  private applySelectedTimelineHighlight(): void {
    this.container.querySelectorAll("li.property.selected").forEach((el) => {
      el.classList.remove("selected");
    });
    if (this.selectedTimelineId) {
      const target = this.container.querySelector(
        `li.property[data-timeline-id="${this.selectedTimelineId}"]`,
      );
      if (target) {
        target.classList.add("selected");
      }
    }
  }

  /**
   * Updates the node data and re-renders the tree.
   * @param nodes The new list of nodes.
   */
  public setData(nodes: Node[]): void {
    this.closePropertyDropdown();
    this.nodes = nodes;
    this.render();
  }

  /**
   * Cleans up event listeners and DOM elements.
   */
  public destroy(): void {
    this.closePropertyDropdown();
    this.container.removeEventListener("click", this.clickHandler);
    this.container.removeEventListener("blur", this.blurHandler, true);
    this.container.removeEventListener("keydown", this.keydownHandler, true);
    this.container.removeEventListener("input", this.inputHandler, true);
    document.removeEventListener(
      "mousedown",
      this.documentMouseDownHandler,
      true,
    );
    this.container.innerHTML = "";
  }

  private findNodeById(nodeId: string): Node | null {
    const find = (nodes: Node[]): Node | null => {
      for (const node of nodes) {
        if (node.id === nodeId) {
          return node;
        }
        const found = find(node.children);
        if (found) {
          return found;
        }
      }
      return null;
    };
    return find(this.nodes);
  }

  private render(): void {
    this.container.innerHTML = this.renderNodes(this.nodes);
    this.applySelectedTimelineHighlight();
  }

  private renderNodes(nodes: Node[]): string {
    return `
      <ul>
        ${nodes.map((node) => this.renderNode(node)).join("")}
      </ul>
    `;
  }

  private renderNode(node: Node): string {
    const hasChildren = node.children.length > 0;
    const hasTimelines = node.timelines.length > 0;
    const hasAvailableProps = this.getAvailablePropertiesForNode(node).length > 0;
    return `
      <li class="${hasChildren || hasTimelines ? "has-children" : ""}" data-node-id="${node.id}">
        <span class="node-name">
          ${hasChildren || hasTimelines ? '<span class="toggle-arrow"></span>' : ""}
          ${getNodeTypeIconSvg(node.nodeType)}
          <span class="node-name-text" title="${node.name}">${node.name}</span>
          <button class="add-timeline" ${hasAvailableProps ? "" : "disabled"} title="${hasAvailableProps ? "Add custom property track" : "All supported properties added"}">+</button>
        </span>
        ${
          hasTimelines
            ? `
          <ul>
            ${node.timelines
              .map((timeline) => {
                const isCustom = Boolean(timeline.isCustom);
                const isEditing = this.editingTimelineId === timeline.id;
                const rowClass = isCustom
                  ? "property custom-property"
                  : "property auto-property";
                const title = isCustom
                  ? "Custom property track (click chevron or click again to change property)"
                  : "Auto-tracked from variant diff (cannot be renamed or deleted)";
                return `
              <li class="${rowClass}" data-timeline-id="${timeline.id}" title="${title}">
                ${
                  isEditing
                    ? `<input type="text" class="property-picker-input" value="${timeline.property === "New Property" ? "" : timeline.property}" placeholder="Select property..." autocomplete="off" />`
                    : `${getPropertyIconSvg(timeline.property)}<span class="property-label">${timeline.property}</span>`
                }
                ${
                  isCustom
                    ? `${isEditing ? "" : '<button class="edit-timeline" title="Change property" aria-label="Change property">▾</button>'}<button class="delete-timeline" title="Remove custom track" aria-label="Remove custom track">-</button>`
                    : `<span class="property-auto-badge" title="Auto-tracked from variant diff">${LOCK_ICON_SVG}</span>`
                }
              </li>
            `;
              })
              .join("")}
          </ul>
        `
            : ""
        }
        ${hasChildren ? this.renderNodes(node.children) : ""}
      </li>
    `;
  }
}
