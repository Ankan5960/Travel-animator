import type { StyleSpecification } from 'maplibre-gl';

export type MapLayoutId = 'satellite' | 'satellite-clean' | 'street' | 'dark' | 'terrain';

export interface PrefetchTileSource {
  templates: string[];
  maxzoom: number;
}

export interface MapLayoutOption {
  id: MapLayoutId;
  label: string;
  description: string;
  isDark: boolean;
  previewGradient: string;
  style: string | StyleSpecification;
  fallbackStyle?: StyleSpecification;
  /** Optional raster tile templates warmed ahead of the camera during playback */
  prefetchTileTemplates?: PrefetchTileSource[];
}

const ESRI_IMAGERY_TILES = [
  'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
];

const CARTO_DARK_LABEL_TILES = [
  'https://a.basemaps.cartocdn.com/rastertiles/dark_only_labels/{z}/{x}/{y}@2x.png',
  'https://b.basemaps.cartocdn.com/rastertiles/dark_only_labels/{z}/{x}/{y}@2x.png',
  'https://c.basemaps.cartocdn.com/rastertiles/dark_only_labels/{z}/{x}/{y}@2x.png',
  'https://d.basemaps.cartocdn.com/rastertiles/dark_only_labels/{z}/{x}/{y}@2x.png',
];

const ESRI_TOPO_TILES = [
  'https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}',
];

/**
 * Low-zoom global backdrop source (z=0..6) kept permanently cached underneath
 * the high-res imagery layer so tilted outer horizon areas are NEVER blank
 * during rapid zoom-in / zoom-out transitions.
 */
const ESRI_IMAGERY_BACKDROP_SOURCE = {
  type: 'raster' as const,
  tiles: ESRI_IMAGERY_TILES,
  tileSize: 256,
  maxzoom: 6,
};

const ESRI_WORLD_IMAGERY_SOURCE = {
  type: 'raster' as const,
  tiles: ESRI_IMAGERY_TILES,
  tileSize: 256,
  maxzoom: 17,
};

const CARTO_DARK_LABELS_SOURCE = {
  type: 'raster' as const,
  tiles: CARTO_DARK_LABEL_TILES,
  tileSize: 256,
  maxzoom: 19,
};

const SATELLITE_HYBRID_STYLE: StyleSpecification = {
  version: 8,
  sources: {
    'esri-imagery-backdrop': ESRI_IMAGERY_BACKDROP_SOURCE,
    'esri-imagery': ESRI_WORLD_IMAGERY_SOURCE,
    'carto-labels': CARTO_DARK_LABELS_SOURCE,
  },
  layers: [
    {
      id: 'satellite-backdrop',
      type: 'raster',
      source: 'esri-imagery-backdrop',
      minzoom: 0,
      maxzoom: 22,
      paint: {
        'raster-fade-duration': 0,
      },
    },
    {
      id: 'satellite-imagery',
      type: 'raster',
      source: 'esri-imagery',
      minzoom: 0,
      maxzoom: 22,
      paint: {
        'raster-fade-duration': 0,
      },
    },
    {
      id: 'satellite-labels',
      type: 'raster',
      source: 'carto-labels',
      minzoom: 0,
      maxzoom: 22,
      paint: {
        'raster-opacity': 0.92,
        'raster-fade-duration': 0,
      },
    },
  ],
};

const SATELLITE_CLEAN_STYLE: StyleSpecification = {
  version: 8,
  sources: {
    'esri-imagery-backdrop': ESRI_IMAGERY_BACKDROP_SOURCE,
    'esri-imagery': ESRI_WORLD_IMAGERY_SOURCE,
  },
  layers: [
    {
      id: 'satellite-backdrop',
      type: 'raster',
      source: 'esri-imagery-backdrop',
      minzoom: 0,
      maxzoom: 22,
      paint: {
        'raster-fade-duration': 0,
      },
    },
    {
      id: 'satellite-imagery',
      type: 'raster',
      source: 'esri-imagery',
      minzoom: 0,
      maxzoom: 22,
      paint: {
        'raster-fade-duration': 0,
      },
    },
  ],
};

const STREET_FALLBACK_STYLE: StyleSpecification = {
  version: 8,
  sources: {
    carto: {
      type: 'raster',
      tiles: [
        'https://a.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}@2x.png',
        'https://b.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}@2x.png',
        'https://c.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}@2x.png',
      ],
      tileSize: 256,
    },
  },
  layers: [
    {
      id: 'carto-voyager-tiles',
      type: 'raster',
      source: 'carto',
      minzoom: 0,
      maxzoom: 22,
      paint: {
        'raster-fade-duration': 0,
      },
    },
  ],
};

const DARK_FALLBACK_STYLE: StyleSpecification = {
  version: 8,
  sources: {
    carto: {
      type: 'raster',
      tiles: [
        'https://a.basemaps.cartocdn.com/rastertiles/dark_all/{z}/{x}/{y}@2x.png',
        'https://b.basemaps.cartocdn.com/rastertiles/dark_all/{z}/{x}/{y}@2x.png',
        'https://c.basemaps.cartocdn.com/rastertiles/dark_all/{z}/{x}/{y}@2x.png',
      ],
      tileSize: 256,
    },
  },
  layers: [
    {
      id: 'carto-dark-tiles',
      type: 'raster',
      source: 'carto',
      minzoom: 0,
      maxzoom: 22,
      paint: {
        'raster-fade-duration': 0,
      },
    },
  ],
};

const TERRAIN_STYLE: StyleSpecification = {
  version: 8,
  sources: {
    'esri-topo-backdrop': {
      type: 'raster',
      tiles: ESRI_TOPO_TILES,
      tileSize: 256,
      maxzoom: 6,
    },
    'esri-topo': {
      type: 'raster',
      tiles: ESRI_TOPO_TILES,
      tileSize: 256,
      maxzoom: 17,
    },
  },
  layers: [
    {
      id: 'esri-topo-backdrop-tiles',
      type: 'raster',
      source: 'esri-topo-backdrop',
      minzoom: 0,
      maxzoom: 22,
      paint: {
        'raster-fade-duration': 0,
      },
    },
    {
      id: 'esri-topo-tiles',
      type: 'raster',
      source: 'esri-topo',
      minzoom: 0,
      maxzoom: 22,
      paint: {
        'raster-fade-duration': 0,
      },
    },
  ],
};

export const DEFAULT_MAP_LAYOUT: MapLayoutId = 'satellite';

export const MAP_LAYOUTS: MapLayoutOption[] = [
  {
    id: 'satellite',
    label: 'Satellite',
    description: 'Earth imagery with place labels',
    isDark: true,
    previewGradient: 'linear-gradient(135deg, #0b2438 0%, #1d4d3e 55%, #3c5a3f 100%)',
    style: SATELLITE_HYBRID_STYLE,
    prefetchTileTemplates: [
      { templates: ESRI_IMAGERY_TILES, maxzoom: 17 },
      { templates: CARTO_DARK_LABEL_TILES, maxzoom: 19 },
    ],
  },
  {
    id: 'satellite-clean',
    label: 'Pure Satellite',
    description: 'Clean imagery without text labels',
    isDark: true,
    previewGradient: 'linear-gradient(135deg, #0a1f30 0%, #244b3c 60%, #4b5d3b 100%)',
    style: SATELLITE_CLEAN_STYLE,
    prefetchTileTemplates: [{ templates: ESRI_IMAGERY_TILES, maxzoom: 17 }],
  },
  {
    id: 'street',
    label: 'Street',
    description: 'Clean vector road & city map',
    isDark: false,
    previewGradient: 'linear-gradient(135deg, #dbeafe 0%, #f1f5f9 55%, #dcfce7 100%)',
    style: 'https://basemaps.cartocdn.com/gl/voyager-gl-style/style.json',
    fallbackStyle: STREET_FALLBACK_STYLE,
  },
  {
    id: 'dark',
    label: 'Dark',
    description: 'Minimal night map for glowing routes',
    isDark: true,
    previewGradient: 'linear-gradient(135deg, #0f172a 0%, #1e293b 60%, #334155 100%)',
    style: 'https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json',
    fallbackStyle: DARK_FALLBACK_STYLE,
  },
  {
    id: 'terrain',
    label: 'Terrain',
    description: 'Topographic relief & elevation',
    isDark: false,
    previewGradient: 'linear-gradient(135deg, #cbd5e1 0%, #d9e6cf 55%, #e5dcc5 100%)',
    style: TERRAIN_STYLE,
    prefetchTileTemplates: [{ templates: ESRI_TOPO_TILES, maxzoom: 17 }],
  },
];

export function getMapLayout(id: MapLayoutId): MapLayoutOption {
  return MAP_LAYOUTS.find((item) => item.id === id) ?? MAP_LAYOUTS[0];
}

export function isMapLayoutId(value: string | null): value is MapLayoutId {
  return MAP_LAYOUTS.some((item) => item.id === value);
}
