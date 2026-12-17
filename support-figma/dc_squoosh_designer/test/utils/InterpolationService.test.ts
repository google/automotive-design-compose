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

import { InterpolationService } from '../../src/utils/InterpolationService';
import { Timeline, Keyframe, Node, SerializedNode, Variant, KeyframeTime } from '../../src/timeline/types';

// Mocks
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const mockKeyframe = (id: string, position: number, value: any, locked: boolean = false, easing: any = 'Linear'): Keyframe => ({
  id,
  position,
  value,
  locked,
  easing
});

const mockTimeline = (id: string, property: string, keyframes: Keyframe[]): Timeline => ({
  id,
  property,
  keyframes
});

const mockNode: Node = {
  id: 'node-1',
  figmaId: '1:1',
  name: 'Test Node',
  timelines: [],
  children: []
};

const mockSerializedNode: SerializedNode = {
  id: '1:1',
  name: 'Test Node',
  type: 'FRAME',
  x: 0,
  y: 0
};

const mockVariant: Variant = {
    name: 'Variant 1',
    animation: null
};

const mockKeyframeTimes: KeyframeTime[] = [
    { time: 0, name: 'Variant 1', index: 0 },
    { time: 1, name: 'Variant 2', index: 1 }
];

describe('InterpolationService', () => {
  describe('getInterpolatedValue', () => {
    it('should interpolate numeric values linearly', () => {
      const timeline = mockTimeline('tl-1', 'x', [
        mockKeyframe('kf-1', 0, 0),
        mockKeyframe('kf-2', 1, 100)
      ]);
      
      const val = InterpolationService.getInterpolatedValue(
        timeline,
        0.5, // time
        1, // totalTime
        mockKeyframeTimes,
        [mockSerializedNode, mockSerializedNode],
        [mockVariant, mockVariant],
        mockNode
      );
      expect(val).toBe(50);
    });

    it('should handle instant easing', () => {
      const timeline = mockTimeline('tl-1', 'x', [
        mockKeyframe('kf-1', 0, 0),
        mockKeyframe('kf-2', 1, 100, false, 'Instant')
      ]);
      
      const valAt0_5 = InterpolationService.getInterpolatedValue(
        timeline, 0.5, 1, mockKeyframeTimes, [], [], mockNode
      );
      expect(valAt0_5).toBe(0);

       const valAt1 = InterpolationService.getInterpolatedValue(
        timeline, 1, 1, mockKeyframeTimes, [], [], mockNode
      );
      expect(valAt1).toBe(100);
    });

     it('should interpolate colors', () => {
      const timeline = mockTimeline('tl-1', 'fills.0.solid', [
        mockKeyframe('kf-1', 0, '#000000'),
        mockKeyframe('kf-2', 1, '#ffffff')
      ]);
      
      const val = InterpolationService.getInterpolatedValue(
        timeline,
        0.5, 
        1, 
        mockKeyframeTimes,
        [], [], mockNode
      );
      // #000000 to #ffffff halfway is #808080
      expect(val).toBe('#808080');
    });
    it('should interpolate gradient stops from stringified JSON', () => {
        const startStops = JSON.stringify([
            { position: 0, color: '#000000' },
            { position: 1, color: '#000000' }
        ]);
        const endStops = JSON.stringify([
             { position: 0, color: '#ffffff' },
             { position: 1, color: '#ffffff' }
        ]);

        const timeline = mockTimeline('tl-1', 'fills.0.gradient.stops', [
            mockKeyframe('kf-1', 0, startStops),
            mockKeyframe('kf-2', 1, endStops)
        ]);

        const val = InterpolationService.getInterpolatedValue(
            timeline,
            0.5,
            1,
            mockKeyframeTimes,
            [], [], mockNode
        );
        
        expect(val).toBeDefined(); // Ensure val is not undefined
        expect(Array.isArray(val)).toBe(true);
        expect((val as Array<{ position: number; color: string }>)[0].color).toBe('#808080');
    });

    it('should handle invalid JSON gracefully for gradient stops', () => {
        const consoleSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
        const startStops = "invalid-json";
        const endStops = JSON.stringify([
             { position: 0, color: '#ffffff' },
             { position: 1, color: '#ffffff' }
        ]);

        const timeline = mockTimeline('tl-1', 'fills.0.gradient.stops', [
            mockKeyframe('kf-1', 0, startStops),
            mockKeyframe('kf-2', 1, endStops)
        ]);

        const val = InterpolationService.getInterpolatedValue(
            timeline,
            0.5,
            1,
            mockKeyframeTimes,
            [], [], mockNode
        );
        
        // Should now return undefined on invalid JSON
        expect(val).toBeUndefined();
        expect(consoleSpy).toHaveBeenCalled();
        consoleSpy.mockRestore();
    });

    it('should resample gradient stops when stop counts differ and preserve alpha', () => {
        const startStops = [
            { position: 0, color: '#ff000080' },
            { position: 1, color: '#0000ff' },
        ];
        const endStops = [
            { position: 0, color: '#00ff00' },
            { position: 0.5, color: '#ffffff00' },
            { position: 1, color: '#000000' },
        ];

        const mid = InterpolationService.interpolate(
            startStops,
            endStops,
            0.5,
            'fills.0.gradient.stops',
        ) as Array<{ position: number; color: string }>;

        expect(mid).toBeDefined();
        expect(mid).toHaveLength(3);
        expect(mid[0].position).toBeCloseTo(0);
        expect(mid[1].position).toBeCloseTo(0.5);
        expect(mid[2].position).toBeCloseTo(1);
        // Stop 0 alpha: 0x80 (128) -> 0xff (255) at 0.5 => 192 (0xc0)
        expect(mid[0].color).toBe('#808000c0');
        // Stop 1 midpoint of startStops is (#800080c0), endStops is #ffffff00 => alpha 0x60
        expect(mid[1].color.length).toBe(9);
    });

    it('should lift solid color <-> gradient stops smoothly', () => {
        const solid = '#ff0000';
        const gradient = [
            { position: 0, color: '#00ff00' },
            { position: 1, color: '#0000ff' },
        ];

        const midForward = InterpolationService.interpolate(
            solid,
            gradient,
            0.5,
            'fills.0.solid',
        ) as Array<{ position: number; color: string }>;
        expect(Array.isArray(midForward)).toBe(true);
        expect(midForward).toHaveLength(2);
        expect(midForward[0]).toEqual({ position: 0, color: '#808000' });
        expect(midForward[1]).toEqual({ position: 1, color: '#800080' });

        const midReverse = InterpolationService.interpolate(
            gradient,
            solid,
            0.5,
            'fills.0.gradient.stops',
        ) as Array<{ position: number; color: string }>;
        expect(midReverse[0]).toEqual({ position: 0, color: '#808000' });
        expect(midReverse[1]).toEqual({ position: 1, color: '#800080' });
    });

    it('should fade missing endpoints via zero alpha or identity defaults', () => {
        // Color fade in/out
        expect(
            InterpolationService.interpolate(undefined, '#ff0000', 0.5, 'fills.0.solid'),
        ).toBe('#ff000080');
        expect(
            InterpolationService.interpolate('#00ff00', null, 0.5, 'textColor'),
        ).toBe('#00ff0080');

        // Gradient fade in
        const gradFade = InterpolationService.interpolate(
            undefined,
            [{ position: 0, color: '#ff0000' }, { position: 1, color: '#0000ff' }],
            0.5,
            'fills.0.gradient.stops',
        ) as Array<{ position: number; color: string }>;
        expect(gradFade[0].color).toBe('#ff000080');
        expect(gradFade[1].color).toBe('#0000ff80');

        // Scalar fade from missing
        expect(InterpolationService.interpolate(undefined, 10, 0.5, 'strokeWeight')).toBe(5);
        expect(InterpolationService.interpolate(undefined, 2, 0.5, 'scaleX')).toBe(1.5);
    });

    it('should wrap arcData startingAngle modulo 2pi and align opposite sweeps', () => {
        const deg = (d: number) => (d * Math.PI) / 180;
        // Same-sign wrap: 240 deg (=-120 deg) -> -150 deg moves -30 deg, not -390 deg.
        const fromSame = {
            startingAngle: deg(240),
            endingAngle: deg(120), // sweep = -120 deg
            innerRadius: 0.98,
        };
        const toSame = {
            startingAngle: deg(-150),
            endingAngle: deg(-390), // sweep = -240 deg
            innerRadius: 0.9,
        };
        const midSame = InterpolationService.interpolate(
            fromSame,
            toSame,
            0.5,
            'arcData',
        ) as { startingAngle: number; endingAngle: number; innerRadius: number };
        expect(midSame.startingAngle).toBeCloseTo(deg(-135), 4);
        expect(midSame.endingAngle - midSame.startingAngle).toBeCloseTo(deg(-180), 4);
        expect(midSame.innerRadius).toBeCloseTo(0.94, 4);

        // Opposite-sweep alignment: (-60 deg, sweep +120 deg) -> (-150 deg, sweep -240 deg)
        const adasRight = {
            startingAngle: deg(-60),
            endingAngle: deg(60),
            innerRadius: 0.98,
        };
        const modernUi = {
            startingAngle: deg(-150),
            endingAngle: deg(-390),
            innerRadius: 0.9,
        };
        const midOpp = InterpolationService.interpolate(
            adasRight,
            modernUi,
            0.5,
            'arcData',
        ) as { startingAngle: number; endingAngle: number; innerRadius: number };
        expect(midOpp.startingAngle).toBeCloseTo(deg(-225), 4);
        expect(midOpp.endingAngle - midOpp.startingAngle).toBeCloseTo(deg(-180), 4);
    });

    it('should wrap decomposed rotation across +-180 deg while preserving multi-turn deltas', () => {
        // Decomposed angles in [-180, 180]: 170 -> -170 takes +20 deg arc through 180
        const wrapped = InterpolationService.interpolate(170, -170, 0.5, 'rotation');
        expect(wrapped).toBeCloseTo(180, 4);

        // Explicit multi-revolution: 0 -> 720 takes full 360 deg midpoint
        const multiTurn = InterpolationService.interpolate(0, 720, 0.5, 'rotation');
        expect(multiTurn).toBeCloseTo(360, 4);
    });

    it('should interpolate strokeWeights including uniform to individual conversion', () => {
        expect(
            InterpolationService.interpolate(
                2,
                { top: 6, right: 10, bottom: 2, left: 14 },
                0.25,
                'strokeWeights',
            ),
        ).toEqual({ top: 3, right: 4, bottom: 2, left: 5 });
    });

    it('should interpolate textShadow including fade-in from undefined', () => {
        const textShadowMid = InterpolationService.interpolate(
            undefined,
            { offsetX: 2, offsetY: 4, blurRadius: 6, spreadRadius: 0, color: '#00ff00' },
            0.5,
            'textShadow',
        ) as { offsetX: number; offsetY: number; blurRadius: number; color: string };
        expect(textShadowMid.offsetX).toBe(2);
        expect(textShadowMid.offsetY).toBe(4);
        expect(textShadowMid.blurRadius).toBe(3);
        expect(textShadowMid.color).toBe('#00ff0080');
    });

    it('should interpolate boxShadow lists with added layers', () => {
        const boxMid = InterpolationService.interpolate(
            [{ offsetX: 0, offsetY: 2, blurRadius: 4, spreadRadius: 0, color: '#ff0000', inset: false }],
            [
                { offsetX: 4, offsetY: 6, blurRadius: 8, spreadRadius: 2, color: '#0000ff', inset: false },
                { offsetX: 1, offsetY: 1, blurRadius: 4, spreadRadius: 0, color: '#00ff00', inset: true },
            ],
            0.5,
            'boxShadow',
        ) as Array<{ offsetX: number; blurRadius: number; color: string; inset?: boolean }>;
        expect(boxMid).toHaveLength(2);
        expect(boxMid[0].offsetX).toBe(2);
        expect(boxMid[0].blurRadius).toBe(6);
        expect(boxMid[1].blurRadius).toBe(2);
        expect(boxMid[1].color).toBe('#00ff0080');
        expect(boxMid[1].inset).toBe(true);
    });

    it('should interpolate 2D imageTransform lifting missing start to identity', () => {
        const transformMid = InterpolationService.interpolate(
            undefined,
            [[1, 0, 20], [0, 1, 40]],
            0.5,
            'fills.0.imageTransform',
        ) as number[][];
        expect(transformMid[0][0]).toBeCloseTo(1);
        expect(transformMid[0][2]).toBeCloseTo(10);
        expect(transformMid[1][2]).toBeCloseTo(20);
    });

    it('should accept flat 6-element [f32; 6] transform arrays', () => {
        const flatMid = InterpolationService.interpolate(
            [1, 0, 0, 0, 1, 0],
            [0, -1, 20, 1, 0, 40],
            0.5,
            'fills.0.imageTransform',
        ) as number[][];
        const s = Math.SQRT1_2;
        expect(flatMid[0][0]).toBeCloseTo(s, 4);
        expect(flatMid[0][1]).toBeCloseTo(-s, 4);
        expect(flatMid[0][2]).toBeCloseTo(10, 4);
        expect(flatMid[1][0]).toBeCloseTo(s, 4);
        expect(flatMid[1][1]).toBeCloseTo(s, 4);
        expect(flatMid[1][2]).toBeCloseTo(20, 4);
    });

    it('should QR-decompose and smoothly rotate sheared and reflected 2x3 transforms', () => {
        // Sheared matrix rotated from 0 deg to 90 deg (shear = 0.5, scaleX = 2, scaleY = 1):
        // At 0 deg:   [[2, 0.5, 0], [0, 1, 0]]
        // At 90 deg:  [[0, -1, 10], [2, 0.5, 20]]
        // At 45 deg (t=0.5): R(45) * [[2, 0.5], [0, 1]] with tx=5, ty=10
        const shearedMid = InterpolationService.interpolate(
            [[2, 0.5, 0], [0, 1, 0]],
            [[0, -1, 10], [2, 0.5, 20]],
            0.5,
            'fills.0.imageTransform',
        ) as number[][];
        const c = Math.SQRT1_2;
        expect(shearedMid[0][0]).toBeCloseTo(c * 2, 4);
        expect(shearedMid[0][1]).toBeCloseTo(c * 0.5 - c, 4);
        expect(shearedMid[0][2]).toBeCloseTo(5, 4);
        expect(shearedMid[1][0]).toBeCloseTo(c * 2, 4);
        expect(shearedMid[1][1]).toBeCloseTo(c * 0.5 + c, 4);
        expect(shearedMid[1][2]).toBeCloseTo(10, 4);

        // Reflected matrix (det < 0, scaleX = -1, scaleY = 1) rotated from 0 deg to 90 deg:
        // At 0 deg:  [[-1, 0, 0], [0, 1, 0]] -> det = -1, angle = 0, scaleX = -1, scaleY = 1
        // At 90 deg: [[0, -1, 0], [-1, 0, 0]] -> det = -1, angle = 90 deg, scaleX = -1, scaleY = 1
        // At 45 deg (t=0.5): [[-cos45, -sin45, 0], [-sin45, cos45, 0]] (det stays -1, no singularity)
        const reflectedMid = InterpolationService.interpolate(
            [[-1, 0, 0], [0, 1, 0]],
            [[0, -1, 0], [-1, 0, 0]],
            0.5,
            'fills.0.imageTransform',
        ) as number[][];
        expect(reflectedMid[0][0]).toBeCloseTo(-c, 4);
        expect(reflectedMid[0][1]).toBeCloseTo(-c, 4);
        expect(reflectedMid[1][0]).toBeCloseTo(-c, 4);
        expect(reflectedMid[1][1]).toBeCloseTo(c, 4);
        const detMid =
            reflectedMid[0][0] * reflectedMid[1][1] -
            reflectedMid[0][1] * reflectedMid[1][0];
        expect(detMid).toBeCloseTo(-1, 4);
    });

    it('should interpolate meterData with shortest-path startAngle wrap and linear sweep', () => {
        const meterMid = InterpolationService.interpolate(
            { value: 0.2, startAngle: 240, endAngle: 120, cornerRadius: 10, discrete: false, discreteValue: 20 },
            { value: 0.8, startAngle: -150, endAngle: -390, cornerRadius: 4, discrete: true, discreteValue: 40 },
            0.5,
            'meterData',
        ) as { value: number; startAngle: number; endAngle: number; cornerRadius: number; discrete: boolean; discreteValue: number };
        expect(meterMid.value).toBeCloseTo(0.5);
        expect(meterMid.startAngle).toBeCloseTo(225);
        expect(meterMid.endAngle - meterMid.startAngle).toBeCloseTo(-180);
        expect(meterMid.cornerRadius).toBeCloseTo(7);
        expect(meterMid.discrete).toBe(true);
        expect(meterMid.discreteValue).toBeCloseTo(30);
    });

    it('should interpolate typography and shader uniform properties', () => {
        expect(InterpolationService.interpolate('#000000', '#ffffff', 0.5, 'textColor')).toBe('#808080');
        expect(InterpolationService.interpolate(12, 24, 0.5, 'fontSize')).toBe(18);
        expect(InterpolationService.interpolate('#ff0000', '#0000ff', 0.5, 'shaderFallbackColor')).toBe('#800080');
        expect(InterpolationService.interpolate([0, 10], [10, 30], 0.5, 'shaderUniform.center')).toEqual([5, 20]);
        expect(InterpolationService.interpolate('#000000', '#ff0000', 0.5, 'shaderUniform.tint')).toBe('#800000');
    });
  });
});
