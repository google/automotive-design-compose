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

import { EPSILON } from "../utils/common";

export async function compareNodes(
  node1: SceneNode,
  node2: SceneNode,
  path: string = "",
) {
  const currentPath = path ? `${path} -> ${node1.name}` : node1.name;

  const compatibleTypes =
    (node1.type === "FRAME" && node2.type === "COMPONENT") ||
    (node1.type === "COMPONENT" && node2.type === "FRAME");
  if (node1.type !== node2.type && !compatibleTypes) {
    return;
  }

  const propsToCompare = [
    "x",
    "y",
    "rotation",
    "width",
    "height",
    "opacity",
    "visible",
    "strokeWeight",
    "strokeTopWeight",
    "strokeRightWeight",
    "strokeBottomWeight",
    "strokeLeftWeight",
    "fontSize",
    "fontWeight",
  ];
    for (const prop of propsToCompare) {
    if (prop in node1 && prop in node2) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const val1: any = node1[prop as keyof typeof node1];
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const val2: any = node2[prop as keyof typeof node2];
      if (typeof val1 === "number" && typeof val2 === "number") {
        if (Math.abs(val1 - val2) > EPSILON) {
          console.log(`${currentPath}: ${prop} mismatch: ${val1} vs ${val2}`);
        }
      } else if (val1 !== val2) {
        console.log(`${currentPath}: ${prop} mismatch: ${val1} vs ${val2}`);
      }
    }
  }

  if ("relativeTransform" in node1 && "relativeTransform" in node2) {
    const t1 = node1.relativeTransform;
    const t2 = node2.relativeTransform;
    const matrixProps = ["a", "b", "c", "d", "tx", "ty"];
    const flat1 = [
      t1[0][0],
      t1[1][0],
      t1[0][1],
      t1[1][1],
      t1[0][2],
      t1[1][2],
    ];
    const flat2 = [
      t2[0][0],
      t2[1][0],
      t2[0][1],
      t2[1][1],
      t2[0][2],
      t2[1][2],
    ];

    for (let i = 0; i < flat1.length; i++) {
      if (Math.abs(flat1[i] - flat2[i]) > EPSILON) {
        console.log(`${currentPath}: transform[${matrixProps[i]}] mismatch: ${flat1[i]} vs ${flat2[i]}`);
      }
    }
  }

  if ("letterSpacing" in node1 && "letterSpacing" in node2) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const ls1: any = (node1 as any).letterSpacing;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const ls2: any = (node2 as any).letterSpacing;
    if (
      ls1 &&
      ls2 &&
      typeof ls1 === "object" &&
      typeof ls2 === "object" &&
      typeof ls1.value === "number" &&
      typeof ls2.value === "number"
    ) {
      if (Math.abs(ls1.value - ls2.value) > EPSILON || ls1.unit !== ls2.unit) {
        console.log(
          `${currentPath}: letterSpacing mismatch: ${ls1.value}${ls1.unit} vs ${ls2.value}${ls2.unit}`,
        );
      }
    }
  }

  if (
    "fills" in node1 &&
    "fills" in node2 &&
    Array.isArray(node1.fills) &&
    Array.isArray(node2.fills)
  ) {
    const count = Math.min(node1.fills.length, node2.fills.length);
    for (let i = 0; i < count; i++) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const f1: any = node1.fills[i];
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const f2: any = node2.fills[i];
      if (f1?.imageTransform && f2?.imageTransform) {
        const flat1 = [
          f1.imageTransform[0][0],
          f1.imageTransform[0][1],
          f1.imageTransform[0][2],
          f1.imageTransform[1][0],
          f1.imageTransform[1][1],
          f1.imageTransform[1][2],
        ];
        const flat2 = [
          f2.imageTransform[0][0],
          f2.imageTransform[0][1],
          f2.imageTransform[0][2],
          f2.imageTransform[1][0],
          f2.imageTransform[1][1],
          f2.imageTransform[1][2],
        ];
        for (let j = 0; j < flat1.length; j++) {
          if (Math.abs(flat1[j] - flat2[j]) > EPSILON) {
            console.log(
              `${currentPath}: fills.${i}.imageTransform[${j}] mismatch: ${flat1[j]} vs ${flat2[j]}`,
            );
          }
        }
      }
    }
  }

  if (
    "effects" in node1 &&
    "effects" in node2 &&
    Array.isArray(node1.effects) &&
    Array.isArray(node2.effects)
  ) {
    if (node1.effects.length !== node2.effects.length) {
      console.log(
        `${currentPath}: effects count mismatch: ${node1.effects.length} vs ${node2.effects.length}`,
      );
    } else {
      for (let i = 0; i < node1.effects.length; i++) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const e1: any = node1.effects[i];
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const e2: any = node2.effects[i];
        if (e1.type !== e2.type) {
          console.log(
            `${currentPath}: effects[${i}].type mismatch: ${e1.type} vs ${e2.type}`,
          );
        } else if (
          typeof e1.radius === "number" &&
          typeof e2.radius === "number" &&
          Math.abs(e1.radius - e2.radius) > EPSILON
        ) {
          console.log(
            `${currentPath}: effects[${i}].radius mismatch: ${e1.radius} vs ${e2.radius}`,
          );
        }
      }
    }
  }

  if ("children" in node1 && "children" in node2) {
    const children1 = node1.children;
    const children2 = node2.children;

    if (children1.length !== children2.length) {
      return;
    }

    const children2Map = new Map(
      children2.map((child) => [child.name, child]),
    );

    for (const child1 of children1) {
      const child2 = children2Map.get(child1.name);
      if (child2) {
        await compareNodes(child1, child2, currentPath);
      }
    }
  }
}
