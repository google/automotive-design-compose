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

// The Transitions and Motion tabs, against the real markup of src/ui.html.

import * as fs from "fs";
import * as path from "path";

import { countMotionIssues, MotionIssue } from "../../src/plugin/motion_issues";
import { isPluginTab } from "../../src/plugin/plugin_tabs";
import { TabBar } from "../../src/ui/TabBar";

const UI_HTML = fs.readFileSync(
  path.join(__dirname, "..", "..", "src", "ui.html"),
  "utf-8",
);

function el(id: string): HTMLElement {
  return document.getElementById(id)!;
}

function press(id: string, key: string): KeyboardEvent {
  const event = new KeyboardEvent("keydown", {
    key,
    bubbles: true,
    cancelable: true,
  });
  el(id).dispatchEvent(event);
  return event;
}

function issue(severity: MotionIssue["severity"]): MotionIssue {
  return { severity, code: "stale", message: "m" };
}

/** What a tab and its panel look like to the designer and to assistive technology. */
function tabState(name: "transitions" | "motion") {
  const tab = el(`tab-${name}`);
  return {
    selected: tab.getAttribute("aria-selected"),
    tabIndex: tab.tabIndex,
    panelHidden: el(`panel-${name}`).hidden,
  };
}

describe("TabBar", () => {
  let tabBar: TabBar;
  let changes: unknown[];

  beforeEach(() => {
    document.documentElement.innerHTML = UI_HTML;
    tabBar = new TabBar();
    changes = [];
    tabBar.on("change", (tab) => changes.push(tab));
  });

  it("links every tab to its panel", () => {
    for (const name of ["transitions", "motion"]) {
      const tab = el(`tab-${name}`);
      const panel = el(`panel-${name}`);

      expect(tab.getAttribute("role")).toBe("tab");
      expect(tab.parentElement!.getAttribute("role")).toBe("tablist");
      expect(tab.getAttribute("aria-controls")).toBe(panel.id);
      expect(panel.getAttribute("role")).toBe("tabpanel");
      expect(panel.getAttribute("aria-labelledby")).toBe(tab.id);
    }
  });

  it("starts on the Transitions tab", () => {
    expect(tabBar.getActive()).toBe("transitions");
    expect(tabState("transitions")).toEqual({
      selected: "true",
      tabIndex: 0,
      panelHidden: false,
    });
    expect(tabState("motion")).toEqual({
      selected: "false",
      tabIndex: -1,
      panelHidden: true,
    });
  });

  it("keeps the transition editor and the Motion controls in their own panels", () => {
    const transitions = el("panel-transitions");
    const motion = el("panel-motion");
    const motionActions = el("tab-bar-motion-actions");

    for (const id of [
      "play-button",
      "keyframe-select",
      "timeline-container",
      "editor",
    ]) {
      expect(transitions.contains(el(id))).toBe(true);
    }
    for (const id of [
      "import-motion-button",
      "check-motion-button",
      "motion-issues-button",
      "motion-issues-panel",
    ]) {
      expect(motionActions.contains(el(id))).toBe(true);
      expect(transitions.contains(el(id))).toBe(false);
    }
    expect(motion.contains(el("motion-status"))).toBe(true);
    expect(transitions.contains(el("motion-status"))).toBe(false);
    expect(motionActions.hidden).toBe(true);
  });

  it("shows the Motion panel when the Motion tab is clicked", () => {
    el("tab-motion").click();

    expect(tabBar.getActive()).toBe("motion");
    expect(tabState("motion")).toEqual({
      selected: "true",
      tabIndex: 0,
      panelHidden: false,
    });
    expect(tabState("transitions")).toEqual({
      selected: "false",
      tabIndex: -1,
      panelHidden: true,
    });
    expect(changes).toEqual(["motion"]);
  });

  it("does not report a click on the tab that is already shown", () => {
    el("tab-transitions").click();

    expect(changes).toEqual([]);
  });

  it("selects a tab from code without an event when asked to be silent", () => {
    tabBar.select("motion", { silent: true });

    expect(tabBar.getActive()).toBe("motion");
    expect(el("panel-motion").hidden).toBe(false);
    expect(changes).toEqual([]);
  });

  it.each([[undefined], [null], ["settings"], [1]])(
    "ignores the unknown tab %p",
    (tab) => {
      tabBar.select(tab);

      expect(tabBar.getActive()).toBe("transitions");
      expect(changes).toEqual([]);
    },
  );

  it.each([
    ["tab-transitions", "ArrowRight", "motion"],
    ["tab-motion", "ArrowRight", "transitions"],
    ["tab-transitions", "ArrowLeft", "motion"],
    ["tab-motion", "ArrowLeft", "transitions"],
    ["tab-motion", "Home", "transitions"],
    ["tab-transitions", "End", "motion"],
  ])("moves from %s with %s to the %s tab and focuses it", (from, key, to) => {
    tabBar.select(from === "tab-motion" ? "motion" : "transitions", {
      silent: true,
    });

    const event = press(from, key);

    expect(tabBar.getActive()).toBe(to);
    expect(document.activeElement).toBe(el(`tab-${to}`));
    expect(event.defaultPrevented).toBe(true);
  });

  it("leaves other keys alone", () => {
    const event = press("tab-transitions", "a");

    expect(tabBar.getActive()).toBe("transitions");
    expect(event.defaultPrevented).toBe(false);
  });

  it("hides the badge of the Motion tab while there are no issues", () => {
    tabBar.setMotionIssueCounts(countMotionIssues([]));

    expect(el("tab-motion-badge").hidden).toBe(true);
    expect(el("tab-motion").getAttribute("aria-label")).toBe("Motion");
  });

  it("shows the number and the worst severity of the Motion issues on the tab", () => {
    tabBar.setMotionIssueCounts(
      countMotionIssues([issue("warning"), issue("error"), issue("warning")]),
    );

    const badge = el("tab-motion-badge");
    expect(badge.hidden).toBe(false);
    expect(badge.textContent).toBe("3");
    expect(badge.dataset.level).toBe("error");
    expect(badge.title).toBe("Motion issues: 1 error, 2 warnings");
    expect(el("tab-motion").getAttribute("aria-label")).toBe(
      "Motion, 1 error, 2 warnings",
    );

    tabBar.setMotionIssueCounts(countMotionIssues([issue("warning")]));

    expect(badge.textContent).toBe("1");
    expect(badge.dataset.level).toBe("warning");
  });
});

describe("isPluginTab", () => {
  it.each([
    ["transitions", true],
    ["motion", true],
    ["Motion", false],
    ["", false],
    [undefined, false],
    [{}, false],
  ])("%p -> %p", (value, expected) => {
    expect(isPluginTab(value)).toBe(expected);
  });
});
