import { useSyncExternalStore } from 'react'
import { REPLAY_SPEEDS } from './replay'

/**
 * Replay tuning, kept on this device (localStorage). Changes apply straight away, also to a replay that is
 * already playing, so values can be tried quickly. Once the family settles on limits, the ranges below can be
 * narrowed and these stay as the user's own preferences.
 */
export type ReplaySettings = {
  /** Top speed on the main route, in km per second of replay. */
  kmPerSecond: number
  /** Top speed on day trips, in km per second of replay. */
  dayTripKmPerSecond: number
  /** Speed each leg on land starts and ends at, in km per second. */
  startKmPerSecond: number
  /** Seconds to reach the top speed after a stop, and to slow down before the next one. */
  rampSeconds: number
  /** A flight speeds up to this multiple of the speed halfway, and slows down again for landing. */
  planePeak: number
  /** Zoom at the start and end of each day's drive (closer if the whole day already fits closer). */
  closeZoom: number
  /** How far the camera pulls back mid-drive: 0 stays close, 1 frames the whole day, more goes further out. */
  zoomOut: number
  /** The camera never zooms out further than this, however long the day is (0 = no limit). */
  minZoom: number
}

export const REPLAY_DEFAULTS: ReplaySettings = {
  kmPerSecond: REPLAY_SPEEDS.main,
  dayTripKmPerSecond: REPLAY_SPEEDS.day,
  startKmPerSecond: REPLAY_SPEEDS.start,
  rampSeconds: REPLAY_SPEEDS.rampSeconds,
  planePeak: REPLAY_SPEEDS.planePeak,
  closeZoom: 11,
  zoomOut: 1,
  minZoom: 0,
}

/** Allowed ranges (the settings sliders use them; stored values are clamped to them). */
export const REPLAY_LIMITS: Record<keyof ReplaySettings, { min: number; max: number; step: number }> = {
  kmPerSecond: { min: 5, max: 500, step: 5 },
  dayTripKmPerSecond: { min: 5, max: 500, step: 5 },
  startKmPerSecond: { min: 1, max: 50, step: 1 },
  rampSeconds: { min: 0, max: 8, step: 0.5 },
  planePeak: { min: 1, max: 5, step: 0.25 },
  closeZoom: { min: 5, max: 15, step: 0.5 },
  zoomOut: { min: 0, max: 1.5, step: 0.05 },
  minZoom: { min: 0, max: 12, step: 0.5 },
}

const KEY = 'odyssey-replay'
const listeners = new Set<() => void>()

const clamp = (k: keyof ReplaySettings, v: unknown) => {
  const { min, max } = REPLAY_LIMITS[k]
  const n = typeof v === 'number' && Number.isFinite(v) ? v : REPLAY_DEFAULTS[k]
  return Math.min(max, Math.max(min, n))
}

function read(): ReplaySettings {
  let stored: Partial<Record<keyof ReplaySettings, unknown>> = {}
  try {
    stored = JSON.parse(localStorage.getItem(KEY) ?? '{}') ?? {}
  } catch {
    // Unreadable: defaults.
  }
  const out = { ...REPLAY_DEFAULTS }
  for (const k of Object.keys(REPLAY_DEFAULTS) as (keyof ReplaySettings)[]) out[k] = clamp(k, stored[k])
  return out
}

let current = read()

export function setReplaySettings(patch: Partial<ReplaySettings>) {
  const next = { ...current }
  for (const k of Object.keys(patch) as (keyof ReplaySettings)[]) next[k] = clamp(k, patch[k])
  current = next
  localStorage.setItem(KEY, JSON.stringify(next))
  listeners.forEach((l) => l())
}

export function resetReplaySettings() {
  current = { ...REPLAY_DEFAULTS }
  localStorage.removeItem(KEY)
  listeners.forEach((l) => l())
}

function subscribe(l: () => void) {
  listeners.add(l)
  return () => listeners.delete(l)
}

export function useReplaySettings(): ReplaySettings {
  return useSyncExternalStore(subscribe, () => current)
}
