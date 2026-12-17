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

import { DataMapper } from '../../src/services/DataMapper';
import { InterpolationService } from '../../src/utils/InterpolationService';
import { Variant, SerializedNode } from '../../src/timeline/types';

const createNode = (id: string, props: Partial<SerializedNode> = {}): SerializedNode => ({
    id,
    name: id,
    type: 'FRAME',
    x: 0,
    y: 0,
    visible: true,
    opacity: 1,
    fills: [],
    strokes: [],
    strokeWeight: 0,
    cornerRadius: 0,
    absoluteTransform: [[1, 0, 0], [0, 1, 0]],
    ...props
} as SerializedNode);

describe('Animation Logic End-to-End', () => {
    const child1V1 = createNode('Child1', { x: 0, opacity: 0, absoluteTransform: [[1, 0, 0], [0, 1, 0]] });
    const child1V2 = createNode('Child1', { x: 100, opacity: 1, absoluteTransform: [[1, 0, 100], [0, 1, 0]] });

    const root1 = createNode('State1', { children: [child1V1] });
    const root2 = createNode('State2', { children: [child1V2] });

    const variants: Variant[] = [
        {
            name: 'State1',
            animation: null // Loop back or initial state properties
        },
        {
            name: 'State2',
            animation: { // Defines transition FROM State1 TO State2
                spec: {
                    initial_delay: { secs: 0, nanos: 0 },
                    animation: {
                        Smooth: {
                            duration: { secs: 1, nanos: 0 },
                            easing: 'EaseIn' 
                        }
                    },
                    interrupt_type: 'None'
                }
            }
        }
    ];

    const serializedVariants = [root1, root2];

    const animationData = DataMapper.transformDataToAnimationData(variants, serializedVariants);
    const { keyframeTimes, totalTime } = DataMapper.calculateKeyframeData(variants);

    const rootNode = animationData.nodes[0];
    const childNode = rootNode.children.find(n => n.name === 'Child1');
    
    const xTimeline = childNode?.timelines.find(t => t.property === 'x');
    const opacityTimeline = childNode?.timelines.find(t => t.property === 'opacity');

    test('Base Variant Easing is applied', () => {
        // State1 -> State2 takes 1s.
        // State2 -> State1 takes 0s (default).
        // Total time = 1s.
        // Test at 0.5s (50%).
        
        expect(totalTime).toBe(1);
        
        const val = InterpolationService.getInterpolatedValue(
            xTimeline!,
            0.5,
            totalTime,
            keyframeTimes,
            serializedVariants,
            variants,
            { id: 'Child1', figmaId: 'Child1', name: 'Child1', timelines: [], children: [] }
        );
        
        // EaseIn(0.5) = 0.25. 
        // 0 -> 100. Expected 25.
        expect(val).toBeCloseTo(25); 
    });

    test('Property Override: Linear', () => {
        // State1 -> State2 segment ends at index 1.
        const kf2 = opacityTimeline!.keyframes.find(k => Math.abs(k.position - (keyframeTimes[1].time / totalTime)) < 0.001);
        expect(kf2).toBeDefined();
        
        // Override to Linear
        kf2!.easing = 'Linear';

        const val = InterpolationService.getInterpolatedValue(
            opacityTimeline!,
            0.5,
            totalTime,
            keyframeTimes,
            serializedVariants,
            variants,
            { id: 'Child1', figmaId: 'Child1', name: 'Child1', timelines: [], children: [] }
        );
        
        // Linear(0.5) = 0.5.
        // 0 -> 1. Expected 0.5.
        expect(val).toBeCloseTo(0.5);
    });

    test('Custom Keyframe Insertion', () => {
        // Add custom KF at 0.5 (50% time, so 0.5s).
        // Value 80. Easing Linear (for next segment).
        // Segment 1: 0 -> 0.5 (easing defined by the custom keyframe at 0.5).
        
        xTimeline!.keyframes.push({
            id: 'custom-1',
            position: 0.5,
            value: 80,
            locked: false,
            easing: 'Linear' 
        });
        xTimeline!.keyframes.sort((a, b) => a.position - b.position);
        
        // 0 -> 0.5 segment. End KF is custom (0.5). Easing 'Linear'.
        // Query at 0.25 (halfway of 0.5 duration). Progress 0.5.
        // Linear(0.5) = 0.5.
        // 0 -> 80. 
        // Expected 40.
        const val1 = InterpolationService.getInterpolatedValue(
            xTimeline!,
            0.25,
            totalTime,
            keyframeTimes,
            serializedVariants,
            variants,
            { id: 'Child1', figmaId: 'Child1', name: 'Child1', timelines: [], children: [] }
        );
        expect(val1).toBeCloseTo(40);

        // 0.5 -> 1.0 segment. End KF is State2 (1.0).
        // Easing Inherit -> EaseIn (from Variant).
        // 80 -> 100. Delta 20.
        // Query at 0.75 (halfway). Progress 0.5.
        // EaseIn(0.5) = 0.25.
        // 80 + 20 * 0.25 = 85.
        
        const val2 = InterpolationService.getInterpolatedValue(
            xTimeline!,
            0.75,
            totalTime,
            keyframeTimes,
            serializedVariants,
            variants,
            { id: 'Child1', figmaId: 'Child1', name: 'Child1', timelines: [], children: [] }
        );
        expect(val2).toBeCloseTo(85);
    });

    test('E2E DataMapper + InterpolationService for new HAR parity properties', () => {
        const textV1 = createNode('Title', {
            type: 'TEXT',
            textColor: '#ff0000',
            fontSize: 16,
            fontWeight: 400,
            letterSpacing: 0,
            strokeWeights: { top: 1, right: 1, bottom: 1, left: 1 },
            boxShadow: [{ offsetX: 0, offsetY: 2, blurRadius: 4, spreadRadius: 0, color: '#00000080', inset: false }],
            shaderFallbackColor: '#000000',
            shaderUniforms: { time: 0 },
            meterData: { value: 0, startAngle: 240, endAngle: 120, cornerRadius: 10, discrete: false, discreteValue: 10 },
            fills: [
                {
                    type: 'GRADIENT_LINEAR',
                    gradientStops: [
                        { position: 0, color: { r: 1, g: 0, b: 0, a: 0.5 } },
                        { position: 1, color: { r: 0, g: 0, b: 1, a: 1 } },
                    ],
                },
                {
                    type: 'IMAGE',
                    imageTransform: [[1, 0, 0], [0, 1, 0]],
                },
            ],
        });
        const textV2 = createNode('Title', {
            type: 'TEXT',
            textColor: '#0000ff',
            fontSize: 32,
            fontWeight: 800,
            letterSpacing: 4,
            strokeWeights: { top: 5, right: 5, bottom: 5, left: 5 },
            boxShadow: [{ offsetX: 4, offsetY: 6, blurRadius: 12, spreadRadius: 2, color: '#000000', inset: false }],
            shaderFallbackColor: '#ffffff',
            shaderUniforms: { time: 2 },
            meterData: { value: 1, startAngle: -150, endAngle: -390, cornerRadius: 4, discrete: true, discreteValue: 30 },
            fills: [
                {
                    type: 'GRADIENT_LINEAR',
                    gradientStops: [
                        { position: 0, color: { r: 0, g: 1, b: 0, a: 1 } },
                        { position: 0.5, color: { r: 1, g: 1, b: 1, a: 0 } },
                        { position: 1, color: { r: 0, g: 0, b: 0, a: 1 } },
                    ],
                },
                {
                    type: 'IMAGE',
                    imageTransform: [[1, 0, 20], [0, 1, 40]],
                },
            ],
        });

        const linearVariants: Variant[] = [
            { name: 'V1', animation: null },
            {
                name: 'V2',
                animation: {
                    spec: {
                        initial_delay: { secs: 0, nanos: 0 },
                        animation: {
                            Smooth: {
                                duration: { secs: 1, nanos: 0 },
                                easing: 'Linear',
                            },
                        },
                    },
                },
            },
        ];

        const sVariants = [
            createNode('V1', { children: [textV1] }),
            createNode('V2', { children: [textV2] }),
        ];
        const anim = DataMapper.transformDataToAnimationData(linearVariants, sVariants);
        const kfInfo = DataMapper.calculateKeyframeData(linearVariants);
        const titleNode = anim.nodes[0].children.find((n) => n.name === 'Title')!;

        const evalProp = (prop: string) => {
            const tl = titleNode.timelines.find((t) => t.property === prop);
            expect(tl).toBeDefined();
            return InterpolationService.getInterpolatedValue(
                tl!,
                0.5,
                kfInfo.totalTime,
                kfInfo.keyframeTimes,
                sVariants,
                linearVariants,
                { id: 'Title', figmaId: 'Title', name: 'Title', timelines: [], children: [] },
            );
        };

        expect(evalProp('textColor')).toBe('#800080');
        expect(evalProp('fontSize')).toBeCloseTo(24);
        expect(evalProp('fontWeight')).toBeCloseTo(600);
        expect(evalProp('letterSpacing')).toBeCloseTo(2);
        expect(evalProp('strokeWeights')).toEqual({ top: 3, right: 3, bottom: 3, left: 3 });
        expect(evalProp('shaderFallbackColor')).toBe('#808080');
        expect(evalProp('shaderUniform.time')).toBeCloseTo(1);

        const imgT = evalProp('fills.1.imageTransform') as number[][];
        expect(imgT[0][2]).toBeCloseTo(10);
        expect(imgT[1][2]).toBeCloseTo(20);

        const stops = evalProp('fills.0.gradient.stops') as Array<{ position: number; color: string }>;
        expect(stops).toHaveLength(3);
        expect(stops[0].color).toBe('#808000c0');

        const meter = evalProp('meterData') as { value: number; startAngle: number; endAngle: number };
        expect(meter.value).toBeCloseTo(0.5);
        expect(meter.startAngle).toBeCloseTo(225);
        expect(meter.endAngle - meter.startAngle).toBeCloseTo(-180);
    });

    test('detects fade-out timeline when optional property is present on variant 0 and absent on variant 1', () => {
        const cardV1 = createNode('Card', {
            boxShadow: [
                {
                    offsetX: 0,
                    offsetY: 4,
                    blurRadius: 8,
                    spreadRadius: 2,
                    color: '#000000',
                    inset: false,
                },
            ],
        });
        const cardV2 = createNode('Card', {});

        const linearVariants: Variant[] = [
            { name: 'WithShadow', animation: null },
            {
                name: 'WithoutShadow',
                animation: {
                    spec: {
                        initial_delay: { secs: 0, nanos: 0 },
                        animation: {
                            Smooth: {
                                duration: { secs: 1, nanos: 0 },
                                easing: 'Linear',
                            },
                        },
                    },
                },
            },
        ];

        const sVariants = [
            createNode('WithShadow', { children: [cardV1] }),
            createNode('WithoutShadow', { children: [cardV2] }),
        ];

        const anim = DataMapper.transformDataToAnimationData(linearVariants, sVariants);
        const kfInfo = DataMapper.calculateKeyframeData(linearVariants);
        const cardNode = anim.nodes[0].children.find((n) => n.name === 'Card')!;
        const shadowTimeline = cardNode.timelines.find((t) => t.property === 'boxShadow');

        expect(shadowTimeline).toBeDefined();
        const mid = InterpolationService.getInterpolatedValue(
            shadowTimeline!,
            0.5,
            kfInfo.totalTime,
            kfInfo.keyframeTimes,
            sVariants,
            linearVariants,
            { id: 'Card', figmaId: 'Card', name: 'Card', timelines: [], children: [] },
        ) as Array<{ blurRadius: number; spreadRadius: number; color: string }>;

        expect(Array.isArray(mid)).toBe(true);
        expect(mid).toHaveLength(1);
        expect(mid[0].blurRadius).toBeCloseTo(4);
        expect(mid[0].spreadRadius).toBeCloseTo(1);
        expect(mid[0].color).toBe('#00000080');
    });
});