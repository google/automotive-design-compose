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

// Utility program to parse a .dcf file and print its contents.
// By default prints the header and file info.
// Provide the optional `--node` or `-n` switch to dump figma document using
// that node as root.
// Example:
// `cargo run --bin dcf_info --features="dcf_info" -- tests/layout-unit-tests.dcf`
// or
// `cargo run --bin dcf_info --features="dcf_info" -- tests/layout-unit-tests.dcf -n HorizontalFill`

//! Utility program to parse a .dcf file and print its contents.
//! By default prints the header and file info.
//! Provide the optional `--node` or `-n` switch to dump figma document using
//! that node as root.
//! Example:
//! dcf_info -- tests/layout-unit-tests.dcf`
//! or
//! dcf_info -- tests/layout-unit-tests.dcf -n HorizontalFill`

use crate::tools::libdcf_info::{parse_dcf_info, DcfError};
use clap::Parser;
use dc_bundle::animationspec;
use dc_bundle::definition_file::load_design_def;
use dc_bundle::design_compose_definition::DesignComposeDefinition;
use dc_bundle::reaction::{action, trigger};
use dc_bundle::transition::{easing::Easing_type, transition::Transition_type};
use dc_bundle::view::{view_data::View_data_type, View};
use serde::Serialize;
use std::fs::File;
use std::io::{self, Read, Write};
use std::mem;

#[derive(Debug)]
#[allow(dead_code)]
pub struct ParseError(pub String);

impl From<std::io::Error> for ParseError {
    fn from(e: std::io::Error) -> Self {
        eprintln!("Error opening file: {:?}", e);
        ParseError(format!("Error opening file: {:?}", e))
    }
}
impl From<dc_bundle::Error> for ParseError {
    fn from(e: dc_bundle::Error) -> Self {
        eprintln!("Error during deserialization: {:?}", e);
        ParseError(format!("Error during deserialization: {:?}", e))
    }
}
impl From<DcfError> for ParseError {
    fn from(e: DcfError) -> Self {
        match e {
            DcfError::Io(e) => e.into(),
            DcfError::DcBundle(e) => e.into(),
            DcfError::Parse(s) => ParseError(s),
        }
    }
}

#[derive(Parser, Debug)]
pub struct Args {
    // Path to the .dcf file to deserialize
    pub dcf_file: std::path::PathBuf,
    // Optional string argument to dump file structure from a given node root.
    #[clap(long, short)]
    pub node: Option<String>,
    #[clap(long)]
    pub varinfo: bool,
    /// Print all animation sources (AnimationOverride, NodeAnimation, Reactions) per view
    #[clap(long)]
    pub animations: bool,
    // Output format as JSON
    #[clap(long)]
    pub json: bool,
    // Output file path
    #[clap(long, short)]
    pub output: Option<std::path::PathBuf>,
}

pub fn dcf_info(args: Args) -> Result<(), ParseError> {
    let file_path = &args.dcf_file;
    let node = args.node;

    let mut writer: Box<dyn Write> = match args.output {
        Some(path) => Box::new(File::create(path)?),
        None => Box::new(io::stdout()),
    };

    if args.json {
        match parse_dcf_info(file_path) {
            Ok(info) => match serde_json::to_string(&info) {
                Ok(json_string) => {
                    writeln!(writer, "{}", json_string)?;
                }
                Err(e) => {
                    #[derive(Serialize)]
                    struct ErrorWrapper {
                        error: String,
                    }
                    let err_json = serde_json::to_string(&ErrorWrapper {
                        error: format!("Error serializing: {:?}", e),
                    })
                    .unwrap();
                    writeln!(writer, "{}", err_json)?;
                }
            },
            Err(e) => {
                #[derive(Serialize)]
                struct ErrorDetail {
                    message: String,
                }
                #[derive(Serialize)]
                struct ErrorWrapper {
                    error: ErrorDetail,
                }

                let err_json = serde_json::to_string(&ErrorWrapper {
                    error: ErrorDetail { message: format!("{:?}", e) },
                })
                .unwrap();
                writeln!(writer, "{}", err_json)?;
            }
        }
        return Ok(());
    }

    let mut file = File::open(file_path)?;
    let mut buffer = Vec::new();
    file.read_to_end(&mut buffer)?;

    let load_result = load_design_def(file_path);
    if let Ok((header, doc)) = load_result {
        writeln!(writer, "Deserialized file")?;
        writeln!(writer, "  DC Version: {}", header.dc_version)?;
        writeln!(writer, "  Doc ID: {}", header.id)?;
        writeln!(writer, "  Figma Version: {}", header.response_version)?;
        writeln!(writer, "  Name: {}", header.name)?;
        writeln!(writer, "  Last Modified: {}", header.last_modified)?;

        if args.varinfo {
            if let Some(variable_map) = doc.variable_map.as_ref() {
                writeln!(writer, "Variables: {:#?}", variable_map)?;
            }
        }

        if args.animations {
            format_animations_report(&doc, &mut writer)?;
        }

        if let Some(node) = node {
            writeln!(writer, "Dumping file from node: {}:", node)?;
            if let Some(view) =
                doc.views.get(&dc_bundle::definition::NodeQuery::name(&node).encode())
            {
                // NOTE: uses format and Debug implementation to pretty print the node and all children.
                // See: https://doc.rust-lang.org/std/fmt/#usage
                writeln!(writer, "{:#?}", view)?;
            } else {
                return Err(ParseError(format!("Node: {} not found in document.", node)));
            }
        }
    } else {
        // If loading failed, try to read just the first byte to determine the DC version
        let mut document_file = File::open(file_path)?;
        let mut buffer = [0; mem::size_of::<u32>()]; // Create a byte buffer to fit an integer
        document_file.read_exact(&mut buffer)?; // Read exactly the number of bytes for an integer into the buffer

        let version = u32::from_le_bytes(buffer);
        if version < 27 {
            writeln!(writer, "DC Version: {}", version)?;
            writeln!(
                writer,
                "DCF files version < 27 do not have additional information to parse."
            )?;
        } else {
            eprintln!("Failed to load file {:?}", file_path);
            return Err(ParseError(format!("Failed to load file {:?}", file_path)));
        }
    }

    Ok(())
}

#[derive(Default)]
struct AnimationTally {
    overrides: usize,
    node_animations: usize,
    reactions: usize,
}

fn format_proto_duration(d: Option<&protobuf::well_known_types::duration::Duration>) -> String {
    match d {
        Some(dur) => format!("{:.3}s", dur.seconds as f64 + dur.nanos as f64 / 1e9),
        None => "0.000s".to_string(),
    }
}

fn format_anim_easing(e: Option<&animationspec::Easing>) -> String {
    use animationspec::easing::Type;
    match e.and_then(|x| x.type_.as_ref()) {
        Some(Type::Linear(_)) => "Linear".to_string(),
        Some(Type::Hold(_)) => "Hold".to_string(),
        Some(Type::Bezier(b)) => format!("Bezier({:.2},{:.2},{:.2},{:.2})", b.p0, b.p1, b.p2, b.p3),
        Some(Type::Spring(s)) => {
            format!(
                "Spring(m={:.2},k={:.1},c={:.1},v0={:.1})",
                s.mass, s.stiffness, s.damping, s.initial_velocity
            )
        }
        None | Some(_) => "Default".to_string(),
    }
}

fn format_repeat_type(r: Option<&animationspec::RepeatType>) -> String {
    use animationspec::repeat_type::Type;
    match r.and_then(|x| x.type_.as_ref()) {
        Some(Type::NoRepeat(_)) => "NoRepeat".to_string(),
        Some(Type::Repeat(n)) => format!("Repeat({n})"),
        Some(Type::LoopForever(_)) => "LoopForever".to_string(),
        None | Some(_) => "NoRepeat".to_string(),
    }
}

fn format_direction(d: protobuf::EnumOrUnknown<animationspec::PlaybackDirection>) -> &'static str {
    match d.enum_value() {
        Ok(animationspec::PlaybackDirection::PLAYBACK_DIRECTION_REVERSE) => "Reverse",
        Ok(animationspec::PlaybackDirection::PLAYBACK_DIRECTION_ALTERNATE) => "Alternate",
        _ => "Normal",
    }
}

fn format_trigger(t: protobuf::EnumOrUnknown<animationspec::AnimationTrigger>) -> &'static str {
    match t.enum_value() {
        Ok(animationspec::AnimationTrigger::ANIMATION_TRIGGER_ON_VISIBLE) => "OnVisible",
        _ => "Unspecified",
    }
}

fn format_anim_spec_summary(spec: &animationspec::AnimationSpec) -> String {
    use animationspec::animations::Type;
    let delay = format_proto_duration(spec.initial_delay.as_ref());
    let anim_str = match spec.animation.as_ref().and_then(|a| a.type_.as_ref()) {
        Some(Type::Smooth(s)) => format!(
            "Smooth(dur={}, repeat={}, dir={}, easing={})",
            format_proto_duration(s.duration.as_ref()),
            format_repeat_type(s.repeat_type.as_ref()),
            format_direction(s.direction),
            format_anim_easing(s.easing.as_ref())
        ),
        Some(Type::KeyFrame(kf)) => format!(
            "KeyFrame(steps={}, repeat={}, dir={})",
            kf.steps.len(),
            format_repeat_type(kf.repeat_type.as_ref()),
            format_direction(kf.direction)
        ),
        None | Some(_) => "Default".to_string(),
    };
    let mut keys: Vec<&str> = spec.custom_keyframe_data.keys().map(String::as_str).collect();
    keys.sort_unstable();
    if keys.is_empty() {
        format!("delay={delay}, {anim_str}")
    } else {
        format!("delay={delay}, {anim_str}, custom_keyframe_data=[{}]", keys.join(", "))
    }
}

fn format_timelines_summary(
    timelines: &std::collections::HashMap<String, animationspec::CustomTimeline>,
) -> String {
    let mut keys: Vec<&String> = timelines.keys().collect();
    keys.sort();
    let parts: Vec<String> = keys
        .into_iter()
        .map(|k| {
            let tl = &timelines[k];
            let easings: Vec<String> =
                tl.keyframes.iter().map(|kf| format_anim_easing(kf.easing.as_ref())).collect();
            format!(
                "{k}({} kfs [{}], target={})",
                tl.keyframes.len(),
                easings.join(" -> "),
                format_anim_easing(tl.target_easing.as_ref())
            )
        })
        .collect();
    parts.join("; ")
}

fn format_reaction_easing(e: Option<&dc_bundle::transition::Easing>) -> String {
    match e.and_then(|x| x.easing_type.as_ref()) {
        Some(Easing_type::Bezier(b)) => {
            format!("Bezier({:.2},{:.2},{:.2},{:.2})", b.x1, b.y1, b.x2, b.y2)
        }
        Some(Easing_type::Spring(s)) => {
            format!("Spring(m={:.2},k={:.1},c={:.1})", s.mass, s.stiffness, s.damping)
        }
        None | Some(_) => "Default".to_string(),
    }
}

fn format_reaction_line(r: &dc_bundle::reaction::Reaction) -> String {
    let trig = match r.trigger.as_ref().and_then(|t| t.trigger_type.as_ref()) {
        Some(trigger::Trigger_type::Click(_)) => "ON_CLICK".to_string(),
        Some(trigger::Trigger_type::Hover(_)) => "ON_HOVER".to_string(),
        Some(trigger::Trigger_type::Press(_)) => "ON_PRESS".to_string(),
        Some(trigger::Trigger_type::Drag(_)) => "ON_DRAG".to_string(),
        Some(trigger::Trigger_type::KeyDown(_)) => "KEY_DOWN".to_string(),
        Some(trigger::Trigger_type::AfterTimeout(t)) => format!("AFTER_TIMEOUT({:.3}s)", t.timeout),
        Some(trigger::Trigger_type::MouseEnter(m)) => format!("MOUSE_ENTER({:.3}s)", m.delay),
        Some(trigger::Trigger_type::MouseLeave(m)) => format!("MOUSE_LEAVE({:.3}s)", m.delay),
        Some(trigger::Trigger_type::MouseUp(m)) => format!("MOUSE_UP({:.3}s)", m.delay),
        Some(trigger::Trigger_type::MouseDown(m)) => format!("MOUSE_DOWN({:.3}s)", m.delay),
        None | Some(_) => "UNKNOWN".to_string(),
    };
    let act = match r.action.as_ref().and_then(|a| a.action_type.as_ref()) {
        Some(action::Action_type::Back(_)) => "BACK".to_string(),
        Some(action::Action_type::Close(_)) => "CLOSE".to_string(),
        Some(action::Action_type::Url(u)) => format!("URL({})", u.url),
        Some(action::Action_type::Node(n)) => {
            let nav = n.navigation.enum_value_or_default();
            let dest = n.destination_id.as_deref().unwrap_or("<none>");
            let trans = match n.transition.as_ref().and_then(|t| t.transition_type.as_ref()) {
                Some(Transition_type::SmartAnimate(sa)) => format!(
                    "SmartAnimate(dur={:.3}s, easing={})",
                    sa.duration,
                    format_reaction_easing(sa.easing.as_ref())
                ),
                Some(Transition_type::Dissolve(d)) => format!("Dissolve(dur={:.3}s)", d.duration),
                Some(Transition_type::MoveIn(m)) => format!("MoveIn(dur={:.3}s)", m.duration),
                Some(Transition_type::MoveOut(m)) => format!("MoveOut(dur={:.3}s)", m.duration),
                Some(Transition_type::Push(p)) => format!("Push(dur={:.3}s)", p.duration),
                Some(Transition_type::SlideIn(s)) => format!("SlideIn(dur={:.3}s)", s.duration),
                Some(Transition_type::SlideOut(s)) => format!("SlideOut(dur={:.3}s)", s.duration),
                Some(Transition_type::ScrollAnimate(s)) => {
                    format!("ScrollAnimate(dur={:.3}s)", s.duration)
                }
                None | Some(_) => "Instant".to_string(),
            };
            format!("{nav:?} -> {dest} [{trans}]")
        }
        None | Some(_) => "NONE".to_string(),
    };
    format!("{trig} => {act}")
}

fn normalize_variant_name_for_report(name: &str) -> String {
    let mut parts: Vec<String> = name
        .split(',')
        .map(|p| {
            let trimmed = p.trim();
            if let Some((k, v)) = trimmed.split_once('=') {
                format!("{}={}", k.trim(), v.trim())
            } else {
                trimmed.to_string()
            }
        })
        .filter(|p| !p.is_empty())
        .collect();
    parts.sort();
    parts.join(",")
}

#[derive(Clone, Debug)]
struct RestSmartAnimateSpec {
    duration_secs: f32,
    easing: Option<dc_bundle::transition::Easing>,
}

type RestSmartAnimateMap =
    std::collections::HashMap<(String, String, String), Vec<RestSmartAnimateSpec>>;

fn collect_rest_smart_animate_pairs(doc: &DesignComposeDefinition) -> RestSmartAnimateMap {
    use std::collections::HashMap;

    let mut variant_id_to_info: HashMap<String, (String, String)> = HashMap::new();
    for (encoded_query, view) in &doc.views {
        if let Ok(dc_bundle::definition::NodeQuery::NodeVariant(vname, parent_name)) =
            dc_bundle::definition::NodeQuery::decode(encoded_query)
        {
            variant_id_to_info
                .insert(view.id.clone(), (parent_name, normalize_variant_name_for_report(&vname)));
        }
    }

    fn walk_reactions(
        view: &View,
        component_set: &str,
        from_variant: &str,
        variant_id_to_info: &HashMap<String, (String, String)>,
        pairs: &mut RestSmartAnimateMap,
    ) {
        for r in &view.reactions {
            let is_reversible = matches!(
                r.trigger.as_ref().and_then(|t| t.trigger_type.as_ref()),
                Some(trigger::Trigger_type::Hover(_)) | Some(trigger::Trigger_type::Press(_))
            );
            if let Some(action::Action_type::Node(n)) =
                r.action.as_ref().and_then(|a| a.action_type.as_ref())
            {
                if n.navigation.enum_value() == Ok(action::node::Navigation::NAVIGATION_CHANGE_TO) {
                    if let Some(Transition_type::SmartAnimate(sa)) =
                        n.transition.as_ref().and_then(|t| t.transition_type.as_ref())
                    {
                        if let Some(dest_id) = n.destination_id.as_deref() {
                            if let Some((dest_set, to_variant)) = variant_id_to_info.get(dest_id) {
                                if dest_set == component_set {
                                    let spec = RestSmartAnimateSpec {
                                        duration_secs: sa.duration,
                                        easing: sa.easing.as_ref().cloned(),
                                    };
                                    pairs
                                        .entry((
                                            component_set.to_string(),
                                            from_variant.to_string(),
                                            to_variant.clone(),
                                        ))
                                        .or_default()
                                        .push(spec.clone());
                                    if is_reversible {
                                        pairs
                                            .entry((
                                                component_set.to_string(),
                                                to_variant.clone(),
                                                from_variant.to_string(),
                                            ))
                                            .or_default()
                                            .push(spec);
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
        if let Some(View_data_type::Container(c)) =
            view.data.as_ref().and_then(|d| d.view_data_type.as_ref())
        {
            for child in &c.children {
                walk_reactions(child, component_set, from_variant, variant_id_to_info, pairs);
            }
        }
    }

    let mut pairs: RestSmartAnimateMap = HashMap::new();
    for (encoded_query, view) in &doc.views {
        if let Ok(dc_bundle::definition::NodeQuery::NodeVariant(vname, parent_name)) =
            dc_bundle::definition::NodeQuery::decode(encoded_query)
        {
            let norm = normalize_variant_name_for_report(&vname);
            walk_reactions(view, &parent_name, &norm, &variant_id_to_info, &mut pairs);
        }
    }
    pairs
}

fn anim_easing_matches_reaction_easing(
    anim: Option<&animationspec::Easing>,
    reaction: Option<&dc_bundle::transition::Easing>,
) -> bool {
    const EPS: f32 = 1e-3;
    match (anim.and_then(|e| e.type_.as_ref()), reaction.and_then(|e| e.easing_type.as_ref())) {
        (Some(animationspec::easing::Type::Bezier(ab)), Some(Easing_type::Bezier(rb))) => {
            (ab.p0 - rb.x1).abs() <= EPS
                && (ab.p1 - rb.y1).abs() <= EPS
                && (ab.p2 - rb.x2).abs() <= EPS
                && (ab.p3 - rb.y2).abs() <= EPS
        }
        (Some(animationspec::easing::Type::Spring(aspr)), Some(Easing_type::Spring(rspr))) => {
            (aspr.mass - rspr.mass).abs() <= EPS
                && (aspr.stiffness - rspr.stiffness).abs() <= EPS
                && (aspr.damping - rspr.damping).abs() <= EPS
                && aspr.initial_velocity.abs() <= EPS
        }
        (Some(animationspec::easing::Type::Linear(_)), Some(Easing_type::Bezier(rb))) => {
            rb.x1.abs() <= EPS
                && rb.y1.abs() <= EPS
                && (rb.x2 - 1.0).abs() <= EPS
                && (rb.y2 - 1.0).abs() <= EPS
        }
        (Some(animationspec::easing::Type::Linear(_)) | None, None) => true,
        _ => false,
    }
}

fn transition_spec_matches_rest(
    t: &animationspec::TransitionSpec,
    rest_spec: &RestSmartAnimateSpec,
) -> bool {
    let Some(spec) = t.spec.as_ref() else {
        return false;
    };
    let Some(animationspec::animations::Type::Smooth(smooth)) =
        spec.animation.as_ref().and_then(|a| a.type_.as_ref())
    else {
        return false;
    };
    let repeat_is_default = matches!(
        smooth.repeat_type.as_ref().and_then(|r| r.type_.as_ref()),
        None | Some(animationspec::repeat_type::Type::NoRepeat(_))
    );
    let direction_is_default = matches!(
        smooth.direction.enum_value(),
        Ok(animationspec::PlaybackDirection::PLAYBACK_DIRECTION_UNSPECIFIED)
            | Ok(animationspec::PlaybackDirection::PLAYBACK_DIRECTION_NORMAL)
    );
    if !repeat_is_default || !direction_is_default {
        return false;
    }
    let dur_secs =
        smooth.duration.as_ref().map(|d| d.seconds as f32 + (d.nanos as f32) / 1e9).unwrap_or(0.0);
    if (dur_secs - rest_spec.duration_secs).abs() > 1e-3 {
        return false;
    }
    anim_easing_matches_reaction_easing(smooth.easing.as_ref(), rest_spec.easing.as_ref())
}

fn classify_transition_provenance(
    t: &animationspec::TransitionSpec,
    component_set: Option<&str>,
    rest_pairs: &RestSmartAnimateMap,
) -> &'static str {
    let Some(cs_name) = component_set else {
        return "Plugin Override";
    };
    let key = (
        cs_name.to_string(),
        normalize_variant_name_for_report(&t.source_variant),
        normalize_variant_name_for_report(&t.target_variant),
    );
    let Some(rest_specs) = rest_pairs.get(&key) else {
        return "Plugin Override";
    };
    let has_plugin_only_fields = t.animation_name != "Default"
        || !t.timelines.is_empty()
        || t.spec.as_ref().is_some_and(|s| {
            !s.custom_keyframe_data.is_empty()
                || s.interrupt_type.is_some()
                || s.initial_delay.as_ref().is_some_and(|d| d.seconds != 0 || d.nanos != 0)
        });
    if !has_plugin_only_fields && rest_specs.iter().any(|rs| transition_spec_matches_rest(t, rs)) {
        "REST Smart Animate"
    } else {
        "Plugin Override (coexists/shadows REST)"
    }
}

fn print_view_animations(
    view: &View,
    path: &str,
    component_set: Option<&str>,
    writer: &mut dyn Write,
    tally: &mut AnimationTally,
    rest_pairs: &RestSmartAnimateMap,
) -> Result<(), ParseError> {
    let ns = view.style.as_ref().and_then(|s| s.node_style.as_ref());
    let anim_override = ns.and_then(|s| s.animation_override.as_ref());
    let node_animations = ns.map(|s| s.node_animations.as_slice()).unwrap_or(&[]);
    let has_reactions = !view.reactions.is_empty();

    if anim_override.is_some() || !node_animations.is_empty() || has_reactions {
        writeln!(writer, "  Node: {path} (id={}, name={:?})", view.id, view.name)?;
    }

    if let Some(ovr) = anim_override {
        tally.overrides += 1;
        use animationspec::animation_override::Animation_override;
        match ovr.animation_override.as_ref() {
            Some(Animation_override::DisableAnimations(_)) => {
                writeln!(writer, "    [Override] DisableAnimations (source=Plugin Override)")?;
            }
            Some(Animation_override::NoOverride(_)) => {
                writeln!(writer, "    [Override] NoOverride (Default reset)")?;
            }
            Some(Animation_override::Custom(spec)) => {
                writeln!(
                    writer,
                    "    [Override] Custom (source=Plugin Override): {}",
                    format_anim_spec_summary(spec)
                )?;
            }
            Some(Animation_override::Matrix(matrix)) => {
                writeln!(
                    writer,
                    "    [Override] Matrix: default_spec={}, transitions={}",
                    matrix
                        .default_spec
                        .as_ref()
                        .map(format_anim_spec_summary)
                        .unwrap_or_else(|| "None".to_string()),
                    matrix.transitions.len()
                )?;
                for t in &matrix.transitions {
                    let provenance = classify_transition_provenance(t, component_set, rest_pairs);
                    let spec_str = t
                        .spec
                        .as_ref()
                        .map(format_anim_spec_summary)
                        .unwrap_or_else(|| "None".to_string());
                    let tl_str = if t.timelines.is_empty() {
                        String::new()
                    } else {
                        format!(", timelines=[{}]", format_timelines_summary(&t.timelines))
                    };
                    writeln!(
                        writer,
                        "      - {} -> {} [{}] [source={}]: {}{}",
                        t.source_variant,
                        t.target_variant,
                        t.animation_name,
                        provenance,
                        spec_str,
                        tl_str
                    )?;
                }
            }
            None | Some(_) => {}
        }
    }

    if !node_animations.is_empty() {
        tally.node_animations += 1;
        for (idx, anim) in node_animations.iter().enumerate() {
            writeln!(
                writer,
                "    [NodeAnimation #{idx}] trigger={}, direction={}, dur={}, delay={}, repeat={}, pivot=({:.2},{:.2}), source_hash={}, source_file_version={}, timelines=[{}]",
                format_trigger(anim.trigger),
                format_direction(anim.direction),
                format_proto_duration(anim.duration.as_ref()),
                format_proto_duration(anim.initial_delay.as_ref()),
                format_repeat_type(anim.repeat_type.as_ref()),
                anim.pivot_x.unwrap_or(0.5),
                anim.pivot_y.unwrap_or(0.5),
                anim.source_hash.as_deref().unwrap_or("none"),
                anim.source_file_version.as_deref().unwrap_or("none"),
                format_timelines_summary(&anim.timelines)
            )?;
        }
    }

    if has_reactions {
        tally.reactions += 1;
        writeln!(writer, "    [Reactions] count={}", view.reactions.len())?;
        for r in &view.reactions {
            writeln!(writer, "      - {}", format_reaction_line(r))?;
        }
    }

    if let Some(View_data_type::Container(c)) =
        view.data.as_ref().and_then(|d| d.view_data_type.as_ref())
    {
        for child in &c.children {
            let child_path = format!("{path}/{}", child.name);
            print_view_animations(child, &child_path, component_set, writer, tally, rest_pairs)?;
        }
    }
    Ok(())
}

/// Writes a structured breakdown of all 3 animation sources across every view in `doc`.
pub fn format_animations_report(
    doc: &DesignComposeDefinition,
    writer: &mut dyn Write,
) -> Result<(), ParseError> {
    let mut tally = AnimationTally::default();
    let rest_pairs = collect_rest_smart_animate_pairs(doc);
    writeln!(writer, "Animations Report:")?;
    let mut keys: Vec<&String> = doc.views.keys().collect();
    keys.sort();
    for key in keys {
        let view = &doc.views[key];
        let component_set = match dc_bundle::definition::NodeQuery::decode(key) {
            Ok(dc_bundle::definition::NodeQuery::NodeVariant(_, parent)) => Some(parent),
            Ok(dc_bundle::definition::NodeQuery::NodeComponentSet(name)) => Some(name),
            Ok(dc_bundle::definition::NodeQuery::NodeName(name)) => Some(name),
            _ => None,
        };
        let root_path = format!("[{key}] {}", view.name);
        print_view_animations(
            view,
            &root_path,
            component_set.as_deref(),
            writer,
            &mut tally,
            &rest_pairs,
        )?;
    }
    writeln!(
        writer,
        "Total views with AnimationOverride={}, NodeAnimation={}, Reactions={}",
        tally.overrides, tally.node_animations, tally.reactions
    )?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use dc_bundle::definition::NodeQuery;

    #[test]
    fn provenance_is_scoped_by_component_set_and_checks_transition_params() {
        let mut rest_pairs: RestSmartAnimateMap = std::collections::HashMap::new();
        rest_pairs.insert(
            ("SetA".to_string(), "State=Off".to_string(), "State=On".to_string()),
            vec![RestSmartAnimateSpec { duration_secs: 0.3, easing: None }],
        );

        let mut matching = animationspec::TransitionSpec::new();
        matching.source_variant = "State=Off".to_string();
        matching.target_variant = "State=On".to_string();
        matching.animation_name = "Default".to_string();
        let mut smooth = animationspec::SmoothAnimation::new();
        smooth.duration =
            protobuf::MessageField::some(protobuf::well_known_types::duration::Duration {
                seconds: 0,
                nanos: 300_000_000,
                ..Default::default()
            });
        let mut anims = animationspec::Animations::new();
        anims.type_ = Some(animationspec::animations::Type::Smooth(smooth));
        let mut spec = animationspec::AnimationSpec::new();
        spec.animation = protobuf::MessageField::some(anims);
        matching.spec = protobuf::MessageField::some(spec);

        // Same ComponentSet + matching duration/easing -> REST Smart Animate.
        assert_eq!(
            classify_transition_provenance(&matching, Some("SetA"), &rest_pairs),
            "REST Smart Animate"
        );
        // Different ComponentSet with identical variant names -> Plugin Override.
        assert_eq!(
            classify_transition_provenance(&matching, Some("SetB"), &rest_pairs),
            "Plugin Override"
        );

        // Same ComponentSet + different duration -> Plugin Override (coexists/shadows REST).
        let mut overridden = matching.clone();
        if let Some(animationspec::animations::Type::Smooth(s)) = overridden
            .spec
            .as_mut()
            .and_then(|sp| sp.animation.as_mut())
            .and_then(|a| a.type_.as_mut())
        {
            s.duration =
                protobuf::MessageField::some(protobuf::well_known_types::duration::Duration {
                    seconds: 0,
                    nanos: 800_000_000,
                    ..Default::default()
                });
        }
        assert_eq!(
            classify_transition_provenance(&overridden, Some("SetA"), &rest_pairs),
            "Plugin Override (coexists/shadows REST)"
        );

        // Ensure NodeQuery decode path for ComponentSet compiles cleanly.
        let _ = NodeQuery::NodeVariant("State=Off".to_string(), "SetA".to_string()).encode();
    }
}
