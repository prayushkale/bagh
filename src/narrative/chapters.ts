import type { AnatomyPinId } from '../engine/tiger';

export type DossierTabId = 'anatomy' | 'stealth' | 'habitat' | 'voice';

export interface ChapterFact {
  value: string;
  label: string;
}

export interface ChapterSpec {
  index: number;
  numeral: string;
  id: string;
  title: string;
  subtitle?: string;
  verse: string;
  fieldNote: string;
  facts: readonly ChapterFact[];
  dossierTab: DossierTabId;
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

export interface AnatomyPinSpec {
  id: AnatomyPinId;
  label: string;
  stat: string;
  detail: string;
  dossierTab: DossierTabId;
  focusCamera: {
    yaw: number;
    height: number;
    distance: number;
    targetY: number;
    targetZOffset: number;
  };
}

export interface DossierSectionSpec {
  id: DossierTabId;
  label: string;
  heading: string;
  summary: string;
  metrics: readonly { label: string; value: string; note: string; fillPct: number }[];
  entries: readonly { title: string; body: string; pinId?: AnatomyPinId }[];
}

export const CHAPTERS: readonly ChapterSpec[] = [
  {
    index: 0,
    numeral: 'I',
    id: 'tapetum-lucidum',
    title: 'BAGH',
    subtitle: 'Panthera tigris tigris · Sundarbans Low Tide',
    verse: 'Before the stripe, the ember. Two lanterns hung low over moonlit tide.',
    fieldNote:
      'Behind each amber retina lies the tapetum lucidum—a biological mirror reflecting starlight twice across rod-dense vision for six times human night sight. Notice the massive broad skull, furrowed brow, and white ocelli spots flashing behind both ears.',
    facts: [
      { value: '6×', label: 'Night Vision' },
      { value: '1,050 PSI', label: 'Bite Force' },
      { value: '7.5 cm', label: 'Canine Fangs' },
    ],
    dossierTab: 'anatomy',
    range: [0.0, 0.20],
    anchorProgress: 0.02,
    camera: {
      yaw: 0.20,
      height: 0.56,
      distance: 2.52,
      targetY: 0.60,
      targetZOffset: 0.44,
      apertureScale: 1.0,
      focusBias: 0.96,
    },
    sim: {
      speedScale: 0.78,
      worldReveal: 0.78,
      eyeContact: 1.0,
      breathIntensity: 1.35,
      wakeIntensity: 0.85,
    },
  },
  {
    index: 1,
    numeral: 'II',
    id: 'disruptive-shadow',
    title: 'Disruptive Shadow',
    verse: 'Fire hidden inside vertical night. Where stilt-root ends and rib begins, the forest refuses to tell.',
    fieldNote:
      'To chital deer and wild boar—dichromatic prey lacking red color cones—vivid Bengal orange renders as forest green. Each tiger carries over 100 asymmetric stripes printed directly onto the skin itself, unique as a human fingerprint.',
    facts: [
      { value: '100+', label: 'Unique Stripes' },
      { value: '10,000 km²', label: 'Tidal Delta' },
      { value: '20–100 km²', label: 'Home Range' },
    ],
    dossierTab: 'habitat',
    range: [0.20, 0.42],
    anchorProgress: 0.31,
    camera: {
      yaw: 1.08,
      height: 0.54,
      distance: 3.18,
      targetY: 0.56,
      targetZOffset: 0.38,
      apertureScale: 0.86,
      focusBias: 0.96,
    },
    sim: {
      speedScale: 0.95,
      worldReveal: 0.95,
      eyeContact: 0.28,
      breathIntensity: 1.0,
      wakeIntensity: 0.95,
    },
  },
  {
    index: 2,
    numeral: 'III',
    id: 'quarter-ton-silence',
    title: 'Two Hundred & Fifty Kilograms',
    verse: 'Quarter-ton silence. Every broad pad presses electric starlight out of drowned silt.',
    fieldNote:
      'An adult male Sundarbans tiger walks in a deliberate 4-beat lateral sequence—hindpaw stepping cleanly into the exact footprint vacated by the forepaw. Thick 13 cm spongy plantar cushions and rolling shoulder blades absorb shock for silent stalking.',
    facts: [
      { value: '220–260 kg', label: 'Male Mass' },
      { value: '13 cm', label: 'Pugmark Span' },
      { value: '0.28×', label: 'Gait Study' },
    ],
    dossierTab: 'stealth',
    range: [0.42, 0.64],
    anchorProgress: 0.53,
    camera: {
      yaw: 0.56,
      height: 0.28,
      distance: 2.58,
      targetY: 0.50,
      targetZOffset: 0.34,
      apertureScale: 1.05,
      focusBias: 0.92,
    },
    sim: {
      speedScale: 0.28,
      worldReveal: 1.0,
      eyeContact: 0.26,
      breathIntensity: 1.12,
      wakeIntensity: 1.0,
    },
  },
  {
    index: 3,
    numeral: 'IV',
    id: 'noctiluca-wake',
    title: 'The Noctiluca Wake',
    verse: 'The brackish creek remembers for seven seconds—then folds turquoise light back over the trail.',
    fieldNote:
      'Unlike most big cats, Bengal tigers thrive in tidal waterways. Sundarbans tigers regularly swim 6 to 8 kilometers across turbulent brackish rivers between mangrove islands, stirring clouds of bioluminescent Noctiluca scintillans plankton with every stride.',
    facts: [
      { value: '6–8 km', label: 'River Crossings' },
      { value: '7.5 s', label: 'Plankton Glow' },
      { value: 'Saline', label: 'Tidal Adaptation' },
    ],
    dossierTab: 'habitat',
    range: [0.64, 0.85],
    anchorProgress: 0.75,
    camera: {
      yaw: 0.46,
      height: 0.86,
      distance: 3.55,
      targetY: 0.50,
      targetZOffset: 0.08,
      apertureScale: 0.80,
      focusBias: 0.95,
    },
    sim: {
      speedScale: 1.0,
      worldReveal: 1.0,
      eyeContact: 0.38,
      breathIntensity: 1.05,
      wakeIntensity: 1.0,
    },
  },
  {
    index: 4,
    numeral: 'V',
    id: 'sovereign-territory',
    title: 'Sovereign Territory',
    verse: 'Click the tiger to provoke a roar. Drag anywhere to orbit freely—scroll anytime to rejoin the tide.',
    fieldNote:
      'A Bengal tiger’s roar carries both thunderous harmonics and 18 Hz infrasound capable of traveling 3 kilometers through dense mangrove mist—temporarily freezing prey in place. Fewer than 130 wild tigers guard the transboundary Sundarbans delta today.',
    facts: [
      { value: '3 km', label: 'Roar Carry' },
      { value: '18 Hz', label: 'Infrasound' },
      { value: '~100–130', label: 'Delta Tigers' },
    ],
    dossierTab: 'voice',
    range: [0.85, 1.0],
    anchorProgress: 0.94,
    camera: {
      yaw: 0.34,
      height: 0.64,
      distance: 3.05,
      targetY: 0.56,
      targetZOffset: 0.16,
      apertureScale: 0.84,
      focusBias: 0.94,
    },
    sim: {
      speedScale: 1.0,
      worldReveal: 1.0,
      eyeContact: 0.92,
      breathIntensity: 1.18,
      wakeIntensity: 1.0,
    },
  },
];

export const ANATOMY_PINS: readonly AnatomyPinSpec[] = [
  {
    id: 'skull',
    label: 'Cranial Crest & Jaws',
    stat: '1,050 PSI · 7.5 cm Canines',
    detail:
      'A heavy sagittal crest anchors massive temporalis jaw muscles capable of crushing cervical vertebrae in a single bite. Long pressure-sensitive canines detect gaps between prey bones.',
    dossierTab: 'anatomy',
    focusCamera: {
      yaw: 0.32,
      height: 0.76,
      distance: 1.85,
      targetY: 0.72,
      targetZOffset: 0.68,
    },
  },
  {
    id: 'eyes',
    label: 'Tapetum Lucidum Eyes',
    stat: '6× Night Acuity · Binocular Lock',
    detail:
      'Forward-facing amber eyes grant pinpoint depth judgment in twilight. The reflective tapetum lucidum bounces unabsorbed photons back through photoreceptors, producing unmistakable golden eyeshine.',
    dossierTab: 'anatomy',
    focusCamera: {
      yaw: 0.14,
      height: 0.74,
      distance: 1.72,
      targetY: 0.74,
      targetZOffset: 0.74,
    },
  },
  {
    id: 'stripes',
    label: 'Disruptive Pelage',
    stat: '100+ Asymmetric Vertical Bars',
    detail:
      'Every stripe continues beneath the fur as dark skin pigment. Vertical bars shatter the body silhouette among Rhizophora prop-roots while dichromatic deer perceive the orange coat as muted green.',
    dossierTab: 'stealth',
    focusCamera: {
      yaw: 1.28,
      height: 0.62,
      distance: 2.45,
      targetY: 0.56,
      targetZOffset: 0.16,
    },
  },
  {
    id: 'paws',
    label: '13 cm Silent Paws',
    stat: '4-Beat Direct Register · 7.5 cm Claws',
    detail:
      'Broad, slightly webbed forepaws distribute 250 kg across soft tidal mud without sinking deeply, while razor-curved retractile claws remain sheathed in flesh sheaths until ambush contact.',
    dossierTab: 'stealth',
    focusCamera: {
      yaw: 0.52,
      height: 0.24,
      distance: 1.98,
      targetY: 0.28,
      targetZOffset: 0.45,
    },
  },
  {
    id: 'voice',
    label: 'Infrasonic Vocal Folds',
    stat: '18 Hz Rumble · 3 km Range',
    detail:
      'Thick, fatty, squared vocal folds vibrate chaotically at ultra-low frequencies—producing both the unmistakable harsh rasp and infrasonic shockwaves felt through the chest before they are heard.',
    dossierTab: 'voice',
    focusCamera: {
      yaw: -0.26,
      height: 0.64,
      distance: 1.95,
      targetY: 0.64,
      targetZOffset: 0.64,
    },
  },
];

export const DOSSIER_SECTIONS: readonly DossierSectionSpec[] = [
  {
    id: 'anatomy',
    label: 'Anatomy',
    heading: 'Built for Nocturnal Domination',
    summary:
      'Panthera tigris tigris is the heaviest wild cat on Earth after the Amur subspecies—combining a shortened, bone-crushing skull, binocular night optics, and shock-absorbing feline musculature.',
    metrics: [
      { label: 'Bite Force', value: '1,050 PSI', note: 'Twice a lion’s relative jaw leverage', fillPct: 94 },
      { label: 'Nocturnal Vision', value: '6× Human', note: 'Rod-dominant retina + tapetum mirror', fillPct: 88 },
      { label: 'Head-to-Tail Span', value: '2.7–3.0 m', note: 'Including ~95 cm counterbalancing tail', fillPct: 90 },
    ],
    entries: [
      {
        title: 'Furrowed Skull & Sagittal Crest',
        body: 'The broad zygomatic arches and towering rear cranial ridge house thick temporalis muscles, giving the male Bengal tiger its unmistakably massive, wide-jowled silhouette.',
        pinId: 'skull',
      },
      {
        title: 'White Ocelli Ear Flashers',
        body: 'Two vivid ivory spots sit on the jet-black backs of the ears. Cubs follow them through dense reeds at night, and adults rotate their ears forward as an aggressive warning signal.',
        pinId: 'eyes',
      },
      {
        title: 'Whisker Radar in Pitch Mist',
        body: 'Thick mystacial and brow vibrissae connect to densely innervated follicles that map mangrove roots, water currents, and prey neck contours in near-zero visibility.',
      },
    ],
  },
  {
    id: 'stealth',
    label: 'Stealth & Gait',
    heading: 'Quarter-Ton Silence',
    summary:
      'Every step in the Sundarbans tideflat obeys biomechanical precision: direct-register footfalls, floating collarbones, and elastic spine flexion erase acoustic warning.',
    metrics: [
      { label: 'Ambush Burst Speed', value: '60 km/h', note: 'Short explosive acceleration over 15–20 m', fillPct: 86 },
      { label: 'Horizontal Leap', value: '8–10 m', note: 'Driven by elongated hindlimb femur/tibia', fillPct: 92 },
      { label: 'Paw Print Diameter', value: '12–14 cm', note: 'Spongy bilobed plantar pad silences impact', fillPct: 82 },
    ],
    entries: [
      {
        title: '4-Beat Direct-Register Prowl',
        body: 'Watch the hindpaws during Chapter III Slow Motion: each rear foot lands precisely in the cleared mud impression left by the front paw—halving noise and testing ground stability once.',
        pinId: 'paws',
      },
      {
        title: 'Disruptive Camouflage Optics',
        body: 'Ruminant prey see only blue and green wavelengths. Against sunlit reeds or moonlit mangrove roots, bright Bengal saffron dissolves into foliage while black stripes mimic vertical shadows.',
        pinId: 'stripes',
      },
    ],
  },
  {
    id: 'habitat',
    label: 'Sundarbans',
    heading: 'Amphibious Sovereign of the Tides',
    summary:
      'Spanning 10,000 km² across India and Bangladesh where the Ganga, Brahmaputra, and Meghna meet the Bay of Bengal, the Sundarbans is the planet’s largest mangrove tidal forest—and the only one ruled by tigers.',
    metrics: [
      { label: 'Tidal Creek Swim', value: '6–8 km', note: 'Documented crossings between mangrove islands', fillPct: 85 },
      { label: 'Bioluminescent Wake', value: '~7.5 s', note: 'Noctiluca scintillans glow decay after shear', fillPct: 78 },
      { label: 'Tidal Range', value: '3–5 m', note: 'Twice-daily floods erase scent markings', fillPct: 88 },
    ],
    entries: [
      {
        title: 'Rhizophora Prop-Root Labyrinths',
        body: 'Arching stilt roots and vertical breathing pneumatophores turn low-tide mudflats into an obstacle fortress where only stealthy, agile ambush hunters thrive.',
      },
      {
        title: 'Brackish Water & Marine Diet',
        body: 'Sundarbans tigers are uniquely adapted to tolerate slightly saline river water and supplement spotted deer and wild boar with estuarine fish, monitor lizards, and mud crabs.',
      },
    ],
  },
  {
    id: 'voice',
    label: 'Voice & Status',
    heading: 'Infrasonic Thunder & Wild Survival',
    summary:
      'Click the tiger’s head or press R to trigger its territorial roar—built anatomically to carry through humid mangrove walls and claim miles of tidal channels.',
    metrics: [
      { label: 'Acoustic Carry Distance', value: 'Up to 3 km', note: 'Low frequencies diffract past dense trunks', fillPct: 95 },
      { label: 'Infrasonic Floor', value: '18 Hz', note: 'Below human hearing—felt as visceral vibration', fillPct: 80 },
      { label: 'Sundarbans Population', value: '~100–130', note: 'IUCN Endangered · Transboundary delta stronghold', fillPct: 32 },
    ],
    entries: [
      {
        title: 'Why a Tiger’s Roar Sounds So Raspy',
        body: 'Unlike human vocal cords, a tiger’s thick, square vocal folds vibrate with deterministic nonlinear chaos—stacking harsh sub-harmonics atop booming low formants.',
        pinId: 'voice',
      },
      {
        title: 'Chuffing (Prusten) vs. Roaring',
        body: 'Tigers cannot purr continuously. When greeting mates or cubs peacefully, they exhale short friendly nasal bursts called chuffs; roars announce territorial ownership across kilometers.',
      },
      {
        title: 'Conservation Frontline',
        body: 'Rising Bay of Bengal sea levels, cyclone surges, and shrinking freshwater inflow directly threaten Sundarbans mangrove elevation—making delta mangrove protection vital for wild Panthera tigris.',
      },
    ],
  },
];
