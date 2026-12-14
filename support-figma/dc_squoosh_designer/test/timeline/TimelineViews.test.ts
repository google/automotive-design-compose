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

import { EventEmitter } from "../../src/timeline/EventEmitter";
import { NodeTreeView } from "../../src/timeline/NodeTreeView";
import { PlaybackController } from "../../src/timeline/PlaybackController";
import { TimelineGridView } from "../../src/timeline/TimelineGridView";
import { TimelineHeaderView } from "../../src/timeline/TimelineHeaderView";
import { AnimationData, Node } from "../../src/timeline/types";

jest.mock("../../src/timeline/PlaybackController");

function sampleNodes(): Node[] {
  return [
    {
      id: "__ROOT__",
      figmaId: "1:1",
      name: "Gear=P → Gear=D",
      timelines: [
        {
          id: "variant-change",
          property: "variant-change",
          keyframes: [
            { id: "vc-0", position: 0, value: 0, locked: true },
            { id: "vc-1", position: 1, value: 1, locked: true },
          ],
        },
      ],
      children: [
        {
          id: "Pill",
          figmaId: "1:2",
          name: "Pill",
          timelines: [
            {
              id: "Pill-x",
              property: "x",
              keyframes: [
                { id: "px-0", position: 0, value: 0, locked: true },
                { id: "px-1", position: 1, value: 100, locked: true },
              ],
            },
          ],
          children: [],
        },
      ],
    },
  ];
}

describe("Timeline views selection sync and ruler alignment", () => {
  afterEach(() => {
    document.body.innerHTML = "";
    jest.restoreAllMocks();
  });

  it("NodeTreeView highlights selected timeline, preserves it across setData, and clears on null", () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const emitter = new EventEmitter();
    const tree = new NodeTreeView(container, sampleNodes(), emitter);

    tree.setSelectedTimeline("Pill-x");
    expect(
      container
        .querySelector('li.property[data-timeline-id="Pill-x"]')!
        .classList.contains("selected"),
    ).toBe(true);

    // Re-rendering via setData preserves the active selection highlight.
    tree.setData(sampleNodes());
    expect(
      container
        .querySelector('li.property[data-timeline-id="Pill-x"]')!
        .classList.contains("selected"),
    ).toBe(true);

    tree.setSelectedTimeline(null);
    expect(container.querySelectorAll("li.property.selected")).toHaveLength(0);
    tree.destroy();
  });

  it("TimelineGridView emits timeline:selected on normal track mousedown+click and clears on clearAllSelections", () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const emitter = new EventEmitter();
    const MockPlayback = PlaybackController as jest.MockedClass<
      typeof PlaybackController
    >;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const playback = new MockPlayback({} as any);
    playback.getKeyframeTimes = jest.fn().mockReturnValue([]);
    playback.getVariants = jest.fn().mockReturnValue([]);

    const data: AnimationData = { nodes: sampleNodes(), duration: 0.5 };
    const grid = new TimelineGridView(container, data, emitter, playback);

    const selectedEvents: Array<string | null> = [];
    emitter.on("timeline:selected", (...args: unknown[]) => {
      selectedEvents.push((args[0] as string | null) ?? null);
    });

    const timelineEl = container.querySelector(
      '.timeline[data-timeline-id="Pill-x"]',
    ) as HTMLElement;
    const kfContainer = timelineEl.querySelector(
      ".keyframe-container",
    ) as HTMLElement;
    kfContainer.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    kfContainer.dispatchEvent(new MouseEvent("click", { bubbles: true }));

    expect(timelineEl.classList.contains("selected")).toBe(true);
    expect(selectedEvents[selectedEvents.length - 1]).toBe("Pill-x");

    grid.clearAllSelections();
    expect(timelineEl.classList.contains("selected")).toBe(false);
    expect(selectedEvents[selectedEvents.length - 1]).toBeNull();
    grid.destroy();
  });

  it("TimelineHeaderView keeps .ruler-track inset separate from .ruler scrollbar padding across zoom levels", () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const emitter = new EventEmitter();
    const header = new TimelineHeaderView(container, emitter, 1.0);

    header.setScrollbarWidth(12);
    header.setZoom(2);

    const ruler = container.querySelector(".ruler") as HTMLElement;
    const rulerTrack = container.querySelector(".ruler-track") as HTMLElement;
    const ticks = container.querySelectorAll(".ruler-ticks .marker");

    expect(ruler.style.paddingRight).toBe("12px");
    expect(rulerTrack.style.width).toBe("200%");
    expect(ticks.length).toBeGreaterThanOrEqual(5);
    expect((ticks[0] as HTMLElement).style.left).toBe("0%");
    expect((ticks[ticks.length - 1] as HTMLElement).style.left).toBe("100%");

    header.destroy();
  });
});
