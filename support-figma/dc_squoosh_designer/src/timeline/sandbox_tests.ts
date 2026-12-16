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

import { TestResult } from "../utils/SimpleTestRunner";
import {
  deserializeArc,
  deserializeKeyframes,
  serializeArc,
  serializeKeyframes,
} from "./serialization";

export async function runSandboxTests(): Promise<TestResult[]> {
  const results: TestResult[] = [];

  async function test(name: string, fn: () => Promise<void> | void) {
    try {
      await fn();
      results.push({ name, status: "passed" });
    } catch (e) {
      results.push({ name, status: "failed", error: e as Error });
    }
  }

  function expect(actual: unknown) {
    return {
      toBe: (expected: unknown) => {
        if (actual !== expected) {
          throw new Error(`Expected ${expected} but got ${actual}`);
        }
      },
      toBeTruthy: () => {
        if (!actual) throw new Error(`Expected ${actual} to be truthy`);
      },
      toBeFalsy: () => {
        if (actual) throw new Error(`Expected ${actual} to be falsy`);
      },
    };
  }

  // Strictly read-only checks so running tests never mutates the Figma document or undo stack.
  await test("Figma sandbox API is readable", () => {
    expect(typeof figma !== "undefined").toBe(true);
    expect(typeof figma.apiVersion === "string" && figma.apiVersion.length > 0).toBe(true);
    expect(typeof figma.editorType === "string" && figma.editorType.length > 0).toBe(true);
    expect(figma.currentPage).toBeTruthy();
  });

  await test("Keyframe serialization round-trip", () => {
    const encoded = serializeKeyframes(
      [
        { fraction: 0.25, value: 0.5, easing: "EaseInOut" },
        { fraction: 0.75, value: 1, easing: "Linear" },
      ],
      "EaseOut",
    );
    const decoded = deserializeKeyframes(encoded);
    expect(decoded.targetEasing).toBe("EaseOut");
    expect(decoded.keyframes.length).toBe(2);
    expect(decoded.keyframes[0].fraction).toBe(0.25);
    expect(decoded.keyframes[0].value).toBe(0.5);
    expect(decoded.keyframes[0].easing).toBe("EaseInOut");
    expect(decoded.keyframes[1].fraction).toBe(0.75);
    expect(decoded.keyframes[1].value).toBe(1);
    expect(decoded.keyframes[1].easing).toBe("Linear");
  });

  await test("ArcData serialization round-trip", () => {
    const encoded = serializeArc({
      startingAngle: 0,
      endingAngle: 3.14,
      innerRadius: 0.5,
    });
    const decoded = deserializeArc(encoded);
    expect(decoded.startingAngle).toBe(0);
    expect(decoded.endingAngle).toBe(3.14);
    expect(decoded.innerRadius).toBe(0.5);
  });

  return results;
}
