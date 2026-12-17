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

// The Figma Motion controls of ControlPanel, against the real markup of src/ui.html.

import * as fs from "fs";
import * as path from "path";

import { PlaybackController } from "../../src/timeline/PlaybackController";
import type { ControlPanel as ControlPanelClass } from "../../src/ui/ControlPanel";

jest.mock("../../src/timeline/PlaybackController");

const UI_HTML = fs.readFileSync(
  path.join(__dirname, "..", "..", "src", "ui.html"),
  "utf-8",
);

/** Builds a ControlPanel on the real markup, with the Entry mode UI switched on or off. */
function makeControlPanel(entryModeEnabled: boolean): ControlPanelClass {
  document.documentElement.innerHTML = UI_HTML;
  let panel: ControlPanelClass | undefined;
  jest.isolateModules(() => {
    jest.doMock("../../src/plugin/motion_config", () => ({
      ENTRY_MODE_UI_ENABLED: entryModeEnabled,
    }));
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { ControlPanel } = require("../../src/ui/ControlPanel");
    const MockPlaybackController = PlaybackController as jest.MockedClass<
      typeof PlaybackController
    >;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const playbackController = new MockPlaybackController({} as any);
    playbackController.on = jest.fn();
    panel = new ControlPanel(playbackController);
  });
  return panel!;
}

function select(id: string): HTMLSelectElement {
  return document.getElementById(id) as HTMLSelectElement;
}

describe("ControlPanel: Figma Motion controls", () => {
  afterEach(() => {
    jest.dontMock("../../src/plugin/motion_config");
  });

  describe("with the Entry mode UI switched off", () => {
    it("hides the Mode, Repeat and Direction selects", () => {
      makeControlPanel(false);

      expect(document.getElementById("motion-options")!.hidden).toBe(true);
    });

    it("asks for an Ambient import whatever the hidden Mode select says", () => {
      const panel = makeControlPanel(false);
      const imported = jest.fn();
      panel.on("import-motion", imported);
      select("motion-mode-select").value = "entry";

      document.getElementById("import-motion-button")!.click();

      expect(imported).toHaveBeenCalledTimes(1);
      expect(imported.mock.calls[0][0]).toMatchObject({ mode: "ambient" });
    });
  });

  describe("with the Entry mode UI switched on", () => {
    it("shows the selects, with Repeat and Direction disabled for Ambient", () => {
      makeControlPanel(true);

      expect(document.getElementById("motion-options")!.hidden).toBe(false);
      expect(select("motion-mode-select").value).toBe("ambient");
      expect(select("motion-repeat-select").disabled).toBe(true);
      expect(select("motion-direction-select").disabled).toBe(true);
      expect(select("motion-repeat-select").title).toContain(
        "Ambient keeps the repeat and direction each layer already has",
      );
    });

    it("enables Repeat and Direction for Entry and sends them with the import", () => {
      const panel = makeControlPanel(true);
      const imported = jest.fn();
      panel.on("import-motion", imported);

      const mode = select("motion-mode-select");
      mode.value = "entry";
      mode.dispatchEvent(new Event("change"));
      select("motion-repeat-select").value = "NoRepeat";
      select("motion-direction-select").value = "Alternate";
      document.getElementById("import-motion-button")!.click();

      expect(select("motion-repeat-select").disabled).toBe(false);
      expect(select("motion-direction-select").disabled).toBe(false);
      expect(imported).toHaveBeenCalledWith({
        mode: "entry",
        repeatType: "NoRepeat",
        direction: "Alternate",
      });
    });
  });

  it("emits check-motion and clear-ambient-motion from their buttons", () => {
    const panel = makeControlPanel(false);
    const check = jest.fn();
    const clear = jest.fn();
    panel.on("check-motion", check);
    panel.on("clear-ambient-motion", clear);

    document.getElementById("check-motion-button")!.click();
    document.getElementById("clear-ambient-button")!.click();

    expect(check).toHaveBeenCalledTimes(1);
    expect(clear).toHaveBeenCalledTimes(1);
  });

  it("switches Clear selected off while nothing is selected on the canvas", () => {
    const panel = makeControlPanel(false);
    const clear = jest.fn();
    panel.on("clear-ambient-motion", clear);
    const button = document.getElementById(
      "clear-ambient-button",
    ) as HTMLButtonElement;

    panel.setMotionSelectionCount(0);

    expect(button.disabled).toBe(true);
    expect(button.title).toContain("Select layers on the canvas first");
    button.click();
    expect(clear).not.toHaveBeenCalled();

    panel.setMotionSelectionCount(2);

    expect(button.disabled).toBe(false);
    expect(button.title).toBe(
      "Remove what was imported from the 2 selected layers and from the layers inside them",
    );
    button.click();
    expect(clear).toHaveBeenCalledTimes(1);

    panel.setMotionSelectionCount(1);

    expect(button.title).toBe(
      "Remove what was imported from the selected layer and from the layers inside it",
    );
  });
});

describe("ControlPanel: Space shortcut", () => {
  afterEach(() => {
    jest.dontMock("../../src/plugin/motion_config");
  });

  /**
   * Presses Space on an element and says whether the preview was started. Every ControlPanel made
   * in this file listens on the same window, so the number of starts is not looked at.
   */
  function pressSpaceOn(target: EventTarget): {
    played: boolean;
    prevented: boolean;
  } {
    const MockPlaybackController = PlaybackController as jest.MockedClass<
      typeof PlaybackController
    >;
    const play = MockPlaybackController.prototype.play as jest.Mock;
    play.mockClear();
    const event = new KeyboardEvent("keydown", {
      key: " ",
      code: "Space",
      bubbles: true,
      cancelable: true,
    });
    target.dispatchEvent(event);
    return {
      played: play.mock.calls.length > 0,
      prevented: event.defaultPrevented,
    };
  }

  it("plays the preview while the Transitions tab is shown", () => {
    makeControlPanel(false);

    expect(pressSpaceOn(document.body)).toEqual({
      played: true,
      prevented: true,
    });
    expect(pressSpaceOn(window)).toEqual({ played: true, prevented: true });
  });

  it("does nothing while the Motion tab is shown", () => {
    makeControlPanel(false);
    document.getElementById("panel-transitions")!.hidden = true;
    document.getElementById("panel-motion")!.hidden = false;

    expect(
      pressSpaceOn(document.getElementById("import-motion-button")!),
    ).toEqual({ played: false, prevented: false });
    expect(pressSpaceOn(document.body)).toEqual({
      played: false,
      prevented: false,
    });
  });

  it("leaves Space on a tab to the tab", () => {
    makeControlPanel(false);

    expect(pressSpaceOn(document.getElementById("tab-motion")!)).toEqual({
      played: false,
      prevented: false,
    });
  });
});
