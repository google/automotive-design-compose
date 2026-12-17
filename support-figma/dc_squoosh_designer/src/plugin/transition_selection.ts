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

// Whether the canvas selection is one that the transition editor can work on, shared by the
// plugin main thread and its UI.

/** Why the transition editor has nothing to edit. */
export type TransitionSelectionReason =
  /** Nothing is selected. */
  | "none"
  /** More than one layer is selected. */
  | "multiple"
  /** One layer is selected, but it does not belong to a component or a component set. */
  | "not_component";

/**
 * The transition editor works on exactly one selected layer that belongs to a component or a
 * component set. In every other case its controls are switched off and a hint says what to select.
 */
export interface TransitionSelectionState {
  valid: boolean;
  /** Number of selected layers. */
  count: number;
  /** Set when `valid` is false. */
  reason?: TransitionSelectionReason;
  /** Name of the selected layer, for `not_component`. */
  name?: string;
}

/** Message from the plugin main thread to its UI when the selection changes. */
export interface TransitionSelectionMessage extends TransitionSelectionState {
  type: "transition-selection";
}

const WHAT_TO_SELECT =
  "Select one component set or variant to edit transitions.";

/** The state before the plugin main thread has said what is selected. */
export const NO_TRANSITION_SELECTION: TransitionSelectionState = {
  valid: false,
  count: 0,
  reason: "none",
};

/**
 * The hint shown on the Transitions tab while the selection cannot be edited; an empty text for a
 * selection that can.
 */
export function transitionSelectionHint(
  state: TransitionSelectionState,
): string {
  if (state.valid) return "";
  switch (state.reason) {
    case "multiple":
      return `${state.count} layers are selected. ${WHAT_TO_SELECT}`;
    case "not_component":
      return `'${state.name ?? ""}' is not part of a component. ${WHAT_TO_SELECT}`;
    default:
      return WHAT_TO_SELECT;
  }
}
