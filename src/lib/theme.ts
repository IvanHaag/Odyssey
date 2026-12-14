import { useSyncExternalStore } from 'react'

/** What the user picked: follow the device, or force light / dark. */
export type ThemeChoice = 'system' | 'light' | 'dark'

const KEY = 'odyssey-theme'
const media = window.matchMedia('(prefers-color-scheme: dark)')
const listeners = new Set<() => void>()

function read(): ThemeChoice {
  const v = localStorage.getItem(KEY)
  return v === 'light' || v === 'dark' ? v : 'system'
}

let choice = read()

function isDark() {
  return choice === 'dark' || (choice === 'system' && media.matches)
}

/** Puts the .dark class on <html> (index.html does the same before the app loads, so there is no flash). */
function apply() {
  document.documentElement.classList.toggle('dark', isDark())
  listeners.forEach((l) => l())
}

media.addEventListener('change', apply)
apply()

export function setTheme(next: ThemeChoice) {
  choice = next
  if (next === 'system') localStorage.removeItem(KEY)
  else localStorage.setItem(KEY, next)
  apply()
}

function subscribe(l: () => void) {
  listeners.add(l)
  return () => listeners.delete(l)
}

export function useTheme() {
  const current = useSyncExternalStore(subscribe, () => choice)
  const dark = useSyncExternalStore(subscribe, isDark)
  return { choice: current, dark }
}
