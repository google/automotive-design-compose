# DC Squoosh Designer Manual

This manual explains how to use the DC Squoosh Designer Figma plugin to create and edit advanced animations for Design Compose.

## Installation

To install the DC Squoosh Designer Figma plugin locally:

1.  **Download the Desktop Figma App:** Ensure you have the Figma desktop application installed.
2.  **Import from Manifest:** In Figma, go to `Plugins` -> `Development` -> `Import plugin from manifest...`.
3.  **Select manifest.json:** Browse to the `dist` directory of this project and select `manifest.json` (or the root `manifest.json` if running directly from source).
4.  **Open the Plugin:** The plugin will appear in your `Development` plugins list.

## Core Concepts

Understanding the difference between the two types of keyframes is crucial for using this tool effectively.

### Variant Keyframes
These are the "anchor" points of your animation. They are automatically generated based on the variants in your selected Component Set.
*   **Source:** They come directly from your Figma design.
*   **Locked:** You cannot move or delete them directly in the timeline. Their timing is determined by the animation duration settings in the Control Panel.
*   **Visual:** Represented as **Gray** circles.
*   **Function:** They define the start and end states of the main transitions.

### Added (Custom) Keyframes
These are keyframes you manually add to the timeline to create more complex motion paths.
*   **Flexible:** You can add, remove, and move them freely between the locked variant keyframes.
*   **Visual:** Represented as **Dark Grey** circles (turning **Blue** when selected).
*   **Function:** Use these to add intermediate steps to create custom motion profiles between the start and end states.

### Missing Keyframes
These appear when a node exists in one variant but not in another.
*   **Visual:** Represented as **White circles with an Orange border**.
*   **Function:** They indicate a "gap" in the node's existence. The plugin handles these by holding the last known value or fading out, preventing interpolation errors (like flying to 0,0).
*   **Read-only:** Like the other variant keyframes, their value cannot be edited. It is taken from the variant that has the node. To change the motion, add a custom keyframe on the track.

## User Interface Guide

### 1. Selecting a Transition Pair and Previewing
*   **Tabs:** The plugin has two tabs. **Transitions** holds the variant-transition editor described here. **Motion** imports animations made in Figma's Motion panel (see [Figma Motion](#figma-motion)). The plugin opens on the tab that was shown the last time. The toolbar wraps when the plugin window is narrow, so no control is cut off.
*   **Select a Component Set:** Select a component set, variant, or component instance on your canvas.
*   **Transition Route Bar (`From → To` & `Rule`):** Pick the **From** origin variant (or `* (Any Origin)` for a fallback rule) and the **To** target variant, then choose or create a **Rule** (`+ New Rule` / `Delete`).
    *   The timeline always shows **only that single `From → To` transition** (`0.00s` start pose to `Delay + Duration` end pose), listing only the layers and properties that change between the pair (plus any custom tracks you add).
    *   When **From** is `* (Any Origin)`, a **Preview 0% from** picker appears below the route bar so you can choose which concrete start variant supplies the `0%` timeline and preview pose without changing the `*` wildcard rule.
    *   Each variant keeps at least one transition rule; **Delete** is disabled (with a tooltip) when only one rule remains.
*   **Nothing to edit:** The Transitions tab works on exactly one selected layer that belongs to a component or a component set. With nothing selected, several layers selected, or a layer outside components, a banner under the route bar says what to select and disables the controls that need a selection. If you had unsaved changes, your draft is kept in memory until you re-select that component.
*   **Select Preview Frame:** Click **"Select Preview Frame"** in the top bar, then select a Frame on your canvas to preview the active `From → To` transition live.
*   **Overflow Menu (`⋯`):** Secondary actions (**Export JSON**, **Import JSON**, **Clear Preview**, **Reset Component**) and developer tools (**Ping Main Thread**, **Run Tests**) live under the `⋯` menu in the top bar.
*   **Throttle:** Check **"Throttle"** to limit preview updates to 60fps when dragging the playhead on large components.

### 2. Unified Manual Save & Discard
*   Every edit on the **Transitions** tab — rule settings (`From`, `Name`, `Delay`, `Duration`, `Easing`, `Interrupt`) AND timeline edits (added/moved/edited/removed custom keyframes, section easing overrides, `+`/`-` custom tracks) — previews live immediately without writing to Figma.
*   While you have staged edits, the top bar shows an **Unsaved changes** badge and enables **Save** and **Discard**.
*   Click **Save** to write both the transition rule settings and its per-transition custom keyframes to Figma atomically. Click **Discard** to revert all unsaved edits back to the last saved state.
*   Switching **To**, switching **Rule**, creating a new rule, importing, or resetting while unsaved edits exist displays an inline confirmation bar (**Save & Switch**, **Discard & Switch**, **Cancel**) so edits are never silently lost.

### 3. Timeline Navigation
*   **Zoom:** Hover your mouse over the **Timeline Header** (the ruler area with numbers) and **scroll your mouse wheel** up or down.
*   **Pan:** Click and drag anywhere on the **Timeline Header** to pan the view horizontally.
*   **Scrub:** Click or drag on the **Timeline Header** to move the playhead and scrub between the `From` (`0%`) and `To` (`100%`) states.

### 4. Managing Keyframes
*   **Create Keyframe:** **Double-click** on any timeline track (the horizontal line for a property) to add a new custom keyframe at that position.
*   **Move Keyframe:** Click and drag any **unlocked** (custom) keyframe to change its timing. *Note: You cannot drag the Gray Variant Keyframes at `0%` and `100%`.*
*   **Select Keyframes:**
    *   **Single Click:** Selects a single keyframe.
    *   **Drag Selection:** Click and drag on the empty background of the timeline grid to draw a selection box around multiple keyframes.
*   **Remove Keyframe:** Select a keyframe and click **"Remove Keyframe"** in the right inspector card, or **Double-click** an existing unlocked keyframe. Remember to click **Save** in the top bar when done.

### 5. Managing Timelines
*   **Add Timeline:** Hover over a node in the Node Tree (left panel) and click the **"+"** button. Select a property to animate (e.g., `x`, `opacity`, `fills.0.solid`).
*   **Delete Timeline:** For custom timelines you've added, a **"-"** button appears next to the property name in the Node Tree. Click it to remove the timeline and its custom keyframes from the draft, then click **Save**. *Note: You cannot delete system-generated timelines derived from the variant pair.*

### 6. Bottom Inspector Cards
The bottom area shows two side-by-side cards:

#### Transition Settings (Left Card)
Applies to the active `From → To` rule shown in the route bar:
*   **Name:** Rule name (`Default` for standard transitions, or a named custom transition such as `SportShift`).
*   **Delay (s):** Initial wait before the transition starts (shown as a shaded bar on the timeline).
*   **Duration (s):** Active animation duration after the delay.
*   **Easing:** Default easing curve for all properties that inherit transition easing.
*   **Interrupt:** Behavior when another state change interrupts this transition mid-flight.

#### Keyframe / Segment (Right Card)
When nothing is selected on the timeline, this card shows a calm placeholder explaining how to select or add keyframes.
*   **Keyframe Properties (when a keyframe dot is selected):** Edit **Value**, **Time (s)**, or **Fraction** (`0` to `1` within the active duration), or remove an unlocked custom keyframe.
*   **Animation Section Properties (when a track segment is clicked):** Override **Easing** (`Inherit`, `Linear`, `Instant`, `EaseIn`, `EaseOut`, etc.) for that specific segment and inspect color/gradient previews.

## Supported Animation Properties

You can animate a wide range of Figma properties. When you add a new timeline to a node (using the `+` button next to the layer name), you specify the property string:

*   **Basic:** `x`, `y`, `width`, `height`, `rotation`, `opacity`, `visible`
*   **Corners:** `topLeftRadius`, `topRightRadius`, `bottomLeftRadius`, `bottomRightRadius` (The plugin normalizes all corner radius changes to individual corners to support transitions between uniform and mixed radii).
*   **Stroke:** `strokeWeight`
*   **Fills & Strokes (Advanced):**
    *   Solid Color: `fills.0.solid` (targets the first fill layer)
    *   Gradient Stops: `fills.0.gradient.stops`
    *   Gradient Handles: `fills.0.gradient.positions`
    *   Opacity: `fills.0.opacity`
    *   *(Same logic applies to `strokes`)*
*   **Arcs:** `arcData` (for pie charts/donuts)

## Figma Motion

Designers make animations in Figma's Motion panel. The **Motion** tab of the plugin imports those animations into DesignCompose and shows what was imported. The plugin does not create or change Motion keyframes.

### Why Motion must be imported

DesignCompose reads a Figma file through the Figma REST API. The REST API does not return Motion keyframes. **Import Motion** reads the keyframes inside Figma and saves a copy on each animated layer as plugin data, which the REST API does return. This manual calls that copy the *import* of the layer.

The import is not live. **Press Import Motion again after every change in the Motion panel.** Until you do, DesignCompose keeps playing the old animation.

The plugin reads Motion as a normal plugin. It needs no special Figma setting.

### Step by step

1.  **Animate in Figma's Motion panel.** Add keyframes to the layer by hand. Do not use animation styles; they are not imported (see [What is not imported](#what-is-not-imported)).
2.  **Open the plugin and its Motion tab.** Run *DC Squoosh designer* from the Figma plugins menu and press **Motion**.
3.  **Press Import Motion.** You do not need to select anything. The plugin imports every animated layer on every page of the document. On a large document the status line shows the page it is working on.
4.  **Look at the list.** Every animated layer has a row with its status (see [The Motion list](#the-motion-list)).
5.  **Optional: set Repeat on a layer.** A newly imported layer repeats forever (**Loop**). To make one layer play once, find its row and set **Repeat** to **Once**.
6.  **Press Import Motion again after every Motion edit.** The Repeat that you set on a layer is kept.

### The Motion tab

From top to bottom:

*   **Import Motion.** Imports the Motion of the whole document. It does not use the selection.
*   **Check.** Reads the whole document without changing anything, and refreshes the list and the issues. The plugin also does this when it opens and after every Import Motion.
*   **Issue indicator.** The button with the warning triangle shows the number of issues and opens the Motion issues panel (see [Check that it worked](#check-that-it-worked)).
*   **Clear selected.** Removes the import from the layers selected on the canvas (see [Clear](#clear)). It is switched off while nothing is selected.
*   **Status line.** The result of the last action.
*   **Filters.** **All**, **Issues** (every layer that is not simply imported) and **Not imported**, each with its number of layers, and a field that filters by layer name.
*   **The list.**

### The Motion list

The list shows every layer of the document that has Motion keyframes, an import, or both.

**One row is one layer. A layer has exactly one imported animation.** That animation holds all animated properties of the layer, and Repeat applies to all of them together.

Rows are grouped by page, and then by variant (component) or, for layers outside components, by top-level frame. These are the groups that the limit of 64 animated layers counts (see [Limits](#limits)). The head of a group shows how many layers it lists and `N of 64 imported layers`. When DesignCompose would drop layers of the group, the head says `over the limit` and turns red.

| Column | Shows |
|---|---|
| Status | An icon and a word. Hover it to read what was found and what to do. |
| Layer | The layer name. Click the row to select the layer in Figma; the plugin switches to the page of the layer if needed. A `hidden` tag marks hidden layers. |
| Animated properties | For an imported layer, the properties in its import. For a layer that is not imported, the properties that Import Motion would import. `+N not imported` counts Motion tracks of the layer that are not imported, or only partly. |
| Length | The length of one cycle, from the import; for a layer that is not imported, the length that Import Motion would write. |
| Repeat | How the import of this layer repeats (see below). |
| Clear | Removes the import of this layer (see [Clear](#clear)). |

In a narrow window a row takes two lines and the column head is left out.

A row has one status. When several apply, the first of this table wins:

| Status | Meaning | What to do |
|---|---|---|
| Over limit | DesignCompose drops the import of this layer, because its variant or frame has more than 64 imported layers. | Remove Motion from some layers, or split the variant. |
| Not imported | The layer has Motion keyframes but no import. | Press Import Motion. |
| Out of date | The keyframes changed after the last import. | Press Import Motion again. |
| No keyframes | The layer has an import but no Motion keyframes that can be imported any more. | Clear the row, or keep the import. |
| Animation styles | The layer uses animation styles, which are not imported. | Recreate the animation with hand-made keyframes. |
| Tracks skipped | The layer has keyframes on tracks that are not imported. | Animate a supported property, or remove the tracks. |
| Imported | The import matches the keyframes. | Nothing. |

**Repeat**

*   The select shows the value stored in the import of that layer: **Loop** (repeat forever) or **Once**.
*   Changing it writes that layer only, at once. The status line then says, for example, `Repeat set to Once on 'Needle'`. No other layer changes.
*   The direction of the import is kept. The plugin has no control for the direction.
*   Setting the repeat imports the keyframes of that layer again, so an out-of-date layer becomes up to date.
*   A layer that is not imported shows a dash. Press Import Motion first.
*   An instance shows its repeat as text. Change the repeat on its main component.
*   An import made elsewhere can hold a repeat count, shown as `3 times`, or a value that DesignCompose cannot read, shown as `Unreadable`. The plugin keeps it until you choose Loop or Once.
*   Import Motion keeps the repeat of every layer.

**Selection**

The rows of the layers that are selected on the canvas are highlighted, and the list scrolls to the first of them. Selecting several layers only highlights their rows; nothing is edited for several layers at once.

**Long lists**

With more than 200 listed layers the groups start collapsed; the group of the selected layer stays open. A group shows at most 300 rows until you press **Show all**. While a filter is on, every group with a match is open.

The check and the list stop after 50,000 layers of the document and say so. Import Motion still imports the layers beyond that.

**When the list may be out of date**

The list is built by Import Motion, by Check and when the plugin opens. It is not rebuilt while you work. When layers are added, removed, renamed, shown, hidden or moved, a note says that the list may be out of date and offers **Refresh**. The plugin may not notice edits in the Motion panel, so press Check or Import Motion after you edit Motion.

### What Import Motion does

Each animated layer gets one import, saved on the layer. The import holds all animated properties of the layer. The animation starts when the layer becomes visible.

*   **First import of a layer.** The animation repeats forever and plays forward.
*   **Later imports.** The layer keeps the repeat and the direction that are stored in its import. Import Motion never changes how a layer plays. A stored repeat name that DesignCompose does not know (anything except "LoopForever" and "NoRepeat") plays once, so the plugin keeps it as play once, writes "NoRepeat" and lists the layer as a note in the Motion issues panel. Only a stored value that DesignCompose cannot read at all is replaced by the default (repeat forever, forward), also with a note.
*   **Unchanged layers.** A layer whose keyframes did not change is not written again. The status line counts new, updated and unchanged layers.
*   **Instances.** Instances and the layers inside them are not imported. They use the import of their main component.
*   **Imports without keyframes.** If you remove the Motion keyframes of a layer, its import stays. The list shows the layer as **No keyframes**. Use [Clear](#clear) to remove the import.
*   **The preview frame.** The plugin skips its own preview frame and the copies inside it. They are not imported, checked or listed.
*   **Loop length.** One loop is as long as the Motion timeline of the frame, not as long as the last keyframe of the layer. A layer whose last keyframe is at 1.5 s on a 2.2 s timeline holds its last value for 0.7 s before the loop starts again.

### What is imported

Keyframes on these Motion tracks are imported:

*   Position (X, Y, or both)
*   Rotation
*   Scale (X, Y, or both)
*   Opacity
*   Width and height
*   Corner radius (all corners, or each corner of a rectangle)
*   Stroke weight
*   Solid fill colour and solid stroke colour

The easing of each keyframe is kept: linear, ease in, ease out, ease in and out, the "back" variants, custom cubic bezier, hold, and springs.

### What is not imported

*   **Animation styles**: presets such as Fade, saved custom styles, and text animation. Recreate the animation with keyframes that you add by hand.
*   **Effects.**
*   **Path trim.**
*   **Auto layout spacing and padding.**
*   **Stroke weight per side.**
*   **3D transforms.**
*   **Fill and stroke keyframes that are not a solid colour.**

Any other Motion track is skipped. Every skipped track and every layer that uses animation styles is shown in the list and in the Motion issues panel after Import Motion and after Check.

### Check that it worked

1.  **The list.** Every animated layer should say **Imported**.
2.  **Status line.** After Import Motion the status line says, for example, `Imported 12 Motion timelines (2 new, 3 updated, 7 unchanged)`. The number counts layers. If it says `No Figma Motion keyframes to import in this document`, nothing was imported.
3.  **Toast.** Import Motion shows one message at the bottom of the Figma window. With warnings it starts with a warning sign, with errors it is red, and its **Show** button opens the Motion tab with the Motion issues panel.
4.  **Issue indicator.** The button with the warning triangle shows the number of issues. It is neutral with no issues, amber with warnings and red with errors. The **Motion** tab shows the same number, so issues are visible from the Transitions tab too. Press the indicator to open the **Motion issues** panel.
5.  **Motion issues panel.** Each issue names the layer, says what is wrong and says what to do. Press the layer name to select the layer in Figma; its row in the list is then highlighted. **Re-check** checks the document again. **Dismiss** empties the panel; it changes nothing in the document. Press Esc or click outside to close the panel.

The Motion issues panel lists what the statuses of the list say, and these notes:

| Issue | Meaning | What to do |
|---|---|---|
| Stored option rewritten (note) | The import had an unknown repeat name, which DesignCompose plays once: the layer keeps playing once and the import now says "NoRepeat". Or the import had a repeat or a direction that DesignCompose cannot read: Import Motion used the default, so the layer repeats forever and plays forward. | Nothing, or set Repeat on the row of the layer. |
| Other pages not loaded | Figma could not load the other pages, so only the current page was handled. | Open the other pages one by one and press Import Motion or Check again on each. |
| Check stopped (note) | The document has more than 50,000 layers. The rest was not checked or listed. | Nothing. Import Motion still imports every layer. |

When you select a layer whose import is out of date, the status line shows `Out of date — press Import Motion again`.

An instance that reports Motion keyframes and has no import of its own is listed as not imported. Import Motion does not import instances. If the keyframes come from the main component, the import of the main component is enough.

To check that an animation reached a fetched `.dcf` file, run this from the repository root. It lists the animations stored in the file:

```bash
cargo run --features="dcf_info" --bin dcf_info -- <file.dcf> --animations
```

### Limits

DesignCompose reads the imports of a file up to these limits. It logs a warning when it drops something.

| Limit | Value | What is dropped |
|---|---|---|
| Animated layers per variant | 64 | Layers after the first 64, in order of node id. |
| Animated properties per layer | 32 | Properties after the first 32, in sorted order of property name. |
| Keyframes per property | 128 | Keyframes after the first 128, in order of time. |

The first limit counts the animated layers inside one variant (one component). Layers outside components are counted per top-level frame. Hidden layers count only when DesignCompose is set to import hidden layers. The head of each group in the list shows this count, and the layers that would be dropped have the status **Over limit** and are errors in the Motion issues panel. Layers inside instances count too; the list says how many of them a group has, but does not list them.

### Clear

*   **Clear** on a row removes the import of that layer. Press it, then press **Remove?** to confirm. The question goes away after a few seconds. The layers inside that layer keep their imports.
*   **Clear selected** removes the import from the layers selected on the canvas and from every layer inside them. It is the only Motion button that uses the selection, and it is switched off while nothing is selected.

Clearing does not change the Motion keyframes in Figma. If a cleared layer still has Motion keyframes, the list shows it as **Not imported**, and the next Import Motion imports it again, with Repeat set to Loop. To stop a layer from animating, remove its Motion keyframes in Figma and then clear its import.

### Not yet verified inside Figma

The Motion tab was built and tested outside Figma. These points still need a check in Figma:

*   That the note about an out-of-date list appears when layers change, and that it does not appear during normal use of the Transitions tab.
*   That the timeline and the keyframe panels of the Transitions tab are dimmed and cannot be clicked while nothing, or more than one layer, is selected.
*   How long Import Motion and Check take on a very large document.

## Troubleshooting
*   **"My Motion change does not show up":** Press **Import Motion** again. The import is a copy and is not updated when you edit Motion.
*   **"Import Motion says nothing was imported":** Look at the statuses in the list. The layers probably use animation styles or tracks that are not imported.
*   **"The animation is missing in the app":** Look for a group that is over the limit in the Motion list. Then check the fetched file with `dcf_info --animations`.
*   **"The animation should play once, not loop":** Set **Repeat** to **Once** on the row of that layer in the Motion list.
*   **"The buttons of the Transitions tab are greyed out":** Select one layer that belongs to a component or a component set. The line under the toolbar says what is selected now.
*   **"Nothing happens when I play":** Ensure you have selected a valid Component Set instance and that your variants have different property values to animate between.
*   **"UI is lagging":** Enable the **"Throttle"** checkbox in the Control Panel.
*   **"Cannot move keyframe":** Check if it is a **Variant Keyframe** (indicated by a lock icon in the panel). These are fixed points defined by your design variants.
*   **"Run Tests":** If you suspect a bug, open the `⋯` overflow menu in the top bar and click **"Run Tests"**. This runs a suite of checks to verify that the plugin's logic and connection to Figma are working correctly.
