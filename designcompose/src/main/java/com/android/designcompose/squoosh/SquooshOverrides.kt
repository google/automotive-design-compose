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

import androidx.annotation.VisibleForTesting
import com.android.designcompose.definition.view.ComponentInfo
import com.android.designcompose.definition.view.ComponentOverrides
import com.android.designcompose.definition.view.ViewData
import com.android.designcompose.definition.view.ViewStyle
import com.android.designcompose.definition.view.styleOrNull
import com.android.designcompose.definition.view.viewDataOrNull
import com.android.designcompose.utils.mergeStyles

/**
 * Canonical structural-path key codec for `ComponentInfo.overrides_table` (`dc_version = 28`).
 *
 * Mirrors `crates/dc_bundle/src/definition/override_key.rs` verbatim:
 * - Prefix: `"\u001fpath:"`
 * - Segments: `<escaped_name>\u001e<same_name_sibling_ordinal>` separated by `'\u001f'`
 * - Escaping: `'\u001b'` -> `"\u001b\u001b"`, `'\u001f'` -> `"\u001bF"`, `'\u001e'` -> `"\u001bE"`
 *
 * Legacy `.dcf` files store bare `view.name` keys for descendants and `componentSetName` (or
 * `componentInfo.name`) for component roots.
 */
internal object OverridePathKey {
    // LINT.IfChange(override_key_wire_format)
    const val OVERRIDE_PATH_PREFIX = "\u001fpath:"
    const val OVERRIDE_PATH_SEGMENT_SEP = '\u001f'
    const val OVERRIDE_PATH_ORDINAL_SEP = '\u001e'
    const val OVERRIDE_PATH_ESCAPE = '\u001b'

    // LINT.ThenChange(crates/dc_bundle/src/definition/override_key.rs:override_key_wire_format)

    fun isPathKey(key: String): Boolean = key.startsWith(OVERRIDE_PATH_PREFIX)

    @VisibleForTesting
    fun encode(segments: List<Pair<String, Int>>): String {
        require(segments.isNotEmpty()) { "Override path requires at least one segment" }
        return serializeSegments(segments.size) { index -> segments[index] }
    }

    /**
     * Encodes the relative path from [rootPathDepth] down to [path], or returns `null` if [path] is
     * not strictly deeper than [rootPathDepth].
     */
    fun encodeFromPath(path: OverridePathNode, rootPathDepth: Int): String? {
        val count = path.depth - rootPathDepth
        if (count <= 0) return null

        val nodes = arrayOfNulls<OverridePathNode>(count)
        var cur: OverridePathNode? = path
        var idx = count - 1
        while (cur != null && cur.depth > rootPathDepth && idx >= 0) {
            nodes[idx--] = cur
            cur = cur.parent
        }
        if (idx != -1) return null

        return serializeSegments(count) { index ->
            val node = nodes[index]!!
            node.name to node.siblingOrdinal
        }
    }

    private inline fun serializeSegments(
        count: Int,
        segmentAt: (Int) -> Pair<String, Int>,
    ): String {
        val sb = StringBuilder(OVERRIDE_PATH_PREFIX.length + count * 16)
        sb.append(OVERRIDE_PATH_PREFIX)
        for (i in 0 until count) {
            if (i > 0) sb.append(OVERRIDE_PATH_SEGMENT_SEP)
            val (name, ordinal) = segmentAt(i)
            appendEscapedSegment(sb, name)
            sb.append(OVERRIDE_PATH_ORDINAL_SEP)
            sb.append(ordinal)
        }
        return sb.toString()
    }

    private fun appendEscapedSegment(out: StringBuilder, name: String) {
        var needsEscape = false
        for (i in name.indices) {
            val ch = name[i]
            if (
                ch == OVERRIDE_PATH_ESCAPE ||
                    ch == OVERRIDE_PATH_SEGMENT_SEP ||
                    ch == OVERRIDE_PATH_ORDINAL_SEP
            ) {
                needsEscape = true
                break
            }
        }
        if (!needsEscape) {
            out.append(name)
            return
        }
        for (i in name.indices) {
            when (val ch = name[i]) {
                OVERRIDE_PATH_ESCAPE -> out.append("\u001b\u001b")
                OVERRIDE_PATH_SEGMENT_SEP -> out.append("\u001bF")
                OVERRIDE_PATH_ORDINAL_SEP -> out.append("\u001bE")
                else -> out.append(ch)
            }
        }
    }
}

/**
 * Immutable singly-linked structural path from the root of `resolveVariantsRecursively` down to the
 * current view. Uses unresolved placement names (`viewFromTree.name`) and 0-based same-named
 * sibling ordinals so paths remain stable across variant swaps.
 */
internal class OverridePathNode(
    val parent: OverridePathNode?,
    val name: String,
    val siblingOrdinal: Int,
) {
    val depth: Int = (parent?.depth ?: 0) + 1
}

/** Enclosing component scope chain kept separate from [ParentComponentData] allocator keys. */
internal class OverrideScope(
    val parent: OverrideScope?,
    val componentInfo: ComponentInfo,
    val rootPathDepth: Int,
) {
    val hasOverridesInChain: Boolean =
        componentInfo.overridesTableCount > 0 || (parent?.hasOverridesInChain == true)
}

/** Traversal cursor carrying enclosing override scopes and structural path for child lookup. */
internal class OverrideCursor(val scope: OverrideScope? = null, val path: OverridePathNode? = null)

internal data class ResolvedOverrides(
    val ownRootStyle: ViewStyle?,
    val ancestorStylesInnerToOuter: List<ViewStyle>,
    val viewData: ViewData?,
)

/**
 * Resolves overrides for a component instance root:
 * - Own root override from [componentInfo]: tries legacy `componentSetName` first, falling back to
 *   `componentInfo.name` (current producer).
 * - Ancestor overrides from [overrideCursor]: matches only structural-path keys targeting this
 *   nested instance so bare names in outer components never clobber nested component roots.
 */
internal fun resolveComponentRootOverrides(
    componentInfo: ComponentInfo,
    overrideCursor: OverrideCursor?,
): ResolvedOverrides {
    val ownOverride =
        if (componentInfo.overridesTableCount == 0) {
            null
        } else {
            componentInfo.componentSetName
                .takeIf { it.isNotEmpty() }
                ?.let { componentInfo.overridesTableMap[it] }
                ?: componentInfo.name
                    .takeIf { it.isNotEmpty() }
                    ?.let { componentInfo.overridesTableMap[it] }
        }

    val (ancestorStyles, ancestorViewData) =
        collectAncestorOverrides(
            startingScope = overrideCursor?.scope,
            overridePath = overrideCursor?.path,
            immediateBareName = null,
        )

    return ResolvedOverrides(
        ownRootStyle = ownOverride?.styleOrNull,
        ancestorStylesInnerToOuter = ancestorStyles,
        viewData = ancestorViewData ?: ownOverride?.viewDataOrNull,
    )
}

/**
 * Resolves overrides for a non-component descendant view across [overrideCursor]:
 * - Immediate enclosing scope checks structural-path key first, falling back to bare `viewName`
 *   when non-empty and not colliding with root keys or path-key prefix.
 * - Outer ancestor scopes match strictly by structural-path key so generic names inside nested
 *   components are never clobbered.
 */
internal fun resolveDescendantOverrides(
    viewName: String,
    overrideCursor: OverrideCursor?,
): ResolvedOverrides {
    val (ancestorStyles, ancestorViewData) =
        collectAncestorOverrides(
            startingScope = overrideCursor?.scope,
            overridePath = overrideCursor?.path,
            immediateBareName = viewName,
        )
    return ResolvedOverrides(
        ownRootStyle = null,
        ancestorStylesInnerToOuter = ancestorStyles,
        viewData = ancestorViewData,
    )
}

private fun collectAncestorOverrides(
    startingScope: OverrideScope?,
    overridePath: OverridePathNode?,
    immediateBareName: String?,
): Pair<List<ViewStyle>, ViewData?> {
    if (startingScope == null || !startingScope.hasOverridesInChain) {
        return emptyList<ViewStyle>() to null
    }

    var ancestorStyles: ArrayList<ViewStyle>? = null
    var resolvedViewData: ViewData? = null
    var scope: OverrideScope? = startingScope
    var isImmediate = true

    while (scope != null && scope.hasOverridesInChain) {
        if (scope.componentInfo.overridesTableCount > 0) {
            val entry =
                lookupEntryInScope(
                    scope = scope,
                    overridePath = overridePath,
                    bareName = if (isImmediate) immediateBareName else null,
                )
            if (entry != null) {
                entry.styleOrNull?.let { style ->
                    val list =
                        ancestorStyles ?: ArrayList<ViewStyle>(2).also { ancestorStyles = it }
                    list.add(style)
                }
                // Innermost-to-outermost iteration: outermost non-null ViewData wins.
                entry.viewDataOrNull?.let { resolvedViewData = it }
            }
        }
        isImmediate = false
        scope = scope.parent
    }

    return (ancestorStyles ?: emptyList()) to resolvedViewData
}

private fun lookupEntryInScope(
    scope: OverrideScope,
    overridePath: OverridePathNode?,
    bareName: String?,
): ComponentOverrides? {
    val pathEntry =
        overridePath
            ?.let { OverridePathKey.encodeFromPath(it, scope.rootPathDepth) }
            ?.let { key -> scope.componentInfo.overridesTableMap[key] }
    if (pathEntry != null || bareName.isNullOrEmpty()) {
        return pathEntry
    }
    if (OverridePathKey.isPathKey(bareName)) {
        return null
    }
    val setName = scope.componentInfo.componentSetName
    val compName = scope.componentInfo.name
    val collidesWithRootKey =
        (setName.isNotEmpty() && bareName == setName) ||
            (compName.isNotEmpty() && bareName == compName)
    if (collidesWithRootKey) {
        return null
    }
    return scope.componentInfo.overridesTableMap[bareName]
}

/**
 * Folds ancestor [ViewStyle] overrides in innermost-to-outermost order onto [baseStyle], so outer
 * overrides take precedence on overlapping fields while inner overrides on disjoint fields survive.
 */
internal fun applyAncestorStyles(
    baseStyle: ViewStyle,
    ancestorStylesInnerToOuter: List<ViewStyle>,
): ViewStyle {
    var merged = baseStyle
    for (i in ancestorStylesInnerToOuter.indices) {
        merged = mergeStyles(merged, ancestorStylesInnerToOuter[i])
    }
    return merged
}
