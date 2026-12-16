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

export interface FontLoadResult {
  loaded: number;
  failed: string[];
}

/**
 * Loads all distinct fonts used under `node`, deduplicated by `family + style`.
 * Missing or unavailable fonts are reported in `failed` rather than rejecting so preview
 * preparation can still complete safely.
 */
export async function loadFontsForNode(
  node: SceneNode,
): Promise<FontLoadResult> {
  const fontsByKey = new Map<string, FontName>();
  collectFonts(node, fontsByKey);

  if (fontsByKey.size === 0) {
    return { loaded: 0, failed: [] };
  }

  const entries = Array.from(fontsByKey.values());
  const results = await Promise.allSettled(
    entries.map((font) => figma.loadFontAsync(font)),
  );

  let loaded = 0;
  const failed: string[] = [];
  for (let i = 0; i < results.length; i++) {
    if (results[i].status === "fulfilled") {
      loaded++;
    } else {
      failed.push(`${entries[i].family} ${entries[i].style}`);
    }
  }
  return { loaded, failed };
}

function addFont(font: FontName, fontsByKey: Map<string, FontName>) {
  if (!font || typeof font.family !== "string") return;
  const key = `${font.family}\0${font.style}`;
  if (!fontsByKey.has(key)) {
    fontsByKey.set(key, font);
  }
}

function collectFonts(node: SceneNode, fontsByKey: Map<string, FontName>) {
  if (node.type === "TEXT") {
    try {
      if (node.fontName !== figma.mixed) {
        addFont(node.fontName, fontsByKey);
      } else if (node.characters.length > 0) {
        if (typeof node.getRangeAllFontNames === "function") {
          const allFonts = node.getRangeAllFontNames(0, node.characters.length);
          for (const font of allFonts) {
            addFont(font, fontsByKey);
          }
        } else {
          const fallbackNode = node as TextNode;
          const len = fallbackNode.characters.length;
          for (let i = 0; i < len; i++) {
            const font = fallbackNode.getRangeFontName(i, i + 1);
            if (font !== figma.mixed) {
              addFont(font, fontsByKey);
            }
          }
        }
      }
    } catch (e) {
      console.warn(`Skipping unreadable font on text node "${node.name}":`, e);
    }
  }

  if ("children" in node) {
    for (const child of node.children) {
      collectFonts(child, fontsByKey);
    }
  }
}
