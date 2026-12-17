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

// Contracts between the plugin and files it does not import: the element ids in src/ui.html that
// the UI classes look up, and the import limit that the Rust importer defines.

import * as fs from "fs";
import * as path from "path";

import { MOTION_IMPORT_MAX_AMBIENT_NODES } from "../../src/plugin/motion_audit";
import { PlaybackController } from "../../src/timeline/PlaybackController";
import { ControlPanel } from "../../src/ui/ControlPanel";
import { MotionIssuesPanel } from "../../src/ui/MotionIssuesPanel";
import { MotionList } from "../../src/ui/MotionList";
import { TabBar } from "../../src/ui/TabBar";

jest.mock("../../src/timeline/PlaybackController");

const PLUGIN_DIR = path.join(__dirname, "..", "..");
const REPO_DIR = path.join(PLUGIN_DIR, "..", "..");

/** The element ids declared in src/ui.html, with duplicates. */
function idsInUiHtml(): string[] {
  const html = fs.readFileSync(
    path.join(PLUGIN_DIR, "src", "ui.html"),
    "utf-8",
  );
  return Array.from(html.matchAll(/\sid="([^"]+)"/g)).map((match) => match[1]);
}

/** The ids that a class asks `document.getElementById` for while it is constructed. */
function idsLookedUpBy(construct: () => void): string[] {
  const lookedUp: string[] = [];
  const spy = jest
    .spyOn(document, "getElementById")
    .mockImplementation((id: string) => {
      lookedUp.push(id);
      // Hand out an element of a fitting kind, so that the constructor runs to its end.
      const tag = /select|easing|variant|interrupt/.test(id)
        ? "select"
        : "input";
      return document.createElement(tag);
    });
  try {
    construct();
  } finally {
    spy.mockRestore();
  }
  return lookedUp;
}

describe("src/ui.html", () => {
  const declared = idsInUiHtml();

  it("declares every id once", () => {
    const duplicates = declared.filter(
      (id, index) => declared.indexOf(id) !== index,
    );

    expect(duplicates).toEqual([]);
  });

  it("has every element that MotionIssuesPanel looks up", () => {
    const lookedUp = idsLookedUpBy(() => new MotionIssuesPanel());

    expect(lookedUp.length).toBeGreaterThan(0);
    expect(lookedUp.filter((id) => !declared.includes(id))).toEqual([]);
  });

  it("has every element that MotionList looks up", () => {
    const lookedUp = idsLookedUpBy(() => new MotionList());

    expect(lookedUp).toContain("motion-list");
    expect(lookedUp.filter((id) => !declared.includes(id))).toEqual([]);
  });

  it("has every element that TabBar looks up", () => {
    const lookedUp = idsLookedUpBy(() => new TabBar());

    expect(lookedUp.length).toBeGreaterThan(0);
    expect(lookedUp.filter((id) => !declared.includes(id))).toEqual([]);
  });

  it("has every element that ControlPanel looks up", () => {
    const MockPlaybackController = PlaybackController as jest.MockedClass<
      typeof PlaybackController
    >;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const playbackController = new MockPlaybackController({} as any);
    playbackController.on = jest.fn();

    const lookedUp = idsLookedUpBy(() => new ControlPanel(playbackController));

    expect(lookedUp).toContain("motion-status");
    expect(lookedUp).toContain("check-motion-button");
    expect(lookedUp.filter((id) => !declared.includes(id))).toEqual([]);
  });
});

describe("Import limit", () => {
  it("equals MAX_AMBIENT_NODES_PER_VARIANT of the importer", () => {
    const rust = fs.readFileSync(
      path.join(
        REPO_DIR,
        "crates",
        "dc_figma_import",
        "src",
        "animation_override.rs",
      ),
      "utf-8",
    );
    const match = rust.match(
      /pub const MAX_AMBIENT_NODES_PER_VARIANT: usize = (\d+);/,
    );

    expect(match).not.toBeNull();
    expect(Number(match![1])).toBe(MOTION_IMPORT_MAX_AMBIENT_NODES);
  });
});
