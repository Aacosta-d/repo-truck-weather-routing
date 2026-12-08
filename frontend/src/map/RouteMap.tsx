import type { FeatureCollection } from 'geojson'
import {
  LngLatBounds,
  Map,
  Marker,
  NavigationControl,
  Popup,
  type ExpressionSpecification,
  type GeoJSONSource,
} from 'maplibre-gl'
import 'maplibre-gl/dist/maplibre-gl.css'
import { useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react'
import { RISKS, type Checkpoint, type Corridor, type Position, type Route } from '../api/types'
import { formatTime, formatWeather } from '../format'
import { riskColor, riskLabel } from '../risk'
import { segmentLines } from '../trip/segments'
import { HeatmapLayer } from './HeatmapLayer'
import { labelPositions } from './labels'

export interface RouteMapHandle {
  showHour: (hour: number) => void
}

interface Props {
  ref: Ref<RouteMapHandle>
  routes: Route[]
  selectedId: string | null
  corridor: Corridor | null
  onSelect: (id: string) => void
}

const WEATHER_CREDIT = '<a href="https://open-meteo.com/">Weather data by Open-Meteo.com</a>'
const STYLE_URL = 'https://tiles.openfreemap.org/styles/positron'
const UNITED_STATES = new LngLatBounds([-125, 24.5], [-66.5, 49.5])
const CASING = '#0b3b47'

const colorByRisk = [
  'match',
  ['get', 'risk'],
  ...RISKS.flatMap((risk) => [risk, riskColor[risk]]),
  '#888888',
] as unknown as ExpressionSpecification

const whenSelected = (selected: number, other: number): ExpressionSpecification => [
  'case',
  ['boolean', ['get', 'selected'], false],
  selected,
  other,
]

/** Smaller dots when zoomed out, so a long route does not become a string of beads. */
const radiusByZoom: ExpressionSpecification = [
  'interpolate',
  ['linear'],
  ['zoom'],
  4,
  whenSelected(3, 1.5),
  8,
  whenSelected(6.5, 4),
]

export default function RouteMap({ ref, routes, selectedId, corridor, onSelect }: Props) {
  const container = useRef<HTMLDivElement>(null)
  const heatmap = useRef<HeatmapLayer | null>(null)
  const popupRef = useRef<Popup | null>(null)
  const popupRoute = useRef<string | null>(null)
  const hour = useRef(0)
  const [map, setMap] = useState<Map | null>(null)
  const [failed, setFailed] = useState(false)

  useImperativeHandle(ref, () => ({
    showHour(next) {
      hour.current = next
      heatmap.current?.showHour(next)
    },
  }))

  useEffect(() => {
    if (!container.current) return
    const created = new Map({
      container: container.current,
      style: STYLE_URL,
      bounds: UNITED_STATES,
      attributionControl: { compact: true, customAttribution: WEATHER_CREDIT },
      dragRotate: false,
      pitchWithRotate: false,
    })
    created.touchZoomRotate.disableRotation()
    created.addControl(new NavigationControl({ showCompass: false }), 'top-right')
    let ready = false
    created.once('style.load', () => {
      ready = true
      addRouteLayers(created)
      setMap(created)
    })
    // Later errors are single missing tiles, which the map tolerates.
    created.on('error', () => setFailed(!ready))
    return () => created.remove()
  }, [])

  useEffect(() => {
    if (!map) return
    map.getSource<GeoJSONSource>('routes')?.setData(routeLines(routes, selectedId))
    map.getSource<GeoJSONSource>('checkpoints')?.setData(checkpointPoints(routes, selectedId))
  }, [map, routes, selectedId])

  useEffect(() => {
    if (!map || routes.length === 0) return
    const bounds = new LngLatBounds()
    for (const route of routes) for (const position of route.geometry) bounds.extend(position)
    map.fitBounds(bounds, { padding: 56, duration: 600 })

    const popup = new Popup({ maxWidth: '260px', closeOnClick: false })
    popupRef.current = popup
    return () => {
      popup.remove()
    }
  }, [map, routes])

  useEffect(() => {
    if (!map) return
    const click = map.on('click', (event) => {
      popupRef.current?.remove()
      const hits = map.queryRenderedFeatures(event.point, { layers: ['checkpoints', 'route-hit'] })
      const onCheckpoint = hits.filter((hit) => hit.layer.id === 'checkpoints')
      // Where routes share a road, stay on the selected one.
      const candidates = onCheckpoint.length ? onCheckpoint : hits
      const hit = candidates.find(({ properties }) => properties.selected) ?? candidates[0]
      const route = routes.find(({ id }) => id === hit?.properties.route)
      if (!hit || !route) return
      onSelect(route.id)
      const point = onCheckpoint.length ? route.checkpoints[hit.properties.index] : undefined
      if (!point) return
      popupRoute.current = route.id
      popupRef.current
        ?.setLngLat([point.lon, point.lat])
        .setDOMContent(popupContent(route.id, point))
        .addTo(map)
    })
    return () => click.unsubscribe()
  }, [map, routes, onSelect])

  useEffect(() => {
    if (popupRoute.current !== selectedId) popupRef.current?.remove()
  }, [selectedId])

  useEffect(() => {
    if (!map) return
    const markers = labelPositions(routes).map(({ id, position }) => {
      const element = document.createElement('button')
      element.type = 'button'
      element.className = id === selectedId ? 'route-label selected' : 'route-label'
      element.textContent = id
      element.addEventListener('click', (event) => {
        event.stopPropagation()
        onSelect(id)
      })
      const marker = new Marker({ element, anchor: 'bottom', offset: [0, -10] })
        .setLngLat(position)
        .addTo(map)
      // MapLibre names every marker "Map marker", so set the name afterwards.
      element.setAttribute('aria-label', `Show route ${id}`)
      return marker
    })
    return () => markers.forEach((marker) => marker.remove())
  }, [map, routes, selectedId, onSelect])

  useEffect(() => {
    if (!map || !corridor?.cells.length) return
    const paths = routes.map(({ checkpoints }) =>
      checkpoints.map(({ lon, lat }): Position => [lon, lat]),
    )
    const layer = new HeatmapLayer(map, corridor, paths, 'route-casing')
    layer.showHour(hour.current)
    heatmap.current = layer
    return () => {
      layer.remove()
      heatmap.current = null
    }
  }, [map, routes, corridor])

  // Rendering the error lets the boundary around the map replace it with a message.
  if (failed) throw new Error('The map style could not load')
  return <div ref={container} className="map" role="region" aria-label="Route map" />
}

function addRouteLayers(map: Map) {
  const empty: FeatureCollection = { type: 'FeatureCollection', features: [] }
  const layout = { 'line-cap': 'round', 'line-join': 'round' } as const
  const sortKey = whenSelected(1, 0)
  map.addSource('routes', { type: 'geojson', data: empty })
  map.addSource('checkpoints', { type: 'geojson', data: empty })
  map.addLayer({
    id: 'route-casing',
    type: 'line',
    source: 'routes',
    layout: { ...layout, 'line-sort-key': sortKey },
    paint: {
      'line-color': CASING,
      'line-width': whenSelected(8, 4.5),
      'line-opacity': whenSelected(1, 0.45),
    },
  })
  map.addLayer({
    id: 'route-risk',
    type: 'line',
    source: 'routes',
    layout: { ...layout, 'line-sort-key': sortKey },
    paint: { 'line-color': colorByRisk, 'line-width': whenSelected(5, 3) },
  })
  map.addLayer({
    id: 'route-hit',
    type: 'line',
    source: 'routes',
    paint: { 'line-width': 20, 'line-opacity': 0 },
  })
  map.addLayer({
    id: 'checkpoints',
    type: 'circle',
    source: 'checkpoints',
    layout: { 'circle-sort-key': sortKey },
    paint: {
      'circle-color': colorByRisk,
      'circle-radius': radiusByZoom,
      'circle-stroke-color': '#ffffff',
      'circle-stroke-width': whenSelected(1.5, 0.75),
    },
  })
  for (const layer of ['route-hit', 'checkpoints']) {
    map.on('mouseenter', layer, () => (map.getCanvas().style.cursor = 'pointer'))
    map.on('mouseleave', layer, () => (map.getCanvas().style.cursor = ''))
  }
}

function routeLines(routes: Route[], selectedId: string | null): FeatureCollection {
  return {
    type: 'FeatureCollection',
    features: routes.flatMap((route) =>
      segmentLines(route).map(({ risk, positions }) => ({
        type: 'Feature' as const,
        properties: { route: route.id, risk, selected: route.id === selectedId },
        geometry: { type: 'LineString' as const, coordinates: positions },
      })),
    ),
  }
}

function checkpointPoints(routes: Route[], selectedId: string | null): FeatureCollection {
  return {
    type: 'FeatureCollection',
    features: routes.flatMap((route) =>
      route.checkpoints.map(({ lon, lat, risk }, index) => ({
        type: 'Feature' as const,
        properties: { route: route.id, index, risk, selected: route.id === selectedId },
        geometry: { type: 'Point' as const, coordinates: [lon, lat] },
      })),
    ),
  }
}

function popupContent(routeId: string, point: Checkpoint) {
  const weather = formatWeather(point)
  const content = document.createElement('div')
  const title = document.createElement('strong')
  title.textContent = `Route ${routeId}, mile ${Math.round(point.mile)}`
  const details = document.createElement('dl')
  const cause = point.cause ? ` (${point.cause})` : ''
  for (const [term, value] of [
    ['ETA', formatTime(point.eta_utc, point.timezone)],
    ['Risk', `${riskLabel[point.risk]}${cause}`],
    ['Wind', weather.wind],
    ['Rain', weather.rain],
    ['Snow', weather.snow],
  ] as const) {
    const dt = document.createElement('dt')
    const dd = document.createElement('dd')
    dt.textContent = term
    dd.textContent = value
    details.append(dt, dd)
  }
  content.append(title, details)
  return content
}
