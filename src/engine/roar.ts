import { smoothstep } from './math';

// The first recording starts mid-call. Give the muzzle time to part before playback.
export const ROAR_LEAD = 0.18;
export const ROAR_DURATION = ROAR_LEAD + 2.69;
export type RoarTake = 0 | 1;

// Broad accents measured from the two bundled recordings, in seconds from playback.
// The mandible carries through the dips, while light and breath follow the voice.
const accents = [
  [[0.08, 0.82], [0.52, 1], [1.13, 0.41], [1.64, 0.62], [2.06, 0.32], [2.24, 0.28]],
  [[0.14, 0.68], [0.32, 1], [0.65, 0.83], [0.84, 0.93], [1.14, 0.39],
   [1.36, 0.69], [1.81, 0.48], [2.11, 0.84], [2.26, 0.69]],
] as const;

function voiceAt(t: number, take: RoarTake): number {
  let start = -0.10;
  let level = 0;
  for (const [end, next] of accents[take]) {
    if (t < end) return level + (next - level) * smoothstep(start, end, t);
    start = end;
    level = next;
  }
  return level * (1 - smoothstep(start, 2.55, t));
}

export function roarPose(age: number, take: RoarTake) {
  if (age < 0 || age >= ROAR_DURATION) {
    return { progress: 0, intensity: 0, jawOpen: 0, tension: 0, pitch: 0 };
  }
  const t = age - ROAR_LEAD;
  const intensity = voiceAt(t, take);
  const tension = smoothstep(0, 0.22, age) * (1 - smoothstep(2.24, 2.69, t));
  const gape = smoothstep(0.065, take === 0 ? 0.32 : 0.43, age) * (1 - smoothstep(2.26, 2.64, t));
  const jawOpen = gape * (0.46 + 0.54 * voiceAt(t + 0.045, take));
  const brace = smoothstep(0, 0.14, age) * (1 - smoothstep(0.14, 0.4, age));
  const pitch = -0.052 * brace + 0.145 * voiceAt(t - 0.095, take) + 0.045 * gape;
  return { progress: age / ROAR_DURATION, intensity, jawOpen, tension, pitch };
}
