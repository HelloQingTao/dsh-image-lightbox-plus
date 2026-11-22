/**
 * Pin images onto the conversation surface.
 *
 * A right-click menu contribution (registered in `index.tsx`) adds "Pin to
 * chat" to the host's own image menu. This module owns the floating layer that
 * holds the pinned cards, their drag / aspect-locked resize gestures, and their
 * localStorage persistence keyed by the conversation session id.
 * @module
 */
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import type { ViewerEnv } from './Viewer.tsx'

/** What the context menu hands over when the user pins an image. */
export interface PinInput {
  readonly session: string
  /** Which chat pane (main or a mirror column) owns the pin. */
  readonly paneKey: string
  /** Live pane element used to turn viewport geometry into pane fractions. */
  readonly pane: HTMLElement
  readonly url: string
  readonly name?: string | undefined
  readonly mediaType?: string | undefined
  readonly left: number
  readonly top: number
  readonly width: number
  readonly height: number
}

/** One pinned card, stored as fractions of the chat pane so it survives resize. */
interface PinRecord {
  readonly id: string
  readonly session: string
  /** Mirror column identity; omitted means the main chat pane. */
  readonly pane?: string
  readonly url: string
  readonly name?: string | undefined
  readonly mediaType?: string | undefined
  /** Fraction of pane width for the left edge / width. */
  readonly fx: number
  readonly fw: number
  /** Fraction of pane height for the top edge. */
  readonly fy: number
  /** Natural width / height ratio, kept while resizing. */
  readonly aspect: number
  readonly z: number
  /** IndexedDB key for a clipboard-sourced image. */
  readonly clip?: string
}

interface Box { left: number; top: number; width: number; height: number }

const STORAGE_KEY = ['dsh', 'ilp', 'pins', 'v1'].join('-')
/** Smallest edge a pin may be shrunk to, in CSS pixels. */
const MIN_PIN_PX = 72
/** Keep at least this much of a pinned card inside the conversation viewport. */
const KEEP_VISIBLE_PX = 24
/** Zoom ratio applied per mouse-wheel notch. */
const WHEEL_STEP = 1.03
const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v))

const listeners = new Set<() => void>()
let seq = 0

/** Host containers that create a separate chat pane (main pane has none). */
const PANE_HOSTS = '[data-dockkit-pane],[data-sidebar-right-session],[data-dsh-cockpit-mirror-tab]'

/** Stable-enough identity for the pane that holds a chat scrollport. */
export function paneKeyOf(pane: HTMLElement): string {
  const host = pane.closest(PANE_HOSTS)
  if (host === null) return 'main'
  return host.getAttribute('data-sidebar-right-session')
    ?? host.getAttribute('data-dockkit-pane')
    ?? host.getAttribute('data-dsh-cockpit-mirror-tab')
    ?? 'main'
}

/** Resolve the chat pane/session that contains an element (first match would
 *  be wrong when sessions are shown side by side). */
export function paneScopeOf(element: Element): { pane: HTMLElement; session: string; key: string } | null {
  const pane = element.closest('[data-conversation-scroll]')
  if (pane === null) return null
  const session = pane.closest('[data-conversation-session]')?.getAttribute('data-conversation-session') ?? ''
  if (session === '') return null
  return { pane, session, key: paneKeyOf(pane) }
}

const CLIP_DB = 'dsh-ilp-clips'
const CLIP_STORE = 'clips'
let clipDbPromise: Promise<IDBDatabase> | undefined
function clipDb(): Promise<IDBDatabase> {
  if (clipDbPromise !== undefined) return clipDbPromise
  clipDbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(CLIP_DB, 1)
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(CLIP_STORE)) request.result.createObjectStore(CLIP_STORE)
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('clipboard db'))
  })
  return clipDbPromise
}

async function putClip(id: string, blob: Blob): Promise<void> {
  const db = await clipDb()
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(CLIP_STORE, 'readwrite')
    tx.objectStore(CLIP_STORE).put(blob, id)
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error ?? new Error('clipboard put'))
  })
}

/** Read a clipboard image back; used by a pinned card after a reload. */
export async function readClip(id: string): Promise<Blob | undefined> {
  const db = await clipDb()
  return await new Promise<Blob | undefined>((resolve) => {
    const tx = db.transaction(CLIP_STORE, 'readonly')
    const request = tx.objectStore(CLIP_STORE).get(id)
    request.onsuccess = () => resolve(request.result instanceof Blob ? request.result : undefined)
    request.onerror = () => resolve(undefined)
  })
}

async function removeClip(id: string): Promise<void> {
  try {
    const db = await clipDb()
    await new Promise<void>((resolve) => {
      const tx = db.transaction(CLIP_STORE, 'readwrite')
      tx.objectStore(CLIP_STORE).delete(id)
      tx.oncomplete = () => resolve()
      tx.onerror = () => resolve()
    })
  } catch { /* best effort */ }
}

function readAll(): Record<string, PinRecord[]> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    const parsed: unknown = raw === null ? null : JSON.parse(raw)
    return parsed !== null && typeof parsed === 'object' ? parsed as Record<string, PinRecord[]> : {}
  } catch { return {} }
}

function writeAll(data: Record<string, PinRecord[]>): void {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(data)) } catch { /* quota or privacy mode */ }
  for (const notify of listeners) notify()
}

/** Add a pin captured from the context menu. */
export function addPin(input: PinInput): void {
  const pane = input.pane
  const rect = pane.getBoundingClientRect()
  if (rect.width < 50 || rect.height < 50) return
  const all = readAll()
  const list = all[input.session] ?? []
  const aspect = input.height > 0 ? input.width / input.height : 1
  const width = clamp(input.width, MIN_PIN_PX, rect.width * 0.9)
  const height = width / aspect
  const fx = clamp((input.left - rect.left) / rect.width, 0, Math.max(0, 1 - width / rect.width))
  const fy = clamp((input.top - rect.top) / rect.height, 0, Math.max(0, 1 - height / rect.height))
  list.push({
    id: `p${Date.now().toString(36)}${(seq++).toString(36)}`,
    session: input.session,
    pane: input.paneKey,
    url: input.url,
    ...(input.name !== undefined ? { name: input.name } : {}),
    ...(input.mediaType !== undefined ? { mediaType: input.mediaType } : {}),
    fx, fy, fw: width / rect.width, aspect,
    z: list.reduce((top, pin) => Math.max(top, pin.z), 0) + 1,
  })
  all[input.session] = list
  writeAll(all)
}

/** Pin an image taken from the clipboard (stored in IndexedDB so it survives reload). */
export async function addClipboardPin(input: {
  readonly session: string
  readonly paneKey: string
  readonly pane: HTMLElement
  readonly left: number
  readonly top: number
  readonly width: number
  readonly height: number
  readonly blob: Blob
  readonly name?: string | undefined
}): Promise<void> {
  const pane = input.pane
  const rect = pane.getBoundingClientRect()
  if (rect.width < 50 || rect.height < 50) return
  const aspect = input.height > 0 ? input.width / input.height : 1
  const width = clamp(input.width, MIN_PIN_PX, rect.width * 0.9)
  const height = width / aspect
  const left = clamp(input.left - rect.left, KEEP_VISIBLE_PX - width, Math.max(KEEP_VISIBLE_PX - width, rect.width - KEEP_VISIBLE_PX))
  const top = clamp(input.top - rect.top, KEEP_VISIBLE_PX - height, Math.max(KEEP_VISIBLE_PX - height, rect.height - KEEP_VISIBLE_PX))
  const id = `c${Date.now().toString(36)}${(seq++).toString(36)}`
  await putClip(id, input.blob)
  const all = readAll()
  const list = all[input.session] ?? []
  list.push({
    id,
    session: input.session,
    pane: input.paneKey,
    url: '',
    clip: id,
    ...(input.name !== undefined ? { name: input.name } : {}),
    fx: left / rect.width, fy: top / rect.height, fw: width / rect.width, aspect,
    z: list.reduce((topZ, pin) => Math.max(topZ, pin.z), 0) + 1,
  })
  all[input.session] = list
  writeAll(all)
}

interface LayerTarget { readonly pane: HTMLElement; readonly session: string; readonly key: string; readonly rect: DOMRect }

/** The floating layer that mirrors pinned cards onto the current chat pane. */
function PinsLayer({ env }: { env: ViewerEnv }): JSX.Element | null {
  const [, bump] = useState(0)
  const [targets, setTargets] = useState<LayerTarget[]>([])

  useEffect(() => {
    const notify = (): void => bump((n) => n + 1)
    listeners.add(notify)
    return () => { listeners.delete(notify) }
  }, [])

  useEffect(() => {
    let frame = 0
    const measure = (): void => {
      frame = 0
      const next: LayerTarget[] = []
      for (const pane of document.querySelectorAll<HTMLElement>('[data-conversation-scroll]')) {
        const scope = paneScopeOf(pane)
        if (scope === null) continue
        const rect = pane.getBoundingClientRect()
        if (rect.width < 5 || rect.height < 5) continue
        next.push({ pane: scope.pane, session: scope.session, key: scope.key, rect })
      }
      setTargets((prev) => {
        if (prev.length === next.length && prev.every((item, index) => {
          const other = next[index]
          return item.pane === other.pane && item.session === other.session && item.key === other.key
            && item.rect.left === other.rect.left && item.rect.top === other.rect.top
            && item.rect.width === other.rect.width && item.rect.height === other.rect.height
        })) return prev
        return next
      })
    }
    const schedule = (): void => { if (frame === 0) frame = requestAnimationFrame(measure) }
    const observer = new MutationObserver(schedule)
    observer.observe(document.body, { childList: true, subtree: true })
    window.addEventListener('resize', schedule)
    window.addEventListener('scroll', schedule, true)
    const timer = window.setInterval(schedule, 900)
    schedule()
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', schedule)
      window.removeEventListener('scroll', schedule, true)
      window.clearInterval(timer)
      if (frame !== 0) cancelAnimationFrame(frame)
    }
  }, [])

  if (targets.length === 0) return null
  const all = readAll()
  return (
    <>
      {targets.map((target) => {
        const pins = (all[target.session] ?? []).filter((pin) => (pin.pane ?? 'main') === target.key)
        if (pins.length === 0) return null
        return (
          <div key={`${target.session}:${target.key}`} className="dsh-ilp-pins" style={{ left: `${target.rect.left}px`, top: `${target.rect.top}px`, width: `${target.rect.width}px`, height: `${target.rect.height}px` }}>
            {pins.map((pin) => <PinCard key={pin.id} pin={pin} rect={target.rect} session={target.session} paneKey={target.key} env={env} />)}
          </div>
        )
      })}
    </>
  )
}

/** Write one record back, or delete it when `remove` is set. */
function commit(session: string, paneKey: string, id: string, patch: Partial<PinRecord> | null): void {
  const all = readAll()
  const list = all[session] ?? []
  if (patch === null) {
    const removed = list.find((pin) => pin.id === id)
    if (removed?.clip !== undefined) void removeClip(removed.clip)
    all[session] = list.filter((pin) => pin.id !== id)
  } else {
    all[session] = list.map((pin) => pin.id === id ? { ...pin, ...patch } : pin)
  }
  writeAll(all)
}

const HANDLES = ['nw', 'n', 'ne', 'w', 'e', 'sw', 's', 'se'] as const
type HandleDir = typeof HANDLES[number]

function PinCard({ pin, rect, session, paneKey, env }: { pin: PinRecord; rect: DOMRect; session: string; paneKey: string; env: ViewerEnv }): JSX.Element {
  const [draft, setDraft] = useState<Box | null>(null)
  const [active, setActive] = useState(false)
  const [clipUrl, setClipUrl] = useState<string | null>(null)
  const paneW = rect.width
  const paneH = rect.height
  const cardRef = useRef<HTMLDivElement | null>(null)
  const boxRef = useRef<Box>({ left: 0, top: 0, width: 0, height: 0 })
  const wheelTimer = useRef<number | undefined>(undefined)
  // Cards may hang outside the pane, but never leave the viewport entirely.
  const clampAxis = (value: number, size: number, extent: number): number =>
    Math.min(Math.max(value, KEEP_VISIBLE_PX - size), Math.max(KEEP_VISIBLE_PX - size, extent - KEEP_VISIBLE_PX))
  const raw: Box = { left: pin.fx * paneW, top: pin.fy * paneH, width: pin.fw * paneW, height: (pin.fw * paneW) / pin.aspect }
  const natural: Box = { ...raw, left: clampAxis(raw.left, raw.width, paneW), top: clampAxis(raw.top, raw.height, paneH) }
  const box = draft ?? natural
  boxRef.current = box
  const baseBox = (): Box => boxRef.current

  useEffect(() => {
    if (pin.clip === undefined) return
    let url: string | undefined
    let alive = true
    void readClip(pin.clip).then((blob) => {
      if (blob !== undefined && alive) { url = URL.createObjectURL(blob); setClipUrl(url) }
    })
    return () => { alive = false; if (url !== undefined) URL.revokeObjectURL(url) }
  }, [pin.clip])

  const persist = (next: Box): void => {
    if (wheelTimer.current !== undefined) window.clearTimeout(wheelTimer.current)
    wheelTimer.current = window.setTimeout(() => {
      wheelTimer.current = undefined
      commit(session, paneKey, pin.id, { fx: next.left / paneW, fy: next.top / paneH, fw: next.width / paneW })
    }, 220)
  }

  const applyZoom = (factor: number): void => {
    const start = boxRef.current
    const maxW = Math.max(MIN_PIN_PX, paneW * 1.5)
    const width = clamp(start.width * factor, MIN_PIN_PX, maxW)
    const height = width / pin.aspect
    const anchorX = start.left + start.width / 2
    const anchorY = start.top + start.height / 2
    const next: Box = {
      left: clampAxis(anchorX - width / 2, width, paneW),
      top: clampAxis(anchorY - height / 2, height, paneH),
      width, height,
    }
    setDraft(next)
    persist(next)
  }

  // Wheel over the card zooms it by a fixed ratio instead of scrolling the chat.
  useEffect(() => {
    const element = cardRef.current
    if (element === null) return
    const onWheel = (event: WheelEvent): void => {
      event.preventDefault()
      event.stopPropagation()
      applyZoom(event.deltaY < 0 ? WHEEL_STEP : 1 / WHEEL_STEP)
    }
    element.addEventListener('wheel', onWheel, { passive: false })
    return () => {
      element.removeEventListener('wheel', onWheel)
      if (wheelTimer.current !== undefined) { window.clearTimeout(wheelTimer.current); wheelTimer.current = undefined }
    }
    // The card identity never changes; `applyZoom` reads live geometry from boxRef.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pin.id])

  const front = (): void => {
    const top = (readAll()[session] ?? []).filter((p) => (p.pane ?? 'main') === paneKey).reduce((m, p) => Math.max(m, p.z), 0)
    commit(session, paneKey, pin.id, { z: top + 1 })
    setActive(true)
  }

  const startDrag = (event: ReactPointerEvent): void => {
    if (event.button !== 0) return
    event.preventDefault()
    event.stopPropagation()
    front()
    const startX = event.clientX
    const startY = event.clientY
    const start = baseBox()
    const move = (ev: PointerEvent): void => {
      const left = clampAxis(start.left + (ev.clientX - startX), start.width, paneW)
      const top = clampAxis(start.top + (ev.clientY - startY), start.height, paneH)
      setDraft({ left, top, width: start.width, height: start.height })
    }
    const up = (): void => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      setDraft((current) => {
        if (current !== null) commit(session, paneKey, pin.id, { fx: current.left / paneW, fy: current.top / paneH })
        return null
      })
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  const startResize = (dir: HandleDir) => (event: ReactPointerEvent): void => {
    if (event.button !== 0) return
    event.preventDefault()
    event.stopPropagation()
    front()
    const startX = event.clientX
    const startY = event.clientY
    const start = baseBox()
    const aspect = pin.aspect
    const move = (ev: PointerEvent): void => {
      const dx = ev.clientX - startX
      const dy = ev.clientY - startY
      const hasE = dir.includes('e')
      const hasW = dir.includes('w')
      const hasN = dir.includes('n')
      const hasS = dir.includes('s')
      let width = start.width
      let height = start.height
      if (hasE || hasW) {
        const widthByDx = clamp(hasE ? start.width + dx : start.width - dx, MIN_PIN_PX, paneW * 1.5)
        if (hasN || hasS) {
          if (Math.abs(dx) >= Math.abs(dy) * aspect) {
            width = widthByDx
            height = width / aspect
          } else {
            height = clamp(hasS ? start.height + dy : start.height - dy, MIN_PIN_PX, paneH * 1.5)
            width = height * aspect
          }
        } else {
          width = widthByDx
          height = width / aspect
        }
      } else {
        height = clamp(hasS ? start.height + dy : start.height - dy, MIN_PIN_PX, paneH * 1.5)
        width = height * aspect
      }
      width = Math.min(width, paneW * 1.5)
      height = Math.min(height, paneH * 1.5)
      let left = hasW ? start.left + (start.width - width)
        : hasE ? start.left : start.left + (start.width - width) / 2
      let top = hasN ? start.top + (start.height - height)
        : hasS ? start.top : start.top + (start.height - height) / 2
      left = clampAxis(left, width, paneW)
      top = clampAxis(top, height, paneH)
      setDraft({ left, top, width, height })
    }
    const up = (): void => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      setDraft((current) => {
        if (current !== null) commit(session, paneKey, pin.id, { fx: current.left / paneW, fy: current.top / paneH, fw: current.width / paneW })
        return null
      })
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  return (
    <div
      ref={cardRef}
      className="dsh-ilp-pin"
      data-active={active ? '' : undefined}
      style={{ left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`, height: `${box.height}px`, zIndex: pin.z }}
      onPointerDown={startDrag}
      onPointerUp={() => setActive(false)}
    >
      <img src={clipUrl ?? pin.url} alt={pin.name ?? env.t('image')} draggable={false} />
      <button
        type="button" className="dsh-ilp-pin-close" title={env.t('unpin')} aria-label={env.t('unpin')}
        onPointerDown={(event) => { event.stopPropagation() }}
        onClick={(event) => { event.stopPropagation(); commit(session, paneKey, pin.id, null) }}
      >×</button>
      {HANDLES.map((dir) => (
        <span key={dir} className={`dsh-ilp-pin-h dsh-ilp-pin-h-${dir}`} onPointerDown={startResize(dir)} />
      ))}
    </div>
  )
}

/** Mount the pin layer and return its disposer. */
export function startPins(env: ViewerEnv): () => void {
  if (typeof document === 'undefined') return () => { /* server render */ }
  const host = document.createElement('div')
  host.className = 'dsh-ilp-pin-root'
  document.body.appendChild(host)
  const root: Root = createRoot(host)
  root.render(<PinsLayer env={env} />)
  return () => {
    try { root.unmount() } catch { /* already gone */ }
    if (host.parentNode !== null) host.parentNode.removeChild(host)
  }
}
