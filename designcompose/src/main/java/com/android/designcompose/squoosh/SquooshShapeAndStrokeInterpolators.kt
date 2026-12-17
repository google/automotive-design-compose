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
import com.android.designcompose.definition.element.Stroke
import com.android.designcompose.definition.element.StrokeWeight
import com.android.designcompose.definition.element.StrokeWeightKt.individual
import com.android.designcompose.definition.element.ViewShape
import com.android.designcompose.definition.element.ViewShapeKt.roundRect
import com.android.designcompose.definition.element.ViewShapeKt.vectorArc
import com.android.designcompose.definition.element.numOrVar
import com.android.designcompose.definition.element.stroke
import com.android.designcompose.definition.element.strokeWeight
import com.android.designcompose.definition.element.viewShape
import com.android.designcompose.getValue
import kotlin.math.abs

// =================================================================================================
// Shape helpers & interpolators (matching HAR shape.rs)
// =================================================================================================

internal fun isRectLikeShape(shape: ViewShape?): Boolean =
    shape != null && (shape.hasRect() || shape.hasRoundRect() || shape.hasVectorRect())

internal class RectShapeParams(
    val cornerRadii: FloatArray,
    val cornerSmoothing: Float,
    val isMask: Boolean,
)

internal fun extractRectShapeParams(
    shape: ViewShape?,
    variableState: VariableState,
): RectShapeParams? {
    if (shape == null) return null
    return when (shape.shapeCase) {
        ViewShape.ShapeCase.RECT ->
            RectShapeParams(
                cornerRadii = floatArrayOf(0f, 0f, 0f, 0f),
                cornerSmoothing = 0f,
                isMask = shape.rect.isMask,
            )
        ViewShape.ShapeCase.ROUND_RECT ->
            RectShapeParams(
                cornerRadii =
                    FloatArray(4) { i ->
                        shape.roundRect.cornerRadiiList.getOrNull(i)?.getValue(variableState) ?: 0f
                    },
                cornerSmoothing = shape.roundRect.cornerSmoothing,
                isMask = shape.roundRect.isMask,
            )
        ViewShape.ShapeCase.VECTOR_RECT ->
            RectShapeParams(
                cornerRadii =
                    FloatArray(4) { i ->
                        shape.vectorRect.cornerRadiiList.getOrNull(i)?.getValue(variableState) ?: 0f
                    },
                cornerSmoothing = 0f,
                isMask = shape.vectorRect.isMask,
            )
        else -> null
    }
}

internal fun buildRoundRectShape(
    radii: FloatArray,
    cornerSmoothing: Float,
    isMask: Boolean,
): ViewShape = viewShape {
    roundRect = roundRect {
        for (i in 0 until 4) {
            cornerRadii.add(numOrVar { num = radii[i] })
        }
        this.cornerSmoothing = cornerSmoothing
        this.isMask = isMask
    }
}

internal fun interpolateRectShape(
    from: ViewShape,
    to: ViewShape,
    progress: Float,
    variableState: VariableState,
): ViewShape {
    if (from.hasRect() && to.hasRect()) {
        return if (progress < 0.5f) from else to
    }
    if (progress <= 0f) return from
    if (progress >= 1f) return to

    val fromParams = extractRectShapeParams(from, variableState) ?: return to
    val toParams = extractRectShapeParams(to, variableState) ?: return to
    val radii =
        FloatArray(4) { i ->
            lerpFloat(fromParams.cornerRadii[i], toParams.cornerRadii[i], progress)
        }
    val smoothing = lerpFloat(fromParams.cornerSmoothing, toParams.cornerSmoothing, progress)
    val mask = if (progress < 0.5f) fromParams.isMask else toParams.isMask
    return buildRoundRectShape(radii, smoothing, mask)
}

/**
 * Aligns arc endpoints before scalar interpolation (matching HAR `shape.rs` `align_arc_endpoints`).
 *
 * An arc `(start, sweep)` is geometrically identical to `(start + sweep, -sweep)`. When `from` and
 * `to` sweep in opposite directions, re-expressing `from` with `to`'s sweep sign prevents the arc
 * from collapsing through 0° sweep mid-transition. In both cases, shifting `fromStart` by a
 * multiple of 360° into `toStart ± 180°` prevents multi-revolution spins across modular wraps.
 */
internal fun alignArcEndpoints(
    fromStart: Float,
    fromSweep: Float,
    toStart: Float,
    toSweep: Float,
): Pair<Float, Float> {
    return if (fromSweep * toSweep < 0f) {
        val flippedStart = fromStart + fromSweep
        val delta = remEuclid(toStart - flippedStart + 180f, 360f) - 180f
        Pair(toStart - delta, -fromSweep)
    } else {
        val delta = remEuclid(toStart - fromStart + 180f, 360f) - 180f
        Pair(toStart - delta, fromSweep)
    }
}

internal fun interpolateArcShape(
    from: ViewShape.VectorArc,
    to: ViewShape.VectorArc,
    progress: Float,
    sizeChanged: Boolean = false,
): ViewShape.VectorArc {
    if (progress <= 0f) return from
    if (progress >= 1f) return to

    val (alignedFromStart, alignedFromSweep) =
        alignArcEndpoints(
            from.startAngleDegrees,
            from.sweepAngleDegrees,
            to.startAngleDegrees,
            to.sweepAngleDegrees,
        )

    val geometryChanged =
        abs(alignedFromStart - to.startAngleDegrees) > FLOAT_EPSILON ||
            abs(alignedFromSweep - to.sweepAngleDegrees) > FLOAT_EPSILON ||
            abs(from.innerRadius - to.innerRadius) > FLOAT_EPSILON ||
            abs(from.cornerRadius - to.cornerRadius) > FLOAT_EPSILON

    val clearBakedPaths = geometryChanged || sizeChanged

    return vectorArc {
        if (!clearBakedPaths) {
            if (progress < 0.5f) {
                paths.addAll(from.pathsList)
                strokes.addAll(from.strokesList)
            } else {
                paths.addAll(to.pathsList)
                strokes.addAll(to.strokesList)
            }
        }
        strokeCap = if (progress < 0.5f) from.strokeCap else to.strokeCap
        startAngleDegrees = lerpFloat(alignedFromStart, to.startAngleDegrees, progress)
        sweepAngleDegrees = lerpFloat(alignedFromSweep, to.sweepAngleDegrees, progress)
        innerRadius = lerpFloat(from.innerRadius, to.innerRadius, progress)
        cornerRadius = lerpFloat(from.cornerRadius, to.cornerRadius, progress)
        isMask = if (progress < 0.5f) from.isMask else to.isMask
    }
}

// =================================================================================================
// Stroke & StrokeWeight interpolators (matching HAR stroke.rs)
// =================================================================================================

internal fun strokeWeightEdges(weight: StrokeWeight?): FloatArray {
    if (weight == null) return floatArrayOf(0f, 0f, 0f, 0f)
    return when (weight.strokeWeightTypeCase) {
        StrokeWeight.StrokeWeightTypeCase.UNIFORM ->
            floatArrayOf(weight.uniform, weight.uniform, weight.uniform, weight.uniform)
        StrokeWeight.StrokeWeightTypeCase.INDIVIDUAL ->
            floatArrayOf(
                weight.individual.top,
                weight.individual.right,
                weight.individual.bottom,
                weight.individual.left,
            )
        else -> floatArrayOf(0f, 0f, 0f, 0f)
    }
}

internal fun strokeWeightScalar(weight: StrokeWeight?): Float {
    if (weight == null) return 0f
    return when (weight.strokeWeightTypeCase) {
        StrokeWeight.StrokeWeightTypeCase.UNIFORM -> weight.uniform
        StrokeWeight.StrokeWeightTypeCase.INDIVIDUAL ->
            (weight.individual.top +
                weight.individual.right +
                weight.individual.bottom +
                weight.individual.left) / 4f
        else -> 0f
    }
}

internal fun interpolateStrokeWeight(
    from: StrokeWeight,
    to: StrokeWeight,
    progress: Float,
): StrokeWeight {
    if (progress <= 0f) return from
    if (progress >= 1f) return to
    if (from.hasUniform() && to.hasUniform()) {
        return strokeWeight { uniform = lerpFloat(from.uniform, to.uniform, progress) }
    }
    val f = strokeWeightEdges(from)
    val t = strokeWeightEdges(to)
    return strokeWeight {
        individual = individual {
            top = lerpFloat(f[0], t[0], progress)
            right = lerpFloat(f[1], t[1], progress)
            bottom = lerpFloat(f[2], t[2], progress)
            left = lerpFloat(f[3], t[3], progress)
        }
    }
}

internal fun zeroStrokeLike(template: Stroke): Stroke = stroke {
    strokeAlign = template.strokeAlign
    strokeWeight =
        if (template.strokeWeight.hasIndividual()) {
            strokeWeight {
                individual = individual {
                    top = 0f
                    right = 0f
                    bottom = 0f
                    left = 0f
                }
            }
        } else {
            strokeWeight { uniform = 0f }
        }
}

internal fun interpolateStroke(
    from: Stroke?,
    to: Stroke?,
    progress: Float,
    variableState: VariableState,
): Stroke? {
    if (from == null && to == null) return null
    val f = from ?: zeroStrokeLike(to!!)
    val t = to ?: zeroStrokeLike(from!!)
    if (from == null && progress <= 0f) return null
    if (to == null && progress >= 1f) return null

    val interpShader =
        interpolateShaderDataOption(
            if (f.hasShaderData()) f.shaderData else null,
            if (t.hasShaderData()) t.shaderData else null,
            progress,
        )

    return stroke {
        strokeAlign = t.strokeAlign
        strokeWeight = interpolateStrokeWeight(f.strokeWeight, t.strokeWeight, progress)
        strokes.addAll(
            interpolateBackgroundLayers(f.strokesList, t.strokesList, progress, variableState)
        )
        if (interpShader != null) {
            shaderData = interpShader
        }
    }
}
