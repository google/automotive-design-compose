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

export type MotionEasingType =
  | "LINEAR"
  | "EASE_IN"
  | "EASE_OUT"
  | "EASE_IN_AND_OUT"
  | "EASE_IN_BACK"
  | "EASE_OUT_BACK"
  | "EASE_IN_AND_OUT_BACK"
  | "CUSTOM_CUBIC_BEZIER"
  | "HOLD"
  | "GENTLE"
  | "QUICK"
  | "BOUNCY"
  | "SLOW"
  | "CUSTOM_SPRING";

export interface MotionEasing {
  type: MotionEasingType;
  easingFunctionCubicBezier?: {
    x1: number;
    y1: number;
    x2: number;
    y2: number;
  };
  easingFunctionSpring?: {
    mass?: number;
    stiffness?: number;
    damping?: number;
    bounce?: number;
  };
}

export type MotionKeyframeValue =
  | { type: "FLOAT"; value: number }
  | { type: "VECTOR"; value: { x: number; y: number } }
  | { type: "COLOR"; value: { r: number; g: number; b: number; a?: number } };

export interface MotionKeyframe {
  timelinePosition: number;
  value: MotionKeyframeValue;
  easing?: MotionEasing;
  keyframeOperation?: "SET" | "OFFSET" | "SCALE";
}

export interface MotionTrack {
  id?: string;
  baseValue?: MotionKeyframeValue;
  keyframes: MotionKeyframe[];
}

export interface MotionTimelineMeta {
  id: string;
  duration: number;
}

export interface MotionManualKeyframeTracks {
  TRANSLATION_X?: MotionTrack;
  TRANSLATION_Y?: MotionTrack;
  TRANSLATION_XY?: MotionTrack;
  ROTATION?: MotionTrack;
  SCALE_X?: MotionTrack;
  SCALE_Y?: MotionTrack;
  SCALE_XY?: MotionTrack;
  OPACITY?: MotionTrack;
  WIDTH?: MotionTrack;
  HEIGHT?: MotionTrack;
  CORNER_RADIUS?: MotionTrack;
  RECTANGLE_TOP_LEFT_CORNER_RADIUS?: MotionTrack;
  RECTANGLE_TOP_RIGHT_CORNER_RADIUS?: MotionTrack;
  RECTANGLE_BOTTOM_LEFT_CORNER_RADIUS?: MotionTrack;
  RECTANGLE_BOTTOM_RIGHT_CORNER_RADIUS?: MotionTrack;
  STROKE_WEIGHT?: MotionTrack;
  fills?: Record<string, MotionTrack>;
  strokes?: Record<string, MotionTrack>;
  effects?: Record<string, MotionTrack>;
  [key: string]: unknown;
}

export interface MotionCapableNode {
  id: string;
  name: string;
  type: string;
  /** `false` for a hidden layer. The importer ignores hidden layers and their children. */
  visible?: boolean;
  manualKeyframeTracks?: MotionManualKeyframeTracks;
  animations?: unknown[];
  /**
   * Figma animation styles applied to the node (first-party presets, saved styles and text
   * animation). Figma does not expand these into `manualKeyframeTracks`, so they are not exported.
   */
  animationStyles?: readonly unknown[];
  timelines?: MotionTimelineMeta[];
  children?: readonly MotionCapableNode[];
  getSharedPluginData?: (ns: string, key: string) => string;
  setSharedPluginData?: (ns: string, key: string, value: string) => void;
}

export interface DcDurationJson {
  secs: number;
  nanos: number;
}

export interface DcBezierJson {
  p0: number;
  p1: number;
  p2: number;
  p3: number;
}

export interface DcSpringJson {
  mass?: number;
  stiffness?: number;
  damping?: number;
  initial_velocity?: number;
  bounce?: number;
  duration_secs?: number;
}

export type DcEasingJson =
  | string
  | { Bezier: DcBezierJson }
  | { Spring: DcSpringJson };

export type DcRepeatTypeJson = "NoRepeat" | "LoopForever" | { Repeat: number };

export type DcPlaybackDirectionJson = "Normal" | "Reverse" | "Alternate";

export type DcAnimationTriggerJson = "OnVisible" | "Unspecified";

export interface DcPivotJson {
  x: number;
  y: number;
}

export interface DcRgbaColorJson {
  r: number;
  g: number;
  b: number;
  a: number;
}

export interface DcCustomKeyframeJson {
  fraction: number;
  value_json: number | DcRgbaColorJson;
  easing: DcEasingJson;
}

export interface DcCustomTimelineJson {
  target_easing: DcEasingJson;
  keyframes: DcCustomKeyframeJson[];
}

export interface DcNodeAnimationJson {
  duration: DcDurationJson;
  initial_delay?: DcDurationJson;
  repeat_type: DcRepeatTypeJson;
  direction: DcPlaybackDirectionJson;
  trigger: DcAnimationTriggerJson;
  pivot?: DcPivotJson;
  timelines: Record<string, DcCustomTimelineJson>;
  source_hash?: string;
  source_file_version?: string;
}

export type MotionImportMode = "ambient" | "entry";

/** What an extraction warning is about; see `motion_issues.ts` for how each kind is presented. */
export type MotionExtractionWarningKind =
  /** The node uses Figma animation styles, which are not exported. */
  | "animation_styles"
  /** A track that is not exported. */
  | "unsupported_track"
  /** A keyframe whose value type does not fit its track. */
  | "bad_keyframe"
  /** Entry mode: the node is not inside a selected component. */
  | "entry_needs_component"
  /** Entry mode: the variant already has a `* -> V` transition with another name. */
  | "entry_collision"
  /** Entry mode: other notes from merging the row, for example an unsupported pivot. */
  | "entry_note"
  /**
   * The stored repeat or direction of a layer was rewritten: a repeat name that the importer plays
   * once became `NoRepeat`, or a value that the importer cannot read became the default.
   */
  | "legacy_options";

export interface MotionExtractionWarning {
  nodeId: string;
  nodeName: string;
  property: string;
  reason: string;
  kind?: MotionExtractionWarningKind;
}

export interface MotionExtractOptions {
  repeatType?: DcRepeatTypeJson;
  direction?: DcPlaybackDirectionJson;
  pivot?: DcPivotJson;
  initialDelay?: DcDurationJson;
  sourceFileVersion?: string;
}

/** Result of exporting the Motion keyframes of one node, without its children. */
export interface NodeMotionExtraction {
  /** `null` when the node has no keyframes that can be exported. */
  item: ExtractedNodeMotion | null;
  warnings: MotionExtractionWarning[];
  /**
   * Tracks that hold keyframes of which nothing reaches the export, for example `effects` or
   * `fills[2]`: unsupported tracks, tracks in a shape the exporter does not recognise, supported
   * tracks whose keyframes all have an unexpected value type, and tracks replaced by another track
   * that drives the same property (`TRANSLATION_X` next to `TRANSLATION_XY`).
   */
  skippedTracks: string[];
  /** Tracks that are exported without some of their keyframes or one of their two axes. */
  partialTracks: string[];
}

/** A `* -> V` row written into `squoosh` plugin data by an Entry-mode Motion export. */
export interface MotionEntryTransitionRow {
  from: string;
  to: string;
  name: string;
  spec: {
    initial_delay: DcDurationJson;
    animation: {
      Smooth: {
        duration: DcDurationJson;
        repeat_type: DcRepeatTypeJson;
        direction: DcPlaybackDirectionJson;
        easing: DcEasingJson;
      };
    };
    interrupt_type: string;
  };
  timelines: Record<string, DcCustomTimelineJson>;
}

export interface ExtractedNodeMotion {
  node: MotionCapableNode;
  nodeId: string;
  nodeName: string;
  nodeAnimation: DcNodeAnimationJson;
  sourceHash: string;
}

export interface MotionStalenessStatus {
  isStale: boolean;
  statusMessage: string | null;
  liveHash: string;
  storedHash: string | null;
  /** True when the node holds an Ambient export (`squoosh_ambient`), readable or not. */
  hasStoredPayload: boolean;
}

/** Outcome of writing extracted Motion to plugin data in Ambient or Entry mode. */
export interface MotionExportResult {
  importedCount: number;
  warnings: MotionExtractionWarning[];
}

/** The repeat and direction stored in the Ambient export of a node. */
export interface StoredMotionOptions {
  /** True when the node holds an Ambient export, readable or not. */
  hasExport: boolean;
  /**
   * The stored repeat as the importer reads it: `NoRepeat` when it is missing or an unknown name,
   * the default when the importer cannot read it.
   */
  repeatType: DcRepeatTypeJson;
  /**
   * The stored repeat name when it is one that the importer does not know and therefore plays
   * once, for example `"PingPong"`. `repeatType` is then `NoRepeat`.
   */
  repeatPlayedOnceName?: string;
  /** The stored direction, or the default when it is missing or not valid. */
  direction: DcPlaybackDirectionJson;
  /** The stored pivot when valid, preserved across re-exports. */
  pivot?: DcPivotJson;
  /** The stored initial_delay when valid, preserved across re-exports. */
  initialDelay?: DcDurationJson;
  /** The stored source_file_version when present, preserved across re-exports. */
  sourceFileVersion?: string;
  /**
   * Stored values that the importer cannot read and that were replaced by the default, as text
   * for a message. Empty when all is well.
   */
  invalid: string[];
}

/**
 * What the Ambient export of a node holds, as far as the Motion list shows it. All values are
 * those of the stored export, not of the live Motion keyframes.
 */
export interface StoredMotionExport {
  options: StoredMotionOptions;
  /** False when the importer cannot read the stored repeat, or the export as a whole. */
  repeatReadable: boolean;
  /** Length of one cycle in milliseconds; `null` when the export does not say. */
  durationMs: number | null;
  /** The timeline keys of the export, sorted. */
  properties: string[];
}

export interface MotionReexportOptions {
  /** Returns true for nodes that must be skipped together with their children. */
  skipSubtree?: (node: MotionCapableNode) => boolean;
}

/** Outcome of re-exporting the Ambient Motion of every node in a tree. */
export interface MotionReexportResult {
  /** False when no visited node exposes the Figma Motion API. */
  apiAvailable: boolean;
  /** Nodes exported for the first time. */
  added: number;
  /** Nodes whose stored export was replaced by a different one. */
  updated: number;
  /** Nodes whose stored export already matched; nothing was written. */
  unchanged: number;
  warnings: MotionExtractionWarning[];
}

/**
 * Classes of Motion audit findings, in the order the summary lists them:
 *
 * - `not_exported`: the node has exportable keyframes but no Ambient payload on the node and no
 *   matching Entry row on its enclosing variant. An Entry row stores neither a node id nor a
 *   source hash, so an Entry row that does not match the node's keyframes is reported here too.
 * - `stale`: the Ambient payload on the node no longer matches its live keyframes.
 * - `orphan_export`: the node holds an Ambient payload but no keyframes that can be exported.
 * - `animation_styles_unsupported`: the node uses Figma animation styles, which are not exported.
 * - `unsupported_tracks`: the node has keyframes on tracks that are not exported, or only partly.
 * - `over_node_limit`: the node has an Ambient export that the importer drops, because its
 *   variant (or its top-level frame, for layers outside components) has more exported nodes than
 *   the importer keeps.
 *
 * Not covered: an Entry row whose source keyframes were removed. The row names no node, so the
 * audit cannot tell that it is left over.
 */
export const MOTION_AUDIT_ISSUE_KINDS = [
  "not_exported",
  "stale",
  "orphan_export",
  "animation_styles_unsupported",
  "unsupported_tracks",
  "over_node_limit",
] as const;

export type MotionAuditIssueKind = (typeof MOTION_AUDIT_ISSUE_KINDS)[number];

export interface MotionAuditIssue {
  kind: MotionAuditIssueKind;
  nodeId: string;
  nodeName: string;
  /** What is wrong, in plain language. */
  message: string;
  /** What the designer can do about it. */
  hint: string;
}

export interface MotionAuditOptions {
  /** Stops the walk after this many nodes and marks the result as truncated. */
  maxNodes?: number;
  /** Returns true for nodes that must be skipped together with their children. */
  skipSubtree?: (node: MotionCapableNode) => boolean;
}

export interface MotionAuditResult {
  /** False when no visited node exposes the Figma Motion API; `issues` is then empty. */
  apiAvailable: boolean;
  nodesVisited: number;
  /** Nodes whose Motion data could not be read completely; their findings may be incomplete. */
  unreadableNodes: number;
  truncated: boolean;
  /** Number of visible visited nodes that hold an Ambient export. */
  ambientExportCount: number;
  issues: MotionAuditIssue[];
}

export interface MergeMotionEntryOptions {
  animationName?: string;
  replaceExistingWildcard?: boolean;
}

export interface MergeMotionEntryResult {
  json: string;
  warnings: string[];
  collisionDetected: boolean;
  replacedExisting: boolean;
}
