export interface ChapterSpec {
  index: number;
  numeral: string;
  id: string;
  title: string;
  subtitle?: string;
  verse: string;
  range: [start: number, end: number];
  anchorProgress: number;
  camera: {
    yaw: number;
    height: number;
    distance: number;
    targetY: number;
    targetZOffset: number;
    apertureScale: number;
    focusBias: number;
  };
  sim: {
    speedScale: number;
    worldReveal: number;
    eyeContact: number;
    breathIntensity: number;
    wakeIntensity: number;
  };
}

export const CHAPTERS: readonly ChapterSpec[] = [
  {
    index: 0,
    numeral: 'I',
    id: 'tapetum-lucidum',
    title: 'BAGH',
    subtitle: 'Panthera tigris tigris · Sundarbans Low Tide',
    verse: 'Before the stripe, the ember. Two lanterns hung low over black tide.',
    range: [0.0, 0.20],
    anchorProgress: 0.02,
    camera: {
      yaw: 0.16,
      height: 0.56,
      distance: 2.55,
      targetY: 0.68,
      targetZOffset: 0.44,
      apertureScale: 1.15,
      focusBias: 0.96,
    },
    sim: {
      speedScale: 0.78,
      worldReveal: 0.34,
      eyeContact: 0.88,
      breathIntensity: 1.35,
      wakeIntensity: 0.55,
    },
  },
  {
    index: 1,
    numeral: 'II',
    id: 'disruptive-shadow',
    title: 'Disruptive Shadow',
    verse: 'Fire hidden inside vertical night. Where root ends and rib begins, the swamp refuses to tell.',
    range: [0.20, 0.42],
    anchorProgress: 0.31,
    camera: {
      yaw: 1.28,
      height: 0.52,
      distance: 3.30,
      targetY: 0.56,
      targetZOffset: 0.06,
      apertureScale: 0.95,
      focusBias: 0.94,
    },
    sim: {
      speedScale: 0.95,
      worldReveal: 0.88,
      eyeContact: 0.22,
      breathIntensity: 0.95,
      wakeIntensity: 0.85,
    },
  },
  {
    index: 2,
    numeral: 'III',
    id: 'quarter-ton-silence',
    title: 'Two Hundred & Fifty Kilograms',
    verse: 'Quarter-ton silence. Every pad presses cold starlight out of drowned silt.',
    range: [0.42, 0.64],
    anchorProgress: 0.53,
    camera: {
      yaw: 0.62,
      height: 0.21,
      distance: 1.88,
      targetY: 0.34,
      targetZOffset: 0.22,
      apertureScale: 1.30,
      focusBias: 0.88,
    },
    sim: {
      speedScale: 0.28,
      worldReveal: 0.96,
      eyeContact: 0.18,
      breathIntensity: 1.05,
      wakeIntensity: 1.0,
    },
  },
  {
    index: 3,
    numeral: 'IV',
    id: 'noctiluca-wake',
    title: 'The Noctiluca Wake',
    verse: 'The tide remembers for seven seconds—then folds dark water back over the trail.',
    range: [0.64, 0.85],
    anchorProgress: 0.75,
    camera: {
      yaw: 0.44,
      height: 0.86,
      distance: 3.85,
      targetY: 0.52,
      targetZOffset: -0.06,
      apertureScale: 0.85,
      focusBias: 0.95,
    },
    sim: {
      speedScale: 1.0,
      worldReveal: 1.0,
      eyeContact: 0.35,
      breathIntensity: 1.0,
      wakeIntensity: 1.0,
    },
  },
  {
    index: 4,
    numeral: 'V',
    id: 'sovereign-territory',
    title: 'Sovereign Territory',
    verse: 'Drag to orbit the channel. Touch black water to wake the plankton.',
    range: [0.85, 1.0],
    anchorProgress: 0.94,
    camera: {
      yaw: 0.36,
      height: 0.64,
      distance: 3.05,
      targetY: 0.56,
      targetZOffset: 0.12,
      apertureScale: 0.90,
      focusBias: 0.94,
    },
    sim: {
      speedScale: 1.0,
      worldReveal: 1.0,
      eyeContact: 0.65,
      breathIntensity: 1.15,
      wakeIntensity: 1.0,
    },
  },
];
