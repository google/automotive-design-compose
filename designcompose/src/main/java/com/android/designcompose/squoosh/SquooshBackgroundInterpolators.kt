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
import com.android.designcompose.definition.element.BackgroundKt.angularGradient
import com.android.designcompose.definition.element.BackgroundKt.colorStop
import com.android.designcompose.definition.element.BackgroundKt.image
import com.android.designcompose.definition.element.BackgroundKt.linearGradient
import com.android.designcompose.definition.element.BackgroundKt.radialGradient
import com.android.designcompose.definition.element.Color
import com.android.designcompose.definition.element.ColorOrVar
import com.android.designcompose.definition.element.background
import com.android.designcompose.definition.element.color
import com.android.designcompose.definition.element.colorOrNull
import com.android.designcompose.definition.element.colorOrVar
import com.android.designcompose.definition.element.transformOrNull
import com.android.designcompose.definition.modifier.AffineTransform
import com.android.designcompose.definition.modifier.affineTransform
import com.android.designcompose.getValue
import com.google.protobuf.Empty
import designcompose.definition.animation.Animationspec.RgbaValue
import designcompose.definition.animation.rgbaValue
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.roundToInt
import kotlin.math.sin

internal const val FLOAT_EPSILON = 1e-6f

internal fun remEuclid(a: Float, b: Float): Float = ((a % b) + b) % b

internal fun shortestAngleDelta(from: Float, to: Float, halfTurn: Float): Float {
    val rawDelta = to - from
    if (abs(rawDelta) <= halfTurn) return rawDelta
    val wrapped = remEuclid(rawDelta + halfTurn, halfTurn * 2f) - halfTurn
    return if (wrapped == -halfTurn) halfTurn else wrapped
}

internal fun lerpFloat(from: Float, to: Float, progress: Float): Float =
    from + (to - from) * progress

internal fun lerpU8(from: Int, to: Int, progress: Float): Int =
    (from + (to - from) * progress).roundToInt().coerceIn(0, 255)

// =================================================================================================
// Color helpers
// =================================================================================================

internal fun resolveProtoColor(colorOrVar: ColorOrVar?, variableState: VariableState): Color {
    if (colorOrVar == null)
        return color {
            r = 0
            g = 0
            b = 0
            a = 0
        }
    val composeColor = colorOrVar.getValue(variableState)
    if (composeColor != null) {
        return color {
            r = (composeColor.red * 255f).roundToInt().coerceIn(0, 255)
            g = (composeColor.green * 255f).roundToInt().coerceIn(0, 255)
            b = (composeColor.blue * 255f).roundToInt().coerceIn(0, 255)
            a = (composeColor.alpha * 255f).roundToInt().coerceIn(0, 255)
        }
    }
    return if (colorOrVar.hasColor()) colorOrVar.color
    else if (colorOrVar.hasVar() && colorOrVar.`var`.hasFallback()) colorOrVar.`var`.fallback
    else
        color {
            r = 0
            g = 0
            b = 0
            a = 0
        }
}

internal fun protoColorToColorOrVar(c: Color): ColorOrVar = colorOrVar { color = c }

internal fun Color.withZeroAlpha(): Color = color {
    r = this@withZeroAlpha.r
    g = this@withZeroAlpha.g
    b = this@withZeroAlpha.b
    a = 0
}

internal fun interpolateProtoColor(from: Color, to: Color, progress: Float): Color = color {
    r = lerpU8(from.r, to.r, progress)
    g = lerpU8(from.g, to.g, progress)
    b = lerpU8(from.b, to.b, progress)
    a = lerpU8(from.a, to.a, progress)
}

internal fun interpolateColorOrVar(
    from: ColorOrVar?,
    to: ColorOrVar?,
    progress: Float,
    variableState: VariableState,
): ColorOrVar {
    val fc = resolveProtoColor(from, variableState)
    val tc = resolveProtoColor(to, variableState)
    return protoColorToColorOrVar(interpolateProtoColor(fc, tc, progress))
}

internal fun rgbaValueToProtoColor(rgba: RgbaValue): Color = color {
    r = rgba.r.coerceIn(0, 255)
    g = rgba.g.coerceIn(0, 255)
    b = rgba.b.coerceIn(0, 255)
    a = rgba.a.coerceIn(0, 255)
}

internal fun protoColorToRgbaValue(c: Color): RgbaValue = rgbaValue {
    r = c.r
    g = c.g
    b = c.b
    a = c.a
}

// =================================================================================================
// Background & Gradient interpolators (matching HAR background.rs)
// =================================================================================================

internal val EMPTY_BACKGROUND: Background = background { none = Empty.getDefaultInstance() }

internal val IDENTITY_AFFINE_TRANSFORM: AffineTransform = affineTransform {
    m11 = 1f
    m12 = 0f
    m21 = 0f
    m22 = 1f
    m31 = 0f
    m32 = 0f
}

internal fun isEmptyBackground(bg: Background?): Boolean =
    bg == null ||
        bg.backgroundTypeCase == Background.BackgroundTypeCase.NONE ||
        bg.backgroundTypeCase == Background.BackgroundTypeCase.CLEAR ||
        bg.backgroundTypeCase == Background.BackgroundTypeCase.BACKGROUNDTYPE_NOT_SET

internal fun effectiveBgOpacity(bg: Background): Float = if (bg.opacity == 0f) 1f else bg.opacity

internal fun Background.withGradientStops(
    stops: List<Background.ColorStop>,
    opacity: Float = effectiveBgOpacity(this),
): Background? =
    when (backgroundTypeCase) {
        Background.BackgroundTypeCase.LINEAR_GRADIENT ->
            background {
                linearGradient = linearGradient {
                    startX = this@withGradientStops.linearGradient.startX
                    startY = this@withGradientStops.linearGradient.startY
                    endX = this@withGradientStops.linearGradient.endX
                    endY = this@withGradientStops.linearGradient.endY
                    colorStops.addAll(stops)
                }
                this.opacity = opacity
            }
        Background.BackgroundTypeCase.ANGULAR_GRADIENT ->
            background {
                angularGradient = angularGradient {
                    centerX = this@withGradientStops.angularGradient.centerX
                    centerY = this@withGradientStops.angularGradient.centerY
                    angle = this@withGradientStops.angularGradient.angle
                    scale = this@withGradientStops.angularGradient.scale
                    colorStops.addAll(stops)
                }
                this.opacity = opacity
            }
        Background.BackgroundTypeCase.RADIAL_GRADIENT ->
            background {
                radialGradient = radialGradient {
                    centerX = this@withGradientStops.radialGradient.centerX
                    centerY = this@withGradientStops.radialGradient.centerY
                    angle = this@withGradientStops.radialGradient.angle
                    radiusX = this@withGradientStops.radialGradient.radiusX
                    radiusY = this@withGradientStops.radialGradient.radiusY
                    colorStops.addAll(stops)
                }
                this.opacity = opacity
            }
        else -> null
    }

private fun transparentStops(
    stops: List<Background.ColorStop>,
    variableState: VariableState,
): List<Background.ColorStop> =
    stops.map { s ->
        val c = resolveProtoColor(s.colorOrNull, variableState)
        colorStop {
            position = s.position
            color = protoColorToColorOrVar(c.withZeroAlpha())
        }
    }

internal fun transparentBackgroundLike(
    template: Background,
    variableState: VariableState,
): Background? {
    return when (template.backgroundTypeCase) {
        Background.BackgroundTypeCase.SOLID -> {
            val c = resolveProtoColor(template.solid, variableState)
            background {
                solid = protoColorToColorOrVar(c.withZeroAlpha())
                opacity = effectiveBgOpacity(template)
            }
        }
        Background.BackgroundTypeCase.LINEAR_GRADIENT ->
            template.withGradientStops(
                transparentStops(template.linearGradient.colorStopsList, variableState)
            )
        Background.BackgroundTypeCase.ANGULAR_GRADIENT ->
            template.withGradientStops(
                transparentStops(template.angularGradient.colorStopsList, variableState)
            )
        Background.BackgroundTypeCase.RADIAL_GRADIENT ->
            template.withGradientStops(
                transparentStops(template.radialGradient.colorStopsList, variableState)
            )
        Background.BackgroundTypeCase.IMAGE ->
            background {
                image = image {
                    key = template.image.key
                    filters.addAll(template.image.filtersList)
                    if (template.image.hasTransform()) transform = template.image.transform
                    scaleMode = template.image.scaleMode
                    opacity = 0f
                    if (template.image.hasResName()) resName = template.image.resName
                }
                opacity = effectiveBgOpacity(template)
            }
        else -> null
    }
}

internal fun canDirectInterpolateBackground(from: Background, to: Background): Boolean {
    if (isEmptyBackground(from) || isEmptyBackground(to)) return true
    val fc = from.backgroundTypeCase
    val tc = to.backgroundTypeCase
    if (fc == tc) {
        return when (fc) {
            Background.BackgroundTypeCase.SOLID,
            Background.BackgroundTypeCase.LINEAR_GRADIENT,
            Background.BackgroundTypeCase.ANGULAR_GRADIENT,
            Background.BackgroundTypeCase.RADIAL_GRADIENT -> true
            Background.BackgroundTypeCase.IMAGE -> from.image.key == to.image.key
            else -> false
        }
    }
    if (fc == Background.BackgroundTypeCase.SOLID) {
        return tc == Background.BackgroundTypeCase.LINEAR_GRADIENT ||
            tc == Background.BackgroundTypeCase.ANGULAR_GRADIENT ||
            tc == Background.BackgroundTypeCase.RADIAL_GRADIENT
    }
    if (tc == Background.BackgroundTypeCase.SOLID) {
        return fc == Background.BackgroundTypeCase.LINEAR_GRADIENT ||
            fc == Background.BackgroundTypeCase.ANGULAR_GRADIENT ||
            fc == Background.BackgroundTypeCase.RADIAL_GRADIENT
    }
    return false
}

internal fun solidAsGradientStops(
    solidColor: Color,
    templateStops: List<Background.ColorStop>,
): List<Background.ColorStop> {
    val cov = protoColorToColorOrVar(solidColor)
    if (templateStops.isEmpty()) {
        return listOf(
            colorStop {
                position = 0f
                color = cov
            },
            colorStop {
                position = 1f
                color = cov
            },
        )
    }
    return templateStops.map { s ->
        colorStop {
            position = s.position
            color = cov
        }
    }
}

private fun solidAsGradientLike(
    solidBg: Background,
    template: Background,
    variableState: VariableState,
): Background? {
    val solidColor = resolveProtoColor(solidBg.solid, variableState)
    val bgOp = effectiveBgOpacity(solidBg)
    val templateStops =
        when (template.backgroundTypeCase) {
            Background.BackgroundTypeCase.LINEAR_GRADIENT -> template.linearGradient.colorStopsList
            Background.BackgroundTypeCase.ANGULAR_GRADIENT ->
                template.angularGradient.colorStopsList
            Background.BackgroundTypeCase.RADIAL_GRADIENT -> template.radialGradient.colorStopsList
            else -> return null
        }
    return template.withGradientStops(solidAsGradientStops(solidColor, templateStops), bgOp)
}

private data class ResolvedStop(val position: Float, val color: Color)

private fun sampleStopAt(sorted: List<ResolvedStop>, pos: Float): ResolvedStop {
    if (pos <= sorted.first().position) return ResolvedStop(pos, sorted.first().color)
    val last = sorted.last()
    if (pos >= last.position) return ResolvedStop(pos, last.color)
    for (i in 0 until sorted.size - 1) {
        val a = sorted[i]
        val b = sorted[i + 1]
        if (pos <= b.position) {
            val span = b.position - a.position
            val t = if (abs(span) <= FLOAT_EPSILON) 0f else (pos - a.position) / span
            return ResolvedStop(pos, interpolateProtoColor(a.color, b.color, t))
        }
    }
    return ResolvedStop(pos, last.color)
}

internal fun interpolateColorStops(
    from: List<Background.ColorStop>,
    to: List<Background.ColorStop>,
    progress: Float,
    variableState: VariableState,
): List<Background.ColorStop> {
    if (from.isEmpty() && to.isEmpty()) return emptyList()
    if (from.isEmpty()) {
        val transparent = transparentStops(to, variableState)
        return interpolateColorStops(transparent, to, progress, variableState)
    }
    if (to.isEmpty()) {
        val transparent = transparentStops(from, variableState)
        return interpolateColorStops(from, transparent, progress, variableState)
    }
    if (from.size == to.size) {
        return List(from.size) { i ->
            val f = from[i]
            val t = to[i]
            colorStop {
                position = lerpFloat(f.position, t.position, progress)
                color = interpolateColorOrVar(f.colorOrNull, t.colorOrNull, progress, variableState)
            }
        }
    }

    val fromSorted =
        from
            .map { ResolvedStop(it.position, resolveProtoColor(it.colorOrNull, variableState)) }
            .sortedBy { it.position }
    val toSorted =
        to.map { ResolvedStop(it.position, resolveProtoColor(it.colorOrNull, variableState)) }
            .sortedBy { it.position }

    val allPositions = (fromSorted.map { it.position } + toSorted.map { it.position }).sorted()
    val positions = ArrayList<Float>(allPositions.size)
    for (pos in allPositions) {
        if (positions.isEmpty() || abs(pos - positions.last()) > 1e-5f) {
            positions.add(pos)
        }
    }

    return positions.map { pos ->
        val f = sampleStopAt(fromSorted, pos)
        val t = sampleStopAt(toSorted, pos)
        colorStop {
            position = pos
            color = protoColorToColorOrVar(interpolateProtoColor(f.color, t.color, progress))
        }
    }
}

private class DecomposedTransform2D(
    val scaleX: Float,
    val scaleY: Float,
    val angle: Float,
    val shear: Float,
    val tx: Float,
    val ty: Float,
)

private fun decomposeTransform2D(a: AffineTransform): DecomposedTransform2D? {
    val m00 = a.m11
    val m01 = a.m12
    val m02 = a.m31
    val m10 = a.m21
    val m11 = a.m22
    val m12 = a.m32
    val det = m00 * m11 - m01 * m10
    if (!det.isFinite() || abs(det) <= FLOAT_EPSILON) return null
    var sx = hypot(m00, m10)
    if (sx <= FLOAT_EPSILON) return null
    var c0x = m00 / sx
    var c0y = m10 / sx
    if (det < 0f) {
        sx = -sx
        c0x = -c0x
        c0y = -c0y
    }
    var shear = c0x * m01 + c0y * m11
    val c1x = m01 - c0x * shear
    val c1y = m11 - c0y * shear
    val sy = hypot(c1x, c1y)
    if (sy <= FLOAT_EPSILON) return null
    shear /= sy
    val angle = atan2(c0y, c0x)
    if (
        !sx.isFinite() ||
            !sy.isFinite() ||
            !angle.isFinite() ||
            !shear.isFinite() ||
            !m02.isFinite() ||
            !m12.isFinite()
    ) {
        return null
    }
    return DecomposedTransform2D(
        scaleX = sx,
        scaleY = sy,
        angle = angle,
        shear = shear,
        tx = m02,
        ty = m12,
    )
}

private fun recomposeTransform2D(d: DecomposedTransform2D): AffineTransform {
    val s = sin(d.angle)
    val c = cos(d.angle)
    return affineTransform {
        m11 = c * d.scaleX
        m21 = s * d.scaleX
        m12 = (c * d.shear - s) * d.scaleY
        m22 = (s * d.shear + c) * d.scaleY
        m31 = d.tx
        m32 = d.ty
    }
}

internal fun interpolateImageTransform(
    from: AffineTransform?,
    to: AffineTransform?,
    progress: Float,
): AffineTransform? {
    if (from == null && to == null) return null
    val f = from ?: IDENTITY_AFFINE_TRANSFORM
    val t = to ?: IDENTITY_AFFINE_TRANSFORM

    val fd = decomposeTransform2D(f)
    val td = decomposeTransform2D(t)
    if (fd != null && td != null) {
        val angleDelta = shortestAngleDelta(fd.angle, td.angle, PI.toFloat())
        return recomposeTransform2D(
            DecomposedTransform2D(
                scaleX = lerpFloat(fd.scaleX, td.scaleX, progress),
                scaleY = lerpFloat(fd.scaleY, td.scaleY, progress),
                angle = fd.angle + angleDelta * progress,
                shear = lerpFloat(fd.shear, td.shear, progress),
                tx = lerpFloat(fd.tx, td.tx, progress),
                ty = lerpFloat(fd.ty, td.ty, progress),
            )
        )
    }
    return affineTransform {
        m11 = lerpFloat(f.m11, t.m11, progress)
        m12 = lerpFloat(f.m12, t.m12, progress)
        m21 = lerpFloat(f.m21, t.m21, progress)
        m22 = lerpFloat(f.m22, t.m22, progress)
        m31 = lerpFloat(f.m31, t.m31, progress)
        m32 = lerpFloat(f.m32, t.m32, progress)
    }
}

internal fun interpolateBackground(
    from: Background,
    to: Background,
    progress: Float,
    variableState: VariableState,
): Background {
    if (isEmptyBackground(to)) {
        if (progress <= 0f) return from
        if (progress >= 1f) return to
        val transparentTarget = transparentBackgroundLike(from, variableState) ?: return to
        return interpolateBackground(from, transparentTarget, progress, variableState)
    }
    if (isEmptyBackground(from)) {
        if (progress <= 0f) return from
        if (progress >= 1f) return to
        val transparentStart = transparentBackgroundLike(to, variableState) ?: return to
        return interpolateBackground(transparentStart, to, progress, variableState)
    }

    if (from.hasSolid() && !to.hasSolid()) {
        val liftedFrom = solidAsGradientLike(from, to, variableState)
        if (liftedFrom != null) {
            if (progress <= 0f) return from
            if (progress >= 1f) return to
            return interpolateBackground(liftedFrom, to, progress, variableState)
        }
    }
    if (to.hasSolid() && !from.hasSolid()) {
        val liftedTo = solidAsGradientLike(to, from, variableState)
        if (liftedTo != null) {
            if (progress <= 0f) return from
            if (progress >= 1f) return to
            return interpolateBackground(from, liftedTo, progress, variableState)
        }
    }

    val outOpacity = lerpFloat(effectiveBgOpacity(from), effectiveBgOpacity(to), progress)

    return when (to.backgroundTypeCase) {
        Background.BackgroundTypeCase.SOLID ->
            if (from.hasSolid()) {
                background {
                    solid = interpolateColorOrVar(from.solid, to.solid, progress, variableState)
                    opacity = outOpacity
                }
            } else to

        Background.BackgroundTypeCase.LINEAR_GRADIENT ->
            if (from.hasLinearGradient()) {
                val stops =
                    interpolateColorStops(
                        from.linearGradient.colorStopsList,
                        to.linearGradient.colorStopsList,
                        progress,
                        variableState,
                    )
                interpolateGradientGeometry(from, to, progress, stops)
            } else to

        Background.BackgroundTypeCase.ANGULAR_GRADIENT ->
            if (from.hasAngularGradient()) {
                val stops =
                    interpolateColorStops(
                        from.angularGradient.colorStopsList,
                        to.angularGradient.colorStopsList,
                        progress,
                        variableState,
                    )
                interpolateGradientGeometry(from, to, progress, stops)
            } else to

        Background.BackgroundTypeCase.RADIAL_GRADIENT ->
            if (from.hasRadialGradient()) {
                val stops =
                    interpolateColorStops(
                        from.radialGradient.colorStopsList,
                        to.radialGradient.colorStopsList,
                        progress,
                        variableState,
                    )
                interpolateGradientGeometry(from, to, progress, stops)
            } else to

        Background.BackgroundTypeCase.IMAGE ->
            if (from.hasImage() && from.image.key == to.image.key) {
                val fi = from.image
                val ti = to.image
                val interpTransform =
                    interpolateImageTransform(fi.transformOrNull, ti.transformOrNull, progress)
                background {
                    image = image {
                        key = ti.key
                        filters.addAll(ti.filtersList)
                        if (interpTransform != null) transform = interpTransform
                        scaleMode = ti.scaleMode
                        opacity = lerpFloat(fi.opacity, ti.opacity, progress)
                        if (ti.hasResName()) resName = ti.resName
                    }
                    opacity = outOpacity
                }
            } else to

        else -> to
    }
}

internal fun appendInterpolatedBackgroundLayer(
    out: MutableList<Background>,
    from: Background?,
    to: Background?,
    progress: Float,
    variableState: VariableState,
) {
    when {
        from != null && to != null -> {
            if (!canDirectInterpolateBackground(from, to)) {
                when {
                    progress <= 0f -> out.add(from)
                    progress >= 1f -> out.add(to)
                    else -> {
                        out.add(
                            interpolateBackground(from, EMPTY_BACKGROUND, progress, variableState)
                        )
                        out.add(
                            interpolateBackground(EMPTY_BACKGROUND, to, progress, variableState)
                        )
                    }
                }
            } else {
                out.add(interpolateBackground(from, to, progress, variableState))
            }
        }
        from != null && progress < 1f ->
            out.add(interpolateBackground(from, EMPTY_BACKGROUND, progress, variableState))
        to != null && progress > 0f ->
            out.add(interpolateBackground(EMPTY_BACKGROUND, to, progress, variableState))
    }
}

internal fun interpolateBackgroundLayers(
    from: List<Background>,
    to: List<Background>,
    progress: Float,
    variableState: VariableState,
): List<Background> {
    val maxLen = max(from.size, to.size)
    val out = ArrayList<Background>(maxLen)
    for (i in 0 until maxLen) {
        appendInterpolatedBackgroundLayer(
            out,
            from.getOrNull(i),
            to.getOrNull(i),
            progress,
            variableState,
        )
    }
    return out
}

internal fun interpolateGradientGeometry(
    from: Background?,
    to: Background?,
    progress: Float,
    stops: List<Background.ColorStop>,
): Background {
    val f = from ?: EMPTY_BACKGROUND
    val t = to ?: EMPTY_BACKGROUND
    val outOpacity = lerpFloat(effectiveBgOpacity(f), effectiveBgOpacity(t), progress)
    if (f.hasLinearGradient() && t.hasLinearGradient()) {
        val fg = f.linearGradient
        val tg = t.linearGradient
        return background {
            linearGradient = linearGradient {
                startX = lerpFloat(fg.startX, tg.startX, progress)
                startY = lerpFloat(fg.startY, tg.startY, progress)
                endX = lerpFloat(fg.endX, tg.endX, progress)
                endY = lerpFloat(fg.endY, tg.endY, progress)
                colorStops.addAll(stops)
            }
            opacity = outOpacity
        }
    }
    if (f.hasAngularGradient() && t.hasAngularGradient()) {
        val fg = f.angularGradient
        val tg = t.angularGradient
        return background {
            angularGradient = angularGradient {
                centerX = lerpFloat(fg.centerX, tg.centerX, progress)
                centerY = lerpFloat(fg.centerY, tg.centerY, progress)
                angle = lerpFloat(fg.angle, tg.angle, progress)
                scale = lerpFloat(fg.scale, tg.scale, progress)
                colorStops.addAll(stops)
            }
            opacity = outOpacity
        }
    }
    if (f.hasRadialGradient() && t.hasRadialGradient()) {
        val fg = f.radialGradient
        val tg = t.radialGradient
        return background {
            radialGradient = radialGradient {
                centerX = lerpFloat(fg.centerX, tg.centerX, progress)
                centerY = lerpFloat(fg.centerY, tg.centerY, progress)
                angle = lerpFloat(fg.angle, tg.angle, progress)
                radiusX = lerpFloat(fg.radiusX, tg.radiusX, progress)
                radiusY = lerpFloat(fg.radiusY, tg.radiusY, progress)
                colorStops.addAll(stops)
            }
            opacity = outOpacity
        }
    }
    val template =
        when {
            t.hasLinearGradient() || t.hasAngularGradient() || t.hasRadialGradient() -> t
            f.hasLinearGradient() || f.hasAngularGradient() || f.hasRadialGradient() -> f
            else -> null
        }
    return template?.withGradientStops(stops)
        ?: background {
            linearGradient = linearGradient {
                startX = 0f
                startY = 0f
                endX = 1f
                endY = 0f
                colorStops.addAll(stops)
            }
            opacity = 1f
        }
}
