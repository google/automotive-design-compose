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

import com.android.designcompose.definition.view.ViewDataKt.text
import com.android.designcompose.definition.view.componentInfo
import com.android.designcompose.definition.view.componentOverrides
import com.android.designcompose.definition.view.nodeStyle
import com.android.designcompose.definition.view.viewData
import com.android.designcompose.definition.view.viewStyle
import com.google.common.truth.Truth.assertThat
import org.junit.Test
import org.junit.runner.RunWith
import org.junit.runners.JUnit4

@RunWith(JUnit4::class)
class SquooshOverridesTest {

    @Test
    fun goldenWireVectorsMatchRustCodec() {
        // Must stay byte-for-byte identical to `override_key::tests::test_golden_wire_vectors` in
        // `crates/dc_bundle/src/definition/override_key.rs`.
        val cases =
            listOf(
                listOf("Label" to 0) to "\u001fpath:Label\u001e0",
                listOf("Header" to 0, "Label" to 1) to "\u001fpath:Header\u001e0\u001fLabel\u001e1",
                listOf("#btn" to 0, "Row" to 1, "Icon 🎨" to 2) to
                    "\u001fpath:#btn\u001e0\u001fRow\u001e1\u001fIcon 🎨\u001e2",
                listOf("Esc\u001bSeg\u001fA\u001eB" to 3) to
                    "\u001fpath:Esc\u001b\u001bSeg\u001bFA\u001bEB\u001e3",
                listOf("" to 0, "Leaf" to 0) to "\u001fpath:\u001e0\u001fLeaf\u001e0",
                listOf("Item" to 0, "Sub" to 0, "Leaf" to 1) to
                    "\u001fpath:Item\u001e0\u001fSub\u001e0\u001fLeaf\u001e1",
            )

        for ((segments, expectedWire) in cases) {
            val encoded = OverridePathKey.encode(segments)
            assertThat(encoded).isEqualTo(expectedWire)
            assertThat(OverridePathKey.isPathKey(encoded)).isTrue()

            var path: OverridePathNode? = null
            for ((name, ordinal) in segments) {
                path = OverridePathNode(path, name, ordinal)
            }
            assertThat(OverridePathKey.encodeFromPath(path!!, rootPathDepth = 0))
                .isEqualTo(expectedWire)
        }
    }

    @Test
    fun encodeFromPathSlicesRelativeToRootDepth() {
        val outer = OverridePathNode(null, "Outer", 0)
        val inner = OverridePathNode(outer, "Inner", 1)
        val leaf = OverridePathNode(inner, "Label", 2)

        assertThat(OverridePathKey.encodeFromPath(leaf, rootPathDepth = 0))
            .isEqualTo("\u001fpath:Outer\u001e0\u001fInner\u001e1\u001fLabel\u001e2")
        assertThat(OverridePathKey.encodeFromPath(leaf, rootPathDepth = 1))
            .isEqualTo("\u001fpath:Inner\u001e1\u001fLabel\u001e2")
        assertThat(OverridePathKey.encodeFromPath(leaf, rootPathDepth = 2))
            .isEqualTo("\u001fpath:Label\u001e2")
        assertThat(OverridePathKey.encodeFromPath(leaf, rootPathDepth = 3)).isNull()
    }

    @Test
    fun resolveDescendantOverridesPreventsRootLeakAndOuterBareClobbering() {
        val outerInfo = componentInfo {
            id = "outer_id"
            name = "Card=A"
            componentSetName = "Card"
            overridesTable.put(
                "Label",
                componentOverrides {
                    style = viewStyle { nodeStyle = nodeStyle { opacity = 0.2f } }
                    viewData = viewData { text = text { content = "OuterBareShouldNotMatch" } }
                },
            )
            overridesTable.put(
                OverridePathKey.encode(listOf("Inner" to 0, "Label" to 0)),
                componentOverrides {
                    style = viewStyle { nodeStyle = nodeStyle { opacity = 0.4f } }
                },
            )
            overridesTable.put(
                "",
                componentOverrides {
                    viewData = viewData { text = text { content = "BareEmptyIgnored" } }
                },
            )
            overridesTable.put(
                OverridePathKey.encode(listOf("Inner" to 0, "" to 0)),
                componentOverrides {
                    viewData = viewData { text = text { content = "PathEmptyResolved" } }
                },
            )
        }
        val innerInfo = componentInfo {
            id = "inner_id"
            name = "Mode=1"
            componentSetName = "InnerSet"
            overridesTable.put(
                "Mode=1",
                componentOverrides {
                    style = viewStyle { nodeStyle = nodeStyle { opacity = 0.9f } }
                    viewData = viewData { text = text { content = "RootShouldNotLeak" } }
                },
            )
            overridesTable.put(
                "InnerSet",
                componentOverrides {
                    viewData = viewData { text = text { content = "SetRootShouldNotLeak" } }
                },
            )
            overridesTable.put(
                "Label",
                componentOverrides {
                    style = viewStyle { nodeStyle = nodeStyle { opacity = 0.8f } }
                    viewData = viewData { text = text { content = "InnerText" } }
                },
            )
        }

        val outerScope = OverrideScope(null, outerInfo, rootPathDepth = 0)
        val innerPath = OverridePathNode(null, "Inner", 0)
        val innerScope = OverrideScope(outerScope, innerInfo, rootPathDepth = innerPath.depth)

        // Direct child named "Mode=1" or "InnerSet" must NOT pick up inner component root
        // overrides.
        val resolvedVarLeak =
            resolveDescendantOverrides(
                "Mode=1",
                OverrideCursor(innerScope, OverridePathNode(innerPath, "Mode=1", 0)),
            )
        assertThat(resolvedVarLeak.ancestorStylesInnerToOuter).isEmpty()
        assertThat(resolvedVarLeak.viewData).isNull()

        val resolvedSetLeak =
            resolveDescendantOverrides(
                "InnerSet",
                OverrideCursor(innerScope, OverridePathNode(innerPath, "InnerSet", 0)),
            )
        assertThat(resolvedSetLeak.ancestorStylesInnerToOuter).isEmpty()
        assertThat(resolvedSetLeak.viewData).isNull()

        // Bare "" key on immediate scope is ignored, while path-keyed "" resolves cleanly.
        val resolvedOuterEmptyBare =
            resolveDescendantOverrides(
                "",
                OverrideCursor(outerScope, OverridePathNode(null, "", 0)),
            )
        assertThat(resolvedOuterEmptyBare.viewData).isNull()

        val resolvedInnerEmptyPath =
            resolveDescendantOverrides(
                "",
                OverrideCursor(innerScope, OverridePathNode(innerPath, "", 0)),
            )
        assertThat(resolvedInnerEmptyPath.viewData?.text?.content).isEqualTo("PathEmptyResolved")

        // Nested "Label": matches inner bare "Label" (immediate) + outer path override, while
        // ignoring outer bare "Label". Inner-to-outer style order keeps outer style last; inner
        // text survives because outer path override was style-only.
        val resolvedLabel =
            resolveDescendantOverrides(
                "Label",
                OverrideCursor(innerScope, OverridePathNode(innerPath, "Label", 0)),
            )
        assertThat(resolvedLabel.ancestorStylesInnerToOuter).hasSize(2)
        assertThat(resolvedLabel.ancestorStylesInnerToOuter[0].nodeStyle.opacity).isEqualTo(0.8f)
        assertThat(resolvedLabel.ancestorStylesInnerToOuter[1].nodeStyle.opacity).isEqualTo(0.4f)
        assertThat(resolvedLabel.viewData?.text?.content).isEqualTo("InnerText")
    }

    @Test
    fun resolveComponentRootOverridesChecksSetFallbackNameAndAncestorPathOnly() {
        val outerInfo = componentInfo {
            id = "outer_id"
            name = "Outer"
            overridesTable.put(
                "Inner",
                componentOverrides {
                    style = viewStyle { nodeStyle = nodeStyle { opacity = 0.1f } }
                },
            )
            overridesTable.put(
                OverridePathKey.encode(listOf("Inner" to 1)),
                componentOverrides {
                    style = viewStyle { nodeStyle = nodeStyle { opacity = 0.35f } }
                },
            )
        }
        val innerInfoWithNameRoot = componentInfo {
            id = "inner_id"
            name = "State=On"
            componentSetName = "Toggle"
            overridesTable.put(
                "State=On",
                componentOverrides {
                    style = viewStyle { nodeStyle = nodeStyle { opacity = 0.7f } }
                    viewData = viewData { text = text { content = "OwnRootText" } }
                },
            )
        }

        val outerScope = OverrideScope(null, outerInfo, rootPathDepth = 0)
        val resolved0 =
            resolveComponentRootOverrides(
                innerInfoWithNameRoot,
                OverrideCursor(outerScope, OverridePathNode(null, "Inner", 0)),
            )
        assertThat(resolved0.ownRootStyle?.nodeStyle?.opacity).isEqualTo(0.7f)
        assertThat(resolved0.ancestorStylesInnerToOuter).isEmpty()
        assertThat(resolved0.viewData?.text?.content).isEqualTo("OwnRootText")

        val resolved1 =
            resolveComponentRootOverrides(
                innerInfoWithNameRoot,
                OverrideCursor(outerScope, OverridePathNode(null, "Inner", 1)),
            )
        assertThat(resolved1.ownRootStyle?.nodeStyle?.opacity).isEqualTo(0.7f)
        assertThat(resolved1.ancestorStylesInnerToOuter).hasSize(1)
        assertThat(resolved1.ancestorStylesInnerToOuter[0].nodeStyle.opacity).isEqualTo(0.35f)
    }

    @Test
    fun overrideScopeWithEmptyTablePreservesHasOverridesInChainFromOuterAncestor() {
        val outerInfo = componentInfo {
            id = "outer_id"
            name = "Outer"
            overridesTable.put(
                OverridePathKey.encode(listOf("Mid" to 0, "Leaf" to 0)),
                componentOverrides {
                    viewData = viewData { text = text { content = "OuterToMidLeaf" } }
                },
            )
        }
        val midInfoEmpty = componentInfo {
            id = "mid_id"
            name = "MidComp"
        }

        val outerScope = OverrideScope(null, outerInfo, rootPathDepth = 0)
        val midPath = OverridePathNode(null, "Mid", 0)
        val midScope = OverrideScope(outerScope, midInfoEmpty, rootPathDepth = midPath.depth)
        assertThat(midScope.hasOverridesInChain).isTrue()

        val resolved =
            resolveDescendantOverrides(
                "Leaf",
                OverrideCursor(midScope, OverridePathNode(midPath, "Leaf", 0)),
            )
        assertThat(resolved.viewData?.text?.content).isEqualTo("OuterToMidLeaf")
    }
}
