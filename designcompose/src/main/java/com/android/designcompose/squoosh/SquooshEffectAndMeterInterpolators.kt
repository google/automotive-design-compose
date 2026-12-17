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
import com.android.designcompose.definition.element.ShaderData
import com.android.designcompose.definition.element.ShaderUniformValue
import com.android.designcompose.definition.element.ShaderUniformValue.ValueTypeCase
import com.android.designcompose.definition.element.ShaderUniformValueKt.floatVec
import com.android.designcompose.definition.element.floatColor
import com.android.designcompose.definition.element.shaderData
import com.android.designcompose.definition.element.shaderUniform
import com.android.designcompose.definition.element.shaderUniformValue
import com.android.designcompose.definition.modifier.BoxShadow
import com.android.designcompose.definition.modifier.BoxShadowKt.shadow
import com.android.designcompose.definition.modifier.TextShadow
import com.android.designcompose.definition.modifier.boxShadow
import com.android.designcompose.definition.modifier.textShadow
import com.android.designcompose.definition.plugin.MeterData
import com.android.designcompose.definition.plugin.arcMeterData
import com.android.designcompose.definition.plugin.meterData
import com.android.designcompose.definition.plugin.progressBarMeterData
import com.android.designcompose.definition.plugin.progressMarkerMeterData
import com.android.designcompose.definition.plugin.rotationMeterData
import kotlin.math.max

// =================================================================================================
// BoxShadow & TextShadow interpolators (matching HAR style.rs)
// =================================================================================================

private fun interpolateShadowStyle(
    from: BoxShadow.Shadow,
    to: BoxShadow.Shadow,
    progress: Float,
    variableState: VariableState,
): BoxShadow.Shadow = shadow {
    blurRadius = lerpFloat(from.blurRadius, to.blurRadius, progress)
    spreadRadius = lerpFloat(from.spreadRadius, to.spreadRadius, progress)
    color = interpolateColorOrVar(from.color, to.color, progress, variableState)
    offsetX = lerpFloat(from.offsetX, to.offsetX, progress)
    offsetY = lerpFloat(from.offsetY, to.offsetY, progress)
    shadowBox = if (progress < 0.5f) from.shadowBox else to.shadowBox
}

private fun transparentShadowStyle(
    template: BoxShadow.Shadow,
    variableState: VariableState,
): BoxShadow.Shadow {
    val c = resolveProtoColor(template.color, variableState)
    return shadow {
        blurRadius = 0f
        spreadRadius = 0f
        color = protoColorToColorOrVar(c.withZeroAlpha())
        offsetX = template.offsetX
        offsetY = template.offsetY
        shadowBox = template.shadowBox
    }
}

private fun transparentBoxShadow(template: BoxShadow, variableState: VariableState): BoxShadow =
    when (template.shadowBoxCase) {
        BoxShadow.ShadowBoxCase.OUTSET ->
            boxShadow { outset = transparentShadowStyle(template.outset, variableState) }
        BoxShadow.ShadowBoxCase.INSET ->
            boxShadow { inset = transparentShadowStyle(template.inset, variableState) }
        else -> template
    }

internal fun interpolateBoxShadow(
    from: BoxShadow,
    to: BoxShadow,
    progress: Float,
    variableState: VariableState,
): BoxShadow {
    if (progress <= 0f) return from
    if (progress >= 1f) return to
    return when {
        from.hasOutset() && to.hasOutset() ->
            boxShadow {
                outset = interpolateShadowStyle(from.outset, to.outset, progress, variableState)
            }
        from.hasInset() && to.hasInset() ->
            boxShadow {
                inset = interpolateShadowStyle(from.inset, to.inset, progress, variableState)
            }
        else -> to
    }
}

internal fun interpolateBoxShadows(
    from: List<BoxShadow>,
    to: List<BoxShadow>,
    progress: Float,
    variableState: VariableState,
): List<BoxShadow> {
    if (progress <= 0f) return from
    if (progress >= 1f) return to
    val maxLen = max(from.size, to.size)
    val out = ArrayList<BoxShadow>(maxLen)
    for (i in 0 until maxLen) {
        val f = from.getOrNull(i)
        val t = to.getOrNull(i)
        when {
            f != null && t != null && f.shadowBoxCase == t.shadowBoxCase ->
                out.add(interpolateBoxShadow(f, t, progress, variableState))
            f != null && t != null -> {
                out.add(
                    interpolateBoxShadow(
                        f,
                        transparentBoxShadow(f, variableState),
                        progress,
                        variableState,
                    )
                )
                out.add(
                    interpolateBoxShadow(
                        transparentBoxShadow(t, variableState),
                        t,
                        progress,
                        variableState,
                    )
                )
            }
            f != null ->
                out.add(
                    interpolateBoxShadow(
                        f,
                        transparentBoxShadow(f, variableState),
                        progress,
                        variableState,
                    )
                )
            t != null ->
                out.add(
                    interpolateBoxShadow(
                        transparentBoxShadow(t, variableState),
                        t,
                        progress,
                        variableState,
                    )
                )
        }
    }
    return out
}

private fun transparentTextShadow(template: TextShadow, variableState: VariableState): TextShadow {
    val c = resolveProtoColor(template.color, variableState)
    return textShadow {
        blurRadius = 0f
        color = protoColorToColorOrVar(c.withZeroAlpha())
        offsetX = template.offsetX
        offsetY = template.offsetY
    }
}

internal fun interpolateTextShadow(
    from: TextShadow?,
    to: TextShadow?,
    progress: Float,
    variableState: VariableState,
): TextShadow? {
    return when {
        from == null && to == null -> null
        from != null && to != null ->
            textShadow {
                blurRadius = lerpFloat(from.blurRadius, to.blurRadius, progress)
                color = interpolateColorOrVar(from.color, to.color, progress, variableState)
                offsetX = lerpFloat(from.offsetX, to.offsetX, progress)
                offsetY = lerpFloat(from.offsetY, to.offsetY, progress)
            }
        from != null ->
            when {
                progress <= 0f -> from
                progress >= 1f -> null
                else ->
                    interpolateTextShadow(
                        from,
                        transparentTextShadow(from, variableState),
                        progress,
                        variableState,
                    )
            }
        to != null ->
            when {
                progress <= 0f -> null
                progress >= 1f -> to
                else ->
                    interpolateTextShadow(
                        transparentTextShadow(to, variableState),
                        to,
                        progress,
                        variableState,
                    )
            }
        else -> null
    }
}

// =================================================================================================
// ShaderData interpolator (matching HAR style.rs + absent-shader fade)
// =================================================================================================

private fun transparentShaderLike(template: ShaderData): ShaderData = shaderData {
    shader = template.shader
    if (template.hasShaderFallbackColor()) {
        shaderFallbackColor = template.shaderFallbackColor.withZeroAlpha()
    }
    for ((k, u) in template.shaderUniformsMap) {
        if (u.hasValue() && u.value.valueTypeCase == ValueTypeCase.FLOAT_COLOR_VALUE) {
            val fc = u.value.floatColorValue
            shaderUniforms.put(
                k,
                shaderUniform {
                    name = u.name
                    type = u.type
                    ignore = u.ignore
                    value = shaderUniformValue {
                        floatColorValue = floatColor {
                            r = fc.r
                            g = fc.g
                            b = fc.b
                            a = 0f
                        }
                    }
                },
            )
        } else {
            shaderUniforms.put(k, u)
        }
    }
}

internal fun interpolateShaderData(from: ShaderData, to: ShaderData, progress: Float): ShaderData {
    if (progress <= 0f) return from
    if (progress >= 1f || from.shader != to.shader) return to

    return shaderData {
        shader = to.shader
        when {
            from.hasShaderFallbackColor() && to.hasShaderFallbackColor() -> {
                shaderFallbackColor =
                    interpolateProtoColor(
                        from.shaderFallbackColor,
                        to.shaderFallbackColor,
                        progress,
                    )
            }
            from.hasShaderFallbackColor() && !to.hasShaderFallbackColor() -> {
                val fb = from.shaderFallbackColor
                shaderFallbackColor = interpolateProtoColor(fb, fb.withZeroAlpha(), progress)
            }
            !from.hasShaderFallbackColor() && to.hasShaderFallbackColor() -> {
                val fb = to.shaderFallbackColor
                shaderFallbackColor = interpolateProtoColor(fb.withZeroAlpha(), fb, progress)
            }
        }

        for ((key, toUniform) in to.shaderUniformsMap) {
            val fromVal = from.shaderUniformsMap[key]?.takeIf { it.hasValue() }?.value
            val toVal = if (toUniform.hasValue()) toUniform.value else null
            if (fromVal != null && toVal != null && fromVal.valueTypeCase == toVal.valueTypeCase) {
                val interpVal: ShaderUniformValue =
                    when (toVal.valueTypeCase) {
                        ValueTypeCase.FLOAT_VALUE ->
                            shaderUniformValue {
                                floatValue =
                                    lerpFloat(fromVal.floatValue, toVal.floatValue, progress)
                            }
                        ValueTypeCase.FLOAT_VEC_VALUE ->
                            if (
                                fromVal.floatVecValue.floatsCount == toVal.floatVecValue.floatsCount
                            ) {
                                shaderUniformValue {
                                    floatVecValue = floatVec {
                                        for (idx in 0 until toVal.floatVecValue.floatsCount) {
                                            floats.add(
                                                lerpFloat(
                                                    fromVal.floatVecValue.getFloats(idx),
                                                    toVal.floatVecValue.getFloats(idx),
                                                    progress,
                                                )
                                            )
                                        }
                                    }
                                }
                            } else toVal
                        ValueTypeCase.FLOAT_COLOR_VALUE ->
                            shaderUniformValue {
                                floatColorValue = floatColor {
                                    r =
                                        lerpFloat(
                                            fromVal.floatColorValue.r,
                                            toVal.floatColorValue.r,
                                            progress,
                                        )
                                    g =
                                        lerpFloat(
                                            fromVal.floatColorValue.g,
                                            toVal.floatColorValue.g,
                                            progress,
                                        )
                                    b =
                                        lerpFloat(
                                            fromVal.floatColorValue.b,
                                            toVal.floatColorValue.b,
                                            progress,
                                        )
                                    a =
                                        lerpFloat(
                                            fromVal.floatColorValue.a,
                                            toVal.floatColorValue.a,
                                            progress,
                                        )
                                }
                            }
                        else -> toVal
                    }
                shaderUniforms.put(
                    key,
                    shaderUniform {
                        name = toUniform.name
                        type = toUniform.type
                        ignore = toUniform.ignore
                        value = interpVal
                    },
                )
            } else {
                shaderUniforms.put(key, toUniform)
            }
        }
    }
}

internal fun interpolateShaderDataOption(
    from: ShaderData?,
    to: ShaderData?,
    progress: Float,
): ShaderData? {
    return when {
        from == null && to == null -> null
        from != null && to != null -> interpolateShaderData(from, to, progress)
        from != null ->
            when {
                progress <= 0f -> from
                progress >= 1f -> null
                else -> interpolateShaderData(from, transparentShaderLike(from), progress)
            }
        to != null ->
            when {
                progress <= 0f -> null
                progress >= 1f -> to
                else -> interpolateShaderData(transparentShaderLike(to), to, progress)
            }
        else -> null
    }
}

// =================================================================================================
// MeterData interpolator (matching HAR style.rs)
// =================================================================================================

internal fun interpolateAngularRange(
    fromStart: Float,
    fromEnd: Float,
    toStart: Float,
    toEnd: Float,
    progress: Float,
): Pair<Float, Float> {
    val deltaStart = remEuclid(toStart - fromStart + 180f, 360f) - 180f
    val startAngle = fromStart + deltaStart * progress
    val sweep = lerpFloat(fromEnd - fromStart, toEnd - toStart, progress)
    return Pair(startAngle, startAngle + sweep)
}

private data class InterpolatedProgressMeter(
    val discrete: Boolean,
    val discreteValue: Float,
    val vertical: Boolean,
    val startX: Float,
    val startY: Float,
    val endX: Float,
    val endY: Float,
    val draggable: Boolean,
)

private fun interpolateProgressMeterFields(
    fromDiscrete: Boolean,
    toDiscrete: Boolean,
    fromDiscreteValue: Float,
    toDiscreteValue: Float,
    vertical: Boolean,
    fromStartX: Float,
    toStartX: Float,
    fromStartY: Float,
    toStartY: Float,
    fromEndX: Float,
    toEndX: Float,
    fromEndY: Float,
    toEndY: Float,
    fromDraggable: Boolean,
    toDraggable: Boolean,
    progress: Float,
): InterpolatedProgressMeter =
    InterpolatedProgressMeter(
        discrete = if (progress < 0.5f) fromDiscrete else toDiscrete,
        discreteValue = lerpFloat(fromDiscreteValue, toDiscreteValue, progress),
        vertical = vertical,
        startX = lerpFloat(fromStartX, toStartX, progress),
        startY = lerpFloat(fromStartY, toStartY, progress),
        endX = lerpFloat(fromEndX, toEndX, progress),
        endY = lerpFloat(fromEndY, toEndY, progress),
        draggable = if (progress < 0.5f) fromDraggable else toDraggable,
    )

internal fun interpolateMeterData(from: MeterData, to: MeterData, progress: Float): MeterData {
    if (progress <= 0f) return from
    if (progress >= 1f) return to

    return when {
        from.hasArcData() && to.hasArcData() && from.arcData.enabled && to.arcData.enabled -> {
            val fa = from.arcData
            val ta = to.arcData
            val (s, e) = interpolateAngularRange(fa.start, fa.end, ta.start, ta.end, progress)
            meterData {
                arcData = arcMeterData {
                    enabled = true
                    start = s
                    end = e
                    discrete = if (progress < 0.5f) fa.discrete else ta.discrete
                    discreteValue = lerpFloat(fa.discreteValue, ta.discreteValue, progress)
                    cornerRadius = lerpFloat(fa.cornerRadius, ta.cornerRadius, progress)
                }
            }
        }
        from.hasRotationData() &&
            to.hasRotationData() &&
            from.rotationData.enabled &&
            to.rotationData.enabled -> {
            val fr = from.rotationData
            val tr = to.rotationData
            val (s, e) = interpolateAngularRange(fr.start, fr.end, tr.start, tr.end, progress)
            meterData {
                rotationData = rotationMeterData {
                    enabled = true
                    start = s
                    end = e
                    discrete = if (progress < 0.5f) fr.discrete else tr.discrete
                    discreteValue = lerpFloat(fr.discreteValue, tr.discreteValue, progress)
                }
            }
        }
        from.hasProgressBarData() &&
            to.hasProgressBarData() &&
            from.progressBarData.enabled &&
            to.progressBarData.enabled &&
            from.progressBarData.vertical == to.progressBarData.vertical -> {
            val fp = from.progressBarData
            val tp = to.progressBarData
            val m =
                interpolateProgressMeterFields(
                    fromDiscrete = fp.discrete,
                    toDiscrete = tp.discrete,
                    fromDiscreteValue = fp.discreteValue,
                    toDiscreteValue = tp.discreteValue,
                    vertical = tp.vertical,
                    fromStartX = fp.startX,
                    toStartX = tp.startX,
                    fromStartY = fp.startY,
                    toStartY = tp.startY,
                    fromEndX = fp.endX,
                    toEndX = tp.endX,
                    fromEndY = fp.endY,
                    toEndY = tp.endY,
                    fromDraggable = fp.draggable,
                    toDraggable = tp.draggable,
                    progress = progress,
                )
            meterData {
                progressBarData = progressBarMeterData {
                    enabled = true
                    discrete = m.discrete
                    discreteValue = m.discreteValue
                    vertical = m.vertical
                    startX = m.startX
                    startY = m.startY
                    endX = m.endX
                    endY = m.endY
                    draggable = m.draggable
                }
            }
        }
        from.hasProgressMarkerData() &&
            to.hasProgressMarkerData() &&
            from.progressMarkerData.enabled &&
            to.progressMarkerData.enabled &&
            from.progressMarkerData.vertical == to.progressMarkerData.vertical -> {
            val fp = from.progressMarkerData
            val tp = to.progressMarkerData
            val m =
                interpolateProgressMeterFields(
                    fromDiscrete = fp.discrete,
                    toDiscrete = tp.discrete,
                    fromDiscreteValue = fp.discreteValue,
                    toDiscreteValue = tp.discreteValue,
                    vertical = tp.vertical,
                    fromStartX = fp.startX,
                    toStartX = tp.startX,
                    fromStartY = fp.startY,
                    toStartY = tp.startY,
                    fromEndX = fp.endX,
                    toEndX = tp.endX,
                    fromEndY = fp.endY,
                    toEndY = tp.endY,
                    fromDraggable = fp.draggable,
                    toDraggable = tp.draggable,
                    progress = progress,
                )
            meterData {
                progressMarkerData = progressMarkerMeterData {
                    enabled = true
                    discrete = m.discrete
                    discreteValue = m.discreteValue
                    vertical = m.vertical
                    startX = m.startX
                    startY = m.startY
                    endX = m.endX
                    endY = m.endY
                    draggable = m.draggable
                }
            }
        }
        else -> to
    }
}
