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

import androidx.compose.ui.graphics.Matrix
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight as ComposeFontWeight
import androidx.compose.ui.unit.sp
import com.android.designcompose.DecomposedMatrix2D
import com.android.designcompose.VariableState
import com.android.designcompose.decompose
import com.android.designcompose.definition.element.Background
import com.android.designcompose.definition.element.BackgroundKt.colorStop
import com.android.designcompose.definition.element.BackgroundKt.image
import com.android.designcompose.definition.element.BackgroundKt.linearGradient
import com.android.designcompose.definition.element.BackgroundKt.radialGradient
import com.android.designcompose.definition.element.ShaderUniformValueKt.floatVec
import com.android.designcompose.definition.element.StrokeAlign
import com.android.designcompose.definition.element.StrokeWeightKt.individual
import com.android.designcompose.definition.element.ViewShape
import com.android.designcompose.definition.element.ViewShapeKt.box
import com.android.designcompose.definition.element.ViewShapeKt.roundRect
import com.android.designcompose.definition.element.ViewShapeKt.vectorArc
import com.android.designcompose.definition.element.ViewShapeKt.vectorPath
import com.android.designcompose.definition.element.ViewShapeKt.vectorRect
import com.android.designcompose.definition.element.background
import com.android.designcompose.definition.element.color
import com.android.designcompose.definition.element.colorOrVar
import com.android.designcompose.definition.element.floatColor
import com.android.designcompose.definition.element.fontWeight
import com.android.designcompose.definition.element.numOrVar
import com.android.designcompose.definition.element.path
import com.android.designcompose.definition.element.shaderData
import com.android.designcompose.definition.element.shaderUniform
import com.android.designcompose.definition.element.shaderUniformValue
import com.android.designcompose.definition.element.stroke
import com.android.designcompose.definition.element.strokeWeight
import com.android.designcompose.definition.element.viewShape
import com.android.designcompose.definition.modifier.BoxShadowKt.shadow
import com.android.designcompose.definition.modifier.ShadowBox
import com.android.designcompose.definition.modifier.affineTransform
import com.android.designcompose.definition.modifier.boxShadow
import com.android.designcompose.definition.modifier.textShadow
import com.android.designcompose.definition.plugin.arcMeterData
import com.android.designcompose.definition.plugin.meterData
import com.android.designcompose.definition.plugin.progressBarMeterData
import com.android.designcompose.definition.view.ViewDataKt.container
import com.android.designcompose.definition.view.ViewDataKt.text
import com.android.designcompose.definition.view.nodeStyle
import com.android.designcompose.definition.view.view
import com.android.designcompose.definition.view.viewData
import com.android.designcompose.definition.view.viewStyle
import com.android.designcompose.layout_interface.layout
import com.android.designcompose.toLayoutTransform
import com.google.common.truth.Truth.assertThat
import com.google.protobuf.Duration
import com.google.protobuf.Empty
import designcompose.definition.animation.Animationspec
import designcompose.definition.animation.animationMatrix
import designcompose.definition.animation.animationOverride
import designcompose.definition.animation.animationSpec
import designcompose.definition.animation.animations
import designcompose.definition.animation.arcDataValue
import designcompose.definition.animation.cornerRadiiValue
import designcompose.definition.animation.customKeyframe
import designcompose.definition.animation.customKeyframeValue
import designcompose.definition.animation.customTimeline
import designcompose.definition.animation.easing
import designcompose.definition.animation.gradientStopValue
import designcompose.definition.animation.gradientValue
import designcompose.definition.animation.meterDataValue
import designcompose.definition.animation.repeatType
import designcompose.definition.animation.rgbaValue
import designcompose.definition.animation.shadowListValue
import designcompose.definition.animation.shadowValue
import designcompose.definition.animation.smoothAnimation
import designcompose.definition.animation.strokeWeightsValue
import designcompose.definition.animation.transform2DValue
import designcompose.definition.animation.transitionSpec
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.hypot
import org.junit.Test

class SquooshInterpolatorsParityTest {
    private val variableState = VariableState()

    private fun solidBg(r: Int, g: Int, b: Int, a: Int = 255): Background = background {
        solid = colorOrVar {
            color = color {
                this.r = r
                this.g = g
                this.b = b
                this.a = a
            }
        }
        opacity = 1f
    }

    private fun makeContainerNode(
        id: String,
        shape: ViewShape,
        style: com.android.designcompose.definition.view.ViewStyle = viewStyle {
            nodeStyle = nodeStyle {}
        },
        w: Float = 100f,
        h: Float = 100f,
        left: Float = 0f,
        top: Float = 0f,
    ): SquooshResolvedNode {
        val v = view {
            this.id = id
            this.name = id
            this.style = style
            this.data = viewData { container = container { this.shape = shape } }
        }
        return SquooshResolvedNode(
            view = v,
            style = style,
            layoutId = id.hashCode(),
            textInfo = null,
            unresolvedNodeId = id,
            computedLayout =
                layout {
                    this.width = w
                    this.height = h
                    this.left = left
                    this.top = top
                },
        )
    }

    // ---------------------------------------------------------------------------------------------
    // 1. Shape morphing & style gating
    // ---------------------------------------------------------------------------------------------

    @Test
    fun isTweenable_unifiesRectRoundRectVectorRectAndAllowsStyleDifferences() {
        val rectView = view {
            style = viewStyle { nodeStyle = nodeStyle { backgrounds.add(solidBg(255, 0, 0)) } }
            data = viewData {
                container = container { shape = viewShape { rect = box { isMask = false } } }
            }
        }
        val roundRectView = view {
            style = viewStyle { nodeStyle = nodeStyle { backgrounds.add(solidBg(0, 0, 255)) } }
            data = viewData {
                container = container {
                    shape = viewShape {
                        roundRect = roundRect {
                            repeat(4) { cornerRadii.add(numOrVar { num = 12f }) }
                            cornerSmoothing = 0.6f
                        }
                    }
                }
            }
        }
        val vectorRectView = view {
            style = viewStyle { nodeStyle = nodeStyle {} }
            data = viewData {
                container = container {
                    shape = viewShape {
                        vectorRect = vectorRect {
                            cornerRadii.add(numOrVar { num = 4f })
                            cornerRadii.add(numOrVar { num = 8f })
                            cornerRadii.add(numOrVar { num = 12f })
                            cornerRadii.add(numOrVar { num = 16f })
                        }
                    }
                }
            }
        }
        val pathView = view {
            style = viewStyle { nodeStyle = nodeStyle {} }
            data = viewData { container = container { shape = viewShape { path = vectorPath {} } } }
        }

        assertThat(isTweenable(rectView, roundRectView)).isTrue()
        assertThat(isTweenable(rectView, vectorRectView)).isTrue()
        assertThat(isTweenable(vectorRectView, roundRectView)).isTrue()
        assertThat(isTweenable(rectView, pathView)).isFalse()
        assertThat(needsStyleTween(rectView.style, roundRectView.style)).isTrue()

        val morphed =
            interpolateRectShape(
                rectView.data.container.shape,
                vectorRectView.data.container.shape,
                0.5f,
                variableState,
            )
        assertThat(morphed.hasRoundRect()).isTrue()
        assertThat(morphed.roundRect.cornerRadiiList.map { it.num })
            .containsExactly(2f, 4f, 6f, 8f)
            .inOrder()
    }

    // ---------------------------------------------------------------------------------------------
    // 2. Arc transitions & stale path clearing
    // ---------------------------------------------------------------------------------------------

    @Test
    fun arcAlignment_handlesOppositeSweepAndModularWrap() {
        // Opposite sweep: (-60°, +120°) <-> (-150°, -240°)
        val fromAdas = vectorArc {
            startAngleDegrees = -60f
            sweepAngleDegrees = 120f
            innerRadius = 0.98f
            cornerRadius = 0f
        }
        val toModern = vectorArc {
            startAngleDegrees = -150f
            sweepAngleDegrees = -240f
            innerRadius = 0.90f
            cornerRadius = 0f
        }

        val midForward = interpolateArcShape(fromAdas, toModern, 0.5f)
        assertThat(midForward.startAngleDegrees).isWithin(1e-4f).of(-225f)
        assertThat(midForward.sweepAngleDegrees).isWithin(1e-4f).of(-180f)

        val midReverse = interpolateArcShape(toModern, fromAdas, 0.5f)
        assertThat(midReverse.startAngleDegrees).isWithin(1e-4f).of(-45f)
        assertThat(midReverse.sweepAngleDegrees).isWithin(1e-4f).of(180f)

        // Same-sign wrap: 240° (≡ -120°) -> -150° moves -30°, not -390°
        val wrappedFrom = vectorArc {
            startAngleDegrees = 240f
            sweepAngleDegrees = -120f
            innerRadius = 0.98f
            cornerRadius = 10f
        }
        val midWrap = interpolateArcShape(wrappedFrom, toModern, 0.5f)
        assertThat(midWrap.startAngleDegrees).isWithin(1e-4f).of(-135f)
        assertThat(midWrap.sweepAngleDegrees).isWithin(1e-4f).of(-180f)
    }

    @Test
    fun arcInterpolation_clearsStaleBakedPathsOnGeometryOrSizeChange() {
        val dummyPath = path {}
        val arcA = vectorArc {
            paths.add(dummyPath)
            strokes.add(dummyPath)
            startAngleDegrees = 0f
            sweepAngleDegrees = 90f
            innerRadius = 0.5f
        }
        val arcB = vectorArc {
            paths.add(dummyPath)
            strokes.add(dummyPath)
            startAngleDegrees = 0f
            sweepAngleDegrees = 270f
            innerRadius = 0.5f
        }

        // Geometry change clears paths during (0, 1) and preserves at endpoints
        assertThat(interpolateArcShape(arcA, arcB, 0f).pathsList).hasSize(1)
        assertThat(interpolateArcShape(arcA, arcB, 1f).pathsList).hasSize(1)
        val midGeom = interpolateArcShape(arcA, arcB, 0.5f)
        assertThat(midGeom.pathsList).isEmpty()
        assertThat(midGeom.strokesList).isEmpty()

        // Identical arc geometry with sizeChanged = true also clears baked paths during (0, 1)
        val midSize = interpolateArcShape(arcA, arcA, 0.5f, sizeChanged = true)
        assertThat(midSize.pathsList).isEmpty()
        assertThat(midSize.strokesList).isEmpty()
    }

    // ---------------------------------------------------------------------------------------------
    // 3. Matrix rotation shortest-path wrap & explicit multi-turn preservation
    // ---------------------------------------------------------------------------------------------

    @Test
    fun decomposedMatrix_wrapsShortestPathWhenDecomposedAndPreservesMultiTurnWhenExplicit() {
        val mFrom = Matrix().apply { rotateZ(-170f) }
        val mTo = Matrix().apply { rotateZ(170f) }
        val dFrom = mFrom.decompose()
        val dTo = mTo.decompose()
        assertThat(dFrom.isAngleWrapped).isTrue()
        assertThat(dTo.isAngleWrapped).isTrue()

        val midWrapped = dFrom.interpolateTo(dTo, 0.5f)
        assertThat(abs(midWrapped.angle)).isWithin(1e-3f).of(180f)

        val explicitFrom = DecomposedMatrix2D(angle = 0f)
        val explicitTo = DecomposedMatrix2D(angle = 720f)
        assertThat(explicitFrom.isAngleWrapped).isFalse()
        val midExplicit = explicitFrom.interpolateTo(explicitTo, 0.5f)
        assertThat(midExplicit.angle).isWithin(1e-3f).of(360f)
    }

    // ---------------------------------------------------------------------------------------------
    // 4. Backgrounds, Gradients, Strokes, Shadows, Shaders, Typography, Meters
    // ---------------------------------------------------------------------------------------------

    @Test
    fun backgroundInterpolator_solidToGradientLiftStopResamplingAndLayerFade() {
        val solidRed = solidBg(255, 0, 0, 255)
        val gradBlueGreen = background {
            linearGradient = linearGradient {
                startX = 0f
                startY = 0f
                endX = 1f
                endY = 0f
                colorStops.add(
                    colorStop {
                        position = 0f
                        color = colorOrVar {
                            color = color {
                                r = 0
                                g = 0
                                b = 255
                                a = 255
                            }
                        }
                    }
                )
                colorStops.add(
                    colorStop {
                        position = 0.5f
                        color = colorOrVar {
                            color = color {
                                r = 0
                                g = 255
                                b = 0
                                a = 255
                            }
                        }
                    }
                )
                colorStops.add(
                    colorStop {
                        position = 1f
                        color = colorOrVar {
                            color = color {
                                r = 0
                                g = 0
                                b = 255
                                a = 255
                            }
                        }
                    }
                )
            }
            opacity = 1f
        }

        // Solid <-> Gradient lift
        val lifted = interpolateBackground(solidRed, gradBlueGreen, 0.5f, variableState)
        assertThat(lifted.hasLinearGradient()).isTrue()
        assertThat(lifted.linearGradient.colorStopsCount).isEqualTo(3)
        assertThat(lifted.linearGradient.getColorStops(0).color.color.r).isEqualTo(128)
        assertThat(lifted.linearGradient.getColorStops(0).color.color.b).isEqualTo(128)

        // Unequal stop count resampling (2 stops -> 3 stops)
        val twoStopGrad = background {
            linearGradient = linearGradient {
                startX = 0f
                startY = 0f
                endX = 1f
                endY = 0f
                colorStops.add(
                    colorStop {
                        position = 0f
                        color = colorOrVar {
                            color = color {
                                r = 200
                                g = 0
                                b = 0
                                a = 255
                            }
                        }
                    }
                )
                colorStops.add(
                    colorStop {
                        position = 1f
                        color = colorOrVar {
                            color = color {
                                r = 200
                                g = 0
                                b = 0
                                a = 255
                            }
                        }
                    }
                )
            }
            opacity = 1f
        }
        val resampled = interpolateBackground(twoStopGrad, gradBlueGreen, 0.5f, variableState)
        assertThat(resampled.linearGradient.colorStopsCount).isEqualTo(3)
        assertThat(resampled.linearGradient.getColorStops(1).position).isWithin(1e-4f).of(0.5f)
        assertThat(resampled.linearGradient.getColorStops(1).color.color.r).isEqualTo(100)
        assertThat(resampled.linearGradient.getColorStops(1).color.color.g).isEqualTo(128)

        // Absent layer fade (1 layer -> 2 layers)
        val layers =
            interpolateBackgroundLayers(
                listOf(solidRed),
                listOf(solidRed, solidBg(0, 255, 0, 200)),
                0.5f,
                variableState,
            )
        assertThat(layers).hasSize(2)
        assertThat(layers[1].solid.color.a).isEqualTo(100)
    }

    @Test
    fun backgroundInterpolator_imageTransformBlending() {
        val imgA = background {
            image = image {
                key = "hero"
                opacity = 0.2f
                transform = affineTransform {
                    m11 = 1f
                    m12 = 0f
                    m21 = 0f
                    m22 = 1f
                    m31 = 0f
                    m32 = 0f
                }
            }
            opacity = 1f
        }
        val imgB = background {
            image = image {
                key = "hero"
                opacity = 1.0f
                transform = affineTransform {
                    m11 = 2f
                    m12 = 0f
                    m21 = 0f
                    m22 = 2f
                    m31 = 20f
                    m32 = 40f
                }
            }
            opacity = 1f
        }
        val mid = interpolateBackground(imgA, imgB, 0.5f, variableState)
        assertThat(mid.hasImage()).isTrue()
        assertThat(mid.image.opacity).isWithin(1e-4f).of(0.6f)
        assertThat(mid.image.transform.m11).isWithin(1e-3f).of(1.5f)
        assertThat(mid.image.transform.m31).isWithin(1e-3f).of(10f)
        assertThat(mid.image.transform.m32).isWithin(1e-3f).of(20f)
    }

    @Test
    fun strokeInterpolator_liftsUniformToIndividualAndHandlesMissingEndpoint() {
        val fromStroke = stroke {
            strokeAlign = StrokeAlign.STROKE_ALIGN_INSIDE
            strokeWeight = strokeWeight { uniform = 2f }
        }
        val toStroke = stroke {
            strokeAlign = StrokeAlign.STROKE_ALIGN_CENTER
            strokeWeight = strokeWeight {
                individual = individual {
                    top = 6f
                    right = 10f
                    bottom = 2f
                    left = 14f
                }
            }
            strokes.add(solidBg(255, 0, 0, 200))
        }

        val mid = interpolateStroke(fromStroke, toStroke, 0.25f, variableState)!!
        assertThat(mid.strokeAlign).isEqualTo(StrokeAlign.STROKE_ALIGN_CENTER)
        assertThat(mid.strokeWeight.hasIndividual()).isTrue()
        assertThat(mid.strokeWeight.individual.top).isWithin(1e-4f).of(3f)
        assertThat(mid.strokeWeight.individual.right).isWithin(1e-4f).of(4f)
        assertThat(mid.strokeWeight.individual.bottom).isWithin(1e-4f).of(2f)
        assertThat(mid.strokeWeight.individual.left).isWithin(1e-4f).of(5f)
        assertThat(mid.strokesList).hasSize(1)
        assertThat(mid.strokesList[0].solid.color.a).isEqualTo(50)

        // Missing start stroke lifts from semantic zero-weight
        val fadeIn = interpolateStroke(null, toStroke, 0.5f, variableState)!!
        assertThat(fadeIn.strokeWeight.individual.top).isWithin(1e-4f).of(3f)
        assertThat(fadeIn.strokesList[0].solid.color.a).isEqualTo(100)
    }

    @Test
    fun boxShadowInterpolator_matchesHarSemantics() {
        val s1 = boxShadow {
            outset = shadow {
                blurRadius = 10f
                spreadRadius = 4f
                offsetX = 2f
                offsetY = 6f
                color = colorOrVar {
                    color = color {
                        r = 255
                        g = 0
                        b = 0
                        a = 200
                    }
                }
                shadowBox = ShadowBox.SHADOW_BOX_BORDER_BOX
            }
        }
        val boxMid = interpolateBoxShadows(emptyList(), listOf(s1), 0.5f, variableState)
        assertThat(boxMid).hasSize(1)
        assertThat(boxMid[0].outset.blurRadius).isWithin(1e-4f).of(5f)
        assertThat(boxMid[0].outset.color.color.a).isEqualTo(100)
    }

    @Test
    fun textShadowInterpolator_matchesHarSemantics() {
        val ts = textShadow {
            blurRadius = 6f
            offsetX = 2f
            offsetY = 4f
            color = colorOrVar {
                color = color {
                    r = 0
                    g = 255
                    b = 0
                    a = 200
                }
            }
        }
        assertThat(interpolateTextShadow(null, ts, 0f, variableState)).isNull()
        val tsMid = interpolateTextShadow(null, ts, 0.5f, variableState)!!
        assertThat(tsMid.blurRadius).isWithin(1e-4f).of(3f)
        assertThat(tsMid.color.color.a).isEqualTo(100)
        assertThat(interpolateTextShadow(ts, null, 1f, variableState)).isNull()
    }

    @Test
    fun shaderDataInterpolator_matchesHarSemantics() {
        val shFrom = shaderData {
            shader = "half4 main(float2 p) { return half4(1); }"
            shaderFallbackColor = color {
                r = 200
                g = 100
                b = 50
                a = 200
            }
            shaderUniforms.put(
                "uScale",
                shaderUniform {
                    name = "uScale"
                    type = "float"
                    value = shaderUniformValue { floatValue = 0f }
                },
            )
            shaderUniforms.put(
                "uVec",
                shaderUniform {
                    name = "uVec"
                    type = "float2"
                    value = shaderUniformValue {
                        floatVecValue = floatVec { floats.addAll(listOf(0f, 10f)) }
                    }
                },
            )
            shaderUniforms.put(
                "uTint",
                shaderUniform {
                    name = "uTint"
                    type = "color4"
                    value = shaderUniformValue {
                        floatColorValue = floatColor {
                            r = 1f
                            g = 0f
                            b = 0f
                            a = 1f
                        }
                    }
                },
            )
        }
        val shTo = shaderData {
            shader = "half4 main(float2 p) { return half4(1); }"
            shaderUniforms.put(
                "uScale",
                shaderUniform {
                    name = "uScale"
                    type = "float"
                    value = shaderUniformValue { floatValue = 2f }
                },
            )
            shaderUniforms.put(
                "uVec",
                shaderUniform {
                    name = "uVec"
                    type = "float2"
                    value = shaderUniformValue {
                        floatVecValue = floatVec { floats.addAll(listOf(10f, 30f)) }
                    }
                },
            )
            shaderUniforms.put(
                "uTint",
                shaderUniform {
                    name = "uTint"
                    type = "color4"
                    value = shaderUniformValue {
                        floatColorValue = floatColor {
                            r = 0f
                            g = 1f
                            b = 0f
                            a = 1f
                        }
                    }
                },
            )
        }
        val shMid = interpolateShaderData(shFrom, shTo, 0.5f)
        assertThat(shMid.hasShaderFallbackColor()).isTrue()
        assertThat(shMid.shaderFallbackColor.r).isEqualTo(200)
        assertThat(shMid.shaderFallbackColor.a).isEqualTo(100)
        assertThat(shMid.shaderUniformsMap["uScale"]!!.value.floatValue).isWithin(1e-4f).of(1f)
        assertThat(shMid.shaderUniformsMap["uVec"]!!.value.floatVecValue.floatsList)
            .containsExactly(5f, 20f)
            .inOrder()
        assertThat(shMid.shaderUniformsMap["uTint"]!!.value.floatColorValue.r)
            .isWithin(1e-4f)
            .of(0.5f)

        val shAbsentFade = interpolateShaderDataOption(shFrom, null, 0.5f)!!
        assertThat(shAbsentFade.shaderFallbackColor.a).isEqualTo(100)
        assertThat(shAbsentFade.shaderUniformsMap["uTint"]!!.value.floatColorValue.a)
            .isWithin(1e-4f)
            .of(0.5f)
    }

    @Test
    fun meterDataInterpolator_matchesHarSemantics() {
        val mAdas = meterData {
            arcData = arcMeterData {
                enabled = true
                start = 240f
                end = 120f
                cornerRadius = 10f
            }
        }
        val mModern = meterData {
            arcData = arcMeterData {
                enabled = true
                start = -150f
                end = -390f
                cornerRadius = 4f
            }
        }
        val mMid = interpolateMeterData(mAdas, mModern, 0.5f)
        assertThat(mMid.arcData.start).isWithin(1e-4f).of(225f)
        assertThat(mMid.arcData.end - mMid.arcData.start).isWithin(1e-4f).of(-180f)
        assertThat(mMid.arcData.cornerRadius).isWithin(1e-4f).of(7f)

        val pbA = meterData {
            progressBarData = progressBarMeterData {
                enabled = true
                vertical = false
                startX = 0f
                endX = 400f
            }
        }
        val pbB = meterData {
            progressBarData = progressBarMeterData {
                enabled = true
                vertical = false
                startX = 0f
                endX = 500f
            }
        }
        assertThat(interpolateMeterData(pbA, pbB, 0.5f).progressBarData.endX)
            .isWithin(1e-4f)
            .of(450f)
    }

    @Test
    fun textStyleAnimation_interpolatesColorFontSizeWeightLetterSpacingAndShadow() {
        val fromStyle = viewStyle {
            nodeStyle = nodeStyle {
                fontFamily = "Roboto"
                fontColor = solidBg(255, 0, 0, 255)
                fontSize = numOrVar { num = 12f }
                fontWeight = fontWeight { weight = numOrVar { num = 400f } }
                letterSpacing = 0f
            }
        }
        val toStyle = viewStyle {
            nodeStyle = nodeStyle {
                fontFamily = "Roboto"
                fontColor = solidBg(0, 0, 255, 255)
                fontSize = numOrVar { num = 24f }
                fontWeight = fontWeight { weight = numOrVar { num = 700f } }
                letterSpacing = 4f
                textShadow = textShadow {
                    blurRadius = 8f
                    offsetX = 2f
                    offsetY = 2f
                    color = colorOrVar {
                        color = color {
                            r = 0
                            g = 0
                            b = 0
                            a = 200
                        }
                    }
                }
            }
        }
        val fromView = view {
            id = "t1"
            name = "label"
            style = fromStyle
            data = viewData { text = text { content = "Speed" } }
        }
        val toView = view {
            id = "t2"
            name = "label"
            style = toStyle
            data = viewData { text = text { content = "Speed" } }
        }
        assertThat(isTweenable(fromView, toView)).isTrue()

        val fromNode = SquooshResolvedNode(fromView, fromStyle, 1, null, "t1")
        val toNode = SquooshResolvedNode(toView, toStyle, 2, null, "t2")
        val target = SquooshResolvedNode(toView, toStyle, 2, null, "t2")

        val anim =
            SquooshAnimatedTextStyle(target, fromNode, toNode, variableState, DEFAULT_TRANSITION)
        anim.apply(0.5f, 0.5f)

        assertThat(target.style.nodeStyle.fontColor.solid.color.r).isEqualTo(128)
        assertThat(target.style.nodeStyle.fontColor.solid.color.b).isEqualTo(128)
        assertThat(target.style.nodeStyle.fontSize.num).isWithin(1e-4f).of(18f)
        assertThat(target.style.nodeStyle.fontWeight.weight.num).isWithin(1e-4f).of(550f)
        assertThat(target.style.nodeStyle.letterSpacing).isWithin(1e-4f).of(2f)
        assertThat(target.style.nodeStyle.textShadow.blurRadius).isWithin(1e-4f).of(4f)
        assertThat(target.style.nodeStyle.textShadow.color.color.a).isEqualTo(100)
    }

    // ---------------------------------------------------------------------------------------------
    // 5. AnimationOverride / AnimationMatrix cascade & CustomTimeline evaluation
    // ---------------------------------------------------------------------------------------------

    @Test
    fun animationMatrixCascade_resolvesInExactOrderAndRespectsDisableAnimations() {
        val defaultSpecProto = animationSpec {
            animation = animations {
                smooth = smoothAnimation {
                    duration = Duration.newBuilder().setNanos(200_000_000).build()
                    easing = easing { linear = Empty.getDefaultInstance() }
                }
            }
        }
        val wildcardSpec = transitionSpec {
            sourceVariant = "*"
            targetVariant = "Sport"
            animationName = "Default"
            timelines["opacity"] = customTimeline {
                keyframes.add(
                    customKeyframe {
                        fraction = 0.5f
                        value = customKeyframeValue { scalar = 0.2f }
                    }
                )
            }
        }
        val exactDefaultSpec = transitionSpec {
            sourceVariant = "Normal"
            targetVariant = "Sport"
            animationName = "Default"
            timelines["opacity"] = customTimeline {
                keyframes.add(
                    customKeyframe {
                        fraction = 0.5f
                        value = customKeyframeValue { scalar = 0.6f }
                    }
                )
            }
        }
        val exactNamedSpec = transitionSpec {
            sourceVariant = "Normal"
            targetVariant = "Sport"
            animationName = "Fast"
            timelines["opacity"] = customTimeline {
                keyframes.add(
                    customKeyframe {
                        fraction = 0.5f
                        value = customKeyframeValue { scalar = 0.9f }
                    }
                )
            }
        }

        val matrixOverride = animationOverride {
            matrix = animationMatrix {
                defaultSpec = defaultSpecProto
                transitions.addAll(listOf(wildcardSpec, exactDefaultSpec, exactNamedSpec))
            }
        }

        // 1. Exact source -> target : named
        val r1 =
            VariantTransitionResolver.resolveNodeOverride(
                matrixOverride,
                "Mode=Normal",
                "Mode=Sport",
                "Fast",
            ) as ResolvedNodeOverride.Animate
        assertThat(evaluateScalarTimeline(r1.timelines["opacity"]!!, 0f, 1f, 0.5f))
            .isWithin(1e-4f)
            .of(0.9f)

        // 2. Exact source -> target : Default fallback when named not found
        val r2 =
            VariantTransitionResolver.resolveNodeOverride(
                matrixOverride,
                "Mode=Normal",
                "Mode=Sport",
                "Unknown",
            ) as ResolvedNodeOverride.Animate
        assertThat(evaluateScalarTimeline(r2.timelines["opacity"]!!, 0f, 1f, 0.5f))
            .isWithin(1e-4f)
            .of(0.6f)

        // 3. Wildcard * -> target : Default
        val r3 =
            VariantTransitionResolver.resolveNodeOverride(
                matrixOverride,
                "Mode=Eco",
                "Mode=Sport",
                "Default",
            ) as ResolvedNodeOverride.Animate
        assertThat(evaluateScalarTimeline(r3.timelines["opacity"]!!, 0f, 1f, 0.5f))
            .isWithin(1e-4f)
            .of(0.2f)

        // 4. Fallback to matrix.default_spec
        val r4 =
            VariantTransitionResolver.resolveNodeOverride(
                matrixOverride,
                "Mode=Eco",
                "Mode=Comfort",
                "Default",
            ) as ResolvedNodeOverride.Animate
        assertThat(r4.transition).isNotNull()
        assertThat(r4.timelines).isEmpty()

        // 5. disable_animations
        val disabled =
            VariantTransitionResolver.resolveNodeOverride(
                animationOverride { disableAnimations = Empty.getDefaultInstance() },
                "A",
                "B",
            )
        assertThat(disabled).isEqualTo(ResolvedNodeOverride.Instant)
    }

    @Test
    fun customTimelines_evaluateAllSupportedPropertyTracks() {
        val fromNode =
            makeContainerNode(
                id = "n1",
                shape = viewShape { rect = box {} },
                style =
                    viewStyle {
                        nodeStyle = nodeStyle {
                            opacity = 0f
                            backgrounds.add(solidBg(0, 0, 0, 255))
                            stroke = stroke {
                                strokeAlign = StrokeAlign.STROKE_ALIGN_CENTER
                                strokeWeight = strokeWeight { uniform = 2f }
                                strokes.add(solidBg(0, 0, 0, 255))
                            }
                        }
                    },
                w = 100f,
                h = 100f,
                left = 0f,
                top = 0f,
            )
        val toNode =
            makeContainerNode(
                id = "n2",
                shape = viewShape { rect = box {} },
                style =
                    viewStyle {
                        nodeStyle = nodeStyle {
                            opacity = 1f
                            backgrounds.add(solidBg(255, 255, 255, 255))
                            stroke = stroke {
                                strokeAlign = StrokeAlign.STROKE_ALIGN_CENTER
                                strokeWeight = strokeWeight { uniform = 10f }
                                strokes.add(solidBg(255, 255, 255, 255))
                            }
                        }
                    },
                w = 200f,
                h = 200f,
                left = 100f,
                top = 100f,
            )
        val target = makeContainerNode(id = "n2", shape = viewShape { rect = box {} })

        val timelines =
            mapOf(
                "opacity" to
                    customTimeline {
                        keyframes.add(
                            customKeyframe {
                                fraction = 0.5f
                                value = customKeyframeValue { scalar = 0.8f }
                            }
                        )
                    },
                "x" to
                    customTimeline {
                        keyframes.add(
                            customKeyframe {
                                fraction = 0.5f
                                value = customKeyframeValue { scalar = 25f }
                            }
                        )
                    },
                "width" to
                    customTimeline {
                        keyframes.add(
                            customKeyframe {
                                fraction = 0.5f
                                value = customKeyframeValue { scalar = 180f }
                            }
                        )
                    },
                "rotation" to
                    customTimeline {
                        keyframes.add(
                            customKeyframe {
                                fraction = 0.5f
                                value = customKeyframeValue { scalar = 90f }
                            }
                        )
                    },
                "topLeftRadius" to
                    customTimeline {
                        keyframes.add(
                            customKeyframe {
                                fraction = 0.5f
                                value = customKeyframeValue { scalar = 16f }
                            }
                        )
                    },
                "fills.0.solid" to
                    customTimeline {
                        keyframes.add(
                            customKeyframe {
                                fraction = 0.5f
                                value = customKeyframeValue {
                                    color = rgbaValue {
                                        r = 10
                                        g = 200
                                        b = 30
                                        a = 255
                                    }
                                }
                            }
                        )
                    },
                "strokeWeights" to
                    customTimeline {
                        keyframes.add(
                            customKeyframe {
                                fraction = 0.5f
                                value = customKeyframeValue {
                                    strokeWeights = strokeWeightsValue {
                                        top = 4f
                                        right = 6f
                                        bottom = 8f
                                        left = 10f
                                    }
                                }
                            }
                        )
                    },
                "boxShadow" to
                    customTimeline {
                        keyframes.add(
                            customKeyframe {
                                fraction = 0.5f
                                value = customKeyframeValue {
                                    shadows = shadowListValue {
                                        shadows.add(
                                            shadowValue {
                                                offsetX = 3f
                                                offsetY = 5f
                                                blurRadius = 12f
                                                spreadRadius = 1f
                                                color = rgbaValue {
                                                    r = 50
                                                    g = 60
                                                    b = 70
                                                    a = 128
                                                }
                                            }
                                        )
                                    }
                                }
                            }
                        )
                    },
            )

        val layoutAnim =
            SquooshAnimatedLayout(target, fromNode, toNode, DEFAULT_TRANSITION, timelines)
        layoutAnim.apply(0.5f, 0.5f)
        assertThat(target.style.nodeStyle.opacity).isWithin(1e-4f).of(0.8f)
        assertThat(target.computedLayout!!.left).isWithin(1e-4f).of(25f)
        assertThat(target.computedLayout!!.width).isWithin(1e-4f).of(180f)
        assertThat(target.style.nodeStyle.transform.decompose(1f).angle).isWithin(1e-2f).of(90f)

        val shapeAnim =
            SquooshAnimatedShape(
                target,
                fromNode.view.data.container.shape,
                toNode.view.data.container.shape,
                variableState,
                DEFAULT_TRANSITION,
                timelines,
            )
        shapeAnim.apply(0.5f, 0.5f)
        assertThat(target.view.data.container.shape.roundRect.getCornerRadii(0).num)
            .isWithin(1e-4f)
            .of(16f)

        val styleAnim =
            SquooshAnimatedStyle(
                target,
                fromNode,
                toNode,
                variableState,
                DEFAULT_TRANSITION,
                timelines,
            )
        styleAnim.apply(0.5f, 0.5f)
        assertThat(target.style.nodeStyle.getBackgrounds(0).solid.color.g).isEqualTo(200)
        assertThat(target.style.nodeStyle.stroke.strokeWeight.individual.left)
            .isWithin(1e-4f)
            .of(10f)
        assertThat(target.style.nodeStyle.boxShadowsList).hasSize(1)
        assertThat(target.style.nodeStyle.boxShadowsList[0].outset.blurRadius)
            .isWithin(1e-4f)
            .of(12f)

        // Verify arcData, gradient, imageTransform, and meterData timeline evaluators directly
        val arcTl = customTimeline {
            keyframes.add(
                customKeyframe {
                    fraction = 0.5f
                    value = customKeyframeValue {
                        arc = arcDataValue {
                            startingAngle = (PI / 2.0).toFloat()
                            endingAngle = PI.toFloat()
                            innerRadius = 0.75f
                        }
                    }
                }
            )
        }
        val baseArc = vectorArc {
            startAngleDegrees = 0f
            sweepAngleDegrees = 90f
            innerRadius = 0.5f
        }
        val evalArc = evaluateArcTimeline(arcTl, baseArc, baseArc, baseArc, 0.5f)
        assertThat(evalArc.startAngleDegrees).isWithin(1e-2f).of(-90f)
        assertThat(evalArc.sweepAngleDegrees).isWithin(1e-2f).of(-90f)
        assertThat(evalArc.innerRadius).isWithin(1e-4f).of(0.75f)

        val gradTl = customTimeline {
            keyframes.add(
                customKeyframe {
                    fraction = 0.5f
                    value = customKeyframeValue {
                        gradient = gradientValue {
                            stops.add(
                                gradientStopValue {
                                    position = 0f
                                    color = rgbaValue {
                                        r = 255
                                        a = 255
                                    }
                                }
                            )
                            stops.add(
                                gradientStopValue {
                                    position = 1f
                                    color = rgbaValue {
                                        b = 255
                                        a = 255
                                    }
                                }
                            )
                        }
                    }
                }
            )
        }
        val radTemplate = background {
            radialGradient = radialGradient {
                centerX = 0.5f
                centerY = 0.5f
                radiusX = 0.5f
                radiusY = 0.5f
            }
        }
        val evalGrad =
            evaluateGradientTimeline(gradTl, radTemplate, radTemplate, 0.5f, 0.5f, variableState)!!
        assertThat(evalGrad.hasRadialGradient()).isTrue()
        assertThat(evalGrad.radialGradient.colorStopsCount).isEqualTo(2)
        assertThat(evalGrad.radialGradient.getColorStops(0).color.color.r).isEqualTo(255)

        val imgTransTl = customTimeline {
            keyframes.add(
                customKeyframe {
                    fraction = 0.5f
                    value = customKeyframeValue {
                        transform = transform2DValue {
                            m00 = 2f
                            m11 = 2f
                            m02 = 30f
                            m12 = 40f
                        }
                    }
                }
            )
        }
        val evalImgTrans = evaluateImageTransformTimeline(imgTransTl, null, null, 0.5f)
        assertThat(evalImgTrans.m31).isWithin(1e-3f).of(30f)
        assertThat(evalImgTrans.m32).isWithin(1e-3f).of(40f)

        val meterTl = customTimeline {
            keyframes.add(
                customKeyframe {
                    fraction = 0.5f
                    value = customKeyframeValue {
                        meterData = meterDataValue {
                            startAngle = 10f
                            endAngle = 190f
                            cornerRadius = 8f
                        }
                    }
                }
            )
        }
        val baseMeter = meterData {
            arcData = arcMeterData {
                enabled = true
                start = 0f
                end = 90f
            }
        }
        val evalMeter = evaluateMeterDataTimeline(meterTl, baseMeter, baseMeter, baseMeter, 0.5f)
        assertThat(evalMeter.arcData.start).isWithin(1e-3f).of(10f)
        assertThat(evalMeter.arcData.end).isWithin(1e-3f).of(190f)
        assertThat(evalMeter.arcData.cornerRadius).isWithin(1e-3f).of(8f)
    }

    @Test
    fun solidToGradientLift_interpolatesSolidOpacitySmoothly() {
        val solidLowOpacity = background {
            solid = colorOrVar {
                color = color {
                    r = 255
                    g = 0
                    b = 0
                    a = 255
                }
            }
            opacity = 0.2f
        }
        val gradFullOpacity = background {
            linearGradient = linearGradient {
                startX = 0f
                startY = 0f
                endX = 1f
                endY = 0f
                colorStops.add(
                    colorStop {
                        position = 0f
                        color = colorOrVar {
                            color = color {
                                r = 0
                                g = 0
                                b = 255
                                a = 255
                            }
                        }
                    }
                )
                colorStops.add(
                    colorStop {
                        position = 1f
                        color = colorOrVar {
                            color = color {
                                r = 0
                                g = 255
                                b = 0
                                a = 255
                            }
                        }
                    }
                )
            }
            opacity = 1.0f
        }

        val mid = interpolateBackground(solidLowOpacity, gradFullOpacity, 0.5f, variableState)
        assertThat(mid.hasLinearGradient()).isTrue()
        assertThat(mid.opacity).isWithin(1e-4f).of(0.6f)

        val quarter = interpolateBackground(solidLowOpacity, gradFullOpacity, 0.25f, variableState)
        assertThat(quarter.opacity).isWithin(1e-4f).of(0.4f)
    }

    @Test
    fun arcTimeline_negatesFigmaCwRadiansToVectorArcCcwDegreesAndWrapsAcross2Pi() {
        // Figma CW radians 0..PI -> VectorArc CCW degrees: start = 0°, sweep = -180°
        val halfCircleTl = customTimeline {
            keyframes.add(
                customKeyframe {
                    fraction = 0.5f
                    value = customKeyframeValue {
                        arc = arcDataValue {
                            startingAngle = 0f
                            endingAngle = PI.toFloat()
                            innerRadius = 0.5f
                        }
                    }
                }
            )
        }
        val baseArc = vectorArc {
            startAngleDegrees = 0f
            sweepAngleDegrees = -90f
            innerRadius = 0.5f
        }
        val halfCircle = evaluateArcTimeline(halfCircleTl, baseArc, baseArc, baseArc, 0.5f)
        assertThat(halfCircle.startAngleDegrees).isWithin(1e-2f).of(0f)
        assertThat(halfCircle.sweepAngleDegrees).isWithin(1e-2f).of(-180f)

        // Wrap cleanly across 2π: Figma CW 350°..440° -> 10°..100° (both 90° CW sweep)
        // Midpoint should cross 0°/360° (VectorArc start = 0°, sweep = -90°), not spin 340°.
        val wrapTl = customTimeline {
            keyframes.add(
                customKeyframe {
                    fraction = 0f
                    value = customKeyframeValue {
                        arc = arcDataValue {
                            startingAngle = Math.toRadians(350.0).toFloat()
                            endingAngle = Math.toRadians(440.0).toFloat()
                            innerRadius = 0.6f
                        }
                    }
                }
            )
            keyframes.add(
                customKeyframe {
                    fraction = 1f
                    value = customKeyframeValue {
                        arc = arcDataValue {
                            startingAngle = Math.toRadians(10.0).toFloat()
                            endingAngle = Math.toRadians(100.0).toFloat()
                            innerRadius = 0.6f
                        }
                    }
                }
            )
        }
        val wrapMid = evaluateArcTimeline(wrapTl, baseArc, baseArc, baseArc, 0.5f)
        assertThat(wrapMid.startAngleDegrees).isWithin(1e-2f).of(0f)
        assertThat(wrapMid.sweepAngleDegrees).isWithin(1e-2f).of(-90f)
    }

    @Test
    fun rotationTimeline_wrapsShortestPathAcross180AndPreservesExplicitMultiTurn() {
        val fromNode =
            makeContainerNode(
                id = "rot1",
                shape = viewShape { rect = box {} },
                style =
                    viewStyle {
                        nodeStyle = nodeStyle {
                            transform = Matrix().apply { rotateZ(-170f) }.toLayoutTransform()
                        }
                    },
            )
        val toNode =
            makeContainerNode(
                id = "rot2",
                shape = viewShape { rect = box {} },
                style =
                    viewStyle {
                        nodeStyle = nodeStyle {
                            transform = Matrix().apply { rotateZ(170f) }.toLayoutTransform()
                        }
                    },
            )
        val target = makeContainerNode(id = "rot2", shape = viewShape { rect = box {} })

        // Empty-keyframe rotation timeline with target easing: from 170° -> -170° takes +20° path.
        val emptyRotTl = customTimeline {}
        val layoutAnim =
            SquooshAnimatedLayout(
                target,
                fromNode,
                toNode,
                DEFAULT_TRANSITION,
                mapOf(TimelineKeys.ROTATION to emptyRotTl),
            )
        layoutAnim.apply(0.5f, 0.5f)
        assertThat(abs(target.style.nodeStyle.transform.decompose(1f).angle))
            .isWithin(1e-2f)
            .of(180f)

        // Explicit keyframe exceeding ±180° preserves multi-turn linear interpolation.
        val multiTurnTl = customTimeline {
            keyframes.add(
                customKeyframe {
                    fraction = 0.5f
                    value = customKeyframeValue { scalar = 360f }
                }
            )
        }
        val midMulti = evaluateRotationTimeline(multiTurnTl, 0f, 720f, 0.25f, shortestPath = true)
        assertThat(midMulti).isWithin(1e-2f).of(180f)
    }

    @Test
    fun customTimelineSegment_respectsExplicitBoundaryKeyframesAt0And1() {
        val tl = customTimeline {
            keyframes.add(
                customKeyframe {
                    fraction = 0f
                    value = customKeyframeValue { scalar = 10f }
                }
            )
            keyframes.add(
                customKeyframe {
                    fraction = 1f
                    value = customKeyframeValue { scalar = 90f }
                }
            )
        }
        assertThat(evaluateScalarTimeline(tl, 0f, 100f, 0f)).isWithin(1e-4f).of(10f)
        assertThat(evaluateScalarTimeline(tl, 0f, 100f, -0.5f)).isWithin(1e-4f).of(10f)
        assertThat(evaluateScalarTimeline(tl, 0f, 100f, 1f)).isWithin(1e-4f).of(90f)
        assertThat(evaluateScalarTimeline(tl, 0f, 100f, 1.5f)).isWithin(1e-4f).of(90f)
        assertThat(evaluateScalarTimeline(tl, 0f, 100f, 0.5f)).isWithin(1e-4f).of(50f)
    }

    @Test
    fun solidLayerTimeline_derivesMissingEndpointRgbWithZeroAlphaAndInterpolatesOpacity() {
        val fromNode = makeContainerNode(id = "f1", shape = viewShape { rect = box {} })
        val toNode =
            makeContainerNode(
                id = "f2",
                shape = viewShape { rect = box {} },
                style =
                    viewStyle {
                        nodeStyle = nodeStyle {
                            backgrounds.add(
                                background {
                                    solid = colorOrVar {
                                        color = color {
                                            r = 200
                                            g = 100
                                            b = 50
                                            a = 200
                                        }
                                    }
                                    opacity = 0.5f
                                }
                            )
                        }
                    },
            )
        val target = makeContainerNode(id = "f2", shape = viewShape { rect = box {} })
        val styleAnim =
            SquooshAnimatedStyle(
                target,
                fromNode,
                toNode,
                variableState,
                DEFAULT_TRANSITION,
                mapOf(TimelineKeys.layerSolid(TimelineKeys.FILLS, 0) to customTimeline {}),
            )
        styleAnim.apply(0.5f, 0.5f)
        val bg = target.style.nodeStyle.getBackgrounds(0)
        assertThat(bg.solid.color.r).isEqualTo(200)
        assertThat(bg.solid.color.g).isEqualTo(100)
        assertThat(bg.solid.color.b).isEqualTo(50)
        assertThat(bg.solid.color.a).isEqualTo(100)
        assertThat(bg.opacity).isWithin(1e-4f).of(0.5f)
    }

    @Test
    fun mergeRecursive_scopesPrefixedChildTimelinesAndPreventsParentBareKeyLeakage() {
        val rootFrom =
            makeContainerNode(
                id = "root",
                shape = viewShape { rect = box {} },
                style = viewStyle { nodeStyle = nodeStyle { opacity = 0f } },
            )
        val cardFrom =
            makeContainerNode(
                id = "card-from",
                shape = viewShape { rect = box {} },
                style = viewStyle { nodeStyle = nodeStyle { opacity = 0f } },
            )
        cardFrom.view = cardFrom.view.toBuilder().setName("Card").build()
        val labelFrom =
            makeContainerNode(
                id = "label-from",
                shape = viewShape { rect = box {} },
                style = viewStyle { nodeStyle = nodeStyle { opacity = 0f } },
            )
        labelFrom.view = labelFrom.view.toBuilder().setName("Label").build()
        rootFrom.firstChild = cardFrom
        cardFrom.nextSibling = labelFrom

        val rootOverride = animationOverride {
            custom = animationSpec {
                customKeyframeData["opacity"] = customTimeline {
                    keyframes.add(
                        customKeyframe {
                            fraction = 0.5f
                            value = customKeyframeValue { scalar = 0.25f }
                        }
                    )
                }
                customKeyframeData["Card-opacity"] = customTimeline {
                    keyframes.add(
                        customKeyframe {
                            fraction = 0.5f
                            value = customKeyframeValue { scalar = 0.85f }
                        }
                    )
                }
                customKeyframeData["Card-boxShadow-custom-1"] = customTimeline {
                    keyframes.add(
                        customKeyframe {
                            fraction = 0.5f
                            value = customKeyframeValue {
                                shadows = shadowListValue {
                                    shadows.add(
                                        shadowValue {
                                            offsetX = 4f
                                            offsetY = 6f
                                            blurRadius = 14f
                                            spreadRadius = 2f
                                            color = rgbaValue {
                                                r = 10
                                                g = 20
                                                b = 30
                                                a = 200
                                            }
                                        }
                                    )
                                }
                            }
                        }
                    )
                }
            }
        }

        val rootTo =
            makeContainerNode(
                id = "root",
                shape = viewShape { rect = box {} },
                style =
                    viewStyle {
                        nodeStyle = nodeStyle {
                            opacity = 1f
                            animationOverride = rootOverride
                        }
                    },
            )
        val cardTo =
            makeContainerNode(
                id = "card-to",
                shape = viewShape { rect = box {} },
                style = viewStyle { nodeStyle = nodeStyle { opacity = 1f } },
            )
        cardTo.view = cardTo.view.toBuilder().setName("Card").build()
        val labelTo =
            makeContainerNode(
                id = "label-to",
                shape = viewShape { rect = box {} },
                style = viewStyle { nodeStyle = nodeStyle { opacity = 1f } },
            )
        labelTo.view = labelTo.view.toBuilder().setName("Label").build()
        rootTo.firstChild = cardTo
        cardTo.nextSibling = labelTo

        val req =
            SquooshAnimationRequest(
                toNodeId = "root",
                fromNodeId = "root",
                animationId = 1,
                interruptedId = null,
                transition = DEFAULT_TRANSITION,
                action = null,
                variant = null,
            )
        val mergedRoot =
            createMergedAnimationTree(
                from = rootFrom,
                to = rootTo,
                requestedAnimations = hashMapOf("root" to req),
                customVariantTransition = null,
                variableState = variableState,
            )
        req.animationControl!!.apply(0.5f)

        // Root directly owns the AnimationOverride -> bare "opacity" resolves to 0.25f.
        assertThat(mergedRoot.style.nodeStyle.opacity).isWithin(1e-4f).of(0.25f)

        // Child "Card" resolves prefixed "Card-opacity" (0.85f) and "Card-boxShadow-custom-1".
        val mergedCard = mergedRoot.firstChild!!
        assertThat(mergedCard.view.name).isEqualTo("Card")
        assertThat(mergedCard.style.nodeStyle.opacity).isWithin(1e-4f).of(0.85f)
        assertThat(mergedCard.style.nodeStyle.boxShadowsList).hasSize(1)
        assertThat(mergedCard.style.nodeStyle.boxShadowsList[0].outset.blurRadius)
            .isWithin(1e-4f)
            .of(14f)

        // Child "Label" has no matching prefix -> parent bare "opacity" MUST NOT leak (uses
        // linear midpoint 0.5f, not 0.25f).
        val mergedLabel = mergedCard.nextSibling!!
        assertThat(mergedLabel.view.name).isEqualTo("Label")
        assertThat(mergedLabel.style.nodeStyle.opacity).isWithin(1e-4f).of(0.5f)
    }

    @Test
    fun customTimelines_normalizeMixedVariantSegmentsIndependently() {
        // 1. Radii <-> Scalar
        val mixedRadiiTl = customTimeline {
            keyframes.add(
                customKeyframe {
                    fraction = 0f
                    value = customKeyframeValue {
                        radii = cornerRadiiValue {
                            topLeft = 0f
                            topRight = 10f
                            bottomRight = 20f
                            bottomLeft = 30f
                        }
                    }
                }
            )
            keyframes.add(
                customKeyframe {
                    fraction = 1f
                    value = customKeyframeValue { scalar = 40f }
                }
            )
        }
        val midRadii =
            evaluateCornerRadiiTimeline(
                mixedRadiiTl,
                floatArrayOf(0f, 0f, 0f, 0f),
                floatArrayOf(0f, 0f, 0f, 0f),
                0.5f,
            )
        assertThat(midRadii[0]).isWithin(1e-4f).of(20f)
        assertThat(midRadii[1]).isWithin(1e-4f).of(25f)
        assertThat(midRadii[2]).isWithin(1e-4f).of(30f)
        assertThat(midRadii[3]).isWithin(1e-4f).of(35f)

        // 2. StrokeWeights <-> Scalar
        val mixedStrokeTl = customTimeline {
            keyframes.add(
                customKeyframe {
                    fraction = 0f
                    value = customKeyframeValue { scalar = 2f }
                }
            )
            keyframes.add(
                customKeyframe {
                    fraction = 1f
                    value = customKeyframeValue {
                        strokeWeights = strokeWeightsValue {
                            top = 6f
                            right = 10f
                            bottom = 14f
                            left = 18f
                        }
                    }
                }
            )
        }
        val zeroW = strokeWeight { uniform = 0f }
        val midStroke = evaluateStrokeWeightsTimeline(mixedStrokeTl, zeroW, zeroW, 0.5f)
        assertThat(midStroke.hasIndividual()).isTrue()
        assertThat(midStroke.individual.top).isWithin(1e-4f).of(4f)
        assertThat(midStroke.individual.right).isWithin(1e-4f).of(6f)
        assertThat(midStroke.individual.bottom).isWithin(1e-4f).of(8f)
        assertThat(midStroke.individual.left).isWithin(1e-4f).of(10f)

        // 3. Gradient <-> Color
        val mixedGradTl = customTimeline {
            keyframes.add(
                customKeyframe {
                    fraction = 0f
                    value = customKeyframeValue {
                        color = rgbaValue {
                            r = 200
                            g = 0
                            b = 0
                            a = 255
                        }
                    }
                }
            )
            keyframes.add(
                customKeyframe {
                    fraction = 1f
                    value = customKeyframeValue {
                        gradient = gradientValue {
                            stops.add(
                                gradientStopValue {
                                    position = 0f
                                    color = rgbaValue {
                                        r = 0
                                        g = 0
                                        b = 200
                                        a = 255
                                    }
                                }
                            )
                            stops.add(
                                gradientStopValue {
                                    position = 0.5f
                                    color = rgbaValue {
                                        r = 0
                                        g = 200
                                        b = 0
                                        a = 255
                                    }
                                }
                            )
                            stops.add(
                                gradientStopValue {
                                    position = 1f
                                    color = rgbaValue {
                                        r = 0
                                        g = 0
                                        b = 200
                                        a = 255
                                    }
                                }
                            )
                        }
                    }
                }
            )
        }
        val gradTemplate = background {
            linearGradient = linearGradient {
                startX = 0f
                startY = 0f
                endX = 1f
                endY = 0f
            }
        }
        val midGrad =
            evaluateGradientTimeline(
                mixedGradTl,
                gradTemplate,
                gradTemplate,
                0.5f,
                0.5f,
                variableState,
            )!!
        assertThat(midGrad.hasLinearGradient()).isTrue()
        assertThat(midGrad.linearGradient.colorStopsCount).isEqualTo(3)
        assertThat(midGrad.linearGradient.getColorStops(0).color.color.r).isEqualTo(100)
        assertThat(midGrad.linearGradient.getColorStops(0).color.color.b).isEqualTo(100)
        assertThat(midGrad.linearGradient.getColorStops(1).color.color.r).isEqualTo(100)
        assertThat(midGrad.linearGradient.getColorStops(1).color.color.g).isEqualTo(100)
    }

    @Test
    fun rotationTimeline_exact180DegreeBoundaryInterpolatesPositively() {
        val emptyTl = customTimeline {}
        val mid = evaluateRotationTimeline(emptyTl, 0f, 180f, 0.5f, shortestPath = true)
        assertThat(mid).isWithin(1e-3f).of(90f)
    }

    @Test
    fun imageTransformInterpolator_preservesNonUniformScaleAcrossRotation() {
        // S(2, 1) -> R(90°) * S(2, 1): column 0 = (m11, m21), column 1 = (m12, m22)
        val scaleOnly = affineTransform {
            m11 = 2f
            m12 = 0f
            m21 = 0f
            m22 = 1f
            m31 = 0f
            m32 = 0f
        }
        val rotatedScale = affineTransform {
            m11 = 0f
            m12 = -1f
            m21 = 2f
            m22 = 0f
            m31 = 0f
            m32 = 0f
        }
        val mid = interpolateImageTransform(scaleOnly, rotatedScale, 0.5f)!!
        val scaleX = hypot(mid.m11, mid.m21)
        val scaleY = hypot(mid.m12, mid.m22)
        assertThat(scaleX).isWithin(1e-3f).of(2f)
        assertThat(scaleY).isWithin(1e-3f).of(1f)
    }

    @Test
    fun customTimeline_repeatAndLoopForeverAdvancePerCycleRawProgress() {
        val opacityTimeline = customTimeline {
            keyframes.add(
                customKeyframe {
                    fraction = 0.5f
                    value = customKeyframeValue { scalar = 0.8f }
                }
            )
        }

        // 1. LOOP_FOREVER: 100ms single cycle must cycle rawProgress [0, 1] on every iteration
        val loopOverride = animationOverride {
            custom = animationSpec {
                animation = animations {
                    smooth = smoothAnimation {
                        duration = Duration.newBuilder().setNanos(100_000_000).build()
                        easing = easing { linear = Empty.getDefaultInstance() }
                        repeatType = repeatType { loopForever = Empty.getDefaultInstance() }
                    }
                }
                customKeyframeData["opacity"] = opacityTimeline
            }
        }
        val resolvedLoop =
            VariantTransitionResolver.resolveNodeOverride(loopOverride, "A", "B")
                as ResolvedNodeOverride.Animate
        val loopTransition = resolvedLoop.transition!!
        val fromNode =
            makeContainerNode(
                id = "loop-from",
                shape = viewShape { rect = box {} },
                style = viewStyle { nodeStyle = nodeStyle { opacity = 0f } },
            )
        val toNode =
            makeContainerNode(
                id = "loop-to",
                shape = viewShape { rect = box {} },
                style = viewStyle { nodeStyle = nodeStyle { opacity = 1f } },
            )
        val loopTarget = makeContainerNode(id = "loop-to", shape = viewShape { rect = box {} })
        val loopAnim =
            SquooshAnimatedLayout(
                loopTarget,
                fromNode,
                toNode,
                loopTransition,
                resolvedLoop.timelines,
            )

        // Cycle 1 midpoint (50ms)
        loopAnim.updateValuesFromNanos(50_000_000L)
        assertThat(loopAnim.nextRawProgress).isWithin(1e-4f).of(0.5f)
        loopAnim.apply(loopAnim.nextFrameValue!!, loopAnim.nextRawProgress!!)
        assertThat(loopTarget.style.nodeStyle.opacity).isWithin(1e-4f).of(0.8f)

        // Cycle 2 start (100ms) -> restarts at 0
        loopAnim.updateValuesFromNanos(100_000_000L)
        assertThat(loopAnim.nextRawProgress).isWithin(1e-4f).of(0f)

        // Cycle 2 midpoint (150ms) & Cycle 3 midpoint (250ms) -> both hit 0.5f / 0.8f
        loopAnim.updateValuesFromNanos(150_000_000L)
        assertThat(loopAnim.nextRawProgress).isWithin(1e-4f).of(0.5f)
        loopAnim.apply(loopAnim.nextFrameValue!!, loopAnim.nextRawProgress!!)
        assertThat(loopTarget.style.nodeStyle.opacity).isWithin(1e-4f).of(0.8f)

        loopAnim.updateValuesFromNanos(250_000_000L)
        assertThat(loopAnim.nextRawProgress).isWithin(1e-4f).of(0.5f)

        // 2. REPEAT(3): 100ms per cycle -> cycles [0, 1] 3 times, then clamps to 1f at >= 300ms
        val repeatOverride = animationOverride {
            custom = animationSpec {
                animation = animations {
                    smooth = smoothAnimation {
                        duration = Duration.newBuilder().setNanos(100_000_000).build()
                        easing = easing { linear = Empty.getDefaultInstance() }
                        repeatType = repeatType { repeat = 3 }
                    }
                }
                customKeyframeData["opacity"] = opacityTimeline
            }
        }
        val resolvedRepeat =
            VariantTransitionResolver.resolveNodeOverride(repeatOverride, "A", "B")
                as ResolvedNodeOverride.Animate
        val repeatTransition = resolvedRepeat.transition!!
        val repeatTarget = makeContainerNode(id = "rep-to", shape = viewShape { rect = box {} })
        val repeatAnim =
            SquooshAnimatedLayout(
                repeatTarget,
                fromNode,
                toNode,
                repeatTransition,
                resolvedRepeat.timelines,
            )

        repeatAnim.updateValuesFromNanos(50_000_000L)
        assertThat(repeatAnim.nextRawProgress).isWithin(1e-4f).of(0.5f)
        repeatAnim.updateValuesFromNanos(150_000_000L)
        assertThat(repeatAnim.nextRawProgress).isWithin(1e-4f).of(0.5f)
        repeatAnim.updateValuesFromNanos(250_000_000L)
        assertThat(repeatAnim.nextRawProgress).isWithin(1e-4f).of(0.5f)
        repeatAnim.updateValuesFromNanos(300_000_000L)
        assertThat(repeatAnim.nextRawProgress).isWithin(1e-4f).of(1f)
        repeatAnim.updateValuesFromNanos(400_000_000L)
        assertThat(repeatAnim.nextRawProgress).isWithin(1e-4f).of(1f)
    }

    @Test
    fun animatedTypography_preservesUnsetFontWeightAndFontSize() {
        val baseStyle =
            TextStyle(fontSize = 20.sp, fontWeight = ComposeFontWeight(400), letterSpacing = 1.sp)
        val shadowProto = textShadow {
            blurRadius = 6f
            offsetX = 2f
            offsetY = 3f
            color = colorOrVar {
                color = color {
                    r = 10
                    g = 20
                    b = 30
                    a = 200
                }
            }
        }

        // Animating only textShadow preserves baseStyle.fontWeight (400) and fontSize (20.sp).
        val shadowOnly =
            baseStyle.withAnimatedTypography(
                fontSizeSp = null,
                fontWeight = null,
                letterSpacingSp = null,
                textShadow = shadowProto,
                updateShadow = true,
                density = 2f,
                variableState = variableState,
            )
        assertThat(shadowOnly.fontWeight).isEqualTo(ComposeFontWeight(400))
        assertThat(shadowOnly.fontSize).isEqualTo(20.sp)
        assertThat(shadowOnly.letterSpacing).isEqualTo(1.sp)
        assertThat(shadowOnly.shadow).isNotNull()

        // Animating only letterSpacing preserves baseStyle.fontWeight (400), fontSize (20.sp),
        // and existing shadow.
        val spacingOnly =
            shadowOnly.withAnimatedTypography(
                fontSizeSp = null,
                fontWeight = null,
                letterSpacingSp = 4f,
                textShadow = null,
                updateShadow = false,
                density = 2f,
                variableState = variableState,
            )
        assertThat(spacingOnly.fontWeight).isEqualTo(ComposeFontWeight(400))
        assertThat(spacingOnly.fontSize).isEqualTo(20.sp)
        assertThat(spacingOnly.letterSpacing).isEqualTo(4.sp)
        assertThat(spacingOnly.shadow).isEqualTo(shadowOnly.shadow)

        // SquooshAnimatedTextStyle animating only letterSpacing does not clobber unset proto
        // fontSize/fontWeight fields.
        val fromStyle = viewStyle { nodeStyle = nodeStyle { letterSpacing = 0f } }
        val toStyle = viewStyle { nodeStyle = nodeStyle { letterSpacing = 4f } }
        val fromView = view {
            id = "ts1"
            name = "lbl"
            style = fromStyle
            data = viewData { text = text { content = "Hi" } }
        }
        val toView = view {
            id = "ts2"
            name = "lbl"
            style = toStyle
            data = viewData { text = text { content = "Hi" } }
        }
        val fromNode = SquooshResolvedNode(fromView, fromStyle, 1, null, "ts1")
        val toNode = SquooshResolvedNode(toView, toStyle, 2, null, "ts2")
        val target = SquooshResolvedNode(toView, toStyle, 2, null, "ts2")
        val textAnim =
            SquooshAnimatedTextStyle(target, fromNode, toNode, variableState, DEFAULT_TRANSITION)
        textAnim.apply(0.5f, 0.5f)
        assertThat(target.style.nodeStyle.letterSpacing).isWithin(1e-4f).of(2f)
        assertThat(target.style.nodeStyle.hasFontSize()).isFalse()
        assertThat(target.style.nodeStyle.hasFontWeight()).isFalse()
    }

    @Test
    fun gradientStopsTimelineKey_normalizedAndEvaluatedAtRuntime() {
        val gradTl = customTimeline {
            keyframes.add(
                customKeyframe {
                    fraction = 0.5f
                    value = customKeyframeValue {
                        gradient = gradientValue {
                            stops.add(
                                gradientStopValue {
                                    position = 0f
                                    color = rgbaValue {
                                        r = 12
                                        g = 240
                                        b = 34
                                        a = 255
                                    }
                                }
                            )
                            stops.add(
                                gradientStopValue {
                                    position = 1f
                                    color = rgbaValue {
                                        r = 56
                                        g = 78
                                        b = 200
                                        a = 255
                                    }
                                }
                            )
                        }
                    }
                }
            )
        }

        val extracted =
            extractNodeTimelines(
                timelines =
                    mapOf(
                        "fills.0.gradient.stops" to gradTl,
                        "Card-strokes.1.gradient.stops-custom-1" to gradTl,
                    ),
                toName = "Card",
                fromName = null,
                includeBareKeys = true,
            )
        assertThat(extracted).containsKey("fills.0.gradient")
        assertThat(extracted).containsKey("strokes.1.gradient")

        val gradBg = background {
            linearGradient = linearGradient {
                startX = 0f
                startY = 0f
                endX = 1f
                endY = 0f
            }
            opacity = 1f
        }
        val fromNode =
            makeContainerNode(
                id = "g1",
                shape = viewShape { rect = box {} },
                style = viewStyle { nodeStyle = nodeStyle { backgrounds.add(gradBg) } },
            )
        val toNode =
            makeContainerNode(
                id = "g2",
                shape = viewShape { rect = box {} },
                style = viewStyle { nodeStyle = nodeStyle { backgrounds.add(gradBg) } },
            )
        val target = makeContainerNode(id = "g2", shape = viewShape { rect = box {} })
        val styleAnim =
            SquooshAnimatedStyle(
                target,
                fromNode,
                toNode,
                variableState,
                DEFAULT_TRANSITION,
                mapOf("fills.0.gradient.stops" to gradTl),
            )
        styleAnim.apply(0.5f, 0.5f)
        val evaluated = target.style.nodeStyle.getBackgrounds(0)
        assertThat(evaluated.hasLinearGradient()).isTrue()
        assertThat(evaluated.linearGradient.getColorStops(0).color.color.g).isEqualTo(240)
        assertThat(evaluated.linearGradient.getColorStops(1).color.color.b).isEqualTo(200)
    }

    @Test
    fun textShadowTimeline_preservesCounterpartOnNullEndpointAndRespectsBoundaries() {
        val ts = textShadow {
            blurRadius = 8f
            offsetX = 4f
            offsetY = 6f
            color = colorOrVar {
                color = color {
                    r = 200
                    g = 100
                    b = 50
                    a = 200
                }
            }
        }
        val emptyTl = customTimeline {}

        // Null start -> shadow end: returns null at 0, preserves offset & RGB at 0.5
        assertThat(evaluateTextShadowTimeline(emptyTl, null, ts, 0f, variableState)).isNull()
        val midIn = evaluateTextShadowTimeline(emptyTl, null, ts, 0.5f, variableState)!!
        assertThat(midIn.offsetX).isWithin(1e-4f).of(4f)
        assertThat(midIn.offsetY).isWithin(1e-4f).of(6f)
        assertThat(midIn.blurRadius).isWithin(1e-4f).of(4f)
        assertThat(midIn.color.color.r).isEqualTo(200)
        assertThat(midIn.color.color.g).isEqualTo(100)
        assertThat(midIn.color.color.b).isEqualTo(50)
        assertThat(midIn.color.color.a).isEqualTo(100)

        // Shadow start -> null end: returns null at 1, preserves offset & RGB at 0.5
        assertThat(evaluateTextShadowTimeline(emptyTl, ts, null, 1f, variableState)).isNull()
        val midOut = evaluateTextShadowTimeline(emptyTl, ts, null, 0.5f, variableState)!!
        assertThat(midOut.offsetX).isWithin(1e-4f).of(4f)
        assertThat(midOut.offsetY).isWithin(1e-4f).of(6f)
        assertThat(midOut.color.color.r).isEqualTo(200)
        assertThat(midOut.color.color.a).isEqualTo(100)

        // Explicit boundary keyframe at 0 overrides null start
        val explicitZeroTl = customTimeline {
            keyframes.add(
                customKeyframe {
                    fraction = 0f
                    value = customKeyframeValue {
                        shadow = shadowValue {
                            offsetX = 1f
                            offsetY = 2f
                            blurRadius = 3f
                            color = rgbaValue {
                                r = 10
                                g = 20
                                b = 30
                                a = 255
                            }
                        }
                    }
                }
            )
        }
        val atZero = evaluateTextShadowTimeline(explicitZeroTl, null, ts, 0f, variableState)!!
        assertThat(atZero.blurRadius).isWithin(1e-4f).of(3f)
        assertThat(atZero.color.color.a).isEqualTo(255)
    }

    @Test
    fun mergeRecursive_preservesRootTimelinesAcrossIntermediateNodeOverride() {
        fun scalarAtMid(v: Float) = customTimeline {
            keyframes.add(
                customKeyframe {
                    fraction = 0.5f
                    value = customKeyframeValue { scalar = v }
                }
            )
        }

        val rootFrom =
            makeContainerNode(
                id = "root",
                shape = viewShape { rect = box {} },
                style = viewStyle { nodeStyle = nodeStyle { opacity = 0f } },
            )
        val cardFrom =
            makeContainerNode(
                id = "c-from",
                shape = viewShape { rect = box {} },
                style = viewStyle { nodeStyle = nodeStyle { opacity = 0f } },
            )
        cardFrom.view = cardFrom.view.toBuilder().setName("Card").build()
        val badgeFrom =
            makeContainerNode(
                id = "b-from",
                shape = viewShape { rect = box {} },
                style = viewStyle { nodeStyle = nodeStyle { opacity = 0f } },
            )
        badgeFrom.view = badgeFrom.view.toBuilder().setName("Badge").build()
        val dotFrom =
            makeContainerNode(
                id = "d-from",
                shape = viewShape { rect = box {} },
                style = viewStyle { nodeStyle = nodeStyle { opacity = 0f } },
            )
        dotFrom.view = dotFrom.view.toBuilder().setName("Dot").build()
        val plainFrom =
            makeContainerNode(
                id = "p-from",
                shape = viewShape { rect = box {} },
                style = viewStyle { nodeStyle = nodeStyle { opacity = 0f } },
            )
        plainFrom.view = plainFrom.view.toBuilder().setName("Plain").build()
        val timingCardFrom =
            makeContainerNode(
                id = "tc-from",
                shape = viewShape { rect = box {} },
                style = viewStyle { nodeStyle = nodeStyle { opacity = 0f } },
            )
        timingCardFrom.view = timingCardFrom.view.toBuilder().setName("TimingCard").build()
        val timingChildFrom =
            makeContainerNode(
                id = "tch-from",
                shape = viewShape { rect = box {} },
                style = viewStyle { nodeStyle = nodeStyle { opacity = 0f } },
            )
        timingChildFrom.view = timingChildFrom.view.toBuilder().setName("TimingChild").build()

        cardFrom.firstChild = badgeFrom
        badgeFrom.nextSibling = dotFrom
        dotFrom.nextSibling = plainFrom
        timingCardFrom.firstChild = timingChildFrom
        rootFrom.firstChild = cardFrom
        cardFrom.nextSibling = timingCardFrom

        val rootOverride = animationOverride {
            custom = animationSpec {
                customKeyframeData["opacity"] = scalarAtMid(0.2f)
                customKeyframeData["Badge-opacity"] = scalarAtMid(0.85f)
                customKeyframeData["Dot-opacity"] = scalarAtMid(0.75f)
                customKeyframeData["TimingChild-opacity"] = scalarAtMid(0.92f)
            }
        }
        val cardOverride = animationOverride {
            custom = animationSpec {
                animation = animations {
                    smooth = smoothAnimation {
                        duration = Duration.newBuilder().setNanos(200_000_000).build()
                        easing = easing { linear = Empty.getDefaultInstance() }
                    }
                }
                customKeyframeData["opacity"] = scalarAtMid(0.35f)
                customKeyframeData["Dot-opacity"] = scalarAtMid(0.6f)
            }
        }
        val timingOnlyOverride = animationOverride {
            custom = animationSpec {
                animation = animations {
                    smooth = smoothAnimation {
                        duration = Duration.newBuilder().setNanos(300_000_000).build()
                        easing = easing { linear = Empty.getDefaultInstance() }
                    }
                }
            }
        }

        val rootTo =
            makeContainerNode(
                id = "root",
                shape = viewShape { rect = box {} },
                style =
                    viewStyle {
                        nodeStyle = nodeStyle {
                            opacity = 1f
                            animationOverride = rootOverride
                        }
                    },
            )
        val cardTo =
            makeContainerNode(
                id = "c-to",
                shape = viewShape { rect = box {} },
                style =
                    viewStyle {
                        nodeStyle = nodeStyle {
                            opacity = 1f
                            animationOverride = cardOverride
                        }
                    },
            )
        cardTo.view = cardTo.view.toBuilder().setName("Card").build()
        val badgeTo =
            makeContainerNode(
                id = "b-to",
                shape = viewShape { rect = box {} },
                style = viewStyle { nodeStyle = nodeStyle { opacity = 1f } },
            )
        badgeTo.view = badgeTo.view.toBuilder().setName("Badge").build()
        val dotTo =
            makeContainerNode(
                id = "d-to",
                shape = viewShape { rect = box {} },
                style = viewStyle { nodeStyle = nodeStyle { opacity = 1f } },
            )
        dotTo.view = dotTo.view.toBuilder().setName("Dot").build()
        val plainTo =
            makeContainerNode(
                id = "p-to",
                shape = viewShape { rect = box {} },
                style = viewStyle { nodeStyle = nodeStyle { opacity = 1f } },
            )
        plainTo.view = plainTo.view.toBuilder().setName("Plain").build()
        val timingCardTo =
            makeContainerNode(
                id = "tc-to",
                shape = viewShape { rect = box {} },
                style =
                    viewStyle {
                        nodeStyle = nodeStyle {
                            opacity = 1f
                            animationOverride = timingOnlyOverride
                        }
                    },
            )
        timingCardTo.view = timingCardTo.view.toBuilder().setName("TimingCard").build()
        val timingChildTo =
            makeContainerNode(
                id = "tch-to",
                shape = viewShape { rect = box {} },
                style = viewStyle { nodeStyle = nodeStyle { opacity = 1f } },
            )
        timingChildTo.view = timingChildTo.view.toBuilder().setName("TimingChild").build()

        cardTo.firstChild = badgeTo
        badgeTo.nextSibling = dotTo
        dotTo.nextSibling = plainTo
        timingCardTo.firstChild = timingChildTo
        rootTo.firstChild = cardTo
        cardTo.nextSibling = timingCardTo

        val req =
            SquooshAnimationRequest(
                toNodeId = "root",
                fromNodeId = "root",
                animationId = 1,
                interruptedId = null,
                transition = DEFAULT_TRANSITION,
                action = null,
                variant = null,
            )
        val mergedRoot =
            createMergedAnimationTree(
                from = rootFrom,
                to = rootTo,
                requestedAnimations = hashMapOf("root" to req),
                customVariantTransition = null,
                variableState = variableState,
            )
        req.animationControl!!.apply(0.5f)

        val mergedCard = mergedRoot.firstChild!!
        val mergedBadge = mergedCard.firstChild!!
        val mergedDot = mergedBadge.nextSibling!!
        val mergedPlain = mergedDot.nextSibling!!
        val mergedTimingCard = mergedCard.nextSibling!!
        val mergedTimingChild = mergedTimingCard.firstChild!!

        assertThat(mergedRoot.style.nodeStyle.opacity).isWithin(1e-4f).of(0.2f)
        assertThat(mergedCard.style.nodeStyle.opacity).isWithin(1e-4f).of(0.35f)
        // Grandchild preserves root timeline across intermediate Animate override.
        assertThat(mergedBadge.style.nodeStyle.opacity).isWithin(1e-4f).of(0.85f)
        // Intermediate override wins over root on matching child-targeted key.
        assertThat(mergedDot.style.nodeStyle.opacity).isWithin(1e-4f).of(0.6f)
        // Bare key from intermediate Card does NOT leak to Plain grandchild.
        assertThat(mergedPlain.style.nodeStyle.opacity).isWithin(1e-4f).of(0.5f)
        // Timing-only intermediate override (empty timelines) preserves root timeline.
        assertThat(mergedTimingChild.style.nodeStyle.opacity).isWithin(1e-4f).of(0.92f)
    }

    @Test
    fun customTimeline_syncsRawProgressAndHoldWithPlaybackDirection() {
        val holdEasing = easing { hold = Empty.getDefaultInstance() }
        val holdTimeline = customTimeline {
            keyframes.add(
                customKeyframe {
                    fraction = 0.5f
                    value = customKeyframeValue { scalar = 0.6f }
                    easing = holdEasing
                }
            )
            targetEasing = holdEasing
        }
        val fromNode =
            makeContainerNode(
                id = "dir-from",
                shape = viewShape { rect = box {} },
                style = viewStyle { nodeStyle = nodeStyle { opacity = 0f } },
            )
        val toNode =
            makeContainerNode(
                id = "dir-to",
                shape = viewShape { rect = box {} },
                style = viewStyle { nodeStyle = nodeStyle { opacity = 1f } },
            )

        // 1. REVERSE with 50ms initial delay and 100ms duration
        val revOverride = animationOverride {
            custom = animationSpec {
                initialDelay = Duration.newBuilder().setNanos(50_000_000).build()
                animation = animations {
                    smooth = smoothAnimation {
                        duration = Duration.newBuilder().setNanos(100_000_000).build()
                        easing = easing { linear = Empty.getDefaultInstance() }
                        direction = Animationspec.PlaybackDirection.PLAYBACK_DIRECTION_REVERSE
                    }
                }
                customKeyframeData["opacity"] = holdTimeline
            }
        }
        val resolvedRev =
            VariantTransitionResolver.resolveNodeOverride(revOverride, "A", "B")
                as ResolvedNodeOverride.Animate
        val revTarget = makeContainerNode(id = "rev-to", shape = viewShape { rect = box {} })
        val revAnim =
            SquooshAnimatedLayout(
                revTarget,
                fromNode,
                toNode,
                resolvedRev.transition!!,
                resolvedRev.timelines,
            )

        // During delay (25ms < 50ms): REVERSE starts at boundary (1.0, isReverse=true).
        revAnim.updateValuesFromNanos(25_000_000L)
        assertThat(revAnim.nextRawProgress).isWithin(1e-4f).of(1f)
        assertThat(revAnim.nextIsReverse).isTrue()

        // 25ms into active REVERSE -> fraction 0.75, isReverse=true -> HOLD keeps endValue 1.0f.
        revAnim.updateValuesFromNanos(75_000_000L)
        assertThat(revAnim.nextRawProgress).isWithin(1e-4f).of(0.75f)
        assertThat(revAnim.nextIsReverse).isTrue()
        revAnim.apply(revAnim.nextFrameValue!!, revAnim.nextRawProgress!!)
        assertThat(revTarget.style.nodeStyle.opacity).isWithin(1e-4f).of(1f)

        // 75ms into active REVERSE -> fraction 0.25, isReverse=true -> HOLD keeps 0.6f.
        revAnim.updateValuesFromNanos(125_000_000L)
        assertThat(revAnim.nextRawProgress).isWithin(1e-4f).of(0.25f)
        assertThat(revAnim.nextIsReverse).isTrue()
        revAnim.apply(revAnim.nextFrameValue!!, revAnim.nextRawProgress!!)
        assertThat(revTarget.style.nodeStyle.opacity).isWithin(1e-4f).of(0.6f)

        // Settled (200ms) -> 0.0f, isReverse=true.
        revAnim.updateValuesFromNanos(200_000_000L)
        assertThat(revAnim.nextRawProgress).isWithin(1e-4f).of(0f)
        assertThat(revAnim.nextIsReverse).isTrue()
        revAnim.apply(revAnim.nextFrameValue!!, revAnim.nextRawProgress!!)
        assertThat(revTarget.style.nodeStyle.opacity).isWithin(1e-4f).of(0f)

        // 2. ALTERNATE with repeat=2 and 100ms duration
        val altOverride = animationOverride {
            custom = animationSpec {
                animation = animations {
                    smooth = smoothAnimation {
                        duration = Duration.newBuilder().setNanos(100_000_000).build()
                        easing = easing { linear = Empty.getDefaultInstance() }
                        repeatType = repeatType { repeat = 2 }
                        direction = Animationspec.PlaybackDirection.PLAYBACK_DIRECTION_ALTERNATE
                    }
                }
                customKeyframeData["opacity"] = holdTimeline
            }
        }
        val resolvedAlt =
            VariantTransitionResolver.resolveNodeOverride(altOverride, "A", "B")
                as ResolvedNodeOverride.Animate
        val altTarget = makeContainerNode(id = "alt-to", shape = viewShape { rect = box {} })
        val altAnim =
            SquooshAnimatedLayout(
                altTarget,
                fromNode,
                toNode,
                resolvedAlt.transition!!,
                resolvedAlt.timelines,
            )

        // Cycle 0 forward at 25ms -> fraction 0.25, isReverse=false -> HOLD keeps 0.0f.
        altAnim.updateValuesFromNanos(25_000_000L)
        assertThat(altAnim.nextRawProgress).isWithin(1e-4f).of(0.25f)
        assertThat(altAnim.nextIsReverse).isFalse()
        altAnim.apply(altAnim.nextFrameValue!!, altAnim.nextRawProgress!!)
        assertThat(altTarget.style.nodeStyle.opacity).isWithin(1e-4f).of(0f)

        // Cycle 1 reverse at 175ms -> fraction 0.25, isReverse=true -> HOLD keeps 0.6f.
        altAnim.updateValuesFromNanos(175_000_000L)
        assertThat(altAnim.nextRawProgress).isWithin(1e-4f).of(0.25f)
        assertThat(altAnim.nextIsReverse).isTrue()
        altAnim.apply(altAnim.nextFrameValue!!, altAnim.nextRawProgress!!)
        assertThat(altTarget.style.nodeStyle.opacity).isWithin(1e-4f).of(0.6f)

        // Settled at 250ms (even repeat=2) -> returns to 0.0f, isReverse=true.
        altAnim.updateValuesFromNanos(250_000_000L)
        assertThat(altAnim.nextRawProgress).isWithin(1e-4f).of(0f)
        assertThat(altAnim.nextIsReverse).isTrue()

        // 3. Duplicate-fraction boundary matches forward [k0, k1) vs reverse (k0, k1].
        val dupTl = customTimeline {
            keyframes.add(
                customKeyframe {
                    fraction = 0.5f
                    value = customKeyframeValue { scalar = 0.2f }
                }
            )
            keyframes.add(
                customKeyframe {
                    fraction = 0.5f
                    value = customKeyframeValue { scalar = 0.8f }
                }
            )
        }
        assertThat(evaluateScalarTimeline(dupTl, 0f, 1f, 0.5f, isReverse = false))
            .isWithin(1e-4f)
            .of(0.8f)
        assertThat(evaluateScalarTimeline(dupTl, 0f, 1f, 0.5f, isReverse = true))
            .isWithin(1e-4f)
            .of(0.2f)
    }
}
