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

import { serializeKeyframes, deserializeKeyframes } from '../../src/timeline/serialization';
import { serializeNode } from '../../src/plugin/serialize';
import { updateFigmaPreview } from '../../src/plugin/preview';
import { getNodePropertyValue } from '../../src/utils/nodeProperty';

describe('serialization', () => {
    const globalWithFigma = global as unknown as { figma?: unknown };
    let originalFigma: unknown;
    let hadFigma = false;

    beforeEach(() => {
        hadFigma = 'figma' in globalWithFigma;
        originalFigma = globalWithFigma.figma;
    });

    afterEach(() => {
        if (hadFigma) {
            globalWithFigma.figma = originalFigma;
        } else {
            delete globalWithFigma.figma;
        }
    });

    it('serializes and deserializes keyframes correctly', () => {
        const keyframes = [
            { fraction: 0, value: 100, easing: 'Linear' as const },
            { fraction: 0.5, value: { x: 10, y: 20 }, easing: 'EaseIn' as const },
            { fraction: 1, value: 'test', easing: 'EaseOut' as const }
        ];
        const targetEasing = 'EaseInOut';

        const serialized = serializeKeyframes(keyframes, targetEasing);

        // Parse as JSON to assert format is standard JSON
        const parsedNode = JSON.parse(serialized);
        expect(parsedNode.targetEasing).toBe(targetEasing);
        expect(parsedNode.keyframes.length).toBe(3);

        const deserialized = deserializeKeyframes(serialized);
        expect(deserialized.targetEasing).toBe(targetEasing);
        expect(deserialized.keyframes).toEqual(keyframes);
    });
    
    it('deserializes legacy format correctly', () => {
        const legacyString = "EaseInOut|0,MTAw,Linear;0.5,eyJ4IjoxMCwieSI6MjB9,EaseIn;1,InRlc3Qi,EaseOut";
        const deserialized = deserializeKeyframes(legacyString);
        expect(deserialized.targetEasing).toBe('EaseInOut');
        expect(deserialized.keyframes.length).toBe(3);
        expect(deserialized.keyframes[0].value).toBe(100);
        expect(deserialized.keyframes[1].value).toEqual({x: 10, y: 20});
        expect(deserialized.keyframes[2].value).toBe('test');
    });

    it('serializes and deserializes new parity keyframe types (strokeWeights, shadows, transform, meterData)', () => {
        const keyframes = [
            { fraction: 0, value: { top: 1, right: 2, bottom: 3, left: 4 }, easing: 'Linear' as const },
            { fraction: 0.5, value: [{ offsetX: 2, offsetY: 4, blurRadius: 6, spreadRadius: 1, color: '#ff000080', inset: false }], easing: 'EaseIn' as const },
            { fraction: 0.75, value: [[1, 0, 10], [0, 1, 20]], easing: 'EaseOut' as const },
            { fraction: 1, value: { value: 0.5, startAngle: -150, endAngle: -390, cornerRadius: 4, discrete: false, discreteValue: 20 }, easing: 'Linear' as const },
        ];
        const serialized = serializeKeyframes(keyframes, 'Linear');
        const deserialized = deserializeKeyframes(serialized);
        expect(deserialized.keyframes).toEqual(keyframes);
    });

    it('serializeNode extracts individual stroke weights, typography, effects, imageTransform, shader, and meterData', () => {
        const mixedSymbol = Symbol('mixed');
        (global as unknown as { figma: unknown }).figma = { mixed: mixedSymbol };

        const pluginData: Record<string, string> = {
            squoosh_shader_fallback_color: '#11223380',
            squoosh_shader_uniforms: JSON.stringify({ time: 1.5, tint: '#ff0000' }),
            squoosh_meter_data: JSON.stringify({
                value: 0.5,
                startAngle: 0,
                endAngle: 180,
                cornerRadius: 4,
                discrete: false,
                discreteValue: 10,
            }),
        };

        const mockTextNode = {
            id: '10:1',
            name: 'Label',
            type: 'TEXT',
            x: 10,
            y: 20,
            fontSize: 24,
            fontWeight: 700,
            letterSpacing: { value: 1.5, unit: 'PIXELS' },
            fills: [{ type: 'SOLID', visible: true, color: { r: 1, g: 0, b: 0 }, opacity: 0.5 }],
            strokes: [],
            strokeWeight: 2,
            strokeTopWeight: 1,
            strokeRightWeight: 2,
            strokeBottomWeight: 3,
            strokeLeftWeight: 4,
            effects: [
                {
                    type: 'DROP_SHADOW',
                    visible: true,
                    color: { r: 0, g: 0, b: 0, a: 0.5 },
                    offset: { x: 2, y: 4 },
                    radius: 8,
                    spread: 0,
                },
            ],
            getPluginData: (k: string) => pluginData[k] ?? '',
        };

        const serialized = serializeNode(mockTextNode as unknown as SceneNode);
        expect(serialized.strokeWeights).toEqual({ top: 1, right: 2, bottom: 3, left: 4 });
        expect(serialized.fontSize).toBe(24);
        expect(serialized.fontWeight).toBe(700);
        expect(serialized.letterSpacing).toEqual({ value: 1.5, unit: 'PIXELS' });
        expect(serialized.textColor).toBe('#ff000080');
        expect(serialized.textShadow).toEqual({
            offsetX: 2,
            offsetY: 4,
            blurRadius: 8,
            spreadRadius: 0,
            color: '#00000080',
            inset: false,
        });
        expect(serialized.shaderFallbackColor).toBe('#11223380');
        expect(serialized.shaderUniforms).toEqual({ time: 1.5, tint: '#ff0000' });
        expect(serialized.meterData?.endAngle).toBe(180);
    });

    it('updateFigmaPreview preserves gradient stop alpha and applies strokeWeights, imageTransform, and shadows', async () => {
        const mockChild: Record<string, unknown> = {
            id: '2:1',
            name: 'Card',
            type: 'RECTANGLE',
            fills: [
                {
                    type: 'GRADIENT_LINEAR',
                    gradientStops: [
                        { position: 0, color: { r: 0, g: 0, b: 0, a: 1 } },
                        { position: 1, color: { r: 1, g: 1, b: 1, a: 1 } },
                    ],
                },
                {
                    type: 'IMAGE',
                    imageTransform: [[1, 0, 0], [0, 1, 0]],
                },
            ],
            strokes: [],
            strokeTopWeight: 1,
            strokeRightWeight: 1,
            strokeBottomWeight: 1,
            strokeLeftWeight: 1,
            effects: [],
        };
        const mockRoot = {
            id: '1:1',
            name: 'Root',
            type: 'FRAME',
            children: [mockChild],
        };
        (global as unknown as { figma: unknown }).figma = {
            getNodeByIdAsync: jest.fn().mockResolvedValue(mockRoot),
        };

        await updateFigmaPreview('1:1', [
            {
                nodeName: 'Card',
                props: {
                    'fills.0.gradient.stops': [
                        { position: 0, color: '#ff000080' },
                        { position: 1, color: '#0000ff00' },
                    ],
                    'fills.1.imageTransform': [[1, 0, 15], [0, 1, 25]],
                    strokeWeights: { top: 2, right: 4, bottom: 6, left: 8 },
                    boxShadow: [
                        { offsetX: 3, offsetY: 5, blurRadius: 10, spreadRadius: 2, color: '#00ff0080', inset: true },
                    ],
                },
            },
        ]);

        const fills = mockChild.fills as Array<{
            gradientStops?: Array<{ position: number; color: { r: number; g: number; b: number; a: number } }>;
            imageTransform?: number[][];
        }>;
        expect(fills[0].gradientStops![0].color.a).toBeCloseTo(128 / 255, 3);
        expect(fills[0].gradientStops![1].color.a).toBeCloseTo(0, 3);
        expect(fills[1].imageTransform).toEqual([[1, 0, 15], [0, 1, 25]]);
        expect(mockChild.strokeTopWeight).toBe(2);
        expect(mockChild.strokeRightWeight).toBe(4);
        expect(mockChild.strokeBottomWeight).toBe(6);
        expect(mockChild.strokeLeftWeight).toBe(8);
        const effects = mockChild.effects as Array<{ type: string; color: { a: number }; radius: number }>;
        expect(effects).toHaveLength(1);
        expect(effects[0].type).toBe('INNER_SHADOW');
        expect(effects[0].radius).toBe(10);
        expect(effects[0].color.a).toBeCloseTo(128 / 255, 3);
    });

    it('updateFigmaPreview applies CCW-positive rotation matching decomposeMatrix', async () => {
        const mockNeedle: Record<string, unknown> = {
            id: '3:1',
            name: 'NeedleWrap',
            type: 'RECTANGLE',
            relativeTransform: [[1, 0, 0], [0, 1, 0]],
        };
        const mockRoot = { id: '1:1', name: 'Root', type: 'FRAME', children: [mockNeedle] };
        (global as unknown as { figma: unknown }).figma = {
            getNodeByIdAsync: jest.fn().mockResolvedValue(mockRoot),
        };

        await updateFigmaPreview('1:1', [
            { nodeName: 'NeedleWrap', props: { x: 57.28, y: 120, rotation: 170 } },
        ]);

        const rt = mockNeedle.relativeTransform as [[number, number, number], [number, number, number]];
        const rad = (170 * Math.PI) / 180;
        expect(rt[0][0]).toBeCloseTo(Math.cos(rad), 5);
        expect(rt[0][1]).toBeCloseTo(Math.sin(rad), 5);
        expect(rt[1][0]).toBeCloseTo(-Math.sin(rad), 5);
        expect(rt[1][1]).toBeCloseTo(Math.cos(rad), 5);
        expect(rt[0][2]).toBeCloseTo(57.28, 5);
    });

    it('updateFigmaPreview keeps 1 fill across solid <-> gradient round-trip and preserves stop alpha', async () => {
        const mockRect: Record<string, unknown> = {
            id: '4:1',
            name: 'SolidToGrad',
            type: 'RECTANGLE',
            fills: [{ type: 'SOLID', color: { r: 0, g: 0.82, b: 1 }, opacity: 0.25 }],
        };
        const mockRoot = { id: '1:1', name: 'Root', type: 'FRAME', children: [mockRect] };
        (global as unknown as { figma: unknown }).figma = {
            getNodeByIdAsync: jest.fn().mockResolvedValue(mockRoot),
        };

        const gradStops = [
            { position: 0, color: '#00D1FF' },
            { position: 0.5, color: '#FF2D9559' },
            { position: 1, color: '#2979FF' },
        ];

        // Midpoint t=0.5
        await updateFigmaPreview('1:1', [
            {
                nodeName: 'SolidToGrad',
                props: {
                    'fills.0.solid': '#00D1FF',
                    'fills.0.solid.opacity': 0.125,
                    'fills.0.gradient.stops': gradStops,
                    'fills.0.gradient.opacity': 0.5,
                },
            },
        ]);
        expect((mockRect.fills as unknown[]).length).toBe(1);

        // End t=1.0
        await updateFigmaPreview('1:1', [
            {
                nodeName: 'SolidToGrad',
                props: {
                    'fills.0.solid': '#00D1FF00',
                    'fills.0.solid.opacity': 0,
                    'fills.0.gradient.stops': gradStops,
                    'fills.0.gradient.opacity': 1,
                },
            },
        ]);
        const endFills = mockRect.fills as Array<{
            type: string;
            opacity?: number;
            gradientStops?: Array<{ color: { a: number } }>;
        }>;
        expect(endFills).toHaveLength(1);
        expect(endFills[0].type).toBe('GRADIENT_LINEAR');
        expect(endFills[0].gradientStops![1].color.a).toBeCloseTo(0x59 / 255, 3);

        // Scrub back to Start t=0.0
        await updateFigmaPreview('1:1', [
            {
                nodeName: 'SolidToGrad',
                props: {
                    'fills.0.solid': '#00D1FF',
                    'fills.0.solid.opacity': 0.25,
                    'fills.0.gradient.stops': gradStops,
                    'fills.0.gradient.opacity': 0,
                },
            },
        ]);
        const startFills = mockRect.fills as Array<{ type: string; opacity?: number }>;
        expect(startFills).toHaveLength(1);
        expect(startFills[0].type).toBe('SOLID');
        expect(startFills[0].opacity).toBeCloseTo(0.25, 3);
    });

    it('updateFigmaPreview skips resize on auto-resizing TEXT nodes animating typography', async () => {
        const resize = jest.fn();
        const mockText: Record<string, unknown> = {
            id: '5:1',
            name: 'SpeedValue',
            type: 'TEXT',
            textAutoResize: 'WIDTH_AND_HEIGHT',
            fontName: { family: 'Inter', style: 'Regular' },
            fontSize: 28,
            letterSpacing: { value: 0, unit: 'PIXELS' },
            resize,
        };
        const mockRoot = { id: '1:1', name: 'Root', type: 'FRAME', children: [mockText] };
        (global as unknown as { figma: unknown }).figma = {
            getNodeByIdAsync: jest.fn().mockResolvedValue(mockRoot),
            loadFontAsync: jest.fn().mockResolvedValue(undefined),
        };

        await updateFigmaPreview('1:1', [
            {
                nodeName: 'SpeedValue',
                props: { width: 42, height: 34, fontSize: 40, fontWeight: 700, letterSpacing: 4 },
            },
        ]);

        expect(resize).not.toHaveBeenCalled();
        expect(mockText.fontSize).toBe(40);
        expect(mockText.fontName).toEqual({ family: 'Inter', style: 'Bold' });
    });

    it('getNodePropertyValue gates solid.opacity and gradient.opacity by fill type', () => {
        const solidNode = {
            id: '6:1',
            name: 'SolidToGrad',
            fills: [{ type: 'SOLID', color: { r: 0, g: 0.82, b: 1 }, opacity: 0.25 }],
        };
        const gradNode = {
            id: '6:2',
            name: 'SolidToGrad',
            fills: [
                {
                    type: 'GRADIENT_LINEAR',
                    opacity: 1,
                    gradientStops: [
                        { position: 0, color: { r: 0, g: 0.82, b: 1, a: 1 } },
                        { position: 1, color: { r: 0.16, g: 0.47, b: 1, a: 1 } },
                    ],
                },
            ],
        };
        expect(getNodePropertyValue(solidNode as never, 'fills.0.solid.opacity')).toBe(0.25);
        expect(getNodePropertyValue(solidNode as never, 'fills.0.gradient.opacity')).toBeUndefined();
        expect(getNodePropertyValue(gradNode as never, 'fills.0.solid.opacity')).toBeUndefined();
        expect(getNodePropertyValue(gradNode as never, 'fills.0.gradient.opacity')).toBe(1);
    });
});
