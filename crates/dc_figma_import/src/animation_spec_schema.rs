/*
 * Copyright 2025 Google LLC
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
use serde::de::{self, Deserializer};
use serde::{Deserialize, Serialize};

/// Represents a duration of time. In the Figma plugin, this is typically
/// specified in milliseconds and converted to seconds and nanoseconds.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
pub struct Duration {
    /// The whole number of seconds.
    pub secs: i64,
    /// The number of nanoseconds.
    pub nanos: f64,
}

/// Defines a cubic bezier curve for custom easing.
/// `p0` and `p3` are implicitly (0.0, 0.0) and (1.0, 1.0) respectively.
/// The UI provides fields for P1 and P2.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
pub struct BezierCurve {
    /// The x coordinate of the first control point.
    pub p0: f32,
    /// The y coordinate of the first control point.
    pub p1: f32,
    /// The x coordinate of the second control point.
    pub p2: f32,
    /// The y coordinate of the second control point.
    pub p3: f32,
}

/// Minimum allowed viscous damping coefficient at import time (matches `SpringCurve` proto docs
/// to prevent undamped oscillation).
pub const MIN_IMPORT_SPRING_DAMPING: f32 = 1e-4;

/// Shared single-source-of-truth validator for spring curve parameters across REST Smart Animate,
/// raw plugin spring JSON, and bounce/duration spring conversion.
///
/// Enforces finite `mass > 0`, finite `stiffness > 0`, finite `damping > 1e-4`, and finite
/// `initial_velocity`.
pub fn validate_spring_params(
    mass: f32,
    stiffness: f32,
    damping: f32,
    initial_velocity: f32,
    context: &str,
) -> Result<(f32, f32, f32, f32), String> {
    if !mass.is_finite() || mass <= 0.0 {
        return Err(format!(
            "Invalid spring mass {} in {} (must be finite and > 0)",
            mass, context
        ));
    }
    if !stiffness.is_finite() || stiffness <= 0.0 {
        return Err(format!(
            "Invalid spring stiffness {} in {} (must be finite and > 0)",
            stiffness, context
        ));
    }
    if !damping.is_finite() || damping <= MIN_IMPORT_SPRING_DAMPING {
        return Err(format!(
            "Invalid spring damping {} in {} (must be finite and > {})",
            damping, context, MIN_IMPORT_SPRING_DAMPING
        ));
    }
    if !initial_velocity.is_finite() {
        return Err(format!(
            "Invalid spring initial_velocity {} in {} (must be finite)",
            initial_velocity, context
        ));
    }
    Ok((mass, stiffness, damping, initial_velocity))
}

/// Defines a damped spring curve for custom easing.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(default)]
pub struct SpringCurveJson {
    pub mass: f32,
    pub stiffness: f32,
    pub damping: f32,
    pub initial_velocity: f32,
    /// Optional Figma normalized bounce in `[0.0, 1.0)` when raw stiffness/damping are omitted.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub bounce: Option<f32>,
    /// Optional duration in seconds paired with `bounce` when deriving physical spring constants.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub duration_secs: Option<f32>,
}

impl Default for SpringCurveJson {
    fn default() -> Self {
        Self {
            mass: 1.0,
            stiffness: 100.0,
            damping: 15.0,
            initial_velocity: 0.0,
            bounce: None,
            duration_secs: None,
        }
    }
}

impl SpringCurveJson {
    /// Resolves and validates `(mass, stiffness, damping, initial_velocity)` via
    /// `validate_spring_params`, converting `(bounce, duration_secs)` when `bounce` is provided.
    pub fn resolve_and_validate(&self, context: &str) -> Result<(f32, f32, f32, f32), String> {
        if let Some(bounce) = self.bounce {
            if !bounce.is_finite() || !(0.0..1.0).contains(&bounce) {
                return Err(format!(
                    "Invalid spring bounce {} in {} (must be finite and in [0.0, 1.0))",
                    bounce, context
                ));
            }
            let dur = self.duration_secs.unwrap_or(0.5);
            if !dur.is_finite() || dur <= 0.0 {
                return Err(format!(
                    "Invalid spring duration_secs {} in {} (must be finite and > 0)",
                    dur, context
                ));
            }
            if !self.mass.is_finite() || self.mass <= 0.0 {
                return Err(format!(
                    "Invalid spring mass {} in {} (must be finite and > 0)",
                    self.mass, context
                ));
            }
            let m = self.mass as f64;
            let omega = std::f64::consts::TAU / (dur as f64);
            let k = omega * omega * m;
            let zeta = 1.0 - (bounce as f64);
            let c = 2.0 * zeta * (k * m).sqrt();
            return validate_spring_params(
                m as f32,
                k as f32,
                c as f32,
                self.initial_velocity,
                context,
            );
        }
        validate_spring_params(
            self.mass,
            self.stiffness,
            self.damping,
            self.initial_velocity,
            context,
        )
    }
}

/// Validates any easing specification (currently enforcing spring parameter invariants).
pub fn validate_easing(easing: &Easing, context: &str) -> Result<(), String> {
    if let Easing::Spring { spring } = easing {
        spring.resolve_and_validate(context)?;
    }
    Ok(())
}
/// Defines the easing of an animation. This can be a predefined curve,
/// a custom cubic bezier curve, or a spring curve.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(untagged)]
pub enum Easing {
    /// A predefined easing curve, like "Linear", "EaseIn", "Hold", etc.
    String(String),
    /// A custom cubic bezier curve, selected when "Custom Bezier" is chosen.
    Bezier {
        /// The bezier curve definition.
        #[serde(rename = "Bezier")]
        bezier: BezierCurve,
    },
    /// A damped spring easing curve.
    Spring {
        #[serde(rename = "Spring")]
        spring: SpringCurveJson,
    },
}

impl Default for Easing {
    fn default() -> Self {
        Easing::String("Linear".to_string())
    }
}

/// A single step in a keyframe animation, defining a target value and the
/// time it should take to reach it.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
pub struct KeyFrame {
    /// The target value for this keyframe.
    pub value: f32,
    /// The time to take to transition to this keyframe's value.
    pub duration: Duration,
}

/// Defines the repetition behavior of an animation, corresponding to the
/// "Repeat Type" dropdown in the plugin.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(untagged)]
pub enum RepeatType {
    /// A string indicating "NoRepeat" or "LoopForever".
    String(String),
    /// Repeats the animation a specific number of times.
    Repeat {
        /// The number of times to repeat the animation.
        #[serde(rename = "Repeat")]
        repeat: u32,
    },
}

impl Default for RepeatType {
    fn default() -> Self {
        RepeatType::String("NoRepeat".to_string())
    }
}

/// Playback direction across cycles, orthogonal to `RepeatType`.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, Default)]
pub enum PlaybackDirectionJson {
    #[default]
    #[serde(alias = "normal", alias = "NORMAL", alias = "PLAYBACK_DIRECTION_NORMAL")]
    Normal,
    #[serde(alias = "reverse", alias = "REVERSE", alias = "PLAYBACK_DIRECTION_REVERSE")]
    Reverse,
    #[serde(alias = "alternate", alias = "ALTERNATE", alias = "PLAYBACK_DIRECTION_ALTERNATE")]
    Alternate,
}

/// Defines a smooth animation between two values.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
#[serde(default)]
pub struct SmoothAnimation {
    /// The total duration of one iteration of the animation.
    pub duration: Duration,
    /// The repetition behavior of the animation.
    pub repeat_type: RepeatType,
    /// The easing curve to use for the animation.
    pub easing: Easing,
    /// Playback direction across cycles (defaults to Normal).
    pub direction: PlaybackDirectionJson,
}

/// Defines an animation composed of multiple keyframes.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
#[serde(default)]
pub struct KeyFrameAnimation {
    /// The sequence of keyframes that make up the animation.
    pub steps: Vec<KeyFrame>,
    /// The repetition behavior of the animation.
    pub repeat_type: RepeatType,
    /// Playback direction across cycles (defaults to Normal).
    pub direction: PlaybackDirectionJson,
}

/// Represents one of two types of animations, corresponding to the "Animation Type"
/// dropdown in the plugin. Only one of the fields, `smooth` or `key_frame`, will be set.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
pub struct Animations {
    /// A smooth animation with a single duration and easing curve.
    #[serde(rename = "Smooth", skip_serializing_if = "Option::is_none")]
    pub smooth: Option<SmoothAnimation>,
    /// An animation defined by a series of keyframes.
    #[serde(rename = "KeyFrame", skip_serializing_if = "Option::is_none")]
    pub key_frame: Option<KeyFrameAnimation>,
}

/// Defines how an animation should behave when interrupted, corresponding to the
/// "Interrupt Type" dropdown in the plugin.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub enum StopType {
    /// No specific interruption behavior.
    #[serde(alias = "Cancel")]
    None,
    /// Resets the animation to its starting state.
    ResetToStart,
    /// Immediately jumps to the final state of the animation.
    #[serde(alias = "JumpToEnd")]
    Complete,
    /// Stops the animation at its current state.
    Stop,
}

/// A keyframe within a custom property timeline.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct CustomKeyframe {
    pub fraction: f32,
    #[serde(alias = "value")]
    pub value_json: serde_json::Value,
    pub easing: Easing,
}

/// A sequence of keyframes for an arbitrary property.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct CustomTimeline {
    #[serde(alias = "targetEasing")]
    pub target_easing: Easing,
    pub keyframes: Vec<CustomKeyframe>,
}

/// Represents a raw custom timeline from JSON which can be either a typed struct or stringified JSON.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(untagged)]
pub enum CustomTimelineRaw {
    Typed(CustomTimeline),
    Stringified(String),
}

impl CustomTimelineRaw {
    /// Decodes the raw timeline into a typed `CustomTimeline`.
    pub fn into_timeline(self) -> Option<CustomTimeline> {
        match self {
            CustomTimelineRaw::Typed(ct) => Some(ct),
            CustomTimelineRaw::Stringified(s) => serde_json::from_str::<CustomTimeline>(&s).ok(),
        }
    }
}

/// Helper function to deserialize a map of timelines from either typed structs or stringified JSON.
pub fn deserialize_custom_timelines_map<'de, D>(
    deserializer: D,
) -> Result<std::collections::HashMap<String, CustomTimeline>, D::Error>
where
    D: Deserializer<'de>,
{
    let raw_map =
        std::collections::HashMap::<String, CustomTimelineRaw>::deserialize(deserializer)?;
    let mut result = std::collections::HashMap::new();
    for (key, val) in raw_map {
        if let Some(timeline) = val.into_timeline() {
            result.insert(key, timeline);
        } else {
            log::warn!("Failed to decode custom timeline JSON string for key: {}", key);
        }
    }
    Ok(result)
}

/// The detailed specification for a custom animation, present when "Custom" is
/// selected in the top-level "Animation" dropdown.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
#[serde(default)]
pub struct AnimationSpec {
    /// The delay before the animation starts.
    pub initial_delay: Duration,
    /// The core animation definition, which is either a smooth or keyframe animation.
    pub animation: Animations,
    /// The behavior of the animation upon interruption.
    pub interrupt_type: Option<StopType>,
    /// Optional dictionary containing Squoosh arbitrary layer property values to animate from
    /// strings directly written by the UI plugin format over into matching types in Compose
    #[serde(
        rename = "customKeyframeData",
        default,
        deserialize_with = "deserialize_custom_timelines_map"
    )]
    pub custom_keyframe_data: std::collections::HashMap<String, CustomTimeline>,
    /// Timelines for custom properties
    #[serde(default, deserialize_with = "deserialize_custom_timelines_map")]
    pub timelines: std::collections::HashMap<String, CustomTimeline>,
}

/// Represents a single transition specification between variant states (Option A).
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
pub struct TransitionSpecJson {
    /// Origin variant state or wildcard ("*")
    pub from: String,
    /// Destination variant state
    pub to: String,
    /// Custom animation identifier (defaults to "Default")
    #[serde(default = "default_animation_name")]
    pub name: String,
    /// Optional animation specification (delay, duration, easing, etc.)
    pub spec: Option<AnimationSpec>,
    /// Timelines for custom properties
    #[serde(default, deserialize_with = "deserialize_custom_timelines_map")]
    pub timelines: std::collections::HashMap<String, CustomTimeline>,
    /// Legacy/plugin field for custom property keyframe timelines exported as stringified JSON
    #[serde(
        rename = "customKeyframeData",
        default,
        deserialize_with = "deserialize_custom_timelines_map"
    )]
    pub custom_keyframe_data: std::collections::HashMap<String, CustomTimeline>,
}

fn default_animation_name() -> String {
    "Default".to_string()
}

/// Root animation matrix structure for Option A transition matrix storage.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
pub struct AnimationMatrixJson {
    /// Default animation spec fallback across all transitions
    pub default_spec: Option<AnimationSpec>,
    /// Array of explicit transition specifications
    #[serde(default)]
    pub transitions: Vec<TransitionSpecJson>,
    /// Node timelines stored at the matrix root level
    #[serde(default, deserialize_with = "deserialize_custom_timelines_map")]
    pub timelines: std::collections::HashMap<String, CustomTimeline>,
    /// Legacy/alias name for node timelines stored at the matrix root level
    #[serde(
        rename = "customKeyframeData",
        default,
        deserialize_with = "deserialize_custom_timelines_map"
    )]
    pub custom_keyframe_data: std::collections::HashMap<String, CustomTimeline>,
}

/// Optional normalized transform origin `(0..1, 0..1)` for a `NodeAnimation`.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
pub struct NodePivotJson {
    pub x: f32,
    pub y: f32,
}

/// Lifecycle/event trigger controlling when a `NodeAnimation` activates.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
pub enum AnimationTriggerJson {
    #[serde(alias = "unspecified", alias = "UNSPECIFIED", alias = "ANIMATION_TRIGGER_UNSPECIFIED")]
    Unspecified,
    #[serde(alias = "on_visible", alias = "ON_VISIBLE", alias = "ANIMATION_TRIGGER_ON_VISIBLE")]
    OnVisible,
}

impl Default for AnimationTriggerJson {
    fn default() -> Self {
        AnimationTriggerJson::OnVisible
    }
}

/// Trigger-scoped keyframe animation stored in `sharedPluginData["designcompose"]["squoosh_ambient"]`.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
pub struct NodeAnimationJson {
    pub duration: Duration,
    #[serde(default)]
    pub initial_delay: Option<Duration>,
    #[serde(default)]
    pub repeat_type: RepeatType,
    #[serde(default)]
    pub direction: PlaybackDirectionJson,
    #[serde(default)]
    pub trigger: AnimationTriggerJson,
    #[serde(default, deserialize_with = "deserialize_custom_timelines_map")]
    pub timelines: std::collections::HashMap<String, CustomTimeline>,
    #[serde(default)]
    pub pivot: Option<NodePivotJson>,
    #[serde(default)]
    pub source_hash: Option<String>,
    #[serde(default)]
    pub source_file_version: Option<String>,
}

/// Allows `squoosh_ambient` plugin data to encode either a single `NodeAnimationJson` object or
/// a JSON array of multiple trigger-scoped `NodeAnimationJson` entries.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(untagged)]
pub enum NodeAnimationsJson {
    Single(NodeAnimationJson),
    Multiple(Vec<NodeAnimationJson>),
}

impl NodeAnimationsJson {
    pub fn into_vec(self) -> Vec<NodeAnimationJson> {
        match self {
            NodeAnimationsJson::Single(one) => vec![one],
            NodeAnimationsJson::Multiple(many) => many,
        }
    }
}

impl NodeAnimationJson {
    /// Validates duration, delay, pivot, and keyframe fractions.
    ///
    /// Invalid per-keyframe spring easings are intentionally handled during conversion
    /// (`From<EasingJson> for Easing`), which logs a warning and falls back to `Linear` instead of
    /// dropping the entire node animation.
    pub fn validate(&self) -> Result<(), String> {
        if self.duration.secs < 0
            || !self.duration.nanos.is_finite()
            || self.duration.nanos < 0.0
            || self.duration.nanos >= 1_000_000_000.0
        {
            return Err(format!(
                "NodeAnimation duration must have secs >= 0 and finite nanos in [0, 1e9) (got secs={}, nanos={})",
                self.duration.secs, self.duration.nanos
            ));
        }
        let dur_secs = self.duration.secs as f64 + self.duration.nanos / 1e9;
        if !dur_secs.is_finite() || dur_secs <= 0.0 {
            return Err(format!(
                "NodeAnimation duration must be positive and finite (got {}s)",
                dur_secs
            ));
        }
        if let Some(delay) = &self.initial_delay {
            if delay.secs < 0
                || !delay.nanos.is_finite()
                || delay.nanos < 0.0
                || delay.nanos >= 1_000_000_000.0
            {
                return Err(format!(
                    "NodeAnimation initial_delay must have secs >= 0 and finite nanos in [0, 1e9) (got secs={}, nanos={})",
                    delay.secs, delay.nanos
                ));
            }
        }
        if let Some(pivot) = &self.pivot {
            if !pivot.x.is_finite()
                || !(0.0..=1.0).contains(&pivot.x)
                || !pivot.y.is_finite()
                || !(0.0..=1.0).contains(&pivot.y)
            {
                return Err(format!(
                    "NodeAnimation pivot ({}, {}) must be finite and within [0.0, 1.0]",
                    pivot.x, pivot.y
                ));
            }
        }
        for (prop_name, timeline) in &self.timelines {
            for keyframe in &timeline.keyframes {
                if !keyframe.fraction.is_finite() || !(0.0..=1.0).contains(&keyframe.fraction) {
                    return Err(format!(
                        "NodeAnimation keyframe fraction {} for property '{}' is out of range [0.0, 1.0]",
                        keyframe.fraction, prop_name
                    ));
                }
            }
        }
        Ok(())
    }
}

impl AnimationSpec {
    /// Validates easings and custom keyframe timelines in this specification.
    pub fn validate(&self) -> Result<(), String> {
        if let Some(smooth) = &self.animation.smooth {
            validate_easing(&smooth.easing, "SmoothAnimation")?;
        }
        for (prop_name, timeline) in self.timelines.iter().chain(self.custom_keyframe_data.iter()) {
            validate_easing(&timeline.target_easing, prop_name)?;
            for keyframe in &timeline.keyframes {
                if !keyframe.fraction.is_finite() || !(0.0..=1.0).contains(&keyframe.fraction) {
                    return Err(format!(
                        "Keyframe fraction {} for property '{}' is out of range [0.0, 1.0]",
                        keyframe.fraction, prop_name
                    ));
                }
                validate_easing(&keyframe.easing, prop_name)?;
            }
        }
        Ok(())
    }
}

impl TransitionSpecJson {
    /// Validates the transition spec fields.
    pub fn validate(&self) -> Result<(), String> {
        let from_is_wild = self.from.is_empty() || self.from == "*";
        let to_is_wild = self.to.is_empty() || self.to == "*";
        if from_is_wild && to_is_wild {
            return Err(
                "TransitionSpec 'from' and 'to' cannot both be wildcards (* -> *)".to_string()
            );
        }
        if let Some(spec) = &self.spec {
            spec.validate()?;
        }
        for (prop_name, timeline) in self.timelines.iter().chain(self.custom_keyframe_data.iter()) {
            validate_easing(&timeline.target_easing, prop_name)?;
            for keyframe in &timeline.keyframes {
                if !keyframe.fraction.is_finite() || !(0.0..=1.0).contains(&keyframe.fraction) {
                    return Err(format!(
                        "Keyframe fraction {} for property '{}' is out of range [0.0, 1.0]",
                        keyframe.fraction, prop_name
                    ));
                }
                validate_easing(&keyframe.easing, prop_name)?;
            }
        }
        Ok(())
    }
}

impl AnimationMatrixJson {
    /// Validates the animation matrix structure and all transition specs.
    pub fn validate(&self) -> Result<(), String> {
        if let Some(default_spec) = &self.default_spec {
            default_spec.validate().map_err(|e| format!("default_spec invalid: {}", e))?;
        }
        for (idx, transition) in self.transitions.iter().enumerate() {
            transition.validate().map_err(|e| format!("Transition [{}] invalid: {}", idx, e))?;
        }
        Ok(())
    }
}

/// This is the top-level structure that the plugin saves to a Figma node.
#[derive(Serialize, Clone, Debug, PartialEq)]
pub enum AnimationOverrideJson {
    /// Use the default animation behavior.
    Default,
    /// Use a custom animation specification.
    Custom(AnimationSpec),
    /// Use a transition matrix specification (Option A).
    Matrix(AnimationMatrixJson),
    /// Disable all animations.
    DisableAnimations,
}

impl Default for AnimationOverrideJson {
    fn default() -> Self {
        AnimationOverrideJson::Default
    }
}

impl AnimationOverrideJson {
    /// Validates the animation override.
    pub fn validate(&self) -> Result<(), String> {
        match self {
            AnimationOverrideJson::Custom(spec) => spec.validate(),
            AnimationOverrideJson::Matrix(matrix) => matrix.validate(),
            _ => Ok(()),
        }
    }
}

impl<'de> Deserialize<'de> for AnimationOverrideJson {
    fn deserialize<D>(deserializer: D) -> Result<Self, D::Error>
    where
        D: Deserializer<'de>,
    {
        // Tmp structure to deserialize the format from the API and handle cases hard to describe
        // with serde attributes.
        #[derive(Deserialize)]
        struct Tmp {
            #[serde(rename = "override", default)]
            override_type: String,
            spec: Option<AnimationSpec>,
            #[serde(rename = "customKeyframeData", default)]
            custom_keyframe_data_raw: std::collections::HashMap<String, CustomTimelineRaw>,
            #[serde(rename = "timelines", default)]
            timelines_raw: std::collections::HashMap<String, CustomTimelineRaw>,
            default_spec: Option<AnimationSpec>,
            transitions: Option<Vec<TransitionSpecJson>>,
        }

        let tmp = Tmp::deserialize(deserializer)?;
        let mut custom_keyframe_data = std::collections::HashMap::new();
        for (k, v) in tmp.custom_keyframe_data_raw.into_iter().chain(tmp.timelines_raw.into_iter())
        {
            if let Some(ct) = v.into_timeline() {
                custom_keyframe_data.insert(k, ct);
            }
        }

        if tmp.transitions.is_some() || tmp.default_spec.is_some() {
            let matrix = AnimationMatrixJson {
                default_spec: tmp.default_spec,
                transitions: tmp.transitions.unwrap_or_default(),
                custom_keyframe_data: custom_keyframe_data.clone(),
                timelines: custom_keyframe_data,
            };
            Ok(AnimationOverrideJson::Matrix(matrix))
        } else if tmp.override_type == "Custom"
            || (tmp.override_type.is_empty() && tmp.spec.is_some())
        {
            if let Some(mut spec) = tmp.spec {
                spec.custom_keyframe_data = custom_keyframe_data;
                Ok(AnimationOverrideJson::Custom(spec))
            } else {
                Err(de::Error::missing_field("spec"))
            }
        } else if tmp.override_type == "None" {
            Ok(AnimationOverrideJson::DisableAnimations)
        } else {
            Ok(AnimationOverrideJson::Default)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_deserialize_custom() {
        let json = r#"{
            "override": "Custom",
            "spec": {
                "initial_delay": { "secs": 0, "nanos": 0 },
                "animation": {
                    "Smooth": {
                        "duration": { "secs": 0, "nanos": 1000000000 },
                        "repeat_type": "NoRepeat",
                        "easing": "Linear"
                    }
                },
                "interrupt_type": "Complete"
            }
        }"#;
        let spec: AnimationOverrideJson = serde_json::from_str(json).unwrap();
        if let AnimationOverrideJson::Custom(custom_spec) = spec {
            assert_eq!(custom_spec.interrupt_type, Some(StopType::Complete));
        } else {
            panic!("Wrong spec type, expected Custom");
        }
    }

    #[test]
    fn test_deserialize_keyframe_custom() {
        let json = r#"{"override":"Custom","spec":{"initial_delay":{"secs":0,"nanos":0},"animation":{"KeyFrame":{"steps":[{"value":0,"duration":{"secs":0,"nanos":100000000}},{"value":0.5,"duration":{"secs":0,"nanos":110000000}},{"value":1,"duration":{"secs":0,"nanos":120000000}}],"repeat_type":"NoRepeat"}},"interrupt_type":null}}"#;
        let spec: AnimationOverrideJson = serde_json::from_str(json).unwrap();
        if let AnimationOverrideJson::Custom(custom_spec) = spec {
            assert_eq!(custom_spec.interrupt_type, None);
            if let Some(key_frame_animation) = custom_spec.animation.key_frame {
                assert_eq!(key_frame_animation.steps.len(), 3);
                assert_eq!(key_frame_animation.steps[1].value, 0.5);
            } else {
                panic!("Wrong animation type, expected KeyFrame");
            }
        } else {
            panic!("Wrong spec type, expected Custom");
        }
    }

    #[test]
    fn test_deserialize_custom_with_keyframe_data() {
        let json = r#"{
            "override": "Custom",
            "spec": {
                "initial_delay": { "secs": 0, "nanos": 0 },
                "animation": {
                    "Smooth": {
                        "duration": { "secs": 0, "nanos": 1000000000 },
                        "repeat_type": "NoRepeat",
                        "easing": "Linear"
                    }
                },
                "interrupt_type": "Complete"
            },
            "customKeyframeData": {
                "Right-x": {
                    "target_easing": "Linear",
                    "keyframes": [
                        { "fraction": 0.275, "value_json": "123", "easing": "Linear" }
                    ]
                }
            }
        }"#;
        let spec: AnimationOverrideJson = serde_json::from_str(json).unwrap();
        if let AnimationOverrideJson::Custom(custom_spec) = spec {
            assert_eq!(custom_spec.interrupt_type, Some(StopType::Complete));
            assert_eq!(custom_spec.custom_keyframe_data.len(), 1);
            assert_eq!(
                custom_spec.custom_keyframe_data.get("Right-x").unwrap().keyframes[0].fraction,
                0.275
            );
        } else {
            panic!("Wrong spec type, expected Custom");
        }
    }

    #[test]
    fn test_deserialize_none() {
        let json = r#"{"override":"None","disable":true}"#;
        let spec: AnimationOverrideJson = serde_json::from_str(json).unwrap();
        assert!(matches!(spec, AnimationOverrideJson::DisableAnimations));
    }

    #[test]
    fn test_deserialize_default_no_disable() {
        let json = r#"{"override":"Default"}"#;
        let spec: AnimationOverrideJson = serde_json::from_str(json).unwrap();
        assert!(matches!(spec, AnimationOverrideJson::Default));
    }

    #[test]
    fn test_deserialize_default_empty() {
        let json = r#"{}"#;
        let spec: AnimationOverrideJson = serde_json::from_str(json).unwrap();
        assert!(matches!(spec, AnimationOverrideJson::Default));
    }

    #[test]
    fn test_parse_squoosh_json() {
        let json_str = r#"{
            "spec": {
                "initial_delay": { "secs": 0, "nanos": 0 },
                "animation": {
                    "Smooth": {
                        "duration": { "secs": 0, "nanos": 1000000000 },
                        "repeat_type": "NoRepeat",
                        "easing": "Linear"
                    }
                },
                "interrupt_type": "None"
            },
            "customKeyframeData": {
                "Right-x": {
                    "target_easing": "Linear",
                    "keyframes": []
                }
            }
        }"#;
        let anim = serde_json::from_str::<AnimationOverrideJson>(json_str);
        assert!(anim.is_ok(), "Failed to parse JSON: {:?}", anim.err());
        println!("Successfully parsed: {:?}", anim.unwrap());
    }

    #[test]
    fn test_deserialize_animation_matrix() {
        let json_str = r#"{
            "default_spec": {
                "initial_delay": { "secs": 0, "nanos": 0 },
                "animation": {
                    "Smooth": {
                        "duration": { "secs": 0, "nanos": 300000000 },
                        "repeat_type": "NoRepeat",
                        "easing": "Linear"
                    }
                },
                "interrupt_type": "None"
            },
            "transitions": [
                {
                    "from": "VariantA",
                    "to": "VariantB",
                    "name": "Default",
                    "spec": {
                        "initial_delay": { "secs": 0, "nanos": 0 },
                        "animation": {
                            "Smooth": {
                                "duration": { "secs": 0, "nanos": 500000000 },
                                "repeat_type": "NoRepeat",
                                "easing": "EaseInOut"
                            }
                        },
                        "interrupt_type": "None"
                    },
                    "timelines": {
                        "PRNDState-x": {
                            "target_easing": "Linear",
                            "keyframes": [
                                { "fraction": 0.5, "value_json": 100.0, "easing": "EaseIn" }
                            ]
                        }
                    }
                },
                {
                    "from": "*",
                    "to": "VariantB",
                    "name": "AlertPop",
                    "timelines": {}
                }
            ]
        }"#;
        let anim = serde_json::from_str::<AnimationOverrideJson>(json_str);
        assert!(anim.is_ok(), "Failed to parse Option A matrix JSON: {:?}", anim.err());
        let anim_val = anim.unwrap();
        assert!(anim_val.validate().is_ok(), "Validation failed: {:?}", anim_val.validate());
        if let AnimationOverrideJson::Matrix(matrix) = anim_val {
            assert!(matrix.default_spec.is_some());
            assert_eq!(matrix.transitions.len(), 2);
            assert_eq!(matrix.transitions[0].from, "VariantA");
            assert_eq!(matrix.transitions[0].to, "VariantB");
            assert_eq!(matrix.transitions[0].name, "Default");
            assert_eq!(matrix.transitions[1].from, "*");
            assert_eq!(matrix.transitions[1].name, "AlertPop");
        } else {
            panic!("Expected AnimationOverrideJson::Matrix");
        }
    }

    #[test]
    fn test_validate_invalid_transition() {
        let invalid_transition = TransitionSpecJson {
            from: "".to_string(),
            to: "".to_string(),
            name: "Invalid".to_string(),
            ..Default::default()
        };
        assert!(invalid_transition.validate().is_err());

        let invalid_wildcard_transition = TransitionSpecJson {
            from: "*".to_string(),
            to: "*".to_string(),
            name: "InvalidWildcard".to_string(),
            ..Default::default()
        };
        assert!(invalid_wildcard_transition.validate().is_err());

        let mut valid_transition = TransitionSpecJson {
            from: "A".to_string(),
            to: "B".to_string(),
            name: "Valid".to_string(),
            ..Default::default()
        };
        assert!(valid_transition.validate().is_ok());

        let timeline = CustomTimeline {
            target_easing: Easing::String("Linear".to_string()),
            keyframes: vec![CustomKeyframe {
                fraction: 1.5,
                value_json: serde_json::Value::Null,
                easing: Easing::String("Linear".to_string()),
            }],
        };
        valid_transition.timelines.insert("Prop".to_string(), timeline);
        assert!(valid_transition.validate().is_err());
    }

    #[test]
    fn test_validate_animation_matrix() {
        let matrix = AnimationMatrixJson {
            default_spec: None,
            transitions: vec![TransitionSpecJson {
                from: "".to_string(),
                to: "".to_string(),
                name: "Invalid".to_string(),
                ..Default::default()
            }],
            ..Default::default()
        };
        let err = matrix.validate().unwrap_err();
        assert!(err.contains("Transition [0] invalid:"));
    }

    #[test]
    fn test_validate_animation_override() {
        let default_override = AnimationOverrideJson::Default;
        assert!(default_override.validate().is_ok());

        let custom_override = AnimationOverrideJson::Custom(AnimationSpec::default());
        assert!(custom_override.validate().is_ok());

        let disable_override = AnimationOverrideJson::DisableAnimations;
        assert!(disable_override.validate().is_ok());

        let invalid_matrix = AnimationOverrideJson::Matrix(AnimationMatrixJson {
            default_spec: None,
            transitions: vec![TransitionSpecJson {
                from: "".to_string(),
                to: "".to_string(),
                name: "Invalid".to_string(),
                ..Default::default()
            }],
            ..Default::default()
        });
        assert!(invalid_matrix.validate().is_err());
    }

    #[test]
    fn test_validate_transition_invalid_keyframe_fraction() {
        let mut timelines = std::collections::HashMap::new();
        timelines.insert(
            "Prop".to_string(),
            CustomTimeline {
                target_easing: Easing::String("Linear".to_string()),
                keyframes: vec![CustomKeyframe {
                    fraction: 1.5,
                    value_json: serde_json::Value::Null,
                    easing: Easing::String("Linear".to_string()),
                }],
            },
        );
        let invalid_transition = TransitionSpecJson {
            from: "A".to_string(),
            to: "B".to_string(),
            name: "Test".to_string(),
            spec: None,
            timelines,
            ..Default::default()
        };
        assert!(invalid_transition.validate().is_err());

        let mut timelines_neg = std::collections::HashMap::new();
        timelines_neg.insert(
            "Prop".to_string(),
            CustomTimeline {
                target_easing: Easing::String("Linear".to_string()),
                keyframes: vec![CustomKeyframe {
                    fraction: -0.1,
                    value_json: serde_json::Value::Null,
                    easing: Easing::String("Linear".to_string()),
                }],
            },
        );
        let invalid_transition_neg = TransitionSpecJson {
            from: "A".to_string(),
            to: "B".to_string(),
            name: "Test".to_string(),
            spec: None,
            timelines: timelines_neg,
            ..Default::default()
        };
        assert!(invalid_transition_neg.validate().is_err());
    }

    #[test]
    fn test_validate_transition_valid() {
        let mut timelines = std::collections::HashMap::new();
        timelines.insert(
            "Prop".to_string(),
            CustomTimeline {
                target_easing: Easing::String("Linear".to_string()),
                keyframes: vec![CustomKeyframe {
                    fraction: 1.0,
                    value_json: serde_json::Value::Null,
                    easing: Easing::String("Linear".to_string()),
                }],
            },
        );
        let valid_transition = TransitionSpecJson {
            from: "A".to_string(),
            to: "B".to_string(),
            name: "Test".to_string(),
            spec: None,
            timelines,
            ..Default::default()
        };
        assert!(valid_transition.validate().is_ok());
    }

    #[test]
    fn test_validate_matrix_invalid_transition() {
        let matrix = AnimationMatrixJson {
            default_spec: None,
            transitions: vec![TransitionSpecJson {
                from: "".to_string(),
                to: "".to_string(),
                name: "Invalid".to_string(),
                ..Default::default()
            }],
            ..Default::default()
        };
        assert!(matrix.validate().is_err());
    }

    #[test]
    fn test_validate_matrix_valid() {
        let matrix = AnimationMatrixJson {
            default_spec: None,
            transitions: vec![TransitionSpecJson {
                from: "A".to_string(),
                to: "B".to_string(),
                name: "Valid".to_string(),
                ..Default::default()
            }],
            ..Default::default()
        };
        assert!(matrix.validate().is_ok());
    }

    #[test]
    fn test_validate_animation_override_extended() {
        let invalid_matrix = AnimationOverrideJson::Matrix(AnimationMatrixJson {
            default_spec: None,
            transitions: vec![TransitionSpecJson {
                from: "".to_string(),
                to: "".to_string(),
                name: "Invalid".to_string(),
                ..Default::default()
            }],
            ..Default::default()
        });
        assert!(invalid_matrix.validate().is_err());

        let valid_matrix = AnimationOverrideJson::Matrix(AnimationMatrixJson {
            default_spec: None,
            transitions: vec![TransitionSpecJson {
                from: "A".to_string(),
                to: "B".to_string(),
                name: "Valid".to_string(),
                ..Default::default()
            }],
            ..Default::default()
        });
        assert!(valid_matrix.validate().is_ok());

        assert!(AnimationOverrideJson::Default.validate().is_ok());
        assert!(AnimationOverrideJson::DisableAnimations.validate().is_ok());
        assert!(AnimationOverrideJson::Custom(AnimationSpec::default()).validate().is_ok());
    }

    #[test]
    fn test_deserialize_matrix_default_animation_name() {
        let json_str = r#"{
            "transitions": [
                {
                    "from": "A",
                    "to": "B"
                }
            ]
        }"#;
        let anim = serde_json::from_str::<AnimationOverrideJson>(json_str).unwrap();
        if let AnimationOverrideJson::Matrix(matrix) = anim {
            assert_eq!(matrix.transitions[0].name, "Default");
        } else {
            unreachable!("Expected Matrix");
        }
    }

    #[test]
    fn test_deserialize_matrix_missing_transitions_field() {
        let json_str = r#"{
            "default_spec": {
                "initial_delay": { "secs": 0, "nanos": 0 },
                "animation": {
                    "Smooth": {
                        "duration": { "secs": 0, "nanos": 300000000 },
                        "repeat_type": "NoRepeat",
                        "easing": "Linear"
                    }
                },
                "interrupt_type": "None"
            }
        }"#;
        let anim = serde_json::from_str::<AnimationOverrideJson>(json_str).unwrap();
        if let AnimationOverrideJson::Matrix(matrix) = anim {
            assert_eq!(matrix.transitions.len(), 0);
            assert!(matrix.default_spec.is_some());
        } else {
            unreachable!("Expected Matrix");
        }
    }

    #[test]
    fn test_animation_override_json_default() {
        let def = AnimationOverrideJson::default();
        assert!(matches!(def, AnimationOverrideJson::Default));
    }

    #[test]
    fn test_deserialize_matrix_custom_keyframe_data_stringified() {
        let json_str = r##"{
            "transitions": [
                {
                    "from": "#driving/shift-state=N",
                    "to": "#driving/shift-state=D",
                    "name": "SportMode",
                    "spec": {
                        "initial_delay": { "secs": 0, "nanos": 0 },
                        "animation": {
                            "Smooth": {
                                "duration": { "secs": 1, "nanos": 500000000 },
                                "repeat_type": "NoRepeat",
                                "easing": "EaseOut"
                            }
                        },
                        "interrupt_type": "None"
                    },
                    "customKeyframeData": {
                        "D-opacity": "{\"targetEasing\": \"EaseOut\", \"keyframes\": [{\"fraction\": 0.2, \"value\": 0.0, \"easing\": \"EaseIn\"}, {\"fraction\": 1.0, \"value\": 1.0, \"easing\": \"EaseOut\"}]}"
                    }
                }
            ]
        }"##;
        let anim = serde_json::from_str::<AnimationOverrideJson>(json_str).unwrap();
        if let AnimationOverrideJson::Matrix(matrix) = anim {
            assert_eq!(matrix.transitions.len(), 1);
            let t = &matrix.transitions[0];
            assert_eq!(t.name, "SportMode");
            assert!(
                t.custom_keyframe_data.contains_key("D-opacity"),
                "Expected D-opacity in custom_keyframe_data map"
            );
            let timeline = &t.custom_keyframe_data["D-opacity"];
            assert_eq!(timeline.keyframes.len(), 2);
            assert_eq!(timeline.keyframes[0].fraction, 0.2);
        } else {
            unreachable!("Expected Matrix");
        }
    }

    #[test]
    fn test_validate_spring_params_and_bounce_conversion() {
        assert!(validate_spring_params(1.0, 100.0, 15.0, 0.0, "test").is_ok());
        assert!(validate_spring_params(0.0, 100.0, 15.0, 0.0, "test").is_err());
        assert!(validate_spring_params(1.0, 0.0, 15.0, 0.0, "test").is_err());
        assert!(validate_spring_params(1.0, 100.0, 1e-4, 0.0, "test").is_err());
        assert!(validate_spring_params(1.0, 100.0, 0.0, 0.0, "test").is_err());
        assert!(validate_spring_params(1.0, 100.0, 15.0, f32::NAN, "test").is_err());

        let bounce_spring =
            SpringCurveJson { bounce: Some(0.25), duration_secs: Some(0.5), ..Default::default() };
        let (m, k, c, v0) = bounce_spring.resolve_and_validate("bounce").unwrap();
        assert_eq!(m, 1.0);
        assert!(k > 100.0);
        assert!(c > MIN_IMPORT_SPRING_DAMPING);
        assert_eq!(v0, 0.0);

        let bad_bounce =
            SpringCurveJson { bounce: Some(1.0), duration_secs: Some(0.5), ..Default::default() };
        assert!(bad_bounce.resolve_and_validate("bad_bounce").is_err());

        let bad_duration =
            SpringCurveJson { bounce: Some(0.2), duration_secs: Some(0.0), ..Default::default() };
        assert!(bad_duration.resolve_and_validate("bad_dur").is_err());
    }

    #[test]
    fn test_deserialize_and_validate_node_animation_with_spring_hold_direction() {
        let json_str = r#"{
            "duration": { "secs": 1, "nanos": 500000000 },
            "initial_delay": { "secs": 0, "nanos": 250000000 },
            "repeat_type": "LoopForever",
            "direction": "Alternate",
            "trigger": "OnVisible",
            "pivot": { "x": 0.5, "y": 0.5 },
            "source_hash": "fnv1a64:v1:0123456789abcdef",
            "source_file_version": "42",
            "timelines": {
                "translateX": {
                    "targetEasing": "Hold",
                    "keyframes": [
                        { "fraction": 0.0, "value": -20.0, "easing": "Linear" },
                        {
                            "fraction": 1.0,
                            "value": 120.0,
                            "easing": { "Spring": { "mass": 1.0, "stiffness": 240.0, "damping": 18.0 } }
                        }
                    ]
                }
            }
        }"#;
        let anim: NodeAnimationJson = serde_json::from_str(json_str).unwrap();
        assert!(anim.validate().is_ok());
        assert_eq!(anim.repeat_type, RepeatType::String("LoopForever".to_string()));
        assert_eq!(anim.direction, PlaybackDirectionJson::Alternate);
        assert_eq!(anim.trigger, AnimationTriggerJson::OnVisible);
        assert_eq!(anim.pivot, Some(NodePivotJson { x: 0.5, y: 0.5 }));
        assert_eq!(anim.source_hash.as_deref(), Some("fnv1a64:v1:0123456789abcdef"));
        assert_eq!(anim.source_file_version.as_deref(), Some("42"));
        let tl = &anim.timelines["translateX"];
        assert_eq!(tl.target_easing, Easing::String("Hold".to_string()));
        assert!(matches!(tl.keyframes[1].easing, Easing::Spring { .. }));

        // Validation catches zero duration, out-of-range keyframe fraction, and undamped springs.
        let mut invalid = anim.clone();
        invalid.duration = Duration { secs: 0, nanos: 0.0 };
        assert!(invalid.validate().is_err());

        let mut invalid_frac = anim;
        invalid_frac.timelines.get_mut("translateX").unwrap().keyframes[1].fraction = 1.2;
        assert!(invalid_frac.validate().is_err());
    }
}
