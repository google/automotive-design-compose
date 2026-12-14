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

import android.content.Context
import androidx.compose.animation.core.FloatSpringSpec
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.TargetBasedAnimation
import androidx.compose.animation.core.VectorConverter
import androidx.compose.animation.core.tween
import androidx.compose.ui.text.font.createFontFamilyResolver
import androidx.compose.ui.unit.Density
import androidx.test.core.app.ApplicationProvider
import com.android.designcompose.CustomizationContext
import com.android.designcompose.DocContent
import com.android.designcompose.InteractionState
import com.android.designcompose.KeyEventTracker
import com.android.designcompose.VariableState
import com.android.designcompose.common.DesignDocId
import com.android.designcompose.common.GenericDocContent
import com.android.designcompose.common.MIN_IMPORTER_RESOLVED_OVERRIDE_DC_VERSION
import com.android.designcompose.common.VariantPropertyMap
import com.android.designcompose.definition.DesignComposeDefinition
import com.android.designcompose.definition.DesignComposeDefinitionHeader
import com.android.designcompose.definition.interaction.Action
import com.android.designcompose.definition.interaction.EasingKt.bezier
import com.android.designcompose.definition.interaction.Reaction
import com.android.designcompose.definition.interaction.TransitionKt.smartAnimate
import com.android.designcompose.definition.interaction.easing
import com.android.designcompose.definition.interaction.transition
import com.android.designcompose.definition.view.View
import com.android.designcompose.definition.view.componentInfo
import com.android.designcompose.definition.view.componentOverrides
import com.android.designcompose.definition.view.nodeStyle
import com.android.designcompose.definition.view.view
import com.android.designcompose.definition.view.viewStyle
import com.android.designcompose.setVariantProperties
import com.google.common.truth.Truth.assertThat
import com.google.protobuf.ByteString
import com.google.protobuf.duration
import com.google.protobuf.empty
import designcompose.definition.animation.Animationspec
import designcompose.definition.animation.animationMatrix
import designcompose.definition.animation.animationOverride
import designcompose.definition.animation.animationSpec
import designcompose.definition.animation.animations
import designcompose.definition.animation.easing as animEasing
import designcompose.definition.animation.keyFrame
import designcompose.definition.animation.keyFrameAnimation
import designcompose.definition.animation.repeatType
import designcompose.definition.animation.smoothAnimation
import designcompose.definition.animation.springCurve
import designcompose.definition.animation.stopType
import designcompose.definition.animation.transitionSpec
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class SquooshVariantTransitionMatrixTest {
    @Test
    fun testVariantTransitionPrecedenceCascade() {
        val instanceView = variantView("inst", "State=A, Mode=Eco")
        val toView = variantView("toId", "Mode=Sport, State=C")
        val fromView =
            variantView(
                id = "fromId",
                name = "Mode=Normal, State=B",
                reactions = listOf(changeToReaction(destinationId = "toId", durationSecs = 0.7f)),
            )

        // 1. customVariantTransition wins over everything.
        val customCbTransition = SmartAnimateTransition(FloatSpringSpec(), delayMillis = 42)
        val fromCb =
            VariantTransitionResolver.resolve(
                instanceView =
                    instanceViewWithOverride(animationOverride { disableAnimations = empty {} }),
                instanceOverrideStyle = null,
                fromView = fromView,
                toView = toView,
                customVariantTransition = { customCbTransition },
            )
        assertThat(fromCb).isInstanceOf(ResolvedVariantTransition.Animate::class.java)
        assertThat((fromCb as ResolvedVariantTransition.Animate).transition.delayMillis())
            .isEqualTo(42)

        // 2. DisableAnimations produces Instant even if lower tiers have reactions/matrix.
        val disabled =
            VariantTransitionResolver.resolve(
                instanceView =
                    instanceViewWithOverride(animationOverride { disableAnimations = empty {} }),
                instanceOverrideStyle = null,
                fromView = fromView,
                toView = toView,
                customVariantTransition = null,
            )
        assertThat(disabled).isEqualTo(ResolvedVariantTransition.Instant)

        // 3. Explicit Tier-1 NoOverride in instanceOverrideStyle blocks lower AnimationOverride and
        //    falls back to REST on legacy (< v29) documents.
        val noOverride =
            VariantTransitionResolver.resolve(
                instanceView = instanceView,
                instanceOverrideStyle =
                    viewStyle {
                        nodeStyle = nodeStyle {
                            animationOverride = animationOverride { noOverride = empty {} }
                        }
                    },
                fromView = fromView,
                toView = toView.withOverride(animationOverride { disableAnimations = empty {} }),
                customVariantTransition = null,
                dcVersion = MIN_IMPORTER_RESOLVED_OVERRIDE_DC_VERSION - 1,
            )
        assertThat(noOverride).isInstanceOf(ResolvedVariantTransition.Animate::class.java)
        val restVectorized =
            (noOverride as ResolvedVariantTransition.Animate)
                .transition
                .animationSpec()
                .vectorize(Float.VectorConverter)
        assertThat(
                restVectorized.getDurationNanos(
                    Float.VectorConverter.convertToVector(0f),
                    Float.VectorConverter.convertToVector(1f),
                    Float.VectorConverter.convertToVector(0f),
                )
            )
            .isEqualTo(700_000_000L)

        // 4. Missing override & reaction falls back to DEFAULT_TRANSITION.
        val defaultResolved =
            VariantTransitionResolver.resolve(
                instanceView = instanceView,
                instanceOverrideStyle = null,
                fromView = variantView("plainFrom", "State=X"),
                toView = toView,
                customVariantTransition = null,
            )
        assertThat((defaultResolved as ResolvedVariantTransition.Animate).transition)
            .isEqualTo(DEFAULT_TRANSITION)
    }

    @Test
    fun testV29SkipsLegacyRestFallbackWhileV28UsesIt() {
        val toView = variantView("toId", "State=B")
        val fromViewWithRest =
            variantView(
                id = "fromId",
                name = "State=A",
                reactions = listOf(changeToReaction(destinationId = "toId", durationSecs = 0.7f)),
            )
        val plainInstance = variantView("inst", "State=A")

        // v29+: runtime skips legacy REST reaction fallback so IVI matches HAR precedence
        // (App Callback > Importer-Resolved Override > Engine Default).
        val v29Resolved =
            VariantTransitionResolver.resolve(
                instanceView = plainInstance,
                instanceOverrideStyle = null,
                fromView = fromViewWithRest,
                toView = toView,
                customVariantTransition = null,
                dcVersion = MIN_IMPORTER_RESOLVED_OVERRIDE_DC_VERSION,
            )
        assertThat((v29Resolved as ResolvedVariantTransition.Animate).transition)
            .isEqualTo(DEFAULT_TRANSITION)

        // Legacy v28: runtime still falls back to REST reaction when no AnimationOverride is set.
        val v28Resolved =
            VariantTransitionResolver.resolve(
                instanceView = plainInstance,
                instanceOverrideStyle = null,
                fromView = fromViewWithRest,
                toView = toView,
                customVariantTransition = null,
                dcVersion = MIN_IMPORTER_RESOLVED_OVERRIDE_DC_VERSION - 1,
            )
        val v28Vec =
            (v28Resolved as ResolvedVariantTransition.Animate)
                .transition
                .animationSpec()
                .vectorize(Float.VectorConverter)
        assertThat(
                v28Vec.getDurationNanos(
                    Float.VectorConverter.convertToVector(0f),
                    Float.VectorConverter.convertToVector(1f),
                    Float.VectorConverter.convertToVector(0f),
                )
            )
            .isEqualTo(700_000_000L)
    }

    @Test
    fun testMatrixWildcardPriorityFromViewNameFallbackAndBToCRestFallback() {
        val matrixOverride = animationOverride {
            matrix = animationMatrix {
                transitions += transitionSpec {
                    sourceVariant = "*"
                    targetVariant = "*"
                    spec = delayedLinearSpec(100_000_000L)
                }
                transitions += transitionSpec {
                    sourceVariant = "State=B, Mode=Normal"
                    targetVariant = "*"
                    spec = delayedLinearSpec(200_000_000L)
                }
                transitions += transitionSpec {
                    sourceVariant = "*"
                    targetVariant = "State=C, Mode=Sport"
                    spec = delayedLinearSpec(300_000_000L)
                }
                transitions += transitionSpec {
                    sourceVariant = "State=B, Mode=Normal"
                    targetVariant = "State=C, Mode=Sport"
                    spec = delayedLinearSpec(450_000_000L)
                }
            }
        }

        val inst = instanceViewWithOverride(matrixOverride)
        // Reordered keys + empty componentInfo.name falling back to view.name.
        val fromB = view {
            id = "idB"
            name = "Mode=Normal, State=B"
        }
        val toC = variantView("idC", "Mode=Sport, State=C")
        val exactMatch =
            VariantTransitionResolver.resolve(
                inst,
                null,
                fromB,
                toC,
                customVariantTransition = null,
            )
        assertThat((exactMatch as ResolvedVariantTransition.Animate).transition.delayMillis())
            .isEqualTo(450)

        val fromOther = variantView("idA", "State=A, Mode=Eco")
        val wildcardFromMatch = VariantTransitionResolver.resolve(inst, null, fromOther, toC, null)
        assertThat(
                (wildcardFromMatch as ResolvedVariantTransition.Animate).transition.delayMillis()
            )
            .isEqualTo(300)

        // Unmatched B -> C falls through sparse matrix to REST reaction on fromB.
        val sparseMatrixInst =
            instanceViewWithOverride(
                animationOverride {
                    matrix = animationMatrix {
                        transitions += transitionSpec {
                            sourceVariant = "State=A"
                            targetVariant = "State=B"
                            spec = delayedLinearSpec(111_000_000L)
                        }
                    }
                }
            )
        val fromBWithReaction =
            variantView(
                id = "idB",
                name = "State=B",
                reactions = listOf(changeToReaction("idC", durationSecs = 0.5f)),
            )
        val fallbackToRestLegacy =
            VariantTransitionResolver.resolve(
                sparseMatrixInst,
                null,
                fromBWithReaction,
                variantView("idC", "State=C"),
                null,
                dcVersion = MIN_IMPORTER_RESOLVED_OVERRIDE_DC_VERSION - 1,
            )
        val vec =
            (fallbackToRestLegacy as ResolvedVariantTransition.Animate)
                .transition
                .animationSpec()
                .vectorize(Float.VectorConverter)
        assertThat(
                vec.getDurationNanos(
                    Float.VectorConverter.convertToVector(0f),
                    Float.VectorConverter.convertToVector(1f),
                    Float.VectorConverter.convertToVector(0f),
                )
            )
            .isEqualTo(500_000_000L)

        val fallbackV29 =
            VariantTransitionResolver.resolve(
                sparseMatrixInst,
                null,
                fromBWithReaction,
                variantView("idC", "State=C"),
                null,
                dcVersion = MIN_IMPORTER_RESOLVED_OVERRIDE_DC_VERSION,
            )
        assertThat((fallbackV29 as ResolvedVariantTransition.Animate).transition)
            .isEqualTo(DEFAULT_TRANSITION)
    }

    @Test
    fun testSelectVariantRespectsCustomTransitionOverDisableAnimations() {
        val vt = SquooshVariantTransition()
        val inst = instanceViewWithOverride(animationOverride { disableAnimations = empty {} })
        val vA = variantView("vA", "State=A")
        val vB = variantView("vB", "State=B")

        // Render 1 (initial): establish State=A.
        vt.treeBuildPhase = TreeBuildPhase.BasePhase
        assertThat(vt.selectVariant(inst.id, "State=A", inst.style.nodeStyle.animationOverride))
            .isEqualTo("State=A")
        vt.afterRenderPhases()

        // Without customVariantTransition, DisableAnimations skips transition phase immediately.
        vt.treeBuildPhase = TreeBuildPhase.BasePhase
        assertThat(
                vt.selectVariant(
                    inst.id,
                    "State=B",
                    inst.style.nodeStyle.animationOverride,
                    hasCustomVariantTransition = false,
                )
            )
            .isEqualTo("State=B")
        assertThat(vt.needsTransitionPhase()).isFalse()
        vt.afterRenderPhases()

        // With customVariantTransition registered, DisableAnimations does NOT suppress Tier 1
        // callback.
        vt.treeBuildPhase = TreeBuildPhase.BasePhase
        assertThat(
                vt.selectVariant(
                    inst.id,
                    "State=A",
                    inst.style.nodeStyle.animationOverride,
                    hasCustomVariantTransition = true,
                )
            )
            .isEqualTo("State=B")
        vt.selectedVariant(
            inst,
            vB,
            { SmartAnimateTransition(FloatSpringSpec(), delayMillis = 77) },
        )
        assertThat(vt.needsTransitionPhase()).isTrue()
        vt.treeBuildPhase = TreeBuildPhase.TransitionTargetPhase
        assertThat(
                vt.selectVariant(
                    inst.id,
                    "State=A",
                    inst.style.nodeStyle.animationOverride,
                    hasCustomVariantTransition = true,
                )
            )
            .isEqualTo("State=A")
        vt.selectedVariant(
            inst,
            vA,
            { SmartAnimateTransition(FloatSpringSpec(), delayMillis = 77) },
        )
        assertThat(vt.transitions[inst.id]?.transition?.delayMillis()).isEqualTo(77)
    }

    @Test
    fun testLargeDelayOverflowFreeAndNoDoubleSubtractionInSquooshAnimationControl() {
        // 3000 ms delay > 2147 ms Int overflow threshold, 250 ms linear duration.
        val transition = ProtoAnimationSpecTransition(delayedLinearSpec(3_000_000_000L))
        val targetNode =
            SquooshResolvedNode(
                view = view { id = "fade" },
                style = viewStyle { nodeStyle = nodeStyle { opacity = 1.0f } },
                layoutId = 1,
                textInfo = null,
                unresolvedNodeId = "fade",
                unresolvedName = "Fade",
            )
        val item = SquooshAnimatedFadeIn(targetNode, transition)
        val control =
            SquooshAnimationControl(
                items = listOf(item),
                animation =
                    TargetBasedAnimation(transition.animationSpec(), Float.VectorConverter, 0f, 1f),
                parentDelayMillis = transition.delayMillis(),
            )

        // At 2.5s (< 3.0s delay): holds at initial 0f without mid-delay jump.
        control.updateValuesFromNanos(2_500_000_000L)
        control.apply()
        assertThat(targetNode.style.nodeStyle.opacity).isEqualTo(0f)

        // At 3.125s (halfway through 250ms curve after 3.0s delay): opacity is 0.5f, never snapped
        // back.
        control.updateValuesFromNanos(3_125_000_000L)
        control.apply()
        assertThat(targetNode.style.nodeStyle.opacity).isWithin(1e-4f).of(0.5f)
        assertThat(control.isFinishedFromNanos(3_125_000_000L)).isFalse()

        // At 3.3s (after 3.25s end): finished and holds at 1.0f.
        control.updateValuesFromNanos(3_300_000_000L)
        control.apply()
        assertThat(targetNode.style.nodeStyle.opacity).isEqualTo(1.0f)
        assertThat(control.isFinishedFromNanos(3_300_000_000L)).isTrue()
    }

    @Test
    fun testStopTypeInterruptionPropagatesIntoAnimatedItemControl() {
        assertThat(resolveInterruptedInitialValue(0.4f, null)).isWithin(1e-6f).of(0.6f)
        assertThat(resolveInterruptedInitialValue(0.4f, stopType { resetToStart = empty {} }))
            .isEqualTo(0.0f)
        assertThat(resolveInterruptedInitialValue(0.4f, stopType { complete = empty {} }))
            .isEqualTo(1.0f)
        assertThat(resolveInterruptedInitialValue(0.4f, stopType { completeWithProgress = 0.75f }))
            .isWithin(1e-6f)
            .of(0.75f)

        val transition = ProtoAnimationSpecTransition(delayedLinearSpec(0L))
        val targetNode =
            SquooshResolvedNode(
                view = view { id = "stop" },
                style = viewStyle { nodeStyle = nodeStyle { opacity = 1.0f } },
                layoutId = 2,
                textInfo = null,
                unresolvedNodeId = "stop",
                unresolvedName = "Stop",
            )
        val item = SquooshAnimatedFadeIn(targetNode, transition)
        val startProgress =
            resolveInterruptedInitialValue(0.4f, stopType { completeWithProgress = 0.75f })
        val control =
            SquooshAnimationControl(
                items = listOf(item),
                animation =
                    TargetBasedAnimation(
                        transition.animationSpec(),
                        Float.VectorConverter,
                        startProgress,
                        1f,
                    ),
            )
        control.setInitialValue(startProgress)

        // At t = 0: item starts at 0.75f instead of hardcoded 0f.
        control.updateValuesFromNanos(0L)
        control.apply()
        assertThat(targetNode.style.nodeStyle.opacity).isWithin(1e-4f).of(0.75f)

        // Halfway through 250ms curve -> 0.875f.
        control.updateValuesFromNanos(125_000_000L)
        control.apply()
        assertThat(targetNode.style.nodeStyle.opacity).isWithin(1e-4f).of(0.875f)
    }

    @Test
    fun testPropagatedInstanceStyleDoesNotShadowTargetEntryOrDisableAnimations() {
        val propagatedDisableInstance =
            instanceViewWithOverride(animationOverride { disableAnimations = empty {} })
        val entryMatrix = animationOverride {
            matrix = animationMatrix {
                transitions += transitionSpec {
                    sourceVariant = "*"
                    targetVariant = "State=B"
                    spec = delayedLinearSpec(320_000_000L)
                }
            }
        }
        val fromA =
            variantView("idA", "State=A")
                .withOverride(animationOverride { disableAnimations = empty {} })
        val toBWithEntry = variantView("idB", "State=B").withOverride(entryMatrix)

        // Propagated DisableAnimations on instanceView.style (with instanceOverrideStyle = null)
        // must NOT shadow toView's Entry (*->V) animation override.
        val entryResolved =
            VariantTransitionResolver.resolve(
                instanceView = propagatedDisableInstance,
                instanceOverrideStyle = null,
                fromView = fromA,
                toView = toBWithEntry,
                customVariantTransition = null,
                dcVersion = MIN_IMPORTER_RESOLVED_OVERRIDE_DC_VERSION,
            )
        assertThat(entryResolved).isInstanceOf(ResolvedVariantTransition.Animate::class.java)
        assertThat((entryResolved as ResolvedVariantTransition.Animate).transition.delayMillis())
            .isEqualTo(320)

        // Propagated Custom override on instanceView.style must NOT shadow DisableAnimations on
        // toView.style.
        val propagatedCustomInstance =
            instanceViewWithOverride(animationOverride { custom = delayedLinearSpec(150_000_000L) })
        val toBDisabled =
            variantView("idB", "State=B")
                .withOverride(animationOverride { disableAnimations = empty {} })
        val disabledByTarget =
            VariantTransitionResolver.resolve(
                instanceView = propagatedCustomInstance,
                instanceOverrideStyle = null,
                fromView = variantView("idA", "State=A"),
                toView = toBDisabled,
                customVariantTransition = null,
                dcVersion = MIN_IMPORTER_RESOLVED_OVERRIDE_DC_VERSION,
            )
        assertThat(disabledByTarget).isEqualTo(ResolvedVariantTransition.Instant)

        // Tier-1 instanceOverrideStyle DOES take precedence over toView.style.
        val tier1DisabledStyle = viewStyle {
            nodeStyle = nodeStyle {
                animationOverride = animationOverride { disableAnimations = empty {} }
            }
        }
        val disabledByTier1 =
            VariantTransitionResolver.resolve(
                instanceView = propagatedCustomInstance,
                instanceOverrideStyle = tier1DisabledStyle,
                fromView = fromA,
                toView = toBWithEntry,
                customVariantTransition = null,
                dcVersion = MIN_IMPORTER_RESOLVED_OVERRIDE_DC_VERSION,
            )
        assertThat(disabledByTier1).isEqualTo(ResolvedVariantTransition.Instant)
    }

    @Test
    fun testSquooshTreeBuilderPropagatedDisableVsEntryAndTier1NameKeyedOverride() {
        val context = ApplicationProvider.getApplicationContext<Context>()
        val density = Density(1f)
        val fontResolver = createFontFamilyResolver(context)
        val compSetName = "PillSet"

        val variantA = view {
            uniqueId = 10
            id = "varA"
            name = "State=A"
            componentInfo = componentInfo {
                id = "varA"
                name = "State=A"
                componentSetName = compSetName
            }
            style = viewStyle {
                nodeStyle = nodeStyle {
                    animationOverride = animationOverride { disableAnimations = empty {} }
                }
            }
        }
        val variantB = view {
            uniqueId = 11
            id = "varB"
            name = "State=B"
            componentInfo = componentInfo {
                id = "varB"
                name = "State=B"
                componentSetName = compSetName
            }
            style = viewStyle {
                nodeStyle = nodeStyle {
                    animationOverride = animationOverride {
                        matrix = animationMatrix {
                            transitions += transitionSpec {
                                sourceVariant = "*"
                                targetVariant = "State=B"
                                spec = delayedLinearSpec(275_000_000L)
                            }
                        }
                    }
                }
            }
        }

        val variantViewMap =
            hashMapOf(compSetName to hashMapOf("State=A" to variantA, "State=B" to variantB))
        val variantPropertyMap =
            VariantPropertyMap().apply {
                addProperty(compSetName, "State", "A")
                addProperty(compSetName, "State", "B")
            }
        val header =
            DesignComposeDefinitionHeader.newBuilder()
                .setDcVersion(MIN_IMPORTER_RESOLVED_OVERRIDE_DC_VERSION)
                .build()
        val doc =
            DocContent(
                GenericDocContent(
                    DesignDocId("dummy"),
                    header,
                    DesignComposeDefinition.getDefaultInstance(),
                    variantViewMap,
                    variantPropertyMap,
                    HashMap(),
                    ByteString.EMPTY,
                ),
                null,
            )

        // Case 1: Placed instance has propagated DisableAnimations from State=A on
        // viewFromTree.style
        // and no Tier-1 override in overridesTable. Switching A -> B must still trigger B's Entry
        // transition instead of being suppressed by viewFromTree.style in selectVariant.
        val propagatedInstance = view {
            uniqueId = 12
            id = "inst1"
            name = "#Pill"
            componentInfo = componentInfo {
                id = "varA"
                name = "State=A"
                componentSetName = compSetName
            }
            style = viewStyle {
                nodeStyle = nodeStyle {
                    animationOverride = animationOverride { disableAnimations = empty {} }
                }
            }
        }

        val vt = SquooshVariantTransition()
        val customizations = CustomizationContext()
        customizations.setVariantProperties(hashMapOf("State" to "A"))
        val interactionState = InteractionState()
        val keyTracker = KeyEventTracker()
        val layoutIdAllocator = SquooshLayoutIdAllocator()
        val textMeasureCache = TextMeasureCache()

        fun runPass(phase: TreeBuildPhase) {
            vt.treeBuildPhase = phase
            resolveVariantsRecursively(
                viewFromTree = propagatedInstance,
                document = doc,
                customizations = customizations,
                variantTransition = vt,
                interactionState = interactionState,
                keyTracker = keyTracker,
                parentComponents = null,
                density = density,
                fontResolver = fontResolver,
                composableList = ComposableList(),
                layoutIdAllocator = layoutIdAllocator,
                isRoot = true,
                variableState = VariableState(),
                appContext = context,
                customVariantTransition = null,
                textMeasureCache = textMeasureCache,
                textHash = HashSet(),
            )
            layoutIdAllocator.removalNodes()
        }

        runPass(TreeBuildPhase.BasePhase)
        vt.afterRenderPhases()

        customizations.setVariantProperties(hashMapOf("State" to "B"))
        runPass(TreeBuildPhase.BasePhase)
        assertThat(vt.needsTransitionPhase()).isTrue()

        runPass(TreeBuildPhase.TransitionTargetPhase)
        assertThat(vt.transitions["inst1"]?.transition?.delayMillis()).isEqualTo(275)
        vt.afterRenderPhases()

        // Case 2: Tier-1 override keyed under componentInfo.name ("State=A", as emitted by
        // dc_figma_import) is resolved by SquooshTreeBuilder and suppresses B's Entry transition.
        val tier1DisabledInstance = view {
            uniqueId = 13
            id = "inst2"
            name = "#PillTier1"
            componentInfo = componentInfo {
                id = "varA"
                name = "State=A"
                componentSetName = compSetName
                overridesTable.put(
                    "State=A",
                    componentOverrides {
                        style = viewStyle {
                            nodeStyle = nodeStyle {
                                animationOverride = animationOverride {
                                    disableAnimations = empty {}
                                }
                            }
                        }
                    },
                )
            }
        }

        val vtTier1 = SquooshVariantTransition()
        val custTier1 = CustomizationContext()
        custTier1.setVariantProperties(hashMapOf("State" to "A"))
        fun runTier1Pass(phase: TreeBuildPhase) {
            vtTier1.treeBuildPhase = phase
            resolveVariantsRecursively(
                viewFromTree = tier1DisabledInstance,
                document = doc,
                customizations = custTier1,
                variantTransition = vtTier1,
                interactionState = interactionState,
                keyTracker = keyTracker,
                parentComponents = null,
                density = density,
                fontResolver = fontResolver,
                composableList = ComposableList(),
                layoutIdAllocator = layoutIdAllocator,
                isRoot = true,
                variableState = VariableState(),
                appContext = context,
                customVariantTransition = null,
                textMeasureCache = textMeasureCache,
                textHash = HashSet(),
            )
            layoutIdAllocator.removalNodes()
        }

        runTier1Pass(TreeBuildPhase.BasePhase)
        vtTier1.afterRenderPhases()

        custTier1.setVariantProperties(hashMapOf("State" to "B"))
        runTier1Pass(TreeBuildPhase.BasePhase)
        assertThat(vtTier1.needsTransitionPhase()).isFalse()
    }

    @Test
    fun testProtoFloatAnimationSpecKeyFrameAndSpringCurves() {
        val keyFrameSpec = animationSpec {
            animation = animations {
                keyFrame = keyFrameAnimation {
                    steps += keyFrame {
                        value = 0.5f
                        duration = duration { nanos = 200_000_000 }
                    }
                    steps += keyFrame {
                        value = 1.0f
                        duration = duration { nanos = 200_000_000 }
                    }
                }
            }
        }
        val kfVec = ProtoFloatAnimationSpec(keyFrameSpec).vectorize(Float.VectorConverter)
        val v0 = Float.VectorConverter.convertToVector(0f)
        val v1 = Float.VectorConverter.convertToVector(1f)
        assertThat(kfVec.getDurationNanos(v0, v1, v0)).isEqualTo(400_000_000L)
        assertThat(kfVec.getValueFromNanos(200_000_000L, v0, v1, v0).value).isWithin(1e-4f).of(0.5f)

        val springSpec = animationSpec {
            animation = animations {
                smooth = smoothAnimation {
                    easing = animEasing {
                        spring = springCurve {
                            mass = 1f
                            stiffness = 100f
                            damping = 20f
                        }
                    }
                }
            }
        }
        val springVec = ProtoFloatAnimationSpec(springSpec).vectorize(Float.VectorConverter)
        // Critical damping (m=1, k=100, c=20, w0=10): window = 10.5 / w0 = 1.05s.
        assertThat(springVec.getDurationNanos(v0, v1, v0)).isEqualTo(1_050_000_000L)
        assertThat(springVec.getValueFromNanos(525_000_000L, v0, v1, v0).value)
            .isWithin(1e-4f)
            .of(0.967203f)

        // SmoothAnimation with PlaybackDirection.ALTERNATE + Repeat(2) plays 0->1 then 1->0.
        val alternateSmoothSpec = animationSpec {
            animation = animations {
                smooth = smoothAnimation {
                    duration = duration { seconds = 1L }
                    repeatType = repeatType { repeat = 2 }
                    direction = Animationspec.PlaybackDirection.PLAYBACK_DIRECTION_ALTERNATE
                    easing = animEasing { linear = empty {} }
                }
            }
        }
        val altVec = ProtoFloatAnimationSpec(alternateSmoothSpec).vectorize(Float.VectorConverter)
        assertThat(altVec.getDurationNanos(v0, v1, v0)).isEqualTo(2_000_000_000L)
        assertThat(altVec.getValueFromNanos(250_000_000L, v0, v1, v0).value)
            .isWithin(1e-4f)
            .of(0.25f)
        assertThat(altVec.getValueFromNanos(1_250_000_000L, v0, v1, v0).value)
            .isWithin(1e-4f)
            .of(0.75f)
        assertThat(altVec.getValueFromNanos(2_000_000_000L, v0, v1, v0).value)
            .isWithin(1e-4f)
            .of(0.0f)
    }

    @Test
    fun testDelayedChildHoldsInitialValueWhileParentFinished() {
        val parentTransition =
            SmartAnimateTransition(tween(500, easing = LinearEasing), delayMillis = 0)
        val childTransition =
            SmartAnimateTransition(tween(500, easing = LinearEasing), delayMillis = 1250)
        val childNode =
            SquooshResolvedNode(
                view = view { id = "delayed_child" },
                style = viewStyle { nodeStyle = nodeStyle { opacity = 1.0f } },
                layoutId = 3,
                textInfo = null,
                unresolvedNodeId = "delayed_child",
                unresolvedName = "DelayedChild",
            )
        val childItem = SquooshAnimatedFadeIn(childNode, childTransition)
        val control =
            SquooshAnimationControl(
                items = listOf(childItem),
                animation =
                    TargetBasedAnimation(
                        parentTransition.animationSpec(),
                        Float.VectorConverter,
                        0f,
                        1f,
                    ),
            )

        // At 1.0s, parent animation (500ms) is finished (1.0f), while child (delay=1250ms) has not
        // started.
        control.updateValuesFromNanos(1_000_000_000L)
        control.apply()
        assertThat(childNode.style.nodeStyle.opacity).isEqualTo(0.0f)

        // With an interrupted initialValue (e.g. 0.4f), delayed child holds initialValue before its
        // delay elapses.
        control.setInitialValue(0.4f)
        control.updateValuesFromNanos(1_000_000_000L)
        control.apply()
        assertThat(childNode.style.nodeStyle.opacity).isWithin(1e-4f).of(0.4f)
    }

    private fun variantView(
        id: String,
        name: String,
        reactions: List<Reaction> = emptyList(),
    ): View = view {
        this.id = id
        this.name = name
        componentInfo = componentInfo { this.name = name }
        if (reactions.isNotEmpty()) this.reactions += reactions
    }

    private fun instanceViewWithOverride(override: Animationspec.AnimationOverride): View = view {
        id = "inst"
        name = "inst"
        style = viewStyle { nodeStyle = nodeStyle { animationOverride = override } }
    }

    private fun View.withOverride(override: Animationspec.AnimationOverride): View =
        toBuilder()
            .setStyle(
                style
                    .toBuilder()
                    .setNodeStyle(style.nodeStyle.toBuilder().setAnimationOverride(override))
            )
            .build()

    private fun delayedLinearSpec(delayNanos: Long): Animationspec.AnimationSpec = animationSpec {
        initialDelay = duration {
            seconds = delayNanos / 1_000_000_000L
            nanos = (delayNanos % 1_000_000_000L).toInt()
        }
        animation = animations {
            smooth = smoothAnimation {
                duration = duration { nanos = 250_000_000 }
                easing = animEasing { linear = empty {} }
            }
        }
    }

    private fun changeToReaction(destinationId: String, durationSecs: Float): Reaction =
        Reaction.newBuilder()
            .setAction(
                Action.newBuilder()
                    .setNode(
                        Action.Node.newBuilder()
                            .setNavigation(Action.Node.Navigation.NAVIGATION_CHANGE_TO)
                            .setDestinationId(destinationId)
                            .setTransition(
                                transition {
                                    smartAnimate = smartAnimate {
                                        duration = durationSecs
                                        easing = easing {
                                            bezier = bezier {
                                                x1 = 0.4f
                                                y1 = 0f
                                                x2 = 0.2f
                                                y2 = 1f
                                            }
                                        }
                                    }
                                }
                            )
                    )
            )
            .build()
}
