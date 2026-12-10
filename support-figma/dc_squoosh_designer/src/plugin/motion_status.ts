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

import { MotionExtractionWarning, MotionImportMode } from "./motion_types";

/** One-line result of an Import Motion run for the Motion status text. */
export function formatMotionImportSummary(result: {
  importedCount: number;
  mode: MotionImportMode;
  apiSeen: boolean;
  warnings: readonly MotionExtractionWarning[];
}): string {
  const { importedCount, mode, apiSeen, warnings } = result;
  if (importedCount === 0 && !apiSeen) {
    return "Figma Motion API not present on selection (requires Figma Motion beta)";
  }
  const warnSuffix =
    warnings.length > 0
      ? ` (${warnings.length} warning${warnings.length === 1 ? "" : "s"})`
      : "";
  const styleNodeCount = warnings.filter(
    (w) => w.kind === "animation_styles",
  ).length;
  const styleSuffix =
    styleNodeCount > 0
      ? `; ${styleNodeCount} node${styleNodeCount === 1 ? " uses" : "s use"} animation styles, which are not exported — use hand-made keyframes`
      : "";
  const head =
    importedCount > 0
      ? `Imported ${importedCount} Motion timeline${importedCount === 1 ? "" : "s"} [${mode}]`
      : "No supported Figma Motion keyframes found on selection";
  return `${head}${warnSuffix}${styleSuffix}`;
}
