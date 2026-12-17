# Data Format (Transition Matrix Schema)

This document describes the data structures used by the DC Squoosh Designer plugin to store animation specifications within Figma.

## Storage Mechanism

The plugin stores data in the `sharedPluginData` of Figma components (variants).
*   **Namespace:** `designcompose`
*   **Key:** `squoosh`
*   **Value:** A stringified JSON object conforming to the Transition Matrix Schema.

## JSON Structure (Transition Matrix)


The root payload defines an explicit array of transition rules (`transitions`) and an optional default specification fallback (`default_spec`).

```json
{
  "default_spec": {
    "initial_delay": { "secs": 0, "nanos": 0 },
    "animation": {
      "Smooth": {
        "duration": { "secs": 0, "nanos": 300000000 },
        "repeat_type": "NoRepeat",
        "easing": "Linear"
      }
    },
    "interrupt_type": "None"
  },
  "transitions": [
    {
      "from": "VariantA",
      "to": "VariantB",
      "name": "Default",
      "spec": {
        "initial_delay": { "secs": 0, "nanos": 0 },
        "animation": {
          "Smooth": {
            "duration": { "secs": 0, "nanos": 500000000 },
            "repeat_type": "NoRepeat",
            "easing": "EaseInOut"
          }
        },
        "interrupt_type": "None"
      },
      "timelines": {},
      "customKeyframeData": {
        "PRNDState-x": "{\"targetEasing\":\"Inherit\",\"keyframes\":[{\"fraction\":0.5,\"value\":100,\"easing\":\"EaseIn\"}]}"
      }
    },
    {
      "from": "*",
      "to": "VariantB",
      "name": "AlertPop",
      "spec": {
        "initial_delay": { "secs": 0, "nanos": 0 },
        "animation": {
          "Smooth": {
            "duration": { "secs": 0, "nanos": 300000000 },
            "repeat_type": "NoRepeat",
            "easing": "EaseOut"
          }
        },
        "interrupt_type": "None"
      },
      "timelines": {},
      "customKeyframeData": {}
    }
  ]
}
```

Each entry in `transitions` stores its own `customKeyframeData` map (keyed by `<nodeId>-<property>`, with stringified `{ targetEasing, keyframes }` JSON values parsed by `dc_figma_import`). When saving a variant that still has legacy root-level `customKeyframeData`, the plugin copies those entries onto untouched transition rules and clears the root-level copy so per-transition deletions are never resurrected by the importer.

### Transition Matrix Lookup Hierarchy

At runtime (in HAR and DriverUI), transition animation resolution follows a deterministic multi-stage lookup:
1. `"VariantA->VariantB:AlertPop"` (Exact custom animation name match)
2. `"VariantA->VariantB:Default"` (Pair default match)
3. `"*->VariantB:Default"` (Wildcard origin match)
4. `"VariantB"` (Base target variant fallback)


## Figma Motion export

The **Import Motion** button on the plugin's Motion tab copies Figma Motion keyframes into plugin data, because DesignCompose cannot read Motion through the Figma REST API. The Motion tab and the manual call the stored copy the *import* of a layer; this document calls it the export payload. See [Figma Motion](MANUAL.md#figma-motion) in the manual for how to use it.

The plugin reads `manualKeyframeTracks` of each node. It does not read `animationStyles`; Figma does not turn animation styles into keyframes.

### Layer animation: `squoosh_ambient`

Import Motion stores one animation on each animated node of the document. Instances and the nodes inside them are skipped; the importer applies the animation of a main component to its instances.

*   **Namespace:** `designcompose`
*   **Key:** `squoosh_ambient`
*   **Value:** A stringified JSON object. The importer also accepts a JSON array of such objects.

This key is separate from `squoosh`. Writing one does not change the other.

```json
{
  "duration": { "secs": 2, "nanos": 200000000 },
  "initial_delay": { "secs": 0, "nanos": 0 },
  "repeat_type": "LoopForever",
  "direction": "Normal",
  "trigger": "OnVisible",
  "pivot": { "x": 0.5, "y": 0.5 },
  "timelines": {
    "opacity": {
      "target_easing": "Linear",
      "keyframes": [
        { "fraction": 0, "value_json": 0, "easing": "Linear" },
        { "fraction": 0.6818181818181818, "value_json": 1, "easing": "EaseOut" }
      ]
    },
    "translateX": {
      "target_easing": "Linear",
      "keyframes": [
        { "fraction": 0, "value_json": -40, "easing": "Linear" },
        {
          "fraction": 0.6818181818181818,
          "value_json": 40,
          "easing": { "Bezier": { "p0": 0.4, "p1": 0, "p2": 0.2, "p3": 1 } }
        }
      ]
    },
    "fills.0.solid": {
      "target_easing": "Linear",
      "keyframes": [
        { "fraction": 0, "value_json": { "r": 1, "g": 1, "b": 1, "a": 1 }, "easing": "Linear" },
        { "fraction": 0.6818181818181818, "value_json": { "r": 0.2, "g": 0.6, "b": 1, "a": 1 }, "easing": "Linear" }
      ]
    }
  },
  "source_hash": "fnv1a64:v1:e3734ead76320e1d"
}
```

| Field | Meaning |
|---|---|
| `duration` | Length of one cycle. It is the longest Motion timeline of the node, or the time of the last keyframe if that is later. In the example the timeline is 2.2 s and the last keyframe is at 1.5 s, so the fractions end at 0.68. |
| `initial_delay` | Delay before the animation starts. The plugin writes 0. |
| `repeat_type` | `"LoopForever"` (repeat forever), `"NoRepeat"` (play once) or `{ "Repeat": n }` (repeat `n` times). The plugin writes `"LoopForever"` on the first export of a node. The **Repeat** control on the node's row of the Motion list writes `"LoopForever"` (Loop) or `"NoRepeat"` (Once). It applies to every timeline of the node. |
| `direction` | `"Normal"`, `"Reverse"` or `"Alternate"`. The plugin writes `"Normal"` on the first export of a node. |
| `trigger` | `"OnVisible"`: the animation starts when the node becomes visible. A payload without `trigger` is read as `"OnVisible"`. |
| `pivot` | Pivot for rotation and scale. The plugin writes the centre, `0.5, 0.5`. |
| `timelines` | One timeline per animated property. See the table below. |
| `source_hash` | Hash of the Motion keyframes, the timeline durations and the export options at the time of the export. The plugin compares it with the live keyframes to tell that an export is out of date. |
| `source_file_version` | Optional. The plugin does not write it. |

Each keyframe has:

*   `fraction`: the time of the keyframe as a fraction of `duration`, from 0 to 1.
*   `value_json`: a number, or `{ "r", "g", "b", "a" }` with channels from 0 to 1 for a colour.
*   `easing`: the easing of the keyframe. It is a name such as `"Linear"`, `"EaseIn"`, `"EaseOut"`, `"EaseInOut"`, `"EaseInBack"`, `"EaseOutBack"`, `"EaseInOutBack"` or `"Hold"`, a `{ "Bezier": { "p0", "p1", "p2", "p3" } }` object, or a `{ "Spring": { ... } }` object.

Timeline keys and the Motion tracks they come from:

| Motion track | Timeline key |
|---|---|
| `TRANSLATION_X`, `TRANSLATION_Y`, `TRANSLATION_XY` | `translateX`, `translateY` |
| `ROTATION` | `rotation` |
| `SCALE_X`, `SCALE_Y`, `SCALE_XY` | `scaleX`, `scaleY` |
| `OPACITY` | `opacity` |
| `WIDTH`, `HEIGHT` | `width`, `height` |
| `CORNER_RADIUS` | `cornerRadius` |
| `RECTANGLE_TOP_LEFT_CORNER_RADIUS` and the other three corners | `topLeftRadius`, `topRightRadius`, `bottomLeftRadius`, `bottomRightRadius` |
| `STROKE_WEIGHT` | `strokeWeight` |
| `fills[i]` (solid colour) | `fills.<i>.solid` |
| `strokes[i]` (solid colour) | `strokes.<i>.solid` |

Every other track is skipped. If several tracks drive the same property (for example `TRANSLATION_X` and `TRANSLATION_XY`), only one of them is exported for that property. The plugin reports the other.

Exporting a node again:

*   Import Motion keeps the `repeat_type` and the `direction` of the stored payload, read as the importer reads them. A stored payload without `repeat_type` is read as `"NoRepeat"`, and one without `direction` as `"Normal"`. A `repeat_type` text other than `"LoopForever"` and `"NoRepeat"` (in any letter case) plays once in the importer, so the plugin writes `"NoRepeat"` and reports the node. A stored value that the importer cannot read at all (for example a number, or an unknown `direction`) is replaced by `"LoopForever"` or `"Normal"`, and the plugin reports the node.
*   If the new payload equals the stored one, the plugin does not write it.
*   If the node has no exportable keyframes any more, the stored payload is left in place and the plugin reports it. **Clear** on the node's row of the Motion list, and **Clear selected**, set the key to an empty string.
*   Setting **Repeat** on the node's row of the Motion list exports that node again with the chosen `repeat_type` and the stored `direction`; no other node is written. If the node has no exportable keyframes any more, only `repeat_type` is replaced in the stored payload.

### Entry mode: a `* -> V` row in `squoosh`

The plugin does not offer Entry mode at present: it is switched off by `ENTRY_MODE_UI_ENABLED` in `src/plugin/motion_config.ts`, because DesignCompose imports the keyframes of a transition but does not play them yet. This section describes the data that the mode writes when it is switched on.

Entry mode works on the selection. It does not write `squoosh_ambient`. It adds one transition to the Transition Matrix of the selected variant, in the `squoosh` key described above:

```json
{
  "from": "*",
  "to": "State=On",
  "name": "MotionEntry",
  "spec": {
    "initial_delay": { "secs": 0, "nanos": 0 },
    "animation": {
      "Smooth": {
        "duration": { "secs": 2, "nanos": 200000000 },
        "repeat_type": "NoRepeat",
        "direction": "Normal",
        "easing": "Linear"
      }
    },
    "interrupt_type": "Stop"
  },
  "timelines": { "opacity": { "target_easing": "Linear", "keyframes": [] } }
}
```

*   `to` is the name of the variant. `timelines` has the same shape as in `squoosh_ambient`.
*   The row is always named `MotionEntry`. Exporting again replaces the row with that name.
*   A variant has one such row, so it holds the keyframes of one animated node. Exporting a variant with several animated nodes keeps the last one.
*   If the variant already has a `* -> V` transition with another name, that transition is kept and the export reports a collision.
*   The row stores no node id and no hash. The plugin recognises an Entry export by comparing the row with the keyframes of the nodes in the variant.

### Import limits

The importer applies these limits to `squoosh_ambient` and logs a warning when it drops data:

| Limit | Value | Rule |
|---|---|---|
| Nodes with `squoosh_ambient` per variant | 64 | Counted per component. Nodes outside components are counted per top-level frame. Hidden nodes count only when the importer is told to import hidden nodes. The first 64 in string order of node id are kept. |
| Timelines per node | 32 | The first 32 in sorted order of timeline key are kept. |
| Keyframes per timeline | 128 | The first 128 in order of `fraction` are kept. |

The plugin's **Check** applies the first rule and reports the nodes that would be dropped.
