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
import { FullHdMapRecorder, type RecordingFrameSnapshot } from './videoRecorder';

const MAP_LAYOUT_STORAGE_KEY = 'travel-animator-map-layout';
const SPEED_OPTIONS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] as const;

const appEl = document.getElementById('app') as HTMLDivElement;
const mapContainer = document.getElementById('map') as HTMLDivElement;
const dockEl = document.getElementById('dock') as HTMLDivElement;
const distanceValue = document.getElementById('distance-value') as HTMLSpanElement;
const distanceSub = document.getElementById('distance-sub') as HTMLDivElement;
const playBtn = document.getElementById('play-btn') as HTMLButtonElement;
const legBadge = document.getElementById('leg-badge') as HTMLSpanElement;
const legTitle = document.getElementById('leg-title') as HTMLSpanElement;
const legDate = document.getElementById('leg-date') as HTMLSpanElement;
const progressTrack = document.getElementById('progress-track') as HTMLDivElement;
const progressFill = document.getElementById('progress-fill') as HTMLDivElement;
const recordBtn = document.getElementById('record-btn') as HTMLButtonElement;
const speedBtn = document.getElementById('speed-btn') as HTMLButtonElement;
const speedMenu = document.getElementById('speed-menu') as HTMLDivElement;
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
appEl.dataset.mapTheme = getMapLayout(initialLayout).isDark ? 'dark' : 'light';
const animator = new TravelMapAnimator(mapContainer, initialLayout);
const recorder = FullHdMapRecorder.isSupported() ? new FullHdMapRecorder() : null;

let isStyleMenuOpen = false;
let isSpeedMenuOpen = false;
let isDockHidden = false;
let playStartTimer: number | null = null;
let lastIsPlaying = false;
let isWaitingForFinale = false;
let autoRecordEnabled = recorder !== null;
let currentTourTitle = '2026-tour';

function updateRecordButtonUi(): void {
  if (!recorder) {
    recordBtn.disabled = true;
    recordBtn.classList.remove('is-armed', 'is-paused-rec');
    recordBtn.title = 'Full HD video recording is not supported in this browser';
    return;
  }
  const status = recorder.getStatus();
  const isPausedRec = status === 'paused';
  recordBtn.classList.toggle('is-paused-rec', isPausedRec);
  recordBtn.classList.toggle('is-armed', !isPausedRec && autoRecordEnabled);
  recordBtn.setAttribute('aria-pressed', String(autoRecordEnabled || isPausedRec));

  if (isPausedRec) {
    recordBtn.title = 'Full HD recording paused — click to save video now';
    recordBtn.setAttribute('aria-label', 'Save Full HD recording now');
  } else if (autoRecordEnabled) {
    recordBtn.title = 'Auto-record Full HD (1080p) on Play: ON';
    recordBtn.setAttribute('aria-label', 'Auto-record Full HD video enabled');
  } else {
    recordBtn.title = 'Auto-record Full HD (1080p) on Play: OFF';
    recordBtn.setAttribute('aria-label', 'Auto-record Full HD video disabled');
  }
}

function buildRecordingSnapshot(): RecordingFrameSnapshot {
  const rect = mapContainer.getBoundingClientRect();
  return {
    mapCanvas: animator.getMapCanvas(),
    mapCssWidth: rect.width,
    mapCssHeight: rect.height,
    isDarkTheme: appEl.dataset.mapTheme === 'dark',
    distanceMainText: distanceValue.textContent ?? '0',
    distanceSubText: distanceSub.textContent ?? 'TOTAL DISTANCE',
    visibleLabels: animator.getVisibleStopLabels(),
  };
}

async function finalizeAndDownloadRecording(): Promise<void> {
  if (!recorder || !recorder.isActive()) return;
  try {
    const saved = await recorder.stopAndDownload();
    updateRecordButtonUi();
    if (saved) {
      showToast(
        `Saved ${saved.width}×${saved.height} MP4 (${saved.durationSeconds}s, ${saved.sizeMb} MB)`
      );
    }
  } catch {
    updateRecordButtonUi();
    showToast('Could not finalize Full HD recording.', true);
  }
}

function setDockHidden(hidden: boolean): void {
  isDockHidden = hidden;
  if (hidden) {
    setStyleMenuOpen(false);
    setSpeedMenuOpen(false);
    if (document.activeElement instanceof HTMLElement && dockEl.contains(document.activeElement)) {
      document.activeElement.blur();
    }
    dockEl.classList.add('is-hidden');
    dockEl.setAttribute('aria-hidden', 'true');
  } else {
    dockEl.classList.remove('is-hidden');
    dockEl.removeAttribute('aria-hidden');
  }
}

function clearPendingPlayStart(): void {
  if (playStartTimer !== null) {
    window.clearTimeout(playStartTimer);
    playStartTimer = null;
  }
}

function startPlaybackWithAutoHide(): void {
  if (playBtn.disabled || lastIsPlaying || playStartTimer !== null) return;
  isWaitingForFinale = false;
  setDockHidden(true);
  playStartTimer = window.setTimeout(() => {
    playStartTimer = null;
    void (async () => {
      if (recorder) {
        if (recorder.getStatus() === 'paused') {
          recorder.resume();
        } else if (autoRecordEnabled) {
          await recorder.start(currentTourTitle, buildRecordingSnapshot);
        }
        updateRecordButtonUi();
      }
      // Guard against Spacebar pause pressed during the brief async encoder setup
      if (isDockHidden) {
        animator.play();
      } else if (recorder && recorder.getStatus() === 'recording') {
        recorder.pause();
        updateRecordButtonUi();
      }
    })();
  }, 240);
}

function pausePlaybackAndShowDock(): void {
  clearPendingPlayStart();
  isWaitingForFinale = false;
  animator.pause();
  if (recorder && recorder.getStatus() === 'recording') {
    recorder.pause();
    updateRecordButtonUi();
  }
  setDockHidden(false);
}

function togglePlaybackWithDock(): void {
  if (lastIsPlaying || playStartTimer !== null || isDockHidden) {
    pausePlaybackAndShowDock();
  } else {
    startPlaybackWithAutoHide();
  }
}

updateRecordButtonUi();

recordBtn.addEventListener('click', () => {
  if (!recorder) return;
  if (recorder.getStatus() === 'paused') {
    void finalizeAndDownloadRecording();
    return;
  }
  autoRecordEnabled = !autoRecordEnabled;
  updateRecordButtonUi();
  showToast(autoRecordEnabled ? 'Full HD (1080p) recording ON' : 'Full HD recording OFF');
});

function setStyleMenuOpen(open: boolean): void {
  if (open && isSpeedMenuOpen) setSpeedMenuOpen(false);
  isStyleMenuOpen = open;
  mapStyleMenu.classList.toggle('is-open', open);
  mapStyleBtn.setAttribute('aria-expanded', String(open));
}

function setSpeedMenuOpen(open: boolean): void {
  if (open && isStyleMenuOpen) setStyleMenuOpen(false);
  isSpeedMenuOpen = open;
  speedMenu.classList.toggle('is-open', open);
  speedBtn.setAttribute('aria-expanded', String(open));
}

function renderSpeedMenu(activeSpeed: number): void {
  speedMenu.innerHTML = '';
  for (const speed of SPEED_OPTIONS) {
    const isActive = speed === activeSpeed;
    const option = document.createElement('button');
    option.type = 'button';
    option.className = `speed-option${isActive ? ' is-active' : ''}`;
    option.setAttribute('role', 'menuitemradio');
    option.setAttribute('aria-checked', String(isActive));
    option.textContent = `${speed}x`;
    option.addEventListener('click', () => {
      animator.setPlaybackSpeed(speed);
      renderSpeedMenu(speed);
      setSpeedMenuOpen(false);
    });
    speedMenu.appendChild(option);
  }
  speedBtn.textContent = `${activeSpeed}x`;
  speedBtn.title = `Playback speed: ${activeSpeed}x`;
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
  appEl.dataset.mapTheme = getMapLayout(layoutId).isDark ? 'dark' : 'light';
  renderStyleMenu(layoutId);
  try {
    window.localStorage.setItem(MAP_LAYOUT_STORAGE_KEY, layoutId);
  } catch {
    // Ignore storage access restrictions
  }
  showToast(`Map layout: ${getMapLayout(layoutId).label}`);
}

renderSpeedMenu(animator.getPlaybackSpeed());
renderStyleMenu(initialLayout);

speedBtn.addEventListener('click', (event) => {
  event.stopPropagation();
  setSpeedMenuOpen(!isSpeedMenuOpen);
});

mapStyleBtn.addEventListener('click', (event) => {
  event.stopPropagation();
  setStyleMenuOpen(!isStyleMenuOpen);
});

document.addEventListener('click', (event) => {
  const target = event.target as Node | null;
  if (isStyleMenuOpen && target && !mapStyleMenu.contains(target) && !mapStyleBtn.contains(target)) {
    setStyleMenuOpen(false);
  }
  if (isSpeedMenuOpen && target && !speedMenu.contains(target) && !speedBtn.contains(target)) {
    setSpeedMenuOpen(false);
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

function formatKm(km: number): string {
  return Math.round(km).toLocaleString('en-US');
}

function updateDockUi(state: PlaybackState): void {
  const wasPlaying = lastIsPlaying;
  lastIsPlaying = state.isPlaying;
  playBtn.classList.toggle('is-playing', state.isPlaying);
  playBtn.setAttribute('aria-label', state.isPlaying ? 'Pause tour' : 'Play tour');

  if (state.isPlaying) {
    isWaitingForFinale = false;
    if (!isDockHidden) setDockHidden(true);
  } else if (wasPlaying && state.finished) {
    // Keep dock hidden through the final zoom-out overview until finale completes & video saves
    isWaitingForFinale = true;
  } else if (playStartTimer === null && !isWaitingForFinale) {
    if (isDockHidden) setDockHidden(false);
  }

  const pct = Math.round(state.overallProgress * 1000) / 10;
  progressFill.style.width = `${pct}%`;
  progressTrack.setAttribute('aria-valuenow', String(Math.round(pct)));

  const totalFormatted = formatKm(state.totalDistanceKm);
  if (state.hasStarted) {
    distanceValue.textContent = formatKm(state.traveledDistanceKm);
    distanceSub.textContent = `OF ${totalFormatted} KM`;
  } else {
    distanceValue.textContent = totalFormatted;
    distanceSub.textContent = 'TOTAL DISTANCE';
  }

  if (state.activeLeg) {
    const { type, title, date, color } = state.activeLeg;
    const meta = TRANSPORT_META[type];
    legBadge.dataset.type = type;
    legBadge.style.setProperty('--accent', color);
    legBadge.innerHTML = getSmallTransportSvg(type);
    legBadge.title = meta.label;
    legTitle.textContent = title;
    legDate.textContent = date;
    progressFill.style.background = color;
  }
}

animator.onStateChange(updateDockUi);

animator.onTourFinaleComplete(() => {
  isWaitingForFinale = false;
  setDockHidden(false);
  void finalizeAndDownloadRecording();
});

async function loadTourObject(rawJson: unknown, sourceLabel?: string): Promise<void> {
  try {
    clearPendingPlayStart();
    isWaitingForFinale = false;
    recorder?.cancel();
    updateRecordButtonUi();
    setDockHidden(false);
    playBtn.disabled = true;
    legTitle.textContent = 'Calculating exact routes…';
    legDate.textContent = '';

    const parsed = parseTourJson(rawJson);
    const resolved = await resolveTour(parsed);

    currentTourTitle = resolved.title;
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

// Play / Pause click (hide dock smoothly, then start playback)
playBtn.addEventListener('click', () => {
  togglePlaybackWithDock();
});

// Keyboard shortcuts (Escape closes open menus; Spacebar pauses/resumes and toggles dock)
window.addEventListener('keydown', (event) => {
  if (event.code === 'Escape') {
    if (isSpeedMenuOpen) {
      setSpeedMenuOpen(false);
      speedBtn.focus();
      return;
    }
    if (isStyleMenuOpen) {
      setStyleMenuOpen(false);
      mapStyleBtn.focus();
      return;
    }
  }
  if (event.code === 'Space' && document.activeElement?.tagName !== 'INPUT') {
    event.preventDefault();
    if (!playBtn.disabled) {
      togglePlaybackWithDock();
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
