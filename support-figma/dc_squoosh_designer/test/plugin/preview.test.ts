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

// What updateFigmaPreview writes onto the preview nodes for the animated properties it is sent.

import { updateFigmaPreview } from "../../src/plugin/preview";
import { AnimatedNodeProps } from "../../src/timeline/types";

type MockNode = Record<string, unknown>;

const globalWithFigma = global as unknown as { figma?: unknown };

/** Applies `props` to one child of a preview frame and returns that child. */
async function applyToChild(
  child: MockNode,
  props: AnimatedNodeProps,
): Promise<MockNode> {
  const root = { id: "1:1", name: "Root", type: "FRAME", children: [child] };
  globalWithFigma.figma = {
    getNodeByIdAsync: jest.fn().mockResolvedValue(root),
  };
  await updateFigmaPreview("1:1", [{ nodeName: child.name as string, props }]);
  return child;
}

describe("updateFigmaPreview", () => {
  let originalFigma: unknown;
  let hadFigma = false;

  beforeEach(() => {
    hadFigma = "figma" in globalWithFigma;
    originalFigma = globalWithFigma.figma;
  });

  afterEach(() => {
    if (hadFigma) {
      globalWithFigma.figma = originalFigma;
    } else {
      delete globalWithFigma.figma;
    }
  });

  it("applies the generic fill opacity to an image paint", async () => {
    const photo = await applyToChild(
      {
        id: "2:1",
        name: "Photo",
        type: "RECTANGLE",
        fills: [{ type: "IMAGE", scaleMode: "FILL", imageHash: "abc" }],
      },
      { "fills.0.opacity": 0.4 },
    );

    const fills = photo.fills as Array<{ type: string; opacity?: number }>;
    expect(fills).toHaveLength(1);
    expect(fills[0].type).toBe("IMAGE");
    expect(fills[0].opacity).toBeCloseTo(0.4, 5);
  });
});
