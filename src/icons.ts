import type { TransportType } from './types';

/**
 * Small crisp 14x14 icons used inside the minimal bottom dock badge
 */
export function getSmallTransportSvg(type: TransportType): string {
  switch (type) {
    case 'flight':
      return `<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path d="M21 16v-2l-8-5V3.5a1.5 1.5 0 0 0-3 0V9l-8 5v2l8-2.5V19l-2 1.5V22l3.5-1 3.5 1v-1.5L13 19v-5.5l8 2.5Z"/>
      </svg>`;
    case 'train':
      return `<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path d="M12 2C7.58 2 4 2.5 4 6v9.5C4 17.43 5.57 19 7.5 19L6 20.5v.5h2l2-2h4l2 2h2v-.5L16.5 19c1.93 0 3.5-1.57 3.5-3.5V6c0-3.5-3.58-4-8-4ZM7.5 17a1.5 1.5 0 1 1 0-3 1.5 1.5 0 0 1 0 3Zm3.5-7H6V6h5v4Zm2 0V6h5v4h-5Zm3.5 7a1.5 1.5 0 1 1 0-3 1.5 1.5 0 0 1 0 3Z"/>
      </svg>`;
    case 'car':
      return `<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path d="M18.92 6.01C18.72 5.42 18.16 5 17.5 5h-11c-.66 0-1.21.42-1.42 1.01L3 12v8a1 1 0 0 0 1 1h1a1 1 0 0 0 1-1v-1h12v1a1 1 0 0 0 1 1h1a1 1 0 0 0 1-1v-8l-2.08-5.99ZM6.5 16a1.5 1.5 0 1 1 0-3 1.5 1.5 0 0 1 0 3Zm11 0a1.5 1.5 0 1 1 0-3 1.5 1.5 0 0 1 0 3ZM5 11l1.5-4.5h11L19 11H5Z"/>
      </svg>`;
    case 'bike':
      return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <circle cx="5.5" cy="16.5" r="3.2"/>
        <circle cx="18.5" cy="16.5" r="3.2"/>
        <path d="M15 6h2.5l1.5 4.5-4 6h-5l-2.5-6h6.5"/>
        <path d="M9.5 10.5 7 16.5"/>
        <path d="M12.5 10.5 15 6"/>
      </svg>`;
  }
}

/**
 * Creates the DOM element for the live moving map pointer.
 * - Flight: sleek top-down airplane that rotates smoothly 360° along heading
 * - Train / Car / Bike: crisp glowing vehicle beacon with a 360° rotating
 *   directional arrow ring and an always-upright high-contrast vehicle icon inside
 */
export function createVehicleMarkerElement(): {
  root: HTMLDivElement;
  setType: (type: TransportType) => void;
  setColor: (color: string) => void;
  setBearing: (bearingDeg: number) => void;
} {
  const root = document.createElement('div');
  root.className = 'vehicle-marker';
  root.dataset.type = 'flight';

  // Rotating directional layer (airplane itself OR directional cone ring)
  const rotator = document.createElement('div');
  rotator.className = 'vehicle-rotator';

  // Upright inner badge (used for train, car, bike)
  const badge = document.createElement('div');
  badge.className = 'vehicle-badge';

  root.appendChild(rotator);
  root.appendChild(badge);

  let currentType: TransportType | null = null;

  const setType = (type: TransportType): void => {
    if (currentType === type) return;
    currentType = type;
    root.dataset.type = type;

    if (type === 'flight') {
      rotator.innerHTML = `
        <svg class="plane-svg" viewBox="0 0 48 48" fill="none" aria-hidden="true">
          <defs>
            <filter id="planeShadow" x="-30%" y="-30%" width="160%" height="160%">
              <feDropShadow dx="0" dy="3" stdDeviation="3" flood-color="#0f172a" flood-opacity="0.38"/>
            </filter>
          </defs>
          <path filter="url(#planeShadow)"
            d="M24 4.5c1.5 0 2.6 1.5 2.7 3.8l.4 9.2 14.3 8.4c.8.5 1.1 1.4.8 2.2-.3.8-1.1 1.2-1.9 1l-13.1-3.5-.4 9.7 5.2 3.7c.5.4.7 1 .5 1.6-.2.6-.8.9-1.4.8L24 39.8l-7.1 1.6c-.6.1-1.2-.2-1.4-.8-.2-.6 0-1.2.5-1.6l5.2-3.7-.4-9.7-13.1 3.5c-.8.2-1.6-.2-1.9-1-.3-.8 0-1.7.8-2.2l14.3-8.4.4-9.2C21.4 6 22.5 4.5 24 4.5Z"
            fill="#ffffff" stroke="var(--accent)" stroke-width="1.8" stroke-linejoin="round"/>
        </svg>
      `;
      badge.innerHTML = '';
      badge.style.display = 'none';
    } else {
      // Directional cone ring pointing North (0 deg) so rotating it aligns with heading
      rotator.innerHTML = `
        <svg class="direction-ring-svg" viewBox="0 0 60 60" fill="none" aria-hidden="true">
          <path d="M30 2 L37.5 14.5 Q30 11.8 22.5 14.5 Z" fill="var(--accent)"/>
        </svg>
      `;
      badge.style.display = 'flex';
      badge.innerHTML = getVehicleInnerSvg(type);
    }
  };

  const setColor = (color: string): void => {
    root.style.setProperty('--accent', color);
  };

  const setBearing = (bearingDeg: number): void => {
    rotator.style.transform = `rotate(${bearingDeg.toFixed(1)}deg)`;
  };

  setType('flight');

  return { root, setType, setColor, setBearing };
}

function getVehicleInnerSvg(type: Exclude<TransportType, 'flight'>): string {
  switch (type) {
    case 'train':
      return `<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path d="M12 2.5C7.6 2.5 4.5 3.1 4.5 6.5v9c0 1.85 1.5 3.35 3.35 3.35L6.4 20.4v.6h2.1l1.7-1.7h3.6l1.7 1.7h2.1v-.6l-1.45-1.55c1.85 0 3.35-1.5 3.35-3.35v-9c0-3.4-3.1-4-7.5-4ZM7.8 16.7a1.35 1.35 0 1 1 0-2.7 1.35 1.35 0 0 1 0 2.7Zm3.45-6.4H6.5V6.6h4.75v3.7Zm1.5 0V6.6h4.75v3.7h-4.75Zm3.45 6.4a1.35 1.35 0 1 1 0-2.7 1.35 1.35 0 0 1 0 2.7Z"/>
      </svg>`;
    case 'car':
      return `<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path d="M18.9 6.2A1.6 1.6 0 0 0 17.4 5H6.6a1.6 1.6 0 0 0-1.5 1.2L3.2 12v7.3c0 .66.54 1.2 1.2 1.2h1.1c.66 0 1.2-.54 1.2-1.2V18h10.6v1.3c0 .66.54 1.2 1.2 1.2h1.1c.66 0 1.2-.54 1.2-1.2V12l-1.9-5.8ZM6.7 15.6a1.45 1.45 0 1 1 0-2.9 1.45 1.45 0 0 1 0 2.9Zm10.6 0a1.45 1.45 0 1 1 0-2.9 1.45 1.45 0 0 1 0 2.9ZM5.3 11l1.4-4.2h10.6L18.7 11H5.3Z"/>
      </svg>`;
    case 'bike':
      return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <circle cx="5.5" cy="16.2" r="3.1"/>
        <circle cx="18.5" cy="16.2" r="3.1"/>
        <path d="M14.5 6.5h2.6l1.4 4.2-4 5.5H9.6l-2.3-5.5h6.6"/>
        <path d="M9.6 10.7 7.1 16.2"/>
        <path d="M12.3 10.7 14.5 6.5"/>
      </svg>`;
  }
}
