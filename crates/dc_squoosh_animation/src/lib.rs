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
            r: (self.r as f32 + (other.r as f32 - self.r as f32) * t).round().clamp(0.0, 255.0)
                as u8,
            g: (self.g as f32 + (other.g as f32 - self.g as f32) * t).round().clamp(0.0, 255.0)
                as u8,
            b: (self.b as f32 + (other.b as f32 - self.b as f32) * t).round().clamp(0.0, 255.0)
                as u8,
            a: (self.a as f32 + (other.a as f32 - self.a as f32) * t).round().clamp(0.0, 255.0)
                as u8,
        }
    }

    pub fn transparent(self) -> Rgba {
        Rgba { a: 0, ..self }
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

#[derive(Debug, Clone, PartialEq, Copy, Serialize, Deserialize)]
pub struct ShadowData {
    pub offset_x: f32,
    pub offset_y: f32,
    pub blur_radius: f32,
    pub spread_radius: f32,
    pub color: Rgba,
    pub inset: bool,
}

impl ShadowData {
    pub fn transparent_like(&self) -> ShadowData {
        ShadowData {
            offset_x: self.offset_x,
            offset_y: self.offset_y,
            blur_radius: 0.0,
            spread_radius: 0.0,
            color: self.color.transparent(),
            inset: self.inset,
        }
    }

    pub fn lerp(&self, other: &ShadowData, t: f32) -> ShadowData {
        ShadowData {
            offset_x: self.offset_x + (other.offset_x - self.offset_x) * t,
            offset_y: self.offset_y + (other.offset_y - self.offset_y) * t,
            blur_radius: self.blur_radius + (other.blur_radius - self.blur_radius) * t,
            spread_radius: self.spread_radius + (other.spread_radius - self.spread_radius) * t,
            color: self.color.lerp(&other.color, t),
            inset: if t < 0.5 { self.inset } else { other.inset },
        }
    }
}

#[derive(Debug, Clone, PartialEq, Copy, Serialize, Deserialize)]
pub struct MeterData {
    pub value: f32,
    pub start_angle: f32,
    pub end_angle: f32,
    pub corner_radius: f32,
    pub discrete: bool,
    pub discrete_value: f32,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub enum KeyframeValue {
    CornerRadii([f32; 4]),
    Scalar(f32),
    Color(Rgba),
    Gradient(Vec<GradientStop>),
    Arc(ArcData),
    StrokeWeights([f32; 4]),
    Shadow(ShadowData),
    Shadows(Vec<ShadowData>),
    Transform([f32; 6]),
    MeterData(MeterData),
    None,
}

fn transparent_stops(stops: &[GradientStop]) -> Vec<GradientStop> {
    stops
        .iter()
        .map(|s| GradientStop { position: s.position, color: s.color.transparent() })
        .collect()
}

fn solid_as_gradient_stops(color: Rgba, template_stops: &[GradientStop]) -> Vec<GradientStop> {
    if template_stops.is_empty() {
        return vec![GradientStop { position: 0.0, color }, GradientStop { position: 1.0, color }];
    }
    template_stops.iter().map(|s| GradientStop { position: s.position, color }).collect()
}

fn sample_stop_at(sorted: &[GradientStop], pos: f32) -> GradientStop {
    debug_assert!(!sorted.is_empty());
    if pos <= sorted[0].position {
        return GradientStop { position: pos, color: sorted[0].color };
    }
    let last = &sorted[sorted.len() - 1];
    if pos >= last.position {
        return GradientStop { position: pos, color: last.color };
    }
    for pair in sorted.windows(2) {
        let (a, b) = (&pair[0], &pair[1]);
        if pos <= b.position {
            let span = b.position - a.position;
            let local_t = if span.abs() <= 1e-6 { 0.0 } else { (pos - a.position) / span };
            return GradientStop { position: pos, color: a.color.lerp(&b.color, local_t) };
        }
    }
    GradientStop { position: pos, color: last.color }
}

fn interpolate_gradient_stops(
    from: &[GradientStop],
    to: &[GradientStop],
    t: f32,
) -> Vec<GradientStop> {
    if from.len() == to.len() {
        return from
            .iter()
            .zip(to.iter())
            .map(|(s1, s2)| GradientStop {
                position: s1.position + (s2.position - s1.position) * t,
                color: s1.color.lerp(&s2.color, t),
            })
            .collect();
    }
    if from.is_empty() {
        let transparent = transparent_stops(to);
        return interpolate_gradient_stops(&transparent, to, t);
    }
    if to.is_empty() {
        let transparent = transparent_stops(from);
        return interpolate_gradient_stops(from, &transparent, t);
    }

    let mut from_sorted = from.to_vec();
    from_sorted.sort_by(|a, b| a.position.total_cmp(&b.position));
    let mut to_sorted = to.to_vec();
    to_sorted.sort_by(|a, b| a.position.total_cmp(&b.position));

    let mut positions: Vec<f32> =
        from_sorted.iter().chain(to_sorted.iter()).map(|s| s.position).collect();
    positions.sort_by(f32::total_cmp);
    positions.dedup_by(|a, b| (*a - *b).abs() <= 1e-5);

    positions
        .into_iter()
        .map(|pos| {
            let f = sample_stop_at(&from_sorted, pos);
            let e = sample_stop_at(&to_sorted, pos);
            GradientStop { position: pos, color: f.color.lerp(&e.color, t) }
        })
        .collect()
}

#[inline]
fn wrap_angle_delta(delta: f32, half_turn: f32) -> f32 {
    if delta.abs() > half_turn {
        let wrapped = (delta + half_turn).rem_euclid(2.0 * half_turn) - half_turn;
        if wrapped == -half_turn {
            half_turn
        } else {
            wrapped
        }
    } else {
        delta
    }
}

#[inline]
fn shortest_angle_delta(from: f32, to: f32, half_turn: f32) -> f32 {
    wrap_angle_delta(to - from, half_turn)
}

/// Aligns arc endpoints in radians before scalar interpolation (matching HAR `shape.rs`).
fn align_arc_endpoints_rad(
    from_start: f32,
    from_sweep: f32,
    to_start: f32,
    to_sweep: f32,
) -> (f32, f32) {
    use std::f32::consts::PI;
    if from_sweep * to_sweep < 0.0 {
        let flipped_start = from_start + from_sweep;
        let delta = shortest_angle_delta(flipped_start, to_start, PI);
        (to_start - delta, -from_sweep)
    } else {
        let delta = shortest_angle_delta(from_start, to_start, PI);
        (to_start - delta, from_sweep)
    }
}

struct Decomposed2D {
    scale_x: f32,
    scale_y: f32,
    angle: f32,
    shear: f32,
    tx: f32,
    ty: f32,
}

fn decompose_transform_2d(m: &[f32; 6]) -> Option<Decomposed2D> {
    let [m00, m01, m02, m10, m11, m12] = *m;
    let det = m00 * m11 - m01 * m10;
    if !det.is_finite() || det.abs() <= 1e-6 {
        return None;
    }
    let mut sx = m00.hypot(m10);
    if sx <= 1e-6 {
        return None;
    }
    let mut c0x = m00 / sx;
    let mut c0y = m10 / sx;
    if det < 0.0 {
        sx = -sx;
        c0x = -c0x;
        c0y = -c0y;
    }
    let mut shear = c0x * m01 + c0y * m11;
    let c1x = m01 - c0x * shear;
    let c1y = m11 - c0y * shear;
    let sy = c1x.hypot(c1y);
    if sy <= 1e-6 {
        return None;
    }
    shear /= sy;
    let angle = c0y.atan2(c0x);
    if !sx.is_finite()
        || !sy.is_finite()
        || !angle.is_finite()
        || !shear.is_finite()
        || !m02.is_finite()
        || !m12.is_finite()
    {
        return None;
    }
    Some(Decomposed2D { scale_x: sx, scale_y: sy, angle, shear, tx: m02, ty: m12 })
}

fn recompose_transform_2d(d: &Decomposed2D) -> [f32; 6] {
    let (sin, cos) = d.angle.sin_cos();
    let m00 = cos * d.scale_x;
    let m10 = sin * d.scale_x;
    let m01 = (cos * d.shear - sin) * d.scale_y;
    let m11 = (sin * d.shear + cos) * d.scale_y;
    [m00, m01, d.tx, m10, m11, d.ty]
}

fn interpolate_transform_2d(a: &[f32; 6], b: &[f32; 6], t: f32) -> [f32; 6] {
    if let (Some(fa), Some(tb)) = (decompose_transform_2d(a), decompose_transform_2d(b)) {
        let angle_delta = shortest_angle_delta(fa.angle, tb.angle, std::f32::consts::PI);
        let interp = Decomposed2D {
            scale_x: fa.scale_x + (tb.scale_x - fa.scale_x) * t,
            scale_y: fa.scale_y + (tb.scale_y - fa.scale_y) * t,
            angle: fa.angle + angle_delta * t,
            shear: fa.shear + (tb.shear - fa.shear) * t,
            tx: fa.tx + (tb.tx - fa.tx) * t,
            ty: fa.ty + (tb.ty - fa.ty) * t,
        };
        return recompose_transform_2d(&interp);
    }
    std::array::from_fn(|i| a[i] + (b[i] - a[i]) * t)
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
            (KeyframeValue::StrokeWeights(a), KeyframeValue::StrokeWeights(b)) => {
                KeyframeValue::StrokeWeights([
                    a[0] + (b[0] - a[0]) * t,
                    a[1] + (b[1] - a[1]) * t,
                    a[2] + (b[2] - a[2]) * t,
                    a[3] + (b[3] - a[3]) * t,
                ])
            }
            (KeyframeValue::StrokeWeights(a), KeyframeValue::Scalar(b)) => {
                if t <= 0.0 {
                    return KeyframeValue::StrokeWeights(*a);
                }
                if t >= 1.0 {
                    return KeyframeValue::Scalar(*b);
                }
                KeyframeValue::StrokeWeights([
                    a[0] + (*b - a[0]) * t,
                    a[1] + (*b - a[1]) * t,
                    a[2] + (*b - a[2]) * t,
                    a[3] + (*b - a[3]) * t,
                ])
            }
            (KeyframeValue::Scalar(a), KeyframeValue::StrokeWeights(b)) => {
                if t <= 0.0 {
                    return KeyframeValue::Scalar(*a);
                }
                if t >= 1.0 {
                    return KeyframeValue::StrokeWeights(*b);
                }
                KeyframeValue::StrokeWeights([
                    *a + (b[0] - *a) * t,
                    *a + (b[1] - *a) * t,
                    *a + (b[2] - *a) * t,
                    *a + (b[3] - *a) * t,
                ])
            }
            (KeyframeValue::Arc(a), KeyframeValue::Arc(b)) => {
                if t <= 0.0 {
                    return KeyframeValue::Arc(*a);
                }
                if t >= 1.0 {
                    return KeyframeValue::Arc(*b);
                }
                let from_sweep = a.ending_angle - a.starting_angle;
                let to_sweep = b.ending_angle - b.starting_angle;
                let (aligned_from_start, aligned_from_sweep) = align_arc_endpoints_rad(
                    a.starting_angle,
                    from_sweep,
                    b.starting_angle,
                    to_sweep,
                );
                let starting_angle =
                    aligned_from_start + (b.starting_angle - aligned_from_start) * t;
                let sweep = aligned_from_sweep + (to_sweep - aligned_from_sweep) * t;
                KeyframeValue::Arc(ArcData {
                    starting_angle,
                    ending_angle: starting_angle + sweep,
                    inner_radius: a.inner_radius + (b.inner_radius - a.inner_radius) * t,
                })
            }
            (KeyframeValue::Gradient(a), KeyframeValue::Gradient(b)) => {
                KeyframeValue::Gradient(interpolate_gradient_stops(a, b, t))
            }
            (KeyframeValue::Color(a), KeyframeValue::Gradient(b)) => {
                if t <= 0.0 {
                    return KeyframeValue::Color(*a);
                }
                if t >= 1.0 {
                    return KeyframeValue::Gradient(b.clone());
                }
                let lifted = solid_as_gradient_stops(*a, b);
                KeyframeValue::Gradient(interpolate_gradient_stops(&lifted, b, t))
            }
            (KeyframeValue::Gradient(a), KeyframeValue::Color(b)) => {
                if t <= 0.0 {
                    return KeyframeValue::Gradient(a.clone());
                }
                if t >= 1.0 {
                    return KeyframeValue::Color(*b);
                }
                let lifted = solid_as_gradient_stops(*b, a);
                KeyframeValue::Gradient(interpolate_gradient_stops(a, &lifted, t))
            }
            (KeyframeValue::Shadow(a), KeyframeValue::Shadow(b)) => {
                if t <= 0.0 {
                    return KeyframeValue::Shadow(*a);
                }
                if t >= 1.0 {
                    return KeyframeValue::Shadow(*b);
                }
                KeyframeValue::Shadow(a.lerp(b, t))
            }
            (KeyframeValue::Shadows(a), KeyframeValue::Shadows(b)) => {
                if t <= 0.0 {
                    return KeyframeValue::Shadows(a.clone());
                }
                if t >= 1.0 {
                    return KeyframeValue::Shadows(b.clone());
                }
                let max_len = a.len().max(b.len());
                let mut out = Vec::with_capacity(max_len);
                for i in 0..max_len {
                    match (a.get(i), b.get(i)) {
                        (Some(f), Some(to)) if f.inset == to.inset => out.push(f.lerp(to, t)),
                        (Some(f), Some(to)) => {
                            out.push(f.lerp(&f.transparent_like(), t));
                            out.push(to.transparent_like().lerp(to, t));
                        }
                        (Some(f), None) => out.push(f.lerp(&f.transparent_like(), t)),
                        (None, Some(to)) => out.push(to.transparent_like().lerp(to, t)),
                        (None, None) => {}
                    }
                }
                KeyframeValue::Shadows(out)
            }
            (KeyframeValue::Transform(a), KeyframeValue::Transform(b)) => {
                if t <= 0.0 {
                    return KeyframeValue::Transform(*a);
                }
                if t >= 1.0 {
                    return KeyframeValue::Transform(*b);
                }
                KeyframeValue::Transform(interpolate_transform_2d(a, b, t))
            }
            (KeyframeValue::MeterData(a), KeyframeValue::MeterData(b)) => {
                if t <= 0.0 {
                    return KeyframeValue::MeterData(*a);
                }
                if t >= 1.0 {
                    return KeyframeValue::MeterData(*b);
                }
                let delta_start = shortest_angle_delta(a.start_angle, b.start_angle, 180.0);
                let start_angle = a.start_angle + delta_start * t;
                let from_sweep = a.end_angle - a.start_angle;
                let to_sweep = b.end_angle - b.start_angle;
                let sweep = from_sweep + (to_sweep - from_sweep) * t;
                KeyframeValue::MeterData(MeterData {
                    value: a.value + (b.value - a.value) * t,
                    start_angle,
                    end_angle: start_angle + sweep,
                    corner_radius: a.corner_radius + (b.corner_radius - a.corner_radius) * t,
                    discrete: if t < 0.5 { a.discrete } else { b.discrete },
                    discrete_value: a.discrete_value + (b.discrete_value - a.discrete_value) * t,
                })
            }
            // None <-> value fades cleanly via zero-alpha / zero-weight endpoints.
            (KeyframeValue::None, other) => match other.transparent_or_zero() {
                Some(zero) => {
                    if t <= 0.0 {
                        KeyframeValue::None
                    } else if t >= 1.0 {
                        other.clone()
                    } else {
                        zero.interpolate(other, t)
                    }
                }
                None => KeyframeValue::None,
            },
            (this, KeyframeValue::None) => match this.transparent_or_zero() {
                Some(zero) => {
                    if t <= 0.0 {
                        this.clone()
                    } else if t >= 1.0 {
                        KeyframeValue::None
                    } else {
                        this.interpolate(&zero, t)
                    }
                }
                None => this.clone(),
            },
            _ => self.clone(),
        }
    }

    fn transparent_or_zero(&self) -> Option<KeyframeValue> {
        match self {
            KeyframeValue::Color(c) => Some(KeyframeValue::Color(c.transparent())),
            KeyframeValue::Gradient(g) => Some(KeyframeValue::Gradient(transparent_stops(g))),
            KeyframeValue::Shadow(s) => Some(KeyframeValue::Shadow(s.transparent_like())),
            KeyframeValue::Shadows(ss) => {
                Some(KeyframeValue::Shadows(ss.iter().map(ShadowData::transparent_like).collect()))
            }
            KeyframeValue::Scalar(_) => Some(KeyframeValue::Scalar(0.0)),
            KeyframeValue::StrokeWeights(_) => Some(KeyframeValue::StrokeWeights([0.0; 4])),
            _ => None,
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
            if let Some(first) = self.keyframes.first() {
                if first.fraction <= 0.0 {
                    return (&first.value, &first.value, 0.0);
                }
            }
            return (start_value, start_value, 0.0);
        }
        if fraction >= 1.0 {
            if let Some(last) = self.keyframes.last() {
                if last.fraction >= 1.0 {
                    return (&last.value, &last.value, 1.0);
                }
            }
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

    /// Interpolates an angle in degrees across the timeline. When `shortest_path` is true (e.g.
    /// for matrix-decomposed rotations wrapped in `[-180°, 180°]`), normalizes the segment delta
    /// modulo 360° into `[-180°, 180°]` so angles crossing `±180°` do not spin the long way around.
    pub fn interpolate_angle_degrees(
        &self,
        start_deg: f32,
        end_deg: f32,
        fraction: f32,
        shortest_path: bool,
    ) -> f32 {
        let start = KeyframeValue::Scalar(start_deg);
        let end = KeyframeValue::Scalar(end_deg);
        let (kf1, kf2, t) = self.get_keyframe_segment(&start, &end, fraction, false);
        match (kf1, kf2) {
            (KeyframeValue::Scalar(a), KeyframeValue::Scalar(b)) => {
                if shortest_path {
                    a + shortest_angle_delta(*a, *b, 180.0) * t
                } else {
                    a + (b - a) * t
                }
            }
            _ => match kf1.interpolate(kf2, t) {
                KeyframeValue::Scalar(v) => v,
                _ => start_deg,
            },
        }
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
    FillImageTransform(usize),
    StrokeSolid(usize),
    StrokeGradient(usize),
    StrokeWeight,
    StrokeTopWeight,
    StrokeRightWeight,
    StrokeBottomWeight,
    StrokeLeftWeight,
    StrokeWeights,
    ArcData,
    Rotation,
    ScaleX,
    ScaleY,
    TextColor,
    FontSize,
    FontWeight,
    LetterSpacing,
    BoxShadow,
    TextShadow,
    ShaderFallbackColor,
    ShaderUniform(String),
    MeterData,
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
            AnimatableProperty::StrokeTopWeight => "StrokeTopWeight".to_string(),
            AnimatableProperty::StrokeRightWeight => "StrokeRightWeight".to_string(),
            AnimatableProperty::StrokeBottomWeight => "StrokeBottomWeight".to_string(),
            AnimatableProperty::StrokeLeftWeight => "StrokeLeftWeight".to_string(),
            AnimatableProperty::StrokeWeights => "StrokeWeights".to_string(),
            AnimatableProperty::Rotation => "Rotation".to_string(),
            AnimatableProperty::ScaleX => "ScaleX".to_string(),
            AnimatableProperty::ScaleY => "ScaleY".to_string(),
            AnimatableProperty::FillSolid(idx) => format!("FillSolid:{idx}"),
            AnimatableProperty::FillGradient(idx) => format!("FillGradient:{idx}"),
            AnimatableProperty::FillImageTransform(idx) => format!("FillImageTransform:{idx}"),
            AnimatableProperty::StrokeSolid(idx) => format!("StrokeSolid:{idx}"),
            AnimatableProperty::StrokeGradient(idx) => format!("StrokeGradient:{idx}"),
            AnimatableProperty::TextColor => "TextColor".to_string(),
            AnimatableProperty::FontSize => "FontSize".to_string(),
            AnimatableProperty::FontWeight => "FontWeight".to_string(),
            AnimatableProperty::LetterSpacing => "LetterSpacing".to_string(),
            AnimatableProperty::BoxShadow => "BoxShadow".to_string(),
            AnimatableProperty::TextShadow => "TextShadow".to_string(),
            AnimatableProperty::ShaderFallbackColor => "ShaderFallbackColor".to_string(),
            AnimatableProperty::ShaderUniform(name) => format!("shaderUniform.{name}"),
            AnimatableProperty::MeterData => "MeterData".to_string(),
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
            "strokeTopWeight" | "StrokeTopWeight" => Ok(AnimatableProperty::StrokeTopWeight),
            "strokeRightWeight" | "StrokeRightWeight" => Ok(AnimatableProperty::StrokeRightWeight),
            "strokeBottomWeight" | "StrokeBottomWeight" => {
                Ok(AnimatableProperty::StrokeBottomWeight)
            }
            "strokeLeftWeight" | "StrokeLeftWeight" => Ok(AnimatableProperty::StrokeLeftWeight),
            "strokeWeights" | "StrokeWeights" => Ok(AnimatableProperty::StrokeWeights),
            "rotation" | "Rotation" => Ok(AnimatableProperty::Rotation),
            "scaleX" | "ScaleX" => Ok(AnimatableProperty::ScaleX),
            "scaleY" | "ScaleY" => Ok(AnimatableProperty::ScaleY),
            "textColor" | "TextColor" => Ok(AnimatableProperty::TextColor),
            "fontSize" | "FontSize" => Ok(AnimatableProperty::FontSize),
            "fontWeight" | "FontWeight" => Ok(AnimatableProperty::FontWeight),
            "letterSpacing" | "LetterSpacing" => Ok(AnimatableProperty::LetterSpacing),
            "boxShadow" | "BoxShadow" => Ok(AnimatableProperty::BoxShadow),
            "textShadow" | "TextShadow" => Ok(AnimatableProperty::TextShadow),
            "shaderFallbackColor" | "ShaderFallbackColor" => {
                Ok(AnimatableProperty::ShaderFallbackColor)
            }
            "meterData" | "MeterData" => Ok(AnimatableProperty::MeterData),
            _ => {
                if let Some(name) = s.strip_prefix("shaderUniform.") {
                    if !name.is_empty() {
                        return Ok(AnimatableProperty::ShaderUniform(name.to_string()));
                    }
                }
                if let Some((prefix, idx_str)) = s.split_once(':') {
                    if let Ok(idx) = idx_str.parse::<usize>() {
                        match prefix {
                            "FillSolid" => return Ok(AnimatableProperty::FillSolid(idx)),
                            "FillGradient" => return Ok(AnimatableProperty::FillGradient(idx)),
                            "FillImageTransform" => {
                                return Ok(AnimatableProperty::FillImageTransform(idx))
                            }
                            "StrokeSolid" => return Ok(AnimatableProperty::StrokeSolid(idx)),
                            "StrokeGradient" => return Ok(AnimatableProperty::StrokeGradient(idx)),
                            _ => {}
                        }
                    }
                }
                let parts: Vec<&str> = s.split('.').collect();
                match parts.as_slice() {
                    [prefix, idx_str, type_str] => {
                        if let Ok(idx) = idx_str.parse::<usize>() {
                            match (*prefix, *type_str) {
                                ("fills", "solid") => {
                                    return Ok(AnimatableProperty::FillSolid(idx))
                                }
                                ("fills", "gradient") => {
                                    return Ok(AnimatableProperty::FillGradient(idx))
                                }
                                ("fills", "imageTransform") => {
                                    return Ok(AnimatableProperty::FillImageTransform(idx))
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
                    [prefix, idx_str, "gradient", "stops"] => {
                        if let Ok(idx) = idx_str.parse::<usize>() {
                            match *prefix {
                                "fills" => return Ok(AnimatableProperty::FillGradient(idx)),
                                "strokes" => return Ok(AnimatableProperty::StrokeGradient(idx)),
                                _ => {}
                            }
                        }
                    }
                    _ => {}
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

impl From<proto::ShadowValue> for ShadowData {
    fn from(p: proto::ShadowValue) -> Self {
        ShadowData {
            offset_x: p.offset_x,
            offset_y: p.offset_y,
            blur_radius: p.blur_radius,
            spread_radius: p.spread_radius,
            color: p.color.into_option().map(Rgba::from).unwrap_or(Rgba { r: 0, g: 0, b: 0, a: 0 }),
            inset: p.inset,
        }
    }
}

impl From<proto::MeterDataValue> for MeterData {
    fn from(p: proto::MeterDataValue) -> Self {
        MeterData {
            value: p.value,
            start_angle: p.start_angle,
            end_angle: p.end_angle,
            corner_radius: p.corner_radius,
            discrete: p.discrete,
            discrete_value: p.discrete_value,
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
            Some(proto::custom_keyframe_value::Value::StrokeWeights(w)) => {
                KeyframeValue::StrokeWeights([w.top, w.right, w.bottom, w.left])
            }
            Some(proto::custom_keyframe_value::Value::Shadow(s)) => KeyframeValue::Shadow(s.into()),
            Some(proto::custom_keyframe_value::Value::Shadows(ss)) => {
                KeyframeValue::Shadows(ss.shadows.into_iter().map(Into::into).collect())
            }
            Some(proto::custom_keyframe_value::Value::Transform(t)) => {
                KeyframeValue::Transform([t.m00, t.m01, t.m02, t.m10, t.m11, t.m12])
            }
            Some(proto::custom_keyframe_value::Value::MeterData(m)) => {
                KeyframeValue::MeterData(m.into())
            }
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
        let mut keyframes: Vec<ParsedKeyframe> = p.keyframes.into_iter().map(Into::into).collect();
        keyframes.sort_by(|a, b| a.fraction.total_cmp(&b.fraction));
        ParsedTimelineData {
            target_easing: p
                .target_easing
                .as_ref()
                .map(|e| Easing::from(e.clone()))
                .unwrap_or(Easing::Inherit),
            keyframes,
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
            assert_eq!(c.r, 128);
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
            starting_angle: 1.0,
            ending_angle: 2.0,
            inner_radius: 0.8,
        });
        if let KeyframeValue::Arc(mid) = a1.interpolate(&a2, 0.5) {
            assert!((mid.starting_angle - 0.5).abs() < 1e-5);
            assert!((mid.ending_angle - 1.0).abs() < 1e-5);
            assert!((mid.inner_radius - 0.4).abs() < 1e-5);
        } else {
            panic!("Expected Arc");
        }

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
                color: Rgba { r: 128, g: 128, b: 128, a: 255 }
            }])
        );

        // Unequal gradient stop counts resample across combined positions instead of snapping.
        let g3 = KeyframeValue::Gradient(vec![GradientStop {
            position: 0.0,
            color: Rgba { r: 0, g: 0, b: 0, a: 255 },
        }]);
        let g4 = KeyframeValue::Gradient(vec![
            GradientStop { position: 0.0, color: Rgba { r: 0, g: 0, b: 0, a: 255 } },
            GradientStop { position: 1.0, color: Rgba { r: 255, g: 255, b: 255, a: 255 } },
        ]);
        assert_eq!(
            g3.interpolate(&g4, 0.5),
            KeyframeValue::Gradient(vec![
                GradientStop { position: 0.0, color: Rgba { r: 0, g: 0, b: 0, a: 255 } },
                GradientStop { position: 1.0, color: Rgba { r: 128, g: 128, b: 128, a: 255 } },
            ])
        );

        let s = KeyframeValue::Scalar(1.0);
        let c = KeyframeValue::Color(Rgba { r: 0, g: 0, b: 0, a: 255 });
        assert_eq!(s.interpolate(&c, 0.5), s);
    }

    #[test]
    fn test_gradient_unequal_stops_resampling() {
        let g_from = KeyframeValue::Gradient(vec![
            GradientStop { position: 0.0, color: Rgba { r: 0, g: 0, b: 0, a: 255 } },
            GradientStop { position: 1.0, color: Rgba { r: 200, g: 0, b: 0, a: 255 } },
        ]);
        let g_to = KeyframeValue::Gradient(vec![
            GradientStop { position: 0.0, color: Rgba { r: 0, g: 0, b: 0, a: 255 } },
            GradientStop { position: 0.5, color: Rgba { r: 100, g: 200, b: 0, a: 255 } },
            GradientStop { position: 1.0, color: Rgba { r: 200, g: 0, b: 0, a: 255 } },
        ]);
        if let KeyframeValue::Gradient(stops) = g_from.interpolate(&g_to, 0.5) {
            assert_eq!(stops.len(), 3);
            assert!((stops[1].position - 0.5).abs() < 1e-5);
            // At pos=0.5: g_from samples r=100,g=0; g_to has r=100,g=200 => midpoint r=100,g=100.
            assert_eq!(stops[1].color, Rgba { r: 100, g: 100, b: 0, a: 255 });
        } else {
            panic!("Expected Gradient");
        }
    }

    #[test]
    fn test_color_gradient_lift() {
        let solid = KeyframeValue::Color(Rgba { r: 200, g: 0, b: 0, a: 255 });
        let grad = KeyframeValue::Gradient(vec![
            GradientStop { position: 0.0, color: Rgba { r: 0, g: 0, b: 0, a: 255 } },
            GradientStop { position: 1.0, color: Rgba { r: 0, g: 200, b: 0, a: 255 } },
        ]);

        assert_eq!(solid.interpolate(&grad, 0.0), solid);
        assert_eq!(solid.interpolate(&grad, 1.0), grad);
        assert_eq!(
            solid.interpolate(&grad, 0.5),
            KeyframeValue::Gradient(vec![
                GradientStop { position: 0.0, color: Rgba { r: 100, g: 0, b: 0, a: 255 } },
                GradientStop { position: 1.0, color: Rgba { r: 100, g: 100, b: 0, a: 255 } },
            ])
        );

        // Reverse direction: Gradient -> Color
        assert_eq!(grad.interpolate(&solid, 0.0), grad);
        assert_eq!(grad.interpolate(&solid, 1.0), solid);
        assert_eq!(
            grad.interpolate(&solid, 0.5),
            KeyframeValue::Gradient(vec![
                GradientStop { position: 0.0, color: Rgba { r: 100, g: 0, b: 0, a: 255 } },
                GradientStop { position: 1.0, color: Rgba { r: 100, g: 100, b: 0, a: 255 } },
            ])
        );
    }

    #[test]
    fn test_none_fades_smoothly() {
        let color = KeyframeValue::Color(Rgba { r: 200, g: 100, b: 50, a: 200 });
        assert_eq!(KeyframeValue::None.interpolate(&color, 0.0), KeyframeValue::None);
        assert_eq!(KeyframeValue::None.interpolate(&color, 1.0), color);
        assert_eq!(
            KeyframeValue::None.interpolate(&color, 0.5),
            KeyframeValue::Color(Rgba { r: 200, g: 100, b: 50, a: 100 })
        );
        assert_eq!(
            color.interpolate(&KeyframeValue::None, 0.5),
            KeyframeValue::Color(Rgba { r: 200, g: 100, b: 50, a: 100 })
        );

        let grad = KeyframeValue::Gradient(vec![
            GradientStop { position: 0.0, color: Rgba { r: 100, g: 50, b: 20, a: 200 } },
            GradientStop { position: 1.0, color: Rgba { r: 20, g: 80, b: 240, a: 100 } },
        ]);
        assert_eq!(
            KeyframeValue::None.interpolate(&grad, 0.5),
            KeyframeValue::Gradient(vec![
                GradientStop { position: 0.0, color: Rgba { r: 100, g: 50, b: 20, a: 100 } },
                GradientStop { position: 1.0, color: Rgba { r: 20, g: 80, b: 240, a: 50 } },
            ])
        );

        let shadow = ShadowData {
            offset_x: 4.0,
            offset_y: 8.0,
            blur_radius: 10.0,
            spread_radius: 4.0,
            color: Rgba { r: 255, g: 0, b: 0, a: 200 },
            inset: false,
        };
        assert_eq!(
            KeyframeValue::None.interpolate(&KeyframeValue::Shadow(shadow), 0.5),
            KeyframeValue::Shadow(ShadowData {
                offset_x: 4.0,
                offset_y: 8.0,
                blur_radius: 5.0,
                spread_radius: 2.0,
                color: Rgba { r: 255, g: 0, b: 0, a: 100 },
                inset: false,
            })
        );

        let weights = KeyframeValue::StrokeWeights([2.0, 4.0, 6.0, 8.0]);
        assert_eq!(
            KeyframeValue::None.interpolate(&weights, 0.5),
            KeyframeValue::StrokeWeights([1.0, 2.0, 3.0, 4.0])
        );
        assert_eq!(
            weights.interpolate(&KeyframeValue::None, 0.5),
            KeyframeValue::StrokeWeights([1.0, 2.0, 3.0, 4.0])
        );

        let scalar = KeyframeValue::Scalar(10.0);
        assert_eq!(KeyframeValue::None.interpolate(&scalar, 0.5), KeyframeValue::Scalar(5.0));
        assert_eq!(scalar.interpolate(&KeyframeValue::None, 0.5), KeyframeValue::Scalar(5.0));
    }

    #[test]
    fn test_arc_wrap_and_opposite_sweep_alignment() {
        let deg = |d: f32| d.to_radians();
        // Opposite sweep directions: (-60°, +120° sweep => end +60°) -> (-150°, -240° sweep => end -390°)
        let adas = KeyframeValue::Arc(ArcData {
            starting_angle: deg(-60.0),
            ending_angle: deg(60.0),
            inner_radius: 0.98,
        });
        let modern = KeyframeValue::Arc(ArcData {
            starting_angle: deg(-150.0),
            ending_angle: deg(-390.0),
            inner_radius: 0.90,
        });
        if let KeyframeValue::Arc(mid) = adas.interpolate(&modern, 0.5) {
            assert!(
                (mid.starting_angle - deg(-225.0)).abs() < 1e-4,
                "start={}",
                mid.starting_angle.to_degrees()
            );
            let sweep = mid.ending_angle - mid.starting_angle;
            assert!((sweep - deg(-180.0)).abs() < 1e-4, "sweep={}", sweep.to_degrees());
            assert!((mid.inner_radius - 0.94).abs() < 1e-4);
        } else {
            panic!("Expected Arc");
        }

        // Same-sign shortest path wrap: 240° (≡ -120°) -> -150° moves -30°, not -390°.
        let from_wrap = KeyframeValue::Arc(ArcData {
            starting_angle: deg(240.0),
            ending_angle: deg(120.0),
            inner_radius: 0.5,
        });
        if let KeyframeValue::Arc(mid) = from_wrap.interpolate(&modern, 0.5) {
            assert!(
                (mid.starting_angle - deg(-135.0)).abs() < 1e-4,
                "start={}",
                mid.starting_angle.to_degrees()
            );
            let sweep = mid.ending_angle - mid.starting_angle;
            assert!((sweep - deg(-180.0)).abs() < 1e-4, "sweep={}", sweep.to_degrees());
        } else {
            panic!("Expected Arc");
        }
    }

    #[test]
    fn test_shadows_transform_meter_and_stroke_weights_interpolation() {
        let s1 = ShadowData {
            offset_x: 0.0,
            offset_y: 0.0,
            blur_radius: 0.0,
            spread_radius: 0.0,
            color: Rgba { r: 255, g: 0, b: 0, a: 0 },
            inset: false,
        };
        let s2 = ShadowData {
            offset_x: 4.0,
            offset_y: 8.0,
            blur_radius: 10.0,
            spread_radius: 4.0,
            color: Rgba { r: 255, g: 0, b: 0, a: 200 },
            inset: false,
        };
        let s_inset = ShadowData { inset: true, ..s2 };
        if let KeyframeValue::Shadows(list) = KeyframeValue::Shadows(vec![s1])
            .interpolate(&KeyframeValue::Shadows(vec![s2, s_inset]), 0.5)
        {
            assert_eq!(list.len(), 2);
            assert_eq!(list[0].blur_radius, 5.0);
            assert_eq!(list[0].color.a, 100);
            assert!(list[1].inset);
            assert_eq!(list[1].blur_radius, 5.0);
            assert_eq!(list[1].color.a, 100);
        } else {
            panic!("Expected Shadows");
        }

        // Transform 2D pure 90-degree rotation interpolates through 45-degree rotation without scale collapse.
        let id = KeyframeValue::Transform([1.0, 0.0, 0.0, 0.0, 1.0, 0.0]);
        let rot90 = KeyframeValue::Transform([0.0, -1.0, 10.0, 1.0, 0.0, 20.0]);
        if let KeyframeValue::Transform(m) = id.interpolate(&rot90, 0.5) {
            let expected = std::f32::consts::FRAC_1_SQRT_2;
            assert!((m[0] - expected).abs() < 1e-4);
            assert!((m[1] + expected).abs() < 1e-4);
            assert!((m[2] - 5.0).abs() < 1e-4);
            assert!((m[3] - expected).abs() < 1e-4);
            assert!((m[4] - expected).abs() < 1e-4);
            assert!((m[5] - 10.0).abs() < 1e-4);
        } else {
            panic!("Expected Transform");
        }

        // MeterData shortest angular start + linear sweep
        let m1 = KeyframeValue::MeterData(MeterData {
            value: 0.0,
            start_angle: 240.0,
            end_angle: 120.0,
            corner_radius: 10.0,
            discrete: false,
            discrete_value: 20.0,
        });
        let m2 = KeyframeValue::MeterData(MeterData {
            value: 100.0,
            start_angle: -150.0,
            end_angle: -390.0,
            corner_radius: 4.0,
            discrete: true,
            discrete_value: 40.0,
        });
        if let KeyframeValue::MeterData(mid) = m1.interpolate(&m2, 0.5) {
            assert!((mid.value - 50.0).abs() < 1e-4);
            assert!((mid.start_angle - 225.0).abs() < 1e-4);
            assert!(((mid.end_angle - mid.start_angle) - (-180.0)).abs() < 1e-4);
            assert!((mid.corner_radius - 7.0).abs() < 1e-4);
            assert!(mid.discrete);
            assert!((mid.discrete_value - 30.0).abs() < 1e-4);
        } else {
            panic!("Expected MeterData");
        }

        // StrokeWeights <-> Scalar
        let sw = KeyframeValue::StrokeWeights([2.0, 4.0, 6.0, 8.0]);
        assert_eq!(
            KeyframeValue::Scalar(2.0).interpolate(&sw, 0.5),
            KeyframeValue::StrokeWeights([2.0, 3.0, 4.0, 5.0])
        );
    }

    #[test]
    fn test_interpolate_angle_degrees() {
        let timeline = ParsedTimelineData { target_easing: Easing::Linear, keyframes: vec![] };
        // Shortest path across +-180: 170 -> -170 moves +20 deg, midpoint 180.
        let mid_short = timeline.interpolate_angle_degrees(170.0, -170.0, 0.5, true);
        assert!((mid_short - 180.0).abs() < 1e-4, "mid_short={mid_short}");
        // Exact +180 boundary: 0 -> 180 at t=0.5 yields +90.0 (not -90.0).
        let mid_180 = timeline.interpolate_angle_degrees(0.0, 180.0, 0.5, true);
        assert!((mid_180 - 90.0).abs() < 1e-4, "mid_180={mid_180}");
        // Wrapped half-turn: 0 -> 540 wraps -180 to +180, midpoint +90.0.
        let mid_540 = timeline.interpolate_angle_degrees(0.0, 540.0, 0.5, true);
        assert!((mid_540 - 90.0).abs() < 1e-4, "mid_540={mid_540}");
        // Multi-turn linear: 0 -> 720 midpoint 360.
        let mid_linear = timeline.interpolate_angle_degrees(0.0, 720.0, 0.5, false);
        assert!((mid_linear - 360.0).abs() < 1e-4, "mid_linear={mid_linear}");
    }

    #[test]
    fn test_proto_custom_timeline_sorts_keyframes_by_fraction() {
        let make_kf = |fraction: f32, val: f32| proto::CustomKeyframe {
            fraction,
            value: Some(proto::CustomKeyframeValue {
                value: Some(proto::custom_keyframe_value::Value::Scalar(val)),
                ..Default::default()
            })
            .into(),
            ..Default::default()
        };
        let proto_tl = proto::CustomTimeline {
            keyframes: vec![make_kf(1.0, 90.0), make_kf(0.5, 50.0), make_kf(0.0, 10.0)],
            ..Default::default()
        };
        let parsed = ParsedTimelineData::from(proto_tl);
        let fractions: Vec<f32> = parsed.keyframes.iter().map(|k| k.fraction).collect();
        assert_eq!(fractions, vec![0.0, 0.5, 1.0]);

        let start = KeyframeValue::Scalar(0.0);
        let end = KeyframeValue::Scalar(100.0);
        assert_eq!(parsed.interpolate(&start, &end, 0.0), KeyframeValue::Scalar(10.0));
        assert_eq!(parsed.interpolate(&start, &end, 1.0), KeyframeValue::Scalar(90.0));
    }

    #[test]
    fn test_proto_conversions_new_variants() {
        let sw_proto = proto::CustomKeyframeValue {
            value: Some(proto::custom_keyframe_value::Value::StrokeWeights(
                proto::StrokeWeightsValue {
                    top: 1.0,
                    right: 2.0,
                    bottom: 3.0,
                    left: 4.0,
                    ..Default::default()
                },
            )),
            ..Default::default()
        };
        assert_eq!(
            KeyframeValue::from(sw_proto),
            KeyframeValue::StrokeWeights([1.0, 2.0, 3.0, 4.0])
        );

        let shadow_proto = proto::ShadowValue {
            offset_x: 1.0,
            offset_y: 2.0,
            blur_radius: 3.0,
            spread_radius: 4.0,
            color: Some(proto::RgbaValue { r: 10, g: 20, b: 30, a: 40, ..Default::default() })
                .into(),
            inset: true,
            ..Default::default()
        };
        let kv_shadow = KeyframeValue::from(proto::CustomKeyframeValue {
            value: Some(proto::custom_keyframe_value::Value::Shadow(shadow_proto.clone())),
            ..Default::default()
        });
        assert_eq!(
            kv_shadow,
            KeyframeValue::Shadow(ShadowData {
                offset_x: 1.0,
                offset_y: 2.0,
                blur_radius: 3.0,
                spread_radius: 4.0,
                color: Rgba { r: 10, g: 20, b: 30, a: 40 },
                inset: true,
            })
        );

        let kv_shadows = KeyframeValue::from(proto::CustomKeyframeValue {
            value: Some(proto::custom_keyframe_value::Value::Shadows(proto::ShadowListValue {
                shadows: vec![shadow_proto],
                ..Default::default()
            })),
            ..Default::default()
        });
        assert!(matches!(kv_shadows, KeyframeValue::Shadows(v) if v.len() == 1));

        let kv_transform = KeyframeValue::from(proto::CustomKeyframeValue {
            value: Some(proto::custom_keyframe_value::Value::Transform(proto::Transform2DValue {
                m00: 1.0,
                m01: 2.0,
                m02: 3.0,
                m10: 4.0,
                m11: 5.0,
                m12: 6.0,
                ..Default::default()
            })),
            ..Default::default()
        });
        assert_eq!(kv_transform, KeyframeValue::Transform([1.0, 2.0, 3.0, 4.0, 5.0, 6.0]));

        let kv_meter = KeyframeValue::from(proto::CustomKeyframeValue {
            value: Some(proto::custom_keyframe_value::Value::MeterData(proto::MeterDataValue {
                value: 0.5,
                start_angle: -120.0,
                end_angle: 120.0,
                corner_radius: 4.0,
                discrete: true,
                discrete_value: 10.0,
                ..Default::default()
            })),
            ..Default::default()
        });
        assert_eq!(
            kv_meter,
            KeyframeValue::MeterData(MeterData {
                value: 0.5,
                start_angle: -120.0,
                end_angle: 120.0,
                corner_radius: 4.0,
                discrete: true,
                discrete_value: 10.0,
            })
        );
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
            "fills.0.gradient".parse::<AnimatableProperty>().unwrap(),
            AnimatableProperty::FillGradient(0)
        );
        assert_eq!(
            "fills.0.gradient.stops".parse::<AnimatableProperty>().unwrap(),
            AnimatableProperty::FillGradient(0)
        );
        assert_eq!(
            "fills.2.imageTransform".parse::<AnimatableProperty>().unwrap(),
            AnimatableProperty::FillImageTransform(2)
        );
        assert_eq!(
            "FillImageTransform:2".parse::<AnimatableProperty>().unwrap(),
            AnimatableProperty::FillImageTransform(2)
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
            "strokes.0.gradient.stops".parse::<AnimatableProperty>().unwrap(),
            AnimatableProperty::StrokeGradient(0)
        );
        assert_eq!(
            "strokeTopWeight".parse::<AnimatableProperty>().unwrap(),
            AnimatableProperty::StrokeTopWeight
        );
        assert_eq!(
            "strokeRightWeight".parse::<AnimatableProperty>().unwrap(),
            AnimatableProperty::StrokeRightWeight
        );
        assert_eq!(
            "strokeBottomWeight".parse::<AnimatableProperty>().unwrap(),
            AnimatableProperty::StrokeBottomWeight
        );
        assert_eq!(
            "strokeLeftWeight".parse::<AnimatableProperty>().unwrap(),
            AnimatableProperty::StrokeLeftWeight
        );
        assert_eq!(
            "strokeWeights".parse::<AnimatableProperty>().unwrap(),
            AnimatableProperty::StrokeWeights
        );
        assert_eq!(
            "textColor".parse::<AnimatableProperty>().unwrap(),
            AnimatableProperty::TextColor
        );
        assert_eq!("fontSize".parse::<AnimatableProperty>().unwrap(), AnimatableProperty::FontSize);
        assert_eq!(
            "fontWeight".parse::<AnimatableProperty>().unwrap(),
            AnimatableProperty::FontWeight
        );
        assert_eq!(
            "letterSpacing".parse::<AnimatableProperty>().unwrap(),
            AnimatableProperty::LetterSpacing
        );
        assert_eq!(
            "boxShadow".parse::<AnimatableProperty>().unwrap(),
            AnimatableProperty::BoxShadow
        );
        assert_eq!(
            "textShadow".parse::<AnimatableProperty>().unwrap(),
            AnimatableProperty::TextShadow
        );
        assert_eq!(
            "shaderFallbackColor".parse::<AnimatableProperty>().unwrap(),
            AnimatableProperty::ShaderFallbackColor
        );
        assert_eq!(
            "shaderUniform.u_time".parse::<AnimatableProperty>().unwrap(),
            AnimatableProperty::ShaderUniform("u_time".to_string())
        );
        assert_eq!(
            "meterData".parse::<AnimatableProperty>().unwrap(),
            AnimatableProperty::MeterData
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
    fn test_get_keyframe_segment_explicit_boundary_keyframes() {
        let timeline = ParsedTimelineData {
            target_easing: Easing::Linear,
            keyframes: vec![
                ParsedKeyframe {
                    fraction: 0.0,
                    value: KeyframeValue::Scalar(10.0),
                    easing: Easing::Linear,
                },
                ParsedKeyframe {
                    fraction: 0.5,
                    value: KeyframeValue::Scalar(50.0),
                    easing: Easing::Linear,
                },
                ParsedKeyframe {
                    fraction: 1.0,
                    value: KeyframeValue::Scalar(90.0),
                    easing: Easing::Linear,
                },
            ],
        };

        let start = KeyframeValue::Scalar(0.0);
        let end = KeyframeValue::Scalar(100.0);

        let (k1, k2, t) = timeline.get_keyframe_segment(&start, &end, 0.0, false);
        assert_eq!(k1, &KeyframeValue::Scalar(10.0));
        assert_eq!(k2, &KeyframeValue::Scalar(10.0));
        assert_eq!(t, 0.0);
        assert_eq!(timeline.interpolate(&start, &end, 0.0), KeyframeValue::Scalar(10.0));

        let (k1, k2, t) = timeline.get_keyframe_segment(&start, &end, -0.2, false);
        assert_eq!(k1, &KeyframeValue::Scalar(10.0));
        assert_eq!(k2, &KeyframeValue::Scalar(10.0));
        assert_eq!(t, 0.0);

        let (k1, k2, t) = timeline.get_keyframe_segment(&start, &end, 1.0, false);
        assert_eq!(k1, &KeyframeValue::Scalar(90.0));
        assert_eq!(k2, &KeyframeValue::Scalar(90.0));
        assert_eq!(t, 1.0);
        assert_eq!(timeline.interpolate(&start, &end, 1.0), KeyframeValue::Scalar(90.0));

        let (k1, k2, t) = timeline.get_keyframe_segment(&start, &end, 1.5, false);
        assert_eq!(k1, &KeyframeValue::Scalar(90.0));
        assert_eq!(k2, &KeyframeValue::Scalar(90.0));
        assert_eq!(t, 1.0);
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
