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

import android.provider.Settings
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Matrix
import androidx.test.core.app.ApplicationProvider
import com.android.designcompose.definition.element.Background
import com.android.designcompose.definition.element.StrokeAlign
import com.android.designcompose.definition.element.ViewShape
import com.android.designcompose.definition.element.ViewShapeKt.box
import com.android.designcompose.definition.element.ViewShapeKt.vectorArc
import com.android.designcompose.definition.element.background
import com.android.designcompose.definition.element.color
import com.android.designcompose.definition.element.colorOrVar
import com.android.designcompose.definition.element.stroke
import com.android.designcompose.definition.element.strokeWeight
import com.android.designcompose.definition.element.viewShape
import com.android.designcompose.definition.view.Display
import com.android.designcompose.definition.view.ViewDataKt.container
import com.android.designcompose.definition.view.nodeStyle
import com.android.designcompose.definition.view.view
import com.android.designcompose.definition.view.viewData
import com.android.designcompose.definition.view.viewStyle
import com.android.designcompose.layout_interface.layout
import com.android.designcompose.toLayoutTransform
import com.android.designcompose.utils.asComposeTransform
import com.google.common.truth.Truth.assertThat
import com.google.common.truth.Truth.assertWithMessage
import com.google.protobuf.duration
import com.google.protobuf.empty
import designcompose.definition.animation.Animationspec
import designcompose.definition.animation.arcDataValue
import designcompose.definition.animation.bezierCurve
import designcompose.definition.animation.cornerRadiiValue
import designcompose.definition.animation.customKeyframe
import designcompose.definition.animation.customKeyframeValue
import designcompose.definition.animation.customTimeline
import designcompose.definition.animation.easing
import designcompose.definition.animation.gradientStopValue
import designcompose.definition.animation.gradientValue
import designcompose.definition.animation.nodeAnimation
import designcompose.definition.animation.repeatType
import designcompose.definition.animation.rgbaValue
import designcompose.definition.animation.springCurve
import java.io.File
import kotlin.math.roundToLong
import org.json.JSONObject
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class SquooshAmbientAnimationTest {
    @Test
    fun testCanonicalGoldenParityVectorsFromJson() {
        val vectorFile = locateParityVectorsFile()
        val root = JSONObject(vectorFile.readText())
        assertThat(root.getInt("schema_version")).isEqualTo(1)
        val tol = root.getDouble("tolerance").toFloat()
        assertThat(tol).isAtMost(1e-4f)

        // 1. Easing & spring settle-window vectors
        val easings = root.getJSONArray("easings")
        assertThat(easings.length()).isGreaterThan(0)
        for (i in 0 until easings.length()) {
            val v = easings.getJSONObject(i)
            val name = v.getString("name")
            val kind = v.getString("kind")
            val protoEasing =
                when (kind) {
                    "linear" -> easing { linear = empty {} }
                    "hold" -> easing { hold = empty {} }
                    "cubic_bezier" -> {
                        val p = v.getJSONObject("params")
                        easing {
                            bezier = bezierCurve {
                                p0 = p.getDouble("p0").toFloat()
                                p1 = p.getDouble("p1").toFloat()
                                p2 = p.getDouble("p2").toFloat()
                                p3 = p.getDouble("p3").toFloat()
                            }
                        }
                    }
                    "spring" -> {
                        val p = v.getJSONObject("params")
                        val m = p.getDouble("mass").toFloat()
                        val k = p.getDouble("stiffness").toFloat()
                        val c = p.getDouble("damping").toFloat()
                        val v0 = p.getDouble("initial_velocity").toFloat()
                        if (!v.isNull("expected_window_secs")) {
                            val expectedWin = v.getDouble("expected_window_secs")
                            val actualWin = SpringEvaluator.effectiveWindowSecs(m, k, c)
                            assertWithMessage("Spring settle window mismatch for $name")
                                .that(actualWin)
                                .isWithin(tol.toDouble())
                                .of(expectedWin)
                        }
                        easing {
                            spring = springCurve {
                                mass = m
                                stiffness = k
                                damping = c
                                initialVelocity = v0
                            }
                        }
                    }
                    else -> error("Unknown easing kind: $kind")
                }

            val samples = v.getJSONArray("samples")
            for (j in 0 until samples.length()) {
                val sample = samples.getJSONObject(j)
                val t = sample.getDouble("t").toFloat()
                val expected = sample.getDouble("expected").toFloat()
                val actual = ProtoEasingEvaluator.evaluate(protoEasing, t)
                assertWithMessage("Easing $name at t=$t").that(actual).isWithin(tol).of(expected)
            }
        }

        // 2. Forward & reverse Hold keyframe segment vectors
        val holdSegments = root.getJSONArray("hold_keyframe_segments")
        assertThat(holdSegments.length()).isGreaterThan(0)
        for (i in 0 until holdSegments.length()) {
            val seg = holdSegments.getJSONObject(i)
            val name = seg.getString("name")
            val kfs = seg.getJSONArray("keyframes")
            val tl = customTimeline {
                targetEasing = easing { linear = empty {} }
                for (k in 0 until kfs.length()) {
                    val kfObj = kfs.getJSONObject(k)
                    keyframes += customKeyframe {
                        fraction = kfObj.getDouble("fraction").toFloat()
                        value = customKeyframeValue { scalar = kfObj.getDouble("value").toFloat() }
                        easing =
                            when (kfObj.getString("easing")) {
                                "hold" -> easing { hold = empty {} }
                                "linear" -> easing { linear = empty {} }
                                else ->
                                    error("Unsupported test easing: ${kfObj.getString("easing")}")
                            }
                    }
                }
            }
            val queries = seg.getJSONArray("queries")
            for (q in 0 until queries.length()) {
                val qObj = queries.getJSONObject(q)
                val frac = qObj.getDouble("fraction").toFloat()
                val isRev = qObj.getBoolean("is_reverse")
                val expected = qObj.getDouble("expected").toFloat()
                val actual = NodeAnimationEvaluator.evaluateCustomTimeline(tl, frac, isRev)?.scalar
                assertWithMessage("Hold segment $name f=$frac is_reverse=$isRev")
                    .that(actual)
                    .isWithin(tol)
                    .of(expected)
            }
        }

        // 3. RepeatMode x PlaybackDirection clock truth-table vectors
        val clocks = root.getJSONArray("repeat_clock")
        assertThat(clocks.length()).isGreaterThan(0)
        for (i in 0 until clocks.length()) {
            val c = clocks.getJSONObject(i)
            val name = c.getString("name")
            val durationSecs = c.getDouble("duration_secs")
            val delaySecs = c.getDouble("initial_delay_secs")
            val durationNanos =
                if (c.has("duration_nanos") && !c.isNull("duration_nanos")) {
                    c.getLong("duration_nanos")
                } else if (durationSecs > 0.0) {
                    (durationSecs * NANOS_PER_SECOND).roundToLong()
                } else {
                    0L
                }
            val delayNanos =
                if (c.has("initial_delay_nanos") && !c.isNull("initial_delay_nanos")) {
                    c.getLong("initial_delay_nanos")
                } else if (delaySecs > 0.0) {
                    (delaySecs * NANOS_PER_SECOND).roundToLong()
                } else {
                    0L
                }
            val repeatMode =
                when (c.getString("repeat_mode")) {
                    "NoRepeat" -> repeatType { noRepeat = empty {} }
                    "Repeat" -> repeatType { repeat = c.getInt("repeat_count") }
                    "LoopForever" -> repeatType { loopForever = empty {} }
                    else -> error("Unknown repeat_mode: ${c.getString("repeat_mode")}")
                }
            val direction =
                when (c.getString("direction")) {
                    "Normal" -> Animationspec.PlaybackDirection.PLAYBACK_DIRECTION_NORMAL
                    "Reverse" -> Animationspec.PlaybackDirection.PLAYBACK_DIRECTION_REVERSE
                    "Alternate" -> Animationspec.PlaybackDirection.PLAYBACK_DIRECTION_ALTERNATE
                    else -> error("Unknown direction: ${c.getString("direction")}")
                }
            val elapsedNanos = c.getLong("elapsed_nanos")
            val exp = c.getJSONObject("expected")
            val actual =
                sampleTimelineClockNanos(
                    durationNanos = durationNanos,
                    delayNanos = delayNanos,
                    repeatType = repeatMode,
                    direction = direction,
                    elapsedNanos = elapsedNanos,
                )
            assertWithMessage("repeat_clock $name fraction")
                .that(actual.fraction)
                .isWithin(tol)
                .of(exp.getDouble("fraction").toFloat())
            assertWithMessage("repeat_clock $name is_reverse")
                .that(actual.isReverse)
                .isEqualTo(exp.getBoolean("is_reverse"))
            assertWithMessage("repeat_clock $name is_active")
                .that(actual.isActive)
                .isEqualTo(exp.getBoolean("is_active"))
            assertWithMessage("repeat_clock $name in_delay")
                .that(actual.inDelay)
                .isEqualTo(exp.getBoolean("in_delay"))
            if (exp.isNull("pending_delay_secs")) {
                assertWithMessage("repeat_clock $name pending_delay_secs")
                    .that(actual.pendingDelaySecs)
                    .isNull()
            } else {
                assertWithMessage("repeat_clock $name pending_delay_secs")
                    .that(actual.pendingDelaySecs)
                    .isWithin(tol.toDouble())
                    .of(exp.getDouble("pending_delay_secs"))
            }
        }
    }

    @Test
    fun testInvalidSpringFallsBackLinearly() {
        val invalidMassZero = easing {
            spring = springCurve {
                mass = 0.0f
                stiffness = 100.0f
                damping = 10.0f
                initialVelocity = 0.0f
            }
        }
        val invalidNegDamping = easing {
            spring = springCurve {
                mass = 1.0f
                stiffness = 100.0f
                damping = -5.0f
                initialVelocity = Float.NaN
            }
        }
        assertThat(ProtoEasingEvaluator.evaluate(invalidMassZero, 0.35f)).isWithin(1e-6f).of(0.35f)
        assertThat(ProtoEasingEvaluator.evaluate(invalidNegDamping, 0.6f)).isWithin(1e-6f).of(0.6f)
    }

    @Test
    fun testHoldEasingAndAlternateRepeatTerminalParity() {
        val hold = easing { hold = empty {} }
        assertThat(ProtoEasingEvaluator.evaluate(hold, 0.0f, isReverse = false)).isEqualTo(0.0f)
        assertThat(ProtoEasingEvaluator.evaluate(hold, 0.999f, isReverse = false)).isEqualTo(0.0f)
        assertThat(ProtoEasingEvaluator.evaluate(hold, 1.0f, isReverse = false)).isEqualTo(1.0f)
        assertThat(ProtoEasingEvaluator.evaluate(hold, 1.0f, isReverse = true)).isEqualTo(1.0f)
        assertThat(ProtoEasingEvaluator.evaluate(hold, 0.001f, isReverse = true)).isEqualTo(1.0f)
        assertThat(ProtoEasingEvaluator.evaluate(hold, 0.0f, isReverse = true)).isEqualTo(0.0f)

        val durNanos = 1_000_000_000L
        val alt = Animationspec.PlaybackDirection.PLAYBACK_DIRECTION_ALTERNATE
        val r0 = sampleTimelineClockNanos(durNanos, 0L, repeatType { repeat = 0 }, alt, 0L)
        assertThat(r0.isActive).isFalse()
        assertThat(r0.fraction).isEqualTo(0.0f)

        val r1Mid =
            sampleTimelineClockNanos(durNanos, 0L, repeatType { repeat = 1 }, alt, 500_000_000L)
        assertThat(r1Mid.isActive).isTrue()
        assertThat(r1Mid.fraction).isWithin(1e-6f).of(0.5f)
        assertThat(r1Mid.isReverse).isFalse()

        val r2Mid =
            sampleTimelineClockNanos(durNanos, 0L, repeatType { repeat = 2 }, alt, 1_500_000_000L)
        assertThat(r2Mid.isActive).isTrue()
        assertThat(r2Mid.fraction).isWithin(1e-6f).of(0.5f)
        assertThat(r2Mid.isReverse).isTrue()

        val r2End =
            sampleTimelineClockNanos(durNanos, 0L, repeatType { repeat = 2 }, alt, 2_000_000_000L)
        assertThat(r2End.isActive).isFalse()
        assertThat(r2End.fraction).isEqualTo(0.0f)
        assertThat(r2End.isReverse).isTrue()
    }

    @Test
    fun test10HourUptimeModuloPreservesSubMillisecondPrecision() {
        val durNanos = 1_000_000_000L
        val tenHoursQuarterSec = 36_000_250_000_000L
        val normalSample =
            sampleTimelineClockNanos(
                durNanos,
                0L,
                repeatType { loopForever = empty {} },
                Animationspec.PlaybackDirection.PLAYBACK_DIRECTION_NORMAL,
                tenHoursQuarterSec,
            )
        assertThat(normalSample.isActive).isTrue()
        assertThat(normalSample.fraction).isWithin(1e-5f).of(0.25f)

        val altSample =
            sampleTimelineClockNanos(
                durNanos,
                0L,
                repeatType { loopForever = empty {} },
                Animationspec.PlaybackDirection.PLAYBACK_DIRECTION_ALTERNATE,
                tenHoursQuarterSec + 1_000_000_000L,
            )
        assertThat(altSample.isActive).isTrue()
        assertThat(altSample.isReverse).isTrue()
        assertThat(altSample.fraction).isWithin(1e-5f).of(0.75f)
    }

    @Test
    fun testTargetEasingInheritanceAndHalfOpenDuplicateFractionSegments() {
        val targetHoldTimeline = customTimeline {
            targetEasing = easing { hold = empty {} }
            keyframes += customKeyframe {
                fraction = 0f
                value = customKeyframeValue { scalar = 0f }
            }
            keyframes += customKeyframe {
                fraction = 0.5f
                value = customKeyframeValue { scalar = 50f }
                easing = Animationspec.Easing.getDefaultInstance()
            }
            keyframes += customKeyframe {
                fraction = 0.5f
                value = customKeyframeValue { scalar = 100f }
            }
            keyframes += customKeyframe {
                fraction = 1f
                value = customKeyframeValue { scalar = 200f }
                easing = easing { linear = empty {} }
            }
        }
        assertThat(NodeAnimationEvaluator.evaluateCustomTimeline(targetHoldTimeline, 0.25f)?.scalar)
            .isWithin(1e-4f)
            .of(0f)
        assertThat(NodeAnimationEvaluator.evaluateCustomTimeline(targetHoldTimeline, 0.5f)?.scalar)
            .isWithin(1e-4f)
            .of(100f)

        val bezierTl = customTimeline {
            targetEasing = easing {
                bezier = bezierCurve {
                    p0 = 0.4f
                    p1 = 0f
                    p2 = 0.2f
                    p3 = 1f
                }
            }
            keyframes += scalarKf(0f, 0f)
            keyframes += scalarKf(1f, 100f)
        }
        assertThat(NodeAnimationEvaluator.evaluateCustomTimeline(bezierTl, 0.5f)?.scalar)
            .isGreaterThan(75f)
    }

    @Test
    fun testInitialDelayHoldsStartBoundaryAndFiniteCompletionRetainsTerminalFrame() {
        val timeline = nodeAnimation {
            initialDelay = duration { nanos = 500_000_000 }
            duration = duration { seconds = 1L }
            repeatType = repeatType { noRepeat = empty {} }
            direction = Animationspec.PlaybackDirection.PLAYBACK_DIRECTION_NORMAL
            trigger = Animationspec.AnimationTrigger.ANIMATION_TRIGGER_ON_VISIBLE
            timelines["opacity"] = customTimeline {
                keyframes += scalarKf(0f, 0.2f)
                keyframes += scalarKf(1f, 0.9f)
            }
        }
        val node = makeBoxNode(id = 7, animation = timeline)
        val controller = SquooshAmbientController()
        controller.syncTree(node)

        assertThat(controller.hasActiveFiniteAnimations()).isTrue()
        assertThat(controller.hasActiveInfiniteAnimations()).isFalse()

        // At t = 0 and t = 250ms (during 500ms delay), holds initial keyframe 0.2f.
        assertThat(controller.tick(1_000_000_000L)).isTrue()
        assertThat(controller.frameFor(7)?.values?.get("opacity")?.scalar).isWithin(1e-4f).of(0.2f)
        assertThat(controller.tick(1_250_000_000L)).isTrue()
        assertThat(controller.frameFor(7)?.values?.get("opacity")?.scalar).isWithin(1e-4f).of(0.2f)

        // At t = 1.6s (> 500ms + 1s), completes and retains terminal 0.9f without snapping back.
        assertThat(controller.tick(2_600_000_000L)).isFalse()
        assertThat(controller.hasActiveAnimations()).isFalse()
        assertThat(controller.hasActiveFiniteAnimations()).isFalse()
        assertThat(controller.frameFor(7)?.values?.get("opacity")?.scalar).isWithin(1e-4f).of(0.9f)

        // Repeat(2) + Alternate holds terminal progress 0f (start value 0.2f) after cycle 2.
        val altNode =
            makeBoxNode(
                id = 8,
                animation =
                    timeline
                        .toBuilder()
                        .clearInitialDelay()
                        .setRepeatType(repeatType { repeat = 2 })
                        .setDirection(Animationspec.PlaybackDirection.PLAYBACK_DIRECTION_ALTERNATE)
                        .build(),
            )
        controller.syncTree(altNode)
        controller.tick(10_000_000_000L)
        assertThat(controller.tick(12_000_000_000L)).isFalse()
        assertThat(controller.frameFor(8)?.values?.get("opacity")?.scalar).isWithin(1e-4f).of(0.2f)
    }

    @Test
    fun testTriggerFilteringFirstOnVisibleWinsAndMetadataChangesPreserveClock() {
        val unspecifiedAnim = nodeAnimation {
            duration = duration { seconds = 1L }
            trigger = Animationspec.AnimationTrigger.ANIMATION_TRIGGER_UNSPECIFIED
            timelines["opacity"] = customTimeline {
                keyframes += scalarKf(0f, 0.1f)
                keyframes += scalarKf(1f, 0.9f)
            }
        }
        val firstVisibleAnim = nodeAnimation {
            duration = duration { seconds = 2L }
            repeatType = repeatType { loopForever = empty {} }
            trigger = Animationspec.AnimationTrigger.ANIMATION_TRIGGER_ON_VISIBLE
            sourceHash = "fnv1a64:v1:0000000000000001"
            sourceFileVersion = "100"
            timelines["opacity"] = customTimeline {
                keyframes += scalarKf(0f, 0.0f)
                keyframes += scalarKf(1f, 1.0f)
            }
        }
        val secondVisibleAnim = nodeAnimation {
            duration = duration { seconds = 1L }
            trigger = Animationspec.AnimationTrigger.ANIMATION_TRIGGER_ON_VISIBLE
            timelines["opacity"] = customTimeline {
                keyframes += scalarKf(0f, 0.5f)
                keyframes += scalarKf(1f, 0.5f)
            }
        }

        // Only UNSPECIFIED trigger -> ignored completely.
        val ignoredNode = makeBoxNode(id = 10, animations = listOf(unspecifiedAnim))
        val controller = SquooshAmbientController()
        controller.syncTree(ignoredNode)
        assertThat(controller.hasAnyTimelines()).isFalse()
        assertThat(controller.hasActiveAnimations()).isFalse()

        // UNSPECIFIED + two ON_VISIBLE -> first ON_VISIBLE wins.
        val multiNode =
            makeBoxNode(
                id = 11,
                animations = listOf(unspecifiedAnim, firstVisibleAnim, secondVisibleAnim),
            )
        controller.syncTree(multiNode)
        assertThat(controller.hasActiveInfiniteAnimations()).isTrue()
        assertThat(controller.hasActiveFiniteAnimations()).isFalse()

        controller.tick(1_000_000_000L) // t = 0.0s -> opacity 0.0
        controller.tick(1_500_000_000L) // t = 0.5s -> opacity 0.25
        assertThat(controller.frameFor(11)?.values?.get("opacity")?.scalar)
            .isWithin(1e-4f)
            .of(0.25f)

        // Update only provenance metadata (sourceHash / sourceFileVersion) -> clock MUST NOT reset!
        val updatedMetaAnim =
            firstVisibleAnim
                .toBuilder()
                .setSourceHash("fnv1a64:v1:ffffffffffffffff")
                .setSourceFileVersion("200")
                .build()
        val updatedMetaNode = makeBoxNode(id = 11, animations = listOf(updatedMetaAnim))
        controller.syncTree(updatedMetaNode)
        controller.tick(2_000_000_000L) // t = 1.0s since original start -> opacity 0.50 (not 0.0!)
        assertThat(controller.frameFor(11)?.values?.get("opacity")?.scalar)
            .isWithin(1e-4f)
            .of(0.50f)

        // Changing a playback field (direction) DOES reset the clock cleanly.
        val reversedAnim =
            updatedMetaAnim
                .toBuilder()
                .setDirection(Animationspec.PlaybackDirection.PLAYBACK_DIRECTION_REVERSE)
                .build()
        controller.syncTree(makeBoxNode(id = 11, animations = listOf(reversedAnim)))
        controller.tick(5_000_000_000L) // t = 0.0s in Reverse -> opacity 1.0
        assertThat(controller.frameFor(11)?.values?.get("opacity")?.scalar).isWithin(1e-4f).of(1.0f)
    }

    @Test
    fun testRemoveAnimationsSnapsFiniteAndFreezesInfiniteWithZeroTicks() {
        val context = ApplicationProvider.getApplicationContext<android.content.Context>()
        Settings.Global.putFloat(
            context.contentResolver,
            Settings.Global.ANIMATOR_DURATION_SCALE,
            0f,
        )
        assertThat(readAnimatorDurationScale(context)).isEqualTo(0f)

        val finiteEntrance = nodeAnimation {
            duration = duration { seconds = 1L }
            repeatType = repeatType { noRepeat = empty {} }
            direction = Animationspec.PlaybackDirection.PLAYBACK_DIRECTION_NORMAL
            trigger = Animationspec.AnimationTrigger.ANIMATION_TRIGGER_ON_VISIBLE
            timelines["opacity"] = customTimeline {
                keyframes += scalarKf(0f, 0.0f)
                keyframes += scalarKf(1f, 1.0f)
            }
        }
        val finiteAlternateEven = nodeAnimation {
            duration = duration { seconds = 1L }
            repeatType = repeatType { repeat = 2 }
            direction = Animationspec.PlaybackDirection.PLAYBACK_DIRECTION_ALTERNATE
            trigger = Animationspec.AnimationTrigger.ANIMATION_TRIGGER_ON_VISIBLE
            timelines["opacity"] = customTimeline {
                keyframes += scalarKf(0f, 0.3f)
                keyframes += scalarKf(1f, 0.9f)
            }
        }
        val infiniteLoop = nodeAnimation {
            duration = duration { seconds = 2L }
            repeatType = repeatType { loopForever = empty {} }
            direction = Animationspec.PlaybackDirection.PLAYBACK_DIRECTION_NORMAL
            trigger = Animationspec.AnimationTrigger.ANIMATION_TRIGGER_ON_VISIBLE
            timelines["rotation"] = customTimeline {
                keyframes += scalarKf(0f, 0f)
                keyframes += scalarKf(1f, 360f)
            }
        }

        val finiteNode = makeBoxNode(id = 20, animation = finiteEntrance)
        val altNode = makeBoxNode(id = 21, animation = finiteAlternateEven)
        val loopNode = makeBoxNode(id = 22, animation = infiniteLoop)
        finiteNode.firstChild = altNode
        altNode.nextSibling = loopNode

        val controller = SquooshAmbientController()
        controller.syncTree(finiteNode, animatorDurationScale = readAnimatorDurationScale(context))

        // Zero active animations / zero frame ticks required under Remove Animations.
        assertThat(controller.hasActiveAnimations()).isFalse()
        assertThat(controller.hasActiveFiniteAnimations()).isFalse()
        assertThat(controller.hasActiveInfiniteAnimations()).isFalse()
        assertThat(controller.tick(1_000_000_000L)).isFalse()

        // Finite entrance snaps to terminal 1.0f so the element stays visible.
        assertThat(controller.frameFor(20)?.values?.get("opacity")?.scalar).isWithin(1e-4f).of(1.0f)
        // Finite Repeat(2) + Alternate snaps to terminal progress 0.0f (0.3f).
        assertThat(controller.frameFor(21)?.values?.get("opacity")?.scalar).isWithin(1e-4f).of(0.3f)
        // Infinite loop freezes at static base (no animated frame override).
        assertThat(controller.frameFor(22)).isNull()

        // Restoring animatorDurationScale = 1f resumes both finite and infinite animations.
        Settings.Global.putFloat(
            context.contentResolver,
            Settings.Global.ANIMATOR_DURATION_SCALE,
            1f,
        )
        controller.syncTree(finiteNode, animatorDurationScale = readAnimatorDurationScale(context))
        assertThat(controller.hasActiveFiniteAnimations()).isTrue()
        assertThat(controller.hasActiveInfiniteAnimations()).isTrue()
        assertThat(controller.tick(2_000_000_000L)).isTrue()
        assertThat(controller.frameFor(22)?.values?.get("rotation")?.scalar).isWithin(1e-4f).of(0f)
    }

    @Test
    fun testAmbientTransformsRadiiLayoutColorsAndImmutableRestore() {
        val ambient = nodeAnimation {
            duration = duration { seconds = 2L }
            repeatType = repeatType { loopForever = empty {} }
            trigger = Animationspec.AnimationTrigger.ANIMATION_TRIGGER_ON_VISIBLE
            pivotX = 0.5f
            pivotY = 0.5f
            timelines["x"] = customTimeline {
                keyframes += scalarKf(0f, 10f)
                keyframes += scalarKf(1f, 30f)
            }
            timelines["width"] = customTimeline {
                keyframes += scalarKf(0f, 100f)
                keyframes += scalarKf(1f, 140f)
            }
            timelines["opacity"] = customTimeline {
                keyframes += scalarKf(0f, 0.2f)
                keyframes += scalarKf(1f, 0.8f)
            }
            timelines["translateX"] = customTimeline {
                keyframes += scalarKf(0f, 0f)
                keyframes += scalarKf(1f, 40f)
            }
            timelines["rotation"] = customTimeline {
                keyframes += scalarKf(0f, 0f)
                keyframes += scalarKf(1f, 180f)
            }
            timelines["cornerRadius"] = customTimeline {
                keyframes += customKeyframe {
                    fraction = 0f
                    value = customKeyframeValue {
                        radii = cornerRadiiValue {
                            topLeft = 4f
                            topRight = 8f
                            bottomRight = 12f
                            bottomLeft = 16f
                        }
                    }
                }
                keyframes += customKeyframe {
                    fraction = 1f
                    value = customKeyframeValue {
                        radii = cornerRadiiValue {
                            topLeft = 24f
                            topRight = 28f
                            bottomRight = 32f
                            bottomLeft = 36f
                        }
                    }
                }
            }
            timelines["strokeWeight"] = customTimeline {
                keyframes += scalarKf(0f, 2f)
                keyframes += scalarKf(1f, 10f)
            }
            timelines["fills.0.solid"] = customTimeline {
                keyframes += colorKf(0f, 0, 0, 0, 255)
                keyframes += colorKf(1f, 200, 100, 50, 255)
            }
            timelines["strokes.0.gradient"] = customTimeline {
                keyframes +=
                    gradientKf(
                        0f,
                        rgbaValue {
                            r = 0
                            g = 0
                            b = 0
                            a = 255
                        },
                    )
                keyframes +=
                    gradientKf(
                        1f,
                        rgbaValue {
                            r = 100
                            g = 200
                            b = 50
                            a = 255
                        },
                    )
            }
        }

        val initialView = view {
            id = "card"
            name = "ShimmerCard"
            data = viewData {
                container = container { shape = viewShape { rect = box { isMask = false } } }
            }
        }
        val initialStyle = viewStyle {
            nodeStyle = nodeStyle {
                opacity = 1.0f
                backgrounds += background {
                    solid = colorOrVar {
                        color = color {
                            r = 10
                            g = 10
                            b = 10
                            a = 255
                        }
                    }
                }
                stroke = stroke {
                    strokeAlign = StrokeAlign.STROKE_ALIGN_CENTER
                    strokeWeight = strokeWeight { uniform = 1f }
                    strokes += background {
                        linearGradient =
                            Background.LinearGradient.newBuilder()
                                .setStartX(0f)
                                .setStartY(0f)
                                .setEndX(1f)
                                .setEndY(1f)
                                .build()
                    }
                }
                nodeAnimations += ambient
            }
        }
        val initialLayout = layout {
            width = 100f
            height = 40f
            left = 10f
            top = 20f
        }
        val node =
            SquooshResolvedNode(
                view = initialView,
                style = initialStyle,
                layoutId = 42,
                textInfo = null,
                unresolvedNodeId = "card",
                unresolvedName = "ShimmerCard",
                computedLayout = initialLayout,
            )

        val controller = SquooshAmbientController()
        controller.syncTree(node)
        assertThat(controller.tick(1_000_000_000L)).isTrue()
        assertThat(controller.tick(2_000_000_000L)).isTrue()

        val frame = controller.frameFor(42)!!
        val snapshot = controller.applyForDraw(node, frame)
        try {
            assertThat(node.computedLayout?.left).isWithin(1e-4f).of(20f)
            assertThat(node.computedLayout?.width).isWithin(1e-4f).of(120f)
            assertThat(node.overrideLayoutSize).isTrue()
            assertThat(node.style.nodeStyle.opacity).isWithin(1e-4f).of(0.5f)
            assertThat(node.style.nodeStyle.stroke.strokeWeight.uniform).isWithin(1e-4f).of(6f)
            assertThat(node.style.nodeStyle.backgroundsList[0].solid.color.r).isEqualTo(100)
            assertThat(
                    node.style.nodeStyle.stroke.strokesList[0]
                        .linearGradient
                        .colorStopsList[0]
                        .color
                        .color
                        .g
                )
                .isEqualTo(100)
            assertThat(node.view.data.container.shape.shapeCase)
                .isEqualTo(ViewShape.ShapeCase.ROUND_RECT)
            assertThat(node.view.data.container.shape.roundRect.cornerRadiiList[0].num)
                .isWithin(1e-4f)
                .of(14f)
            assertThat(node.view.data.container.shape.roundRect.cornerRadiiList[3].num)
                .isWithin(1e-4f)
                .of(26f)

            // Pivot (60, 20) in updated 120x40 dp box rotates 90 deg and translates +20x.
            val matrix = node.style.nodeStyle.transform.asComposeTransform(density = 1.0f)!!
            val pivotMapped = matrix.map(Offset(60f, 20f))
            assertThat(pivotMapped.x).isWithin(1e-3f).of(80f)
            assertThat(pivotMapped.y).isWithin(1e-3f).of(20f)
        } finally {
            snapshot.restore(node)
        }

        assertThat(node.style).isEqualTo(initialStyle)
        assertThat(node.view).isEqualTo(initialView)
        assertThat(node.computedLayout).isEqualTo(initialLayout)
        assertThat(node.overrideLayoutSize).isFalse()
    }

    @Test
    fun testArcDataRadiansToDegreesAndVisibilityHideShowReset() {
        val arcAmbient = nodeAnimation {
            duration = duration { seconds = 1L }
            repeatType = repeatType { noRepeat = empty {} }
            trigger = Animationspec.AnimationTrigger.ANIMATION_TRIGGER_ON_VISIBLE
            timelines["arcData"] = customTimeline {
                keyframes += customKeyframe {
                    fraction = 0f
                    value = customKeyframeValue {
                        arc = arcDataValue {
                            startingAngle = 0f
                            endingAngle = Math.PI.toFloat() / 2f
                            innerRadius = 0.2f
                        }
                    }
                }
                keyframes += customKeyframe {
                    fraction = 1f
                    value = customKeyframeValue {
                        arc = arcDataValue {
                            startingAngle = Math.PI.toFloat()
                            endingAngle = (2.0 * Math.PI).toFloat()
                            innerRadius = 0.8f
                        }
                    }
                }
            }
        }

        val arcNode =
            SquooshResolvedNode(
                view =
                    view {
                        id = "arc"
                        data = viewData {
                            container = container {
                                shape = viewShape {
                                    arc = vectorArc {
                                        startAngleDegrees = 0f
                                        sweepAngleDegrees = 90f
                                        innerRadius = 0.2f
                                    }
                                }
                            }
                        }
                    },
                style = viewStyle { nodeStyle = nodeStyle { nodeAnimations += arcAmbient } },
                layoutId = 9,
                textInfo = null,
                unresolvedNodeId = "arc",
                unresolvedName = "Arc",
                computedLayout =
                    layout {
                        width = 100f
                        height = 100f
                    },
            )

        val controller = SquooshAmbientController()
        controller.syncTree(arcNode)
        controller.tick(1_000_000_000L)
        controller.tick(1_500_000_000L)
        val midFrame = controller.frameFor(9)!!
        applyAmbientFrameToNode(arcNode, midFrame)
        assertThat(arcNode.view.data.container.shape.arc.startAngleDegrees).isWithin(1e-2f).of(-90f)
        assertThat(arcNode.view.data.container.shape.arc.sweepAngleDegrees)
            .isWithin(1e-2f)
            .of(-135f)
        assertThat(arcNode.view.data.container.shape.arc.innerRadius).isWithin(1e-4f).of(0.5f)

        // Hiding node clears clock; re-showing restarts from progress 0 cleanly.
        controller.syncTree(null)
        assertThat(controller.hasAnyTimelines()).isFalse()
        assertThat(controller.frameFor(9)).isNull()

        controller.syncTree(arcNode)
        controller.tick(10_000_000_000L)
        val resetFrame = controller.frameFor(9)!!
        assertThat(resetFrame.values["arcData"]!!.arc.startingAngle).isWithin(1e-5f).of(0f)
    }

    private fun locateParityVectorsFile(): File {
        val relPath = "crates/dc_squoosh_animation/test_vectors/animation_parity_vectors.json"
        var dir: File? = File(System.getProperty("user.dir") ?: ".").canonicalFile
        while (dir != null) {
            val candidate = File(dir, relPath)
            if (candidate.isFile) return candidate
            dir = dir.parentFile
        }
        error("Could not locate $relPath from working directory ${System.getProperty("user.dir")}")
    }

    @Test
    fun applyAmbientStyle_postMultipliesOverStaticRotationTransform() {
        val baseMatrix = Matrix().apply { rotateZ(90f) }
        val node =
            SquooshResolvedNode(
                view =
                    view {
                        id = "rot-1"
                        data = viewData {
                            container = container {
                                shape = viewShape { rect = box { isMask = false } }
                            }
                        }
                    },
                style =
                    viewStyle {
                        nodeStyle = nodeStyle { transform = baseMatrix.toLayoutTransform() }
                    },
                layoutId = 501,
                textInfo = null,
                unresolvedNodeId = "rot-1",
                unresolvedName = "RotatedBox",
                computedLayout =
                    layout {
                        width = 100f
                        height = 50f
                    },
            )
        val frame =
            EvaluatedAmbientFrame(
                values = mapOf("translateX" to customKeyframeValue { scalar = 20f }),
                pivotX = 0.5f,
                pivotY = 0.5f,
            )
        applyAmbientFrameToNode(node, frame)
        val resultMatrix = node.style.nodeStyle.transform.asComposeTransform(1.0f)!!
        // In Compose Matrix, `pivotLocal.timesAssign(baseMatrix)` computes `baseMatrix *
        // pivotLocal`
        // so `pivotLocal` runs in node-local space first, then `baseMatrix` (90deg rotation) runs,
        // mapping local (0, 0) -> (20, 0) -> (0, 20).
        val mappedOrigin = resultMatrix.map(Offset(0f, 0f))
        assertThat(mappedOrigin.x).isWithin(1e-3f).of(0f)
        assertThat(mappedOrigin.y).isWithin(1e-3f).of(20f)

        // Also verify static translation + local scale around pivot (0.5, 0.5) keeps the pivot
        // fixed
        // at baseMatrix(50, 25) = (150, 25) rather than scaling the base translation to 250.
        val translatedBase = Matrix().apply { translate(100f, 0f, 0f) }
        val scaledNode =
            SquooshResolvedNode(
                view = node.view,
                style =
                    viewStyle {
                        nodeStyle = nodeStyle { transform = translatedBase.toLayoutTransform() }
                    },
                layoutId = 502,
                textInfo = null,
                unresolvedNodeId = "rot-2",
                unresolvedName = "TranslatedBox",
                computedLayout =
                    layout {
                        width = 100f
                        height = 50f
                    },
            )
        applyAmbientFrameToNode(
            scaledNode,
            EvaluatedAmbientFrame(
                values = mapOf("scaleX" to customKeyframeValue { scalar = 2f }),
                pivotX = 0.5f,
                pivotY = 0.5f,
            ),
        )
        val scaledMatrix = scaledNode.style.nodeStyle.transform.asComposeTransform(1.0f)!!
        val mappedPivot = scaledMatrix.map(Offset(50f, 25f))
        assertThat(mappedPivot.x).isWithin(1e-3f).of(150f)
        assertThat(mappedPivot.y).isWithin(1e-3f).of(25f)
    }

    @Test
    fun overflowAndNonFiniteValues_areSanitizedSafely() {
        val maxDur = duration {
            seconds = Long.MAX_VALUE / NANOS_PER_SECOND
            nanos = 999_999_999
        }
        assertThat(maxDur.toNonNegativeNanos()).isEqualTo(Long.MAX_VALUE)

        val nanBezier = easing {
            bezier = bezierCurve {
                p0 = Float.NaN
                p1 = 0f
                p2 = 1f
                p3 = 1f
            }
        }
        assertThat(ProtoEasingEvaluator.evaluate(nanBezier, 0.5f)).isWithin(1e-5f).of(0.5f)
        assertThat(ProtoEasingEvaluator.evaluate(nanBezier, Float.NaN)).isEqualTo(0f)

        val anim = nodeAnimation {
            duration = duration { seconds = 1 }
            repeatType = repeatType { loopForever = empty {} }
            trigger = Animationspec.AnimationTrigger.ANIMATION_TRIGGER_ON_VISIBLE
            pivotX = Float.NaN
            pivotY = Float.POSITIVE_INFINITY
            timelines["opacity"] = customTimeline {
                keyframes += scalarKf(0f, Float.NaN)
                keyframes += scalarKf(1f, 1f)
            }
        }
        val frame = NodeAnimationEvaluator.evaluate(anim, 0L)!!
        assertThat(frame.pivotX).isEqualTo(0.5f)
        assertThat(frame.pivotY).isEqualTo(0.5f)
    }

    @Test
    fun collectAmbientNodes_skipsDisplayNoneAndStaticZeroOpacitySubtrees() {
        val loopAnim = nodeAnimation {
            duration = duration { seconds = 1 }
            repeatType = repeatType { loopForever = empty {} }
            trigger = Animationspec.AnimationTrigger.ANIMATION_TRIGGER_ON_VISIBLE
            timelines["translateX"] = customTimeline {
                keyframes += scalarKf(0f, 0f)
                keyframes += scalarKf(1f, 10f)
            }
        }
        val fadeInAnim = nodeAnimation {
            duration = duration { seconds = 1 }
            repeatType = repeatType { noRepeat = empty {} }
            trigger = Animationspec.AnimationTrigger.ANIMATION_TRIGGER_ON_VISIBLE
            timelines["opacity"] = customTimeline {
                keyframes += scalarKf(0f, 0f)
                keyframes += scalarKf(1f, 1f)
            }
        }

        val hiddenChild = makeBoxNode(2, listOf(loopAnim))
        val displayNoneParent =
            SquooshResolvedNode(
                view = view { id = "hidden-parent" },
                style = viewStyle { nodeStyle = nodeStyle { displayType = Display.DISPLAY_NONE } },
                layoutId = 1,
                textInfo = null,
                unresolvedNodeId = "hidden-parent",
                unresolvedName = "HiddenParent",
                firstChild = hiddenChild,
            )
        val zeroOpacityStatic =
            SquooshResolvedNode(
                view = view { id = "zero-op" },
                style =
                    viewStyle {
                        nodeStyle = nodeStyle {
                            opacity = 0f
                            nodeAnimations += loopAnim
                        }
                    },
                layoutId = 3,
                textInfo = null,
                unresolvedNodeId = "zero-op",
                unresolvedName = "ZeroOpacity",
            )
        val zeroOpacityFadeIn =
            SquooshResolvedNode(
                view = view { id = "fade-in" },
                style =
                    viewStyle {
                        nodeStyle = nodeStyle {
                            opacity = 0f
                            nodeAnimations += fadeInAnim
                        }
                    },
                layoutId = 4,
                textInfo = null,
                unresolvedNodeId = "fade-in",
                unresolvedName = "FadeIn",
            )
        displayNoneParent.nextSibling = zeroOpacityStatic
        zeroOpacityStatic.nextSibling = zeroOpacityFadeIn

        val root =
            SquooshResolvedNode(
                view = view { id = "root" },
                style = viewStyle { nodeStyle = nodeStyle {} },
                layoutId = 0,
                textInfo = null,
                unresolvedNodeId = "root",
                unresolvedName = "Root",
                firstChild = displayNoneParent,
            )

        val controller = SquooshAmbientController()
        controller.syncTree(root)
        controller.tick(0L)
        assertThat(controller.frameFor(2)).isNull()
        assertThat(controller.frameFor(3)).isNull()
        assertThat(controller.frameFor(4)).isNotNull()
    }

    @Test
    fun tick_pausesAndShiftsClockDuringVariantSwap() {
        val anim = nodeAnimation {
            duration = duration { seconds = 1 }
            repeatType = repeatType { loopForever = empty {} }
            trigger = Animationspec.AnimationTrigger.ANIMATION_TRIGGER_ON_VISIBLE
            timelines["translateX"] = customTimeline {
                keyframes += scalarKf(0f, 0f)
                keyframes += scalarKf(1f, 100f)
            }
        }
        val node = makeBoxNode(42, listOf(anim))
        val controller = SquooshAmbientController()
        controller.syncTree(node)

        controller.tick(1_000_000_000L)
        assertThat(controller.frameFor(42)?.values?.get("translateX")?.scalar)
            .isWithin(1e-3f)
            .of(0f)

        controller.tick(1_250_000_000L)
        assertThat(controller.frameFor(42)?.values?.get("translateX")?.scalar)
            .isWithin(1e-3f)
            .of(25f)

        controller.tick(1_300_000_000L, pausedLayoutIds = setOf(42))
        controller.tick(1_600_000_000L, pausedLayoutIds = setOf(42))
        assertThat(controller.frameFor(42)?.values?.get("translateX")?.scalar)
            .isWithin(1e-3f)
            .of(25f)

        controller.tick(1_800_000_000L, pausedLayoutIds = emptySet())
        assertThat(controller.frameFor(42)?.values?.get("translateX")?.scalar)
            .isWithin(1e-3f)
            .of(30f)
    }

    private fun makeBoxNode(id: Int, animation: Animationspec.NodeAnimation): SquooshResolvedNode =
        makeBoxNode(id, listOf(animation))

    private fun makeBoxNode(
        id: Int,
        animations: List<Animationspec.NodeAnimation>,
    ): SquooshResolvedNode =
        SquooshResolvedNode(
            view =
                view {
                    this.id = "node-$id"
                    data = viewData {
                        container = container {
                            shape = viewShape { rect = box { isMask = false } }
                        }
                    }
                },
            style = viewStyle { nodeStyle = nodeStyle { nodeAnimations += animations } },
            layoutId = id,
            textInfo = null,
            unresolvedNodeId = "node-$id",
            unresolvedName = "Box$id",
            computedLayout =
                layout {
                    width = 100f
                    height = 50f
                },
        )

    @Test
    fun applyAmbientStyle_positiveRotationIsCcwInYDownCoordinates() {
        val node =
            SquooshResolvedNode(
                view =
                    view {
                        id = "rot-ccw"
                        data = viewData {
                            container = container {
                                shape = viewShape { rect = box { isMask = false } }
                            }
                        }
                    },
                style = viewStyle { nodeStyle = nodeStyle {} },
                layoutId = 502,
                textInfo = null,
                unresolvedNodeId = "rot-ccw",
                unresolvedName = "RotatedCcwBox",
                computedLayout =
                    layout {
                        width = 100f
                        height = 50f
                    },
            )
        val frame =
            EvaluatedAmbientFrame(
                values = mapOf("rotation" to customKeyframeValue { scalar = 90f }),
                pivotX = 0.5f,
                pivotY = 0.5f,
            )
        applyAmbientFrameToNode(node, frame)
        val matrix = node.style.nodeStyle.transform.asComposeTransform(1.0f)!!
        // Pivot (50, 25) stays fixed; (+50, 0) from pivot rotates CCW to (0, -50) => (50, -25).
        val pivotMapped = matrix.map(Offset(50f, 25f))
        assertThat(pivotMapped.x).isWithin(1e-3f).of(50f)
        assertThat(pivotMapped.y).isWithin(1e-3f).of(25f)
        val rightEdgeMapped = matrix.map(Offset(100f, 25f))
        assertThat(rightEdgeMapped.x).isWithin(1e-3f).of(50f)
        assertThat(rightEdgeMapped.y).isWithin(1e-3f).of(-25f)
    }

    private fun scalarKf(fraction: Float, v: Float) = customKeyframe {
        this.fraction = fraction
        value = customKeyframeValue { scalar = v }
    }

    private fun colorKf(fraction: Float, r: Int, g: Int, b: Int, a: Int) = customKeyframe {
        this.fraction = fraction
        value = customKeyframeValue {
            color = rgbaValue {
                this.r = r
                this.g = g
                this.b = b
                this.a = a
            }
        }
    }

    private fun gradientKf(fraction: Float, stopColor: Animationspec.RgbaValue) = customKeyframe {
        this.fraction = fraction
        value = customKeyframeValue {
            gradient = gradientValue {
                stops += gradientStopValue {
                    position = 0f
                    color = stopColor
                }
            }
        }
    }
}
