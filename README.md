# BAGH — Sundarbans Tideflat Nocturne

A scroll-driven WebGL short story. A Bengal tiger (*Panthera tigris tigris*) wades through a Sundarbans mangrove creek at dead low tide. It is drawn as thousands of glowing fur strands, and every pawstep wakes bioluminescent Noctiluca plankton in the black water.

**Live:** https://bagh.prayush.dev

![Chapter I: BAGH](docs/hero.jpg)

Built with plain [three.js](https://threejs.org), TypeScript, hand-written GLSL and Vite. It doesn't use a framework or a physics engine, and every sound is generated in code rather than loaded from files.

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
| `npm test` | Vitest unit tests (narrative director, gait, fur strands, GLB rig, math) |
| `npm run test:e2e` | Builds, then Playwright renders all 5 chapters on desktop and mobile viewports and checks the frames are actually lit |
| `npm run build` | Type-check plus production build into `dist/` |
| `npm run preview` | Serve the production build on port 4173 |
| `npm run deploy` | Build, then deploy to Cloudflare Workers |

For the first e2e run you need the browser: `npx playwright install chromium`.

## Deploy your own

`dist/` is plain static files (HTML, JS, CSS, one GLB and three fonts), so any static host works.

**Cloudflare Workers (configured already):**

```bash
npx wrangler login
# in wrangler.jsonc: change "name", and delete "routes" (it points at bagh.prayush.dev)
# or set its pattern to a domain in your own Cloudflare account
npm run deploy        # prints https://<name>.<your-subdomain>.workers.dev
```

**Anywhere else (Vercel, Netlify, GitHub Pages, S3…):** run `npm run build` and upload `dist/`. The app loads `/bengal_tiger.glb` and `/fonts/*` from the site root. To host under a sub-path (for example GitHub Pages project sites), set `base` in `vite.config.ts` and update the GLB path in `src/main.ts`.

---

## How it works

![Chapter IV: The Noctiluca Wake](docs/noctiluca-wake.jpg)

```mermaid
flowchart LR
  scroll([page scroll]) --> director[ScrollDirector<br/>narrative/director.ts]
  chapters[(CHAPTERS<br/>narrative/chapters.ts)] --> director
  director -->|camera + sim state| loop[render loop<br/>main.ts]
  loop --> tiger[tiger.ts<br/>GLB · gait · fur strands]
  loop --> tide[tideflat.ts<br/>water · pugmarks · ripples]
  loop --> mangroves[mangroves.ts<br/>roots · reeds · fireflies]
  loop --> mist[volumetricMist.ts<br/>wake embers]
  tiger -- paw touchdowns --> tide
  tiger -- paw touchdowns --> audio[soundscape.ts<br/>procedural WebAudio]
  loop --> post[composer.ts<br/>bloom + mist pass] --> screen([canvas])
  director --> overlay[ui/overlay.ts<br/>chapter text + controls]
```

### 1. Narrative: scroll becomes state
- **`src/narrative/chapters.ts`** holds the five chapters as data. Each one has a title, a verse, a scroll `range`, a **camera** pose (yaw, height, distance, aperture) and **sim** values (walk speed, world reveal, eye contact, breath and wake intensity).
- **`src/narrative/director.ts`** (`ScrollDirector`) maps scroll progress 0→1 onto keyframe stops and smoothly interpolates between neighbouring chapters, returning one `EvaluatedNarrativeState` per frame. Past ~88% scroll it hands the camera to auto-orbit and `OrbitControls` (Chapter V). It also owns the Eye Contact, Slow Motion and Free Roam toggles and the reduced-motion mode.

| # | Chapter | What changes |
| --- | --- | --- |
| I | BAGH | Close-up, eyeshine only; the world is still dark |
| II | Disruptive Shadow | Camera drifts behind mangrove stilt-roots; stripes read as camouflage |
| III | Two Hundred & Fifty Kilograms | Low angle, slow motion: every pawstep presses light out of the silt |
| IV | The Noctiluca Wake | Wide tidal view; the glowing wake trails the tiger and fades over ~7.5 s |
| V | Sovereign Territory | Drag to orbit; tap the water to make your own ripples |

### 2. The tiger
- **`public/bengal_tiger.glb`** is a rigged, animated mesh with a 33-bone quadruped skeleton (bone names are asserted in `tests/glb.test.ts`) and a walk clip.
- **`src/engine/tiger.ts`** loads the GLB and builds two layers:
  1. A **"velvet-void" hull**, a near-black skinned mesh whose dark stripes absorb light, so the stripes read as negative space.
  2. **GPU-skinned fur strands**: `src/engine/streamlines.ts` traces evenly spaced flow lines across the mesh surface along a hand-authored hair direction field. Each strand carries its own skin weights, so the vertex shader (`src/shaders/tigerFur.glsl.ts`) skins it from the bone texture just like the mesh. The same file raycasts eyeshine (tapetum lucidum), whiskers and claws onto the face and paws.
- **`src/engine/gait.ts`** samples the walk clip 240 times to find exactly when each paw touches down and lifts off. It derives a zero-slip forward speed so the planted paws never skate, and the touchdown events drive pugmarks, splashes and sound.
- **`src/engine/breath.ts`** emits nostril mist on a 1.8 s breathing cycle that is shared with the fur's chest pulse and the audio heartbeat.

### 3. The world
- **`src/engine/tideflat.ts`** + **`src/shaders/tideflat.glsl.ts`**: a water plane with a half-resolution planar reflection. It has procedural pugmarks, ring buffers of paw and cursor ripples (up to 28), Noctiluca glow that decays after 7.5 s, splash droplets, and a scrolling mud bank, so the world moves past a tiger that stays put.
- **`src/engine/mangroves.ts`** + **`src/shaders/mangroves.glsl.ts`**: three tiers of procedurally generated mangroves (Rhizophora stilt-roots, pneumatophores, far canopy), plus reeds and fireflies, all built from seeded noise (`mulberry32` in `src/engine/math.ts`). Point counts are thinned on mobile with `setDrawRange`.
- **`src/engine/volumetricMist.ts`**: a ray-marched mist pass shaped by the tiger's live bone capsules, with 140 embers advected through the vortices behind its hips.
- **`src/engine/composer.ts`**: post-processing (bloom tuned so saffron fur and cyan plankton glow without washing out the black stripes).

### 4. Sound and UI
- **`src/audio/soundscape.ts`** is a zero-asset WebAudio synth with a sub-bass heartbeat, breath, wet-silt paw thuds, water slosh and a tide/wind bed. It stays silent until you press **Sound**.
- **`src/ui/overlay.ts`** + **`styles.css`** hold the chapter text, the chapter rail (I–V) and the Eye Contact / Slow Motion / Free Roam / Sound buttons, all real `<button>`s with ARIA labels.
- **Accessibility:** `prefers-reduced-motion` disables smooth scrolling, strobing and the fur "comet" shimmer. The canvas keeps `touch-action: pan-y` so mobile users can always scroll past it.
- **Testing hooks:** `window.__baghReady` and `window.__baghDebug` expose live state, which the Playwright suite uses.

---

## Make it your own

- **Rewrite the story:** edit titles, verses, camera poses and sim values in `src/narrative/chapters.ts`, and the scroll keyframes in `KEYFRAME_STOPS` in `director.ts`. Adding a chapter means adding an entry and a keyframe stop.
- **Recolour it:** the palette lives in the GLSL strings in `src/shaders/*.glsl.ts` (saffron fur, velvet black, cyan Noctiluca). Bloom strength is in `src/engine/composer.ts`.
- **Swap the animal:** replace `public/bengal_tiger.glb` with any rigged quadruped that has a walk clip. Then update the bone names in `TIGER_PAW_BONES` (`src/engine/gait.ts`) and `tests/glb.test.ts`, and the hair direction rules in `streamlines.ts`.
- **Change the soundscape:** every sound is a few oscillators and filters in `src/audio/soundscape.ts`.

### Regenerating the tiger asset (optional)

You don't need this to run or fork the project; the finished GLB is committed. The pipeline is:

1. A raw, unrigged tiger mesh was AI-generated with an image-to-3D model on [fal](https://fal.ai).
2. `scripts/modal_build_tiger.py` runs Blender 4.2 headless on a [Modal](https://modal.com) GPU, using `scripts/blender_tiger_worker.py` to rig, weight, animate and texture the mesh and render a QA contact sheet.

```bash
# needs uv + a Modal account (`modal token new`)
npm run build:asset
```

The default source URL in the script is a temporary fal CDN link and may have expired. Put your own raw mesh at `scratch/hunyuan_raw_tiger.glb` and the script will upload that instead.

---

## Credits and licenses

- Code: [MIT](LICENSE) © 2026 Prayush Kale.
- [three.js](https://github.com/mrdoob/three.js) (MIT).
- Fonts: [Cormorant Garamond](https://fonts.google.com/specimen/Cormorant+Garamond) and [Plus Jakarta Sans](https://fonts.google.com/specimen/Plus+Jakarta+Sans), both under the SIL Open Font License 1.1.
- Tiger model: AI-generated with fal, rigged and animated in Blender by this project's pipeline.
