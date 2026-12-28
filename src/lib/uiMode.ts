import { useSyncExternalStore } from 'react'

/**
 * Simple or detailed trip editor, kept on this device. Simple: one route list (search, nights, order) and no road tools.
 * Detailed: every tool (drag and drop, day trips, roads, transport).
 */
export type UiMode = 'simple' | 'detailed'

const KEY = 'odyssey-ui-mode'
const listeners = new Set<() => void>()

function read(): UiMode {
  try {
    return localStorage.getItem(KEY) === 'detailed' ? 'detailed' : 'simple'
  } catch {
    return 'simple'
  }
}

let current = read()

export function setUiMode(mode: UiMode) {
  current = mode
  try {
    localStorage.setItem(KEY, mode)
  } catch {
    // Not kept; still applies now.
  }
  listeners.forEach((l) => l())
}

function subscribe(l: () => void) {
  listeners.add(l)
  return () => listeners.delete(l)
}

export function useUiMode(): UiMode {
  return useSyncExternalStore(subscribe, () => current)
}
