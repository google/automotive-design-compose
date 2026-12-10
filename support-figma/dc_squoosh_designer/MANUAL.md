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

## User Interface Guide

### 1. Selecting and Previewing
*   **Toolbar:** The top of the plugin has two rows. The first row holds the preview and transition controls. The second row, **Figma Motion**, exports Motion keyframes (see [Figma Motion](#figma-motion)). The rows wrap when the plugin window is narrow, so no control is cut off.
*   **Select a Component Set:** To start, select a component instance on your canvas that belongs to a Component Set with multiple variants.
*   **Select Preview Frame:** Click the **"Select Preview Frame"** button in the Control Panel, then select a Frame on your canvas. The plugin will clone your component into this frame to show a live preview of the animation.
*   **Throttle:** Check the **"Throttle"** box to limit preview updates to 60fps. This makes dragging the playhead smoother by dropping intermediate frames if Figma is processing slowly.

### 2. Timeline Navigation
*   **Zoom:** Hover your mouse over the **Timeline Header** (the ruler area with numbers) and **scroll your mouse wheel** up or down.
*   **Pan:** Click and drag anywhere on the **Timeline Header** to pan the view horizontally.
*   **Scrub:** Click or drag on the **Timeline Header** to move the playhead and scrub through the animation.

### 3. Managing Keyframes
*   **Create Keyframe:** **Double-click** on any timeline track (the horizontal line for a property) to add a new custom keyframe at that position.
*   **Move Keyframe:** Click and drag any **unlocked** (custom) keyframe to change its timing. *Note: You cannot drag the Gray Variant Keyframes.*
*   **Select Keyframes:**
    *   **Single Click:** Selects a single keyframe.
    *   **Drag Selection:** Click and drag on the empty background of the timeline grid to draw a selection box around multiple keyframes.
*   **Remove Keyframe:** Select a keyframe and click the **"Remove Keyframe"** button in the Properties Panel, or **Double-click** an existing unlocked keyframe.

### 4. Managing Timelines
*   **Add Timeline:** Hover over a node in the Node Tree (left panel) and click the **"+"** button. Select a property to animate (e.g., `x`, `opacity`, `fills.0.solid`).
*   **Delete Timeline:** For custom timelines you've added, a **"-"** button appears next to the property name in the Node Tree. Click it to remove the timeline and all its custom keyframes. *Note: You cannot delete system-generated timelines derived from variants.*

### 5. Editing Properties
The **Properties Panel** (right/bottom side) changes based on what you have selected.

#### Animation Settings (Global)
When no specific keyframe is selected, you see the settings for the current Variant state:
*   **Duration:** How long the transition *into* this state takes.
*   **Initial Delay:** Delay before the transition starts.
*   **Easing:** The default easing curve (e.g., Linear, EaseIn, EaseOut) for the transition.

#### Keyframe Properties
When a keyframe is selected:
*   **Value:** You can manually edit the property value (e.g., X position, Opacity) for precise control.
*   **Time/Fraction:** Fine-tune the exact timing of the keyframe.

#### Animation Section Properties (Easing Overrides)
Click on the line *between* two keyframes to select a **Section**.
*   **Easing:** You can override the easing for just this specific segment.
    *   **Inherit:** Uses the global easing defined for the variant transition.
    *   **Linear/EaseIn/etc.:** Forces a specific curve for this part of the motion.
*   **Gradient Preview:** If animating colors or gradients, a visual preview of the interpolation is displayed here.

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

The **Figma Motion** row of the toolbar exports animations made with Figma Motion keyframes to DesignCompose.

### Why Motion must be exported

DesignCompose reads a Figma file through the Figma REST API. The REST API does not return Motion keyframes. The plugin reads the keyframes inside Figma and saves a copy as plugin data, which the REST API does return.

The copy is not live. **Press Import Motion again after every change to the Motion keyframes.** Until you do, DesignCompose keeps playing the old animation.

The plugin reads Motion as a normal plugin. It needs no special Figma setting.

### Export step by step

1.  **Animate in Figma Motion.** Add keyframes to the layer by hand. Do not use animation styles; they are not exported (see [What is not exported](#what-is-not-exported)).
2.  **Select what to export.** Select the animated layer. To export many layers at once, select a frame, a component or a component set that contains them: Import Motion exports every animated layer inside the selection.
3.  **Open the plugin.** Run *DC Squoosh designer* from the Figma plugins menu.
4.  **Choose the options** in the Figma Motion row: **Mode**, **Repeat** and **Direction** (see [Options](#options)).
5.  **Press Import Motion.**
6.  **Check the result.** Read the status line and look at the issue indicator next to it (see [Check that it worked](#check-that-it-worked)).
7.  **Press Import Motion again after every Motion edit.**

Layers outside the selection are not touched. A layer with the same name in another variant keeps its old export until you select and export that variant too.

### Options

| Option | Values | Meaning |
|---|---|---|
| **Mode** | **Ambient** | Saves the animation on each animated layer. It starts when the layer becomes visible. Use this for looping or one-shot animations of a layer. |
| | **Entry (\*→V)** | Saves the animation on a variant, as a transition from any variant to this variant. Select a component or a variant first. |
| **Repeat** | **Loop** | The animation repeats forever. |
| | **Once** | The animation plays one time. |
| **Direction** | **Normal**, **Reverse**, **Alternate** | The playback direction. |

Notes:

*   **Loop length.** One loop is as long as the Motion timeline of the frame, not as long as the last keyframe of the layer. A layer whose last keyframe is at 1.5 s on a 2.2 s timeline holds its last value for 0.7 s before the loop starts again.
*   **Entry keeps one animated layer per variant.** If a variant contains several animated layers, only the last one is kept. The Motion issues panel lists the others.
*   **Entry does not replace your own transitions.** If the variant already has a transition from any variant with another name, that transition is kept and the export reports it.

### What is exported

Keyframes on these Motion tracks are exported:

*   Position (X, Y, or both)
*   Rotation
*   Scale (X, Y, or both)
*   Opacity
*   Width and height
*   Corner radius (all corners, or each corner of a rectangle)
*   Stroke weight
*   Solid fill colour and solid stroke colour

The easing of each keyframe is kept: linear, ease in, ease out, ease in and out, the "back" variants, custom cubic bezier, hold, and springs.

### What is not exported

*   **Animation styles**: presets such as Fade, saved custom styles, and text animation. Recreate the animation with keyframes that you add by hand.
*   **Effects.**
*   **Path trim.**
*   **Auto layout spacing and padding.**
*   **Stroke weight per side.**
*   **3D transforms.**
*   **Fill and stroke keyframes that are not a solid colour.**

Any other Motion track is skipped. Nothing is lost silently: every skipped track and every layer that uses animation styles is listed in the Motion issues panel.

### Check that it worked

1.  **Status line.** After Import Motion the status line says, for example, `Imported 3 Motion timelines [ambient]`. If it says `No supported Figma Motion keyframes found on selection`, nothing was exported.
2.  **Issue indicator.** The button with the warning triangle shows the number of issues. It is neutral with no issues, amber with warnings and red with errors. Press it to open the **Motion issues** panel.
3.  **Motion issues panel.** Each issue names the layer, says what is wrong and says what to do. Press the layer name to select the layer in Figma. **Re-check** checks the page again. **Clear** empties the list. Press Esc or click outside to close the panel.
4.  **Check Motion.** Checks every layer on the current page, not only the selection. The plugin also runs this check when it opens and when you switch pages.

Check Motion reports:

| Issue | Meaning | What to do |
|---|---|---|
| Not exported | The layer has Motion keyframes but no export. | Select it and press Import Motion. |
| Out of date | The keyframes changed after the last Ambient export. | Press Import Motion again. |
| Animation styles | The layer uses animation styles. | Recreate the animation with hand-made keyframes. |
| Tracks not exported | The layer has keyframes on tracks that are not exported. | Animate a supported property, or remove the tracks. |
| Over the import limit (error) | The variant or frame has more animated layers than DesignCompose imports. | Remove Motion from some layers, or split the variant. |

When you select a layer whose Ambient export is out of date, the status line shows `Out of date — re-export Motion`.

Check Motion does not check the layers inside instances. Check the page that holds the main component instead.

To check that an animation reached a fetched `.dcf` file, run this from the repository root. It lists the animations stored in the file:

```bash
cargo run --features="dcf_info" --bin dcf_info -- <file.dcf> --animations
```

### Limits

DesignCompose imports Ambient animations up to these limits. It logs a warning when it drops something.

| Limit | Value | What is dropped |
|---|---|---|
| Animated layers per variant | 64 | Layers after the first 64, in order of node id. |
| Animated properties per layer | 32 | Properties after the first 32, in sorted order of property name. |
| Keyframes per property | 128 | Keyframes after the first 128, in order of time. |

The first limit counts the animated layers inside one variant (one component). Layers outside components are counted per top-level frame. Hidden layers do not count. Check Motion reports the layers that would be dropped as errors.

### Clear Motion

**Clear Motion** removes the Ambient export from the selected layers and from every layer inside them. It does not change the Motion keyframes in Figma.

Clear Motion does not remove Entry exports. An Entry export is a transition named `MotionEntry` on the variant; delete it with **Delete Transition** in the Animation Properties panel.

## Troubleshooting
*   **"My Motion change does not show up":** Press **Import Motion** again. The export is a copy and is not updated when you edit Motion.
*   **"Import Motion says nothing was exported":** Open the Motion issues panel. The layer probably uses animation styles or tracks that are not exported.
*   **"The animation is missing in the app":** Press **Check Motion** and look for errors about the import limit. Then check the fetched file with `dcf_info --animations`.
*   **"Nothing happens when I play":** Ensure you have selected a valid Component Set instance and that your variants have different property values to animate between.
*   **"UI is lagging":** Enable the **"Throttle"** checkbox in the Control Panel.
*   **"Cannot move keyframe":** Check if it is a **Variant Keyframe** (indicated by a lock icon in the panel). These are fixed points defined by your design variants.
*   **"Run Tests":** If you suspect a bug, click the "Run Tests" button in the top control bar. This runs a suite of checks to verify that the plugin's logic and connection to Figma are working correctly.
