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

import {
  formatMotionImportSummary,
  formatMotionReexportSummary,
} from "../../src/plugin/motion_status";
import { MotionExtractionWarning } from "../../src/plugin/motion_types";

function trackWarning(nodeName: string): MotionExtractionWarning {
  return {
    nodeId: "1:1",
    nodeName,
    property: "effects",
    reason: "Unsupported Figma Motion track 'effects' skipped",
  };
}

function styleWarning(nodeName: string): MotionExtractionWarning {
  return {
    nodeId: "1:2",
    nodeName,
    property: "animationStyles",
    reason: "not exported",
    kind: "animation_styles",
  };
}

describe("Motion status: import summary", () => {
  it("reports a clean import", () => {
    expect(
      formatMotionImportSummary({
        importedCount: 1,
        mode: "ambient",
        apiSeen: true,
        warnings: [],
      }),
    ).toBe("Imported 1 Motion timeline [ambient]");
  });

  it("counts warnings and names animation styles separately", () => {
    expect(
      formatMotionImportSummary({
        importedCount: 2,
        mode: "entry",
        apiSeen: true,
        warnings: [trackWarning("Glow"), styleWarning("Title")],
      }),
    ).toBe(
      "Imported 2 Motion timelines [entry] (2 warnings); 1 node uses animation styles, which are not exported — use hand-made keyframes",
    );
  });

  it("explains an import that found only animation styles", () => {
    expect(
      formatMotionImportSummary({
        importedCount: 0,
        mode: "ambient",
        apiSeen: true,
        warnings: [styleWarning("Title"), styleWarning("Subtitle")],
      }),
    ).toBe(
      "No supported Figma Motion keyframes found on selection (2 warnings); 2 nodes use animation styles, which are not exported — use hand-made keyframes",
    );
  });

  it("reports a missing Motion API", () => {
    expect(
      formatMotionImportSummary({
        importedCount: 0,
        mode: "ambient",
        apiSeen: false,
        warnings: [],
      }),
    ).toBe("Figma Motion is not available on the selection");
  });
});

describe("Motion status: document-wide import summary", () => {
  it("counts new, updated and unchanged layers", () => {
    expect(
      formatMotionReexportSummary({
        apiAvailable: true,
        added: 2,
        updated: 3,
        unchanged: 7,
      }),
    ).toBe("Imported 12 Motion timelines (2 new, 3 updated, 7 unchanged)");
  });

  it("uses the singular for one timeline", () => {
    expect(
      formatMotionReexportSummary({
        apiAvailable: true,
        added: 0,
        updated: 0,
        unchanged: 1,
      }),
    ).toBe("Imported 1 Motion timeline (0 new, 0 updated, 1 unchanged)");
  });

  it("says so when the document has no Motion keyframes", () => {
    expect(
      formatMotionReexportSummary({
        apiAvailable: true,
        added: 0,
        updated: 0,
        unchanged: 0,
      }),
    ).toBe("No Figma Motion keyframes to import in this document");
  });

  it("says so when Figma Motion is not available", () => {
    expect(
      formatMotionReexportSummary({
        apiAvailable: false,
        added: 0,
        updated: 0,
        unchanged: 0,
      }),
    ).toBe("Figma Motion is not available in this file; nothing was imported");
  });
});
