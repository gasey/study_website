import AtlasDrills from '../components/AtlasDrills'
import { AtlasSources, AtlasChronicleLinks } from '../components/AtlasProvenance'
import AtlasQuestions from '../components/AtlasQuestions'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import type { Feature, FeatureCollection } from 'geojson'
import type { Chapter, TimelineEvent } from './types'
import AtlasMap from './AtlasMap'
import type { AtlasEdit } from './AtlasMap'
import AtlasTimeline from './AtlasTimeline'
import AtlasQuiz from './AtlasQuiz'
import { PICKER_BASEMAPS, resolveBasemap } from './basemaps'
import { baseLayers as ALL_BASE_LAYERS, defaultBaseLayerIds } from './baseLayers'
import {
  getConnections,
  onAtlasQuizChange,
  readAtlasQuizProgress,
  tagLabel,
  type ChapterMeta,
} from './geo'

const control = 'min-h-10 w-full rounded-lg border border-hairline bg-card px-3 text-sm'

type PanelTab = 'study' | 'layers' | 'quiz'

export default function AtlasChapter({
  chapter,
  draft = false,
  edit,
  onView,
  allChapters = [],
  onSelectChapter,
}: {
  chapter: Chapter
  draft?: boolean
  edit?: AtlasEdit
  onView?: (view: Chapter['view'], layers: string[]) => void
  allChapters?: ChapterMeta[]
  onSelectChapter?: (id: string) => void
}) {
  const [featureQuery, setFeatureQuery] = useState('')
  const [params, setParams] = useSearchParams()
  const initialEvent = chapter.events?.find((e) => e.id === params.get('event')) || null
  const requestedLayer = chapter.layers.find((l) => l.id === params.get('layer'))?.id

  const defaults = useCallback(
    () => chapter.layers.filter((l) => l.defaultOn).map((l) => l.id),
    [chapter.layers]
  )

  const initialLayers = () => {
    const ids = new Set(defaults())
    if (initialEvent) {
      for (const e of chapter.events || []) {
        e.showLayers?.forEach((id) => ids.add(id))
        e.hideLayers?.forEach((id) => ids.delete(id))
        if (e.id === initialEvent.id) break
      }
    }
    if (requestedLayer) ids.add(requestedLayer)
    return [...ids]
  }

  const [active, setActive] = useState<string[]>(initialLayers)
  const [activeBaseIds, setActiveBaseIds] = useState<string[]>(() =>
    defaultBaseLayerIds(chapter.id, chapter.worldExtent)
  )
  const [basemapOverride, setBasemapOverride] = useState<string | null>(null)
  const [showTiles, setShowTiles] = useState(true)
  const [fullscreen, setFullscreen] = useState(false)
  const [focus, setFocus] = useState<Feature | null>(null)
  const [event, setEvent] = useState<TimelineEvent | null>(initialEvent)
  const [reset, setReset] = useState(0)
  const [tab, setTab] = useState<PanelTab>(draft ? 'layers' : 'study')

  // Interactive Quiz state
  const [quizKey, setQuizKey] = useState(0)
  const [quizMapClick, setQuizMapClick] = useState<{ lat: number; lng: number } | null>(null)
  const [quizOverlay, setQuizOverlay] = useState<{
    active: boolean
    needsMapClick: boolean
    answerMarker: { lat: number; lng: number; toleranceKm: number; label?: string } | null
  }>({ active: false, needsMapClick: false, answerMarker: null })
  const [quizProgress, setQuizProgress] = useState(() => readAtlasQuizProgress())

  useEffect(() => onAtlasQuizChange(() => setQuizProgress(readAtlasQuizProgress())), [])

  // Close fullscreen on Escape
  useEffect(() => {
    if (!fullscreen) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setFullscreen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [fullscreen])

  const currentView = useRef(chapter.view)
  const knownLayers = useRef(chapter.layers.map((l) => l.id))

  useEffect(() => {
    const known = knownLayers.current
    setActive((a) => [
      ...new Set([
        ...a.filter((id) => chapter.layers.some((l) => l.id === id)),
        ...chapter.layers.filter((l) => !known.includes(l.id) && l.defaultOn).map((l) => l.id),
      ]),
    ])
    knownLayers.current = chapter.layers.map((l) => l.id)
  }, [chapter.layers])

  useEffect(() => {
    onView?.(currentView.current, active)
  }, [active.join(':')])

  const visibleStudyLayers = chapter.layers.filter((l) => active.includes(l.id))
  const visibleBaseLayers = ALL_BASE_LAYERS.filter((l) => activeBaseIds.includes(l.id))

  const features = useMemo(
    () =>
      visibleStudyLayers.flatMap((layer) =>
        layer.kind === 'vector' && typeof layer.data !== 'string'
          ? (layer.data as FeatureCollection).features.map((feature, index) => ({
              id: `${layer.id}-${index}`,
              feature,
              layerName: layer.name,
              color:
                (feature.properties?.color as string | undefined) ||
                layer.style?.color ||
                '#176f72',
              label: String(
                feature.properties?.[layer.labelKey || 'name'] ||
                  feature.properties?.name ||
                  layer.name
              ),
            }))
          : []
      ),
    [visibleStudyLayers]
  )

  const connections = useMemo(
    () => getConnections(chapter, allChapters),
    [chapter, allChapters]
  )

  const quizItems = chapter.quiz ?? []
  const chapterQuizDone = quizProgress[chapter.id]
    ? quizItems.filter((q) => quizProgress[chapter.id].completed.includes(q.id)).length
    : 0

  function resetView() {
    const next = new URLSearchParams(params)
    next.delete('layer')
    next.delete('event')
    setParams(next)
    setFeatureQuery('')
    setActive(defaults())
    setActiveBaseIds(defaultBaseLayerIds(chapter.id, chapter.worldExtent))
    setBasemapOverride(null)
    setShowTiles(true)
    setFocus(null)
    setEvent(null)
    setReset((n) => n + 1)
  }

  const selectTimelineEvent = useCallback(
    (e: TimelineEvent | null) => {
      setEvent(e)
      setFocus(null)
      setReset((n) => n + 1)
      setActive(() => {
        const ids = new Set(defaults())
        if (e) {
          for (const entry of chapter.events || []) {
            entry.showLayers?.forEach((id) => ids.add(id))
            entry.hideLayers?.forEach((id) => ids.delete(id))
            if (entry.id === e.id) break
          }
        }
        return [...ids]
      })
    },
    [chapter.events, defaults]
  )

  function openQuiz() {
    if (!quizItems.length || draft) return
    setTab('quiz')
    setQuizKey((k) => k + 1)
    setQuizMapClick(null)
    setFocus(null)
    setQuizOverlay({
      active: true,
      needsMapClick: quizItems[0]?.type === 'map_click',
      answerMarker: null,
    })
  }

  function exitQuiz() {
    setTab('study')
    setQuizMapClick(null)
    setQuizOverlay({ active: false, needsMapClick: false, answerMarker: null })
  }

  const isQuizMapClickMode = tab === 'quiz' && quizOverlay.active && quizOverlay.needsMapClick
  const activeBasemap = resolveBasemap(basemapOverride ?? chapter.basemap)
  const accentStyle = chapter.theme?.accent
    ? ({ ['--atlas-accent' as string]: chapter.theme.accent } as React.CSSProperties)
    : undefined

  // Extract readable extra metadata from clicked feature
  const focusExtras = useMemo(() => {
    if (!focus?.properties) return []
    const skip = new Set(['name', 'title', 'description', 'color', 'id', 'drillable', 'toleranceKm'])
    return Object.entries(focus.properties)
      .filter(([k, v]) => !skip.has(k) && v !== null && v !== undefined && String(v).trim() !== '')
      .slice(0, 5)
  }, [focus])

  const filteredFeatures = features.filter((item) =>
    item.label.toLocaleLowerCase().includes(featureQuery.toLocaleLowerCase())
  )

  return (
    <section
      className="atlas-workspace finna-atlas-chapter min-w-0"
      style={accentStyle}
      aria-labelledby="atlas-chapter-title"
    >
      {draft && (
        <p className="mb-3 rounded-lg border border-hairline bg-canvas p-3 font-bold" role="status">
          DRAFT · Owner preview · Not published
        </p>
      )}

      {/* Chapter Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2 text-xs font-semibold uppercase tracking-wider text-muted">
            <span style={{ color: 'var(--atlas-accent)' }}>{chapter.subject}</span>
            {chapter.unit && (
              <>
                <span aria-hidden="true">·</span>
                <span>{chapter.unit}</span>
              </>
            )}
            <span aria-hidden="true">·</span>
            <span>{chapter.layers.length} layers</span>
            {!!chapter.events?.length && (
              <>
                <span aria-hidden="true">·</span>
                <span>{chapter.events.length} timeline events</span>
              </>
            )}
          </div>
          <h2 id="atlas-chapter-title" className="mt-1 font-display text-2xl leading-tight">
            {chapter.title}
          </h2>
          <p className="finna-atlas-intro mt-1 max-w-3xl text-sm leading-relaxed text-secondary">
            {chapter.summary}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!draft && quizItems.length > 0 && tab !== 'quiz' && (
            <button
              type="button"
              onClick={openQuiz}
              className="min-h-10 rounded-pill px-4 text-xs font-bold text-white shadow-sm transition-opacity hover:opacity-90"
              style={{ background: 'var(--atlas-accent)' }}
            >
              {chapterQuizDone > 0 ? `Map Quiz (${chapterQuizDone}/${quizItems.length})` : `Map Quiz (${quizItems.length})`}
            </button>
          )}
          <button
            type="button"
            className="min-h-10 rounded-pill border border-hairline bg-card px-3.5 text-xs font-semibold hover:bg-canvas"
            onClick={resetView}
          >
            <span className="hidden sm:inline">Reset map &amp; layers</span>
            <span className="sm:hidden">Reset</span>
          </button>
        </div>
      </div>

      {/* Main Split Workspace: Interactive Map + Right Inspector Panel */}
      <div className="mt-4 grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_340px]">
        {/* Left: Map Shell + Story Timeline + Selected Feature Card */}
        <div className="min-w-0">
          {fullscreen && (
            <div
              className="atlas-map-backdrop"
              onClick={() => setFullscreen(false)}
              aria-hidden="true"
            />
          )}
          <div className={'atlas-map-shell' + (fullscreen ? ' is-fullscreen' : '')}>
            {/* Integrated Map Toolbar */}
            <div className="atlas-map-toolbar">
              <div className="flex flex-wrap items-center gap-2">
                <label className="flex items-center gap-1.5 text-xs font-semibold text-secondary">
                  <span className="hidden sm:inline">Basemap</span>
                  <select
                    aria-label="Basemap style"
                    value={basemapOverride ?? activeBasemap.id}
                    onChange={(e) => setBasemapOverride(e.target.value)}
                    className="min-h-8 rounded-lg border border-hairline bg-canvas px-2.5 text-xs font-semibold text-ink"
                  >
                    {PICKER_BASEMAPS.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                        {b.id === resolveBasemap(chapter.basemap).id ? ' (default)' : ''}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="flex min-h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-hairline bg-canvas px-2.5 text-xs font-medium text-secondary">
                  <input
                    type="checkbox"
                    className="accent-[var(--atlas-accent)]"
                    checked={showTiles}
                    onChange={(e) => setShowTiles(e.target.checked)}
                  />
                  <span>Tiles</span>
                </label>

                {!chapter.worldExtent && (
                  <button
                    type="button"
                    className={
                      'min-h-8 rounded-lg border px-2.5 text-xs font-semibold transition-colors ' +
                      (activeBaseIds.includes('base-india-states')
                        ? 'border-[var(--atlas-accent)] bg-canvas text-ink'
                        : 'border-hairline bg-card text-secondary')
                    }
                    onClick={() =>
                      setActiveBaseIds((ids) =>
                        ids.includes('base-india-states')
                          ? ids.filter((id) => id !== 'base-india-states')
                          : [...ids, 'base-india-states']
                      )
                    }
                    title="Toggle India state boundaries"
                  >
                    States
                  </button>
                )}

                {chapter.id.includes('mizoram') && (
                  <button
                    type="button"
                    className={
                      'min-h-8 rounded-lg border px-2.5 text-xs font-semibold transition-colors ' +
                      (activeBaseIds.includes('base-mizoram-districts')
                        ? 'border-[var(--atlas-accent)] bg-canvas text-ink'
                        : 'border-hairline bg-card text-secondary')
                    }
                    onClick={() =>
                      setActiveBaseIds((ids) =>
                        ids.includes('base-mizoram-districts')
                          ? ids.filter((id) => id !== 'base-mizoram-districts')
                          : [...ids, 'base-mizoram-districts']
                      )
                    }
                    title="Toggle Mizoram 11 district outlines"
                  >
                    Districts
                  </button>
                )}
              </div>

              <div className="flex items-center gap-1.5">
                {isQuizMapClickMode && (
                  <span
                    className="rounded-full px-2.5 py-1 text-[11px] font-bold text-white"
                    style={{ background: 'var(--atlas-accent)' }}
                  >
                    Tap map to answer
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => setReset((n) => n + 1)}
                  className="min-h-8 rounded-lg border border-hairline bg-card px-2.5 text-xs font-semibold text-secondary hover:bg-canvas"
                  title="Re-center map"
                >
                  Re-center
                </button>
                <button
                  type="button"
                  onClick={() => setFullscreen((f) => !f)}
                  className="min-h-8 rounded-lg border border-hairline bg-card px-2.5 text-xs font-semibold text-secondary hover:bg-canvas"
                  aria-label={fullscreen ? 'Exit fullscreen map' : 'Expand map'}
                >
                  {fullscreen ? '✕ Exit' : '⛶ Expand'}
                </button>
              </div>
            </div>

            {/* Interactive Leaflet Map */}
            <AtlasMap
              edit={edit}
              onView={(v) => {
                currentView.current = v
                onView?.(v, active)
              }}
              chapter={chapter}
              layers={isQuizMapClickMode ? [] : visibleStudyLayers}
              baseLayers={visibleBaseLayers}
              view={event?.view || chapter.view}
              focus={focus}
              reset={reset}
              onFeature={setFocus}
              basemapId={basemapOverride}
              showBaseMap={showTiles}
              hideChrome
              quizCursor={isQuizMapClickMode}
              onPick={
                isQuizMapClickMode
                  ? ([lat, lng]) => setQuizMapClick({ lat, lng })
                  : undefined
              }
              clickMarker={tab === 'quiz' ? quizMapClick : null}
              answerMarker={tab === 'quiz' ? quizOverlay.answerMarker : null}
            />

            {/* Story Mode Timeline Scrubber */}
            {!!chapter.events?.length && (
              <AtlasTimeline
                events={chapter.events}
                activeEvent={event}
                onSelect={selectTimelineEvent}
              />
            )}
          </div>

          <p className="mt-2 text-xs leading-relaxed text-muted">
            Study overlays are illustrative; historical extents and routes are approximate. Base-map boundaries follow the map provider.
          </p>

          {/* Selected Map Feature Detail Card */}
          {focus && (
            <div
              aria-live="polite"
              className="mt-3 rounded-xl border border-hairline bg-card p-4 shadow-sm"
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="font-mono text-[11px] uppercase tracking-wider text-muted">
                    Selected map feature
                  </p>
                  <p className="mt-0.5 text-base font-bold text-ink">
                    {String(focus.properties?.name || focus.properties?.title || 'Map feature')}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setFocus(null)}
                  className="rounded-lg border border-hairline px-2.5 py-1 text-xs font-semibold text-secondary hover:bg-canvas"
                  aria-label="Close feature details"
                >
                  ✕
                </button>
              </div>
              {focus.properties?.description && (
                <p className="mt-2 text-sm leading-relaxed text-secondary">
                  {String(focus.properties.description)}
                </p>
              )}
              {focusExtras.length > 0 && (
                <dl className="mt-3 flex flex-wrap gap-2">
                  {focusExtras.map(([k, v]) => (
                    <div
                      key={k}
                      className="rounded-lg border border-hairline bg-canvas px-2.5 py-1 text-xs"
                    >
                      <dt className="inline font-mono text-[10px] uppercase text-muted">{k}: </dt>
                      <dd className="inline font-semibold text-ink">{String(v)}</dd>
                    </div>
                  ))}
                </dl>
              )}
            </div>
          )}
        </div>

        {/* Right: Tabbed Inspector (Study Notes & Connections | Layers & Places | Quiz) */}
        <aside className="min-w-0 rounded-2xl border border-hairline bg-card p-4 shadow-sm">
          <div className="atlas-panel-tabs" role="tablist" aria-label="Chapter tools">
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'study'}
              className="atlas-panel-tab"
              onClick={() => {
                if (tab === 'quiz') exitQuiz()
                else setTab('study')
              }}
            >
              Study ({chapter.facts.length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'layers'}
              className="atlas-panel-tab"
              onClick={() => {
                if (tab === 'quiz') {
                  setQuizMapClick(null)
                  setQuizOverlay({ active: false, needsMapClick: false, answerMarker: null })
                }
                setTab('layers')
              }}
            >
              Layers ({active.length}/{chapter.layers.length})
            </button>
            {!draft && quizItems.length > 0 && (
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'quiz'}
                className="atlas-panel-tab"
                onClick={openQuiz}
              >
                Quiz ({chapterQuizDone}/{quizItems.length})
              </button>
            )}
          </div>

          {/* TAB 1: STUDY (The Idea + Key Facts + Cross-Subject Connections + Quiz CTA) */}
          {tab === 'study' && (
            <div className="mt-4 space-y-5">
              {chapter.focus && (
                <div
                  className="rounded-xl border border-hairline bg-canvas/80 p-3.5"
                  style={{ borderLeftWidth: 3, borderLeftColor: 'var(--atlas-accent)' }}
                >
                  <p
                    className="font-mono text-[10px] font-bold uppercase tracking-widest"
                    style={{ color: 'var(--atlas-accent)' }}
                  >
                    The Core Idea
                  </p>
                  <p className="mt-1.5 text-sm italic leading-relaxed text-ink">
                    &ldquo;{chapter.focus}&rdquo;
                  </p>
                </div>
              )}

              <div>
                <div className="mb-2 flex items-center justify-between">
                  <h3 className="font-mono text-[11px] font-bold uppercase tracking-wider text-muted">
                    Key Study Facts · {chapter.facts.length}
                  </h3>
                </div>
                <ol className="max-h-[380px] space-y-2.5 overflow-y-auto pr-1 text-sm leading-relaxed">
                  {chapter.facts.map((f, idx) => (
                    <li
                      key={f.id}
                      className="flex gap-2.5 border-t border-hairline/70 pt-2.5 first:border-t-0 first:pt-0"
                    >
                      <span className="mt-0.5 shrink-0 font-mono text-[11px] font-bold text-muted">
                        {String(idx + 1).padStart(2, '0')}
                      </span>
                      <span className="text-ink">{f.text}</span>
                    </li>
                  ))}
                </ol>
              </div>

              {/* Cross-Subject Connections */}
              {!draft && connections.length > 0 && onSelectChapter && (
                <div className="border-t border-hairline pt-4">
                  <h3 className="font-mono text-[11px] font-bold uppercase tracking-wider text-muted">
                    Connected Chapters
                  </h3>
                  <p className="mt-0.5 text-xs text-muted">
                    Same rivers, places &amp; concepts across Geography, History &amp; Polity.
                  </p>
                  <ul className="mt-2.5 space-y-2">
                    {connections.map(({ chapter: target, shared }) => (
                      <li key={target.id}>
                        <button
                          type="button"
                          onClick={() => onSelectChapter(target.id)}
                          className="w-full rounded-xl border border-hairline bg-canvas/60 px-3 py-2 text-left transition-colors hover:bg-canvas"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-bold text-ink">{target.title}</span>
                            <span className="shrink-0 font-mono text-[10px] uppercase text-muted">
                              {target.subject}
                            </span>
                          </div>
                          <div className="mt-1.5 flex flex-wrap gap-1">
                            {shared.slice(0, 4).map((t) => (
                              <span
                                key={t}
                                className="rounded-full bg-card px-2 py-0.5 font-mono text-[10px] text-secondary border border-hairline"
                              >
                                {tagLabel(t)}
                              </span>
                            ))}
                          </div>
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Chapter Quiz CTA Card */}
              {!draft && quizItems.length > 0 && (
                <div className="rounded-xl border border-hairline bg-canvas/80 p-3.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-mono font-bold uppercase tracking-wider text-muted">
                      Interactive Map Quiz
                    </span>
                    <span className="font-mono font-semibold text-secondary">
                      {chapterQuizDone}/{quizItems.length} mastered
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={openQuiz}
                    className="mt-2.5 min-h-10 w-full rounded-pill px-4 text-xs font-bold text-white transition-opacity hover:opacity-90"
                    style={{ background: 'var(--atlas-accent)' }}
                  >
                    {chapterQuizDone === 0
                      ? 'Start map quiz'
                      : chapterQuizDone === quizItems.length
                        ? 'Retake map quiz'
                        : 'Continue map quiz'}
                  </button>
                  <p className="mt-1.5 text-[11px] text-muted">
                    Mix of click-on-map pins &amp; concept MCQs.
                  </p>
                </div>
              )}

              <div className="border-t border-hairline pt-3">
                <Link
                  className="inline-flex min-h-10 items-center text-xs font-bold text-link underline"
                  to={`/library/topics/${chapter.id.includes('mizoram') ? 'mizoram-gk' : chapter.subject}`}
                >
                  Practise {chapter.id.includes('mizoram') ? 'Mizoram GK' : chapter.subject} bank questions →
                </Link>
              </div>
            </div>
          )}

          {/* TAB 2: LAYERS & PLACES */}
          {tab === 'layers' && (
            <div className="mt-4 space-y-5">
              <div>
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-mono text-[11px] font-bold uppercase tracking-wider text-muted">
                    Chapter Layers · {active.length}/{chapter.layers.length}
                  </h3>
                  <div className="flex gap-2 text-xs">
                    <button
                      type="button"
                      className="font-semibold text-link underline"
                      onClick={() => setActive(chapter.layers.map((l) => l.id))}
                    >
                      All
                    </button>
                    <button
                      type="button"
                      className="font-semibold text-secondary underline"
                      onClick={() => setActive(defaults())}
                    >
                      Default
                    </button>
                  </div>
                </div>

                <div className="mt-3 max-h-[300px] space-y-2.5 overflow-y-auto pr-1">
                  {chapter.layers.map((layer) => {
                    const isOn = active.includes(layer.id)
                    const swatch =
                      layer.kind === 'vector' ? layer.style?.color || '#176f72' : undefined
                    return (
                      <div key={layer.id} className="flex items-start gap-2.5 text-sm">
                        <button
                          type="button"
                          className="atlas-switch mt-0.5"
                          aria-pressed={isOn}
                          aria-label={`Toggle ${layer.name}`}
                          onClick={() =>
                            setActive((ids) =>
                              ids.includes(layer.id)
                                ? ids.filter((id) => id !== layer.id)
                                : [...ids, layer.id]
                            )
                          }
                        >
                          <span className="atlas-switch-knob" />
                        </button>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 text-xs font-semibold text-ink">
                            {swatch && (
                              <span
                                aria-hidden="true"
                                className="inline-block h-2.5 w-2.5 shrink-0 rounded-full"
                                style={{ backgroundColor: swatch }}
                              />
                            )}
                            <span>{layer.name}</span>
                          </div>
                          {layer.description && (
                            <p className="mt-0.5 text-[11px] leading-relaxed text-secondary">
                              {layer.description}
                            </p>
                          )}
                        </div>
                      </div>
                    )
                  })}
                </div>
              </div>

              {/* Reference Administrative Layers */}
              <div className="border-t border-hairline pt-4">
                <h3 className="font-mono text-[11px] font-bold uppercase tracking-wider text-muted">
                  Reference Overlays
                </h3>
                <div className="mt-2.5 space-y-2.5">
                  {ALL_BASE_LAYERS.map((layer) => {
                    const isOn = activeBaseIds.includes(layer.id)
                    return (
                      <div key={layer.id} className="flex items-start gap-2.5">
                        <button
                          type="button"
                          className="atlas-switch mt-0.5"
                          aria-pressed={isOn}
                          aria-label={`Toggle ${layer.name}`}
                          onClick={() =>
                            setActiveBaseIds((ids) =>
                              ids.includes(layer.id)
                                ? ids.filter((id) => id !== layer.id)
                                : [...ids, layer.id]
                            )
                          }
                        >
                          <span className="atlas-switch-knob" />
                        </button>
                        <div className="min-w-0 flex-1">
                          <div className="text-xs font-semibold text-ink">{layer.name}</div>
                          {layer.description && (
                            <p className="text-[11px] text-secondary">{layer.description}</p>
                          )}
                        </div>
                      </div>
                    )
                  })}
                </div>
              </div>

              {/* Places & Features Quick-Finder */}
              <div className="border-t border-hairline pt-4">
                <h3 className="font-mono text-[11px] font-bold uppercase tracking-wider text-muted">
                  Places &amp; Features · {features.length}
                </h3>
                <input
                  type="search"
                  aria-label="Find a map feature"
                  placeholder="Jump to a river, pass, peak or city…"
                  value={featureQuery}
                  onChange={(e) => setFeatureQuery(e.target.value)}
                  className={`${control} mt-2`}
                />
                {filteredFeatures.length === 0 ? (
                  <p className="py-3 text-xs text-secondary">
                    No matching features in the visible layers.
                  </p>
                ) : (
                  <ul className="mt-2 max-h-56 space-y-0.5 overflow-auto pr-1">
                    {filteredFeatures.map((item) => (
                      <li key={item.id}>
                        <button
                          type="button"
                          className="flex min-h-9 w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs hover:bg-canvas"
                          onClick={() => setFocus(item.feature)}
                        >
                          <span
                            aria-hidden="true"
                            className="h-2 w-2 shrink-0 rounded-full"
                            style={{ backgroundColor: item.color }}
                          />
                          <span className="truncate font-medium text-ink">{item.label}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          )}

          {/* TAB 3: INTERACTIVE MAP QUIZ */}
          {tab === 'quiz' && !draft && (
            <div className="mt-4">
              <AtlasQuiz
                key={quizKey}
                chapter={chapter}
                mapClick={quizMapClick}
                onClearClick={() => setQuizMapClick(null)}
                onAnswerState={setQuizOverlay}
                onExit={exitQuiz}
              />
            </div>
          )}
        </aside>
      </div>

      {/* Finna Provenance, Chronicle Links, Real Bank Questions & Authored Drills */}
      <AtlasSources chapter={chapter} />
      {!draft && <AtlasChronicleLinks chapterId={chapter.id} eventId={event?.id} />}
      {!draft && <AtlasQuestions key={chapter.id} chapter={chapter} initialLayer={requestedLayer} />}
      {!draft && <AtlasDrills chapter={chapter} layers={active} />}
    </section>
  )
}
