import { describe, expect, it } from 'vitest';
import { roarPose, ROAR_DURATION, ROAR_LEAD } from '../src/engine/roar';

describe('Roar performance', () => {
  for (const take of [0, 1] as const) {
    it(`braces, opens, and eases back to rest for take ${take + 1}`, () => {
      expect(roarPose(0.14, take).pitch).toBeLessThan(0);
      expect(roarPose(ROAR_LEAD, take).jawOpen).toBeGreaterThan(0);
      expect(roarPose(0.6, take).pitch).toBeGreaterThan(0);
      const rest = roarPose(-1, take);
      expect(roarPose(0, take)).toEqual(rest);
      expect(roarPose(ROAR_DURATION, take)).toEqual(rest);
      let last = 0;
      for (let frame = 0; frame <= 180; frame++) {
        const pose = roarPose(frame / 60, take);
        expect(pose.jawOpen).toBeGreaterThanOrEqual(0);
        expect(pose.jawOpen).toBeLessThanOrEqual(1);
        expect(Math.abs(pose.jawOpen - last)).toBeLessThan(0.11);
        last = pose.jawOpen;
      }
    });
  }

  it('follows the second accent and the longer final call in the second recording', () => {
    const at = (seconds: number, take: 0 | 1) => roarPose(ROAR_LEAD + seconds, take).jawOpen;
    expect(at(1.64, 0)).toBeGreaterThan(at(1.13, 0));
    expect(at(2.11, 1)).toBeGreaterThan(at(2.11, 0) + 0.2);
  });
});
