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
  DcCustomKeyframeJson,
  DcCustomTimelineJson,
  DcDurationJson,
  DcEasingJson,
  DcNodeAnimationJson,
  DcPivotJson,
  DcPlaybackDirectionJson,
  DcRepeatTypeJson,
  DcRgbaColorJson,
  ExtractedNodeMotion,
  MergeMotionEntryOptions,
  MergeMotionEntryResult,
  MotionCapableNode,
  MotionEasing,
  MotionExtractionWarning,
  MotionKeyframe,
  MotionManualKeyframeTracks,
  MotionStalenessStatus,
  MotionTrack,
} from "./motion_types";

export const MOTION_STALE_STATUS_MESSAGE = "Out of date — re-export Motion";

const FNV1A64_OFFSET_BASIS = BigInt("0xcbf29ce484222325");
const FNV1A64_PRIME = BigInt("0x100000001b3");
const FNV1A64_MASK = BigInt("0xffffffffffffffff");
const DEFAULT_PIVOT: DcPivotJson = { x: 0.5, y: 0.5 };

const SCALAR_TRACK_ALLOWLIST: Record<
  string,
  { dcProp: string; defaultBase: number }
> = {
  TRANSLATION_X: { dcProp: "translateX", defaultBase: 0 },
  TRANSLATION_Y: { dcProp: "translateY", defaultBase: 0 },
  ROTATION: { dcProp: "rotation", defaultBase: 0 },
  SCALE_X: { dcProp: "scaleX", defaultBase: 1 },
  SCALE_Y: { dcProp: "scaleY", defaultBase: 1 },
  OPACITY: { dcProp: "opacity", defaultBase: 1 },
  WIDTH: { dcProp: "width", defaultBase: 0 },
  HEIGHT: { dcProp: "height", defaultBase: 0 },
  CORNER_RADIUS: { dcProp: "cornerRadius", defaultBase: 0 },
  RECTANGLE_TOP_LEFT_CORNER_RADIUS: { dcProp: "topLeftRadius", defaultBase: 0 },
  RECTANGLE_TOP_RIGHT_CORNER_RADIUS: {
    dcProp: "topRightRadius",
    defaultBase: 0,
  },
  RECTANGLE_BOTTOM_LEFT_CORNER_RADIUS: {
    dcProp: "bottomLeftRadius",
    defaultBase: 0,
  },
  RECTANGLE_BOTTOM_RIGHT_CORNER_RADIUS: {
    dcProp: "bottomRightRadius",
    defaultBase: 0,
  },
  STROKE_WEIGHT: { dcProp: "strokeWeight", defaultBase: 0 },
};

const VECTOR_TRACK_ALLOWLIST: Record<
  string,
  { dcPropX: string; dcPropY: string; defaultBase: { x: number; y: number } }
> = {
  TRANSLATION_XY: {
    dcPropX: "translateX",
    dcPropY: "translateY",
    defaultBase: { x: 0, y: 0 },
  },
  SCALE_XY: {
    dcPropX: "scaleX",
    dcPropY: "scaleY",
    defaultBase: { x: 1, y: 1 },
  },
};

export function hasMotionApi(node: unknown): boolean {
  return (
    typeof node === "object" &&
    node !== null &&
    ("manualKeyframeTracks" in node || "animations" in node)
  );
}

export function secondsToDcDuration(secs: number): DcDurationJson {
  const safeSecs = Number.isFinite(secs) && secs > 0 ? secs : 0;
  const totalMicros = Math.round(safeSecs * 1_000_000);
  return {
    secs: Math.floor(totalMicros / 1_000_000),
    nanos: (totalMicros % 1_000_000) * 1000,
  };
}

function encodeUtf8Bytes(input: string): number[] {
  const bytes: number[] = [];
  for (let i = 0; i < input.length; i++) {
    let cp = input.charCodeAt(i);
    if (cp >= 0xd800 && cp <= 0xdbff && i + 1 < input.length) {
      const low = input.charCodeAt(i + 1);
      if (low >= 0xdc00 && low <= 0xdfff) {
        cp = ((cp - 0xd800) << 10) + (low - 0xdc00) + 0x10000;
        i += 1;
      }
    }
    if (cp < 0x80) {
      bytes.push(cp);
    } else if (cp < 0x800) {
      bytes.push(0xc0 | (cp >> 6), 0x80 | (cp & 0x3f));
    } else if (cp < 0x10000) {
      bytes.push(
        0xe0 | (cp >> 12),
        0x80 | ((cp >> 6) & 0x3f),
        0x80 | (cp & 0x3f),
      );
    } else {
      bytes.push(
        0xf0 | (cp >> 18),
        0x80 | ((cp >> 12) & 0x3f),
        0x80 | ((cp >> 6) & 0x3f),
        0x80 | (cp & 0x3f),
      );
    }
  }
  return bytes;
}

function canonicalizeValue(value: unknown): unknown {
  if (typeof value === "number") {
    if (Object.is(value, -0)) {
      return 0;
    }
    return Number.isFinite(value) ? value : null;
  }
  if (value === null || typeof value !== "object") {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => canonicalizeValue(item));
  }
  const obj = value as Record<string, unknown>;
  const sorted: Record<string, unknown> = {};
  for (const key of Object.keys(obj).sort()) {
    const v = obj[key];
    if (v !== undefined) {
      sorted[key] = canonicalizeValue(v);
    }
  }
  return sorted;
}

function fnv1a64Hex(input: string): string {
  const bytes = encodeUtf8Bytes(input);
  let hash = FNV1A64_OFFSET_BASIS;
  for (let i = 0; i < bytes.length; i++) {
    hash ^= BigInt(bytes[i]);
    hash = (hash * FNV1A64_PRIME) & FNV1A64_MASK;
  }
  return hash.toString(16).padStart(16, "0");
}

/**
 * Pure deterministic 64-bit FNV-1a digest over the node's live Motion tracks and export options.
 *
 * Canonicalizes with lexicographically sorted keys and `-0` -> `0` normalization over
 * `{ manualKeyframeTracks, timelineDurations, repeatType, direction, pivot }`, returning
 * `"fnv1a64:v1:<16-hex>"`.
 */
export function computeMotionTracksHash(
  node: MotionCapableNode,
  options?: {
    repeatType?: DcRepeatTypeJson;
    direction?: DcPlaybackDirectionJson;
    pivot?: DcPivotJson;
  },
): string {
  const repeatType: DcRepeatTypeJson = options?.repeatType ?? "LoopForever";
  const direction: DcPlaybackDirectionJson = options?.direction ?? "Normal";
  const pivot: DcPivotJson = options?.pivot ?? DEFAULT_PIVOT;
  const timelineDurations = Array.isArray(node.timelines)
    ? [...node.timelines]
        .map((tl) => ({
          id: tl.id,
          duration: Object.is(tl.duration, -0) ? 0 : tl.duration,
        }))
        .sort((a, b) =>
          a.id < b.id
            ? -1
            : a.id > b.id
              ? 1
              : a.duration - b.duration,
        )
    : [];

  const canonicalPayload = canonicalizeValue({
    manualKeyframeTracks: node.manualKeyframeTracks ?? {},
    timelineDurations,
    repeatType,
    direction,
    pivot,
  });
  return `fnv1a64:v1:${fnv1a64Hex(JSON.stringify(canonicalPayload))}`;
}

/**
 * Checks whether a node's exported `squoosh_ambient` payload matches its live Motion tracks.
 * Returns `"Out of date — re-export Motion"` whenever the stored `source_hash` disagrees with the
 * freshly computed tracks hash.
 */
export function checkMotionStaleness(
  node: MotionCapableNode,
  options?: {
    repeatType?: DcRepeatTypeJson;
    direction?: DcPlaybackDirectionJson;
    pivot?: DcPivotJson;
  },
): MotionStalenessStatus {
  const rawStored = node.getSharedPluginData
    ? node.getSharedPluginData("designcompose", "squoosh_ambient")
    : "";
  let storedHash: string | null = null;
  let storedRepeat: DcRepeatTypeJson | undefined = options?.repeatType;
  let storedDirection: DcPlaybackDirectionJson | undefined = options?.direction;
  let storedPivot: DcPivotJson | undefined = options?.pivot;
  let hasStoredPayload = false;

  if (rawStored && rawStored.trim().length > 0) {
    try {
      const parsed = JSON.parse(rawStored) as Partial<DcNodeAnimationJson>;
      hasStoredPayload = true;
      storedHash =
        typeof parsed.source_hash === "string" ? parsed.source_hash : null;
      if (storedRepeat === undefined && parsed.repeat_type !== undefined) {
        storedRepeat = parsed.repeat_type;
      }
      if (storedDirection === undefined && parsed.direction !== undefined) {
        storedDirection = parsed.direction;
      }
      if (storedPivot === undefined && parsed.pivot !== undefined) {
        storedPivot = parsed.pivot;
      }
    } catch {
      hasStoredPayload = true;
      storedHash = null;
    }
  }

  const liveHash = computeMotionTracksHash(node, {
    repeatType: storedRepeat,
    direction: storedDirection,
    pivot: storedPivot,
  });

  const isStale = hasStoredPayload && storedHash !== liveHash;
  return {
    isStale,
    statusMessage: isStale ? MOTION_STALE_STATUS_MESSAGE : null,
    liveHash,
    storedHash,
  };
}

export function mapMotionEasing(
  easing: MotionEasing | undefined,
  segmentDurationSecs: number,
): DcEasingJson {
  if (!easing) {
    return "Linear";
  }

  switch (easing.type) {
    case "LINEAR":
      return "Linear";
    case "EASE_IN":
      return "EaseIn";
    case "EASE_OUT":
      return "EaseOut";
    case "EASE_IN_AND_OUT":
      return "EaseInOut";
    case "EASE_IN_BACK":
      return "EaseInBack";
    case "EASE_OUT_BACK":
      return "EaseOutBack";
    case "EASE_IN_AND_OUT_BACK":
      return "EaseInOutBack";
    case "HOLD":
      return "Hold";
    case "CUSTOM_CUBIC_BEZIER": {
      const b = easing.easingFunctionCubicBezier;
      if (!b) return "Linear";
      return { Bezier: { p0: b.x1, p1: b.y1, p2: b.x2, p3: b.y2 } };
    }
    case "GENTLE":
      return {
        Spring: { mass: 1, stiffness: 100, damping: 15, initial_velocity: 0 },
      };
    case "QUICK":
      return {
        Spring: { mass: 1, stiffness: 300, damping: 20, initial_velocity: 0 },
      };
    case "BOUNCY":
      return {
        Spring: { mass: 1, stiffness: 600, damping: 15, initial_velocity: 0 },
      };
    case "SLOW":
      return {
        Spring: { mass: 1, stiffness: 80, damping: 20, initial_velocity: 0 },
      };
    case "CUSTOM_SPRING": {
      const s = easing.easingFunctionSpring;
      if (
        s &&
        typeof s.mass === "number" &&
        typeof s.stiffness === "number" &&
        typeof s.damping === "number"
      ) {
        return {
          Spring: {
            mass: s.mass,
            stiffness: s.stiffness,
            damping: s.damping,
            initial_velocity: 0,
          },
        };
      }
      const dur =
        Number.isFinite(segmentDurationSecs) && segmentDurationSecs > 0
          ? Math.max(0.05, segmentDurationSecs)
          : 0.5;
      return {
        Spring: {
          bounce: s && typeof s.bounce === "number" ? s.bounce : 0.3,
          duration_secs: dur,
        },
      };
    }
    default:
      return "Linear";
  }
}

export function applyKeyframeOperation(
  rawValue: number,
  baseValue: number,
  op: "SET" | "OFFSET" | "SCALE" | undefined,
): number {
  switch (op) {
    case "OFFSET":
      return baseValue + rawValue;
    case "SCALE":
      return baseValue * rawValue;
    case "SET":
    default:
      return rawValue;
  }
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

function isMotionTrack(val: unknown): val is MotionTrack {
  return (
    typeof val === "object" &&
    val !== null &&
    "keyframes" in val &&
    Array.isArray((val as MotionTrack).keyframes)
  );
}

function isTrackRecord(val: unknown): val is Record<string, MotionTrack> {
  return typeof val === "object" && val !== null && !Array.isArray(val);
}

function isNonCenterPivot(pivot: DcPivotJson | undefined): boolean {
  if (!pivot) return false;
  return (
    Math.abs(pivot.x - DEFAULT_PIVOT.x) > 1e-4 ||
    Math.abs(pivot.y - DEFAULT_PIVOT.y) > 1e-4
  );
}

function collectAllTracks(tracks: MotionManualKeyframeTracks): MotionTrack[] {
  const result: MotionTrack[] = [];
  for (const key of Object.keys(tracks).sort()) {
    const entry = tracks[key];
    if (isMotionTrack(entry)) {
      result.push(entry);
    } else if (isTrackRecord(entry)) {
      for (const subKey of Object.keys(entry).sort()) {
        const sub = entry[subKey];
        if (isMotionTrack(sub)) {
          result.push(sub);
        }
      }
    }
  }
  return result;
}

function computeDurationSecs(
  node: MotionCapableNode,
  tracks: MotionManualKeyframeTracks,
): number {
  let maxDuration = 0;
  if (Array.isArray(node.timelines)) {
    for (const tl of node.timelines) {
      if (Number.isFinite(tl.duration) && tl.duration > maxDuration) {
        maxDuration = tl.duration;
      }
    }
  }
  for (const track of collectAllTracks(tracks)) {
    for (const kf of track.keyframes) {
      if (
        Number.isFinite(kf.timelinePosition) &&
        kf.timelinePosition > maxDuration
      ) {
        maxDuration = kf.timelinePosition;
      }
    }
  }
  return maxDuration > 0 ? maxDuration : 1.0;
}

function sortKeyframes(keyframes: readonly MotionKeyframe[]): MotionKeyframe[] {
  return [...keyframes].sort(
    (a, b) => a.timelinePosition - b.timelinePosition,
  );
}

function segmentDurationAt(
  sorted: readonly MotionKeyframe[],
  idx: number,
  totalDurationSecs: number,
): number {
  if (idx > 0) {
    const delta =
      sorted[idx].timelinePosition - sorted[idx - 1].timelinePosition;
    return delta > 0 ? delta : totalDurationSecs;
  }
  const firstPos = sorted[0].timelinePosition;
  return firstPos > 0 ? firstPos : totalDurationSecs;
}

function buildScalarTimeline(
  track: MotionTrack,
  defaultBase: number,
  durationSecs: number,
  warnings: MotionExtractionWarning[],
  node: MotionCapableNode,
  sourceKey: string,
): DcCustomTimelineJson | null {
  if (track.keyframes.length === 0) return null;
  const baseVal =
    track.baseValue?.type === "FLOAT" ? track.baseValue.value : defaultBase;
  const sorted = sortKeyframes(track.keyframes);
  const outKeyframes: DcCustomKeyframeJson[] = [];

  for (let i = 0; i < sorted.length; i++) {
    const kf = sorted[i];
    if (kf.value.type !== "FLOAT") {
      warnings.push({
        nodeId: node.id,
        nodeName: node.name,
        property: sourceKey,
        reason: `Expected FLOAT keyframe value, got ${kf.value.type}`,
      });
      continue;
    }
    const segSecs = segmentDurationAt(sorted, i, durationSecs);
    outKeyframes.push({
      fraction: clamp01(kf.timelinePosition / durationSecs),
      value_json: applyKeyframeOperation(
        kf.value.value,
        baseVal,
        kf.keyframeOperation,
      ),
      easing: mapMotionEasing(kf.easing, segSecs),
    });
  }

  if (outKeyframes.length === 0) return null;
  return { target_easing: "Linear", keyframes: outKeyframes };
}

function buildVectorTimelines(
  track: MotionTrack,
  defaultBase: { x: number; y: number },
  durationSecs: number,
  warnings: MotionExtractionWarning[],
  node: MotionCapableNode,
  sourceKey: string,
): { x: DcCustomTimelineJson; y: DcCustomTimelineJson } | null {
  if (track.keyframes.length === 0) return null;
  const baseVec =
    track.baseValue?.type === "VECTOR" ? track.baseValue.value : defaultBase;
  const sorted = sortKeyframes(track.keyframes);
  const kfsX: DcCustomKeyframeJson[] = [];
  const kfsY: DcCustomKeyframeJson[] = [];

  for (let i = 0; i < sorted.length; i++) {
    const kf = sorted[i];
    if (kf.value.type !== "VECTOR") {
      warnings.push({
        nodeId: node.id,
        nodeName: node.name,
        property: sourceKey,
        reason: `Expected VECTOR keyframe value, got ${kf.value.type}`,
      });
      continue;
    }
    const fraction = clamp01(kf.timelinePosition / durationSecs);
    const easing = mapMotionEasing(
      kf.easing,
      segmentDurationAt(sorted, i, durationSecs),
    );
    kfsX.push({
      fraction,
      value_json: applyKeyframeOperation(
        kf.value.value.x,
        baseVec.x,
        kf.keyframeOperation,
      ),
      easing,
    });
    kfsY.push({
      fraction,
      value_json: applyKeyframeOperation(
        kf.value.value.y,
        baseVec.y,
        kf.keyframeOperation,
      ),
      easing,
    });
  }

  if (kfsX.length === 0) return null;
  return {
    x: { target_easing: "Linear", keyframes: kfsX },
    y: { target_easing: "Linear", keyframes: kfsY },
  };
}

function buildColorTimeline(
  track: MotionTrack,
  durationSecs: number,
  warnings: MotionExtractionWarning[],
  node: MotionCapableNode,
  sourceKey: string,
): DcCustomTimelineJson | null {
  if (track.keyframes.length === 0) return null;
  const sorted = sortKeyframes(track.keyframes);
  const outKeyframes: DcCustomKeyframeJson[] = [];

  for (let i = 0; i < sorted.length; i++) {
    const kf = sorted[i];
    if (kf.value.type !== "COLOR") {
      warnings.push({
        nodeId: node.id,
        nodeName: node.name,
        property: sourceKey,
        reason: `Expected COLOR keyframe value, got ${kf.value.type}`,
      });
      continue;
    }
    const color: DcRgbaColorJson = {
      r: clamp01(kf.value.value.r),
      g: clamp01(kf.value.value.g),
      b: clamp01(kf.value.value.b),
      a: kf.value.value.a !== undefined ? clamp01(kf.value.value.a) : 1.0,
    };
    const segSecs = segmentDurationAt(sorted, i, durationSecs);
    outKeyframes.push({
      fraction: clamp01(kf.timelinePosition / durationSecs),
      value_json: color,
      easing: mapMotionEasing(kf.easing, segSecs),
    });
  }

  if (outKeyframes.length === 0) return null;
  return { target_easing: "Linear", keyframes: outKeyframes };
}

function extractSingleNodeAnimation(
  node: MotionCapableNode,
  repeatType: DcRepeatTypeJson,
  direction: DcPlaybackDirectionJson,
  pivot: DcPivotJson,
  sourceFileVersion: string | undefined,
  warnings: MotionExtractionWarning[],
): ExtractedNodeMotion | null {
  const tracks = node.manualKeyframeTracks;
  if (!tracks) return null;

  const durationSecs = computeDurationSecs(node, tracks);
  const timelines: Record<string, DcCustomTimelineJson> = {};

  for (const key of Object.keys(tracks).sort()) {
    const rawEntry = tracks[key];
    if (!rawEntry) continue;

    if (key in SCALAR_TRACK_ALLOWLIST && isMotionTrack(rawEntry)) {
      const mapping = SCALAR_TRACK_ALLOWLIST[key];
      const tl = buildScalarTimeline(
        rawEntry,
        mapping.defaultBase,
        durationSecs,
        warnings,
        node,
        key,
      );
      if (tl) timelines[mapping.dcProp] = tl;
      continue;
    }

    if (key in VECTOR_TRACK_ALLOWLIST && isMotionTrack(rawEntry)) {
      const mapping = VECTOR_TRACK_ALLOWLIST[key];
      const vec = buildVectorTimelines(
        rawEntry,
        mapping.defaultBase,
        durationSecs,
        warnings,
        node,
        key,
      );
      if (vec) {
        timelines[mapping.dcPropX] = vec.x;
        timelines[mapping.dcPropY] = vec.y;
      }
      continue;
    }

    if ((key === "fills" || key === "strokes") && isTrackRecord(rawEntry)) {
      for (const idx of Object.keys(rawEntry).sort()) {
        const subTrack = rawEntry[idx];
        if (!isMotionTrack(subTrack)) continue;
        const dcProp = `${key}.${idx}.solid`;
        const tl = buildColorTimeline(
          subTrack,
          durationSecs,
          warnings,
          node,
          `${key}[${idx}]`,
        );
        if (tl) timelines[dcProp] = tl;
      }
      continue;
    }

    if (isMotionTrack(rawEntry) || isTrackRecord(rawEntry)) {
      const hasContent = isMotionTrack(rawEntry)
        ? rawEntry.keyframes.length > 0
        : Object.keys(rawEntry).length > 0;
      if (hasContent) {
        warnings.push({
          nodeId: node.id,
          nodeName: node.name,
          property: key,
          reason: `Unsupported Figma Motion track '${key}' skipped`,
        });
      }
    }
  }

  if (Object.keys(timelines).length === 0) return null;

  const sourceHash = computeMotionTracksHash(node, {
    repeatType,
    direction,
    pivot,
  });

  const nodeAnimation: DcNodeAnimationJson = {
    duration: secondsToDcDuration(durationSecs),
    initial_delay: { secs: 0, nanos: 0 },
    repeat_type: repeatType,
    direction,
    trigger: "OnVisible",
    pivot: { x: pivot.x, y: pivot.y },
    timelines,
    source_hash: sourceHash,
    ...(sourceFileVersion !== undefined
      ? { source_file_version: sourceFileVersion }
      : {}),
  };

  return {
    node,
    nodeId: node.id,
    nodeName: node.name,
    nodeAnimation,
    sourceHash,
  };
}

export function extractMotionFromNodeTree(
  root: MotionCapableNode,
  options?: {
    repeatType?: DcRepeatTypeJson;
    direction?: DcPlaybackDirectionJson;
    pivot?: DcPivotJson;
    sourceFileVersion?: string;
  },
): {
  items: ExtractedNodeMotion[];
  warnings: MotionExtractionWarning[];
  apiAvailable: boolean;
} {
  const repeatType: DcRepeatTypeJson = options?.repeatType ?? "LoopForever";
  const direction: DcPlaybackDirectionJson = options?.direction ?? "Normal";
  const pivot: DcPivotJson = options?.pivot ?? DEFAULT_PIVOT;
  const items: ExtractedNodeMotion[] = [];
  const warnings: MotionExtractionWarning[] = [];
  let apiAvailable = false;

  const visit = (node: MotionCapableNode) => {
    if (hasMotionApi(node)) {
      apiAvailable = true;
    }
    const extracted = extractSingleNodeAnimation(
      node,
      repeatType,
      direction,
      pivot,
      options?.sourceFileVersion,
      warnings,
    );
    if (extracted) {
      items.push(extracted);
    }
    if (node.children) {
      for (const child of node.children) {
        visit(child);
      }
    }
  };

  visit(root);
  return { items, warnings, apiAvailable };
}

export function applyNodeAnimationToNode(
  node: MotionCapableNode,
  nodeAnimation: DcNodeAnimationJson,
): void {
  if (!node.setSharedPluginData) {
    throw new Error(
      `Node ${node.id} (${node.name}) does not support setSharedPluginData`,
    );
  }
  node.setSharedPluginData(
    "designcompose",
    "squoosh_ambient",
    JSON.stringify(nodeAnimation),
  );
}

interface LegacyOrMatrixSquooshData {
  default_spec?: unknown;
  transitions?: Array<{
    from: string;
    to: string;
    name?: string;
    spec?: unknown;
    timelines?: Record<string, DcCustomTimelineJson>;
    customKeyframeData?: Record<string, unknown>;
  }>;
  spec?: unknown;
  initial_delay?: unknown;
  animation?: unknown;
  interrupt_type?: unknown;
}

/**
 * Merges a Motion entry transition (`* -> variantName`) into `sharedPluginData["designcompose"]["squoosh"]`.
 *
 * - Detects ANY existing `* -> variantName` row regardless of `animation_name`.
 * - If an existing `* -> variantName` row has the same `animationName`, updates it idempotently.
 * - If an existing `* -> variantName` row has a different `animation_name` (such as the designer's
 *   explicit `"Default"` row), emits a collision warning and preserves that existing row untouched
 *   unless `options.replaceExistingWildcard === true` (never silently duplicating ambiguous `* -> V` rows).
 * - Sets default `interrupt_type` to `"Stop"`, wires `PlaybackDirection` into `Smooth.direction`,
 *   and warns if `nodeAnimation.pivot` is non-center `(0.5, 0.5)`.
 */
export function mergeMotionEntryIntoSquooshJson(
  existingSquooshJson: string,
  variantName: string,
  nodeAnimation: DcNodeAnimationJson,
  options?: string | MergeMotionEntryOptions,
): MergeMotionEntryResult {
  const opts: MergeMotionEntryOptions =
    typeof options === "string"
      ? { animationName: options }
      : (options ?? {});
  const animationName =
    opts.animationName && opts.animationName.length > 0
      ? opts.animationName
      : "MotionEntry";
  const replaceExistingWildcard = opts.replaceExistingWildcard === true;
  const warnings: string[] = [];

  if (isNonCenterPivot(nodeAnimation.pivot)) {
    const p = nodeAnimation.pivot!;
    warnings.push(
      `Non-center pivot (${p.x}, ${p.y}) on Motion entry '* -> ${variantName}' is not supported on transition matrix rows; falling back to center (0.5, 0.5)`,
    );
  }

  const trimmed = existingSquooshJson.trim();
  let matrix: {
    default_spec?: unknown;
    transitions: Array<{
      from: string;
      to: string;
      name: string;
      spec?: unknown;
      timelines?: Record<string, DcCustomTimelineJson>;
    }>;
  } = { transitions: [] };

  if (trimmed.length > 0) {
    const parsed = JSON.parse(trimmed) as LegacyOrMatrixSquooshData;
    if (Array.isArray(parsed.transitions)) {
      matrix = {
        ...(parsed.default_spec !== undefined
          ? { default_spec: parsed.default_spec }
          : {}),
        transitions: parsed.transitions.map((t) => ({
          ...t,
          name: t.name && t.name.length > 0 ? t.name : "Default",
        })),
      };
    } else if (parsed.spec !== undefined) {
      matrix = { default_spec: parsed.spec, transitions: [] };
    } else if (parsed.animation !== undefined) {
      matrix = { default_spec: parsed, transitions: [] };
    }
  }

  const entryTransition = {
    from: "*",
    to: variantName,
    name: animationName,
    spec: {
      initial_delay: nodeAnimation.initial_delay ?? { secs: 0, nanos: 0 },
      animation: {
        Smooth: {
          duration: nodeAnimation.duration,
          repeat_type: nodeAnimation.repeat_type,
          direction: nodeAnimation.direction ?? "Normal",
          easing: "Linear",
        },
      },
      interrupt_type: "Stop",
    },
    timelines: nodeAnimation.timelines,
  };

  const isWildcardMatch = (t: { from: string; to: string }) =>
    (t.from === "*" || t.from === "") && t.to === variantName;

  const sameNameIdx = matrix.transitions.findIndex(
    (t) =>
      isWildcardMatch(t) &&
      (t.name && t.name.length > 0 ? t.name : "Default") === animationName,
  );
  if (sameNameIdx >= 0) {
    matrix.transitions[sameNameIdx] = entryTransition;
    return {
      json: JSON.stringify(matrix),
      warnings,
      collisionDetected: false,
      replacedExisting: true,
    };
  }

  const conflictingIdx = matrix.transitions.findIndex((t) => isWildcardMatch(t));
  if (conflictingIdx >= 0) {
    const existingName =
      matrix.transitions[conflictingIdx].name || "Default";
    warnings.push(
      `Collision on '* -> ${variantName}': existing transition '${existingName}' already targets this variant; ${
        replaceExistingWildcard
          ? `replacing with '${animationName}'`
          : `preserving '${existingName}' (pass replaceExistingWildcard=true to replace)`
      }`,
    );
    if (replaceExistingWildcard) {
      matrix.transitions[conflictingIdx] = entryTransition;
      return {
        json: JSON.stringify(matrix),
        warnings,
        collisionDetected: true,
        replacedExisting: true,
      };
    }
    return {
      json: JSON.stringify(matrix),
      warnings,
      collisionDetected: true,
      replacedExisting: false,
    };
  }

  matrix.transitions.push(entryTransition);
  return {
    json: JSON.stringify(matrix),
    warnings,
    collisionDetected: false,
    replacedExisting: false,
  };
}
