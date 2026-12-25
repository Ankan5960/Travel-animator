import 'maplibre-gl/dist/maplibre-gl.css';
import './style.css';

import { TravelMapAnimator, type PlaybackState } from './animator';
import { getSmallTransportSvg } from './icons';
import {
  DEFAULT_MAP_LAYOUT,
  getMapLayout,
  isMapLayoutId,
  MAP_LAYOUTS,
  type MapLayoutId,
} from './mapStyles';
import { resolveTour } from './routing';
import { parseTourJson } from './tourParser';
import { TRANSPORT_META } from './types';

const MAP_LAYOUT_STORAGE_KEY = 'travel-animator-map-layout';

const mapContainer = document.getElementById('map') as HTMLDivElement;
const playBtn = document.getElementById('play-btn') as HTMLButtonElement;
const legBadge = document.getElementById('leg-badge') as HTMLSpanElement;
const legTitle = document.getElementById('leg-title') as HTMLSpanElement;
const legDate = document.getElementById('leg-date') as HTMLSpanElement;
const progressTrack = document.getElementById('progress-track') as HTMLDivElement;
const progressFill = document.getElementById('progress-fill') as HTMLDivElement;
const mapStyleBtn = document.getElementById('map-style-btn') as HTMLButtonElement;
const mapStyleMenu = document.getElementById('map-style-menu') as HTMLDivElement;
const jsonInput = document.getElementById('json-input') as HTMLInputElement;
const dropOverlay = document.getElementById('drop-overlay') as HTMLDivElement;
const toastEl = document.getElementById('toast') as HTMLDivElement;

function getInitialMapLayout(): MapLayoutId {
  try {
    const saved = window.localStorage.getItem(MAP_LAYOUT_STORAGE_KEY);
    if (isMapLayoutId(saved)) return saved;
  } catch {
    // Ignore storage access restrictions
  }
  return DEFAULT_MAP_LAYOUT;
}

const initialLayout = getInitialMapLayout();
const animator = new TravelMapAnimator(mapContainer, initialLayout);

let isStyleMenuOpen = false;

function setStyleMenuOpen(open: boolean): void {
  isStyleMenuOpen = open;
  mapStyleMenu.classList.toggle('is-open', open);
  mapStyleBtn.setAttribute('aria-expanded', String(open));
}

function renderStyleMenu(activeId: MapLayoutId): void {
  mapStyleMenu.innerHTML = '';
  for (const layout of MAP_LAYOUTS) {
    const isActive = layout.id === activeId;
    const option = document.createElement('button');
    option.type = 'button';
    option.className = `style-option${isActive ? ' is-active' : ''}`;
    option.setAttribute('role', 'menuitemradio');
    option.setAttribute('aria-checked', String(isActive));
    option.innerHTML = `
      <span class="style-swatch" style="background: ${layout.previewGradient}"></span>
      <span class="style-option-meta">
        <span class="style-option-label">${layout.label}</span>
        <span class="style-option-desc">${layout.description}</span>
      </span>
      <span class="style-check" aria-hidden="true"></span>
    `;
    option.addEventListener('click', () => {
      selectMapLayout(layout.id);
      setStyleMenuOpen(false);
    });
    mapStyleMenu.appendChild(option);
  }
  const current = getMapLayout(activeId);
  mapStyleBtn.title = `Map layout: ${current.label}`;
}

function selectMapLayout(layoutId: MapLayoutId): void {
  animator.setMapLayout(layoutId);
  renderStyleMenu(layoutId);
  try {
    window.localStorage.setItem(MAP_LAYOUT_STORAGE_KEY, layoutId);
  } catch {
    // Ignore storage access restrictions
  }
  showToast(`Map layout: ${getMapLayout(layoutId).label}`);
}

renderStyleMenu(initialLayout);

mapStyleBtn.addEventListener('click', (event) => {
  event.stopPropagation();
  setStyleMenuOpen(!isStyleMenuOpen);
});

document.addEventListener('click', (event) => {
  if (!isStyleMenuOpen) return;
  const target = event.target as Node | null;
  if (target && !mapStyleMenu.contains(target) && !mapStyleBtn.contains(target)) {
    setStyleMenuOpen(false);
  }
});

let toastTimer: number | null = null;
function showToast(message: string, isError = false): void {
  toastEl.textContent = message;
  toastEl.classList.toggle('is-error', isError);
  toastEl.classList.add('is-visible');
  if (toastTimer !== null) window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    toastEl.classList.remove('is-visible');
  }, 3200);
}

function updateDockUi(state: PlaybackState): void {
  playBtn.classList.toggle('is-playing', state.isPlaying);
  playBtn.setAttribute('aria-label', state.isPlaying ? 'Pause tour' : 'Play tour');

  const pct = Math.round(state.overallProgress * 1000) / 10;
  progressFill.style.width = `${pct}%`;
  progressTrack.setAttribute('aria-valuenow', String(Math.round(pct)));

  if (state.activeLeg) {
    const { type, title, date } = state.activeLeg;
    const meta = TRANSPORT_META[type];
    legBadge.dataset.type = type;
    legBadge.style.setProperty('--accent', meta.color);
    legBadge.innerHTML = getSmallTransportSvg(type);
    legBadge.title = meta.label;
    legTitle.textContent = title;
    legDate.textContent = date;
    progressFill.style.background = meta.color;
  }
}

animator.onStateChange(updateDockUi);

async function loadTourObject(rawJson: unknown, sourceLabel?: string): Promise<void> {
  try {
    playBtn.disabled = true;
    legTitle.textContent = 'Calculating exact routes…';
    legDate.textContent = '';

    const parsed = parseTourJson(rawJson);
    const resolved = await resolveTour(parsed);

    animator.setTour(resolved);
    playBtn.disabled = false;

    if (sourceLabel) {
      showToast(`Loaded "${resolved.title}" (${resolved.legs.length} routes)`);
    }
  } catch (err) {
    playBtn.disabled = false;
    const msg = err instanceof Error ? err.message : 'Could not load tour JSON.';
    legTitle.textContent = 'Invalid JSON file';
    showToast(msg, true);
  }
}

async function loadDefaultTour(): Promise<void> {
  try {
    const response = await fetch('/tour-2026.json');
    if (!response.ok) throw new Error('Default tour-2026.json not found.');
    const json = (await response.json()) as unknown;
    await loadTourObject(json);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Failed to load default tour.';
    showToast(msg, true);
  }
}

async function handleJsonFile(file: File): Promise<void> {
  try {
    const text = await file.text();
    const parsed = JSON.parse(text) as unknown;
    await loadTourObject(parsed, file.name);
  } catch {
    showToast('Please select a valid .json file.', true);
  }
}

// Play / Pause click
playBtn.addEventListener('click', () => {
  animator.togglePlay();
});

// Keyboard shortcuts (Escape closes layout menu; Spacebar toggles Play / Pause)
window.addEventListener('keydown', (event) => {
  if (event.code === 'Escape' && isStyleMenuOpen) {
    setStyleMenuOpen(false);
    mapStyleBtn.focus();
    return;
  }
  if (event.code === 'Space' && document.activeElement?.tagName !== 'INPUT') {
    event.preventDefault();
    if (!playBtn.disabled) {
      animator.togglePlay();
    }
  }
});

// Timeline scrubbing (click + pointer drag)
let isScrubbing = false;

function scrubFromClientX(clientX: number): void {
  const rect = progressTrack.getBoundingClientRect();
  if (rect.width <= 0) return;
  const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
  animator.seekToProgress(ratio);
}

progressTrack.addEventListener('pointerdown', (event) => {
  isScrubbing = true;
  progressTrack.setPointerCapture(event.pointerId);
  scrubFromClientX(event.clientX);
});

progressTrack.addEventListener('pointermove', (event) => {
  if (!isScrubbing) return;
  scrubFromClientX(event.clientX);
});

progressTrack.addEventListener('pointerup', (event) => {
  if (!isScrubbing) return;
  isScrubbing = false;
  progressTrack.releasePointerCapture(event.pointerId);
});

// File upload picker
jsonInput.addEventListener('change', () => {
  const file = jsonInput.files?.[0];
  if (file) {
    void handleJsonFile(file);
    jsonInput.value = '';
  }
});

// Drag & Drop JSON anywhere on the map
let dragDepth = 0;

window.addEventListener('dragenter', (event) => {
  event.preventDefault();
  dragDepth++;
  dropOverlay.classList.add('is-active');
});

window.addEventListener('dragover', (event) => {
  event.preventDefault();
});

window.addEventListener('dragleave', () => {
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) {
    dropOverlay.classList.remove('is-active');
  }
});

window.addEventListener('drop', (event) => {
  event.preventDefault();
  dragDepth = 0;
  dropOverlay.classList.remove('is-active');
  const file = event.dataTransfer?.files?.[0];
  if (file) {
    void handleJsonFile(file);
  }
});

// Initial load
void loadDefaultTour();
