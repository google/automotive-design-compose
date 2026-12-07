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

//! Canonical structural-path key codec for `ComponentInfo.overrides_table`.
//!
//! # Wire-Format Contract (`dc_version = 28`, b/561420348)
//!
//! `ComponentInfo.overrides_table` (`map<string, ComponentOverrides>`) stays wire-compatible at
//! `dc_version = 28` and supports both legacy bare-name keys and structural-path keys:
//!
//! - **Root override keys**: Bare `component_info.name` (current producer) or
//!   `component_info.component_set_name` (legacy `.dcf` files).
//! - **Unique direct-descendant keys**: Bare descendant `view.name` when the name is unique across
//!   the placed instance, its reference component, and all variants of its `ComponentSet`, is
//!   non-empty, and does not collide with root keys or [`OVERRIDE_PATH_PREFIX`].
//! - **Structural-path keys**: `"\x1fpath:<seg_0>\x1e<ord_0>\x1f<seg_1>\x1e<ord_1>..."`, used for
//!   colliding descendants (same name across containers, duplicate siblings, cross-variant
//!   collisions, or root-key collisions) and any overrides recorded in outer ancestor scopes for
//!   nested component instances or their descendants.
//!
//! Each segment `<seg_i>` is a Figma layer name with ASCII control delimiters escaped bijectively
//! (NUL-free UTF-8):
//! - `'\x1b'` -> `"\x1b\x1b"`
//! - `'\x1f'` -> `"\x1bF"`
//! - `'\x1e'` -> `"\x1bE"`
//!
//! `<ord_i>` is the 0-based ordinal among siblings sharing the exact same unescaped `name` under the
//! same parent container.
//!
//! This grammar is mirrored verbatim by `OverridePathKey` in Kotlin (`SquooshOverrides.kt`).

use std::borrow::Cow;
use std::fmt::Write as _;

// LINT.IfChange(override_key_wire_format)
/// Prefix distinguishing encoded structural-path keys from legacy bare-name keys.
pub const OVERRIDE_PATH_PREFIX: &str = "\x1fpath:";
/// Delimiter separating consecutive `(name, sibling_ordinal)` segments in an encoded path key.
pub const OVERRIDE_PATH_SEGMENT_SEP: char = '\x1f';
/// Delimiter separating an escaped segment name from its 0-based same-name sibling ordinal.
pub const OVERRIDE_PATH_ORDINAL_SEP: char = '\x1e';
/// Escape character used inside segment names before delimiter escaping.
pub const OVERRIDE_PATH_ESCAPE: char = '\x1b';
// LINT.ThenChange(designcompose/src/main/java/com/android/designcompose/squoosh/SquooshOverrides.kt:override_key_wire_format)

/// Returns `true` if `key` uses the encoded structural-path format.
pub fn is_override_path_key(key: &str) -> bool {
    key.starts_with(OVERRIDE_PATH_PREFIX)
}

fn escape_segment(name: &str) -> Cow<'_, str> {
    if !name.contains([OVERRIDE_PATH_ESCAPE, OVERRIDE_PATH_SEGMENT_SEP, OVERRIDE_PATH_ORDINAL_SEP])
    {
        return Cow::Borrowed(name);
    }
    let mut out = String::with_capacity(name.len() + 4);
    for ch in name.chars() {
        match ch {
            OVERRIDE_PATH_ESCAPE => out.push_str("\x1b\x1b"),
            OVERRIDE_PATH_SEGMENT_SEP => out.push_str("\x1bF"),
            OVERRIDE_PATH_ORDINAL_SEP => out.push_str("\x1bE"),
            other => out.push(other),
        }
    }
    Cow::Owned(out)
}

/// Encodes a non-empty relative path of `(node_name, same_name_sibling_ordinal)` segments.
///
/// # Panics
/// Panics in debug assertions if `segments` is empty.
pub fn encode_override_path(segments: &[(&str, usize)]) -> String {
    debug_assert!(!segments.is_empty(), "override path requires at least one segment");
    let mut out = String::from(OVERRIDE_PATH_PREFIX);
    for (idx, (name, ordinal)) in segments.iter().enumerate() {
        if idx > 0 {
            out.push(OVERRIDE_PATH_SEGMENT_SEP);
        }
        out.push_str(&escape_segment(name));
        out.push(OVERRIDE_PATH_ORDINAL_SEP);
        let _ = write!(out, "{ordinal}");
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    // Kept test-only until downstream consumers (e.g., HAR / dcf_info) need key decoding/display.
    fn unescape_segment(escaped: &str) -> Option<String> {
        if !escaped.contains(OVERRIDE_PATH_ESCAPE) {
            if escaped.contains([OVERRIDE_PATH_SEGMENT_SEP, OVERRIDE_PATH_ORDINAL_SEP]) {
                return None;
            }
            return Some(escaped.to_string());
        }
        let mut out = String::with_capacity(escaped.len());
        let mut chars = escaped.chars();
        while let Some(ch) = chars.next() {
            if ch == OVERRIDE_PATH_ESCAPE {
                match chars.next() {
                    Some(OVERRIDE_PATH_ESCAPE) => out.push(OVERRIDE_PATH_ESCAPE),
                    Some('F') => out.push(OVERRIDE_PATH_SEGMENT_SEP),
                    Some('E') => out.push(OVERRIDE_PATH_ORDINAL_SEP),
                    _ => return None,
                }
            } else if ch == OVERRIDE_PATH_SEGMENT_SEP || ch == OVERRIDE_PATH_ORDINAL_SEP {
                return None;
            } else {
                out.push(ch);
            }
        }
        Some(out)
    }

    fn decode_override_path(key: &str) -> Option<Vec<(String, usize)>> {
        let body = key.strip_prefix(OVERRIDE_PATH_PREFIX)?;
        if body.is_empty() {
            return None;
        }
        let mut segments = Vec::new();
        for raw_seg in body.split(OVERRIDE_PATH_SEGMENT_SEP) {
            let (escaped_name, ordinal_str) = raw_seg.split_once(OVERRIDE_PATH_ORDINAL_SEP)?;
            if ordinal_str.is_empty() || ordinal_str.contains(OVERRIDE_PATH_ORDINAL_SEP) {
                return None;
            }
            let ordinal = ordinal_str.parse::<usize>().ok()?;
            let name = unescape_segment(escaped_name)?;
            segments.push((name, ordinal));
        }
        Some(segments)
    }

    fn sanitize_control_chars(s: &str) -> String {
        if !s.chars().any(char::is_control) {
            return s.to_string();
        }
        let mut out = String::with_capacity(s.len());
        for ch in s.chars() {
            if ch.is_control() {
                let _ = write!(out, "\\u{{{:x}}}", ch as u32);
            } else {
                out.push(ch);
            }
        }
        out
    }

    fn format_override_key_for_display(key: &str) -> String {
        if let Some(segments) = decode_override_path(key) {
            segments
                .into_iter()
                .map(|(name, ordinal)| format!("{}[{ordinal}]", sanitize_control_chars(&name)))
                .collect::<Vec<_>>()
                .join(" > ")
        } else {
            sanitize_control_chars(key)
        }
    }

    #[test]
    fn test_golden_wire_vectors() {
        let cases: &[(&[(&str, usize)], &str)] = &[
            (&[("Label", 0)], "\x1fpath:Label\x1e0"),
            (&[("Header", 0), ("Label", 1)], "\x1fpath:Header\x1e0\x1fLabel\x1e1"),
            (
                &[("#btn", 0), ("Row", 1), ("Icon 🎨", 2)],
                "\x1fpath:#btn\x1e0\x1fRow\x1e1\x1fIcon 🎨\x1e2",
            ),
            (&[("Esc\x1bSeg\x1fA\x1eB", 3)], "\x1fpath:Esc\x1b\x1bSeg\x1bFA\x1bEB\x1e3"),
            (&[("", 0), ("Leaf", 0)], "\x1fpath:\x1e0\x1fLeaf\x1e0"),
            (
                &[("Item", 0), ("Sub", 0), ("Leaf", 1)],
                "\x1fpath:Item\x1e0\x1fSub\x1e0\x1fLeaf\x1e1",
            ),
        ];

        for (segments, expected_wire) in cases {
            let encoded = encode_override_path(segments);
            assert_eq!(encoded, *expected_wire);
            assert!(is_override_path_key(&encoded));
            assert!(!encoded.contains('\0'));

            let decoded = decode_override_path(&encoded).expect("valid encoded path must decode");
            let decoded_refs: Vec<(&str, usize)> =
                decoded.iter().map(|(n, o)| (n.as_str(), *o)).collect();
            assert_eq!(decoded_refs.as_slice(), *segments);
        }
    }

    #[test]
    fn test_decode_rejects_bare_and_malformed_keys() {
        assert!(!is_override_path_key("Label"));
        assert_eq!(decode_override_path("Label"), None);
        assert_eq!(decode_override_path(OVERRIDE_PATH_PREFIX), None);
        assert_eq!(decode_override_path("\x1fpath:NoOrdinal"), None);
        assert_eq!(decode_override_path("\x1fpath:Label\x1e"), None);
        assert_eq!(decode_override_path("\x1fpath:Label\x1eabc"), None);
        assert_eq!(decode_override_path("\x1fpath:Label\x1e0\x1e1"), None);
        assert_eq!(decode_override_path("\x1fpath:Bad\x1bXsc\x1e0"), None);
        assert_eq!(decode_override_path("\x1fpath:Bad\x1b\x1e0"), None);
        assert_eq!(decode_override_path("\x1fpath:Header\x1e0\x1f"), None);
    }

    #[test]
    fn test_format_override_key_for_display_sanitizes_control_chars() {
        let path = encode_override_path(&[("Header\x1f", 0), ("Label\x1b", 1)]);
        let formatted = format_override_key_for_display(&path);
        assert_eq!(formatted, "Header\\u{1f}[0] > Label\\u{1b}[1]");
        assert!(!formatted.chars().any(char::is_control));

        let bare = format_override_key_for_display("PlainLabel");
        assert_eq!(bare, "PlainLabel");

        let bare_ctrl = format_override_key_for_display("Bad\x1eName");
        assert_eq!(bare_ctrl, "Bad\\u{1e}Name");
        assert!(!bare_ctrl.chars().any(char::is_control));
    }
}
