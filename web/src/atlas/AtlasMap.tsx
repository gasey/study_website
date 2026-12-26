import { useEffect, useRef, useState } from 'react'
import {
  MapContainer,
  TileLayer,
  GeoJSON,
  ImageOverlay,
  Marker,
  Polyline,
  Circle,
  CircleMarker,
  Tooltip,
  useMap,
  useMapEvents,
} from 'react-leaflet'
import L from 'leaflet'
import type { Feature, FeatureCollection } from 'geojson'
import type { Chapter, Layer } from './types'
import { resolveBasemap } from './basemaps'
import { injectPatterns, PATTERN_IDS } from './patterns'
import 'leaflet/dist/leaflet.css'
import './atlas.css'

export type AtlasEdit = {
  radiusKm?: number
  mode: 'none' | 'pin' | 'line' | 'area'
  vertices: [number, number][]
  handles: [number, number][]
  onPoint: (p: [number, number]) => void
  onFinish: () => void
  onMove: (index: number, p: [number, number]) => void
}

const geojsonCache = new Map<string, FeatureCollection>()

function useFetchedGeoJSON(url: string | null): FeatureCollection | null {
  const [data, setData] = useState<FeatureCollection | null>(() =>
    url ? (geojsonCache.get(url) ?? null) : null
  )
  useEffect(() => {
    if (!url) {
      setData(null)
      return
    }
    const cached = geojsonCache.get(url)
    if (cached) {
      setData(cached)
      return
    }
    let live = true
    fetch(url)
      .then((r) => (r.ok ? r.json() : null))
      .then((json: FeatureCollection | null) => {
        if (json && json.type === 'FeatureCollection') {
          geojsonCache.set(url, json)
          if (live) setData(json)
        }
      })
      .catch(() => {
        /* ignore fetch error for optional reference layer */
      })
    return () => {
      live = false
    }
  }, [url])
  return data
}

function AuthorEvents({
  edit,
  onView,
  onPick,
  onHoverCoords,
}: {
  onPick?: (p: [number, number]) => void
  edit?: AtlasEdit
  onView?: (view: Chapter['view']) => void
  onHoverCoords?: (coords: { lat: number; lng: number } | null) => void
}) {
  const map = useMapEvents({
    click: (e) => {
      if (onPick) onPick([e.latlng.lat, e.latlng.lng])
      else if (edit && edit.mode !== 'none') edit.onPoint([e.latlng.lat, e.latlng.lng])
    },
    dblclick: () => {
      if (edit && edit.mode !== 'none') edit.onFinish()
    },
    mousemove: (e) => {
      onHoverCoords?.({ lat: e.latlng.lat, lng: e.latlng.lng })
    },
    mouseout: () => {
      onHoverCoords?.(null)
    },
    moveend: () => {
      const c = map.getCenter()
      onView?.({ center: [c.lat, c.lng], zoom: map.getZoom() })
    },
  })
  useEffect(() => {
    if (edit && edit.mode !== 'none') map.doubleClickZoom.disable()
    else map.doubleClickZoom.enable()
  }, [map, edit?.mode])
  useEffect(() => {
    const c = map.getCenter()
    onView?.({ center: [c.lat, c.lng], zoom: map.getZoom() })
  }, [map])

  return (
    <>
      {edit?.radiusKm && edit.handles.length === 1 && (
        <Circle
          center={edit.handles[0]}
          radius={edit.radiusKm * 1000}
          pathOptions={{ color: '#176f72', fillOpacity: 0.08 }}
        />
      )}
      {edit && edit.vertices.length > 1 && (
        <Polyline positions={edit.vertices} pathOptions={{ color: '#176f72', dashArray: '5 5' }} />
      )}
      {edit?.handles.map((p, i) => (
        <Marker
          key={i}
          position={p}
          draggable
          icon={L.divIcon({
            className: '',
            html: '<span style="display:block;width:18px;height:18px;border:3px solid #fff;border-radius:50%;background:#176f72;box-shadow:0 0 0 2px #176f72"></span>',
            iconSize: [18, 18],
            iconAnchor: [9, 9],
          })}
          eventHandlers={{
            dragend: (e) => {
              const ll = (e.target as L.Marker).getLatLng()
              edit.onMove(i, [ll.lat, ll.lng])
            },
          }}
        />
      ))}
    </>
  )
}

function ViewController({
  view,
  focus,
  reset,
  instant,
}: {
  view: Chapter['view']
  focus: Feature | null
  reset: number
  instant?: boolean
}) {
  const map = useMap()
  const mounted = useRef(false)
  useEffect(() => {
    const reduced =
      instant ||
      !mounted.current ||
      (typeof window !== 'undefined' &&
        window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
    mounted.current = true
    const c = map.getCenter()
    const same =
      Math.abs(c.lat - view.center[0]) < 1e-4 &&
      Math.abs(c.lng - view.center[1]) < 1e-4 &&
      Math.abs(map.getZoom() - view.zoom) < 0.05
    if (same && reset === 0) return
    if (reduced) {
      map.setView(view.center, view.zoom, { animate: false })
    } else {
      map.flyTo(view.center, view.zoom, { duration: 1.2, easeLinearity: 0.15 })
    }
  }, [map, view.center[0], view.center[1], view.zoom, reset, instant])

  useEffect(() => {
    if (!focus) return
    const bounds = L.geoJSON(focus).getBounds()
    if (!bounds.isValid()) return
    const reduced =
      instant ||
      (typeof window !== 'undefined' &&
        window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
    map.fitBounds(bounds, { padding: [48, 48], maxZoom: 9, animate: !reduced })
  }, [map, focus, instant])

  useEffect(() => {
    const observer = new ResizeObserver(() => map.invalidateSize())
    observer.observe(map.getContainer())
    return () => observer.disconnect()
  }, [map])

  return null
}

function PatternInjector({ accentColor }: { accentColor: string }) {
  const map = useMap()
  useEffect(() => {
    const inject = () => {
      const container = map.getPanes().overlayPane
      const svg = container?.querySelector('svg') as SVGSVGElement | null
      if (svg) injectPatterns(svg, accentColor)
    }
    inject()
    const t = window.setTimeout(inject, 120)
    return () => window.clearTimeout(t)
  }, [map, accentColor])
  return null
}

function LayerRenderer({
  layer,
  onFeature,
  isBase = false,
  interactive = true,
  revisionKey,
}: {
  layer: Layer
  onFeature: (feature: Feature) => void
  isBase?: boolean
  interactive?: boolean
  revisionKey: string
}) {
  if (layer.kind === 'raster') {
    return (
      <ImageOverlay url={layer.url} bounds={layer.bounds} opacity={layer.opacity ?? 0.7} />
    )
  }

  const isUrl = typeof layer.data === 'string'
  const fetched = useFetchedGeoJSON(isUrl ? (layer.data as string) : null)
  const data = isUrl ? fetched : (layer.data as FeatureCollection)
  if (!data) return null

  const styleFn = (feature?: Feature) => {
    const featColor = feature?.properties?.color as string | undefined
    const baseColor = featColor || layer.style?.color || '#176f72'
    const fillColor = layer.style?.pattern
      ? `url(#${PATTERN_IDS[layer.style.pattern]})`
      : featColor || layer.style?.fillColor || baseColor

    const classes: string[] = []
    if (layer.style?.flow) classes.push('flow-line')
    if (layer.style?.glow) classes.push('glow-path')

    return {
      color: baseColor,
      weight: layer.style?.weight ?? 2,
      fillColor,
      fillOpacity: layer.style?.pattern ? 1 : (layer.style?.fillOpacity ?? 0.22),
      dashArray: layer.style?.dashArray ?? (layer.style?.flow ? '2 9' : undefined),
      lineCap: 'round' as const,
      lineJoin: 'round' as const,
      className: classes.join(' ') || undefined,
    }
  }

  const pointToLayer = (feature: Feature, latlng: L.LatLng) => {
    const color = (feature.properties?.color as string) || layer.style?.color || '#176f72'
    return L.circleMarker(latlng, {
      radius: layer.style?.markerRadius ?? 6,
      color: '#14120e',
      weight: 2,
      fillColor: color,
      fillOpacity: 0.96,
      className: `study-map-marker marker-pop${layer.style?.glow ? ' glow-path' : ''}`,
    })
  }

  const onEachFeature = (feature: Feature, lyr: L.Layer) => {
    const label = String(
      feature.properties?.[layer.labelKey || 'name'] ||
        feature.properties?.name ||
        feature.properties?.title ||
        (isBase ? '' : layer.name)
    )
    if (label) {
      const span = document.createElement('span')
      span.textContent = label
      lyr.bindTooltip(span, {
        sticky: feature.geometry.type !== 'Point',
        direction: feature.geometry.type === 'Point' ? 'top' : 'auto',
        offset: feature.geometry.type === 'Point' ? [0, -7] : [0, 0],
        className: 'feature-tooltip',
      })
    }

    if (interactive && !isBase) {
      lyr.on('click', () => onFeature(feature))
    }

    if (feature.geometry.type !== 'Point' && !isBase) {
      lyr.on({
        mouseover: (e) => {
          const target = e.target as L.Path
          target.setStyle({
            weight: (layer.style?.weight ?? 2) + 1.5,
            fillOpacity: layer.style?.pattern
              ? 1
              : Math.min(0.85, (layer.style?.fillOpacity ?? 0.22) + 0.18),
          })
          if (layer.style?.shadow) {
            const el = (target as unknown as { _path?: SVGElement })._path
            if (el) el.setAttribute('filter', 'url(#finna-atlas-shadow)')
          }
        },
        mouseout: (e) => {
          const target = e.target as L.Path
          target.setStyle({
            weight: layer.style?.weight ?? 2,
            fillOpacity: layer.style?.pattern ? 1 : (layer.style?.fillOpacity ?? 0.22),
          })
          if (layer.style?.shadow) {
            const el = (target as unknown as { _path?: SVGElement })._path
            if (el) el.removeAttribute('filter')
          }
        },
      })
      if (layer.style?.shadow) {
        window.setTimeout(() => {
          const el = (lyr as unknown as { _path?: SVGElement })._path
          if (el) el.setAttribute('filter', 'url(#finna-atlas-shadow)')
        }, 60)
      }
    }
  }

  return (
    <GeoJSON
      key={revisionKey}
      data={data}
      interactive={interactive}
      style={styleFn as L.StyleFunction}
      pointToLayer={pointToLayer}
      onEachFeature={onEachFeature}
    />
  )
}

export interface AtlasMapProps {
  chapter: Chapter
  layers: Layer[]
  baseLayers?: Layer[]
  view: Chapter['view']
  focus: Feature | null
  reset: number
  onFeature: (feature: Feature) => void
  edit?: AtlasEdit
  onView?: (view: Chapter['view']) => void
  onPick?: (p: [number, number]) => void
  basemapId?: string | null
  showBaseMap?: boolean
  clickMarker?: { lat: number; lng: number } | null
  answerMarker?: { lat: number; lng: number; toleranceKm: number; label?: string } | null
  quizCursor?: boolean
  hideChrome?: boolean
}

export default function AtlasMap({
  chapter,
  layers,
  baseLayers = [],
  view,
  focus,
  reset,
  onFeature,
  edit,
  onView,
  onPick,
  basemapId,
  showBaseMap = true,
  clickMarker,
  answerMarker,
  quizCursor = false,
  hideChrome = false,
}: AtlasMapProps) {
  const [tileError, setTileError] = useState(false)
  const [localBase, setLocalBase] = useState(showBaseMap)
  const [retry, setRetry] = useState(0)
  const [coords, setCoords] = useState<{ lat: number; lng: number } | null>(null)

  useEffect(() => {
    setLocalBase(showBaseMap)
  }, [showBaseMap])

  const effectiveBasemap = resolveBasemap(basemapId ?? chapter.basemap)
  const world = chapter.worldExtent === true
  const bounds: [[number, number], [number, number]] = world
    ? [
        [-75, -180],
        [82, 195],
      ]
    : [
        [4, 62],
        [42, 102],
      ]
  const accent = chapter.theme?.accent || '#1F4BE0'
  const mapBg = chapter.theme?.mapBg || '#e9eee4'
  const showTiles = hideChrome ? showBaseMap : localBase

  return (
    <div>
      {!hideChrome && (
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs text-secondary">
          <span>
            {quizCursor
              ? 'Tap the map to drop your answer pin'
              : 'Scroll or + / − to zoom · drag to explore · click any feature'}
          </span>
          <label className="flex min-h-10 cursor-pointer items-center gap-2">
            <input
              className="accent-[var(--finna-primary)]"
              type="checkbox"
              checked={localBase}
              onChange={(e) => setLocalBase(e.target.checked)}
            />
            Show base map
          </label>
        </div>
      )}
      {tileError && showTiles && (
        <p role="status" className="mb-2 rounded-lg border border-hairline bg-card p-3 text-xs">
          Some map tiles could not load ({effectiveBasemap.name}). Study layers remain available.{' '}
          <button
            type="button"
            className="font-semibold underline"
            onClick={() => {
              setTileError(false)
              setRetry((x) => x + 1)
            }}
          >
            Retry map tiles
          </button>
        </p>
      )}
      <div
        className={`atlas-map${quizCursor ? ' cursor-crosshair' : ''}`}
        style={{ ['--atlas-map-bg' as string]: mapBg }}
        role="region"
        aria-label={`${chapter.title} interactive map`}
      >
        <MapContainer
          key={`${world ? 'w' : 'in'}`}
          center={view.center}
          zoom={view.zoom}
          minZoom={world ? 2 : 4}
          maxZoom={effectiveBasemap.maxZoom ?? 18}
          maxBounds={bounds}
          maxBoundsViscosity={0.75}
          worldCopyJump={world}
          zoomSnap={0.25}
          zoomDelta={0.5}
          wheelPxPerZoomLevel={120}
          scrollWheelZoom={!edit}
          className="h-full w-full"
          attributionControl
        >
          <AuthorEvents
            edit={edit}
            onView={onView}
            onPick={onPick}
            onHoverCoords={setCoords}
          />
          <ViewController view={view} focus={focus} reset={reset} instant={!!edit} />
          <PatternInjector accentColor={accent} />

          {showTiles && (
            <TileLayer
              key={`${effectiveBasemap.id}-${retry}`}
              url={effectiveBasemap.url}
              {...(effectiveBasemap.subdomains ? { subdomains: effectiveBasemap.subdomains } : {})}
              attribution={effectiveBasemap.attribution}
              maxZoom={effectiveBasemap.maxZoom ?? 18}
              eventHandlers={{ tileerror: () => setTileError(true) }}
            />
          )}

          {/* Administrative reference base layers beneath study layers */}
          {baseLayers.map((layer) => (
            <LayerRenderer
              key={`base-${layer.id}`}
              revisionKey={`base-${layer.id}`}
              layer={layer}
              onFeature={onFeature}
              isBase
              interactive={!quizCursor && !edit}
            />
          ))}

          {/* Chapter study layers */}
          {layers.map((layer) => (
            <LayerRenderer
              key={layer.id}
              revisionKey={
                edit
                  ? layer.id + JSON.stringify(layer)
                  : `${chapter.id}-${layer.id}-${layer.kind === 'vector' && typeof layer.data !== 'string' ? layer.data.features.length : 'url'}`
              }
              layer={layer}
              onFeature={onFeature}
              interactive={!quizCursor}
            />
          ))}

          {/* Interactive Map-Click Quiz Markers */}
          {clickMarker && (
            <CircleMarker
              center={[clickMarker.lat, clickMarker.lng]}
              radius={9}
              pathOptions={{
                color: '#14120e',
                fillColor: '#d9532f',
                fillOpacity: 0.95,
                weight: 2.5,
              }}
            >
              <Tooltip permanent direction="top" offset={[0, -9]} className="feature-tooltip">
                Your guess
              </Tooltip>
            </CircleMarker>
          )}

          {answerMarker && (
            <>
              <Circle
                center={[answerMarker.lat, answerMarker.lng]}
                radius={answerMarker.toleranceKm * 1000}
                pathOptions={{
                  color: '#0f7a57',
                  fillColor: '#0f7a57',
                  fillOpacity: 0.12,
                  weight: 1.5,
                  dashArray: '5 5',
                }}
                interactive={false}
              />
              <CircleMarker
                center={[answerMarker.lat, answerMarker.lng]}
                radius={9}
                pathOptions={{
                  color: '#14120e',
                  fillColor: '#0f7a57',
                  fillOpacity: 0.95,
                  weight: 2.5,
                }}
              >
                <Tooltip permanent direction="top" offset={[0, -9]} className="feature-tooltip">
                  {answerMarker.label || 'Correct location'}
                </Tooltip>
              </CircleMarker>
            </>
          )}
        </MapContainer>

        {/* Atlas-plate finish */}
        <div className="atlas-map-grain" aria-hidden="true" />
        <div className="atlas-map-vignette" aria-hidden="true" />
        {coords && (
          <div className="atlas-coords-pill" aria-hidden="true">
            {coords.lat.toFixed(2)}°N, {coords.lng.toFixed(2)}°E
          </div>
        )}
      </div>
      {!hideChrome && (
        <p className="mt-2 text-xs leading-relaxed text-muted">
          Study overlays are illustrative; historical extents and routes are approximate. Base-map boundaries follow the map provider.
        </p>
      )}
    </div>
  )
}
