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

import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.graphics.Matrix
import com.android.designcompose.definition.element.Background
import com.android.designcompose.definition.element.BackgroundKt.colorStop
import com.android.designcompose.definition.element.BackgroundKt.linearGradient
import com.android.designcompose.definition.element.ViewShape
import com.android.designcompose.definition.element.ViewShapeKt.roundRect
import com.android.designcompose.definition.element.ViewShapeKt.vectorArc
import com.android.designcompose.definition.element.background
import com.android.designcompose.definition.element.color
import com.android.designcompose.definition.element.colorOrVar
import com.android.designcompose.definition.element.copy
import com.android.designcompose.definition.element.numOrVar
import com.android.designcompose.definition.element.strokeWeight
import com.android.designcompose.definition.element.viewShape
import com.android.designcompose.definition.view.Display
import com.android.designcompose.definition.view.NodeStyle
import com.android.designcompose.definition.view.View
import com.android.designcompose.definition.view.ViewStyle
import com.android.designcompose.definition.view.copy
import com.android.designcompose.layout_interface.Layout
import com.android.designcompose.layout_interface.copy
import com.android.designcompose.toLayoutTransform
import com.android.designcompose.utils.asComposeTransform
import com.google.protobuf.Duration
import designcompose.definition.animation.Animationspec
import designcompose.definition.animation.arcDataValue
import designcompose.definition.animation.cornerRadiiValue
import designcompose.definition.animation.customKeyframeValue
import designcompose.definition.animation.gradientStopValue
import designcompose.definition.animation.gradientValue
import designcompose.definition.animation.rgbaValue
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.exp
import kotlin.math.roundToInt
import kotlin.math.sin
import kotlin.math.sqrt

internal const val NANOS_PER_SECOND: Long = 1_000_000_000L
internal const val NANOS_PER_MILLI: Long = 1_000_000L

/** Overflow-safe non-negative 64-bit multiplication capped at [Long.MAX_VALUE]. */
internal fun Long.safeMul(other: Long): Long {
    if (this == 0L || other == 0L) return 0L
    return if (this > Long.MAX_VALUE / other) Long.MAX_VALUE else this * other
}

/** Extracts an unsigned 32-bit repeat count from [Animationspec.RepeatType]. */
internal fun Animationspec.RepeatType?.unsignedRepeatCount(): Long =
    when (this?.typeCase) {
        Animationspec.RepeatType.TypeCase.REPEAT -> repeat.toLong() and 0xFFFF_FFFFL
        else -> 0L
    }

/** Returns true when [Animationspec.RepeatType] loops indefinitely. */
internal fun Animationspec.RepeatType?.isInfiniteRepeat(): Boolean =
    this?.typeCase == Animationspec.RepeatType.TypeCase.LOOP_FOREVER

/** Computes total repeat duration `(durationNanos, isInfinite)` for [Animationspec.RepeatType]. */
internal fun Animationspec.RepeatType?.computeTotalDurationNanos(
    cycleDurationNanos: Long
): Pair<Long, Boolean> {
    if (cycleDurationNanos <= 0L) return Pair(0L, false)
    return when (this?.typeCase ?: Animationspec.RepeatType.TypeCase.NO_REPEAT) {
        Animationspec.RepeatType.TypeCase.LOOP_FOREVER -> Pair(Long.MAX_VALUE / 2L, true)
        Animationspec.RepeatType.TypeCase.REPEAT -> {
            val count = unsignedRepeatCount()
            Pair(if (count == 0L) 0L else cycleDurationNanos.safeMul(count), false)
        }
        else -> Pair(cycleDurationNanos, false)
    }
}

/** Normalizes [Animationspec.PlaybackDirection] (`UNSPECIFIED` / `null` default to `NORMAL`). */
internal fun normalizedDirection(
    direction: Animationspec.PlaybackDirection?
): Animationspec.PlaybackDirection =
    when (direction) {
        Animationspec.PlaybackDirection.PLAYBACK_DIRECTION_REVERSE ->
            Animationspec.PlaybackDirection.PLAYBACK_DIRECTION_REVERSE
        Animationspec.PlaybackDirection.PLAYBACK_DIRECTION_ALTERNATE ->
            Animationspec.PlaybackDirection.PLAYBACK_DIRECTION_ALTERNATE
        else -> Animationspec.PlaybackDirection.PLAYBACK_DIRECTION_NORMAL
    }

/** Returns the start boundary `(fraction, isReverse)` for [direction]. */
internal fun startBoundary(direction: Animationspec.PlaybackDirection?): Pair<Float, Boolean> =
    when (normalizedDirection(direction)) {
        Animationspec.PlaybackDirection.PLAYBACK_DIRECTION_REVERSE -> Pair(1.0f, true)
        else -> Pair(0.0f, false)
    }

/**
 * Canonical result of sampling an animation timeline clock (matches Rust `dc_squoosh_animation`).
 */
internal data class RepeatSample(
    val fraction: Float,
    val isReverse: Boolean,
    val isActive: Boolean,
    val inDelay: Boolean,
    val pendingDelaySecs: Double?,
) {
    val needsNextFrame: Boolean
        get() = isActive || inDelay
}

/**
 * Returns the canonical terminal [RepeatSample] once a finite schedule completes (or on zero
 * duration):
 * - `Repeat(0)`: 0 cycles ran -> stays at start boundary (`0.0` Normal/Alternate, `1.0` Reverse).
 * - `NoRepeat` / `LoopForever`: `1.0` (Normal/Alternate), `0.0` (Reverse).
 * - `Repeat(n >= 1)`: `Normal` -> `1.0`, `Reverse` -> `0.0`, `Alternate` -> `0.0` (even) / `1.0`
 *   (odd).
 */
internal fun terminalSample(
    repeatType: Animationspec.RepeatType?,
    direction: Animationspec.PlaybackDirection? = null,
): RepeatSample {
    val dir = normalizedDirection(direction)
    val (fraction, isReverse) =
        when (repeatType?.typeCase) {
            Animationspec.RepeatType.TypeCase.REPEAT -> {
                val count = repeatType.unsignedRepeatCount()
                if (count == 0L) {
                    startBoundary(dir)
                } else {
                    when (dir) {
                        Animationspec.PlaybackDirection.PLAYBACK_DIRECTION_REVERSE ->
                            Pair(0.0f, true)
                        Animationspec.PlaybackDirection.PLAYBACK_DIRECTION_ALTERNATE ->
                            if ((count and 1L) == 0L) Pair(0.0f, true) else Pair(1.0f, false)
                        else -> Pair(1.0f, false)
                    }
                }
            }
            else ->
                when (dir) {
                    Animationspec.PlaybackDirection.PLAYBACK_DIRECTION_REVERSE -> Pair(0.0f, true)
                    else -> Pair(1.0f, false)
                }
        }
    return RepeatSample(
        fraction = fraction,
        isReverse = isReverse,
        isActive = false,
        inDelay = false,
        pendingDelaySecs = null,
    )
}

/** Returns the terminal `[0, 1]` progress once a finite schedule completes. */
internal fun Animationspec.RepeatType?.terminalProgress(
    direction: Animationspec.PlaybackDirection? = null
): Float = terminalSample(this, direction).fraction

/**
 * Canonical single-source-of-truth clock sampler in exact 64-bit nanoseconds (zero multi-hour
 * floating-point phase drift), matching `dc_squoosh_animation::sample_timeline_clock_nanos`.
 */
internal fun sampleTimelineClockNanos(
    durationNanos: Long,
    delayNanos: Long,
    repeatType: Animationspec.RepeatType?,
    direction: Animationspec.PlaybackDirection?,
    elapsedNanos: Long,
): RepeatSample {
    val elapsed = elapsedNanos.coerceAtLeast(0L)
    val dur = durationNanos.coerceAtLeast(0L)
    val del = delayNanos.coerceAtLeast(0L)

    if (
        repeatType?.typeCase == Animationspec.RepeatType.TypeCase.REPEAT &&
            repeatType.unsignedRepeatCount() == 0L
    ) {
        return terminalSample(repeatType, direction)
    }

    if (elapsed < del) {
        val (fraction, isReverse) = startBoundary(direction)
        val remainingSecs = (del - elapsed).toDouble() / NANOS_PER_SECOND.toDouble()
        return RepeatSample(
            fraction = fraction,
            isReverse = isReverse,
            isActive = false,
            inDelay = true,
            pendingDelaySecs = remainingSecs,
        )
    }

    if (dur == 0L) {
        return terminalSample(repeatType, direction)
    }

    val activeNanos = elapsed - del
    val totalCycles: Long? =
        when (repeatType?.typeCase ?: Animationspec.RepeatType.TypeCase.NO_REPEAT) {
            Animationspec.RepeatType.TypeCase.LOOP_FOREVER -> null
            Animationspec.RepeatType.TypeCase.REPEAT -> repeatType.unsignedRepeatCount()
            else -> 1L
        }

    if (totalCycles != null) {
        val totalNanos = dur.safeMul(totalCycles)
        if (activeNanos >= totalNanos) {
            return terminalSample(repeatType, direction)
        }
    }

    val cycleIdx = activeNanos / dur
    val remNanos = activeNanos % dur
    val phase = (remNanos.toDouble() / dur.toDouble()).coerceIn(0.0, 1.0).toFloat()
    val isReverse =
        when (normalizedDirection(direction)) {
            Animationspec.PlaybackDirection.PLAYBACK_DIRECTION_REVERSE -> true
            Animationspec.PlaybackDirection.PLAYBACK_DIRECTION_ALTERNATE -> (cycleIdx and 1L) == 1L
            else -> false
        }
    val fraction = if (isReverse) 1.0f - phase else phase

    return RepeatSample(
        fraction = fraction,
        isReverse = isReverse,
        isActive = true,
        inDelay = false,
        pendingDelaySecs = null,
    )
}

/** Convert a protobuf [Duration] to non-negative nanoseconds, saturating on overflow. */
internal fun Duration.toNonNegativeNanos(): Long {
    if (seconds < 0L || (seconds == 0L && nanos < 0)) return 0L
    val secNanos = seconds.coerceAtMost(Long.MAX_VALUE / NANOS_PER_SECOND) * NANOS_PER_SECOND
    val extraNanos = nanos.toLong().coerceAtLeast(0L)
    return if (extraNanos > Long.MAX_VALUE - secNanos) Long.MAX_VALUE else secNanos + extraNanos
}

/**
 * Closed-form spring evaluator matching `crates/dc_squoosh_animation/src/lib.rs`.
 *
 * All timing windows and displacements match the canonical Rust/HAR spring curves across
 * underdamped, critically damped, and overdamped regimes.
 */
internal object SpringEvaluator {
    private const val MIN_WINDOW_SECS = 0.05
    private const val MAX_WINDOW_SECS = 10.0
    private const val NEAR_UNDAMPED_GAMMA_THRESHOLD = 1e-4

    fun isValid(mass: Float, stiffness: Float, damping: Float): Boolean =
        mass.isFinite() &&
            stiffness.isFinite() &&
            damping.isFinite() &&
            mass > 0f &&
            stiffness > 0f &&
            damping >= 0f

    fun effectiveWindowSecs(mass: Float, stiffness: Float, damping: Float): Double {
        if (!isValid(mass, stiffness, damping)) return 1.0
        val m = mass.toDouble()
        val k = stiffness.toDouble()
        val c = damping.toDouble()
        val w0 = sqrt(k / m)
        val zeta = c / (2.0 * sqrt(k * m))
        return when {
            zeta < 1.0 - 1e-5 -> {
                val gamma = zeta * w0
                if (gamma > NEAR_UNDAMPED_GAMMA_THRESHOLD) {
                    (8.5 / gamma).coerceIn(MIN_WINDOW_SECS, MAX_WINDOW_SECS)
                } else {
                    // Quarter-period fallback bypasses MIN_WINDOW_SECS so stiff near-undamped
                    // springs cut cleanly at first target crossing instead of snapping back.
                    ((PI / 2.0) / w0).coerceAtMost(MAX_WINDOW_SECS)
                }
            }
            abs(zeta - 1.0) <= 1e-5 -> (10.5 / w0).coerceIn(MIN_WINDOW_SECS, MAX_WINDOW_SECS)
            else -> {
                val sqrtTerm = sqrt(((zeta - 1.0) * (zeta + 1.0)).coerceAtLeast(0.0))
                val gamma = w0 / (zeta + sqrtTerm)
                if (gamma > NEAR_UNDAMPED_GAMMA_THRESHOLD) {
                    (8.5 / gamma).coerceIn(MIN_WINDOW_SECS, MAX_WINDOW_SECS)
                } else {
                    MAX_WINDOW_SECS
                }
            }
        }
    }

    fun evaluate(
        t: Float,
        mass: Float,
        stiffness: Float,
        damping: Float,
        initialVelocity: Float,
    ): Float {
        if (t <= 0f) return 0f
        if (t >= 1f) return 1f
        if (!isValid(mass, stiffness, damping) || !initialVelocity.isFinite()) {
            return t.coerceIn(0f, 1f)
        }

        val window = effectiveWindowSecs(mass, stiffness, damping)
        val tau = t.toDouble().coerceIn(0.0, 1.0) * window
        val m = mass.toDouble()
        val k = stiffness.toDouble()
        val c = damping.toDouble()
        val v0 = initialVelocity.toDouble()
        val w0 = sqrt(k / m)
        val zeta = c / (2.0 * sqrt(k * m))

        val x =
            if (zeta < 1.0 - 1e-5) {
                val wd = w0 * sqrt((1.0 - zeta * zeta).coerceAtLeast(1e-12))
                val b = (zeta * w0 - v0) / wd
                exp(-zeta * w0 * tau) * (cos(wd * tau) + b * sin(wd * tau))
            } else if (abs(zeta - 1.0) <= 1e-5) {
                exp(-w0 * tau) * (1.0 + (w0 - v0) * tau)
            } else {
                val sqrtTerm = sqrt(((zeta - 1.0) * (zeta + 1.0)).coerceAtLeast(1e-12))
                val s = w0 * sqrtTerm
                val gamma = w0 / (zeta + sqrtTerm)
                val r1 = -gamma
                val r2 = -(zeta * w0 + s)
                val c1 = (zeta * w0 + s - v0) / (2.0 * s)
                val c2 = (v0 - gamma) / (2.0 * s)
                c1 * exp(r1 * tau) + c2 * exp(r2 * tau)
            }
        val displacement = 1.0 - x
        return if (displacement.isFinite()) displacement.toFloat() else t.coerceIn(0f, 1f)
    }
}

/** Evaluates protobuf [Animationspec.Easing] curves for `t in [0, 1]`. */
internal object ProtoEasingEvaluator {
    fun evaluate(easing: Animationspec.Easing?, t: Float, isReverse: Boolean = false): Float {
        if (easing == null) return t.coerceIn(0f, 1f)
        return when (easing.typeCase) {
            Animationspec.Easing.TypeCase.BEZIER ->
                evalCubicBezier(
                    easing.bezier.p0,
                    easing.bezier.p1,
                    easing.bezier.p2,
                    easing.bezier.p3,
                    t,
                )
            Animationspec.Easing.TypeCase.HOLD ->
                if (isReverse) {
                    if (t > 0.0f) 1.0f else 0.0f
                } else {
                    if (t < 1.0f) 0.0f else 1.0f
                }
            Animationspec.Easing.TypeCase.SPRING -> {
                val s = easing.spring
                SpringEvaluator.evaluate(t, s.mass, s.stiffness, s.damping, s.initialVelocity)
            }
            Animationspec.Easing.TypeCase.LINEAR,
            Animationspec.Easing.TypeCase.TYPE_NOT_SET,
            null -> t.coerceIn(0f, 1f)
        }
    }

    private fun evalCubicBezier(x1: Float, y1: Float, x2: Float, y2: Float, t: Float): Float {
        if (!t.isFinite() || t <= 0f) return 0f
        if (t >= 1f) return 1f
        if (!x1.isFinite() || !y1.isFinite() || !x2.isFinite() || !y2.isFinite()) {
            return t.coerceIn(0f, 1f)
        }
        val targetX = t.toDouble()
        var low = 0.0
        var high = 1.0
        var u = targetX
        for (i in 0 until 24) {
            val inv = 1.0 - u
            val x =
                3.0 * inv * inv * u * x1.toDouble() + 3.0 * inv * u * u * x2.toDouble() + u * u * u
            val err = x - targetX
            if (abs(err) < 1e-7) break
            if (err < 0.0) low = u else high = u
            u = 0.5 * (low + high)
        }
        val inv = 1.0 - u
        return (3.0 * inv * inv * u * y1.toDouble() + 3.0 * inv * u * u * y2.toDouble() + u * u * u)
            .toFloat()
    }
}

/**
 * Resolves the first [Animationspec.NodeAnimation] on [nodeStyle] with
 * `ANIMATION_TRIGGER_ON_VISIBLE`. Entries with `ANIMATION_TRIGGER_UNSPECIFIED` or unknown triggers
 * are ignored.
 */
internal fun resolveOnVisibleNodeAnimation(nodeStyle: NodeStyle): Animationspec.NodeAnimation? =
    nodeStyle.nodeAnimationsList.firstOrNull {
        it.trigger == Animationspec.AnimationTrigger.ANIMATION_TRIGGER_ON_VISIBLE
    }

/**
 * Compares playback-relevant fields (fields 1..8) of two [Animationspec.NodeAnimation]s,
 * intentionally excluding provenance metadata (`sourceHash`, `sourceFileVersion`) so metadata
 * updates never reset live clocks.
 */
internal fun nodeAnimationPlaybackEquals(
    a: Animationspec.NodeAnimation,
    b: Animationspec.NodeAnimation,
): Boolean {
    if (a.hasDuration() != b.hasDuration()) return false
    if (a.hasDuration() && a.duration != b.duration) return false
    if (a.hasInitialDelay() != b.hasInitialDelay()) return false
    if (a.hasInitialDelay() && a.initialDelay != b.initialDelay) return false
    if (a.hasRepeatType() != b.hasRepeatType()) return false
    if (a.hasRepeatType() && a.repeatType != b.repeatType) return false
    if (a.hasPivotX() != b.hasPivotX()) return false
    if (a.hasPivotX() && a.pivotX != b.pivotX) return false
    if (a.hasPivotY() != b.hasPivotY()) return false
    if (a.hasPivotY() && a.pivotY != b.pivotY) return false
    if (a.direction != b.direction) return false
    if (a.trigger != b.trigger) return false
    if (a.timelinesMap != b.timelinesMap) return false
    return true
}

/** Normalizes both camelCase/dot and PascalCase/colon timeline property keys to canonical keys. */
internal fun normalizeAmbientPropertyKey(key: String): String =
    when (key) {
        "Opacity" -> "opacity"
        "X" -> "x"
        "Y" -> "y"
        "TranslateX" -> "translateX"
        "TranslateY" -> "translateY"
        "Width" -> "width"
        "Height" -> "height"
        "CornerRadius" -> "cornerRadius"
        "TopLeftRadius" -> "topLeftRadius"
        "TopRightRadius" -> "topRightRadius"
        "BottomRightRadius" -> "bottomRightRadius"
        "BottomLeftRadius" -> "bottomLeftRadius"
        "StrokeWeight" -> "strokeWeight"
        "ArcData" -> "arcData"
        "Rotation" -> "rotation"
        "ScaleX" -> "scaleX"
        "ScaleY" -> "scaleY"
        else -> {
            val colonIdx = key.indexOf(':')
            if (colonIdx > 0) {
                val prefix = key.substring(0, colonIdx)
                val idx = key.substring(colonIdx + 1)
                when (prefix) {
                    "FillSolid" -> "fills.$idx.solid"
                    "FillGradient" -> "fills.$idx.gradient"
                    "StrokeSolid" -> "strokes.$idx.solid"
                    "StrokeGradient" -> "strokes.$idx.gradient"
                    else -> key
                }
            } else {
                key
            }
        }
    }

/** Interpolated value map and pivot for a node's evaluated [Animationspec.NodeAnimation]. */
internal data class EvaluatedAmbientFrame(
    val values: Map<String, Animationspec.CustomKeyframeValue>,
    val pivotX: Float,
    val pivotY: Float,
)

/** Outcome of evaluating an [Animationspec.NodeAnimation] at a specific elapsed clock time. */
internal data class AmbientEvaluationResult(
    val frame: EvaluatedAmbientFrame?,
    val isActive: Boolean,
    val sample: RepeatSample,
)

/** Evaluates all property timelines inside an [Animationspec.NodeAnimation]. */
internal object NodeAnimationEvaluator {
    fun evaluateAtSample(
        animation: Animationspec.NodeAnimation,
        sample: RepeatSample,
    ): EvaluatedAmbientFrame? {
        if (animation.timelinesCount == 0) return null
        val evaluated = HashMap<String, Animationspec.CustomKeyframeValue>(animation.timelinesCount)
        for ((rawPropName, customTimeline) in animation.timelinesMap) {
            val propName = normalizeAmbientPropertyKey(rawPropName)
            evaluateCustomTimeline(customTimeline, sample.fraction, sample.isReverse)?.let {
                evaluated[propName] = it
            }
        }
        return if (evaluated.isEmpty()) {
            null
        } else {
            val pivotX =
                if (animation.hasPivotX() && animation.pivotX.isFinite()) {
                    animation.pivotX.coerceIn(0f, 1f)
                } else {
                    0.5f
                }
            val pivotY =
                if (animation.hasPivotY() && animation.pivotY.isFinite()) {
                    animation.pivotY.coerceIn(0f, 1f)
                } else {
                    0.5f
                }
            EvaluatedAmbientFrame(evaluated, pivotX, pivotY)
        }
    }

    fun evaluateWithState(
        animation: Animationspec.NodeAnimation,
        elapsedNanos: Long,
    ): AmbientEvaluationResult {
        val durationNanos =
            if (animation.hasDuration()) animation.duration.toNonNegativeNanos() else 0L
        val delayNanos =
            if (animation.hasInitialDelay()) animation.initialDelay.toNonNegativeNanos() else 0L
        val repeatType = if (animation.hasRepeatType()) animation.repeatType else null
        val sample =
            sampleTimelineClockNanos(
                durationNanos = durationNanos,
                delayNanos = delayNanos,
                repeatType = repeatType,
                direction = animation.direction,
                elapsedNanos = elapsedNanos,
            )
        if (animation.timelinesCount == 0) {
            return AmbientEvaluationResult(
                frame = null,
                isActive = false,
                sample = sample.copy(isActive = false, inDelay = false, pendingDelaySecs = null),
            )
        }
        val frame = evaluateAtSample(animation, sample)
        return AmbientEvaluationResult(
            frame = frame,
            isActive = frame != null && sample.needsNextFrame,
            sample = sample,
        )
    }

    fun evaluate(
        animation: Animationspec.NodeAnimation,
        elapsedNanos: Long,
    ): EvaluatedAmbientFrame? = evaluateWithState(animation, elapsedNanos).frame

    internal fun evaluateCustomTimeline(
        timeline: Animationspec.CustomTimeline,
        progress: Float,
        isReverse: Boolean = false,
    ): Animationspec.CustomKeyframeValue? {
        val keyframes = timeline.keyframesList
        if (keyframes.isEmpty()) return null
        val sorted =
            if (keyframes.zipWithNext().all { (a, b) -> a.fraction <= b.fraction }) {
                keyframes
            } else {
                keyframes.sortedBy { it.fraction }
            }
        val p = progress.coerceIn(0f, 1f)
        if (p <= sorted.first().fraction) return sorted.first().valueOrNull()
        if (p >= sorted.last().fraction) return sorted.last().valueOrNull()

        for (i in 0 until sorted.size - 1) {
            val k0 = sorted[i]
            val k1 = sorted[i + 1]
            val inSegment =
                if (isReverse) {
                    p > k0.fraction && p <= k1.fraction
                } else {
                    p >= k0.fraction && p < k1.fraction
                }
            if (inSegment) {
                val segEasing =
                    when {
                        k1.hasEasing() &&
                            k1.easing.typeCase != Animationspec.Easing.TypeCase.TYPE_NOT_SET ->
                            k1.easing
                        timeline.hasTargetEasing() &&
                            timeline.targetEasing.typeCase !=
                                Animationspec.Easing.TypeCase.TYPE_NOT_SET -> timeline.targetEasing
                        else -> null
                    }
                if (segEasing?.typeCase == Animationspec.Easing.TypeCase.HOLD) {
                    return if (isReverse) k1.valueOrNull() else k0.valueOrNull()
                }
                val span = k1.fraction - k0.fraction
                if (span <= 1e-5f) {
                    return if (isReverse) k0.valueOrNull() else k1.valueOrNull()
                }
                val localT = ((p - k0.fraction) / span).coerceIn(0f, 1f)
                val easedT = ProtoEasingEvaluator.evaluate(segEasing, localT, isReverse)
                val v0 = k0.valueOrNull() ?: return null
                val v1 = k1.valueOrNull() ?: return v0
                return interpolateKeyframeValue(v0, v1, easedT)
            }
        }
        return sorted.last().valueOrNull()
    }

    private fun Animationspec.CustomKeyframe.valueOrNull(): Animationspec.CustomKeyframeValue? =
        if (hasValue()) value else null

    internal fun interpolateKeyframeValue(
        from: Animationspec.CustomKeyframeValue,
        to: Animationspec.CustomKeyframeValue,
        t: Float,
    ): Animationspec.CustomKeyframeValue {
        if (from.valueCase != to.valueCase) return if (t < 0.5f) from else to
        return when (from.valueCase) {
            Animationspec.CustomKeyframeValue.ValueCase.SCALAR ->
                customKeyframeValue { scalar = from.scalar + (to.scalar - from.scalar) * t }
            Animationspec.CustomKeyframeValue.ValueCase.RADII ->
                customKeyframeValue {
                    radii = cornerRadiiValue {
                        topLeft = lerp(from.radii.topLeft, to.radii.topLeft, t)
                        topRight = lerp(from.radii.topRight, to.radii.topRight, t)
                        bottomRight = lerp(from.radii.bottomRight, to.radii.bottomRight, t)
                        bottomLeft = lerp(from.radii.bottomLeft, to.radii.bottomLeft, t)
                    }
                }
            Animationspec.CustomKeyframeValue.ValueCase.COLOR ->
                customKeyframeValue { color = interpolateRgba(from.color, to.color, t) }
            Animationspec.CustomKeyframeValue.ValueCase.GRADIENT ->
                customKeyframeValue {
                    gradient = gradientValue {
                        val aStops = from.gradient.stopsList
                        val bStops = to.gradient.stopsList
                        if (aStops.size == bStops.size) {
                            for (idx in aStops.indices) {
                                stops += gradientStopValue {
                                    position = lerp(aStops[idx].position, bStops[idx].position, t)
                                    color = interpolateRgba(aStops[idx].color, bStops[idx].color, t)
                                }
                            }
                        } else {
                            stops += if (t < 0.5f) aStops else bStops
                        }
                    }
                }
            Animationspec.CustomKeyframeValue.ValueCase.ARC ->
                customKeyframeValue {
                    arc = arcDataValue {
                        startingAngle = lerp(from.arc.startingAngle, to.arc.startingAngle, t)
                        endingAngle = lerp(from.arc.endingAngle, to.arc.endingAngle, t)
                        innerRadius = lerp(from.arc.innerRadius, to.arc.innerRadius, t)
                    }
                }
            else -> if (t < 0.5f) from else to
        }
    }

    private fun interpolateRgba(
        from: Animationspec.RgbaValue,
        to: Animationspec.RgbaValue,
        t: Float,
    ): Animationspec.RgbaValue = rgbaValue {
        r = lerpChannel(from.r, to.r, t)
        g = lerpChannel(from.g, to.g, t)
        b = lerpChannel(from.b, to.b, t)
        a = lerpChannel(from.a, to.a, t)
    }

    private fun lerp(a: Float, b: Float, t: Float): Float = a + (b - a) * t

    private fun lerpChannel(a: Int, b: Int, t: Float): Int {
        if (!t.isFinite()) return a.coerceIn(0, 255)
        val blended = a + (b - a) * t
        return if (blended.isFinite()) blended.roundToInt().coerceIn(0, 255) else a.coerceIn(0, 255)
    }
}

/** Immutable snapshot of node fields mutated during ambient draw, restored via `finally`. */
internal data class AmbientNodeSnapshot(
    val style: ViewStyle,
    val view: View,
    val computedLayout: Layout?,
    val overrideLayoutSize: Boolean,
) {
    fun restore(node: SquooshResolvedNode) {
        node.style = style
        node.view = view
        node.computedLayout = computedLayout
        node.overrideLayoutSize = overrideLayoutSize
    }
}

/**
 * Tracks active ambient clocks keyed by resolved `layoutId`, encapsulates draw-phase Compose
 * invalidation state, and manages ephemeral `AmbientNodeSnapshot` draw application/restoration.
 */
internal class SquooshAmbientController {
    private data class ClockEntry(
        var animation: Animationspec.NodeAnimation,
        var isInfinite: Boolean,
        var startTimeNanos: Long? = null,
        var pausedAtNanos: Long? = null,
        var active: Boolean = true,
    )

    private val entries = HashMap<Int, ClockEntry>()
    private val latestFrames = HashMap<Int, EvaluatedAmbientFrame>()
    private val frameNanosState = mutableStateOf(0L)
    private var removeAnimationsActive: Boolean = false

    /**
     * Synchronizes tracked clocks against the visible [root] tree. Any previously hidden/removed
     * node loses its clock entry so subsequent visibility starts cleanly at `t = 0`.
     *
     * When [animatorDurationScale] is `<= 0f` (Android "Remove animations" accessibility setting):
     * - Finite `ON_VISIBLE` animations snap immediately to their canonical terminal frame so
     *   entrance elements stay visible.
     * - Infinite loops freeze at the static base Figma node with zero frame ticks.
     */
    fun syncTree(root: SquooshResolvedNode?, animatorDurationScale: Float = 1f) {
        val removeAnimations = !animatorDurationScale.isFinite() || animatorDurationScale <= 0f
        val visible = HashMap<Int, Animationspec.NodeAnimation>()
        if (root != null) {
            collectAmbientNodes(root, visible)
        }
        val iter = entries.entries.iterator()
        while (iter.hasNext()) {
            val (layoutId, entry) = iter.next()
            val newAnim = visible[layoutId]
            if (newAnim == null) {
                iter.remove()
                latestFrames.remove(layoutId)
            } else if (!nodeAnimationPlaybackEquals(entry.animation, newAnim)) {
                entry.animation = newAnim
                entry.isInfinite = isInfiniteNodeAnimation(newAnim)
                entry.startTimeNanos = null
                entry.pausedAtNanos = null
                entry.active = newAnim.timelinesCount > 0
                latestFrames.remove(layoutId)
            } else {
                // Playback-identical (e.g. only provenance sourceHash/sourceFileVersion changed):
                // refresh metadata reference without resetting live clock state.
                entry.animation = newAnim
            }
        }
        for ((layoutId, animation) in visible) {
            if (!entries.containsKey(layoutId)) {
                entries[layoutId] =
                    ClockEntry(
                        animation = animation,
                        isInfinite = isInfiniteNodeAnimation(animation),
                        active = animation.timelinesCount > 0,
                    )
            }
        }

        if (removeAnimations) {
            for ((layoutId, entry) in entries) {
                entry.active = false
                entry.startTimeNanos = null
                entry.pausedAtNanos = null
                if (entry.isInfinite) {
                    latestFrames.remove(layoutId)
                } else {
                    val repeatType =
                        if (entry.animation.hasRepeatType()) entry.animation.repeatType else null
                    val terminal = terminalSample(repeatType, entry.animation.direction)
                    val snapped = NodeAnimationEvaluator.evaluateAtSample(entry.animation, terminal)
                    if (snapped != null) {
                        latestFrames[layoutId] = snapped
                    } else {
                        latestFrames.remove(layoutId)
                    }
                }
            }
        } else if (removeAnimationsActive) {
            // Re-enable animations cleanly when Remove Animations is turned back off.
            for ((layoutId, entry) in entries) {
                entry.startTimeNanos = null
                entry.pausedAtNanos = null
                entry.active = entry.animation.timelinesCount > 0
                latestFrames.remove(layoutId)
            }
        }
        removeAnimationsActive = removeAnimations
    }

    /**
     * Advances active ambient clocks to [frameTimeNanos] and updates the draw-phase snapshot clock.
     *
     * Nodes whose `layoutId` is in [pausedLayoutIds] (currently undergoing a variant swap) pause
     * their ambient clock and shift `startTimeNanos` forward on resume so ambient playback resumes
     * from its frozen phase without jumping ahead.
     */
    fun tick(frameTimeNanos: Long, pausedLayoutIds: Set<Int> = emptySet()): Boolean {
        if (removeAnimationsActive) return false
        var anyActive = false
        var tickedAny = false
        for ((layoutId, entry) in entries) {
            if (!entry.active) continue
            if (layoutId in pausedLayoutIds) {
                if (entry.pausedAtNanos == null) {
                    entry.pausedAtNanos = frameTimeNanos
                }
                anyActive = true
                continue
            }
            val pausedAt = entry.pausedAtNanos
            if (pausedAt != null) {
                val pauseDelta = (frameTimeNanos - pausedAt).coerceAtLeast(0L)
                entry.startTimeNanos = entry.startTimeNanos?.let { it + pauseDelta }
                entry.pausedAtNanos = null
            }
            tickedAny = true
            val start = entry.startTimeNanos ?: frameTimeNanos.also { entry.startTimeNanos = it }
            val elapsed = (frameTimeNanos - start).coerceAtLeast(0L)
            val result = NodeAnimationEvaluator.evaluateWithState(entry.animation, elapsed)
            if (result.frame != null) {
                latestFrames[layoutId] = result.frame
            } else {
                latestFrames.remove(layoutId)
            }
            entry.active = result.isActive
            if (result.isActive) {
                anyActive = true
            }
        }
        if (tickedAny) {
            frameNanosState.value = frameTimeNanos
        }
        return anyActive
    }

    /** Explicit draw-phase clock read so ambient progression never triggers Composition. */
    fun observeDrawFrame() {
        frameNanosState.value
    }

    fun hasAnyTimelines(): Boolean = entries.isNotEmpty()

    fun hasActiveFiniteAnimations(): Boolean = entries.values.any { it.active && !it.isInfinite }

    fun hasActiveInfiniteAnimations(): Boolean = entries.values.any { it.active && it.isInfinite }

    fun hasActiveAnimations(): Boolean = entries.values.any { it.active }

    fun frameFor(layoutId: Int): EvaluatedAmbientFrame? = latestFrames[layoutId]

    /**
     * Applies [frame] ephemerally onto [node] for the current draw call and returns an immutable
     * [AmbientNodeSnapshot] that MUST be restored in a `finally` block.
     */
    fun applyForDraw(node: SquooshResolvedNode, frame: EvaluatedAmbientFrame): AmbientNodeSnapshot {
        val snapshot =
            AmbientNodeSnapshot(
                style = node.style,
                view = node.view,
                computedLayout = node.computedLayout,
                overrideLayoutSize = node.overrideLayoutSize,
            )
        applyAmbientFrameToNode(node, frame)
        return snapshot
    }

    private fun isInfiniteNodeAnimation(animation: Animationspec.NodeAnimation): Boolean {
        if (animation.timelinesCount == 0) return false
        val durationNanos =
            if (animation.hasDuration()) animation.duration.toNonNegativeNanos() else 0L
        if (durationNanos <= 0L) return false
        return animation.hasRepeatType() && animation.repeatType.isInfiniteRepeat()
    }

    private fun collectAmbientNodes(
        node: SquooshResolvedNode,
        out: MutableMap<Int, Animationspec.NodeAnimation>,
    ) {
        val ns = node.style.nodeStyle
        if (ns.displayType == Display.DISPLAY_NONE) return
        val onVisible = resolveOnVisibleNodeAnimation(ns)
        val staticallyInvisible =
            ns.hasOpacity() &&
                ns.opacity <= 0f &&
                (onVisible == null ||
                    onVisible.timelinesMap.keys.none {
                        normalizeAmbientPropertyKey(it) == "opacity"
                    })
        if (staticallyInvisible) return
        onVisible?.let { out[node.layoutId] = it }
        var child = node.firstChild
        while (child != null) {
            collectAmbientNodes(child, out)
            child = child.nextSibling
        }
    }
}

/** Returns true if any visible node in [root] has an `ON_VISIBLE` ambient timeline. */
internal fun hasAnyOnVisibleAmbientTimeline(root: SquooshResolvedNode?): Boolean {
    if (root == null) return false
    val ns = root.style.nodeStyle
    if (ns.displayType == Display.DISPLAY_NONE) return false
    val onVisible = resolveOnVisibleNodeAnimation(ns)
    val staticallyInvisible =
        ns.hasOpacity() &&
            ns.opacity <= 0f &&
            (onVisible == null ||
                onVisible.timelinesMap.keys.none { normalizeAmbientPropertyKey(it) == "opacity" })
    if (staticallyInvisible) return false
    if (onVisible != null && onVisible.timelinesCount > 0) return true
    var child = root.firstChild
    while (child != null) {
        if (hasAnyOnVisibleAmbientTimeline(child)) return true
        child = child.nextSibling
    }
    return false
}

/** Applies evaluated ambient property values in unscaled Figma dp space onto [node]. */
internal fun applyAmbientFrameToNode(node: SquooshResolvedNode, frame: EvaluatedAmbientFrame) {
    val values = frame.values
    applyAmbientLayout(node, values)
    val effectiveW = node.computedLayout?.width ?: 0f
    val effectiveH = node.computedLayout?.height ?: 0f
    applyAmbientStyle(node, values, effectiveW, effectiveH, frame.pivotX, frame.pivotY)
    applyAmbientShape(node, values)
}

private fun applyAmbientLayout(
    node: SquooshResolvedNode,
    values: Map<String, Animationspec.CustomKeyframeValue>,
) {
    val nextLayout = node.computedLayout ?: return
    val newX = values["x"]?.scalarOrNull()
    val newY = values["y"]?.scalarOrNull()
    val newW = values["width"]?.scalarOrNull()?.coerceAtLeast(0f)
    val newH = values["height"]?.scalarOrNull()?.coerceAtLeast(0f)
    if (newX != null || newY != null || newW != null || newH != null) {
        node.computedLayout =
            nextLayout.copy {
                if (newX != null) left = newX
                if (newY != null) top = newY
                if (newW != null) width = newW
                if (newH != null) height = newH
            }
        if (newW != null || newH != null) node.overrideLayoutSize = true
    }
}

private fun applyAmbientStyle(
    node: SquooshResolvedNode,
    values: Map<String, Animationspec.CustomKeyframeValue>,
    effectiveW: Float,
    effectiveH: Float,
    pivotX: Float,
    pivotY: Float,
) {
    val tx = values["translateX"]?.scalarOrNull() ?: 0f
    val ty = values["translateY"]?.scalarOrNull() ?: 0f
    val sx = values["scaleX"]?.scalarOrNull() ?: 1f
    val sy = values["scaleY"]?.scalarOrNull() ?: 1f
    val rotDeg = values["rotation"]?.scalarOrNull() ?: 0f
    val hasTransformOverride =
        values.containsKey("translateX") ||
            values.containsKey("translateY") ||
            values.containsKey("scaleX") ||
            values.containsKey("scaleY") ||
            values.containsKey("rotation")

    val newOpacity = values["opacity"]?.scalarOrNull()?.coerceIn(0f, 1f)
    val newStrokeWeight = values["strokeWeight"]?.scalarOrNull()?.coerceAtLeast(0f)
    val hasFillOverrides = values.keys.any { it.startsWith("fills.") }
    val hasStrokeColorOverrides = values.keys.any { it.startsWith("strokes.") }

    if (
        !hasTransformOverride &&
            newOpacity == null &&
            newStrokeWeight == null &&
            !hasFillOverrides &&
            !hasStrokeColorOverrides
    ) {
        return
    }

    val currentStyle = node.style
    val currentNs = currentStyle.nodeStyle
    node.style =
        currentStyle.copy {
            nodeStyle =
                currentNs.copy {
                    if (newOpacity != null) opacity = newOpacity
                    if (hasTransformOverride) {
                        val baseMatrix =
                            (if (currentNs.hasTransform()) currentNs.transform else null)
                                .asComposeTransform(1.0f) ?: Matrix()
                        val cx = effectiveW * pivotX
                        val cy = effectiveH * pivotY
                        val pivotLocal = Matrix()
                        pivotLocal.translate(cx + tx, cy + ty, 0f)
                        // Negate rotDeg: Compose Matrix.rotateZ is CW in Y-down, while
                        // animationspec.proto / Figma Rotation is CCW-positive (+90:
                        // (1,0)->(0,-1)).
                        pivotLocal.rotateZ(-rotDeg)
                        pivotLocal.scale(sx, sy, 1f)
                        pivotLocal.translate(-cx, -cy, 0f)
                        pivotLocal.timesAssign(baseMatrix)
                        transform = pivotLocal.toLayoutTransform()
                    }
                    if (hasFillOverrides) {
                        val updatedBgs =
                            applyLayerUpdates(currentNs.backgroundsList, values, "fills.")
                        backgrounds.clear()
                        backgrounds.addAll(updatedBgs)
                    }
                    if (newStrokeWeight != null || hasStrokeColorOverrides) {
                        val curStroke = currentNs.stroke
                        stroke =
                            curStroke.copy {
                                if (newStrokeWeight != null) {
                                    strokeWeight = strokeWeight { uniform = newStrokeWeight }
                                }
                                if (hasStrokeColorOverrides) {
                                    val updatedStrokes =
                                        applyLayerUpdates(curStroke.strokesList, values, "strokes.")
                                    strokes.clear()
                                    strokes.addAll(updatedStrokes)
                                }
                            }
                    }
                }
        }
}

private fun applyAmbientShape(
    node: SquooshResolvedNode,
    values: Map<String, Animationspec.CustomKeyframeValue>,
) {
    if (!node.view.data.hasContainer()) return
    val hasRadiiOverride =
        values.containsKey("cornerRadius") ||
            values.containsKey("topLeftRadius") ||
            values.containsKey("topRightRadius") ||
            values.containsKey("bottomRightRadius") ||
            values.containsKey("bottomLeftRadius")
    val arcValue = values["arcData"]?.takeIf { it.hasArc() }?.arc
    if (!hasRadiiOverride && arcValue == null) return

    val currentShape = node.view.data.container.shape
    var updatedShape = currentShape
    if (hasRadiiOverride) {
        updatedShape = applyCornerRadii(updatedShape, values)
    }
    if (arcValue != null && updatedShape.hasArc()) {
        val baseArc = updatedShape.arc
        // Figma/proto ArcDataValue stores CW radians, while VectorArc stores CCW-positive degrees
        // (ComputePaths negates startAngleDegrees/sweepAngleDegrees before Canvas.drawArc/arcTo).
        val startDeg = -Math.toDegrees(arcValue.startingAngle.toDouble()).toFloat()
        val sweepDeg =
            -Math.toDegrees((arcValue.endingAngle - arcValue.startingAngle).toDouble()).toFloat()
        updatedShape =
            updatedShape.copy {
                arc = vectorArc {
                    strokeCap = baseArc.strokeCap
                    startAngleDegrees = startDeg
                    sweepAngleDegrees = sweepDeg
                    innerRadius = arcValue.innerRadius.coerceIn(0f, 1f)
                    cornerRadius = baseArc.cornerRadius
                    isMask = baseArc.isMask
                }
            }
    }
    if (updatedShape != currentShape) {
        val containerCopy = node.view.data.container.copy { shape = updatedShape }
        node.view = node.view.copy { data = data.copy { container = containerCopy } }
    }
}

private fun Animationspec.CustomKeyframeValue.scalarOrNull(): Float? =
    if (hasScalar() && scalar.isFinite()) scalar else null

private fun applyCornerRadii(
    shape: ViewShape,
    values: Map<String, Animationspec.CustomKeyframeValue>,
): ViewShape {
    val existing =
        when (shape.shapeCase) {
            ViewShape.ShapeCase.ROUND_RECT ->
                FloatArray(4) { idx -> shape.roundRect.cornerRadiiList.getOrNull(idx)?.num ?: 0f }
            ViewShape.ShapeCase.VECTOR_RECT ->
                FloatArray(4) { idx -> shape.vectorRect.cornerRadiiList.getOrNull(idx)?.num ?: 0f }
            ViewShape.ShapeCase.RECT -> floatArrayOf(0f, 0f, 0f, 0f)
            else -> return shape
        }

    values["cornerRadius"]?.let { kv ->
        when (kv.valueCase) {
            Animationspec.CustomKeyframeValue.ValueCase.RADII -> {
                if (kv.radii.topLeft.isFinite()) existing[0] = kv.radii.topLeft.coerceAtLeast(0f)
                if (kv.radii.topRight.isFinite()) existing[1] = kv.radii.topRight.coerceAtLeast(0f)
                if (kv.radii.bottomRight.isFinite()) {
                    existing[2] = kv.radii.bottomRight.coerceAtLeast(0f)
                }
                if (kv.radii.bottomLeft.isFinite()) {
                    existing[3] = kv.radii.bottomLeft.coerceAtLeast(0f)
                }
            }
            Animationspec.CustomKeyframeValue.ValueCase.SCALAR -> {
                if (kv.scalar.isFinite()) {
                    val r = kv.scalar.coerceAtLeast(0f)
                    existing[0] = r
                    existing[1] = r
                    existing[2] = r
                    existing[3] = r
                }
            }
            else -> {}
        }
    }
    values["topLeftRadius"]?.scalarOrNull()?.let { existing[0] = it.coerceAtLeast(0f) }
    values["topRightRadius"]?.scalarOrNull()?.let { existing[1] = it.coerceAtLeast(0f) }
    values["bottomRightRadius"]?.scalarOrNull()?.let { existing[2] = it.coerceAtLeast(0f) }
    values["bottomLeftRadius"]?.scalarOrNull()?.let { existing[3] = it.coerceAtLeast(0f) }

    val radiusList = existing.map { r -> numOrVar { num = r } }
    return when (shape.shapeCase) {
        ViewShape.ShapeCase.ROUND_RECT ->
            shape.copy {
                roundRect =
                    shape.roundRect.copy {
                        cornerRadii.clear()
                        cornerRadii.addAll(radiusList)
                    }
            }
        ViewShape.ShapeCase.VECTOR_RECT ->
            shape.copy {
                vectorRect =
                    shape.vectorRect.copy {
                        cornerRadii.clear()
                        cornerRadii.addAll(radiusList)
                    }
            }
        ViewShape.ShapeCase.RECT ->
            viewShape {
                roundRect = roundRect {
                    cornerRadii.addAll(radiusList)
                    cornerSmoothing = 0f
                    isMask = shape.rect.isMask
                }
            }
        else -> shape
    }
}

private fun applyLayerUpdates(
    existing: List<Background>,
    values: Map<String, Animationspec.CustomKeyframeValue>,
    prefix: String,
): List<Background> {
    val result = existing.toMutableList()
    for ((key, kv) in values) {
        if (!key.startsWith(prefix)) continue
        val rest = key.removePrefix(prefix)
        val dotIdx = rest.indexOf('.')
        if (dotIdx <= 0) continue
        val layerIdx = rest.substring(0, dotIdx).toIntOrNull() ?: continue
        val prop = rest.substring(dotIdx + 1)
        if (layerIdx < 0 || layerIdx >= result.size) continue
        val cur = result[layerIdx]
        when (prop) {
            "solid" ->
                if (kv.hasColor()) {
                    val rgba = kv.color
                    result[layerIdx] = background {
                        solid = colorOrVar {
                            color = color {
                                r = rgba.r
                                g = rgba.g
                                b = rgba.b
                                a = rgba.a
                            }
                        }
                    }
                }
            "gradient" ->
                if (kv.hasGradient()) {
                    val prev = if (cur.hasLinearGradient()) cur.linearGradient else null
                    result[layerIdx] = background {
                        linearGradient = linearGradient {
                            startX = prev?.startX ?: 0f
                            startY = prev?.startY ?: 0.5f
                            endX = prev?.endX ?: 1f
                            endY = prev?.endY ?: 0.5f
                            for (stop in kv.gradient.stopsList) {
                                val rgba = stop.color
                                colorStops += colorStop {
                                    position = stop.position
                                    color = colorOrVar {
                                        color = color {
                                            r = rgba.r
                                            g = rgba.g
                                            b = rgba.b
                                            a = rgba.a
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
        }
    }
    return result
}
