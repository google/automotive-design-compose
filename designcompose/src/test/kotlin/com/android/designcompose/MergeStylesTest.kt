/*
 * Copyright 2025 Google LLC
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

package com.android.designcompose

import com.android.designcompose.definition.element.FontStyle
import com.android.designcompose.definition.element.TextDecoration
import com.android.designcompose.definition.element.dimensionProto
import com.android.designcompose.definition.element.fontStretch
import com.android.designcompose.definition.element.fontWeight
import com.android.designcompose.definition.element.lineHeight
import com.android.designcompose.definition.element.numOrVar
import com.android.designcompose.definition.element.size
import com.android.designcompose.definition.interaction.PointerEvents
import com.android.designcompose.definition.layout.AlignItems
import com.android.designcompose.definition.layout.FlexDirection
import com.android.designcompose.definition.layout.PositionType
import com.android.designcompose.definition.layout.itemSpacing
import com.android.designcompose.definition.layout.layoutStyle
import com.android.designcompose.definition.modifier.BlendMode
import com.android.designcompose.definition.modifier.TextAlign
import com.android.designcompose.definition.modifier.TextAlignVertical
import com.android.designcompose.definition.modifier.TextOverflow
import com.android.designcompose.definition.view.Display
import com.android.designcompose.definition.view.ViewStyle
import com.android.designcompose.definition.view.nodeStyle
import com.android.designcompose.definition.view.viewStyle
import com.android.designcompose.utils.mergeStyles
import com.android.designcompose.utils.mergeStylesWithVariant
import com.google.common.truth.Truth.assertThat
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class MergeStylesTest {

    // Helper to create a "default" ViewStyle (all fields at their default/zero values)
    private fun defaultViewStyle() = viewStyle {}

    @Test
    fun testMergeDefaultOverrideReturnsBase() {
        // Merging a default override into any base should return the base unchanged
        val base = viewStyle {
            layoutStyle = layoutStyle {
                flexDirection = FlexDirection.FLEX_DIRECTION_COLUMN
                flexGrow = 2.0f
            }
        }
        val override = defaultViewStyle()
        val merged = mergeStyles(base, override)

        assertThat(merged.layoutStyle.flexDirection).isEqualTo(FlexDirection.FLEX_DIRECTION_COLUMN)
        assertThat(merged.layoutStyle.flexGrow).isEqualTo(2.0f)
    }

    @Test
    fun testMergeOverrideFlexDirection() {
        val base = viewStyle {
            layoutStyle = layoutStyle { flexDirection = FlexDirection.FLEX_DIRECTION_ROW }
        }
        val override = viewStyle {
            layoutStyle = layoutStyle { flexDirection = FlexDirection.FLEX_DIRECTION_COLUMN }
        }
        val merged = mergeStyles(base, override)
        assertThat(merged.layoutStyle.flexDirection).isEqualTo(FlexDirection.FLEX_DIRECTION_COLUMN)
    }

    @Test
    fun testMergeOverrideAlignItems() {
        val base = defaultViewStyle()
        val override = viewStyle {
            layoutStyle = layoutStyle { alignItems = AlignItems.ALIGN_ITEMS_CENTER }
        }
        val merged = mergeStyles(base, override)
        assertThat(merged.layoutStyle.alignItems).isEqualTo(AlignItems.ALIGN_ITEMS_CENTER)
    }

    @Test
    fun testMergeOverridePositionType() {
        val base = defaultViewStyle()
        val override = viewStyle {
            layoutStyle = layoutStyle { positionType = PositionType.POSITION_TYPE_ABSOLUTE }
        }
        val merged = mergeStyles(base, override)
        assertThat(merged.layoutStyle.positionType).isEqualTo(PositionType.POSITION_TYPE_ABSOLUTE)
    }

    @Test
    fun testMergeOverrideFlexGrow() {
        val base = viewStyle { layoutStyle = layoutStyle { flexGrow = 1.0f } }
        val override = viewStyle { layoutStyle = layoutStyle { flexGrow = 3.0f } }
        val merged = mergeStyles(base, override)
        assertThat(merged.layoutStyle.flexGrow).isEqualTo(3.0f)
    }

    @Test
    fun testMergeOverrideFontStyle() {
        val base = defaultViewStyle()
        val override = viewStyle {
            nodeStyle = nodeStyle { fontStyle = FontStyle.FONT_STYLE_ITALIC }
        }
        val merged = mergeStyles(base, override)
        assertThat(merged.nodeStyle.fontStyle).isEqualTo(FontStyle.FONT_STYLE_ITALIC)
    }

    @Test
    fun testMergeOverrideTextDecoration() {
        val base = defaultViewStyle()
        val override = viewStyle {
            nodeStyle = nodeStyle { textDecoration = TextDecoration.TEXT_DECORATION_UNDERLINE }
        }
        val merged = mergeStyles(base, override)
        assertThat(merged.nodeStyle.textDecoration)
            .isEqualTo(TextDecoration.TEXT_DECORATION_UNDERLINE)
    }

    @Test
    fun testMergeOverrideTextAlign() {
        val base = defaultViewStyle()
        val override = viewStyle {
            nodeStyle = nodeStyle { textAlign = TextAlign.TEXT_ALIGN_CENTER }
        }
        val merged = mergeStyles(base, override)
        assertThat(merged.nodeStyle.textAlign).isEqualTo(TextAlign.TEXT_ALIGN_CENTER)
    }

    @Test
    fun testMergeOverrideTextAlignVertical() {
        val base = defaultViewStyle()
        val override = viewStyle {
            nodeStyle = nodeStyle {
                textAlignVertical = TextAlignVertical.TEXT_ALIGN_VERTICAL_CENTER
            }
        }
        val merged = mergeStyles(base, override)
        assertThat(merged.nodeStyle.textAlignVertical)
            .isEqualTo(TextAlignVertical.TEXT_ALIGN_VERTICAL_CENTER)
    }

    @Test
    fun testMergeOverrideTextOverflow() {
        val base = defaultViewStyle()
        val override = viewStyle {
            nodeStyle = nodeStyle { textOverflow = TextOverflow.TEXT_OVERFLOW_ELLIPSIS }
        }
        val merged = mergeStyles(base, override)
        assertThat(merged.nodeStyle.textOverflow).isEqualTo(TextOverflow.TEXT_OVERFLOW_ELLIPSIS)
    }

    @Test
    fun testMergeOverrideBlendMode() {
        val base = defaultViewStyle()
        val override = viewStyle {
            nodeStyle = nodeStyle { blendMode = BlendMode.BLEND_MODE_MULTIPLY }
        }
        val merged = mergeStyles(base, override)
        assertThat(merged.nodeStyle.blendMode).isEqualTo(BlendMode.BLEND_MODE_MULTIPLY)
    }

    @Test
    fun testMergeOverrideDisplayType() {
        val base = defaultViewStyle()
        val override = viewStyle { nodeStyle = nodeStyle { displayType = Display.DISPLAY_NONE } }
        val merged = mergeStyles(base, override)
        assertThat(merged.nodeStyle.displayType).isEqualTo(Display.DISPLAY_NONE)
    }

    @Test
    fun testMergeOverridePointerEvents() {
        val base = defaultViewStyle()
        val override = viewStyle {
            nodeStyle = nodeStyle { pointerEvents = PointerEvents.POINTER_EVENTS_NONE }
        }
        val merged = mergeStyles(base, override)
        assertThat(merged.nodeStyle.pointerEvents).isEqualTo(PointerEvents.POINTER_EVENTS_NONE)
    }

    @Test
    fun testMergeOverrideDimensionWidth() {
        val base = viewStyle {
            layoutStyle = layoutStyle { width = dimensionProto { points = 100.0f } }
        }
        val override = viewStyle {
            layoutStyle = layoutStyle { width = dimensionProto { points = 200.0f } }
        }
        val merged = mergeStyles(base, override)
        assertThat(merged.layoutStyle.width.points).isEqualTo(200.0f)
    }

    @Test
    fun testMergePreservesBaseWhenOverrideIsDefault() {
        // Verify that non-default base values are preserved when override has defaults
        val base = viewStyle {
            layoutStyle = layoutStyle {
                flexDirection = FlexDirection.FLEX_DIRECTION_COLUMN
                alignItems = AlignItems.ALIGN_ITEMS_CENTER
                flexGrow = 2.0f
            }
            nodeStyle = nodeStyle {
                fontStyle = FontStyle.FONT_STYLE_ITALIC
                textDecoration = TextDecoration.TEXT_DECORATION_UNDERLINE
                blendMode = BlendMode.BLEND_MODE_MULTIPLY
            }
        }
        val override = defaultViewStyle()
        val merged = mergeStyles(base, override)

        // Layout style should be preserved
        assertThat(merged.layoutStyle.flexDirection).isEqualTo(FlexDirection.FLEX_DIRECTION_COLUMN)
        assertThat(merged.layoutStyle.alignItems).isEqualTo(AlignItems.ALIGN_ITEMS_CENTER)
        assertThat(merged.layoutStyle.flexGrow).isEqualTo(2.0f)
        // Node style should be preserved
        assertThat(merged.nodeStyle.fontStyle).isEqualTo(FontStyle.FONT_STYLE_ITALIC)
        assertThat(merged.nodeStyle.textDecoration)
            .isEqualTo(TextDecoration.TEXT_DECORATION_UNDERLINE)
        assertThat(merged.nodeStyle.blendMode).isEqualTo(BlendMode.BLEND_MODE_MULTIPLY)
    }

    @Test
    fun testMergeMultiplePropertiesSimultaneously() {
        val base = viewStyle {
            layoutStyle = layoutStyle {
                flexDirection = FlexDirection.FLEX_DIRECTION_ROW
                flexGrow = 1.0f
            }
        }
        val override = viewStyle {
            layoutStyle = layoutStyle {
                flexDirection = FlexDirection.FLEX_DIRECTION_COLUMN
                alignItems = AlignItems.ALIGN_ITEMS_FLEX_END
            }
            nodeStyle = nodeStyle { blendMode = BlendMode.BLEND_MODE_SCREEN }
        }
        val merged = mergeStyles(base, override)

        // Overridden values
        assertThat(merged.layoutStyle.flexDirection).isEqualTo(FlexDirection.FLEX_DIRECTION_COLUMN)
        assertThat(merged.layoutStyle.alignItems).isEqualTo(AlignItems.ALIGN_ITEMS_FLEX_END)
        assertThat(merged.nodeStyle.blendMode).isEqualTo(BlendMode.BLEND_MODE_SCREEN)
        // Base value preserved
        assertThat(merged.layoutStyle.flexGrow).isEqualTo(1.0f)
    }

    @Test
    fun testMergeStylesWithVariantNotOverridden() {
        val base = viewStyle {
            layoutStyle = layoutStyle {
                width = dimensionProto { points = 200f }
                boundingBox =
                    com.android.designcompose.definition.element.size {
                        width = 200f
                        height = 50f
                    }
            }
        }
        val override = viewStyle {}
        val instanceStyle = viewStyle {
            layoutStyle = layoutStyle {
                width = dimensionProto { points = 100f }
                boundingBox =
                    com.android.designcompose.definition.element.size {
                        width = 100f
                        height = 40f
                    }
            }
        }
        val defaultVariantStyle = viewStyle {
            layoutStyle = layoutStyle {
                width = dimensionProto { points = 100f }
                boundingBox =
                    com.android.designcompose.definition.element.size {
                        width = 100f
                        height = 40f
                    }
            }
        }

        val merged = mergeStylesWithVariant(base, override, instanceStyle, defaultVariantStyle)
        // Width should be restored to base because it was not overridden on the instance (instance
        // == defaultVariant) and no override is present
        assertThat(merged.layoutStyle.width.points).isEqualTo(200f)
        assertThat(merged.layoutStyle.boundingBox.width).isEqualTo(200f)
    }

    @Test
    fun testMergeStylesWithVariantNotOverriddenButHasCodeOverride() {
        val base = viewStyle {
            layoutStyle = layoutStyle {
                width = dimensionProto { points = 200f }
                boundingBox =
                    com.android.designcompose.definition.element.size {
                        width = 200f
                        height = 50f
                    }
            }
        }
        val override = viewStyle {
            layoutStyle = layoutStyle {
                width = dimensionProto { points = 150f }
                boundingBox =
                    com.android.designcompose.definition.element.size {
                        width = 150f
                        height = 45f
                    }
            }
        }
        val instanceStyle = viewStyle {
            layoutStyle = layoutStyle {
                width = dimensionProto { points = 100f }
                boundingBox =
                    com.android.designcompose.definition.element.size {
                        width = 100f
                        height = 40f
                    }
            }
        }
        val defaultVariantStyle = viewStyle {
            layoutStyle = layoutStyle {
                width = dimensionProto { points = 100f }
                boundingBox =
                    com.android.designcompose.definition.element.size {
                        width = 100f
                        height = 40f
                    }
            }
        }

        val merged = mergeStylesWithVariant(base, override, instanceStyle, defaultVariantStyle)
        // Width should be override because it was not overridden on the instance (instance
        // == defaultVariant) but an override is present
        assertThat(merged.layoutStyle.width.points).isEqualTo(150f)
        assertThat(merged.layoutStyle.boundingBox.width).isEqualTo(150f)
    }

    @Test
    fun testMergeStylesWithVariantOverridden() {
        val base = viewStyle {
            layoutStyle = layoutStyle {
                width = dimensionProto { points = 200f }
                boundingBox =
                    com.android.designcompose.definition.element.size {
                        width = 200f
                        height = 50f
                    }
            }
        }
        val override = viewStyle {
            layoutStyle = layoutStyle {
                width = dimensionProto { points = 120f }
                boundingBox =
                    com.android.designcompose.definition.element.size {
                        width = 120f
                        height = 40f
                    }
            }
        }
        val instanceStyle = viewStyle {
            layoutStyle = layoutStyle {
                width = dimensionProto { points = 120f }
                boundingBox =
                    com.android.designcompose.definition.element.size {
                        width = 120f
                        height = 40f
                    }
            }
        }
        val defaultVariantStyle = viewStyle {
            layoutStyle = layoutStyle {
                width = dimensionProto { points = 100f }
                boundingBox =
                    com.android.designcompose.definition.element.size {
                        width = 100f
                        height = 40f
                    }
            }
        }

        val merged = mergeStylesWithVariant(base, override, instanceStyle, defaultVariantStyle)
        // Width should be override style (120f) because it was explicitly overridden on the
        // instance (instance != defaultVariant)
        assertThat(merged.layoutStyle.width.points).isEqualTo(120f)
        assertThat(merged.layoutStyle.boundingBox.width).isEqualTo(120f)
    }

    @Test
    fun testMergeStylesWithVariantPositionOffsetsNotOverridden() {
        val base = viewStyle {
            layoutStyle = layoutStyle {
                left = dimensionProto { points = 200f }
                top = dimensionProto { points = 100f }
            }
        }
        val override = defaultViewStyle()
        val instanceStyle = viewStyle {
            layoutStyle = layoutStyle {
                left = dimensionProto { points = 50f }
                top = dimensionProto { points = 50f }
            }
        }
        val defaultVariantStyle = viewStyle {
            layoutStyle = layoutStyle {
                left = dimensionProto { points = 50f }
                top = dimensionProto { points = 50f }
            }
        }

        val merged = mergeStylesWithVariant(base, override, instanceStyle, defaultVariantStyle)
        // Since left/top are NOT customized on the instance relative to the default variant,
        // they should be restored to base (the resolved variant style).
        assertThat(merged.layoutStyle.left.points).isEqualTo(200f)
        assertThat(merged.layoutStyle.top.points).isEqualTo(100f)
    }

    @Test
    fun testMergeStylesWithVariantPositionOffsetsOverridden() {
        val base = viewStyle {
            layoutStyle = layoutStyle {
                left = dimensionProto { points = 200f }
                top = dimensionProto { points = 100f }
            }
        }
        val override = defaultViewStyle()
        val instanceStyle = viewStyle {
            layoutStyle = layoutStyle {
                left = dimensionProto { points = 300f }
                top = dimensionProto { points = 150f }
            }
        }
        val defaultVariantStyle = viewStyle {
            layoutStyle = layoutStyle {
                left = dimensionProto { points = 50f }
                top = dimensionProto { points = 50f }
            }
        }

        val merged = mergeStylesWithVariant(base, override, instanceStyle, defaultVariantStyle)
        // Since left/top ARE customized on the instance relative to the default variant,
        // they should copy the customized values from instanceStyle.
        assertThat(merged.layoutStyle.left.points).isEqualTo(300f)
        assertThat(merged.layoutStyle.top.points).isEqualTo(150f)
    }

    @Test
    fun testMergePreservesItemSpacingPointerEventsAndTypographyForRustDeltas() {
        val base = viewStyle {
            layoutStyle = layoutStyle { itemSpacing = itemSpacing { fixed = 12 } }
            nodeStyle = nodeStyle {
                pointerEvents = PointerEvents.POINTER_EVENTS_NONE
                fontSize = numOrVar { num = 24f }
                fontWeight = fontWeight { weight = numOrVar { num = 700f } }
                fontStretch = fontStretch { value = 1.5f }
                nodeSize = size {
                    width = 100f
                    height = 40f
                }
                lineHeight = lineHeight { pixels = 30f }
            }
        }

        // Empty ViewStyle.getDefaultInstance() must not clobber typography.
        val emptyMerged = mergeStyles(base, ViewStyle.getDefaultInstance())
        assertThat(emptyMerged.nodeStyle.fontSize.num).isEqualTo(24f)
        assertThat(emptyMerged.nodeStyle.fontWeight.weight.num).isEqualTo(700f)
        assertThat(emptyMerged.nodeStyle.fontStretch.value).isEqualTo(1.5f)
        assertThat(emptyMerged.nodeStyle.nodeSize.width).isEqualTo(100f)
        assertThat(emptyMerged.nodeStyle.lineHeight.pixels).isEqualTo(30f)
        assertThat(emptyMerged.layoutStyle.itemSpacing.fixed).isEqualTo(12)
        assertThat(emptyMerged.nodeStyle.pointerEvents).isEqualTo(PointerEvents.POINTER_EVENTS_NONE)

        // Rust ViewStyle::difference delta with opacity override and cleared sentinels preserves
        // base itemSpacing, pointerEvents, and typography.
        val rustDelta = viewStyle {
            layoutStyle = layoutStyle {}
            nodeStyle = nodeStyle {
                fontSize = numOrVar { num = 18f }
                fontWeight = fontWeight { weight = numOrVar { num = 400f } }
                fontStretch = fontStretch { value = 1.0f }
                nodeSize = size {
                    width = 0f
                    height = 0f
                }
                lineHeight = lineHeight { percent = 1.0f }
                pointerEvents = PointerEvents.POINTER_EVENTS_UNSPECIFIED
                opacity = 0.5f
            }
        }
        val deltaMerged = mergeStyles(base, rustDelta)
        assertThat(deltaMerged.nodeStyle.opacity).isEqualTo(0.5f)
        assertThat(deltaMerged.layoutStyle.itemSpacing.fixed).isEqualTo(12)
        assertThat(deltaMerged.nodeStyle.pointerEvents).isEqualTo(PointerEvents.POINTER_EVENTS_NONE)
        assertThat(deltaMerged.nodeStyle.fontSize.num).isEqualTo(24f)
        assertThat(deltaMerged.nodeStyle.fontWeight.weight.num).isEqualTo(700f)
        assertThat(deltaMerged.nodeStyle.fontStretch.value).isEqualTo(1.5f)
        assertThat(deltaMerged.nodeStyle.nodeSize.width).isEqualTo(100f)
        assertThat(deltaMerged.nodeStyle.lineHeight.pixels).isEqualTo(30f)

        // Sparse partial NodeStyle delta omitting typography/size fields preserves base values.
        val sparseOpacityDelta = viewStyle { nodeStyle = nodeStyle { opacity = 0.25f } }
        val sparseMerged = mergeStyles(base, sparseOpacityDelta)
        assertThat(sparseMerged.nodeStyle.opacity).isEqualTo(0.25f)
        assertThat(sparseMerged.nodeStyle.fontSize.num).isEqualTo(24f)
        assertThat(sparseMerged.nodeStyle.fontWeight.weight.num).isEqualTo(700f)
        assertThat(sparseMerged.nodeStyle.fontStretch.value).isEqualTo(1.5f)
        assertThat(sparseMerged.nodeStyle.nodeSize.width).isEqualTo(100f)
        assertThat(sparseMerged.nodeStyle.lineHeight.pixels).isEqualTo(30f)

        // Explicit Fixed(0) itemSpacing and POINTER_EVENTS_INHERIT / AUTO override base values.
        val explicitZeroOverride = viewStyle {
            layoutStyle = layoutStyle { itemSpacing = itemSpacing { fixed = 0 } }
            nodeStyle = nodeStyle { pointerEvents = PointerEvents.POINTER_EVENTS_INHERIT }
        }
        val explicitMerged = mergeStyles(base, explicitZeroOverride)
        assertThat(explicitMerged.layoutStyle.itemSpacing.fixed).isEqualTo(0)
        assertThat(explicitMerged.nodeStyle.pointerEvents)
            .isEqualTo(PointerEvents.POINTER_EVENTS_INHERIT)

        val autoOverride = viewStyle {
            nodeStyle = nodeStyle { pointerEvents = PointerEvents.POINTER_EVENTS_AUTO }
        }
        val autoMerged = mergeStyles(base, autoOverride)
        assertThat(autoMerged.nodeStyle.pointerEvents).isEqualTo(PointerEvents.POINTER_EVENTS_AUTO)

        // mergeStylesWithVariant(override = null) preserves base typography as well.
        val variantMerged =
            mergeStylesWithVariant(
                base,
                override = null,
                instanceStyle = defaultViewStyle(),
                defaultVariantStyle = defaultViewStyle(),
            )
        assertThat(variantMerged.nodeStyle.fontSize.num).isEqualTo(24f)
        assertThat(variantMerged.nodeStyle.fontWeight.weight.num).isEqualTo(700f)
        assertThat(variantMerged.nodeStyle.fontStretch.value).isEqualTo(1.5f)
        assertThat(variantMerged.nodeStyle.lineHeight.pixels).isEqualTo(30f)
    }
}
