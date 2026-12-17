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

// Which keyframes the inspector lets the user edit, and which ones Save writes.

import { Keyframe } from "../../src/timeline/types";
import {
  isKeyframeValueEditable,
  isSavedCustomKeyframe,
} from "../../src/timeline/utils";

function keyframe(props: Partial<Keyframe>): Keyframe {
  return { id: "kf", position: 0.5, value: 10, ...props };
}

describe("keyframe editing and saving rules", () => {
  it("lets the user edit a custom keyframe, and saves it", () => {
    const custom = keyframe({ locked: false });

    expect(isKeyframeValueEditable(custom, "Pill-x")).toBe(true);
    expect(isSavedCustomKeyframe(custom)).toBe(true);
  });

  it("keeps a variant anchor read-only, because its value comes from the variant", () => {
    const anchor = keyframe({ locked: true, position: 0 });

    expect(isKeyframeValueEditable(anchor, "Pill-x")).toBe(false);
    expect(isSavedCustomKeyframe(anchor)).toBe(false);
  });

  it("keeps the anchor of a missing layer read-only too", () => {
    // Its value is derived from the variant that has the layer and is rebuilt on every load,
    // so an edit here could not be saved.
    const missing = keyframe({ locked: true, isMissing: true, position: 1 });

    expect(isKeyframeValueEditable(missing, "Glow-width")).toBe(false);
    expect(isSavedCustomKeyframe(missing)).toBe(false);
  });

  it("keeps every keyframe of the variant-change row read-only", () => {
    expect(isKeyframeValueEditable(keyframe({}), "variant-change")).toBe(false);
  });

  it("never offers an edit that Save would drop", () => {
    for (const locked of [true, false, undefined]) {
      for (const isMissing of [true, false, undefined]) {
        for (const timelineId of ["Pill-x", "variant-change"]) {
          const kf = keyframe({ locked, isMissing });
          if (isKeyframeValueEditable(kf, timelineId)) {
            expect(isSavedCustomKeyframe(kf)).toBe(true);
          }
        }
      }
    }
  });
});
