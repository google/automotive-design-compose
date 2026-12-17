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

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.AnimationSpec
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshots.Snapshot
import com.android.designcompose.VariableState

/**
 * Manages animated transitions between [VariableState] snapshots for a [SquooshRoot] instance.
 *
 * Paint-only transitions (fills, strokes, shadows, corner radii, plain text colors/shadows, and
 * styled text colors) read [currentRenderState] inside `Modifier.drawWithContent` so Compose
 * invalidates only the draw phase with zero recomposition. When a transition also changes
 * layout-affecting text variables (`fontSize` or `fontWeight`), [animatesLayout] becomes `true` for
 * the duration of the transition so composition and native layout update smoothly each frame.
 */
internal fun effectiveVariableTransitionSpec(
    spec: AnimationSpec<Float>?,
    animatorDurationScale: Float,
): AnimationSpec<Float>? = if (animatorDurationScale <= 0f) null else spec

internal class SquooshVariableTransitionState(initialState: VariableState) {
    var committedState: VariableState = initialState
    var activeFromState: VariableState? = null
    var activeToState: VariableState? = null
    val progress = Animatable(1f)
    var transitionId: Int = 0
    var startedTransitionId: Int = 0
    var currentSpec: AnimationSpec<Float>? = null
    var animatesLayout: Boolean by mutableStateOf(false)

    private var lastLayoutTextBindings: List<LayoutTextVarBinding> = emptyList()

    // Cache the last synthesized render state to avoid per-call allocations and keep reference
    // identity stable across composition + draw reads at the same frame progress.
    private var cachedTransitionId: Int = -1
    private var cachedProgress: Float = Float.NaN
    private var cachedFromState: VariableState? = null
    private var cachedToState: VariableState? = null
    private var cachedRenderState: VariableState? = null

    fun updateTarget(target: VariableState, spec: AnimationSpec<Float>?) {
        currentSpec = spec
        if (spec == null) {
            if (activeFromState != null || activeToState != null) {
                transitionId++
            }
            committedState = target
            activeFromState = null
            activeToState = null
            startedTransitionId = transitionId
            if (animatesLayout) {
                animatesLayout = false
            }
            clearRenderCache()
            return
        }

        val currentTarget = activeToState ?: committedState
        if (target.hasSameVariables(currentTarget)) return

        val existingFrom = activeFromState
        val existingTo = activeToState
        // Read progress without recording a Compose read observation so mid-flight retargeting
        // inside composition does not subscribe SquooshRoot to per-frame progress updates.
        val currentProgress =
            if (startedTransitionId == transitionId) {
                Snapshot.withoutReadObservation { progress.value }
            } else {
                0f
            }

        val nextFrom =
            if (existingFrom != null && existingTo != null) {
                when {
                    currentProgress == 0f || currentProgress == Float.NEGATIVE_INFINITY ->
                        existingFrom
                    currentProgress.isNaN() ||
                        currentProgress == 1f ||
                        currentProgress == Float.POSITIVE_INFINITY -> existingTo
                    else -> existingTo.withTransition(existingFrom, currentProgress)
                }
            } else {
                currentTarget
            }

        // If a pending (unstarted) transition reverses immediately back to the exact starting
        // snapshot before the animation begins, settle directly without scheduling a no-op run.
        if (nextFrom.transition == null && target.hasSameVariables(nextFrom)) {
            committedState = target
            activeFromState = null
            activeToState = null
            transitionId++
            startedTransitionId = transitionId
            if (animatesLayout) {
                animatesLayout = false
            }
            clearRenderCache()
            return
        }

        activeFromState = nextFrom
        activeToState = target
        transitionId++
        clearRenderCache()

        val shouldAnimateLayout =
            hasChangedLayoutTextVariables(lastLayoutTextBindings, nextFrom, target)
        if (animatesLayout != shouldAnimateLayout) {
            animatesLayout = shouldAnimateLayout
        }
    }

    fun updateLayoutTextBindings(bindings: List<LayoutTextVarBinding>) {
        if (bindings.isEmpty() && lastLayoutTextBindings.isEmpty()) return
        lastLayoutTextBindings = bindings
        val from = activeFromState
        val to = activeToState
        if (from != null && to != null && !animatesLayout) {
            if (hasChangedLayoutTextVariables(bindings, from, to)) {
                animatesLayout = true
            }
        }
    }

    fun currentRenderState(): VariableState {
        val from = activeFromState
        val to = activeToState
        // Always read progress.value so drawWithContent (or composition when animatesLayout is
        // true) subscribes to animation frame updates.
        val rawProgress = progress.value
        if (from == null || to == null) return to ?: committedState
        val effectiveProgress = if (startedTransitionId == transitionId) rawProgress else 0f
        val cached = cachedRenderState
        if (
            cached != null &&
                cachedTransitionId == transitionId &&
                cachedProgress == effectiveProgress &&
                cachedFromState === from &&
                cachedToState === to
        ) {
            return cached
        }
        val state = to.withTransition(from, effectiveProgress)
        cachedTransitionId = transitionId
        cachedProgress = effectiveProgress
        cachedFromState = from
        cachedToState = to
        cachedRenderState = state
        return state
    }

    suspend fun runTransition(tid: Int) {
        val spec = currentSpec
        if (tid <= 0 || tid != transitionId || spec == null || activeToState == null) return
        progress.snapTo(0f)
        startedTransitionId = tid
        clearRenderCache()
        progress.animateTo(1f, animationSpec = spec)
        if (transitionId == tid) {
            activeToState?.let { committedState = it }
            activeFromState = null
            activeToState = null
            if (animatesLayout) {
                animatesLayout = false
            }
            clearRenderCache()
        }
    }

    private fun clearRenderCache() {
        cachedRenderState = null
        cachedTransitionId = -1
        cachedProgress = Float.NaN
        cachedFromState = null
        cachedToState = null
    }
}
