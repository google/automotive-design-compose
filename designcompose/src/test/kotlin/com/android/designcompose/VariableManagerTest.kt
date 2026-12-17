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

package com.android.designcompose

import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.colorspace.ColorSpaces
import com.android.designcompose.common.DesignDocId
import com.android.designcompose.definition.element.Collection
import com.android.designcompose.definition.element.Color as ProtoColor
import com.android.designcompose.definition.element.Mode
import com.android.designcompose.definition.element.Variable
import com.android.designcompose.definition.element.VariableMap
import com.android.designcompose.definition.element.VariableValue
import com.google.common.truth.Truth.assertThat
import kotlin.math.abs
import kotlin.math.cbrt
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class VariableManagerTest {

    private val colThemeId = "col_theme"
    private val colAltId = "col_alt"
    private val colMaterialId = "col_material"
    private val modeLightId = "mode_light"
    private val modeDarkId = "mode_dark"
    private val modeAltLightId = "mode_alt_light"
    private val modeAltDarkId = "mode_alt_dark"
    private val modeMatLightId = "mode_mat_light"

    private val colorVarId = "var_bg"
    private val altColorVarId = "var_alt_bg"
    private val aliasColorVarId = "var_alias_bg"
    private val numberVarId = "var_radius"
    private val matPrimaryVarId = "var_mat_primary"

    private fun protoColor(r: Int, g: Int, b: Int, a: Int = 255): ProtoColor =
        ProtoColor.newBuilder().setR(r).setG(g).setB(b).setA(a).build()

    private fun colorValue(r: Int, g: Int, b: Int, a: Int = 255): VariableValue =
        VariableValue.newBuilder().setColor(protoColor(r, g, b, a)).build()

    private fun numberValue(num: Float): VariableValue =
        VariableValue.newBuilder().setNumber(num).build()

    private fun aliasValue(targetId: String): VariableValue =
        VariableValue.newBuilder().setAlias(targetId).build()

    private fun relativeLuminance(color: Color): Float =
        0.2126f * srgbToLinear(color.red) +
            0.7152f * srgbToLinear(color.green) +
            0.0722f * srgbToLinear(color.blue)

    private fun oklabLightness(color: Color): Float {
        val r = srgbToLinear(color.red)
        val g = srgbToLinear(color.green)
        val b = srgbToLinear(color.blue)
        val l = cbrt((0.41222146f * r + 0.53633255f * g + 0.051445995f * b).toDouble()).toFloat()
        val m = cbrt((0.2119035f * r + 0.6806995f * g + 0.10739696f * b).toDouble()).toFloat()
        val s = cbrt((0.08830246f * r + 0.28171885f * g + 0.6299787f * b).toDouble()).toFloat()
        return 0.21045426f * l + 0.7936178f * m - 0.004072047f * s
    }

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
                .putModeNameHash("Dark", modeAltDarkId)
                .putModeIdHash(
                    modeAltLightId,
                    Mode.newBuilder().setId(modeAltLightId).setName("Light").build(),
                )
                .putModeIdHash(
                    modeAltDarkId,
                    Mode.newBuilder().setId(modeAltDarkId).setName("Dark").build(),
                )
                .build()

        val materialCollection =
            Collection.newBuilder()
                .setId(colMaterialId)
                .setName(MATERIAL_THEME_COLLECTION_NAME)
                .setDefaultModeId(modeMatLightId)
                .putModeNameHash("Light", modeMatLightId)
                .putModeIdHash(
                    modeMatLightId,
                    Mode.newBuilder().setId(modeMatLightId).setName("Light").build(),
                )
                .build()

        val bgVar =
            Variable.newBuilder()
                .setId(colorVarId)
                .setName("surface/bg")
                .setVariableCollectionId(colThemeId)
                .setValuesByMode(
                    Variable.VariableValueMap.newBuilder()
                        .putValuesByMode(modeLightId, colorValue(255, 255, 255))
                        .putValuesByMode(modeDarkId, colorValue(0, 0, 0))
                )
                .build()

        val altBgVar =
            Variable.newBuilder()
                .setId(altColorVarId)
                .setName("surface/bg")
                .setVariableCollectionId(colAltId)
                .setValuesByMode(
                    Variable.VariableValueMap.newBuilder()
                        .putValuesByMode(modeAltLightId, colorValue(0, 229, 255))
                        .putValuesByMode(modeAltDarkId, colorValue(255, 171, 0))
                )
                .build()

        val aliasVar =
            Variable.newBuilder()
                .setId(aliasColorVarId)
                .setName("semantic/card")
                .setVariableCollectionId(colThemeId)
                .setValuesByMode(
                    Variable.VariableValueMap.newBuilder()
                        .putValuesByMode(modeLightId, aliasValue(colorVarId))
                        .putValuesByMode(modeDarkId, aliasValue(altColorVarId))
                )
                .build()

        val radiusVar =
            Variable.newBuilder()
                .setId(numberVarId)
                .setName("corner/radius")
                .setVariableCollectionId(colThemeId)
                .setValuesByMode(
                    Variable.VariableValueMap.newBuilder()
                        .putValuesByMode(modeLightId, numberValue(8f))
                        .putValuesByMode(modeDarkId, numberValue(24f))
                )
                .build()

        val matPrimaryVar =
            Variable.newBuilder()
                .setId(matPrimaryVarId)
                .setName(MaterialThemeConstants.PRIMARY)
                .setVariableCollectionId(colMaterialId)
                .setValuesByMode(
                    Variable.VariableValueMap.newBuilder()
                        .putValuesByMode(modeMatLightId, colorValue(10, 20, 30))
                )
                .build()

        val variableMap =
            VariableMap.newBuilder()
                .putCollectionsById(colThemeId, themeCollection)
                .putCollectionsById(colAltId, altCollection)
                .putCollectionsById(colMaterialId, materialCollection)
                .putCollectionIdsByName("Theme", colThemeId)
                .putCollectionIdsByName("CustomTheme", colAltId)
                .putCollectionIdsByName(MATERIAL_THEME_COLLECTION_NAME, colMaterialId)
                .putVariablesById(colorVarId, bgVar)
                .putVariablesById(altColorVarId, altBgVar)
                .putVariablesById(aliasColorVarId, aliasVar)
                .putVariablesById(numberVarId, radiusVar)
                .putVariablesById(matPrimaryVarId, matPrimaryVar)
                .putVariableNameIdMapsByCid(
                    colThemeId,
                    VariableMap.NameIdMap.newBuilder()
                        .putM("surface/bg", colorVarId)
                        .putM("semantic/card", aliasColorVarId)
                        .putM("corner/radius", numberVarId)
                        .build(),
                )
                .putVariableNameIdMapsByCid(
                    colAltId,
                    VariableMap.NameIdMap.newBuilder().putM("surface/bg", altColorVarId).build(),
                )
                .putVariableNameIdMapsByCid(
                    colMaterialId,
                    VariableMap.NameIdMap.newBuilder()
                        .putM(MaterialThemeConstants.PRIMARY, matPrimaryVarId)
                        .build(),
                )
                .build()

        VariableManager.init(DesignDocId("var_test_doc"), variableMap)
    }

    @Test
    fun testSrgbLinearRoundtripAndThresholdContinuity() {
        for (i in 0..100) {
            val v = i / 100f
            assertThat(linearToSrgb(srgbToLinear(v))).isWithin(1e-5f).of(v)
            assertThat(srgbToLinear(linearToSrgb(v))).isWithin(1e-5f).of(v)
        }
        assertThat(srgbToLinear(0f)).isEqualTo(0f)
        assertThat(srgbToLinear(1f)).isEqualTo(1f)
        assertThat(linearToSrgb(0f)).isEqualTo(0f)
        assertThat(linearToSrgb(1f)).isEqualTo(1f)
        assertThat(srgbToLinear(0.04045f)).isWithin(1e-6f).of(0.0031308f)
        assertThat(linearToSrgb(0.0031308f)).isWithin(1e-5f).of(0.04045f)
    }

    @Test
    fun testOklabPreservesExactEndpointsAndIdentity() {
        val from = Color(0.07f, 0.12f, 0.25f, 0.8f)
        val to = Color(0.95f, 0.85f, 0.65f, 1.0f)

        assertThat(lerpVariableColor(from, to, 0f)).isEqualTo(from)
        assertThat(lerpVariableColor(from, to, 1f)).isEqualTo(to)
        assertThat(lerpVariableColor(from, to, Float.NaN)).isEqualTo(to)
        assertThat(lerpVariableColor(from, to, Float.POSITIVE_INFINITY)).isEqualTo(to)
        assertThat(lerpVariableColor(from, to, Float.NEGATIVE_INFINITY)).isEqualTo(from)
        assertThat(lerpVariableColor(from, from, 0.37f)).isEqualTo(from)
    }

    @Test
    fun testOklabAvoidsMidTransitionDipAndTracksPerceptualLightness() {
        // Matches HAR color.rs: Cyan (#00E5FF) -> Amber (#FFAB00).
        val cyan = Color(0f, 0xE5 / 255f, 1f, 1f)
        val amber = Color(1f, 0xAB / 255f, 0f, 1f)

        val mid = lerpVariableColor(cyan, amber, 0.5f)
        val minLum = minOf(relativeLuminance(cyan), relativeLuminance(amber))
        assertThat(relativeLuminance(mid)).isGreaterThan(minLum)
        assertThat(oklabLightness(mid))
            .isWithin(5e-3f)
            .of(0.5f * (oklabLightness(cyan) + oklabLightness(amber)))

        val red = Color(1f, 0f, 0f, 1f)
        val green = Color(0f, 1f, 0f, 1f)
        val midRg = lerpVariableColor(red, green, 0.5f)
        assertThat(relativeLuminance(midRg)).isGreaterThan(relativeLuminance(red))
        assertThat(oklabLightness(midRg))
            .isWithin(5e-3f)
            .of(0.5f * (oklabLightness(red) + oklabLightness(green)))
    }

    @Test
    fun testOklabDayNightLuminanceMonotonicity() {
        val nightCh = 0x12 / 255f
        val night = Color(nightCh, nightCh, nightCh, 1f)
        val day = Color.White

        var prevLum = -1f
        var prevL = -1f
        for (step in 0..20) {
            val t = step / 20f
            val c = lerpVariableColor(night, day, t)
            val lum = relativeLuminance(c)
            val l = oklabLightness(c)
            assertThat(lum).isAtLeast(prevLum - 1e-6f)
            assertThat(l).isAtLeast(prevL - 1e-6f)
            prevLum = lum
            prevL = l
        }
    }

    @Test
    fun testOklabTransparentEndpointsPreserveVisibleChromaticity() {
        val clearBlack = Color(0f, 0f, 0f, 0f)
        val vividRed = Color(1f, 0.2f, 0.1f, 1f)

        val fadeIn = lerpVariableColor(clearBlack, vividRed, 0.5f)
        assertThat(fadeIn.red).isWithin(1e-6f).of(vividRed.red)
        assertThat(fadeIn.green).isWithin(1e-6f).of(vividRed.green)
        assertThat(fadeIn.blue).isWithin(1e-6f).of(vividRed.blue)
        assertThat(fadeIn.alpha).isWithin(1f / 255f).of(0.5f)

        val fadeOut = lerpVariableColor(vividRed, clearBlack, 0.5f)
        assertThat(fadeOut.red).isWithin(1e-6f).of(vividRed.red)
        assertThat(fadeOut.green).isWithin(1e-6f).of(vividRed.green)
        assertThat(fadeOut.blue).isWithin(1e-6f).of(vividRed.blue)
        assertThat(fadeOut.alpha).isWithin(1f / 255f).of(0.5f)

        val bothClear = lerpVariableColor(clearBlack, Color(1f, 1f, 1f, 0f), 0.5f)
        assertThat(bothClear.alpha).isEqualTo(0f)
        assertThat(bothClear.red.isFinite()).isTrue()
        assertThat(bothClear.green.isFinite()).isTrue()
        assertThat(bothClear.blue.isFinite()).isTrue()
    }

    @Test
    fun testOklabPremultipliedAlphaWeightingAndSpringOvershoot() {
        val clear = Color(0f, 0f, 0f, 0f)
        val nearClear = Color(0f, 0f, 0f, 1f / 255f)
        val white = Color.White

        assertThat(nearClear.alpha).isGreaterThan(0f)
        val cClear = lerpVariableColor(clear, white, 0.5f)
        val cNear = lerpVariableColor(nearClear, white, 0.5f)
        assertThat(cNear.red).isWithin(2e-2f).of(cClear.red)

        // Differing non-zero alphas weight chroma toward the more opaque endpoint (CSS Color 4).
        val faintBlack = Color(0f, 0f, 0f, 0.2f)
        val opaqueWhite = Color(1f, 1f, 1f, 0.8f)
        val equalAlphaMid = lerpVariableColor(Color.Black, Color.White, 0.5f)
        val weightedMid = lerpVariableColor(faintBlack, opaqueWhite, 0.5f)
        assertThat(weightedMid.red).isGreaterThan(equalAlphaMid.red)
        assertThat(weightedMid.alpha).isWithin(1f / 255f).of(0.5f)

        // Equal-alpha endpoints pass spring overshoot/undershoot through while clamping to gamut.
        val darkGray = Color(0.2f, 0.2f, 0.2f, 1f)
        val lightGray = Color(0.8f, 0.8f, 0.8f, 1f)
        val over = lerpVariableColor(darkGray, lightGray, 1.25f)
        val under = lerpVariableColor(darkGray, lightGray, -0.25f)
        assertThat(over.red).isGreaterThan(lightGray.red)
        assertThat(over.red).isAtMost(1f)
        assertThat(under.red).isLessThan(darkGray.red)
        assertThat(under.red).isAtLeast(0f)

        assertThat(lerpVariableColor(Color.Black, Color.White, 1.25f)).isEqualTo(Color.White)
        assertThat(lerpVariableColor(Color.Black, Color.White, -0.25f)).isEqualTo(Color.Black)

        // Non-sRGB ColorSpaces convert cleanly into sRGB.
        val p3Red = Color(1f, 0f, 0f, 1f, ColorSpaces.DisplayP3)
        val blendedP3 = lerpVariableColor(p3Red, Color.Blue, 0.5f)
        assertThat(blendedP3.colorSpace).isEqualTo(ColorSpaces.Srgb)
        assertThat(blendedP3.red).isIn(com.google.common.collect.Range.closed(0f, 1f))
    }

    @Test
    fun testGetColorAndGetNumberInterpolateAcrossModeCollectionAndAliasTransitions() {
        val light = VariableState(varModeValues = hashMapOf("Theme" to "Light"))
        val dark = VariableState(varModeValues = hashMapOf("Theme" to "Dark"))
        val mid = dark.withTransition(light, 0.5f)

        val expectedMidColor = lerpVariableColor(Color.White, Color.Black, 0.5f)
        assertThat(VariableManager.getColor(colorVarId, null, mid)).isEqualTo(expectedMidColor)
        assertThat(VariableManager.getNumber(numberVarId, null, mid)).isWithin(1e-5f).of(16f)

        // Endpoints at progress 0f / 1f return exact source / target values.
        assertThat(VariableManager.getColor(colorVarId, null, dark.withTransition(light, 0f)))
            .isEqualTo(Color.White)
        assertThat(VariableManager.getColor(colorVarId, null, dark.withTransition(light, 1f)))
            .isEqualTo(Color.Black)

        // Collection override transition (Theme -> CustomTheme).
        val themeCol = VariableState(varCollection = "Theme")
        val customCol = VariableState(varCollection = "CustomTheme")
        val colMid = customCol.withTransition(themeCol, 0.5f)
        val expectedColMid = lerpVariableColor(Color.White, Color(0f, 0xE5 / 255f, 1f, 1f), 0.5f)
        assertThat(VariableManager.getColor(colorVarId, null, colMid)).isEqualTo(expectedColMid)

        // Alias transition across modes resolving to different collections.
        val expectedAliasMid = lerpVariableColor(Color.White, Color(0f, 0xE5 / 255f, 1f, 1f), 0.5f)
        assertThat(VariableManager.getColor(aliasColorVarId, null, mid)).isEqualTo(expectedAliasMid)
    }

    @Test
    fun testMaterialColorSchemeValueEqualityAndTransition() {
        val schemeA1 = lightColorScheme(primary = Color.Red)
        val schemeA2 = lightColorScheme(primary = Color.Red)
        val schemeB = darkColorScheme(primary = Color.Blue)

        // Distinct instances with identical color tokens are equal.
        assertThat(schemeA1 === schemeA2).isFalse()
        val stateA1 = VariableState(useMaterialTheme = true, materialColorScheme = schemeA1)
        val stateA2 = VariableState(useMaterialTheme = true, materialColorScheme = schemeA2)
        val stateB = VariableState(useMaterialTheme = true, materialColorScheme = schemeB)

        assertThat(stateA1.hasSameVariables(stateA2)).isTrue()
        assertThat(stateA1.hasSameVariables(stateB)).isFalse()

        // When useMaterialTheme is false, differing ColorSchemes do not trigger changes.
        val figma1 = VariableState(useMaterialTheme = false, materialColorScheme = schemeA1)
        val figma2 = VariableState(useMaterialTheme = false, materialColorScheme = schemeB)
        assertThat(figma1.hasSameVariables(figma2)).isTrue()

        // Switching MaterialTheme.colorScheme interpolates in Oklab.
        val midMat = stateB.withTransition(stateA1, 0.5f)
        assertThat(VariableManager.getColor(matPrimaryVarId, null, midMat))
            .isEqualTo(lerpVariableColor(Color.Red, Color.Blue, 0.5f))

        // Switching useMaterialTheme false -> true interpolates Figma color -> MaterialTheme color.
        val figmaToMat = stateA1.withTransition(figma1, 0.5f)
        val figmaColor = Color(10 / 255f, 20 / 255f, 30 / 255f, 1f)
        assertThat(VariableManager.getColor(matPrimaryVarId, null, figmaToMat))
            .isEqualTo(lerpVariableColor(figmaColor, Color.Red, 0.5f))
    }

    @Test
    fun testExplicitModeValuesApplyPerEndpointAcrossTransitions() {
        val noOverride = VariableState(varModeValues = null, hasModeOverride = false)
        val darkOverride =
            VariableState(varModeValues = hashMapOf("Theme" to "Dark"), hasModeOverride = true)
        val explicitDark = mapOf(colThemeId to modeDarkId)
        val explicitLight = mapOf(colThemeId to modeLightId)

        // Transitioning from no override (explicit Dark on node) to programmatic Dark override:
        // both endpoints resolve Dark.
        val transition1 = darkOverride.withTransition(noOverride, 0.5f)
        val applied1 = transition1.applyExplicitModeValues(explicitDark)
        assertThat(VariableManager.getColor(colorVarId, null, applied1)).isEqualTo(Color.Black)

        // Transitioning from no override (explicit Light on node) to programmatic Dark override:
        // fromState uses explicit Light (White) while toState preserves programmatic Dark (Black).
        val applied2 = transition1.applyExplicitModeValues(explicitLight)
        assertThat(VariableManager.getColor(colorVarId, null, applied2))
            .isEqualTo(lerpVariableColor(Color.White, Color.Black, 0.5f))

        // copyWithModeValues unconditionally pins both endpoints.
        val pinned = transition1.copyWithModeValues(explicitLight)
        assertThat(VariableManager.getColor(colorVarId, null, pinned)).isEqualTo(Color.White)
    }

    @Test
    fun testTransitionDepthBoundedAtMaxDepth() {
        val states =
            (0..10).map { i ->
                VariableState(
                    useMaterialTheme = true,
                    materialColorScheme = lightColorScheme(primary = Color(i / 10f, 0f, 0f, 1f)),
                )
            }
        var current = states[0]
        for (i in 1..10) {
            current = states[i].withTransition(current, 0.4f)
            assertThat(current.transition?.depth ?: 0).isAtMost(MAX_VARIABLE_TRANSITION_DEPTH)
        }
        val resolved = VariableManager.getColor(matPrimaryVarId, null, current)!!
        assertThat(resolved.red).isGreaterThan(0.5f)
        assertThat(resolved.red).isAtMost(1f)
        assertThat(abs(resolved.alpha - 1f)).isLessThan(1e-6f)
    }
}
