// Everything the panel asks of Orca and the worker, in one place. Failures never throw out of here.
import { PREF_KEYS, parsePrefs, type Prefs } from '../view/prefs'
import { STORAGE_KEYS, type ActionResult, type ReviewResult, type Snapshot } from '../protocol'
import type { Lang } from '../i18n'
import { isWebUrl } from '../view/guards'

/** The worker reads the Orca CLI only while a panel says it is visible; it expects this often. */
const HEARTBEAT_MS = 60_000

export function messageOf(error: unknown): string {
  const e = error as { code?: string; message?: string }
  return e?.code ? `${e.code}: ${e.message ?? ''}`.trim() : String(e?.message ?? error)
}

export function readSnapshot(): Promise<Snapshot> {
  return orca.plugin.request('supervisor.snapshot', undefined, { timeoutMs: 60_000 })
}

export function refreshSnapshot(): Promise<Snapshot> {
  return orca.plugin.request('supervisor.refresh', undefined, { timeoutMs: 60_000 })
}

export function act(kind: 'supervisor.open' | 'supervisor.close', key: string): Promise<ActionResult> {
  return orca.plugin.request(kind, { key })
}

/** Marks Completed agents reviewed (or not). Only the board changes. */
export function review(keys: string[], reviewed = true): Promise<ReviewResult> {
  return orca.plugin.request('supervisor.review', { keys, reviewed })
}

/** Tells the worker which language the panel speaks, so the status bar matches. */
export function shareLocale(lang: Lang): void {
  orca.storage.set(STORAGE_KEYS.uiLocale, lang).catch(() => undefined)
}

/** Orca's UI language, when this Orca reports it. */
export function orcaLocale(): string | undefined {
  try {
    return orca.locale
  } catch {
    return undefined
  }
}

export function onSnapshot(handler: (next: Snapshot) => void): () => void {
  const subscription = orca.plugin.on('supervisor.changed', handler)
  return () => subscription.dispose()
}

/** Opens a linked PR or issue. Needs a user gesture: call it from the click handler. */
export function openExternal(url: string): void {
  if (!isWebUrl(url)) return
  try {
    void orca.shell?.openExternal(url).catch(() => undefined)
  } catch {
    // The person cancelled, or this Orca has no shell: nothing to do.
  }
}

/** Loads the remembered switches; a missing or unreadable store gives the defaults. */
export async function loadPrefs(): Promise<Prefs> {
  const read = (key: string) => orca.storage.get(key).catch(() => null)
  const keys = Object.keys(PREF_KEYS) as (keyof Prefs)[]
  const values = await Promise.all(keys.map((key) => read(PREF_KEYS[key])))
  const stored: Partial<Record<keyof Prefs, unknown>> = {}
  keys.forEach((key, i) => {
    if (values[i] !== null && values[i] !== undefined) stored[key] = values[i]
  })
  return parsePrefs(stored)
}

export function savePref<K extends keyof Prefs>(key: K, value: Prefs[K]): void {
  orca.storage.set(PREF_KEYS[key], value).catch(() => undefined)
}

/**
 * Tells the worker this panel is visible: now, when the page is shown or hidden, and every 60 s
 * while it is shown. Returns the cleanup.
 */
export function startHeartbeat(): () => void {
  const tell = (visible: boolean) => {
    // An older worker may not know the request: ignore every failure.
    orca.plugin.request('supervisor.visible', { visible }).catch(() => undefined)
  }
  const shown = () => document.visibilityState === 'visible'
  const onChange = () => tell(shown())
  const onHide = () => tell(false)
  tell(shown())
  document.addEventListener('visibilitychange', onChange)
  window.addEventListener('pagehide', onHide)
  const timer = setInterval(() => {
    if (shown()) tell(true)
  }, HEARTBEAT_MS)
  return () => {
    clearInterval(timer)
    document.removeEventListener('visibilitychange', onChange)
    window.removeEventListener('pagehide', onHide)
    tell(false)
  }
}

export function currentScheme(): 'light' | 'dark' {
  return document.documentElement.classList.contains('dark') ? 'dark' : 'light'
}
