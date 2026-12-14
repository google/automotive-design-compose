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
  AnimatedNode,
  AnimatedNodeProps,
  Paint,
  ShadowValue,
  StrokeWeights,
} from "../timeline/types";
import { hexToRgb, hexToRgba } from "../utils/common";
import { toTransformMatrix } from "../utils/propertyInterpolators";

type FigmaPaint = SolidPaint | GradientPaint | ImagePaint | VideoPaint;

function toFigmaGradientStops(
  rawStops: unknown,
): Array<{
  position: number;
  color: { r: number; g: number; b: number; a: number };
}> | null {
  const stops = typeof rawStops === "string" ? JSON.parse(rawStops) : rawStops;
  if (!Array.isArray(stops)) return null;
  return stops.map(
    (stop: { color: string; position: number; opacity?: number }) => {
      const rgba = hexToRgba(stop.color);
      const stopOpacity =
        typeof stop.opacity === "number" ? stop.opacity : 1;
      return {
        position: typeof stop.position === "number" ? stop.position : 0,
        color: rgba
          ? {
              r: rgba.r / 255,
              g: rgba.g / 255,
              b: rgba.b / 255,
              a: (rgba.a / 255) * stopOpacity,
            }
          : { r: 0, g: 0, b: 0, a: stopOpacity },
      };
    },
  );
}

function shadowToFigmaEffect(shadow: ShadowValue): DropShadowEffect | InnerShadowEffect {
  const rgba = hexToRgba(shadow.color) ?? { r: 0, g: 0, b: 0, a: 255 };
  return {
    type: shadow.inset ? "INNER_SHADOW" : "DROP_SHADOW",
    color: {
      r: rgba.r / 255,
      g: rgba.g / 255,
      b: rgba.b / 255,
      a: rgba.a / 255,
    },
    offset: { x: shadow.offsetX, y: shadow.offsetY },
    radius: Math.max(0, shadow.blurRadius),
    spread: shadow.spreadRadius ?? 0,
    visible: true,
    blendMode: "NORMAL",
  };
}

export async function cloneChildren(
  original: readonly SceneNode[],
  parent: FrameNode | ComponentNode | InstanceNode,
) {
  for (const child of original) {
    if (!("clone" in child)) continue;
    const newChild = child.clone();
    tagOriginalNodeId(newChild, child);
    if ("appendChild" in parent) {
      parent.appendChild(newChild);
    }
  }
}

export function tagOriginalNodeId(previewNode: SceneNode, originalNode: SceneNode) {
  if ("setPluginData" in previewNode) {
    previewNode.setPluginData("originalNodeId", originalNode.id);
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
 * Updates the given instance with the animated node properties.
 * Returns a promise that resolves when complete.
 */
export async function updateFigmaPreview(
  nodeId: string,
  animatedNodes: AnimatedNode[],
): Promise<void> {
  const instance = await figma.getNodeByIdAsync(nodeId);
  if (
    !instance ||
    (instance.type !== "FRAME" &&
      instance.type !== "COMPONENT" &&
      instance.type !== "INSTANCE")
  )
    return;

  const childrenMap = new Map<string, SceneNode>();
  const findChildren = (node: SceneNode) => {
    if ("children" in node) {
      for (const child of node.children) {
        childrenMap.set(child.name, child);
        findChildren(child);
      }
    }
  };
  findChildren(instance);

  animatedNodes.forEach((animatedNode) => {
    const node =
      animatedNode.nodeName === "__ROOT__"
        ? instance
        : childrenMap.get(animatedNode.nodeName);

    if (node) {
      if (animatedNode.originalNodeId && "setPluginData" in node) {
        node.setPluginData("originalNodeId", animatedNode.originalNodeId);
      }
      const props = animatedNode.props;
      try {
        if (
          animatedNode.nodeName !== "__ROOT__" &&
          "relativeTransform" in node &&
          (props.x !== undefined || props.y !== undefined || props.rotation !== undefined)
        ) {
          const transform = node.relativeTransform;
          
          let angleInRadians = Math.atan2(transform[1][0], transform[0][0]);
          if (props.rotation !== undefined) {
             angleInRadians = -props.rotation * Math.PI / 180;
          }
          const cos = Math.cos(angleInRadians);
          const sin = Math.sin(angleInRadians);

          const newTx = props.x !== undefined ? props.x : transform[0][2];
          const newTy = props.y !== undefined ? props.y : transform[1][2];

          const newTransform: [
            [number, number, number],
            [number, number, number],
          ] = [
              [cos, -sin, newTx],
              [sin,  cos, newTy],
            ];
          node.relativeTransform = newTransform;
        }
        if (
          props.width !== undefined &&
          props.height !== undefined &&
          "resize" in node
        ) {
          node.resize(props.width, props.height);
        }
        if (props.opacity !== undefined && "opacity" in node) {
          node.opacity = props.opacity;
        }
        if ("visible" in node) {
          if (props.visible !== undefined) {
            node.visible = props.visible;
          } else if (props.opacity !== undefined) {
            node.visible = props.opacity > 0;
          }
        }
        if (props.cornerRadius !== undefined) {
          if (Array.isArray(props.cornerRadius)) {
            if ("topLeftRadius" in node)
              node.topLeftRadius = props.cornerRadius[0];
            if ("topRightRadius" in node)
              node.topRightRadius = props.cornerRadius[1];
            if ("bottomRightRadius" in node)
              node.bottomRightRadius = props.cornerRadius[2];
            if ("bottomLeftRadius" in node)
              node.bottomLeftRadius = props.cornerRadius[3];
          } else {
            if ("topLeftRadius" in node)
              node.topLeftRadius = props.cornerRadius;
            if ("topRightRadius" in node)
              node.topRightRadius = props.cornerRadius;
            if ("bottomLeftRadius" in node)
              node.bottomLeftRadius = props.cornerRadius;
            if ("bottomRightRadius" in node)
              node.bottomRightRadius = props.cornerRadius;
          }
        }
        if (props.topLeftRadius !== undefined && "topLeftRadius" in node) {
          node.topLeftRadius = props.topLeftRadius;
        }
        if (props.topRightRadius !== undefined && "topRightRadius" in node) {
          node.topRightRadius = props.topRightRadius;
        }
        if (
          props.bottomLeftRadius !== undefined &&
          "bottomLeftRadius" in node
        ) {
          node.bottomLeftRadius = props.bottomLeftRadius;
        }
        if (
          props.bottomRightRadius !== undefined &&
          "bottomRightRadius" in node
        ) {
          node.bottomRightRadius = props.bottomRightRadius;
        }

        if ("fills" in node && node.fills && (node.fills as readonly Paint[]).length > 0) {
          const newFills: Paint[] = JSON.parse(JSON.stringify(node.fills));
          let fillsModified = false;
          for (const key in props) {
            if (key.startsWith("fills.")) {
              const parts = key.split(".");
              const index = parseInt(parts[1], 10);
              if (index < newFills.length) {
                const fillProp = parts.slice(2).join(".");
                if (fillProp === "solid") {
                  const color = hexToRgb(props[key as keyof AnimatedNodeProps] as string);
                  if (color) {
                    newFills[index].color = {
                      r: color.r / 255,
                      g: color.g / 255,
                      b: color.b / 255,
                    };
                    fillsModified = true;
                  }
                } else if (fillProp === "solid.opacity") {
                  newFills[index].opacity = props[key as keyof AnimatedNodeProps] as number;
                  fillsModified = true;
                } else if (fillProp === "gradient.stops") {
                  try {
                    const converted = toFigmaGradientStops(
                      props[key as keyof AnimatedNodeProps],
                    );
                    if (converted) {
                      newFills[index].gradientStops = converted;
                      fillsModified = true;
                    }
                  } catch (e) {
                    console.error("Error parsing gradient stops from preview", e);
                  }
                } else if (fillProp === "gradient.positions") {
                  try {
                    const rawPos = props[key as keyof AnimatedNodeProps];
                    newFills[index].gradientHandlePositions =
                      typeof rawPos === "string" ? JSON.parse(rawPos) : rawPos;
                    fillsModified = true;
                  } catch (e) {
                    console.error(
                      "Error parsing gradient positions from preview",
                      e,
                    );
                  }
                } else if (fillProp === "imageTransform") {
                  try {
                    const matrix = toTransformMatrix(
                      props[key as keyof AnimatedNodeProps],
                    );
                    if (matrix) {
                      newFills[index].imageTransform = matrix;
                      fillsModified = true;
                    }
                  } catch (e) {
                    console.error(
                      "Error parsing imageTransform from preview",
                      e,
                    );
                  }
                }
              }
            }
          }
          if (fillsModified) {
            node.fills = newFills as unknown as readonly FigmaPaint[];
          }
        }

        if ("strokes" in node && node.strokes && (node.strokes as readonly Paint[]).length > 0) {
          const newStrokes: Paint[] = JSON.parse(JSON.stringify(node.strokes));
          let strokesModified = false;
          for (const key in props) {
            if (key.startsWith("strokes.")) {
              const parts = key.split(".");
              const index = parseInt(parts[1], 10);
              if (index < newStrokes.length) {
                const strokeProp = parts.slice(2).join(".");
                if (strokeProp === "solid") {
                  const color = hexToRgb(props[key as keyof AnimatedNodeProps] as string);
                  if (color) {
                    newStrokes[index].color = {
                      r: color.r / 255,
                      g: color.g / 255,
                      b: color.b / 255,
                    };
                    strokesModified = true;
                  }
                } else if (strokeProp === "opacity") {
                  newStrokes[index].opacity = props[key as keyof AnimatedNodeProps] as number;
                  strokesModified = true;
                } else if (strokeProp === "gradient.stops") {
                  try {
                    const converted = toFigmaGradientStops(
                      props[key as keyof AnimatedNodeProps],
                    );
                    if (converted) {
                      newStrokes[index].gradientStops = converted;
                      strokesModified = true;
                    }
                  } catch (e) {
                    console.error("Error parsing stroke gradient stops from preview", e);
                  }
                } else if (strokeProp === "gradient.positions") {
                  try {
                    const rawPos = props[key as keyof AnimatedNodeProps];
                    newStrokes[index].gradientHandlePositions =
                      typeof rawPos === "string" ? JSON.parse(rawPos) : rawPos;
                    strokesModified = true;
                  } catch (e) {
                    console.error(
                      "Error parsing stroke gradient positions from preview",
                      e,
                    );
                  }
                }
              }
            }
          }
          if (strokesModified) {
            node.strokes = newStrokes as unknown as readonly FigmaPaint[];
          }
        }

        if (props.strokeWeight !== undefined && "strokeWeight" in node) {
          node.strokeWeight = props.strokeWeight;
        }
        if (props.strokeWeights && typeof props.strokeWeights === "object") {
          const sw = props.strokeWeights as StrokeWeights;
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const n = node as any;
          if ("strokeTopWeight" in node) n.strokeTopWeight = sw.top;
          if ("strokeRightWeight" in node) n.strokeRightWeight = sw.right;
          if ("strokeBottomWeight" in node) n.strokeBottomWeight = sw.bottom;
          if ("strokeLeftWeight" in node) n.strokeLeftWeight = sw.left;
        }
        if (props.strokeTopWeight !== undefined && "strokeTopWeight" in node) {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          (node as any).strokeTopWeight = props.strokeTopWeight;
        }
        if (props.strokeRightWeight !== undefined && "strokeRightWeight" in node) {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          (node as any).strokeRightWeight = props.strokeRightWeight;
        }
        if (props.strokeBottomWeight !== undefined && "strokeBottomWeight" in node) {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          (node as any).strokeBottomWeight = props.strokeBottomWeight;
        }
        if (props.strokeLeftWeight !== undefined && "strokeLeftWeight" in node) {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          (node as any).strokeLeftWeight = props.strokeLeftWeight;
        }
        if (node.type === "TEXT") {
          if (typeof props.textColor === "string") {
            const rgba = hexToRgba(props.textColor);
            if (rgba && Array.isArray(node.fills)) {
              const newTextFills: Paint[] = JSON.parse(JSON.stringify(node.fills));
              const solidIdx = newTextFills.findIndex((f) => f.type === "SOLID");
              if (solidIdx !== -1) {
                newTextFills[solidIdx].color = {
                  r: rgba.r / 255,
                  g: rgba.g / 255,
                  b: rgba.b / 255,
                };
                newTextFills[solidIdx].opacity = rgba.a / 255;
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                node.fills = newTextFills as any;
              }
            }
          }
          if (typeof props.fontSize === "number" && props.fontSize > 0) {
            node.fontSize = props.fontSize;
          }
          if (typeof props.letterSpacing === "number") {
            node.letterSpacing = { value: props.letterSpacing, unit: "PIXELS" };
          }
        }
        if ("effects" in node) {
          if (Array.isArray(props.boxShadow)) {
            const nonShadowEffects = (node.effects as readonly Effect[]).filter(
              (ef) => ef.type !== "DROP_SHADOW" && ef.type !== "INNER_SHADOW",
            );
            const shadowEffects = props.boxShadow.map(shadowToFigmaEffect);
            node.effects = [...nonShadowEffects, ...shadowEffects];
          } else if (props.textShadow && typeof props.textShadow === "object") {
            const nonShadowEffects = (node.effects as readonly Effect[]).filter(
              (ef) => ef.type !== "DROP_SHADOW" && ef.type !== "INNER_SHADOW",
            );
            node.effects = [
              ...nonShadowEffects,
              shadowToFigmaEffect(props.textShadow as ShadowValue),
            ];
          }
        }
        if (props.arcData && node.type === "ELLIPSE" && "arcData" in node) {
          node.arcData = Object.assign({}, node.arcData, props.arcData);
        }
      } catch (e) {
        console.error("Error applying property:", e);
      }
    }
  });
}
