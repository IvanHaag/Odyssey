/// <reference lib="webworker" />
// Parses history files off the main thread: a Timeline.json can be tens of MB. Nothing leaves the browser.
import { ImportError, parseFiles } from './importer'

self.onmessage = async (e: MessageEvent<File[]>) => {
  try {
    const files = await Promise.all(e.data.map(async (f) => ({ name: f.name, text: await f.text() })))
    self.postMessage({ ok: true, track: parseFiles(files) })
  } catch (err) {
    self.postMessage({ ok: false, error: err instanceof ImportError ? err.message : 'unknown_format', detail: String(err) })
  }
}
