import type { Layer } from './types'

export const baseLayers: Layer[] = [
  {
    id: 'base-india-states',
    name: 'India States & UTs',
    description: 'Reference administrative borders beneath study layers.',
    kind: 'vector',
    data: '/maps/india-states.geojson',
    defaultOn: true,
    labelKey: 'name',
    style: {
      color: '#64748b',
      fillColor: 'transparent',
      fillOpacity: 0,
      weight: 1,
      dashArray: '3 3',
    },
  },
  {
    id: 'base-mizoram-districts',
    name: 'Mizoram Districts (11)',
    description: 'Dated district outlines for Mizoram geography & polity.',
    kind: 'vector',
    data: '/maps/mizoram-district-boundaries-2021.geojson',
    defaultOn: false,
    labelKey: 'shapeName',
    style: {
      color: '#0f766e',
      fillColor: '#14b8a6',
      fillOpacity: 0.05,
      weight: 1.5,
      dashArray: '4 3',
    },
  },
]

export function defaultBaseLayerIds(chapterId: string, worldExtent?: boolean): string[] {
  if (worldExtent) return []
  if (chapterId.includes('mizoram')) return ['base-india-states', 'base-mizoram-districts']
  return ['base-india-states']
}
