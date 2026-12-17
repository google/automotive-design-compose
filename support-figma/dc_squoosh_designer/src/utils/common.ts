/**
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

/**
 * Common utility functions and constants.
 */

export const EPSILON = 0.0001;

/**
 * Converts a hex color string to an RGBA object.
 * Supports "#RRGGBB", "RRGGBB", "#RRGGBBAA", and "RRGGBBAA".
 * @param hex The hex color string.
 * @returns An object with r, g, b, a values (0-255) or null if invalid.
 */
export function hexToRgba(
  hex: string,
): { r: number; g: number; b: number; a: number } | null {
  const result = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})?$/i.exec(
    hex.trim(),
  );
  return result
    ? {
        r: parseInt(result[1], 16),
        g: parseInt(result[2], 16),
        b: parseInt(result[3], 16),
        a: result[4] !== undefined ? parseInt(result[4], 16) : 255,
      }
    : null;
}

/**
 * Converts a hex color string to an RGB object.
 * @param hex The hex color string (e.g., "#RRGGBB", "RRGGBB", or "#RRGGBBAA").
 * @returns An object with r, g, b values (0-255) or null if invalid.
 */
export function hexToRgb(hex: string): { r: number; g: number; b: number } | null {
  const rgba = hexToRgba(hex);
  return rgba ? { r: rgba.r, g: rgba.g, b: rgba.b } : null;
}

function clampByte(v: number): number {
  return Math.max(0, Math.min(255, Math.round(v)));
}

/**
 * Converts RGB values to a hex color string.
 * @param r Red value (0-255).
 * @param g Green value (0-255).
 * @param b Blue value (0-255).
 * @returns The hex color string (e.g., "#RRGGBB").
 */
export function rgbToHex(r: number, g: number, b: number): string {
  const cr = clampByte(r);
  const cg = clampByte(g);
  const cb = clampByte(b);
  return "#" + ((1 << 24) + (cr << 16) + (cg << 8) + cb).toString(16).slice(1);
}

/**
 * Converts RGBA values (0-255) to a hex color string.
 * Emits "#RRGGBB" when alpha is omitted or fully opaque (255), and "#RRGGBBAA" otherwise.
 */
export function rgbaToHex(
  r: number,
  g: number,
  b: number,
  a?: number,
): string {
  const base = rgbToHex(r, g, b);
  if (a === undefined) {
    return base;
  }
  const ca = clampByte(a);
  if (ca >= 255) {
    return base;
  }
  const alphaHex = ca.toString(16).padStart(2, "0");
  return `${base}${alphaHex}`;
}

/**
 * Returns a fully transparent counterpart of a hex color, preserving RGB channels.
 */
export function transparentColor(color: string): string {
  const rgba = hexToRgba(color);
  if (!rgba) return "#00000000";
  return rgbaToHex(rgba.r, rgba.g, rgba.b, 0);
}

/**
 * Interpolates between two hex colors (supporting #RRGGBB and #RRGGBBAA).
 * @param color1 The start hex color.
 * @param color2 The end hex color.
 * @param factor The interpolation factor (0-1).
 * @returns The interpolated hex color.
 */
export function interpolateColor(
  color1: string,
  color2: string,
  factor: number,
): string {
  const rgba1 = hexToRgba(color1);
  const rgba2 = hexToRgba(color2);
  if (!rgba1 || !rgba2) return color1; // Fallback

  const r = Math.round(rgba1.r + factor * (rgba2.r - rgba1.r));
  const g = Math.round(rgba1.g + factor * (rgba2.g - rgba1.g));
  const b = Math.round(rgba1.b + factor * (rgba2.b - rgba1.b));
  const a = Math.round(rgba1.a + factor * (rgba2.a - rgba1.a));

  return rgbaToHex(r, g, b, a);
}

/**
 * Converts a color object with 0-1 range to a hex string (preserving alpha if < 1).
 * @param color The color object with r, g, b (and optional a) values between 0 and 1.
 * @returns The hex color string (e.g., "#RRGGBB" or "#RRGGBBAA").
 */
export function colorToHex(color: {
  r: number;
  g: number;
  b: number;
  a?: number;
}): string {
  return rgbaToHex(
    color.r * 255,
    color.g * 255,
    color.b * 255,
    color.a !== undefined ? color.a * 255 : undefined,
  );
}

/**
 * Wraps an angular delta in degrees into [-180, 180).
 */
export function wrapAngleDeltaDegrees(delta: number): number {
  return ((((delta + 180) % 360) + 360) % 360) - 180;
}

/**
 * Wraps an angular delta in radians into [-PI, PI).
 */
export function wrapAngleDeltaRadians(delta: number): number {
  const tau = 2 * Math.PI;
  return ((((delta + Math.PI) % tau) + tau) % tau) - Math.PI;
}

/**
 * Multiplies two 2D affine transform matrices.
 * Matrix A * Matrix B.
 * @param m1 The first matrix [[a1, c1, tx1], [b1, d1, ty1]].
 * @param m2 The second matrix [[a2, c2, tx2], [b2, d2, ty2]].
 * @returns The result matrix.
 */
export function multiplyMatrix(m1: number[][], m2: number[][]): number[][] {
  const [a1, c1, tx1] = m1[0];
  const [b1, d1, ty1] = m1[1];
  const [a2, c2, tx2] = m2[0];
  const [b2, d2, ty2] = m2[1];

  return [
    [
      a1 * a2 + c1 * b2,
      a1 * c2 + c1 * d2,
      a1 * tx2 + c1 * ty2 + tx1,
    ],
    [
      b1 * a2 + d1 * b2,
      b1 * c2 + d1 * d2,
      b1 * tx2 + d1 * ty2 + ty1,
    ],
  ];
}

/**
 * Inverts a 2D affine transform matrix.
 * @param m The matrix to invert [[a, c, tx], [b, d, ty]].
 * @returns The inverted matrix, or null if not invertible.
 */
export function invertMatrix(m: number[][]): number[][] | null {
  const [a, c, tx] = m[0];
  const [b, d, ty] = m[1];

  const det = a * d - b * c;
  if (Math.abs(det) < 1e-6) return null;

  const invDet = 1 / det;

  return [
    [
      d * invDet,
      -c * invDet,
      (c * ty - d * tx) * invDet,
    ],
    [
      -b * invDet,
      a * invDet,
      (b * tx - a * ty) * invDet,
    ],
  ];
}

/**
 * Decomposes a 2D affine transform matrix into translation, rotation, and scale.
 * Rotation is returned in degrees, CCW-positive in screen Y-down coordinates
 * (+90 maps (1, 0) -> (0, -1)), matching Figma `node.rotation`.
 * @param matrix The 2D matrix as [[a, c, e], [b, d, f]].
 * @returns The decomposed transform.
 */
export function decomposeMatrix(matrix: number[][]) {
  const [a, c, e] = matrix[0];
  const [b, d, f] = matrix[1];
  const delta = a * d - b * c;
  const translateX = e,
    translateY = f;
  let angle = 0,
    scaleX = 1,
    scaleY = 1;
  if (a !== 0 || b !== 0) {
    const r = Math.sqrt(a * a + b * b);
    angle = -Math.atan2(b, a);
    scaleX = r;
    scaleY = delta / r;
  } else if (c !== 0 || d !== 0) {
    const s = Math.sqrt(c * c + d * d);
    angle = Math.atan2(c, d);
    scaleX = delta / s;
    scaleY = s;
  }
  const angleDeg = angle * (180 / Math.PI);
  return {
    translateX,
    translateY,
    angle: angleDeg === 0 ? 0 : angleDeg,
    scaleX,
    scaleY,
  };
}
