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

// Shared mock nodes and export helpers for the Figma Motion tests.

import {
  extractMotionFromNodeTree,
  writeExtractedMotion,
} from "../../src/plugin/motion_extractor";
import {
  DcPlaybackDirectionJson,
  DcRepeatTypeJson,
  MotionCapableNode,
  MotionManualKeyframeTracks,
  MotionTrack,
} from "../../src/plugin/motion_types";

export type MockMotionNode = MotionCapableNode & {
  sharedData: Record<string, string>;
};

/**
 * Builds a node the way the Figma plugin API exposes it. Motion properties are only defined when
 * passed in, so a node built without them looks like a file where the Motion API is absent.
 */
export function makeMotionNode(
  overrides: Partial<MotionCapableNode> & {
    sharedData?: Record<string, string>;
  },
): MockMotionNode {
  const sharedData: Record<string, string> = {
    ...(overrides.sharedData ?? {}),
  };
  const node: MockMotionNode = {
    id: overrides.id ?? "1:1",
    name: overrides.name ?? "MockNode",
    type: overrides.type ?? "FRAME",
    sharedData,
    getSharedPluginData: (_ns: string, key: string) => sharedData[key] ?? "",
    setSharedPluginData: (_ns: string, key: string, value: string) => {
      sharedData[key] = value;
    },
  };
  if ("manualKeyframeTracks" in overrides) {
    node.manualKeyframeTracks = overrides.manualKeyframeTracks;
  }
  if ("animationStyles" in overrides) {
    node.animationStyles = overrides.animationStyles;
  }
  if ("animations" in overrides) {
    node.animations = overrides.animations;
  }
  if (overrides.timelines) node.timelines = overrides.timelines;
  if (overrides.children) node.children = overrides.children;
  if (overrides.visible !== undefined) node.visible = overrides.visible;
  return node;
}

export function floatTrack(from: number, to: number): MotionTrack {
  return {
    keyframes: [
      { timelinePosition: 0, value: { type: "FLOAT", value: from } },
      { timelinePosition: 1, value: { type: "FLOAT", value: to } },
    ],
  };
}

export function opacityTracks(): MotionManualKeyframeTracks {
  return { OPACITY: floatTrack(0, 1) };
}

/**
 * Import Motion in Ambient mode with `node` selected: the extraction and the write step that the
 * plugin main thread runs. Returns the number of imported timelines.
 */
export function exportAmbient(node: MockMotionNode): number {
  const { items } = extractMotionFromNodeTree(node);
  return writeExtractedMotion("ambient", items, null).importedCount;
}

/**
 * Import Motion in Entry mode with the component `variant` selected: the extraction and the write
 * step that the plugin main thread runs. Resolving the selection to a component (for example from
 * an instance) is done by the main thread with the Figma API and is not part of this helper.
 */
export function exportEntry(
  variant: MockMotionNode,
  options?: {
    repeatType?: DcRepeatTypeJson;
    direction?: DcPlaybackDirectionJson;
  },
): number {
  const { items } = extractMotionFromNodeTree(variant, options);
  return writeExtractedMotion("entry", items, variant).importedCount;
}
