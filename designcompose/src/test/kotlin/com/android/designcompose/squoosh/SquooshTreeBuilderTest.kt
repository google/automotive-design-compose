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
import androidx.compose.runtime.Composable
import androidx.compose.ui.text.font.createFontFamilyResolver
import androidx.compose.ui.unit.Density
import androidx.test.core.app.ApplicationProvider
import com.android.designcompose.*
import com.android.designcompose.common.DesignDocId
import com.android.designcompose.common.GenericDocContent
import com.android.designcompose.common.VariantPropertyMap
import com.android.designcompose.definition.DesignComposeDefinition
import com.android.designcompose.definition.DesignComposeDefinitionHeader
import com.android.designcompose.definition.element.background
import com.android.designcompose.definition.element.dimensionProto
import com.android.designcompose.definition.element.fontWeight
import com.android.designcompose.definition.element.numOrVar
import com.android.designcompose.definition.layout.layoutStyle
import com.android.designcompose.definition.plugin.MeterData
import com.android.designcompose.definition.plugin.ProgressBarMeterData
import com.android.designcompose.definition.view.ComponentInfo
import com.android.designcompose.definition.view.NodeStyle
import com.android.designcompose.definition.view.View
import com.android.designcompose.definition.view.ViewDataKt.container
import com.android.designcompose.definition.view.ViewDataKt.styledTextRuns
import com.android.designcompose.definition.view.ViewDataKt.text
import com.android.designcompose.definition.view.ViewStyle
import com.android.designcompose.definition.view.componentInfo
import com.android.designcompose.definition.view.componentOverrides
import com.android.designcompose.definition.view.nodeStyle
import com.android.designcompose.definition.view.styledTextRun
import com.android.designcompose.definition.view.textStyle
import com.android.designcompose.definition.view.view
import com.android.designcompose.definition.view.viewData
import com.android.designcompose.definition.view.viewStyle
import com.google.common.truth.Truth.assertThat
import com.google.protobuf.ByteString
import com.google.protobuf.Empty
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class SquooshTreeBuilderTest {

    private fun createDocContent(
        rootView: View,
        variantViewMap: HashMap<String, HashMap<String, View>> = HashMap(),
        nodeIdMap: HashMap<String, View> = HashMap(),
        variantPropertyMap: VariantPropertyMap = VariantPropertyMap(),
    ): DocContent {
        val docId = DesignDocId("dummy")
        val header = DesignComposeDefinitionHeader.getDefaultInstance()
        val document = DesignComposeDefinition.getDefaultInstance()
        val imageSession = ByteString.EMPTY

        val genericDocContent =
            GenericDocContent(
                docId,
                header,
                document,
                variantViewMap,
                variantPropertyMap,
                nodeIdMap,
                imageSession,
            )
        return DocContent(genericDocContent, null)
    }

    @Test
    fun testComponentReplacementPreservedOnVariantChange() {
        val context = ApplicationProvider.getApplicationContext<Context>()
        val density = Density(1f)
        val fontResolver = createFontFamilyResolver(context)

        // 1. Create a child slot component "DefaultIcon"
        val iconSlotComponentSetName = "DefaultIcon"
        val iconSlotInstanceName = "#icon-slot"

        // Child component views for DefaultIcon
        val iconLightView = view {
            uniqueId = 3
            id = "icon-light-id"
            name = "theme=Light"
            componentInfo = componentInfo {
                id = "icon-light-id"
                name = "theme=Light"
                componentSetName = iconSlotComponentSetName
            }
        }
        val iconDarkView = view {
            uniqueId = 4
            id = "icon-dark-id"
            name = "theme=Dark"
            componentInfo = componentInfo {
                id = "icon-dark-id"
                name = "theme=Dark"
                componentSetName = iconSlotComponentSetName
            }
        }

        // 2. Create parent component "MyParent" with variants Light and Dark
        val parentComponentSetName = "MyParent"
        val parentLightView = view {
            uniqueId = 1
            id = "parent-light-id"
            name = "theme=Light"
            componentInfo = componentInfo {
                id = "parent-light-id"
                name = "theme=Light"
                componentSetName = parentComponentSetName
            }
            data = viewData {
                container = container {
                    // It has child icon-slot-light
                    children.add(
                        view {
                            uniqueId = 5
                            id = "icon-slot-light-id"
                            name = iconSlotInstanceName
                            componentInfo = componentInfo {
                                id = "icon-slot-light-id"
                                name = "theme=Light"
                                componentSetName = iconSlotComponentSetName
                            }
                        }
                    )
                }
            }
        }

        val parentDarkView = view {
            uniqueId = 2
            id = "parent-dark-id"
            name = "theme=Dark"
            componentInfo = componentInfo {
                id = "parent-dark-id"
                name = "theme=Dark"
                componentSetName = parentComponentSetName
            }
            data = viewData {
                container = container {
                    // It has child icon-slot-dark
                    children.add(
                        view {
                            uniqueId = 6
                            id = "icon-slot-dark-id"
                            name = iconSlotInstanceName
                            componentInfo = componentInfo {
                                id = "icon-slot-dark-id"
                                name = "theme=Light" // Default variant
                                componentSetName = iconSlotComponentSetName
                            }
                        }
                    )
                }
            }
        }

        // Populate doc maps
        val variantViewMap = HashMap<String, HashMap<String, View>>()
        val parentMap = HashMap<String, View>()
        parentMap["theme=Light"] = parentLightView
        parentMap["theme=Dark"] = parentDarkView
        variantViewMap[parentComponentSetName] = parentMap

        val iconMap = HashMap<String, View>()
        iconMap["theme=Light"] = iconLightView
        iconMap["theme=Dark"] = iconDarkView
        variantViewMap[iconSlotComponentSetName] = iconMap

        val variantPropertyMap = VariantPropertyMap()
        variantPropertyMap.addProperty(parentComponentSetName, "theme", "Light")
        variantPropertyMap.addProperty(parentComponentSetName, "theme", "Dark")
        variantPropertyMap.addProperty(iconSlotComponentSetName, "theme", "Light")
        variantPropertyMap.addProperty(iconSlotComponentSetName, "theme", "Dark")

        val docContent =
            createDocContent(
                rootView = parentLightView,
                variantViewMap = variantViewMap,
                variantPropertyMap = variantPropertyMap,
            )

        // 3. Setup Customizations
        val customizations = CustomizationContext()
        customizations.setVariantProperties(hashMapOf("theme" to "Light"))

        var replacementInvoked = false
        val replacementComponent: @Composable (ComponentReplacementContext) -> Unit =
            @Composable { _ -> replacementInvoked = true }
        customizations.setComponent(iconSlotInstanceName, replacementComponent)

        val variantTransition = SquooshVariantTransition()
        val interactionState = InteractionState()
        val keyTracker = KeyEventTracker()
        val layoutIdAllocator = SquooshLayoutIdAllocator()

        // ==========================================
        // Phase 1: Render Light Variant (BasePhase)
        // ==========================================
        variantTransition.treeBuildPhase = TreeBuildPhase.BasePhase
        val composableList1 = ComposableList()
        val resolvedNode1 =
            resolveVariantsRecursively(
                viewFromTree = parentLightView,
                document = docContent,
                customizations = customizations,
                variantTransition = variantTransition,
                interactionState = interactionState,
                keyTracker = keyTracker,
                parentComponents = null,
                density = density,
                fontResolver = fontResolver,
                composableList = composableList1,
                layoutIdAllocator = layoutIdAllocator,
                isRoot = true,
                variableState = VariableState(),
                appContext = context,
                customVariantTransition = null,
                textMeasureCache = TextMeasureCache(),
                textHash = HashSet(),
            )

        assertThat(resolvedNode1).isNotNull()
        val child1 =
            composableList1.childComposables.find { it.node.unresolvedName == iconSlotInstanceName }
        assertThat(child1).isNotNull()
        assertThat(child1!!.component).isEqualTo(replacementComponent)

        // Cycle layout IDs
        layoutIdAllocator.removalNodes()

        // ==========================================
        // Phase 2: Start transition to Dark variant
        // ==========================================
        customizations.setVariantProperties(hashMapOf("theme" to "Dark"))

        // Run BasePhase pass of Phase 2 (this registers the transition)
        variantTransition.treeBuildPhase = TreeBuildPhase.BasePhase
        val composableList2Base = ComposableList()
        resolveVariantsRecursively(
            viewFromTree = parentLightView,
            document = docContent,
            customizations = customizations,
            variantTransition = variantTransition,
            interactionState = interactionState,
            keyTracker = keyTracker,
            parentComponents = null,
            density = density,
            fontResolver = fontResolver,
            composableList = composableList2Base,
            layoutIdAllocator = layoutIdAllocator,
            isRoot = true,
            variableState = VariableState(),
            appContext = context,
            customVariantTransition = null,
            textMeasureCache = TextMeasureCache(),
            textHash = HashSet(),
        )

        // Cycle layout IDs
        layoutIdAllocator.removalNodes()

        // Run TransitionTargetPhase of Phase 2
        variantTransition.treeBuildPhase = TreeBuildPhase.TransitionTargetPhase
        val composableList2Target = ComposableList()
        resolveVariantsRecursively(
            viewFromTree = parentLightView,
            document = docContent,
            customizations = customizations,
            variantTransition = variantTransition,
            interactionState = interactionState,
            keyTracker = keyTracker,
            parentComponents = null,
            density = density,
            fontResolver = fontResolver,
            composableList = composableList2Target,
            layoutIdAllocator = layoutIdAllocator,
            isRoot = true,
            variableState = VariableState(),
            appContext = context,
            customVariantTransition = null,
            textMeasureCache = TextMeasureCache(),
            textHash = HashSet(),
        )

        // Complete the transition
        variantTransition.afterRenderPhases()
        // Cycle layout IDs
        layoutIdAllocator.removalNodes()

        // ==========================================
        // Phase 3: Final Stable Dark variant (BasePhase)
        // ==========================================
        variantTransition.treeBuildPhase = TreeBuildPhase.BasePhase
        val composableList3 = ComposableList()
        val resolvedNode3 =
            resolveVariantsRecursively(
                viewFromTree = parentLightView,
                document = docContent,
                customizations = customizations,
                variantTransition = variantTransition,
                interactionState = interactionState,
                keyTracker = keyTracker,
                parentComponents = null,
                density = density,
                fontResolver = fontResolver,
                composableList = composableList3,
                layoutIdAllocator = layoutIdAllocator,
                isRoot = true,
                variableState = VariableState(),
                appContext = context,
                customVariantTransition = null,
                textMeasureCache = TextMeasureCache(),
                textHash = HashSet(),
            )

        assertThat(resolvedNode3).isNotNull()
        // Verify child replacement component is STILL added to composable list in Dark variant
        val child3 =
            composableList3.childComposables.find { it.node.unresolvedName == iconSlotInstanceName }
        assertThat(child3).isNotNull()
        assertThat(child3!!.component).isEqualTo(replacementComponent)
    }

    @Test
    fun testProgressBarDataTransferToIndicator() {
        val context = ApplicationProvider.getApplicationContext<Context>()
        val density = Density(1f)
        val fontResolver = createFontFamilyResolver(context)

        // 1. Create progress bar parent view style with progress bar meter data
        val pbMeterData = ProgressBarMeterData.newBuilder().setEnabled(true).build()
        val meterData = MeterData.newBuilder().setProgressBarData(pbMeterData).build()
        val parentNodeStyle = NodeStyle.newBuilder().setMeterData(meterData).build()
        val parentStyle = ViewStyle.newBuilder().setNodeStyle(parentNodeStyle).build()

        // 2. Create indicator child view
        val childView = view {
            uniqueId = 2
            id = "indicator-id"
            name = "#indicator"
        }

        // 3. Create parent view "#progress" with the indicator child
        val parentView = view {
            uniqueId = 1
            id = "progress-id"
            name = "#progress"
            style = parentStyle
            data = viewData { container = container { children.add(childView) } }
        }

        val docContent = createDocContent(rootView = parentView)
        val customizations = CustomizationContext()
        val variantTransition = SquooshVariantTransition()
        val interactionState = InteractionState()
        val keyTracker = KeyEventTracker()
        val layoutIdAllocator = SquooshLayoutIdAllocator()

        val resolvedNode =
            resolveVariantsRecursively(
                viewFromTree = parentView,
                document = docContent,
                customizations = customizations,
                variantTransition = variantTransition,
                interactionState = interactionState,
                keyTracker = keyTracker,
                parentComponents = null,
                density = density,
                fontResolver = fontResolver,
                composableList = null,
                layoutIdAllocator = layoutIdAllocator,
                isRoot = true,
                variableState = VariableState(),
                appContext = context,
                customVariantTransition = null,
                textMeasureCache = TextMeasureCache(),
                textHash = HashSet(),
            )

        assertThat(resolvedNode).isNotNull()
        // Parent "#progress" should NOT have progress bar data anymore
        assertThat(resolvedNode!!.style.nodeStyle.hasMeterData()).isFalse()

        // Child "#indicator" should have progress bar data transferred
        val indicatorNode = resolvedNode.firstChild
        assertThat(indicatorNode).isNotNull()
        assertThat(indicatorNode!!.unresolvedName).isEqualTo("#indicator")
        assertThat(indicatorNode.style.nodeStyle.hasMeterData()).isTrue()
        assertThat(indicatorNode.style.nodeStyle.meterData.hasProgressBarData()).isTrue()

        // Child customizationName should be set to parent's unresolved name "#progress"
        assertThat(indicatorNode.customizationName).isEqualTo("#progress")
    }

    private fun testStyledTextRun(content: String) = styledTextRun {
        text = content
        style = textStyle {
            textColor = background { none = Empty.getDefaultInstance() }
            fontSize = numOrVar { num = 14f }
            fontWeight = fontWeight { weight = numOrVar { num = 400f } }
        }
    }

    private fun testTextView(
        uniqueId: Int,
        id: String,
        name: String,
        textContent: String,
        opacity: Float = 1f,
        useStyledText: Boolean = false,
    ): View = view {
        this.uniqueId = uniqueId
        this.id = id
        this.name = name
        style = viewStyle {
            layoutStyle = layoutStyle {}
            nodeStyle = nodeStyle {
                this.opacity = opacity
                fontSize = numOrVar { num = 14f }
                fontWeight = fontWeight { weight = numOrVar { num = 400f } }
            }
        }
        data = viewData {
            if (useStyledText) {
                styledText = styledTextRuns { styledTexts.add(testStyledTextRun(textContent)) }
            } else {
                text = text { content = textContent }
            }
        }
    }

    private fun testContainerView(
        uniqueId: Int,
        id: String,
        name: String,
        children: List<View> = emptyList(),
        compInfo: ComponentInfo? = null,
        widthPts: Float? = null,
        opacity: Float = 1f,
    ): View = view {
        this.uniqueId = uniqueId
        this.id = id
        this.name = name
        if (compInfo != null) {
            this.componentInfo = compInfo
        }
        style = viewStyle {
            layoutStyle = layoutStyle {
                if (widthPts != null) {
                    width = dimensionProto { points = widthPts }
                }
            }
            nodeStyle = nodeStyle { this.opacity = opacity }
        }
        data = viewData { container = container { this.children.addAll(children) } }
    }

    private fun runResolveVariants(
        rootView: View,
        docContent: DocContent,
        customizations: CustomizationContext = CustomizationContext(),
        variantTransition: SquooshVariantTransition = SquooshVariantTransition(),
        layoutIdAllocator: SquooshLayoutIdAllocator = SquooshLayoutIdAllocator(),
        textMeasureCache: TextMeasureCache = TextMeasureCache(),
    ): SquooshResolvedNode {
        val context = ApplicationProvider.getApplicationContext<Context>()
        val density = Density(1f)
        val fontResolver = createFontFamilyResolver(context)
        return resolveVariantsRecursively(
            viewFromTree = rootView,
            document = docContent,
            customizations = customizations,
            variantTransition = variantTransition,
            interactionState = InteractionState(),
            keyTracker = KeyEventTracker(),
            parentComponents = null,
            density = density,
            fontResolver = fontResolver,
            composableList = null,
            layoutIdAllocator = layoutIdAllocator,
            isRoot = true,
            variableState = VariableState(),
            appContext = context,
            customVariantTransition = null,
            textMeasureCache = textMeasureCache,
            textHash = HashSet(),
        )!!
    }

    private fun assertResolvedText(
        node: SquooshResolvedNode,
        textMeasureCache: TextMeasureCache,
        expectedText: String,
    ) {
        assertThat(node.textInfo).isNotNull()
        assertThat(node.textInfo!!.textHash).isEqualTo(expectedText.hashCode())
        assertThat(textMeasureCache.get(node.layoutId)?.annotatedText).isEqualTo(expectedText)
    }

    private fun collectResolvedNodes(root: SquooshResolvedNode): List<SquooshResolvedNode> {
        val out = ArrayList<SquooshResolvedNode>()
        fun dfs(node: SquooshResolvedNode) {
            out.add(node)
            var child = node.firstChild
            while (child != null) {
                dfs(child)
                child = child.nextSibling
            }
        }
        dfs(root)
        return out
    }

    @Test
    fun testSameNamedDescendantsAcrossContainersSiblingsAndDepths() {
        val keyDirect = OverridePathKey.encode(listOf("Label" to 0))
        val keyHeader = OverridePathKey.encode(listOf("Header" to 0, "Label" to 0))
        val keyFooter = OverridePathKey.encode(listOf("Footer" to 0, "Label" to 0))
        val keyRow0 = OverridePathKey.encode(listOf("Row" to 0, "Label" to 0))

        val cardInfo = componentInfo {
            id = "card-def"
            name = "Card"
            overridesTable.put(
                keyDirect,
                componentOverrides {
                    style = viewStyle { nodeStyle = nodeStyle { opacity = 0.2f } }
                    viewData = viewData { text = text { content = "DirectOverridden" } }
                },
            )
            overridesTable.put(
                keyHeader,
                componentOverrides {
                    style = viewStyle { nodeStyle = nodeStyle { opacity = 0.4f } }
                    viewData = viewData { text = text { content = "HeaderOverridden" } }
                },
            )
            overridesTable.put(
                keyFooter,
                componentOverrides {
                    style = viewStyle { nodeStyle = nodeStyle { opacity = 0.6f } }
                    viewData = viewData { text = text { content = "FooterOverridden" } }
                },
            )
            overridesTable.put(
                keyRow0,
                componentOverrides {
                    style = viewStyle { nodeStyle = nodeStyle { opacity = 0.8f } }
                    viewData = viewData {
                        styledText = styledTextRuns {
                            styledTexts.add(testStyledTextRun("Row0Styled"))
                        }
                    }
                },
            )
        }

        val cardView =
            testContainerView(
                uniqueId = 1,
                id = "card-inst",
                name = "#card",
                compInfo = cardInfo,
                children =
                    listOf(
                        testTextView(2, "d-label", "Label", "DefaultDirect"),
                        testContainerView(
                            uniqueId = 3,
                            id = "header",
                            name = "Header",
                            children = listOf(testTextView(4, "h-label", "Label", "DefaultHeader")),
                        ),
                        testContainerView(
                            uniqueId = 5,
                            id = "footer",
                            name = "Footer",
                            children = listOf(testTextView(6, "f-label", "Label", "DefaultFooter")),
                        ),
                        testContainerView(
                            uniqueId = 7,
                            id = "row",
                            name = "Row",
                            children =
                                listOf(
                                    testTextView(
                                        8,
                                        "r-label-0",
                                        "Label",
                                        "DefaultRow0",
                                        useStyledText = true,
                                    ),
                                    testTextView(9, "r-label-1", "Label", "DefaultRow1"),
                                ),
                        ),
                    ),
            )

        val textCache = TextMeasureCache()
        val resolved =
            runResolveVariants(cardView, createDocContent(cardView), textMeasureCache = textCache)
        val byId = collectResolvedNodes(resolved).associateBy { it.unresolvedNodeId }

        assertThat(byId["d-label"]!!.style.nodeStyle.opacity).isEqualTo(0.2f)
        assertThat(byId["d-label"]!!.style.nodeStyle.fontSize.num).isEqualTo(14f)
        assertThat(byId["d-label"]!!.style.nodeStyle.fontWeight.weight.num).isEqualTo(400f)
        assertResolvedText(byId["d-label"]!!, textCache, "DirectOverridden")

        assertThat(byId["h-label"]!!.style.nodeStyle.opacity).isEqualTo(0.4f)
        assertResolvedText(byId["h-label"]!!, textCache, "HeaderOverridden")

        assertThat(byId["f-label"]!!.style.nodeStyle.opacity).isEqualTo(0.6f)
        assertResolvedText(byId["f-label"]!!, textCache, "FooterOverridden")

        assertThat(byId["r-label-0"]!!.style.nodeStyle.opacity).isEqualTo(0.8f)
        assertResolvedText(byId["r-label-0"]!!, textCache, "Row0Styled")

        // Unoverridden same-named sibling stays untouched.
        assertThat(byId["r-label-1"]!!.style.nodeStyle.opacity).isEqualTo(1.0f)
        assertResolvedText(byId["r-label-1"]!!, textCache, "DefaultRow1")
    }

    private fun makeInnerVariantNode(
        uniqueBase: Int,
        variantName: String,
        innerSet: String,
        widthPts: Float,
    ): View =
        testContainerView(
            uniqueId = uniqueBase,
            id = "inner-$variantName",
            name = variantName,
            compInfo =
                componentInfo {
                    id = "inner-$variantName"
                    name = variantName
                    componentSetName = innerSet
                },
            widthPts = widthPts,
            children =
                listOf(
                    testTextView(
                        uniqueBase + 1,
                        "i-label0-$variantName",
                        "Label",
                        "S-$variantName-0",
                    ),
                    testTextView(
                        uniqueBase + 2,
                        "i-label1-$variantName",
                        "Label",
                        "S-$variantName-1",
                    ),
                    testTextView(
                        uniqueBase + 3,
                        "i-content-$variantName",
                        "Content",
                        "InnerContent",
                    ),
                ),
        )

    private fun makeEmbeddedInnerNode(
        uniqueBase: Int,
        instanceId: String,
        innerSet: String,
        widthPts: Float,
    ): View {
        val innerOverrides =
            mapOf(
                OverridePathKey.encode(listOf("Label" to 0)) to
                    componentOverrides {
                        style = viewStyle { nodeStyle = nodeStyle { opacity = 0.7f } }
                        viewData = viewData { text = text { content = "InnerText0" } }
                    },
                "Content" to
                    componentOverrides {
                        viewData = viewData { text = text { content = "InnerContentOverride" } }
                    },
            )
        return testContainerView(
            uniqueId = uniqueBase,
            id = instanceId,
            name = "#inner",
            compInfo =
                componentInfo {
                    id = "inner-State=S1"
                    name = "State=S1"
                    componentSetName = innerSet
                    overridesTable.putAll(innerOverrides)
                },
            widthPts = widthPts,
            children =
                listOf(
                    testTextView(uniqueBase + 1, "$instanceId;l0", "Label", "Default0"),
                    testTextView(uniqueBase + 2, "$instanceId;l1", "Label", "Default1"),
                    testTextView(uniqueBase + 3, "$instanceId;c", "Content", "DefaultContent"),
                ),
        )
    }

    @Test
    fun testNestedComponentVariantSwapsPreservePathOverrides() {
        val innerSet = "InnerSet"
        val outerSet = "OuterSet"

        val innerS1 = makeInnerVariantNode(10, "State=S1", innerSet, widthPts = 80f)
        val innerS2 = makeInnerVariantNode(20, "State=S2", innerSet, widthPts = 120f)

        val outerV1 =
            testContainerView(
                uniqueId = 100,
                id = "outer-V1",
                name = "Mode=V1",
                compInfo =
                    componentInfo {
                        id = "outer-V1"
                        name = "Mode=V1"
                        componentSetName = outerSet
                    },
                children = listOf(makeEmbeddedInnerNode(110, "outerV1-inner", innerSet, 80f)),
            )
        // V2 nested template changes nested instance width to 150f; outer override of 220f wins.
        val outerV2 =
            testContainerView(
                uniqueId = 200,
                id = "outer-V2",
                name = "Mode=V2",
                compInfo =
                    componentInfo {
                        id = "outer-V2"
                        name = "Mode=V2"
                        componentSetName = outerSet
                    },
                children = listOf(makeEmbeddedInnerNode(210, "outerV2-inner", innerSet, 150f)),
            )

        val outerPlacedOverrides =
            mapOf(
                OverridePathKey.encode(listOf("#inner" to 0)) to
                    componentOverrides {
                        style = viewStyle {
                            layoutStyle = layoutStyle { width = dimensionProto { points = 220f } }
                        }
                    },
                OverridePathKey.encode(listOf("#inner" to 0, "Label" to 0)) to
                    componentOverrides {
                        style = viewStyle { nodeStyle = nodeStyle { opacity = 0.3f } }
                    },
                OverridePathKey.encode(listOf("#inner" to 0, "Label" to 1)) to
                    componentOverrides {
                        viewData = viewData { text = text { content = "OuterText1" } }
                    },
                "Content" to
                    componentOverrides {
                        viewData = viewData { text = text { content = "OuterBareShouldNotLeak" } }
                    },
            )

        val outerPlaced =
            testContainerView(
                uniqueId = 300,
                id = "outer-inst",
                name = "#outer",
                compInfo =
                    componentInfo {
                        id = "outer-V1"
                        name = "Mode=V1"
                        componentSetName = outerSet
                        overridesTable.putAll(outerPlacedOverrides)
                    },
                children = listOf(makeEmbeddedInnerNode(310, "outer-inst;inner", innerSet, 220f)),
            )

        val variantViewMap =
            hashMapOf(
                outerSet to hashMapOf("Mode=V1" to outerV1, "Mode=V2" to outerV2),
                innerSet to hashMapOf("State=S1" to innerS1, "State=S2" to innerS2),
            )
        val variantPropertyMap =
            VariantPropertyMap().apply {
                addProperty(outerSet, "Mode", "V1")
                addProperty(outerSet, "Mode", "V2")
                addProperty(innerSet, "State", "S1")
                addProperty(innerSet, "State", "S2")
            }
        val docContent =
            createDocContent(
                rootView = outerPlaced,
                variantViewMap = variantViewMap,
                variantPropertyMap = variantPropertyMap,
            )

        val customizations = CustomizationContext()
        val variantTransition = SquooshVariantTransition()
        val allocator = SquooshLayoutIdAllocator()

        fun verifyResolvedState(cache: TextMeasureCache) {
            val resolved =
                runResolveVariants(
                    outerPlaced,
                    docContent,
                    customizations,
                    variantTransition,
                    allocator,
                    cache,
                )
            val nodes = collectResolvedNodes(resolved)
            val innerNode = nodes.first { it.unresolvedName == "#inner" }
            assertThat(innerNode.style.layoutStyle.width.points).isEqualTo(220f)
            val labels = nodes.filter { it.unresolvedName == "Label" }
            assertThat(labels).hasSize(2)
            assertThat(labels[0].style.nodeStyle.opacity).isEqualTo(0.3f)
            assertResolvedText(labels[0], cache, "InnerText0")
            assertResolvedText(labels[1], cache, "OuterText1")
            val content = nodes.first { it.unresolvedName == "Content" }
            assertResolvedText(content, cache, "InnerContentOverride")
        }

        // 1. Base V1 / S1
        variantTransition.treeBuildPhase = TreeBuildPhase.BasePhase
        verifyResolvedState(TextMeasureCache())
        allocator.removalNodes()

        // 2. Simultaneous Outer V2 + Inner S2 transition target + base settle.
        customizations.setVariantProperties(hashMapOf("Mode" to "V2", "State" to "S2"))
        variantTransition.treeBuildPhase = TreeBuildPhase.TransitionTargetPhase
        runResolveVariants(outerPlaced, docContent, customizations, variantTransition, allocator)
        variantTransition.afterRenderPhases()
        allocator.removalNodes()

        variantTransition.treeBuildPhase = TreeBuildPhase.BasePhase
        verifyResolvedState(TextMeasureCache())
    }

    @Test
    fun testLegacyBareNameAndRootFallbackWithoutLeakingRootToChild() {
        val compInfoLegacy = componentInfo {
            id = "comp-a"
            name = "Mode=A"
            componentSetName = "CardSet"
            overridesTable.put(
                "Mode=A",
                componentOverrides {
                    style = viewStyle { nodeStyle = nodeStyle { opacity = 0.55f } }
                },
            )
            overridesTable.put(
                "Label",
                componentOverrides {
                    style = viewStyle { nodeStyle = nodeStyle { opacity = 0.25f } }
                    viewData = viewData { text = text { content = "LegacyBareLabel" } }
                },
            )
        }

        val root =
            testContainerView(
                uniqueId = 1,
                id = "inst-1",
                name = "#card",
                compInfo = compInfoLegacy,
                children =
                    listOf(
                        testTextView(2, "c-label", "Label", "DefaultLabel"),
                        testTextView(3, "c-root-collision", "Mode=A", "ChildNamedLikeRoot"),
                    ),
            )

        val textCache = TextMeasureCache()
        val resolved =
            runResolveVariants(root, createDocContent(root), textMeasureCache = textCache)
        val byId = collectResolvedNodes(resolved).associateBy { it.unresolvedNodeId }

        // Component root resolved via componentInfo.name fallback when componentSetName not
        // present.
        assertThat(resolved.style.nodeStyle.opacity).isEqualTo(0.55f)
        // Legacy bare descendant resolved.
        assertThat(byId["c-label"]!!.style.nodeStyle.opacity).isEqualTo(0.25f)
        assertResolvedText(byId["c-label"]!!, textCache, "LegacyBareLabel")
        // Child named "Mode=A" did NOT inherit the root override.
        assertThat(byId["c-root-collision"]!!.style.nodeStyle.opacity).isEqualTo(1.0f)
        assertResolvedText(byId["c-root-collision"]!!, textCache, "ChildNamedLikeRoot")
    }

    @Test
    fun testIntermediateComponentWithoutOverridesPreservesOuterAncestorOverrides() {
        val outerInfo = componentInfo {
            id = "outer-def"
            name = "OuterComp"
            overridesTable.put(
                OverridePathKey.encode(listOf("MidWrap" to 0, "#mid" to 0, "Leaf" to 0)),
                componentOverrides {
                    style = viewStyle { nodeStyle = nodeStyle { opacity = 0.35f } }
                    viewData = viewData { text = text { content = "OuterThroughEmptyMid" } }
                },
            )
        }
        val midCompEmpty = componentInfo {
            id = "mid-def"
            name = "MidComp"
        }

        val root =
            testContainerView(
                uniqueId = 1,
                id = "outer-inst",
                name = "#outer",
                compInfo = outerInfo,
                children =
                    listOf(
                        testContainerView(
                            uniqueId = 2,
                            id = "mid-wrap",
                            name = "MidWrap",
                            children =
                                listOf(
                                    testContainerView(
                                        uniqueId = 3,
                                        id = "mid-inst",
                                        name = "#mid",
                                        compInfo = midCompEmpty,
                                        children =
                                            listOf(
                                                testTextView(4, "mid-leaf", "Leaf", "DefaultLeaf")
                                            ),
                                    )
                                ),
                        )
                    ),
            )

        val textCache = TextMeasureCache()
        val resolved =
            runResolveVariants(root, createDocContent(root), textMeasureCache = textCache)
        val byId = collectResolvedNodes(resolved).associateBy { it.unresolvedNodeId }

        assertThat(byId["mid-leaf"]!!.style.nodeStyle.opacity).isEqualTo(0.35f)
        assertResolvedText(byId["mid-leaf"]!!, textCache, "OuterThroughEmptyMid")
    }

    @Test
    fun testUnnamedDescendantUsesStructuralPathKey() {
        val compInfo = componentInfo {
            id = "unnamed-def"
            name = "Card"
            overridesTable.put(
                OverridePathKey.encode(listOf("" to 0)),
                componentOverrides {
                    style = viewStyle { nodeStyle = nodeStyle { opacity = 0.45f } }
                    viewData = viewData { text = text { content = "UnnamedOverridden" } }
                },
            )
        }
        val root =
            testContainerView(
                uniqueId = 1,
                id = "card-inst",
                name = "#card",
                compInfo = compInfo,
                children = listOf(testTextView(2, "unnamed-leaf", "", "DefaultUnnamed")),
            )

        val textCache = TextMeasureCache()
        val resolved =
            runResolveVariants(root, createDocContent(root), textMeasureCache = textCache)
        val byId = collectResolvedNodes(resolved).associateBy { it.unresolvedNodeId }

        assertThat(byId["unnamed-leaf"]!!.style.nodeStyle.opacity).isEqualTo(0.45f)
        assertResolvedText(byId["unnamed-leaf"]!!, textCache, "UnnamedOverridden")
    }
}
