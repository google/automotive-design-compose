// Copyright 2026 Google LLC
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

//! Computes `ComponentInfo.overrides_table` entries for component instances across nested scopes.

use dc_bundle::definition::override_key::{encode_override_path, is_override_path_key};
use dc_bundle::definition::NodeQuery;
use dc_bundle::view::view_data::{Container, View_data_type};
use dc_bundle::view::{ComponentInfo, ComponentOverrides, View};
use log::error;
use protobuf::MessageField;
use std::collections::{HashMap, HashSet};

/// Populates `ComponentInfo.overrides_table` for every component instance reachable from `nodes`.
pub(crate) fn compute_component_overrides(nodes: &mut HashMap<NodeQuery, View>) {
    // Clone once so instance views can be mutated in place while querying reference components.
    let reference_components = nodes.clone();
    let variant_colliding_by_set = collect_variant_collisions(&reference_components);
    let mut ref_dup_cache: HashMap<usize, HashSet<String>> = HashMap::new();

    for view in nodes.values_mut() {
        let mut scopes = Vec::new();
        let mut path_stack = Vec::new();
        visit_component_overrides(
            &reference_components,
            &variant_colliding_by_set,
            &mut ref_dup_cache,
            view,
            &mut scopes,
            &mut path_stack,
        );
    }
}

struct ActiveComponentScope<'a> {
    reference_component: &'a View,
    root_depth: usize,
    colliding_names: HashSet<String>,
    pending_overrides: Vec<(String, ComponentOverrides)>,
}

fn collect_descendant_name_counts<'a>(view: &'a View, counts: &mut HashMap<&'a str, usize>) {
    let Some(data) = view.data.as_ref() else { return };
    let Some(View_data_type::Container(Container { children, .. })) = data.view_data_type.as_ref()
    else {
        return;
    };
    for child in children {
        *counts.entry(child.name.as_str()).or_insert(0) += 1;
        collect_descendant_name_counts(child, counts);
    }
}

fn collect_duplicate_descendant_names(root: &View, out: &mut HashSet<String>) {
    let mut counts: HashMap<&str, usize> = HashMap::new();
    collect_descendant_name_counts(root, &mut counts);
    for (name, count) in counts {
        if count > 1 {
            out.insert(name.to_string());
        }
    }
}

fn collect_variant_collisions(
    reference_components: &HashMap<NodeQuery, View>,
) -> HashMap<String, HashSet<String>> {
    let mut by_set: HashMap<String, HashSet<String>> = HashMap::new();
    for (query, variant_view) in reference_components {
        if let NodeQuery::NodeVariant(_, set_name) = query {
            if !set_name.is_empty() {
                let entry = by_set.entry(set_name.clone()).or_default();
                collect_duplicate_descendant_names(variant_view, entry);
            }
        }
    }
    by_set
}

fn cached_reference_duplicates<'a>(
    reference_component: &View,
    ref_dup_cache: &'a mut HashMap<usize, HashSet<String>>,
) -> &'a HashSet<String> {
    // `reference_components` is immutable across the pass so node addresses uniquely identify entries.
    let key = std::ptr::from_ref(reference_component) as usize;
    ref_dup_cache.entry(key).or_insert_with(|| {
        let mut dups = HashSet::new();
        collect_duplicate_descendant_names(reference_component, &mut dups);
        dups
    })
}

fn build_colliding_names(
    view: &View,
    info: &ComponentInfo,
    reference_component: &View,
    variant_colliding_by_set: &HashMap<String, HashSet<String>>,
    ref_dup_cache: &mut HashMap<usize, HashSet<String>>,
) -> HashSet<String> {
    let mut colliding_names = HashSet::new();
    collect_duplicate_descendant_names(view, &mut colliding_names);
    colliding_names
        .extend(cached_reference_duplicates(reference_component, ref_dup_cache).iter().cloned());
    if !info.component_set_name.is_empty() {
        if let Some(set_colliding) = variant_colliding_by_set.get(&info.component_set_name) {
            colliding_names.extend(set_colliding.iter().cloned());
        }
        colliding_names.insert(info.component_set_name.clone());
    }
    if !info.name.is_empty() {
        colliding_names.insert(info.name.clone());
    }
    if !view.name.is_empty() {
        colliding_names.insert(view.name.clone());
    }
    colliding_names
}

fn compute_node_override(
    view: &View,
    template_view: &View,
    include_animation_override: bool,
) -> Option<ComponentOverrides> {
    let override_view_style = if view.style == template_view.style {
        MessageField::none()
    } else if let (Some(view_style_ref), Some(template_style_ref)) =
        (view.style.as_ref(), template_view.style.as_ref())
    {
        template_style_ref.difference_opt(view_style_ref, include_animation_override).into()
    } else if view.style.is_none() {
        error!("ViewStyle is required.");
        MessageField::none()
    } else {
        MessageField::none()
    };

    let override_view_data = match (template_view.data.as_ref(), view.data.as_ref()) {
        (Some(reference_view_data), Some(data)) => reference_view_data.difference(data).into(),
        _ => MessageField::none(),
    };

    if override_view_style.is_some() || override_view_data.is_some() {
        Some(ComponentOverrides {
            style: override_view_style,
            view_data: override_view_data,
            ..Default::default()
        })
    } else {
        None
    }
}

fn record_ancestor_overrides(
    view: &View,
    scopes: &mut [ActiveComponentScope<'_>],
    path_stack: &[(String, usize)],
) {
    let is_nested_component_node = view.component_info.is_some();
    let scope_count = scopes.len();
    for (scope_idx, scope) in scopes.iter_mut().enumerate() {
        let is_immediate_scope = scope_idx + 1 == scope_count;
        // Exclude animation_override from outer scopes and nested component nodes so unupdated
        // consumers iterating `.values()` do not misattribute nested animations.
        let include_anim = is_immediate_scope && !is_nested_component_node;
        let Some(template_view) = scope.reference_component.find_view_by_id(&view.id) else {
            continue;
        };
        let Some(overrides) = compute_node_override(view, template_view, include_anim) else {
            continue;
        };
        // Keep bare node names solely for non-empty, unique direct non-component descendants (HAR /
        // legacy consumer compatibility); colliding, empty, and outer-ancestor entries use path keys.
        let use_bare_name = is_immediate_scope
            && !is_nested_component_node
            && !view.name.is_empty()
            && !scope.colliding_names.contains(&view.name)
            && !is_override_path_key(&view.name);
        let key = if use_bare_name {
            view.name.clone()
        } else {
            let rel_segments: Vec<(&str, usize)> = path_stack[scope.root_depth..]
                .iter()
                .map(|(name, ordinal)| (name.as_str(), *ordinal))
                .collect();
            encode_override_path(&rel_segments)
        };
        scope.pending_overrides.push((key, overrides));
    }
}

fn lookup_reference_component<'a>(
    reference_components: &'a HashMap<NodeQuery, View>,
    info: &ComponentInfo,
) -> Option<&'a View> {
    let queries = [
        NodeQuery::NodeId(info.id.clone()),
        NodeQuery::NodeName(info.name.clone()),
        NodeQuery::NodeVariant(info.name.clone(), info.component_set_name.clone()),
    ];
    queries.iter().find_map(|query| reference_components.get(query))
}

fn visit_component_overrides<'a>(
    reference_components: &'a HashMap<NodeQuery, View>,
    variant_colliding_by_set: &HashMap<String, HashSet<String>>,
    ref_dup_cache: &mut HashMap<usize, HashSet<String>>,
    view: &mut View,
    scopes: &mut Vec<ActiveComponentScope<'a>>,
    path_stack: &mut Vec<(String, usize)>,
) {
    record_ancestor_overrides(view, scopes, path_stack);

    let mut pushed_scope = false;
    if let Some(info) = view.component_info.as_ref() {
        if let Some(reference_component) = lookup_reference_component(reference_components, info) {
            let colliding_names = build_colliding_names(
                view,
                info,
                reference_component,
                variant_colliding_by_set,
                ref_dup_cache,
            );
            let mut pending_overrides = Vec::new();
            if let Some(root_override) = compute_node_override(view, reference_component, true) {
                pending_overrides.push((info.name.clone(), root_override));
            }
            scopes.push(ActiveComponentScope {
                reference_component,
                root_depth: path_stack.len(),
                colliding_names,
                pending_overrides,
            });
            pushed_scope = true;
        }
    }

    if let Some(data) = view.data.as_mut() {
        if let Some(View_data_type::Container(Container { children, .. })) =
            data.view_data_type.as_mut()
        {
            let mut sibling_counts: HashMap<String, usize> = HashMap::with_capacity(children.len());
            for child in children {
                let ordinal = {
                    let count = sibling_counts.entry(child.name.clone()).or_insert(0);
                    let current = *count;
                    *count += 1;
                    current
                };
                path_stack.push((child.name.clone(), ordinal));
                visit_component_overrides(
                    reference_components,
                    variant_colliding_by_set,
                    ref_dup_cache,
                    child,
                    scopes,
                    path_stack,
                );
                path_stack.pop();
            }
        }
    }

    if pushed_scope {
        if let Some(scope) = scopes.pop() {
            if let Some(info) = view.component_info.as_mut() {
                for (key, overrides) in scope.pending_overrides {
                    info.overrides_table.insert(key, overrides);
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use dc_bundle::animationspec::{
        animation_override::Animation_override, animations, easing,
        AnimationOverride as DcAnimationOverride, Animations, Easing, SmoothAnimation,
    };
    use dc_bundle::positioning::ScrollInfo;
    use dc_bundle::text_style::{StyledTextRun, TextStyle as DcTextStyle};
    use dc_bundle::view::view::RenderMethod;
    use dc_bundle::view::view_data::StyledTextRuns;
    use dc_bundle::view::ViewData;
    use dc_bundle::view_shape::ViewShape;
    use dc_bundle::view_style::ViewStyle;

    fn rect_view(id: &str, name: &str, opacity: f32, comp_info: Option<ComponentInfo>) -> View {
        let mut style = ViewStyle::new_default();
        style.node_style_mut().opacity = Some(opacity);
        View::new_rect(
            id,
            name,
            ViewShape::default(),
            style,
            comp_info,
            None,
            ScrollInfo::new_default(),
            None,
            None,
            RenderMethod::RENDER_METHOD_NONE,
            HashMap::new(),
        )
    }

    fn text_view(id: &str, name: &str, content: &str, opacity: f32) -> View {
        let mut style = ViewStyle::new_default();
        style.node_style_mut().opacity = Some(opacity);
        View::new_text(
            id,
            name,
            style,
            None,
            None,
            content,
            None,
            None,
            RenderMethod::RENDER_METHOD_NONE,
            HashMap::new(),
        )
    }

    fn styled_text_view(id: &str, name: &str, text: &str, opacity: f32) -> View {
        let mut style = ViewStyle::new_default();
        style.node_style_mut().opacity = Some(opacity);
        let mut v = View::new_text(
            id,
            name,
            style,
            None,
            None,
            text,
            None,
            None,
            RenderMethod::RENDER_METHOD_NONE,
            HashMap::new(),
        );
        v.data = Some(ViewData {
            view_data_type: Some(View_data_type::StyledText(StyledTextRuns {
                styled_texts: vec![StyledTextRun {
                    text: text.to_string(),
                    style: Some(DcTextStyle::default()).into(),
                    ..Default::default()
                }],
                ..Default::default()
            })),
            ..Default::default()
        })
        .into();
        v
    }

    fn comp_info(id: &str, name: &str, set_name: &str) -> ComponentInfo {
        ComponentInfo {
            id: id.to_string(),
            name: name.to_string(),
            component_set_name: set_name.to_string(),
            ..Default::default()
        }
    }

    fn text_content(ov: &ComponentOverrides) -> Option<&str> {
        ov.view_data.as_ref().and_then(|vd| match &vd.view_data_type {
            Some(View_data_type::Text(t)) => Some(t.content.as_str()),
            Some(View_data_type::StyledText(st)) => {
                st.styled_texts.first().map(|r| r.text.as_str())
            }
            _ => None,
        })
    }

    fn make_custom_anim(seconds: i64) -> DcAnimationOverride {
        DcAnimationOverride {
            animation_override: Some(Animation_override::Custom(
                dc_bundle::animationspec::AnimationSpec {
                    animation: Some(Animations {
                        type_: Some(animations::Type::Smooth(SmoothAnimation {
                            duration: Some(protobuf::well_known_types::duration::Duration {
                                seconds,
                                nanos: 0,
                                ..Default::default()
                            })
                            .into(),
                            easing: Some(Easing {
                                type_: Some(easing::Type::Linear(().into())),
                                ..Default::default()
                            })
                            .into(),
                            ..Default::default()
                        })),
                        ..Default::default()
                    })
                    .into(),
                    ..Default::default()
                },
            )),
            ..Default::default()
        }
    }

    fn container_children(view: &View) -> &[View] {
        match &view.data.as_ref().unwrap().view_data_type {
            Some(View_data_type::Container(c)) => &c.children,
            _ => panic!("expected container"),
        }
    }

    #[test]
    fn test_same_named_descendants_across_containers_depths_and_unique_bare_name() {
        let mut views = HashMap::new();

        let mut ref_card = rect_view("10:1", "Card", 1.0, Some(comp_info("10:1", "Card", "")));
        ref_card.add_child(text_view("10:2", "Title", "DefaultTitle", 1.0));
        ref_card.add_child(text_view("10:3", "Label", "DefaultDirect", 1.0));

        let mut ref_header = rect_view("10:4", "Header", 1.0, None);
        ref_header.add_child(styled_text_view("10:5", "Label", "DefaultHeader", 1.0));
        let mut ref_footer = rect_view("10:6", "Footer", 1.0, None);
        ref_footer.add_child(text_view("10:7", "Label", "DefaultFooter", 1.0));
        ref_card.add_child(ref_header);
        ref_card.add_child(ref_footer);
        views.insert(NodeQuery::NodeId("10:1".to_string()), ref_card);

        let mut inst = rect_view("20:1", "#card", 1.0, Some(comp_info("10:1", "Card", "")));
        inst.add_child(text_view("I20:1;10:2", "Title", "CustomTitle", 0.9));
        inst.add_child(text_view("I20:1;10:3", "Label", "CustomDirect", 0.3));

        let mut inst_header = rect_view("I20:1;10:4", "Header", 1.0, None);
        inst_header.add_child(styled_text_view("I20:1;10:5", "Label", "CustomHeader", 0.6));
        let mut inst_footer = rect_view("I20:1;10:6", "Footer", 1.0, None);
        inst_footer.add_child(text_view("I20:1;10:7", "Label", "DefaultFooter", 1.0));
        inst.add_child(inst_header);
        inst.add_child(inst_footer);

        let mut root = rect_view("1:1", "#MainFrame", 1.0, None);
        root.add_child(inst);
        views.insert(NodeQuery::NodeName("#MainFrame".to_string()), root);

        compute_component_overrides(&mut views);

        let main = views.get(&NodeQuery::NodeName("#MainFrame".to_string())).unwrap();
        let table = &container_children(main)[0].component_info.as_ref().unwrap().overrides_table;

        // Unique non-colliding direct descendant retains bare key for HAR compatibility.
        assert_eq!(text_content(&table["Title"]), Some("CustomTitle"));
        assert_eq!(table["Title"].style.as_ref().unwrap().node_style().opacity, Some(0.9));

        // Colliding "Label" descendants never emit a bare key and are keyed by structural path.
        assert!(!table.contains_key("Label"));
        let direct_key = encode_override_path(&[("Label", 0)]);
        let header_key = encode_override_path(&[("Header", 0), ("Label", 0)]);
        let footer_key = encode_override_path(&[("Footer", 0), ("Label", 0)]);
        assert_eq!(text_content(&table[&direct_key]), Some("CustomDirect"));
        assert_eq!(table[&direct_key].style.as_ref().unwrap().node_style().opacity, Some(0.3));
        assert_eq!(text_content(&table[&header_key]), Some("CustomHeader"));
        assert_eq!(table[&header_key].style.as_ref().unwrap().node_style().opacity, Some(0.6));
        assert!(!table.contains_key(&footer_key));
    }

    #[test]
    fn test_same_named_siblings_under_same_parent_disambiguated_by_ordinal() {
        let mut views = HashMap::new();

        let mut ref_comp =
            rect_view("10:1", "RowComp", 1.0, Some(comp_info("10:1", "RowComp", "")));
        let mut ref_row = rect_view("10:2", "Row", 1.0, None);
        ref_row.add_child(text_view("10:3", "Label", "First", 1.0));
        ref_row.add_child(text_view("10:4", "Label", "Second", 1.0));
        ref_comp.add_child(ref_row);
        views.insert(NodeQuery::NodeId("10:1".to_string()), ref_comp);

        let mut inst_both = rect_view("20:1", "#both", 1.0, Some(comp_info("10:1", "RowComp", "")));
        let mut row_both = rect_view("I20:1;10:2", "Row", 1.0, None);
        row_both.add_child(text_view("I20:1;10:3", "Label", "FirstOverridden", 0.2));
        row_both.add_child(text_view("I20:1;10:4", "Label", "SecondOverridden", 0.8));
        inst_both.add_child(row_both);

        let mut inst_second_only =
            rect_view("21:1", "#second", 1.0, Some(comp_info("10:1", "RowComp", "")));
        let mut row_second = rect_view("I21:1;10:2", "Row", 1.0, None);
        row_second.add_child(text_view("I21:1;10:3", "Label", "First", 1.0));
        row_second.add_child(text_view("I21:1;10:4", "Label", "OnlySecond", 0.4));
        inst_second_only.add_child(row_second);

        let mut root = rect_view("1:1", "#MainFrame", 1.0, None);
        root.add_child(inst_both);
        root.add_child(inst_second_only);
        views.insert(NodeQuery::NodeName("#MainFrame".to_string()), root);

        compute_component_overrides(&mut views);

        let main = views.get(&NodeQuery::NodeName("#MainFrame".to_string())).unwrap();
        let children = container_children(main);
        let key0 = encode_override_path(&[("Row", 0), ("Label", 0)]);
        let key1 = encode_override_path(&[("Row", 0), ("Label", 1)]);

        let both_table = &children[0].component_info.as_ref().unwrap().overrides_table;
        assert!(!both_table.contains_key("Label"));
        assert_eq!(text_content(&both_table[&key0]), Some("FirstOverridden"));
        assert_eq!(both_table[&key0].style.as_ref().unwrap().node_style().opacity, Some(0.2));
        assert_eq!(text_content(&both_table[&key1]), Some("SecondOverridden"));
        assert_eq!(both_table[&key1].style.as_ref().unwrap().node_style().opacity, Some(0.8));

        let second_table = &children[1].component_info.as_ref().unwrap().overrides_table;
        assert!(!second_table.contains_key("Label"));
        assert!(!second_table.contains_key(&key0));
        assert_eq!(text_content(&second_table[&key1]), Some("OnlySecond"));
        assert_eq!(second_table[&key1].style.as_ref().unwrap().node_style().opacity, Some(0.4));
    }

    #[test]
    fn test_variant_collision_and_root_name_collision_use_path_keys() {
        let mut views = HashMap::new();

        let mut var_a =
            rect_view("10:1", "Mode=A", 1.0, Some(comp_info("10:1", "Mode=A", "CardSet")));
        var_a.add_child(text_view("10:2", "Label", "A", 1.0));
        var_a.add_child(text_view("10:3", "CardSet", "ChildSameAsSet", 1.0));
        var_a.add_child(text_view("10:4", "Mode=A", "ChildSameAsVar", 1.0));
        views.insert(NodeQuery::NodeVariant("Mode=A".to_string(), "CardSet".to_string()), var_a);

        let mut var_b =
            rect_view("11:1", "Mode=B", 1.0, Some(comp_info("11:1", "Mode=B", "CardSet")));
        var_b.add_child(text_view("11:2", "Label", "B1", 1.0));
        var_b.add_child(text_view("11:3", "Label", "B2", 1.0));
        views.insert(NodeQuery::NodeVariant("Mode=B".to_string(), "CardSet".to_string()), var_b);

        let mut inst =
            rect_view("20:1", "#card", 0.75, Some(comp_info("10:1", "Mode=A", "CardSet")));
        inst.add_child(text_view("I20:1;10:2", "Label", "OverrideLabel", 1.0));
        inst.add_child(text_view("I20:1;10:3", "CardSet", "OverrideSetChild", 1.0));
        inst.add_child(text_view("I20:1;10:4", "Mode=A", "OverrideVarChild", 1.0));

        let mut root = rect_view("1:1", "#MainFrame", 1.0, None);
        root.add_child(inst);
        views.insert(NodeQuery::NodeName("#MainFrame".to_string()), root);

        compute_component_overrides(&mut views);

        let main = views.get(&NodeQuery::NodeName("#MainFrame".to_string())).unwrap();
        let table = &container_children(main)[0].component_info.as_ref().unwrap().overrides_table;

        assert_eq!(table["Mode=A"].style.as_ref().unwrap().node_style().opacity, Some(0.75));
        assert!(table["Mode=A"].view_data.is_none());
        assert!(!table.contains_key("CardSet"));
        assert!(!table.contains_key("Label"));

        let label_path = encode_override_path(&[("Label", 0)]);
        let set_child_path = encode_override_path(&[("CardSet", 0)]);
        let var_child_path = encode_override_path(&[("Mode=A", 0)]);
        assert_eq!(text_content(&table[&label_path]), Some("OverrideLabel"));
        assert_eq!(text_content(&table[&set_child_path]), Some("OverrideSetChild"));
        assert_eq!(text_content(&table[&var_child_path]), Some("OverrideVarChild"));
    }

    #[test]
    fn test_unnamed_direct_descendant_uses_path_key() {
        let mut views = HashMap::new();

        let mut ref_card = rect_view("10:1", "Card", 1.0, Some(comp_info("10:1", "Card", "")));
        ref_card.add_child(text_view("10:2", "", "DefaultUnnamed", 1.0));
        views.insert(NodeQuery::NodeId("10:1".to_string()), ref_card);

        let mut inst = rect_view("20:1", "#card", 1.0, Some(comp_info("10:1", "Card", "")));
        inst.add_child(text_view("I20:1;10:2", "", "CustomUnnamed", 0.5));

        let mut root = rect_view("1:1", "#MainFrame", 1.0, None);
        root.add_child(inst);
        views.insert(NodeQuery::NodeName("#MainFrame".to_string()), root);

        compute_component_overrides(&mut views);

        let main = views.get(&NodeQuery::NodeName("#MainFrame".to_string())).unwrap();
        let table = &container_children(main)[0].component_info.as_ref().unwrap().overrides_table;
        let expected_path = encode_override_path(&[("", 0)]);
        assert!(!table.contains_key(""));
        assert_eq!(text_content(&table[&expected_path]), Some("CustomUnnamed"));
        assert_eq!(table[&expected_path].style.as_ref().unwrap().node_style().opacity, Some(0.5));
    }

    #[test]
    fn test_nested_multi_level_components_reset_and_outer_anim_isolation() {
        let mut views = HashMap::new();

        let mut inner_ref =
            rect_view("30:1", "InnerComp", 1.0, Some(comp_info("30:1", "InnerComp", "")));
        inner_ref.add_child(text_view("30:2", "Label", "InnerDefault", 1.0));
        views.insert(NodeQuery::NodeId("30:1".to_string()), inner_ref);

        let mut mid_ref = rect_view("40:1", "MidComp", 1.0, Some(comp_info("40:1", "MidComp", "")));
        let mut mid_inner =
            rect_view("40:2", "InnerSlot", 1.0, Some(comp_info("30:1", "InnerComp", "")));
        mid_inner.add_child(text_view("I40:2;30:2", "Label", "MidDefault", 0.6));
        mid_ref.add_child(mid_inner);
        views.insert(NodeQuery::NodeId("40:1".to_string()), mid_ref);

        let mut outer_ref =
            rect_view("50:1", "OuterComp", 1.0, Some(comp_info("50:1", "OuterComp", "")));

        let mut outer_mid_0 =
            rect_view("50:2", "MidItem", 1.0, Some(comp_info("40:1", "MidComp", "")));
        let mut outer_mid_0_inner =
            rect_view("I50:2;40:2", "InnerSlot", 1.0, Some(comp_info("30:1", "InnerComp", "")));
        outer_mid_0_inner.add_child(text_view("I50:2;40:2;30:2", "Label", "OuterDefault0", 0.5));
        outer_mid_0.add_child(outer_mid_0_inner);

        let mut outer_mid_1 =
            rect_view("50:3", "MidItem", 1.0, Some(comp_info("40:1", "MidComp", "")));
        let mut outer_mid_1_inner =
            rect_view("I50:3;40:2", "InnerSlot", 1.0, Some(comp_info("30:1", "InnerComp", "")));
        outer_mid_1_inner.add_child(text_view("I50:3;40:2;30:2", "Label", "OuterDefault1", 0.7));
        outer_mid_1.add_child(outer_mid_1_inner);

        outer_ref.add_child(outer_mid_0);
        outer_ref.add_child(outer_mid_1);
        views.insert(NodeQuery::NodeId("50:1".to_string()), outer_ref);

        let mut outer_inst =
            rect_view("100:1", "#outer", 1.0, Some(comp_info("50:1", "OuterComp", "")));

        let mut inst_mid_0 =
            rect_view("I100:1;50:2", "MidItem", 1.0, Some(comp_info("40:1", "MidComp", "")));
        let mut inst_mid_0_inner = rect_view(
            "I100:1;50:2;40:2",
            "InnerSlot",
            1.0,
            Some(comp_info("30:1", "InnerComp", "")),
        );
        let mut leaf0 = text_view("I100:1;50:2;40:2;30:2", "Label", "InnerDefault", 1.0);
        leaf0.style_mut().node_style_mut().animation_override = Some(make_custom_anim(2)).into();
        inst_mid_0_inner.add_child(leaf0);
        inst_mid_0.add_child(inst_mid_0_inner);

        let mut inst_mid_1 =
            rect_view("I100:1;50:3", "MidItem", 1.0, Some(comp_info("40:1", "MidComp", "")));
        let mut inst_mid_1_inner = rect_view(
            "I100:1;50:3;40:2",
            "InnerSlot",
            1.0,
            Some(comp_info("30:1", "InnerComp", "")),
        );
        inst_mid_1_inner.add_child(text_view(
            "I100:1;50:3;40:2;30:2",
            "Label",
            "OuterCustom1",
            0.25,
        ));
        inst_mid_1.add_child(inst_mid_1_inner);

        outer_inst.add_child(inst_mid_0);
        outer_inst.add_child(inst_mid_1);

        let mut root = rect_view("1:1", "#MainFrame", 1.0, None);
        root.add_child(outer_inst);
        views.insert(NodeQuery::NodeName("#MainFrame".to_string()), root);

        compute_component_overrides(&mut views);

        let main = views.get(&NodeQuery::NodeName("#MainFrame".to_string())).unwrap();
        let outer_inst = &container_children(main)[0];
        let outer_table = &outer_inst.component_info.as_ref().unwrap().overrides_table;

        let path_leaf0 = encode_override_path(&[("MidItem", 0), ("InnerSlot", 0), ("Label", 0)]);
        let path_leaf1 = encode_override_path(&[("MidItem", 1), ("InnerSlot", 0), ("Label", 0)]);

        let ov0 =
            outer_table.get(&path_leaf0).expect("MidItem[0] reset must be recorded on OuterInst");
        assert_eq!(text_content(ov0), Some("InnerDefault"));
        assert_eq!(ov0.style.as_ref().unwrap().node_style().opacity, Some(1.0));
        assert!(
            ov0.style.as_ref().unwrap().node_style().animation_override.is_none(),
            "outer scope must not capture nested animation_override"
        );

        let ov1 = outer_table
            .get(&path_leaf1)
            .expect("MidItem[1] override must be recorded on OuterInst");
        assert_eq!(text_content(ov1), Some("OuterCustom1"));
        assert_eq!(ov1.style.as_ref().unwrap().node_style().opacity, Some(0.25));

        let mid0 = &container_children(outer_inst)[0];
        let inner0_table =
            &container_children(mid0)[0].component_info.as_ref().unwrap().overrides_table;
        assert!(inner0_table["Label"]
            .style
            .as_ref()
            .unwrap()
            .node_style()
            .animation_override
            .is_some());

        let mid1 = &container_children(outer_inst)[1];
        let inner1_table =
            &container_children(mid1)[0].component_info.as_ref().unwrap().overrides_table;
        assert_eq!(text_content(&inner1_table["Label"]), Some("OuterCustom1"));
    }

    #[test]
    fn test_nested_component_root_strips_outer_animation_override() {
        let mut views = HashMap::new();

        let inner_ref =
            rect_view("30:1", "InnerComp", 1.0, Some(comp_info("30:1", "InnerComp", "")));
        views.insert(NodeQuery::NodeId("30:1".to_string()), inner_ref);

        // Outer template embeds an InnerComp root at 1.0 opacity with no animation_override.
        let mut outer_ref =
            rect_view("40:1", "OuterComp", 1.0, Some(comp_info("40:1", "OuterComp", "")));
        outer_ref.add_child(rect_view(
            "40:2",
            "#inner",
            1.0,
            Some(comp_info("30:1", "InnerComp", "")),
        ));
        views.insert(NodeQuery::NodeId("40:1".to_string()), outer_ref);

        // Placed Outer instance modifies nested #inner root opacity + animation_override directly.
        let mut outer_inst =
            rect_view("100:1", "#outer", 1.0, Some(comp_info("40:1", "OuterComp", "")));
        let mut nested_inner =
            rect_view("I100:1;40:2", "#inner", 0.4, Some(comp_info("30:1", "InnerComp", "")));
        nested_inner.style_mut().node_style_mut().animation_override =
            Some(make_custom_anim(3)).into();
        outer_inst.add_child(nested_inner);

        let mut root = rect_view("1:1", "#MainFrame", 1.0, None);
        root.add_child(outer_inst);
        views.insert(NodeQuery::NodeName("#MainFrame".to_string()), root);

        compute_component_overrides(&mut views);

        let main = views.get(&NodeQuery::NodeName("#MainFrame".to_string())).unwrap();
        let outer_placed = &container_children(main)[0];
        let outer_table = &outer_placed.component_info.as_ref().unwrap().overrides_table;
        let nested_key = encode_override_path(&[("#inner", 0)]);

        // Immediate parent keeps non-animation style override on nested component root, without anim.
        let outer_entry = outer_table
            .get(&nested_key)
            .expect("outer scope must keep non-animation style override on nested component root");
        assert_eq!(outer_entry.style.as_ref().unwrap().node_style().opacity, Some(0.4));
        assert!(outer_entry.style.as_ref().unwrap().node_style().animation_override.is_none());

        // Nested component's own root entry retains its animation_override relative to InnerComp.
        let inner_placed = &container_children(outer_placed)[0];
        let inner_table = &inner_placed.component_info.as_ref().unwrap().overrides_table;
        assert!(inner_table["InnerComp"]
            .style
            .as_ref()
            .unwrap()
            .node_style()
            .animation_override
            .is_some());
    }
}
