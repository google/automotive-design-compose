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

// Switches for parts of the Figma Motion UI, shared by the plugin main thread and its UI.

/**
 * Shows the Entry export mode: a Mode select, and Repeat and Direction selects for it. With
 * Entry mode, Import Motion writes the keyframes of the selection as a `* -> V` transition on the
 * selected variant instead of exporting the whole document.
 *
 * Switched off because the DesignCompose runtime does not play the keyframes of a variant
 * transition yet, so an Entry export has no visible effect. The Entry code path and its tests
 * stay; setting this to `true` brings the three selects back.
 */
export const ENTRY_MODE_UI_ENABLED = false;
