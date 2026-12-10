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
  extractMotionFromNodeTree,
  writeExtractedMotion,
} from "../../src/plugin/motion_extractor";
import {
  countMotionIssues,
  describeMotionIssueCounts,
  groupMotionIssues,
  MotionIssue,
  MotionIssueCode,
  motionIssuesFromImport,
  motionIssuesFromWarnings,
  motionUnavailableIssue,
  MOTION_UNAVAILABLE_STATUS_MESSAGE,
} from "../../src/plugin/motion_issues";
import { floatTrack, makeMotionNode, opacityTracks } from "./motion_test_nodes";

function issue(
  severity: MotionIssue["severity"],
  code: MotionIssueCode,
): MotionIssue {
  return { severity, code, message: code };
}

describe("Motion issues: from Import Motion", () => {
  it("turns extraction warnings into issues with the layer, the track and a hint", () => {
    const styled = makeMotionNode({
      id: "1:2",
      name: "Title",
      manualKeyframeTracks: {},
      animationStyles: [{ id: "S:fade" }],
    });
    const glow = makeMotionNode({
      id: "1:3",
      name: "Glow",
      manualKeyframeTracks: {
        OPACITY: {
          keyframes: [
            { timelinePosition: 0, value: { type: "FLOAT", value: 0 } },
            {
              timelinePosition: 1,
              value: { type: "VECTOR", value: { x: 1, y: 1 } },
            },
          ],
        },
        effects: { "0": floatTrack(0, 8) },
      },
    });
    const root = makeMotionNode({
      id: "1:1",
      name: "Root",
      manualKeyframeTracks: {},
      children: [styled, glow],
    });
    const { warnings, apiAvailable } = extractMotionFromNodeTree(root);

    const issues = motionIssuesFromImport({ apiSeen: apiAvailable, warnings });

    expect(issues).toEqual([
      {
        severity: "warning",
        code: "animation_styles",
        nodeId: "1:2",
        nodeName: "Title",
        property: "animationStyles",
        message: expect.stringContaining("are not exported"),
        hint: "Recreate the animation with hand-made keyframes.",
      },
      {
        severity: "warning",
        code: "bad_keyframe",
        nodeId: "1:3",
        nodeName: "Glow",
        property: "OPACITY",
        message: "Expected FLOAT keyframe value, got VECTOR",
        hint: "Check the value of this keyframe in Figma Motion.",
      },
      {
        severity: "warning",
        code: "unsupported_tracks",
        nodeId: "1:3",
        nodeName: "Glow",
        property: "effects",
        message: "Unsupported Figma Motion track 'effects' skipped",
        hint: "Animate a supported property instead, or remove this track.",
      },
    ]);
  });

  it("reports an Entry import without a component as an error", () => {
    const layer = makeMotionNode({
      id: "2:1",
      name: "Loose",
      manualKeyframeTracks: opacityTracks(),
    });
    const { items } = extractMotionFromNodeTree(layer);
    const { warnings } = writeExtractedMotion("entry", items, null);

    expect(motionIssuesFromImport({ apiSeen: true, warnings })).toEqual([
      {
        severity: "error",
        code: "entry_needs_component",
        nodeId: "2:1",
        nodeName: "Loose",
        property: "entry",
        message: "Entry (*->V) mode requires a Component or Variant selection",
        hint: "Select a component or a variant, then press Import Motion again.",
      },
    ]);
  });

  it("reports an Entry collision as a warning", () => {
    const layer = makeMotionNode({
      id: "3:2",
      name: "Layer",
      manualKeyframeTracks: opacityTracks(),
    });
    const variant = makeMotionNode({
      id: "3:1",
      name: "State=On",
      type: "COMPONENT",
      manualKeyframeTracks: {},
      children: [layer],
      sharedData: {
        squoosh: JSON.stringify({
          transitions: [{ from: "*", to: "State=On", name: "Default" }],
        }),
      },
    });
    const { items } = extractMotionFromNodeTree(variant);
    const { warnings } = writeExtractedMotion("entry", items, variant);

    const issues = motionIssuesFromImport({ apiSeen: true, warnings });

    expect(issues.map((i) => [i.severity, i.code, i.nodeId])).toEqual([
      ["warning", "entry_collision", "3:2"],
    ]);
    expect(issues[0].hint).toContain("existing transition");
  });

  it("keeps warnings without a kind as plain warnings", () => {
    expect(
      motionIssuesFromImport({
        apiSeen: true,
        warnings: [
          { nodeId: "4:1", nodeName: "N", property: "p", reason: "Something" },
        ],
      }),
    ).toEqual([
      {
        severity: "warning",
        code: "import_warning",
        nodeId: "4:1",
        nodeName: "N",
        property: "p",
        message: "Something",
      },
    ]);
  });

  it("adds a note when Figma Motion is not available on the selection", () => {
    expect(motionIssuesFromImport({ apiSeen: false, warnings: [] })).toEqual([
      motionUnavailableIssue(),
    ]);
    expect(motionUnavailableIssue()).toEqual({
      severity: "info",
      code: "motion_unavailable",
      message: MOTION_UNAVAILABLE_STATUS_MESSAGE,
      hint: expect.any(String),
    });
  });

  it("presents a replaced stored option as a note that names the layer", () => {
    expect(
      motionIssuesFromWarnings([
        {
          nodeId: "5:1",
          nodeName: "Old",
          property: "squoosh_ambient",
          reason: 'The stored export had repeat "PingPong", which is not valid',
          kind: "legacy_options",
        },
      ]),
    ).toEqual([
      {
        severity: "info",
        code: "legacy_options",
        nodeId: "5:1",
        nodeName: "Old",
        property: "squoosh_ambient",
        message: 'The stored export had repeat "PingPong", which is not valid',
      },
    ]);
  });

  it("reports nothing for a clean import", () => {
    expect(motionIssuesFromImport({ apiSeen: true, warnings: [] })).toEqual([]);
  });
});

describe("Motion issues: counts and groups", () => {
  it("counts by severity and takes the most severe as the level", () => {
    const counts = countMotionIssues([
      issue("warning", "stale"),
      issue("info", "legacy_options"),
      issue("error", "check_failed"),
      issue("warning", "not_exported"),
    ]);

    expect(counts).toEqual({
      error: 1,
      warning: 2,
      info: 1,
      total: 4,
      level: "error",
    });
    expect(describeMotionIssueCounts(counts)).toBe(
      "1 error, 2 warnings, 1 note",
    );
  });

  it.each([
    [[], "none", "No Motion issues"],
    [[issue("info", "legacy_options")], "info", "1 note"],
    [
      [issue("warning", "stale"), issue("info", "legacy_options")],
      "warning",
      "1 warning, 1 note",
    ],
    [
      [issue("error", "check_failed"), issue("error", "over_node_limit")],
      "error",
      "2 errors",
    ],
  ])("describes %j", (issues, level, label) => {
    const counts = countMotionIssues(issues as MotionIssue[]);

    expect(counts.level).toBe(level);
    expect(describeMotionIssueCounts(counts)).toBe(label);
  });

  it("groups by severity, most severe first, and keeps the order inside a group", () => {
    const groups = groupMotionIssues([
      issue("warning", "stale"),
      issue("error", "check_failed"),
      issue("warning", "not_exported"),
    ]);

    expect(
      groups.map((g) => [g.severity, g.issues.map((i) => i.code)]),
    ).toEqual([
      ["error", ["check_failed"]],
      ["warning", ["stale", "not_exported"]],
    ]);
  });
});
