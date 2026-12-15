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

// The Transitions tab when the selection is not one component or variant: which controls of
// ControlPanel are switched off and what the hint says, against the real markup of src/ui.html.

import * as fs from "fs";
import * as path from "path";

import {
  NO_TRANSITION_SELECTION,
  transitionSelectionHint,
  TransitionSelectionState,
} from "../../src/plugin/transition_selection";
import { PlaybackController } from "../../src/timeline/PlaybackController";
import { Variant } from "../../src/timeline/types";
import { ControlPanel } from "../../src/ui/ControlPanel";

jest.mock("../../src/timeline/PlaybackController");

const UI_HTML = fs.readFileSync(
  path.join(__dirname, "..", "..", "src", "ui.html"),
  "utf-8",
);

/** Everything that needs one component or variant to be selected. */
const SELECTION_DEPENDENT = [
  "play-button",
  "export-button",
  "import-button",
  "reset-button",
  "keyframe-select",
  "transition-select",
  "from-variant",
  "preview-from-variant",
  "new-rule-button",
  "animation-name",
  "initial-delay",
  "duration",
  "easing",
  "interrupt-type",
  "save-button",
  "discard-button",
  "delete-transition-button",
];

/** Controls of the Transitions tab that work whatever is selected. */
const SELECTION_INDEPENDENT = [
  "select-preview-frame-button",
  "clear-preview-button",
  "continue-checkbox",
  "throttle-updates-checkbox",
  "more-actions-button",
  "ping-button",
  "run-tests-button",
  "tab-transitions",
  "tab-motion",
];

/** Blocks that are switched off as a whole. */
const INERT_BLOCKS = [
  "timeline-container",
  "keyframe-properties",
  "animation-section-properties",
];

const VALID: TransitionSelectionState = { valid: true, count: 1 };
const NOTHING: TransitionSelectionState = {
  valid: false,
  count: 0,
  reason: "none",
};
const SEVERAL: TransitionSelectionState = {
  valid: false,
  count: 3,
  reason: "multiple",
};
const OUTSIDE: TransitionSelectionState = {
  valid: false,
  count: 1,
  reason: "not_component",
  name: "Background",
};

function control(
  id: string,
): HTMLButtonElement | HTMLInputElement | HTMLSelectElement {
  const found = document.getElementById(id);
  if (!found) throw new Error(`no element #${id}`);
  return found as HTMLButtonElement;
}

function disabledIds(ids: string[]): string[] {
  return ids.filter((id) => control(id).disabled);
}

/** A variant with two transitions, so that Delete Transition has something to delete. */
function variantWithTransitions(): Variant {
  const spec = {
    initial_delay: { secs: 0, nanos: 0 },
    animation: {
      Smooth: { duration: { secs: 1, nanos: 0 }, easing: "Linear" },
    },
    interrupt_type: "None",
  };
  return {
    name: "State=On",
    animation: {
      transitions: [
        { from: "*", to: "State=On", name: "Default", spec, timelines: {} },
        {
          from: "State=Off",
          to: "State=On",
          name: "Fast",
          spec,
          timelines: {},
        },
      ],
    },
  };
}

describe("transitionSelectionHint", () => {
  it("is empty for a selection that can be edited", () => {
    expect(transitionSelectionHint(VALID)).toBe("");
  });

  it.each<[string, TransitionSelectionState, string]>([
    [
      "nothing is selected",
      NOTHING,
      "Select one component set or variant to edit transitions.",
    ],
    [
      "several layers are selected",
      SEVERAL,
      "3 layers are selected. Select one component set or variant to edit transitions.",
    ],
    [
      "one layer outside components is selected",
      OUTSIDE,
      "'Background' is not part of a component. Select one component set or variant to edit transitions.",
    ],
  ])("says what to select when %s", (_case, state, hint) => {
    expect(transitionSelectionHint(state)).toBe(hint);
  });

  it("starts from nothing selected", () => {
    expect(NO_TRANSITION_SELECTION).toEqual(NOTHING);
  });
});

describe("ControlPanel: Transitions tab and the selection", () => {
  let panel: ControlPanel;
  let play: jest.Mock;

  beforeEach(() => {
    document.documentElement.innerHTML = UI_HTML;
    const MockPlaybackController = PlaybackController as jest.MockedClass<
      typeof PlaybackController
    >;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const playbackController = new MockPlaybackController({} as any);
    playbackController.on = jest.fn();
    play = playbackController.play as jest.Mock;
    play.mockClear();
    panel = new ControlPanel(playbackController);
  });

  afterEach(() => {
    panel.dispose();
    jest.restoreAllMocks();
  });

  function pressSpace(): KeyboardEvent {
    const event = new KeyboardEvent("keydown", {
      key: " ",
      code: "Space",
      bubbles: true,
      cancelable: true,
    });
    document.body.dispatchEvent(event);
    return event;
  }

  it("names every control it switches, so that this test covers the real markup", () => {
    for (const id of [
      ...SELECTION_DEPENDENT,
      ...SELECTION_INDEPENDENT,
      ...INERT_BLOCKS,
      "transition-hint",
    ]) {
      expect(document.getElementById(id)).not.toBeNull();
    }
    expect(
      document
        .getElementById("panel-transitions")!
        .contains(document.getElementById("transition-hint")),
    ).toBe(true);
  });

  it.each<[string, TransitionSelectionState]>([
    ["nothing is selected", NOTHING],
    ["several layers are selected", SEVERAL],
    ["one layer outside components is selected", OUTSIDE],
  ])(
    "switches off everything that needs one component or variant when %s",
    (_case, state) => {
      panel.setTransitionSelection(state);

      expect(disabledIds(SELECTION_DEPENDENT)).toEqual(SELECTION_DEPENDENT);
      expect(disabledIds(SELECTION_INDEPENDENT)).toEqual([]);
      for (const id of INERT_BLOCKS) {
        expect(document.getElementById(id)!.hasAttribute("inert")).toBe(true);
      }
      const hint = document.getElementById("transition-hint")!;
      expect(hint.hidden).toBe(false);
      expect(hint.textContent).toBe(transitionSelectionHint(state));
      expect(hint.getAttribute("role")).toBe("status");
    },
  );

  it("does not switch off the Motion tab", () => {
    panel.setTransitionSelection(SEVERAL);

    expect(
      disabledIds(["import-motion-button", "check-motion-button"]),
    ).toEqual([]);
  });

  it("switches everything on again for one component or variant, and hides the hint", () => {
    panel.setTransitionSelection(SEVERAL);

    panel.setTransitionSelection(VALID);
    panel.setVariant(variantWithTransitions(), [variantWithTransitions()], 0);

    // Save and Discard wait for an edit of the form, as before.
    expect(disabledIds(SELECTION_DEPENDENT)).toEqual([
      "save-button",
      "discard-button",
    ]);
    for (const id of INERT_BLOCKS) {
      expect(document.getElementById(id)!.hasAttribute("inert")).toBe(false);
    }
    const hint = document.getElementById("transition-hint")!;
    expect(hint.hidden).toBe(true);
    expect(hint.textContent).toBe("");
  });

  it("lets the properties form enable Save and Discard only while there is something to edit", () => {
    panel.setTransitionSelection(VALID);
    panel.setVariant(variantWithTransitions(), [variantWithTransitions()], 0);
    const name = control("animation-name") as HTMLInputElement;

    name.value = "Renamed";
    name.dispatchEvent(new Event("input"));

    expect(disabledIds(["save-button", "discard-button"])).toEqual([]);

    panel.setTransitionSelection(NOTHING);

    expect(disabledIds(["save-button", "discard-button"])).toEqual([
      "save-button",
      "discard-button",
    ]);

    // Code that refreshes the form while nothing is selected does not switch anything on.
    panel.checkPropertiesChanged();
    panel.setVariant(variantWithTransitions(), [variantWithTransitions()], 0);
    panel.setVariant(undefined, []);

    expect(disabledIds(SELECTION_DEPENDENT)).toEqual(SELECTION_DEPENDENT);
  });

  it("does not send Save, Export or Reset from a control that is switched off", () => {
    const sent: string[] = [];
    for (const name of [
      "save",
      "discard",
      "export",
      "reset",
      "delete-transition",
    ]) {
      panel.on(name, () => sent.push(name));
    }
    panel.setTransitionSelection(SEVERAL);

    for (const id of [
      "save-button",
      "discard-button",
      "export-button",
      "reset-button",
      "delete-transition-button",
      "play-button",
    ]) {
      control(id).click();
    }

    expect(sent).toEqual([]);
    expect(play).not.toHaveBeenCalled();
  });

  it("plays with Space only while there is something to play", () => {
    panel.setTransitionSelection(SEVERAL);

    const ignored = pressSpace();

    expect(play).not.toHaveBeenCalled();
    expect(ignored.defaultPrevented).toBe(false);

    panel.setTransitionSelection(VALID);
    const used = pressSpace();

    expect(play).toHaveBeenCalled();
    expect(used.defaultPrevented).toBe(true);
  });

  it("leaves the controls on until the plugin has said what is selected", () => {
    // A panel that was just made; the plugin main thread reports the selection right after.
    // Save starts disabled until there are unsaved changes.
    expect(disabledIds(SELECTION_DEPENDENT)).toEqual(["save-button"]);
    expect(document.getElementById("transition-hint")!.hidden).toBe(true);
  });

  it("shows Preview 0% from only when From is wildcard (*) and there are multiple variants", () => {
    const vOff: Variant = { name: "State=Off", animation: null };
    const vOn = variantWithTransitions();

    panel.setTransitionSelection(VALID);
    // Index 0 is * -> State=On
    panel.setVariant(vOn, [vOff, vOn], 0);
    expect(document.getElementById("wildcard-preview-row")!.hidden).toBe(false);
    expect((control("preview-from-variant") as HTMLSelectElement).value).toBe(
      "State=Off",
    );

    // Index 1 is State=Off -> State=On (concrete origin)
    panel.setVariant(vOn, [vOff, vOn], 1);
    expect(document.getElementById("wildcard-preview-row")!.hidden).toBe(true);
  });

  it("shows the unified Unsaved changes indicator for both form edits and timeline edits", () => {
    const vOn = variantWithTransitions();
    const indicator = document.getElementById("unsaved-indicator")!;

    panel.setTransitionSelection(VALID);
    panel.setVariant(vOn, [vOn], 0);
    expect(indicator.hidden).toBe(true);
    expect(panel.hasUnsavedChanges()).toBe(false);

    // Keyframe/timeline edit marks dirty without touching form inputs.
    panel.setTimelineDirty(true);
    expect(indicator.hidden).toBe(false);
    expect(panel.hasUnsavedChanges()).toBe(true);
    expect(disabledIds(["save-button", "discard-button"])).toEqual([]);

    // Clearing timeline dirty returns to clean state.
    panel.setTimelineDirty(false);
    expect(indicator.hidden).toBe(true);
    expect(disabledIds(["save-button", "discard-button"])).toEqual([
      "save-button",
      "discard-button",
    ]);
  });

  it("toggles the overflow menu on click and closes it on Escape", () => {
    const button = control("more-actions-button");
    const menu = document.getElementById("more-actions-menu")!;

    expect(menu.hidden).toBe(true);
    button.click();
    expect(menu.hidden).toBe(false);
    expect(button.getAttribute("aria-expanded")).toBe("true");

    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(menu.hidden).toBe(true);
    expect(button.getAttribute("aria-expanded")).toBe("false");
  });

  it("wires the inline unsaved-changes guard actions", () => {
    const onSave = jest.fn();
    const onDiscard = jest.fn();
    const onCancel = jest.fn();
    const guard = document.getElementById("unsaved-guard")!;

    panel.showUnsavedGuard("Unsaved edits", onSave, onDiscard, onCancel);
    expect(guard.hidden).toBe(false);
    expect(document.getElementById("unsaved-guard-text")!.textContent).toBe(
      "Unsaved edits",
    );

    control("guard-save-button").click();
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(guard.hidden).toBe(true);

    panel.showUnsavedGuard("Unsaved edits", onSave, onDiscard, onCancel);
    control("guard-discard-button").click();
    expect(onDiscard).toHaveBeenCalledTimes(1);
    expect(guard.hidden).toBe(true);

    panel.showUnsavedGuard("Unsaved edits", onSave, onDiscard, onCancel);
    control("guard-cancel-button").click();
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(guard.hidden).toBe(true);
  });

  it("explains why Delete is disabled when a variant has only one transition rule", () => {
    const singleRuleVariant: Variant = {
      name: "State=On",
      animation: {
        transitions: [
          {
            from: "*",
            to: "State=On",
            name: "Default",
          },
        ],
      },
    };

    panel.setTransitionSelection(VALID);
    panel.setVariant(singleRuleVariant, [singleRuleVariant], 0);

    const del = control("delete-transition-button");
    expect(del.disabled).toBe(true);
    expect(del.title).toContain("at least one transition rule");
  });

  it("supports starting a NEW transition draft on a variant with no saved animation", () => {
    const vOff: Variant = { name: "State=Off", animation: null };
    const vOn: Variant = { name: "State=On", animation: null };

    panel.setTransitionSelection(VALID);
    panel.setVariant(vOn, [vOff, vOn], "NEW");

    expect(panel.getSelectedTransitionIndex()).toBe(-1);
    expect(panel.hasUnsavedChanges()).toBe(true);
    expect((control("transition-select") as HTMLSelectElement).value).toBe(
      "NEW",
    );
    expect(disabledIds(["save-button", "discard-button"])).toEqual([]);
  });

  it("preserves a renamed or removed From variant as a missing option without marking dirty", () => {
    const vOff: Variant = { name: "State=Off", animation: null };
    const vOn: Variant = {
      name: "State=On",
      animation: {
        transitions: [
          {
            from: "State=Legacy",
            to: "State=On",
            name: "Orphaned",
          },
        ],
      },
    };

    panel.setTransitionSelection(VALID);
    panel.setVariant(vOn, [vOff, vOn], 0);

    const fromSelect = control("from-variant") as HTMLSelectElement;
    expect(fromSelect.value).toBe("State=Legacy");
    expect(fromSelect.selectedOptions[0]?.textContent).toBe(
      "State=Legacy (missing)",
    );
    expect(panel.hasUnsavedChanges()).toBe(false);
    panel.checkPropertiesChanged();
    expect(panel.hasUnsavedChanges()).toBe(false);
  });

  it("allows browsing a concrete From variant via inherited * rule without marking dirty until edited", () => {
    const vOff: Variant = { name: "State=Off", animation: null };
    const vMid: Variant = { name: "State=Mid", animation: null };
    const vOn = variantWithTransitions();

    panel.setTransitionSelection(VALID);
    panel.setVariant(vOn, [vOff, vMid, vOn], 0);
    expect(panel.hasUnsavedChanges()).toBe(false);

    // Browsing State=Mid (which has no dedicated rule) stays clean and shows (via *).
    panel.setBrowsedOrigin("State=Mid");
    expect((control("from-variant") as HTMLSelectElement).value).toBe(
      "State=Mid",
    );
    expect(panel.hasUnsavedChanges()).toBe(false);
    expect(document.getElementById("transition-route-badge")!.textContent).toBe(
      "Mid → On (via *)",
    );
    expect(document.getElementById("wildcard-preview-row")!.hidden).toBe(true);

    // Editing duration marks dirty and drops the (via *) suffix so Save creates the concrete rule.
    const dur = control("duration") as HTMLInputElement;
    dur.value = "0.75";
    dur.dispatchEvent(new Event("input"));
    expect(panel.hasUnsavedChanges()).toBe(true);
    expect(document.getElementById("transition-route-badge")!.textContent).toBe(
      "Mid → On",
    );

    // Reverting duration restores clean state and the (via *) badge.
    dur.value = "1.00";
    dur.dispatchEvent(new Event("input"));
    expect(panel.hasUnsavedChanges()).toBe(false);
    expect(document.getElementById("transition-route-badge")!.textContent).toBe(
      "Mid → On (via *)",
    );

    // Timeline dirty also marks dirty and drops (via *).
    panel.setTimelineDirty(true);
    expect(panel.hasUnsavedChanges()).toBe(true);
    expect(document.getElementById("transition-route-badge")!.textContent).toBe(
      "Mid → On",
    );
  });

  it("does not show (via *) when browsing without a * rule and does not pre-mark dirty on From change", () => {
    const vOff: Variant = { name: "State=Off", animation: null };
    const vMid: Variant = { name: "State=Mid", animation: null };
    const concreteOnly: Variant = {
      name: "State=On",
      animation: {
        transitions: [
          {
            from: "State=Off",
            to: "State=On",
            name: "Concrete",
            timelines: {},
          },
        ],
      },
    };

    panel.setTransitionSelection(VALID);
    panel.setVariant(concreteOnly, [vOff, vMid, concreteOnly], 0);

    // Changing From on an existing rule emits from-variant-changed without pre-marking dirty.
    const fromSpy = jest.fn();
    panel.on("from-variant-changed", fromSpy);
    const fromSelect = control("from-variant") as HTMLSelectElement;
    fromSelect.value = "State=Mid";
    fromSelect.dispatchEvent(new Event("change"));
    expect(fromSpy).toHaveBeenCalledWith("State=Mid");
    expect(panel.hasUnsavedChanges()).toBe(false);

    // Browsing an unconfigured origin without a * rule omits (via *) and supports missing options.
    panel.setBrowsedOrigin("State=Orphan");
    expect(fromSelect.value).toBe("State=Orphan");
    expect(fromSelect.selectedOptions[0]?.textContent).toBe(
      "State=Orphan (missing)",
    );
    expect(panel.hasUnsavedChanges()).toBe(false);
    expect(document.getElementById("transition-route-badge")!.textContent).toBe(
      "Orphan → On",
    );
  });
});
