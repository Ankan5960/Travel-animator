# 2026 Travel Animator

[![TypeScript](https://img.shields.io/badge/TypeScript-5.7-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Vite](https://img.shields.io/badge/Vite-6-646CFF?logo=vite&logoColor=white)](https://vite.dev/)
[![MapLibre GL JS](https://img.shields.io/badge/MapLibre_GL-5.3-396CB2?logo=maplibre&logoColor=white)](https://maplibre.org/)
[![Three.js](https://img.shields.io/badge/Three.js-3D_WebGL-000000?logo=threedotjs&logoColor=white)](https://threejs.org/)

An interactive, cinematic **3D travel route map animator** and **Full HD MP4 video exporter**. Feed it any JSON itinerary of your trips (`flight`, `train`, `car`, `bike`), press **Play**, and watch real Three.js 3D models travel along resolved roads, railway curves, and soaring 3D sky arcs — while automatically recording a clean, map-only, WhatsApp- and editor-ready `.mp4` directly to your Downloads folder.

<p align="center">
  <img src="./docs/media/demo.gif" alt="Travel Animator 3D Demo — Car, 3D Airborne Flight Arcs, Multi-Bogie Train, and Motorcycle" width="760" />
</p>

---

## Features

- **Real Three.js 3D WebGL Vehicle Models** rendered inside MapLibre's tilted 3D camera perspective:
  - **Flight**: Commercial 3D jetliner that climbs off the runway, cruises along a glowing **3D airborne curved arc** with realistic nose pitch and ground shadow, and lands smoothly at the destination airport.
  - **Multi-Bogie Train**: Slim, articulated **5-car express train** (locomotive with headlights & roof pantograph + **4 passenger bogies** with illuminated windows) where each coach tracks and bends along real curved railway tracks.
  - **Car**: Glossy 3D SUV/sedan with cabin glass, alloy wheels, headlights, taillights, and grounded shadow.
  - **Bike**: 3D touring motorcycle with rider, telescopic forks, handlebars, dual exhausts, and helmet.
- **Electric Neon Per-Leg Paths**: Every leg receives its own unique, non-repeating neon color via golden-angle hue distribution with a 3-layer glowing neon tube effect (outer bloom + vivid stroke + white-hot inner core) for ground routes and glowing 3D cylindrical tubes in the sky for flights.
- **Clean Start & Dynamic Place Labels**: Starts on a spotless map with zero pre-drawn ghost lines or clutter. Frosted-glass place labels (e.g., `Hinjawadi`, `Sinhagad Fort`, `Kolkata Airport`, `Shillong, Meghalaya`) pop in right as you start or arrive at each location and auto-declutter when zoomed out.
- **5 Switchable Map Layouts (No API Keys Required)**:
  - **Satellite** *(default)* — Esri World Imagery + crisp `@2x` CARTO place labels
  - **Pure Satellite** — Clean raw Earth imagery without text labels
  - **Street** — CARTO Voyager vector map
  - **Dark** — CARTO Dark Matter night map for high-contrast neon trails
  - **Terrain** — Esri World Topographic relief & elevation map
- **Smooth Zero-Blank Tile Loading**: Combines a permanent low-zoom Earth backdrop underlay, zero-fade raster swaps, expanded GPU tile cache (`900` tiles / `32` parallel requests), and a look-ahead tile prefetcher so tilted outer horizons stay loaded during zoom-in and zoom-out transitions.
- **Playback Controls & Live Distance HUD**:
  - Auto-hiding frosted-glass bottom dock: hides smoothly on **Play** and reappears when paused with **Spacebar**.
  - **`1x` – `10x` playback speed selector** with speed-adaptive camera tracking.
  - **Semi-transparent left-side KM counter** ticking up live as you travel (`TOTAL DISTANCE` → `X,XXX KM / OF Y,YYY KM`).
  - Automatic final zoom-out overview (hiding the 3D vehicle pointer while showcasing all completed ground routes and soaring 3D flight arches).
- **Responsive Full HD MP4 Auto-Recorder**:
  - Built with **WebCodecs (`VideoEncoder`) + `mp4-muxer`** (`fastStart: 'in-memory'`, H.264 `avc1`, constant 30fps, zero B-frames).
  - Automatically matches your active viewport aspect ratio — **`1920×1080`** on 16:9 desktop or vertical **`884×1920` / `1080×1920`** in mobile portrait mode — capturing **only the map, 3D models, labels, and KM HUD** (excluding browser UI and dock).
  - Produces standard, fast-start `.mp4` files with exact duration headers that play and share cleanly on **WhatsApp**, **Android/iOS Gallery**, **Instagram Reels**, **YouTube Shorts**, **CapCut**, **VN**, and **Premiere Pro**.

---

## Platform Screenshots

### Desktop View (3D Vehicles, Airborne Flight Curves & Multi-Bogie Train)

| 3D Airborne Flight Arcs | Articulated 5-Car 3D Train |
| :---: | :---: |
| ![3D Airborne Flight Curves](./docs/media/flight-3d-arc.png) | ![Articulated Multi-Bogie 3D Train](./docs/media/train-multibogie.png) |

| 3D Car Along Coastal Highway |
| :---: |
| ![3D Car Neon Route](./docs/media/car-coastal.png) |

### Mobile / Portrait View (Reels & Shorts Vertical Recording)

| Vertical 3D Flight & Labels | Vertical 3D Bike & Live KM HUD |
| :---: | :---: |
| <img src="./docs/media/mobile-flight.png" alt="Mobile Portrait 3D Flight View" width="280" /> | <img src="./docs/media/mobile-bike.png" alt="Mobile Portrait 3D Bike View" width="280" /> |

---

## Quick Start

### Prerequisites
- **Node.js** `18+` and **npm**
- A modern Chromium-based browser (Chrome, Edge, Brave, Arc) for hardware-accelerated WebCodecs H.264 `.mp4` recording

### Run Locally

```bash
git clone https://github.com/Ankan5960/Travel-animator.git
cd Travel-animator
npm install
npm run dev
```

Open the local URL printed in your terminal (default `http://localhost:5173`) and press **Play** (or **Spacebar**).

### Production Build

```bash
npm run build
npm run preview
```

---

## Controls & Shortcuts

| Control / Shortcut | Action |
| --- | --- |
| **Play Button** | Smoothly hides the dock, starts playback, and begins Full HD MP4 recording (if armed) |
| **`Space`** | Pauses playback & recording and restores the dock (press again to resume) |
| **Timeline Bar** | Click or drag anywhere to scrub smoothly across the entire tour |
| **Record Dot (Dock)** | Toggle Full HD auto-recording `ON`/`OFF` (when paused mid-recording, click to save & download immediately) |
| **Speed Pill (`1x`–`10x`)** | Switch playback speed anywhere from `1x` to `10x` |
| **Layers Icon (Dock)** | Switch live between `Satellite`, `Pure Satellite`, `Street`, `Dark`, and `Terrain` |
| **Upload Icon / Drag & Drop** | Load any custom `.json` tour file directly onto the map |
| **`Esc`** | Close open speed or map-layout menus |

> **Tip for Mobile / Reels Videos:** Open Chrome DevTools (`F12` → Toggle Device Toolbar `Ctrl+Shift+M`), choose a portrait phone size (e.g. `iPhone 16 Pro Max` or `9:16`), and click **Play**. The recorder automatically exports a vertical HD `.mp4` matching your exact phone aspect ratio!

---

## Using Your Own Tour JSON

You can either edit [`public/tour-2026.json`](./public/tour-2026.json) directly, click the upload icon in the dock, or drag and drop any `.json` file onto the map.

### Example Format

```json
{
  "title": "My 2026 Tour",
  "year": 2026,
  "legs": [
    {
      "id": "leg-1",
      "type": "bike",
      "title": "Hinjawadi → Sinhagad Fort",
      "from": { "name": "Hinjawadi", "lat": 18.5928, "lng": 73.7382 },
      "to": { "name": "Sinhagad Fort", "lat": 18.3647, "lng": 73.7575 },
      "zoom": 11.4,
      "durationSeconds": 4.2
    },
    {
      "id": "leg-2",
      "type": "flight",
      "title": "Pune Airport → Kolkata Airport",
      "from": { "name": "Pune Airport", "lat": 18.5804, "lng": 73.9182 },
      "to": { "name": "Kolkata Airport", "lat": 22.6565, "lng": 88.4467 },
      "zoom": 5.6,
      "durationSeconds": 5.5
    },
    {
      "id": "leg-3",
      "type": "train",
      "title": "Howrah Railway Station → Garhbeta Station",
      "from": { "name": "Howrah Railway Station", "lat": 22.5828, "lng": 88.3424 },
      "to": { "name": "Garhbeta Station", "lat": 22.8451, "lng": 87.3215 },
      "waypoints": [
        { "name": "Kharagpur Junction", "lat": 22.3397, "lng": 87.3249 },
        { "name": "Midnapore", "lat": 22.4251, "lng": 87.3080 }
      ],
      "zoom": 9.4,
      "durationSeconds": 5.0
    }
  ]
}
```

### Supported Fields Per Leg

| Field | Required | Description |
| --- | --- | --- |
| `type` | Yes | `"flight"`, `"train"`, `"car"`, or `"bike"` |
| `from` / `to` | Yes | `{ "name": "...", "lat": number, "lng": number }` |
| `title` | No | Label displayed in the playback dock (defaults to `from → to`) |
| `date` | No | ISO date or label (e.g., `"2026-03-18"`) |
| `waypoints` | No | Intermediate `{ "name"?, "lat", "lng" }` points to guide road/rail routing |
| `coordinates` | No | Explicit `[lat, lng][]` path (bypasses external routing) |
| `route` | No | Explicit GeoJSON `[lng, lat][]` path (bypasses external routing) |
| `zoom` | No | Custom camera zoom level when animating this leg |
| `durationSeconds` | No | Custom playback duration in seconds for this leg |

### How Routes Are Resolved

| Transport Mode | Routing Strategy |
| --- | --- |
| **Flight** | Curved great-circle trajectory with 3D parabolic sky arch & per-leg lateral bow separation |
| **Car** | Real road geometry via OSRM Driving API (cached in `localStorage`) |
| **Bike** | Real cycling/road geometry via OSM Bike / OSRM Driving API with smooth spline fallback |
| **Train** | Real railway geometry via BRouter Rail profile with Catmull-Rom waypoint spline fallback |

---

## Project Structure

```text
Travel-animator/
├── index.html                 # App shell, left-side KM HUD, floating playback dock
├── public/
│   └── tour-2026.json         # Default 32-leg India travel itinerary
├── docs/
│   └── media/                 # Demo GIF & platform screenshots for README
└── src/
    ├── main.ts                # UI wiring, dock auto-hide, speed/layout/record controls
    ├── animator.ts            # MapLibre controller, neon layers, stop labels, camera tracking
    ├── vehicleModels3d.ts     # Procedural Three.js 3D models (flight, multi-bogie train, car, bike)
    ├── vehicleLayer3d.ts      # MapLibre Custom 3D WebGL Layer & 3D airborne flight tubes
    ├── videoRecorder.ts       # WebCodecs + mp4-muxer responsive Full HD MP4 exporter
    ├── mapStyles.ts           # 5 keyless map layouts with low-zoom backdrop underlays
    ├── tilePrefetcher.ts      # Background & look-ahead raster tile cache warmer
    ├── routing.ts             # Multi-mode route resolution, distance sampling, neon color palette
    ├── tourParser.ts          # Flexible JSON schema validation & normalization
    ├── icons.ts               # Compact SVG transport icons for the dock
    ├── types.ts               # Shared TypeScript interfaces
    └── style.css              # Frosted-glass UI, responsive layout, stop label styling
```
