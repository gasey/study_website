export interface Basemap {
  id: string
  name: string
  shortName: string
  description: string
  url: string
  attribution: string
  subdomains?: string
  maxZoom?: number
}

export const basemaps: Record<string, Basemap> = {
  topo: {
    id: 'topo',
    name: 'Topographic',
    shortName: 'Topo',
    description: 'Mountains, rivers, roads, state borders & place names.',
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}',
    attribution: 'Tiles &copy; Esri &mdash; Esri, DeLorme, NAVTEQ, TomTom, GEBCO',
    maxZoom: 18,
  },
  physical: {
    id: 'physical',
    name: 'Physical Atlas',
    shortName: 'Physical',
    description: 'Hillshading, rivers & biomes — classic textbook physical atlas.',
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Physical_Map/MapServer/tile/{z}/{y}/{x}',
    attribution: 'Tiles &copy; Esri &mdash; US National Park Service',
    maxZoom: 8,
  },
  natgeo: {
    id: 'natgeo',
    name: 'National Geographic',
    shortName: 'Atlas',
    description: 'Warm-toned, richly labeled cartography — ideal for history.',
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/NatGeo_World_Map/MapServer/tile/{z}/{y}/{x}',
    attribution: 'Tiles &copy; Esri &mdash; National Geographic, Esri, DeLorme, NAVTEQ',
    maxZoom: 12,
  },
  opentopo: {
    id: 'opentopo',
    name: 'OpenTopoMap',
    shortName: 'Contours',
    description: 'Terrain elevation with contour lines for mountain & hill study.',
    url: 'https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png',
    subdomains: 'abc',
    attribution: 'Map data: &copy; OpenStreetMap contributors, SRTM | Style: &copy; OpenTopoMap',
    maxZoom: 17,
  },
  imagery: {
    id: 'imagery',
    name: 'Satellite',
    shortName: 'Satellite',
    description: 'True-color satellite imagery for real terrain & drainage.',
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    attribution: 'Tiles &copy; Esri &mdash; Source: Esri, Maxar, Earthstar Geographics',
    maxZoom: 17,
  },
  relief: {
    id: 'relief',
    name: 'Shaded Relief',
    shortName: 'Relief',
    description: 'Pure landform shading without labels — test yourself on terrain.',
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Shaded_Relief/MapServer/tile/{z}/{y}/{x}',
    attribution: 'Tiles &copy; Esri',
    maxZoom: 13,
  },
  voyager: {
    id: 'voyager',
    name: 'Voyager',
    shortName: 'Voyager',
    description: 'Crisp, modern, lightly labeled reference map.',
    url: 'https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png',
    subdomains: 'abcd',
    attribution: '&copy; OpenStreetMap contributors &copy; CARTO',
    maxZoom: 19,
  },
  clean: {
    id: 'clean',
    name: 'Clean (No Labels)',
    shortName: 'Blank',
    description: 'Minimal label-free canvas — great for map-click quizzes.',
    url: 'https://{s}.basemaps.cartocdn.com/light_nolabels/{z}/{x}/{y}{r}.png',
    subdomains: 'abcd',
    attribution: '&copy; OpenStreetMap contributors &copy; CARTO',
    maxZoom: 19,
  },
  osm: {
    id: 'osm',
    name: 'OpenStreetMap',
    shortName: 'Street',
    description: 'Detailed towns, roads & local Mizoram place names.',
    url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    maxZoom: 19,
  },
  // Backward-compatible aliases referenced by chapters
  terrain: {
    id: 'terrain',
    name: 'Topographic',
    shortName: 'Topo',
    description: 'Mountains, rivers, roads, state borders & place names.',
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}',
    attribution: 'Tiles &copy; Esri',
    maxZoom: 18,
  },
  paper: {
    id: 'paper',
    name: 'National Geographic',
    shortName: 'Atlas',
    description: 'Warm-toned, richly labeled cartography.',
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/NatGeo_World_Map/MapServer/tile/{z}/{y}/{x}',
    attribution: 'Tiles &copy; Esri &mdash; National Geographic',
    maxZoom: 12,
  },
  watercolor: {
    id: 'watercolor',
    name: 'National Geographic',
    shortName: 'Atlas',
    description: 'Warm-toned atlas style.',
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/NatGeo_World_Map/MapServer/tile/{z}/{y}/{x}',
    attribution: 'Tiles &copy; Esri &mdash; National Geographic',
    maxZoom: 12,
  },
}

export const PICKER_BASEMAPS: Basemap[] = [
  basemaps.topo,
  basemaps.natgeo,
  basemaps.physical,
  basemaps.opentopo,
  basemaps.imagery,
  basemaps.relief,
  basemaps.voyager,
  basemaps.clean,
  basemaps.osm,
]

export const DEFAULT_BASEMAP = 'topo'

export function resolveBasemap(id?: string | null): Basemap {
  if (id && basemaps[id]) return basemaps[id]
  return basemaps[DEFAULT_BASEMAP]
}
