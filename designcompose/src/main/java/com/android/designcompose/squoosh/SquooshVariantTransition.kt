/*
 * Copyright 2023 Google LLC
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
import androidx.annotation.Discouraged
import androidx.compose.animation.core.AnimationSpec
import androidx.compose.animation.core.AnimationVector
import androidx.compose.animation.core.TwoWayConverter
import androidx.compose.animation.core.VectorizedAnimationSpec
import androidx.compose.animation.core.snap
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import com.android.designcompose.common.FSAAS_DOC_VERSION
import com.android.designcompose.definition.interaction.EasingKt.spring
import com.android.designcompose.definition.interaction.TransitionKt.smartAnimate
import com.android.designcompose.definition.interaction.easing
import com.android.designcompose.definition.interaction.transition
import com.android.designcompose.definition.view.View
import com.android.designcompose.definition.view.ViewStyle
import com.android.designcompose.utils.asAnimationSpec
import designcompose.definition.animation.Animationspec
import kotlin.math.roundToLong

// We want to perform an animated transition when a variant customization causes a presented
// variant to change (but only when the component has an animation configured).
//
// The incoming customization context has a variant selection (property -> value) which is
// matched against all components in the render tree, in case one of those components has the
// same property.
//
// Since the incoming customization context always has the "true" values of the variant properties,
// the SquooshRoot has to remember what it previously rendered in order to construct transitions
// from the previous variant to the current one. If a property that is animated is changing rapidly
// then for each update, we need to cancel any previous animations on that property. If the
// property is oscillating between two values then we can re-use the current position as the start
// point for the new animation.
//
// So what do we need to track?
//  - When we resolveVariantsRecursively, we check to see if we rendered a different variant on
//    the previous cycle, and if the component has a transition defined between those two variants.
//  - If so, resolveVariantsRecursively makes a record that we should do a transition and records
//    the transition object from the design.
//  - Once resolveVariantsRecurisvely has completed, we remember the variants in the customization
//    context, so that we can find the transitions for the next update.
//  - Once we have a list of the SquooshResolvedNodes that need to be transitioned, we walk it,
//    cancel any transitions that are on the same nodes/properties, and create the "from", "to"
//    that we need for the actual transition.
//  - Now we can enter the transition logic in SquooshRoot, and build a new tree with all of the
//    destination nodes, and then run the regular animation code.
//

// This interface describes an animation in terms of its easing function, duration, and time to
// delay before starting the animation
interface AnimationTransition {
    // Return the AnimationSpec, which includes the easing function and duration
    fun animationSpec(): AnimationSpec<Float>

    // Return the time to delay before starting the animation, in milliseconds.
    fun delayMillis(): Int
}

// This class is an AnimationTransition that performs a smart animate. A smart animate transition
// compares the source and destination node trees and transitions similar nodes when possible, and
// transitions other nodes with a cross fade.
class SmartAnimateTransition(
    // The AnimationSpec, which includes the easing function and duration
    private val transition: AnimationSpec<Float>,
    // The time to delay before starting the animation, in milliseconds.
    private val delayMillis: Int = 0,
) : AnimationTransition {
    override fun animationSpec(): AnimationSpec<Float> {
        return transition
    }

    override fun delayMillis(): Int {
        return delayMillis
    }
}

/**
 * [AnimationTransition] carrying optional per-property [Animationspec.CustomTimeline] tracks and
 * cycle timing.
 */
internal interface TimelineAwareTransition : AnimationTransition {
    val timelines: Map<String, Animationspec.CustomTimeline>
    val singleIterationDurationNanos: Long?
    val repeatCount: Int?
    val isLoopForever: Boolean
    val repeatType: Animationspec.RepeatType?
        get() = null

    val playbackDirection: Animationspec.PlaybackDirection?
        get() = null
}

internal class TimelineAnimationTransition(
    private val transition: AnimationSpec<Float>,
    private val delayMillis: Int = 0,
    override val timelines: Map<String, Animationspec.CustomTimeline> = emptyMap(),
    override val singleIterationDurationNanos: Long? = null,
    override val repeatCount: Int? = null,
    override val isLoopForever: Boolean = false,
    override val repeatType: Animationspec.RepeatType? = null,
    override val playbackDirection: Animationspec.PlaybackDirection? = null,
) : TimelineAwareTransition {
    override fun animationSpec(): AnimationSpec<Float> = transition

    override fun delayMillis(): Int = delayMillis
}

val DEFAULT_TRANSITION =
    SmartAnimateTransition(
        transition {
                smartAnimate = smartAnimate {
                    easing = easing {
                        spring = spring {
                            mass = 1.0f
                            stiffness = 200.0f
                            damping = 30.0f
                        }
                    }
                }
            }
            .asAnimationSpec()
    )

internal class VariantAnimationInfo(
    /// A unique id to use for this animation request
    val id: Int,

    /// The id of the variant animation that was interrupted to create this one, if any.
    val interruptedId: Int?,

    /// The node id of the component in the tree that got varied by a customization.
    val nodeId: String,

    /// The node id that we're transitioning from. This is the same as the nodeId when
    /// we're doing a transition from the default state, otherwise it could be any two
    /// node ids of components in the variant set.
    val fromNodeId: String,

    /// The node id that we're transitioning to.
    val toNodeId: String,

    /// The variant name we're transitioning from.
    val fromName: String?,

    /// The variant name we're transitioning to.
    val toName: String?,

    /// The details on the transition that we are running.
    val transition: AnimationTransition,

    /// Optional interruption policy specified on the transition's AnimationSpec.
    val stopType: Animationspec.StopType? = null,
)

/** Outcome of resolving how a variant state change should animate. */
internal sealed interface ResolvedVariantTransition {
    object Instant : ResolvedVariantTransition

    data class Animate(
        val transition: AnimationTransition,
        val stopType: Animationspec.StopType? = null,
    ) : ResolvedVariantTransition
}

/** Outcome of resolving a single [Animationspec.AnimationOverride] (root or per-node). */
internal sealed interface ResolvedNodeOverride {
    object Instant : ResolvedNodeOverride

    data class Animate(
        val transition: ProtoAnimationSpecTransition?,
        val timelines: Map<String, Animationspec.CustomTimeline> = emptyMap(),
        val stopType: Animationspec.StopType? = null,
    ) : ResolvedNodeOverride
}

private data class SpecTiming(
    val cycleDurationNanos: Long,
    val totalDurationNanos: Long,
    val repeatCount: Int?,
    val isLoopForever: Boolean,
    val repeatType: Animationspec.RepeatType? = null,
    val playbackDirection: Animationspec.PlaybackDirection? = null,
)

private fun extractSpecTiming(spec: Animationspec.AnimationSpec): SpecTiming {
    val anim = if (spec.hasAnimation()) spec.animation else null
    val cycleDurationNanos: Long
    val repeat: Animationspec.RepeatType?
    val direction: Animationspec.PlaybackDirection?
    when (anim?.typeCase) {
        Animationspec.Animations.TypeCase.SMOOTH -> {
            val smooth = anim.smooth
            val explicitNanos =
                if (smooth.hasDuration()) smooth.duration.toNonNegativeNanos() else 0L
            cycleDurationNanos =
                if (explicitNanos > 0L) {
                    explicitNanos
                } else if (
                    smooth.hasEasing() &&
                        smooth.easing.typeCase == Animationspec.Easing.TypeCase.SPRING
                ) {
                    val s = smooth.easing.spring
                    (SpringEvaluator.effectiveWindowSecs(s.mass, s.stiffness, s.damping) *
                            NANOS_PER_SECOND)
                        .roundToLong()
                        .coerceAtLeast(1L)
                } else {
                    0L
                }
            repeat = if (smooth.hasRepeatType()) smooth.repeatType else null
            direction = smooth.direction
        }
        Animationspec.Animations.TypeCase.KEY_FRAME -> {
            val kf = anim.keyFrame
            cycleDurationNanos =
                kf.stepsList.sumOf { step ->
                    if (step.hasDuration()) step.duration.toNonNegativeNanos() else 0L
                }
            repeat = if (kf.hasRepeatType()) kf.repeatType else null
            direction = kf.direction
        }
        else -> {
            return SpecTiming(0L, 0L, repeatCount = 1, isLoopForever = false)
        }
    }
    val (totalDurationNanos, isInfinite) = repeat.computeTotalDurationNanos(cycleDurationNanos)
    val repeatCount: Int? =
        when (repeat?.typeCase) {
            Animationspec.RepeatType.TypeCase.LOOP_FOREVER -> null
            Animationspec.RepeatType.TypeCase.REPEAT ->
                repeat.unsignedRepeatCount().coerceAtMost(Int.MAX_VALUE.toLong()).toInt()
            else -> 1
        }
    return SpecTiming(
        cycleDurationNanos = cycleDurationNanos,
        totalDurationNanos = totalDurationNanos,
        repeatCount = repeatCount,
        isLoopForever = isInfinite,
        repeatType = repeat,
        playbackDirection = direction,
    )
}

/**
 * [AnimationSpec] backed by [ProtoEasingEvaluator] and [sampleTimelineClockNanos] so smooth,
 * keyframe, hold, spring, direction, and repeat specs behave identically to Rust/HAR.
 */
internal class ProtoFloatAnimationSpec(private val spec: Animationspec.AnimationSpec) :
    AnimationSpec<Float> {
    override fun <V : AnimationVector> vectorize(
        converter: TwoWayConverter<Float, V>
    ): VectorizedAnimationSpec<V> = ProtoVectorizedSpec(spec, converter)

    private class ProtoVectorizedSpec<V : AnimationVector>(
        private val spec: Animationspec.AnimationSpec,
        private val converter: TwoWayConverter<Float, V>,
    ) : VectorizedAnimationSpec<V> {
        private val timing = extractSpecTiming(spec)
        private val cycleDurationNanos: Long = timing.cycleDurationNanos
        private val totalDurationNanos: Long = timing.totalDurationNanos
        override val isInfinite: Boolean = timing.isLoopForever

        override fun getDurationNanos(initialValue: V, targetValue: V, initialVelocity: V): Long =
            totalDurationNanos

        override fun getValueFromNanos(
            playTimeNanos: Long,
            initialValue: V,
            targetValue: V,
            initialVelocity: V,
        ): V {
            val from = converter.convertFromVector(initialValue)
            val to = converter.convertFromVector(targetValue)
            val progress = evaluateProgress(playTimeNanos)
            val value = from + (to - from) * progress
            return converter.convertToVector(value)
        }

        override fun getVelocityFromNanos(
            playTimeNanos: Long,
            initialValue: V,
            targetValue: V,
            initialVelocity: V,
        ): V {
            val dt = 1_000_000L
            val v0 =
                converter.convertFromVector(
                    getValueFromNanos(playTimeNanos, initialValue, targetValue, initialVelocity)
                )
            val v1 =
                converter.convertFromVector(
                    getValueFromNanos(
                        playTimeNanos + dt,
                        initialValue,
                        targetValue,
                        initialVelocity,
                    )
                )
            return converter.convertToVector((v1 - v0) / (dt.toFloat() / NANOS_PER_SECOND))
        }

        private fun evaluateProgress(playTimeNanos: Long): Float {
            val anim = if (spec.hasAnimation()) spec.animation else return 1f
            return when (anim.typeCase) {
                Animationspec.Animations.TypeCase.SMOOTH -> {
                    val smooth = anim.smooth
                    val direction = smooth.direction
                    if (playTimeNanos < 0L) return startBoundary(direction).first
                    val repeat = if (smooth.hasRepeatType()) smooth.repeatType else null
                    val sample =
                        sampleTimelineClockNanos(
                            durationNanos = cycleDurationNanos,
                            delayNanos = 0L,
                            repeatType = repeat,
                            direction = direction,
                            elapsedNanos = playTimeNanos,
                        )
                    val easing = if (smooth.hasEasing()) smooth.easing else null
                    ProtoEasingEvaluator.evaluate(easing, sample.fraction, sample.isReverse)
                }
                Animationspec.Animations.TypeCase.KEY_FRAME -> {
                    val kf = anim.keyFrame
                    val direction = kf.direction
                    if (playTimeNanos < 0L) return startBoundary(direction).first
                    if (kf.stepsList.isEmpty()) return 1f
                    val repeat = if (kf.hasRepeatType()) kf.repeatType else null
                    val sample =
                        sampleTimelineClockNanos(
                            durationNanos = cycleDurationNanos,
                            delayNanos = 0L,
                            repeatType = repeat,
                            direction = direction,
                            elapsedNanos = playTimeNanos,
                        )
                    if (cycleDurationNanos <= 0L) {
                        return if (sample.fraction <= 0f) 0f else kf.stepsList.last().value
                    }
                    evaluateKeyFrameSteps(kf.stepsList, sample.fraction, cycleDurationNanos)
                }
                else -> 1f
            }
        }

        private fun evaluateKeyFrameSteps(
            steps: List<Animationspec.KeyFrame>,
            fraction: Float,
            totalNanos: Long,
        ): Float {
            val targetNanos = (fraction.coerceIn(0f, 1f).toDouble() * totalNanos.toDouble())
            var elapsed = 0.0
            var prevValue = 0f
            for (step in steps) {
                val segNanos =
                    if (step.hasDuration()) step.duration.toNonNegativeNanos().toDouble() else 0.0
                val nextElapsed = elapsed + segNanos
                if (targetNanos <= nextElapsed || segNanos <= 0.0) {
                    if (segNanos <= 0.0) {
                        prevValue = step.value
                        continue
                    }
                    val localT = ((targetNanos - elapsed) / segNanos).toFloat().coerceIn(0f, 1f)
                    return prevValue + (step.value - prevValue) * localT
                }
                prevValue = step.value
                elapsed = nextElapsed
            }
            return steps.last().value
        }
    }
}

/** [AnimationTransition] wrapping a protobuf [Animationspec.AnimationSpec]. */
internal class ProtoAnimationSpecTransition(
    private val spec: Animationspec.AnimationSpec,
    override val timelines: Map<String, Animationspec.CustomTimeline> = spec.customKeyframeDataMap,
) : TimelineAwareTransition {
    private val compiledSpec = ProtoFloatAnimationSpec(spec)
    private val timing = extractSpecTiming(spec)
    private val initialDelayMs: Int =
        if (spec.hasInitialDelay()) {
            (spec.initialDelay.toNonNegativeNanos() / NANOS_PER_MILLI)
                .coerceIn(0L, Int.MAX_VALUE.toLong())
                .toInt()
        } else {
            0
        }

    override val singleIterationDurationNanos: Long? =
        if (spec.hasAnimation()) timing.cycleDurationNanos else null

    override val repeatCount: Int? = timing.repeatCount

    override val isLoopForever: Boolean = timing.isLoopForever

    override val repeatType: Animationspec.RepeatType? = timing.repeatType

    override val playbackDirection: Animationspec.PlaybackDirection? = timing.playbackDirection

    override fun animationSpec(): AnimationSpec<Float> = compiledSpec

    override fun delayMillis(): Int = initialDelayMs
}

/**
 * Resolves the `TargetBasedAnimation.initialValue` in `[0, 1]` when a transition interrupts an
 * in-progress transition at [interruptedProgress].
 */
internal fun resolveInterruptedInitialValue(
    interruptedProgress: Float,
    stopType: Animationspec.StopType?,
): Float {
    if (stopType == null) return 1f - interruptedProgress
    return when {
        stopType.hasResetToStart() -> 0f
        stopType.hasComplete() -> 1f
        stopType.hasCompleteWithProgress() -> stopType.completeWithProgress.coerceIn(0f, 1f)
        else -> 1f - interruptedProgress
    }
}

/**
 * Resolves variant transitions across: 1) custom callback, 2) [Animationspec.AnimationOverride]
 * precedence chain (`instanceOverrideStyle` -> `toView` -> `fromView` -> `instanceView`), 3) Figma
 * REST `CHANGE_TO` reactions, and 4) [DEFAULT_TRANSITION].
 */
internal object VariantTransitionResolver {
    fun extractExplicitOverride(viewStyle: ViewStyle?): Animationspec.AnimationOverride? {
        val ns = viewStyle?.nodeStyle ?: return null
        if (!ns.hasAnimationOverride()) return null
        val ovr = ns.animationOverride
        return if (
            ovr.animationOverrideCase ==
                Animationspec.AnimationOverride.AnimationOverrideCase.ANIMATIONOVERRIDE_NOT_SET
        ) {
            null
        } else {
            ovr
        }
    }

    fun canonicalizeVariantName(name: String?): String {
        val raw = name?.trim().orEmpty()
        if (raw.isEmpty() || raw == "*") return raw
        if (!raw.contains('=')) return raw
        return raw.split(',')
            .mapNotNull { part ->
                val trimmed = part.trim()
                if (trimmed.isEmpty()) {
                    null
                } else {
                    val eq = trimmed.indexOf('=')
                    if (eq > 0) {
                        "${trimmed.substring(0, eq).trim()}=${trimmed.substring(eq + 1).trim()}"
                    } else {
                        trimmed
                    }
                }
            }
            .sorted()
            .joinToString(", ")
    }

    fun resolve(
        instanceView: View,
        instanceOverrideStyle: ViewStyle?,
        fromView: View?,
        toView: View,
        customVariantTransition: CustomVariantTransition?,
        dcVersion: Int = FSAAS_DOC_VERSION,
    ): ResolvedVariantTransition {
        if (customVariantTransition != null) {
            customVariantTransition(VariantTransitionContext(fromView ?: instanceView, toView))
                ?.let {
                    return ResolvedVariantTransition.Animate(it)
                }
        }

        val effectiveOverride =
            findFirstAnimationOverride(instanceOverrideStyle, instanceView, toView, fromView)
        var fallbackTimelines: Map<String, Animationspec.CustomTimeline> = emptyMap()
        if (effectiveOverride != null) {
            val fromName = fromView?.componentInfo?.name?.ifEmpty { fromView.name }
            val toName = toView.componentInfo.name.ifEmpty { toView.name }
            when (val resolved = resolveNodeOverride(effectiveOverride, fromName, toName)) {
                is ResolvedNodeOverride.Instant -> return ResolvedVariantTransition.Instant
                is ResolvedNodeOverride.Animate -> {
                    if (resolved.transition != null) {
                        return ResolvedVariantTransition.Animate(
                            resolved.transition,
                            resolved.stopType,
                        )
                    }
                    fallbackTimelines = resolved.timelines
                }
                null -> {
                    // Explicit NoOverride resets lower-priority plugin overrides and falls through
                    // to DEFAULT_TRANSITION.
                }
            }
        }

        // Preserve existing DEFAULT_TRANSITION fallback for both < v29 documents (avoiding
        // unintended timing changes on legacy .dcf files with REST reactions) and v29+ documents
        // (where REST Smart Animate reactions are already pre-resolved into AnimationOverride at
        // import time, keeping IVI and HAR precedence identical).
        val baseTransition = DEFAULT_TRANSITION
        val finalTransition =
            if (fallbackTimelines.isNotEmpty()) {
                TimelineAnimationTransition(
                    transition = baseTransition.animationSpec(),
                    delayMillis = baseTransition.delayMillis(),
                    timelines = fallbackTimelines,
                )
            } else {
                baseTransition
            }
        return ResolvedVariantTransition.Animate(finalTransition)
    }

    /**
     * Resolves a single [Animationspec.AnimationOverride] (used for both variant roots and per-node
     * overrides during tree merging), returning matched [ProtoAnimationSpecTransition] and
     * [Animationspec.CustomTimeline] tracks.
     */
    fun resolveNodeOverride(
        override: Animationspec.AnimationOverride?,
        fromName: String?,
        toName: String?,
        animationName: String = "Default",
    ): ResolvedNodeOverride? {
        if (override == null) return null
        return when (override.animationOverrideCase) {
            Animationspec.AnimationOverride.AnimationOverrideCase.DISABLE_ANIMATIONS ->
                ResolvedNodeOverride.Instant
            Animationspec.AnimationOverride.AnimationOverrideCase.CUSTOM -> {
                val spec = override.custom
                ResolvedNodeOverride.Animate(
                    transition = ProtoAnimationSpecTransition(spec, spec.customKeyframeDataMap),
                    timelines = spec.customKeyframeDataMap,
                    stopType = if (spec.hasInterruptType()) spec.interruptType else null,
                )
            }
            Animationspec.AnimationOverride.AnimationOverrideCase.MATRIX -> {
                val matched = findMatrixMatch(override.matrix, fromName, toName, animationName)
                if (matched == null) {
                    null
                } else {
                    val spec = matched.spec
                    ResolvedNodeOverride.Animate(
                        transition =
                            spec?.let { ProtoAnimationSpecTransition(it, matched.timelines) },
                        timelines = matched.timelines,
                        stopType =
                            if (spec != null && spec.hasInterruptType()) spec.interruptType
                            else null,
                    )
                }
            }
            Animationspec.AnimationOverride.AnimationOverrideCase.NO_OVERRIDE,
            Animationspec.AnimationOverride.AnimationOverrideCase.ANIMATIONOVERRIDE_NOT_SET,
            null -> null
        }
    }

    private data class MatchedMatrixTransition(
        val spec: Animationspec.AnimationSpec?,
        val timelines: Map<String, Animationspec.CustomTimeline>,
    )

    private fun isDefaultAnimName(name: String): Boolean = name.isEmpty() || name == "Default"

    private fun variantPartMatches(specVariant: String, rawActual: String?): Boolean {
        if (rawActual.isNullOrEmpty() || specVariant.isEmpty() || specVariant == "*") return false
        for (part in rawActual.split(',')) {
            val trimmed = part.trim()
            if (trimmed == specVariant) return true
            val value = trimmed.substringAfter('=', trimmed).trim()
            if (value == specVariant) return true
        }
        return false
    }

    private fun findFirstAnimationOverride(
        instanceOverrideStyle: ViewStyle?,
        instanceView: View,
        toView: View,
        fromView: View?,
    ): Animationspec.AnimationOverride? {
        val candidates =
            listOfNotNull(
                extractExplicitOverride(instanceOverrideStyle),
                extractExplicitOverride(toView.style),
                extractExplicitOverride(fromView?.style),
                extractExplicitOverride(instanceView.style),
            )
        return candidates.firstOrNull()
    }

    private fun findMatrixMatch(
        matrix: Animationspec.AnimationMatrix,
        rawFromName: String?,
        rawToName: String?,
        animationName: String = "Default",
    ): MatchedMatrixTransition? {
        val fromName = canonicalizeVariantName(rawFromName)
        val toName = canonicalizeVariantName(rawToName)

        // Priority tiers (lower index wins):
        // 0: exact canonical src->dst + exact animationName
        // 1: exact canonical src->dst + default animationName
        // 2: bare/part-matched src->dst + exact animationName
        // 3: bare/part-matched src->dst + default animationName
        // 4: wildcard *->dst (canonical) + exact/default animationName
        // 5: wildcard *->dst (bare/part) + exact/default animationName
        // 6: wildcard src->* (canonical) + exact/default animationName
        // 7: wildcard *->*
        val bestByTier = arrayOfNulls<Animationspec.TransitionSpec>(8)

        for (entry in matrix.transitionsList) {
            if (!entry.hasSpec() && entry.timelinesMap.isEmpty()) continue
            val nameExact = entry.animationName == animationName
            val nameDefault = isDefaultAnimName(entry.animationName)
            if (!nameExact && !nameDefault) continue

            val src = canonicalizeVariantName(entry.sourceVariant)
            val dst = canonicalizeVariantName(entry.targetVariant)
            val srcExact = src == fromName
            val dstExact = dst == toName
            val srcPart = srcExact || variantPartMatches(entry.sourceVariant.trim(), rawFromName)
            val dstPart = dstExact || variantPartMatches(entry.targetVariant.trim(), rawToName)

            val tier =
                when {
                    srcExact && dstExact -> if (nameExact) 0 else 1
                    srcPart && dstPart -> if (nameExact) 2 else 3
                    src == "*" && dstExact -> if (nameExact) 4 else 4
                    src == "*" && dstPart -> 5
                    srcExact && dst == "*" -> 6
                    src == "*" && dst == "*" -> 7
                    else -> -1
                }
            if (tier >= 0) {
                val prev = bestByTier[tier]
                if (prev == null || (nameExact && prev.animationName != animationName)) {
                    bestByTier[tier] = entry
                }
            }
        }

        val matchedEntry = bestByTier.firstOrNull { it != null }
        val resolvedSpec =
            when {
                matchedEntry != null && matchedEntry.hasSpec() -> matchedEntry.spec
                matrix.hasDefaultSpec() -> matrix.defaultSpec
                else -> null
            }
        val mergedTimelines = LinkedHashMap<String, Animationspec.CustomTimeline>()
        if (resolvedSpec != null) {
            mergedTimelines.putAll(resolvedSpec.customKeyframeDataMap)
        }
        if (matchedEntry != null) {
            mergedTimelines.putAll(matchedEntry.timelinesMap)
        }
        return if (resolvedSpec == null && mergedTimelines.isEmpty()) {
            null
        } else {
            MatchedMatrixTransition(resolvedSpec, mergedTimelines)
        }
    }
}

class VariantTransitionContext(private val from: View?, private val to: View?) {
    @Discouraged(
        message =
            "This helper function returns the name of the `from` View. This function is intended to " +
                "temporarily help with creating custom variant transitions, but may be deprecated or " +
                "removed in the future."
    )
    fun getFromViewName(): String {
        return from?.name ?: ""
    }

    @Discouraged(
        message =
            "This helper function returns the name of the `to` View. This function is intended to " +
                "temporarily help with creating custom variant transitions, but may be deprecated or " +
                "removed in the future."
    )
    fun getToViewName(): String {
        return to?.name ?: ""
    }

    @Discouraged(
        message =
            "This helper function will return true if the transition is within a variant from the " +
                "specified component set. This function is intended to temporarily help with" +
                "creating custom variant transitions, but may be deprecated or removed in the future."
    )
    fun fromComponentSet(componentSetName: String): Boolean {
        if (
            from?.hasComponentInfo() == true &&
                from.componentInfo.componentSetName == componentSetName
        )
            return true
        if (to?.hasComponentInfo() == true && to.componentInfo.componentSetName == componentSetName)
            return true
        return false
    }

    @Discouraged(
        message =
            "This helper function will return true if the transition is within a variant with the " +
                "given variant property name. This function is intended to temporarily help with " +
                "creating custom variant transitions, but may be deprecated or removed in the future."
    )
    fun hasVariantProperty(propertyName: String): Boolean {
        if (from?.hasComponentInfo() == true && from.componentInfo.name.contains("$propertyName="))
            return true
        if (to?.hasComponentInfo() == true && to.componentInfo.name.contains("$propertyName="))
            return true
        return false
    }
}

typealias CustomVariantTransition = (context: VariantTransitionContext) -> AnimationTransition?

// We make a note that we saw a node in the first phase, before we populate it with details
// in the second phase.
private const val PendingNodeName = "<<pending>>"

// Which phase are we in? On the base phase, we have to look at the variant selections,
// compare them with the previous phase, and if there's a transition from the old state
// to the new one then we need to render the old variant in the first phase and ask for
// a transition render phase.
internal enum class TreeBuildPhase {
    BasePhase,
    TransitionTargetPhase,
}

internal class SquooshVariantTransition {
    // First phase render: (id -> variant node name) for ongoing transitions.
    // First phase render: (id -> variant node name) for the last round, so we can
    //                     see if this round is different.
    //
    // List of transitions that need to be started or continued for the second phase.

    /// This maps from the main component node id to the active transition. In the first phase
    /// we will always return
    internal val transitions: HashMap<String, VariantAnimationInfo> = HashMap()
        get() = field

    /// This map has the "from id -> variant node name" mapping from the previous render. If
    /// we get a different variant replacement id this time then we need to create a transition.
    private var lastState: HashMap<String, String> = HashMap()

    /// This is the map of "from id -> variant node name" for the current render; this data
    /// structure is in the process of being built and is moved into `lastState` as soon as it is
    /// complete.
    private var nextState: HashMap<String, String> = HashMap()

    /// The phase we're building a render tree for.
    internal var treeBuildPhase: TreeBuildPhase = TreeBuildPhase.BasePhase

    /// The set of view ids that we need to create transitions for on this iteration. We'll make
    /// the transitions during the second phase. In the first phase we just record the "from" id
    /// after the variant name has been resolved to a view.
    private val newTransitions: HashMap<String, String> = HashMap()

    /// Resolved "from" View instances recorded during BasePhase for TransitionTargetPhase lookup.
    private val newTransitionFromViews: HashMap<String, View> = HashMap()

    /// Some counter of ids for transitions. We count down instead of up, to be unique from the
    /// interaction state ids.
    private var transitionId: Int = -1

    /// Did we add or update transitions on the most recent pass? If so, we might need to invalidate
    /// the list of transitions that our clients are listening to.
    private var didUpdateTransitions = false

    /// resolveVariantsRecursively asks us which variant to render. If we're in the base phase
    /// AND we previously rendered a different variant AND there's a transition defined between
    /// the variants, then we add the transition reocrd to transitions and tell resolveVariants
    /// to use the "from" variant.
    internal fun selectVariant(
        viewId: String,
        targetNodeName: String,
        instanceOverride: Animationspec.AnimationOverride? = null,
        hasCustomVariantTransition: Boolean = false,
    ): String? {
        if (treeBuildPhase == TreeBuildPhase.BasePhase) {
            // Remember this for next time.
            nextState[viewId] = targetNodeName
            // Did we know about this from before?
            val lastVariantName = lastState[viewId]

            if (!hasCustomVariantTransition && instanceOverride?.hasDisableAnimations() == true) {
                if (transitions.remove(viewId) != null) {
                    didUpdateTransitions = true
                }
                newTransitions.remove(viewId)
                newTransitionFromViews.remove(viewId)
                return targetNodeName
            }

            // If we're currently transitioning this view, then if the most recent update didn't
            // change the targetNodeName, we still want to run the transition.
            val transition = transitions[viewId]
            if (transition != null && targetNodeName == transition.toName)
                return transition.fromName

            // If this variant hasn't changed since the last render then just let it continue to
            // be.
            if (lastVariantName == targetNodeName || lastVariantName == null) {
                // Nothing to do; it didn't change.
                return targetNodeName
            }

            // We need to record that we're starting a transition, but we aren't ready to say what
            // it is yet, because we don't know the "to" id.
            newTransitions[viewId] =
                PendingNodeName // Use NullNodeName because we don't know the node id yet.

            return lastVariantName
        }

        // Ok, now we're in the second phase. We always transition *to* the current value from
        // whatever the old value was. So we just return the targetNodeName here.
        return targetNodeName
    }

    /// We only need a second phase if we found new things that need to be transitioned or
    /// if we're currently running some transitions.
    internal fun needsTransitionPhase(): Boolean {
        return newTransitions.isNotEmpty() || transitions.isNotEmpty()
    }

    /// Once a variant has been selected, resolveVariantsRecursively tells us about it.
    internal fun selectedVariant(
        view: View,
        variantView: View,
        customVariantTransition: CustomVariantTransition?,
        overrideStyle: ViewStyle? = null,
        docDcVersion: Int = FSAAS_DOC_VERSION,
    ) {
        val viewId = view.id
        val variantViewId = variantView.id
        if (treeBuildPhase == TreeBuildPhase.BasePhase) {
            if (newTransitions.contains(viewId)) {
                newTransitions[viewId] =
                    variantViewId // This is the "from" id, replacing PendingNodeName
                newTransitionFromViews[viewId] = variantView
            }
            return
        }
        // If we're planning on doing a transition for this node, then build it now.
        val fromId = newTransitions.remove(viewId)
        val fromView = newTransitionFromViews.remove(viewId)
        if (fromId != null && fromId != PendingNodeName) {
            val toId = variantViewId

            // Remember these in the transition; when a transition is running we want to
            // keep it going, even if there are other changes going on (due to re-rendering
            // from some other value changing, for example).
            val fromName = lastState[viewId]
            val toName = nextState[viewId]

            // This will wipe out any existing transition; we probably want to make a smooth
            // function here, like we do for the interaction-based transitions.
            if (toId != fromId) {
                val resolved =
                    VariantTransitionResolver.resolve(
                        instanceView = view,
                        instanceOverrideStyle = overrideStyle,
                        fromView = fromView,
                        toView = variantView,
                        customVariantTransition = customVariantTransition,
                        dcVersion = docDcVersion,
                    )
                val (transition, stopType) =
                    when (resolved) {
                        // BasePhase already emitted the from-tree, so TransitionTargetPhase
                        // resolves
                        // the to-tree and snaps immediately to the target state on frame 0.
                        is ResolvedVariantTransition.Instant ->
                            Pair(SmartAnimateTransition(snap(0), delayMillis = 0), null)
                        is ResolvedVariantTransition.Animate ->
                            Pair(resolved.transition, resolved.stopType)
                    }
                // Record the id of the animation that we interrupted, if any.
                transitions[viewId] =
                    VariantAnimationInfo(
                        id = transitionId--,
                        interruptedId = transitions[viewId]?.id,
                        nodeId = viewId,
                        fromNodeId = fromId,
                        toNodeId = toId,
                        fromName = fromName,
                        toName = toName,
                        transition = transition,
                        stopType = stopType,
                    )
                didUpdateTransitions = true
            } else {
                // Hmm! What do we do here? We probably need to remember a different
                // "fromId", but what could that be?
                Log.w(TAG, "Not recording a transition for $viewId - no from id")
            }
            return
        }
        // If we're already doing a transition for this one, do we need to keep doing it?
    }

    internal fun afterRenderPhases() {
        lastState = nextState
        nextState = HashMap()
        newTransitions.clear()
        newTransitionFromViews.clear()
        if (didUpdateTransitions) invalTransitions()
        didUpdateTransitions = false
    }

    internal fun completedAnimatedVariant(anim: VariantAnimationInfo) {
        transitions.remove(anim.nodeId)
        Log.d(
            TAG,
            "completed variant animation: ${anim.nodeId}, now there are ${transitions.size} active transitions",
        )
        invalTransitions()
    }

    internal fun failedAnimatedVariant(anim: VariantAnimationInfo) {
        transitions.remove(anim.nodeId)
        newTransitions.remove(anim.nodeId)
        Log.d(
            TAG,
            "failed to execute variant anim: ${anim.nodeId}, now there are ${transitions.size} active transitions",
        )
        invalTransitions()
    }

    private val transitionSubscriptions: ArrayList<() -> Unit> = ArrayList()

    @Composable
    internal fun transitions(): List<VariantAnimationInfo> {
        val (txs, setTxs) = remember { mutableStateOf(transitions.values.toList()) }
        val updateTxs = { setTxs(transitions.values.toList()) }

        DisposableEffect(0) {
            transitionSubscriptions.add(updateTxs)
            onDispose { transitionSubscriptions.remove(updateTxs) }
        }

        return txs
    }

    private fun invalTransitions() {
        for (sub in transitionSubscriptions.toList()) {
            sub()
        }
    }
}
