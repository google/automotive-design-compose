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

// The tabs of the plugin window, shared by the plugin main thread and its UI.

/**
 * - `transitions`: the variant-transition editor (timeline, preview and properties).
 * - `motion`: what was imported from Figma's Motion panel.
 */
export type PluginTab = "transitions" | "motion";

/** The tabs in the order they are shown. */
export const PLUGIN_TABS: readonly PluginTab[] = ["transitions", "motion"];

/** The tab shown when the plugin is opened for the first time. */
export const DEFAULT_PLUGIN_TAB: PluginTab = "transitions";

/** Key under which the last shown tab is kept in `figma.clientStorage`. */
export const PLUGIN_TAB_STORAGE_KEY = "activeTab";

export function isPluginTab(value: unknown): value is PluginTab {
  return value === "transitions" || value === "motion";
}
