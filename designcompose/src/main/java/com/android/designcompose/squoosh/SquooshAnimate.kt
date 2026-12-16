/*
 * Copyright 2024 Google LLC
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

import android.util.Log
import androidx.compose.animation.core.AnimationVector1D
import androidx.compose.animation.core.TargetBasedAnimation
import androidx.compose.animation.core.VectorConverter
import androidx.compose.animation.core.snap
import androidx.compose.ui.geometry.Size
import com.android.designcompose.AnimatedAction
import com.android.designcompose.ShaderHelper
import com.android.designcompose.VariableState
import com.android.designcompose.decompose
import com.android.designcompose.definition.element.Background
import com.android.designcompose.definition.element.ShaderData
import com.android.designcompose.definition.element.ShaderUniformValue.ValueTypeCase
import com.android.designcompose.definition.element.Stroke
import com.android.designcompose.definition.element.StrokeWeightKt.individual
import com.android.designcompose.definition.element.ViewShape
import com.android.designcompose.definition.element.arcOrNull
import com.android.designcompose.definition.element.background
import com.android.designcompose.definition.element.copy
import com.android.designcompose.definition.element.floatColor
import com.android.designcompose.definition.element.floatVecValueOrNull
import com.android.designcompose.definition.element.fontWeight
import com.android.designcompose.definition.element.numOrVar
import com.android.designcompose.definition.element.shaderDataOrNull
import com.android.designcompose.definition.element.shaderUniformValue
import com.android.designcompose.definition.element.stroke
import com.android.designcompose.definition.element.strokeWeight
import com.android.designcompose.definition.element.transformOrNull
import com.android.designcompose.definition.element.viewShape
import com.android.designcompose.definition.plugin.MeterData
import com.android.designcompose.definition.view.NodeStyle
import com.android.designcompose.definition.view.View
import com.android.designcompose.definition.view.ViewStyle
import com.android.designcompose.definition.view.containerOrNull
import com.android.designcompose.definition.view.copy
import com.android.designcompose.definition.view.meterDataOrNull
import com.android.designcompose.definition.view.shaderDataOrNull
import com.android.designcompose.definition.view.shapeOrNull
import com.android.designcompose.definition.view.strokeOrNull
import com.android.designcompose.definition.view.textOrNull
import com.android.designcompose.definition.view.textShadowOrNull
import com.android.designcompose.definition.view.transformOrNull
import com.android.designcompose.definition.view.viewData
import com.android.designcompose.getValue
import com.android.designcompose.layout_interface.Layout
import com.android.designcompose.layout_interface.layout
import com.android.designcompose.toLayoutTransform
import com.android.designcompose.utils.fixedHeight
import com.android.designcompose.utils.fixedWidth
import com.android.designcompose.utils.protoVersionsFontColor
import com.google.protobuf.Empty
import designcompose.definition.animation.Animationspec
import designcompose.definition.animation.Animationspec.CustomTimeline
import designcompose.definition.animation.repeatType
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.roundToInt

// Squoosh animation design
//
// We take two trees -- two SquooshResolvedNodes -- and then build a "transition tree" which
// combines
// them, and also generates a list of "animated properties" (which are functions that take a value
// 0..1 and updates things in the transition tree to be somewhere in between).
//
// Initially I'm just going to support Smart Animate, because it's the hardest, but I'll do the
// others once Smart Animate is in shape.

internal abstract class SquooshAnimatedItem(
    val target: SquooshResolvedNode,
    private val itemTransition: AnimationTransition,
) {
    // The animation object that describes the easing and transition of this transition
    var animation: TargetBasedAnimation<Float, AnimationVector1D> =
        TargetBasedAnimation(
            animationSpec = itemTransition.animationSpec(),
            typeConverter = Float.VectorConverter,
            initialValue = 0f,
            targetValue = 1f,
        )
    // Number of milliseconds to delay before starting this animation
    private val delayMillis: Int = itemTransition.delayMillis()
    private val singleIterationDurationNanos: Long? =
        (itemTransition as? TimelineAwareTransition)?.singleIterationDurationNanos
    private val repeatCount: Int? = (itemTransition as? TimelineAwareTransition)?.repeatCount
    private val isLoopForever: Boolean =
        (itemTransition as? TimelineAwareTransition)?.isLoopForever ?: false
    private val playbackDirection: Animationspec.PlaybackDirection? =
        (itemTransition as? TimelineAwareTransition)?.playbackDirection
    private val effectiveRepeatType: Animationspec.RepeatType? =
        (itemTransition as? TimelineAwareTransition)?.repeatType
            ?: when {
                isLoopForever -> repeatType { loopForever = Empty.getDefaultInstance() }
                repeatCount != null && repeatCount != 1 -> repeatType { repeat = repeatCount }
                else -> null
            }
    // The next animation frame value to pass to apply()
    var nextFrameValue: Float? = null
    // Linear normalized progress in [0, 1] for CustomTimeline evaluation
    var nextRawProgress: Float? = null
    // Whether the current cycle sample is traversing in reverse (for HOLD/boundary handling)
    var nextIsReverse: Boolean = false

    fun overrideInitialValue(initialValue: Float) {
        animation =
            TargetBasedAnimation(
                animationSpec = itemTransition.animationSpec(),
                typeConverter = Float.VectorConverter,
                initialValue = initialValue,
                targetValue = 1f,
            )
    }

    // Given the current play time, calculate the next animation frame value to pass to apply()
    fun updateValuesFromNanos(playTimeNanos: Long) {
        val myPlayTimeNanos = myPlayTimeNanos(playTimeNanos)
        if (myPlayTimeNanos >= 0L) {
            nextFrameValue = animation.getValueFromNanos(myPlayTimeNanos)
            val (raw, isRev) = computeRawProgress(myPlayTimeNanos)
            nextRawProgress = raw
            nextIsReverse = isRev
        } else {
            nextFrameValue = animation.initialValue
            if (singleIterationDurationNanos != null) {
                val (boundary, isRev) = startBoundary(playbackDirection)
                nextRawProgress = boundary
                nextIsReverse = isRev
            } else {
                nextRawProgress = animation.initialValue
                nextIsReverse = false
            }
        }
    }

    private fun computeRawProgress(myPlayTimeNanos: Long): Pair<Float, Boolean> {
        val iterNanos = singleIterationDurationNanos
        if (iterNanos != null) {
            val sample =
                sampleTimelineClockNanos(
                    durationNanos = iterNanos,
                    delayNanos = 0L,
                    repeatType = effectiveRepeatType,
                    direction = playbackDirection,
                    elapsedNanos = myPlayTimeNanos,
                )
            return Pair(sample.fraction, sample.isReverse)
        }
        val totalNanos = animation.durationNanos
        val raw =
            if (totalNanos > 0L && totalNanos != Long.MAX_VALUE) {
                (myPlayTimeNanos.toDouble() / totalNanos.toDouble()).toFloat().coerceIn(0f, 1f)
            } else {
                1f
            }
        return Pair(raw, false)
    }

    // Return true if this animated item has finished
    fun isFinishedFromNanos(playTimeNanos: Long): Boolean {
        val myPlayTimeNanos = myPlayTimeNanos(playTimeNanos)
        return animation.isFinishedFromNanos(myPlayTimeNanos)
    }

    // Return the current play time of this animation, taking into account the initial delay
    private fun myPlayTimeNanos(playTimeNanos: Long): Long {
        return playTimeNanos - (delayMillis.toLong() * 1000000L)
    }

    fun updateLayout(
        value: Float,
        interpolatedWidth: Float,
        interpolatedHeight: Float,
        from: Layout,
        to: Layout,
    ) {
        target.overrideLayoutSize = true
        target.computedLayout = layout {
            order = 0
            width = interpolatedWidth
            height = interpolatedHeight
            left = to.left * value + from.left * (1f - value)
            top = to.top * value + from.top * (1f - value)
            contentWidth = to.contentWidth
            contentHeight = to.contentHeight
        }
    }

    fun apply(value: Float) = apply(value, value, nextIsReverse)

    fun apply(value: Float, rawProgress: Float) = apply(value, rawProgress, nextIsReverse)

    abstract fun apply(value: Float, rawProgress: Float, isReverse: Boolean)
}

internal class SquooshAnimatedFadeIn(target: SquooshResolvedNode, transition: AnimationTransition) :
    SquooshAnimatedItem(target, transition) {
    private val targetOpacity: Float =
        target.style.nodeStyle.takeIf { it.hasOpacity() }?.opacity ?: 1f

    override fun apply(value: Float, rawProgress: Float, isReverse: Boolean) {
        target.style = target.style.withNodeStyle { s -> s.opacity = value * targetOpacity }
    }
}

internal class SquooshAnimatedFadeOut(
    target: SquooshResolvedNode,
    transition: AnimationTransition,
) : SquooshAnimatedItem(target, transition) {
    private val targetOpacity: Float =
        target.style.nodeStyle.takeIf { it.hasOpacity() }?.opacity ?: 1f

    override fun apply(value: Float, rawProgress: Float, isReverse: Boolean) {
        target.style =
            target.style.withNodeStyle { s -> s.opacity = (1.0f - value) * targetOpacity }
    }
}

internal class SquooshAnimatedScale(
    target: SquooshResolvedNode,
    private val from: SquooshResolvedNode,
    private val to: SquooshResolvedNode,
    private val scaleFrom: Boolean,
    transition: AnimationTransition,
) : SquooshAnimatedItem(target, transition) {
    private val fromDecomposed = from.style.nodeStyle.transformOrNull.decompose(1F)

    override fun apply(value: Float, rawProgress: Float, isReverse: Boolean) {
        if (from.computedLayout == null || to.computedLayout == null) return
        val fromLayout = from.computedLayout!!
        val toLayout = to.computedLayout!!
        val fromSize = Size(fromLayout.width, fromLayout.height)
        val toSize = Size(toLayout.width, toLayout.height)

        // Calculate the scale factor, taking into account whether we are scaling the from or to
        // node.
        var scaleX = 1f + value * (toSize.width - fromSize.width) / fromSize.width
        if (!scaleFrom) scaleX /= (toSize.width / fromSize.width)
        var scaleY = 1f + value * (toSize.height - fromSize.height) / fromSize.height
        if (!scaleFrom) scaleY /= (toSize.height / fromSize.height)

        val transform = fromDecomposed.copy()
        transform.scaleX = scaleX
        transform.scaleY = scaleY
        target.style =
            target.style.withNodeStyle { s ->
                s.transform = transform.toMatrix().toLayoutTransform()
            }

        updateLayout(
            value,
            maxOf(toLayout.width, fromLayout.width),
            maxOf(toLayout.height, fromLayout.height),
            fromLayout,
            toLayout,
        )
    }
}

internal class SquooshAnimatedLayout(
    target: SquooshResolvedNode,
    private val from: SquooshResolvedNode,
    private val to: SquooshResolvedNode,
    transition: AnimationTransition,
    private val timelines: Map<String, CustomTimeline> = emptyMap(),
) : SquooshAnimatedItem(target, transition) {
    private val fromDecomposed = from.style.nodeStyle.transformOrNull.decompose(1F)
    private val toDecomposed = to.style.nodeStyle.transformOrNull.decompose(1F)
    private val tweenTypes = computeTweenTypes()

    companion object {
        const val TWEEN_TRANSFORM = 0x0001
        const val TWEEN_OPACITY = 0x0002
    }

    private fun needsTransformTween(from: SquooshResolvedNode, to: SquooshResolvedNode): Boolean {
        return from.style.nodeStyle.transformOrNull != to.style.nodeStyle.transformOrNull ||
            timelines.containsKey(TimelineKeys.ROTATION)
    }

    private fun needsOpacityTween(from: SquooshResolvedNode, to: SquooshResolvedNode): Boolean {
        return (from.style.nodeStyle.takeIf { it.hasOpacity() }?.opacity ?: 1f) !=
            (to.style.nodeStyle.takeIf { it.hasOpacity() }?.opacity ?: 1f) ||
            timelines.containsKey(TimelineKeys.OPACITY)
    }

    private fun computeTweenTypes(): Int {
        var types = 0
        if (needsTransformTween(from, to)) types = types or TWEEN_TRANSFORM
        if (needsOpacityTween(from, to)) types = types or TWEEN_OPACITY
        return types
    }

    private fun doOpacityTween(value: Float, iv: Float, rawProgress: Float, isReverse: Boolean) {
        if (tweenTypes and TWEEN_OPACITY != 0) {
            val fromOpacity = from.style.nodeStyle.takeIf { it.hasOpacity() }?.opacity ?: 1f
            val toOpacity = to.style.nodeStyle.takeIf { it.hasOpacity() }?.opacity ?: 1f
            val opTimeline = timelines[TimelineKeys.OPACITY]
            val interpOpacity =
                if (opTimeline != null) {
                    evaluateScalarTimeline(
                        opTimeline,
                        fromOpacity,
                        toOpacity,
                        rawProgress,
                        isReverse,
                    )
                } else {
                    toOpacity * value + fromOpacity * iv
                }
            this.target.style = this.target.style.withNodeStyle { s -> s.opacity = interpOpacity }
        }
    }

    private fun doTransformTween(value: Float, iv: Float, rawProgress: Float, isReverse: Boolean) {
        if (tweenTypes and TWEEN_TRANSFORM != 0) {
            // Interpolate the decomposed matrix values, then construct a new matrix
            val targetDecomposed = fromDecomposed.interpolateTo(toDecomposed, value)
            val rotTimeline = timelines[TimelineKeys.ROTATION]
            if (rotTimeline != null) {
                targetDecomposed.angle =
                    evaluateRotationTimeline(
                        rotTimeline,
                        fromDecomposed.angle,
                        toDecomposed.angle,
                        rawProgress,
                        shortestPath = fromDecomposed.isAngleWrapped && toDecomposed.isAngleWrapped,
                        isReverse = isReverse,
                    )
                targetDecomposed.isAngleWrapped = false
            }
            target.style =
                target.style.withNodeStyle { s ->
                    s.transform = targetDecomposed.toMatrix().toLayoutTransform()
                }

            val fromLayout = from.computedLayout!!
            val toLayout = to.computedLayout!!
            // Pass in 1 for the density because at this stage, we just want the raw size from the
            // design. The render code will take into account density.
            val fromWidth = from.view.style.fixedWidth(1F)
            val fromHeight = from.view.style.fixedHeight(1F)
            val toWidth = to.view.style.fixedWidth(1F)
            val toHeight = to.view.style.fixedHeight(1F)
            applyBoundsWithTimelines(
                value,
                rawProgress,
                toWidth * value + fromWidth * iv,
                toHeight * value + fromHeight * iv,
                fromLayout,
                toLayout,
                isReverse,
            )
        }
    }

    private fun doLayoutTween(value: Float, iv: Float, rawProgress: Float, isReverse: Boolean) {
        // Don't tween again if something already tweened layout
        if (tweenTypes and TWEEN_TRANSFORM == 0) {
            // When doing a layout animation, set overrideLayoutSize to true so that the rendering
            // code uses this computed size as opposed to the size of the node in ViewStyle. This
            // ensures that size change animations and rotation animations render at the correct
            // size.
            val fromLayout = from.computedLayout!!
            val toLayout = to.computedLayout!!
            applyBoundsWithTimelines(
                value,
                rawProgress,
                toLayout.width * value + fromLayout.width * iv,
                toLayout.height * value + fromLayout.height * iv,
                fromLayout,
                toLayout,
                isReverse,
            )
        }
    }

    private fun applyBoundsWithTimelines(
        value: Float,
        rawProgress: Float,
        defaultWidth: Float,
        defaultHeight: Float,
        fromLayout: Layout,
        toLayout: Layout,
        isReverse: Boolean,
    ) {
        val xTl = timelines[TimelineKeys.X]
        val yTl = timelines[TimelineKeys.Y]
        val wTl = timelines[TimelineKeys.WIDTH]
        val hTl = timelines[TimelineKeys.HEIGHT]
        if (xTl == null && yTl == null && wTl == null && hTl == null) {
            updateLayout(value, defaultWidth, defaultHeight, fromLayout, toLayout)
            return
        }
        val iv = 1.0f - value
        val finalLeft =
            if (xTl != null)
                evaluateScalarTimeline(xTl, fromLayout.left, toLayout.left, rawProgress, isReverse)
            else toLayout.left * value + fromLayout.left * iv
        val finalTop =
            if (yTl != null)
                evaluateScalarTimeline(yTl, fromLayout.top, toLayout.top, rawProgress, isReverse)
            else toLayout.top * value + fromLayout.top * iv
        val finalWidth =
            if (wTl != null)
                evaluateScalarTimeline(
                    wTl,
                    fromLayout.width,
                    toLayout.width,
                    rawProgress,
                    isReverse,
                )
            else defaultWidth
        val finalHeight =
            if (hTl != null)
                evaluateScalarTimeline(
                    hTl,
                    fromLayout.height,
                    toLayout.height,
                    rawProgress,
                    isReverse,
                )
            else defaultHeight
        target.overrideLayoutSize = true
        target.computedLayout = layout {
            order = 0
            width = finalWidth
            height = finalHeight
            left = finalLeft
            top = finalTop
            contentWidth = toLayout.contentWidth
            contentHeight = toLayout.contentHeight
        }
    }

    override fun apply(value: Float, rawProgress: Float, isReverse: Boolean) {
        val iv = 1.0f - value
        if (from.computedLayout == null || to.computedLayout == null) {
            Log.e(
                TAG,
                "Unable to compute animated layout for ${target.view.name} because from ${from.computedLayout} to ${to.computedLayout}  layout is uncomputed.",
            )
            return
        }

        doOpacityTween(value, iv, rawProgress, isReverse)
        doTransformTween(value, iv, rawProgress, isReverse)
        doLayoutTween(value, iv, rawProgress, isReverse)
    }
}

internal class SquooshAnimatedShape(
    target: SquooshResolvedNode,
    private val from: ViewShape,
    private val to: ViewShape,
    private val variableState: VariableState,
    transition: AnimationTransition,
    private val timelines: Map<String, CustomTimeline> = emptyMap(),
) : SquooshAnimatedItem(target, transition) {
    private val fromParams = extractRectShapeParams(from, variableState)
    private val toParams = extractRectShapeParams(to, variableState)

    override fun apply(value: Float, rawProgress: Float, isReverse: Boolean) {
        var shape = interpolateRectShape(from, to, value, variableState)
        val uniformTl = timelines[TimelineKeys.CORNER_RADIUS]
        val cornerKeys = TimelineKeys.CORNER_RADII_KEYS
        val hasCornerTimeline = uniformTl != null || cornerKeys.any { timelines.containsKey(it) }
        if (hasCornerTimeline && fromParams != null && toParams != null) {
            val currentParams = extractRectShapeParams(shape, variableState)
            val radii = currentParams?.cornerRadii?.copyOf() ?: floatArrayOf(0f, 0f, 0f, 0f)
            if (uniformTl != null) {
                val evaluated =
                    evaluateCornerRadiiTimeline(
                        uniformTl,
                        fromParams.cornerRadii,
                        toParams.cornerRadii,
                        rawProgress,
                        isReverse,
                    )
                for (i in 0 until 4) radii[i] = evaluated[i]
            }
            for (i in 0 until 4) {
                val tl = timelines[cornerKeys[i]]
                if (tl != null) {
                    radii[i] =
                        evaluateScalarTimeline(
                            tl,
                            fromParams.cornerRadii[i],
                            toParams.cornerRadii[i],
                            rawProgress,
                            isReverse,
                        )
                }
            }
            val smoothing = currentParams?.cornerSmoothing ?: 0f
            val mask =
                currentParams?.isMask ?: (if (value < 0.5f) fromParams.isMask else toParams.isMask)
            shape = buildRoundRectShape(radii, smoothing, mask)
        }

        val viewDataValue = target.view.data.container.copy { this.shape = shape }
        target.view = target.view.copy { data = viewData { container = viewDataValue } }
    }
}

internal class SquooshAnimatedArc(
    target: SquooshResolvedNode,
    private val from: ViewShape.VectorArc,
    private val to: ViewShape.VectorArc,
    transition: AnimationTransition,
    private val sizeAnimates: Boolean = false,
    private val timelines: Map<String, CustomTimeline> = emptyMap(),
) : SquooshAnimatedItem(target, transition) {
    override fun apply(value: Float, rawProgress: Float, isReverse: Boolean) {
        var interpolatedArc = interpolateArcShape(from, to, value, sizeChanged = sizeAnimates)

        val cornerTl = timelines[TimelineKeys.CORNER_RADIUS]
        if (cornerTl != null) {
            val evaluatedCorner =
                evaluateScalarTimeline(
                    cornerTl,
                    from.cornerRadius,
                    to.cornerRadius,
                    rawProgress,
                    isReverse,
                )
            if (abs(evaluatedCorner - interpolatedArc.cornerRadius) > FLOAT_EPSILON) {
                interpolatedArc =
                    interpolatedArc.copy {
                        paths.clear()
                        strokes.clear()
                        cornerRadius = evaluatedCorner
                    }
            }
        }

        val arcTl = timelines[TimelineKeys.ARC_DATA]
        if (arcTl != null) {
            interpolatedArc =
                evaluateArcTimeline(arcTl, from, to, interpolatedArc, rawProgress, isReverse)
        }

        val viewDataValue =
            target.view.data.container.copy { shape = viewShape { arc = interpolatedArc } }

        target.view = target.view.copy { data = viewData { container = viewDataValue } }
    }
}

internal class SquooshAnimatedStyle(
    target: SquooshResolvedNode,
    private val from: SquooshResolvedNode,
    private val to: SquooshResolvedNode,
    private val variableState: VariableState,
    transition: AnimationTransition,
    private val timelines: Map<String, CustomTimeline> = emptyMap(),
) : SquooshAnimatedItem(target, transition) {
    private val fromNode = from.style.nodeStyle
    private val toNode = to.style.nodeStyle

    private val animateBackgrounds: Boolean =
        fromNode.backgroundsList != toNode.backgroundsList ||
            timelines.keys.any { it.startsWith(TimelineKeys.FILLS_PREFIX) }
    private val animateStroke: Boolean =
        fromNode.stroke != toNode.stroke || TimelineKeys.hasStrokeTimeline(timelines)
    private val animateBoxShadows: Boolean =
        fromNode.boxShadowsList != toNode.boxShadowsList ||
            timelines.containsKey(TimelineKeys.BOX_SHADOW)
    private val animateShader: Boolean =
        fromNode.shaderDataOrNull != toNode.shaderDataOrNull ||
            timelines.containsKey(TimelineKeys.SHADER_FALLBACK_COLOR) ||
            timelines.keys.any { it.startsWith(TimelineKeys.SHADER_UNIFORM_PREFIX) }
    private val animateMeter: Boolean =
        fromNode.meterDataOrNull != toNode.meterDataOrNull ||
            timelines.containsKey(TimelineKeys.METER_DATA)

    private fun resolveBackgroundLayersWithTimelines(
        fromLayers: List<Background>,
        toLayers: List<Background>,
        prefix: String,
        value: Float,
        rawProgress: Float,
        isReverse: Boolean,
    ): List<Background> {
        val hasLayerTimeline = timelines.keys.any { it.startsWith("$prefix.") }
        if (!hasLayerTimeline) {
            return interpolateBackgroundLayers(fromLayers, toLayers, value, variableState)
        }
        val maxLen = max(fromLayers.size, toLayers.size)
        val out = ArrayList<Background>(maxLen)
        for (i in 0 until maxLen) {
            val fBg = fromLayers.getOrNull(i)
            val tBg = toLayers.getOrNull(i)
            val solidTl = timelines[TimelineKeys.layerSolid(prefix, i)]
            val gradTl =
                timelines[TimelineKeys.layerGradient(prefix, i)]
                    ?: timelines[TimelineKeys.layerGradientStops(prefix, i)]
            val imgTransTl = timelines[TimelineKeys.layerImageTransform(prefix, i)]

            if (solidTl != null) {
                val fColor =
                    fBg?.takeIf { it.hasSolid() }
                        ?.let { resolveProtoColor(it.solid, variableState) }
                val tColor =
                    tBg?.takeIf { it.hasSolid() }
                        ?.let { resolveProtoColor(it.solid, variableState) }
                val fc =
                    fColor
                        ?: tColor?.withZeroAlpha()
                        ?: com.android.designcompose.definition.element.color { a = 0 }
                val tc =
                    tColor
                        ?: fColor?.withZeroAlpha()
                        ?: com.android.designcompose.definition.element.color { a = 0 }
                val fromOp =
                    fBg?.let { effectiveBgOpacity(it) } ?: tBg?.let { effectiveBgOpacity(it) } ?: 1f
                val toOp =
                    tBg?.let { effectiveBgOpacity(it) } ?: fBg?.let { effectiveBgOpacity(it) } ?: 1f
                val interpColor = evaluateColorTimeline(solidTl, fc, tc, rawProgress, isReverse)
                out.add(
                    background {
                        solid = protoColorToColorOrVar(interpColor)
                        opacity = lerpFloat(fromOp, toOp, value)
                    }
                )
                continue
            }
            if (gradTl != null) {
                val gradBg =
                    evaluateGradientTimeline(
                        gradTl,
                        fBg,
                        tBg,
                        rawProgress,
                        value,
                        variableState,
                        isReverse,
                    )
                if (gradBg != null) {
                    out.add(gradBg)
                    continue
                }
            }
            if (imgTransTl != null && (fBg?.hasImage() == true || tBg?.hasImage() == true)) {
                val baseBg =
                    interpolateBackground(
                        fBg ?: EMPTY_BACKGROUND,
                        tBg ?: EMPTY_BACKGROUND,
                        value,
                        variableState,
                    )
                if (baseBg.hasImage()) {
                    val interpTransform =
                        evaluateImageTransformTimeline(
                            imgTransTl,
                            fBg?.takeIf { it.hasImage() }?.image?.transformOrNull,
                            tBg?.takeIf { it.hasImage() }?.image?.transformOrNull,
                            rawProgress,
                            isReverse,
                        )
                    out.add(
                        baseBg.copy { image = baseBg.image.copy { transform = interpTransform } }
                    )
                    continue
                }
            }
            appendInterpolatedBackgroundLayer(out, fBg, tBg, value, variableState)
        }
        return out
    }

    private fun applyShaderTimelines(
        fromShader: ShaderData?,
        toShader: ShaderData?,
        base: ShaderData?,
        rawProgress: Float,
        isReverse: Boolean,
    ): ShaderData? {
        if (base == null) return null
        val fbTl = timelines[TimelineKeys.SHADER_FALLBACK_COLOR]
        val uniformTls = timelines.filterKeys { it.startsWith(TimelineKeys.SHADER_UNIFORM_PREFIX) }
        if (fbTl == null && uniformTls.isEmpty()) return base
        return base.copy {
            if (fbTl != null) {
                val fc =
                    fromShader?.takeIf { it.hasShaderFallbackColor() }?.shaderFallbackColor
                        ?: com.android.designcompose.definition.element.color { a = 0 }
                val tc =
                    toShader?.takeIf { it.hasShaderFallbackColor() }?.shaderFallbackColor
                        ?: com.android.designcompose.definition.element.color { a = 0 }
                shaderFallbackColor = evaluateColorTimeline(fbTl, fc, tc, rawProgress, isReverse)
            }
            for ((key, tl) in uniformTls) {
                val uniformName = key.removePrefix(TimelineKeys.SHADER_UNIFORM_PREFIX)
                val existing = base.shaderUniformsMap[uniformName] ?: continue
                val fVal =
                    fromShader?.shaderUniformsMap?.get(uniformName)?.takeIf { it.hasValue() }?.value
                val tVal =
                    toShader?.shaderUniformsMap?.get(uniformName)?.takeIf { it.hasValue() }?.value
                when (existing.value.valueTypeCase) {
                    ValueTypeCase.FLOAT_VALUE -> {
                        val fv = fVal?.floatValue ?: existing.value.floatValue
                        val tv = tVal?.floatValue ?: existing.value.floatValue
                        shaderUniforms.put(
                            uniformName,
                            existing.copy {
                                value = shaderUniformValue {
                                    floatValue =
                                        evaluateScalarTimeline(tl, fv, tv, rawProgress, isReverse)
                                }
                            },
                        )
                    }
                    ValueTypeCase.FLOAT_COLOR_VALUE -> {
                        fun toProto(fc: com.android.designcompose.definition.element.FloatColor) =
                            com.android.designcompose.definition.element.color {
                                r = (fc.r * 255f).roundToInt().coerceIn(0, 255)
                                g = (fc.g * 255f).roundToInt().coerceIn(0, 255)
                                b = (fc.b * 255f).roundToInt().coerceIn(0, 255)
                                a = (fc.a * 255f).roundToInt().coerceIn(0, 255)
                            }
                        val fc = toProto(fVal?.floatColorValue ?: existing.value.floatColorValue)
                        val tc = toProto(tVal?.floatColorValue ?: existing.value.floatColorValue)
                        val evaluated = evaluateColorTimeline(tl, fc, tc, rawProgress, isReverse)
                        shaderUniforms.put(
                            uniformName,
                            existing.copy {
                                value = shaderUniformValue {
                                    floatColorValue = floatColor {
                                        r = evaluated.r / 255f
                                        g = evaluated.g / 255f
                                        b = evaluated.b / 255f
                                        a = evaluated.a / 255f
                                    }
                                }
                            },
                        )
                    }
                    else -> {}
                }
            }
        }
    }

    private fun applyStrokeTimelines(
        fromStroke: Stroke?,
        toStroke: Stroke?,
        base: Stroke?,
        value: Float,
        rawProgress: Float,
        isReverse: Boolean,
    ): Stroke? {
        val strokeWeightTl = timelines[TimelineKeys.STROKE_WEIGHT]
        val strokeWeightsTl = timelines[TimelineKeys.STROKE_WEIGHTS]
        val edgeKeys = TimelineKeys.STROKE_EDGE_KEYS
        val hasEdgeTl = edgeKeys.any { timelines.containsKey(it) }
        val hasStrokeLayerTl = timelines.keys.any { it.startsWith(TimelineKeys.STROKES_PREFIX) }
        if (strokeWeightTl == null && strokeWeightsTl == null && !hasEdgeTl && !hasStrokeLayerTl) {
            return base
        }

        val resolvedBase = base ?: stroke {}
        var weight = resolvedBase.strokeWeight
        val fWeight = fromStroke?.strokeWeight ?: strokeWeight { uniform = 0f }
        val tWeight = toStroke?.strokeWeight ?: strokeWeight { uniform = 0f }
        if (strokeWeightTl != null) {
            val w =
                evaluateScalarTimeline(
                    strokeWeightTl,
                    strokeWeightScalar(fWeight),
                    strokeWeightScalar(tWeight),
                    rawProgress,
                    isReverse,
                )
            weight = strokeWeight { uniform = w }
        }
        if (strokeWeightsTl != null) {
            weight =
                evaluateStrokeWeightsTimeline(
                    strokeWeightsTl,
                    fWeight,
                    tWeight,
                    rawProgress,
                    isReverse,
                )
        }
        if (hasEdgeTl) {
            val cur = strokeWeightEdges(weight)
            val fe = strokeWeightEdges(fWeight)
            val te = strokeWeightEdges(tWeight)
            for (i in 0 until 4) {
                val tl = timelines[edgeKeys[i]]
                if (tl != null) {
                    cur[i] = evaluateScalarTimeline(tl, fe[i], te[i], rawProgress, isReverse)
                }
            }
            weight = strokeWeight {
                individual = individual {
                    top = cur[0]
                    right = cur[1]
                    bottom = cur[2]
                    left = cur[3]
                }
            }
        }
        val layers =
            if (hasStrokeLayerTl) {
                resolveBackgroundLayersWithTimelines(
                    fromStroke?.strokesList ?: emptyList(),
                    toStroke?.strokesList ?: emptyList(),
                    TimelineKeys.STROKES,
                    value,
                    rawProgress,
                    isReverse,
                )
            } else {
                resolvedBase.strokesList
            }
        return resolvedBase.copy {
            strokeWeight = weight
            strokes.clear()
            strokes.addAll(layers)
        }
    }

    private fun applyMeterTimelines(
        fromMeter: MeterData?,
        toMeter: MeterData?,
        value: Float,
        rawProgress: Float,
        isReverse: Boolean,
    ): MeterData? {
        val baseMeter =
            when {
                fromMeter != null && toMeter != null ->
                    interpolateMeterData(fromMeter, toMeter, value)
                value <= 0f -> fromMeter
                value >= 1f -> toMeter
                else -> toMeter ?: fromMeter
            }
        val meterTl = timelines[TimelineKeys.METER_DATA]
        return if (meterTl != null && fromMeter != null && toMeter != null && baseMeter != null) {
            evaluateMeterDataTimeline(
                meterTl,
                fromMeter,
                toMeter,
                baseMeter,
                rawProgress,
                isReverse,
            )
        } else {
            baseMeter
        }
    }

    override fun apply(value: Float, rawProgress: Float, isReverse: Boolean) {
        if (
            !animateBackgrounds &&
                !animateStroke &&
                !animateBoxShadows &&
                !animateShader &&
                !animateMeter
        ) {
            return
        }

        target.style =
            target.style.withNodeStyle { s ->
                if (animateBackgrounds) {
                    val bgs =
                        resolveBackgroundLayersWithTimelines(
                            fromNode.backgroundsList,
                            toNode.backgroundsList,
                            TimelineKeys.FILLS,
                            value,
                            rawProgress,
                            isReverse,
                        )
                    s.clearBackgrounds()
                    s.addAllBackgrounds(bgs)
                }

                if (animateStroke) {
                    val fStroke = fromNode.strokeOrNull
                    val tStroke = toNode.strokeOrNull
                    val baseStroke = interpolateStroke(fStroke, tStroke, value, variableState)
                    val interpStroke =
                        applyStrokeTimelines(
                            fStroke,
                            tStroke,
                            baseStroke,
                            value,
                            rawProgress,
                            isReverse,
                        )
                    if (interpStroke != null) {
                        s.stroke = interpStroke
                    } else {
                        s.clearStroke()
                    }
                }

                if (animateBoxShadows) {
                    val boxShadowTl = timelines[TimelineKeys.BOX_SHADOW]
                    val shadows =
                        if (boxShadowTl != null) {
                            evaluateBoxShadowListTimeline(
                                boxShadowTl,
                                fromNode.boxShadowsList,
                                toNode.boxShadowsList,
                                rawProgress,
                                variableState,
                                isReverse,
                            )
                        } else {
                            interpolateBoxShadows(
                                fromNode.boxShadowsList,
                                toNode.boxShadowsList,
                                value,
                                variableState,
                            )
                        }
                    s.clearBoxShadows()
                    s.addAllBoxShadows(shadows)
                }

                if (animateShader) {
                    val fShader = fromNode.shaderDataOrNull
                    val tShader = toNode.shaderDataOrNull
                    val baseShader = interpolateShaderDataOption(fShader, tShader, value)
                    val finalShader =
                        applyShaderTimelines(fShader, tShader, baseShader, rawProgress, isReverse)
                    if (finalShader != null) {
                        s.shaderData = finalShader
                    } else {
                        s.clearShaderData()
                    }
                }

                if (animateMeter) {
                    val interpMeter =
                        applyMeterTimelines(
                            fromNode.meterDataOrNull,
                            toNode.meterDataOrNull,
                            value,
                            rawProgress,
                            isReverse,
                        )
                    if (interpMeter != null) {
                        s.meterData = interpMeter
                    } else {
                        s.clearMeterData()
                    }
                }
            }
    }
}

internal class SquooshAnimatedTextStyle(
    target: SquooshResolvedNode,
    private val from: SquooshResolvedNode,
    private val to: SquooshResolvedNode,
    private val variableState: VariableState,
    transition: AnimationTransition,
    private val timelines: Map<String, CustomTimeline> = emptyMap(),
) : SquooshAnimatedItem(target, transition) {
    private val fromNode = from.style.nodeStyle
    private val toNode = to.style.nodeStyle

    private val baseTextStyle = target.textInfo?.baseTextStyle
    private val fromFontColor = protoVersionsFontColor(from.style)
    private val toFontColor = protoVersionsFontColor(to.style)
    private val fromFontSize =
        if (fromNode.hasFontSize()) fromNode.fontSize.getValue(variableState)
        else baseTextStyle?.fontSize?.takeIf { it.isSp }?.value ?: 0f
    private val toFontSize =
        if (toNode.hasFontSize()) toNode.fontSize.getValue(variableState)
        else baseTextStyle?.fontSize?.takeIf { it.isSp }?.value ?: 0f
    private val fromFontWeight =
        if (fromNode.hasFontWeight()) fromNode.fontWeight.weight.getValue(variableState)
        else baseTextStyle?.fontWeight?.weight?.toFloat() ?: 400f
    private val toFontWeight =
        if (toNode.hasFontWeight()) toNode.fontWeight.weight.getValue(variableState)
        else baseTextStyle?.fontWeight?.weight?.toFloat() ?: 400f
    private val fromLetterSpacing =
        if (fromNode.hasLetterSpacing()) fromNode.letterSpacing
        else baseTextStyle?.letterSpacing?.takeIf { it.isSp }?.value ?: 0f
    private val toLetterSpacing =
        if (toNode.hasLetterSpacing()) toNode.letterSpacing
        else baseTextStyle?.letterSpacing?.takeIf { it.isSp }?.value ?: 0f
    private val fromTextShadow = fromNode.textShadowOrNull
    private val toTextShadow = toNode.textShadowOrNull

    private val animateColor =
        fromFontColor != toFontColor || timelines.containsKey(TimelineKeys.TEXT_COLOR)
    private val animateFontSize =
        abs(fromFontSize - toFontSize) > FLOAT_EPSILON ||
            timelines.containsKey(TimelineKeys.FONT_SIZE)
    private val animateFontWeight =
        abs(fromFontWeight - toFontWeight) > FLOAT_EPSILON ||
            timelines.containsKey(TimelineKeys.FONT_WEIGHT)
    private val animateLetterSpacing =
        fromNode.hasLetterSpacing() != toNode.hasLetterSpacing() ||
            abs(fromLetterSpacing - toLetterSpacing) > FLOAT_EPSILON ||
            timelines.containsKey(TimelineKeys.LETTER_SPACING)
    private val animateTextShadow =
        fromTextShadow != toTextShadow || timelines.containsKey(TimelineKeys.TEXT_SHADOW)

    private var hasAppliedTypography = false
    private var lastFontSize: Float? = null
    private var lastFontWeight: Int? = null
    private var lastLetterSpacing: Float? = null
    private var lastShadowKey: Int = 0

    override fun apply(value: Float, rawProgress: Float, isReverse: Boolean) {
        val interpColorBg: Background? =
            if (animateColor) {
                val colorTl = timelines[TimelineKeys.TEXT_COLOR]
                if (colorTl != null) {
                    val fc =
                        if (fromFontColor?.hasSolid() == true)
                            resolveProtoColor(fromFontColor.solid, variableState)
                        else com.android.designcompose.definition.element.color { a = 255 }
                    val tc =
                        if (toFontColor?.hasSolid() == true)
                            resolveProtoColor(toFontColor.solid, variableState)
                        else com.android.designcompose.definition.element.color { a = 255 }
                    background {
                        solid =
                            protoColorToColorOrVar(
                                evaluateColorTimeline(colorTl, fc, tc, rawProgress, isReverse)
                            )
                        opacity = 1f
                    }
                } else {
                    interpolateBackground(
                        fromFontColor ?: EMPTY_BACKGROUND,
                        toFontColor ?: EMPTY_BACKGROUND,
                        value,
                        variableState,
                    )
                }
            } else null

        val interpFontSize =
            if (animateFontSize) {
                val tl = timelines[TimelineKeys.FONT_SIZE]
                if (tl != null)
                    evaluateScalarTimeline(tl, fromFontSize, toFontSize, rawProgress, isReverse)
                else lerpFloat(fromFontSize, toFontSize, value)
            } else toFontSize

        val interpFontWeight =
            if (animateFontWeight) {
                val tl = timelines[TimelineKeys.FONT_WEIGHT]
                if (tl != null)
                    evaluateScalarTimeline(tl, fromFontWeight, toFontWeight, rawProgress, isReverse)
                else lerpFloat(fromFontWeight, toFontWeight, value)
            } else toFontWeight

        val interpLetterSpacing =
            if (animateLetterSpacing) {
                val tl = timelines[TimelineKeys.LETTER_SPACING]
                if (tl != null)
                    evaluateScalarTimeline(
                        tl,
                        fromLetterSpacing,
                        toLetterSpacing,
                        rawProgress,
                        isReverse,
                    )
                else lerpFloat(fromLetterSpacing, toLetterSpacing, value)
            } else toLetterSpacing

        val interpTextShadow =
            if (animateTextShadow) {
                val tl = timelines[TimelineKeys.TEXT_SHADOW]
                if (tl != null)
                    evaluateTextShadowTimeline(
                        tl,
                        fromTextShadow,
                        toTextShadow,
                        rawProgress,
                        variableState,
                        isReverse,
                    )
                else interpolateTextShadow(fromTextShadow, toTextShadow, value, variableState)
            } else toTextShadow

        target.style =
            target.style.withNodeStyle { s ->
                if (interpColorBg != null) {
                    s.fontColor = interpColorBg
                    s.textColor = interpColorBg
                }
                if (animateFontSize) {
                    s.fontSize = numOrVar { num = interpFontSize }
                }
                if (animateFontWeight) {
                    s.fontWeight = fontWeight { weight = numOrVar { num = interpFontWeight } }
                }
                if (animateLetterSpacing) {
                    s.letterSpacing = interpLetterSpacing
                }
                if (animateTextShadow) {
                    if (interpTextShadow != null) s.textShadow = interpTextShadow
                    else s.clearTextShadow()
                }
            }

        // Only rebuild ParagraphIntrinsics when typography metrics or shadow actually changed.
        if (animateFontSize || animateFontWeight || animateLetterSpacing || animateTextShadow) {
            val info = target.textInfo
            if (info != null) {
                val fontSizeArg = if (animateFontSize) interpFontSize else null
                val weightArg =
                    if (animateFontWeight) interpFontWeight.roundToInt().coerceIn(1, 1000) else null
                val letterSpacingArg = if (animateLetterSpacing) interpLetterSpacing else null
                val shadowHash = if (animateTextShadow) (interpTextShadow?.hashCode() ?: 0) else 0
                if (
                    !hasAppliedTypography ||
                        fontSizeArg != lastFontSize ||
                        weightArg != lastFontWeight ||
                        letterSpacingArg != lastLetterSpacing ||
                        shadowHash != lastShadowKey
                ) {
                    hasAppliedTypography = true
                    lastFontSize = fontSizeArg
                    lastFontWeight = weightArg
                    lastLetterSpacing = letterSpacingArg
                    lastShadowKey = shadowHash
                    target.textInfo =
                        info.withAnimatedTypography(
                            fontSizeSp = fontSizeArg,
                            fontWeight = weightArg,
                            letterSpacingSp = letterSpacingArg,
                            textShadow = interpTextShadow,
                            updateShadow = animateTextShadow,
                            variableState = variableState,
                        )
                }
            }
        }
    }
}

internal class SquooshAnimationControl(
    private val items: List<SquooshAnimatedItem>,
    var animation: TargetBasedAnimation<Float, AnimationVector1D>? = null,
    private var nextFrameValue: Float = 0F,
    var parentDelayMillis: Int = 0,
) {
    /**
     * Propagates an interrupted starting progress onto [nextFrameValue] and all child
     * [SquooshAnimatedItem] curves so [StopType] interruption policies and interrupted reversals
     * take effect during rendering.
     */
    fun setInitialValue(initialValue: Float) {
        nextFrameValue = initialValue
        for (item in items) {
            item.overrideInitialValue(initialValue)
            item.nextFrameValue = initialValue
            item.nextRawProgress = initialValue
            item.nextIsReverse = false
        }
    }

    // Given the current play time, calculate the next animation frame value to pass to apply()
    // for all animation items
    fun updateValuesFromNanos(playTimeNanos: Long) {
        val parentPlayTimeNanos = playTimeNanos - parentDelayMillis.toLong() * 1_000_000L
        nextFrameValue =
            if (parentPlayTimeNanos >= 0L) {
                animation?.getValueFromNanos(parentPlayTimeNanos) ?: 0F
            } else {
                animation?.initialValue ?: 0F
            }
        for (item in items) {
            item.updateValuesFromNanos(playTimeNanos)
        }
    }

    // Return true if all animated items have finished
    fun isFinishedFromNanos(playTimeNanos: Long): Boolean {
        if (items.isEmpty()) {
            val parentPlayTimeNanos = playTimeNanos - parentDelayMillis.toLong() * 1_000_000L
            return animation?.isFinishedFromNanos(parentPlayTimeNanos) ?: true
        }
        for (item in items) {
            if (!item.isFinishedFromNanos(playTimeNanos)) return false
        }
        return true
    }

    fun apply(value: Float = nextFrameValue) {
        for (item in items) {
            val nextValue = item.nextFrameValue ?: value
            val rawProgress = item.nextRawProgress ?: value
            item.apply(nextValue, rawProgress, item.nextIsReverse)
        }
    }

    fun targetLayoutIds(): Set<Int> {
        val ids = HashSet<Int>(items.size)
        for (item in items) {
            ids.add(item.target.layoutId)
        }
        return ids
    }
}

internal class SquooshAnimationRequest(
    val toNodeId: String,
    val fromNodeId: String?,
    val animationId: Int,
    val interruptedId: Int?,
    val transition: AnimationTransition,
    val action: AnimatedAction?,
    val variant: VariantAnimationInfo?,
    var animationControl: SquooshAnimationControl? = null,
)

/// Create a new tree, based on "from", which additional nodes from "to" where an animation has
/// been requested. If `requestedAnimationControls` is empty or has no matching ids then the output
/// tree is the same as `from`.
///
/// The tree that's returned from this function should only be used for rendering and event
/// dispatching. Other algorithms like layout won't work on this tree, because it's combining
/// elements of two other trees.
internal fun createMergedAnimationTree(
    from: SquooshResolvedNode,
    to: SquooshResolvedNode,
    requestedAnimations: HashMap<String, SquooshAnimationRequest>,
    customVariantTransition: CustomVariantTransition?,
    variableState: VariableState,
    parent: SquooshResolvedNode? = null,
    alreadyMatchedSet: HashSet<Int> = HashSet(),
): SquooshResolvedNode {
    if (requestedAnimations.isEmpty()) return from.cloneSelfAndChildren(parent)

    // Does this match a thing that we need to animate?
    var requestedAnim = requestedAnimations[from.view.id]
    if (requestedAnim == null) requestedAnim = requestedAnimations[from.unresolvedNodeId]
    val (cloned: SquooshResolvedNode, alreadyBuiltChildren) =
        if (requestedAnim != null && requestedAnim.animationControl == null) {
            // Can we find it in the "to" tree?
            val toNode = findNode(to, requestedAnim.toNodeId, requestedAnim.fromNodeId)
            if (toNode != null) {
                val animations: ArrayList<SquooshAnimatedItem> = ArrayList()
                val mergedClonedNode =
                    mergeRecursive(
                        from,
                        toNode,
                        parent,
                        animations,
                        alreadyMatchedSet,
                        customVariantTransition,
                        variableState,
                        requestedAnim.transition,
                        sourceVariant = requestedAnim.variant?.fromName,
                        targetVariant = requestedAnim.variant?.toName,
                        isTransitionRoot = true,
                    )
                if (animations.isNotEmpty()) {
                    requestedAnim.animationControl = SquooshAnimationControl(animations)
                }

                Pair(mergedClonedNode, true)
            } else {
                // An animation was requested, but no destination node could be found. We'll end up
                // leaving the animationControl field blank, which will result in an error log later
                // on.
                Pair(from.cloneSelf(parent), false)
            }
        } else {
            // Clone the target node, then look at its siblings, then at its child.
            Pair(from.cloneSelf(parent), false)
        }

    // First recurse along siblings
    val nextFrom = from.nextSibling
    if (nextFrom != null) {
        val nextCloned =
            createMergedAnimationTree(
                nextFrom,
                to,
                requestedAnimations,
                customVariantTransition,
                variableState,
                parent,
                alreadyMatchedSet,
            )
        // Insert at the end; does this reorder? Hope not
        var c: SquooshResolvedNode? = cloned
        while (c?.nextSibling != null) c = c.nextSibling
        c!!.nextSibling = nextCloned
    }

    // Then recurse along children, if we didn't already consider them by finding a match.
    if (!alreadyBuiltChildren) {
        val childFrom = from.firstChild
        if (childFrom != null) {
            val child =
                createMergedAnimationTree(
                    childFrom,
                    to,
                    requestedAnimations,
                    customVariantTransition,
                    variableState,
                    cloned,
                    alreadyMatchedSet,
                )
            cloned.firstChild = child
        }
    }

    return cloned
}

private fun SquooshResolvedNode.cloneSelf(parent: SquooshResolvedNode?): SquooshResolvedNode =
    SquooshResolvedNode(
        view = this.view,
        style = this.style,
        layoutId = this.layoutId,
        textInfo = this.textInfo,
        unresolvedNodeId = this.unresolvedNodeId,
        unresolvedName = this.unresolvedName,
        layoutNode = this,
        parent = parent,
        computedLayout = this.computedLayout,
        needsChildRender = this.needsChildRender,
    )

private fun SquooshResolvedNode.cloneSelfAndChildren(
    parent: SquooshResolvedNode?
): SquooshResolvedNode {
    val n = this.cloneSelf(parent)
    var child = this.firstChild
    var prevChild: SquooshResolvedNode? = null
    while (child != null) {
        val c = child.cloneSelfAndChildren(n)
        if (n.firstChild == null) n.firstChild = c
        if (prevChild != null) prevChild.nextSibling = c
        prevChild = c
        child = child.nextSibling
    }
    return n
}

private fun mergeRecursive(
    from: SquooshResolvedNode,
    to: SquooshResolvedNode,
    parent: SquooshResolvedNode?,
    anims: ArrayList<SquooshAnimatedItem>,
    alreadyMatchedSet: HashSet<Int>,
    customVariantTransition: CustomVariantTransition?,
    variableState: VariableState,
    parentTransition: AnimationTransition = DEFAULT_TRANSITION,
    sourceVariant: String? = null,
    targetVariant: String? = null,
    isTransitionRoot: Boolean = false,
): SquooshResolvedNode {
    // We have an exact match on `from` and `to`, so we can construct various animation controls to
    // go between them in a third node. Then we need to inspect the children and match them on name.
    //
    // We either got called based on a name match (i.e.: this function recursing over children and
    // looking up children in the "to" tree using the names of children in the "from" tree) or an id
    // match (i.e.: the ids of two nodes corresponding to the same component instance).
    //
    // We have a few cases to consider here:
    //  1. The nodes match and don't need to be morphed into each other. In this case we can do just
    //     a layout / transform / in-place style animation on one of them and then inspect the
    //     children to find matches.
    //  2. The nodes don't match. In this case, we do a crossfade and layout animation on both trees
    //     where the "from" is outgoing (it will fade away) and the "to" is incoming (it will fade
    //     in).
    //  3. When looking at children in (1), we have three cases!
    //      - we find a matching child and it goes to case (1) or (2) above.
    //      - we don't find a matching child in "from" for a child in "to", so this gets an outgoing
    //        animation (it fades out)
    //      - we don't find a matching child in "to" for a child in "from", so this gets an incoming
    //        animation (it fades in)

    val rootTimelines = (parentTransition as? TimelineAwareTransition)?.timelines ?: emptyMap()

    // Check per-node AnimationOverride on `to` (falling back to `from`), reusing
    // VariantTransitionResolver.
    val nodeOverrideProto =
        VariantTransitionResolver.extractExplicitOverride(to.style)
            ?: VariantTransitionResolver.extractExplicitOverride(from.style)
    val resolvedNodeOverride =
        VariantTransitionResolver.resolveNodeOverride(
            nodeOverrideProto,
            sourceVariant,
            targetVariant,
        )

    val activeRootTimelines: Map<String, CustomTimeline> =
        when (resolvedNodeOverride) {
            is ResolvedNodeOverride.Instant -> emptyMap()
            is ResolvedNodeOverride.Animate ->
                when {
                    resolvedNodeOverride.timelines.isEmpty() -> rootTimelines
                    rootTimelines.isEmpty() -> resolvedNodeOverride.timelines
                    else -> rootTimelines + resolvedNodeOverride.timelines
                }
            null -> rootTimelines
        }

    // If there is a custom variant transition between the FROM and TO nodes, use it. Otherwise
    // apply any per-node AnimationOverride, or inherit the parent transition.
    val customTx = customVariantTransition?.invoke(VariantTransitionContext(from.view, to.view))
    val transition: AnimationTransition =
        when {
            customTx != null -> customTx
            resolvedNodeOverride is ResolvedNodeOverride.Instant ->
                SmartAnimateTransition(snap(0), 0)
            resolvedNodeOverride is ResolvedNodeOverride.Animate -> {
                val overrideTx = resolvedNodeOverride.transition
                if (overrideTx != null) {
                    if (rootTimelines.isEmpty()) {
                        overrideTx
                    } else {
                        // Preserve component-root timelines for descendants when an intermediate
                        // node defines its own AnimationOverride (bare keys remain ignored on
                        // descendants because recursive mergeRecursive calls pass
                        // isTransitionRoot = false).
                        TimelineAnimationTransition(
                            transition = overrideTx.animationSpec(),
                            delayMillis = overrideTx.delayMillis(),
                            timelines = activeRootTimelines,
                            singleIterationDurationNanos = overrideTx.singleIterationDurationNanos,
                            repeatCount = overrideTx.repeatCount,
                            isLoopForever = overrideTx.isLoopForever,
                            repeatType = overrideTx.repeatType,
                            playbackDirection = overrideTx.playbackDirection,
                        )
                    }
                } else {
                    val parentTl = parentTransition as? TimelineAwareTransition
                    TimelineAnimationTransition(
                        transition = parentTransition.animationSpec(),
                        delayMillis = parentTransition.delayMillis(),
                        timelines = activeRootTimelines,
                        singleIterationDurationNanos = parentTl?.singleIterationDurationNanos,
                        repeatCount = parentTl?.repeatCount,
                        isLoopForever = parentTl?.isLoopForever ?: false,
                        repeatType = parentTl?.repeatType,
                        playbackDirection = parentTl?.playbackDirection,
                    )
                }
            }
            else -> parentTransition
        }

    // Scope timelines to this node: child-targeted "<NodeName>-<prop>" keys resolve on matching
    // descendants while bare keys only apply to the node that directly owns the override.
    val nodeTimelines: Map<String, CustomTimeline> =
        when {
            resolvedNodeOverride is ResolvedNodeOverride.Instant -> emptyMap()
            resolvedNodeOverride is ResolvedNodeOverride.Animate &&
                resolvedNodeOverride.timelines.isNotEmpty() -> {
                val inherited =
                    extractNodeTimelines(
                        rootTimelines,
                        to.view.name,
                        from.view.name,
                        includeBareKeys = false,
                    )
                val own =
                    extractNodeTimelines(
                        resolvedNodeOverride.timelines,
                        to.view.name,
                        from.view.name,
                        includeBareKeys = true,
                    )
                if (inherited.isEmpty()) own else inherited + own
            }
            else ->
                extractNodeTimelines(
                    rootTimelines,
                    to.view.name,
                    from.view.name,
                    includeBareKeys = isTransitionRoot,
                )
        }

    if (isTweenable(from.view, to.view)) {
        // Clone the "to" node.
        val n = to.cloneSelf(parent)
        var previousChild: SquooshResolvedNode? = null
        // In this case, we need to recurse over all of the children and see if we can merge those,
        // too.
        val matchedSet = HashSet<String>()
        var child = to.firstChild
        while (child != null) {
            val matchingFromChild = findChildNamed(from, child.view.name, alreadyMatchedSet)
            if (matchingFromChild != null) {
                // We have a match. Remember it so that we can more quickly test all of the "from"
                // children later.
                matchedSet.add(child.view.name)
                // Also remember that we visited this node in the whole tree, so we won't match
                // against it again, in the case that there are many children with the same name
                alreadyMatchedSet.add(matchingFromChild.layoutId)

                // Create the animation for this one.
                val c =
                    mergeRecursive(
                        matchingFromChild,
                        child,
                        n,
                        anims,
                        alreadyMatchedSet,
                        customVariantTransition,
                        variableState,
                        transition,
                        sourceVariant = sourceVariant,
                        targetVariant = targetVariant,
                    )
                if (previousChild != null) previousChild.nextSibling = c else n.firstChild = c
                previousChild = c
            } else {
                // No match; this is an incoming child, so clone it including children and give it
                // a fade in animation.
                val c = child.cloneSelfAndChildren(n)
                if (previousChild != null) previousChild.nextSibling = c else n.firstChild = c
                previousChild = c

                anims.add(SquooshAnimatedFadeIn(c, transition))
            }

            // Sometimes when we do a merge, we actually end up with multiple nodes (because we
            // chose to do a crossfade). In this case, `previousChild` actually isn't the last
            // child and we need to catch it up.
            while (previousChild?.nextSibling != null) previousChild = previousChild.nextSibling

            child = child.nextSibling
        }

        // Now look at all of the "from" children which didn't match anything in "to" and create
        // a fade out animation for them.
        child = from.firstChild
        while (child != null) {
            if (!matchedSet.contains(child.view.name)) {
                val c = child.cloneSelfAndChildren(n)
                if (previousChild != null) previousChild.nextSibling = c else n.firstChild = c
                previousChild = c

                anims.add(SquooshAnimatedFadeOut(c, transition))
            }
            child = child.nextSibling
        }

        // Now see what kind of animations we can make; starting with a layout animation.
        anims.add(SquooshAnimatedLayout(n, from, to, transition, nodeTimelines))

        val fromShape = from.view.data.containerOrNull?.shapeOrNull
        val toShape = to.view.data.containerOrNull?.shapeOrNull

        // Unified RECT / ROUND_RECT / VECTOR_RECT corner-radius morphing.
        if (isRectLikeShape(fromShape) && isRectLikeShape(toShape)) {
            val hasCornerTimeline =
                nodeTimelines.containsKey(TimelineKeys.CORNER_RADIUS) ||
                    TimelineKeys.CORNER_RADII_KEYS.any { nodeTimelines.containsKey(it) }
            if (fromShape != toShape || hasCornerTimeline) {
                anims.add(
                    SquooshAnimatedShape(
                        n,
                        fromShape!!,
                        toShape!!,
                        variableState,
                        transition,
                        nodeTimelines,
                    )
                )
            }
        }

        // Arc transitions (including stale baked-path clearing when arc geometry OR bounds/size
        // animate).
        val fromArc = fromShape?.arcOrNull
        val toArc = toShape?.arcOrNull
        if (fromArc != null && toArc != null) {
            val sizeAnimates =
                from.computedLayout?.let { fl ->
                    to.computedLayout?.let { tl ->
                        abs(fl.width - tl.width) > FLOAT_EPSILON ||
                            abs(fl.height - tl.height) > FLOAT_EPSILON
                    }
                }
                    ?: (abs(from.view.style.fixedWidth(1f) - to.view.style.fixedWidth(1f)) >
                        FLOAT_EPSILON ||
                        abs(from.view.style.fixedHeight(1f) - to.view.style.fixedHeight(1f)) >
                            FLOAT_EPSILON) ||
                    nodeTimelines.containsKey(TimelineKeys.WIDTH) ||
                    nodeTimelines.containsKey(TimelineKeys.HEIGHT)
            val hasArcTimeline =
                nodeTimelines.containsKey(TimelineKeys.ARC_DATA) ||
                    nodeTimelines.containsKey(TimelineKeys.CORNER_RADIUS)
            if (fromArc != toArc || sizeAnimates || hasArcTimeline) {
                anims.add(
                    SquooshAnimatedArc(
                        n,
                        fromArc,
                        toArc,
                        transition,
                        sizeAnimates = sizeAnimates,
                        timelines = nodeTimelines,
                    )
                )
            }
        }

        // In-place style animations (fills, strokes, shadows, shaders, meters).
        if (
            needsContainerStyleTween(from.style, to.style) ||
                TimelineKeys.hasStyleTimeline(nodeTimelines)
        ) {
            anims.add(SquooshAnimatedStyle(n, from, to, variableState, transition, nodeTimelines))
        }

        // In-place typography animations (textColor, fontSize, fontWeight, letterSpacing,
        // textShadow).
        if (from.view.data.hasText() && to.view.data.hasText()) {
            if (
                needsTextStyleTween(from.style, to.style) ||
                    TimelineKeys.hasTextTimeline(nodeTimelines)
            ) {
                anims.add(
                    SquooshAnimatedTextStyle(n, from, to, variableState, transition, nodeTimelines)
                )
            }
        }

        return n
    } else {
        // Ok, we need to clone both the "from" and "to" and make a crossfade animation between
        // them.
        val fromClone = from.cloneSelfAndChildren(parent)
        val toClone = to.cloneSelfAndChildren(parent)
        fromClone.nextSibling = toClone

        anims.add(SquooshAnimatedFadeOut(fromClone, transition))
        anims.add(SquooshAnimatedFadeIn(toClone, transition))
        if (shouldScale(from, to)) {
            anims.add(SquooshAnimatedScale(fromClone, from, to, true, transition))
            anims.add(SquooshAnimatedScale(toClone, from, to, false, transition))
        } else {
            anims.add(SquooshAnimatedLayout(fromClone, from, to, transition, nodeTimelines))
            anims.add(SquooshAnimatedLayout(toClone, from, to, transition, nodeTimelines))
        }

        return fromClone
    }
}

// Find nodes where we want to have animation; this is typically from a component CHANGE_TO
private fun findNode(n: SquooshResolvedNode, toId: String, fromId: String?): SquooshResolvedNode? {
    // Return the node if its view id matches toId and, if there is a fromId, the fromId matches
    // the node's unresolvedNodeId. This ensures that if there are multiple component instances
    // where some have changed to a different variant, we don't return the wrong component instance
    // since all the changed variants could have the same view id.
    if (n.view.id == toId && (fromId == null || n.unresolvedNodeId == fromId)) return n
    var child = n.firstChild
    while (child != null) {
        val found = findNode(child, toId, fromId)
        if (found != null) return found
        child = child.nextSibling
    }
    return null
}

private fun findChildNamed(
    parent: SquooshResolvedNode,
    name: String,
    alreadyMatchedSet: HashSet<Int>,
): SquooshResolvedNode? {
    var child = parent.firstChild
    while (child != null) {
        if (child.view.name == name && !alreadyMatchedSet.contains(child.layoutId)) return child
        child = child.nextSibling
    }
    return null
}

// We can tween between two views in-place (and thus don't need to crossfade both subtrees) if:
//  - They are both Containers with compatible shapes (unified RECT/ROUND_RECT/VECTOR_RECT or ARC),
//    or they have matching shaders with tweenable uniforms.
//  - They are both Text nodes with the same text content and font family (allowing in-place
//    typography, color, and shadow transitions).
// Style differences (fills, strokes, shadows, shaders, meters, typography) are tweened in-place.
internal fun isTweenable(a: View, b: View): Boolean {
    val aShape = a.data.containerOrNull?.shapeOrNull
    val bShape = b.data.containerOrNull?.shapeOrNull
    if (isRectLikeShape(aShape) && isRectLikeShape(bShape)) return true
    if (aShape?.hasArc() == true && bShape?.hasArc() == true) return true

    val aText = a.data.textOrNull
    val bText = b.data.textOrNull
    if (
        aText != null &&
            bText != null &&
            aText.content == bText.content &&
            aText.resName == bText.resName &&
            a.style.nodeStyle.fontFamily == b.style.nodeStyle.fontFamily
    ) {
        return true
    }

    if (isShaderTweenable(a.style.nodeStyle.shaderDataOrNull, b.style.nodeStyle.shaderDataOrNull)) {
        return true
    }
    if (
        isShaderTweenable(
            a.style.nodeStyle.strokeOrNull?.shaderDataOrNull,
            b.style.nodeStyle.strokeOrNull?.shaderDataOrNull,
        )
    ) {
        return true
    }
    return false
}

internal fun needsContainerStyleTween(a: ViewStyle, b: ViewStyle): Boolean {
    val an = a.nodeStyle
    val bn = b.nodeStyle
    if (an.backgroundsList != bn.backgroundsList) return true
    if (an.stroke != bn.stroke) return true
    if (an.boxShadowsList != bn.boxShadowsList) return true
    if (an.shaderDataOrNull != bn.shaderDataOrNull) return true
    if (an.meterDataOrNull != bn.meterDataOrNull) return true
    return false
}

internal fun needsTextStyleTween(a: ViewStyle, b: ViewStyle): Boolean {
    val an = a.nodeStyle
    val bn = b.nodeStyle
    if (protoVersionsFontColor(a) != protoVersionsFontColor(b)) return true
    if (an.fontSize != bn.fontSize) return true
    if (an.fontWeight != bn.fontWeight) return true
    if (an.hasLetterSpacing() != bn.hasLetterSpacing() || an.letterSpacing != bn.letterSpacing) {
        return true
    }
    if (an.textShadowOrNull != bn.textShadowOrNull) return true
    return false
}

internal fun needsStyleTween(a: ViewStyle, b: ViewStyle): Boolean {
    return needsContainerStyleTween(a, b) || needsTextStyleTween(a, b)
}

private fun isShaderTweenable(a: ShaderData?, b: ShaderData?): Boolean {
    if (a == null || b == null) {
        return false
    }

    // Only tweenable when they are not animating shaders
    if (a.shaderUniformsMap.containsKey(ShaderHelper.UNIFORM_TIME)) return false
    // Only tweenable when they have the same uniforms
    if (a.shaderUniformsMap.keys != b.shaderUniformsMap.keys) return false
    // Only tweenable when they have the same shader. The shader code might be a long string,
    // we do a hashcode comparison for improved efficiency.
    if (a.shader.hashCode() != b.shader.hashCode()) return false
    if (
        a.hasShaderFallbackColor() != b.hasShaderFallbackColor() ||
            a.shaderFallbackColor != b.shaderFallbackColor
    ) {
        return true
    }

    a.shaderUniformsMap
        .filterValues {
            it.value.valueTypeCase in
                arrayOf(
                    ValueTypeCase.FLOAT_VALUE,
                    ValueTypeCase.FLOAT_VEC_VALUE,
                    ValueTypeCase.FLOAT_COLOR_VALUE,
                )
        }
        .forEach { (key, value) ->
            if (
                b.shaderUniformsMap[key]?.value?.floatVecValueOrNull?.floatsCount !=
                    value.value.floatVecValueOrNull?.floatsCount
            ) {
                // When this happens, it means one of the float vec uniform value is corrupted.
                return false
            }
            if (b.shaderUniformsMap[key]?.value != value.value) {
                return true
            }
        }
    return false
}

// Return true if we should do a scale animation instead of a layout size animation
private fun shouldScale(from: SquooshResolvedNode, to: SquooshResolvedNode): Boolean {
    val fromData = from.view.data
    val toData = to.view.data

    if (
        fromData.containerOrNull?.shapeOrNull?.hasPath() == true &&
            toData.containerOrNull?.shapeOrNull?.hasPath() == true
    ) {
        return true
    } else {
        val fromText = fromData.textOrNull ?: return false
        val toText = toData.textOrNull ?: return false
        return (fromText.content == toText.content &&
            fromText.resName == toText.resName &&
            from.style.nodeStyle.fontFamily == to.style.nodeStyle.fontFamily)
    }
}

private fun ViewStyle.withNodeStyle(delta: (NodeStyle.Builder) -> Unit): ViewStyle {
    val builder = toBuilder()
    val nodeStyleBuilder = nodeStyle.toBuilder()
    delta(nodeStyleBuilder)
    builder.nodeStyle = nodeStyleBuilder.build()
    return builder.build()
}
