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
  manualKeyframeTracks?: MotionManualKeyframeTracks;
  animations?: unknown[];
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

export interface MotionExtractionWarning {
  nodeId: string;
  nodeName: string;
  property: string;
  reason: string;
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
