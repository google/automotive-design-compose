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

import { AnimatedNode, AnimatedNodeProps, Paint } from "../timeline/types";
import { hexToRgb } from "../utils/common";

type FigmaPaint =
  | Omit<SolidPaint, "type">
  | Omit<GradientPaint, "type">
  | Omit<ImagePaint, "type">
  | Omit<VideoPaint, "type">;

export async function cloneChildren(
  original: readonly SceneNode[],
  parent: FrameNode | ComponentNode | InstanceNode,
) {
  if (parent.type === "INSTANCE" || !("appendChild" in parent)) return;
  for (const child of original) {
    if (!("clone" in child)) continue;
    const newChild = child.clone();
    tagOriginalNodeId(newChild, child);
    parent.appendChild(newChild);
  }
}

export function tagOriginalNodeId(
  previewNode: SceneNode,
  originalNode: SceneNode,
) {
  if ("setPluginData" in previewNode) {
    previewNode.setPluginData("originalNodeId", originalNode.id);
  }
  if (
    previewNode.type === "INSTANCE" ||
    previewNode.type === "BOOLEAN_OPERATION"
  ) {
    return;
  }
  if ("children" in previewNode && "children" in originalNode) {
    const previewChildren = previewNode.children;
    const originalChildren = originalNode.children;
    // Assuming clone() preserves order and count, which it should.
    if (previewChildren.length === originalChildren.length) {
      for (let i = 0; i < previewChildren.length; i++) {
        tagOriginalNodeId(previewChildren[i], originalChildren[i]);
      }
    }
  }
}

/**
 * Recursively collects editable preview nodes indexed by flat layer name.
 * Never descends into `INSTANCE` or `BOOLEAN_OPERATION` nodes.
 */
function collectPreviewNodes(root: SceneNode): Map<string, SceneNode> {
  const nameMap = new Map<string, SceneNode>();
  const walk = (node: SceneNode) => {
    if (
      !("children" in node) ||
      node.type === "INSTANCE" ||
      node.type === "BOOLEAN_OPERATION"
    ) {
      return;
    }
    for (const child of node.children) {
      nameMap.set(child.name, child);
      walk(child);
    }
  };
  walk(root);
  return nameMap;
}

function isAutoLayoutControlledChild(node: SceneNode): boolean {
  const parent = node.parent;
  if (!parent || !("layoutMode" in parent)) return false;
  if (parent.layoutMode === "NONE") return false;
  if ("layoutPositioning" in node && node.layoutPositioning === "ABSOLUTE") {
    return false;
  }
  return true;
}

function stripBoundVariableKey(
  paint: Paint & { boundVariables?: Record<string, unknown> },
  key: string,
) {
  if (!paint.boundVariables) return;
  delete paint.boundVariables[key];
  if (Object.keys(paint.boundVariables).length === 0) {
    delete paint.boundVariables;
  }
}

function safeApply(label: string, fn: () => void) {
  try {
    fn();
  } catch (e) {
    console.warn(`Skipped preview property (${label}):`, e);
  }
}

/**
 * Updates the given preview container with the animated node properties.
 * Returns a promise that resolves when complete.
 */
export async function updateFigmaPreview(
  nodeId: string,
  animatedNodes: AnimatedNode[],
): Promise<void> {
  const instance = await figma.getNodeByIdAsync(nodeId);
  if (
    !instance ||
    instance.removed ||
    (instance.type !== "FRAME" &&
      instance.type !== "COMPONENT" &&
      instance.type !== "INSTANCE")
  ) {
    return;
  }

  const nameMap = collectPreviewNodes(instance);

  for (const animatedNode of animatedNodes) {
    const node: SceneNode | undefined =
      animatedNode.nodeName === "__ROOT__"
        ? instance
        : nameMap.get(animatedNode.nodeName);

    if (!node || node.removed) continue;

    if (animatedNode.originalNodeId && "setPluginData" in node) {
      safeApply("originalNodeId", () => {
        node.setPluginData("originalNodeId", animatedNode.originalNodeId!);
      });
    }

    const props = animatedNode.props;
    const isRoot = node === instance;

    if (
      !isRoot &&
      "relativeTransform" in node &&
      (props.x !== undefined ||
        props.y !== undefined ||
        props.rotation !== undefined) &&
      !isAutoLayoutControlledChild(node)
    ) {
      safeApply("relativeTransform", () => {
        const transform = node.relativeTransform;
        let angleInRadians = Math.atan2(transform[1][0], transform[0][0]);
        if (props.rotation !== undefined && Number.isFinite(props.rotation)) {
          angleInRadians = (-props.rotation * Math.PI) / 180;
        }
        const cos = Math.cos(angleInRadians);
        const sin = Math.sin(angleInRadians);
        const newTx =
          props.x !== undefined && Number.isFinite(props.x)
            ? props.x
            : transform[0][2];
        const newTy =
          props.y !== undefined && Number.isFinite(props.y)
            ? props.y
            : transform[1][2];

        node.relativeTransform = [
          [cos, -sin, newTx],
          [sin, cos, newTy],
        ];
      });
    }

    if (
      props.width !== undefined &&
      props.height !== undefined &&
      Number.isFinite(props.width) &&
      Number.isFinite(props.height) &&
      ("resizeWithoutConstraints" in node || "resize" in node)
    ) {
      safeApply("resize", () => {
        const w = Math.max(0.01, props.width!);
        const h = Math.max(0.01, props.height!);
        if ("resizeWithoutConstraints" in node) {
          node.resizeWithoutConstraints(w, h);
        } else if ("resize" in node) {
          node.resize(w, h);
        }
      });
    }

    if (
      props.opacity !== undefined &&
      Number.isFinite(props.opacity) &&
      "opacity" in node
    ) {
      safeApply("opacity", () => {
        node.opacity = Math.max(0, Math.min(1, props.opacity!));
      });
    }

    if ("visible" in node && !isRoot) {
      safeApply("visible", () => {
        if (props.visible !== undefined) {
          node.visible = props.visible;
        } else if (props.opacity !== undefined) {
          node.visible = props.opacity > 0;
        }
      });
    }

    if (props.cornerRadius !== undefined) {
      safeApply("cornerRadius", () => {
        if (Array.isArray(props.cornerRadius)) {
          if ("topLeftRadius" in node)
            node.topLeftRadius = props.cornerRadius[0];
          if ("topRightRadius" in node)
            node.topRightRadius = props.cornerRadius[1];
          if ("bottomRightRadius" in node)
            node.bottomRightRadius = props.cornerRadius[2];
          if ("bottomLeftRadius" in node)
            node.bottomLeftRadius = props.cornerRadius[3];
        } else if (
          typeof props.cornerRadius === "number" &&
          Number.isFinite(props.cornerRadius)
        ) {
          if ("topLeftRadius" in node) node.topLeftRadius = props.cornerRadius;
          if ("topRightRadius" in node)
            node.topRightRadius = props.cornerRadius;
          if ("bottomLeftRadius" in node)
            node.bottomLeftRadius = props.cornerRadius;
          if ("bottomRightRadius" in node)
            node.bottomRightRadius = props.cornerRadius;
        }
      });
    }
    if (
      props.topLeftRadius !== undefined &&
      Number.isFinite(props.topLeftRadius) &&
      "topLeftRadius" in node
    ) {
      safeApply("topLeftRadius", () => {
        node.topLeftRadius = props.topLeftRadius!;
      });
    }
    if (
      props.topRightRadius !== undefined &&
      Number.isFinite(props.topRightRadius) &&
      "topRightRadius" in node
    ) {
      safeApply("topRightRadius", () => {
        node.topRightRadius = props.topRightRadius!;
      });
    }
    if (
      props.bottomLeftRadius !== undefined &&
      Number.isFinite(props.bottomLeftRadius) &&
      "bottomLeftRadius" in node
    ) {
      safeApply("bottomLeftRadius", () => {
        node.bottomLeftRadius = props.bottomLeftRadius!;
      });
    }
    if (
      props.bottomRightRadius !== undefined &&
      Number.isFinite(props.bottomRightRadius) &&
      "bottomRightRadius" in node
    ) {
      safeApply("bottomRightRadius", () => {
        node.bottomRightRadius = props.bottomRightRadius!;
      });
    }

    const fillKeys = Object.keys(props).filter((k) => k.startsWith("fills."));
    if (fillKeys.length > 0 && "fills" in node && node.fills !== figma.mixed) {
      safeApply("fills", () => {
        const existingFills = Array.isArray(node.fills) ? node.fills : [];
        const newFills: Array<
          Paint & { boundVariables?: Record<string, unknown>; visible?: boolean }
        > = JSON.parse(JSON.stringify(existingFills));
        let fillsModified = false;

        for (const key of fillKeys) {
          const parts = key.split(".");
          const index = parseInt(parts[1], 10);
          if (!Number.isInteger(index) || index < 0 || index >= newFills.length)
            continue;
          const fillProp = parts.slice(2).join(".");
          const rawVal = props[key as keyof AnimatedNodeProps];

          if (fillProp === "solid" && typeof rawVal === "string") {
            const color = hexToRgb(rawVal);
            if (color && newFills[index].type === "SOLID") {
              newFills[index].color = {
                r: color.r / 255,
                g: color.g / 255,
                b: color.b / 255,
              };
              stripBoundVariableKey(newFills[index], "color");
              fillsModified = true;
            }
          } else if (
            fillProp === "solid.opacity" &&
            typeof rawVal === "number" &&
            Number.isFinite(rawVal)
          ) {
            const clamped = Math.max(0, Math.min(1, rawVal));
            if (index < newFills.length) {
              newFills[index].opacity = clamped;
              newFills[index].visible = clamped > 0;
              fillsModified = true;
            }
          } else if (fillProp === "gradient.stops" && index < newFills.length) {
            try {
              const stops =
                typeof rawVal === "string" ? JSON.parse(rawVal) : rawVal;
              if (Array.isArray(stops)) {
                newFills[index].gradientStops = stops.map(
                  (stop: { color: string; position: number }) => {
                    const color = hexToRgb(stop.color);
                    return {
                      position:
                        typeof stop.position === "number" ? stop.position : 0,
                      color: color
                        ? {
                            r: color.r / 255,
                            g: color.g / 255,
                            b: color.b / 255,
                            a: 1,
                          }
                        : { r: 0, g: 0, b: 0, a: 1 },
                    };
                  },
                );
                fillsModified = true;
              }
            } catch (e) {
              console.warn("Error parsing gradient stops from preview:", e);
            }
          } else if (
            fillProp === "gradient.positions" &&
            index < newFills.length &&
            typeof rawVal === "string"
          ) {
            try {
              newFills[index].gradientHandlePositions = JSON.parse(rawVal);
              fillsModified = true;
            } catch (e) {
              console.warn(
                "Error parsing gradient positions from preview:",
                e,
              );
            }
          }
        }

        if (fillsModified) {
          node.fills = newFills as unknown as typeof node.fills;
        }
      });
    }

    const strokeKeys = Object.keys(props).filter((k) =>
      k.startsWith("strokes."),
    );
    if (strokeKeys.length > 0 && "strokes" in node) {
      safeApply("strokes", () => {
        const existingStrokes = Array.isArray(node.strokes) ? node.strokes : [];
        const newStrokes: Array<
          Paint & { boundVariables?: Record<string, unknown>; visible?: boolean }
        > = JSON.parse(JSON.stringify(existingStrokes));
        let strokesModified = false;

        for (const key of strokeKeys) {
          const parts = key.split(".");
          const index = parseInt(parts[1], 10);
          if (!Number.isInteger(index) || index < 0 || index >= newStrokes.length)
            continue;
          const strokeProp = parts.slice(2).join(".");
          const rawVal = props[key as keyof AnimatedNodeProps];
          if (strokeProp === "solid" && typeof rawVal === "string") {
            const color = hexToRgb(rawVal);
            if (color && newStrokes[index].type === "SOLID") {
              newStrokes[index].color = {
                r: color.r / 255,
                g: color.g / 255,
                b: color.b / 255,
              };
              stripBoundVariableKey(newStrokes[index], "color");
              strokesModified = true;
            }
          } else if (
            strokeProp === "opacity" &&
            typeof rawVal === "number" &&
            Number.isFinite(rawVal)
          ) {
            const clamped = Math.max(0, Math.min(1, rawVal));
            newStrokes[index].opacity = clamped;
            newStrokes[index].visible = clamped > 0;
            strokesModified = true;
          }
        }
        if (strokesModified) {
          node.strokes = newStrokes as unknown as typeof node.strokes;
        }
      });
    }

    if (
      props.strokeWeight !== undefined &&
      Number.isFinite(props.strokeWeight) &&
      "strokeWeight" in node
    ) {
      safeApply("strokeWeight", () => {
        node.strokeWeight = props.strokeWeight!;
      });
    }
    if (props.arcData && node.type === "ELLIPSE" && "arcData" in node) {
      safeApply("arcData", () => {
        node.arcData = Object.assign({}, node.arcData, props.arcData);
      });
    }
  }
}
