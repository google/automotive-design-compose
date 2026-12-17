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

/* eslint-disable @typescript-eslint/no-explicit-any */
import {
  AnimationData,
  SerializedNode,
  Variant,
  VariantAnimationSpec,
  KeyframeTime,
  Timeline,
  Keyframe,
  Node,
  ArcData,
  AnimatedNodeProps,
  DecomposedTransform,
  AnimationNode,
  AnimatedNode,
} from "../timeline/types";
import {
  decomposeMatrix,
  invertMatrix,
  multiplyMatrix,
} from "../utils/common";
import { getNodePropertyValue } from "../utils/nodeProperty";
import { deserializeKeyframes } from "../timeline/serialization";
import {
  durationToSeconds,
  getAnimationSegment,
  resolveVariantSpec,
  resolveVariantCustomKeyframeData,
} from "../timeline/utils";

const ANIMATABLE_NODE_PROPS = [
  "x",
  "y",
  "rotation",
  "width",
  "height",
  "opacity",
  "visible",
  "cornerRadius",
  "topLeftRadius",
  "topRightRadius",
  "bottomLeftRadius",
  "bottomRightRadius",
  "arcData",
  "strokeWeight",
  "strokeTopWeight",
  "strokeRightWeight",
  "strokeBottomWeight",
  "strokeLeftWeight",
  "strokeWeights",
  "textColor",
  "fontSize",
  "fontWeight",
  "letterSpacing",
  "boxShadow",
  "textShadow",
  "shaderFallbackColor",
  "meterData",
] as const;

function valuesDiffer(a: unknown, b: unknown): boolean {
  if (a === b) return false;
  if (typeof a === "object" && typeof b === "object" && a && b) {
    return JSON.stringify(a) !== JSON.stringify(b);
  }
  return true;
}

/**
 * Service responsible for transforming Figma variant data into animation-ready structures.
 * It handles calculating keyframe timings, building the timeline data model, and extracting node properties.
 */
export class DataMapper {
  // Using a static instance or injecting the controller if needed for decomposition helper.
  // Alternatively, move decomposeMatrix to a static helper class.

  /**
   * Calculates the timeline positions for each variant based on animation specs.
   * @param variants The list of variants.
   * @returns An object containing the keyframe times and the total duration.
   */
  static calculateKeyframeData(
    variants: Variant[],
    activeTransitionsMap?:
      | { [variantName: string]: number }
      | Map<string, number>,
  ) {
    let currentTime = 0;
    const keyframeTimes: KeyframeTime[] = [];

    if (!variants || variants.length === 0) {
      return { keyframeTimes: [], totalTime: 1 };
    }

    variants.forEach((variant, index) => {
      keyframeTimes.push({
        time: currentTime,
        name: variant.name,
        index: index,
      });

      const animSourceVariant =
        index < variants.length - 1 ? variants[index + 1] : variants[0];

      if (animSourceVariant && variants.length > 1) {
        let delay = 0;
        let duration = 0;
        const anim = animSourceVariant.animation;
        if (anim) {
          const spec = resolveVariantSpec(
            anim,
            animSourceVariant.name,
            activeTransitionsMap,
          );

          if (spec) {
            if (spec.initial_delay) {
              delay =
                (spec.initial_delay.secs || 0) +
                (spec.initial_delay.nanos || 0) / 1e9;
            }
            if (spec.animation && spec.animation.Smooth) {
              const d = spec.animation.Smooth.duration;
              const val = (d.secs || 0) + (d.nanos || 0) / 1e9;
              if (val > 0) {
                duration = val;
              }
            }
          }
        }
        currentTime += delay + duration;
      }
    });
    let totalTime = currentTime > 0 ? currentTime : 1;
    const allZero =
      variants.length > 1 &&
      keyframeTimes.every((kt) => kt.time === 0) &&
      currentTime === 0;
    if (allZero) {
      keyframeTimes.forEach((kt, idx) => {
        kt.time = idx * 0.3;
      });
      totalTime = variants.length * 0.3;
    }
    // Always add a loop keyframe, even for single variants, so the timeline has a clear end point.
    // For single variants, this will simply create a loop back to the same (only) variant.
    keyframeTimes.push({
      time: totalTime,
      name: variants[0].name,
      index: 0,
      isLoop: true,
    });
    return { keyframeTimes, totalTime };
  }

  /**
   * The value a property is anchored at in a variant where its layer is missing.
   *
   * A layer that exists in only one variant of a transition fades in or out and keeps its
   * other properties, which is what the runtimes do for an unmatched node. So `opacity` is 0
   * and any other property takes the value of the nearest variant that has the layer: the
   * next one if there is one, otherwise an earlier one.
   * @param values The property's value in each variant, undefined where the layer is missing.
   * @param index The variant to anchor.
   * @param propName The property name.
   */
  static resolveMissingAnchorValue<T>(
    values: (T | undefined)[],
    index: number,
    propName: string,
  ): T | number {
    if (propName === "opacity") return 0;
    for (let i = index + 1; i < values.length; i++) {
      const value = values[i];
      if (value !== undefined) return value;
    }
    for (let i = index - 1; i >= 0; i--) {
      const value = values[i];
      if (value !== undefined) return value;
    }
    return 0;
  }

  /**
   * Populates a timeline with locked keyframes derived from variant data.
   */
  private static populateVariantKeyframes(
    timeline: Timeline,
    keyframeTimes: KeyframeTime[],
    values: (number | string | boolean | undefined)[],
    totalTime: number,
    nodePresence: boolean[],
    propName: string,
    nodeId: string,
  ) {
    keyframeTimes.forEach((kt: KeyframeTime) => {
      const vIndex = kt.index;
      let value = values[vIndex];
      let isMissing = false;

      if (!nodePresence[vIndex]) {
        isMissing = true;
        value = this.resolveMissingAnchorValue(values, vIndex, propName);
      } else if (value === undefined) {
        // Node present but property undefined (e.g. fill removed).
        // Default to 0 for numeric properties to ensure continuity (e.g. fade out).
        if (
          propName.endsWith("opacity") ||
          propName.endsWith("Radius") ||
          propName.endsWith("Weight")
        ) {
          value = 0;
        }
      }

      const keyframeId = kt.isLoop
        ? `${nodeId}-${propName}-loop`
        : `${nodeId}-${propName}-${vIndex}`;
      const keyframe: Keyframe = {
        id: keyframeId,
        position: kt.time / totalTime,
        value: value,
        locked: true,
        isMissing: isMissing,
        easing: "Inherit",
      };

      timeline.keyframes.push(keyframe);
    });
  }

  /**
   * Calculates keyframe times for a single focused `[fromVariant -> toVariant]` pair without a
   * loop-back segment. The timeline runs strictly from `0` (start pose) to `delay + duration`
   * (target pose).
   */
  static calculatePairKeyframeData(pairVariants: Variant[]): {
    keyframeTimes: KeyframeTime[];
    totalTime: number;
  } {
    if (!pairVariants || pairVariants.length === 0) {
      return { keyframeTimes: [], totalTime: 1 };
    }
    const fromVariant = pairVariants[0];
    const toVariant = pairVariants[pairVariants.length > 1 ? 1 : 0];
    const toIndex = pairVariants.length > 1 ? 1 : 0;

    let delay = 0;
    let duration = 0.3;
    const spec = resolveVariantSpec(toVariant?.animation, toVariant?.name);
    if (spec) {
      delay = durationToSeconds(spec.initial_delay);
      if (spec.animation?.Smooth) {
        duration = durationToSeconds(spec.animation.Smooth.duration);
      }
    }

    const rawTotal = delay + duration;
    const totalTime = rawTotal > 0 ? rawTotal : 0.01;

    return {
      keyframeTimes: [
        { time: 0, name: fromVariant.name, index: 0 },
        { time: totalTime, name: toVariant.name, index: toIndex },
      ],
      totalTime,
    };
  }

  /**
   * Shared timeline builder used by both single-pair projection and full multi-variant export.
   */
  private static buildAnimationData(
    variants: Variant[],
    serializedVariants: SerializedNode[],
    keyframeTimes: KeyframeTime[],
    totalTime: number,
    options: {
      rootName?: string;
      activeTransitionsMap?:
        | { [variantName: string]: number }
        | Map<string, number>;
      pairCustomKeyframes?: { [key: string]: string };
    },
  ): AnimationData {
    // Build a superset tree of nodes across all included variants.
    const nodesMap = new Map<string, Node>();
    const getOrCreateNode = (
      id: string,
      name: string,
      figmaId: string,
      nodeType?: string,
    ): Node => {
      if (!nodesMap.has(id)) {
        nodesMap.set(id, {
          id,
          figmaId,
          name,
          nodeType,
          children: [],
          timelines: [],
        });
      }
      return nodesMap.get(id)!;
    };

    serializedVariants.forEach((variantRoot) => {
      const traverse = (node: SerializedNode, parentId: string | null) => {
        const effectiveId = parentId === null ? "__ROOT__" : node.name;
        const timelineNode = getOrCreateNode(
          effectiveId,
          node.name,
          node.id,
          node.type,
        );

        if (parentId && parentId !== effectiveId) {
          const parentNode = nodesMap.get(parentId);
          if (
            parentNode &&
            !parentNode.children.find((c) => c.id === effectiveId)
          ) {
            parentNode.children.push(timelineNode);
          }
        }
        if (
          node.children &&
          node.type !== "INSTANCE" &&
          node.type !== "BOOLEAN_OPERATION"
        ) {
          node.children.forEach((child) => traverse(child, effectiveId));
        }
      };
      traverse(variantRoot, null);
    });

    const rootNode = nodesMap.get("__ROOT__");
    if (!rootNode) {
      return { nodes: [], duration: totalTime };
    }

    if (options.rootName) {
      rootNode.name = options.rootName;
    }

    const flattenNodes = (
      nodes: Node[],
      visited = new Set<string>(),
    ): Node[] => {
      const flat: Node[] = [];
      for (const node of nodes) {
        if (visited.has(node.id)) continue;
        visited.add(node.id);
        flat.push(node);
        flat.push(...flattenNodes(node.children, visited));
      }
      return flat;
    };

    const allNodes = flattenNodes([rootNode]);
    const isPairMode = options.pairCustomKeyframes !== undefined;
    const variantCount = serializedVariants.length;

    // Pre-collect per-variant animation node maps once (O(N * V) instead of O(N^2 * V)).
    const variantNodesMaps = serializedVariants.map((variant) => {
      const map = new Map<string, AnimationNode>();
      this.collectAnimationNodes(
        variant as unknown as AnimationNode,
        null,
        true,
        map,
      );
      return map;
    });

    allNodes.forEach((node) => {
      const properties: {
        [key: string]: (number | string | boolean | undefined)[];
      } = {};
      const nodePresence: boolean[] = new Array(variantCount).fill(false);

      variantNodesMaps.forEach((variantNodesMap, vIndex) => {
        const figmaNode = variantNodesMap.get(node.id);

        if (figmaNode) {
          nodePresence[vIndex] = true;
          ANIMATABLE_NODE_PROPS.forEach((p) => {
            const val = this.getNodePropertyValue(figmaNode, p);
            if (val !== undefined) {
              if (!properties[p]) {
                properties[p] = new Array(variantCount).fill(undefined);
              }
              properties[p][vIndex] = val;
            }
          });

          if (
            figmaNode.shaderUniforms &&
            typeof figmaNode.shaderUniforms === "object"
          ) {
            for (const uniformName of Object.keys(
              figmaNode.shaderUniforms as Record<string, unknown>,
            )) {
              const p = `shaderUniform.${uniformName}`;
              const val = this.getNodePropertyValue(figmaNode, p);
              if (val !== undefined) {
                if (!properties[p]) {
                  properties[p] = new Array(variantCount).fill(undefined);
                }
                properties[p][vIndex] = val;
              }
            }
          }

          if (figmaNode.fills && Array.isArray(figmaNode.fills)) {
            (figmaNode.fills as any[]).forEach((_fill: unknown, i: number) => {
              const fillProps = [
                `fills.${i}.solid`,
                `fills.${i}.solid.opacity`,
                `fills.${i}.gradient.positions`,
                `fills.${i}.gradient.stops`,
                `fills.${i}.gradient.opacity`,
                `fills.${i}.imageTransform`,
                `fills.${i}.opacity`,
                `fills.${i}.arc`,
              ];
              fillProps.forEach((p) => {
                const val = this.getNodePropertyValue(figmaNode, p);
                if (val !== 0 && val !== undefined) {
                  if (!properties[p]) {
                    properties[p] = new Array(variantCount).fill(undefined);
                  }
                  properties[p][vIndex] = val;
                }
              });
            });
          }

          if (figmaNode.strokes && Array.isArray(figmaNode.strokes)) {
            (figmaNode.strokes as any[]).forEach(
              (_stroke: unknown, i: number) => {
                const strokeProps = [
                  `strokes.${i}.solid`,
                  `strokes.${i}.opacity`,
                  `strokes.${i}.gradient.stops`,
                  `strokes.${i}.gradient.positions`,
                  `strokes.${i}.arc`,
                ];
                strokeProps.forEach((p) => {
                  const val = this.getNodePropertyValue(figmaNode, p);
                  if (val !== 0 && val !== undefined) {
                    if (!properties[p]) {
                      properties[p] = new Array(variantCount).fill(undefined);
                    }
                    properties[p][vIndex] = val;
                  }
                });
              },
            );
          }
        } else {
          nodePresence[vIndex] = false;
        }
      });

      for (const [propName, values] of Object.entries(properties)) {
        const isAnimated = isPairMode
          ? nodePresence[0] !== nodePresence[1] ||
            valuesDiffer(values[0], values[1])
          : values.some((v) => valuesDiffer(v, values[0]));
        if (isAnimated) {
          const timeline: Timeline = {
            id: `${node.id}-${propName}`,
            property: propName,
            keyframes: [],
          };
          this.populateVariantKeyframes(
            timeline,
            keyframeTimes,
            values,
            totalTime,
            nodePresence,
            propName,
            node.id,
          );
          node.timelines.push(timeline);
        }
      }

      const customMaps: Array<{ [key: string]: string } | undefined> = isPairMode
        ? [options.pairCustomKeyframes]
        : variants.map((variant) =>
            resolveVariantCustomKeyframeData(
              variant.animation,
              variant.name,
              options.activeTransitionsMap,
            ),
          );

      customMaps.forEach((kfData) => {
        if (!kfData) return;
        for (const timelineId in kfData) {
          if (timelineId.startsWith(`${node.id}-`)) {
            const propName = timelineId.substring(node.id.length + 1);
            if (!node.timelines.some((t) => t.property === propName)) {
              const timeline: Timeline = {
                id: timelineId,
                property: propName,
                keyframes: [],
                isCustom: true,
              };
              const values = properties[propName];
              if (values) {
                this.populateVariantKeyframes(
                  timeline,
                  keyframeTimes,
                  values,
                  totalTime,
                  nodePresence,
                  propName,
                  node.id,
                );
              }
              node.timelines.push(timeline);
            }
          }
        }
      });
    });

    allNodes.forEach((node) => {
      node.timelines.forEach((timeline) => {
        if (timeline.id === "variant-change") return;

        for (let i = 0; i < keyframeTimes.length - 1; i++) {
          const segment = getAnimationSegment(
            keyframeTimes[i].time / totalTime,
            keyframeTimes,
            totalTime,
            variants,
          );
          if (!segment) continue;

          const animSourceVariantIndex = keyframeTimes[i + 1].index;
          const animSourceVariant = variants[animSourceVariantIndex];

          const kfData = isPairMode
            ? options.pairCustomKeyframes
            : resolveVariantCustomKeyframeData(
                animSourceVariant?.animation,
                animSourceVariant?.name,
                options.activeTransitionsMap,
              );
          const serializedCustomKeyframes = kfData?.[timeline.id];
          if (!serializedCustomKeyframes) continue;

          const { keyframes: customKeyframes, targetEasing } =
            deserializeKeyframes(serializedCustomKeyframes);

          if (targetEasing && targetEasing !== "Inherit") {
            const endKeyframeTime = keyframeTimes[i + 1].time / totalTime;
            const endKeyframe = timeline.keyframes.find(
              (kf) => Math.abs(kf.position - endKeyframeTime) < 0.0001,
            );
            if (endKeyframe) {
              endKeyframe.easing = targetEasing as any;
            }
          }

          customKeyframes.forEach((customKf, kfIdx) => {
            const absolutePosition =
              segment.activeStartPos +
              customKf.fraction * segment.activeDuration;
            timeline.keyframes.push({
              id: `${timeline.id}-custom-${kfIdx}-${Math.random()
                .toString(36)
                .substr(2, 6)}`,
              position: absolutePosition,
              value: customKf.value as any,
              locked: false,
              easing: customKf.easing,
            });
          });
        }
        timeline.keyframes.sort((a, b) => a.position - b.position);
      });
    });

    return { nodes: [rootNode], duration: totalTime };
  }

  /**
   * Builds `AnimationData` scoped strictly to a single `[fromVariant -> toVariant]` transition
   * pair. Only properties that differ between the pair (plus custom timelines in
   * `customKeyframeData`) are included, with two locked anchors at `0` (`from`) and `1` (`to`).
   */
  static transformPairToAnimationData(
    fromVariant: Variant,
    toVariant: Variant,
    fromSerialized: SerializedNode,
    toSerialized: SerializedNode,
    activeSpec?: VariantAnimationSpec,
    customKeyframeData?: { [key: string]: string },
  ): {
    animationData: AnimationData;
    pairVariants: Variant[];
    pairSerializedVariants: SerializedNode[];
    keyframeTimes: KeyframeTime[];
    totalTime: number;
  } {
    const resolvedSpec =
      activeSpec || resolveVariantSpec(toVariant.animation, toVariant.name);
    const resolvedCustomKf =
      customKeyframeData !== undefined
        ? customKeyframeData
        : resolveVariantCustomKeyframeData(
            toVariant.animation,
            toVariant.name,
          ) || {};

    const syntheticToVariant: Variant = {
      name: toVariant.name,
      animation: {
        spec: resolvedSpec,
        transitions: [
          {
            from: fromVariant.name,
            to: toVariant.name,
            name: "ActivePair",
            spec: resolvedSpec,
            customKeyframeData: resolvedCustomKf,
          },
        ],
        customKeyframeData: resolvedCustomKf,
      },
    };

    const pairVariants: Variant[] = [fromVariant, syntheticToVariant];
    const pairSerializedVariants: SerializedNode[] = [
      fromSerialized,
      toSerialized,
    ];

    const { keyframeTimes, totalTime } =
      this.calculatePairKeyframeData(pairVariants);

    const rootName =
      fromVariant.name === toVariant.name
        ? toVariant.name
        : `${fromVariant.name} → ${toVariant.name}`;

    const animationData = this.buildAnimationData(
      pairVariants,
      pairSerializedVariants,
      keyframeTimes,
      totalTime,
      {
        rootName,
        pairCustomKeyframes: resolvedCustomKf,
      },
    );

    return {
      animationData,
      pairVariants,
      pairSerializedVariants,
      keyframeTimes,
      totalTime,
    };
  }

  /**
   * Transforms raw variant data into the internal `AnimationData` structure used by the timeline.
   * This involves creating timelines for changed properties and handling custom keyframes.
   * @param variants The list of variants with animation specs.
   * @param serializedVariants The serialized node data for each variant.
   * @returns The structured `AnimationData`.
   */
  static transformDataToAnimationData(
    variants: Variant[],
    serializedVariants: SerializedNode[],
    activeTransitionsMap?:
      | { [variantName: string]: number }
      | Map<string, number>,
  ): AnimationData {
    console.log("transformDataToAnimationData inputs:", {
      variantsLength: variants ? variants.length : 0,
      serializedVariantsLength: serializedVariants
        ? serializedVariants.length
        : 0,
    });

    if (
      !variants ||
      variants.length === 0 ||
      !serializedVariants ||
      serializedVariants.length === 0
    ) {
      console.warn(
        "transformDataToAnimationData: variants or serializedVariants is empty.",
      );
      return { nodes: [], duration: 1 };
    }

    const { keyframeTimes, totalTime } = this.calculateKeyframeData(
      variants,
      activeTransitionsMap,
    );

    return this.buildAnimationData(
      variants,
      serializedVariants,
      keyframeTimes,
      totalTime,
      { activeTransitionsMap },
    );
  }

  // Helper method for node property retrieval
  /**
   * Retrieves a specific property value from an animation node.
   * @param node The animation node.
   * @param propertyName The name of the property to retrieve (supports dot notation for nested props).
   * @returns The value of the property.
   */
  public static getNodePropertyValue(
    node: AnimationNode,
    propertyName: string,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ): any {
    return getNodePropertyValue(node, propertyName);
  }

  /**
   * Recursively flattening the node hierarchy into a map for easy access.
   * @param node The current node to process.
   * @param parentAbsTransform The absolute transform of the parent node.
   * @param isRoot Whether this is the root node.
   * @param map The map to store processed nodes.
   */
  public static collectAnimationNodes(
    node: AnimationNode,
    parentAbsTransform: AnimationNode | null, // Changed to AnimationNode to carry matrix info
    isRoot: boolean,
    map: Map<string, AnimationNode>,
  ) {
    if (node.visible === false) return;

    const currentAbsTransform = node.absoluteTransform || [
      [1, 0, 0],
      [0, 1, 0],
    ];
    let relativeLeft = 0;
    let relativeTop = 0;
    let decomposedLocal: DecomposedTransform;

    if (
      isRoot ||
      !parentAbsTransform ||
      !parentAbsTransform.absoluteTransform
    ) {
      const nodeAbsDecomposed = decomposeMatrix(currentAbsTransform);
      if (isRoot) {
        relativeLeft = 0;
        relativeTop = 0;
        decomposedLocal = nodeAbsDecomposed;
      } else {
        relativeLeft = nodeAbsDecomposed.translateX;
        relativeTop = nodeAbsDecomposed.translateY;
        decomposedLocal = nodeAbsDecomposed;
      }
    } else {
      const parentAbs = parentAbsTransform.absoluteTransform;
      const parentInv = invertMatrix(parentAbs);

      if (parentInv) {
        const relMatrix = multiplyMatrix(parentInv, currentAbsTransform);
        decomposedLocal = decomposeMatrix(relMatrix);
        relativeLeft = decomposedLocal.translateX;
        relativeTop = decomposedLocal.translateY;
      } else {
        // Fallback for non-invertible parent matrix
        const nodeAbsDecomposed = decomposeMatrix(currentAbsTransform);
        const parentAbsDecomposed = decomposeMatrix(parentAbs);
        relativeLeft =
          nodeAbsDecomposed.translateX - parentAbsDecomposed.translateX;
        relativeTop =
          nodeAbsDecomposed.translateY - parentAbsDecomposed.translateY;
        decomposedLocal = nodeAbsDecomposed;
      }
    }

    map.set(isRoot ? "__ROOT__" : node.name, {
      ...node,
      relativeLeft,
      relativeTop,
      decomposedTransform: decomposedLocal,
    });

    if (
      node.children &&
      node.type !== "INSTANCE" &&
      node.type !== "BOOLEAN_OPERATION"
    ) {
      node.children.forEach((child: AnimationNode) =>
        this.collectAnimationNodes(
          child,
          { ...node, absoluteTransform: currentAbsTransform },
          false,
          map,
        ),
      );
    }
  }

  /**
   * Recursively collects properties for all nodes to be sent to Figma for preview.
   * @param node The current node.
   * @param parentAbsTransform The absolute transform of the parent.
   * @param isRoot Whether this is the root node.
   * @param animatedNodes The list to populate with animated node properties.
   */
  public static collectNodesForPreview(
    node: AnimationNode,
    parentAbsTransform: AnimationNode | null, // Changed type to store matrix info
    isRoot: boolean,
    animatedNodes: AnimatedNode[],
  ) {
    // Similar logic to collectAnimationNodes for consistent preview
    const currentAbsTransform = node.absoluteTransform || [
      [1, 0, 0],
      [0, 1, 0],
    ];
    let relativeLeft = 0;
    let relativeTop = 0;
    let decomposedLocal: DecomposedTransform;

    if (
      isRoot ||
      !parentAbsTransform ||
      !parentAbsTransform.absoluteTransform
    ) {
      const nodeAbsDecomposed = decomposeMatrix(currentAbsTransform);
      if (isRoot) {
        relativeLeft = 0;
        relativeTop = 0;
        decomposedLocal = nodeAbsDecomposed;
      } else {
        relativeLeft = nodeAbsDecomposed.translateX;
        relativeTop = nodeAbsDecomposed.translateY;
        decomposedLocal = nodeAbsDecomposed;
      }
    } else {
      const parentAbs = parentAbsTransform.absoluteTransform;
      const parentInv = invertMatrix(parentAbs);
      if (parentInv) {
        const relMatrix = multiplyMatrix(parentInv, currentAbsTransform);
        decomposedLocal = decomposeMatrix(relMatrix);
        relativeLeft = decomposedLocal.translateX;
        relativeTop = decomposedLocal.translateY;
      } else {
        const nodeAbsDecomposed = decomposeMatrix(currentAbsTransform);
        const parentAbsDecomposed = decomposeMatrix(parentAbs);
        relativeLeft =
          nodeAbsDecomposed.translateX - parentAbsDecomposed.translateX;
        relativeTop =
          nodeAbsDecomposed.translateY - parentAbsDecomposed.translateY;
        decomposedLocal = nodeAbsDecomposed;
      }
    }

    const props: AnimatedNodeProps = {
      x: relativeLeft,
      y: relativeTop,
      rotation: decomposedLocal.angle,
      width: node.width as number,
      height: node.height as number,
      opacity: node.opacity as number,
      visible: node.visible as boolean,
      topLeftRadius:
        node.topLeftRadius !== undefined
          ? (node.topLeftRadius as number)
          : typeof node.cornerRadius === "number"
            ? (node.cornerRadius as number)
            : 0,
      topRightRadius:
        node.topRightRadius !== undefined
          ? (node.topRightRadius as number)
          : typeof node.cornerRadius === "number"
            ? (node.cornerRadius as number)
            : 0,
      bottomLeftRadius:
        node.bottomLeftRadius !== undefined
          ? (node.bottomLeftRadius as number)
          : typeof node.cornerRadius === "number"
            ? (node.cornerRadius as number)
            : 0,
      bottomRightRadius:
        node.bottomRightRadius !== undefined
          ? (node.bottomRightRadius as number)
          : typeof node.cornerRadius === "number"
            ? (node.cornerRadius as number)
            : 0,
      strokeWeight: node.strokeWeight as number,
    };
    if (node.fills) {
      props.fills = node.fills;
    }
    if (node.strokes) {
      props.strokes = node.strokes;
    }
    if (node.arcData) {
      props.arcData = node.arcData as ArcData;
    }
    animatedNodes.push({
      nodeName: isRoot ? "__ROOT__" : node.name,
      originalNodeId: node.id,
      props: props,
    });

    if (node.children) {
      node.children.forEach((child: AnimationNode) =>
        this.collectNodesForPreview(
          child,
          { ...node, absoluteTransform: currentAbsTransform },
          false,
          animatedNodes,
        ),
      );
    }
  }
}
