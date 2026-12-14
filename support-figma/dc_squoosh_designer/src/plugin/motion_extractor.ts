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
  MotionEntryTransitionRow,
  MotionExportResult,
  MotionExtractOptions,
  MotionExtractionWarning,
  MotionImportMode,
  MotionKeyframe,
  MotionManualKeyframeTracks,
  MotionReexportResult,
  MotionStalenessStatus,
  MotionTrack,
  NodeMotionExtraction,
  StoredMotionExport,
  StoredMotionOptions,
} from "./motion_types";

export const MOTION_STALE_STATUS_MESSAGE =
  "Out of date — press Import Motion again";

/** Name of the `* -> V` transition row written by an Entry-mode Motion export. */
export const MOTION_ENTRY_ANIMATION_NAME = "MotionEntry";

/** `property` of the export warning raised for nodes that use Figma animation styles. */
export const MOTION_ANIMATION_STYLES_PROPERTY = "animationStyles";

export const MOTION_ANIMATION_STYLES_UNSUPPORTED_REASON =
  "Figma animation styles (presets, saved styles and text animation) are not exported; recreate the animation with hand-made keyframes";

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
    ("manualKeyframeTracks" in node ||
      "animations" in node ||
      "animationStyles" in node)
  );
}

/** True when the node has at least one Figma animation style applied. Never throws. */
export function hasAnimationStyles(node: unknown): boolean {
  if (
    typeof node !== "object" ||
    node === null ||
    !("animationStyles" in node)
  ) {
    return false;
  }
  try {
    const styles = (node as MotionCapableNode).animationStyles;
    return Array.isArray(styles) && styles.length > 0;
  } catch {
    return false;
  }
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

/** JSON text with lexicographically sorted keys and `-0` normalized to `0`. */
export function canonicalMotionJson(value: unknown): string {
  return JSON.stringify(canonicalizeValue(value));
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
          a.id < b.id ? -1 : a.id > b.id ? 1 : a.duration - b.duration,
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

/** True when the node holds a non-empty Ambient export (`squoosh_ambient`). */
export function hasAmbientExport(node: MotionCapableNode): boolean {
  if (typeof node.getSharedPluginData !== "function") return false;
  const raw = node.getSharedPluginData("designcompose", "squoosh_ambient");
  return typeof raw === "string" && raw.trim().length > 0;
}

/**
 * Checks whether a node's exported `squoosh_ambient` payload matches its live Motion tracks.
 * Returns `MOTION_STALE_STATUS_MESSAGE` whenever the stored `source_hash` disagrees with the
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
    hasStoredPayload = true;
    const parsed = parseStoredAmbientEntry(
      node,
    ) as Partial<DcNodeAnimationJson> | null;
    if (parsed) {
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
    hasStoredPayload,
  };
}

const MAX_VALID_SPRING_BOUNCE = 0.999;
const MIN_VALID_SPRING_DAMPING = 1e-4;

export function mapMotionEasing(
  easing: MotionEasing | undefined,
  segmentDurationSecs: number,
  onWarning?: (reason: string) => void,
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
        if (
          !Number.isFinite(s.mass) ||
          s.mass <= 0 ||
          !Number.isFinite(s.stiffness) ||
          s.stiffness <= 0 ||
          !Number.isFinite(s.damping) ||
          s.damping <= MIN_VALID_SPRING_DAMPING
        ) {
          onWarning?.(
            `Custom spring easing (mass=${s.mass}, stiffness=${s.stiffness}, damping=${s.damping}) violates physical invariants (mass > 0, stiffness > 0, damping > ${MIN_VALID_SPRING_DAMPING}); falling back to Linear`,
          );
          return "Linear";
        }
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
      const rawBounce = s && typeof s.bounce === "number" ? s.bounce : 0.3;
      let bounce = rawBounce;
      if (!Number.isFinite(rawBounce)) {
        bounce = 0.3;
        onWarning?.(
          `Custom spring bounce (${rawBounce}) is not finite; clamped to ${bounce}`,
        );
      } else if (rawBounce < -1.0 || rawBounce > MAX_VALID_SPRING_BOUNCE) {
        bounce = Math.max(-1.0, Math.min(MAX_VALID_SPRING_BOUNCE, rawBounce));
        onWarning?.(
          `Custom spring bounce (${rawBounce}) is outside [-1.0, ${MAX_VALID_SPRING_BOUNCE}] (derived damping would be non-positive); clamped to ${bounce}`,
        );
      }
      return {
        Spring: {
          bounce,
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

type MotionTrackKind =
  | "scalar"
  | "vector"
  | "color"
  | "unsupported"
  | "unrecognised"
  | "none";

function hasOwn(obj: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

/** True for a track entry that holds something, whatever its shape. */
function hasTrackContent(val: unknown): boolean {
  if (!val) return false;
  if (Array.isArray(val)) return val.length > 0;
  if (isMotionTrack(val)) return val.keyframes.length > 0;
  if (typeof val === "object") return Object.keys(val).length > 0;
  return true;
}

/**
 * Decides how the exporter treats one top-level `manualKeyframeTracks` entry.
 *
 * - `"scalar"`, `"vector"`, `"color"`: exported.
 * - `"unsupported"`: holds keyframes on a track that is not exported; skipped with a warning.
 * - `"unrecognised"`: holds data in a shape the exporter cannot read; skipped without a warning.
 * - `"none"`: nothing to export or report.
 */
function classifyMotionTrackEntry(
  key: string,
  rawEntry: unknown,
): MotionTrackKind {
  if (!rawEntry) return "none";
  if (hasOwn(SCALAR_TRACK_ALLOWLIST, key) && isMotionTrack(rawEntry)) {
    return "scalar";
  }
  if (hasOwn(VECTOR_TRACK_ALLOWLIST, key) && isMotionTrack(rawEntry)) {
    return "vector";
  }
  if (key === "fills" || key === "strokes") {
    // A record of colour tracks by paint index. Anything else cannot be read.
    if (isTrackRecord(rawEntry) && !isMotionTrack(rawEntry)) return "color";
    return hasTrackContent(rawEntry) ? "unrecognised" : "none";
  }
  if (isMotionTrack(rawEntry)) {
    return rawEntry.keyframes.length > 0 ? "unsupported" : "none";
  }
  if (isTrackRecord(rawEntry)) {
    return Object.keys(rawEntry).length > 0 ? "unsupported" : "none";
  }
  return hasTrackContent(rawEntry) ? "unrecognised" : "none";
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
  return [...keyframes].sort((a, b) => a.timelinePosition - b.timelinePosition);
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
        kind: "bad_keyframe",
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
      easing: mapMotionEasing(kf.easing, segSecs, (reason) => {
        warnings.push({
          nodeId: node.id,
          nodeName: node.name,
          property: sourceKey,
          reason,
          kind: "bad_keyframe",
        });
      }),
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
        kind: "bad_keyframe",
      });
      continue;
    }
    const fraction = clamp01(kf.timelinePosition / durationSecs);
    const easing = mapMotionEasing(
      kf.easing,
      segmentDurationAt(sorted, i, durationSecs),
      (reason) => {
        warnings.push({
          nodeId: node.id,
          nodeName: node.name,
          property: sourceKey,
          reason,
          kind: "bad_keyframe",
        });
      },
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
        kind: "bad_keyframe",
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
      easing: mapMotionEasing(kf.easing, segSecs, (reason) => {
        warnings.push({
          nodeId: node.id,
          nodeName: node.name,
          property: sourceKey,
          reason,
          kind: "bad_keyframe",
        });
      }),
    });
  }

  if (outKeyframes.length === 0) return null;
  return { target_easing: "Linear", keyframes: outKeyframes };
}

/**
 * Extracts the Motion keyframes of a single node, ignoring its children.
 *
 * Besides the export item this reports the tracks that hold keyframes which do not reach the
 * export, completely (`skippedTracks`) or in part (`partialTracks`), so that the Motion audit sees
 * what the exporter does instead of classifying tracks a second time.
 */
export function extractNodeMotion(
  node: MotionCapableNode,
  options?: MotionExtractOptions,
): NodeMotionExtraction {
  const repeatType: DcRepeatTypeJson = options?.repeatType ?? "LoopForever";
  const direction: DcPlaybackDirectionJson = options?.direction ?? "Normal";
  const pivot: DcPivotJson = options?.pivot ?? DEFAULT_PIVOT;
  const initialDelay: DcDurationJson = options?.initialDelay ?? {
    secs: 0,
    nanos: 0,
  };
  const sourceFileVersion = options?.sourceFileVersion;
  const warnings: MotionExtractionWarning[] = [];
  const skippedTracks: string[] = [];
  const partialTracks: string[] = [];
  const result: NodeMotionExtraction = {
    item: null,
    warnings,
    skippedTracks,
    partialTracks,
  };

  const tracks = node.manualKeyframeTracks;
  if (!tracks) return result;

  const durationSecs = computeDurationSecs(node, tracks);
  const timelines: Record<string, DcCustomTimelineJson> = {};
  // Which track currently provides each exported property, and how many properties each track
  // wrote. A later track that drives the same property replaces the earlier one.
  const propertyOwner = new Map<string, string>();
  const writtenCount = new Map<string, number>();
  const droppedKeyframes = new Set<string>();
  const write = (dcProp: string, tl: DcCustomTimelineJson, label: string) => {
    timelines[dcProp] = tl;
    propertyOwner.set(dcProp, label);
    writtenCount.set(label, (writtenCount.get(label) ?? 0) + 1);
  };
  // `warningsBefore` is the number of warnings before the track was built; a growing list means
  // that some of its keyframes were dropped.
  const recordOutcome = (
    label: string,
    track: MotionTrack,
    written: boolean,
    warningsBefore: number,
  ) => {
    if (!written) {
      if (track.keyframes.length > 0) skippedTracks.push(label);
    } else if (warnings.length > warningsBefore) {
      droppedKeyframes.add(label);
    }
  };

  for (const key of Object.keys(tracks).sort()) {
    const rawEntry = tracks[key];
    const warningsBefore = warnings.length;

    switch (classifyMotionTrackEntry(key, rawEntry)) {
      case "scalar": {
        const mapping = SCALAR_TRACK_ALLOWLIST[key];
        const track = rawEntry as MotionTrack;
        const tl = buildScalarTimeline(
          track,
          mapping.defaultBase,
          durationSecs,
          warnings,
          node,
          key,
        );
        if (tl) write(mapping.dcProp, tl, key);
        recordOutcome(key, track, tl !== null, warningsBefore);
        break;
      }
      case "vector": {
        const mapping = VECTOR_TRACK_ALLOWLIST[key];
        const track = rawEntry as MotionTrack;
        const vec = buildVectorTimelines(
          track,
          mapping.defaultBase,
          durationSecs,
          warnings,
          node,
          key,
        );
        if (vec) {
          write(mapping.dcPropX, vec.x, key);
          write(mapping.dcPropY, vec.y, key);
        }
        recordOutcome(key, track, vec !== null, warningsBefore);
        break;
      }
      case "color": {
        const record = rawEntry as Record<string, MotionTrack>;
        for (const idx of Object.keys(record).sort()) {
          const subTrack = record[idx];
          const label = `${key}[${idx}]`;
          if (!isMotionTrack(subTrack)) {
            if (hasTrackContent(subTrack)) skippedTracks.push(label);
            continue;
          }
          const subWarningsBefore = warnings.length;
          const dcProp = `${key}.${idx}.solid`;
          const tl = buildColorTimeline(
            subTrack,
            durationSecs,
            warnings,
            node,
            label,
          );
          if (tl) write(dcProp, tl, label);
          recordOutcome(label, subTrack, tl !== null, subWarningsBefore);
        }
        break;
      }
      case "unsupported":
        warnings.push({
          nodeId: node.id,
          nodeName: node.name,
          property: key,
          reason: `Unsupported Figma Motion track '${key}' skipped`,
          kind: "unsupported_track",
        });
        skippedTracks.push(key);
        break;
      case "unrecognised":
        // Reported to the audit only; the import warnings stay as they were.
        skippedTracks.push(key);
        break;
      case "none":
        break;
    }
  }

  // A track that lost every property to a later track is skipped; one that lost some is partial.
  const ownedCount = new Map<string, number>();
  for (const owner of propertyOwner.values()) {
    ownedCount.set(owner, (ownedCount.get(owner) ?? 0) + 1);
  }
  for (const [label, written] of writtenCount) {
    const owned = ownedCount.get(label) ?? 0;
    if (owned === 0) {
      skippedTracks.push(label);
    } else if (owned < written || droppedKeyframes.has(label)) {
      partialTracks.push(label);
    }
  }
  skippedTracks.sort();
  partialTracks.sort();

  if (Object.keys(timelines).length === 0) return result;

  const sourceHash = computeMotionTracksHash(node, {
    repeatType,
    direction,
    pivot,
  });

  const nodeAnimation: DcNodeAnimationJson = {
    duration: secondsToDcDuration(durationSecs),
    initial_delay: { secs: initialDelay.secs, nanos: initialDelay.nanos },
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

  result.item = {
    node,
    nodeId: node.id,
    nodeName: node.name,
    nodeAnimation,
    sourceHash,
  };
  return result;
}

export function extractMotionFromNodeTree(
  root: MotionCapableNode,
  options?: MotionExtractOptions,
): {
  items: ExtractedNodeMotion[];
  warnings: MotionExtractionWarning[];
  apiAvailable: boolean;
} {
  const items: ExtractedNodeMotion[] = [];
  const warnings: MotionExtractionWarning[] = [];
  let apiAvailable = false;

  const visit = (node: MotionCapableNode) => {
    if (hasMotionApi(node)) {
      apiAvailable = true;
    }
    if (hasAnimationStyles(node)) {
      warnings.push({
        nodeId: node.id,
        nodeName: node.name,
        property: MOTION_ANIMATION_STYLES_PROPERTY,
        reason: MOTION_ANIMATION_STYLES_UNSUPPORTED_REASON,
        kind: "animation_styles",
      });
    }
    const extracted = extractNodeMotion(node, options);
    warnings.push(...extracted.warnings);
    if (extracted.item) {
      items.push(extracted.item);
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

function isWildcardTransitionTo(
  t: { from?: unknown; to?: unknown },
  variantName: string,
): boolean {
  return (t.from === "*" || t.from === "") && t.to === variantName;
}

function transitionName(t: { name?: unknown }): string {
  return typeof t.name === "string" && t.name.length > 0 ? t.name : "Default";
}

/**
 * Finds the `* -> variantName` row that an Entry-mode Motion export wrote into
 * `sharedPluginData["designcompose"]["squoosh"]`, using the same row identity as
 * `mergeMotionEntryIntoSquooshJson`. Returns `null` when there is no such row or the stored JSON
 * cannot be parsed.
 */
export function findMotionEntryTransition(
  squooshJson: string,
  variantName: string,
  animationName: string = MOTION_ENTRY_ANIMATION_NAME,
): Partial<MotionEntryTransitionRow> | null {
  const trimmed = typeof squooshJson === "string" ? squooshJson.trim() : "";
  if (trimmed.length === 0) return null;
  let parsed: LegacyOrMatrixSquooshData | null;
  try {
    parsed = JSON.parse(trimmed) as LegacyOrMatrixSquooshData | null;
  } catch {
    return null;
  }
  if (!parsed || !Array.isArray(parsed.transitions)) return null;
  const row = parsed.transitions.find(
    (t) =>
      typeof t === "object" &&
      t !== null &&
      isWildcardTransitionTo(t, variantName) &&
      transitionName(t) === animationName,
  );
  return (row as Partial<MotionEntryTransitionRow> | undefined) ?? null;
}

/** Builds the `* -> variantName` row that an Entry-mode Motion export stores. */
export function buildMotionEntryTransition(
  variantName: string,
  nodeAnimation: DcNodeAnimationJson,
  animationName: string = MOTION_ENTRY_ANIMATION_NAME,
): MotionEntryTransitionRow {
  return {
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
}

/**
 * True when a stored Entry row holds the timelines and duration that exporting `nodeAnimation`
 * would write. Repeat and direction are export options that the row does not let us recover, so
 * they are not compared. An Entry row stores no node id and no source hash; this comparison is the
 * only way to tell that a row came from a given node and is still current.
 */
export function motionEntryRowMatches(
  row: Partial<MotionEntryTransitionRow>,
  nodeAnimation: DcNodeAnimationJson,
): boolean {
  const expected = buildMotionEntryTransition("", nodeAnimation);
  const storedDuration = row.spec?.animation?.Smooth?.duration;
  return (
    canonicalMotionJson(row.timelines ?? null) ===
      canonicalMotionJson(expected.timelines) &&
    canonicalMotionJson(storedDuration ?? null) ===
      canonicalMotionJson(expected.spec.animation.Smooth.duration)
  );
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
    typeof options === "string" ? { animationName: options } : (options ?? {});
  const animationName =
    opts.animationName && opts.animationName.length > 0
      ? opts.animationName
      : MOTION_ENTRY_ANIMATION_NAME;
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

  const entryTransition = buildMotionEntryTransition(
    variantName,
    nodeAnimation,
    animationName,
  );

  const isWildcardMatch = (t: { from: string; to: string }) =>
    isWildcardTransitionTo(t, variantName);

  const sameNameIdx = matrix.transitions.findIndex(
    (t) => isWildcardMatch(t) && transitionName(t) === animationName,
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

  const conflictingIdx = matrix.transitions.findIndex((t) =>
    isWildcardMatch(t),
  );
  if (conflictingIdx >= 0) {
    const existingName = matrix.transitions[conflictingIdx].name || "Default";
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

/**
 * Finds the Entry-mode Motion row stored on a variant, or `null` when the variant has none.
 */
export function findMotionEntryRowOnVariant(
  variant: MotionCapableNode,
): Partial<MotionEntryTransitionRow> | null {
  if (typeof variant.getSharedPluginData !== "function") return null;
  return findMotionEntryTransition(
    variant.getSharedPluginData("designcompose", "squoosh"),
    variant.name,
  );
}

/**
 * Writes extracted Motion to plugin data.
 *
 * - `ambient`: stores each item on its own node (`squoosh_ambient`).
 * - `entry`: merges each item into the `* -> V` row of a variant (`squoosh`). The variant is the
 *   item's node when that node is a component, otherwise `fallbackVariant` (the selected component,
 *   if any). Items without a variant are reported as warnings.
 */
export function writeExtractedMotion(
  mode: MotionImportMode,
  items: readonly ExtractedNodeMotion[],
  fallbackVariant: MotionCapableNode | null,
  options?: { replaceExistingWildcard?: boolean },
): MotionExportResult {
  const warnings: MotionExtractionWarning[] = [];
  let importedCount = 0;

  if (mode === "ambient") {
    for (const item of items) {
      applyNodeAnimationToNode(item.node, item.nodeAnimation);
      importedCount += 1;
    }
    return { importedCount, warnings };
  }

  for (const item of items) {
    const targetVariant =
      item.node.type === "COMPONENT" && item.node.setSharedPluginData
        ? item.node
        : fallbackVariant;
    if (!targetVariant || !targetVariant.setSharedPluginData) {
      warnings.push({
        nodeId: item.nodeId,
        nodeName: item.nodeName,
        property: "entry",
        reason: "Entry (*->V) mode requires a Component or Variant selection",
        kind: "entry_needs_component",
      });
      continue;
    }
    const existing = targetVariant.getSharedPluginData
      ? targetVariant.getSharedPluginData("designcompose", "squoosh")
      : "";
    const merged = mergeMotionEntryIntoSquooshJson(
      existing,
      targetVariant.name,
      item.nodeAnimation,
      { replaceExistingWildcard: options?.replaceExistingWildcard === true },
    );
    const collisionWarning = merged.collisionDetected
      ? merged.warnings[merged.warnings.length - 1]
      : undefined;
    for (const w of merged.warnings) {
      warnings.push({
        nodeId: item.nodeId,
        nodeName: item.nodeName,
        property: "entry",
        reason: w,
        kind: w === collisionWarning ? "entry_collision" : "entry_note",
      });
    }
    if (merged.collisionDetected && !merged.replacedExisting) {
      continue;
    }
    targetVariant.setSharedPluginData("designcompose", "squoosh", merged.json);
    importedCount += 1;
  }
  return { importedCount, warnings };
}

/** Repeat of a layer that is exported for the first time. */
export const MOTION_DEFAULT_REPEAT: DcRepeatTypeJson = "LoopForever";

/** Direction of a layer that is exported for the first time. */
export const MOTION_DEFAULT_DIRECTION: DcPlaybackDirectionJson = "Normal";

/** Largest repeat count that the importer can read (an unsigned 32-bit number). */
const MAX_REPEAT_COUNT = 0xffffffff;

/** Lower case for the letters A to Z only, which is how the importer compares repeat names. */
function asciiLowerCase(text: string): string {
  return text.replace(/[A-Z]/g, (letter) => letter.toLowerCase());
}

interface ParsedStoredRepeat {
  repeat: DcRepeatTypeJson;
  /**
   * Set for a name that is neither `LoopForever` nor `NoRepeat`: the original text. The importer
   * plays such a layer once.
   */
  playedOnceName?: string;
}

/**
 * Reads a stored `repeat_type` the way the importer does (`RepeatType` in
 * `crates/dc_figma_import/src/animation_spec_schema.rs` and its conversion in
 * `animation_override.rs`), so that exporting a layer again never changes how it plays:
 *
 * - the text `LoopForever`, in any letter case, repeats forever;
 * - every other text plays once;
 * - `{ "Repeat": n }` with a whole number `n` from 0 to 4294967295 repeats `n` times.
 *
 * Returns `null` for a value that the importer cannot read at all.
 */
function parseStoredRepeat(value: unknown): ParsedStoredRepeat | null {
  if (typeof value === "string") {
    const name = asciiLowerCase(value);
    if (name === "loopforever") return { repeat: "LoopForever" };
    if (name === "norepeat") return { repeat: "NoRepeat" };
    return { repeat: "NoRepeat", playedOnceName: value };
  }
  if (typeof value === "object" && value !== null && !Array.isArray(value)) {
    const count = (value as { Repeat?: unknown }).Repeat;
    if (
      typeof count === "number" &&
      Number.isInteger(count) &&
      count >= 0 &&
      count <= MAX_REPEAT_COUNT
    ) {
      return { repeat: { Repeat: count } };
    }
  }
  return null;
}

/** The importer also reads the direction names in other spellings, such as `ALTERNATE`. */
function parseStoredDirection(value: unknown): DcPlaybackDirectionJson | null {
  if (typeof value !== "string") return null;
  switch (value.toLowerCase().replace(/^playback_direction_/, "")) {
    case "normal":
      return "Normal";
    case "reverse":
      return "Reverse";
    case "alternate":
      return "Alternate";
    default:
      return null;
  }
}

/** The stored Ambient export of a node as an object, or `null` when it cannot be read. */
function parseStoredAmbientEntry(
  node: MotionCapableNode,
): Record<string, unknown> | null {
  let stored: unknown;
  try {
    const parsed: unknown = JSON.parse(
      node.getSharedPluginData!("designcompose", "squoosh_ambient"),
    );
    stored = Array.isArray(parsed) ? parsed[0] : parsed;
  } catch {
    stored = null;
  }
  return typeof stored === "object" && stored !== null
    ? (stored as Record<string, unknown>)
    : null;
}

function storedOptionsOf(
  stored: Record<string, unknown> | null,
): StoredMotionOptions {
  const options: StoredMotionOptions = {
    hasExport: true,
    repeatType: MOTION_DEFAULT_REPEAT,
    direction: MOTION_DEFAULT_DIRECTION,
    invalid: [],
  };
  if (stored === null) {
    options.invalid.push("an export that cannot be read");
    return options;
  }

  const { repeat_type: storedRepeat, direction: storedDirection } = stored;
  if (storedRepeat === undefined) {
    options.repeatType = "NoRepeat";
  } else {
    const parsed = parseStoredRepeat(storedRepeat);
    if (parsed !== null) {
      options.repeatType = parsed.repeat;
      if (parsed.playedOnceName !== undefined) {
        options.repeatPlayedOnceName = parsed.playedOnceName;
      }
    } else {
      options.invalid.push(`repeat ${JSON.stringify(storedRepeat)}`);
    }
  }
  if (storedDirection !== undefined) {
    const direction = parseStoredDirection(storedDirection);
    if (direction !== null) {
      options.direction = direction;
    } else {
      options.invalid.push(`direction ${JSON.stringify(storedDirection)}`);
    }
  }
  const storedPivot = stored.pivot as Partial<DcPivotJson> | undefined;
  if (
    typeof storedPivot === "object" &&
    storedPivot !== null &&
    typeof storedPivot.x === "number" &&
    typeof storedPivot.y === "number" &&
    Number.isFinite(storedPivot.x) &&
    Number.isFinite(storedPivot.y) &&
    storedPivot.x >= 0 &&
    storedPivot.x <= 1 &&
    storedPivot.y >= 0 &&
    storedPivot.y <= 1 &&
    (storedPivot.x !== DEFAULT_PIVOT.x || storedPivot.y !== DEFAULT_PIVOT.y)
  ) {
    options.pivot = { x: storedPivot.x, y: storedPivot.y };
  }
  const storedDelay = stored.initial_delay as
    | Partial<DcDurationJson>
    | undefined;
  if (
    typeof storedDelay === "object" &&
    storedDelay !== null &&
    typeof storedDelay.secs === "number" &&
    typeof storedDelay.nanos === "number" &&
    Number.isFinite(storedDelay.secs) &&
    Number.isFinite(storedDelay.nanos) &&
    storedDelay.secs >= 0 &&
    storedDelay.nanos >= 0 &&
    storedDelay.nanos < 1_000_000_000 &&
    (Math.trunc(storedDelay.secs) !== 0 || Math.trunc(storedDelay.nanos) !== 0)
  ) {
    options.initialDelay = {
      secs: Math.trunc(storedDelay.secs),
      nanos: Math.trunc(storedDelay.nanos),
    };
  }
  if (
    typeof stored.source_file_version === "string" &&
    stored.source_file_version.length > 0
  ) {
    options.sourceFileVersion = stored.source_file_version;
  }
  return options;
}

/**
 * Reads the repeat and the direction that the Ambient export of a node stores, so that exporting
 * the node again keeps them.
 *
 * - A node without an export gets the defaults (`MOTION_DEFAULT_REPEAT`,
 *   `MOTION_DEFAULT_DIRECTION`).
 * - A missing value means what the importer makes of it: play once, in the normal direction.
 * - A repeat name that the importer does not know plays once there, so it is read as `NoRepeat`
 *   and the original name is returned in `repeatPlayedOnceName`.
 * - A value that the importer cannot read at all is replaced by the default and listed in
 *   `invalid`.
 */
export function readStoredMotionOptions(
  node: MotionCapableNode,
): StoredMotionOptions {
  if (!hasAmbientExport(node)) {
    return {
      hasExport: false,
      repeatType: MOTION_DEFAULT_REPEAT,
      direction: MOTION_DEFAULT_DIRECTION,
      invalid: [],
    };
  }
  return storedOptionsOf(parseStoredAmbientEntry(node));
}

/**
 * What the Ambient export of a node holds, for the Motion list: its options, the length of one
 * cycle and the animated properties. `null` for a node without an export.
 */
export function readStoredMotionExport(
  node: MotionCapableNode,
): StoredMotionExport | null {
  if (!hasAmbientExport(node)) return null;
  const stored = parseStoredAmbientEntry(node);
  const options = storedOptionsOf(stored);
  const summary: StoredMotionExport = {
    options,
    repeatReadable:
      stored !== null &&
      !options.invalid.some((text) => text.startsWith("repeat ")),
    durationMs: null,
    properties: [],
  };
  if (stored === null) {
    return summary;
  }
  const duration = stored.duration as Partial<DcDurationJson> | undefined;
  if (typeof duration === "object" && duration !== null) {
    const secs = typeof duration.secs === "number" ? duration.secs : 0;
    const nanos = typeof duration.nanos === "number" ? duration.nanos : 0;
    const durationMs = secs * 1000 + nanos / 1e6;
    if (Number.isFinite(durationMs) && durationMs >= 0) {
      summary.durationMs = durationMs;
    }
  }
  const timelines = stored.timelines;
  if (
    typeof timelines === "object" &&
    timelines !== null &&
    !Array.isArray(timelines)
  ) {
    summary.properties = Object.keys(timelines).sort();
  }
  return summary;
}

/** A result of `reexportMotionNode` calls that has counted nothing yet. */
export function emptyMotionReexportResult(): MotionReexportResult {
  return {
    apiAvailable: false,
    added: 0,
    updated: 0,
    unchanged: 0,
    warnings: [],
  };
}

/** What `reexportMotionNode` did with a node; `none` when it has no keyframes to export. */
export type MotionNodeReexportOutcome =
  | "added"
  | "updated"
  | "unchanged"
  | "none";

/**
 * Exports the Ambient Motion of one node again, without its children, and adds the outcome to
 * `result`. Throws when the Motion data of the node cannot be read.
 *
 * - The node keeps the repeat and the direction of its stored export (see
 *   `readStoredMotionOptions`); a node exported for the first time gets the defaults.
 *   `options.repeatType` sets the repeat instead; the direction is still kept.
 * - A node whose stored export already equals the new one is not written.
 * - A node that has an export but no exportable keyframes is left alone. The Motion audit reports
 *   it.
 */
export function reexportMotionNode(
  node: MotionCapableNode,
  result: MotionReexportResult,
  options?: { repeatType?: DcRepeatTypeJson },
): MotionNodeReexportOutcome {
  if (hasMotionApi(node)) result.apiAvailable = true;
  if (hasAnimationStyles(node)) {
    result.warnings.push({
      nodeId: node.id,
      nodeName: node.name,
      property: MOTION_ANIMATION_STYLES_PROPERTY,
      reason: MOTION_ANIMATION_STYLES_UNSUPPORTED_REASON,
      kind: "animation_styles",
    });
  }
  const stored = readStoredMotionOptions(node);
  const repeatOverride = options?.repeatType;
  const { item, warnings } = extractNodeMotion(node, {
    repeatType: repeatOverride ?? stored.repeatType,
    direction: stored.direction,
    pivot: stored.pivot,
    initialDelay: stored.initialDelay,
    sourceFileVersion: stored.sourceFileVersion,
  });
  result.warnings.push(...warnings);
  if (!item) return "none";

  if (
    repeatOverride === undefined &&
    stored.repeatPlayedOnceName !== undefined
  ) {
    result.warnings.push({
      nodeId: node.id,
      nodeName: node.name,
      property: "squoosh_ambient",
      reason: `The stored export had repeat ${JSON.stringify(stored.repeatPlayedOnceName)}. The importer plays every repeat name other than "LoopForever" once, so the layer keeps playing once and the export now says "NoRepeat"`,
      kind: "legacy_options",
    });
  }
  // With a repeat chosen by the designer only a direction can have been replaced.
  const invalid =
    repeatOverride === undefined
      ? stored.invalid
      : stored.invalid.filter((text) => !text.startsWith("repeat "));
  if (invalid.length > 0) {
    result.warnings.push({
      nodeId: node.id,
      nodeName: node.name,
      property: "squoosh_ambient",
      reason: `The stored export had ${invalid.join(" and ")}, which is not valid. The default was used instead (Repeat: Loop, Direction: Normal)`,
      kind: "legacy_options",
    });
  }
  if (stored.hasExport) {
    let same = false;
    try {
      same =
        canonicalMotionJson(
          JSON.parse(
            node.getSharedPluginData!("designcompose", "squoosh_ambient"),
          ),
        ) === canonicalMotionJson(item.nodeAnimation);
    } catch {
      same = false;
    }
    if (same) {
      result.unchanged += 1;
      return "unchanged";
    }
  }
  applyNodeAnimationToNode(node, item.nodeAnimation);
  if (stored.hasExport) {
    result.updated += 1;
    return "updated";
  }
  result.added += 1;
  return "added";
}

/** Outcome of `setStoredMotionRepeat`. */
export interface SetMotionRepeatResult {
  /** True when the repeat is now the wanted one. */
  ok: boolean;
  /** True when the export of the node was written. */
  written: boolean;
  /** Why nothing was done, when `ok` is false. */
  reason?: "no_export" | "unreadable";
  /** Warnings of the export, as for Import Motion. */
  warnings: MotionExtractionWarning[];
}

/**
 * Sets the repeat of the Ambient export of one node. Only a node that already holds an export
 * can be changed; nothing else on the node and no other node is touched.
 *
 * A node with exportable keyframes is exported again with the new repeat, which also brings an
 * out-of-date export up to date. The direction of the stored export is kept. A node whose
 * keyframes are gone keeps its stored export, with only the repeat replaced in it.
 */
export function setStoredMotionRepeat(
  node: MotionCapableNode,
  repeatType: "LoopForever" | "NoRepeat",
): SetMotionRepeatResult {
  if (!hasAmbientExport(node)) {
    return { ok: false, written: false, reason: "no_export", warnings: [] };
  }
  const result = emptyMotionReexportResult();
  const outcome = reexportMotionNode(node, result, { repeatType });
  if (outcome !== "none") {
    return {
      ok: true,
      written: outcome !== "unchanged",
      warnings: result.warnings,
    };
  }

  // No keyframes left to export: replace the repeat inside the stored export.
  const stored = parseStoredAmbientEntry(node);
  if (stored === null || !node.setSharedPluginData) {
    return {
      ok: false,
      written: false,
      reason: "unreadable",
      warnings: result.warnings,
    };
  }
  if (stored.repeat_type === repeatType) {
    return { ok: true, written: false, warnings: result.warnings };
  }
  stored.repeat_type = repeatType;
  node.setSharedPluginData(
    "designcompose",
    "squoosh_ambient",
    JSON.stringify(stored),
  );
  return { ok: true, written: true, warnings: result.warnings };
}

/**
 * Removes the Ambient export of one node, without its children. Returns true when there was an
 * export to remove.
 */
export function clearAmbientExport(node: MotionCapableNode): boolean {
  if (!hasAmbientExport(node) || !node.setSharedPluginData) return false;
  node.setSharedPluginData("designcompose", "squoosh_ambient", "");
  return true;
}
