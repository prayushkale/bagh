# DESIGN.md — BAGH: The Living Sundarbans Monograph

## 1. Identity, Surface Classification & Ambition Tier

- **Project:** BAGH — Sundarbans Tideflat Nocturne (*Panthera tigris tigris*)
- **Surface Classification:** `3D / Scroll Story Site` (Archetype 3)
- **Dominant Constraint:** Continuous physical 3D media scrubbed smoothly by scroll and direct 3D manipulation, paired with effortless WCAG AA (`>= 4.5:1`) readability for substantive Royal Bengal Tiger natural history without ever obscuring the prowling tiger.
- **Ambition Tier:** `Tier L — Showcase Breakthrough`
- **Originality Mode:** `Craft & Structure Study` (0% copied assets, copy, or brand marks; clean-room adaptations of MIT Vault blueprints + visual cadence study only)
- **Media & Asset Provenance:** `$0` AI media spend. Existing `scratch/hunyuan_raw_tiger.glb` is resculpted, re-proportioned, textured, rigged (33 bones), and animated in headless Blender 4.2.4 LTS on Modal.com NVIDIA L4 GPU (`scripts/modal_build_tiger.py` + `scripts/blender_tiger_worker.py`). All environments, lighting, water, sky, leaves, fireflies, shockwaves, and multi-bus audio (including the 4-layer tiger roar) are authored procedurally in TypeScript, GLSL, and WebAudio.
- **Single Climax:** **The Infrasonic Roar** — clicking the tiger's head, pressing `R`, or triggering the **Roar** action drops the sculpted jaw to bare canines, pins the ears back, ignites a golden-amber coat surge, blasts an expanding 3D volumetric acoustic shockwave ring across the mist and *Noctiluca* tideflat, scatters surrounding fireflies, and unleashes a multi-formant echoing roar.

---

## 2. Signature Centerpiece Spec (First-Viewport Wow-Factor Gate)

- **The Pause Question:** On the first viewport (`1440×900` desktop & `390×844` mobile), a visitor confronts a massive-headed, furrowed-browed, fiery-eyed bioluminescent Royal Bengal Tiger wading directly toward them across electric-turquoise *Noctiluca* ripples, framed by moonlit emerald-teal *Rhizophora* mangroves, volumetric twilight moonlight god-rays, tumbling luminous leaves, and swirling golden-aqua fireflies — with an unmistakable animated ember-to-cyan **Scroll Beacon** inviting them deeper.
- **Layer A Mechanism & Incumbent Leverage:** Incumbent `three` (`^0.174.0`) + Blender-resculpted 33-bone GPU-skinned `public/bengal_tiger.glb` + custom GLSL dual-polarity fur strands & velvet-void stripe hull + half-res planar water reflection + raymarched 9-capsule volumetric mist + moonlit sky dome + volumetric light shafts + single-clock `lenis` smooth scroll.
- **Explicitly Rejected Weak Substitutes:** Zero static CSS dot/line grids, zero flat darkroom voids (`#020306` black-crush banned), zero decorative blurred cards or purple SaaS gradients, zero timid 1-sentence whispers.
- **Rung 0 & Performance Guardrails:**
  - Instant first-paint ground (`#06131C`) prevents white flash; loading veil dissolves immediately on Frame 1 ready.
  - `DPR <= 2.0` desktop (`<= 1.75` mobile); `visibilitychange` pauses render loop and smoothly ramps WebAudio gain; mobile draw-range thinning preserves 60fps smoothness.
  - `prefers-reduced-motion: reduce` disables Lenis momentum, roar camera shake, chromatic pulse, fur comet shimmer, leaf swirl, and CSS animations while preserving full chapter storytelling, static clarity, and dossier access.
  - Tailored dark-emerald translucent scrims (`rgba(6, 19, 28, 0.80)`) guarantee `>= 7:1` body contrast over bright bioluminescent water and mist.

---

## 3. Component-Slot Inventory & License-Verified Vault Audit

All candidates were verified via `vault.py inspect --json`; zero `.vault-cache/` files exist in `src/` or `public/`.

| Page Widget / Feature | Vault `primary_category` | Audited Craft-4/5 Vault IDs | `license_policy` / `source_type` | Adaptation Strategy |
|---|---|---|---|---|
| **3D Tiger & Bioluminescent Wake** | `3d-webgl` / `background-shader` | `glsl-studies:26-bioluminescent-wake`, `glsl-studies:05-vortex-ring`, `codrops-hub:sakura-fantasy` | `commercial_ok` (`clean_source`, MIT) | Clean-room native GLSL integration: turbulent plankton wake eddies (`tideflat.glsl.ts`), toroidal roar shockwave ring & drifting moonlit mangrove leaves (`skyAndMagic.ts`). |
| **3D Scroll Story Cadence** | `scroll-story` | `landing-inspiration:le-voyage-azarien`, `landing-inspiration:theyearofgreta` | `reference_only` (`visual_only`) | Clean-room pacing study only: resting chapter landings, depth separation between illuminated point-cloud foreground and twilight horizon. |
| **Luminous Scroll Beacon & Tide-Gauge Spine** | `scroll-story` | `21st-components:manuarora700--tracing-beam`, `animorio:interference-waves-on-scroll` | `commercial_ok` | Clean-room native vertical gradient progress filament linking Chapters I–V + pulsing Chapter I Scroll Beacon. |
| **Naturalist Field Dossier & Anatomy Tabs** | `modal-drawer` / `accordion-tabs` | `mengto-skills-demos:sylva-field-guide-layout` | `commercial_ok` (`clean_source`, MIT) | Clean-room botanical/zoological specimen rules, vertical hairlines, taxonomic numbering, and tabbed anatomy panels re-tokenized to Luminous Sundarbans. |
| **Acoustic Waveform & Roar Action Bar** | `micro-interaction` / `button-cta` | `21st-components:sidiora-labs--range-slider-wave` | `commercial_ok` (`runnable_blueprint`) | Clean-room live `AnalyserNode`-driven waveform bars inside the Sound control + glowing Roar trigger button (`>= 44px` touch targets). |

---

## 4. Color System (Luminous Sundarbans Triplets)

60-30-10 discipline: luminous deep estuarine twilight neutrals anchor 70% of UI chrome; warm bone ivory carries all readable prose; Molten Bengal Saffron and Electric Noctiluca Cyan split the `< 10%` interactive & luminous accents.

| Gloss | Hex | OKLCH | Semantic Role | Contrast Verification |
|---|---|---|---|---|
| **Estuarine Midnight** | `#06131C` | `oklch(0.175 0.028 232)` | `--bg-estuary` (page ground & sky nadir) | Base dark neutral |
| **Mangrove Canopy Deep** | `#0C2530` | `oklch(0.245 0.038 220)` | `--surface-dossier` (elevated drawer & badge surface) | Distinct border step over ground |
| **Tidal Teal Mist** | `#164656` | `oklch(0.365 0.058 214)` | `--surface-elevated` (hover & active tab fill) | High-contrast hover surface |
| **Warm Ivory Bone** | `#FBF5E9` | `oklch(0.968 0.018 85)` | `--ink-ivory` (primary H1, titles, active controls) | `16.2:1` on `#06131C`; `13.4:1` on `#0C2530` |
| **Moonlit Parchment** | `#E4DEC9` | `oklch(0.895 0.025 90)` | `--ink-parchment` (body prose, field notes) | `13.5:1` on `#06131C`; `11.1:1` on `#0C2530` |
| **Silted Mist Gray** | `#B8C7CC` | `oklch(0.810 0.020 212)` | `--ink-muted` (secondary labels, unit captions) | `10.1:1` on `#06131C`; `8.2:1` on `#0C2530` |
| **Molten Bengal Saffron** | `#FF8A2B` | `oklch(0.735 0.178 52)` | `--saffron-ember` (active chapter, Roar CTA, primary focus) | `8.4:1` on `#06131C` |
| **Electric Noctiluca Cyan** | `#38F5E6` | `oklch(0.885 0.145 182)` | `--noctiluca-cyan` (active toggles, scroll fill, anatomy pins) | `13.8:1` on `#06131C` |
| **Luminous Hairline** | `rgba(251, 245, 233, 0.22)` | `oklch(0.968 0.018 85 / 0.22)` | `--hairline` (specimen dividers & borders) | Crisp `>= 3:1` structural edge on focus/active |

Forced-colors fallback (`@media (forced-colors: active)`): crisp `Canvas`, `CanvasText`, and `Highlight` outlines across all interactive controls, chapter nodes, pins, and dossier tabs.

---

## 5. Typography & Spatial Scale

- **Display Font:** `Cormorant Garamond` (self-hosted `.woff2`, weights 400–500 + italic for binomial species names only — zero single-word headline accent gimmicks).
  - Desktop & Mobile `<h1>`: `clamp(2.35rem, 5.0vw, 4.8rem)`, `line-height: 0.98`, `letter-spacing: -0.018em`.
- **Body & UI Font:** `Plus Jakarta Sans` (self-hosted `.woff2`, weights 400–500).
  - Body prose & field notes: `clamp(1rem, 1.08vw, 1.0625rem)` (`>= 16px` floor everywhere), `line-height: 1.58`, measure `45–66ch`.
  - Controls & spec badges: `0.8125rem–0.875rem`, minimum interactive hit box **`44px × 44px`**.
- **Spatial Scale:** Strictly derived from `4px` increments (`4, 8, 12, 16, 24, 32, 48, 64`).

---

## 6. Section Cadence & 4-Driver Motion Spec

| Driver | Element | Visitor-Facing Job | Native Unit & Rules |
|---|---|---|---|
| **Follows the scroll** | 5-Chapter Camera Rig + Tide-Gauge Progress Spine | Glides smoothly from eye-level portrait to wide bioluminescent wake as the visitor scrolls | `560vh` scroll track driven by single `Lenis` clock (`lerp: 0.085`), C1 Hermite plateaus per chapter; native instant scroll under `prefers-reduced-motion`. |
| **Plays once** | Chapter Copy Crossfade, Field Dossier Drawer, Tiger Roar Climax | Reveals biological stories cleanly and delivers unmistakable audiovisual feedback on Roar | UI transitions `320ms cubic-bezier(0.22, 1, 0.36, 1)`; Roar sequence `2500ms` (jaw open, ear pin, shockwave ring, fur flare); collapsed under `prefers-reduced-motion`. |
| **Moves on its own** | Tiger 4-Beat Prowl, Breath Mist, Moonlight God-Rays, Fireflies, Drifting Leaves, Plankton Shoals | Keeps the Sundarbans ecosystem alive and magical at rest | `1.60s` walk cycle, `1.80s` breath cycle, slow ambient drift; paused on `document.hidden`; simplified static/calm motion under `prefers-reduced-motion`. |
| **Reacts to the pointer** | Auto Free-Roam Drag Orbit, Water Ripples, Tiger Body Clicks, Cursor Gaze & Firefly Attraction | Grants instant 360° exploration on drag (exiting cleanly on scroll) and tactile intimacy with the tiger | `> 8px` drag engages OrbitControls from exact current pose; wheel/scroll immediately resumes guided choreography; desktop fine-pointer hover (`@media (hover: hover) and (pointer: fine)`). |
