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

import com.android.designcompose.VariableState
import com.android.designcompose.definition.element.Background
import com.android.designcompose.definition.element.BackgroundKt.colorStop
import com.android.designcompose.definition.element.Color
import com.android.designcompose.definition.element.StrokeWeight
import com.android.designcompose.definition.element.StrokeWeightKt.individual
import com.android.designcompose.definition.element.ViewShape
import com.android.designcompose.definition.element.ViewShapeKt.vectorArc
import com.android.designcompose.definition.element.color
import com.android.designcompose.definition.element.colorOrNull
import com.android.designcompose.definition.element.strokeWeight
import com.android.designcompose.definition.modifier.AffineTransform
import com.android.designcompose.definition.modifier.BoxShadow
import com.android.designcompose.definition.modifier.BoxShadowKt.shadow
import com.android.designcompose.definition.modifier.ShadowBox
import com.android.designcompose.definition.modifier.TextShadow
import com.android.designcompose.definition.modifier.affineTransform
import com.android.designcompose.definition.modifier.boxShadow
import com.android.designcompose.definition.modifier.textShadow
import com.android.designcompose.definition.plugin.MeterData
import com.android.designcompose.definition.plugin.arcMeterData
import com.android.designcompose.definition.plugin.meterData
import com.android.designcompose.definition.plugin.progressBarMeterData
import com.android.designcompose.definition.plugin.progressMarkerMeterData
import com.android.designcompose.definition.plugin.rotationMeterData
import designcompose.definition.animation.Animationspec
import designcompose.definition.animation.Animationspec.CustomKeyframeValue
import designcompose.definition.animation.Animationspec.CustomTimeline
import designcompose.definition.animation.Animationspec.GradientStopValue
import designcompose.definition.animation.Animationspec.GradientValue
import designcompose.definition.animation.Animationspec.ShadowListValue
import designcompose.definition.animation.Animationspec.ShadowValue
import designcompose.definition.animation.Animationspec.Transform2DValue
import designcompose.definition.animation.arcDataValue
import designcompose.definition.animation.cornerRadiiValue
import designcompose.definition.animation.customKeyframeValue
import designcompose.definition.animation.gradientStopValue
import designcompose.definition.animation.gradientValue
import designcompose.definition.animation.meterDataValue
import designcompose.definition.animation.rgbaValue
import designcompose.definition.animation.shadowListValue
import designcompose.definition.animation.shadowValue
import designcompose.definition.animation.strokeWeightsValue
import designcompose.definition.animation.transform2DValue
import kotlin.math.abs

internal object TimelineKeys {
    const val OPACITY = "opacity"
    const val ROTATION = "rotation"
    const val X = "x"
    const val Y = "y"
    const val WIDTH = "width"
    const val HEIGHT = "height"

    const val CORNER_RADIUS = "cornerRadius"
    const val TOP_LEFT_RADIUS = "topLeftRadius"
    const val TOP_RIGHT_RADIUS = "topRightRadius"
    const val BOTTOM_RIGHT_RADIUS = "bottomRightRadius"
    const val BOTTOM_LEFT_RADIUS = "bottomLeftRadius"
    val CORNER_RADII_KEYS =
        arrayOf(TOP_LEFT_RADIUS, TOP_RIGHT_RADIUS, BOTTOM_RIGHT_RADIUS, BOTTOM_LEFT_RADIUS)

    const val ARC_DATA = "arcData"

    const val FILLS = "fills"
    const val FILLS_PREFIX = "fills."
    const val STROKES = "strokes"
    const val STROKES_PREFIX = "strokes."
    const val STROKE_PREFIX = "stroke"

    const val STROKE_WEIGHT = "strokeWeight"
    const val STROKE_WEIGHTS = "strokeWeights"
    const val STROKE_TOP_WEIGHT = "strokeTopWeight"
    const val STROKE_RIGHT_WEIGHT = "strokeRightWeight"
    const val STROKE_BOTTOM_WEIGHT = "strokeBottomWeight"
    const val STROKE_LEFT_WEIGHT = "strokeLeftWeight"
    val STROKE_EDGE_KEYS =
        arrayOf(STROKE_TOP_WEIGHT, STROKE_RIGHT_WEIGHT, STROKE_BOTTOM_WEIGHT, STROKE_LEFT_WEIGHT)

    const val BOX_SHADOW = "boxShadow"
    const val SHADER_FALLBACK_COLOR = "shaderFallbackColor"
    const val SHADER_UNIFORM_PREFIX = "shaderUniform."
    const val METER_DATA = "meterData"

    const val TEXT_COLOR = "textColor"
    const val FONT_SIZE = "fontSize"
    const val FONT_WEIGHT = "fontWeight"
    const val LETTER_SPACING = "letterSpacing"
    const val TEXT_SHADOW = "textShadow"

    fun layerSolid(prefix: String, index: Int): String = "$prefix.$index.solid"

    fun layerGradient(prefix: String, index: Int): String = "$prefix.$index.gradient"

    fun layerGradientStops(prefix: String, index: Int): String = "$prefix.$index.gradient.stops"

    fun layerImageTransform(prefix: String, index: Int): String = "$prefix.$index.imageTransform"

    fun hasStrokeTimeline(timelines: Map<String, CustomTimeline>): Boolean =
        timelines.keys.any { it.startsWith(STROKES_PREFIX) || it.startsWith(STROKE_PREFIX) }

    fun hasStyleTimeline(timelines: Map<String, CustomTimeline>): Boolean =
        timelines.keys.any { it.startsWith(FILLS_PREFIX) } ||
            hasStrokeTimeline(timelines) ||
            timelines.containsKey(BOX_SHADOW) ||
            timelines.containsKey(SHADER_FALLBACK_COLOR) ||
            timelines.keys.any { it.startsWith(SHADER_UNIFORM_PREFIX) } ||
            timelines.containsKey(METER_DATA)

    fun hasTextTimeline(timelines: Map<String, CustomTimeline>): Boolean =
        timelines.containsKey(TEXT_COLOR) ||
            timelines.containsKey(FONT_SIZE) ||
            timelines.containsKey(FONT_WEIGHT) ||
            timelines.containsKey(LETTER_SPACING) ||
            timelines.containsKey(TEXT_SHADOW)
}

internal fun stripCustomKeySuffix(key: String): String {
    val idx = key.indexOf("-custom-")
    return if (idx >= 0) key.substring(0, idx) else key
}

private fun normalizeTimelinePropertyKey(key: String): String =
    if (key.endsWith(".gradient.stops")) key.removeSuffix(".stops") else key

private fun isBareTimelineKey(key: String): Boolean =
    key.startsWith(TimelineKeys.SHADER_UNIFORM_PREFIX) || !key.contains('-')

/**
 * Extracts timelines applicable to a single node from a component/root timeline map:
 * - Bare property keys (e.g. `"opacity"`, `"fills.0.solid"`, `"boxShadow-custom-1"`) are included
 *   ONLY when [includeBareKeys] is true (i.e. on the node that directly owns the override).
 * - Node-targeted keys matching `"${toName}-<prop>"` or `"${fromName}-<prop>"` (after stripping any
 *   `"-custom-*"` suffix) have the `"<NodeName>-"` prefix stripped and always take precedence over
 *   bare keys on the same property.
 */
internal fun extractNodeTimelines(
    timelines: Map<String, CustomTimeline>,
    toName: String,
    fromName: String?,
    includeBareKeys: Boolean,
): Map<String, CustomTimeline> {
    if (timelines.isEmpty()) return emptyMap()
    val result = LinkedHashMap<String, CustomTimeline>()
    if (includeBareKeys) {
        for ((rawKey, timeline) in timelines) {
            val key = normalizeTimelinePropertyKey(stripCustomKeySuffix(rawKey))
            if (isBareTimelineKey(key)) {
                result[key] = timeline
            }
        }
    }
    val toPrefix = if (toName.isNotEmpty()) "$toName-" else null
    val fromPrefix = if (!fromName.isNullOrEmpty() && fromName != toName) "$fromName-" else null
    for ((rawKey, timeline) in timelines) {
        val key = stripCustomKeySuffix(rawKey)
        val prop =
            when {
                toPrefix != null && key.startsWith(toPrefix) -> key.removePrefix(toPrefix)
                fromPrefix != null && key.startsWith(fromPrefix) -> key.removePrefix(fromPrefix)
                else -> null
            }
        if (!prop.isNullOrEmpty()) {
            result[normalizeTimelinePropertyKey(prop)] = timeline
        }
    }
    return result
}

internal data class TimelineSegment(
    val start: CustomKeyframeValue,
    val end: CustomKeyframeValue,
    val t: Float,
)

private fun sortedKeyframes(
    keyframes: List<Animationspec.CustomKeyframe>
): List<Animationspec.CustomKeyframe> {
    for (i in 1 until keyframes.size) {
        if (keyframes[i].fraction < keyframes[i - 1].fraction) {
            return keyframes.sortedBy { it.fraction }
        }
    }
    return keyframes
}

internal fun evaluateCustomTimelineSegment(
    timeline: CustomTimeline,
    startValue: CustomKeyframeValue,
    endValue: CustomKeyframeValue,
    fraction: Float,
    isReverse: Boolean = false,
): TimelineSegment {
    val keyframes = sortedKeyframes(timeline.keyframesList)
    if (fraction <= 0f) {
        val boundary = keyframes.firstOrNull()?.takeIf { it.fraction <= 0f }?.value ?: startValue
        return TimelineSegment(boundary, boundary, 0f)
    }
    if (fraction >= 1f) {
        val boundary = keyframes.lastOrNull()?.takeIf { it.fraction >= 1f }?.value ?: endValue
        return TimelineSegment(boundary, boundary, 1f)
    }

    var kf1Fraction = 0f
    var kf1Value = startValue
    var kf2Fraction = 1f
    var kf2Value = endValue
    var easingProto: Animationspec.Easing? =
        if (timeline.hasTargetEasing()) timeline.targetEasing else null

    if (keyframes.isNotEmpty()) {
        val first = keyframes.first()
        val beforeFirst = if (isReverse) fraction <= first.fraction else fraction < first.fraction
        if (beforeFirst) {
            kf2Fraction = first.fraction
            kf2Value = first.value
            easingProto = if (first.hasEasing()) first.easing else null
        } else {
            var found = false
            for (i in 0 until keyframes.size - 1) {
                val inSegment =
                    if (isReverse) {
                        fraction > keyframes[i].fraction && fraction <= keyframes[i + 1].fraction
                    } else {
                        fraction >= keyframes[i].fraction && fraction < keyframes[i + 1].fraction
                    }
                if (inSegment) {
                    kf1Fraction = keyframes[i].fraction
                    kf1Value = keyframes[i].value
                    kf2Fraction = keyframes[i + 1].fraction
                    kf2Value = keyframes[i + 1].value
                    easingProto =
                        if (keyframes[i + 1].hasEasing()) keyframes[i + 1].easing else null
                    found = true
                    break
                }
            }
            if (!found) {
                val last = keyframes.last()
                kf1Fraction = last.fraction
                kf1Value = last.value
                kf2Fraction = 1f
                kf2Value = endValue
                easingProto = if (timeline.hasTargetEasing()) timeline.targetEasing else null
            }
        }
    }

    val duration = kf2Fraction - kf1Fraction
    if (duration <= 1e-5f) {
        return if (isReverse) TimelineSegment(kf1Value, kf1Value, 0f)
        else TimelineSegment(kf2Value, kf2Value, 1f)
    }

    val localT = ((fraction - kf1Fraction) / duration).coerceIn(0f, 1f)
    val easedT = ProtoEasingEvaluator.evaluate(easingProto, localT, isReverse)
    return TimelineSegment(kf1Value, kf2Value, easedT)
}

internal fun evaluateScalarTimeline(
    timeline: CustomTimeline,
    from: Float,
    to: Float,
    rawProgress: Float,
    isReverse: Boolean = false,
): Float {
    val seg =
        evaluateCustomTimelineSegment(
            timeline,
            customKeyframeValue { scalar = from },
            customKeyframeValue { scalar = to },
            rawProgress,
            isReverse,
        )
    return if (seg.start.hasScalar() && seg.end.hasScalar()) {
        lerpFloat(seg.start.scalar, seg.end.scalar, seg.t)
    } else {
        lerpFloat(from, to, rawProgress)
    }
}

internal fun evaluateRotationTimeline(
    timeline: CustomTimeline,
    from: Float,
    to: Float,
    rawProgress: Float,
    shortestPath: Boolean,
    isReverse: Boolean = false,
): Float {
    val useShortest =
        shortestPath &&
            timeline.keyframesList.none { it.value.hasScalar() && abs(it.value.scalar) > 180f }
    val seg =
        evaluateCustomTimelineSegment(
            timeline,
            customKeyframeValue { scalar = from },
            customKeyframeValue { scalar = to },
            rawProgress,
            isReverse,
        )
    return if (seg.start.hasScalar() && seg.end.hasScalar()) {
        val a = seg.start.scalar
        val b = seg.end.scalar
        if (useShortest) {
            a + shortestAngleDelta(a, b, 180f) * seg.t
        } else {
            lerpFloat(a, b, seg.t)
        }
    } else if (useShortest) {
        from + shortestAngleDelta(from, to, 180f) * rawProgress
    } else {
        lerpFloat(from, to, rawProgress)
    }
}

private fun keyframeToCornerRadii(v: CustomKeyframeValue): FloatArray? =
    when {
        v.hasRadii() ->
            floatArrayOf(v.radii.topLeft, v.radii.topRight, v.radii.bottomRight, v.radii.bottomLeft)
        v.hasScalar() -> floatArrayOf(v.scalar, v.scalar, v.scalar, v.scalar)
        else -> null
    }

internal fun evaluateCornerRadiiTimeline(
    timeline: CustomTimeline,
    from: FloatArray,
    to: FloatArray,
    rawProgress: Float,
    isReverse: Boolean = false,
): FloatArray {
    val startVal = customKeyframeValue {
        radii = cornerRadiiValue {
            topLeft = from[0]
            topRight = from[1]
            bottomRight = from[2]
            bottomLeft = from[3]
        }
    }
    val endVal = customKeyframeValue {
        radii = cornerRadiiValue {
            topLeft = to[0]
            topRight = to[1]
            bottomRight = to[2]
            bottomLeft = to[3]
        }
    }
    val seg = evaluateCustomTimelineSegment(timeline, startVal, endVal, rawProgress, isReverse)
    val a = keyframeToCornerRadii(seg.start)
    val b = keyframeToCornerRadii(seg.end)
    if (a != null && b != null) {
        return FloatArray(4) { i -> lerpFloat(a[i], b[i], seg.t) }
    }
    return FloatArray(4) { i -> lerpFloat(from[i], to[i], rawProgress) }
}

internal fun evaluateColorTimeline(
    timeline: CustomTimeline,
    from: Color,
    to: Color,
    rawProgress: Float,
    isReverse: Boolean = false,
): Color {
    val seg =
        evaluateCustomTimelineSegment(
            timeline,
            customKeyframeValue { color = protoColorToRgbaValue(from) },
            customKeyframeValue { color = protoColorToRgbaValue(to) },
            rawProgress,
            isReverse,
        )
    return if (seg.start.hasColor() && seg.end.hasColor()) {
        interpolateProtoColor(
            rgbaValueToProtoColor(seg.start.color),
            rgbaValueToProtoColor(seg.end.color),
            seg.t,
        )
    } else {
        interpolateProtoColor(from, to, rawProgress)
    }
}

private fun backgroundToGradientKeyframe(
    bg: Background?,
    counterpart: Background?,
    variableState: VariableState,
): CustomKeyframeValue {
    fun extractStops(source: Background?, zeroAlpha: Boolean): List<GradientStopValue>? {
        fun stopsFrom(list: List<Background.ColorStop>): List<GradientStopValue> =
            list.map { s ->
                val c = resolveProtoColor(s.colorOrNull, variableState)
                gradientStopValue {
                    position = s.position
                    color = rgbaValue {
                        r = c.r
                        g = c.g
                        b = c.b
                        a = if (zeroAlpha) 0 else c.a
                    }
                }
            }
        return when (source?.backgroundTypeCase) {
            Background.BackgroundTypeCase.LINEAR_GRADIENT ->
                stopsFrom(source.linearGradient.colorStopsList)
            Background.BackgroundTypeCase.ANGULAR_GRADIENT ->
                stopsFrom(source.angularGradient.colorStopsList)
            Background.BackgroundTypeCase.RADIAL_GRADIENT ->
                stopsFrom(source.radialGradient.colorStopsList)
            Background.BackgroundTypeCase.SOLID -> {
                val c = resolveProtoColor(source.solid, variableState)
                val rgba = rgbaValue {
                    r = c.r
                    g = c.g
                    b = c.b
                    a = if (zeroAlpha) 0 else c.a
                }
                listOf(
                    gradientStopValue {
                        position = 0f
                        color = rgba
                    },
                    gradientStopValue {
                        position = 1f
                        color = rgba
                    },
                )
            }
            else -> null
        }
    }

    val stops =
        extractStops(bg, zeroAlpha = false)
            ?: extractStops(counterpart, zeroAlpha = true)
            ?: run {
                val zero = rgbaValue {
                    r = 0
                    g = 0
                    b = 0
                    a = 0
                }
                listOf(
                    gradientStopValue {
                        position = 0f
                        color = zero
                    },
                    gradientStopValue {
                        position = 1f
                        color = zero
                    },
                )
            }
    return customKeyframeValue { gradient = gradientValue { this.stops.addAll(stops) } }
}

private fun gradientValueToStops(gv: GradientValue): List<Background.ColorStop> =
    gv.stopsList.map { s ->
        colorStop {
            position = s.position
            color = protoColorToColorOrVar(rgbaValueToProtoColor(s.color))
        }
    }

internal fun evaluateGradientTimeline(
    timeline: CustomTimeline,
    fromBg: Background?,
    toBg: Background?,
    rawProgress: Float,
    easedProgress: Float,
    variableState: VariableState,
    isReverse: Boolean = false,
): Background? {
    val startKf = backgroundToGradientKeyframe(fromBg, toBg, variableState)
    val endKf = backgroundToGradientKeyframe(toBg, fromBg, variableState)
    val seg = evaluateCustomTimelineSegment(timeline, startKf, endKf, rawProgress, isReverse)
    val rawStartStops =
        if (seg.start.hasGradient()) gradientValueToStops(seg.start.gradient) else null
    val rawEndStops = if (seg.end.hasGradient()) gradientValueToStops(seg.end.gradient) else null
    val stops1 =
        rawStartStops
            ?: if (seg.start.hasColor()) {
                solidAsGradientStops(
                    rgbaValueToProtoColor(seg.start.color),
                    rawEndStops ?: emptyList(),
                )
            } else {
                return null
            }
    val stops2 =
        rawEndStops
            ?: if (seg.end.hasColor()) {
                solidAsGradientStops(
                    rgbaValueToProtoColor(seg.end.color),
                    rawStartStops ?: emptyList(),
                )
            } else {
                return null
            }
    val interpStops = interpolateColorStops(stops1, stops2, seg.t, variableState)
    return interpolateGradientGeometry(fromBg, toBg, easedProgress, interpStops)
}

internal fun evaluateImageTransformTimeline(
    timeline: CustomTimeline,
    from: AffineTransform?,
    to: AffineTransform?,
    rawProgress: Float,
    isReverse: Boolean = false,
): AffineTransform {
    fun toVal(a: AffineTransform): CustomKeyframeValue = customKeyframeValue {
        transform = transform2DValue {
            m00 = a.m11
            m01 = a.m12
            m02 = a.m31
            m10 = a.m21
            m11 = a.m22
            m12 = a.m32
        }
    }
    fun fromVal(v: Transform2DValue): AffineTransform = affineTransform {
        m11 = v.m00
        m12 = v.m01
        m31 = v.m02
        m21 = v.m10
        m22 = v.m11
        m32 = v.m12
    }
    val f = from ?: IDENTITY_AFFINE_TRANSFORM
    val t = to ?: IDENTITY_AFFINE_TRANSFORM
    val seg = evaluateCustomTimelineSegment(timeline, toVal(f), toVal(t), rawProgress, isReverse)
    return if (seg.start.hasTransform() && seg.end.hasTransform()) {
        interpolateImageTransform(fromVal(seg.start.transform), fromVal(seg.end.transform), seg.t)
            ?: t
    } else {
        interpolateImageTransform(f, t, rawProgress) ?: t
    }
}

internal fun evaluateArcTimeline(
    timeline: CustomTimeline,
    fromArc: ViewShape.VectorArc,
    toArc: ViewShape.VectorArc,
    baseArc: ViewShape.VectorArc,
    rawProgress: Float,
    isReverse: Boolean = false,
): ViewShape.VectorArc {
    // VectorArc stores CCW degrees (ComputePaths negates start/sweep when drawing on Canvas),
    // while Figma/proto ArcDataValue stores CW radians. Negate at the boundary and align
    // endpoints before interpolating so opposite-sweep and 2π wraps do not spin or collapse.
    fun arcToKf(a: ViewShape.VectorArc): CustomKeyframeValue = customKeyframeValue {
        arc = arcDataValue {
            startingAngle = -Math.toRadians(a.startAngleDegrees.toDouble()).toFloat()
            endingAngle =
                -Math.toRadians((a.startAngleDegrees + a.sweepAngleDegrees).toDouble()).toFloat()
            innerRadius = a.innerRadius
        }
    }
    val seg =
        evaluateCustomTimelineSegment(
            timeline,
            arcToKf(fromArc),
            arcToKf(toArc),
            rawProgress,
            isReverse,
        )
    if (!seg.start.hasArc() || !seg.end.hasArc()) return baseArc
    val a1 = seg.start.arc
    val a2 = seg.end.arc
    val start1Deg = -Math.toDegrees(a1.startingAngle.toDouble()).toFloat()
    val sweep1Deg = -Math.toDegrees((a1.endingAngle - a1.startingAngle).toDouble()).toFloat()
    val start2Deg = -Math.toDegrees(a2.startingAngle.toDouble()).toFloat()
    val sweep2Deg = -Math.toDegrees((a2.endingAngle - a2.startingAngle).toDouble()).toFloat()
    val (startDeg, sweepDeg) =
        when {
            seg.t <= 0f -> Pair(start1Deg, sweep1Deg)
            seg.t >= 1f -> Pair(start2Deg, sweep2Deg)
            else -> {
                val (alignedStart1, alignedSweep1) =
                    alignArcEndpoints(start1Deg, sweep1Deg, start2Deg, sweep2Deg)
                Pair(
                    lerpFloat(alignedStart1, start2Deg, seg.t),
                    lerpFloat(alignedSweep1, sweep2Deg, seg.t),
                )
            }
        }
    val inner = lerpFloat(a1.innerRadius, a2.innerRadius, seg.t)
    return vectorArc {
        strokeCap = baseArc.strokeCap
        startAngleDegrees = startDeg
        sweepAngleDegrees = sweepDeg
        innerRadius = inner
        cornerRadius = baseArc.cornerRadius
        isMask = baseArc.isMask
    }
}

private fun keyframeToStrokeWeights(v: CustomKeyframeValue): FloatArray? =
    when {
        v.hasStrokeWeights() ->
            floatArrayOf(
                v.strokeWeights.top,
                v.strokeWeights.right,
                v.strokeWeights.bottom,
                v.strokeWeights.left,
            )
        v.hasScalar() -> floatArrayOf(v.scalar, v.scalar, v.scalar, v.scalar)
        else -> null
    }

internal fun evaluateStrokeWeightsTimeline(
    timeline: CustomTimeline,
    from: StrokeWeight,
    to: StrokeWeight,
    rawProgress: Float,
    isReverse: Boolean = false,
): StrokeWeight {
    fun toKf(w: StrokeWeight): CustomKeyframeValue {
        val e = strokeWeightEdges(w)
        return customKeyframeValue {
            strokeWeights = strokeWeightsValue {
                top = e[0]
                right = e[1]
                bottom = e[2]
                left = e[3]
            }
        }
    }
    val seg = evaluateCustomTimelineSegment(timeline, toKf(from), toKf(to), rawProgress, isReverse)
    val a = keyframeToStrokeWeights(seg.start)
    val b = keyframeToStrokeWeights(seg.end)
    if (a != null && b != null) {
        return strokeWeight {
            individual = individual {
                top = lerpFloat(a[0], b[0], seg.t)
                right = lerpFloat(a[1], b[1], seg.t)
                bottom = lerpFloat(a[2], b[2], seg.t)
                left = lerpFloat(a[3], b[3], seg.t)
            }
        }
    }
    return interpolateStrokeWeight(from, to, rawProgress)
}

internal fun evaluateBoxShadowListTimeline(
    timeline: CustomTimeline,
    from: List<BoxShadow>,
    to: List<BoxShadow>,
    rawProgress: Float,
    variableState: VariableState,
    isReverse: Boolean = false,
): List<BoxShadow> {
    fun toKf(list: List<BoxShadow>): CustomKeyframeValue = customKeyframeValue {
        shadows = shadowListValue {
            for (bs in list) {
                val isInset = bs.hasInset()
                val s = if (isInset) bs.inset else bs.outset
                shadows.add(
                    shadowValue {
                        offsetX = s.offsetX
                        offsetY = s.offsetY
                        blurRadius = s.blurRadius
                        spreadRadius = s.spreadRadius
                        color = protoColorToRgbaValue(resolveProtoColor(s.color, variableState))
                        inset = isInset
                    }
                )
            }
        }
    }
    fun fromKf(list: ShadowListValue): List<BoxShadow> =
        list.shadowsList.map { sv ->
            val style = shadow {
                offsetX = sv.offsetX
                offsetY = sv.offsetY
                blurRadius = sv.blurRadius
                spreadRadius = sv.spreadRadius
                color = protoColorToColorOrVar(rgbaValueToProtoColor(sv.color))
                shadowBox = ShadowBox.SHADOW_BOX_BORDER_BOX
            }
            if (sv.inset) boxShadow { inset = style } else boxShadow { outset = style }
        }
    val seg = evaluateCustomTimelineSegment(timeline, toKf(from), toKf(to), rawProgress, isReverse)
    return if (seg.start.hasShadows() && seg.end.hasShadows()) {
        interpolateBoxShadows(
            fromKf(seg.start.shadows),
            fromKf(seg.end.shadows),
            seg.t,
            variableState,
        )
    } else {
        interpolateBoxShadows(from, to, rawProgress, variableState)
    }
}

internal fun evaluateTextShadowTimeline(
    timeline: CustomTimeline,
    from: TextShadow?,
    to: TextShadow?,
    rawProgress: Float,
    variableState: VariableState,
    isReverse: Boolean = false,
): TextShadow? {
    val keyframes = sortedKeyframes(timeline.keyframesList)
    if (rawProgress <= 0f && from == null && keyframes.none { it.fraction <= 0f }) {
        return null
    }
    if (rawProgress >= 1f && to == null && keyframes.none { it.fraction >= 1f }) {
        return null
    }
    fun toKf(ts: TextShadow?, counterpart: TextShadow?): CustomKeyframeValue {
        val c =
            when {
                ts != null -> resolveProtoColor(ts.color, variableState)
                counterpart != null ->
                    resolveProtoColor(counterpart.color, variableState).withZeroAlpha()
                else -> color { a = 0 }
            }
        return customKeyframeValue {
            shadow = shadowValue {
                offsetX = ts?.offsetX ?: counterpart?.offsetX ?: 0f
                offsetY = ts?.offsetY ?: counterpart?.offsetY ?: 0f
                blurRadius = ts?.blurRadius ?: 0f
                spreadRadius = 0f
                color = protoColorToRgbaValue(c)
                inset = false
            }
        }
    }
    fun fromKf(sv: ShadowValue): TextShadow = textShadow {
        offsetX = sv.offsetX
        offsetY = sv.offsetY
        blurRadius = sv.blurRadius
        color = protoColorToColorOrVar(rgbaValueToProtoColor(sv.color))
    }
    val seg =
        evaluateCustomTimelineSegment(
            timeline,
            toKf(from, to),
            toKf(to, from),
            rawProgress,
            isReverse,
        )
    return if (seg.start.hasShadow() && seg.end.hasShadow()) {
        interpolateTextShadow(
            fromKf(seg.start.shadow),
            fromKf(seg.end.shadow),
            seg.t,
            variableState,
        )
    } else {
        interpolateTextShadow(from, to, rawProgress, variableState)
    }
}

internal fun evaluateMeterDataTimeline(
    timeline: CustomTimeline,
    from: MeterData,
    to: MeterData,
    base: MeterData,
    rawProgress: Float,
    isReverse: Boolean = false,
): MeterData {
    fun toKf(m: MeterData): CustomKeyframeValue = customKeyframeValue {
        meterData = meterDataValue {
            when (m.meterDataTypeCase) {
                MeterData.MeterDataTypeCase.ARC_DATA -> {
                    startAngle = m.arcData.start
                    endAngle = m.arcData.end
                    cornerRadius = m.arcData.cornerRadius
                    discrete = m.arcData.discrete
                    discreteValue = m.arcData.discreteValue
                }
                MeterData.MeterDataTypeCase.ROTATION_DATA -> {
                    startAngle = m.rotationData.start
                    endAngle = m.rotationData.end
                    discrete = m.rotationData.discrete
                    discreteValue = m.rotationData.discreteValue
                }
                MeterData.MeterDataTypeCase.PROGRESS_BAR_DATA -> {
                    discrete = m.progressBarData.discrete
                    discreteValue = m.progressBarData.discreteValue
                }
                MeterData.MeterDataTypeCase.PROGRESS_MARKER_DATA -> {
                    discrete = m.progressMarkerData.discrete
                    discreteValue = m.progressMarkerData.discreteValue
                }
                else -> {}
            }
        }
    }
    val seg = evaluateCustomTimelineSegment(timeline, toKf(from), toKf(to), rawProgress, isReverse)
    if (!seg.start.hasMeterData() || !seg.end.hasMeterData()) return base
    val m1 = seg.start.meterData
    val m2 = seg.end.meterData
    val (sAngle, eAngle) =
        interpolateAngularRange(m1.startAngle, m1.endAngle, m2.startAngle, m2.endAngle, seg.t)
    val cRad = lerpFloat(m1.cornerRadius, m2.cornerRadius, seg.t)
    val dVal = lerpFloat(m1.discreteValue, m2.discreteValue, seg.t)
    val disc = if (seg.t < 0.5f) m1.discrete else m2.discrete

    return when (base.meterDataTypeCase) {
        MeterData.MeterDataTypeCase.ARC_DATA ->
            meterData {
                arcData = arcMeterData {
                    enabled = base.arcData.enabled
                    start = sAngle
                    end = eAngle
                    discrete = disc
                    discreteValue = dVal
                    cornerRadius = cRad
                }
            }
        MeterData.MeterDataTypeCase.ROTATION_DATA ->
            meterData {
                rotationData = rotationMeterData {
                    enabled = base.rotationData.enabled
                    start = sAngle
                    end = eAngle
                    discrete = disc
                    discreteValue = dVal
                }
            }
        MeterData.MeterDataTypeCase.PROGRESS_BAR_DATA ->
            meterData {
                progressBarData = progressBarMeterData {
                    enabled = base.progressBarData.enabled
                    discrete = disc
                    discreteValue = dVal
                    vertical = base.progressBarData.vertical
                    startX = base.progressBarData.startX
                    startY = base.progressBarData.startY
                    endX = base.progressBarData.endX
                    endY = base.progressBarData.endY
                    draggable = base.progressBarData.draggable
                }
            }
        MeterData.MeterDataTypeCase.PROGRESS_MARKER_DATA ->
            meterData {
                progressMarkerData = progressMarkerMeterData {
                    enabled = base.progressMarkerData.enabled
                    discrete = disc
                    discreteValue = dVal
                    vertical = base.progressMarkerData.vertical
                    startX = base.progressMarkerData.startX
                    startY = base.progressMarkerData.startY
                    endX = base.progressMarkerData.endX
                    endY = base.progressMarkerData.endY
                    draggable = base.progressMarkerData.draggable
                }
            }
        else -> base
    }
}
