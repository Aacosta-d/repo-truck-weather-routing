import type { CanvasSource, Map } from 'maplibre-gl'
import type { Corridor, Position } from '../api/types'
import { buildGrid, corridorBounds, mercatorY, renderHour, type Grid } from './heatmap'

const ID = 'heatmap'
const MAX_SIDE = 256

/** Draws the corridor forecast under the routes, outside React's render cycle. */
export class HeatmapLayer {
  private readonly canvas = document.createElement('canvas')
  private readonly context: CanvasRenderingContext2D
  private readonly image: ImageData
  private readonly grid: Grid
  private frame = 0

  constructor(
    private readonly map: Map,
    private readonly corridor: Corridor,
    paths: Position[][],
    beforeLayer: string,
  ) {
    const bounds = corridorBounds(paths)
    const wide = bounds.east - bounds.west
    const tall = mercatorY(bounds.north) - mercatorY(bounds.south)
    const scale = MAX_SIDE / Math.max(wide, tall)
    this.canvas.width = Math.max(1, Math.round(wide * scale))
    this.canvas.height = Math.max(1, Math.round(tall * scale))

    // Keep pixels in main memory: MapLibre reads them back on every change.
    const context = this.canvas.getContext('2d', { willReadFrequently: true })
    if (!context) throw new Error('Canvas is unavailable')
    this.context = context
    this.image = context.createImageData(this.canvas.width, this.canvas.height)
    this.grid = buildGrid(corridor, paths, this.canvas.width, this.canvas.height, bounds)
    this.draw(0)

    const { west, east, south, north } = bounds
    map.addSource(ID, {
      type: 'canvas',
      canvas: this.canvas,
      animate: false,
      coordinates: [
        [west, north],
        [east, north],
        [east, south],
        [west, south],
      ],
    })
    map.addLayer(
      { id: ID, type: 'raster', source: ID, paint: { 'raster-fade-duration': 0 } },
      beforeLayer,
    )
  }

  /** Show an hour on the next frame. Only the last call in a frame is drawn. */
  showHour(hour: number) {
    cancelAnimationFrame(this.frame)
    this.frame = requestAnimationFrame(() => {
      this.draw(hour)
      // MapLibre copies a static canvas only while it is "playing".
      const source = this.map.getSource<CanvasSource>(ID)
      source?.play()
      source?.pause()
    })
  }

  remove() {
    cancelAnimationFrame(this.frame)
    if (this.map.getLayer(ID)) this.map.removeLayer(ID)
    if (this.map.getSource(ID)) this.map.removeSource(ID)
  }

  private draw(hour: number) {
    renderHour(this.grid, this.corridor.cells, hour, this.image.data)
    this.context.putImageData(this.image, 0, 0)
  }
}
