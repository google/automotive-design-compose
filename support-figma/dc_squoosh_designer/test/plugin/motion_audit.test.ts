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
  auditMotionTree,
  formatMotionAuditSummary,
  MOTION_ANIMATION_STYLES_HINT,
  MOTION_ANIMATION_STYLES_MESSAGE,
  MOTION_IMPORT_MAX_AMBIENT_NODES,
  mergeMotionAuditResults,
  MOTION_STALE_MESSAGE,
  MOTION_UNAVAILABLE_STATUS_MESSAGE,
} from "../../src/plugin/motion_audit";
import { motionIssuesFromAudit } from "../../src/plugin/motion_issues";
import {
  MotionAuditResult,
  MotionCapableNode,
  MotionKeyframeValue,
  MotionManualKeyframeTracks,
} from "../../src/plugin/motion_types";
import {
  exportAmbient,
  exportEntry,
  floatTrack,
  makeMotionNode,
  MockMotionNode,
  opacityTracks,
} from "./motion_test_nodes";

/** The hint of every `unsupported_tracks` finding. */
const TRACKS_HINT =
  "Animate a supported property instead, or remove these tracks.";

/** The `[kind, nodeId]` pairs of the audit issues, in order. */
function kindsAndIds(result: MotionAuditResult): Array<[string, string]> {
  return result.issues.map((i) => [i.kind, i.nodeId]);
}

/** A variant (`State=On`) with one animated layer below it. */
function makeVariantWithLayer(): {
  variant: MockMotionNode;
  layer: MockMotionNode;
} {
  const layer = makeMotionNode({
    id: "6:3",
    name: "Layer",
    manualKeyframeTracks: opacityTracks(),
  });
  const variant = makeMotionNode({
    id: "6:2",
    name: "State=On",
    type: "COMPONENT",
    manualKeyframeTracks: {},
    children: [layer],
  });
  return { variant, layer };
}

describe("Figma Motion audit: Ambient exports", () => {
  it("flags a node with keyframes that was never exported", () => {
    const node = makeMotionNode({
      id: "1:2",
      name: "Pulse",
      manualKeyframeTracks: opacityTracks(),
    });

    const result = auditMotionTree(node);

    expect(result.apiAvailable).toBe(true);
    expect(result.issues).toEqual([
      {
        kind: "not_exported",
        nodeId: "1:2",
        nodeName: "Pulse",
        message: "Has Motion keyframes but no DesignCompose export",
        hint: "Press Import Motion if it should animate.",
      },
    ]);
  });

  it("reports nothing for a freshly exported node", () => {
    const node = makeMotionNode({ manualKeyframeTracks: opacityTracks() });
    expect(exportAmbient(node)).toBe(1);

    const result = auditMotionTree(node);

    expect(result.apiAvailable).toBe(true);
    expect(result.ambientExportCount).toBe(1);
    expect(result.issues).toEqual([]);
  });

  it("flags an exported node whose keyframes changed afterwards as stale", () => {
    const node = makeMotionNode({
      name: "Needle",
      manualKeyframeTracks: { ROTATION: floatTrack(0, 90) },
    });
    exportAmbient(node);
    node.manualKeyframeTracks!.ROTATION!.keyframes[1].value = {
      type: "FLOAT",
      value: 180,
    };

    const result = auditMotionTree(node);

    expect(result.issues).toEqual([
      {
        kind: "stale",
        nodeId: "1:1",
        nodeName: "Needle",
        message: MOTION_STALE_MESSAGE,
        hint: "Press Import Motion again.",
      },
    ]);
  });

  it("does not tell the designer to press Import Motion for a stale export on an instance", () => {
    // Import Motion skips instances, so it could never clear this finding.
    const instance = makeMotionNode({
      id: "4:1",
      name: "Needle instance",
      type: "INSTANCE",
      manualKeyframeTracks: { ROTATION: floatTrack(0, 90) },
    });
    exportAmbient(instance);
    instance.manualKeyframeTracks!.ROTATION!.keyframes[1].value = {
      type: "FLOAT",
      value: 180,
    };

    const result = auditMotionTree(instance);

    expect(result.issues).toEqual([
      {
        kind: "stale",
        nodeId: "4:1",
        nodeName: "Needle instance",
        message:
          "The export on this instance is older than its Motion keyframes, and Import Motion does not export instances",
        hint: "Export the main component. To remove the export of the instance, press Clear on its row in the Motion list.",
      },
    ]);
  });

  it("reports an export whose node lost all of its keyframes, and points at Clear", () => {
    const node = makeMotionNode({
      id: "1:7",
      name: "Gone",
      manualKeyframeTracks: opacityTracks(),
    });
    exportAmbient(node);
    node.manualKeyframeTracks = {};

    const result = auditMotionTree(node);

    expect(result.issues).toEqual([
      {
        kind: "orphan_export",
        nodeId: "1:7",
        nodeName: "Gone",
        message:
          "Has an export but no Motion keyframes that can be exported any more",
        hint: "Press Clear on its row in the Motion list to remove the export.",
      },
    ]);
    expect(formatMotionAuditSummary(result)).toBe(
      "Motion check: 1 exported without Motion keyframes (Gone)",
    );
  });
});

describe("Figma Motion audit: animation styles and unsupported tracks", () => {
  it("flags a node that only uses animation styles, without calling it un-exported", () => {
    const node = makeMotionNode({
      name: "Title",
      manualKeyframeTracks: {},
      animationStyles: [{ id: "S:fade", type: "PRESET" }],
    });

    const result = auditMotionTree(node);

    expect(kindsAndIds(result)).toEqual([
      ["animation_styles_unsupported", "1:1"],
    ]);
    expect(result.issues[0].message).toBe(MOTION_ANIMATION_STYLES_MESSAGE);
    expect(result.issues[0].hint).toBe(MOTION_ANIMATION_STYLES_HINT);
    expect(result.issues[0].message).toContain("not exported");
    expect(result.issues[0].hint).toContain("hand-made keyframes");
  });

  it("ignores an empty or malformed animationStyles value", () => {
    const empty = makeMotionNode({
      manualKeyframeTracks: {},
      animationStyles: [],
    });
    const malformed = makeMotionNode({
      manualKeyframeTracks: {},
      animationStyles: "mixed" as unknown as readonly unknown[],
    });

    expect(auditMotionTree([empty, malformed]).issues).toEqual([]);
  });

  it("flags unsupported tracks on a node that is otherwise exported", () => {
    const node = makeMotionNode({
      id: "2:1",
      name: "Glow",
      manualKeyframeTracks: {
        OPACITY: floatTrack(0, 1),
        effects: { "0": floatTrack(0, 8) },
        PATH_TRIM_END: floatTrack(0, 1),
      },
    });
    exportAmbient(node);

    expect(auditMotionTree(node).issues).toEqual([
      {
        kind: "unsupported_tracks",
        nodeId: "2:1",
        nodeName: "Glow",
        message: "Motion tracks that are not exported: PATH_TRIM_END, effects",
        hint: TRACKS_HINT,
      },
    ]);
  });

  it("reports a node with only unsupported tracks once, not also as un-exported", () => {
    const node = makeMotionNode({
      id: "2:2",
      name: "Trim",
      manualKeyframeTracks: { PATH_TRIM_END: floatTrack(0, 1) },
    });

    expect(auditMotionTree(node).issues).toEqual([
      {
        kind: "unsupported_tracks",
        nodeId: "2:2",
        nodeName: "Trim",
        message: "Motion tracks that are not exported: PATH_TRIM_END",
        hint: TRACKS_HINT,
      },
    ]);
  });

  it("treats supported tracks whose keyframes cannot be exported as unsupported", () => {
    // Import Motion writes nothing for these nodes, so "use Import Motion" would never clear them.
    const gradient = {
      type: "GRADIENT",
      value: {},
    } as unknown as MotionKeyframeValue;
    const gradientFill = makeMotionNode({
      id: "2:3",
      name: "GradientFill",
      manualKeyframeTracks: {
        fills: {
          "0": { keyframes: [{ timelinePosition: 0, value: gradient }] },
        },
      },
    });
    const vectorOpacity = makeMotionNode({
      id: "2:4",
      name: "VectorOpacity",
      manualKeyframeTracks: {
        OPACITY: {
          keyframes: [
            {
              timelinePosition: 0,
              value: { type: "VECTOR", value: { x: 0, y: 0 } },
            },
          ],
        },
      },
    });
    expect(exportAmbient(gradientFill)).toBe(0);
    expect(exportAmbient(vectorOpacity)).toBe(0);

    const result = auditMotionTree([gradientFill, vectorOpacity]);

    expect(result.issues.map((i) => [i.kind, i.nodeId, i.message])).toEqual([
      [
        "unsupported_tracks",
        "2:3",
        "Motion tracks that are not exported: fills[0]",
      ],
      [
        "unsupported_tracks",
        "2:4",
        "Motion tracks that are not exported: OPACITY",
      ],
    ]);
  });
});

describe("Figma Motion audit: tree walk", () => {
  it("walks nested children and reports each affected node once per class", () => {
    const fresh = makeMotionNode({
      id: "3:4",
      name: "Fresh",
      manualKeyframeTracks: opacityTracks(),
    });
    exportAmbient(fresh);
    const stale = makeMotionNode({
      id: "3:5",
      name: "Stale",
      manualKeyframeTracks: opacityTracks(),
    });
    exportAmbient(stale);
    stale.manualKeyframeTracks!.OPACITY!.keyframes[0].value = {
      type: "FLOAT",
      value: 0.5,
    };
    const deep = makeMotionNode({
      id: "3:6",
      name: "Deep",
      manualKeyframeTracks: opacityTracks(),
      animationStyles: [{ id: "S:bounce" }],
    });
    const group = makeMotionNode({
      id: "3:3",
      name: "Group",
      type: "GROUP",
      manualKeyframeTracks: {},
      children: [stale, deep],
    });
    const frame = makeMotionNode({
      id: "3:2",
      name: "Frame",
      manualKeyframeTracks: {},
      children: [fresh, group],
    });
    // A page node has children and plugin data but no Motion properties of its own.
    const page = makeMotionNode({
      id: "0:1",
      name: "Page 1",
      type: "PAGE",
      children: [frame],
    });

    const result = auditMotionTree(page);

    expect(result.nodesVisited).toBe(6);
    expect(result.unreadableNodes).toBe(0);
    expect(result.truncated).toBe(false);
    expect(result.issues.map((i) => [i.kind, i.nodeId])).toEqual([
      ["stale", "3:5"],
      ["animation_styles_unsupported", "3:6"],
      ["not_exported", "3:6"],
    ]);
  });

  it("reports that Motion is unavailable and nothing else when the API is absent", () => {
    // No node defines manualKeyframeTracks, animations or animationStyles. One of them still
    // carries an old squoosh_ambient payload, which must not be reported.
    const leftover = makeMotionNode({
      id: "4:2",
      name: "Leftover",
      sharedData: {
        squoosh_ambient: JSON.stringify({ source_hash: "fnv1a64:v1:0" }),
      },
    });
    const bare: MotionCapableNode = { id: "4:3", name: "Bare", type: "TEXT" };
    const page = makeMotionNode({
      id: "0:1",
      name: "Page 1",
      type: "PAGE",
      children: [leftover, bare],
    });

    const result = auditMotionTree(page);

    expect(result.apiAvailable).toBe(false);
    expect(result.nodesVisited).toBe(3);
    expect(result.issues).toEqual([]);
    expect(formatMotionAuditSummary(result)).toBe(
      MOTION_UNAVAILABLE_STATUS_MESSAGE,
    );
    expect(motionIssuesFromAudit(result)).toEqual([
      {
        severity: "info",
        code: "motion_unavailable",
        message: MOTION_UNAVAILABLE_STATUS_MESSAGE,
        hint: expect.any(String),
      },
    ]);
  });

  it("reports that Motion is unavailable for an empty tree", () => {
    const result = auditMotionTree([]);

    expect(result.apiAvailable).toBe(false);
    expect(formatMotionAuditSummary(result)).toBe(
      MOTION_UNAVAILABLE_STATUS_MESSAGE,
    );
  });

  it("does not audit the sublayers of an INSTANCE", () => {
    const { variant, layer } = makeVariantWithLayer();
    exportEntry(variant);
    const layerInInstance = makeMotionNode({
      id: "I6:9;6:3",
      name: "Layer",
      manualKeyframeTracks: layer.manualKeyframeTracks,
    });
    const instance = makeMotionNode({
      id: "6:9",
      name: "Toggle",
      type: "INSTANCE",
      manualKeyframeTracks: {},
      children: [layerInInstance],
    });
    const page = makeMotionNode({
      id: "0:1",
      name: "Page 1",
      type: "PAGE",
      children: [variant, instance],
    });

    const result = auditMotionTree(page);

    // The layer inside the instance is visited (for the import limit) but not audited.
    expect(result.nodesVisited).toBe(5);
    expect(result.issues).toEqual([]);
  });

  it("still checks keyframes set on the INSTANCE node itself", () => {
    const instance = makeMotionNode({
      id: "6:9",
      name: "Toggle",
      type: "INSTANCE",
      manualKeyframeTracks: opacityTracks(),
    });

    const result = auditMotionTree(instance);

    // Whether a real instance reports the keyframes of its main component is not known outside
    // Figma, so the message points at the main component instead of calling the instance broken.
    expect(result.issues).toEqual([
      {
        kind: "not_exported",
        nodeId: "6:9",
        nodeName: "Toggle",
        message: expect.stringContaining("no DesignCompose export of its own"),
        hint: "If the keyframes come from its main component, export the main component.",
      },
    ]);
  });

  it("reports nothing for an INSTANCE node with its own Ambient export", () => {
    const instance = makeMotionNode({
      id: "6:9",
      name: "Toggle",
      type: "INSTANCE",
      manualKeyframeTracks: opacityTracks(),
    });
    exportAmbient(instance);

    expect(auditMotionTree(instance).issues).toEqual([]);
  });

  it("skips subtrees excluded by skipSubtree, such as the preview frame", () => {
    const { variant, layer } = makeVariantWithLayer();
    exportEntry(variant);
    const clone = makeMotionNode({
      id: "9:2",
      name: "Layer",
      manualKeyframeTracks: layer.manualKeyframeTracks,
    });
    const previewFrame = makeMotionNode({
      id: "9:1",
      name: "PreviewFrame",
      manualKeyframeTracks: {},
      children: [clone],
    });
    const page = makeMotionNode({
      id: "0:1",
      name: "Page 1",
      type: "PAGE",
      children: [variant, previewFrame],
    });

    // Without the exclusion the clone looks like Motion that was never exported.
    expect(auditMotionTree(page).issues.map((i) => i.nodeId)).toEqual(["9:2"]);

    const result = auditMotionTree(page, {
      skipSubtree: (node) => node.id === "9:1",
    });
    expect(result.issues).toEqual([]);
    expect(result.nodesVisited).toBe(3);
  });

  it("does not exclude a node when skipSubtree throws", () => {
    const node = makeMotionNode({
      id: "9:3",
      name: "Pulse",
      manualKeyframeTracks: opacityTracks(),
    });

    const result = auditMotionTree(node, {
      skipSubtree: () => {
        throw new Error("node was removed");
      },
    });

    expect(result.issues.map((i) => i.nodeId)).toEqual(["9:3"]);
  });

  it("stops after maxNodes and says so in the summary", () => {
    const children = [1, 2, 3, 4].map((i) =>
      makeMotionNode({
        id: `8:${i}`,
        name: `N${i}`,
        manualKeyframeTracks: opacityTracks(),
      }),
    );
    const page = makeMotionNode({
      id: "0:1",
      name: "Page",
      type: "PAGE",
      children,
    });

    const result = auditMotionTree(page, { maxNodes: 3 });

    expect(result.truncated).toBe(true);
    expect(result.nodesVisited).toBe(3);
    expect(kindsAndIds(result)).toEqual([
      ["not_exported", "8:1"],
      ["not_exported", "8:2"],
    ]);
  });
});

describe("Figma Motion audit: unreadable nodes", () => {
  function makeBrokenTracksNode(
    overrides: Parameters<typeof makeMotionNode>[0],
  ): MockMotionNode {
    const node = makeMotionNode(overrides);
    Object.defineProperty(node, "manualKeyframeTracks", {
      enumerable: true,
      get: () => {
        throw new Error("node was removed");
      },
    });
    return node;
  }

  it("keeps walking and never reports a clean result for nodes it could not read", () => {
    const broken = makeBrokenTracksNode({ id: "5:2", name: "Broken" });
    const healthy = makeMotionNode({
      id: "5:4",
      name: "Healthy",
      manualKeyframeTracks: opacityTracks(),
    });
    exportAmbient(healthy);

    const result = auditMotionTree([broken, healthy]);

    expect(result.nodesVisited).toBe(2);
    expect(result.unreadableNodes).toBe(1);
    expect(result.issues).toEqual([]);
    expect(formatMotionAuditSummary(result)).toBe(
      "Motion check: no issues (1 node could not be read)",
    );
    expect(motionIssuesFromAudit(result)).toEqual([
      {
        severity: "warning",
        code: "unreadable_nodes",
        message: "1 layer could not be read, so this check may be incomplete",
        hint: "Press Check Motion again.",
      },
    ]);
  });

  it("keeps the findings made before a node became unreadable", () => {
    const broken = makeBrokenTracksNode({
      id: "5:5",
      name: "StyledBroken",
      animationStyles: [{ id: "S:fade" }],
    });

    const result = auditMotionTree(broken);

    expect(result.unreadableNodes).toBe(1);
    expect(kindsAndIds(result)).toEqual([
      ["animation_styles_unsupported", "5:5"],
    ]);
  });

  it("counts a node whose children cannot be read as unreadable, after auditing the node", () => {
    const noChildren = makeMotionNode({
      id: "5:3",
      name: "NoChildren",
      manualKeyframeTracks: opacityTracks(),
    });
    Object.defineProperty(noChildren, "children", {
      enumerable: true,
      get: () => {
        throw new Error("children unavailable");
      },
    });

    const result = auditMotionTree(noChildren);

    expect(result.unreadableNodes).toBe(1);
    expect(result.issues.map((i) => [i.kind, i.nodeId])).toEqual([
      ["not_exported", "5:3"],
    ]);
  });
});

describe("Figma Motion audit: Entry exports", () => {
  it("flags an animated layer of a variant before any Entry export", () => {
    const { variant } = makeVariantWithLayer();

    expect(
      auditMotionTree(variant).issues.map((i) => [i.kind, i.nodeId]),
    ).toEqual([["not_exported", "6:3"]]);
  });

  it("treats a node as exported when the variant's Entry row matches its keyframes", () => {
    const { variant } = makeVariantWithLayer();
    const componentSet = makeMotionNode({
      id: "6:1",
      name: "Toggle",
      type: "COMPONENT_SET",
      manualKeyframeTracks: {},
      children: [variant],
    });
    expect(exportEntry(variant)).toBe(1);

    expect(auditMotionTree(componentSet).issues).toEqual([]);
  });

  it("recognises an Entry export made with any repeat and direction", () => {
    const { variant } = makeVariantWithLayer();
    exportEntry(variant, { repeatType: "NoRepeat", direction: "Reverse" });

    expect(auditMotionTree(variant).issues).toEqual([]);
  });

  it("reports keyframes edited after the Entry export", () => {
    const { variant, layer } = makeVariantWithLayer();
    exportEntry(variant);
    layer.manualKeyframeTracks!.OPACITY!.keyframes[1].value = {
      type: "FLOAT",
      value: 0.25,
    };

    expect(auditMotionTree(variant).issues).toEqual([
      {
        kind: "not_exported",
        nodeId: "6:3",
        nodeName: "Layer",
        message:
          "The Entry export on 'State=On' does not match this layer's Motion keyframes. Entry mode keeps one animated layer per variant",
        hint: "Press Import Motion on the variant again if this is the layer that should animate.",
      },
    ]);
  });

  it("reports the layers that lost the single Entry row of a variant with several animated layers", () => {
    const first = makeMotionNode({
      id: "7:3",
      name: "First",
      manualKeyframeTracks: opacityTracks(),
    });
    const second = makeMotionNode({
      id: "7:4",
      name: "Second",
      manualKeyframeTracks: { ROTATION: floatTrack(0, 45) },
    });
    const variant = makeMotionNode({
      id: "7:2",
      name: "State=On",
      type: "COMPONENT",
      manualKeyframeTracks: {},
      children: [first, second],
    });
    // Both layers are merged into the same `* -> State=On` row; the last one wins.
    expect(exportEntry(variant)).toBe(2);

    const result = auditMotionTree(variant);

    expect(result.issues.map((i) => i.nodeId)).toEqual(["7:3"]);
    expect(result.issues[0].message).toContain(
      "Entry mode keeps one animated layer per variant",
    );
  });

  it("does not credit a `* -> V` row with another name", () => {
    const { variant } = makeVariantWithLayer();
    exportEntry(variant);
    // A row with another name is a hand-made transition, not a Motion export.
    const renamed = JSON.parse(variant.sharedData.squoosh);
    renamed.transitions[0].name = "Default";
    variant.sharedData.squoosh = JSON.stringify(renamed);

    expect(
      auditMotionTree(variant).issues.map((i) => [i.kind, i.nodeId]),
    ).toEqual([["not_exported", "6:3"]]);
  });

  it("treats unparseable squoosh plugin data as no export, not as an error", () => {
    const { variant } = makeVariantWithLayer();
    variant.sharedData.squoosh = "{not json";

    const result = auditMotionTree(variant);

    expect(result.unreadableNodes).toBe(0);
    expect(result.issues.map((i) => [i.kind, i.nodeId])).toEqual([
      ["not_exported", "6:3"],
    ]);
  });
});

describe("Figma Motion audit: summary and details", () => {
  function makeAuditWithFiveUnexportedAndOneStyled() {
    const nodes = [1, 2, 3, 4, 5].map((i) =>
      makeMotionNode({
        id: `9:${i}`,
        name: `N${i}`,
        manualKeyframeTracks: opacityTracks(),
      }),
    );
    nodes.push(
      makeMotionNode({
        id: "9:6",
        name: "Styled",
        manualKeyframeTracks: {},
        animationStyles: [{ id: "S:fade" }],
      }),
    );
    return auditMotionTree(nodes);
  }

  it("summarises counts per class with the first few node names", () => {
    const result = makeAuditWithFiveUnexportedAndOneStyled();

    expect(formatMotionAuditSummary(result)).toBe(
      "Motion check: 5 not exported (N1, N2, N3, +2 more); 1 with animation styles (not exported) (Styled)",
    );
  });

  it("says so when the check found nothing", () => {
    const node = makeMotionNode({ manualKeyframeTracks: opacityTracks() });
    exportAmbient(node);

    expect(formatMotionAuditSummary(auditMotionTree(node))).toBe(
      "Motion check: no issues",
    );
  });

  it("says so when the walk stopped early", () => {
    const children = [1, 2, 3, 4].map((i) =>
      makeMotionNode({
        id: `8:${i}`,
        name: `N${i}`,
        manualKeyframeTracks: opacityTracks(),
      }),
    );
    const page = makeMotionNode({
      id: "0:1",
      name: "Page",
      type: "PAGE",
      children,
    });

    expect(
      formatMotionAuditSummary(auditMotionTree(page, { maxNodes: 3 })),
    ).toBe("Motion check: 2 not exported (N1, N2) (stopped after 3 nodes)");
  });

  it("does not claim Motion is unavailable when the walk stopped before reading any node", () => {
    const node = makeMotionNode({ manualKeyframeTracks: opacityTracks() });

    expect(
      formatMotionAuditSummary(auditMotionTree(node, { maxNodes: 0 })),
    ).toBe("Motion check: no Figma Motion data found (stopped after 0 nodes)");
  });

  it("turns audit findings into warnings for the issues panel, with the layer and a hint", () => {
    const node = makeMotionNode({
      id: "1:2",
      name: "Pulse",
      manualKeyframeTracks: opacityTracks(),
    });

    expect(motionIssuesFromAudit(auditMotionTree(node))).toEqual([
      {
        severity: "warning",
        code: "not_exported",
        nodeId: "1:2",
        nodeName: "Pulse",
        message: "Has Motion keyframes but no DesignCompose export",
        hint: "Press Import Motion if it should animate.",
      },
    ]);
  });

  it("reports nothing to the issues panel for a clean page", () => {
    const node = makeMotionNode({ manualKeyframeTracks: opacityTracks() });
    exportAmbient(node);

    expect(motionIssuesFromAudit(auditMotionTree(node))).toEqual([]);
  });

  it("adds a note to the issues when the walk stopped early", () => {
    const children = [1, 2, 3].map((i) =>
      makeMotionNode({
        id: `8:${i}`,
        name: `N${i}`,
        manualKeyframeTracks: opacityTracks(),
      }),
    );

    const issues = motionIssuesFromAudit(
      auditMotionTree(children, { maxNodes: 1 }),
    );

    expect(issues.map((i) => [i.severity, i.code])).toEqual([
      ["warning", "not_exported"],
      ["info", "check_truncated"],
    ]);
  });

  it("lists classes in a fixed order", () => {
    const stale = makeMotionNode({
      id: "3:5",
      name: "Stale",
      manualKeyframeTracks: opacityTracks(),
    });
    exportAmbient(stale);
    stale.manualKeyframeTracks!.OPACITY!.keyframes[0].value = {
      type: "FLOAT",
      value: 0.5,
    };
    const deep = makeMotionNode({
      id: "3:6",
      name: "Deep",
      manualKeyframeTracks: {
        OPACITY: floatTrack(0, 1),
        PATH_TRIM_END: floatTrack(0, 1),
      },
      animationStyles: [{ id: "S:bounce" }],
    });

    expect(formatMotionAuditSummary(auditMotionTree([stale, deep]))).toBe(
      "Motion check: 1 not exported (Deep); 1 out of date (Stale); 1 with animation styles (not exported) (Deep); 1 with tracks that are not exported (Deep)",
    );
  });
});

describe("Figma Motion audit: tracks the exporter drops silently", () => {
  const colorTrack = {
    keyframes: [
      {
        timelinePosition: 0,
        value: { type: "COLOR", value: { r: 1, g: 0, b: 0 } },
      },
      {
        timelinePosition: 1,
        value: { type: "COLOR", value: { r: 0, g: 0, b: 1 } },
      },
    ],
  };

  it.each([
    ["fills given as an array", { fills: [colorTrack] }, "fills"],
    [
      "a fill nested one level too deep",
      { fills: { "0": { color: colorTrack } } },
      "fills[0]",
    ],
    ["fills given as a single track", { fills: colorTrack }, "fills"],
    [
      "a supported track given as an array",
      { OPACITY: [floatTrack(0, 1)] },
      "OPACITY",
    ],
    [
      "an unsupported track given as an array",
      { effects: [floatTrack(0, 8)] },
      "effects",
    ],
  ])("reports %s", (_name, tracks, expectedTrack) => {
    const node = makeMotionNode({
      id: "12:1",
      name: "Odd",
      manualKeyframeTracks: tracks as unknown as MotionManualKeyframeTracks,
    });
    // Import Motion writes nothing for this node and raises no warning.
    expect(exportAmbient(node)).toBe(0);

    expect(auditMotionTree(node).issues).toEqual([
      {
        kind: "unsupported_tracks",
        nodeId: "12:1",
        nodeName: "Odd",
        message: `Motion tracks that are not exported: ${expectedTrack}`,
        hint: TRACKS_HINT,
      },
    ]);
  });

  it("reports a track that is exported without some of its keyframes", () => {
    const node = makeMotionNode({
      id: "12:2",
      name: "Mixed",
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
      },
    });
    expect(exportAmbient(node)).toBe(1);

    expect(auditMotionTree(node).issues).toEqual([
      {
        kind: "unsupported_tracks",
        nodeId: "12:2",
        nodeName: "Mixed",
        message: "Motion tracks that are only partly exported: OPACITY",
        hint: TRACKS_HINT,
      },
    ]);
  });

  it("reports a track that another track on the same property replaces", () => {
    const node = makeMotionNode({
      id: "12:3",
      name: "Doubled",
      manualKeyframeTracks: {
        TRANSLATION_X: floatTrack(0, 111),
        TRANSLATION_XY: {
          keyframes: [
            {
              timelinePosition: 0,
              value: { type: "VECTOR", value: { x: 0, y: 0 } },
            },
            {
              timelinePosition: 1,
              value: { type: "VECTOR", value: { x: 5, y: 6 } },
            },
          ],
        },
      },
    });
    expect(exportAmbient(node)).toBe(1);

    expect(auditMotionTree(node).issues).toEqual([
      {
        kind: "unsupported_tracks",
        nodeId: "12:3",
        nodeName: "Doubled",
        message: "Motion tracks that are not exported: TRANSLATION_X",
        hint: TRACKS_HINT,
      },
    ]);
  });
});

describe("Figma Motion audit: import limit on Ambient exports", () => {
  const LIMIT = MOTION_IMPORT_MAX_AMBIENT_NODES;

  /** `count` Ambient-exported layers named `L<n>` with ids `<prefix>:<n>`. */
  function makeExportedLayers(count: number, prefix = "1"): MockMotionNode[] {
    return Array.from({ length: count }, (_, i) => {
      const layer = makeMotionNode({
        id: `${prefix}:${i + 1}`,
        name: `L${i + 1}`,
        manualKeyframeTracks: opacityTracks(),
      });
      exportAmbient(layer);
      return layer;
    });
  }

  function makeVariant(
    id: string,
    name: string,
    children: MockMotionNode[],
  ): MockMotionNode {
    return makeMotionNode({
      id,
      name,
      type: "COMPONENT",
      manualKeyframeTracks: {},
      children,
    });
  }

  function makePage(children: MockMotionNode[]): MockMotionNode {
    return makeMotionNode({ id: "0:1", name: "Page", type: "PAGE", children });
  }

  it("reports nothing for a variant at the limit", () => {
    const variant = makeVariant("5:1", "State=On", makeExportedLayers(LIMIT));

    const result = auditMotionTree(makePage([variant]));

    expect(result.ambientExportCount).toBe(LIMIT);
    expect(result.issues).toEqual([]);
  });

  it("reports the layers of a variant that the importer drops, in string order of node id", () => {
    const total = LIMIT + 2;
    const variant = makeVariant("5:1", "State=On", makeExportedLayers(total));

    const result = auditMotionTree(makePage([variant]));

    // The importer sorts node ids as plain strings, so "1:10" comes before "1:2": the last two
    // ids in string order are dropped, not the two layers that were added last.
    const sortedIds = Array.from(
      { length: total },
      (_, i) => `1:${i + 1}`,
    ).sort();
    expect(sortedIds.slice(-2)).toEqual(["1:8", "1:9"]);
    expect(result.ambientExportCount).toBe(total);
    expect(result.issues).toEqual([
      {
        kind: "over_node_limit",
        nodeId: "1:8",
        nodeName: "L8",
        message: `Dropped at import: variant 'State=On' has ${total} layers with an Ambient export and the importer keeps the first ${LIMIT} per variant or top-level frame, in order of node id`,
        hint: "Remove Motion from some layers in this variant or split it.",
      },
      {
        kind: "over_node_limit",
        nodeId: "1:9",
        nodeName: "L9",
        message: expect.stringContaining("variant 'State=On'"),
        hint: expect.any(String),
      },
    ]);
    expect(formatMotionAuditSummary(result)).toBe(
      `Motion check: 2 over the import limit of ${LIMIT} animated layers per variant or frame (L8, L9)`,
    );
  });

  it("gives every variant of a component set its own limit", () => {
    const componentSet = makeMotionNode({
      id: "5:0",
      name: "Dock",
      type: "COMPONENT_SET",
      manualKeyframeTracks: {},
      children: [
        makeVariant("5:1", "State=A", makeExportedLayers(LIMIT, "1")),
        makeVariant("5:2", "State=B", makeExportedLayers(LIMIT, "2")),
      ],
    });

    const result = auditMotionTree(makePage([componentSet]));

    expect(result.ambientExportCount).toBe(2 * LIMIT);
    expect(result.issues).toEqual([]);
  });

  it("scopes layers outside components to their top-level frame, through sections and nested frames", () => {
    const inner = makeMotionNode({
      id: "6:3",
      name: "Inner",
      manualKeyframeTracks: {},
      children: makeExportedLayers(LIMIT + 1),
    });
    const screen = makeMotionNode({
      id: "6:2",
      name: "Screen",
      manualKeyframeTracks: {},
      children: [inner],
    });
    const section = makeMotionNode({
      id: "6:1",
      name: "Section",
      type: "SECTION",
      children: [screen],
    });

    const result = auditMotionTree(makePage([section]));

    expect(kindsAndIds(result)).toEqual([["over_node_limit", "1:9"]]);
    expect(result.issues[0].message).toContain(
      `frame 'Screen' has ${LIMIT + 1} layers with an Ambient export`,
    );
    expect(result.issues[0].hint).toBe(
      "Remove Motion from some layers in this frame or split it.",
    );
  });

  it("treats every top-level layer as its own scope", () => {
    const result = auditMotionTree(makePage(makeExportedLayers(LIMIT + 5)));

    expect(result.ambientExportCount).toBe(LIMIT + 5);
    expect(result.issues).toEqual([]);
  });

  it("does not count hidden layers or layers below a hidden layer", () => {
    const layers = makeExportedLayers(LIMIT, "1");
    const hiddenLayer = makeExportedLayers(1, "2")[0];
    hiddenLayer.visible = false;
    const hiddenGroup = makeMotionNode({
      id: "7:1",
      name: "HiddenGroup",
      type: "GROUP",
      visible: false,
      manualKeyframeTracks: {},
      children: makeExportedLayers(3, "3"),
    });
    const variant = makeVariant("5:1", "State=On", [
      ...layers,
      hiddenLayer,
      hiddenGroup,
    ]);

    const result = auditMotionTree(makePage([variant]));

    expect(result.ambientExportCount).toBe(LIMIT);
    expect(result.issues).toEqual([]);
  });

  it("reports visible layers that hidden layers push over the limit when hidden layers are imported", () => {
    // Whether hidden layers count depends on how the document is fetched. The hidden layer sorts
    // first ("0:1"), so with hidden layers imported the last visible one is dropped.
    const hiddenFirst = makeExportedLayers(1, "0")[0];
    hiddenFirst.visible = false;
    const variant = makeVariant("5:1", "State=On", [
      hiddenFirst,
      ...makeExportedLayers(LIMIT, "1"),
    ]);

    const result = auditMotionTree(makePage([variant]));

    expect(kindsAndIds(result)).toEqual([["over_node_limit", "1:9"]]);
    expect(result.issues[0].message).toContain(
      `has ${LIMIT} layers with an Ambient export (plus 1 hidden, which count when hidden layers are imported)`,
    );
  });

  it("checks the limit even when the Motion API is absent", () => {
    // Exports made earlier still reach the importer when Figma Motion is not available now.
    const layers = Array.from({ length: LIMIT + 1 }, (_, i) =>
      makeMotionNode({
        id: `1:${i + 1}`,
        name: `L${i + 1}`,
        sharedData: { squoosh_ambient: "{}" },
      }),
    );
    const variant = makeMotionNode({
      id: "5:1",
      name: "State=On",
      type: "COMPONENT",
      children: layers,
    });

    const result = auditMotionTree(makePage([variant]));

    expect(result.apiAvailable).toBe(false);
    expect(kindsAndIds(result)).toEqual([["over_node_limit", "1:9"]]);
    expect(motionIssuesFromAudit(result).map((i) => i.code)).toEqual([
      "over_node_limit",
      "motion_unavailable",
    ]);
  });

  it("gives the same answer when the top-level nodes are audited one by one and merged", () => {
    const overLimit = makeVariant(
      "5:1",
      "State=On",
      makeExportedLayers(LIMIT + 2, "1"),
    );
    const fine = makeVariant("5:2", "State=Off", makeExportedLayers(3, "2"));
    const loose = makeMotionNode({
      id: "5:3",
      name: "Loose",
      manualKeyframeTracks: opacityTracks(),
    });
    const page = makePage([overLimit, fine, loose]);

    const whole = auditMotionTree(page);
    const merged = mergeMotionAuditResults(
      page.children!.map((unit) => auditMotionTree(unit)),
    );

    // The issues are the same; only their order differs, because each tree reports its own
    // limit issues last.
    const sorted = (issues: MotionAuditResult["issues"]) =>
      [...issues].sort((a, b) =>
        `${a.nodeId} ${a.kind}`.localeCompare(`${b.nodeId} ${b.kind}`),
      );
    expect(sorted(merged.issues)).toEqual(sorted(whole.issues));
    expect(whole.issues).toHaveLength(3);
    expect(merged.ambientExportCount).toBe(whole.ambientExportCount);
    expect(merged.apiAvailable).toBe(whole.apiAvailable);
    // The page itself is not visited when its children are audited one by one.
    expect(merged.nodesVisited).toBe(whole.nodesVisited - 1);
  });

  it("counts exported sublayers of an instance towards the scope around it, without auditing them", () => {
    const sublayers = makeExportedLayers(LIMIT + 1);
    // A sublayer that would be reported as out of date if instance sublayers were audited.
    sublayers[0].manualKeyframeTracks!.OPACITY!.keyframes[1].value = {
      type: "FLOAT",
      value: 0.5,
    };
    const instance = makeMotionNode({
      id: "8:2",
      name: "Card",
      type: "INSTANCE",
      manualKeyframeTracks: {},
      children: sublayers,
    });
    const screen = makeMotionNode({
      id: "8:1",
      name: "Screen",
      manualKeyframeTracks: {},
      children: [instance],
    });

    const result = auditMotionTree(makePage([screen]));

    expect(kindsAndIds(result)).toEqual([["over_node_limit", "1:9"]]);
    expect(result.issues[0].message).toContain("frame 'Screen'");
  });

  it("counts stale exports towards the limit too", () => {
    const layers = makeExportedLayers(LIMIT + 1);
    layers[0].manualKeyframeTracks!.OPACITY!.keyframes[1].value = {
      type: "FLOAT",
      value: 0.5,
    };
    const variant = makeVariant("5:1", "State=On", layers);

    expect(kindsAndIds(auditMotionTree(makePage([variant])))).toEqual([
      ["stale", "1:1"],
      ["over_node_limit", "1:9"],
    ]);
  });
});
