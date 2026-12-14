# BAGH — Sundarbans Tideflat Nocturne

A scroll-driven WebGL short story and interactive natural history monograph. A Bengal tiger (*Panthera tigris tigris*) wades through a moonlit Sundarbans mangrove creek at dead low tide, drawn as thousands of GPU-skinned luminous fur strands while every pawstep wakes bioluminescent *Noctiluca* plankton in the dark water.

**Live:** https://bagh.prayush.dev

![Chapter I: BAGH](docs/hero.jpg)

Built with plain [three.js](https://threejs.org), TypeScript, hand-written GLSL, [Lenis](https://github.com/darkroomengineering/lenis), and Vite—no UI framework and no physics engine. Sound is powered by a multi-bus WebAudio engine that blends CC0 field recordings with convolution reverb and procedural fallback synthesis.

## What you can explore

- **5-chapter scroll narrative:** Scroll smoothly from an eye-level nocturnal portrait out to a wide bioluminescent tideflat, complete with field notes and biological metrics for each chapter.
- **Infrasonic Roar:** Click the tiger's head, press `R`, or hit **Roar** to drop the sculpted mandible, pin the ears back, flare the coat, and send an acoustic shockwave through the mist and water.
- **Anatomy hotspots & Field Dossier:** Toggle **Anatomy** to inspect live 3D-projected hotspots on the tiger, or open the **Field Dossier** drawer (Anatomy, Stealth, Habitat, Voice).
- **Free Roam & tactile controls:** Drag anywhere on the canvas to orbit freely from the current camera pose (scrolling resumes the guided story), click the water to stir *Noctiluca* ripples, or toggle **Eye Contact**, **Slow Motion**, and **Sound**.

---

## Quick start

Requires Node 20+.

```bash
git clone https://github.com/prayushkale/bagh.git
cd bagh
npm install          # if your npm config omits dev deps: npm install --include=dev
npm run dev          # http://localhost:5173
```

| Command | What it does |
| --- | --- |
| `npm run dev` | Vite dev server with hot reload |
| `npm test` | Vitest unit tests (narrative director, gait, fur strands, roar timing, GLB rig, world, math) |
| `npm run test:e2e` | Builds, then Playwright renders all 5 chapters on desktop and mobile viewports and verifies live frames |
| `npm run build` | Type-check (`tsc --noEmit`) plus production build into `dist/` |
| `npm run preview` | Serve the production build on port 4173 |
| `npm run deploy` | Build, then deploy to Cloudflare Workers |

For the first e2e run you need the browser: `npx playwright install chromium`.

## Deploy your own

`dist/` is plain static files (HTML, JS, CSS, one GLB, three fonts, SVG favicon, and nine CC0 MP3 audio samples), so any static host works.

**Cloudflare Workers (configured already):**

```bash
npx wrangler login
# in wrangler.jsonc: change "name", and delete "routes" (it points at bagh.prayush.dev)
# or set its pattern to a domain in your own Cloudflare account
npm run deploy        # prints https://<name>.<your-subdomain>.workers.dev
```

**Anywhere else (Vercel, Netlify, GitHub Pages, S3…):** run `npm run build` and upload `dist/`. The app loads `/bengal_tiger.glb`, `/audio/*`, `/fonts/*`, and `/bagh.svg` from the site root. To host under a sub-path (for example GitHub Pages project sites), set `base` in `vite.config.ts` and update the root-relative asset paths in `src/main.ts` and `src/audio/soundscape.ts`.

---

## How it works

![Chapter IV: The Noctiluca Wake](docs/noctiluca-wake.jpg)

```mermaid
flowchart LR
  scroll([Lenis scroll + drag]) --> director[ScrollDirector<br/>narrative/director.ts]
  chapters[(CHAPTERS + DOSSIER<br/>narrative/chapters.ts)] --> director
  director -->|camera + sim state| loop[render loop<br/>main.ts]
  loop --> tiger[tiger.ts<br/>GLB · gait · fur · roar]
  loop --> tide[tideflat.ts<br/>water · pugmarks · ripples]
  loop --> mangroves[mangroves.ts<br/>roots · reeds · fireflies]
  loop --> sky[skyAndMagic.ts<br/>sky · moon · god-rays · leaves]
  loop --> mist[volumetricMist.ts<br/>9-capsule wake mist]
  tiger -- paw touchdowns & roar --> tide
  tiger -- paw touchdowns & roar --> audio[soundscape.ts<br/>multi-bus WebAudio + CC0]
  loop --> post[composer.ts<br/>bloom + mist pass] --> screen([canvas])
  director --> overlay[ui/overlay.ts<br/>chapters · anatomy pins · dossier]
```

### 1. Narrative & smooth scroll
- **`src/narrative/chapters.ts`** holds the five chapters, interactive anatomy pin specs, and the four-tab Field Dossier (`anatomy`, `stealth`, `habitat`, `voice`). Each chapter defines its title, verse, field note, biological facts, scroll `range`, **camera** pose, and **sim** parameters.
- **`src/narrative/director.ts`** (`ScrollDirector`) maps scroll progress `0 → 1` (driven by a single `Lenis` clock) onto keyframe stops and interpolates smoothly between neighbouring chapters. Dragging the canvas smoothly hands off to `OrbitControls` from the exact current pose, while scrolling resumes the guided choreography. It also owns the Eye Contact, Slow Motion, Free Roam, and reduced-motion states.

| # | Chapter | What changes |
| --- | --- | --- |
| I | BAGH | Eye-level portrait with *tapetum lucidum* eyeshine over moonlit tide |
| II | Disruptive Shadow | Camera drifts behind mangrove stilt-roots; stripes read as camouflage |
| III | Two Hundred & Fifty Kilograms | Low angle, slow motion: every pawstep presses light out of the silt |
| IV | The Noctiluca Wake | Wide tidal view; the glowing wake trails the tiger and fades over ~7.5 s |
| V | Sovereign Territory | Open orbital showcase; drag to inspect, tap water for ripples, or trigger a roar |

### 2. The tiger & roar simulation

![Infrasonic Roar and Anatomy Hotspots](docs/roar-anatomy.jpg)

- **`public/bengal_tiger.glb`** is a rigged, animated mesh with a 33-bone quadruped skeleton (bone names are asserted in `tests/glb.test.ts`) and a 4-beat walk clip.
- **`src/engine/tiger.ts`** loads the GLB and builds two layers:
  1. A **"velvet-void" hull**, a near-black skinned mesh whose dark stripes absorb light so the markings read as crisp negative space.
  2. **GPU-skinned fur strands**: `src/engine/streamlines.ts` traces evenly spaced flow lines across the mesh surface along a hand-authored hair direction field. Each strand carries its own skin weights, so the vertex shader (`src/shaders/tigerFur.glsl.ts`) skins it from the bone texture alongside the mesh. The same pass raycasts eyeshine (*tapetum lucidum*), whiskers, and claws onto the face and paws.
- **`src/engine/gait.ts`** samples the walk clip 240 times to detect exact paw touchdowns and liftoffs, deriving a zero-slip forward speed so planted paws never skate while touchdown events drive pugmarks, splashes, and footstep audio.
- **`src/engine/roar.ts`** synchronizes mandible opening, ear-pinning tension, head pitch, and coat flare to the measured amplitude envelopes of the bundled roar recordings (`ROAR_LEAD` gives the muzzle time to part before vocal onset).
- **`src/engine/breath.ts`** emits nostril mist on a 1.8 s breathing cycle synchronized with chest motion.

### 3. The world & sky
- **`src/engine/tideflat.ts`** + **`src/shaders/tideflat.glsl.ts`**: a water plane with half-resolution planar reflection, procedural pugmarks, ring buffers of paw and cursor ripples (up to 28), *Noctiluca* glow decaying over 7.5 s, splash droplets, and a scrolling mud bank so the creek flows past the tiger.
- **`src/engine/mangroves.ts`** + **`src/shaders/mangroves.glsl.ts`**: three tiers of procedurally generated mangroves (*Rhizophora* stilt-roots, pneumatophores, far canopy), reeds, and fireflies built from seeded noise (`mulberry32` in `src/engine/math.ts`), with mobile draw-range thinning via `setDrawRange`.
- **`src/engine/skyAndMagic.ts`**: procedural moonlit Sundarbans sky dome with full moon and corona, twinkling starfield, drifting twilight mist curtains, volumetric moonlight god-rays, and 240 tumbling mangrove leaves.
- **`src/engine/volumetricMist.ts`**: a ray-marched mist pass shaped by the tiger's live 9-capsule skeleton, with 140 embers advected through the wake vortices behind its hips.
- **`src/engine/composer.ts`**: post-processing bloom tuned so saffron fur, moonlit highlights, and cyan plankton glow without washing out the black stripes.

### 4. Soundscape & Field Dossier UI
- **`src/audio/soundscape.ts`** is a multi-bus WebAudio engine (strictly inert until user gesture) backed by CC0 field recordings in `public/audio/`—Bengal tiger roars and territorial growl blended with restrained infrasonic chest weight and mangrove convolution reverb, seamless nocturnal creek ambience with roar-triggered ducking, and 5 shallow-water wading footsteps locked to paw touchdowns—plus organic procedural fallback synthesis while buffers load or offline.
- **`src/ui/overlay.ts`** + **`src/ui/styles.css`** render the chapter narrative cards, vertical tide-gauge chapter rail (I–V), 3D-projected anatomy pins with SVG leader lines, the 4-tab Field Dossier drawer, and bottom controls (Anatomy, Eye Contact, Slow Motion, Free Roam, Roar, Sound with live `AnalyserNode` spectrum bars), all built with semantic `<button>` elements and ARIA labels.
- **Accessibility:** `prefers-reduced-motion` disables Lenis momentum, roar shake, strobing, and fur shimmer while preserving full chapter storytelling and dossier access. The canvas keeps `touch-action: pan-y` so mobile visitors can always scroll past it.
- **Testing hooks:** `window.__baghReady` and `window.__baghDebug` expose live state for the Playwright verification suite.

---

## Make it your own

- **Rewrite the story or dossier:** edit chapters, verses, camera poses, anatomy pins, and Field Dossier entries in `src/narrative/chapters.ts`, and scroll keyframes in `KEYFRAME_STOPS` (`src/narrative/director.ts`).
- **Recolour the world:** palette uniforms live in the GLSL modules in `src/shaders/*.glsl.ts` and `src/engine/skyAndMagic.ts`. Bloom tuning is in `src/engine/composer.ts`.
- **Swap the animal:** replace `public/bengal_tiger.glb` with any rigged quadruped that has a walk clip, then update `TIGER_PAW_BONES` (`src/engine/gait.ts`), `tests/glb.test.ts`, and the hair-direction rules in `src/engine/streamlines.ts`.
- **Customize the soundscape:** replace the MP3 clips in `public/audio/` (and update `public/audio/ATTRIBUTION.md`) or adjust the buses and fallback synthesis in `src/audio/soundscape.ts`.

### Regenerating the tiger asset (optional)

You don't need this to run or fork the project; the finished GLB is committed in `public/bengal_tiger.glb`. The pipeline is:

1. A raw, unrigged tiger mesh was generated with an image-to-3D model on [fal](https://fal.ai).
2. `scripts/modal_build_tiger.py` runs Blender 4.2 LTS headless on a [Modal](https://modal.com) NVIDIA L4 GPU, using `scripts/blender_tiger_worker.py` to resculpt, rig, weight, animate, and texture the mesh and render a Cycles QA contact sheet.

```bash
# needs uv + a Modal account (`modal token new`)
npm run build:asset
```

The default source URL in the script is an ephemeral fal CDN link and may have expired. Place your own raw mesh at `scratch/hunyuan_raw_tiger.glb` and the script will upload that directly instead.

---

## Credits and licenses

- **Code:** [MIT](LICENSE) © 2026 Prayush Kale.
- **Libraries:** [three.js](https://github.com/mrdoob/three.js) (MIT), [Lenis](https://github.com/darkroomengineering/lenis) (MIT).
- **Fonts:** [Cormorant Garamond](https://fonts.google.com/specimen/Cormorant+Garamond) and [Plus Jakarta Sans](https://fonts.google.com/specimen/Plus+Jakarta+Sans), both under the SIL Open Font License 1.1.
- **Audio:** All field recordings in `public/audio/` are dedicated to the public domain under **CC0 1.0 Universal** via Freesound.org (*FALL-E*, *felix.blume*, *ryansitz*, *aglinder*). See [public/audio/ATTRIBUTION.md](public/audio/ATTRIBUTION.md) for full track links.
- **Tiger model:** AI-generated raw mesh via fal, resculpted, rigged, and animated in Blender 4.2 by this project's pipeline.
