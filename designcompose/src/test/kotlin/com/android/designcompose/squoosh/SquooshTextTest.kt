/*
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

package com.android.designcompose.squoosh

import android.content.Context
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.font.createFontFamilyResolver
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import androidx.test.core.app.ApplicationProvider
import com.android.designcompose.CustomizationContext
import com.android.designcompose.DesignSettings
import com.android.designcompose.DocContent
import com.android.designcompose.VariableManager
import com.android.designcompose.VariableState
import com.android.designcompose.common.DesignDocId
import com.android.designcompose.common.GenericDocContent
import com.android.designcompose.common.VariantPropertyMap
import com.android.designcompose.definition.DesignComposeDefinition
import com.android.designcompose.definition.DesignComposeDefinitionHeader
import com.android.designcompose.definition.element.Collection
import com.android.designcompose.definition.element.Color as ProtoColor
import com.android.designcompose.definition.element.ColorOrVar
import com.android.designcompose.definition.element.Mode
import com.android.designcompose.definition.element.NumOrVar
import com.android.designcompose.definition.element.Variable
import com.android.designcompose.definition.element.VariableMap
import com.android.designcompose.definition.element.VariableValue
import com.android.designcompose.definition.element.background
import com.android.designcompose.definition.element.fontWeight
import com.android.designcompose.definition.element.lineHeight
import com.android.designcompose.definition.element.numOrVar
import com.android.designcompose.definition.modifier.textShadow
import com.android.designcompose.definition.view.View
import com.android.designcompose.definition.view.ViewDataKt.styledTextRuns
import com.android.designcompose.definition.view.ViewDataKt.text
import com.android.designcompose.definition.view.nodeStyle
import com.android.designcompose.definition.view.styledTextRun
import com.android.designcompose.definition.view.textStyle as protoTextStyle
import com.android.designcompose.definition.view.view
import com.android.designcompose.definition.view.viewData
import com.android.designcompose.definition.view.viewStyle
import com.android.designcompose.lerpVariableColor
import com.android.designcompose.setTextStyle
import com.google.common.truth.Truth.assertThat
import com.google.protobuf.ByteString
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class SquooshTextTest {

    private lateinit var context: Context
    private lateinit var docContent: DocContent
    private lateinit var fontResolver: FontFamily.Resolver
    private lateinit var textMeasureCache: TextMeasureCache
    private lateinit var textHash: HashSet<String>

    @Before
    fun setUp() {
        context = ApplicationProvider.getApplicationContext()
        docContent = createDummyDocContent()
        fontResolver = createFontFamilyResolver(context)
        textMeasureCache = TextMeasureCache()
        textHash = HashSet()
        DesignSettings.clearRawResources()
    }

    private fun createDummyDocContent(): DocContent {
        val docId = DesignDocId("dummy")
        val header = DesignComposeDefinitionHeader.getDefaultInstance()
        val document = DesignComposeDefinition.getDefaultInstance()
        val variantViewMap = HashMap<String, HashMap<String, View>>()
        val variantPropertyMap = VariantPropertyMap()
        val nodeIdMap = HashMap<String, View>()
        val imageSession = ByteString.EMPTY

        val genericDocContent =
            GenericDocContent(
                docId,
                header,
                document,
                variantViewMap,
                variantPropertyMap,
                nodeIdMap,
                imageSession,
            )
        return DocContent(genericDocContent, null)
    }

    private fun createTextView(fontFamilyName: String): View {
        return view {
            name = "text-node"
            style = viewStyle {
                nodeStyle = nodeStyle {
                    fontFamily = fontFamilyName
                    fontSize = numOrVar { num = 12f }
                    fontWeight = fontWeight { weight = numOrVar { num = 400f } }
                }
            }
            data = viewData { text = text { content = "Hello" } }
        }
    }

    @Test
    fun testDefaultFontFamily() {
        val view = createTextView("FigmaFont")
        val customizations = CustomizationContext()
        val variableState = VariableState()

        // Register FigmaFont in DesignSettings
        DesignSettings.addFontFamily("FigmaFont", FontFamily.SansSerif)

        val result =
            squooshComputeTextInfo(
                v = view,
                overrideViewData = null,
                layoutId = 1,
                density = Density(1f),
                document = docContent,
                customizations = customizations,
                fontResolver = fontResolver,
                variableState = variableState,
                appContext = context,
                textMeasureCache = textMeasureCache,
                textHash = textHash,
            )

        assertThat(result).isNotNull()
        val (_, textStyle) = result!!
        assertThat(textStyle.fontFamily).isEqualTo(FontFamily.SansSerif)
    }

    @Test
    fun testCustomFontFamily() {
        val view = createTextView("FigmaFont")
        val customizations = CustomizationContext()
        val variableState = VariableState()

        // Register FigmaFont in DesignSettings
        DesignSettings.addFontFamily("FigmaFont", FontFamily.SansSerif)

        // Customize TextStyle with a different fontFamily
        val customStyle = TextStyle(fontFamily = FontFamily.Serif)
        customizations.setTextStyle("text-node", customStyle)

        val result =
            squooshComputeTextInfo(
                v = view,
                overrideViewData = null,
                layoutId = 1,
                density = Density(1f),
                document = docContent,
                customizations = customizations,
                fontResolver = fontResolver,
                variableState = variableState,
                appContext = context,
                textMeasureCache = textMeasureCache,
                textHash = textHash,
            )

        assertThat(result).isNotNull()
        val (_, textStyle) = result!!
        assertThat(textStyle.fontFamily).isEqualTo(FontFamily.Serif)
    }

    private fun createTextViewWithLineHeight(percentValue: Float?, pixelsValue: Float?): View {
        return view {
            name = "text-node"
            style = viewStyle {
                nodeStyle = nodeStyle {
                    fontFamily = "FigmaFont"
                    fontSize = numOrVar { num = 12f }
                    fontWeight = fontWeight { weight = numOrVar { num = 400f } }
                    if (percentValue != null) {
                        lineHeight = lineHeight { percent = percentValue }
                    } else if (pixelsValue != null) {
                        lineHeight = lineHeight { pixels = pixelsValue }
                    }
                }
            }
            data = viewData { text = text { content = "Hello" } }
        }
    }

    @Test
    fun testPercentLineHeight() {
        val view = createTextViewWithLineHeight(percentValue = 1.2f, pixelsValue = null)
        val customizations = CustomizationContext()
        val variableState = VariableState()

        val result =
            squooshComputeTextInfo(
                v = view,
                overrideViewData = null,
                layoutId = 1,
                density = Density(1f),
                document = docContent,
                customizations = customizations,
                fontResolver = fontResolver,
                variableState = variableState,
                appContext = context,
                textMeasureCache = textMeasureCache,
                textHash = textHash,
            )

        assertThat(result).isNotNull()
        val (_, textStyle) = result!!
        assertThat(textStyle.lineHeight).isEqualTo(1.2.em)
    }

    @Test
    fun testPixelLineHeight() {
        val view = createTextViewWithLineHeight(percentValue = null, pixelsValue = 16f)
        val customizations = CustomizationContext()
        val variableState = VariableState()

        val result =
            squooshComputeTextInfo(
                v = view,
                overrideViewData = null,
                layoutId = 1,
                density = Density(1f),
                document = docContent,
                customizations = customizations,
                fontResolver = fontResolver,
                variableState = variableState,
                appContext = context,
                textMeasureCache = textMeasureCache,
                textHash = textHash,
            )

        assertThat(result).isNotNull()
        val (_, textStyle) = result!!
        assertThat(textStyle.lineHeight).isEqualTo(16.sp)
    }

    private fun initTextTestVariables() {
        val collection =
            Collection.newBuilder()
                .setId("col_text")
                .setName("Theme")
                .setDefaultModeId("mode_light")
                .putModeNameHash("Light", "mode_light")
                .putModeNameHash("Dark", "mode_dark")
                .putModeIdHash(
                    "mode_light",
                    Mode.newBuilder().setId("mode_light").setName("Light").build(),
                )
                .putModeIdHash(
                    "mode_dark",
                    Mode.newBuilder().setId("mode_dark").setName("Dark").build(),
                )
                .build()

        fun colorVar(
            id: String,
            name: String,
            lr: Int,
            lg: Int,
            lb: Int,
            dr: Int,
            dg: Int,
            db: Int,
        ) =
            Variable.newBuilder()
                .setId(id)
                .setName(name)
                .setVariableCollectionId("col_text")
                .setValuesByMode(
                    Variable.VariableValueMap.newBuilder()
                        .putValuesByMode(
                            "mode_light",
                            VariableValue.newBuilder()
                                .setColor(
                                    ProtoColor.newBuilder().setR(lr).setG(lg).setB(lb).setA(255)
                                )
                                .build(),
                        )
                        .putValuesByMode(
                            "mode_dark",
                            VariableValue.newBuilder()
                                .setColor(
                                    ProtoColor.newBuilder().setR(dr).setG(dg).setB(db).setA(255)
                                )
                                .build(),
                        )
                )
                .build()

        fun numVar(id: String, name: String, lightVal: Float, darkVal: Float) =
            Variable.newBuilder()
                .setId(id)
                .setName(name)
                .setVariableCollectionId("col_text")
                .setValuesByMode(
                    Variable.VariableValueMap.newBuilder()
                        .putValuesByMode(
                            "mode_light",
                            VariableValue.newBuilder().setNumber(lightVal).build(),
                        )
                        .putValuesByMode(
                            "mode_dark",
                            VariableValue.newBuilder().setNumber(darkVal).build(),
                        )
                )
                .build()

        val variableMap =
            VariableMap.newBuilder()
                .putCollectionsById("col_text", collection)
                .putCollectionIdsByName("Theme", "col_text")
                .putVariablesById(
                    "var_text_color",
                    colorVar("var_text_color", "text/primary", 0, 0, 0, 255, 255, 255),
                )
                .putVariablesById(
                    "var_shadow_color",
                    colorVar("var_shadow_color", "text/shadow", 255, 0, 0, 0, 0, 255),
                )
                .putVariablesById("var_font_size", numVar("var_font_size", "text/size", 14f, 28f))
                .putVariablesById(
                    "var_font_weight",
                    numVar("var_font_weight", "text/weight", 400f, 900f),
                )
                .putVariableNameIdMapsByCid(
                    "col_text",
                    VariableMap.NameIdMap.newBuilder()
                        .putM("text/primary", "var_text_color")
                        .putM("text/shadow", "var_shadow_color")
                        .putM("text/size", "var_font_size")
                        .putM("text/weight", "var_font_weight")
                        .build(),
                )
                .build()
        VariableManager.init(DesignDocId("text_var_doc"), variableMap)
    }

    @Test
    fun testTextMeasureCacheInvalidatesOnVariableStateChange() {
        initTextTestVariables()
        val view = view {
            name = "var-text-node"
            style = viewStyle {
                nodeStyle = nodeStyle {
                    fontFamily = "FigmaFont"
                    fontSize =
                        NumOrVar.newBuilder()
                            .setVar(
                                NumOrVar.NumVar.newBuilder().setId("var_font_size").setFallback(14f)
                            )
                            .build()
                    fontWeight = fontWeight {
                        weight =
                            NumOrVar.newBuilder()
                                .setVar(
                                    NumOrVar.NumVar.newBuilder()
                                        .setId("var_font_weight")
                                        .setFallback(400f)
                                )
                                .build()
                    }
                    textColor = background {
                        solid =
                            ColorOrVar.newBuilder()
                                .setVar(ColorOrVar.ColorVar.newBuilder().setId("var_text_color"))
                                .build()
                    }
                    textShadow = textShadow {
                        blurRadius = 4f
                        offsetX = 1f
                        offsetY = 2f
                        color =
                            ColorOrVar.newBuilder()
                                .setVar(ColorOrVar.ColorVar.newBuilder().setId("var_shadow_color"))
                                .build()
                    }
                }
            }
            data = viewData { text = text { content = "Hello" } }
        }

        val customizations = CustomizationContext()
        val light = VariableState(varModeValues = hashMapOf("Theme" to "Light"))
        val dark = VariableState(varModeValues = hashMapOf("Theme" to "Dark"))
        val bindingsLight = ArrayList<LayoutTextVarBinding>()
        val bindingsLightHit = ArrayList<LayoutTextVarBinding>()

        val lightResult =
            squooshComputeTextInfo(
                v = view,
                overrideViewData = null,
                layoutId = 1,
                density = Density(1f),
                document = docContent,
                customizations = customizations,
                fontResolver = fontResolver,
                variableState = light,
                appContext = context,
                textMeasureCache = textMeasureCache,
                textHash = textHash,
                layoutTextVarBindings = bindingsLight,
            )!!

        // Repeated lookup with identical VariableState hits cache and preserves layout bindings.
        val lightCached =
            squooshComputeTextInfo(
                v = view,
                overrideViewData = null,
                layoutId = 1,
                density = Density(1f),
                document = docContent,
                customizations = customizations,
                fontResolver = fontResolver,
                variableState = VariableState(varModeValues = hashMapOf("Theme" to "Light")),
                appContext = context,
                textMeasureCache = textMeasureCache,
                textHash = textHash,
                layoutTextVarBindings = bindingsLightHit,
            )!!
        assertThat(lightCached.first).isSameInstanceAs(lightResult.first)
        assertThat(bindingsLightHit).hasSize(2)
        assertThat(hasChangedLayoutTextVariables(bindingsLightHit, light, dark)).isTrue()

        // Switching to Dark invalidates TextMeasureCache and updates textStyleHash & shadow.
        val darkResult =
            squooshComputeTextInfo(
                v = view,
                overrideViewData = null,
                layoutId = 1,
                density = Density(1f),
                document = docContent,
                customizations = customizations,
                fontResolver = fontResolver,
                variableState = dark,
                appContext = context,
                textMeasureCache = textMeasureCache,
                textHash = textHash,
            )!!
        assertThat(darkResult.first).isNotSameInstanceAs(lightResult.first)
        assertThat(darkResult.first!!.hashCode()).isNotEqualTo(lightResult.first!!.hashCode())
        assertThat(darkResult.second.fontSize).isEqualTo(28.sp)
        assertThat(darkResult.second.fontWeight).isEqualTo(FontWeight(900))
        assertThat(darkResult.second.shadow?.color).isEqualTo(Color.Blue)
        assertThat(darkResult.second.color).isEqualTo(Color.White)

        // Spring overshoot beyond FontWeight 1000 / negative fontSize clamps safely without crash.
        val overshoot = dark.withTransition(light, 1.5f)
        val overshootResult =
            squooshComputeTextInfo(
                v = view,
                overrideViewData = null,
                layoutId = 1,
                density = Density(1f),
                document = docContent,
                customizations = customizations,
                fontResolver = fontResolver,
                variableState = overshoot,
                appContext = context,
                textMeasureCache = textMeasureCache,
                textHash = textHash,
            )!!
        assertThat(overshootResult.second.fontWeight).isEqualTo(FontWeight(1000))
    }

    @Test
    fun testStyledTextDynamicParagraphBuilderInterpolatesSpanColorsInDrawPhase() {
        initTextTestVariables()
        val view = view {
            name = "styled-var-text"
            style = viewStyle {
                nodeStyle = nodeStyle {
                    fontFamily = "FigmaFont"
                    fontSize = numOrVar { num = 16f }
                    fontWeight = fontWeight { weight = numOrVar { num = 400f } }
                }
            }
            data = viewData {
                styledText = styledTextRuns {
                    styledTexts.add(
                        styledTextRun {
                            text = "72 mph"
                            style = protoTextStyle {
                                fontSize = numOrVar { num = 16f }
                                fontWeight = fontWeight { weight = numOrVar { num = 400f } }
                                textColor = background {
                                    solid =
                                        ColorOrVar.newBuilder()
                                            .setVar(
                                                ColorOrVar.ColorVar.newBuilder()
                                                    .setId("var_text_color")
                                            )
                                            .build()
                                }
                            }
                        }
                    )
                }
            }
        }

        val light = VariableState(varModeValues = hashMapOf("Theme" to "Light"))
        val dark = VariableState(varModeValues = hashMapOf("Theme" to "Dark"))
        val result =
            squooshComputeTextInfo(
                v = view,
                overrideViewData = null,
                layoutId = 2,
                density = Density(1f),
                document = docContent,
                customizations = CustomizationContext(),
                fontResolver = fontResolver,
                variableState = dark,
                appContext = context,
                textMeasureCache = textMeasureCache,
                textHash = textHash,
            )!!
        val measureData = result.first!!
        assertThat(measureData.dynamicParagraphBuilder).isNotNull()
        assertThat(measureData.matchesDrawVariableState(dark)).isTrue()

        val midState = dark.withTransition(light, 0.5f)
        assertThat(measureData.matchesDrawVariableState(midState)).isFalse()

        val midIntrinsics = measureData.dynamicParagraphBuilder!!.invoke(midState)
        assertThat(midIntrinsics).isNotNull()
        assertThat(VariableManager.getColor("var_text_color", null, midState))
            .isEqualTo(lerpVariableColor(Color.Black, Color.White, 0.5f))
    }
}
