import type { AnatomyPinId } from '../engine/tiger';
import {
  ANATOMY_PINS,
  CHAPTERS,
  DOSSIER_SECTIONS,
  type DossierTabId,
} from '../narrative/chapters';
import type { EvaluatedNarrativeState } from '../narrative/director';

export interface OverlayCallbacks {
  onSelectChapter: (chapterIndex: number) => void;
  onToggleEyeContact: () => void;
  onToggleSlowMo: () => void;
  onToggleFreeRoam: () => void;
  onResumeStory: () => void;
  onToggleSound: () => void;
  onTriggerRoar: () => void;
  onToggleAnatomyPins: () => void;
  onSelectAnatomyPin: (pinId: AnatomyPinId) => void;
  onDossierToggle?: (open: boolean) => void;
}

export interface OverlayFlags {
  manualFreeRoam: boolean;
  autoFreeRoam: boolean;
  manualSlowMo: boolean;
  manualEyeContact: boolean;
  soundEnabled: boolean;
  roarActive: boolean;
  anatomyPinsVisible: boolean;
  focusedPinId: AnatomyPinId | null;
  spectrum: [number, number, number, number];
}

export interface ProjectedPin {
  id: AnatomyPinId;
  x: number;
  y: number;
  visible: boolean;
}

export interface OverlayController {
  renderState: (state: EvaluatedNarrativeState, flags: OverlayFlags) => void;
  updateAnatomyPins: (pins: ProjectedPin[], visible: boolean) => void;
  openDossier: (tab?: DossierTabId) => void;
  closeDossier: () => void;
  isDossierOpen: () => boolean;
  showHint: (message: string) => void;
  hideLoading: () => void;
}

export function mountDiegeticOverlay(
  container: HTMLElement,
  callbacks: OverlayCallbacks
): OverlayController {
  const ch0 = CHAPTERS[0];

  container.innerHTML = `
    <header class="top-anchor">
      <div class="brand-cluster">
        <p class="binomial-mark">BAGH<span class="binomial-sub"> · Sundarbans Low Tide</span></p>
        <div class="mode-chip" id="mode-chip" hidden>
          <span class="mode-dot" aria-hidden="true"></span>
          <span id="mode-chip-text">Free Roam · Scroll to resume</span>
          <button type="button" class="mode-resume-btn" data-action="resume-story">Resume</button>
        </div>
      </div>

      <div class="top-actions">
        <button
          type="button"
          class="tactile-pill"
          data-action="dossier-toggle"
          aria-expanded="false"
          aria-controls="dossier-drawer"
        >
          <span class="pill-dot" aria-hidden="true"></span>
          <span>Field Dossier</span>
        </button>
        <button
          type="button"
          class="tactile-pill mobile-tuning-toggle"
          data-action="mobile-tuning"
          aria-expanded="false"
          aria-controls="secondary-toggles"
        >
          Controls
        </button>
      </div>
    </header>

    <div class="anatomy-pins-layer" id="anatomy-pins-layer" aria-label="Interactive tiger anatomy hotspots">
      <svg class="pin-leaders" width="100%" height="100%" aria-hidden="true">
        ${ANATOMY_PINS.map(pin => `<line data-line="${pin.id}"/>`).join('')}
      </svg>
      ${ANATOMY_PINS.map(
        (pin) => `
        <button
          type="button"
          class="anatomy-pin"
          data-pin-id="${pin.id}"
          aria-label="Inspect ${pin.label}: ${pin.stat}"
        >
          <span class="pin-diamond" aria-hidden="true"></span>
          <span class="pin-tag">${pin.label}</span>
          <span class="pin-short">${pin.id}</span>
        </button>`
      ).join('')}
    </div>

    <nav class="chapter-rail" aria-label="Chapters">
      <div class="tide-gauge-track" aria-hidden="true">
        <div class="tide-gauge-fill" id="tide-gauge-fill"></div>
      </div>
      ${CHAPTERS.map(
        (ch) => `
        <button
          type="button"
          class="rail-node"
          data-chapter-jump="${ch.index}"
          aria-label="Chapter ${ch.numeral}: ${ch.title}"
          ${ch.index === 0 ? 'aria-current="step"' : ''}
        >
          <span class="rail-tooltip" aria-hidden="true">${ch.title}</span>
          <span class="rail-numeral">${ch.numeral}</span>
        </button>`
      ).join('')}
    </nav>

    <button
      type="button"
      class="scroll-beacon"
      id="scroll-beacon"
      aria-label="Scroll down to explore all 5 chapters"
    >
      <span class="scroll-beacon-label">Scroll to Explore</span>
      <span class="scroll-beacon-sub">Drag to orbit · Click tiger to roar</span>
      <span class="scroll-beacon-thread" aria-hidden="true">
        <span class="scroll-beacon-drop"></span>
      </span>
      <svg class="scroll-chevron" viewBox="0 0 18 10" aria-hidden="true">
        <path d="M2 2 L9 8 L16 2" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" />
      </svg>
    </button>

    <div class="interaction-toast" id="interaction-toast" role="status" aria-live="polite" hidden></div>

    <div class="bottom-bar">
      <section class="chapter-spread" id="chapter-spread" aria-live="polite">
        <div class="chapter-meta-row">
          <span class="chapter-numeral" id="chapter-numeral">${ch0.numeral} / V</span>
          <button type="button" class="inline-dossier-link" data-action="open-chapter-dossier">
            Read Field Notes →
          </button>
        </div>
        <h1 class="chapter-title" id="chapter-title">${ch0.title}</h1>
        <p class="chapter-subtitle" id="chapter-subtitle">${ch0.subtitle ?? ''}</p>
        <p class="chapter-verse" id="chapter-verse">${ch0.verse}</p>
        <p class="chapter-field-note" id="chapter-field-note">${ch0.fieldNote}</p>
        <dl class="chapter-facts" id="chapter-facts">
          ${ch0.facts
            .map(
              (f) => `
            <div class="fact-item">
              <dt>${f.label}</dt>
              <dd>${f.value}</dd>
            </div>`
            )
            .join('')}
        </dl>
      </section>

      <div class="tactile-controls" role="group" aria-label="Experience controls">
        <div class="secondary-toggles" id="secondary-toggles">
          <button
            type="button"
            class="tactile-btn"
            data-action="anatomy"
            aria-pressed="false"
          >
            Anatomy
          </button>
          <button
            type="button"
            class="tactile-btn"
            data-action="eye-contact"
            aria-pressed="false"
          >
            Eye Contact
          </button>
          <button
            type="button"
            class="tactile-btn"
            data-action="slow-mo"
            aria-pressed="false"
          >
            Slow Motion
          </button>
          <button
            type="button"
            class="tactile-btn"
            data-action="free-roam"
            aria-pressed="false"
          >
            <span id="free-roam-label">Free Roam</span>
          </button>
        </div>

        <div class="primary-toggles">
          <button
            type="button"
            class="tactile-btn roar-cta"
            data-action="roar"
            aria-label="Trigger Bengal tiger roar (shortcut R)"
          >
            <span class="roar-pulse-ring" aria-hidden="true"></span>
            <span>Roar</span>
          </button>
          <button
            type="button"
            class="tactile-btn sound-cta needs-unlock"
            data-action="sound"
            aria-pressed="false"
            aria-label="Toggle Sundarbans soundscape and footsteps"
          >
            <svg class="wave-icon" viewBox="0 0 18 14" aria-hidden="true">
              <line class="wave-bar" x1="2" y1="5" x2="2" y2="9" />
              <line class="wave-bar" x1="6.5" y1="3" x2="6.5" y2="11" />
              <line class="wave-bar" x1="11.5" y1="3" x2="11.5" y2="11" />
              <line class="wave-bar" x1="16" y1="5" x2="16" y2="9" />
            </svg>
            <span id="sound-label">Sound</span>
          </button>
        </div>
      </div>
    </div>

    <aside
      class="dossier-drawer"
      id="dossier-drawer"
      role="dialog"
      aria-label="Royal Bengal Tiger Field Monograph"
      aria-hidden="true"
      data-lenis-prevent
    >
      <div class="dossier-header">
        <div>
          <p class="dossier-kicker">Panthera tigris tigris · Field Monograph</p>
          <h2 class="dossier-title" id="dossier-heading">${DOSSIER_SECTIONS[0].heading}</h2>
        </div>
        <button
          type="button"
          class="dossier-close"
          data-action="dossier-close"
          aria-label="Close Field Dossier"
        >
          ✕
        </button>
      </div>

      <div class="dossier-tabs" role="tablist" aria-label="Naturalist monograph sections">
        ${DOSSIER_SECTIONS.map(
          (sec, idx) => `
          <button
            type="button"
            role="tab"
            class="dossier-tab"
            data-dossier-tab="${sec.id}"
            aria-selected="${idx === 0 ? 'true' : 'false'}"
          >
            ${sec.label}
          </button>`
        ).join('')}
      </div>

      <div class="dossier-body" id="dossier-body" data-lenis-prevent></div>
    </aside>
  `;

  const spreadEl = container.querySelector<HTMLElement>('#chapter-spread')!;
  const numeralEl = container.querySelector<HTMLElement>('#chapter-numeral')!;
  const titleEl = container.querySelector<HTMLElement>('#chapter-title')!;
  const subtitleEl = container.querySelector<HTMLElement>('#chapter-subtitle')!;
  const verseEl = container.querySelector<HTMLElement>('#chapter-verse')!;
  const fieldNoteEl = container.querySelector<HTMLElement>('#chapter-field-note')!;
  const factsEl = container.querySelector<HTMLElement>('#chapter-facts')!;
  const scrollBeaconEl = container.querySelector<HTMLButtonElement>('#scroll-beacon')!;
  const tideGaugeFill = container.querySelector<HTMLElement>('#tide-gauge-fill')!;
  const modeChipEl = container.querySelector<HTMLElement>('#mode-chip')!;
  const modeChipText = container.querySelector<HTMLElement>('#mode-chip-text')!;
  const toastEl = container.querySelector<HTMLElement>('#interaction-toast')!;

  const secondaryDrawer = container.querySelector<HTMLElement>('#secondary-toggles')!;
  const mobileTuningBtn = container.querySelector<HTMLButtonElement>('[data-action="mobile-tuning"]')!;
  const dossierToggleBtn = container.querySelector<HTMLButtonElement>('[data-action="dossier-toggle"]')!;
  const dossierCloseBtn = container.querySelector<HTMLButtonElement>('[data-action="dossier-close"]')!;
  const openChapterDossierBtn = container.querySelector<HTMLButtonElement>('[data-action="open-chapter-dossier"]')!;
  const resumeStoryBtn = container.querySelector<HTMLButtonElement>('[data-action="resume-story"]')!;
  const dossierDrawer = container.querySelector<HTMLElement>('#dossier-drawer')!;
  const dossierHeading = container.querySelector<HTMLElement>('#dossier-heading')!;
  const dossierBody = container.querySelector<HTMLElement>('#dossier-body')!;
  const dossierTabBtns = Array.from(container.querySelectorAll<HTMLButtonElement>('[data-dossier-tab]'));

  const railBtns = Array.from(container.querySelectorAll<HTMLButtonElement>('[data-chapter-jump]'));
  const anatomyBtn = container.querySelector<HTMLButtonElement>('[data-action="anatomy"]')!;
  const eyeBtn = container.querySelector<HTMLButtonElement>('[data-action="eye-contact"]')!;
  const slowBtn = container.querySelector<HTMLButtonElement>('[data-action="slow-mo"]')!;
  const roamBtn = container.querySelector<HTMLButtonElement>('[data-action="free-roam"]')!;
  const roamLabel = container.querySelector<HTMLElement>('#free-roam-label')!;
  const roarBtn = container.querySelector<HTMLButtonElement>('[data-action="roar"]')!;
  const soundBtn = container.querySelector<HTMLButtonElement>('[data-action="sound"]')!;
  const soundLabel = container.querySelector<HTMLElement>('#sound-label')!;
  const waveBars = Array.from(container.querySelectorAll<SVGLineElement>('.wave-bar'));

  const pinsLayer = container.querySelector<HTMLElement>('#anatomy-pins-layer')!;
  const lines = new Map(ANATOMY_PINS.map(pin =>
    [pin.id, pinsLayer.querySelector<SVGLineElement>(`[data-line="${pin.id}"]`)!]
  ));
  const pinButtons = new Map<AnatomyPinId, HTMLButtonElement>();
  container.querySelectorAll<HTMLButtonElement>('[data-pin-id]').forEach((btn) => {
    const id = btn.dataset.pinId as AnatomyPinId;
    pinButtons.set(id, btn);
    btn.addEventListener('click', () => {
      callbacks.onSelectAnatomyPin(id);
      requestAnimationFrame(() => resumeStoryBtn.focus({ preventScroll: true }));
    });
  });

  let activeChapter = -1;
  let focusedPin: AnatomyPinId | null = null;
  const dossierTab = () => ANATOMY_PINS.find((pin) => pin.id === focusedPin)?.dossierTab
    ?? CHAPTERS[Math.max(0, activeChapter)].dossierTab;
  let dossierOpen = false;
  let toastTimer: number | null = null;

  const renderDossierTab = (tabId: DossierTabId): void => {
    const sec = DOSSIER_SECTIONS.find((s) => s.id === tabId) ?? DOSSIER_SECTIONS[0];
    dossierHeading.textContent = sec.heading;
    dossierTabBtns.forEach((b) => {
      b.setAttribute('aria-selected', String(b.dataset.dossierTab === tabId));
    });

    dossierBody.innerHTML = `
      <p class="dossier-summary">${sec.summary}</p>
      <div class="dossier-metrics">
        ${sec.metrics
          .map(
            (m) => `
          <div class="metric-row">
            <div class="metric-top">
              <span class="metric-label">${m.label}</span>
              <span class="metric-value">${m.value}</span>
            </div>
            <div class="metric-track"><span class="metric-fill" style="width: ${m.fillPct}%"></span></div>
            <p class="metric-note">${m.note}</p>
          </div>`
          )
          .join('')}
      </div>
      <div class="dossier-entries">
        ${sec.entries
          .map(
            (e) => `
          <article class="dossier-entry">
            <h3>${e.title}</h3>
            <p>${e.body}</p>
            ${
              e.pinId
                ? `<button type="button" class="entry-focus-btn" data-focus-pin="${e.pinId}">Focus Camera on Specimen →</button>`
                : ''
            }
          </article>`
          )
          .join('')}
      </div>
    `;

    dossierBody.querySelectorAll<HTMLButtonElement>('[data-focus-pin]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const pinId = btn.dataset.focusPin as AnatomyPinId;
        callbacks.onSelectAnatomyPin(pinId);
        closeDossier();
        requestAnimationFrame(() => resumeStoryBtn.focus({ preventScroll: true }));
      });
    });
  };

  const openDossier = (tab?: DossierTabId): void => {
    if (tab) {
      renderDossierTab(tab);
    }
    dossierOpen = true;
    dossierDrawer.classList.add('open');
    dossierDrawer.setAttribute('aria-hidden', 'false');
    dossierToggleBtn.setAttribute('aria-expanded', 'true');
    callbacks.onDossierToggle?.(true);
  };

  const closeDossier = (): void => {
    dossierOpen = false;
    dossierDrawer.classList.remove('open');
    dossierDrawer.setAttribute('aria-hidden', 'true');
    dossierToggleBtn.setAttribute('aria-expanded', 'false');
    callbacks.onDossierToggle?.(false);
  };

  renderDossierTab('anatomy');

  railBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.dataset.chapterJump ?? '0');
      callbacks.onSelectChapter(idx);
    });
  });

  scrollBeaconEl.addEventListener('click', () => {
    callbacks.onSelectChapter(1);
  });

  mobileTuningBtn.addEventListener('click', () => {
    const isOpen = secondaryDrawer.classList.toggle('open');
    mobileTuningBtn.setAttribute('aria-expanded', String(isOpen));
  });

  dossierToggleBtn.addEventListener('click', () => {
    if (dossierOpen) {
      closeDossier();
    } else {
      openDossier(dossierTab());
    }
  });
  dossierCloseBtn.addEventListener('click', closeDossier);
  openChapterDossierBtn.addEventListener('click', () => {
    openDossier(dossierTab());
  });
  dossierTabBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      renderDossierTab(btn.dataset.dossierTab as DossierTabId);
    });
  });

  resumeStoryBtn.addEventListener('click', () => callbacks.onResumeStory());
  anatomyBtn.addEventListener('click', () => {
    callbacks.onToggleAnatomyPins();
    if (secondaryDrawer.classList.contains('open')) {
      secondaryDrawer.classList.remove('open');
      mobileTuningBtn.setAttribute('aria-expanded', 'false');
      mobileTuningBtn.focus({ preventScroll: true });
    }
  });
  eyeBtn.addEventListener('click', () => callbacks.onToggleEyeContact());
  slowBtn.addEventListener('click', () => callbacks.onToggleSlowMo());
  roamBtn.addEventListener('click', () => callbacks.onToggleFreeRoam());
  roarBtn.addEventListener('click', () => callbacks.onTriggerRoar());
  soundBtn.addEventListener('click', () => callbacks.onToggleSound());

  return {
    renderState(state, flags) {
      // Continuous Tide-Gauge scroll fill
      tideGaugeFill.style.height = `${Math.round(state.progress * 1000) / 10}%`;

      // Show unmistakable Scroll Beacon at top of Chapter I; dissolve gracefully as soon as visitor scrolls
      const pinChanged = focusedPin !== flags.focusedPinId;
      focusedPin = flags.focusedPinId;
      spreadEl.classList.toggle('choosing-pin', flags.anatomyPinsVisible && !focusedPin);
      const showBeacon = !flags.anatomyPinsVisible && !flags.roarActive && state.progress < 0.045 && !flags.autoFreeRoam && !flags.manualFreeRoam && !dossierOpen;
      scrollBeaconEl.classList.toggle('hidden', !showBeacon);
      scrollBeaconEl.setAttribute('aria-hidden', String(!showBeacon));

      // Live Mode Chip (Auto Free Roam / Locked Free Roam / Anatomy Inspection)
      if (flags.manualFreeRoam) {
        modeChipEl.hidden = false;
        modeChipText.textContent = 'Free Roam Locked · Drag & zoom';
      } else if (flags.autoFreeRoam) {
        modeChipEl.hidden = false;
        modeChipText.textContent = 'Free Roam · Scroll anytime to resume';
      } else if (flags.focusedPinId) {
        const pinSpec = ANATOMY_PINS.find((p) => p.id === flags.focusedPinId);
        modeChipEl.hidden = false;
        modeChipText.textContent = pinSpec?.label ?? 'Specimen';
      } else {
        modeChipEl.hidden = true;
      }

      if (state.chapterIndex !== activeChapter || pinChanged) {
        activeChapter = state.chapterIndex;
        const ch = CHAPTERS[activeChapter];
        const pin = ANATOMY_PINS.find(p => p.id === focusedPin);
        numeralEl.textContent = pin ? 'Anatomy' : `${ch.numeral} / V`;
        titleEl.textContent = pin?.label ?? ch.title;
        if (ch.subtitle && !pin) {
          subtitleEl.textContent = ch.subtitle;
          subtitleEl.style.display = 'block';
        } else {
          subtitleEl.textContent = '';
          subtitleEl.style.display = 'none';
        }
        verseEl.textContent = pin?.stat ?? ch.verse;
        fieldNoteEl.textContent = pin?.detail ?? ch.fieldNote;
        spreadEl.classList.toggle('inspecting', !!pin);
        factsEl.innerHTML = ch.facts
          .map(
            (f) => `
          <div class="fact-item">
            <dt>${f.label}</dt>
            <dd>${f.value}</dd>
          </div>`
          )
          .join('');
        spreadEl.classList.toggle('receded', activeChapter === 4);

        railBtns.forEach((btn, idx) => {
          if (idx === activeChapter) {
            btn.setAttribute('aria-current', 'step');
          } else {
            btn.removeAttribute('aria-current');
          }
        });
      }

      anatomyBtn.setAttribute('aria-pressed', String(flags.anatomyPinsVisible));
      eyeBtn.setAttribute('aria-pressed', String(flags.manualEyeContact));
      slowBtn.setAttribute('aria-pressed', String(flags.manualSlowMo));
      roamBtn.setAttribute('aria-pressed', String(flags.manualFreeRoam || flags.autoFreeRoam));
      roamLabel.textContent = flags.manualFreeRoam
        ? 'Exit Free Roam'
        : flags.autoFreeRoam
          ? 'Free Roam (On)'
          : 'Free Roam';
      roarBtn.classList.toggle('roaring', flags.roarActive);
      roarBtn.setAttribute('aria-disabled', String(flags.roarActive));
      soundBtn.setAttribute('aria-pressed', String(flags.soundEnabled));
      soundBtn.classList.toggle('needs-unlock', !flags.soundEnabled);
      soundLabel.textContent = flags.soundEnabled ? 'Sound On' : 'Sound';

      // Live real-time audio spectrum animation on the 4 SVG wave bars!
      for (let i = 0; i < waveBars.length; i++) {
        const level = flags.soundEnabled ? flags.spectrum[i] : 0.28;
        const half = 1.4 + level * 4.8;
        waveBars[i].setAttribute('y1', (7 - half).toFixed(1));
        waveBars[i].setAttribute('y2', (7 + half).toFixed(1));
      }
    },

    updateAnatomyPins(pins, visible) {
      pinsLayer.inert = !visible;
      pinsLayer.classList.toggle('active', visible);
      if (!visible) return;
      // Separate the controls from their moving anchors. Reserve one column
      // on either side of the face and keep adjacent hit areas apart.
      const w = window.innerWidth;
      const h = window.innerHeight;
      const narrow = w < 768;
      const inset = narrow ? 50 : Math.min(0.20 * w, 300);
      const bottom = h - 115;
      const spacing = Math.max(0, Math.min(58, (bottom - 102) / 2));
      const next = [102, 102];
      const remaining = [3, 2];
      for (const p of pins) {
        const btn = pinButtons.get(p.id)!;
        const line = lines.get(p.id)!;
        btn.inert = !p.visible;
        btn.style.opacity = p.visible ? '1' : '0';
        btn.style.pointerEvents = p.visible ? 'auto' : 'none';
        line.style.opacity = p.visible ? '1' : '0';
        const right = p.id === 'eyes' || p.id === 'stripes';
        const column = right ? 1 : 0;
        const x = right ? w - inset - (narrow ? 50 : 0) : inset;
        remaining[column]--;
        const y = Math.min(bottom - remaining[column] * spacing, Math.max(p.y, next[column]));
        next[column] = y + spacing;
        btn.style.transform = `translate3d(${x}px, ${y.toFixed(1)}px, 0) translate(-50%, -50%)`;
        line.setAttribute('x1', String(x));
        line.setAttribute('y1', String(y));
        line.setAttribute('x2', p.x.toFixed(1));
        line.setAttribute('y2', p.y.toFixed(1));
      }
    },

    openDossier,
    closeDossier,
    isDossierOpen: () => dossierOpen,

    showHint(message: string) {
      toastEl.textContent = message;
      toastEl.hidden = false;
      toastEl.classList.add('visible');
      if (toastTimer !== null) window.clearTimeout(toastTimer);
      toastTimer = window.setTimeout(() => {
        toastEl.classList.remove('visible');
        window.setTimeout(() => {
          toastEl.hidden = true;
        }, 320);
      }, 2600);
    },

    hideLoading() {
      const veil = document.getElementById('loading-veil');
      if (veil) {
        veil.classList.add('hidden');
        window.setTimeout(() => veil.remove(), 600);
      }
    },
  };
}
