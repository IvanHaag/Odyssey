/**
 * Routing on water, for boat legs: the water of the map's own vector tiles (OpenFreeMap, OpenMapTiles schema:
 * sea, lakes and the areas of wide rivers) is drawn onto a grid, and the boat goes from the bank nearest one
 * place to the bank nearest the other through the water that joins them, down the middle of channels.
 * Pure TypeScript, no DOM: it runs in the browser and in Node.
 */
import { VectorTile } from '@mapbox/vector-tile'
import { PbfReader } from 'pbf'

export type LngLat = [number, number]

const TILEJSON = 'https://tiles.openfreemap.org/planet'
/** Largest grid side, in cells (memory and time grow with its square). */
const MAX_GRID = 2048
/** Most tiles fetched for one leg. */
const MAX_TILES = 48
/** Most detailed tile zoom used (higher zooms carry no more water detail worth the download). */
const MAX_TILE_ZOOM = 10
/** How far from a place the water may start, in km. */
const REACH_KM = 40
/** Wiggle of the course: wavelength in km, and the most it strays from the middle, as a share of the room. */
const MEANDER_KM = 22
const MEANDER_ROOM = 0.3
/** Largest sideways push, as a share of the wavelength. */
const MEANDER_AMP = 0.06

// Web Mercator in world units (0..1).
const mx = (lng: number) => (lng + 180) / 360
const my = (lat: number) => (1 - Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) / Math.PI) / 2
const lngOf = (x: number) => x * 360 - 180
const latOf = (y: number) => (360 / Math.PI) * Math.atan(Math.exp(Math.PI * (1 - 2 * y))) - 90

/** Metres per world unit at a latitude. */
const metresPerUnit = (lat: number) => 40075016 * Math.cos((lat * Math.PI) / 180)

type Grid = {
  w: number
  h: number
  /** World coordinates of the grid's top-left corner, and world units per cell. */
  x0: number
  y0: number
  cell: number
  water: Uint8Array
}

let tileTemplate: Promise<string> | null = null
async function tileUrl(z: number, x: number, y: number) {
  tileTemplate ??= fetch(TILEJSON)
    .then((r) => r.json() as Promise<{ tiles: string[] }>)
    .then((j) => j.tiles[0])
  const t = await tileTemplate
  return t.replace('{z}', String(z)).replace('{x}', String(x)).replace('{y}', String(y))
}

/** Fill a polygon (all its rings, even-odd: islands stay land) into the grid, given in grid cells. */
function fillPolygon(g: Grid, rings: { x: number; y: number }[][]) {
  let minY = Infinity
  let maxY = -Infinity
  for (const r of rings) for (const p of r) {
    if (p.y < minY) minY = p.y
    if (p.y > maxY) maxY = p.y
  }
  const y0 = Math.max(0, Math.ceil(minY - 0.5))
  const y1 = Math.min(g.h - 1, Math.floor(maxY - 0.5))
  const xs: number[] = []
  for (let y = y0; y <= y1; y++) {
    const cy = y + 0.5
    xs.length = 0
    for (const r of rings) {
      for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
        const a = r[i]
        const b = r[j]
        if (a.y > cy !== b.y > cy) xs.push(a.x + ((cy - a.y) / (b.y - a.y)) * (b.x - a.x))
      }
    }
    xs.sort((p, q) => p - q)
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const from = Math.max(0, Math.ceil(xs[k] - 0.5))
      const to = Math.min(g.w - 1, Math.floor(xs[k + 1] - 0.5))
      // (A span off the grid must be skipped: a negative end means "from the end" to fill().)
      if (to >= from) g.water.fill(1, y * g.w + from, y * g.w + to + 1)
    }
  }
}

/** The water of an area (world coordinates) on a grid, from the map tiles. */
async function waterGrid(wx0: number, wy0: number, wx1: number, wy1: number): Promise<Grid> {
  const span = Math.max(wx1 - wx0, wy1 - wy0)
  // Cell size: as fine as MAX_GRID allows. Tile zoom: as detailed as MAX_TILES allows.
  const cell = span / MAX_GRID
  let tz = MAX_TILE_ZOOM
  while (tz > 2 && (Math.floor(wx1 * 2 ** tz) - Math.floor(wx0 * 2 ** tz) + 1) * (Math.floor(wy1 * 2 ** tz) - Math.floor(wy0 * 2 ** tz) + 1) > MAX_TILES) tz--
  const g: Grid = {
    w: Math.ceil((wx1 - wx0) / cell),
    h: Math.ceil((wy1 - wy0) / cell),
    x0: wx0,
    y0: wy0,
    cell,
    water: new Uint8Array(0),
  }
  g.water = new Uint8Array(g.w * g.h)
  const n = 2 ** tz
  const jobs: Promise<void>[] = []
  for (let tx = Math.floor(wx0 * n); tx <= Math.floor(wx1 * n); tx++) {
    for (let ty = Math.floor(wy0 * n); ty <= Math.floor(wy1 * n); ty++) {
      jobs.push(
        (async () => {
          const res = await fetch(await tileUrl(tz, ((tx % n) + n) % n, ty))
          if (!res.ok) return
          const layer = new VectorTile(new PbfReader(new Uint8Array(await res.arrayBuffer()))).layers.water
          if (!layer) return
          const scale = 1 / n / layer.extent / cell
          for (let i = 0; i < layer.length; i++) {
            const f = layer.feature(i)
            if (f.type !== 3) continue
            const rings = f.loadGeometry().map((r) => r.map((p) => ({ x: (tx / n - wx0) / cell + p.x * scale, y: (ty / n - wy0) / cell + p.y * scale })))
            fillPolygon(g, rings)
          }
        })(),
      )
    }
  }
  await Promise.all(jobs)
  return g
}

/** Connected bodies of water (8 neighbours); 0 = land. */
function label(g: Grid) {
  const lab = new Int32Array(g.w * g.h)
  const stack = new Int32Array(g.w * g.h)
  let next = 0
  for (let s = 0; s < lab.length; s++) {
    if (!g.water[s] || lab[s]) continue
    next++
    let top = 0
    stack[top++] = s
    lab[s] = next
    while (top) {
      const i = stack[--top]
      const x = i % g.w
      const y = (i - x) / g.w
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx
        const ny = y + dy
        if (nx < 0 || ny < 0 || nx >= g.w || ny >= g.h) continue
        const j = ny * g.w + nx
        if (g.water[j] && !lab[j]) {
          lab[j] = next
          stack[top++] = j
        }
      }
    }
  }
  return lab
}

/** Distance from each water cell to the nearest land, in cells (chamfer 3-4, approximate). */
function shoreDistance(g: Grid) {
  const { w, h } = g
  const d = new Float32Array(w * h)
  const INF = 1e9
  for (let i = 0; i < d.length; i++) d[i] = g.water[i] ? INF : 0
  const at = (x: number, y: number) => (x < 0 || y < 0 || x >= w || y >= h ? 0 : d[y * w + x])
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x
    if (!d[i]) continue
    d[i] = Math.min(d[i], at(x - 1, y) + 1, at(x, y - 1) + 1, at(x - 1, y - 1) + 1.4142, at(x + 1, y - 1) + 1.4142)
  }
  for (let y = h - 1; y >= 0; y--) for (let x = w - 1; x >= 0; x--) {
    const i = y * w + x
    if (!d[i]) continue
    d[i] = Math.min(d[i], at(x + 1, y) + 1, at(x, y + 1) + 1, at(x + 1, y + 1) + 1.4142, at(x - 1, y + 1) + 1.4142)
  }
  return d
}

/** Per body of water, its cell nearest to (px, py) within `radius` cells. */
function nearestByBody(g: Grid, lab: Int32Array, px: number, py: number, radius: number) {
  const best = new Map<number, { i: number; d: number }>()
  const r = Math.ceil(radius)
  for (let y = Math.max(0, Math.floor(py - r)); y <= Math.min(g.h - 1, Math.ceil(py + r)); y++) {
    for (let x = Math.max(0, Math.floor(px - r)); x <= Math.min(g.w - 1, Math.ceil(px + r)); x++) {
      const i = y * g.w + x
      const l = lab[i]
      if (!l) continue
      const d = Math.hypot(x + 0.5 - px, y + 0.5 - py)
      if (d > radius) continue
      const b = best.get(l)
      if (!b || d < b.d) best.set(l, { i, d })
    }
  }
  return best
}

/** Binary heap of cell indexes keyed by a float. */
class Heap {
  private keys: Float64Array
  private items: Int32Array
  size = 0
  constructor(cap: number) {
    this.keys = new Float64Array(cap)
    this.items = new Int32Array(cap)
  }
  push(item: number, key: number) {
    if (this.size === this.keys.length) {
      const k = new Float64Array(this.size * 2)
      const it = new Int32Array(this.size * 2)
      k.set(this.keys)
      it.set(this.items)
      this.keys = k
      this.items = it
    }
    let i = this.size++
    while (i > 0) {
      const p = (i - 1) >> 1
      if (this.keys[p] <= key) break
      this.keys[i] = this.keys[p]
      this.items[i] = this.items[p]
      i = p
    }
    this.keys[i] = key
    this.items[i] = item
  }
  pop() {
    const top = this.items[0]
    const key = this.keys[--this.size]
    const item = this.items[this.size]
    let i = 0
    for (;;) {
      let c = 2 * i + 1
      if (c >= this.size) break
      if (c + 1 < this.size && this.keys[c + 1] < this.keys[c]) c++
      if (this.keys[c] >= key) break
      this.keys[i] = this.keys[c]
      this.items[i] = this.items[c]
      i = c
    }
    this.keys[i] = key
    this.items[i] = item
    return top
  }
}

/** Cheapest way through the water from cell a to cell b; stepping near a bank costs more, so it keeps to the middle. */
function astar(g: Grid, dist: Float32Array, a: number, b: number): number[] | null {
  const { w } = g
  const cost = new Float32Array(g.w * g.h).fill(Infinity)
  const from = new Int32Array(g.w * g.h).fill(-1)
  const done = new Uint8Array(g.w * g.h)
  const bx = b % w
  const by = (b - bx) / w
  const heap = new Heap(1 << 16)
  cost[a] = 0
  heap.push(a, 0)
  while (heap.size) {
    const i = heap.pop()
    if (i === b) break
    if (done[i]) continue
    done[i] = 1
    const x = i % w
    const y = (i - x) / w
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      if (!dx && !dy) continue
      const nx = x + dx
      const ny = y + dy
      if (nx < 0 || ny < 0 || nx >= w || ny >= g.h) continue
      const j = ny * w + nx
      if (!g.water[j] || done[j]) continue
      const c = cost[i] + (dx && dy ? Math.SQRT2 : 1) * (1 + 4 / (1 + dist[j]))
      if (c < cost[j]) {
        cost[j] = c
        from[j] = i
        heap.push(j, c + Math.hypot(nx - bx, ny - by))
      }
    }
  }
  if (from[b] === -1 && a !== b) return null
  const path: number[] = []
  for (let i = b; i !== -1; i = from[i]) path.push(i)
  return path.reverse()
}

/**
 * Shortcuts across open water: from each point, jump to the furthest later point that can be reached in a
 * straight line keeping clear of the banks (half the room at the ends, at most 4 cells). The grid search moves
 * in 8 directions only; this turns its staircases into straight courses, while narrow channels keep their bends.
 */
function pull(g: Grid, dist: Float32Array, pts: number[][]): number[][] {
  const at = (x: number, y: number) => dist[Math.floor(y) * g.w + Math.floor(x)]
  const clear = (a: number[], b: number[]) => {
    const need = Math.max(0.9, Math.min(4, 0.5 * Math.min(at(a[0], a[1]), at(b[0], b[1]))))
    const n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]))
    for (let k = 1; k < n; k++) if (at(a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n) < need) return false
    return true
  }
  const out = [pts[0]]
  let i = 0
  while (i < pts.length - 1) {
    let best = i + 1
    let misses = 0
    for (let j = i + 2; j < pts.length && misses < 40; j++) {
      if (clear(pts[i], pts[j])) {
        best = j
        misses = 0
      } else misses++
    }
    out.push(pts[best])
    i = best
  }
  return out
}

/** Douglas-Peucker on grid points. */
function simplify(pts: number[][], tol: number): number[][] {
  if (pts.length < 3) return pts
  const keep = new Uint8Array(pts.length)
  keep[0] = keep[pts.length - 1] = 1
  const stack: [number, number][] = [[0, pts.length - 1]]
  while (stack.length) {
    const [s, e] = stack.pop()!
    const [ax, ay] = pts[s]
    const [bx, by] = pts[e]
    const len = Math.hypot(bx - ax, by - ay) || 1
    let far = -1
    let farD = tol
    for (let i = s + 1; i < e; i++) {
      const d = Math.abs((bx - ax) * (ay - pts[i][1]) - (ax - pts[i][0]) * (by - ay)) / len
      if (d > farD) [far, farD] = [i, d]
    }
    if (far > 0) {
      keep[far] = 1
      stack.push([s, far], [far, e])
    }
  }
  return pts.filter((_, i) => keep[i])
}

/** Corner rounding (Chaikin), ends kept. */
function chaikin(c: number[][], rounds: number) {
  let out = c
  for (let r = 0; r < rounds && out.length > 2; r++) {
    const next = [out[0]]
    for (let i = 0; i < out.length - 1; i++) {
      const [a, b] = [out[i], out[i + 1]]
      next.push([0.75 * a[0] + 0.25 * b[0], 0.75 * a[1] + 0.25 * b[1]], [0.25 * a[0] + 0.75 * b[0], 0.25 * a[1] + 0.75 * b[1]])
    }
    next.push(out[out.length - 1])
    out = next
  }
  return out
}

/**
 * A gentle snake along the course: points every few cells pushed sideways along a sine, never further than a
 * share of the room to the nearest bank, so it stays on the water and dies out in narrow channels.
 */
function meander(g: Grid, dist: Float32Array, pts: number[][], wavelength: number): number[][] {
  const step = Math.max(1, wavelength / 16)
  const dense: number[][] = [pts[0]]
  for (let i = 1; i < pts.length; i++) {
    const [ax, ay] = pts[i - 1]
    const [bx, by] = pts[i]
    const n = Math.max(1, Math.round(Math.hypot(bx - ax, by - ay) / step))
    for (let k = 1; k <= n; k++) dense.push([ax + ((bx - ax) * k) / n, ay + ((by - ay) * k) / n])
  }
  const room = (x: number, y: number) => {
    const xi = Math.min(g.w - 1, Math.max(0, Math.floor(x)))
    const yi = Math.min(g.h - 1, Math.max(0, Math.floor(y)))
    return g.water[yi * g.w + xi] ? dist[yi * g.w + xi] : 0
  }
  let s = 0
  const total = dense.reduce((sum, p, i) => (i ? sum + Math.hypot(p[0] - dense[i - 1][0], p[1] - dense[i - 1][1]) : 0), 0)
  return dense.map((p, i) => {
    if (i) s += Math.hypot(p[0] - dense[i - 1][0], p[1] - dense[i - 1][1])
    if (i === 0 || i === dense.length - 1) return p
    const q = dense[i + 1]
    const o = dense[i - 1]
    const tx = q[0] - o[0]
    const ty = q[1] - o[1]
    const tl = Math.hypot(tx, ty) || 1
    // Fade in and out at the ends, so the course leaves and reaches the banks cleanly.
    const fade = Math.min(1, s / wavelength, (total - s) / wavelength)
    const amp = Math.min(MEANDER_ROOM * room(p[0], p[1]), wavelength * MEANDER_AMP) * fade
    // Two waves out of step, so the snake isn't a regular sine.
    const u = (2 * Math.PI * s) / wavelength
    const off = amp * (0.75 * Math.sin(u) + 0.35 * Math.sin(u * 2.7 + 1.3))
    const x = p[0] - (ty / tl) * off
    const y = p[1] + (tx / tl) * off
    // Never onto land: keep the point if the push would leave the water.
    return room(x, y) > 0 ? [x, y] : p
  })
}

export type WaterRoute = {
  /** The course on the water, [lng, lat], from the bank near `from` to the bank near `to`. */
  coordinates: number[][]
  /** Where the boat leaves and lands (on the water, next to the bank). */
  start: LngLat
  end: LngLat
}

/** A boat's course between two places, through the water that joins them; null when no water does. */
export async function waterRoute(from: LngLat, to: LngLat): Promise<WaterRoute | null> {
  const ax = mx(from[0])
  const ay = my(from[1])
  let bx = mx(to[0])
  const by = my(to[1])
  if (bx - ax > 0.5) bx -= 1
  else if (ax - bx > 0.5) bx += 1
  const lat = (from[1] + to[1]) / 2
  const reach = (REACH_KM * 1000) / metresPerUnit(lat)
  // The area: both places, room to reach the water, and some sea around for a coast in between.
  const span = Math.max(Math.abs(bx - ax), Math.abs(by - ay))
  const pad = Math.max(reach, span * 0.25)
  const g = await waterGrid(Math.min(ax, bx) - pad, Math.min(ay, by) - pad, Math.max(ax, bx) + pad, Math.max(ay, by) + pad)

  const lab = label(g)
  const pa = [(ax - g.x0) / g.cell, (ay - g.y0) / g.cell] as const
  const pb = [(bx - g.x0) / g.cell, (by - g.y0) / g.cell] as const
  const nearA = nearestByBody(g, lab, pa[0], pa[1], reach / g.cell)
  const nearB = nearestByBody(g, lab, pb[0], pb[1], reach / g.cell)
  let pick: { a: number; b: number; d: number } | null = null
  for (const [body, a] of nearA) {
    const b = nearB.get(body)
    if (b && (!pick || a.d + b.d < pick.d)) pick = { a: a.i, b: b.i, d: a.d + b.d }
  }
  if (!pick) return null

  const dist = shoreDistance(g)
  const cells = astar(g, dist, pick.a, pick.b)
  if (!cells) return null
  const grid = cells.map((i) => [(i % g.w) + 0.5, Math.floor(i / g.w) + 0.5])
  const wavelength = (MEANDER_KM * 1000) / metresPerUnit(lat) / g.cell
  const course = chaikin(meander(g, dist, pull(g, dist, simplify(grid, 1)), wavelength), 3)
  const toLngLat = ([x, y]: number[]): LngLat => [lngOf(g.x0 + x * g.cell), latOf(g.y0 + y * g.cell)]
  const coordinates = course.map(toLngLat)
  return { coordinates, start: coordinates[0] as LngLat, end: coordinates[coordinates.length - 1] as LngLat }
}
