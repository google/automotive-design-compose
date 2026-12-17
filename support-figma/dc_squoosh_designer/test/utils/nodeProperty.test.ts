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

import { AnimationNode } from "../../src/timeline/types";
import { getNodePropertyValue } from "../../src/utils/nodeProperty";

function node(props: Record<string, unknown>): AnimationNode {
  return {
    name: "Layer",
    visible: true,
    absoluteTransform: [
      [1, 0, 0],
      [0, 1, 0],
    ],
    ...props,
  };
}

describe("getNodePropertyValue paint fallbacks", () => {
  it("reads the generic fill opacity of an untyped paint, defaulting to opaque", () => {
    const image = node({
      fills: [
        { type: "IMAGE", scaleMode: "FILL" },
        { type: "IMAGE", scaleMode: "FILL", opacity: 0.4 },
      ],
    });

    // Figma leaves `opacity` off a paint that is fully opaque.
    expect(getNodePropertyValue(image, "fills.0.opacity")).toBe(1);
    expect(getNodePropertyValue(image, "fills.1.opacity")).toBe(0.4);
  });

  it("leaves the generic fill opacity to the typed keys on solid and gradient paints", () => {
    const typed = node({
      fills: [
        { type: "SOLID", color: { r: 1, g: 0, b: 0 }, opacity: 0.25 },
        { type: "GRADIENT_LINEAR", gradientStops: [], opacity: 0.5 },
      ],
    });

    expect(getNodePropertyValue(typed, "fills.0.opacity")).toBeUndefined();
    expect(getNodePropertyValue(typed, "fills.0.solid.opacity")).toBe(0.25);
    expect(getNodePropertyValue(typed, "fills.1.opacity")).toBeUndefined();
    expect(getNodePropertyValue(typed, "fills.1.gradient.opacity")).toBe(0.5);
  });

  it("reports a stroke without an arc as having no arc instead of the number 0", () => {
    const arc = { startingAngle: 0, endingAngle: Math.PI, innerRadius: 0.5 };
    const stroked = node({
      strokes: [
        { type: "SOLID", color: { r: 0, g: 0, b: 0 } },
        { type: "SOLID", color: { r: 0, g: 0, b: 0 }, arcData: arc },
      ],
    });

    expect(getNodePropertyValue(stroked, "strokes.0.arc")).toBeUndefined();
    expect(getNodePropertyValue(stroked, "strokes.1.arc")).toEqual(arc);
  });
});
