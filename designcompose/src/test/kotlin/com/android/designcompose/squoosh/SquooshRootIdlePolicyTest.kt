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

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.InfiniteAnimationPolicy
import androidx.compose.ui.test.junit4.createComposeRule
import com.android.designcompose.definition.element.ViewShapeKt.box
import com.android.designcompose.definition.element.viewShape
import com.android.designcompose.definition.view.ViewDataKt.container
import com.android.designcompose.definition.view.nodeStyle
import com.android.designcompose.definition.view.view
import com.android.designcompose.definition.view.viewData
import com.android.designcompose.definition.view.viewStyle
import com.android.designcompose.layout_interface.layout
import com.google.common.truth.Truth.assertThat
import com.google.protobuf.duration
import com.google.protobuf.empty
import designcompose.definition.animation.Animationspec
import designcompose.definition.animation.customKeyframe
import designcompose.definition.animation.customKeyframeValue
import designcompose.definition.animation.customTimeline
import designcompose.definition.animation.nodeAnimation
import designcompose.definition.animation.repeatType
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.withContext
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class SquooshRootIdlePolicyTest {
    @get:Rule val composeTestRule = createComposeRule()

    @Test
    fun testInfiniteLoopDoesNotHangWaitForIdleAndFiniteAnimationSettles() {
        val controller = SquooshAmbientController()
        val finiteNode =
            makeAmbientNode(
                id = 1,
                animation =
                    nodeAnimation {
                        duration = duration { nanos = 64_000_000 }
                        repeatType = repeatType { noRepeat = empty {} }
                        trigger = Animationspec.AnimationTrigger.ANIMATION_TRIGGER_ON_VISIBLE
                        timelines["opacity"] = customTimeline {
                            keyframes += customKeyframe {
                                fraction = 0f
                                value = customKeyframeValue { scalar = 0f }
                            }
                            keyframes += customKeyframe {
                                fraction = 1f
                                value = customKeyframeValue { scalar = 1f }
                            }
                        }
                    },
            )
        val infiniteNode =
            makeAmbientNode(
                id = 2,
                animation =
                    nodeAnimation {
                        duration = duration { seconds = 1L }
                        repeatType = repeatType { loopForever = empty {} }
                        trigger = Animationspec.AnimationTrigger.ANIMATION_TRIGGER_ON_VISIBLE
                        timelines["rotation"] = customTimeline {
                            keyframes += customKeyframe {
                                fraction = 0f
                                value = customKeyframeValue { scalar = 0f }
                            }
                            keyframes += customKeyframe {
                                fraction = 1f
                                value = customKeyframeValue { scalar = 360f }
                            }
                        }
                    },
            )
        finiteNode.firstChild = infiniteNode
        controller.syncTree(finiteNode)

        var finiteFrameTicks = 0
        var infinitePolicyHits = 0
        val modesObserved = ArrayList<Boolean>()

        // Standard InfiniteAnimationPolicy that cancels infinite operations once only infinite
        // loops remain, mirroring how Compose/Espresso test policies prevent infinite-loop hangs.
        val cancelingInfinitePolicy =
            object : InfiniteAnimationPolicy {
                override suspend fun <R> onInfiniteOperation(block: suspend () -> R): R {
                    infinitePolicyHits++
                    throw CancellationException("Infinite animations gated under test policy")
                }
            }

        composeTestRule.setContent {
            LaunchedEffect(Unit) {
                withContext(cancelingInfinitePolicy) {
                    runSquooshAnimationLoop(
                        hasActiveFinite = { controller.hasActiveFiniteAnimations() },
                        hasActiveInfinite = { controller.hasActiveInfiniteAnimations() },
                        onModeChanged = { isInfiniteOnly -> modesObserved.add(isInfiniteOnly) },
                    ) { frameTimeNanos ->
                        finiteFrameTicks++
                        controller.tick(frameTimeNanos)
                    }
                }
            }
        }

        // waitForIdle() completes without hanging; finite animation ran to completion via
        // withFrameNanos, and only after settling did the loop switch to
        // withInfiniteAnimationFrameNanos.
        composeTestRule.waitForIdle()

        assertThat(finiteFrameTicks).isGreaterThan(0)
        assertThat(controller.hasActiveFiniteAnimations()).isFalse()
        assertThat(controller.frameFor(1)?.values?.get("opacity")?.scalar).isWithin(1e-4f).of(1.0f)
        assertThat(controller.hasActiveInfiniteAnimations()).isTrue()
        assertThat(infinitePolicyHits).isEqualTo(1)
        assertThat(modesObserved.first()).isFalse()
        assertThat(modesObserved.last()).isTrue()
    }

    @Test
    fun testDefaultComposeWaitForIdleCompletesWhenOnlyInfiniteLoopIsActive() {
        val controller = SquooshAmbientController()
        val infiniteNode =
            makeAmbientNode(
                id = 3,
                animation =
                    nodeAnimation {
                        duration = duration { seconds = 1L }
                        repeatType = repeatType { loopForever = empty {} }
                        trigger = Animationspec.AnimationTrigger.ANIMATION_TRIGGER_ON_VISIBLE
                        timelines["rotation"] = customTimeline {
                            keyframes += customKeyframe {
                                fraction = 0f
                                value = customKeyframeValue { scalar = 0f }
                            }
                            keyframes += customKeyframe {
                                fraction = 1f
                                value = customKeyframeValue { scalar = 360f }
                            }
                        }
                    },
            )
        controller.syncTree(infiniteNode)

        var lastModeInfiniteOnly = false
        var ticks = 0
        composeTestRule.setContent {
            LaunchedEffect(Unit) {
                runSquooshAnimationLoop(
                    hasActiveFinite = { controller.hasActiveFiniteAnimations() },
                    hasActiveInfinite = { controller.hasActiveInfiniteAnimations() },
                    onModeChanged = { lastModeInfiniteOnly = it },
                ) { frameTimeNanos ->
                    ticks++
                    controller.tick(frameTimeNanos)
                }
            }
        }

        // Even without a custom InfiniteAnimationPolicy, waitForIdle() must not hang on
        // withInfiniteAnimationFrameNanos when frame state is only read in draw phase.
        composeTestRule.waitForIdle()
        assertThat(lastModeInfiniteOnly).isTrue()
        assertThat(ticks).isAtLeast(0)
    }

    @Test
    fun testLocalAnimatorDurationScaleOverrideSeamWorksInComposition() {
        val controller = SquooshAmbientController()
        val finiteNode =
            makeAmbientNode(
                id = 4,
                animation =
                    nodeAnimation {
                        duration = duration { seconds = 1L }
                        repeatType = repeatType { noRepeat = empty {} }
                        trigger = Animationspec.AnimationTrigger.ANIMATION_TRIGGER_ON_VISIBLE
                        timelines["opacity"] = customTimeline {
                            keyframes += customKeyframe {
                                fraction = 0f
                                value = customKeyframeValue { scalar = 0f }
                            }
                            keyframes += customKeyframe {
                                fraction = 1f
                                value = customKeyframeValue { scalar = 1f }
                            }
                        }
                    },
            )
        var observedScale = -1f
        composeTestRule.setContent {
            CompositionLocalProvider(LocalAnimatorDurationScaleOverride provides 0f) {
                val scale = rememberAnimatorDurationScale()
                observedScale = scale
                remember(scale) { controller.syncTree(finiteNode, scale) }
            }
        }
        composeTestRule.waitForIdle()

        assertThat(observedScale).isEqualTo(0f)
        assertThat(controller.hasActiveAnimations()).isFalse()
        assertThat(controller.frameFor(4)?.values?.get("opacity")?.scalar).isWithin(1e-4f).of(1.0f)
    }

    private fun makeAmbientNode(
        id: Int,
        animation: Animationspec.NodeAnimation,
    ): SquooshResolvedNode =
        SquooshResolvedNode(
            view =
                view {
                    this.id = "idle-node-$id"
                    data = viewData {
                        container = container {
                            shape = viewShape { rect = box { isMask = false } }
                        }
                    }
                },
            style = viewStyle { nodeStyle = nodeStyle { nodeAnimations += animation } },
            layoutId = id,
            textInfo = null,
            unresolvedNodeId = "idle-node-$id",
            unresolvedName = "IdleNode$id",
            computedLayout =
                layout {
                    width = 100f
                    height = 50f
                },
        )
}
