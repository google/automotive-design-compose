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
  applyDeletedTransition,
  applySavedTransitionDraft,
  areCustomKeyframeMapsEqual,
  areSettingsEqual,
  buildSpecFromSettings,
  cloneCustomKeyframesForTransition,
  durationToSeconds,
  extractSettingsFromTransition,
  formatTransitionRuleLabel,
  normalizeVariantTransitions,
  pruneCustomKeyframeMap,
  resolvePreviewFromIndex,
  secondsToDuration,
  TransitionRuleSettings,
} from "../../src/plugin/transition_pair";
import { serializeKeyframes } from "../../src/timeline/serialization";
import { Variant } from "../../src/timeline/types";

function makeSettings(
  overrides: Partial<TransitionRuleSettings> = {},
): TransitionRuleSettings {
  return {
    fromVariant: "*",
    animationName: "Default",
    initialDelay: 0,
    duration: 0.3,
    easing: "Linear",
    interruptType: "None",
    ...overrides,
  };
}

describe("transition_pair helpers", () => {
  it("round-trips settings through buildSpecFromSettings and extractSettingsFromTransition", () => {
    const input = makeSettings({
      fromVariant: "Gear=P",
      animationName: "SportShift",
      initialDelay: 0.15,
      duration: 0.65,
      easing: "EaseInOutCubic",
      interruptType: "Complete",
    });

    const spec = buildSpecFromSettings(input);
    const extracted = extractSettingsFromTransition({
      from: input.fromVariant,
      to: "Gear=D",
      name: input.animationName,
      spec,
    });

    expect(extracted.fromVariant).toBe("Gear=P");
    expect(extracted.animationName).toBe("SportShift");
    expect(extracted.initialDelay).toBeCloseTo(0.15, 5);
    expect(extracted.duration).toBeCloseTo(0.65, 5);
    expect(extracted.easing).toBe("EaseInOutCubic");
    expect(extracted.interruptType).toBe("Complete");
  });

  describe("resolvePreviewFromIndex", () => {
    const variants: Variant[] = [
      { name: "Gear=P", animation: null },
      { name: "Gear=R", animation: null },
      { name: "Gear=N", animation: null },
      { name: "Gear=D", animation: null },
    ];

    it.each<[string, Variant[], number, string, string | undefined, number]>([
      [
        "concrete ruleFrom overrides preferred",
        variants,
        3,
        "Gear=N",
        "Gear=R",
        2,
      ],
      ["wildcard honors preferredPreviewFrom", variants, 3, "*", "Gear=R", 1],
      [
        "wildcard ignores preferred matching target",
        variants,
        3,
        "*",
        "Gear=D",
        0,
      ],
      [
        "wildcard falls back to first distinct variant",
        variants,
        0,
        "*",
        undefined,
        1,
      ],
      [
        "single-variant component returns 0",
        [{ name: "Solo", animation: null }],
        0,
        "*",
        undefined,
        0,
      ],
    ])("%s", (_label, list, toIdx, ruleFrom, preferred, expected) => {
      expect(resolvePreviewFromIndex(list, toIdx, ruleFrom, preferred)).toBe(
        expected,
      );
    });
  });

  describe("areSettingsEqual and duration sanitization", () => {
    it("compares settings with floating-point tolerance and detects single-field diffs", () => {
      const base = makeSettings({ initialDelay: 0.1, duration: 0.5 });
      expect(areSettingsEqual(base, { ...base, duration: 0.50005 })).toBe(true);
      expect(areSettingsEqual(base, { ...base, duration: 0.51 })).toBe(false);
      expect(areSettingsEqual(base, { ...base, fromVariant: "Gear=P" })).toBe(
        false,
      );
    });

    it("clamps NaN, Infinity, and negative seconds to zero", () => {
      expect(secondsToDuration(NaN)).toEqual({ secs: 0, nanos: 0 });
      expect(secondsToDuration(Infinity)).toEqual({ secs: 0, nanos: 0 });
      expect(secondsToDuration(-0.5)).toEqual({ secs: 0, nanos: 0 });
      expect(durationToSeconds(secondsToDuration(0.9999999999))).toBe(1);
    });
  });

  describe("custom keyframe normalization and equality", () => {
    it("treats empty-keyframe Inherit payloads as no-op and equal to absent keys", () => {
      const noop = serializeKeyframes([], "Inherit");
      const customEasing = serializeKeyframes([], "EaseOut");
      const withKf = serializeKeyframes(
        [{ fraction: 0.5, value: 42, easing: "Linear" }],
        "Inherit",
      );

      expect(pruneCustomKeyframeMap({ "Box-x": noop })).toEqual({});
      expect(areCustomKeyframeMapsEqual({ "Box-x": noop }, {})).toBe(true);
      expect(areCustomKeyframeMapsEqual({ "Box-x": customEasing }, {})).toBe(
        false,
      );
      expect(
        areCustomKeyframeMapsEqual({ "Box-x": withKf }, { "Box-x": withKf }),
      ).toBe(true);
    });
  });

  describe("applySavedTransitionDraft", () => {
    it("specializing a wildcard (*) rule to a concrete From preserves the wildcard fallback", () => {
      const variant: Variant = {
        name: "Gear=D",
        animation: {
          transitions: [
            {
              from: "*",
              to: "Gear=D",
              name: "Default",
              spec: buildSpecFromSettings(makeSettings({ duration: 0.3 })),
              timelines: {},
              customKeyframeData: {},
            },
          ],
        },
      };

      const customKf = serializeKeyframes(
        [{ fraction: 0.5, value: 90, easing: "EaseInOut" }],
        "EaseOut",
      );
      const { animation, savedIndex } = applySavedTransitionDraft(
        variant,
        0,
        makeSettings({ fromVariant: "Gear=P", duration: 0.55 }),
        { "Pill-x": customKf },
      );

      expect(animation.transitions).toHaveLength(2);
      expect(animation.transitions![0].from).toBe("*");
      expect(animation.transitions![0].customKeyframeData).toEqual({});
      expect(savedIndex).toBe(1);
      expect(animation.transitions![1].from).toBe("Gear=P");
      expect(animation.transitions![1].to).toBe("Gear=D");
      expect(animation.transitions![1].customKeyframeData).toEqual({
        "Pill-x": customKf,
      });
    });

    it("migrates legacy root customKeyframeData onto untouched rules and removes root copy so deletions persist", () => {
      const legacyKf = serializeKeyframes(
        [{ fraction: 0.4, value: 12, easing: "Linear" }],
        "EaseIn",
      );
      const variant: Variant = {
        name: "Gear=D",
        animation: {
          customKeyframeData: { "Pill-x": legacyKf },
          transitions: [
            {
              from: "*",
              to: "Gear=D",
              name: "Default",
              spec: buildSpecFromSettings(makeSettings()),
            },
            {
              from: "Gear=P",
              to: "Gear=D",
              name: "Fast",
              spec: buildSpecFromSettings(
                makeSettings({ fromVariant: "Gear=P", animationName: "Fast" }),
              ),
            },
          ],
        },
      };

      // Loading rule 1 inherits the legacy root keyframes.
      expect(cloneCustomKeyframesForTransition(variant, 1)).toEqual({
        "Pill-x": legacyKf,
      });

      // Deleting Pill-x from rule 1 and saving keeps Pill-x on rule 0, clears it on rule 1,
      // and removes legacy root customKeyframeData so the importer will not resurrect it.
      const { animation, savedIndex } = applySavedTransitionDraft(
        variant,
        1,
        makeSettings({ fromVariant: "Gear=P", animationName: "Fast" }),
        {},
      );

      expect(savedIndex).toBe(1);
      expect(animation.customKeyframeData).toBeUndefined();
      expect(animation.transitions![0].customKeyframeData).toEqual({
        "Pill-x": legacyKf,
      });
      expect(animation.transitions![1].customKeyframeData).toEqual({});
    });

    it("appends a new rule when transitionIndex is -1 and updates in place if (from, name) matches", () => {
      const variant: Variant = {
        name: "Gear=D",
        animation: {
          transitions: [
            {
              from: "*",
              to: "Gear=D",
              name: "Default",
              spec: buildSpecFromSettings(makeSettings()),
              customKeyframeData: {},
            },
          ],
        },
      };

      const created = applySavedTransitionDraft(
        variant,
        -1,
        makeSettings({
          fromVariant: "Gear=R",
          animationName: "ReverseOut",
          duration: 0.8,
        }),
        {},
      );
      expect(created.savedIndex).toBe(1);
      expect(created.animation.transitions).toHaveLength(2);

      // Re-creating the same (from, name) updates in place instead of duplicating.
      const updated = applySavedTransitionDraft(
        { name: "Gear=D", animation: created.animation },
        -1,
        makeSettings({
          fromVariant: "Gear=R",
          animationName: "ReverseOut",
          duration: 1.2,
        }),
        {},
      );
      expect(updated.savedIndex).toBe(1);
      expect(updated.animation.transitions).toHaveLength(2);
      expect(
        updated.animation.transitions![1].spec?.animation?.Smooth?.duration
          .secs,
      ).toBe(1);
    });

    it("removes the old slot when renaming a concrete rule onto an existing (from, name) collision", () => {
      const variant: Variant = {
        name: "Gear=D",
        animation: {
          transitions: [
            {
              from: "*",
              to: "Gear=D",
              name: "Default",
              spec: buildSpecFromSettings(makeSettings({ duration: 0.3 })),
              customKeyframeData: {},
            },
            {
              from: "Gear=P",
              to: "Gear=D",
              name: "Fast",
              spec: buildSpecFromSettings(
                makeSettings({
                  fromVariant: "Gear=P",
                  animationName: "Fast",
                  duration: 0.4,
                }),
              ),
              customKeyframeData: {},
            },
            {
              from: "Gear=R",
              to: "Gear=D",
              name: "Slow",
              spec: buildSpecFromSettings(
                makeSettings({
                  fromVariant: "Gear=R",
                  animationName: "Slow",
                  duration: 0.9,
                }),
              ),
              customKeyframeData: {},
            },
          ],
        },
      };

      const { animation, savedIndex } = applySavedTransitionDraft(
        variant,
        2,
        makeSettings({
          fromVariant: "Gear=P",
          animationName: "Fast",
          duration: 0.75,
        }),
        {},
      );

      expect(animation.transitions).toHaveLength(2);
      expect(savedIndex).toBe(1);
      expect(animation.transitions![1].from).toBe("Gear=P");
      expect(animation.transitions![1].name).toBe("Fast");
      expect(
        durationToSeconds(
          animation.transitions![1].spec?.animation?.Smooth?.duration,
        ),
      ).toBeCloseTo(0.75);
    });

    it("clears legacy structured timelines on edited rules and deletes default_spec if Default wildcard is renamed", () => {
      const variant: Variant = {
        name: "Gear=D",
        animation: {
          default_spec: buildSpecFromSettings(makeSettings({ duration: 0.3 })),
          transitions: [
            {
              from: "*",
              to: "Gear=D",
              name: "Default",
              spec: buildSpecFromSettings(makeSettings({ duration: 0.3 })),
              timelines: { "Pill-x": [{ position: 0.5, value: 10 }] },
              customKeyframeData: {},
            },
            {
              from: "Gear=P",
              to: "Gear=D",
              name: "Fast",
              spec: buildSpecFromSettings(
                makeSettings({ fromVariant: "Gear=P", animationName: "Fast" }),
              ),
              timelines: { "Pill-x": [{ position: 0.5, value: 50 }] },
              customKeyframeData: {},
            },
          ],
        },
      };

      // Editing rule 1 clears its legacy `timelines` so deleted custom keyframes cannot resurface.
      const savedConcrete = applySavedTransitionDraft(
        variant,
        1,
        makeSettings({
          fromVariant: "Gear=P",
          animationName: "Fast",
          duration: 0.6,
        }),
        {},
      );
      expect(savedConcrete.animation.transitions![1].timelines).toEqual({});
      expect(savedConcrete.animation.default_spec).toBeDefined();

      // Renaming `* / Default` to `* / CustomName` removes stale `default_spec`.
      const renamedDefault = applySavedTransitionDraft(
        variant,
        0,
        makeSettings({
          fromVariant: "*",
          animationName: "CustomName",
          duration: 0.5,
        }),
        {},
      );
      expect(renamedDefault.animation.default_spec).toBeUndefined();
    });
  });

  describe("applyDeletedTransition", () => {
    it("deletes the selected rule when multiple rules exist and refuses to delete the last rule", () => {
      const variant: Variant = {
        name: "Gear=D",
        animation: {
          transitions: [
            {
              from: "*",
              to: "Gear=D",
              name: "Default",
              spec: buildSpecFromSettings(makeSettings()),
            },
            {
              from: "Gear=P",
              to: "Gear=D",
              name: "Fast",
              spec: buildSpecFromSettings(
                makeSettings({ fromVariant: "Gear=P" }),
              ),
            },
          ],
        },
      };

      const afterDelete = applyDeletedTransition(variant, 1);
      expect(afterDelete.animation.transitions).toHaveLength(1);
      expect(afterDelete.nextIndex).toBe(0);

      // Trying to delete the last remaining rule leaves it intact.
      const afterSecondDelete = applyDeletedTransition(
        { name: "Gear=D", animation: afterDelete.animation },
        0,
      );
      expect(afterSecondDelete.animation.transitions).toHaveLength(1);
      expect(afterSecondDelete.nextIndex).toBe(0);
    });

    it("migrates legacy root customKeyframeData and clears default_spec when deleting the * / Default rule", () => {
      const legacyKf = serializeKeyframes(
        [{ fraction: 0.5, value: 25, easing: "Linear" }],
        "EaseOut",
      );
      const variant: Variant = {
        name: "Gear=D",
        animation: {
          default_spec: buildSpecFromSettings(makeSettings({ duration: 0.3 })),
          customKeyframeData: { "Pill-x": legacyKf },
          transitions: [
            {
              from: "*",
              to: "Gear=D",
              name: "Default",
              spec: buildSpecFromSettings(makeSettings({ duration: 0.3 })),
            },
            {
              from: "Gear=P",
              to: "Gear=D",
              name: "Fast",
              spec: buildSpecFromSettings(
                makeSettings({
                  fromVariant: "Gear=P",
                  animationName: "Fast",
                  duration: 0.8,
                }),
              ),
            },
          ],
        },
      };

      const { animation, nextIndex } = applyDeletedTransition(variant, 0);
      expect(nextIndex).toBe(0);
      expect(animation.transitions).toHaveLength(1);
      expect(animation.transitions![0].from).toBe("Gear=P");
      expect(animation.transitions![0].customKeyframeData).toEqual({
        "Pill-x": legacyKf,
      });
      expect(animation.customKeyframeData).toBeUndefined();
      expect(animation.default_spec).toBeUndefined();
    });
  });

  it("synthesizes a single default rule for variants without saved animation and formats rule labels", () => {
    const rules = normalizeVariantTransitions({
      name: "Gear=D",
      animation: null,
    });
    expect(rules).toHaveLength(1);
    expect(formatTransitionRuleLabel(rules[0], "Gear=D")).toBe(
      "Default (* → Gear=D)",
    );
  });
});
