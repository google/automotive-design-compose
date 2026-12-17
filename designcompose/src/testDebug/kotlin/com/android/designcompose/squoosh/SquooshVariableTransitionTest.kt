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

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color as AndroidColor
import android.view.View
import androidx.compose.animation.core.AnimationSpec
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.tween
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.material3.ColorScheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalFontFamilyResolver
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.unit.dp
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.android.designcompose.ComputedPathCache
import com.android.designcompose.CustomizationContext
import com.android.designcompose.DesignDocSettings
import com.android.designcompose.DesignMaterialThemeProvider
import com.android.designcompose.DesignVariableCollection
import com.android.designcompose.DesignVariableModeValues
import com.android.designcompose.DocContent
import com.android.designcompose.LocalDesignDocSettings
import com.android.designcompose.MATERIAL_THEME_COLLECTION_NAME
import com.android.designcompose.MAX_VARIABLE_TRANSITION_DEPTH
import com.android.designcompose.MaterialThemeConstants
import com.android.designcompose.ShaderBrushCache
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
import com.android.designcompose.definition.element.ViewShapeKt.roundRect
import com.android.designcompose.definition.element.background
import com.android.designcompose.definition.element.fontWeight
import com.android.designcompose.definition.element.numOrVar
import com.android.designcompose.definition.element.viewShape
import com.android.designcompose.definition.modifier.textShadow
import com.android.designcompose.definition.view.View as ProtoView
import com.android.designcompose.definition.view.ViewDataKt.container
import com.android.designcompose.definition.view.ViewDataKt.styledTextRuns
import com.android.designcompose.definition.view.ViewDataKt.text
import com.android.designcompose.definition.view.nodeStyle
import com.android.designcompose.definition.view.styledTextRun
import com.android.designcompose.definition.view.textStyle as protoTextStyle
import com.android.designcompose.definition.view.view
import com.android.designcompose.definition.view.viewData
import com.android.designcompose.definition.view.viewStyle
import com.android.designcompose.layout_interface.layout
import com.android.designcompose.lerpVariableColor
import com.google.common.truth.Truth.assertThat
import com.google.protobuf.ByteString
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

@RunWith(AndroidJUnit4::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34])
class SquooshVariableTransitionTest {

    @get:Rule val composeTestRule = createComposeRule()

    private val colThemeId = "col_theme"
    private val colAltId = "col_alt"
    private val colMatId = "col_material"
    private val modeLightId = "mode_light"
    private val modeDarkId = "mode_dark"
    private val modeAltLightId = "mode_alt_light"
    private val modeMatLightId = "mode_mat_light"

    private val bgVarId = "var_bg"
    private val altBgVarId = "var_alt_bg"
    private val radiusVarId = "var_radius"
    private val fontSizeVarId = "var_font_size"
    private val matPrimaryVarId = "var_mat_primary"

    private val cyan = Color(0f, 0xE5 / 255f, 1f, 1f)
    private val amber = Color(1f, 0xAB / 255f, 0f, 1f)

    @Before
    fun setUp() {
        val themeCollection =
            Collection.newBuilder()
                .setId(colThemeId)
                .setName("Theme")
                .setDefaultModeId(modeLightId)
                .putModeNameHash("Light", modeLightId)
                .putModeNameHash("Dark", modeDarkId)
                .putModeIdHash(
                    modeLightId,
                    Mode.newBuilder().setId(modeLightId).setName("Light").build(),
                )
                .putModeIdHash(
                    modeDarkId,
                    Mode.newBuilder().setId(modeDarkId).setName("Dark").build(),
                )
                .build()

        val altCollection =
            Collection.newBuilder()
                .setId(colAltId)
                .setName("CustomTheme")
                .setDefaultModeId(modeAltLightId)
                .putModeNameHash("Light", modeAltLightId)
                .putModeIdHash(
                    modeAltLightId,
                    Mode.newBuilder().setId(modeAltLightId).setName("Light").build(),
                )
                .build()

        val matCollection =
            Collection.newBuilder()
                .setId(colMatId)
                .setName(MATERIAL_THEME_COLLECTION_NAME)
                .setDefaultModeId(modeMatLightId)
                .putModeNameHash("Light", modeMatLightId)
                .putModeIdHash(
                    modeMatLightId,
                    Mode.newBuilder().setId(modeMatLightId).setName("Light").build(),
                )
                .build()

        fun colorVal(r: Int, g: Int, b: Int) =
            VariableValue.newBuilder()
                .setColor(ProtoColor.newBuilder().setR(r).setG(g).setB(b).setA(255))
                .build()

        val bgVar =
            Variable.newBuilder()
                .setId(bgVarId)
                .setName("surface/bg")
                .setVariableCollectionId(colThemeId)
                .setValuesByMode(
                    Variable.VariableValueMap.newBuilder()
                        .putValuesByMode(modeLightId, colorVal(0, 229, 255))
                        .putValuesByMode(modeDarkId, colorVal(255, 171, 0))
                )
                .build()

        val altBgVar =
            Variable.newBuilder()
                .setId(altBgVarId)
                .setName("surface/bg")
                .setVariableCollectionId(colAltId)
                .setValuesByMode(
                    Variable.VariableValueMap.newBuilder()
                        .putValuesByMode(modeAltLightId, colorVal(0, 255, 0))
                )
                .build()

        val radiusVar =
            Variable.newBuilder()
                .setId(radiusVarId)
                .setName("shape/radius")
                .setVariableCollectionId(colThemeId)
                .setValuesByMode(
                    Variable.VariableValueMap.newBuilder()
                        .putValuesByMode(
                            modeLightId,
                            VariableValue.newBuilder().setNumber(4f).build(),
                        )
                        .putValuesByMode(
                            modeDarkId,
                            VariableValue.newBuilder().setNumber(24f).build(),
                        )
                )
                .build()

        val fontSizeVar =
            Variable.newBuilder()
                .setId(fontSizeVarId)
                .setName("text/size")
                .setVariableCollectionId(colThemeId)
                .setValuesByMode(
                    Variable.VariableValueMap.newBuilder()
                        .putValuesByMode(
                            modeLightId,
                            VariableValue.newBuilder().setNumber(14f).build(),
                        )
                        .putValuesByMode(
                            modeDarkId,
                            VariableValue.newBuilder().setNumber(24f).build(),
                        )
                )
                .build()

        val matPrimaryVar =
            Variable.newBuilder()
                .setId(matPrimaryVarId)
                .setName(MaterialThemeConstants.PRIMARY)
                .setVariableCollectionId(colMatId)
                .setValuesByMode(
                    Variable.VariableValueMap.newBuilder()
                        .putValuesByMode(modeMatLightId, colorVal(10, 20, 30))
                )
                .build()

        val variableMap =
            VariableMap.newBuilder()
                .putCollectionsById(colThemeId, themeCollection)
                .putCollectionsById(colAltId, altCollection)
                .putCollectionsById(colMatId, matCollection)
                .putCollectionIdsByName("Theme", colThemeId)
                .putCollectionIdsByName("CustomTheme", colAltId)
                .putCollectionIdsByName(MATERIAL_THEME_COLLECTION_NAME, colMatId)
                .putVariablesById(bgVarId, bgVar)
                .putVariablesById(altBgVarId, altBgVar)
                .putVariablesById(radiusVarId, radiusVar)
                .putVariablesById(fontSizeVarId, fontSizeVar)
                .putVariablesById(matPrimaryVarId, matPrimaryVar)
                .putVariableNameIdMapsByCid(
                    colThemeId,
                    VariableMap.NameIdMap.newBuilder()
                        .putM("surface/bg", bgVarId)
                        .putM("shape/radius", radiusVarId)
                        .putM("text/size", fontSizeVarId)
                        .build(),
                )
                .putVariableNameIdMapsByCid(
                    colAltId,
                    VariableMap.NameIdMap.newBuilder().putM("surface/bg", altBgVarId).build(),
                )
                .putVariableNameIdMapsByCid(
                    colMatId,
                    VariableMap.NameIdMap.newBuilder()
                        .putM(MaterialThemeConstants.PRIMARY, matPrimaryVarId)
                        .build(),
                )
                .build()

        VariableManager.init(DesignDocId("squoosh_var_transition_test"), variableMap)
    }

    private var activeHostView: View? = null

    @Composable
    private fun VariableTransitionHarness(
        layoutTextBindings: List<LayoutTextVarBinding> = emptyList(),
        onComposeCount: () -> Unit = {},
        onStateReady: (SquooshVariableTransitionState) -> Unit = {},
        onDrawState: (VariableState) -> Unit = {},
    ) {
        activeHostView = LocalView.current
        onComposeCount()
        val currentVariableState = VariableState.create()
        val variableTransitionSpec = LocalDesignDocSettings.current.variableTransition
        val transitionState = remember { SquooshVariableTransitionState(currentVariableState) }
        transitionState.updateTarget(currentVariableState, variableTransitionSpec)
        transitionState.updateLayoutTextBindings(layoutTextBindings)
        if (transitionState.animatesLayout) {
            transitionState.currentRenderState()
        }
        onStateReady(transitionState)

        LaunchedEffect(transitionState.transitionId, variableTransitionSpec != null) {
            transitionState.runTransition(transitionState.transitionId)
        }

        Box(
            modifier =
                Modifier.size(32.dp).drawWithContent {
                    onDrawState(transitionState.currentRenderState())
                    drawContent()
                }
        )
    }

    private fun renderFrame(): Bitmap {
        composeTestRule.waitForIdle()
        composeTestRule.mainClock.advanceTimeByFrame()
        lateinit var bitmap: Bitmap
        composeTestRule.runOnIdle {
            val view = checkNotNull(activeHostView) { "Host view not attached" }
            val w = view.width.coerceAtLeast(32)
            val h = view.height.coerceAtLeast(32)
            bitmap = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
            view.draw(Canvas(bitmap))
        }
        return bitmap
    }

    @Test
    fun testVariableModeTransitionInterpolatesDrawOnlyWithoutRecomposition() {
        var mode by mutableStateOf("Light")
        var composeCount = 0
        var lastDrawState: VariableState? = null
        var transitionState: SquooshVariableTransitionState? = null

        composeTestRule.mainClock.autoAdvance = false
        composeTestRule.setContent {
            CompositionLocalProvider(
                LocalDesignDocSettings provides
                    DesignDocSettings(
                        variableTransition = tween(durationMillis = 500, easing = LinearEasing)
                    )
            ) {
                DesignVariableModeValues(hashMapOf("Theme" to mode)) {
                    VariableTransitionHarness(
                        onComposeCount = { composeCount++ },
                        onStateReady = { transitionState = it },
                        onDrawState = { lastDrawState = it },
                    )
                }
            }
        }

        renderFrame()
        assertThat(composeCount).isEqualTo(1)
        assertThat(VariableManager.getColor(bgVarId, null, lastDrawState!!)).isEqualTo(cyan)
        assertThat(VariableManager.getNumber(radiusVarId, null, lastDrawState!!))
            .isWithin(1e-4f)
            .of(4f)

        // Trigger Light -> Dark transition.
        mode = "Dark"
        renderFrame()
        assertThat(composeCount).isEqualTo(2)
        // Frame 0 before animation advances holds exact start state.
        assertThat(VariableManager.getColor(bgVarId, null, lastDrawState!!)).isEqualTo(cyan)

        // Advance to midpoint (~250ms).
        composeTestRule.mainClock.advanceTimeBy(250L)
        renderFrame()
        val midState = lastDrawState!!
        assertThat(midState.transition).isNotNull()
        val midColor = VariableManager.getColor(bgVarId, null, midState)!!
        val expectedMid = lerpVariableColor(cyan, amber, midState.transition!!.progress)
        assertThat(midColor.red).isWithin(1e-4f).of(expectedMid.red)
        assertThat(midColor.green).isWithin(1e-4f).of(expectedMid.green)
        assertThat(midColor.blue).isWithin(1e-4f).of(expectedMid.blue)
        val midRadius = VariableManager.getNumber(radiusVarId, null, midState)!!
        assertThat(midRadius).isGreaterThan(8f)
        assertThat(midRadius).isLessThan(20f)
        // Paint-only transition must NOT recompose the host composable across animation frames.
        assertThat(composeCount).isEqualTo(2)

        // Complete transition past 500ms.
        composeTestRule.mainClock.advanceTimeBy(400L)
        renderFrame()
        assertThat(transitionState!!.activeToState).isNull()
        assertThat(lastDrawState!!.transition).isNull()
        assertThat(VariableManager.getColor(bgVarId, null, lastDrawState!!)).isEqualTo(amber)
        assertThat(VariableManager.getNumber(radiusVarId, null, lastDrawState!!))
            .isWithin(1e-4f)
            .of(24f)
        assertThat(composeCount).isEqualTo(2)
    }

    @Test
    fun testVariableCollectionAndMaterialThemeTransitions() {
        var collection by mutableStateOf("Theme")
        var useMaterial by mutableStateOf(false)
        var colorScheme by mutableStateOf<ColorScheme>(lightColorScheme(primary = Color.Red))
        var composeCount = 0
        var lastDrawState: VariableState? = null
        var transitionState: SquooshVariableTransitionState? = null

        composeTestRule.mainClock.autoAdvance = false
        composeTestRule.setContent {
            MaterialTheme(colorScheme = colorScheme) {
                CompositionLocalProvider(
                    LocalDesignDocSettings provides
                        DesignDocSettings(
                            variableTransition = tween(durationMillis = 400, easing = LinearEasing)
                        )
                ) {
                    DesignMaterialThemeProvider(useMaterialTheme = useMaterial) {
                        DesignVariableCollection(collection) {
                            VariableTransitionHarness(
                                onComposeCount = { composeCount++ },
                                onStateReady = { transitionState = it },
                                onDrawState = { lastDrawState = it },
                            )
                        }
                    }
                }
            }
        }

        renderFrame()
        assertThat(VariableManager.getColor(bgVarId, null, lastDrawState!!)).isEqualTo(cyan)

        // Switch collection Theme -> CustomTheme.
        collection = "CustomTheme"
        renderFrame()
        composeTestRule.mainClock.advanceTimeBy(200L)
        renderFrame()
        val colMidColor = VariableManager.getColor(bgVarId, null, lastDrawState!!)!!
        assertThat(colMidColor).isNotEqualTo(cyan)
        assertThat(colMidColor).isNotEqualTo(Color.Green)

        composeTestRule.mainClock.advanceTimeBy(300L)
        renderFrame()
        assertThat(VariableManager.getColor(bgVarId, null, lastDrawState!!)).isEqualTo(Color.Green)

        // Enable MaterialTheme and switch ColorScheme Red -> Blue.
        useMaterial = true
        renderFrame()
        composeTestRule.mainClock.advanceTimeBy(500L)
        renderFrame()
        assertThat(VariableManager.getColor(matPrimaryVarId, null, lastDrawState!!))
            .isEqualTo(Color.Red)

        // Rebuilding an equivalent ColorScheme instance must NOT start a spurious transition.
        val tidBeforeNoOp = transitionState!!.transitionId
        colorScheme = lightColorScheme(primary = Color.Red)
        renderFrame()
        assertThat(transitionState!!.transitionId).isEqualTo(tidBeforeNoOp)

        // Changing MaterialTheme.colorScheme animates smoothly in Oklab.
        colorScheme = darkColorScheme(primary = Color.Blue)
        renderFrame()
        composeTestRule.mainClock.advanceTimeBy(200L)
        renderFrame()
        val matMid = VariableManager.getColor(matPrimaryVarId, null, lastDrawState!!)!!
        assertThat(matMid).isNotEqualTo(Color.Red)
        assertThat(matMid).isNotEqualTo(Color.Blue)

        composeTestRule.mainClock.advanceTimeBy(300L)
        renderFrame()
        assertThat(VariableManager.getColor(matPrimaryVarId, null, lastDrawState!!))
            .isEqualTo(Color.Blue)
    }

    @Test
    fun testMidFlightReversalCapturesLiveMidpointWithoutRecompositionChurn() {
        var mode by mutableStateOf("Light")
        var composeCount = 0
        var lastDrawState: VariableState? = null
        var transitionState: SquooshVariableTransitionState? = null

        composeTestRule.mainClock.autoAdvance = false
        composeTestRule.setContent {
            CompositionLocalProvider(
                LocalDesignDocSettings provides
                    DesignDocSettings(
                        variableTransition = tween(durationMillis = 500, easing = LinearEasing)
                    )
            ) {
                DesignVariableModeValues(hashMapOf("Theme" to mode)) {
                    VariableTransitionHarness(
                        onComposeCount = { composeCount++ },
                        onStateReady = { transitionState = it },
                        onDrawState = { lastDrawState = it },
                    )
                }
            }
        }

        renderFrame()

        // Start Light -> Dark.
        mode = "Dark"
        renderFrame()
        composeTestRule.mainClock.advanceTimeBy(200L)
        renderFrame()
        val colorBeforeReversal = VariableManager.getColor(bgVarId, null, lastDrawState!!)!!
        val radiusBeforeReversal = VariableManager.getNumber(radiusVarId, null, lastDrawState!!)!!
        assertThat(radiusBeforeReversal).isGreaterThan(6f)
        assertThat(radiusBeforeReversal).isLessThan(18f)

        // Reverse Dark -> Light mid-flight.
        val composeCountBeforeReversal = composeCount
        mode = "Light"
        renderFrame()
        // Immediately after reversal, rendered value starts at live midpoint (no snap jump).
        val colorAtReversalStart = VariableManager.getColor(bgVarId, null, lastDrawState!!)!!
        assertThat(colorAtReversalStart.red).isWithin(0.05f).of(colorBeforeReversal.red)
        assertThat(colorAtReversalStart.green).isWithin(0.05f).of(colorBeforeReversal.green)
        assertThat(colorAtReversalStart.blue).isWithin(0.05f).of(colorBeforeReversal.blue)

        // Advance mid-way through reversal; still no extra recompositions from progress updates!
        val composeCountAfterReversal = composeCount
        assertThat(composeCountAfterReversal).isEqualTo(composeCountBeforeReversal + 1)
        composeTestRule.mainClock.advanceTimeBy(250L)
        renderFrame()
        assertThat(composeCount).isEqualTo(composeCountAfterReversal)

        // Finish reversal back to Light.
        composeTestRule.mainClock.advanceTimeBy(400L)
        renderFrame()
        assertThat(transitionState!!.activeToState).isNull()
        assertThat(VariableManager.getColor(bgVarId, null, lastDrawState!!)).isEqualTo(cyan)
        assertThat(VariableManager.getNumber(radiusVarId, null, lastDrawState!!))
            .isWithin(1e-4f)
            .of(4f)
        assertThat(composeCount).isEqualTo(composeCountAfterReversal)
    }

    @Test
    fun testRapidRetargetingBoundsDepthAndNullSpecSnapsImmediately() {
        var mode by mutableStateOf("Light")
        var spec by
            mutableStateOf<AnimationSpec<Float>?>(
                tween(durationMillis = 500, easing = LinearEasing)
            )
        var lastDrawState: VariableState? = null
        var transitionState: SquooshVariableTransitionState? = null

        composeTestRule.mainClock.autoAdvance = false
        composeTestRule.setContent {
            CompositionLocalProvider(
                LocalDesignDocSettings provides DesignDocSettings(variableTransition = spec)
            ) {
                DesignVariableModeValues(hashMapOf("Theme" to mode)) {
                    VariableTransitionHarness(
                        onStateReady = { transitionState = it },
                        onDrawState = { lastDrawState = it },
                    )
                }
            }
        }

        renderFrame()

        // 7 rapid mid-flight reversals must keep transition depth <= MAX_VARIABLE_TRANSITION_DEPTH.
        repeat(7) { i ->
            mode = if (i % 2 == 0) "Dark" else "Light"
            renderFrame()
            composeTestRule.mainClock.advanceTimeBy(80L)
            renderFrame()
            assertThat(lastDrawState!!.transition?.depth ?: 0)
                .isAtMost(MAX_VARIABLE_TRANSITION_DEPTH)
        }

        // Switching variableTransition to null mid-flight snaps immediately to target.
        spec = null
        renderFrame()
        assertThat(transitionState!!.activeToState).isNull()
        assertThat(lastDrawState!!.transition).isNull()
        assertThat(VariableManager.getColor(bgVarId, null, lastDrawState!!)).isEqualTo(amber)
    }

    @Test
    fun testLayoutAffectingTextVariableAnimatesCompositionAndSettles() {
        var mode by mutableStateOf("Light")
        var composeCount = 0
        var lastDrawState: VariableState? = null
        var transitionState: SquooshVariableTransitionState? = null
        val fontSizeBinding = listOf(LayoutTextVarBinding(varId = fontSizeVarId, fallback = 14f))

        composeTestRule.mainClock.autoAdvance = false
        composeTestRule.setContent {
            CompositionLocalProvider(
                LocalDesignDocSettings provides
                    DesignDocSettings(
                        variableTransition = tween(durationMillis = 400, easing = LinearEasing)
                    )
            ) {
                DesignVariableModeValues(hashMapOf("Theme" to mode)) {
                    VariableTransitionHarness(
                        layoutTextBindings = fontSizeBinding,
                        onComposeCount = { composeCount++ },
                        onStateReady = { transitionState = it },
                        onDrawState = { lastDrawState = it },
                    )
                }
            }
        }

        renderFrame()
        assertThat(transitionState!!.animatesLayout).isFalse()

        mode = "Dark"
        renderFrame()
        assertThat(transitionState!!.animatesLayout).isTrue()

        val countAtStart = composeCount
        composeTestRule.mainClock.advanceTimeBy(200L)
        renderFrame()
        // Layout-affecting text variable DOES recompose during transition.
        assertThat(composeCount).isGreaterThan(countAtStart)
        val midSize = VariableManager.getNumber(fontSizeVarId, 14f, lastDrawState!!)!!
        assertThat(midSize).isGreaterThan(15f)
        assertThat(midSize).isLessThan(23f)

        composeTestRule.mainClock.advanceTimeBy(300L)
        renderFrame()
        assertThat(transitionState!!.animatesLayout).isFalse()
        assertThat(VariableManager.getNumber(fontSizeVarId, 14f, lastDrawState!!))
            .isWithin(1e-4f)
            .of(24f)
    }

    @Test
    fun testNonNullSpecUpdateMidFlightDoesNotResetRunningTransition() {
        var mode by mutableStateOf("Light")
        var spec by
            mutableStateOf<AnimationSpec<Float>?>(
                tween(durationMillis = 500, easing = LinearEasing)
            )
        var lastDrawState: VariableState? = null
        var transitionState: SquooshVariableTransitionState? = null

        composeTestRule.mainClock.autoAdvance = false
        composeTestRule.setContent {
            CompositionLocalProvider(
                LocalDesignDocSettings provides DesignDocSettings(variableTransition = spec)
            ) {
                DesignVariableModeValues(hashMapOf("Theme" to mode)) {
                    VariableTransitionHarness(
                        onStateReady = { transitionState = it },
                        onDrawState = { lastDrawState = it },
                    )
                }
            }
        }

        renderFrame()
        mode = "Dark"
        renderFrame()
        composeTestRule.mainClock.advanceTimeBy(250L)
        renderFrame()
        val progressBeforeSpecChange = lastDrawState!!.transition!!.progress
        assertThat(progressBeforeSpecChange).isGreaterThan(0.3f)

        // Updating to another non-null spec mid-flight must not reset progress back to 0.
        spec = tween(durationMillis = 300, easing = LinearEasing)
        renderFrame()
        val progressAfterSpecChange = lastDrawState!!.transition?.progress ?: 1f
        assertThat(progressAfterSpecChange).isAtLeast(progressBeforeSpecChange)

        composeTestRule.mainClock.advanceTimeBy(400L)
        renderFrame()
        assertThat(transitionState!!.activeToState).isNull()
        assertThat(VariableManager.getColor(bgVarId, null, lastDrawState!!)).isEqualTo(amber)
    }

    @Test
    fun testSquooshRenderDrawsOklabInterpolatedPixelsForFillCornerRadiusAndText() {
        var mode by mutableStateOf("Light")
        var composeCount = 0
        var lastRenderedState: VariableState? = null
        val docContent =
            DocContent(
                GenericDocContent(
                    DesignDocId("squoosh_render_pixel_doc"),
                    DesignComposeDefinitionHeader.getDefaultInstance(),
                    DesignComposeDefinition.getDefaultInstance(),
                    HashMap<String, HashMap<String, ProtoView>>(),
                    VariantPropertyMap(),
                    HashMap<String, ProtoView>(),
                    ByteString.EMPTY,
                ),
                null,
            )

        val bgColorVar =
            ColorOrVar.newBuilder().setVar(ColorOrVar.ColorVar.newBuilder().setId(bgVarId)).build()
        val cornerRadiusVar =
            NumOrVar.newBuilder()
                .setVar(NumOrVar.NumVar.newBuilder().setId(radiusVarId).setFallback(4f))
                .build()

        val rootView = view {
            uniqueId = 1
            id = "root"
            name = "root"
            style = viewStyle {
                nodeStyle = nodeStyle { backgrounds.add(background { solid = bgColorVar }) }
            }
            data = viewData {
                container = container {
                    shape = viewShape {
                        roundRect = roundRect { repeat(4) { cornerRadii.add(cornerRadiusVar) } }
                    }
                }
            }
        }
        val plainTextView = view {
            uniqueId = 2
            id = "plain_text"
            name = "plain_text"
            style = viewStyle {
                nodeStyle = nodeStyle {
                    fontSize = numOrVar { num = 10f }
                    fontWeight = fontWeight { weight = numOrVar { num = 400f } }
                    textColor = background { solid = bgColorVar }
                    textShadow = textShadow {
                        blurRadius = 2f
                        offsetX = 1f
                        offsetY = 1f
                        color = bgColorVar
                    }
                }
            }
            data = viewData { text = text { content = "A" } }
        }
        val styledTextView = view {
            uniqueId = 3
            id = "styled_text"
            name = "styled_text"
            style = viewStyle {
                nodeStyle = nodeStyle {
                    fontSize = numOrVar { num = 10f }
                    fontWeight = fontWeight { weight = numOrVar { num = 400f } }
                }
            }
            data = viewData {
                styledText = styledTextRuns {
                    styledTexts.add(
                        styledTextRun {
                            text = "B"
                            style = protoTextStyle {
                                fontSize = numOrVar { num = 10f }
                                fontWeight = fontWeight { weight = numOrVar { num = 400f } }
                                textColor = background { solid = bgColorVar }
                            }
                        }
                    )
                }
            }
        }

        composeTestRule.mainClock.autoAdvance = false
        composeTestRule.setContent {
            CompositionLocalProvider(
                LocalDesignDocSettings provides
                    DesignDocSettings(
                        variableTransition = tween(durationMillis = 500, easing = LinearEasing)
                    )
            ) {
                DesignVariableModeValues(hashMapOf("Theme" to mode)) {
                    activeHostView = LocalView.current
                    composeCount++
                    val context = LocalContext.current
                    val density = LocalDensity.current
                    val fontResolver = LocalFontFamilyResolver.current
                    val currentVariableState = VariableState.create()
                    val spec = LocalDesignDocSettings.current.variableTransition
                    val transitionState = remember {
                        SquooshVariableTransitionState(currentVariableState)
                    }
                    transitionState.updateTarget(currentVariableState, spec)

                    val customizations = remember { CustomizationContext() }
                    val textMeasureCache = remember { TextMeasureCache() }
                    val computedPathCache = remember { ComputedPathCache() }
                    val shaderBrushCache = remember { ShaderBrushCache() }
                    val animPlayTimes = remember { mutableStateOf(emptyMap<Int, Long>()) }
                    val scrollOffset = remember { mutableStateOf(Offset.Zero) }

                    val plainTextInfo =
                        squooshComputeTextInfo(
                                v = plainTextView,
                                overrideViewData = null,
                                layoutId = 2,
                                density = density,
                                document = docContent,
                                customizations = customizations,
                                fontResolver = fontResolver,
                                variableState = currentVariableState,
                                appContext = context,
                                textMeasureCache = textMeasureCache,
                                textHash = HashSet(),
                            )!!
                            .first
                    val styledTextInfo =
                        squooshComputeTextInfo(
                                v = styledTextView,
                                overrideViewData = null,
                                layoutId = 3,
                                density = density,
                                document = docContent,
                                customizations = customizations,
                                fontResolver = fontResolver,
                                variableState = currentVariableState,
                                appContext = context,
                                textMeasureCache = textMeasureCache,
                                textHash = HashSet(),
                            )!!
                            .first

                    val rootNode =
                        SquooshResolvedNode(
                                view = rootView,
                                style = rootView.style,
                                layoutId = 1,
                                textInfo = null,
                                unresolvedNodeId = "root",
                                computedLayout =
                                    layout {
                                        width = 64f
                                        height = 64f
                                    },
                            )
                            .apply {
                                val child1 =
                                    SquooshResolvedNode(
                                        view = plainTextView,
                                        style = plainTextView.style,
                                        layoutId = 2,
                                        textInfo = plainTextInfo,
                                        unresolvedNodeId = "plain_text",
                                        parent = this,
                                        computedLayout =
                                            layout {
                                                left = 2f
                                                top = 2f
                                                width = 12f
                                                height = 12f
                                            },
                                    )
                                val child2 =
                                    SquooshResolvedNode(
                                        view = styledTextView,
                                        style = styledTextView.style,
                                        layoutId = 3,
                                        textInfo = styledTextInfo,
                                        unresolvedNodeId = "styled_text",
                                        parent = this,
                                        computedLayout =
                                            layout {
                                                left = 2f
                                                top = 48f
                                                width = 12f
                                                height = 12f
                                            },
                                    )
                                child1.nextSibling = child2
                                firstChild = child1
                            }

                    LaunchedEffect(transitionState.transitionId, spec != null) {
                        transitionState.runTransition(transitionState.transitionId)
                    }

                    Box(
                        modifier =
                            Modifier.size(64.dp)
                                .squooshRender(
                                    node = rootNode,
                                    document = docContent,
                                    docName = "pixel_test",
                                    customizations = customizations,
                                    childRenderSelector = SquooshChildRenderSelector(),
                                    animations = emptyMap(),
                                    animPlayTimeNanosState = animPlayTimes,
                                    variableStateProvider = {
                                        transitionState.currentRenderState().also {
                                            lastRenderedState = it
                                        }
                                    },
                                    computedPathCache = computedPathCache,
                                    shaderBrushCache = shaderBrushCache,
                                    appContext = context,
                                    scrollOffset = scrollOffset,
                                )
                    )
                }
            }
        }

        // Initial Light frame: center pixel is Cyan (#00E5FF).
        val lightBmp = renderFrame()
        assertThat(lightBmp.getPixel(32, 32)).isEqualTo(cyan.toArgb())
        assertThat(composeCount).isEqualTo(1)

        // Transition Light -> Dark and sample midpoint (~250ms).
        mode = "Dark"
        renderFrame()
        composeTestRule.mainClock.advanceTimeBy(250L)
        val midBmp = renderFrame()
        val progress = lastRenderedState!!.transition!!.progress
        val expectedMidArgb = lerpVariableColor(cyan, amber, progress).toArgb()
        val actualMidArgb = midBmp.getPixel(32, 32)
        assertThat(AndroidColor.red(actualMidArgb))
            .isWithin(2)
            .of(AndroidColor.red(expectedMidArgb))
        assertThat(AndroidColor.green(actualMidArgb))
            .isWithin(2)
            .of(AndroidColor.green(expectedMidArgb))
        assertThat(AndroidColor.blue(actualMidArgb))
            .isWithin(2)
            .of(AndroidColor.blue(expectedMidArgb))
        // Zero recompositions during paint-only squooshRender transition.
        assertThat(composeCount).isEqualTo(2)

        // Settled Dark frame: center pixel is Amber (#FFAB00).
        composeTestRule.mainClock.advanceTimeBy(400L)
        val darkBmp = renderFrame()
        assertThat(darkBmp.getPixel(32, 32)).isEqualTo(amber.toArgb())
        assertThat(composeCount).isEqualTo(2)
    }

    @Test
    fun testAnimatorDurationScaleZeroSnapsVariableTransitionImmediately() {
        val spec = tween<Float>(durationMillis = 500, easing = LinearEasing)
        assertThat(effectiveVariableTransitionSpec(spec, 0f)).isNull()
        assertThat(effectiveVariableTransitionSpec(spec, -1f)).isNull()
        assertThat(effectiveVariableTransitionSpec(spec, 1f)).isSameInstanceAs(spec)
        assertThat(effectiveVariableTransitionSpec(null, 1f)).isNull()

        var observedScale = -1f
        composeTestRule.setContent {
            CompositionLocalProvider(LocalAnimatorDurationScaleOverride provides 0f) {
                observedScale = rememberAnimatorDurationScale(enabled = true)
            }
        }
        composeTestRule.waitForIdle()
        assertThat(observedScale).isEqualTo(0f)
        assertThat(effectiveVariableTransitionSpec(spec, observedScale)).isNull()
    }
}
