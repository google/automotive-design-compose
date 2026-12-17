// Copyright 2023 Google LLC
//
// Licensed under the Apache License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License.
// You may obtain a copy of the License at
//
//     http://www.apache.org/licenses/LICENSE-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
// See the License for the specific language governing permissions and
// limitations under the License.

//! Flexbox definitions derived from `stretch` 0.3.2 licensed MIT.
//! https://github.com/vislyhq/stretch

use std::collections::HashMap;
use std::f32::consts::PI;

use crate::meter_schema::MeterJson;

use crate::Error;
use crate::{
    animation_override::{
        parse_squoosh_node_animations_plugin_data, parse_squoosh_plugin_override,
    },
    component_context::ComponentContext,
    extended_layout_schema::{ExtendedAutoLayout, LayoutType, SizePolicy},
    figma_schema,
    image_context::ImageContext,
    variable_utils::{bound_variables_color, FromFigmaVar},
    HiddenNodePolicy,
};
use dc_bundle::font::{FontFeature, FontStyle, FontWeight, Hyperlink, TextDecoration};
use dc_bundle::geometry::dimension_proto::Dimension;
use dc_bundle::geometry::{DimensionProto, DimensionRect, Size};
use dc_bundle::path::LineHeight;
use dc_bundle::path::Path;
use dc_bundle::variable::num_or_var::NumOrVarType;
use dc_bundle::variable::NumOrVar;
use dc_bundle::view_shape;
use dc_bundle::view_shape::ViewShape;

use crate::figma_schema::LayoutPositioning;
use crate::reaction_schema::{FrameExtrasJson, ReactionJson};
use crate::scalableui_schema::ScalableUiDataJson;
use crate::shader_schema::ShaderDataJson;
use dc_bundle::background::background;
use dc_bundle::background::{background::Background_type, Background};
use dc_bundle::blend::BlendMode;
use dc_bundle::filter::{filter_op, FilterOp};
use dc_bundle::frame_extras::FrameExtras;
use dc_bundle::grid::{GridLayoutType, GridSpan};
use dc_bundle::matrix_transform::LayoutTransform;
use dc_bundle::meter_data::{
    meter_data::Meter_data_type, ArcMeterData, MeterData, ProgressBarMeterData,
    ProgressMarkerMeterData, ProgressVectorMeterData, RotationMeterData,
};
use dc_bundle::node_style::Display;
use dc_bundle::path::line_height::Line_height_type;
use dc_bundle::path::{stroke_weight, StrokeAlign, StrokeWeight};
use dc_bundle::positioning::{
    item_spacing, AlignContent, AlignItems, AlignSelf, FlexDirection, FlexWrap, ItemSpacing,
    JustifyContent, Overflow, OverflowDirection, PositionType, ScrollInfo,
};
use dc_bundle::reaction::Reaction;
use dc_bundle::scalable::scalable_uidata;
use dc_bundle::shadow::{BoxShadow, TextShadow};
use dc_bundle::text::{TextAlign, TextAlignVertical, TextOverflow};
use dc_bundle::text_style::{StyledTextRun, TextStyle};
use dc_bundle::view::view::RenderMethod;
use dc_bundle::view::{ComponentInfo, View};
use dc_bundle::view_shape::view_shape::RoundRect;
use dc_bundle::view_style::ViewStyle;
use log::{error, warn};
use unicode_segmentation::UnicodeSegmentation;

// If an Auto content preview widget specifies a "Hug contents" sizing policy, this
// overrides a fixed size sizing policy on its parent to allow it to grow to fit
// all of its child nodes.
fn check_child_size_override(node: &figma_schema::Node) -> Option<LayoutType> {
    for child in node.children.iter() {
        if child.is_widget() {
            let plugin_data = child.shared_plugin_data.get("designcompose");
            if let Some(vsw_data) = plugin_data {
                if let Some(text_layout) = vsw_data.get("vsw-extended-auto-layout") {
                    let extended_auto_layout: Option<ExtendedAutoLayout> =
                        serde_json::from_str(text_layout.as_str()).ok();
                    if let Some(extended_auto_layout) = extended_auto_layout {
                        if extended_auto_layout.auto_layout_data.size_policy == SizePolicy::Hug {
                            return Some(extended_auto_layout.layout);
                        }
                    }
                }
            }
        }
    }
    None
}

fn check_text_node_string_res(node: &figma_schema::Node) -> Option<String> {
    let plugin_data = node.shared_plugin_data.get("designcompose");
    if let Some(vsw_data) = plugin_data {
        return vsw_data.get("vsw-string-res").cloned();
    }
    None
}

// Map Figma's new flexbox-based Auto Layout properties to our own flexbox-based layout
// properties.
fn compute_layout(
    node: &figma_schema::Node,
    parent: Option<&figma_schema::Node>,
) -> Result<ViewStyle, Error> {
    let mut style = ViewStyle::new_default();
    style.node_style_mut().display_type =
        if node.visible { Display::DISPLAY_FLEX.into() } else { Display::DISPLAY_NONE.into() };

    // Determine if the parent is using Auto Layout (and thus is a Flexbox parent) or if it isn't.
    let parent_frame = parent.and_then(|p| p.frame());
    let parent_bounding_box = parent.and_then(|p| p.absolute_bounding_box);
    //let parent_is_root = parent.is_none();
    let parent_is_flexbox = if let Some(frame) = parent_frame {
        !frame.layout_mode.is_none()
    } else {
        // The root container is from our toolkit, and uses flexbox.
        //parent_is_root
        false
    };
    let mut hug_width = false;
    let mut hug_height = false;

    if let Some(bounds) = node.absolute_bounding_box {
        style.layout_style_mut().bounding_box =
            Some(Size { width: bounds.width(), height: bounds.height(), ..Default::default() })
                .into()
    }

    if let Some(max_width) = node.max_width {
        style.layout_style_mut().max_width = DimensionProto::new_points(max_width);
    }
    if let Some(max_height) = node.max_height {
        style.layout_style_mut().max_height = DimensionProto::new_points(max_height);
    }

    if let Some(min_width) = node.min_width {
        style.layout_style_mut().min_width = DimensionProto::new_points(min_width);
    }
    if let Some(min_height) = node.min_height {
        style.layout_style_mut().min_height = DimensionProto::new_points(min_height);
    }

    // Frames can implement Auto Layout on their children.
    if let Some(frame) = node.frame() {
        style.layout_style_mut().position_type = match frame.layout_positioning {
            LayoutPositioning::Absolute => PositionType::POSITION_TYPE_ABSOLUTE.into(),
            LayoutPositioning::Auto => PositionType::POSITION_TYPE_RELATIVE.into(),
        };
        style.layout_style_mut().width = DimensionProto::new_auto();
        style.layout_style_mut().height = DimensionProto::new_auto();
        style.layout_style_mut().flex_grow = frame.layout_grow;
        style.layout_style_mut().flex_basis = if frame.layout_grow == 1.0 {
            // When layout_grow is 1, it means the node's width/height is set to FILL.
            // Figma doesn't explicitly provide this info, but we need flex_basis = 0
            // for it to grow from zero to fill the container.
            DimensionProto::new_points(0.0)
        } else {
            DimensionProto::new_undefined()
        };
        style.layout_style_mut().flex_shrink = 0.0;
        style.node_style_mut().horizontal_sizing = frame.layout_sizing_horizontal.into_proto_val();
        style.node_style_mut().vertical_sizing = frame.layout_sizing_vertical.into_proto_val();

        // Check for a flex direction override, which can happen if this node has a child widget
        let flex_direction_override = check_child_size_override(node);
        if let Some(dir) = flex_direction_override {
            style.layout_style_mut().flex_direction = match dir {
                LayoutType::Horizontal => FlexDirection::FLEX_DIRECTION_ROW.into(),
                LayoutType::Vertical => FlexDirection::FLEX_DIRECTION_COLUMN.into(),
                _ => FlexDirection::FLEX_DIRECTION_NONE.into(),
            };
        } else {
            style.layout_style_mut().flex_direction = match frame.layout_mode {
                figma_schema::LayoutMode::Horizontal => FlexDirection::FLEX_DIRECTION_ROW.into(),
                figma_schema::LayoutMode::Vertical => FlexDirection::FLEX_DIRECTION_COLUMN.into(),
                figma_schema::LayoutMode::None | figma_schema::LayoutMode::Unknown => {
                    FlexDirection::FLEX_DIRECTION_NONE.into()
                }
            };
        }
        style.layout_style_mut().padding = Some(DimensionRect {
            start: DimensionProto::new_points(frame.padding_left),
            end: DimensionProto::new_points(frame.padding_right),
            top: DimensionProto::new_points(frame.padding_top),
            bottom: DimensionProto::new_points(frame.padding_bottom),
            ..Default::default()
        })
        .into();

        style.layout_style_mut().item_spacing = Some(ItemSpacing {
            ItemSpacingType: Some(item_spacing::ItemSpacingType::Fixed(frame.item_spacing as i32)),
            ..Default::default()
        })
        .into();
        match frame.layout_align {
            // Counter axis stretch
            Some(figma_schema::LayoutAlign::Stretch) => {
                style.layout_style_mut().align_self = AlignSelf::ALIGN_SELF_STRETCH.into();
            }
            _ => (),
        };
        style.layout_style_mut().align_items = match frame.counter_axis_align_items {
            figma_schema::LayoutAlignItems::Center => AlignItems::ALIGN_ITEMS_CENTER.into(),
            figma_schema::LayoutAlignItems::Max => AlignItems::ALIGN_ITEMS_FLEX_END.into(),
            figma_schema::LayoutAlignItems::Min => AlignItems::ALIGN_ITEMS_FLEX_START.into(),
            figma_schema::LayoutAlignItems::SpaceBetween => {
                AlignItems::ALIGN_ITEMS_FLEX_START.into()
            } // XXX
            figma_schema::LayoutAlignItems::Baseline => AlignItems::ALIGN_ITEMS_BASELINE.into(),
        };
        style.layout_style_mut().justify_content = match frame.primary_axis_align_items {
            figma_schema::LayoutAlignItems::Center => JustifyContent::JUSTIFY_CONTENT_CENTER.into(),
            figma_schema::LayoutAlignItems::Max => JustifyContent::JUSTIFY_CONTENT_FLEX_END.into(),
            figma_schema::LayoutAlignItems::Min => {
                JustifyContent::JUSTIFY_CONTENT_FLEX_START.into()
            }
            figma_schema::LayoutAlignItems::SpaceBetween => {
                JustifyContent::JUSTIFY_CONTENT_SPACE_BETWEEN.into()
            }
            figma_schema::LayoutAlignItems::Baseline => {
                JustifyContent::JUSTIFY_CONTENT_FLEX_START.into()
            }
        };
        // The toolkit picks "Stretch" as a sensible default, but we don't
        // want that for Figma elements.
        style.layout_style_mut().align_content = AlignContent::ALIGN_CONTENT_FLEX_START.into();

        let align_self_stretch =
            style.layout_style_mut().align_self == AlignSelf::ALIGN_SELF_STRETCH.into();
        if let Some(bounds) = node.absolute_bounding_box {
            // If align_self is set to stretch, we want width/height to be Auto, even if the
            // frame's primary or counter axis sizing mode is set to Fixed.
            let dim_points_or_auto = |points| {
                if align_self_stretch {
                    //|| parent_is_root {
                    DimensionProto::new_auto()
                } else {
                    DimensionProto::new_points(points)
                }
            };
            match frame.layout_mode {
                figma_schema::LayoutMode::Horizontal => {
                    hug_width =
                        frame.primary_axis_sizing_mode == figma_schema::LayoutSizingMode::Auto;
                    hug_height =
                        frame.counter_axis_sizing_mode == figma_schema::LayoutSizingMode::Auto;
                    style.layout_style_mut().width = match frame.primary_axis_sizing_mode {
                        figma_schema::LayoutSizingMode::Fixed => {
                            dim_points_or_auto(bounds.width().ceil()).into()
                        }
                        figma_schema::LayoutSizingMode::Auto => DimensionProto::new_auto(),
                    };
                    style.layout_style_mut().height = match frame.counter_axis_sizing_mode {
                        figma_schema::LayoutSizingMode::Fixed => {
                            dim_points_or_auto(bounds.height().ceil()).into()
                        }
                        figma_schema::LayoutSizingMode::Auto => DimensionProto::new_auto(),
                    };
                    if hug_width && node.min_width.is_none() {
                        style.layout_style_mut().min_width = DimensionProto::new_auto();
                    }
                }
                figma_schema::LayoutMode::Vertical => {
                    hug_width =
                        frame.counter_axis_sizing_mode == figma_schema::LayoutSizingMode::Auto;
                    hug_height =
                        frame.primary_axis_sizing_mode == figma_schema::LayoutSizingMode::Auto;
                    style.layout_style_mut().width = match frame.counter_axis_sizing_mode {
                        figma_schema::LayoutSizingMode::Fixed => {
                            dim_points_or_auto(bounds.width().ceil()).into()
                        }
                        figma_schema::LayoutSizingMode::Auto => DimensionProto::new_auto(),
                    };
                    style.layout_style_mut().height = match frame.primary_axis_sizing_mode {
                        figma_schema::LayoutSizingMode::Fixed => {
                            dim_points_or_auto(bounds.height().ceil()).into()
                        }
                        figma_schema::LayoutSizingMode::Auto => DimensionProto::new_auto(),
                    };
                    if hug_height && node.min_height.is_none() {
                        style.layout_style_mut().min_height = DimensionProto::new_auto();
                    }
                }
                _ => {
                    // Frame is not autolayout, so use the layout sizing mode
                    // to determine size. If we have a node size specified, use
                    // that instead of the bounds since the node size is the
                    // size without rotation and scale.
                    let (width, height) = if let Some(size) = &node.size {
                        (size.x(), size.y())
                    } else {
                        (bounds.width().ceil(), bounds.height().ceil())
                    };

                    if frame.layout_sizing_horizontal == figma_schema::LayoutSizing::Fill {
                        style.layout_style_mut().width = DimensionProto::new_auto();
                    } else {
                        style.layout_style_mut().width = DimensionProto::new_points(width);
                    }

                    if frame.layout_sizing_vertical == figma_schema::LayoutSizing::Fill {
                        style.layout_style_mut().height = DimensionProto::new_auto();
                    } else {
                        style.layout_style_mut().height = DimensionProto::new_points(height);
                    }
                }
            }

            if !frame.layout_mode.is_none() {
                let width_points = bounds.width().ceil();
                let height_points = bounds.height().ceil();
                style.layout_style_mut().width = match frame.layout_sizing_horizontal {
                    figma_schema::LayoutSizing::Fixed => DimensionProto::new_points(width_points),
                    figma_schema::LayoutSizing::Fill => DimensionProto::new_auto(),
                    figma_schema::LayoutSizing::Hug => DimensionProto::new_auto(),
                };
                style.layout_style_mut().height = match frame.layout_sizing_vertical {
                    figma_schema::LayoutSizing::Fixed => DimensionProto::new_points(height_points),
                    figma_schema::LayoutSizing::Fill => DimensionProto::new_auto(),
                    figma_schema::LayoutSizing::Hug => DimensionProto::new_auto(),
                };
            }
        }
    }

    // Setup widget size to expand to its parent
    let mut is_widget_or_parent_widget = node.is_widget();
    if let Some(parent) = parent {
        if !is_widget_or_parent_widget {
            is_widget_or_parent_widget = parent.is_widget();
        }
    }
    if is_widget_or_parent_widget {
        style.layout_style_mut().position_type = PositionType::POSITION_TYPE_ABSOLUTE.into();
        style.layout_style_mut().width = DimensionProto::new_auto();
        style.layout_style_mut().height = DimensionProto::new_auto();
        style.layout_style_mut().left = DimensionProto::new_points(0.0);
        style.layout_style_mut().right = DimensionProto::new_points(0.0);
        style.layout_style_mut().top = DimensionProto::new_points(0.0);
        style.layout_style_mut().bottom = DimensionProto::new_points(0.0);
    }

    // Vector layers have some layout properties for themselves, but not for their children.
    if let Some(vector) = node.vector() {
        match vector.layout_align {
            // Counter axis stretch
            Some(figma_schema::LayoutAlign::Stretch) => {
                style.layout_style_mut().align_self = AlignSelf::ALIGN_SELF_STRETCH.into();
            }
            _ => (),
        };
        style.layout_style_mut().position_type = match vector.layout_positioning {
            LayoutPositioning::Absolute => PositionType::POSITION_TYPE_ABSOLUTE.into(),
            LayoutPositioning::Auto => PositionType::POSITION_TYPE_RELATIVE.into(),
        };
        style.layout_style_mut().width = DimensionProto::new_auto();
        style.layout_style_mut().height = DimensionProto::new_auto();
    }
    if let Some(bounds) = node.absolute_bounding_box {
        if !hug_width && node.min_width.is_none() {
            style.layout_style_mut().min_width = DimensionProto::new_points(bounds.width().ceil());
        }
        if !hug_height && node.min_height.is_none() {
            style.layout_style_mut().min_height =
                DimensionProto::new_points(bounds.height().ceil());
        }
    }

    if let Some(size) = &node.size {
        if size.is_valid() {
            if !hug_width && node.min_width.is_none() {
                style.layout_style_mut().min_width = DimensionProto::new_points(size.x());
            }
            if !hug_height && node.min_height.is_none() {
                style.layout_style_mut().min_height = DimensionProto::new_points(size.y());
            }
            // Set fixed vector size
            // TODO need to change to support scale?
            if node.vector().is_some() {
                style.layout_style_mut().width = DimensionProto::new_points(size.x());
                style.layout_style_mut().height = DimensionProto::new_points(size.y());
            }

            style.node_style_mut().node_size.as_mut().map(|s| {
                s.width = size.x();
                s.height = size.y();
            });
        }
    }

    // For text we want to force the width.
    if let figma_schema::NodeData::Text { vector, style: text_style, .. } = &node.data {
        style.layout_style_mut().flex_grow = vector.layout_grow;
        if vector.layout_grow == 1.0 {
            // When the value of layout_grow is 1, it is because the node has
            // its width or height set to FILL. Figma's node properties don't
            // specify this, but flex_basis needs to be set to 0 so that it
            // starts out small and grows to fill the container
            style.layout_style_mut().flex_basis = DimensionProto::new_points(0.0);
        }
        style.node_style_mut().horizontal_sizing = vector.layout_sizing_horizontal.into_proto_val();
        style.node_style_mut().vertical_sizing = vector.layout_sizing_vertical.into_proto_val();

        // The text style also contains some layout information. We previously exposed
        // auto-width text in our plugin.
        match text_style.text_auto_resize {
            figma_schema::TextAutoResize::Height => {
                if vector.layout_sizing_horizontal == figma_schema::LayoutSizing::Fill {
                    style.layout_style_mut().width = DimensionProto::new_auto();
                } else {
                    style.layout_style_mut().width = style.layout_style().min_width.clone();
                }
                style.layout_style_mut().height = DimensionProto::new_auto();
            }
            figma_schema::TextAutoResize::WidthAndHeight => {
                if node.min_width.is_none() {
                    style.layout_style_mut().min_width = DimensionProto::new_auto();
                }
                style.layout_style_mut().width = DimensionProto::new_auto();
                style.layout_style_mut().height = DimensionProto::new_auto();
            }
            // TextAutoResize::Truncate is deprecated
            // Use fixed width and height
            _ => {
                style.layout_style_mut().width = style.layout_style().min_width.clone();
                style.layout_style_mut().height = style.layout_style().min_height.clone();
            }
        }
    }

    if !parent_is_flexbox
        || style.layout_style_mut().position_type == PositionType::POSITION_TYPE_ABSOLUTE.into()
    {
        match (node.absolute_bounding_box, parent_bounding_box) {
            (Some(bounds), Some(parent_bounds)) => {
                style.layout_style_mut().position_type =
                    PositionType::POSITION_TYPE_ABSOLUTE.into();

                // Figure out all the values we might need when calculating the layout constraints.
                let (width, height) = if let Some(size) = &node.size {
                    (size.x(), size.y())
                } else {
                    (bounds.width().ceil(), bounds.height().ceil())
                };
                let left = (bounds.x() - parent_bounds.x()).round();
                let right = parent_bounds.width().ceil() - (left + bounds.width().ceil()); // px from our right edge to parent's right edge
                let top = (bounds.y() - parent_bounds.y()).round();
                let bottom = parent_bounds.height().ceil() - (top + bounds.height().ceil());

                match node.constraints().map(|c| c.horizontal) {
                    Some(figma_schema::HorizontalLayoutConstraintValue::Left) | None => {
                        style.layout_style_mut().left = DimensionProto::new_percent(0.0);
                        style.layout_style_mut().right = DimensionProto::new_auto();
                        style
                            .layout_style_mut()
                            .margin
                            .as_mut()
                            .map(|m| m.set_start(Dimension::Points(left)));

                        if !hug_width && !node.is_text() {
                            style.layout_style_mut().width = DimensionProto::new_points(width);
                        }
                    }
                    Some(figma_schema::HorizontalLayoutConstraintValue::Right) => {
                        style.layout_style_mut().left = DimensionProto::new_auto();
                        style.layout_style_mut().right = DimensionProto::new_percent(0.0);
                        style
                            .layout_style_mut()
                            .margin
                            .as_mut()
                            .map(|m| m.set_end(Dimension::Points(right)));
                        if !hug_width && !node.is_text() {
                            style.layout_style_mut().width = DimensionProto::new_points(width);
                        }
                    }
                    Some(figma_schema::HorizontalLayoutConstraintValue::LeftRight) => {
                        style.layout_style_mut().left = DimensionProto::new_percent(0.0);
                        style.layout_style_mut().right = DimensionProto::new_percent(0.0);
                        style
                            .layout_style_mut()
                            .margin
                            .as_mut()
                            .map(|m| m.set_start(Dimension::Points(left)));
                        style
                            .layout_style_mut()
                            .margin
                            .as_mut()
                            .map(|m| m.set_end(Dimension::Points(right)));
                        style.layout_style_mut().width = DimensionProto::new_auto();
                    }
                    Some(figma_schema::HorizontalLayoutConstraintValue::Center) => {
                        // Centering with absolute positioning isn't directly possible; instead we
                        // give our style a left/top margin of 50%, which centers the left/top edge
                        // within the parent, then we apply the delta to move it to the correct
                        // location using the left/top property. All of this adds up to position the
                        // component where it was in Figma, but anchored to the horizontal/vertical
                        // centerpoint.
                        style.layout_style_mut().left = DimensionProto::new_percent(0.5);
                        style.layout_style_mut().right = DimensionProto::new_auto();
                        style.layout_style_mut().margin.as_mut().map(|m| {
                            m.set_start(Dimension::Points(
                                left - parent_bounds.width().ceil() / 2.0,
                            ))
                        });
                        if !hug_width && !node.is_text() {
                            style.layout_style_mut().width = DimensionProto::new_points(width);
                        }
                    }
                    Some(figma_schema::HorizontalLayoutConstraintValue::Scale) => {
                        let is_zero: bool = parent_bounds.width() == 0.0;
                        style.layout_style_mut().left = DimensionProto::new_percent(if is_zero {
                            0.0
                        } else {
                            left / parent_bounds.width().ceil()
                        });
                        style.layout_style_mut().right = DimensionProto::new_percent(if is_zero {
                            0.0
                        } else {
                            right / parent_bounds.width().ceil()
                        });
                        style.layout_style_mut().width = DimensionProto::new_auto();
                        if node.min_width.is_none() {
                            style.layout_style_mut().min_width = DimensionProto::new_auto();
                        }
                    }
                }

                match node.constraints().map(|c| c.vertical) {
                    Some(figma_schema::VerticalLayoutConstraintValue::Top) | None => {
                        style.layout_style_mut().top = DimensionProto::new_percent(0.0);
                        style.layout_style_mut().bottom = DimensionProto::new_auto();
                        style
                            .layout_style_mut()
                            .margin
                            .as_mut()
                            .map(|m| m.set_top(Dimension::Points(top)));
                        if !hug_height && !node.is_text() {
                            style.layout_style_mut().height = DimensionProto::new_points(height);
                        }
                    }
                    Some(figma_schema::VerticalLayoutConstraintValue::Bottom) => {
                        style.layout_style_mut().top = DimensionProto::new_auto();
                        style.layout_style_mut().bottom = DimensionProto::new_percent(0.0);
                        style
                            .layout_style_mut()
                            .margin
                            .as_mut()
                            .map(|m| m.set_bottom(Dimension::Points(bottom)));
                        if !hug_height && !node.is_text() {
                            style.layout_style_mut().height = DimensionProto::new_points(height);
                        }
                    }
                    Some(figma_schema::VerticalLayoutConstraintValue::TopBottom) => {
                        style.layout_style_mut().top = DimensionProto::new_percent(0.0);
                        style.layout_style_mut().bottom = DimensionProto::new_percent(0.0);
                        style
                            .layout_style_mut()
                            .margin
                            .as_mut()
                            .map(|m| m.set_top(Dimension::Points(top)));
                        style
                            .layout_style_mut()
                            .margin
                            .as_mut()
                            .map(|m| m.set_bottom(Dimension::Points(bottom)));
                        style.layout_style_mut().height = DimensionProto::new_auto();
                    }
                    Some(figma_schema::VerticalLayoutConstraintValue::Center) => {
                        style.layout_style_mut().top = DimensionProto::new_percent(0.5);
                        style.layout_style_mut().bottom = DimensionProto::new_auto();
                        style.layout_style_mut().margin.as_mut().map(|m| {
                            m.set_top(Dimension::Points(top - parent_bounds.height().ceil() / 2.0))
                        });
                        if !hug_height && !node.is_text() {
                            style.layout_style_mut().height = DimensionProto::new_points(height);
                        }
                    }
                    Some(figma_schema::VerticalLayoutConstraintValue::Scale) => {
                        let is_zero: bool = parent_bounds.height() == 0.0;
                        let top = if is_zero { 0.0 } else { top / parent_bounds.height().ceil() };
                        let bottom =
                            if is_zero { 0.0 } else { bottom / parent_bounds.height().ceil() };
                        style.layout_style_mut().top = DimensionProto::new_percent(top);
                        style.layout_style_mut().bottom = DimensionProto::new_percent(bottom);
                        style.layout_style_mut().height = DimensionProto::new_auto();
                        if node.min_height.is_none() {
                            style.layout_style_mut().min_height = DimensionProto::new_auto();
                        }
                    }
                }
            }
            // Handle nodes with constraints but no parent context (e.g. replacement
            // content fetched as top-level nodes via NodeQuery::Name). We preserve the
            // constraint type with zero-offset margins so the layout engine can apply
            // them when this node is placed into its runtime parent.
            (Some(bounds), None) => {
                let has_constraints = node.constraints().is_some();
                if has_constraints {
                    style.layout_style_mut().position_type =
                        PositionType::POSITION_TYPE_ABSOLUTE.into();

                    let (width, height) = if let Some(size) = &node.size {
                        (size.x(), size.y())
                    } else {
                        (bounds.width().ceil(), bounds.height().ceil())
                    };

                    match node.constraints().map(|c| c.horizontal) {
                        Some(figma_schema::HorizontalLayoutConstraintValue::Left) | None => {
                            style.layout_style_mut().left = DimensionProto::new_percent(0.0);
                            style.layout_style_mut().right = DimensionProto::new_auto();
                            style
                                .layout_style_mut()
                                .margin
                                .as_mut()
                                .map(|m| m.set_start(Dimension::Points(0.0)));
                            if !hug_width && !node.is_text() {
                                style.layout_style_mut().width = DimensionProto::new_points(width);
                            }
                        }
                        Some(figma_schema::HorizontalLayoutConstraintValue::Right) => {
                            style.layout_style_mut().left = DimensionProto::new_auto();
                            style.layout_style_mut().right = DimensionProto::new_percent(0.0);
                            style
                                .layout_style_mut()
                                .margin
                                .as_mut()
                                .map(|m| m.set_end(Dimension::Points(0.0)));
                            if !hug_width && !node.is_text() {
                                style.layout_style_mut().width = DimensionProto::new_points(width);
                            }
                        }
                        Some(figma_schema::HorizontalLayoutConstraintValue::LeftRight) => {
                            style.layout_style_mut().left = DimensionProto::new_percent(0.0);
                            style.layout_style_mut().right = DimensionProto::new_percent(0.0);
                            style
                                .layout_style_mut()
                                .margin
                                .as_mut()
                                .map(|m| m.set_start(Dimension::Points(0.0)));
                            style
                                .layout_style_mut()
                                .margin
                                .as_mut()
                                .map(|m| m.set_end(Dimension::Points(0.0)));
                            style.layout_style_mut().width = DimensionProto::new_auto();
                        }
                        Some(figma_schema::HorizontalLayoutConstraintValue::Center) => {
                            style.layout_style_mut().left = DimensionProto::new_percent(0.5);
                            style.layout_style_mut().right = DimensionProto::new_auto();
                            // Without parent size, use -width/2 to center
                            style
                                .layout_style_mut()
                                .margin
                                .as_mut()
                                .map(|m| m.set_start(Dimension::Points(-width / 2.0)));
                            if !hug_width && !node.is_text() {
                                style.layout_style_mut().width = DimensionProto::new_points(width);
                            }
                        }
                        Some(figma_schema::HorizontalLayoutConstraintValue::Scale) => {
                            // Without parent context, scale behaves like stretch
                            style.layout_style_mut().left = DimensionProto::new_percent(0.0);
                            style.layout_style_mut().right = DimensionProto::new_percent(0.0);
                            style.layout_style_mut().width = DimensionProto::new_auto();
                            if node.min_width.is_none() {
                                style.layout_style_mut().min_width = DimensionProto::new_auto();
                            }
                        }
                    }

                    match node.constraints().map(|c| c.vertical) {
                        Some(figma_schema::VerticalLayoutConstraintValue::Top) | None => {
                            style.layout_style_mut().top = DimensionProto::new_percent(0.0);
                            style.layout_style_mut().bottom = DimensionProto::new_auto();
                            style
                                .layout_style_mut()
                                .margin
                                .as_mut()
                                .map(|m| m.set_top(Dimension::Points(0.0)));
                            if !hug_height && !node.is_text() {
                                style.layout_style_mut().height =
                                    DimensionProto::new_points(height);
                            }
                        }
                        Some(figma_schema::VerticalLayoutConstraintValue::Bottom) => {
                            style.layout_style_mut().top = DimensionProto::new_auto();
                            style.layout_style_mut().bottom = DimensionProto::new_percent(0.0);
                            style
                                .layout_style_mut()
                                .margin
                                .as_mut()
                                .map(|m| m.set_bottom(Dimension::Points(0.0)));
                            if !hug_height && !node.is_text() {
                                style.layout_style_mut().height =
                                    DimensionProto::new_points(height);
                            }
                        }
                        Some(figma_schema::VerticalLayoutConstraintValue::TopBottom) => {
                            style.layout_style_mut().top = DimensionProto::new_percent(0.0);
                            style.layout_style_mut().bottom = DimensionProto::new_percent(0.0);
                            style
                                .layout_style_mut()
                                .margin
                                .as_mut()
                                .map(|m| m.set_top(Dimension::Points(0.0)));
                            style
                                .layout_style_mut()
                                .margin
                                .as_mut()
                                .map(|m| m.set_bottom(Dimension::Points(0.0)));
                            style.layout_style_mut().height = DimensionProto::new_auto();
                        }
                        Some(figma_schema::VerticalLayoutConstraintValue::Center) => {
                            style.layout_style_mut().top = DimensionProto::new_percent(0.5);
                            style.layout_style_mut().bottom = DimensionProto::new_auto();
                            style
                                .layout_style_mut()
                                .margin
                                .as_mut()
                                .map(|m| m.set_top(Dimension::Points(-height / 2.0)));
                            if !hug_height && !node.is_text() {
                                style.layout_style_mut().height =
                                    DimensionProto::new_points(height);
                            }
                        }
                        Some(figma_schema::VerticalLayoutConstraintValue::Scale) => {
                            style.layout_style_mut().top = DimensionProto::new_percent(0.0);
                            style.layout_style_mut().bottom = DimensionProto::new_percent(0.0);
                            style.layout_style_mut().height = DimensionProto::new_auto();
                            if node.min_height.is_none() {
                                style.layout_style_mut().min_height = DimensionProto::new_auto();
                            }
                        }
                    }
                }
            }
            _ => {}
        }
    }

    Ok(style)
}

fn convert_transform(transform: &figma_schema::Transform) -> LayoutTransform {
    LayoutTransform::row_major_2d(
        transform[0][0].unwrap_or(1.0),
        transform[1][0].unwrap_or(0.0),
        transform[0][1].unwrap_or(0.0),
        transform[1][1].unwrap_or(1.0),
        transform[0][2].unwrap_or(0.0),
        transform[1][2].unwrap_or(0.0),
    )
}

fn convert_blend_mode(blend_mode: Option<figma_schema::BlendMode>) -> BlendMode {
    match blend_mode {
        Some(figma_schema::BlendMode::PassThrough) | None => BlendMode::BLEND_MODE_PASS_THROUGH,
        Some(figma_schema::BlendMode::Normal) => BlendMode::BLEND_MODE_NORMAL,
        Some(figma_schema::BlendMode::Darken) => BlendMode::BLEND_MODE_DARKEN,
        Some(figma_schema::BlendMode::Multiply) => BlendMode::BLEND_MODE_MULTIPLY,
        Some(figma_schema::BlendMode::LinearBurn) => BlendMode::BLEND_MODE_LINEAR_BURN,
        Some(figma_schema::BlendMode::ColorBurn) => BlendMode::BLEND_MODE_COLOR_BURN,
        Some(figma_schema::BlendMode::Lighten) => BlendMode::BLEND_MODE_LIGHTEN,
        Some(figma_schema::BlendMode::Screen) => BlendMode::BLEND_MODE_SCREEN,
        Some(figma_schema::BlendMode::LinearDodge) => BlendMode::BLEND_MODE_LINEAR_DODGE,
        Some(figma_schema::BlendMode::ColorDodge) => BlendMode::BLEND_MODE_COLOR_DODGE,
        Some(figma_schema::BlendMode::Overlay) => BlendMode::BLEND_MODE_OVERLAY,
        Some(figma_schema::BlendMode::SoftLight) => BlendMode::BLEND_MODE_SOFT_LIGHT,
        Some(figma_schema::BlendMode::HardLight) => BlendMode::BLEND_MODE_HARD_LIGHT,
        Some(figma_schema::BlendMode::Difference) => BlendMode::BLEND_MODE_DIFFERENCE,
        Some(figma_schema::BlendMode::Exclusion) => BlendMode::BLEND_MODE_EXCLUSION,
        Some(figma_schema::BlendMode::Hue) => BlendMode::BLEND_MODE_HUE,
        Some(figma_schema::BlendMode::Saturation) => BlendMode::BLEND_MODE_SATURATION,
        Some(figma_schema::BlendMode::Color) => BlendMode::BLEND_MODE_COLOR,
        Some(figma_schema::BlendMode::Luminosity) => BlendMode::BLEND_MODE_LUMINOSITY,
    }
}

fn compute_background(
    last_paint: &figma_schema::Paint,
    images: &mut ImageContext,
    node_name: &String,
    key_to_global_id_map: &mut HashMap<String, String>,
) -> Background {
    if let figma_schema::PaintData::Solid { color, bound_variables } = &last_paint.data {
        let solid_bg =
            bound_variables_color(bound_variables, color, last_paint.opacity, key_to_global_id_map);
        Background {
            background_type: Some(Background_type::Solid(solid_bg)),
            opacity: last_paint.opacity,
            ..Default::default()
        }
    } else if let figma_schema::PaintData::Image {
        image_ref: Some(image_ref),
        filters,
        scale_mode,
        image_transform,
        scaling_factor,
        rotation,
        ..
    } = &last_paint.data
    {
        let mut image_filter_list = Vec::new();

        if let Some(image_filters) = filters {
            if let Some(sat) = image_filters.saturation {
                image_filter_list.push(FilterOp {
                    FilterOpType: Some(filter_op::FilterOpType::Grayscale(sat * -1.0)),
                    ..Default::default()
                });
            }

            if let Some(contrast) = image_filters.contrast {
                image_filter_list.push(FilterOp {
                    FilterOpType: Some(filter_op::FilterOpType::Contrast(contrast + 1.0)),
                    ..Default::default()
                });
            }

            if let Some(exposure) = image_filters.exposure {
                let exp_adj: f32;
                //Below 0, it's linear to -1.  But don't let it get set to -1 or it goes black.

                if exposure > 0.0 {
                    exp_adj = 1.0 + exposure * 6.0; //webrender's scaling for brightness isn't linear
                } else {
                    exp_adj = 0.1 + (1.0 + exposure);
                }

                image_filter_list.push(FilterOp {
                    FilterOpType: Some(filter_op::FilterOpType::Brightness(exp_adj)),
                    ..Default::default()
                });
            }
        }

        // Figma's image transform is inverted from what most graphics APIs expect, so invert
        // it here to avoid doing matrix inversions at render time.
        let mut transform = image_transform
            .map(|tx| convert_transform(&tx).inverse().unwrap_or(LayoutTransform::identity()))
            .unwrap_or(LayoutTransform::identity());

        // Figma has already applied the rotation in "stretch" mode.
        if *rotation != 0.0 && *scale_mode != figma_schema::ScaleMode::Stretch {
            transform = transform.pre_rotate(0.0, 0.0, 1.0, (*rotation).to_radians());
        }

        if let Some(scale_factor) = *scaling_factor {
            transform = transform.post_scale(scale_factor, scale_factor, scale_factor);
        }

        let bg_scale_mode = match scale_mode {
            figma_schema::ScaleMode::Tile => background::ScaleMode::SCALE_MODE_TILE,
            figma_schema::ScaleMode::Fill => background::ScaleMode::SCALE_MODE_FILL,
            figma_schema::ScaleMode::Fit => background::ScaleMode::SCALE_MODE_FIT,
            figma_schema::ScaleMode::Stretch => background::ScaleMode::SCALE_MODE_STRETCH,
        };

        if let Some(fill) = images.image_fill(image_ref, node_name) {
            Background {
                background_type: Some(background::Background_type::Image(background::Image {
                    key: fill,
                    filters: image_filter_list,
                    transform: Some(transform.to_2d()).into(),
                    scale_mode: bg_scale_mode.into(),
                    opacity: last_paint.opacity,
                    res_name: images.image_res(image_ref),
                    ..Default::default()
                })),
                opacity: last_paint.opacity,
                ..Default::default()
            }
        } else if !image_filter_list.is_empty() {
            // There's no image but we have filters, so store those with no image in case there's
            // a runtime customization that specifies an image source.
            Background {
                background_type: Some(background::Background_type::Image(background::Image {
                    key: String::new(),
                    filters: image_filter_list,
                    transform: Some(transform.to_2d()).into(),
                    scale_mode: bg_scale_mode.into(),
                    opacity: last_paint.opacity,
                    res_name: None,
                    ..Default::default()
                })),
                opacity: last_paint.opacity,
                ..Default::default()
            }
        } else {
            Background::new_none()
        }
    } else if let figma_schema::PaintData::GradientLinear { gradient } = &last_paint.data {
        let start_x = gradient.gradient_handle_positions[0].x();
        let start_y = gradient.gradient_handle_positions[0].y();
        let end_x = gradient.gradient_handle_positions[1].x();
        let end_y = gradient.gradient_handle_positions[1].y();

        let mut g_stops: Vec<background::ColorStop> = Vec::new();

        let stops = &gradient.gradient_stops;

        if stops.is_empty() {
            error!("No stops found for linear gradient {:?}", gradient);
            Background::new_none()
        } else {
            for s in stops {
                let c = bound_variables_color(
                    &s.bound_variables,
                    &s.color,
                    last_paint.opacity,
                    key_to_global_id_map,
                );
                let g = background::ColorStop {
                    position: s.position,
                    color: Some(c).into(),
                    ..Default::default()
                };
                g_stops.push(g);
            }

            Background {
                background_type: Some(background::Background_type::LinearGradient(
                    background::LinearGradient {
                        start_x,
                        start_y,
                        end_x,
                        end_y,
                        color_stops: g_stops,
                        ..Default::default()
                    },
                )),
                opacity: last_paint.opacity,
                ..Default::default()
            }
        }
    } else if let figma_schema::PaintData::GradientAngular { gradient } = &last_paint.data {
        let center_x = gradient.gradient_handle_positions[0].x();
        let center_y = gradient.gradient_handle_positions[0].y();
        let end_x = gradient.gradient_handle_positions[1].x();
        let end_y = gradient.gradient_handle_positions[1].y();
        let cross_x = gradient.gradient_handle_positions[2].x();
        let cross_y = gradient.gradient_handle_positions[2].y();

        let angle = (f32::atan2(center_x - end_x, end_y - center_y) + PI) % (2.0 * PI);
        let scale = f32::sqrt(f32::powf(end_x - center_x, 2.0) + f32::powf(end_y - center_y, 2.0))
            / f32::sqrt(f32::powf(cross_x - center_x, 2.0) + f32::powf(cross_y - center_y, 2.0));

        let mut g_stops: Vec<background::ColorStop> = Vec::new();

        let stops = &gradient.gradient_stops;

        if stops.is_empty() {
            error!("No stops found for angular gradient {:?}", gradient);
            Background::new_none()
        } else {
            for s in stops {
                let c = bound_variables_color(
                    &s.bound_variables,
                    &s.color,
                    last_paint.opacity,
                    key_to_global_id_map,
                );
                let g = background::ColorStop {
                    position: s.position,
                    color: Some(c).into(),
                    ..Default::default()
                };
                g_stops.push(g);
            }

            Background {
                background_type: Some(background::Background_type::AngularGradient(
                    background::AngularGradient {
                        center_x,
                        center_y,
                        angle,
                        scale,
                        color_stops: g_stops,
                        ..Default::default()
                    },
                )),
                opacity: last_paint.opacity,
                ..Default::default()
            }
        }
    } else if let figma_schema::PaintData::GradientRadial { gradient } = &last_paint.data {
        let center_x = gradient.gradient_handle_positions[0].x();
        let center_y = gradient.gradient_handle_positions[0].y();
        let end_x = gradient.gradient_handle_positions[1].x();
        let end_y = gradient.gradient_handle_positions[1].y();
        let width_x = gradient.gradient_handle_positions[2].x();
        let width_y = gradient.gradient_handle_positions[2].y();

        let angle = (f32::atan2(center_x - end_x, end_y - center_y) + PI) % (2.0 * PI);
        let radius = (
            f32::sqrt(f32::powf(end_x - center_x, 2.0) + f32::powf(end_y - center_y, 2.0)),
            f32::sqrt(f32::powf(width_x - center_x, 2.0) + f32::powf(width_y - center_y, 2.0)),
        );

        let mut g_stops: Vec<background::ColorStop> = Vec::new();

        let stops = &gradient.gradient_stops;

        if stops.is_empty() {
            error!("No stops found for radial gradient {:?}", gradient);
            Background::new_none()
        } else {
            for s in stops {
                let c = bound_variables_color(
                    &s.bound_variables,
                    &s.color,
                    last_paint.opacity,
                    key_to_global_id_map,
                );
                let g = background::ColorStop {
                    position: s.position,
                    color: Some(c).into(),
                    ..Default::default()
                };
                g_stops.push(g);
            }

            Background {
                background_type: Some(background::Background_type::RadialGradient(
                    background::RadialGradient {
                        center_x,
                        center_y,
                        angle,
                        radius_x: radius.0,
                        radius_y: radius.1,
                        color_stops: g_stops,
                        ..Default::default()
                    },
                )),
                opacity: last_paint.opacity,
                ..Default::default()
            }
        }
    } else if let figma_schema::PaintData::GradientDiamond { gradient } = &last_paint.data {
        let center_x = gradient.gradient_handle_positions[0].x();
        let center_y = gradient.gradient_handle_positions[0].y();
        let end_x = gradient.gradient_handle_positions[1].x();
        let end_y = gradient.gradient_handle_positions[1].y();
        let width_x = gradient.gradient_handle_positions[2].x();
        let width_y = gradient.gradient_handle_positions[2].y();

        let angle = (f32::atan2(center_x - end_x, end_y - center_y) + PI) % (2.0 * PI);
        let radius = (
            f32::sqrt(f32::powf(end_x - center_x, 2.0) + f32::powf(end_y - center_y, 2.0)),
            f32::sqrt(f32::powf(width_x - center_x, 2.0) + f32::powf(width_y - center_y, 2.0)),
        );

        let mut g_stops: Vec<background::ColorStop> = Vec::new();

        let stops = &gradient.gradient_stops;
        if stops.is_empty() {
            error!("No stops found for diamond gradient {:?}", gradient);
            Background::new_none()
        } else {
            for s in stops {
                let c = bound_variables_color(
                    &s.bound_variables,
                    &s.color,
                    last_paint.opacity,
                    key_to_global_id_map,
                );
                let g = background::ColorStop {
                    position: s.position,
                    color: Some(c).into(),
                    ..Default::default()
                };
                g_stops.push(g);
            }

            Background {
                background_type: Some(background::Background_type::RadialGradient(
                    background::RadialGradient {
                        center_x,
                        center_y,
                        angle,
                        radius_x: radius.0,
                        radius_y: radius.1,
                        color_stops: g_stops,
                        ..Default::default()
                    },
                )),
                opacity: last_paint.opacity,
                ..Default::default()
            }
        }
    } else {
        Background::new_none()
    }
}

/// Extracts node reactions from Figma REST `interactions` (authoritative whenever
/// `node.interactions` is non-empty) or falls back to legacy `vsw-reactions` plugin data.
fn extract_node_reactions(
    node: &figma_schema::Node,
    plugin_data: Option<&HashMap<String, String>>,
    component_context: &mut ComponentContext,
) -> Vec<Reaction> {
    if !node.interactions.is_empty() {
        let rest_reactions: Vec<Reaction> =
            node.interactions.iter().flat_map(|i| i.to_reactions()).collect();
        component_context.add_destination_nodes(&rest_reactions);
        return rest_reactions;
    }

    let Some(vsw_reactions) = plugin_data.and_then(|vsw_data| vsw_data.get("vsw-reactions")) else {
        return Vec::new();
    };
    match serde_json::from_str::<Vec<ReactionJson>>(vsw_reactions.as_str()) {
        Ok(mut parsed) => {
            let reactions: Vec<Reaction> = parsed
                .drain(..)
                .filter_map(|r| {
                    let maybe_reaction: Option<Reaction> = r.into();
                    if maybe_reaction.is_none() {
                        warn!("Warning: reaction has empty action. Json: {}", vsw_reactions);
                    }
                    maybe_reaction
                })
                .collect();
            component_context.add_destination_nodes(&reactions);
            reactions
        }
        Err(e) => {
            warn!("Error parsing reaction: {}. Json: {}", e, vsw_reactions);
            Vec::new()
        }
    }
}

// We have a 1:1 correspondence between Nodes and Views which is super nice.
fn visit_node(
    node: &figma_schema::Node,
    parent: Option<&figma_schema::Node>,
    component_map: &HashMap<String, figma_schema::Component>,
    component_set_map: &HashMap<String, figma_schema::ComponentSet>,
    component_context: &mut ComponentContext,
    images: &mut ImageContext,
    parent_plugin_data: Option<&HashMap<String, String>>,
    hidden_node_policy: HiddenNodePolicy,
    key_to_global_id_map: &mut HashMap<String, String>,
) -> Result<View, Error> {
    // See if we have any plugin data. If we have plugin data passed in, it came from a parent
    // widget, so use it. Otherwise look for it in the shared plugin data.
    let mut plugin_data = None;
    let mut child_plugin_data = None;
    if parent_plugin_data.is_some() {
        plugin_data = parent_plugin_data;
    } else if node.shared_plugin_data.contains_key("designcompose") {
        plugin_data = node.shared_plugin_data.get("designcompose");
        if node.is_widget() {
            child_plugin_data = plugin_data;
            plugin_data = None;
        }
    }

    // First determine our layout style, then accumulate our visual style.
    let mut style = compute_layout(node, parent)?;

    let mut component_info = None;
    // If this is an instance of a component, then link to the original component so that we can substitute
    // Figma components for alternative implementations when the toolkit_schema tree gets mapped to actual
    // views.
    if let figma_schema::NodeData::Instance { component_id, .. } = &node.data {
        if let Some(component_metadata) = component_map.get(component_id) {
            component_info = Some(ComponentInfo {
                name: component_metadata.name.clone(),
                id: component_id.clone(),
                component_set_name: component_set_map
                    .get(&component_metadata.component_set_id)
                    .unwrap_or(&figma_schema::ComponentSet::default())
                    .name
                    .clone(),
                overrides_table: HashMap::new(),
                ..Default::default()
            });
            // Make sure we convert this component node so that we can compute any variant style delta
            // later on.
            component_context.add_component_info(component_id);
        }
    }
    // If this is a component, also set the component info so that if the variant changes at runtime, the
    // variant node has this component info and can use it to change to the other variant.
    if let figma_schema::NodeData::Component { frame: _ } = &node.data {
        if let Some(component_metadata) = component_map.get(&node.id) {
            component_info = Some(ComponentInfo {
                name: component_metadata.name.clone(),
                id: node.id.clone(),
                component_set_name: component_set_map
                    .get(&component_metadata.component_set_id)
                    .unwrap_or(&figma_schema::ComponentSet::default())
                    .name
                    .clone(),
                overrides_table: HashMap::new(),
                ..Default::default()
            });
        }
    }

    // Check relative transform to see if there is a rotation.
    if let Some(transform) = node.relative_transform {
        let parent_bounding_box = parent.and_then(|p| p.absolute_bounding_box);
        let bounds = node.absolute_bounding_box;

        fn get(transform: [[Option<f32>; 3]; 2], a: usize, b: usize) -> f32 {
            assert!(a <= 1);
            assert!(b <= 2);
            transform[a][b].unwrap_or(0.0)
        }

        if let (Some(parent_bounds), Some(bounds)) = (parent_bounding_box, bounds) {
            let r = LayoutTransform::row_major_2d(
                get(transform, 0, 0),
                get(transform, 1, 0),
                get(transform, 0, 1),
                get(transform, 1, 1),
                get(transform, 0, 2),
                get(transform, 1, 2),
            );

            // Provide an unaltered transform from the last relevant parent.
            style.node_style_mut().relative_transform = Some(r.clone()).into();
            // And an additional transform with translation removed.
            let r = r.post_translate(
                -(bounds.x() - parent_bounds.x()),
                -(bounds.y() - parent_bounds.y()),
                0.0,
            );
            style.node_style_mut().transform = Some(r).into();
        }
    }

    // Extract prototype reactions from Figma REST `interactions` or legacy `vsw-reactions`.
    let reactions: Option<Vec<Reaction>> = {
        let extracted = extract_node_reactions(node, plugin_data, component_context);
        (!extracted.is_empty()).then_some(extracted)
    };

    // We have some extra info for frames from the plugin which isn't present
    // in the REST response.
    let frame_extras: Option<FrameExtras> = {
        if let Some(vsw_data) = plugin_data {
            if let Some(extras) = vsw_data.get("vsw-frame-extras") {
                let json: Option<FrameExtrasJson> = serde_json::from_str(extras.as_str()).ok();
                json.map(|j| j.into())
            } else {
                None
            }
        } else {
            None
        }
    };

    style.node_style_mut().scalable_data = plugin_data
        .and_then(|vsw_data| vsw_data.get("scalableui"))
        .and_then(|scalable_json| {
            let parse_result = serde_json::from_str::<ScalableUiDataJson>(scalable_json.as_str());
            if parse_result.is_err() {
                warn!(
                    "Error parsing scalable ui data: node {} json {}: -> {:?}",
                    node.name, scalable_json, parse_result
                );
            }
            parse_result.ok()
        })
        .and_then(|x| Some(x.into()))
        .into();

    if let Some(scalable_data) = &mut style.node_style_mut().scalable_data.as_mut() {
        if let Some(data) = &mut scalable_data.data {
            match data {
                scalable_uidata::Data::Set(set) => {
                    // Add component ids of the children of a component set
                    if node.vector().is_none() {
                        for child in node.children.iter() {
                            set.variant_ids.push(child.id.clone());
                        }
                    }
                }
                _ => {}
            }
        }
    }

    // We have shader that can be used to draw the background.
    style.node_style_mut().shader_data = plugin_data
        .and_then(|vsw_data| vsw_data.get("shader"))
        .and_then(|extras| serde_json::from_str::<ShaderDataJson>(extras).ok())
        .and_then(|shader_data_json| shader_data_json.into_shader_data(images))
        .into();

    let mut scroll_info = ScrollInfo::new_default();

    let extended_auto_layout: Option<ExtendedAutoLayout> = {
        if let Some(vsw_data) = plugin_data {
            if let Some(text_layout) = vsw_data.get("vsw-extended-auto-layout") {
                serde_json::from_str(text_layout.as_str()).ok()
            } else {
                None
            }
        } else {
            None
        }
    };

    let mut has_extended_auto_layout = false;
    let mut is_widget_list = false;
    let mut size_policy = SizePolicy::default();

    if let Some(frame) = node.frame() {
        style.node_style_mut().flex_wrap = match frame.layout_wrap {
            figma_schema::LayoutWrap::Wrap => FlexWrap::FLEX_WRAP_WRAP.into(),
            figma_schema::LayoutWrap::NoWrap => FlexWrap::FLEX_WRAP_NO_WRAP.into(),
        };
    }

    // Apply the extra auto layout properties.
    if let Some(extended_auto_layout) = extended_auto_layout {
        let layout = extended_auto_layout.layout;
        // Only consider extended auto layout if the layout is not None. This filters out old
        // extended layout data that may have been written to Figma nodes using an old widget
        // or our old extended layout plugin.
        has_extended_auto_layout = layout != LayoutType::None;

        // We only override the native layout_wrap behavior if the extended_auto_layout explicitly provides wrap=true.
        if extended_auto_layout.wrap {
            style.node_style_mut().flex_wrap = FlexWrap::FLEX_WRAP_WRAP.into();
        }

        style.node_style_mut().grid_layout_type = match layout {
            LayoutType::AutoColumns => Some(GridLayoutType::GRID_LAYOUT_TYPE_AUTO_COLUMNS.into()),
            LayoutType::FixedColumns => Some(GridLayoutType::GRID_LAYOUT_TYPE_FIXED_COLUMNS.into()),
            LayoutType::FixedRows => Some(GridLayoutType::GRID_LAYOUT_TYPE_FIXED_ROWS.into()),
            LayoutType::AutoRows => Some(GridLayoutType::GRID_LAYOUT_TYPE_AUTO_ROWS.into()),
            LayoutType::Horizontal => Some(GridLayoutType::GRID_LAYOUT_TYPE_HORIZONTAL.into()),
            LayoutType::Vertical => Some(GridLayoutType::GRID_LAYOUT_TYPE_VERTICAL.into()),
            _ => None,
        };

        if layout.is_grid() {
            let cld = &extended_auto_layout.common_data;
            let gld = &extended_auto_layout.grid_layout_data;
            let horizontal =
                layout == LayoutType::FixedColumns || layout == LayoutType::AutoColumns;

            style.node_style_mut().grid_adaptive_min_size = gld.adaptive_min_size;
            style.node_style_mut().grid_columns_rows =
                extended_auto_layout.grid_layout_data.columns_rows;

            if let Some(padding) = style.layout_style_mut().padding.as_mut() {
                padding.start = DimensionProto::new_points(cld.margin_left);
                padding.end = DimensionProto::new_points(cld.margin_right);
                padding.top = DimensionProto::new_points(cld.margin_top);
                padding.bottom = DimensionProto::new_points(cld.margin_bottom);
            }

            style.layout_style_mut().item_spacing = if gld.auto_spacing {
                if horizontal {
                    Some(ItemSpacing::new_auto(gld.horizontal_spacing, gld.auto_spacing_item_size))
                        .into()
                } else {
                    Some(ItemSpacing::new_auto(gld.vertical_spacing, gld.auto_spacing_item_size))
                        .into()
                }
            } else if horizontal {
                Some(ItemSpacing::new_fixed(gld.horizontal_spacing)).into()
            } else {
                Some(ItemSpacing::new_fixed(gld.vertical_spacing)).into()
            };
            style.node_style_mut().cross_axis_item_spacing = if horizontal {
                gld.vertical_spacing as f32
            } else {
                gld.horizontal_spacing as f32
            };

            if cld.scrolling {
                scroll_info.overflow = if horizontal {
                    OverflowDirection::OVERFLOW_DIRECTION_VERTICAL_SCROLLING.into()
                } else {
                    OverflowDirection::OVERFLOW_DIRECTION_HORIZONTAL_SCROLLING.into()
                };
            }

            for grid_span in extended_auto_layout.grid_layout_data.span_content {
                // Parse variant name with format "property1=value1, property2=value2" into variant_hash
                let mut variant_hash: HashMap<String, String> = HashMap::new();
                let props_and_names = grid_span.node_name.split(',');
                for prop_var in props_and_names {
                    let prop_variant = prop_var.to_string();
                    let variant_parts: Vec<&str> = prop_variant.split('=').collect();
                    if variant_parts.len() == 2 {
                        variant_hash
                            .insert(variant_parts[0].to_string(), variant_parts[1].to_string());
                    } else {
                        warn!("Invalid grid span variant: {:?}", variant_parts);
                    }
                }

                style.node_style_mut().grid_span_contents.push(GridSpan {
                    node_name: grid_span.node_name.clone(),
                    node_variant: variant_hash,
                    span: grid_span.span,
                    max_span: grid_span.max_span,
                    ..Default::default()
                })
            }
        } else if layout.is_row_or_column() {
            // For a horizontal or vertical autolayout, the widget uses the
            // standard Figma autolayout properties which is already handled by the frame layout
            // code above, so all we need to do is set the scrolling info if it is checked and the
            // space between boolean.
            if extended_auto_layout.common_data.scrolling {
                scroll_info.overflow = if layout == LayoutType::Vertical {
                    OverflowDirection::OVERFLOW_DIRECTION_VERTICAL_SCROLLING.into()
                } else {
                    OverflowDirection::OVERFLOW_DIRECTION_HORIZONTAL_SCROLLING.into()
                };
            }
            if extended_auto_layout.auto_layout_data.space_between {
                style.layout_style_mut().justify_content =
                    JustifyContent::JUSTIFY_CONTENT_SPACE_BETWEEN.into();
            }
            is_widget_list = true;
            size_policy = extended_auto_layout.auto_layout_data.size_policy;
        }
        // Store the extra scrolling properties in scroll_info
        scroll_info.paged_scrolling = extended_auto_layout.paged_scrolling;

        // Set parameters that limit the number of children for this frame
        if extended_auto_layout.limit_content {
            let lcd = extended_auto_layout.limit_content_data;
            style.node_style_mut().max_children = Some(lcd.max_num_items);
            style.node_style_mut().overflow_node_id = Some(lcd.overflow_node_id);
            style.node_style_mut().overflow_node_name = Some(lcd.overflow_node_name);
        }
    }

    if !has_extended_auto_layout && !is_widget_list {
        let plugin_data = node.shared_plugin_data.get("designcompose");
        if let Some(plugin_data) = plugin_data {
            if let Some(auto_layout_str) = plugin_data.get("vsw-extended-auto-layout") {
                let extended_auto_layout: Option<ExtendedAutoLayout> =
                    serde_json::from_str(auto_layout_str.as_str()).ok();
                if let Some(extended_auto_layout) = extended_auto_layout {
                    is_widget_list = extended_auto_layout.layout.is_row_or_column();
                    size_policy = extended_auto_layout.auto_layout_data.size_policy;
                }
            }
        }
    }

    // If this node is a widget or a child of a widget with a horizontal or vertical layout,
    // we need to set our size depending on whether the size policy is hug or fixed.
    if is_widget_list {
        if size_policy == SizePolicy::Hug {
            style.layout_style_mut().position_type = PositionType::POSITION_TYPE_RELATIVE.into();
            style.layout_style_mut().width = DimensionProto::new_auto();
            style.layout_style_mut().height = DimensionProto::new_auto();
        } else {
            style.layout_style_mut().position_type = PositionType::POSITION_TYPE_ABSOLUTE.into();
        }
    }

    // Blend mode is common to all elements.
    style.node_style_mut().blend_mode = convert_blend_mode(node.blend_mode).into();

    style.node_style_mut().opacity = Some(node.opacity);

    style.node_style_mut().stroke.as_mut().map(|stroke| {
        for visible_stroke in node.strokes.iter().filter(|paint| paint.visible) {
            stroke.strokes.push(compute_background(
                visible_stroke,
                images,
                &node.name,
                key_to_global_id_map,
            ));
        }

        // Copy out the common styles from frames and supported content.
        if let Some(individual_stroke_weights) = node.individual_stroke_weights {
            stroke.stroke_weight = Some(StrokeWeight {
                stroke_weight_type: Some(stroke_weight::Stroke_weight_type::Individual(
                    stroke_weight::Individual {
                        top: individual_stroke_weights.top,
                        right: individual_stroke_weights.right,
                        bottom: individual_stroke_weights.bottom,
                        left: individual_stroke_weights.left,
                        ..Default::default()
                    },
                )),
                ..Default::default()
            })
            .into();
        } else if let Some(stroke_weight) = node.stroke_weight {
            stroke.stroke_weight = Some(StrokeWeight {
                stroke_weight_type: Some(stroke_weight::Stroke_weight_type::Uniform(stroke_weight)),
                ..Default::default()
            })
            .into();
        }
        stroke.stroke_align = match node.stroke_align {
            Some(figma_schema::StrokeAlign::Inside) => StrokeAlign::STROKE_ALIGN_INSIDE.into(),
            Some(figma_schema::StrokeAlign::Center) => StrokeAlign::STROKE_ALIGN_CENTER.into(),
            Some(figma_schema::StrokeAlign::Outside) | None => {
                StrokeAlign::STROKE_ALIGN_OUTSIDE.into()
            }
        };

        // We have shader that can be used to draw the stroke.
        stroke.shader_data = plugin_data
            .and_then(|vsw_data| vsw_data.get("strokeShader"))
            .and_then(|extras| serde_json::from_str::<ShaderDataJson>(extras).ok())
            .and_then(|shader_data_json| shader_data_json.into_shader_data(images))
            .into();
    });
    // Pull out the visual style for "frame-ish" nodes.
    if let Some(frame) = node.frame() {
        style.node_style_mut().overflow = if frame.clips_content {
            Overflow::OVERFLOW_HIDDEN.into()
        } else {
            Overflow::OVERFLOW_VISIBLE.into()
        };
        // Don't overwrite scroll behavior if it was already set from grid layout
        if scroll_info.overflow == OverflowDirection::OVERFLOW_DIRECTION_NONE.into() {
            scroll_info.overflow = {
                let dir: OverflowDirection = frame.overflow_direction.into();
                dir.into()
            }
        }
    } else if let figma_schema::NodeData::Text {
        characters,
        style: text_style,
        character_style_overrides,
        style_override_table,
        ..
    } = &node.data
    {
        if let Some(text_fill) = node.fills.iter().filter(|paint| paint.visible).last() {
            style.node_style_mut().font_color =
                Some(compute_background(text_fill, images, &node.name, key_to_global_id_map))
                    .into();
        }
        style.node_style_mut().font_size = if let Some(vars) = &node.bound_variables {
            Some(NumOrVar::from_var(vars, "fontSize", text_style.font_size, key_to_global_id_map))
        } else {
            Some(NumOrVar::from_num(text_style.font_size))
        }
        .into();

        if let Some(vars) = &node.bound_variables {
            if let Some(var_id) = vars.get_variable("characters") {
                let key_part = var_id.strip_prefix("VariableID:").unwrap_or(&var_id);
                let key = key_part.split('/').next().unwrap_or(key_part);
                key_to_global_id_map.insert(key.to_string(), var_id.clone());
            }
        }

        style.node_style_mut().font_weight = if let Some(vars) = &node.bound_variables {
            Some(FontWeight::new_with_num_or_var_type(NumOrVarType::from_var(
                vars,
                "fontWeight",
                text_style.font_weight,
                key_to_global_id_map,
            )))
            .into()
        } else {
            Some(FontWeight::from_num(text_style.font_weight)).into()
        };
        if text_style.italic {
            style.node_style_mut().font_style = FontStyle::FONT_STYLE_ITALIC.into();
        }
        style.node_style_mut().text_decoration = match text_style.text_decoration {
            figma_schema::TextDecoration::None => TextDecoration::TEXT_DECORATION_NONE.into(),
            figma_schema::TextDecoration::Underline => {
                TextDecoration::TEXT_DECORATION_UNDERLINE.into()
            }
            figma_schema::TextDecoration::Strikethrough => {
                TextDecoration::TEXT_DECORATION_STRIKETHROUGH.into()
            }
        };
        style.node_style_mut().letter_spacing = Some(text_style.letter_spacing.clone());
        style.node_style_mut().font_family = text_style.font_family.clone();
        match text_style.text_align_horizontal {
            figma_schema::TextAlignHorizontal::Center => {
                style.node_style_mut().text_align = TextAlign::TEXT_ALIGN_CENTER.into()
            }
            figma_schema::TextAlignHorizontal::Left => {
                style.node_style_mut().text_align = TextAlign::TEXT_ALIGN_LEFT.into()
            }
            figma_schema::TextAlignHorizontal::Right => {
                style.node_style_mut().text_align = TextAlign::TEXT_ALIGN_RIGHT.into()
            }
            figma_schema::TextAlignHorizontal::Justified => {
                style.node_style_mut().text_align = TextAlign::TEXT_ALIGN_CENTER.into()
            } // XXX
        }
        style.node_style_mut().text_align_vertical = match text_style.text_align_vertical {
            figma_schema::TextAlignVertical::Center => {
                TextAlignVertical::TEXT_ALIGN_VERTICAL_CENTER.into()
            }
            figma_schema::TextAlignVertical::Top => {
                TextAlignVertical::TEXT_ALIGN_VERTICAL_TOP.into()
            }
            figma_schema::TextAlignVertical::Bottom => {
                TextAlignVertical::TEXT_ALIGN_VERTICAL_BOTTOM.into()
            }
        };
        style.node_style_mut().line_height = match text_style.line_height_unit {
            // It's a percentage of the font size.
            figma_schema::LineHeightUnit::FontSizePercentage => Some(LineHeight {
                line_height_type: Some(Line_height_type::Pixels(
                    text_style.font_size * text_style.line_height_percent_font_size / 100.0,
                )),
                ..Default::default()
            })
            .into(),
            // It's a percentage of the intrinsic line height of the font itself.
            figma_schema::LineHeightUnit::IntrinsicPercentage => Some(LineHeight {
                line_height_type: Some(Line_height_type::Percent(
                    text_style.line_height_percent_font_size / 100.0,
                )),
                ..Default::default()
            })
            .into(),
            // It's an absolute value in pixels.
            figma_schema::LineHeightUnit::Pixels => Some(LineHeight {
                line_height_type: Some(Line_height_type::Pixels(text_style.line_height_px)),
                ..Default::default()
            })
            .into(),
        };
        style.node_style_mut().opacity = Some(node.opacity);
        let convert_opentype_flags = |flags: &HashMap<String, u32>| -> Vec<FontFeature> {
            let mut font_features = Vec::new();
            for (flag, value) in flags {
                let flag_ascii = flag.to_ascii_lowercase();
                if flag_ascii.len() == 4 {
                    // Smoke check to see if the flag is valid
                    font_features.push(FontFeature {
                        tag: flag_ascii,
                        enabled: *value == 1,
                        ..Default::default()
                    });
                } else {
                    warn!("Unsupported OpenType flag: {}", flag)
                }
            }
            font_features
        };
        style.node_style_mut().font_features = convert_opentype_flags(&text_style.opentype_flags);

        // We can map the "drop shadow" effect to our text shadow functionality, but we can't
        // map the other effects. (We either implement them on Rects, or we don't implement in
        // a compatible way).
        for effect in &node.effects {
            if !effect.visible {
                continue;
            }
            match effect.effect_type {
                figma_schema::EffectType::DropShadow => {
                    let shadow_color = bound_variables_color(
                        &effect.bound_variables,
                        &effect.color,
                        1.0,
                        key_to_global_id_map,
                    );
                    style.node_style_mut().text_shadow = Some(TextShadow {
                        blur_radius: effect.radius,
                        color: Some(shadow_color).into(),
                        offset_x: effect.offset.x(),
                        offset_y: effect.offset.y(),
                        ..Default::default()
                    })
                    .into();
                }
                _ => {}
            }
        }

        if text_style.text_truncation == figma_schema::TextTruncation::Ending {
            style.node_style_mut().text_overflow = TextOverflow::TEXT_OVERFLOW_ELLIPSIS.into();
        }

        if text_style.max_lines > 0 {
            style.node_style_mut().line_count = Some(text_style.max_lines as _);
        }
        if let Some(hl) = text_style.hyperlink.clone() {
            if hl.url.is_empty() {
                style.node_style_mut().hyperlink = None.into()
            } else {
                style.node_style_mut().hyperlink = Some(hl.into()).into();
            }
        }

        return if character_style_overrides.is_empty() {
            // No character customization, so this is just a plain styled text object
            Ok(View::new_text(
                &node.id,
                &node.name,
                style,
                component_info,
                reactions,
                characters,
                check_text_node_string_res(node),
                node.absolute_bounding_box.map(|r| (&r).into()),
                RenderMethod::RENDER_METHOD_NONE,
                node.explicit_variable_modes.as_ref().unwrap_or(&HashMap::new()).clone(),
            ))
        } else {
            // Build some runs of custom styled text out of the style overrides. We need to be able to iterate
            // over unicode graphemes.
            //
            // XXX: This current method doesn't handle zero width joiners in compound emojis correctly; the modifier
            //      and zwj and emoji are treated as separate characters
            let graphemes: Vec<&str> = characters.graphemes(true).collect();
            let mut last_style: Option<usize> = None;
            let mut current_run = String::new();
            let mut runs: Vec<StyledTextRun> = Vec::new();
            let sub_style = text_style.to_sub_type_style();

            let mut flush = |current_run: &mut String, last_style: &mut Option<usize>| {
                if current_run.is_empty() {
                    return;
                }

                let sub_style = last_style.map_or(&sub_style, |id| {
                    style_override_table.get(&id.to_string()).unwrap_or(&sub_style)
                });

                // Use the color from the substyle fills, or fall back to the style color. This is pretty clunky.
                let text_color = if let Some(text_fill) =
                    sub_style.fills.iter().filter(|paint| paint.visible).last()
                {
                    let substyle_fill =
                        compute_background(text_fill, images, &node.name, key_to_global_id_map);
                    if substyle_fill.is_some() {
                        substyle_fill
                    } else {
                        style.node_style().font_color.clone().unwrap_or_default()
                    }
                } else {
                    style.node_style().font_color.clone().unwrap_or_default()
                };
                let font_size = if let Some(fs) = sub_style.font_size {
                    NumOrVarType::Num(fs)
                } else {
                    style
                        .node_style_mut()
                        .font_size
                        .clone()
                        .unwrap_or_default()
                        .NumOrVarType
                        .unwrap_or(NumOrVarType::Num(0.0))
                };
                let font_family = if sub_style.font_family.is_some() {
                    sub_style.font_family.clone()
                } else {
                    style.node_style().font_family.clone()
                };
                let font_weight = if let Some(fw) = sub_style.font_weight {
                    FontWeight::from_num(fw)
                } else {
                    style.node_style().font_weight.clone().unwrap_or_default()
                };
                let font_style = if let Some(true) = sub_style.italic {
                    FontStyle::FONT_STYLE_ITALIC.into()
                } else {
                    style.node_style().font_style.clone()
                };
                let text_decoration = match sub_style.text_decoration {
                    Some(figma_schema::TextDecoration::Strikethrough) => {
                        TextDecoration::TEXT_DECORATION_STRIKETHROUGH.into()
                    }
                    Some(figma_schema::TextDecoration::Underline) => {
                        TextDecoration::TEXT_DECORATION_UNDERLINE.into()
                    }
                    Some(figma_schema::TextDecoration::None) => style.node_style().text_decoration,
                    None => style.node_style().text_decoration,
                };
                let hyperlink: Option<Hyperlink> = if let Some(hl) = sub_style.hyperlink.clone() {
                    if hl.url.is_empty() {
                        None
                    } else {
                        Some(hl.into())
                    }
                } else {
                    None
                };
                let style = TextStyle {
                    text_color: Some(text_color).into(),
                    font_size: Some(NumOrVar {
                        NumOrVarType: Some(font_size),
                        ..Default::default()
                    })
                    .into(),
                    font_family,
                    font_weight: Some(font_weight).into(),
                    font_style, // Italic or Normal
                    font_stretch: style.node_style().font_stretch.clone(), // Not in SubTypeStyle.
                    letter_spacing: sub_style
                        .letter_spacing
                        .unwrap_or(style.node_style().letter_spacing.unwrap_or(0.0)),
                    text_decoration: text_decoration.into(),
                    line_height: style.node_style().line_height.clone(),

                    font_features: convert_opentype_flags(
                        &sub_style
                            .opentype_flags
                            .clone()
                            .unwrap_or(text_style.opentype_flags.clone()),
                    ),
                    hyperlink: hyperlink.into(),
                    ..Default::default()
                };
                let mut has_handled = false;
                if runs.len() > 0 {
                    let last_run = runs.get(runs.len() - 1);
                    if let Some(lr) = last_run {
                        if let Some(last_run_style) = lr.style.clone().into_option() {
                            if last_run_style == style {
                                error!(
                                    "The two styles are the same. This might fail to match the
                                localization plugin generated string resource. We will merge
                                them together."
                                );
                                let to_be_merged = runs.pop();
                                let mut new_run = String::new();
                                if let Some(tbm) = to_be_merged {
                                    new_run.push_str(&tbm.text);
                                    new_run.push_str(current_run);
                                    runs.push(StyledTextRun {
                                        text: new_run,
                                        style: Some(style.clone()).into(),
                                        ..Default::default()
                                    });
                                    has_handled = true;
                                }
                            }
                        }
                    }
                }
                if !has_handled {
                    runs.push(StyledTextRun {
                        text: current_run.clone(),
                        style: Some(style.clone()).into(),
                        ..Default::default()
                    });
                }
                *current_run = String::new();
                *last_style = None;
            };

            for (idx, g) in graphemes.iter().enumerate() {
                let style_id = if character_style_overrides.len() > idx {
                    Some(character_style_overrides[idx])
                } else {
                    None
                };
                // Do we need to flush the current run?
                if style_id != last_style && !current_run.is_empty() {
                    // Flush!
                    flush(&mut current_run, &mut last_style);
                    current_run = g.to_string();
                } else {
                    current_run = current_run + g;
                }
                last_style = style_id;
            }
            flush(&mut current_run, &mut last_style);

            Ok(View::new_styled_text(
                &node.id,
                &node.name,
                style,
                component_info,
                reactions,
                runs,
                check_text_node_string_res(node),
                node.absolute_bounding_box.map(|r| (&r).into()),
                RenderMethod::RENDER_METHOD_NONE,
            ))
        };
    }

    for fill in node.fills.iter().filter(|paint| paint.visible) {
        style.node_style_mut().backgrounds.push(compute_background(
            fill,
            images,
            &node.name,
            key_to_global_id_map,
        ));
    }

    // Convert any path data we have; we'll use it for non-frame types.
    let fill_paths = if let Some(fills) = &node.fill_geometry {
        fills.iter().filter_map(parse_path).collect()
    } else {
        Vec::new()
    };

    // Normally the client will compute stroke paths itself, because Figma returns incorrect
    // stroke geometry for shapes with an area (e.g.: not lines) with Outside or Inside
    // stroke treatment. However, when a shape has no area (e.g.: it is a line), then the
    // fill geometry will be empty so we *have* to use the stroke geometry.
    let mut stroke_paths = if let Some(strokes) = &node.stroke_geometry {
        strokes.iter().filter_map(parse_path).collect()
    } else {
        Vec::new()
    };

    // Get the raw number values for the corner radii. If any are non-zero, set the boolean
    // has_corner_radius to true.
    let (corner_radius_values, mut has_corner_radius) =
        if let Some(border_radii) = node.rectangle_corner_radii {
            // rectangle_corner_radii is set if the corner radii are not all the same
            (
                [border_radii[0], border_radii[1], border_radii[2], border_radii[3]],
                border_radii[0] > 0.0
                    || border_radii[1] > 0.0
                    || border_radii[2] > 0.0
                    || border_radii[3] > 0.0,
            )
        } else if let Some(border_radius) = node.corner_radius {
            // corner_radius is set if all four corners are set to the same value
            ([border_radius, border_radius, border_radius, border_radius], border_radius > 0.0)
        } else {
            ([0.0, 0.0, 0.0, 0.0], false)
        };

    // Collect the corner radii values to be saved into the view. If the corner radii are set
    // to variables, they will be set to NumOrVar::Var. Otherwise they will be set to NumOrVar::Num.
    let corner_radius = if let Some(vars) = &node.bound_variables {
        let corner_values = if vars.has_var("rectangleCornerRadii") {
            (
                NumOrVarType::from_var_hash(
                    vars,
                    "rectangleCornerRadii",
                    "RECTANGLE_TOP_LEFT_CORNER_RADIUS",
                    corner_radius_values[0],
                    key_to_global_id_map,
                ),
                NumOrVarType::from_var_hash(
                    vars,
                    "rectangleCornerRadii",
                    "RECTANGLE_TOP_RIGHT_CORNER_RADIUS",
                    corner_radius_values[1],
                    key_to_global_id_map,
                ),
                NumOrVarType::from_var_hash(
                    vars,
                    "rectangleCornerRadii",
                    "RECTANGLE_BOTTOM_LEFT_CORNER_RADIUS",
                    corner_radius_values[2],
                    key_to_global_id_map,
                ),
                NumOrVarType::from_var_hash(
                    vars,
                    "rectangleCornerRadii",
                    "RECTANGLE_BOTTOM_RIGHT_CORNER_RADIUS",
                    corner_radius_values[3],
                    key_to_global_id_map,
                ),
            )
        } else {
            (
                NumOrVarType::from_var(
                    vars,
                    "topLeftRadius",
                    corner_radius_values[0],
                    key_to_global_id_map,
                ),
                NumOrVarType::from_var(
                    vars,
                    "topRightRadius",
                    corner_radius_values[1],
                    key_to_global_id_map,
                ),
                NumOrVarType::from_var(
                    vars,
                    "bottomRightRadius",
                    corner_radius_values[2],
                    key_to_global_id_map,
                ),
                NumOrVarType::from_var(
                    vars,
                    "bottomLeftRadius",
                    corner_radius_values[3],
                    key_to_global_id_map,
                ),
            )
        };
        if vars.has_var("topLeftRadius")
            || vars.has_var("topRightRadius")
            || vars.has_var("bottomRightRadius")
            || vars.has_var("bottomLeftRadius")
            || vars.has_var("rectangleCornerRadii")
        {
            has_corner_radius = true;
        }
        [corner_values.0, corner_values.1, corner_values.2, corner_values.3]
    } else {
        [
            NumOrVarType::Num(corner_radius_values[0]),
            NumOrVarType::Num(corner_radius_values[1]),
            NumOrVarType::Num(corner_radius_values[2]),
            NumOrVarType::Num(corner_radius_values[3]),
        ]
    };

    let to_vector = |array: &[NumOrVarType; 4]| -> Vec<NumOrVar> {
        array
            .clone()
            .map(|i| NumOrVar { NumOrVarType: Some(i), ..Default::default() })
            .into_iter()
            .collect()
    };

    let make_rect = |is_mask| -> ViewShape {
        if has_corner_radius {
            ViewShape::new_round_rect(RoundRect {
                corner_radii: to_vector(&corner_radius),
                corner_smoothing: 0.0, // Not in Figma REST API
                is_mask,
                ..Default::default()
            })
        } else {
            ViewShape::new_rect(view_shape::view_shape::Box { is_mask, ..Default::default() })
        }
    };

    // Check to see if there is additional plugin data to set this node up as
    // a type of meter (dials/gauges/progress bars)
    if let Some(vsw_data) = plugin_data {
        if let Some(data) = vsw_data.get("vsw-meter-data") {
            let meter_data = serde_json::from_str::<MeterJson>(data.as_str());
            match meter_data {
                Ok(meter_data) => {
                    let proto_data = match meter_data {
                        MeterJson::ArcData(data) => Meter_data_type::ArcData(ArcMeterData {
                            enabled: data.enabled,
                            start: data.start,
                            end: data.end,
                            discrete: data.discrete,
                            discrete_value: data.discrete_value,
                            corner_radius: data.corner_radius,
                            ..Default::default()
                        }),
                        MeterJson::RotationData(data) => {
                            Meter_data_type::RotationData(RotationMeterData {
                                enabled: data.enabled,
                                start: data.start,
                                end: data.end,
                                discrete: data.discrete,
                                discrete_value: data.discrete_value,
                                ..Default::default()
                            })
                        }
                        MeterJson::ProgressBarData(data) => {
                            Meter_data_type::ProgressBarData(ProgressBarMeterData {
                                enabled: data.enabled,
                                discrete: data.discrete,
                                discrete_value: data.discrete_value,
                                draggable: data.draggable,
                                vertical: data.vertical,
                                start_x: data.start_x,
                                end_x: data.end_x,
                                start_y: data.start_y,
                                end_y: data.end_y,
                                ..Default::default()
                            })
                        }
                        MeterJson::ProgressMarkerData(data) => {
                            Meter_data_type::ProgressMarkerData(ProgressMarkerMeterData {
                                enabled: data.enabled,
                                discrete: data.discrete,
                                discrete_value: data.discrete_value,
                                draggable: data.draggable,
                                vertical: data.vertical,
                                start_x: data.start_x,
                                end_x: data.end_x,
                                start_y: data.start_y,
                                end_y: data.end_y,
                                ..Default::default()
                            })
                        }
                        MeterJson::ProgressVectorData(data) => {
                            // ProgressVectors contain vector drawing instructions as a string. We convert this into vector
                            // drawing instructions in a ProgressVectorMeterData struct and replace the normal stroke
                            // vector data with it.
                            if data.enabled {
                                stroke_paths = data.paths.iter().filter_map(parse_path).collect();
                            }
                            Meter_data_type::ProgressVectorData(ProgressVectorMeterData {
                                enabled: data.enabled,
                                discrete: data.discrete,
                                discrete_value: data.discrete_value,
                                ..Default::default()
                            })
                        }
                    };
                    style.node_style_mut().meter_data =
                        Some(MeterData { meter_data_type: Some(proto_data), ..Default::default() })
                            .into();
                }
                Err(e) => {
                    error!("Failed to parse meter data: {}", e);
                }
            }
        }
    }

    // Figure out the ViewShape from the node type.
    let view_shape = match &node.data {
        figma_schema::NodeData::BooleanOperation { vector, .. }
        | figma_schema::NodeData::Line { vector }
        | figma_schema::NodeData::RegularPolygon { vector }
        | figma_schema::NodeData::Star { vector }
        | figma_schema::NodeData::Vector { vector } => {
            ViewShape::new_path(view_shape::view_shape::VectorPath {
                paths: fill_paths,
                strokes: stroke_paths,
                stroke_cap: node.stroke_cap.to_proto().into(),
                is_mask: vector.is_mask,
                ..Default::default()
            })
        }
        // Rectangles get turned into a VectorRect instead of a Rect, RoundedRect or Path in order
        // to support progress bars. If this node is set up as a progress bar, the renderer will
        // construct the rectangle, modified by progress bar parameters. Otherwise, it will be
        // rendered as a ViewShape::Path.
        figma_schema::NodeData::Rectangle { vector } => {
            ViewShape::new_vector_rect(view_shape::view_shape::VectorRect {
                paths: fill_paths.into(),
                strokes: stroke_paths.into(),
                corner_radii: to_vector(&corner_radius),
                is_mask: vector.is_mask,
                ..Default::default()
            })
        }
        // Ellipses get turned into an Arc in order to support dials/gauges with an arc type
        // meter customization. If this node is setup as an arc type meter, the renderer will
        // construct the ellipse, modified by the arc parameters. Otherwise it will be rendered
        // as a ViewShape::Path.
        figma_schema::NodeData::Ellipse { vector, arc_data, .. } => {
            ViewShape::new_arc(view_shape::view_shape::VectorArc {
                paths: fill_paths.into(),
                strokes: stroke_paths.into(),
                stroke_cap: node.stroke_cap.to_proto().into(),
                start_angle_degrees: arc_data.starting_angle.to_degrees(),
                sweep_angle_degrees: arc_data.ending_angle.to_degrees(),
                inner_radius: arc_data.inner_radius,
                // corner radius for arcs in dials & gauges does not support variables yet
                corner_radius: 0.0,
                is_mask: vector.is_mask,
                ..Default::default()
            })
        }
        figma_schema::NodeData::Frame { frame }
        | figma_schema::NodeData::Group { frame }
        | figma_schema::NodeData::Component { frame }
        | figma_schema::NodeData::ComponentSet { frame }
        | figma_schema::NodeData::Instance { frame, .. } => make_rect(frame.is_mask),
        _ => make_rect(false),
    };

    for effect in &node.effects {
        if !effect.visible {
            continue;
        }
        match effect.effect_type {
            figma_schema::EffectType::DropShadow => {
                let shadow_color = bound_variables_color(
                    &effect.bound_variables,
                    &effect.color,
                    1.0,
                    key_to_global_id_map,
                );
                style.node_style_mut().box_shadows.push(BoxShadow::new_with_outset(
                    effect.radius,
                    effect.spread,
                    shadow_color,
                    (effect.offset.x(), effect.offset.y()),
                ))
            }
            figma_schema::EffectType::InnerShadow => {
                let shadow_color = bound_variables_color(
                    &effect.bound_variables,
                    &effect.color,
                    1.0,
                    key_to_global_id_map,
                );
                style.node_style_mut().box_shadows.push(BoxShadow::new_with_inset(
                    effect.radius,
                    effect.spread,
                    shadow_color,
                    (effect.offset.x(), effect.offset.y()),
                ))
            }
            figma_schema::EffectType::LayerBlur => {
                style.node_style_mut().filters.push(FilterOp::new_with_op(
                    filter_op::FilterOpType::Blur(effect.radius / 2.0),
                ));
            }
            figma_schema::EffectType::BackgroundBlur => {
                style.node_style_mut().backdrop_filters.push(FilterOp::new_with_op(
                    filter_op::FilterOpType::Blur(effect.radius / 2.0),
                ));
            }
        }
    }

    // Create our view node, now that we've finished populating style.
    let mut view = View::new_rect(
        &node.id,
        &node.name,
        view_shape,
        style,
        component_info,
        reactions,
        scroll_info,
        frame_extras,
        node.absolute_bounding_box.map(|r| (&r).into()),
        RenderMethod::RENDER_METHOD_NONE,
        node.explicit_variable_modes.as_ref().unwrap_or(&HashMap::new()).clone(),
    );
    if let Some(anim_override) = parse_squoosh_plugin_override(node) {
        view.style_mut().node_style_mut().animation_override = Some(anim_override).into();
    }
    let node_animations = parse_squoosh_node_animations_plugin_data(node);
    if !node_animations.is_empty() {
        view.style_mut().node_style_mut().node_animations = node_animations;
    }

    // Iterate over our visible children, but not vectors because they always
    // present their children's content themselves (e.g.: they are boolean products
    // of their children).
    if node.vector().is_none() {
        for child in node.children.iter() {
            if child.visible || hidden_node_policy == HiddenNodePolicy::Keep {
                view.add_child(visit_node(
                    child,
                    Some(node),
                    component_map,
                    component_set_map,
                    component_context,
                    images,
                    child_plugin_data,
                    hidden_node_policy,
                    key_to_global_id_map,
                )?);
            }
        }
    }
    Ok(view)
}

/// Transform a node in the Figma schema to a View in the toolkit schema. From here, a
/// real toolkit View can be created, or the tree can be serialized and read in by
/// another process.
///
/// # Arguments
///
///  * `node`: The Figma node to transform.
///  * `component_map`: The map of Component ID to Component metadata from the document.
///  * `images`: ImageManager used for fetching image data referenced by the component.
///
pub fn create_component_flexbox<'a>(
    node: &figma_schema::Node,
    component_map: &'a HashMap<String, figma_schema::Component>,
    component_set_map: &'a HashMap<String, figma_schema::ComponentSet>,
    component_context: &mut ComponentContext,
    image_context: &mut ImageContext,
    hidden_node_policy: HiddenNodePolicy,
    key_to_global_id_map: &mut HashMap<String, String>,
) -> Result<View, Error> {
    visit_node(
        node,
        None,
        component_map,
        component_set_map,
        component_context,
        image_context,
        None,
        hidden_node_policy,
        key_to_global_id_map,
    )
}

fn parse_path(path: &figma_schema::Path) -> Option<Path> {
    let mut output = Path::new();
    for segment in svgtypes::SimplifyingPathParser::from(path.path.as_str()) {
        match segment {
            Ok(svgtypes::SimplePathSegment::MoveTo { x, y }) => {
                output.move_to(x as f32, y as f32);
            }
            Ok(svgtypes::SimplePathSegment::LineTo { x, y }) => {
                output.line_to(x as f32, y as f32);
            }
            Ok(svgtypes::SimplePathSegment::CurveTo { x1, y1, x2, y2, x, y }) => {
                output.cubic_to(x1 as f32, y1 as f32, x2 as f32, y2 as f32, x as f32, y as f32);
            }
            Ok(svgtypes::SimplePathSegment::Quadratic { x1, y1, x, y }) => {
                output.quad_to(x1 as f32, y1 as f32, x as f32, y as f32);
            }
            Ok(svgtypes::SimplePathSegment::ClosePath) => {
                output.close();
            }
            Err(_) => return None,
        }
    }
    output.with_winding_rule(path.winding_rule.into());
    Some(output)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_layout_wrap() {
        let json = r#"{
            "id": "1",
            "name": "test",
            "type": "FRAME",
            "layoutMode": "HORIZONTAL",
            "layoutWrap": "WRAP",
            "constraints": {
                "vertical": "TOP",
                "horizontal": "LEFT"
            },
            "absoluteBoundingBox": {
                "x": 0, "y": 0, "width": 100, "height": 100
            }
        }"#;

        let node: figma_schema::Node = serde_json::from_str(json).unwrap();

        let mut key_to_global_id_map = HashMap::new();
        let mut component_context = ComponentContext::new(&vec![]);
        let mut image_context = ImageContext::new(
            HashMap::new(),
            HashMap::new(),
            &crate::proxy_config::ProxyConfig::None,
        );

        let view = create_component_flexbox(
            &node,
            &HashMap::new(),
            &HashMap::new(),
            &mut component_context,
            &mut image_context,
            HiddenNodePolicy::Keep,
            &mut key_to_global_id_map,
        )
        .unwrap();

        assert_eq!(
            view.style.unwrap().node_style.unwrap().flex_wrap,
            FlexWrap::FLEX_WRAP_WRAP.into()
        );
    }

    #[test]
    fn test_layout_baseline() {
        let json = r#"{
            "id": "1",
            "name": "test",
            "type": "FRAME",
            "layoutMode": "HORIZONTAL",
            "counterAxisAlignItems": "BASELINE",
            "constraints": {
                "vertical": "TOP",
                "horizontal": "LEFT"
            },
            "absoluteBoundingBox": {
                "x": 0, "y": 0, "width": 100, "height": 100
            }
        }"#;

        let node: figma_schema::Node = serde_json::from_str(json).unwrap();

        let mut key_to_global_id_map = HashMap::new();
        let mut component_context = ComponentContext::new(&vec![]);
        let mut image_context = ImageContext::new(
            HashMap::new(),
            HashMap::new(),
            &crate::proxy_config::ProxyConfig::None,
        );

        let view = create_component_flexbox(
            &node,
            &HashMap::new(),
            &HashMap::new(),
            &mut component_context,
            &mut image_context,
            HiddenNodePolicy::Keep,
            &mut key_to_global_id_map,
        )
        .unwrap();

        assert_eq!(
            view.style.unwrap().layout_style.unwrap().align_items,
            AlignItems::ALIGN_ITEMS_BASELINE.into()
        );
    }
    /// Test that a node with Left-Right + Top-Bottom constraints preserves
    /// its constraint anchoring even when fetched without a parent context
    /// (i.e. as a replacement content node).
    #[test]
    fn test_constraints_preserved_without_parent() {
        // A frame with Left-Right horizontal and Top-Bottom vertical constraints,
        // fetched as a top-level node (no parent). This simulates how replacement
        // content nodes like "#fill" are fetched via NodeQuery::Name.
        let json = r##"{
            "id": "fill-1",
            "name": "#fill",
            "type": "FRAME",
            "constraints": {
                "vertical": "TOP_BOTTOM",
                "horizontal": "LEFT_RIGHT"
            },
            "absoluteBoundingBox": {
                "x": 10, "y": 10, "width": 80, "height": 80
            },
            "size": {
                "x": 80,
                "y": 80
            }
        }"##;

        let node: figma_schema::Node = serde_json::from_str(json).unwrap();

        let mut key_to_global_id_map = HashMap::new();
        let mut component_context = ComponentContext::new(&vec![]);
        let mut image_context = ImageContext::new(
            HashMap::new(),
            HashMap::new(),
            &crate::proxy_config::ProxyConfig::None,
        );

        // Fetch as top-level (no parent) — this is how replacement content is fetched
        let view = create_component_flexbox(
            &node,
            &HashMap::new(),
            &HashMap::new(),
            &mut component_context,
            &mut image_context,
            HiddenNodePolicy::Keep,
            &mut key_to_global_id_map,
        )
        .unwrap();

        let style = view.style.unwrap();
        let layout = style.layout_style.unwrap();

        // The node should be positioned absolutely so constraints can work
        assert_eq!(
            layout.position_type,
            PositionType::POSITION_TYPE_ABSOLUTE.into(),
            "Replacement content with constraints should be absolutely positioned"
        );

        // Left-Right constraint: both left and right should be anchored (not auto)
        // so the node stretches horizontally when placed in a parent
        assert!(
            layout.left != DimensionProto::new_auto(),
            "Left should be anchored for LEFT_RIGHT constraint"
        );
        assert!(
            layout.right != DimensionProto::new_auto(),
            "Right should be anchored for LEFT_RIGHT constraint"
        );
        // Width should be auto (stretch to fill between left and right anchors)
        assert_eq!(
            layout.width,
            DimensionProto::new_auto(),
            "Width should be auto for LEFT_RIGHT constraint"
        );

        // Top-Bottom constraint: both top and bottom should be anchored
        assert!(
            layout.top != DimensionProto::new_auto(),
            "Top should be anchored for TOP_BOTTOM constraint"
        );
        assert!(
            layout.bottom != DimensionProto::new_auto(),
            "Bottom should be anchored for TOP_BOTTOM constraint"
        );
        // Height should be auto (stretch to fill between top and bottom anchors)
        assert_eq!(
            layout.height,
            DimensionProto::new_auto(),
            "Height should be auto for TOP_BOTTOM constraint"
        );
    }

    /// Test that Center constraints are preserved without parent context.
    #[test]
    fn test_center_constraints_preserved_without_parent() {
        let json = r##"{
            "id": "center-1",
            "name": "#center",
            "type": "FRAME",
            "constraints": {
                "vertical": "CENTER",
                "horizontal": "CENTER"
            },
            "absoluteBoundingBox": {
                "x": 25, "y": 25, "width": 50, "height": 50
            },
            "size": {
                "x": 50,
                "y": 50
            }
        }"##;

        let node: figma_schema::Node = serde_json::from_str(json).unwrap();

        let mut key_to_global_id_map = HashMap::new();
        let mut component_context = ComponentContext::new(&vec![]);
        let mut image_context = ImageContext::new(
            HashMap::new(),
            HashMap::new(),
            &crate::proxy_config::ProxyConfig::None,
        );

        let view = create_component_flexbox(
            &node,
            &HashMap::new(),
            &HashMap::new(),
            &mut component_context,
            &mut image_context,
            HiddenNodePolicy::Keep,
            &mut key_to_global_id_map,
        )
        .unwrap();

        let style = view.style.unwrap();
        let layout = style.layout_style.unwrap();

        // Should be absolutely positioned
        assert_eq!(
            layout.position_type,
            PositionType::POSITION_TYPE_ABSOLUTE.into(),
            "Replacement content with CENTER constraints should be absolutely positioned"
        );

        // Center constraint: left should be 50%
        assert_eq!(
            layout.left,
            DimensionProto::new_percent(0.5),
            "Left should be 50% for CENTER constraint"
        );
    }
}

#[test]
fn test_layout_wrap_no_wrap() {
    let json = r#"{
            "id": "2",
            "name": "test_no_wrap",
            "type": "FRAME",
            "layoutMode": "HORIZONTAL",
            "layoutWrap": "NO_WRAP",
            "constraints": {
                "vertical": "TOP",
                "horizontal": "LEFT"
            },
            "absoluteBoundingBox": {
                "x": 0, "y": 0, "width": 100, "height": 100
            }
        }"#;

    let node: figma_schema::Node = serde_json::from_str(json).unwrap();
    let mut key_to_global_id_map = HashMap::new();
    let mut component_context = ComponentContext::new(&vec![]);
    let mut image_context =
        ImageContext::new(HashMap::new(), HashMap::new(), &crate::proxy_config::ProxyConfig::None);

    let view = create_component_flexbox(
        &node,
        &HashMap::new(),
        &HashMap::new(),
        &mut component_context,
        &mut image_context,
        HiddenNodePolicy::Keep,
        &mut key_to_global_id_map,
    )
    .unwrap();

    assert_eq!(
        view.style.unwrap().node_style.unwrap().flex_wrap,
        FlexWrap::FLEX_WRAP_NO_WRAP.into()
    );
}

#[test]
fn test_layout_wrap_override() {
    let json = r#"{
            "id": "3",
            "name": "test_override",
            "type": "FRAME",
            "layoutMode": "HORIZONTAL",
            "layoutWrap": "NO_WRAP",
            "constraints": {
                "vertical": "TOP",
                "horizontal": "LEFT"
            },
            "absoluteBoundingBox": {
                "x": 0, "y": 0, "width": 100, "height": 100
            },
            "sharedPluginData": {
                "designcompose": {
                    "vsw-extended-auto-layout": "{\"layout\":\"horizontal\",\"wrap\":true}"
                }
            }
        }"#;

    let node: figma_schema::Node = serde_json::from_str(json).unwrap();
    let mut key_to_global_id_map = HashMap::new();
    let mut component_context = ComponentContext::new(&vec![]);
    let mut image_context =
        ImageContext::new(HashMap::new(), HashMap::new(), &crate::proxy_config::ProxyConfig::None);

    let view = create_component_flexbox(
        &node,
        &HashMap::new(),
        &HashMap::new(),
        &mut component_context,
        &mut image_context,
        HiddenNodePolicy::Keep,
        &mut key_to_global_id_map,
    )
    .unwrap();

    assert_eq!(view.style.unwrap().node_style.unwrap().flex_wrap, FlexWrap::FLEX_WRAP_WRAP.into());
}

#[test]
fn test_animation_override_plugin_data() {
    let json = r#"{
            "id": "4",
            "name": "test_anim",
            "type": "FRAME",
            "layoutMode": "HORIZONTAL",
            "constraints": {
                "vertical": "TOP",
                "horizontal": "LEFT"
            },
            "absoluteBoundingBox": {
                "x": 0, "y": 0, "width": 100, "height": 100
            },
            "sharedPluginData": {
                "designcompose": {
                    "squoosh": "{\"override\":\"Custom\",\"spec\":{\"initial_delay\":{\"secs\":0,\"nanos\":0},\"animation\":{\"Smooth\":{\"duration\":{\"secs\":0,\"nanos\":1000000000},\"repeat_type\":\"NoRepeat\",\"easing\":\"Linear\"}},\"interrupt_type\":\"Complete\"}}"
                }
            }
        }"#;

    let node: figma_schema::Node = serde_json::from_str(json).unwrap();
    let mut key_to_global_id_map = HashMap::new();
    let mut component_context = ComponentContext::new(&vec![]);
    let mut image_context =
        ImageContext::new(HashMap::new(), HashMap::new(), &crate::proxy_config::ProxyConfig::None);

    let view = create_component_flexbox(
        &node,
        &HashMap::new(),
        &HashMap::new(),
        &mut component_context,
        &mut image_context,
        HiddenNodePolicy::Keep,
        &mut key_to_global_id_map,
    )
    .unwrap();

    assert!(view.style.unwrap().node_style.unwrap().animation_override.is_some());
}

/// Verify that a child frame with layout_positioning: ABSOLUTE inside
/// an AutoLayout parent gets POSITION_TYPE_ABSOLUTE and proper insets.
#[test]
fn test_absolute_position_in_autolayout_import() {
    use crate::figma_schema;
    use dc_bundle::geometry::dimension_proto::Dimension;
    use dc_bundle::positioning::PositionType;

    // Create an AutoLayout parent (horizontal)
    let parent_json = r##"{
        "id": "1:1",
        "name": "AutoLayoutParent",
        "visible": true,
        "type": "FRAME",
        "absoluteBoundingBox": { "x": 0, "y": 0, "width": 400, "height": 300 },
        "constraints": { "vertical": "TOP", "horizontal": "LEFT" },
        "layoutMode": "HORIZONTAL",
        "primaryAxisSizingMode": "FIXED",
        "counterAxisSizingMode": "FIXED",
        "layoutPositioning": "AUTO",
        "children": [
            {
                "id": "2:1",
                "name": "AbsoluteChild",
                "visible": true,
                "type": "FRAME",
                "absoluteBoundingBox": { "x": 150, "y": 100, "width": 80, "height": 60 },
                "constraints": { "vertical": "TOP", "horizontal": "LEFT" },
                "layoutMode": "NONE",
                "primaryAxisSizingMode": "FIXED",
                "counterAxisSizingMode": "FIXED",
                "layoutPositioning": "ABSOLUTE",
                "children": [],
                "fills": [],
                "strokes": [],
                "sharedPluginData": {}
            }
        ],
        "fills": [],
        "strokes": [],
        "sharedPluginData": {}
    }"##;

    let node: figma_schema::Node = serde_json::from_str(parent_json).unwrap();
    let mut key_to_global_id_map = HashMap::new();
    let mut component_context = ComponentContext::new(&vec![]);
    let mut image_context =
        ImageContext::new(HashMap::new(), HashMap::new(), &crate::proxy_config::ProxyConfig::None);

    let parent_view = create_component_flexbox(
        &node,
        &HashMap::new(),
        &HashMap::new(),
        &mut component_context,
        &mut image_context,
        HiddenNodePolicy::Keep,
        &mut key_to_global_id_map,
    )
    .unwrap();

    // Get the child view
    let child_layout = if let Some(data) = parent_view.data.as_ref() {
        if let Some(dc_bundle::view::view_data::View_data_type::Container(
            dc_bundle::view::view_data::Container { children, .. },
        )) = &data.view_data_type
        {
            assert_eq!(children.len(), 1, "Parent should have one child");
            children[0].style().layout_style().clone()
        } else {
            panic!("Parent should be a Container");
        }
    } else {
        panic!("Parent should have data");
    };

    // The child should have POSITION_TYPE_ABSOLUTE
    assert_eq!(
        child_layout.position_type,
        PositionType::POSITION_TYPE_ABSOLUTE.into(),
        "Absolute-positioned child in AutoLayout should have POSITION_TYPE_ABSOLUTE"
    );

    // The left margin should be 150 (child x=150 - parent x=0)
    let left_margin = child_layout
        .margin
        .as_ref()
        .and_then(|m| m.start.as_ref())
        .and_then(|d| d.Dimension.as_ref())
        .and_then(|d| match d {
            Dimension::Points(p) => Some(p),
            _ => None,
        });
    assert_eq!(left_margin, Some(&150.0), "Left margin should be 150 (child_x - parent_x)");

    // The top margin should be 100 (child y=100 - parent y=0)
    let top_margin = child_layout
        .margin
        .as_ref()
        .and_then(|m| m.top.as_ref())
        .and_then(|d| d.Dimension.as_ref())
        .and_then(|d| match d {
            Dimension::Points(p) => Some(p),
            _ => None,
        });
    assert_eq!(top_margin, Some(&100.0), "Top margin should be 100 (child_y - parent_y)");
}

#[test]
fn test_opacity_serialization() {
    // Test case 1: Opacity omitted (defaults to 1.0)
    let json_omitted = r#"{
        "id": "1",
        "name": "omitted",
        "type": "FRAME",
        "constraints": { "vertical": "TOP", "horizontal": "LEFT" },
        "absoluteBoundingBox": { "x": 0, "y": 0, "width": 100, "height": 100 }
    }"#;

    // Test case 2: Opacity explicitly 0.0
    let json_zero = r#"{
        "id": "2",
        "name": "zero",
        "type": "FRAME",
        "opacity": 0.0,
        "constraints": { "vertical": "TOP", "horizontal": "LEFT" },
        "absoluteBoundingBox": { "x": 0, "y": 0, "width": 100, "height": 100 }
    }"#;

    // Test case 3: Opacity explicitly 0.5
    let json_half = r#"{
        "id": "3",
        "name": "half",
        "type": "FRAME",
        "opacity": 0.5,
        "constraints": { "vertical": "TOP", "horizontal": "LEFT" },
        "absoluteBoundingBox": { "x": 0, "y": 0, "width": 100, "height": 100 }
    }"#;

    let mut key_to_global_id_map = HashMap::new();
    let mut component_context = ComponentContext::new(&vec![]);
    let mut image_context =
        ImageContext::new(HashMap::new(), HashMap::new(), &crate::proxy_config::ProxyConfig::None);

    let mut convert_node = |json: &str| -> dc_bundle::view::View {
        let node: figma_schema::Node = serde_json::from_str(json).unwrap();
        create_component_flexbox(
            &node,
            &HashMap::new(),
            &HashMap::new(),
            &mut component_context,
            &mut image_context,
            HiddenNodePolicy::Keep,
            &mut key_to_global_id_map,
        )
        .unwrap()
    };

    let view_omitted = convert_node(json_omitted);
    assert!(view_omitted.style.is_some());
    let style_omitted = view_omitted.style.as_ref().unwrap();
    assert!(style_omitted.node_style.is_some());
    let node_style_omitted = style_omitted.node_style.as_ref().unwrap();
    assert_eq!(node_style_omitted.opacity, Some(1.0));

    let view_zero = convert_node(json_zero);
    let node_style_zero = view_zero.style.as_ref().unwrap().node_style.as_ref().unwrap();
    assert_eq!(node_style_zero.opacity, Some(0.0));

    let view_half = convert_node(json_half);
    let node_style_half = view_half.style.as_ref().unwrap().node_style.as_ref().unwrap();
    assert_eq!(node_style_half.opacity, Some(0.5));
}

#[test]
fn test_rest_interactions_populate_view_reactions() {
    let cs_json = r#"{
        "id": "100:0",
        "name": "ButtonSet",
        "type": "COMPONENT_SET",
        "constraints": { "vertical": "TOP", "horizontal": "LEFT" },
        "absoluteBoundingBox": { "x": 0, "y": 0, "width": 200, "height": 200 },
        "children": [
            {
                "id": "100:1",
                "name": "Theme=Dark, State=Default",
                "type": "COMPONENT",
                "constraints": { "vertical": "TOP", "horizontal": "LEFT" },
                "absoluteBoundingBox": { "x": 0, "y": 0, "width": 100, "height": 50 },
                "children": [
                    {
                        "id": "100:11",
                        "name": "HitTarget",
                        "type": "FRAME",
                        "constraints": { "vertical": "TOP", "horizontal": "LEFT" },
                        "absoluteBoundingBox": { "x": 0, "y": 0, "width": 100, "height": 50 },
                        "interactions": [
                            {
                                "trigger": { "type": "ON_HOVER" },
                                "actions": [
                                    {
                                        "type": "NODE",
                                        "destinationId": "100:2",
                                        "navigation": "CHANGE_TO",
                                        "transition": {
                                            "type": "SMART_ANIMATE",
                                            "easing": {
                                                "type": "CUSTOM_CUBIC_BEZIER",
                                                "easingFunctionCubicBezier": {
                                                    "x1": 0.4, "y1": 0.0, "x2": 0.2, "y2": 1.0
                                                }
                                            },
                                            "duration": 0.2
                                        }
                                    }
                                ]
                            }
                        ]
                    }
                ]
            },
            {
                "id": "100:2",
                "name": "State=Hovered, Theme=Dark",
                "type": "COMPONENT",
                "constraints": { "vertical": "TOP", "horizontal": "LEFT" },
                "absoluteBoundingBox": { "x": 0, "y": 60, "width": 100, "height": 50 }
            }
        ]
    }"#;

    let cs_node: figma_schema::Node = serde_json::from_str(cs_json).unwrap();
    let mut key_to_global_id_map = HashMap::new();
    let mut component_context = ComponentContext::new(&vec![]);
    let mut image_context =
        ImageContext::new(HashMap::new(), HashMap::new(), &crate::proxy_config::ProxyConfig::None);

    let cs_view = create_component_flexbox(
        &cs_node,
        &HashMap::new(),
        &HashMap::new(),
        &mut component_context,
        &mut image_context,
        HiddenNodePolicy::Keep,
        &mut key_to_global_id_map,
    )
    .unwrap();

    let dc_bundle::view::view_data::View_data_type::Container(cs_container) =
        cs_view.data.as_ref().unwrap().view_data_type.as_ref().unwrap()
    else {
        panic!("Expected container on ComponentSet");
    };
    let v1 = &cs_container.children[0];
    let dc_bundle::view::view_data::View_data_type::Container(v1_container) =
        v1.data.as_ref().unwrap().view_data_type.as_ref().unwrap()
    else {
        panic!("Expected container on variant 1");
    };
    let hit_target = &v1_container.children[0];
    assert_eq!(hit_target.reactions.len(), 1);
}

#[test]
fn test_rest_interactions_preferred_over_stale_vsw_reactions() {
    let json = r#"{
        "id": "300:1",
        "name": "DualNode",
        "type": "FRAME",
        "constraints": { "vertical": "TOP", "horizontal": "LEFT" },
        "absoluteBoundingBox": { "x": 0, "y": 0, "width": 50, "height": 50 },
        "sharedPluginData": {
            "designcompose": {
                "vsw-reactions": "[{\"action\":{\"type\":\"BACK\"},\"trigger\":{\"type\":\"ON_CLICK\"}}]"
            }
        },
        "interactions": [
            {
                "trigger": { "type": "ON_PRESS" },
                "actions": [{ "type": "CLOSE" }]
            }
        ]
    }"#;
    let node: figma_schema::Node = serde_json::from_str(json).unwrap();
    let mut key_to_global_id_map = HashMap::new();
    let mut component_context = ComponentContext::new(&vec![]);
    let mut image_context =
        ImageContext::new(HashMap::new(), HashMap::new(), &crate::proxy_config::ProxyConfig::None);
    let view = create_component_flexbox(
        &node,
        &HashMap::new(),
        &HashMap::new(),
        &mut component_context,
        &mut image_context,
        HiddenNodePolicy::Keep,
        &mut key_to_global_id_map,
    )
    .unwrap();
    assert_eq!(view.reactions.len(), 1);
    assert!(matches!(
        view.reactions[0].action.as_ref().unwrap().action_type,
        Some(dc_bundle::reaction::action::Action_type::Close(_))
    ));
}

#[test]
fn test_extract_node_reactions_authoritative_rest_vs_vsw_fallback() {
    // Case (b): Non-empty REST node.interactions with only unsupported/null-trigger actions
    // must NOT resurrect stale vsw-reactions from plugin data.
    let non_empty_unsupported_json = r#"{
        "id": "301:1",
        "name": "RestAuthoritativeEmpty",
        "type": "FRAME",
        "constraints": { "vertical": "TOP", "horizontal": "LEFT" },
        "absoluteBoundingBox": { "x": 0, "y": 0, "width": 50, "height": 50 },
        "sharedPluginData": {
            "designcompose": {
                "vsw-reactions": "[{\"action\":{\"type\":\"BACK\"},\"trigger\":{\"type\":\"ON_CLICK\"}}]"
            }
        },
        "interactions": [
            {
                "trigger": { "type": "ON_CLICK" },
                "actions": [{ "type": "SET_VARIABLE", "variableId": "v1" }]
            },
            {
                "trigger": { "type": "ON_MEDIA_END" },
                "actions": [{ "type": "CLOSE" }]
            }
        ]
    }"#;
    let node_b: figma_schema::Node = serde_json::from_str(non_empty_unsupported_json).unwrap();
    let mut key_to_global_id_map = HashMap::new();
    let mut component_context_b = ComponentContext::new(&vec![]);
    let mut image_context =
        ImageContext::new(HashMap::new(), HashMap::new(), &crate::proxy_config::ProxyConfig::None);
    let view_b = create_component_flexbox(
        &node_b,
        &HashMap::new(),
        &HashMap::new(),
        &mut component_context_b,
        &mut image_context,
        HiddenNodePolicy::Keep,
        &mut key_to_global_id_map,
    )
    .unwrap();
    assert!(
        view_b.reactions.is_empty(),
        "Non-empty node.interactions must suppress stale vsw-reactions fallback"
    );

    // Case (c): Empty REST node.interactions falls back to vsw-reactions and registers
    // destination node IDs in ComponentContext.
    let empty_rest_with_vsw_json = r#"{
        "id": "301:2",
        "name": "LegacyFallback",
        "type": "FRAME",
        "constraints": { "vertical": "TOP", "horizontal": "LEFT" },
        "absoluteBoundingBox": { "x": 0, "y": 0, "width": 50, "height": 50 },
        "sharedPluginData": {
            "designcompose": {
                "vsw-reactions": "[{\"action\":{\"type\":\"NODE\",\"destinationId\":\"99:1\",\"navigation\":\"NAVIGATE\",\"preserveScrollPosition\":false},\"trigger\":{\"type\":\"ON_CLICK\"}}]"
            }
        },
        "interactions": []
    }"#;
    let dest_node: figma_schema::Node = serde_json::from_str(
        r#"{
            "id": "99:1",
            "name": "DestFrame",
            "type": "FRAME",
            "constraints": { "vertical": "TOP", "horizontal": "LEFT" }
        }"#,
    )
    .unwrap();
    let node_c: figma_schema::Node = serde_json::from_str(empty_rest_with_vsw_json).unwrap();
    let mut component_context_c = ComponentContext::new(&vec![]);
    let view_c = create_component_flexbox(
        &node_c,
        &HashMap::new(),
        &HashMap::new(),
        &mut component_context_c,
        &mut image_context,
        HiddenNodePolicy::Keep,
        &mut key_to_global_id_map,
    )
    .unwrap();
    assert_eq!(view_c.reactions.len(), 1);
    let mut id_index = HashMap::new();
    id_index.insert("99:1".to_string(), &dest_node);
    let referenced = component_context_c.referenced_list(&id_index);
    assert_eq!(referenced.len(), 1);
    assert_eq!(referenced[0].1.id, "99:1");
}
