/*
 * Copyright 2024 Google LLC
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

package com.android.designcompose

import androidx.compose.material3.ColorScheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Shapes
import androidx.compose.material3.Typography
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.ReadOnlyComposable
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.colorspace.ColorSpaces
import com.android.designcompose.common.DesignDocId
import com.android.designcompose.definition.element.ColorOrVar
import com.android.designcompose.definition.element.NumOrVar
import com.android.designcompose.definition.element.Variable
import com.android.designcompose.definition.element.VariableMap
import com.android.designcompose.definition.element.VariableValue
import com.android.designcompose.definition.element.copy
import com.android.designcompose.utils.toColor
import kotlin.math.abs
import kotlin.math.cbrt
import kotlin.math.pow

// A variable mode, e.g. "light" or "dark"
typealias VariableMode = String

// A variable collection, e.g. "material-theme" or "my-theme"
typealias VarCollectionName = String

// A mapping of collection names to the current mode for that collection
typealias VariableModeValues = HashMap<VarCollectionName, VariableMode>

// Current variable collection to use
private val LocalVariableCollection = compositionLocalOf<VarCollectionName?> { null }

// Current set of variable modes to use, if overridden in code
private val LocalVariableModeValuesOverride = compositionLocalOf<VariableModeValues?> { null }

// Current set of variable modes to use, as retrieved from the design source
private val LocalVariableModeValuesDoc = compositionLocalOf<VariableModeValues> { hashMapOf() }

// Current boolean value to represent whether we should attempt to override the design specified
// theme with the MaterialTheme
private val LocalVariableUseMaterialTheme = compositionLocalOf { false }

// An accessor class to retrieve the current values of various variable states
object LocalVariableState {
    val collection: VarCollectionName?
        @Composable @ReadOnlyComposable get() = LocalVariableCollection.current

    val modeValues: VariableModeValues?
        @Composable @ReadOnlyComposable get() = LocalVariableModeValuesOverride.current

    val useMaterialTheme: Boolean
        @Composable @ReadOnlyComposable get() = LocalVariableUseMaterialTheme.current

    @Composable
    internal fun hasOverrideModeValues(): Boolean {
        return modeValues != null
    }
}

internal const val MAX_VARIABLE_TRANSITION_DEPTH = 4
private const val FLOAT_EPSILON = 1.1920929e-7f

internal class VariableStateTransition(
    val fromState: VariableState,
    val toState: VariableState,
    val progress: Float,
    val depth: Int = 1,
)

private fun sanitizeUnit(value: Float): Float = if (value.isNaN()) 0f else value.coerceIn(0f, 1f)

private fun clampSrgbColor(color: Color): Color {
    val srgb = if (color.colorSpace == ColorSpaces.Srgb) color else color.convert(ColorSpaces.Srgb)
    return Color(
        red = sanitizeUnit(srgb.red),
        green = sanitizeUnit(srgb.green),
        blue = sanitizeUnit(srgb.blue),
        alpha = sanitizeUnit(srgb.alpha),
        colorSpace = ColorSpaces.Srgb,
    )
}

// Converts an sRGB channel in [0.0, 1.0] to linear light (IEC 61966-2-1 EOTF).
internal fun srgbToLinear(channel: Float): Float {
    val c = sanitizeUnit(channel)
    return when {
        c <= 0.04045f -> c / 12.92f
        c >= 1.0f -> 1.0f
        else -> ((c + 0.055f) / 1.055f).pow(2.4f)
    }
}

// Converts a linear light channel in [0.0, 1.0] to sRGB (IEC 61966-2-1 OETF).
internal fun linearToSrgb(channel: Float): Float {
    val c = sanitizeUnit(channel)
    return when {
        c <= 0.0031308f -> 12.92f * c
        c >= 1.0f -> 1.0f
        else -> 1.055f * c.pow(1.0f / 2.4f) - 0.055f
    }
}

// Computes the CSS Color 4 premultiplied chroma blend factor matching HAR's ColorInterpolator.
// When both endpoints share the same alpha, returns `progress` directly so spring overshoot passes
// through cleanly; when alphas differ, clamps `progress` to [0, 1] so weights stay non-negative.
private fun premultipliedBlendFactor(fromAlpha: Float, toAlpha: Float, progress: Float): Float {
    if (abs(fromAlpha - toAlpha) <= FLOAT_EPSILON) {
        return progress
    }
    val t = progress.coerceIn(0f, 1f)
    val w1 = fromAlpha * (1f - t)
    val w2 = toAlpha * t
    val sum = w1 + w2
    return if (sum <= FLOAT_EPSILON) t else w2 / sum
}

// Interpolates two colors in perceptual Oklab matching HAR's ColorInterpolator::oklab():
// IEC 61966-2-1 sRGB EOTF/OETF, Bjorn Ottosson reference Oklab matrices, transparent-endpoint RGB
// preservation, and CSS Color 4 premultiplied chroma weighting for differing alphas.
internal fun lerpVariableColor(start: Color, stop: Color, fraction: Float): Color {
    if (fraction.isNaN() || fraction == 1f || fraction == Float.POSITIVE_INFINITY) {
        return clampSrgbColor(stop)
    }
    if (fraction == 0f || fraction == Float.NEGATIVE_INFINITY) {
        return clampSrgbColor(start)
    }
    val f = clampSrgbColor(start)
    val t = clampSrgbColor(stop)
    if (f == t) return f

    val alpha = (f.alpha + (t.alpha - f.alpha) * fraction).coerceIn(0f, 1f)

    // Preserve visible chromaticity when fading to or from a fully transparent endpoint
    // (such as rgba(0, 0, 0, 0)) to avoid dark mid-transition fringes.
    if (f.alpha <= 0f && t.alpha > 0f) {
        return Color(t.red, t.green, t.blue, alpha, ColorSpaces.Srgb)
    }
    if (t.alpha <= 0f && f.alpha > 0f) {
        return Color(f.red, f.green, f.blue, alpha, ColorSpaces.Srgb)
    }

    val u = premultipliedBlendFactor(f.alpha, t.alpha, fraction)

    val linFromR = srgbToLinear(f.red)
    val linFromG = srgbToLinear(f.green)
    val linFromB = srgbToLinear(f.blue)

    val linToR = srgbToLinear(t.red)
    val linToG = srgbToLinear(t.green)
    val linToB = srgbToLinear(t.blue)

    val fl =
        cbrt((0.41222146f * linFromR + 0.53633255f * linFromG + 0.051445995f * linFromB).toDouble())
            .toFloat()
    val fm =
        cbrt((0.2119035f * linFromR + 0.6806995f * linFromG + 0.10739696f * linFromB).toDouble())
            .toFloat()
    val fs =
        cbrt((0.08830246f * linFromR + 0.28171885f * linFromG + 0.6299787f * linFromB).toDouble())
            .toFloat()
    val labFromL = 0.21045426f * fl + 0.7936178f * fm - 0.004072047f * fs
    val labFromA = 1.9779985f * fl - 2.4285922f * fm + 0.4505937f * fs
    val labFromB = 0.025904037f * fl + 0.78277177f * fm - 0.80867577f * fs

    val tl =
        cbrt((0.41222146f * linToR + 0.53633255f * linToG + 0.051445995f * linToB).toDouble())
            .toFloat()
    val tm =
        cbrt((0.2119035f * linToR + 0.6806995f * linToG + 0.10739696f * linToB).toDouble())
            .toFloat()
    val ts =
        cbrt((0.08830246f * linToR + 0.28171885f * linToG + 0.6299787f * linToB).toDouble())
            .toFloat()
    val labToL = 0.21045426f * tl + 0.7936178f * tm - 0.004072047f * ts
    val labToA = 1.9779985f * tl - 2.4285922f * tm + 0.4505937f * ts
    val labToB = 0.025904037f * tl + 0.78277177f * tm - 0.80867577f * ts

    val oklabL = labFromL + (labToL - labFromL) * u
    val oklabA = labFromA + (labToA - labFromA) * u
    val oklabB = labFromB + (labToB - labFromB) * u

    val lPrime = oklabL + 0.39633778f * oklabA + 0.21580376f * oklabB
    val mPrime = oklabL - 0.105561346f * oklabA - 0.06385417f * oklabB
    val sPrime = oklabL - 0.08948418f * oklabA - 1.2914855f * oklabB
    val l = lPrime * lPrime * lPrime
    val m = mPrime * mPrime * mPrime
    val s = sPrime * sPrime * sPrime

    val outLinR = 4.0767417f * l - 3.3077116f * m + 0.23096994f * s
    val outLinG = -1.268438f * l + 2.6097574f * m - 0.34131938f * s
    val outLinB = -0.0041960864f * l - 0.7034186f * m + 1.7076147f * s

    return Color(
        red = linearToSrgb(outLinR),
        green = linearToSrgb(outLinG),
        blue = linearToSrgb(outLinB),
        alpha = alpha,
        colorSpace = ColorSpaces.Srgb,
    )
}

internal fun lerpVariableNumber(start: Float, stop: Float, fraction: Float): Float {
    if (fraction.isNaN() || fraction == 1f || fraction == Float.POSITIVE_INFINITY) return stop
    if (fraction == 0f || fraction == Float.NEGATIVE_INFINITY) return start
    if (start == stop) return stop
    return start + (stop - start) * fraction
}

private fun collapseOldestTransition(state: VariableState): VariableState {
    val t = state.transition ?: return state
    if (t.fromState.transition == null) {
        return if (t.progress >= 0.5f) t.toState else t.fromState
    }
    val collapsedFrom = collapseOldestTransition(t.fromState)
    val newDepth = (collapsedFrom.transition?.depth ?: 0) + 1
    return VariableState(
        varCollection = state.varCollection,
        varModeValues = state.varModeValues,
        useMaterialTheme = state.useMaterialTheme,
        materialColorScheme = state.materialColorScheme,
        materialTypography = state.materialTypography,
        materialShapes = state.materialShapes,
        hasModeOverride = state.hasModeOverride,
        transition =
            VariableStateTransition(
                fromState = collapsedFrom,
                toState = t.toState,
                progress = t.progress,
                depth = newDepth,
            ),
    )
}

// This class takes a snapshot of the current state of all variable values, including the current
// collection, modes, and material theme values. Since the current values must be retrieved from
// a composable function but is needed by non-composable functions, we construct this snapshot
// and pass it to the non-composable functions
internal class VariableState(
    val varCollection: VarCollectionName? = null,
    val varModeValues: VariableModeValues? = null,
    val useMaterialTheme: Boolean = false,
    val materialColorScheme: ColorScheme? = null,
    val materialTypography: Typography? = null,
    val materialShapes: Shapes? = null,
    val hasModeOverride: Boolean = varModeValues != null,
    val transition: VariableStateTransition? = null,
) {
    companion object {
        @Composable
        fun create(updatedModeValues: VariableModeValues? = null): VariableState {
            val modeValues = updatedModeValues ?: LocalVariableState.modeValues
            return VariableState(
                varCollection = LocalVariableState.collection,
                varModeValues = modeValues?.let { VariableModeValues(it) },
                useMaterialTheme = LocalVariableState.useMaterialTheme,
                materialColorScheme = MaterialTheme.colorScheme,
                materialTypography = MaterialTheme.typography,
                materialShapes = MaterialTheme.shapes,
                hasModeOverride = modeValues != null,
            )
        }
    }

    fun hasSameVariables(other: VariableState): Boolean {
        if (this === other) return true
        if (varCollection != other.varCollection) return false
        if (hasModeOverride != other.hasModeOverride) return false
        if (varModeValues != other.varModeValues) return false
        if (useMaterialTheme != other.useMaterialTheme) return false
        if (
            useMaterialTheme &&
                !MaterialThemeValues.hasSameColors(materialColorScheme, other.materialColorScheme)
        ) {
            return false
        }
        return true
    }

    fun withTransition(fromState: VariableState, progress: Float): VariableState {
        if (progress.isNaN() || progress == 1f || progress == Float.POSITIVE_INFINITY) return this
        val effectiveProgress = if (progress == Float.NEGATIVE_INFINITY) 0f else progress
        var boundedFrom = fromState
        while ((boundedFrom.transition?.depth ?: 0) >= MAX_VARIABLE_TRANSITION_DEPTH) {
            boundedFrom = collapseOldestTransition(boundedFrom)
        }
        val depth = (boundedFrom.transition?.depth ?: 0) + 1
        return VariableState(
            varCollection = varCollection,
            varModeValues = varModeValues,
            useMaterialTheme = useMaterialTheme,
            materialColorScheme = materialColorScheme,
            materialTypography = materialTypography,
            materialShapes = materialShapes,
            hasModeOverride = hasModeOverride,
            transition =
                VariableStateTransition(
                    fromState = boundedFrom,
                    toState = this,
                    progress = effectiveProgress,
                    depth = depth,
                ),
        )
    }

    // Create a copy of this VariableState, replacing any explicitly set mode values with those
    // passed in. Return the new copy.
    fun copyWithModeValues(explicitModeValues: Map<String, String>): VariableState {
        if (explicitModeValues.isEmpty()) return this
        val newModeValues = mergeExplicitModeValues(this.varModeValues, explicitModeValues)
        val copiedTransition =
            this.transition?.let { t ->
                VariableStateTransition(
                    fromState = t.fromState.copyWithModeValues(explicitModeValues),
                    toState = t.toState.copyWithModeValues(explicitModeValues),
                    progress = t.progress,
                    depth = t.depth,
                )
            }
        return VariableState(
            this.varCollection,
            newModeValues,
            this.useMaterialTheme,
            this.materialColorScheme,
            this.materialTypography,
            this.materialShapes,
            this.hasModeOverride,
            copiedTransition,
        )
    }

    // Apply node-level explicit variable modes only to endpoints that do not have a programmatic
    // mode override (`DesignVariableModeValues`), preserving per-endpoint behavior across
    // transitions between overridden and non-overridden mode states.
    fun applyExplicitModeValues(explicitModeValues: Map<String, String>): VariableState {
        if (explicitModeValues.isEmpty()) return this
        if (this.hasModeOverride && this.transition == null) return this
        val newModeValues =
            if (!this.hasModeOverride) {
                mergeExplicitModeValues(this.varModeValues, explicitModeValues)
            } else {
                this.varModeValues
            }
        val copiedTransition =
            this.transition?.let { t ->
                VariableStateTransition(
                    fromState = t.fromState.applyExplicitModeValues(explicitModeValues),
                    toState = t.toState.applyExplicitModeValues(explicitModeValues),
                    progress = t.progress,
                    depth = t.depth,
                )
            }
        return VariableState(
            this.varCollection,
            newModeValues,
            this.useMaterialTheme,
            this.materialColorScheme,
            this.materialTypography,
            this.materialShapes,
            this.hasModeOverride,
            copiedTransition,
        )
    }
}

private fun mergeExplicitModeValues(
    existing: VariableModeValues?,
    explicitModeValues: Map<String, String>,
): VariableModeValues {
    val newModeValues = existing?.let { VariableModeValues(it) } ?: VariableModeValues()
    // The mode values passed in are in the format of collection ID -> mode ID. Convert this to
    // collection name -> mode name.
    explicitModeValues.forEach { (collectionId, modeId) ->
        val collection = VariableManager.getCollection(collectionId)
        collection?.let { c ->
            val mode = c.modeIdHashMap[modeId]
            mode?.let { m -> newModeValues[c.name] = m.name }
        }
    }
    return newModeValues
}

// Declare a CompositionLocal object of the specified variable collection. If null, no collection is
// set and whatever collection variables refer to will be used
@Composable
fun DesignVariableCollection(collection: VarCollectionName?, content: @Composable () -> Unit) =
    if (collection != null)
        CompositionLocalProvider(LocalVariableCollection provides collection) { content() }
    else content()

// Declare a CompositionLocal object of the specified mode values. If null, no mode is set and
// whatever mode values are set in the node are used, or the default mode of the collection.
@Composable
fun DesignVariableModeValues(modeValues: VariableModeValues?, content: @Composable () -> Unit) =
    if (modeValues != null)
        CompositionLocalProvider(LocalVariableModeValuesOverride provides modeValues) { content() }
    else content()

// Declare a CompositionLocal object of the specified mode values explicitly set from a view. If
// null, no mode is set and whatever mode values are set in the node are used, or the default mode
// of the collection.
@Composable
internal fun DesignVariableExplicitModeValues(
    modeValues: VariableModeValues?,
    content: @Composable () -> Unit,
) =
    if (modeValues != null)
        CompositionLocalProvider(LocalVariableModeValuesDoc provides modeValues) { content() }
    else content()

// Declare a CompositionLocal object to specify whether the current MaterialTheme should be looked
// up and used in place of variable values, if the variables are MaterialTheme variables.
@Composable
fun DesignMaterialThemeProvider(useMaterialTheme: Boolean = true, content: @Composable () -> Unit) =
    CompositionLocalProvider(LocalVariableUseMaterialTheme provides useMaterialTheme) { content() }

// VariableManager holds the VariableMap retrieved from the design file and has functions to find
// the value of a variable from the variable ID.
internal object VariableManager {
    // Since we can have variables from multiple documents, store a variable map for each document
    private val docVarMap: HashMap<String, VariableMap> = HashMap()
    // A global variable map containing entries from all documents. We currently don't support
    // duplicate variable names across multiple documents.
    private var varMap: VariableMap = VariableMap.getDefaultInstance()

    private lateinit var currentDocId: DesignDocId

    internal fun init(docId: DesignDocId, map: VariableMap) {

        varMap =
            varMap.copy {
                // Remove old entries for docId
                val oldVarMap = docVarMap[docId.id]
                oldVarMap?.collectionsByIdMap?.forEach { this.collectionsById.remove(it.key) }
                oldVarMap?.collectionIdsByNameMap?.forEach {
                    this.collectionIdsByName.remove(it.key)
                }
                oldVarMap?.variablesByIdMap?.forEach { this.variablesById.remove(it.key) }
                oldVarMap?.variableNameIdMapsByCidMap?.forEach {
                    this.variableNameIdMapsByCid.remove(it.key)
                }

                // Add new entries for docId
                docVarMap[docId.id] = map
                this.collectionsById.putAll(map.collectionsByIdMap)
                this.collectionIdsByName.putAll(map.collectionIdsByNameMap)
                this.variablesById.putAll(map.variablesByIdMap)
                this.variableNameIdMapsByCid.putAll(map.variableNameIdMapsByCidMap)
            }
        currentDocId = docId
    }

    // If the developer has not explicitly set variable override values, check to see if any
    // variable modes have been set on this node. If so, return the modeValues set.
    @Composable
    internal fun currentModeValues(
        explicitVariableModes: MutableMap<String, String>
    ): VariableModeValues? {
        var modeValues: VariableModeValues? = null
        if (!LocalVariableState.hasOverrideModeValues()) {
            if (explicitVariableModes.isNotEmpty()) {
                val modes = explicitVariableModes
                modeValues = updateVariableStateFromModeValues(modes)
            } else {
                modeValues = LocalVariableModeValuesDoc.current
            }
        }
        return modeValues
    }

    // Given a set of explicitly set mode values on a node, create a VariableModeValues hash
    // combining the current mode values with the values passed in.
    @Composable
    internal fun updateVariableStateFromModeValues(
        modeValues: MutableMap<String, String>
    ): VariableModeValues {
        val newModeValues = VariableModeValues(LocalVariableModeValuesDoc.current)
        modeValues.forEach { (collectionId, modeId) ->
            val collection = varMap.collectionsByIdMap[collectionId]
            collection?.let { c ->
                val mode = c.modeIdHashMap[modeId]
                mode?.let { m -> newModeValues[c.name] = m.name }
            }
        }
        return newModeValues
    }

    // Return the collection given the collection ID
    internal fun getCollection(
        collectionId: String
    ): com.android.designcompose.definition.element.Collection? {
        return varMap.collectionsByIdMap[collectionId]
    }

    // Given a variable ID, return the color associated with it
    internal fun getColor(varId: String, fallback: Color?, variableState: VariableState): Color? {
        variableState.transition?.let { t ->
            if (t.progress == 0f || t.progress == Float.NEGATIVE_INFINITY) {
                return getColor(varId, fallback, t.fromState)
            }
            if (t.progress.isNaN() || t.progress == 1f || t.progress == Float.POSITIVE_INFINITY) {
                return getColor(varId, fallback, t.toState)
            }
            val fromColor = getColor(varId, fallback, t.fromState)
            val toColor = getColor(varId, fallback, t.toState)
            return if (fromColor != null && toColor != null) {
                lerpVariableColor(fromColor, toColor, t.progress)
            } else {
                toColor ?: fromColor
            }
        }
        // Resolve varId into a variable. If a different collection has been set, this will return
        // a variable of the same name from the override collection.
        val variable = resolveVariable(varId, variableState)
        variable?.let { v ->
            return v.getColor(varMap, fallback, variableState)
        }
        Feedback.documentVariableMissingWarning(currentDocId, varId)
        return fallback
    }

    // Given a variable ID, return the number associated with it
    internal fun getNumber(varId: String, fallback: Float?, variableState: VariableState): Float? {
        variableState.transition?.let { t ->
            if (t.progress == 0f || t.progress == Float.NEGATIVE_INFINITY) {
                return getNumber(varId, fallback, t.fromState)
            }
            if (t.progress.isNaN() || t.progress == 1f || t.progress == Float.POSITIVE_INFINITY) {
                return getNumber(varId, fallback, t.toState)
            }
            val fromNum = getNumber(varId, fallback, t.fromState)
            val toNum = getNumber(varId, fallback, t.toState)
            return if (fromNum != null && toNum != null) {
                lerpVariableNumber(fromNum, toNum, t.progress)
            } else {
                toNum ?: fromNum
            }
        }
        val variable = resolveVariable(varId, variableState)
        variable?.let { v ->
            return v.getNumber(varMap, fallback, variableState)
        }
        Feedback.documentVariableMissingWarning(currentDocId, varId)
        return fallback
    }

    // Given a variable ID, return a Variable if it can be found. If an override collection has been
    // set, this will return a variable from that collection if one of the same name exists.
    // Otherwise, this will return the variable with the given ID.
    private fun resolveVariable(varId: String, variableState: VariableState): Variable? {
        val variable = varMap.variablesByIdMap[varId]
        variable?.let { v ->
            // If using material theme, return the variable since we don't need to resolve it based
            // on an overridden collection
            if (variableState.useMaterialTheme) return v
            val collectionOverride = variableState.varCollection
            collectionOverride?.let { cName ->
                val collectionId = varMap.collectionIdsByNameMap[cName]
                collectionId?.let { cId ->
                    val nameMap = varMap.variableNameIdMapsByCidMap[cId]
                    nameMap?.let { nMap ->
                        val resolvedVarId = nMap.m[v.name]
                        resolvedVarId?.let { newVarId ->
                            return varMap.variablesByIdMap[newVarId]
                        }
                    }
                }
            }
            return v
        }
        return null
    }

    // Retrieve the VariableValue from this variable given the current variable state
    private fun Variable.getValue(
        variableMap: VariableMap,
        variableState: VariableState,
    ): VariableValue? {
        val collection = variableMap.collectionsByIdMap[variableCollectionId]
        collection?.let { c ->
            val modeName = variableState.varModeValues?.get(c.name)
            val modeId =
                modeName?.let { mName -> c.modeNameHashMap[mName] }
                    ?: c.modeIdHashMap[c.defaultModeId]
                        ?.id // Fallback to default mode in collection
            modeId?.let { mId ->
                return valuesByMode.valuesByModeMap[mId]
            }
        }
        return null
    }

    // Return this variable's color given the current variable state.
    private fun Variable.getColor(
        variableMap: VariableMap,
        fallback: Color?,
        variableState: VariableState,
    ): Color? {
        // Use the material theme override if one exists
        MaterialThemeValues.getColor(name, variableCollectionId, variableState)?.let {
            return it
        }
        val value = getValue(variableMap, variableState)
        return when (value?.valueCase) {
            VariableValue.ValueCase.COLOR -> value.color.toColor()
            VariableValue.ValueCase.ALIAS -> getColor(value.alias, fallback, variableState)

            else -> null
        }
    }

    // Return this variable's number given the current variable state.
    private fun Variable.getNumber(
        variableMap: VariableMap,
        fallback: Float?,
        variableState: VariableState,
    ): Float? {
        val value = getValue(variableMap, variableState)
        return when (value?.valueCase) {
            VariableValue.ValueCase.NUMBER -> value.number
            VariableValue.ValueCase.ALIAS -> getNumber(value.alias, fallback, variableState)

            else -> null
        }
    }
}

// Return the value out of a NumOrVar enum.
internal fun NumOrVar.getValue(variableState: VariableState): Float {
    return when (this.numOrVarTypeCase) {
        NumOrVar.NumOrVarTypeCase.NUM -> num
        NumOrVar.NumOrVarTypeCase.VAR ->
            VariableManager.getNumber(`var`.id, `var`.fallback, variableState) ?: 0F
        else -> 0F
    }
}

// Return the value of a ColorOrVar enum
internal fun ColorOrVar.getValue(variableState: VariableState): Color? {
    return when (this.colorOrVarTypeCase) {
        ColorOrVar.ColorOrVarTypeCase.COLOR -> color.toColor()
        ColorOrVar.ColorOrVarTypeCase.VAR -> {
            val fallback = `var`.fallback.toColor()
            VariableManager.getColor(`var`.id, fallback, variableState)
        }
        else -> null
    }
}
