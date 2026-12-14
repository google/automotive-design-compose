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

use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap};
use std::sync::Arc;
use std::time::Duration;

/// Canonical cross-language animation parity vectors bundled directly into `dc_squoosh_animation`
/// so Rust, HAR, and Kotlin tests verify against the exact same reference file without drift.
pub const PARITY_VECTORS_JSON: &str = include_str!("../test_vectors/animation_parity_vectors.json");

/// Lower bound in seconds for damped spring effective settling windows.
pub const MIN_SPRING_WINDOW_SECS: f64 = 0.05;
/// Upper bound in seconds for spring effective settling windows.
pub const MAX_SPRING_WINDOW_SECS: f64 = 10.0;
/// Decay-rate threshold below which an underdamped spring is treated as near-undamped and
/// evaluated over a single quarter-period `FRAC_PI_2 / w0` (bypassing `MIN_SPRING_WINDOW_SECS`).
pub const NEAR_UNDAMPED_GAMMA_THRESHOLD: f64 = 1e-4;

// --- High Level Runtime Types ---

/// Supported easing functions for interpolation.
#[derive(Debug, Clone, PartialEq, Copy, Serialize, Deserialize, Default)]
pub enum Easing {
    #[default]
    Inherit,
    Linear,
    Instant,
    EaseIn,
    EaseOut,
    EaseInOut,
    EaseInCubic,
    EaseOutCubic,
    EaseInOutCubic,
    CubicBezier(f32, f32, f32, f32),
    /// Step easing holding the start keyframe value until the segment boundary (on reverse
    /// cycles, holds the higher-fraction keyframe value until the lower boundary).
    Hold,
    /// Closed-form damped harmonic oscillator spring curve.
    Spring {
        mass: f32,
        stiffness: f32,
        damping: f32,
        initial_velocity: f32,
    },
}

/// Evaluates a damped harmonic oscillator spring moving from `0.0` to `1.0` at time `t_secs`.
///
/// Uses `f64` intermediates and rationalized overdamped roots (`gamma = w0 / (zeta + sqrt((zeta - 1)(zeta + 1)))`)
/// to prevent catastrophic cancellation even for extreme damping ratios (`zeta >= 4096`).
pub fn evaluate_spring_at_seconds(
    mass: f32,
    stiffness: f32,
    damping: f32,
    initial_velocity: f32,
    t_secs: f32,
) -> f32 {
    if !mass.is_finite()
        || !stiffness.is_finite()
        || !damping.is_finite()
        || !initial_velocity.is_finite()
        || !t_secs.is_finite()
        || mass <= 0.0
        || stiffness <= 0.0
        || damping < 0.0
    {
        return 1.0;
    }
    if t_secs <= 0.0 {
        return 0.0;
    }

    let m = mass as f64;
    let k = stiffness as f64;
    let c = damping as f64;
    let v0 = initial_velocity as f64;
    let t = t_secs as f64;

    let w0 = (k / m).sqrt();
    let zeta = c / (2.0 * (k * m).sqrt());

    let x = if zeta < 1.0 - 1e-5 {
        let wd = w0 * (1.0 - zeta * zeta).max(1e-12).sqrt();
        let b = (zeta * w0 - v0) / wd;
        (-zeta * w0 * t).exp() * ((wd * t).cos() + b * (wd * t).sin())
    } else if (zeta - 1.0).abs() <= 1e-5 {
        (-w0 * t).exp() * (1.0 + (w0 - v0) * t)
    } else {
        let sqrt_term = ((zeta - 1.0) * (zeta + 1.0)).max(1e-12).sqrt();
        let s = w0 * sqrt_term;
        let gamma = w0 / (zeta + sqrt_term);
        let r1 = -gamma;
        let r2 = -(zeta * w0 + s);
        let c1 = (zeta * w0 + s - v0) / (2.0 * s);
        let c2 = (v0 - gamma) / (2.0 * s);
        c1 * (r1 * t).exp() + c2 * (r2 * t).exp()
    };

    let displacement = 1.0 - x;
    if displacement.is_finite() {
        displacement as f32
    } else {
        1.0
    }
}

/// Computes the effective settling window in seconds so normalized `t in [0, 1]` captures the
/// spring response curve without truncation snaps:
/// - Underdamped (`gamma > 1e-4`): `8.5 / gamma` (`exp(-8.5) ≈ 0.02%`), clamped to `[0.05, 10.0]`
/// - Near-undamped (`gamma <= 1e-4`): quarter-period `FRAC_PI_2 / w0` bypassing `MIN_SPRING_WINDOW_SECS`
///   and clamped only to `MAX_SPRING_WINDOW_SECS` so stiff undamped springs cut cleanly at first crossing
/// - Critically damped: `10.5 / w0`, clamped to `[0.05, 10.0]`
/// - Overdamped: rationalized `gamma = w0 / (zeta + sqrt((zeta - 1)(zeta + 1)))`; `8.5 / gamma`
///   clamped to `[0.05, 10.0]` (or `MAX_SPRING_WINDOW_SECS` when `gamma <= 1e-4`)
pub fn spring_effective_window_secs(mass: f32, stiffness: f32, damping: f32) -> f32 {
    if !mass.is_finite()
        || !stiffness.is_finite()
        || !damping.is_finite()
        || mass <= 0.0
        || stiffness <= 0.0
        || damping < 0.0
    {
        return 1.0;
    }

    let m = mass as f64;
    let k = stiffness as f64;
    let c = damping as f64;
    let w0 = (k / m).sqrt();
    let zeta = c / (2.0 * (k * m).sqrt());

    let window = if zeta < 1.0 - 1e-5 {
        let gamma = zeta * w0;
        if gamma > NEAR_UNDAMPED_GAMMA_THRESHOLD {
            (8.5 / gamma).clamp(MIN_SPRING_WINDOW_SECS, MAX_SPRING_WINDOW_SECS)
        } else {
            (std::f64::consts::FRAC_PI_2 / w0).min(MAX_SPRING_WINDOW_SECS)
        }
    } else if (zeta - 1.0).abs() <= 1e-5 {
        (10.5 / w0).clamp(MIN_SPRING_WINDOW_SECS, MAX_SPRING_WINDOW_SECS)
    } else {
        let sqrt_term = ((zeta - 1.0) * (zeta + 1.0)).max(0.0).sqrt();
        let gamma = w0 / (zeta + sqrt_term);
        if gamma > NEAR_UNDAMPED_GAMMA_THRESHOLD {
            (8.5 / gamma).clamp(MIN_SPRING_WINDOW_SECS, MAX_SPRING_WINDOW_SECS)
        } else {
            MAX_SPRING_WINDOW_SECS
        }
    };

    window as f32
}

impl Easing {
    pub fn apply(&self, t: f32) -> f32 {
        match self {
            Easing::Inherit => t,
            Easing::Linear => t,
            Easing::CubicBezier(x1, y1, x2, y2) => {
                // Parametric cubic Bezier (x(u), y(u)) solved for u via f64 binary search.
                let x_target = t as f64;
                if x_target <= 0.0 {
                    return 0.0;
                }
                if x_target >= 1.0 {
                    return 1.0;
                }

                let bx1 = *x1 as f64;
                let by1 = *y1 as f64;
                let bx2 = *x2 as f64;
                let by2 = *y2 as f64;

                let mut low = 0.0_f64;
                let mut high = 1.0_f64;
                let mut u = x_target;

                for _ in 0..24 {
                    let inv = 1.0 - u;
                    let x = 3.0 * inv * inv * u * bx1 + 3.0 * inv * u * u * bx2 + u * u * u;
                    if (x - x_target).abs() < 1e-7 {
                        break;
                    }
                    if x < x_target {
                        low = u;
                    } else {
                        high = u;
                    }
                    u = 0.5 * (low + high);
                }

                let inv = 1.0 - u;
                (3.0 * inv * inv * u * by1 + 3.0 * inv * u * u * by2 + u * u * u) as f32
            }
            Easing::Instant | Easing::Hold => {
                if t >= 1.0 {
                    1.0
                } else {
                    0.0
                }
            }
            Easing::Spring { mass, stiffness, damping, initial_velocity } => {
                if t <= 0.0 {
                    return 0.0;
                }
                if t >= 1.0 {
                    return 1.0;
                }
                if !mass.is_finite()
                    || !stiffness.is_finite()
                    || !damping.is_finite()
                    || !initial_velocity.is_finite()
                    || *mass <= 0.0
                    || *stiffness <= 0.0
                    || *damping < 0.0
                {
                    return t;
                }
                let window = spring_effective_window_secs(*mass, *stiffness, *damping);
                evaluate_spring_at_seconds(
                    *mass,
                    *stiffness,
                    *damping,
                    *initial_velocity,
                    t * window,
                )
            }
            Easing::EaseIn => t * t,
            Easing::EaseOut => t * (2.0 - t),
            Easing::EaseInOut => {
                if t < 0.5 {
                    2.0 * t * t
                } else {
                    -1.0 + (4.0 - 2.0 * t) * t
                }
            }
            Easing::EaseInCubic => t * t * t,
            Easing::EaseOutCubic => {
                let t = t - 1.0;
                t * t * t + 1.0
            }
            Easing::EaseInOutCubic => {
                if t < 0.5 {
                    4.0 * t * t * t
                } else {
                    let t = t - 1.0;
                    4.0 * t * t * t + 1.0
                }
            }
        }
    }
}

#[derive(Debug, Clone, PartialEq, Copy, Serialize, Deserialize)]
pub struct Rgba {
    pub r: u8,
    pub g: u8,
    pub b: u8,
    pub a: u8,
}

impl Rgba {
    pub fn lerp(&self, other: &Rgba, t: f32) -> Rgba {
        Rgba {
            r: (self.r as f32 + (other.r as f32 - self.r as f32) * t).clamp(0.0, 255.0) as u8,
            g: (self.g as f32 + (other.g as f32 - self.g as f32) * t).clamp(0.0, 255.0) as u8,
            b: (self.b as f32 + (other.b as f32 - self.b as f32) * t).clamp(0.0, 255.0) as u8,
            a: (self.a as f32 + (other.a as f32 - self.a as f32) * t).clamp(0.0, 255.0) as u8,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct GradientStop {
    pub position: f32,
    pub color: Rgba,
}

#[derive(Debug, Clone, PartialEq, Copy, Serialize, Deserialize)]
pub struct ArcData {
    pub starting_angle: f32,
    pub ending_angle: f32,
    pub inner_radius: f32,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub enum KeyframeValue {
    CornerRadii([f32; 4]),
    Scalar(f32),
    Color(Rgba),
    Gradient(Vec<GradientStop>),
    Arc(ArcData),
    None,
}

impl KeyframeValue {
    pub fn interpolate(&self, other: &KeyframeValue, t: f32) -> KeyframeValue {
        match (self, other) {
            (KeyframeValue::Scalar(a), KeyframeValue::Scalar(b)) => {
                KeyframeValue::Scalar(a + (b - a) * t)
            }
            (KeyframeValue::Color(a), KeyframeValue::Color(b)) => {
                KeyframeValue::Color(a.lerp(b, t))
            }
            (KeyframeValue::CornerRadii(a), KeyframeValue::CornerRadii(b)) => {
                KeyframeValue::CornerRadii([
                    a[0] + (b[0] - a[0]) * t,
                    a[1] + (b[1] - a[1]) * t,
                    a[2] + (b[2] - a[2]) * t,
                    a[3] + (b[3] - a[3]) * t,
                ])
            }
            (KeyframeValue::Arc(a), KeyframeValue::Arc(b)) => KeyframeValue::Arc(ArcData {
                starting_angle: a.starting_angle + (b.starting_angle - a.starting_angle) * t,
                ending_angle: a.ending_angle + (b.ending_angle - a.ending_angle) * t,
                inner_radius: a.inner_radius + (b.inner_radius - a.inner_radius) * t,
            }),
            (KeyframeValue::Gradient(a), KeyframeValue::Gradient(b)) => {
                if a.len() != b.len() {
                    // Fallback to the ending gradient in case of mismatch to snap to target value instantly.
                    return KeyframeValue::Gradient(b.clone());
                }
                let stops = a
                    .iter()
                    .zip(b.iter())
                    .map(|(s1, s2)| GradientStop {
                        position: s1.position + (s2.position - s1.position) * t,
                        color: s1.color.lerp(&s2.color, t),
                    })
                    .collect();
                KeyframeValue::Gradient(stops)
            }
            _ => self.clone(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ParsedKeyframe {
    pub fraction: f32,
    pub value: KeyframeValue,
    pub easing: Easing,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ParsedTimelineData {
    pub target_easing: Easing,
    pub keyframes: Vec<ParsedKeyframe>,
}

impl ParsedTimelineData {
    /// Resolves the active keyframe segment `(kf1, kf2, eased_t)` for a transition timeline
    /// bounded by `start_value` (0.0) and `end_value` (1.0).
    ///
    /// When `is_reverse` is true, segment boundaries use `(kf1, kf2]` and `Easing::Hold` /
    /// `Easing::Instant` hold the higher-fraction keyframe (`kf2.value`) until `fraction` reaches
    /// `kf1.fraction`.
    pub fn get_keyframe_segment<'a>(
        &'a self,
        start_value: &'a KeyframeValue,
        end_value: &'a KeyframeValue,
        fraction: f32,
        is_reverse: bool,
    ) -> (&'a KeyframeValue, &'a KeyframeValue, f32) {
        if fraction <= 0.0 {
            return (start_value, start_value, 0.0);
        }
        if fraction >= 1.0 {
            return (end_value, end_value, 1.0);
        }

        let mut kf1_fraction = 0.0;
        let mut kf1_value = start_value;
        let mut kf2_fraction = 1.0;
        let mut kf2_value = end_value;
        let mut easing = self.target_easing;

        if let Some(first) = self.keyframes.first() {
            let before_first =
                if is_reverse { fraction <= first.fraction } else { fraction < first.fraction };
            if before_first {
                kf2_fraction = first.fraction;
                kf2_value = &first.value;
                easing = first.easing;
            } else {
                let mut found = false;
                for i in 0..self.keyframes.len() - 1 {
                    let in_seg = if is_reverse {
                        fraction > self.keyframes[i].fraction
                            && fraction <= self.keyframes[i + 1].fraction
                    } else {
                        fraction >= self.keyframes[i].fraction
                            && fraction < self.keyframes[i + 1].fraction
                    };
                    if in_seg {
                        kf1_fraction = self.keyframes[i].fraction;
                        kf1_value = &self.keyframes[i].value;
                        kf2_fraction = self.keyframes[i + 1].fraction;
                        kf2_value = &self.keyframes[i + 1].value;
                        easing = self.keyframes[i + 1].easing;
                        found = true;
                        break;
                    }
                }

                if !found {
                    let last = self.keyframes.last().unwrap();
                    kf1_fraction = last.fraction;
                    kf1_value = &last.value;
                    kf2_fraction = 1.0;
                    kf2_value = end_value;
                    easing = self.target_easing;
                }
            }
        }

        let effective_easing = if easing == Easing::Inherit { self.target_easing } else { easing };

        if matches!(effective_easing, Easing::Instant | Easing::Hold) {
            if is_reverse {
                if fraction > kf1_fraction {
                    return (kf2_value, kf2_value, 1.0);
                } else {
                    return (kf1_value, kf1_value, 0.0);
                }
            } else if fraction < kf2_fraction {
                return (kf1_value, kf1_value, 0.0);
            } else {
                return (kf2_value, kf2_value, 1.0);
            }
        }

        let duration = kf2_fraction - kf1_fraction;
        if duration <= 0.00001 {
            return if is_reverse {
                (kf1_value, kf1_value, 0.0)
            } else {
                (kf2_value, kf2_value, 1.0)
            };
        }

        let t = ((fraction - kf1_fraction) / duration).clamp(0.0, 1.0);
        let eased_t = effective_easing.apply(t);

        (kf1_value, kf2_value, eased_t)
    }

    pub fn interpolate_with_direction(
        &self,
        start_value: &KeyframeValue,
        end_value: &KeyframeValue,
        fraction: f32,
        is_reverse: bool,
    ) -> KeyframeValue {
        let (kf1, kf2, t) = self.get_keyframe_segment(start_value, end_value, fraction, is_reverse);
        kf1.interpolate(kf2, t)
    }

    pub fn interpolate(
        &self,
        start_value: &KeyframeValue,
        end_value: &KeyframeValue,
        fraction: f32,
    ) -> KeyframeValue {
        self.interpolate_with_direction(start_value, end_value, fraction, false)
    }

    /// Evaluates a node-attached keyframe timeline at normalized `fraction` (`0.0..=1.0`).
    ///
    /// Values at or before the first keyframe hold the first keyframe's value, and values at or
    /// after the last keyframe hold the last keyframe's value. When `is_reverse` is true, step
    /// easings (`Hold` / `Instant`) use boundary `f > kf1 && f <= kf2` and hold `kf2.value`.
    pub fn evaluate_at(
        &self,
        base_value: &KeyframeValue,
        fraction: f32,
        is_reverse: bool,
    ) -> KeyframeValue {
        if self.keyframes.is_empty() {
            return base_value.clone();
        }
        let f = fraction.clamp(0.0, 1.0);
        let first = &self.keyframes[0];
        if f <= first.fraction {
            return first.value.clone();
        }
        let last = self.keyframes.last().unwrap();
        if f >= last.fraction {
            return last.value.clone();
        }

        for i in 0..self.keyframes.len() - 1 {
            let kf1 = &self.keyframes[i];
            let kf2 = &self.keyframes[i + 1];
            let in_segment = if is_reverse {
                f > kf1.fraction && f <= kf2.fraction
            } else {
                f >= kf1.fraction && f < kf2.fraction
            };
            if in_segment {
                let effective_easing =
                    if kf2.easing == Easing::Inherit { self.target_easing } else { kf2.easing };
                if matches!(effective_easing, Easing::Instant | Easing::Hold) {
                    return if is_reverse { kf2.value.clone() } else { kf1.value.clone() };
                }
                let span = kf2.fraction - kf1.fraction;
                if span <= 0.00001 {
                    return if is_reverse { kf1.value.clone() } else { kf2.value.clone() };
                }
                let t = ((f - kf1.fraction) / span).clamp(0.0, 1.0);
                let eased_t = effective_easing.apply(t);
                return kf1.value.interpolate(&kf2.value, eased_t);
            }
        }

        last.value.clone()
    }
}

// --- Property Lookup ---

#[derive(Clone, Debug, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum AnimatableProperty {
    Opacity,
    X,
    Y,
    TranslateX,
    TranslateY,
    Width,
    Height,
    CornerRadius,
    TopLeftRadius,
    TopRightRadius,
    BottomLeftRadius,
    BottomRightRadius,
    FillSolid(usize),
    FillGradient(usize),
    StrokeSolid(usize),
    StrokeGradient(usize),
    StrokeWeight,
    ArcData,
    Rotation,
    ScaleX,
    ScaleY,
    Other(String),
}

impl AnimatableProperty {
    /// Returns the canonical protobuf wire key documented on `NodeAnimation.timelines`.
    pub fn canonical_key(&self) -> String {
        match self {
            AnimatableProperty::Opacity => "Opacity".to_string(),
            AnimatableProperty::X => "X".to_string(),
            AnimatableProperty::Y => "Y".to_string(),
            AnimatableProperty::TranslateX => "TranslateX".to_string(),
            AnimatableProperty::TranslateY => "TranslateY".to_string(),
            AnimatableProperty::Width => "Width".to_string(),
            AnimatableProperty::Height => "Height".to_string(),
            AnimatableProperty::CornerRadius => "CornerRadius".to_string(),
            AnimatableProperty::TopLeftRadius => "TopLeftRadius".to_string(),
            AnimatableProperty::TopRightRadius => "TopRightRadius".to_string(),
            AnimatableProperty::BottomLeftRadius => "BottomLeftRadius".to_string(),
            AnimatableProperty::BottomRightRadius => "BottomRightRadius".to_string(),
            AnimatableProperty::ArcData => "ArcData".to_string(),
            AnimatableProperty::StrokeWeight => "StrokeWeight".to_string(),
            AnimatableProperty::Rotation => "Rotation".to_string(),
            AnimatableProperty::ScaleX => "ScaleX".to_string(),
            AnimatableProperty::ScaleY => "ScaleY".to_string(),
            AnimatableProperty::FillSolid(idx) => format!("FillSolid:{idx}"),
            AnimatableProperty::FillGradient(idx) => format!("FillGradient:{idx}"),
            AnimatableProperty::StrokeSolid(idx) => format!("StrokeSolid:{idx}"),
            AnimatableProperty::StrokeGradient(idx) => format!("StrokeGradient:{idx}"),
            AnimatableProperty::Other(s) => s.clone(),
        }
    }
}

impl std::str::FromStr for AnimatableProperty {
    type Err = std::convert::Infallible;

    fn from_str(s: &str) -> Result<Self, Self::Err> {
        match s {
            "opacity" | "Opacity" => Ok(AnimatableProperty::Opacity),
            "x" | "X" => Ok(AnimatableProperty::X),
            "y" | "Y" => Ok(AnimatableProperty::Y),
            "translateX" | "TranslateX" => Ok(AnimatableProperty::TranslateX),
            "translateY" | "TranslateY" => Ok(AnimatableProperty::TranslateY),
            "width" | "Width" => Ok(AnimatableProperty::Width),
            "height" | "Height" => Ok(AnimatableProperty::Height),
            "cornerRadius" | "CornerRadius" => Ok(AnimatableProperty::CornerRadius),
            "topLeftRadius" | "TopLeftRadius" => Ok(AnimatableProperty::TopLeftRadius),
            "topRightRadius" | "TopRightRadius" => Ok(AnimatableProperty::TopRightRadius),
            "bottomLeftRadius" | "BottomLeftRadius" => Ok(AnimatableProperty::BottomLeftRadius),
            "bottomRightRadius" | "BottomRightRadius" => Ok(AnimatableProperty::BottomRightRadius),
            "arcData" | "ArcData" => Ok(AnimatableProperty::ArcData),
            "strokeWeight" | "StrokeWeight" => Ok(AnimatableProperty::StrokeWeight),
            "rotation" | "Rotation" => Ok(AnimatableProperty::Rotation),
            "scaleX" | "ScaleX" => Ok(AnimatableProperty::ScaleX),
            "scaleY" | "ScaleY" => Ok(AnimatableProperty::ScaleY),
            _ => {
                if let Some((prefix, idx_str)) = s.split_once(':') {
                    if let Ok(idx) = idx_str.parse::<usize>() {
                        match prefix {
                            "FillSolid" => return Ok(AnimatableProperty::FillSolid(idx)),
                            "FillGradient" => return Ok(AnimatableProperty::FillGradient(idx)),
                            "StrokeSolid" => return Ok(AnimatableProperty::StrokeSolid(idx)),
                            "StrokeGradient" => return Ok(AnimatableProperty::StrokeGradient(idx)),
                            _ => {}
                        }
                    }
                }
                let parts: Vec<&str> = s.split('.').collect();
                if let [prefix, idx_str, type_str] = parts.as_slice() {
                    if let Ok(idx) = idx_str.parse::<usize>() {
                        match (*prefix, *type_str) {
                            ("fills", "solid") => return Ok(AnimatableProperty::FillSolid(idx)),
                            ("fills", "gradient") => {
                                return Ok(AnimatableProperty::FillGradient(idx))
                            }
                            ("strokes", "solid") => {
                                return Ok(AnimatableProperty::StrokeSolid(idx))
                            }
                            ("strokes", "gradient") => {
                                return Ok(AnimatableProperty::StrokeGradient(idx))
                            }
                            _ => {}
                        }
                    }
                }
                Ok(AnimatableProperty::Other(s.to_string()))
            }
        }
    }
}

#[derive(Clone, Debug, PartialEq, Default)]
pub struct NodeTimelines {
    pub properties: BTreeMap<AnimatableProperty, ParsedTimelineData>,
}

impl NodeTimelines {
    pub fn insert(&mut self, prop: AnimatableProperty, timeline: ParsedTimelineData) {
        self.properties.insert(prop, timeline);
    }

    pub fn get(&self, prop: &AnimatableProperty) -> Option<&ParsedTimelineData> {
        self.properties.get(prop)
    }

    pub fn len(&self) -> usize {
        self.properties.len()
    }

    pub fn is_empty(&self) -> bool {
        self.properties.is_empty()
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct PropertyLookup {
    pub timelines: HashMap<String, Arc<NodeTimelines>>,
}

impl PropertyLookup {
    /// Retrieves all parsed timeline data for a specific node or variant property.
    pub fn get_for_node(&self, node: &str) -> Option<Arc<NodeTimelines>> {
        if let Some(res) = self.timelines.get(node) {
            return Some(res.clone());
        }
        // Multi-property check: check each "Property=Value" assignment cleanly
        for part in node.split(',') {
            let val = part.trim().split_once('=').map(|(_, v)| v.trim()).unwrap_or(part.trim());
            if let Some(res) = self.timelines.get(val) {
                return Some(res.clone());
            }
        }
        None
    }

    /// Retrieves the parsed timeline data for a specific node and property.
    pub fn get(&self, node: &str, prop: AnimatableProperty) -> Option<&ParsedTimelineData> {
        if let Some(nt) = self.timelines.get(node) {
            if let Some(res) = nt.get(&prop) {
                return Some(res);
            }
        }
        // Multi-property check: check each "Property=Value" assignment cleanly
        for part in node.split(',') {
            let val = part.trim().split_once('=').map(|(_, v)| v.trim()).unwrap_or(part.trim());
            if let Some(nt) = self.timelines.get(val) {
                if let Some(res) = nt.get(&prop) {
                    return Some(res);
                }
            }
        }
        None
    }
}

/// Playback direction across animation cycles, orthogonal to iteration count in `RepeatMode`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, Default)]
pub enum PlaybackDirection {
    /// Plays forward (`0.0 -> 1.0`) on every cycle.
    #[default]
    Normal,
    /// Plays in reverse (`1.0 -> 0.0`) on every cycle; holds `1.0` during delay and settles at `0.0`.
    Reverse,
    /// Alternates forward (`0.0 -> 1.0`) on even cycles and reverse (`1.0 -> 0.0`) on odd cycles.
    Alternate,
}

/// Iteration count configuration (orthogonal to `PlaybackDirection`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, Default)]
pub enum RepeatMode {
    #[default]
    NoRepeat,
    /// Plays exactly `n` cycles (`0` completes immediately at the start boundary).
    Repeat(u32),
    LoopForever,
}

impl RepeatMode {
    pub fn is_infinite(&self) -> bool {
        matches!(self, RepeatMode::LoopForever)
    }
}

/// Lifecycle/event trigger controlling when a `ParsedNodeAnimation` starts.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, Default)]
pub enum AnimationTrigger {
    #[default]
    Unspecified,
    OnVisible,
}

/// Canonical result of sampling an animation timeline clock.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct RepeatSample {
    /// Normalized timeline progress in `[0.0, 1.0]`.
    pub fraction: f32,
    /// True when the sampled cycle (or terminal state) is traversing in reverse (`1.0 -> 0.0`).
    pub is_reverse: bool,
    /// True only while actively advancing through a playback cycle (`false` during delay or once finished).
    pub is_active: bool,
    /// True while waiting for `initial_delay` to elapse (`fraction` holds the start boundary).
    pub in_delay: bool,
    /// Remaining delay in seconds when `in_delay` is true, otherwise `None`.
    pub pending_delay_secs: Option<f64>,
}

impl RepeatSample {
    /// Returns true when the animation still requires future frame ticks (either actively running
    /// or waiting for `initial_delay` to elapse).
    pub fn needs_next_frame(&self) -> bool {
        self.is_active || self.in_delay
    }
}

/// Returns the start boundary `(fraction, is_reverse)` for `direction`.
/// - `Normal` / `Alternate`: `(0.0, false)`
/// - `Reverse`: `(1.0, true)`
#[inline]
fn start_boundary(direction: PlaybackDirection) -> (f32, bool) {
    match direction {
        PlaybackDirection::Reverse => (1.0, true),
        PlaybackDirection::Normal | PlaybackDirection::Alternate => (0.0, false),
    }
}

/// Returns the canonical terminal `RepeatSample` (`is_active = false`, `in_delay = false`) for
/// `(repeat_mode, direction)`:
/// - `Repeat(0)`: 0 cycles ran -> stays at start boundary (`0.0` for `Normal`/`Alternate`, `1.0` for `Reverse`)
/// - `NoRepeat` / `LoopForever`: `1.0` (`Normal`/`Alternate`), `0.0` (`Reverse`)
/// - `Repeat(n >= 1)`: `Normal` -> `1.0`, `Reverse` -> `0.0`, `Alternate` -> `0.0` (even `n`) / `1.0` (odd `n`)
pub fn terminal_sample(repeat_mode: RepeatMode, direction: PlaybackDirection) -> RepeatSample {
    let (fraction, is_reverse) = match repeat_mode {
        RepeatMode::Repeat(0) => start_boundary(direction),
        RepeatMode::NoRepeat | RepeatMode::LoopForever => match direction {
            PlaybackDirection::Reverse => (0.0, true),
            PlaybackDirection::Normal | PlaybackDirection::Alternate => (1.0, false),
        },
        RepeatMode::Repeat(n) => match direction {
            PlaybackDirection::Normal => (1.0, false),
            PlaybackDirection::Reverse => (0.0, true),
            PlaybackDirection::Alternate => {
                if n % 2 == 0 {
                    (0.0, true)
                } else {
                    (1.0, false)
                }
            }
        },
    };
    RepeatSample {
        fraction,
        is_reverse,
        is_active: false,
        in_delay: false,
        pending_delay_secs: None,
    }
}

/// Samples a timeline clock in exact `u128` nanoseconds (zero multi-hour `f32` phase drift).
///
/// Truth table:
/// 1. `Repeat(0)` completes immediately at the start boundary (`is_active = false`, `in_delay = false`).
/// 2. `elapsed_nanos < delay_nanos`: holds start boundary (`0.0` for `Normal`/`Alternate`, `1.0` for `Reverse`),
///    with `is_active = false`, `in_delay = true`, `pending_delay_secs = Some(remaining)`.
/// 3. `duration_nanos == 0`: completes immediately at `terminal_sample(repeat_mode, direction)` (`is_active = false`).
/// 4. Finite cycle count (`NoRepeat` -> 1, `Repeat(n)` -> `n`) reached: returns `terminal_sample`.
/// 5. Active cycle: computes `phase = (active_nanos % duration_nanos) / duration_nanos`; reverses
///    on `Reverse` or odd `Alternate` cycles.
pub fn sample_timeline_clock_nanos(
    duration_nanos: u128,
    delay_nanos: u128,
    repeat_mode: RepeatMode,
    direction: PlaybackDirection,
    elapsed_nanos: u128,
) -> RepeatSample {
    if matches!(repeat_mode, RepeatMode::Repeat(0)) {
        return terminal_sample(repeat_mode, direction);
    }

    if elapsed_nanos < delay_nanos {
        let (fraction, is_reverse) = start_boundary(direction);
        let remaining_secs = ((delay_nanos - elapsed_nanos) as f64) / 1_000_000_000.0;
        return RepeatSample {
            fraction,
            is_reverse,
            is_active: false,
            in_delay: true,
            pending_delay_secs: Some(remaining_secs),
        };
    }

    if duration_nanos == 0 {
        return terminal_sample(repeat_mode, direction);
    }

    let active_nanos = elapsed_nanos - delay_nanos;
    let total_cycles: Option<u128> = match repeat_mode {
        RepeatMode::NoRepeat => Some(1),
        RepeatMode::Repeat(n) => Some(n as u128),
        RepeatMode::LoopForever => None,
    };

    if let Some(cycles) = total_cycles {
        let total_nanos = duration_nanos.saturating_mul(cycles);
        if active_nanos >= total_nanos {
            return terminal_sample(repeat_mode, direction);
        }
    }

    let cycle_idx = active_nanos / duration_nanos;
    let rem_nanos = active_nanos % duration_nanos;
    let phase = ((rem_nanos as f64) / (duration_nanos as f64)).clamp(0.0, 1.0) as f32;
    let is_reverse = match direction {
        PlaybackDirection::Normal => false,
        PlaybackDirection::Reverse => true,
        PlaybackDirection::Alternate => cycle_idx % 2 == 1,
    };
    let fraction = if is_reverse { 1.0 - phase } else { phase };

    RepeatSample {
        fraction,
        is_reverse,
        is_active: true,
        in_delay: false,
        pending_delay_secs: None,
    }
}

/// Canonical single-source-of-truth clock sampler for `(duration_secs, initial_delay_secs,
/// repeat_mode, direction, elapsed)`.
pub fn sample_timeline_clock(
    duration_secs: f32,
    initial_delay_secs: f32,
    repeat_mode: RepeatMode,
    direction: PlaybackDirection,
    elapsed: Duration,
) -> RepeatSample {
    let duration_nanos = if duration_secs.is_finite() && duration_secs > 0.0 {
        ((duration_secs as f64) * 1_000_000_000.0).round() as u128
    } else {
        0
    };
    let delay_nanos = if initial_delay_secs.is_finite() && initial_delay_secs > 0.0 {
        ((initial_delay_secs as f64) * 1_000_000_000.0).round() as u128
    } else {
        0
    };
    sample_timeline_clock_nanos(
        duration_nanos,
        delay_nanos,
        repeat_mode,
        direction,
        elapsed.as_nanos(),
    )
}

/// Parsed runtime representation of a trigger-scoped `NodeAnimation`.
#[derive(Debug, Clone, PartialEq)]
pub struct ParsedNodeAnimation {
    pub duration_secs: f32,
    pub initial_delay_secs: f32,
    /// Exact cycle duration in nanoseconds preserved directly from `proto::Duration`.
    pub duration_nanos: u128,
    /// Exact initial delay in nanoseconds preserved directly from `proto::Duration`.
    pub initial_delay_nanos: u128,
    pub repeat_mode: RepeatMode,
    pub direction: PlaybackDirection,
    pub trigger: AnimationTrigger,
    pub pivot: (f32, f32),
    pub timelines: NodeTimelines,
    pub source_hash: Option<String>,
    pub source_file_version: Option<String>,
}

impl ParsedNodeAnimation {
    /// Compares playback-relevant fields only, excluding `source_hash` and `source_file_version`
    /// so metadata/provenance updates never reset live animation clocks.
    pub fn playback_eq(&self, other: &Self) -> bool {
        self.duration_nanos == other.duration_nanos
            && self.initial_delay_nanos == other.initial_delay_nanos
            && self.repeat_mode == other.repeat_mode
            && self.direction == other.direction
            && self.trigger == other.trigger
            && self.pivot == other.pivot
            && self.timelines == other.timelines
    }

    /// Samples this animation's clock at `elapsed_nanos`.
    pub fn sample_clock_nanos(&self, elapsed_nanos: u128) -> RepeatSample {
        sample_timeline_clock_nanos(
            self.duration_nanos,
            self.initial_delay_nanos,
            self.repeat_mode,
            self.direction,
            elapsed_nanos,
        )
    }

    /// Samples this animation's clock at `elapsed`.
    pub fn sample_clock(&self, elapsed: Duration) -> RepeatSample {
        self.sample_clock_nanos(elapsed.as_nanos())
    }

    /// Evaluates a single `prop` at `elapsed_nanos` against `base_value`.
    pub fn evaluate_property_nanos(
        &self,
        prop: &AnimatableProperty,
        base_value: &KeyframeValue,
        elapsed_nanos: u128,
    ) -> Option<KeyframeValue> {
        let timeline = self.timelines.get(prop)?;
        let sample = self.sample_clock_nanos(elapsed_nanos);
        Some(timeline.evaluate_at(base_value, sample.fraction, sample.is_reverse))
    }

    /// Evaluates a single `prop` at `elapsed` against `base_value`.
    pub fn evaluate_property(
        &self,
        prop: &AnimatableProperty,
        base_value: &KeyframeValue,
        elapsed: Duration,
    ) -> Option<KeyframeValue> {
        self.evaluate_property_nanos(prop, base_value, elapsed.as_nanos())
    }
}

// --- Mapping from Proto ---

use dc_bundle::animationspec as proto;

impl From<proto::RgbaValue> for Rgba {
    fn from(p: proto::RgbaValue) -> Self {
        Rgba { r: p.r as u8, g: p.g as u8, b: p.b as u8, a: p.a as u8 }
    }
}

impl From<proto::GradientStopValue> for GradientStop {
    fn from(p: proto::GradientStopValue) -> Self {
        GradientStop {
            position: p.position,
            color: p.color.map(Rgba::from).unwrap_or(Rgba { r: 0, g: 0, b: 0, a: 255 }),
        }
    }
}

impl From<proto::ArcDataValue> for ArcData {
    fn from(p: proto::ArcDataValue) -> Self {
        ArcData {
            starting_angle: p.starting_angle,
            ending_angle: p.ending_angle,
            inner_radius: p.inner_radius,
        }
    }
}

impl From<proto::CustomKeyframeValue> for KeyframeValue {
    fn from(p: proto::CustomKeyframeValue) -> Self {
        match p.value {
            Some(proto::custom_keyframe_value::Value::Scalar(v)) => KeyframeValue::Scalar(v),
            Some(proto::custom_keyframe_value::Value::Radii(r)) => {
                KeyframeValue::CornerRadii([r.top_left, r.top_right, r.bottom_right, r.bottom_left])
            }
            Some(proto::custom_keyframe_value::Value::Color(c)) => KeyframeValue::Color(c.into()),
            Some(proto::custom_keyframe_value::Value::Gradient(g)) => {
                KeyframeValue::Gradient(g.stops.into_iter().map(Into::into).collect())
            }
            Some(proto::custom_keyframe_value::Value::Arc(a)) => KeyframeValue::Arc(a.into()),
            Some(_) => KeyframeValue::None,
            None => KeyframeValue::None,
        }
    }
}

impl From<proto::Easing> for Easing {
    fn from(p: proto::Easing) -> Self {
        match p.type_ {
            Some(proto::easing::Type::Linear(_)) => Easing::Linear,
            Some(proto::easing::Type::Bezier(b)) => Easing::CubicBezier(b.p0, b.p1, b.p2, b.p3),
            Some(proto::easing::Type::Hold(_)) => Easing::Hold,
            Some(proto::easing::Type::Spring(s)) => Easing::Spring {
                mass: s.mass,
                stiffness: s.stiffness,
                damping: s.damping,
                initial_velocity: s.initial_velocity,
            },
            Some(_) => Easing::Inherit,
            None => Easing::Inherit,
        }
    }
}

impl From<proto::RepeatType> for RepeatMode {
    fn from(p: proto::RepeatType) -> Self {
        match p.type_ {
            Some(proto::repeat_type::Type::NoRepeat(_)) => RepeatMode::NoRepeat,
            Some(proto::repeat_type::Type::Repeat(n)) => RepeatMode::Repeat(n),
            Some(proto::repeat_type::Type::LoopForever(_)) => RepeatMode::LoopForever,
            Some(_) | None => RepeatMode::NoRepeat,
        }
    }
}

impl From<proto::PlaybackDirection> for PlaybackDirection {
    fn from(p: proto::PlaybackDirection) -> Self {
        match p {
            proto::PlaybackDirection::PLAYBACK_DIRECTION_REVERSE => PlaybackDirection::Reverse,
            proto::PlaybackDirection::PLAYBACK_DIRECTION_ALTERNATE => PlaybackDirection::Alternate,
            proto::PlaybackDirection::PLAYBACK_DIRECTION_UNSPECIFIED
            | proto::PlaybackDirection::PLAYBACK_DIRECTION_NORMAL => PlaybackDirection::Normal,
        }
    }
}

impl From<proto::AnimationTrigger> for AnimationTrigger {
    fn from(p: proto::AnimationTrigger) -> Self {
        match p {
            proto::AnimationTrigger::ANIMATION_TRIGGER_ON_VISIBLE => AnimationTrigger::OnVisible,
            proto::AnimationTrigger::ANIMATION_TRIGGER_UNSPECIFIED => AnimationTrigger::Unspecified,
        }
    }
}

fn proto_duration_to_nanos(seconds: i64, nanos: i32) -> u128 {
    let total = (seconds as i128).saturating_mul(1_000_000_000).saturating_add(nanos as i128);
    if total <= 0 {
        0
    } else {
        total as u128
    }
}

impl From<proto::NodeAnimation> for ParsedNodeAnimation {
    fn from(p: proto::NodeAnimation) -> Self {
        let duration_nanos =
            p.duration.as_ref().map(|d| proto_duration_to_nanos(d.seconds, d.nanos)).unwrap_or(0);
        let initial_delay_nanos = p
            .initial_delay
            .as_ref()
            .map(|d| proto_duration_to_nanos(d.seconds, d.nanos))
            .unwrap_or(0);
        let duration_secs = (duration_nanos as f64 / 1_000_000_000.0) as f32;
        let initial_delay_secs = (initial_delay_nanos as f64 / 1_000_000_000.0) as f32;
        let repeat_mode =
            p.repeat_type.as_ref().map(|r| RepeatMode::from(r.clone())).unwrap_or_default();
        let direction = p
            .direction
            .enum_value()
            .map(PlaybackDirection::from)
            .unwrap_or(PlaybackDirection::Normal);
        let trigger = p
            .trigger
            .enum_value()
            .map(AnimationTrigger::from)
            .unwrap_or(AnimationTrigger::Unspecified);
        let pivot = (p.pivot_x.unwrap_or(0.5), p.pivot_y.unwrap_or(0.5));
        let mut timelines = NodeTimelines::default();
        for (prop_key, tl) in p.timelines {
            let Ok(prop) = prop_key.parse::<AnimatableProperty>();
            timelines.insert(prop, tl.into());
        }
        ParsedNodeAnimation {
            duration_secs,
            initial_delay_secs,
            duration_nanos,
            initial_delay_nanos,
            repeat_mode,
            direction,
            trigger,
            pivot,
            timelines,
            source_hash: p.source_hash,
            source_file_version: p.source_file_version,
        }
    }
}

impl From<proto::CustomKeyframe> for ParsedKeyframe {
    fn from(p: proto::CustomKeyframe) -> Self {
        ParsedKeyframe {
            fraction: p.fraction,
            value: p
                .value
                .as_ref()
                .map(|v| KeyframeValue::from(v.clone()))
                .unwrap_or(KeyframeValue::None),
            easing: p.easing.as_ref().map(|e| Easing::from(e.clone())).unwrap_or(Easing::Inherit),
        }
    }
}

impl From<proto::CustomTimeline> for ParsedTimelineData {
    fn from(p: proto::CustomTimeline) -> Self {
        ParsedTimelineData {
            target_easing: p
                .target_easing
                .as_ref()
                .map(|e| Easing::from(e.clone()))
                .unwrap_or(Easing::Inherit),
            keyframes: p.keyframes.into_iter().map(Into::into).collect(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[derive(Deserialize)]
    struct ParityFile {
        schema_version: u32,
        tolerance: f32,
        easings: Vec<EasingVectorCase>,
        hold_keyframe_segments: Vec<HoldSegmentCase>,
        repeat_clock: Vec<RepeatClockCase>,
    }

    #[derive(Deserialize)]
    struct EasingVectorCase {
        name: String,
        kind: String,
        #[serde(default)]
        params: Option<serde_json::Value>,
        #[serde(default)]
        expected_window_secs: Option<f32>,
        samples: Vec<EasingSample>,
    }

    #[derive(Deserialize)]
    struct EasingSample {
        t: f32,
        expected: f32,
    }

    #[derive(Deserialize)]
    struct HoldSegmentCase {
        name: String,
        keyframes: Vec<HoldKeyframeSpec>,
        queries: Vec<HoldQuery>,
    }

    #[derive(Deserialize)]
    struct HoldKeyframeSpec {
        fraction: f32,
        value: f32,
        easing: String,
    }

    #[derive(Deserialize)]
    struct HoldQuery {
        fraction: f32,
        is_reverse: bool,
        expected: f32,
    }

    #[derive(Deserialize)]
    struct RepeatClockCase {
        name: String,
        duration_secs: f32,
        initial_delay_secs: f32,
        #[serde(default)]
        duration_nanos: Option<u128>,
        #[serde(default)]
        initial_delay_nanos: Option<u128>,
        repeat_mode: String,
        repeat_count: Option<u32>,
        direction: String,
        elapsed_nanos: u128,
        expected: ExpectedRepeatSample,
    }

    #[derive(Deserialize)]
    struct ExpectedRepeatSample {
        fraction: f32,
        is_reverse: bool,
        is_active: bool,
        in_delay: bool,
        pending_delay_secs: Option<f64>,
    }

    #[test]
    fn test_golden_parity_vectors() {
        let suite: ParityFile =
            serde_json::from_str(PARITY_VECTORS_JSON).expect("PARITY_VECTORS_JSON must parse");
        assert_eq!(suite.schema_version, 1);
        let tol = suite.tolerance;
        assert!(tol <= 1e-4 + 1e-9);

        for case in &suite.easings {
            let easing = match case.kind.as_str() {
                "linear" => Easing::Linear,
                "hold" => Easing::Hold,
                "cubic_bezier" => {
                    let p = case.params.as_ref().expect("cubic_bezier requires params");
                    Easing::CubicBezier(
                        p["p0"].as_f64().unwrap() as f32,
                        p["p1"].as_f64().unwrap() as f32,
                        p["p2"].as_f64().unwrap() as f32,
                        p["p3"].as_f64().unwrap() as f32,
                    )
                }
                "spring" => {
                    let p = case.params.as_ref().expect("spring requires params");
                    let mass = p["mass"].as_f64().unwrap() as f32;
                    let stiffness = p["stiffness"].as_f64().unwrap() as f32;
                    let damping = p["damping"].as_f64().unwrap() as f32;
                    let initial_velocity = p["initial_velocity"].as_f64().unwrap() as f32;
                    if let Some(expected_w) = case.expected_window_secs {
                        let actual_w = spring_effective_window_secs(mass, stiffness, damping);
                        assert!(
                            (actual_w - expected_w).abs() <= tol,
                            "{}: window mismatch actual={actual_w} expected={expected_w}",
                            case.name
                        );
                    }
                    Easing::Spring { mass, stiffness, damping, initial_velocity }
                }
                other => panic!("Unsupported easing kind in parity vectors: {other}"),
            };

            for sample in &case.samples {
                let actual = easing.apply(sample.t);
                assert!(actual.is_finite(), "{}: non-finite output at t={}", case.name, sample.t);
                assert!(
                    (actual - sample.expected).abs() <= tol,
                    "{} at t={}: actual={actual} expected={} diff={}",
                    case.name,
                    sample.t,
                    sample.expected,
                    (actual - sample.expected).abs()
                );
            }
        }

        for case in &suite.hold_keyframe_segments {
            let timeline = ParsedTimelineData {
                target_easing: Easing::Linear,
                keyframes: case
                    .keyframes
                    .iter()
                    .map(|kf| ParsedKeyframe {
                        fraction: kf.fraction,
                        value: KeyframeValue::Scalar(kf.value),
                        easing: match kf.easing.as_str() {
                            "hold" => Easing::Hold,
                            "linear" => Easing::Linear,
                            other => panic!("Unsupported keyframe easing: {other}"),
                        },
                    })
                    .collect(),
            };
            let base = KeyframeValue::Scalar(0.0);
            for q in &case.queries {
                match timeline.evaluate_at(&base, q.fraction, q.is_reverse) {
                    KeyframeValue::Scalar(actual) => {
                        assert!(
                            (actual - q.expected).abs() <= tol,
                            "{} at f={} rev={}: actual={actual} expected={}",
                            case.name,
                            q.fraction,
                            q.is_reverse,
                            q.expected
                        );
                    }
                    other => panic!("{}: expected Scalar, got {other:?}", case.name),
                }
            }
        }

        for case in &suite.repeat_clock {
            let repeat_mode = match case.repeat_mode.as_str() {
                "NoRepeat" => RepeatMode::NoRepeat,
                "Repeat" => RepeatMode::Repeat(case.repeat_count.expect("Repeat requires count")),
                "LoopForever" => RepeatMode::LoopForever,
                other => panic!("Unsupported repeat_mode: {other}"),
            };
            let direction = match case.direction.as_str() {
                "Normal" => PlaybackDirection::Normal,
                "Reverse" => PlaybackDirection::Reverse,
                "Alternate" => PlaybackDirection::Alternate,
                other => panic!("Unsupported direction: {other}"),
            };
            let actual = if let Some(dur_ns) = case.duration_nanos {
                let delay_ns = case.initial_delay_nanos.unwrap_or_else(|| {
                    if case.initial_delay_secs.is_finite() && case.initial_delay_secs > 0.0 {
                        ((case.initial_delay_secs as f64) * 1_000_000_000.0).round() as u128
                    } else {
                        0
                    }
                });
                sample_timeline_clock_nanos(
                    dur_ns,
                    delay_ns,
                    repeat_mode,
                    direction,
                    case.elapsed_nanos,
                )
            } else {
                let elapsed = Duration::from_secs((case.elapsed_nanos / 1_000_000_000) as u64)
                    + Duration::from_nanos((case.elapsed_nanos % 1_000_000_000) as u64);
                sample_timeline_clock(
                    case.duration_secs,
                    case.initial_delay_secs,
                    repeat_mode,
                    direction,
                    elapsed,
                )
            };
            assert!(
                (actual.fraction - case.expected.fraction).abs() <= tol,
                "{}: fraction actual={} expected={}",
                case.name,
                actual.fraction,
                case.expected.fraction
            );
            assert_eq!(actual.is_reverse, case.expected.is_reverse, "{}: is_reverse", case.name);
            assert_eq!(actual.is_active, case.expected.is_active, "{}: is_active", case.name);
            assert_eq!(actual.in_delay, case.expected.in_delay, "{}: in_delay", case.name);
            match (actual.pending_delay_secs, case.expected.pending_delay_secs) {
                (Some(a), Some(e)) => {
                    assert!(
                        (a - e).abs() <= tol as f64,
                        "{}: pending_delay_secs actual={a} expected={e}",
                        case.name
                    );
                }
                (None, None) => {}
                (a, e) => {
                    panic!("{}: pending_delay_secs mismatch actual={a:?} expected={e:?}", case.name)
                }
            }
        }
    }

    #[test]
    fn test_interpolation() {
        let timeline = ParsedTimelineData {
            target_easing: Easing::Linear,
            keyframes: vec![ParsedKeyframe {
                fraction: 0.5,
                value: KeyframeValue::CornerRadii([50.0, 50.0, 50.0, 50.0]),
                easing: Easing::Linear,
            }],
        };

        let start_val = KeyframeValue::CornerRadii([0.0, 0.0, 0.0, 0.0]);
        let end_val = KeyframeValue::CornerRadii([100.0, 100.0, 100.0, 100.0]);

        let val = timeline.interpolate(&start_val, &end_val, 0.25);
        assert_eq!(val, KeyframeValue::CornerRadii([25.0, 25.0, 25.0, 25.0]));

        let val = timeline.interpolate(&start_val, &end_val, 0.5);
        assert_eq!(val, KeyframeValue::CornerRadii([50.0, 50.0, 50.0, 50.0]));

        let val = timeline.interpolate(&start_val, &end_val, 0.75);
        assert_eq!(val, KeyframeValue::CornerRadii([75.0, 75.0, 75.0, 75.0]));
    }

    #[test]
    fn test_keyframe_value_interpolate() {
        let s1 = KeyframeValue::Scalar(0.0);
        let s2 = KeyframeValue::Scalar(10.0);
        assert_eq!(s1.interpolate(&s2, 0.5), KeyframeValue::Scalar(5.0));

        let c1 = KeyframeValue::Color(Rgba { r: 0, g: 0, b: 0, a: 255 });
        let c2 = KeyframeValue::Color(Rgba { r: 255, g: 255, b: 255, a: 255 });
        if let KeyframeValue::Color(c) = c1.interpolate(&c2, 0.5) {
            assert_eq!(c.r, 127);
        } else {
            panic!();
        }

        let r1 = KeyframeValue::CornerRadii([0.0, 0.0, 0.0, 0.0]);
        let r2 = KeyframeValue::CornerRadii([10.0, 20.0, 30.0, 40.0]);
        assert_eq!(r1.interpolate(&r2, 0.5), KeyframeValue::CornerRadii([5.0, 10.0, 15.0, 20.0]));

        let a1 = KeyframeValue::Arc(ArcData {
            starting_angle: 0.0,
            ending_angle: 0.0,
            inner_radius: 0.0,
        });
        let a2 = KeyframeValue::Arc(ArcData {
            starting_angle: 10.0,
            ending_angle: 20.0,
            inner_radius: 30.0,
        });
        assert_eq!(
            a1.interpolate(&a2, 0.5),
            KeyframeValue::Arc(ArcData {
                starting_angle: 5.0,
                ending_angle: 10.0,
                inner_radius: 15.0
            })
        );

        let g1 = KeyframeValue::Gradient(vec![GradientStop {
            position: 0.0,
            color: Rgba { r: 0, g: 0, b: 0, a: 255 },
        }]);
        let g2 = KeyframeValue::Gradient(vec![GradientStop {
            position: 1.0,
            color: Rgba { r: 255, g: 255, b: 255, a: 255 },
        }]);
        assert_eq!(
            g1.interpolate(&g2, 0.5),
            KeyframeValue::Gradient(vec![GradientStop {
                position: 0.5,
                color: Rgba { r: 127, g: 127, b: 127, a: 255 }
            }])
        );

        let g3 = KeyframeValue::Gradient(vec![GradientStop {
            position: 0.0,
            color: Rgba { r: 0, g: 0, b: 0, a: 255 },
        }]);
        let g4 = KeyframeValue::Gradient(vec![
            GradientStop { position: 0.0, color: Rgba { r: 0, g: 0, b: 0, a: 255 } },
            GradientStop { position: 1.0, color: Rgba { r: 255, g: 255, b: 255, a: 255 } },
        ]);
        assert_eq!(g3.interpolate(&g4, 0.5), g4);

        let s = KeyframeValue::Scalar(1.0);
        let c = KeyframeValue::Color(Rgba { r: 0, g: 0, b: 0, a: 255 });
        assert_eq!(s.interpolate(&c, 0.5), s);
    }

    #[test]
    fn test_property_parsing_and_deterministic_ordering() {
        assert_eq!("opacity".parse::<AnimatableProperty>().unwrap(), AnimatableProperty::Opacity);
        assert_eq!("Opacity".parse::<AnimatableProperty>().unwrap(), AnimatableProperty::Opacity);
        assert_eq!(
            "translateX".parse::<AnimatableProperty>().unwrap(),
            AnimatableProperty::TranslateX
        );
        assert_eq!(
            "TranslateX".parse::<AnimatableProperty>().unwrap(),
            AnimatableProperty::TranslateX
        );
        assert_eq!(
            "fills.0.solid".parse::<AnimatableProperty>().unwrap(),
            AnimatableProperty::FillSolid(0)
        );
        assert_eq!(
            "FillSolid:0".parse::<AnimatableProperty>().unwrap(),
            AnimatableProperty::FillSolid(0)
        );
        assert_eq!(
            "strokes.1.gradient".parse::<AnimatableProperty>().unwrap(),
            AnimatableProperty::StrokeGradient(1)
        );
        assert_eq!(
            "StrokeGradient:1".parse::<AnimatableProperty>().unwrap(),
            AnimatableProperty::StrokeGradient(1)
        );
        assert_eq!(
            "unknown".parse::<AnimatableProperty>().unwrap(),
            AnimatableProperty::Other("unknown".to_string())
        );

        let mut nt = NodeTimelines::default();
        let empty_tl = ParsedTimelineData { target_easing: Easing::Linear, keyframes: vec![] };
        nt.insert(AnimatableProperty::ScaleY, empty_tl.clone());
        nt.insert(AnimatableProperty::Opacity, empty_tl.clone());
        nt.insert(AnimatableProperty::Rotation, empty_tl);
        let keys: Vec<AnimatableProperty> = nt.properties.keys().cloned().collect();
        assert_eq!(
            keys,
            vec![
                AnimatableProperty::Opacity,
                AnimatableProperty::Rotation,
                AnimatableProperty::ScaleY,
            ]
        );
    }

    #[test]
    fn test_get_keyframe_segment_forward_and_reverse_hold() {
        let timeline = ParsedTimelineData {
            target_easing: Easing::Linear,
            keyframes: vec![
                ParsedKeyframe {
                    fraction: 0.2,
                    value: KeyframeValue::Scalar(20.0),
                    easing: Easing::Linear,
                },
                ParsedKeyframe {
                    fraction: 0.8,
                    value: KeyframeValue::Scalar(80.0),
                    easing: Easing::Hold,
                },
            ],
        };

        let start = KeyframeValue::Scalar(0.0);
        let end = KeyframeValue::Scalar(100.0);

        let (k1, k2, _t) = timeline.get_keyframe_segment(&start, &end, 0.1, false);
        assert_eq!(k1, &start);
        assert_eq!(k2, &KeyframeValue::Scalar(20.0));

        // Forward on Hold [0.2, 0.8): holds 20.0
        assert_eq!(
            timeline.interpolate_with_direction(&start, &end, 0.5, false),
            KeyframeValue::Scalar(20.0)
        );
        // Reverse on Hold (0.2, 0.8]: holds 80.0
        assert_eq!(
            timeline.interpolate_with_direction(&start, &end, 0.5, true),
            KeyframeValue::Scalar(80.0)
        );
        assert_eq!(
            timeline.interpolate_with_direction(&start, &end, 0.8, true),
            KeyframeValue::Scalar(80.0)
        );

        let (k1, k2, _t) = timeline.get_keyframe_segment(&start, &end, 0.9, false);
        assert_eq!(k1, &KeyframeValue::Scalar(80.0));
        assert_eq!(k2, &end);
    }

    #[test]
    fn test_proto_node_animation_roundtrip_and_playback_eq() {
        let mut linear_target = proto::Easing::default();
        linear_target.mut_linear();
        let mut linear_kf = proto::Easing::default();
        linear_kf.mut_linear();
        let mut timelines = HashMap::new();
        timelines.insert(
            "translateX".to_string(),
            proto::CustomTimeline {
                target_easing: Some(linear_target).into(),
                keyframes: vec![
                    proto::CustomKeyframe {
                        fraction: 0.0,
                        value: Some(proto::CustomKeyframeValue {
                            value: Some(proto::custom_keyframe_value::Value::Scalar(-40.0)),
                            ..Default::default()
                        })
                        .into(),
                        easing: Some(linear_kf).into(),
                        ..Default::default()
                    },
                    proto::CustomKeyframe {
                        fraction: 1.0,
                        value: Some(proto::CustomKeyframeValue {
                            value: Some(proto::custom_keyframe_value::Value::Scalar(40.0)),
                            ..Default::default()
                        })
                        .into(),
                        easing: Some(proto::Easing {
                            type_: Some(proto::easing::Type::Spring(proto::SpringCurve {
                                mass: 1.0,
                                stiffness: 100.0,
                                damping: 15.0,
                                initial_velocity: 0.0,
                                ..Default::default()
                            })),
                            ..Default::default()
                        })
                        .into(),
                        ..Default::default()
                    },
                ],
                ..Default::default()
            },
        );
        let mut proto_anim = proto::NodeAnimation {
            timelines,
            pivot_x: Some(0.5),
            pivot_y: Some(0.5),
            direction: proto::PlaybackDirection::PLAYBACK_DIRECTION_ALTERNATE.into(),
            trigger: proto::AnimationTrigger::ANIMATION_TRIGGER_ON_VISIBLE.into(),
            source_hash: Some("fnv1a64:v1:0123456789abcdef".to_string()),
            source_file_version: Some("100".to_string()),
            ..Default::default()
        };
        proto_anim.duration.mut_or_insert_default().seconds = 2;
        proto_anim.initial_delay.mut_or_insert_default().nanos = 500_000_000;
        proto_anim.repeat_type.mut_or_insert_default().mut_loop_forever();

        let parsed = ParsedNodeAnimation::from(proto_anim);
        assert_eq!(parsed.duration_secs, 2.0);
        assert_eq!(parsed.initial_delay_secs, 0.5);
        assert_eq!(parsed.repeat_mode, RepeatMode::LoopForever);
        assert_eq!(parsed.direction, PlaybackDirection::Alternate);
        assert_eq!(parsed.trigger, AnimationTrigger::OnVisible);
        assert_eq!(parsed.source_hash.as_deref(), Some("fnv1a64:v1:0123456789abcdef"));
        assert_eq!(parsed.source_file_version.as_deref(), Some("100"));

        // Changing provenance metadata must NOT break playback_eq.
        let mut metadata_updated = parsed.clone();
        metadata_updated.source_hash = Some("fnv1a64:v1:fedcba9876543210".to_string());
        metadata_updated.source_file_version = Some("101".to_string());
        assert_ne!(parsed, metadata_updated);
        assert!(parsed.playback_eq(&metadata_updated));

        // Changing playback fields MUST break playback_eq.
        let mut dir_changed = parsed.clone();
        dir_changed.direction = PlaybackDirection::Reverse;
        assert!(!parsed.playback_eq(&dir_changed));

        // During delay: evaluates at fraction 0.0 -> -40.0.
        assert_eq!(
            parsed.evaluate_property(
                &AnimatableProperty::TranslateX,
                &KeyframeValue::Scalar(0.0),
                Duration::from_millis(200),
            ),
            Some(KeyframeValue::Scalar(-40.0))
        );
        // At 0.5 delay + 2.0 duration = 2.5s -> peak fraction 1.0 -> 40.0.
        assert_eq!(
            parsed.evaluate_property(
                &AnimatableProperty::TranslateX,
                &KeyframeValue::Scalar(0.0),
                Duration::from_millis(2500),
            ),
            Some(KeyframeValue::Scalar(40.0))
        );
        // At 0.5 delay + 4.0 (end of reverse leg) = 4.5s -> back to -40.0.
        assert_eq!(
            parsed.evaluate_property(
                &AnimatableProperty::TranslateX,
                &KeyframeValue::Scalar(0.0),
                Duration::from_millis(4500),
            ),
            Some(KeyframeValue::Scalar(-40.0))
        );
    }

    #[test]
    fn test_invalid_spring_linear_fallback() {
        for bad in [
            Easing::Spring { mass: 0.0, stiffness: 100.0, damping: 10.0, initial_velocity: 0.0 },
            Easing::Spring { mass: 1.0, stiffness: -5.0, damping: 10.0, initial_velocity: 0.0 },
            Easing::Spring { mass: 1.0, stiffness: 100.0, damping: -1.0, initial_velocity: 0.0 },
            Easing::Spring {
                mass: 1.0,
                stiffness: 100.0,
                damping: 10.0,
                initial_velocity: f32::NAN,
            },
        ] {
            assert!((bad.apply(0.35) - 0.35).abs() < 1e-6);
        }
    }

    #[test]
    fn test_parsed_node_animation_exact_decimal_nanos() {
        // 2.2s in f32 rounds to 2.200000047683716s; exact u128 nanos must settle at 2_200_000_000.
        let mut proto_anim = proto::NodeAnimation {
            direction: proto::PlaybackDirection::PLAYBACK_DIRECTION_NORMAL.into(),
            trigger: proto::AnimationTrigger::ANIMATION_TRIGGER_ON_VISIBLE.into(),
            ..Default::default()
        };
        let dur = proto_anim.duration.mut_or_insert_default();
        dur.seconds = 2;
        dur.nanos = 200_000_000;
        proto_anim.repeat_type.mut_or_insert_default().mut_no_repeat();

        let parsed = ParsedNodeAnimation::from(proto_anim.clone());
        assert_eq!(parsed.duration_nanos, 2_200_000_000);
        let at_end = parsed.sample_clock_nanos(2_200_000_000);
        assert!(!at_end.is_active, "NoRepeat must settle at exact 2.2s boundary");
        assert!((at_end.fraction - 1.0).abs() < 1e-6);

        // Alternate LoopForever must flip to reverse leg at exact 2.2s boundary.
        let mut alt_proto = proto_anim;
        alt_proto.direction = proto::PlaybackDirection::PLAYBACK_DIRECTION_ALTERNATE.into();
        alt_proto.repeat_type.mut_or_insert_default().mut_loop_forever();
        let alt_parsed = ParsedNodeAnimation::from(alt_proto);
        let at_wrap = alt_parsed.sample_clock_nanos(2_200_000_000);
        assert!(at_wrap.is_active);
        assert!(at_wrap.is_reverse, "Alternate must enter reverse leg at exact 2.2s boundary");
        assert!((at_wrap.fraction - 1.0).abs() < 1e-6);
    }
}
