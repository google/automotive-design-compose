---
title: Animations
layout: page
nav_order: 13
---

# Animations

Animations come from three places: Figma interactions, programmatic variant changes, and Figma Motion. See [Figma animation sources](#figma-animation-sources) for how they relate.

## Figma interaction animations
Animations set in Figma as a prototype interaction are supported. These animations run automatically whenever an interaction triggers the animation to begin. After making any changes to an interaction, make sure to run the `Sync Prototype changes` plugin so that the interaction is saved to the plugin data.

<img src="./animations/SyncPrototype.png">

## Variant change animations
When variants change programmatically using the `@DesignVariant` customization, they will use a default spring animation for the transition. This can be customized using the custom animation API by specifying an easing type, duration, and delay in the `DesignDocSetting()` function. Populate the new `customVariantTransition` parameter with a function that takes a `VariantTransitionContext` and returns an `AnimationTransition` interface. The context provides some data on variant that is changing, and the `AnimationTransition` needs two functions: `animationSpec()` that returns `AnimationSpec<Float>`, and `delayMillis()` that returns an `Int` representing the number of milliseconds to wait before beginning the animation. The `SmartAnimateTransition` is the only supported transition at this time. The easiest way to use this is to use a compose function such as `androidx.compose.animation.core.tween`, and optionally, the delay time in milliseconds.

Here is an example:

```kotlin
DesignDocSettings(
    customVariantTransition = { context ->
        if (context.fromComponentSet("MyComponentName")) {
            SmartAnimateTransition(
                tween(
                    durationMillis = (2f * 1000.0).roundToInt(),
                    easing = CubicBezierEasing(0.37f, 0f, 0.63f, 1f)
                )
            )
        } else {
            val mass = 1.0f
            val stiffness = 20.0f
            val critical = sqrt(4.0f * stiffness * mass)
            val damping = 30.0f
            SmartAnimateTransition(
                spring(dampingRatio = damping / critical, stiffness = stiffness),
                1000 // Delay by 1 second
            )
        }   

    }
)
```
<div class="warning" style='padding:0.1em; background-color:#FFF0B2; color:#000000; border:1px solid black; box-shadow: 5px 6px grey;'>
<span>
<p style='margin-left:1em;'>
We’re still working on the best way to identify the elements that are being animated. We added functions in <b>VariantTransitionContext</b> that use the node or component name, but this may change in the future.
</p>
</span>
</div>

## Figma animation sources

DesignCompose takes animations from three places in a Figma file.

| Source | Where you make it | How it reaches DesignCompose |
|---|---|---|
| Variant transitions | The DC Squoosh Designer plugin | The plugin saves them on the component. |
| Smart Animate prototype links | The Figma **Prototype** tab | DesignCompose reads them from the Figma file. |
| Figma Motion keyframes | The Figma Motion timeline | You export them with the DC Squoosh Designer plugin. |

For a variant change, a `customVariantTransition` set in code (see above) is asked first. When it returns a transition, that transition is used. When it returns `null`, the Figma sources are used. It does not change Figma Motion animations.

### Variant transitions from the plugin

The DC Squoosh Designer plugin edits the transition between two variants of a component set: delay, duration, easing and extra keyframes. A transition can start from one variant or from any variant.

### Smart Animate prototype links

A prototype interaction becomes a transition between two variants when all of this is true:

- The interaction is on a variant, or on a layer inside a variant.
- Its action is **Change to** and its destination is another variant of the same component set.
- Its animation is **Smart animate**.

DesignCompose uses the easing and the duration of the interaction. For **While hovering** and **While pressing** interactions it also adds the way back with the same easing and duration, unless you define that transition yourself.

Interactions with another animation, such as Dissolve, Move in, Push or Slide in, and interactions with another action, such as Navigate to, Open overlay or Scroll to, are not turned into variant transitions.

The easing and the duration come only from interactions that the Figma file itself returns. Data saved by **Sync Prototype changes** is not used for them.

### Which transition wins

A transition between two named variants is used before a transition that starts from any variant. This holds wherever the two come from: a prototype link from variant A to variant B is used before a plugin transition from any variant to B. DesignCompose logs no warning in that case.

When the plugin and a prototype link both define the transition between the same two named variants, the plugin transition is used. DesignCompose logs a warning for the prototype link when it fetches the document.

A plugin setting that covers a whole component, such as one custom animation for every change or animations switched off, replaces all prototype links of that component.

For the same pair of variants, and for settings that cover a whole component, plugin data on an instance is used before plugin data on the variant, and plugin data on the variant before plugin data on the component set.

## Figma Motion

Animations made with keyframes in Figma Motion can play in DesignCompose. You export them with the **Import Motion** button of the DC Squoosh Designer plugin.

### Why Motion must be exported

DesignCompose reads a Figma file through the Figma REST API. The REST API does not return Motion keyframes. The plugin reads the keyframes inside Figma and saves a copy as plugin data, which the REST API does return.

The copy is not live. **Press Import Motion again after every change to the Motion keyframes.** Until you do, DesignCompose keeps playing the old animation.

### Export step by step

1. **Animate in Figma Motion.** Add keyframes to the layer by hand. Do not use animation styles; they are not exported.
2. **Open the plugin.** Run *DC Squoosh designer* from the Figma plugins menu.
3. **Press Import Motion** in the **Figma Motion** row. You do not need to select anything. The plugin exports every animated layer on every page of the document.
4. **Check the result.** Read the status line and the issue indicator next to it.
5. **Press Import Motion again after every Motion edit.**

### What Import Motion does

Each animated layer gets one export, saved on the layer. The export holds all animated properties of the layer. The animation starts when the layer becomes visible.

- **First export of a layer.** The animation repeats forever and plays forward.
- **Later exports.** The layer keeps the repeat and the direction that are stored in its export. Import Motion never changes them. If a stored value is not valid, the plugin uses the default instead and lists the layer as a note in the Motion issues panel.
- **Unchanged layers.** A layer whose keyframes did not change is not written again.
- **Instances.** Instances and the layers inside them are not exported. They use the export of their main component.
- **Exports without keyframes.** If you remove the Motion keyframes of a layer, its export stays. The plugin lists the layer as a warning. Use **Clear Motion** to remove the export.

One loop is as long as the Motion timeline of the frame, not as long as the last keyframe of the layer. A layer whose last keyframe is at 1.5 s on a 2.2 s timeline holds its last value for 0.7 s before the loop starts again.

### Entry mode

The **Mode** select offers a second kind of export, **Entry (\*→V)**. It works on the selection, not on the whole document. Select a component or a variant, choose **Repeat** and **Direction**, and press Import Motion. The plugin saves the keyframes on the variant, as a transition from any variant to this variant.

DesignCompose stores and imports these keyframes but does not play them yet. Entry keeps one animated layer per variant. If the variant already has a plugin transition from any variant, that transition is kept and the export reports it.

### What is exported

Keyframes on these Motion tracks are exported:

- Position (X, Y, or both)
- Rotation
- Scale (X, Y, or both)
- Opacity
- Width and height
- Corner radius (all corners, or each corner of a rectangle)
- Stroke weight
- Solid fill colour and solid stroke colour

The easing of each keyframe is kept, including custom cubic bezier curves, hold and springs.

### What is not exported

- **Animation styles**: presets such as Fade, saved custom styles, and text animation. Recreate the animation with keyframes that you add by hand.
- **Effects.**
- **Path trim.**
- **Auto layout spacing and padding.**
- **Stroke weight per side.**
- **3D transforms.**
- **Fill and stroke keyframes that are not a solid colour.**

Any other Motion track is skipped. The plugin lists every skipped track and every layer that uses animation styles in its Motion issues panel.

### Check that it worked

- **Status line.** After Import Motion the plugin says how many layers it exported, for example `Imported 12 Motion timelines (2 new, 3 updated, 7 unchanged)`.
- **Issue indicator.** The button with the warning triangle in the Figma Motion row shows the number of issues. It is amber with warnings and red with errors. Press it to open the **Motion issues** panel. Each issue names the layer, says what is wrong and says what to do. Press the layer name to select the layer in Figma.
- **Check Motion.** This button checks every layer in the document without changing anything. The plugin also runs the check when it opens and after every Import Motion. It reports:
  - layers that have Motion keyframes but no export;
  - exports that are out of date, because the keyframes changed after the export;
  - exports on layers that have no Motion keyframes any more;
  - layers that use animation styles;
  - layers with keyframes on tracks that are not exported;
  - layers over the import limit described below.
- **The fetched file.** To see which animations reached a `.dcf` file, run this from the repository root:

  ```bash
  cargo run --features="dcf_info" --bin dcf_info -- <file.dcf> --animations
  ```

If Figma cannot load the other pages, the plugin works on the current page only and says so in the Motion issues panel.

**Clear Motion** removes the export from the selected layers and from every layer inside them. It does not change the Motion keyframes. It is the only Motion button that uses the selection.

### Limits

DesignCompose imports Motion exports up to these limits. It logs a warning when it drops something.

| Limit | Value | What is dropped |
|---|---|---|
| Animated layers per variant | 64 | Layers after the first 64, in order of node id. |
| Animated properties per layer | 32 | Properties after the first 32, in sorted order of property name. |
| Keyframes per property | 128 | Keyframes after the first 128, in order of time. |

The first limit counts the animated layers inside one variant (one component). Layers outside components are counted per top-level frame. Hidden layers count only when DesignCompose is set to import hidden layers. **Check Motion** reports the layers that would be dropped as errors. The fetch log names the variant or frame:

```
Figma Import: '<name>' (<id>) has 70 nodes with squoosh_ambient (cap 64 per variant or top-level frame); deterministically keeping first 64 by sorted node ID and skipping 6
```