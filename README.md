# 2026 Travel Animator

An interactive, distraction-free travel map animator that reads a JSON file of your 2026 tour (`flight`, `train`, `car`, `bike`), resolves exact routes, zooms smoothly into the map when you press **Play**, and animates the matching vehicle pointer along each route.

## Quick Start

```bash
npm install
npm run dev
```

Open the local URL shown in your terminal (default `http://localhost:5173`), then press **Play** (or **Spacebar**).

## Using Your Own 2026 Tour JSON

You can either:
1. Edit `public/tour-2026.json` directly, **or**
2. Drag and drop any `.json` file onto the map (or click the upload icon on the right side of the bottom bar).

### JSON Format

```json
{
  "title": "My 2026 Tour",
  "year": 2026,
  "legs": [
    {
      "id": "leg-1",
      "type": "flight",
      "title": "New Delhi → Mumbai",
      "date": "2026-01-14",
      "from": { "name": "New Delhi", "lat": 28.5562, "lng": 77.1000 },
      "to": { "name": "Mumbai", "lat": 19.0896, "lng": 72.8656 },
      "zoom": 6.2
    },
    {
      "id": "leg-2",
      "type": "train",
      "title": "Mumbai → Pune",
      "date": "2026-02-06",
      "from": { "name": "Mumbai CSMT", "lat": 18.9398, "lng": 72.8355 },
      "to": { "name": "Pune Junction", "lat": 18.5289, "lng": 73.8744 },
      "waypoints": [
        { "lat": 19.2350, "lng": 73.1305 },
        { "lat": 18.7557, "lng": 73.4091 }
      ]
    },
    {
      "id": "leg-3",
      "type": "car",
      "title": "Pune → Goa",
      "date": "2026-03-18",
      "from": { "name": "Pune", "lat": 18.5204, "lng": 73.8567 },
      "to": { "name": "Panaji, Goa", "lat": 15.4909, "lng": 73.8278 }
    },
    {
      "id": "leg-4",
      "type": "bike",
      "title": "Panaji → Chapora Fort",
      "date": "2026-03-21",
      "from": { "name": "Panaji", "lat": 15.4909, "lng": 73.8278 },
      "to": { "name": "Chapora Fort", "lat": 15.6064, "lng": 73.7366 }
    }
  ]
}
```

### Supported Fields Per Leg

| Field | Required | Description |
| --- | --- | --- |
| `type` | Yes | `"flight"`, `"train"`, `"car"`, or `"bike"` |
| `from` / `to` | Yes | `{ "name": "...", "lat": number, "lng": number }` |
| `title` | No | Label shown in the bottom bar (defaults to `from → to`) |
| `date` | No | ISO date or label (e.g. `"2026-03-18"`) |
| `waypoints` | No | Array of `{ "lat": number, "lng": number }` intermediate points |
| `coordinates` | No | Exact `[lat, lng][]` path (skips external routing) |
| `route` | No | Exact GeoJSON `[lng, lat][]` path (skips external routing) |
| `zoom` | No | Custom camera zoom level when animating this leg |
| `durationSeconds` | No | Custom playback duration in seconds for this leg |

### How Exact Routes Are Resolved
- **Flight**: Smooth great-circle spherical arc.
- **Car**: Real road geometry via OSRM driving routing (cached locally).
- **Bike**: Real road/cycling geometry via OSM bike routing with OSRM road fallback.
- **Train**: Real railway geometry via BRouter rail routing with smooth waypoint-spline fallback.
