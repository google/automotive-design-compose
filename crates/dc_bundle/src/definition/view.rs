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
use std::borrow::Cow;
use std::collections::HashMap;
use std::sync::atomic::AtomicU16;

use crate::background::{background, Background};
use crate::blend::BlendMode;
use crate::font::{FontStretch, FontStyle, FontWeight, TextDecoration};
use crate::frame_extras::FrameExtras;
use crate::geometry::{Rectangle, Size};
use crate::layout_style::LayoutStyle;
use crate::node_style::{Display, NodeStyle};
use crate::path::line_height::Line_height_type;
use crate::path::{LineHeight, Stroke};
use crate::pointer::PointerEvents;
use crate::positioning::{FlexWrap, LayoutSizing, Overflow, OverflowDirection, ScrollInfo};
use crate::reaction::Reaction;
use crate::text::{TextAlign, TextAlignVertical, TextOverflow};
use crate::text_style::StyledTextRun;
use crate::variable::NumOrVar;
use crate::view::view::RenderMethod;
use crate::view::view_data::{Container, StyledTextRuns, Text, View_data_type};
use crate::view::{ComponentInfo, View, ViewData};
use crate::view_shape::ViewShape;
use crate::view_style::ViewStyle;

impl NodeStyle {
    pub(crate) fn new_default() -> NodeStyle {
        NodeStyle {
            font_color: Some(Background::new_with_background(background::Background_type::None(
                ().into(),
            )))
            .into(),
            font_size: Some(NumOrVar::from_num(18.0)).into(),
            font_family: None,
            font_weight: Some(FontWeight::normal()).into(),
            font_style: FontStyle::FONT_STYLE_NORMAL.into(),
            text_decoration: TextDecoration::TEXT_DECORATION_NONE.into(),
            letter_spacing: None,
            font_stretch: Some(FontStretch::normal()).into(),
            backgrounds: Vec::new(),
            box_shadows: Vec::new(),
            stroke: Some(Stroke::default()).into(),
            opacity: None,
            transform: None.into(),
            relative_transform: None.into(),
            text_align: TextAlign::TEXT_ALIGN_LEFT.into(),
            text_align_vertical: TextAlignVertical::TEXT_ALIGN_VERTICAL_TOP.into(),
            text_overflow: TextOverflow::TEXT_OVERFLOW_CLIP.into(),
            text_shadow: None.into(),
            node_size: Some(Size { width: 0.0, height: 0.0, ..Default::default() }).into(),
            line_height: Some(LineHeight {
                line_height_type: Some(Line_height_type::Percent(1.0)),
                ..Default::default()
            })
            .into(),
            line_count: None,
            font_features: Vec::new(),
            filters: Vec::new(),
            backdrop_filters: Vec::new(),
            blend_mode: BlendMode::BLEND_MODE_PASS_THROUGH.into(),
            display_type: Display::DISPLAY_FLEX.into(),
            flex_wrap: FlexWrap::FLEX_WRAP_NO_WRAP.into(),
            grid_layout_type: None,
            grid_columns_rows: 0,
            grid_adaptive_min_size: 1,
            grid_span_contents: vec![],
            overflow: Overflow::OVERFLOW_VISIBLE.into(),
            max_children: None,
            overflow_node_id: None,
            overflow_node_name: None,
            cross_axis_item_spacing: 0.0,
            horizontal_sizing: LayoutSizing::LAYOUT_SIZING_FIXED.into(),
            vertical_sizing: LayoutSizing::LAYOUT_SIZING_FIXED.into(),
            aspect_ratio: None,
            pointer_events: PointerEvents::POINTER_EVENTS_INHERIT.into(),
            meter_data: None.into(),
            hyperlink: None.into(),
            shader_data: None.into(),
            scalable_data: None.into(),
            animation_override: None.into(),
            ..Default::default()
        }
    }
}

impl ViewStyle {
    pub fn new_default() -> Self {
        Self {
            layout_style: Some(LayoutStyle::new_default()).into(),
            node_style: Some(NodeStyle::new_default()).into(),
            ..Default::default()
        }
    }
    pub fn node_style(&self) -> &NodeStyle {
        self.node_style.as_ref().expect("NodeStyle is required.")
    }
    pub fn node_style_mut(&mut self) -> &mut NodeStyle {
        self.node_style.as_mut().expect("NodeStyle is required.")
    }
    pub fn layout_style(&self) -> &LayoutStyle {
        self.layout_style.as_ref().expect("LayoutStyle is required.")
    }
    pub fn layout_style_mut(&mut self) -> &mut LayoutStyle {
        self.layout_style.as_mut().expect("LayoutStyle is required.")
    }
}

impl ViewStyle {
    /// Computes the style delta between `self` and `other` for Kotlin `mergeStyles`.
    ///
    /// Populates `ViewStyle::new_default()` sentinels where unchanged properties must match
    /// `mergeStyles` unset checks, while clearing `item_spacing` to `none` and `pointer_events`
    /// to `POINTER_EVENTS_UNSPECIFIED` so unchanged instances never clobber base auto-layout
    /// spacing or pointer events.
    pub fn difference(&self, other: &ViewStyle) -> ViewStyle {
        self.difference_with_options(other, true).0
    }

    /// Computes a style delta like [`ViewStyle::difference`], returning `None` if no diffable
    /// property changed (optionally ignoring `animation_override`).
    pub fn difference_opt(
        &self,
        other: &ViewStyle,
        include_animation_override: bool,
    ) -> Option<ViewStyle> {
        let (delta, changed) = self.difference_with_options(other, include_animation_override);
        changed.then_some(delta)
    }

    fn difference_with_options(
        &self,
        other: &ViewStyle,
        include_animation_override: bool,
    ) -> (ViewStyle, bool) {
        let mut delta = ViewStyle::new_default();
        // Clear fields whose `new_default()` sentinel (`Fixed(0)`, `POINTER_EVENTS_INHERIT`)
        // differs from Kotlin `mergeStyles` unset checks, so unchanged instances do not clobber
        // base auto-layout spacing or pointer events.
        delta.layout_style_mut().item_spacing = protobuf::MessageField::none();
        delta.node_style_mut().pointer_events = PointerEvents::POINTER_EVENTS_UNSPECIFIED.into();
        let mut changed = false;
        if self.node_style().font_color != other.node_style().font_color {
            delta.node_style_mut().font_color = other.node_style().font_color.clone();
            changed = true;
        }
        if self.node_style().font_size != other.node_style().font_size {
            delta.node_style_mut().font_size = other.node_style().font_size.clone();
            changed = true;
        }
        if self.node_style().font_family != other.node_style().font_family {
            delta.node_style_mut().font_family = other.node_style().font_family.clone();
            changed = true;
        }
        if self.node_style().font_weight != other.node_style().font_weight {
            delta.node_style_mut().font_weight = other.node_style().font_weight.clone();
            changed = true;
        }
        if self.node_style().font_style != other.node_style().font_style {
            delta.node_style_mut().font_style = other.node_style().font_style;
            changed = true;
        }
        if self.node_style().text_decoration != other.node_style().text_decoration {
            delta.node_style_mut().text_decoration = other.node_style().text_decoration;
            changed = true;
        }
        if self.node_style().letter_spacing != other.node_style().letter_spacing {
            delta.node_style_mut().letter_spacing = other.node_style().letter_spacing;
            changed = true;
        }
        if self.node_style().font_stretch != other.node_style().font_stretch {
            delta.node_style_mut().font_stretch = other.node_style().font_stretch.clone();
            changed = true;
        }
        if self.node_style().backgrounds != other.node_style().backgrounds {
            delta.node_style_mut().backgrounds = other.node_style().backgrounds.clone();
            changed = true;
        }
        if self.node_style().box_shadows != other.node_style().box_shadows {
            delta.node_style_mut().box_shadows = other.node_style().box_shadows.clone();
            changed = true;
        }
        if self.node_style().stroke != other.node_style().stroke {
            delta.node_style_mut().stroke = other.node_style().stroke.clone();
            changed = true;
        }
        if self.node_style().opacity != other.node_style().opacity {
            delta.node_style_mut().opacity = other.node_style().opacity;
            changed = true;
        }
        if self.node_style().transform != other.node_style().transform {
            delta.node_style_mut().transform = other.node_style().transform.clone();
            changed = true;
        }
        if self.node_style().relative_transform != other.node_style().relative_transform {
            delta.node_style_mut().relative_transform =
                other.node_style().relative_transform.clone();
            changed = true;
        }
        if self.node_style().text_align != other.node_style().text_align {
            delta.node_style_mut().text_align = other.node_style().text_align;
            changed = true;
        }
        if self.node_style().text_align_vertical != other.node_style().text_align_vertical {
            delta.node_style_mut().text_align_vertical = other.node_style().text_align_vertical;
            changed = true;
        }
        if self.node_style().text_overflow != other.node_style().text_overflow {
            delta.node_style_mut().text_overflow = other.node_style().text_overflow;
            changed = true;
        }
        if self.node_style().text_shadow != other.node_style().text_shadow {
            delta.node_style_mut().text_shadow = other.node_style().text_shadow.clone();
            changed = true;
        }
        if self.node_style().node_size != other.node_style().node_size {
            delta.node_style_mut().node_size = other.node_style().node_size.clone();
            changed = true;
        }
        if self.node_style().line_height != other.node_style().line_height {
            delta.node_style_mut().line_height = other.node_style().line_height.clone();
            changed = true;
        }
        if self.node_style().line_count != other.node_style().line_count {
            delta.node_style_mut().line_count = other.node_style().line_count;
            changed = true;
        }
        if self.node_style().font_features != other.node_style().font_features {
            delta.node_style_mut().font_features = other.node_style().font_features.clone();
            changed = true;
        }
        if self.node_style().filters != other.node_style().filters {
            delta.node_style_mut().filters = other.node_style().filters.clone();
            changed = true;
        }
        if self.node_style().backdrop_filters != other.node_style().backdrop_filters {
            delta.node_style_mut().backdrop_filters = other.node_style().backdrop_filters.clone();
            changed = true;
        }
        if self.node_style().blend_mode != other.node_style().blend_mode {
            delta.node_style_mut().blend_mode = other.node_style().blend_mode;
            changed = true;
        }
        if self.node_style().hyperlink != other.node_style().hyperlink {
            delta.node_style_mut().hyperlink = other.node_style().hyperlink.clone();
            changed = true;
        }
        if self.node_style().display_type != other.node_style().display_type {
            delta.node_style_mut().display_type = other.node_style().display_type;
            changed = true;
        }
        if self.layout_style().position_type != other.layout_style().position_type {
            delta.layout_style_mut().position_type = other.layout_style().position_type;
            changed = true;
        }
        if self.layout_style().flex_direction != other.layout_style().flex_direction {
            delta.layout_style_mut().flex_direction = other.layout_style().flex_direction;
            changed = true;
        }
        if self.node_style().flex_wrap != other.node_style().flex_wrap {
            delta.node_style_mut().flex_wrap = other.node_style().flex_wrap;
            changed = true;
        }
        if self.node_style().grid_layout_type != other.node_style().grid_layout_type {
            delta.node_style_mut().grid_layout_type = other.node_style().grid_layout_type;
            changed = true;
        }
        if self.node_style().grid_columns_rows != other.node_style().grid_columns_rows {
            delta.node_style_mut().grid_columns_rows = other.node_style().grid_columns_rows;
            changed = true;
        }
        if self.node_style().grid_adaptive_min_size != other.node_style().grid_adaptive_min_size {
            delta.node_style_mut().grid_adaptive_min_size =
                other.node_style().grid_adaptive_min_size;
            changed = true;
        }
        if self.node_style().grid_span_contents != other.node_style().grid_span_contents {
            delta.node_style_mut().grid_span_contents =
                other.node_style().grid_span_contents.clone();
            changed = true;
        }
        if self.node_style().overflow != other.node_style().overflow {
            delta.node_style_mut().overflow = other.node_style().overflow;
            changed = true;
        }
        if self.node_style().max_children != other.node_style().max_children {
            delta.node_style_mut().max_children = other.node_style().max_children;
            changed = true;
        }
        if self.node_style().overflow_node_id != other.node_style().overflow_node_id {
            delta.node_style_mut().overflow_node_id = other.node_style().overflow_node_id.clone();
            changed = true;
        }
        if self.node_style().overflow_node_name != other.node_style().overflow_node_name {
            delta.node_style_mut().overflow_node_name =
                other.node_style().overflow_node_name.clone();
            changed = true;
        }
        if self.node_style().shader_data != other.node_style().shader_data {
            delta.node_style_mut().shader_data = other.node_style().shader_data.clone();
            changed = true;
        }
        if self.layout_style().align_items != other.layout_style().align_items {
            delta.layout_style_mut().align_items = other.layout_style().align_items;
            changed = true;
        }
        if self.layout_style().align_content != other.layout_style().align_content {
            delta.layout_style_mut().align_content = other.layout_style().align_content;
            changed = true;
        }
        if self.layout_style().justify_content != other.layout_style().justify_content {
            delta.layout_style_mut().justify_content = other.layout_style().justify_content;
            changed = true;
        }
        if self.layout_style().top != other.layout_style().top {
            delta.layout_style_mut().top = other.layout_style().top.clone();
            changed = true;
        }
        if self.layout_style().left != other.layout_style().left {
            delta.layout_style_mut().left = other.layout_style().left.clone();
            changed = true;
        }
        if self.layout_style().bottom != other.layout_style().bottom {
            delta.layout_style_mut().bottom = other.layout_style().bottom.clone();
            changed = true;
        }
        if self.layout_style().right != other.layout_style().right {
            delta.layout_style_mut().right = other.layout_style().right.clone();
            changed = true;
        }
        if self.layout_style().margin != other.layout_style().margin {
            delta.layout_style_mut().margin = other.layout_style().margin.clone();
            changed = true;
        }
        if self.layout_style().padding != other.layout_style().padding {
            delta.layout_style_mut().padding = other.layout_style().padding.clone();
            changed = true;
        }
        if self.layout_style().item_spacing != other.layout_style().item_spacing {
            delta.layout_style_mut().item_spacing = other.layout_style().item_spacing.clone();
            changed = true;
        }
        if self.node_style().cross_axis_item_spacing != other.node_style().cross_axis_item_spacing {
            delta.node_style_mut().cross_axis_item_spacing =
                other.node_style().cross_axis_item_spacing;
            changed = true;
        }
        if self.layout_style().flex_grow != other.layout_style().flex_grow {
            delta.layout_style_mut().flex_grow = other.layout_style().flex_grow;
            changed = true;
        }
        if self.layout_style().flex_shrink != other.layout_style().flex_shrink {
            delta.layout_style_mut().flex_shrink = other.layout_style().flex_shrink;
            changed = true;
        }
        if self.layout_style().flex_basis != other.layout_style().flex_basis {
            delta.layout_style_mut().flex_basis = other.layout_style().flex_basis.clone();
            changed = true;
        }
        if self.layout_style().width != other.layout_style().width {
            delta.layout_style_mut().width = other.layout_style().width.clone();
            changed = true;
        }
        if self.layout_style().height != other.layout_style().height {
            delta.layout_style_mut().height = other.layout_style().height.clone();
            changed = true;
        }
        if self.layout_style().max_width != other.layout_style().max_width {
            delta.layout_style_mut().max_width = other.layout_style().max_width.clone();
            changed = true;
        }
        if self.layout_style().max_height != other.layout_style().max_height {
            delta.layout_style_mut().max_height = other.layout_style().max_height.clone();
            changed = true;
        }
        if self.layout_style().min_width != other.layout_style().min_width {
            delta.layout_style_mut().min_width = other.layout_style().min_width.clone();
            changed = true;
        }
        if self.layout_style().min_height != other.layout_style().min_height {
            delta.layout_style_mut().min_height = other.layout_style().min_height.clone();
            changed = true;
        }
        if self.layout_style().bounding_box != other.layout_style().bounding_box {
            delta.layout_style_mut().bounding_box = other.layout_style().bounding_box.clone();
            changed = true;
        }
        if self.node_style().aspect_ratio != other.node_style().aspect_ratio {
            delta.node_style_mut().aspect_ratio = other.node_style().aspect_ratio;
            changed = true;
        }
        if self.node_style().pointer_events != other.node_style().pointer_events {
            delta.node_style_mut().pointer_events = other.node_style().pointer_events;
            changed = true;
        }
        if self.node_style().meter_data != other.node_style().meter_data {
            delta.node_style_mut().meter_data = other.node_style().meter_data.clone();
            changed = true;
        }
        if self.node_style().horizontal_sizing != other.node_style().horizontal_sizing {
            delta.node_style_mut().horizontal_sizing = other.node_style().horizontal_sizing;
            changed = true;
        }
        if self.node_style().vertical_sizing != other.node_style().vertical_sizing {
            delta.node_style_mut().vertical_sizing = other.node_style().vertical_sizing;
            changed = true;
        }
        if self.node_style().scalable_data != other.node_style().scalable_data {
            delta.node_style_mut().scalable_data = other.node_style().scalable_data.clone();
            changed = true;
        }
        if include_animation_override
            && self.node_style().animation_override != other.node_style().animation_override
        {
            delta.node_style_mut().animation_override =
                other.node_style().animation_override.clone();
            changed = true;
        }
        (delta, changed)
    }
}

impl ViewData {
    /// Compute the difference between this view data and the given view data.
    /// Right now only computes the text overrides.
    pub fn difference(&self, other: &ViewData) -> Option<ViewData> {
        if let Some(View_data_type::Text { .. }) = self.view_data_type {
            if self != other {
                return Some(other.clone());
            }
        }
        if let Some(View_data_type::StyledText { .. }) = self.view_data_type {
            if self != other {
                return Some(other.clone());
            }
        }
        None
    }
}

impl ScrollInfo {
    pub fn new_default() -> Self {
        ScrollInfo {
            overflow: OverflowDirection::OVERFLOW_DIRECTION_NONE.into(),
            paged_scrolling: false,
            ..Default::default()
        }
    }
}

impl View {
    fn next_unique_id() -> u16 {
        static COUNTER: AtomicU16 = AtomicU16::new(0);
        COUNTER.fetch_add(1, std::sync::atomic::Ordering::Relaxed)
    }
    #[allow(clippy::too_many_arguments)]
    pub fn new_rect(
        id: &str,
        name: &str,
        shape: ViewShape,
        style: ViewStyle,
        component_info: Option<ComponentInfo>,
        reactions: Option<Vec<Reaction>>,
        scroll_info: ScrollInfo,
        frame_extras: Option<FrameExtras>,
        design_absolute_bounding_box: Option<Rectangle>,
        render_method: RenderMethod,
        explicit_variable_modes: HashMap<String, String>,
    ) -> View {
        View {
            unique_id: View::next_unique_id() as u32,
            id: id.to_owned(),
            name: name.to_owned(),
            component_info: component_info.into(),
            reactions: reactions.unwrap_or_default(),
            style: Some(style).into(),
            frame_extras: frame_extras.into(),
            scroll_info: Some(scroll_info).into(),
            data: Some(ViewData {
                view_data_type: Some(View_data_type::Container(Container {
                    shape: Some(shape).into(),
                    children: vec![],
                    ..Default::default()
                })),
                ..Default::default()
            })
            .into(),
            design_absolute_bounding_box: design_absolute_bounding_box.into(),
            render_method: render_method.into(),
            explicit_variable_modes,
            ..Default::default()
        }
    }
    #[allow(clippy::too_many_arguments)]
    pub fn new_text(
        id: &str,
        name: &str,
        style: ViewStyle,
        component_info: Option<ComponentInfo>,
        reactions: Option<Vec<Reaction>>,
        text: &str,
        text_res_name: Option<String>,
        design_absolute_bounding_box: Option<Rectangle>,
        render_method: RenderMethod,
        explicit_variable_modes: HashMap<String, String>,
    ) -> View {
        View {
            unique_id: View::next_unique_id() as u32,
            id: id.to_owned(),
            name: name.to_owned(),
            component_info: component_info.into(),
            reactions: reactions.unwrap_or_default(),
            style: Some(style).into(),
            frame_extras: None.into(),
            scroll_info: Some(ScrollInfo::new_default()).into(),
            data: Some(ViewData {
                view_data_type: Some(View_data_type::Text(Text {
                    content: text.into(),
                    res_name: text_res_name,
                    ..Default::default()
                })),
                ..Default::default()
            })
            .into(),
            design_absolute_bounding_box: design_absolute_bounding_box.into(),
            render_method: render_method.into(),
            explicit_variable_modes,
            ..Default::default()
        }
    }
    #[allow(clippy::too_many_arguments)]
    pub fn new_styled_text(
        id: &str,
        name: &str,
        style: ViewStyle,
        component_info: Option<ComponentInfo>,
        reactions: Option<Vec<Reaction>>,
        text: Vec<StyledTextRun>,
        text_res_name: Option<String>,
        design_absolute_bounding_box: Option<Rectangle>,
        render_method: RenderMethod,
    ) -> View {
        View {
            unique_id: View::next_unique_id() as u32,
            id: id.to_owned(),
            name: name.to_owned(),
            style: Some(style).into(),
            component_info: component_info.into(),
            reactions: reactions.unwrap_or_default(),
            frame_extras: None.into(),
            scroll_info: Some(ScrollInfo::new_default()).into(),
            data: Some(ViewData {
                view_data_type: Some(View_data_type::StyledText(StyledTextRuns {
                    styled_texts: text,
                    res_name: text_res_name,
                    ..Default::default()
                })),
                ..Default::default()
            })
            .into(),
            design_absolute_bounding_box: design_absolute_bounding_box.into(),
            render_method: render_method.into(),
            explicit_variable_modes: HashMap::new(),
            ..Default::default()
        }
    }
    pub fn add_child(&mut self, child: View) {
        if let Some(data) = self.data.as_mut() {
            if let Some(View_data_type::Container { 0: Container { children, .. } }) =
                data.view_data_type.as_mut()
            {
                children.push(child);
            }
        }
    }

    pub fn style(&self) -> &ViewStyle {
        self.style.as_ref().expect("ViewStyle is required.")
    }
    pub fn style_mut(&mut self) -> &mut ViewStyle {
        self.style.as_mut().expect("ViewStyle is required.")
    }

    fn find_view_by_exact_id(&self, exact_id: &str) -> Option<&View> {
        if self.id == exact_id {
            return Some(self);
        }
        if let Some(data) = &self.data.as_ref() {
            if let Some(View_data_type::Container { 0: Container { children, .. } }) =
                &data.view_data_type
            {
                for child in children {
                    if let Some(result) = child.find_view_by_exact_id(exact_id) {
                        return Some(result);
                    }
                }
            }
        }
        None
    }

    /// Generates candidate template IDs ordered from most-specific to least-specific for Figma's
    /// `;`-delimited nested instance ID grammar (e.g., `"I100:1;10:20;20:11"` ->
    /// `["I100:1;10:20;20:11", "I10:20;20:11", "20:11"]`).
    ///
    /// Figma prefixes multi-segment relative instance IDs with `'I'` (`>= 2` `;`-separated
    /// segments) and omits `'I'` for single-segment leaf IDs.
    fn instance_id_candidates(view_id: &str) -> Vec<Cow<'_, str>> {
        let mut candidates = Vec::new();
        candidates.push(Cow::Borrowed(view_id));

        let mut rest = view_id;
        while let Some((_, tail)) = rest.split_once(';') {
            if tail.is_empty() {
                break;
            }
            if tail.contains(';') {
                candidates.push(Cow::Owned(format!("I{tail}")));
            } else {
                candidates.push(Cow::Borrowed(tail));
            }
            rest = tail;
        }
        candidates
    }

    /// Finds a descendant view inside this component (or view tree) matching `view_id`, trying
    /// exact ID match first and then stripping leading `;`-delimited Figma instance segments in
    /// descending specificity order so sibling nested instances sharing leaf IDs never alias.
    pub fn find_view_by_id(&self, view_id: &str) -> Option<&View> {
        for candidate in Self::instance_id_candidates(view_id) {
            if let Some(found) = self.find_view_by_exact_id(candidate.as_ref()) {
                return Some(found);
            }
        }
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::path::stroke_weight;
    use crate::path::StrokeWeight;
    use crate::variable::num_or_var::NumOrVarType;

    #[test]
    fn test_node_style_new_default() {
        let style = NodeStyle::new_default();
        assert!(style.font_color.is_some());
        assert_eq!(style.font_size.unwrap().NumOrVarType, Some(NumOrVarType::Num(18.0)));
        assert_eq!(style.font_weight.unwrap(), FontWeight::normal());
        assert_eq!(style.font_style.enum_value().unwrap(), FontStyle::FONT_STYLE_NORMAL);
    }

    #[test]
    fn test_view_style_new_default() {
        let style = ViewStyle::new_default();
        assert!(style.layout_style.is_some());
        assert!(style.node_style.is_some());
    }

    #[test]
    fn test_view_style_difference() {
        let mut style1 = ViewStyle::new_default();
        let mut style2 = ViewStyle::new_default();

        // Test a few properties
        style2.node_style_mut().opacity = Some(0.5);
        style2.node_style_mut().letter_spacing = Some(1.2);
        style2.layout_style_mut().flex_grow = 1.0;
        style2.node_style_mut().meter_data = Some(Default::default()).into();

        let diff = style1.difference(&style2);
        assert_eq!(diff.node_style().opacity, Some(0.5));
        assert_eq!(diff.node_style().letter_spacing, Some(1.2));
        assert_eq!(diff.layout_style().flex_grow, 1.0);
        assert_eq!(diff.node_style().meter_data, Some(Default::default()).into());

        // Test no difference
        style1.node_style_mut().opacity = Some(0.5);
        style1.node_style_mut().letter_spacing = Some(1.2);
        style1.layout_style_mut().flex_grow = 1.0;
        let diff2 = style1.difference(&style2);
        assert_eq!(diff2.node_style().opacity, None);
        assert_eq!(diff2.node_style().letter_spacing, None);
        assert_eq!(diff2.layout_style().flex_grow, 0.0);

        // Test all properties
        let mut style3 = ViewStyle::new_default();
        let mut style4 = ViewStyle::new_default();
        style4.node_style_mut().font_color =
            Some(Background::new_with_background(background::Background_type::Solid(
                crate::variable::ColorOrVar::new_color(crate::color::Color::red()),
            )))
            .into();
        style4.node_style_mut().font_size = Some(NumOrVar::from_num(24.0)).into();
        style4.node_style_mut().font_family = Some("Roboto".to_string());
        style4.node_style_mut().font_weight = Some(FontWeight::bold()).into();
        style4.node_style_mut().font_style = FontStyle::FONT_STYLE_ITALIC.into();
        style4.node_style_mut().text_decoration = TextDecoration::TEXT_DECORATION_UNDERLINE.into();
        style4.node_style_mut().letter_spacing = Some(2.0);
        style4.node_style_mut().font_stretch = Some(FontStretch::expanded()).into();
        style4.node_style_mut().backgrounds.push(Background::new_with_background(
            background::Background_type::Solid(crate::variable::ColorOrVar::new_color(
                crate::color::Color::blue(),
            )),
        ));
        style4.node_style_mut().stroke = Some(Stroke {
            stroke_weight: Some(StrokeWeight {
                stroke_weight_type: Some(stroke_weight::Stroke_weight_type::Uniform(1.0)),
                ..Default::default()
            })
            .into(),
            ..Default::default()
        })
        .into();
        style4.layout_style_mut().flex_direction =
            crate::positioning::FlexDirection::FLEX_DIRECTION_COLUMN.into();
        style4.layout_style_mut().align_items =
            crate::positioning::AlignItems::ALIGN_ITEMS_CENTER.into();
        style4.layout_style_mut().margin = Some(crate::geometry::DimensionRect {
            start: crate::geometry::DimensionProto::new_points(10.0),
            ..Default::default()
        })
        .into();

        let diff3 = style3.difference(&style4);
        assert_eq!(diff3.node_style().font_color, style4.node_style().font_color.clone());
        assert_eq!(diff3.node_style().font_size, style4.node_style().font_size.clone());
        assert_eq!(diff3.node_style().font_family, style4.node_style().font_family.clone());
        assert_eq!(diff3.node_style().font_weight, style4.node_style().font_weight.clone());
        assert_eq!(diff3.node_style().font_style, style4.node_style().font_style);
        assert_eq!(diff3.node_style().text_decoration, style4.node_style().text_decoration);
        assert_eq!(diff3.node_style().letter_spacing, style4.node_style().letter_spacing);
        assert_eq!(diff3.node_style().font_stretch, style4.node_style().font_stretch.clone());
        assert_eq!(diff3.node_style().backgrounds, style4.node_style().backgrounds.clone());
        assert_eq!(diff3.node_style().stroke, style4.node_style().stroke.clone());
        assert_eq!(diff3.layout_style().flex_direction, style4.layout_style().flex_direction);
        assert_eq!(diff3.layout_style().align_items, style4.layout_style().align_items);
        assert_eq!(diff3.layout_style().margin, style4.layout_style().margin.clone());
        assert_eq!(
            diff3.node_style().animation_override,
            style4.node_style().animation_override.clone()
        );
        assert_eq!(diff3.node_style().horizontal_sizing, style4.node_style().horizontal_sizing);

        // Test no difference with all properties set
        style3 = style4.clone();
        let diff4 = style3.difference(&style4);
        assert_eq!(diff4.node_style().font_color, ViewStyle::new_default().node_style().font_color);
        assert_eq!(diff4.node_style().font_size, ViewStyle::new_default().node_style().font_size);
        assert!(diff4.node_style().font_family.is_none());
        assert_eq!(
            diff4.node_style().font_weight,
            ViewStyle::new_default().node_style().font_weight
        );
        assert_eq!(
            diff4.node_style().font_style.enum_value().unwrap(),
            FontStyle::FONT_STYLE_NORMAL
        );
        assert_eq!(
            diff4.node_style().text_decoration.enum_value().unwrap(),
            TextDecoration::TEXT_DECORATION_NONE
        );
        assert!(diff4.node_style().letter_spacing.is_none());
        assert_eq!(
            diff4.node_style().font_stretch,
            ViewStyle::new_default().node_style().font_stretch
        );
        assert!(diff4.node_style().backgrounds.is_empty());
        assert_eq!(diff4.node_style().stroke, ViewStyle::new_default().node_style().stroke);
        assert_eq!(
            diff4.layout_style().flex_direction.enum_value().unwrap(),
            crate::positioning::FlexDirection::FLEX_DIRECTION_ROW
        );
        assert_eq!(
            diff4.layout_style().align_items.enum_value().unwrap(),
            crate::positioning::AlignItems::ALIGN_ITEMS_STRETCH
        );
        assert_eq!(diff4.layout_style().margin, ViewStyle::new_default().layout_style().margin);
        assert_eq!(
            diff4.node_style().animation_override,
            ViewStyle::new_default().node_style().animation_override
        );
    }

    #[test]
    fn test_view_new_rect() {
        let view = View::new_rect(
            "rect1",
            "Rect View",
            ViewShape::default(),
            ViewStyle::new_default(),
            None,
            None,
            ScrollInfo::new_default(),
            None,
            None,
            RenderMethod::RENDER_METHOD_NONE,
            HashMap::new(),
        );
        assert_eq!(view.id, "rect1");
        assert_eq!(view.name, "Rect View");
        assert!(matches!(
            view.data.unwrap().view_data_type,
            Some(View_data_type::Container { .. })
        ));
    }

    #[test]
    fn test_view_new_text() {
        let view = View::new_text(
            "text1",
            "Text View",
            ViewStyle::new_default(),
            None,
            None,
            "Hello",
            None,
            None,
            RenderMethod::RENDER_METHOD_NONE,
            HashMap::new(),
        );
        assert_eq!(view.id, "text1");
        assert_eq!(view.name, "Text View");
        assert!(matches!(view.data.unwrap().view_data_type, Some(View_data_type::Text { .. })));
    }

    #[test]
    fn test_view_add_child() {
        let mut parent = View::new_rect(
            "parent",
            "Parent",
            ViewShape::default(),
            ViewStyle::new_default(),
            None,
            None,
            ScrollInfo::new_default(),
            None,
            None,
            RenderMethod::RENDER_METHOD_NONE,
            HashMap::new(),
        );
        let child = View::new_rect(
            "child",
            "Child",
            ViewShape::default(),
            ViewStyle::new_default(),
            None,
            None,
            ScrollInfo::new_default(),
            None,
            None,
            RenderMethod::RENDER_METHOD_NONE,
            HashMap::new(),
        );
        parent.add_child(child);
        if let Some(View_data_type::Container { 0: Container { children, .. } }) =
            parent.data.unwrap().view_data_type
        {
            assert_eq!(children.len(), 1);
            assert_eq!(children[0].id, "child");
        } else {
            panic!("Wrong data type");
        }
    }

    #[test]
    fn test_find_view_by_id() {
        let child = View::new_rect(
            "child",
            "Child",
            ViewShape::default(),
            ViewStyle::new_default(),
            None,
            None,
            ScrollInfo::new_default(),
            None,
            None,
            RenderMethod::RENDER_METHOD_NONE,
            HashMap::new(),
        );
        let mut parent = View::new_rect(
            "parent",
            "Parent",
            ViewShape::default(),
            ViewStyle::new_default(),
            None,
            None,
            ScrollInfo::new_default(),
            None,
            None,
            RenderMethod::RENDER_METHOD_NONE,
            HashMap::new(),
        );
        parent.add_child(child);
        assert!(parent.find_view_by_id("child").is_some());
        assert!(parent.find_view_by_id("parent").is_some());
        assert!(parent.find_view_by_id("I1;child").is_some());
        assert!(parent.find_view_by_id("nonexistent").is_none());
    }

    fn test_rect_view(id: &str, name: &str) -> View {
        View::new_rect(
            id,
            name,
            ViewShape::default(),
            ViewStyle::new_default(),
            None,
            None,
            ScrollInfo::new_default(),
            None,
            None,
            RenderMethod::RENDER_METHOD_NONE,
            HashMap::new(),
        )
    }

    #[test]
    fn test_find_view_by_id_multi_level_and_sibling_disambiguation() {
        let mut root = test_rect_view("10:1", "Outer");
        let early_bare_leaf = test_rect_view("30:1", "BareLeaf");

        let mut inner_first = test_rect_view("20:1", "InnerFirst");
        inner_first.add_child(test_rect_view("I20:1;30:1", "LeafFirst"));

        let mut inner_second = test_rect_view("20:2", "InnerSecond");
        inner_second.add_child(test_rect_view("I20:2;30:1", "LeafSecond"));

        let mut mid = test_rect_view("50:11", "Mid");
        let mut deep_inner = test_rect_view("I50:11;40:11", "DeepInner");
        deep_inner.add_child(test_rect_view("I50:11;40:11;30:1", "DeepLeaf"));
        mid.add_child(deep_inner);

        root.add_child(early_bare_leaf);
        root.add_child(inner_first);
        root.add_child(inner_second);
        root.add_child(mid.clone());

        // 1-level lookup strips outer instance prefix to single-segment ID.
        assert_eq!(
            root.find_view_by_id("I100:1;20:2").map(|v| v.name.as_str()),
            Some("InnerSecond")
        );
        // 2-level lookup preserves leading 'I' on 2-segment suffix and skips earlier "30:1" / "I20:1;30:1".
        assert_eq!(
            root.find_view_by_id("I100:1;20:2;30:1").map(|v| v.name.as_str()),
            Some("LeafSecond")
        );
        // 3-level lookup matches multi-segment template node directly.
        assert_eq!(
            root.find_view_by_id("I100:1;50:11;40:11;30:1").map(|v| v.name.as_str()),
            Some("DeepLeaf")
        );
        // Exact full-ID match wins over suffix matches.
        assert_eq!(
            root.find_view_by_id("I50:11;40:11").map(|v| v.name.as_str()),
            Some("DeepInner")
        );
        // Intermediate template queried with outer-wrapped ID resolves 2-segment suffix.
        assert_eq!(
            mid.find_view_by_id("I100:1;50:11;40:11;30:1").map(|v| v.name.as_str()),
            Some("DeepLeaf")
        );
        assert!(root.find_view_by_id("I100:1;99:9;").is_none());
    }

    #[test]
    fn test_view_style_difference_clears_sentinels_and_preserves_overrides() {
        use crate::positioning::ItemSpacing;

        let mut base = ViewStyle::new_default();
        base.layout_style_mut().item_spacing = Some(ItemSpacing::new_fixed(12)).into();
        base.node_style_mut().pointer_events = PointerEvents::POINTER_EVENTS_AUTO.into();

        // Unchanged item_spacing and pointer_events when another property changes:
        let mut opacity_only = base.clone();
        opacity_only.node_style_mut().opacity = Some(0.5);
        let delta = base.difference(&opacity_only);
        assert!(delta.layout_style().item_spacing.is_none());
        assert_eq!(
            delta.node_style().pointer_events.enum_value_or_default(),
            PointerEvents::POINTER_EVENTS_UNSPECIFIED
        );

        // Explicit overrides to Fixed(0) and POINTER_EVENTS_INHERIT / NONE are preserved:
        let mut explicit_override = base.clone();
        explicit_override.layout_style_mut().item_spacing = Some(ItemSpacing::new_fixed(0)).into();
        explicit_override.node_style_mut().pointer_events =
            PointerEvents::POINTER_EVENTS_NONE.into();
        let override_delta = base.difference(&explicit_override);
        assert_eq!(
            override_delta.layout_style().item_spacing,
            Some(ItemSpacing::new_fixed(0)).into()
        );
        assert_eq!(
            override_delta.node_style().pointer_events.enum_value_or_default(),
            PointerEvents::POINTER_EVENTS_NONE
        );

        let mut inherit_override = base.clone();
        inherit_override.node_style_mut().pointer_events =
            PointerEvents::POINTER_EVENTS_INHERIT.into();
        let inherit_delta = base.difference(&inherit_override);
        assert_eq!(
            inherit_delta.node_style().pointer_events.enum_value_or_default(),
            PointerEvents::POINTER_EVENTS_INHERIT
        );

        // Explicit NONE -> AUTO pointer_events override is emitted.
        let mut none_base = base.clone();
        none_base.node_style_mut().pointer_events = PointerEvents::POINTER_EVENTS_NONE.into();
        let mut auto_override = none_base.clone();
        auto_override.node_style_mut().pointer_events = PointerEvents::POINTER_EVENTS_AUTO.into();
        let auto_delta = none_base
            .difference_opt(&auto_override, true)
            .expect("NONE -> AUTO pointer_events override must produce a delta");
        assert_eq!(
            auto_delta.node_style().pointer_events.enum_value_or_default(),
            PointerEvents::POINTER_EVENTS_AUTO
        );

        // Unchanged styles return None, and animation-only diff is suppressed when excluded.
        assert!(base.difference_opt(&base, true).is_none());
        let mut anim_only = base.clone();
        anim_only.node_style_mut().animation_override =
            Some(crate::animationspec::AnimationOverride::default()).into();
        assert!(base.difference_opt(&anim_only, false).is_none());
        assert!(base.difference_opt(&anim_only, true).is_some());

        // Style + animation diff keeps non-animation changes while stripping animation_override.
        anim_only.node_style_mut().opacity = Some(0.5);
        let stripped = base
            .difference_opt(&anim_only, false)
            .expect("non-animation property change must survive animation stripping");
        assert_eq!(stripped.node_style().opacity, Some(0.5));
        assert!(stripped.node_style().animation_override.is_none());
    }

    #[test]
    fn test_view_data_difference() {
        // Test different text
        let view_data1 = ViewData {
            view_data_type: Some(View_data_type::Text(Text {
                content: "hello".to_string(),
                ..Default::default()
            })),
            ..Default::default()
        };
        let view_data2 = ViewData {
            view_data_type: Some(View_data_type::Text(Text {
                content: "world".to_string(),
                ..Default::default()
            })),
            ..Default::default()
        };
        assert_eq!(view_data1.difference(&view_data2), Some(view_data2.clone()));

        // Test same text
        let view_data3 = ViewData {
            view_data_type: Some(View_data_type::Text(Text {
                content: "hello".to_string(),
                ..Default::default()
            })),
            ..Default::default()
        };
        assert_eq!(view_data1.difference(&view_data3), None);

        // Test different styled text
        let view_data4 = ViewData {
            view_data_type: Some(View_data_type::StyledText(StyledTextRuns {
                styled_texts: vec![],
                ..Default::default()
            })),
            ..Default::default()
        };
        let view_data5 = ViewData {
            view_data_type: Some(View_data_type::StyledText(StyledTextRuns {
                styled_texts: vec![StyledTextRun::default()],
                ..Default::default()
            })),
            ..Default::default()
        };
        assert_eq!(view_data4.difference(&view_data5), Some(view_data5.clone()));

        // Test same styled text
        let view_data6 = ViewData {
            view_data_type: Some(View_data_type::StyledText(StyledTextRuns {
                styled_texts: vec![],
                ..Default::default()
            })),
            ..Default::default()
        };
        assert_eq!(view_data4.difference(&view_data6), None);

        // Test container type
        let view_data7 = ViewData {
            view_data_type: Some(View_data_type::Container(Container::default())),
            ..Default::default()
        };
        let view_data8 = ViewData {
            view_data_type: Some(View_data_type::Container(Container {
                children: vec![View::default()],
                ..Default::default()
            })),
            ..Default::default()
        };
        assert_eq!(view_data7.difference(&view_data8), None);
    }
}
