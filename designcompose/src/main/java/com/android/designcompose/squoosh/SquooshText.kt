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

import android.content.Context
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shadow
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.ParagraphIntrinsics
import androidx.compose.ui.text.PlatformTextStyle
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.LineHeightStyle
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import com.android.designcompose.CustomizationContext
import com.android.designcompose.DesignSettings
import com.android.designcompose.DocContent
import com.android.designcompose.TextMeasureData
import com.android.designcompose.VariableManager
import com.android.designcompose.VariableState
import com.android.designcompose.definition.element.Background
import com.android.designcompose.definition.element.ColorOrVar
import com.android.designcompose.definition.element.LineHeight.LineHeightTypeCase
import com.android.designcompose.definition.element.NumOrVar
import com.android.designcompose.definition.element.TextDecoration
import com.android.designcompose.definition.element.colorOrNull
import com.android.designcompose.definition.modifier.TextShadow
import com.android.designcompose.definition.view.StyledTextRun
import com.android.designcompose.definition.view.View
import com.android.designcompose.definition.view.ViewData
import com.android.designcompose.definition.view.fontSizeOrNull
import com.android.designcompose.definition.view.fontWeightOrNull
import com.android.designcompose.definition.view.styleOrNull
import com.android.designcompose.definition.view.styledTextOrNull
import com.android.designcompose.definition.view.textColorOrNull
import com.android.designcompose.definition.view.textOrNull
import com.android.designcompose.definition.view.textShadowOrNull
import com.android.designcompose.getBrush
import com.android.designcompose.getText
import com.android.designcompose.getTextState
import com.android.designcompose.getTextStyle
import com.android.designcompose.getValue
import com.android.designcompose.utils.asBrush
import com.android.designcompose.utils.blurFudgeFactor
import com.android.designcompose.utils.getTextContent
import com.android.designcompose.utils.isAutoWidthText
import com.android.designcompose.utils.protoVersionsFontColor
import kotlin.math.roundToInt

val newlineRegex = Regex("\\R+")
val lineSeparator: String? = System.getProperty("line.separator")

private fun normalizeNewlines(text: String): String {
    if (lineSeparator != null) return text.replace(newlineRegex, lineSeparator)
    return text
}

internal data class LayoutTextVarBinding(
    val varId: String,
    val fallback: Float,
    val explicitModes: Map<String, String>? = null,
)

internal fun hasChangedLayoutTextVariables(
    bindings: List<LayoutTextVarBinding>,
    fromState: VariableState,
    toState: VariableState,
): Boolean {
    if (bindings.isEmpty()) return false
    for (binding in bindings) {
        val fromEffective =
            binding.explicitModes?.let { fromState.applyExplicitModeValues(it) } ?: fromState
        val toEffective =
            binding.explicitModes?.let { toState.applyExplicitModeValues(it) } ?: toState
        val fromVal = VariableManager.getNumber(binding.varId, binding.fallback, fromEffective)
        val toVal = VariableManager.getNumber(binding.varId, binding.fallback, toEffective)
        if (fromVal != toVal) return true
    }
    return false
}

internal fun Background.hasColorVariable(): Boolean {
    if (hasSolid() && solid.colorOrVarTypeCase == ColorOrVar.ColorOrVarTypeCase.VAR) return true
    if (hasLinearGradient()) {
        if (
            linearGradient.colorStopsList.any {
                it.colorOrNull?.colorOrVarTypeCase == ColorOrVar.ColorOrVarTypeCase.VAR
            }
        ) {
            return true
        }
    }
    if (hasRadialGradient()) {
        if (
            radialGradient.colorStopsList.any {
                it.colorOrNull?.colorOrVarTypeCase == ColorOrVar.ColorOrVarTypeCase.VAR
            }
        ) {
            return true
        }
    }
    if (hasAngularGradient()) {
        if (
            angularGradient.colorStopsList.any {
                it.colorOrNull?.colorOrVarTypeCase == ColorOrVar.ColorOrVarTypeCase.VAR
            }
        ) {
            return true
        }
    }
    return false
}

internal fun buildSquooshTextShadow(
    textShadow: TextShadow?,
    density: Density,
    variableState: VariableState,
): Shadow? =
    textShadow?.let { ts ->
        Shadow(
            // Ensure that blur radius is never zero, because Compose interprets that as no
            // shadow (rather than as a hard-edged shadow).
            blurRadius = ts.blurRadius * density.density * blurFudgeFactor + 0.1f,
            offset = Offset(ts.offsetX * density.density, ts.offsetY * density.density),
            color = ts.color.getValue(variableState) ?: Color.Transparent,
        )
    }

private fun buildStyledAnnotatedString(
    runs: List<StyledTextRun>,
    fontFamily: FontFamily,
    shadow: Shadow?,
    density: Density,
    document: DocContent,
    appContext: Context,
    variableState: VariableState,
    hyperlinkOffsetMap: LinkedHashMap<Int, String?>?,
): Pair<AnnotatedString, Int> {
    val builder = AnnotatedString.Builder()
    var startIndex = 0
    var metricsHash = 0
    for (run in runs) {
        val style = run.styleOrNull!!
        val textBrushAndOpacity =
            style.textColorOrNull!!.asBrush(appContext, document, density.density, variableState)
        val rawFontWeight = style.fontWeightOrNull!!.weight.getValue(variableState)
        val clampedFontWeight = rawFontWeight.roundToInt().coerceIn(1, 1000)
        val clampedFontSize = style.fontSizeOrNull!!.getValue(variableState).coerceAtLeast(0f)
        metricsHash = 31 * metricsHash + clampedFontWeight
        metricsHash = 31 * metricsHash + clampedFontSize.toBits()
        builder.pushStyle(
            (SpanStyle(
                brush = textBrushAndOpacity?.first,
                alpha = textBrushAndOpacity?.second ?: 1.0f,
                fontSize = clampedFontSize.sp,
                fontWeight = FontWeight(clampedFontWeight),
                shadow = shadow,
                fontStyle =
                    when (style.fontStyle) {
                        com.android.designcompose.definition.element.FontStyle.FONT_STYLE_ITALIC ->
                            FontStyle.Italic
                        else -> FontStyle.Normal
                    },
                fontFamily =
                    DesignSettings.fontFamily(
                        style.takeIf { it.hasFontFamily() }?.fontFamily,
                        fontFamily,
                    ),
                fontFeatureSettings =
                    style.fontFeaturesList.joinToString(", ") { feature ->
                        String(feature.tag.toByteArray())
                    },
                letterSpacing = style.letterSpacing.sp,
                textDecoration =
                    when (style.textDecoration) {
                        TextDecoration.TEXT_DECORATION_UNDERLINE ->
                            androidx.compose.ui.text.style.TextDecoration.Underline

                        TextDecoration.TEXT_DECORATION_STRIKETHROUGH ->
                            androidx.compose.ui.text.style.TextDecoration.LineThrough

                        else -> androidx.compose.ui.text.style.TextDecoration.None
                    },
                // platformStyle = PlatformSpanStyle(includeFontPadding = false),
            ))
        )
        if (run.style.hasHyperlink()) {
            val link = run.style.hyperlink.value
            builder.addLink(LinkAnnotation.Url(link), startIndex, startIndex + run.text.length)
            if (hyperlinkOffsetMap != null) {
                hyperlinkOffsetMap[startIndex] = link
                hyperlinkOffsetMap[startIndex + run.text.length] = null
            }
        }
        startIndex += run.text.length
        builder.append(run.text)
        builder.pop()
    }
    return Pair(builder.toAnnotatedString(), metricsHash)
}

/// A simple generational cache for TextMeasureData, because it is expensive to compute.
internal class TextMeasureCache {
    internal class Entry(
        val data: TextMeasureData,
        val text: String?,
        val customStyle: TextStyle?,
        val customBrush: androidx.compose.ui.graphics.Brush?,
        val annotatedText: String,
        val textStyle: TextStyle,
        val hasVariableBindings: Boolean,
        val variableState: VariableState,
        val layoutVarBindings: List<LayoutTextVarBinding>,
        // XXX: Do we need to use the annotated string? This impl might break localization.
    )

    private var cache: HashMap<Int, Entry> = HashMap()
    private var nextGeneration: HashMap<Int, Entry> = HashMap()

    fun get(layoutId: Int): Entry? {
        return cache[layoutId]
    }

    fun put(layoutId: Int, data: Entry) {
        // Store in the cache as well as nextGeneration because the same TextMeasureCache
        // gets used for the base tree and transition tree without a call to collect between.
        cache[layoutId] = data
        nextGeneration[layoutId] = data
    }

    /// Perform a garbage collection by releasing all of the cache entries that were not
    /// used since the last time `collect` was called. `SquooshRoot` will generate the
    /// base tree and the transition tree between calls to `collect()`.
    fun collect() {
        cache.clear()
        cache.putAll(nextGeneration)
        nextGeneration.clear()
    }
}

/// Take DesignCompose text information, and generate the information required to measure
/// and render text using Compose APIs.
///
/// Internally, this function creates a Compose ParagraphIntrinsics, which does some work
/// on the text in order to quickly answer layout queries. Creating a ParagraphIntrinsics
/// is heavyweight, so we should avoid doing it frequently.
internal fun squooshComputeTextInfo(
    v: View,
    overrideViewData: ViewData?,
    layoutId: Int,
    density: Density,
    document: DocContent,
    customizations: CustomizationContext,
    fontResolver: FontFamily.Resolver,
    variableState: VariableState,
    appContext: Context,
    textMeasureCache: TextMeasureCache,
    textHash: HashSet<String>,
    customizedNodeName: String = v.name,
    explicitModes: Map<String, String>? = null,
    layoutTextVarBindings: MutableList<LayoutTextVarBinding>? = null,
): Pair<TextMeasureData?, TextStyle>? {
    val customizedText =
        customizations.getText(customizedNodeName)
            ?: customizations.getTextState(customizedNodeName)?.value
    val customTextStyle = customizations.getTextStyle(customizedNodeName)
    val fontFamily =
        customTextStyle?.fontFamily
            ?: DesignSettings.fontFamily(
                v.style.nodeStyle.takeIf { it.hasFontFamily() }?.fontFamily
            )

    // Evaluate the custom brush BEFORE the cache check so that
    // brush function changes (e.g., from State updates) invalidate the cache.
    val customBrush = customizations.getBrush(customizedNodeName)

    val cachedText = textMeasureCache.get(layoutId)
    val cacheVariableStateMatches =
        cachedText != null &&
            (!cachedText.hasVariableBindings ||
                (variableState.transition == null &&
                    cachedText.variableState.transition == null &&
                    variableState.hasSameVariables(cachedText.variableState)))
    if (
        cachedText != null &&
            cacheVariableStateMatches &&
            cachedText.text == customizedText &&
            cachedText.customStyle == customTextStyle &&
            cachedText.customBrush == customBrush
    ) {
        if (layoutTextVarBindings != null && cachedText.layoutVarBindings.isNotEmpty()) {
            layoutTextVarBindings.addAll(cachedText.layoutVarBindings)
        }
        textHash.add(cachedText.annotatedText)
        textMeasureCache.put(layoutId, cachedText)
        return Pair(cachedText.data, cachedText.textStyle)
    }

    // Compose only supports a single outset shadow on text; we must use a canvas and perform
    // manual text layout (and editing, and accessibility) to do fancier text.
    val textShadowProto = v.style.nodeStyle.textShadowOrNull
    val shadow = buildSquooshTextShadow(textShadowProto, density, variableState)
    val hasTextShadowVar =
        textShadowProto?.color?.colorOrVarTypeCase == ColorOrVar.ColorOrVarTypeCase.VAR

    val hyperlinkOffsetMap = LinkedHashMap<Int, String?>()
    var styledRunsForDynamicDraw: List<StyledTextRun>? = null
    var hasStyledColorVar = false
    var styledMetricsHash = 0
    val nodeLayoutVarBindings = ArrayList<LayoutTextVarBinding>()

    val annotatedText =
        if (customizedText != null) {
            val builder = AnnotatedString.Builder()
            builder.append(normalizeNewlines(customizedText))
            builder.toAnnotatedString()
        } else {
            val viewText = overrideViewData?.textOrNull ?: v.data.textOrNull
            val viewStyledText = overrideViewData?.styledTextOrNull ?: v.data.styledTextOrNull
            if (viewText != null) {
                val builder = AnnotatedString.Builder()
                val text = normalizeNewlines(getTextContent(appContext, viewText))
                builder.append(text)
                if (v.style.nodeStyle.hasHyperlink()) {
                    val link = v.style.nodeStyle.hyperlink.value
                    builder.addLink(LinkAnnotation.Url(link), 0, text.length)
                    hyperlinkOffsetMap[0] = link
                }
                builder.toAnnotatedString()
            } else if (viewStyledText != null) {
                val runs = getTextContent(appContext, viewStyledText)
                for (run in runs) {
                    val runStyle = run.styleOrNull ?: continue
                    if (runStyle.textColorOrNull?.hasColorVariable() == true) {
                        hasStyledColorVar = true
                    }
                    val runFontSize = runStyle.fontSizeOrNull
                    if (runFontSize?.numOrVarTypeCase == NumOrVar.NumOrVarTypeCase.VAR) {
                        nodeLayoutVarBindings.add(
                            LayoutTextVarBinding(
                                varId = runFontSize.`var`.id,
                                fallback = runFontSize.`var`.fallback,
                                explicitModes = explicitModes,
                            )
                        )
                    }
                    val runWeight = runStyle.fontWeightOrNull?.weight
                    if (runWeight?.numOrVarTypeCase == NumOrVar.NumOrVarTypeCase.VAR) {
                        nodeLayoutVarBindings.add(
                            LayoutTextVarBinding(
                                varId = runWeight.`var`.id,
                                fallback = runWeight.`var`.fallback,
                                explicitModes = explicitModes,
                            )
                        )
                    }
                }
                if (hasStyledColorVar || hasTextShadowVar) {
                    styledRunsForDynamicDraw = runs
                }
                val (styledAnnotated, metricsHash) =
                    buildStyledAnnotatedString(
                        runs = runs,
                        fontFamily = fontFamily,
                        shadow = shadow,
                        density = density,
                        document = document,
                        appContext = appContext,
                        variableState = variableState,
                        hyperlinkOffsetMap = hyperlinkOffsetMap,
                    )
                styledMetricsHash = metricsHash
                styledAnnotated
            } else return null
        }

    val lineHeight =
        customTextStyle?.lineHeight
            ?: when (v.style.nodeStyle.lineHeight.lineHeightTypeCase) {
                LineHeightTypeCase.PIXELS -> v.style.nodeStyle.lineHeight.pixels.sp
                LineHeightTypeCase.PERCENT -> v.style.nodeStyle.lineHeight.percent.em
                else -> TextUnit.Unspecified
            }
    val plainWeightNumOrVar = v.style.nodeStyle.fontWeight.weight
    if (
        customTextStyle?.fontWeight == null &&
            plainWeightNumOrVar.numOrVarTypeCase == NumOrVar.NumOrVarTypeCase.VAR
    ) {
        nodeLayoutVarBindings.add(
            LayoutTextVarBinding(
                varId = plainWeightNumOrVar.`var`.id,
                fallback = plainWeightNumOrVar.`var`.fallback,
                explicitModes = explicitModes,
            )
        )
    }
    val fontWeight =
        customTextStyle?.fontWeight
            ?: FontWeight(
                plainWeightNumOrVar.getValue(variableState).roundToInt().coerceIn(1, 1000)
            )
    val fontStyle =
        customTextStyle?.fontStyle
            ?: when (v.style.nodeStyle.fontStyle) {
                com.android.designcompose.definition.element.FontStyle.FONT_STYLE_ITALIC ->
                    FontStyle.Italic
                else -> FontStyle.Normal
            }
    val textDecoration =
        customTextStyle?.textDecoration
            ?: when (v.style.nodeStyle.textDecoration) {
                TextDecoration.TEXT_DECORATION_UNDERLINE ->
                    androidx.compose.ui.text.style.TextDecoration.Underline
                TextDecoration.TEXT_DECORATION_STRIKETHROUGH ->
                    androidx.compose.ui.text.style.TextDecoration.LineThrough
                else -> androidx.compose.ui.text.style.TextDecoration.None
            }
    val letterSpacing =
        customTextStyle?.letterSpacing
            ?: (v.style.nodeStyle.takeIf { it.hasLetterSpacing() }?.letterSpacing ?: 0f).sp
    // Call this helper to get the font color since the proto field has changed over time
    val fontColor = protoVersionsFontColor(v.style)
    val hasFontColorVar = customBrush == null && fontColor?.hasColorVariable() == true
    val textBrushAndOpacity =
        fontColor?.asBrush(appContext, document, density.density, variableState)
    val plainFontSizeNumOrVar = v.style.nodeStyle.fontSize
    if (
        customTextStyle?.fontSize == null &&
            plainFontSizeNumOrVar.numOrVarTypeCase == NumOrVar.NumOrVarTypeCase.VAR
    ) {
        nodeLayoutVarBindings.add(
            LayoutTextVarBinding(
                varId = plainFontSizeNumOrVar.`var`.id,
                fallback = plainFontSizeNumOrVar.`var`.fallback,
                explicitModes = explicitModes,
            )
        )
    }
    val resolvedFontSize =
        customTextStyle?.fontSize
            ?: plainFontSizeNumOrVar.getValue(variableState).coerceAtLeast(0f).sp
    // The brush and opacity is stored here for use with ComponentReplacementContext. They are
    // retrieved again later at rendering time since we need to pass the brush, opacity and draw
    // style explicitly.
    val textStyle =
        (TextStyle(
            brush = customBrush ?: textBrushAndOpacity?.first ?: SolidColor(Color.Transparent),
            fontSize = resolvedFontSize,
            fontFamily = fontFamily,
            fontFeatureSettings =
                v.style.nodeStyle.fontFeaturesList.joinToString(", ") { feature ->
                    String(feature.tag.toByteArray())
                },
            lineHeight = lineHeight,
            fontWeight = fontWeight,
            textDecoration = textDecoration,
            letterSpacing = letterSpacing,
            fontStyle = fontStyle,
            textAlign =
                customTextStyle?.textAlign
                    ?: when (v.style.nodeStyle.textAlign) {
                        com.android.designcompose.definition.modifier.TextAlign.TEXT_ALIGN_CENTER ->
                            TextAlign.Center
                        com.android.designcompose.definition.modifier.TextAlign.TEXT_ALIGN_RIGHT ->
                            TextAlign.Right
                        else -> TextAlign.Left
                    },
            shadow = shadow,
            platformStyle = PlatformTextStyle(includeFontPadding = false),
            lineHeightStyle =
                LineHeightStyle(
                    alignment = LineHeightStyle.Alignment.Center,
                    trim = LineHeightStyle.Trim.Both,
                ),
        ))

    val paragraph =
        ParagraphIntrinsics(
            annotatedText.text,
            textStyle,
            annotatedText.spanStyles,
            listOf(),
            density,
            fontResolver,
        )

    val dynamicParagraphBuilder: ((VariableState) -> ParagraphIntrinsics)? =
        styledRunsForDynamicDraw?.let { runs ->
            { drawVariableState ->
                val drawShadow = buildSquooshTextShadow(textShadowProto, density, drawVariableState)
                val (drawAnnotated, _) =
                    buildStyledAnnotatedString(
                        runs = runs,
                        fontFamily = fontFamily,
                        shadow = drawShadow,
                        density = density,
                        document = document,
                        appContext = appContext,
                        variableState = drawVariableState,
                        hyperlinkOffsetMap = null,
                    )
                ParagraphIntrinsics(
                    drawAnnotated.text,
                    textStyle.copy(shadow = drawShadow),
                    drawAnnotated.spanStyles,
                    listOf(),
                    density,
                    fontResolver,
                )
            }
        }

    var textStyleHash = resolvedFontSize.hashCode()
    textStyleHash = 31 * textStyleHash + fontWeight.weight
    textStyleHash = 31 * textStyleHash + styledMetricsHash

    val maxLines =
        if (v.style.nodeStyle.hasLineCount()) v.style.nodeStyle.lineCount else Int.MAX_VALUE

    val textMeasureData =
        TextMeasureData(
            annotatedText.text.hashCode(),
            paragraph,
            density,
            maxLines,
            v.style.isAutoWidthText(),
            hyperlinkOffsetMap,
            annotatedText = annotatedText,
            baseTextStyle = textStyle,
            fontResolver = fontResolver,
            textStyleHash = textStyleHash,
            builtWithVariableState = variableState,
            dynamicParagraphBuilder = dynamicParagraphBuilder,
        )

    val recordedLayoutBindings =
        if (nodeLayoutVarBindings.isEmpty()) emptyList() else nodeLayoutVarBindings
    val hasVariableBindings =
        hasTextShadowVar ||
            hasFontColorVar ||
            hasStyledColorVar ||
            recordedLayoutBindings.isNotEmpty()

    if (layoutTextVarBindings != null && recordedLayoutBindings.isNotEmpty()) {
        layoutTextVarBindings.addAll(recordedLayoutBindings)
    }

    textMeasureCache.put(
        layoutId,
        TextMeasureCache.Entry(
            textMeasureData,
            customizedText,
            customTextStyle,
            customBrush,
            annotatedText.text,
            textStyle,
            hasVariableBindings = hasVariableBindings,
            variableState = variableState,
            layoutVarBindings = recordedLayoutBindings,
        ),
    )

    textHash.add(annotatedText.text)

    return Pair(textMeasureData, textStyle)
}

internal fun TextStyle.withAnimatedTypography(
    fontSizeSp: Float?,
    fontWeight: Int?,
    letterSpacingSp: Float?,
    textShadow: TextShadow?,
    updateShadow: Boolean,
    density: Float,
    variableState: VariableState,
): TextStyle {
    val updatedShadow =
        if (updateShadow) {
            textShadow?.let { ts ->
                val c = resolveProtoColor(ts.color, variableState)
                Shadow(
                    blurRadius = ts.blurRadius * density * blurFudgeFactor + 0.1f,
                    offset = Offset(ts.offsetX * density, ts.offsetY * density),
                    color = Color(c.r, c.g, c.b, c.a),
                )
            }
        } else {
            shadow
        }
    return copy(
        fontSize = fontSizeSp?.sp ?: fontSize,
        fontWeight = fontWeight?.let { FontWeight(it.coerceIn(1, 1000)) } ?: this.fontWeight,
        letterSpacing = letterSpacingSp?.sp ?: letterSpacing,
        shadow = updatedShadow,
    )
}

internal fun TextMeasureData.withAnimatedTypography(
    fontSizeSp: Float?,
    fontWeight: Int?,
    letterSpacingSp: Float?,
    textShadow: TextShadow?,
    updateShadow: Boolean,
    variableState: VariableState,
): TextMeasureData {
    val baseStyle = baseTextStyle ?: return this
    val annotated = annotatedText ?: return this
    val resolver = fontResolver ?: return this
    val updatedStyle =
        baseStyle.withAnimatedTypography(
            fontSizeSp = fontSizeSp,
            fontWeight = fontWeight,
            letterSpacingSp = letterSpacingSp,
            textShadow = textShadow,
            updateShadow = updateShadow,
            density = density.density,
            variableState = variableState,
        )
    val newParagraph =
        ParagraphIntrinsics(
            annotated.text,
            updatedStyle,
            annotated.spanStyles,
            listOf(),
            density,
            resolver,
        )
    return copy(paragraph = newParagraph, dynamicParagraphBuilder = null)
}
