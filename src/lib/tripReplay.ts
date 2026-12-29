import { useCallback, useEffect, useRef, useState } from 'react'
import { useUpdateTrip } from './api'
import { cleanReplaySettings, useReplaySettings, type ReplaySettings } from './replaySettings'
import type { Trip } from './types'

const SAVE_AFTER_MS = 400

/** A trip's own replay settings. Changes apply at once and are saved shortly after the last one. */
export function useTripReplaySettings(trip: Trip) {
  const general = useReplaySettings()
  const { mutate, error } = useUpdateTrip(trip.id)
  const [draft, setDraft] = useState<ReplaySettings | null>(null)
  const settings = draft ?? cleanReplaySettings(trip.replay_settings, general)

  const unsaved = useRef<ReplaySettings | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const save = useCallback(() => {
    clearTimeout(timer.current)
    if (unsaved.current) mutate({ replay_settings: unsaved.current })
    unsaved.current = null
  }, [mutate])
  // Leaving the trip saves what is still waiting.
  useEffect(() => save, [save])

  function change(patch: Partial<ReplaySettings>) {
    const next = cleanReplaySettings({ ...settings, ...patch }, general)
    setDraft(next)
    unsaved.current = next
    clearTimeout(timer.current)
    timer.current = setTimeout(save, SAVE_AFTER_MS)
  }

  return { settings, general, change, error }
}
