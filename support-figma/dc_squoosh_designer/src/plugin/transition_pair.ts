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
  TransitionSpec,
  Variant,
  VariantAnimation,
  VariantAnimationSpec,
} from "../timeline/types";
import { deserializeKeyframes } from "../timeline/serialization";
import { durationToSeconds } from "../timeline/utils";

export { durationToSeconds };

/** Editable settings of a single transition rule. */
export interface TransitionRuleSettings {
  fromVariant: string;
  animationName: string;
  initialDelay: number;
  duration: number;
  easing: string;
  interruptType: string;
}

export const DEFAULT_TRANSITION_SETTINGS: TransitionRuleSettings = {
  fromVariant: "*",
  animationName: "Default",
  initialDelay: 0,
  duration: 0.3,
  easing: "Linear",
  interruptType: "None",
};

/** Converts numeric seconds to the plugin's `{ secs, nanos }` duration object. */
export function secondsToDuration(seconds: number): {
  secs: number;
  nanos: number;
} {
  const clamped = Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
  const secs = Math.floor(clamped);
  const nanos = Math.round((clamped - secs) * 1e9);
  if (nanos >= 1e9) {
    return { secs: secs + 1, nanos: 0 };
  }
  return { secs, nanos };
}

/** Builds a `VariantAnimationSpec` from UI form settings. */
export function buildSpecFromSettings(
  settings: TransitionRuleSettings,
): VariantAnimationSpec {
  return {
    initial_delay: secondsToDuration(settings.initialDelay),
    animation: {
      Smooth: {
        duration: secondsToDuration(settings.duration),
        // `repeat_type` is expected by dc_figma_import's SmoothAnimation schema.
        repeat_type: "NoRepeat",
        easing: settings.easing || "Linear",
      } as NonNullable<
        NonNullable<VariantAnimationSpec["animation"]>["Smooth"]
      >,
    },
    interrupt_type: settings.interruptType || "None",
  };
}

/** Extracts UI form settings from a transition entry or legacy spec fallback. */
export function extractSettingsFromTransition(
  transition: TransitionSpec | undefined,
  fallbackSpec?: VariantAnimationSpec,
): TransitionRuleSettings {
  const spec = transition?.spec || fallbackSpec;
  const smooth = spec?.animation?.Smooth;
  return {
    fromVariant: transition?.from || "*",
    animationName: transition?.name || "Default",
    initialDelay: durationToSeconds(spec?.initial_delay),
    duration: smooth ? durationToSeconds(smooth.duration) : 0.3,
    easing: smooth?.easing || "Linear",
    interruptType: spec?.interrupt_type || "None",
  };
}

/**
 * Returns the explicit list of transitions for a variant.
 * Legacy variants storing only `spec` or `default_spec` (or empty animation) yield one synthetic
 * `* -> variant.name : Default` entry so the UI always has a consistent rule list.
 */
export function normalizeVariantTransitions(
  variant: Variant | undefined,
): TransitionSpec[] {
  if (!variant) return [];
  const anim = variant.animation;
  if (anim?.transitions && anim.transitions.length > 0) {
    return anim.transitions.map((t) => ({
      ...t,
      from: t.from || "*",
      to: t.to || variant.name,
      name: t.name || "Default",
    }));
  }
  const fallbackSpec = anim?.spec || anim?.default_spec;
  return [
    {
      from: "*",
      to: variant.name,
      name: "Default",
      spec: fallbackSpec || buildSpecFromSettings(DEFAULT_TRANSITION_SETTINGS),
      timelines: {},
      ...(anim?.customKeyframeData
        ? { customKeyframeData: { ...anim.customKeyframeData } }
        : {}),
    },
  ];
}

/**
 * Resolves which concrete variant supplies the 0% start pose of the single-pair timeline.
 * - For a concrete `ruleFrom` (`!== "*"`), picks that exact variant if present.
 * - For a wildcard `ruleFrom` (`"*"`), honors `preferredPreviewFrom` when valid and distinct from
 *   the target variant, otherwise picks the first variant distinct from `toIndex` (or `toIndex`
 *   for single-variant components).
 */
export function resolvePreviewFromIndex(
  variants: Variant[],
  toIndex: number,
  ruleFrom: string,
  preferredPreviewFrom?: string,
): number {
  if (variants.length === 0) return 0;
  const safeTo = Math.max(0, Math.min(variants.length - 1, toIndex));
  const toName = variants[safeTo].name;

  if (ruleFrom && ruleFrom !== "*") {
    const exact = variants.findIndex((v) => v.name === ruleFrom);
    if (exact !== -1) return exact;
  }

  if (preferredPreviewFrom && preferredPreviewFrom !== toName) {
    const preferred = variants.findIndex(
      (v) => v.name === preferredPreviewFrom,
    );
    if (preferred !== -1) return preferred;
  }

  const firstOther = variants.findIndex((_v, idx) => idx !== safeTo);
  return firstOther !== -1 ? firstOther : safeTo;
}

/**
 * Returns true if a serialized custom-keyframe entry carries no custom keyframes and only the
 * default `Inherit` target easing (i.e. identical to having no custom override at all).
 */
export function isNoOpCustomKeyframePayload(serialized: string): boolean {
  if (!serialized || !serialized.trim()) return true;
  try {
    const { keyframes, targetEasing } = deserializeKeyframes(serialized);
    return (
      keyframes.length === 0 && (!targetEasing || targetEasing === "Inherit")
    );
  } catch {
    return false;
  }
}

/** Strips empty/no-op entries from a custom-keyframe map. */
export function pruneCustomKeyframeMap(map: { [timelineId: string]: string }): {
  [timelineId: string]: string;
} {
  const result: { [timelineId: string]: string } = {};
  for (const [key, value] of Object.entries(map)) {
    if (!isNoOpCustomKeyframePayload(value)) {
      result[key] = value;
    }
  }
  return result;
}

/** Clones the active transition's custom keyframe map (falling back to legacy root data). */
export function cloneCustomKeyframesForTransition(
  variant: Variant | undefined,
  transitionIndex: number,
): { [timelineId: string]: string } {
  if (!variant?.animation) return {};
  const anim = variant.animation;
  if (
    anim.transitions &&
    transitionIndex >= 0 &&
    transitionIndex < anim.transitions.length
  ) {
    const trans = anim.transitions[transitionIndex];
    if (trans.customKeyframeData !== undefined) {
      return { ...trans.customKeyframeData };
    }
  }
  return anim.customKeyframeData ? { ...anim.customKeyframeData } : {};
}

/** Compares two custom-keyframe maps after stripping no-op entries. */
export function areCustomKeyframeMapsEqual(
  a: { [timelineId: string]: string },
  b: { [timelineId: string]: string },
): boolean {
  const cleanA = pruneCustomKeyframeMap(a);
  const cleanB = pruneCustomKeyframeMap(b);
  const keysA = Object.keys(cleanA);
  const keysB = Object.keys(cleanB);
  if (keysA.length !== keysB.length) return false;
  for (const key of keysA) {
    if (cleanA[key] !== cleanB[key]) return false;
  }
  return true;
}

/** Compares two transition rule settings for equality. */
export function areSettingsEqual(
  a: TransitionRuleSettings,
  b: TransitionRuleSettings,
): boolean {
  return (
    a.fromVariant === b.fromVariant &&
    a.animationName === b.animationName &&
    Math.abs(a.initialDelay - b.initialDelay) <= 0.0001 &&
    Math.abs(a.duration - b.duration) <= 0.0001 &&
    a.easing === b.easing &&
    a.interruptType === b.interruptType
  );
}

type LegacyVariantAnimation = VariantAnimation & {
  timelines?: { [key: string]: unknown };
};

/**
 * Clones a variant's transitions while pushing any legacy root `customKeyframeData` and
 * `timelines` down onto untouched rules that did not define their own, so root copies can be
 * deleted safely without losing data on untouched transitions or resurrecting deleted timelines
 * in `dc_figma_import`.
 */
function prepareTransitionsWithLegacyMigration(variant: Variant): {
  existingAnim: LegacyVariantAnimation;
  transitions: TransitionSpec[];
} {
  const existingAnim: LegacyVariantAnimation = variant.animation
    ? { ...(variant.animation as LegacyVariantAnimation) }
    : {};
  const legacyRootKeyframes = existingAnim.customKeyframeData
    ? { ...existingAnim.customKeyframeData }
    : undefined;
  const legacyRootTimelines = existingAnim.timelines
    ? { ...existingAnim.timelines }
    : undefined;

  const transitions: TransitionSpec[] = normalizeVariantTransitions(
    variant,
  ).map((t) => {
    const mergedTimelines =
      t.timelines && Object.keys(t.timelines).length > 0
        ? { ...t.timelines }
        : legacyRootTimelines
          ? { ...legacyRootTimelines }
          : {};
    const mergedCustomKf =
      t.customKeyframeData !== undefined
        ? { ...t.customKeyframeData }
        : legacyRootKeyframes
          ? { ...legacyRootKeyframes }
          : {};
    return {
      ...t,
      timelines: mergedTimelines,
      customKeyframeData: mergedCustomKf,
    };
  });

  return { existingAnim, transitions };
}

/** Finalizes a `VariantAnimation` payload, clearing legacy root timeline copies and syncing `default_spec`. */
function finalizeVariantAnimation(
  existingAnim: LegacyVariantAnimation,
  transitions: TransitionSpec[],
): VariantAnimation {
  const nextAnimation: LegacyVariantAnimation = {
    ...existingAnim,
    transitions,
  };
  // Per-transition maps are now authoritative; delete legacy root copies so `dc_figma_import`
  // cannot resurrect timelines removed from an individual transition.
  delete nextAnimation.customKeyframeData;
  delete nextAnimation.timelines;

  const wildcardDefault = transitions.find(
    (t) => t.from === "*" && t.name === "Default",
  );
  if (wildcardDefault?.spec) {
    nextAnimation.default_spec = wildcardDefault.spec;
  } else {
    delete nextAnimation.default_spec;
  }

  const fallbackRule = wildcardDefault || transitions[0];
  if (fallbackRule?.spec) {
    nextAnimation.spec = fallbackRule.spec;
  } else {
    delete nextAnimation.spec;
  }

  return nextAnimation;
}

/**
 * Produces the updated `VariantAnimation` payload when the user clicks Save.
 * - Migrates legacy root `customKeyframeData`/`timelines` onto untouched transitions before
 *   deleting root copies, and clears legacy structured `timelines` on the edited transition so
 *   `dc_figma_import` never resurrects deleted per-transition timelines.
 * - Preserves the wildcard `*` fallback when the user switches `From` from `*` to a concrete
 *   variant by creating a new pair rule rather than overwriting `*`.
 * - Removes the source rule cleanly when renaming/re-routing a concrete rule onto an existing
 *   `(from, name)` entry so no stale duplicate remains.
 */
export function applySavedTransitionDraft(
  variant: Variant,
  transitionIndex: number,
  settings: TransitionRuleSettings,
  draftCustomKeyframes: { [timelineId: string]: string },
): { animation: VariantAnimation; savedIndex: number } {
  const { existingAnim, transitions } =
    prepareTransitionsWithLegacyMigration(variant);

  const toVariantName = variant.name;
  const trimmedName = (settings.animationName || "").trim() || "Default";
  const normalizedSettings: TransitionRuleSettings = {
    ...settings,
    fromVariant: settings.fromVariant || "*",
    animationName: trimmedName,
    initialDelay:
      Number.isFinite(settings.initialDelay) && settings.initialDelay >= 0
        ? settings.initialDelay
        : 0,
    duration:
      Number.isFinite(settings.duration) && settings.duration >= 0
        ? settings.duration
        : 0.3,
  };
  const newSpec = buildSpecFromSettings(normalizedSettings);
  const prunedKeyframes = pruneCustomKeyframeMap(draftCustomKeyframes);

  const exactMatchIndex = transitions.findIndex(
    (t) =>
      t.from === normalizedSettings.fromVariant &&
      t.name === normalizedSettings.animationName &&
      (t.to === toVariantName || (!t.to && !toVariantName)),
  );

  let savedIndex: number;
  if (transitionIndex < 0) {
    // Creating a new rule via "+ New Rule".
    if (exactMatchIndex >= 0) {
      transitions[exactMatchIndex] = {
        ...transitions[exactMatchIndex],
        spec: newSpec,
        timelines: {},
        customKeyframeData: prunedKeyframes,
      };
      savedIndex = exactMatchIndex;
    } else {
      transitions.push({
        from: normalizedSettings.fromVariant,
        to: toVariantName,
        name: normalizedSettings.animationName,
        spec: newSpec,
        timelines: {},
        customKeyframeData: prunedKeyframes,
      });
      savedIndex = transitions.length - 1;
    }
  } else if (transitionIndex < transitions.length) {
    const currentRule = transitions[transitionIndex];
    const specializingWildcard =
      currentRule.from === "*" && normalizedSettings.fromVariant !== "*";

    if (exactMatchIndex >= 0 && exactMatchIndex !== transitionIndex) {
      transitions[exactMatchIndex] = {
        ...transitions[exactMatchIndex],
        spec: newSpec,
        timelines: {},
        customKeyframeData: prunedKeyframes,
      };
      if (!specializingWildcard) {
        // Concrete rule was renamed/re-routed onto an existing target key: remove the old slot.
        transitions.splice(transitionIndex, 1);
        savedIndex =
          transitionIndex < exactMatchIndex
            ? exactMatchIndex - 1
            : exactMatchIndex;
      } else {
        savedIndex = exactMatchIndex;
      }
    } else if (specializingWildcard) {
      // Preserve the wildcard fallback and create a concrete pair override rule.
      transitions.push({
        from: normalizedSettings.fromVariant,
        to: toVariantName,
        name: normalizedSettings.animationName,
        spec: newSpec,
        timelines: {},
        customKeyframeData: prunedKeyframes,
      });
      savedIndex = transitions.length - 1;
    } else {
      // Update the active rule in place (including renaming a concrete rule).
      transitions[transitionIndex] = {
        ...currentRule,
        from: normalizedSettings.fromVariant,
        to: toVariantName,
        name: normalizedSettings.animationName,
        spec: newSpec,
        timelines: {},
        customKeyframeData: prunedKeyframes,
      };
      savedIndex = transitionIndex;
    }
  } else {
    transitions.push({
      from: normalizedSettings.fromVariant,
      to: toVariantName,
      name: normalizedSettings.animationName,
      spec: newSpec,
      timelines: {},
      customKeyframeData: prunedKeyframes,
    });
    savedIndex = transitions.length - 1;
  }

  return {
    animation: finalizeVariantAnimation(existingAnim, transitions),
    savedIndex,
  };
}

/**
 * Deletes a rule when more than one transition exists on the variant, running the same legacy
 * root timeline migration and `default_spec` cleanup as Save.
 */
export function applyDeletedTransition(
  variant: Variant,
  transitionIndex: number,
): { animation: VariantAnimation; nextIndex: number } {
  const { existingAnim, transitions } =
    prepareTransitionsWithLegacyMigration(variant);

  if (
    transitionIndex >= 0 &&
    transitionIndex < transitions.length &&
    transitions.length > 1
  ) {
    transitions.splice(transitionIndex, 1);
  }

  const nextIndex = Math.max(
    0,
    Math.min(transitionIndex, transitions.length - 1),
  );

  return {
    animation: finalizeVariantAnimation(existingAnim, transitions),
    nextIndex,
  };
}

/** Builds a short human-readable label for a rule in the Route Bar selector. */
export function formatTransitionRuleLabel(
  transition: TransitionSpec,
  toVariantName: string,
): string {
  const fromStr = transition.from || "*";
  const nameStr = transition.name || "Default";
  const toStr = transition.to || toVariantName;
  return `${nameStr} (${fromStr} → ${toStr})`;
}
