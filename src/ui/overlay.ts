import { CHAPTERS } from '../narrative/chapters';
import type { EvaluatedNarrativeState } from '../narrative/director';

export interface OverlayCallbacks {
  onSelectChapter: (chapterIndex: number) => void;
  onToggleEyeContact: () => void;
  onToggleSlowMo: () => void;
  onToggleFreeRoam: () => void;
  onToggleSound: () => void;
}

export interface OverlayController {
  renderState: (
    state: EvaluatedNarrativeState,
    flags: {
      manualFreeRoam: boolean;
      manualSlowMo: boolean;
      manualEyeContact: boolean;
      soundEnabled: boolean;
    }
  ) => void;
  hideLoading: () => void;
}

export function mountDiegeticOverlay(
  container: HTMLElement,
  callbacks: OverlayCallbacks
): OverlayController {
  container.innerHTML = `
    <header class="top-anchor">
      <p class="binomial-mark">Sundarbans · Dead Low Tide</p>
      <button
        type="button"
        class="tactile-btn mobile-tuning-toggle"
        data-action="mobile-tuning"
        aria-expanded="false"
      >
        Gaze &amp; Pace
      </button>
    </header>

    <nav class="chapter-rail" aria-label="Chapters">
      ${CHAPTERS.map(
        (ch) => `
        <button
          type="button"
          class="rail-node"
          data-chapter-jump="${ch.index}"
          aria-label="Chapter ${ch.numeral}: ${ch.title}"
          ${ch.index === 0 ? 'aria-current="step"' : ''}
        >
          ${ch.numeral}
        </button>`
      ).join('')}
    </nav>

    <div class="bottom-bar">
      <section class="chapter-spread" id="chapter-spread" aria-live="polite">
        <span class="chapter-numeral" id="chapter-numeral">${CHAPTERS[0].numeral}</span>
        <h1 class="chapter-title" id="chapter-title">${CHAPTERS[0].title}</h1>
        <p class="chapter-subtitle" id="chapter-subtitle">${CHAPTERS[0].subtitle ?? ''}</p>
        <p class="chapter-verse" id="chapter-verse">${CHAPTERS[0].verse}</p>
        <span class="scroll-whisper" id="scroll-whisper">Scroll to wade deeper</span>
      </section>

      <div class="tactile-controls" role="group" aria-label="Experience controls">
        <div class="secondary-toggles" id="secondary-toggles">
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
        </div>

        <div class="primary-toggles">
          <button
            type="button"
            class="tactile-btn"
            data-action="free-roam"
            aria-pressed="false"
          >
            <span id="free-roam-label">Free Roam</span>
          </button>
          <button
            type="button"
            class="tactile-btn"
            data-action="sound"
            aria-pressed="false"
            aria-label="Sound"
          >
            <svg class="wave-icon" viewBox="0 0 16 12" aria-hidden="true">
              <line x1="2" y1="4" x2="2" y2="8" />
              <line x1="6" y1="2" x2="6" y2="10" />
              <line x1="10" y1="3" x2="10" y2="9" />
              <line x1="14" y1="5" x2="14" y2="7" />
            </svg>
            <span>Sound</span>
          </button>
        </div>
      </div>
    </div>
  `;

  const spreadEl = container.querySelector<HTMLElement>('#chapter-spread')!;
  const numeralEl = container.querySelector<HTMLElement>('#chapter-numeral')!;
  const titleEl = container.querySelector<HTMLElement>('#chapter-title')!;
  const subtitleEl = container.querySelector<HTMLElement>('#chapter-subtitle')!;
  const verseEl = container.querySelector<HTMLElement>('#chapter-verse')!;
  const whisperEl = container.querySelector<HTMLElement>('#scroll-whisper')!;
  const secondaryDrawer = container.querySelector<HTMLElement>('#secondary-toggles')!;
  const mobileTuningBtn = container.querySelector<HTMLButtonElement>(
    '[data-action="mobile-tuning"]'
  )!;

  const railBtns = Array.from(
    container.querySelectorAll<HTMLButtonElement>('[data-chapter-jump]')
  );
  const eyeBtn = container.querySelector<HTMLButtonElement>('[data-action="eye-contact"]')!;
  const slowBtn = container.querySelector<HTMLButtonElement>('[data-action="slow-mo"]')!;
  const roamBtn = container.querySelector<HTMLButtonElement>('[data-action="free-roam"]')!;
  const roamLabel = container.querySelector<HTMLElement>('#free-roam-label')!;
  const soundBtn = container.querySelector<HTMLButtonElement>('[data-action="sound"]')!;

  railBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.dataset.chapterJump ?? '0');
      callbacks.onSelectChapter(idx);
    });
  });

  mobileTuningBtn.addEventListener('click', () => {
    const isOpen = secondaryDrawer.classList.toggle('open');
    mobileTuningBtn.setAttribute('aria-expanded', String(isOpen));
  });

  eyeBtn.addEventListener('click', () => callbacks.onToggleEyeContact());
  slowBtn.addEventListener('click', () => callbacks.onToggleSlowMo());
  roamBtn.addEventListener('click', () => callbacks.onToggleFreeRoam());
  soundBtn.addEventListener('click', () => callbacks.onToggleSound());

  let activeChapter = -1;

  return {
    renderState(state, flags) {
      if (state.chapterIndex !== activeChapter) {
        activeChapter = state.chapterIndex;
        const ch = CHAPTERS[activeChapter];
        numeralEl.textContent = ch.numeral;
        titleEl.textContent = ch.title;
        if (ch.subtitle) {
          subtitleEl.textContent = ch.subtitle;
          subtitleEl.style.display = 'block';
        } else {
          subtitleEl.textContent = '';
          subtitleEl.style.display = 'none';
        }
        verseEl.textContent = ch.verse;
        whisperEl.style.display = activeChapter === 0 ? 'inline-block' : 'none';
        spreadEl.classList.toggle('receded', activeChapter === 4);

        railBtns.forEach((btn, idx) => {
          if (idx === activeChapter) {
            btn.setAttribute('aria-current', 'step');
          } else {
            btn.removeAttribute('aria-current');
          }
        });
      }

      eyeBtn.setAttribute('aria-pressed', String(flags.manualEyeContact));
      slowBtn.setAttribute('aria-pressed', String(flags.manualSlowMo));
      roamBtn.setAttribute('aria-pressed', String(flags.manualFreeRoam));
      roamLabel.textContent = flags.manualFreeRoam ? 'Exit Free Roam' : 'Free Roam';
      soundBtn.setAttribute('aria-pressed', String(flags.soundEnabled));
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
