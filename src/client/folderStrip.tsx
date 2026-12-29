/**
 * Same-folder thumbnail strip for the right-hand image preview.
 *
 * The host's document preview opens one file address at a time and never lists
 * its siblings. We ask the `remote.workspaceFiles` namespace for the directory
 * holding the current image, read the image bytes for thumbnails, and open a
 * clicked sibling in place through `sidebarRight.openResource`.
 *
 * Both services are optional: without them the strip simply stays hidden, so
 * the capsule and double buffer keep working on older hosts.
 * @module
 */
import { createElement, useEffect, useRef, useState } from 'react'
import type { Translator } from './i18n.ts'

/** Filename suffixes the host's image renderer accepts (ImageBody.IMAGE_MEDIA_TYPES). */
const IMAGE_MEDIA_TYPES: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  bmp: 'image/bmp',
  ico: 'image/x-icon',
  svg: 'image/svg+xml',
}

/** Cap on directory entries read for thumbnails, so huge folders stay snappy. */
const MAX_ITEMS = 80
/** Cap on thumbnail bytes fetched per image (25 MB). */
const MAX_THUMB_BYTES = 25 * 1024 * 1024
/** Concurrency for thumbnail byte reads. */
const THUMB_CONCURRENCY = 6
/** Cached thumbnail object URLs, so switching images never reloads the strip. */
const THUMB_CACHE_LIMIT = 240
const thumbCache = new Map<string, string>()
/** Cached directory listings, so a remount or a folder revisit paints synchronously. */
const DIR_CACHE_LIMIT = 60
const dirCache = new Map<string, FolderItem[]>()

/** Remember one thumbnail URL, evicting the oldest when the cache is full. */
function cacheThumb(address: string, url: string): string {
  const existing = thumbCache.get(address)
  if (existing !== undefined) return existing
  thumbCache.set(address, url)
  if (thumbCache.size > THUMB_CACHE_LIMIT) {
    const oldest = thumbCache.keys().next().value
    if (oldest !== undefined) {
      const evicted = thumbCache.get(oldest)
      thumbCache.delete(oldest)
      if (evicted !== undefined) URL.revokeObjectURL(evicted)
    }
  }
  return url
}

/** Remember one directory's image entries, evicting the oldest when full. */
function cacheDir(key: string, entries: FolderItem[]): FolderItem[] {
  const existing = dirCache.get(key)
  if (existing !== undefined) return existing
  dirCache.set(key, entries)
  if (dirCache.size > DIR_CACHE_LIMIT) {
    const oldest = dirCache.keys().next().value
    if (oldest !== undefined) dirCache.delete(oldest)
  }
  return entries
}

/** Stable cache key for one session-scoped directory. */
function dirKeyOf(current: { readonly sessionId: string; readonly path: string } | undefined): string | undefined {
  if (current === undefined) return undefined
  const slash = current.path.lastIndexOf('/')
  const dir = slash < 0 ? '' : current.path.slice(0, slash)
  return `${current.sessionId}|${dir}`
}

/** Client-side `remote` and `sidebarRight` services, resolved lazily by the caller. */
export interface RightPaneServices {
  readonly remote?: unknown
  readonly sidebarRight?: unknown
  readonly showFolderStrip?: () => boolean
  readonly subscribe?: (listener: () => void) => () => void
}

/** A workspace location as the host's generated Remote declares it.
 * Hosts <=0.3 pass a path string; newer hosts pass `{ path }`. */
type WorkspaceLocationArg = string | { readonly path: string }

interface WorkspaceFilesRemote {
  readonly workspaceFiles: {
    list(sessionId: string, location: WorkspaceLocationArg, signal: AbortSignal): Promise<RemoteResult<{
      readonly path: string
      readonly entries: readonly { readonly name: string; readonly type: string; readonly size?: number }[]
      readonly truncated: boolean
    }>>
    readBytes(sessionId: string, location: WorkspaceLocationArg, range: Record<string, never>, signal: AbortSignal): Promise<RemoteResult<{
      readonly data: Uint8Array
    }>>
  }
}

type RemoteResult<T> = { readonly ok: true; readonly value: T } | { readonly ok: false }

interface SidebarRightService {
  openResource(address: string, options?: { readonly replaceTab?: string }): void
}

/** One image sibling in the current directory. */
interface FolderItem {
  readonly name: string
  readonly path: string
  readonly address: string
  readonly mediaType: string
}

/** Resolve the media type from a filename, or undefined for non-images. */
export function imageMediaTypeOf(name: string): string | undefined {
  const dot = name.lastIndexOf('.')
  if (dot < 0) return undefined
  return IMAGE_MEDIA_TYPES[name.slice(dot + 1).toLowerCase()]
}

/** Component-encode one path segment of a `dsh-resource://file/` address. */
function encodeSegment(segment: string): string {
  return encodeURIComponent(segment).replace(/%3A/gi, ':')
}

/** Build a session-scoped file address, matching `@deepseek-ai/dsh-util-workspace-path`. */
export function sessionFileAddress(sessionId: string, path: string): string {
  const normalized = path.replace(/\\/g, '/').replace(/^(?:\.\/)+/, '')
  return `dsh-resource://file/session/${encodeSegment(sessionId)}/${normalized.split('/').map(encodeSegment).join('/')}`
}

/** Parse a `dsh-resource://file/session/<id>/<path>` tab address. */
export function parseSessionFileAddress(address: string | null | undefined): { readonly sessionId: string; readonly path: string } | undefined {
  if (address === null || address === undefined || !address.startsWith('dsh-resource://file/session/')) return undefined
  const end = address.search(/[?#]/)
  const body = address.slice('dsh-resource://file/session/'.length, end === -1 ? undefined : end)
  const slash = body.indexOf('/')
  if (slash <= 0) return undefined
  try {
    return {
      sessionId: decodeURIComponent(body.slice(0, slash)),
      path: body.slice(slash + 1).split('/').map(decodeURIComponent).join('/'),
    }
  } catch {
    return undefined
  }
}

/** Read one thumbnail's bytes and turn them into an object URL. */
async function loadThumb(
  remote: WorkspaceFilesRemote,
  sessionId: string,
  item: FolderItem,
  signal: AbortSignal,
): Promise<string | undefined> {
  const bytes = await readBytes(remote, sessionId, item.path, signal)
  if (bytes === undefined || signal.aborted) return undefined
  if (bytes.byteLength === 0 || bytes.byteLength > MAX_THUMB_BYTES) return undefined
  // Copy into a standalone ArrayBuffer so a transferred/rewrapped view cannot outlive the call.
  const copy = new Uint8Array(bytes.byteLength)
  copy.set(bytes)
  return URL.createObjectURL(new Blob([copy], { type: item.mediaType }))
}

/** Try one Remote call against both location spellings, newest first. */
async function callWithLocation<T>(
  call: (location: WorkspaceLocationArg) => Promise<{ readonly ok: boolean; readonly value: T }>,
  path: string,
  signal: AbortSignal,
): Promise<T | undefined> {
  const locations: WorkspaceLocationArg[] = [{ path }, path]
  for (const location of locations) {
    if (signal.aborted) return undefined
    try {
      const result = await call(location)
      if (result.ok) return result.value
    } catch {
      /* this host uses the other location spelling, try the next one */
    }
  }
  return undefined
}

/** List one directory across both workspace-files Remote signatures. */
function listDirectory(
  remote: WorkspaceFilesRemote,
  sessionId: string,
  dir: string,
  signal: AbortSignal,
): Promise<{ readonly entries: readonly { readonly name: string; readonly type: string }[] } | undefined> {
  return callWithLocation(location => remote.workspaceFiles.list(sessionId, location, signal), dir, signal)
}

/** Read a file's bytes across both workspace-files Remote signatures. */
function readBytes(
  remote: WorkspaceFilesRemote,
  sessionId: string,
  path: string,
  signal: AbortSignal,
): Promise<Uint8Array | undefined> {
  return callWithLocation(
    location => remote.workspaceFiles.readBytes(sessionId, location, {}, signal),
    path,
    signal,
  ).then(value => value?.data)
}

/** Fetch thumbnail object URLs with bounded concurrency; caller revokes every returned URL. */
async function loadThumbs(
  remote: WorkspaceFilesRemote,
  sessionId: string,
  items: readonly FolderItem[],
  signal: AbortSignal,
  onReady: (item: FolderItem, url: string) => void,
): Promise<void> {
  let cursor = 0
  const worker = async (): Promise<void> => {
    while (cursor < items.length && !signal.aborted) {
      const item = items[cursor]
      cursor += 1
      const cached = thumbCache.get(item.address)
      if (cached !== undefined) { onReady(item, cached); continue }
      try {
        const url = await loadThumb(remote, sessionId, item, signal)
        if (url !== undefined && !signal.aborted) onReady(item, cacheThumb(item.address, url))
        else if (url !== undefined) URL.revokeObjectURL(url)
      } catch {
        /* one unreadable sibling must not break the strip */
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(THUMB_CONCURRENCY, items.length) }, () => worker()))
}

/** Bottom filmstrip showing every image in the currently opened image's folder. */
export function FolderStrip({ root, services, t }: {
  readonly root: HTMLElement
  readonly services: RightPaneServices
  readonly t: Translator
}): JSX.Element | null {
  const address = root.closest<HTMLElement>('[data-textpreview-url]')?.getAttribute('data-textpreview-url') ?? null
  const current = parseSessionFileAddress(address)
  const dirKey = dirKeyOf(current)
  const [itemsState, setItemsState] = useState<{ readonly key: string | undefined; readonly items: FolderItem[] }>(
    () => ({ key: dirKey, items: dirKey === undefined ? [] : dirCache.get(dirKey) ?? [] }),
  )
  // Never paint entries from the previous directory while a new address settles.
  const items = itemsState.key === dirKey
    ? itemsState.items
    : (dirKey === undefined ? [] : dirCache.get(dirKey) ?? [])
  const setItems = (next: FolderItem[]): void => setItemsState({ key: dirKey, items: next })
  const [, setRevision] = useState(0)
  const lastAddressRef = useRef<string | null>(address)
  const stripRef = useRef<HTMLDivElement | null>(null)
  const [moreRight, setMoreRight] = useState(false)

  useEffect(() => {
    if (address !== null) lastAddressRef.current = address
  }, [address])

  // The React tree is mounted on the stable `[data-textpreview-content]` node,
  // so watch the ancestor's address attribute to detect in-place tab switches.
  useEffect(() => {
    const owner = root.closest<HTMLElement>('[data-textpreview-url]')
    if (owner === null) return
    const observer = new MutationObserver(() => setRevision(value => value + 1))
    observer.observe(owner, { attributes: true, attributeFilter: ['data-textpreview-url'] })
    return () => observer.disconnect()
  }, [root])

  useEffect(() => {
    const remote = services.remote as WorkspaceFilesRemote | undefined
    if (current === undefined || remote?.workspaceFiles === undefined) {
      setItems(dirKey === undefined ? [] : dirCache.get(dirKey) ?? [])
      return
    }
    const cached = dirKey === undefined ? undefined : dirCache.get(dirKey)
    if (cached !== undefined) setItems(cached)
    const controller = new AbortController()
    const slash = current.path.lastIndexOf('/')
    const dir = slash < 0 ? '' : current.path.slice(0, slash)
    void (async () => {
      try {
        const listing = await listDirectory(remote, current.sessionId, dir, controller.signal)
        if (listing === undefined || controller.signal.aborted) return
        const mapped = listing.entries
          .filter(entry => entry.type === 'file' && imageMediaTypeOf(entry.name) !== undefined)
          .slice(0, MAX_ITEMS)
          .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }))
          .map(entry => {
            const path = dir === '' ? entry.name : `${dir}/${entry.name}`
            return {
              name: entry.name,
              path,
              address: sessionFileAddress(current.sessionId, path),
              mediaType: imageMediaTypeOf(entry.name) ?? 'image/png',
            }
          })
        if (dirKey !== undefined) setItems(cacheDir(dirKey, mapped))
        else setItems(mapped)
      } catch {
        if (!controller.signal.aborted) setItems(dirKey === undefined ? [] : dirCache.get(dirKey) ?? [])
      }
    })()
    return () => controller.abort()
  }, [address, current?.sessionId, current?.path, dirKey, services.remote])

  useEffect(() => {
    const remote = services.remote as WorkspaceFilesRemote | undefined
    if (current === undefined || remote?.workspaceFiles === undefined || items.length <= 1) return
    const controller = new AbortController()
    void loadThumbs(remote, current.sessionId, items, controller.signal, () => setRevision(value => value + 1))
    return () => controller.abort()
  }, [address, current?.sessionId, items, services.remote])

  // Keep the selected thumbnail fully inside the scroll viewport (never clipped
  // against the rounded right edge) and flag when more items lie to the right.
  useEffect(() => {
    const el = stripRef.current
    if (el === null) return
    const update = (): void => {
      setMoreRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 2)
      const selected = el.querySelector<HTMLElement>('.dsh-ilp-thumb[data-on]')
      if (selected === null) return
      const left = selected.offsetLeft - 6
      const right = selected.offsetLeft + selected.offsetWidth + 6
      if (left < el.scrollLeft) el.scrollLeft = left
      else if (right > el.scrollLeft + el.clientWidth) el.scrollLeft = right - el.clientWidth
    }
    update()
    el.addEventListener('scroll', update, { passive: true })
    return () => el.removeEventListener('scroll', update)
  }, [address, items])

  // Arrow keys cycle the same-folder strip when the right pane is active.
  useEffect(() => {
    const sidebarRight = services.sidebarRight as SidebarRightService | undefined
    if (sidebarRight?.openResource === undefined || items.length <= 1) return
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
      if (event.altKey || event.ctrlKey || event.metaKey) return
      // The in-conversation lightbox owns arrow keys while it is open.
      if (document.querySelector('.dsh-ilp-backdrop') !== null) return
      const target = event.target as HTMLElement | null
      if (target !== null && target.closest('input,textarea,select,[contenteditable="true"]') !== null) return
      const panel = root.closest<HTMLElement>('[data-sidebar-right-panel]')
      if (panel === null) return
      const active = document.activeElement
      const focusedInPanel = active !== null && panel.contains(active)
      const hoverIdle = active === document.body || active === null
      if (!focusedInPanel && !(hoverIdle && panel.matches(':hover'))) return
      const tabId = root.closest<HTMLElement>('[data-sidebar-right-tab]')?.getAttribute('data-sidebar-right-tab')
      const currentAddress = address ?? lastAddressRef.current
      const index = items.findIndex(item => item.address === currentAddress)
      if (index < 0) return
      const delta = event.key === 'ArrowRight' ? 1 : -1
      const next = items[(index + delta + items.length) % items.length]
      if (next.address === currentAddress) return
      event.preventDefault()
      sidebarRight.openResource(next.address, tabId === null || tabId === undefined ? undefined : { replaceTab: tabId })
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [address, items, root, services.sidebarRight])

  if (items.length <= 1) return null
  const sidebarRight = services.sidebarRight as SidebarRightService | undefined
  const tabId = root.closest<HTMLElement>('[data-sidebar-right-tab]')?.getAttribute('data-sidebar-right-tab')
  return createElement(
    'div',
    { className: 'dsh-ilp-strip-wrap', 'data-more-right': moreRight ? '' : undefined },
    createElement(
      'div',
      { className: 'dsh-ilp-strip', ref: stripRef, role: 'tablist', 'aria-label': t('folderImages') },
      ...items.map(item => createElement(
        'button',
        {
          key: item.address,
          type: 'button',
          role: 'tab',
          className: 'dsh-ilp-thumb',
          title: item.name,
          'aria-label': item.name,
          'aria-selected': item.address === address ? 'true' : 'false',
          'data-on': item.address === address ? '' : undefined,
          onClick: () => {
            if (sidebarRight?.openResource === undefined) return
            if (item.address === address) return
            sidebarRight.openResource(item.address, tabId === null || tabId === undefined ? undefined : { replaceTab: tabId })
          },
        },
        thumbCache.get(item.address) !== undefined
          ? createElement('img', { src: thumbCache.get(item.address), alt: '', draggable: false })
          : undefined,
      )),
    ),
  )
}
