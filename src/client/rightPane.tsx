/**
 * Right-hand document pane enhancement.
 *
 * The host opens a presented/workspace image in the right sidebar by mounting
 * its document preview (`[data-document-zoom-frame]` containing an
 * `[data-image-preview]` frame). That preview has zoom/pinch/pan and a
 * right-click copy/download menu, but no visible copy / download / reset-to-100%
 * controls, no same-folder filmstrip, and a blank/loading gap between images
 * that flashes brightly on dark themes.
 *
 * We attach one persistent React root to `[data-textpreview-content]` — the
 * stable ancestor that survives `ImageBody` remounts — and render:
 *   - a double buffer that holds the last fully decoded image until the next one
 *     is ready, eliminating the blank flash;
 *   - an optional same-folder thumbnail strip backed by `remote.workspaceFiles`;
 *   - the floating pill driving the host's own `--document-zoom` variable.
 *
 * Mount/unmount is driven by a MutationObserver over the document, so opening
 * or closing a tab needs no code on the host side.
 * @module
 */
import { createElement } from 'react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import {
  IconCopyOutlineRegular,
  IconDownloadOutlineRegular,
  IconFullscreenOutlineRegular,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { FileActionSource, ViewerEnv } from './Viewer.tsx'
import { FolderStrip, imageMediaTypeOf, parseSessionFileAddress, type RightPaneServices } from './folderStrip.tsx'
import { ZoomInGlyph, ZoomOutGlyph } from './icons.tsx'

/** Zoom step applied by the pill; the host clamps the actual range. */
const STEP = 1.25
/** Host document zoom range (DOCUMENT_ZOOM in the UI primitives). */
const HOST_MIN_ZOOM = 0.25
const HOST_MAX_ZOOM = 4
/** Wheel sensitivity: keeps a normal mouse notch to a small, predictable zoom step. */
const WHEEL_SENSITIVITY = 0.12
/** Longest edge of a buffered snapshot, in CSS pixels. */
const BUFFER_MAX_EDGE = 1600
/** Safety valve: stop showing a stale buffer if a broken image never decodes. */
const BUFFER_MAX_WAIT_MS = 8000

export type { RightPaneServices }

/** The zoom frame currently rendered inside a preview content root. */
function frameOf(root: HTMLElement): HTMLElement | null {
  return root.querySelector<HTMLElement>('[data-document-zoom-frame]')
}

/** The image preview pane inside the current zoom frame. */
function paneOf(frame: HTMLElement): HTMLElement | null {
  return frame.querySelector<HTMLElement>('[data-image-preview]')
}

/** The scrollport whose width drives fit-to-pane. */
function scrollportOf(frame: HTMLElement): HTMLElement | null {
  return frame.querySelector<HTMLElement>('[data-document-zoom-scrollport]')
}

/** Intrinsic pixel width the host records on the zoom surface. */
function intrinsicWidthOf(frame: HTMLElement, pane: HTMLElement | null): number {
  const surface = pane?.querySelector<HTMLElement>('[data-document-zoom-surface]') ?? pane ?? frame
  const declared = Number.parseFloat(surface.style.getPropertyValue('--document-zoom-width'))
  if (Number.isFinite(declared) && declared > 0) return declared
  const image = pane?.querySelector('img')
  return image?.naturalWidth ?? 0
}

/** Fit-to-pane scale the host's CSS would use (never upscales past 100%). */
function fitScaleOf(frame: HTMLElement, pane: HTMLElement | null): number {
  const scrollport = scrollportOf(frame)
  const intrinsic = intrinsicWidthOf(frame, pane)
  if (scrollport === null || intrinsic <= 0) return 1
  return Math.min(1, Math.max(1, scrollport.clientWidth - 24) / intrinsic)
}

/** The scale currently rendered, derived from the host's own attributes. */
function currentScaleOf(frame: HTMLElement | null, pane: HTMLElement | null): number {
  if (frame === null) return 1
  if (frame.getAttribute('data-document-zoom-mode') === 'fit-width') return fitScaleOf(frame, pane)
  const raw = Number.parseFloat(frame.style.getPropertyValue('--document-zoom'))
  return Number.isFinite(raw) && raw > 0 ? raw : 1
}

/** Scale the host is currently rendering (its inline --document-zoom wins for both modes). */
function renderedScaleOf(frame: HTMLElement | null, pane: HTMLElement | null): number {
  if (frame === null) return 1
  const raw = Number.parseFloat(frame.style.getPropertyValue('--document-zoom'))
  return Number.isFinite(raw) && raw > 0 ? raw : currentScaleOf(frame, pane)
}

/**
 * Drive the host's own zoom gesture instead of writing its CSS variables.
 *
 * The host keeps the authoritative scale in a ref and re-applies it from React
 * state on every render, so a CSS-only override snaps back as soon as the
 * controls re-render. Its scrollport already listens for ctrl+wheel zoom and
 * commits the settled scale to the tab preference, so we replay that gesture
 * with synthetic wheel events until the requested scale is reached.
 */
function zoomTo(frame: HTMLElement | null, pane: HTMLElement | null, target: number): number {
  if (frame === null) return 1
  const scrollport = scrollportOf(frame)
  if (scrollport === null) return renderedScaleOf(frame, pane)
  const wanted = Math.min(HOST_MAX_ZOOM, Math.max(HOST_MIN_ZOOM, target))
  for (let guard = 0; guard < 64; guard += 1) {
    const current = renderedScaleOf(frame, pane)
    if (!(current > 0)) break
    const ratio = wanted / current
    if (Math.abs(ratio - 1) < 0.01) break
    const delta = Math.max(-40, Math.min(40, -Math.log(ratio) / 0.01))
    if (!Number.isFinite(delta) || delta === 0) break
    const rect = scrollport.getBoundingClientRect()
    scrollport.dispatchEvent(new WheelEvent('wheel', {
      ctrlKey: true,
      deltaY: delta,
      bubbles: true,
      cancelable: true,
      clientX: rect.left + rect.width / 2,
      clientY: rect.top + rect.height / 2,
    }))
    if (renderedScaleOf(frame, pane) === current) break
  }
  return renderedScaleOf(frame, pane)
}

/** Pick a download filename: prefer a filename inside the alt text, else synthesize one. */
function imageName(alt: string | null, mediaType: string): string {
  const fromAlt = /[\w.-]+\.(?:png|jpe?g|gif|webp|bmp|svg|ico)/i.exec(alt ?? '')
  if (fromAlt !== null) return fromAlt[0]
  const subtype = mediaType.split('/')[1]?.replace('jpeg', 'jpg').replace(/[^a-z0-9].*$/, '') || 'png'
  return `image.${subtype}`
}

/** Snapshot the visible image as a copy/download source. */
async function imageSourceOf(root: HTMLElement): Promise<FileActionSource | null> {
  const image = root.querySelector<HTMLImageElement>('[data-image-preview] img')
  const url = image?.currentSrc || image?.src || ''
  if (url === '') return null
  let blob: Blob | undefined
  try { blob = await fetch(url).then((response) => response.blob()) } catch { blob = undefined }
  const mediaType = blob?.type && blob.type.startsWith('image/') ? blob.type : 'image/png'
  return {
    url,
    name: imageName(image?.getAttribute('alt') ?? null, mediaType),
    mediaType,
    ...(blob !== undefined ? { read: () => Promise.resolve(blob as Blob) } : {}),
  }
}

interface Snapshot {
  readonly url: string
  readonly left: number
  readonly top: number
  readonly width: number
  readonly height: number
  readonly borderRadius: string
}

/** The decoded image currently visible in the host preview, if any. */
function readyImageOf(root: HTMLElement): HTMLImageElement | null {
  const surface = root.querySelector<HTMLElement>('[data-document-zoom-surface]:not([hidden])')
  const image = surface?.querySelector('img')
  return image !== null && image !== undefined && image.complete && image.naturalWidth > 0 ? image : null
}

/**
 * Hold the last decoded frame over the preview while the host swaps to the next
 * image. Host `ImageBody` unmounts `ZoomViewport` on every source change and
 * shows a transparent loading indicator until the next blob URL decodes; on a
 * dark theme with a bright image that gap reads as a full-pane white flash.
 */
function DoubleBuffer({ root }: { readonly root: HTMLElement }): JSX.Element | null {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null)
  const [buffering, setBuffering] = useState(false)
  const keepRef = useRef<Snapshot | null>(null)
  const sourceRef = useRef<string>('')

  useEffect(() => {
    let disposed = false
    let raf = 0
    let pendingSince = 0

    const capture = (image: HTMLImageElement): void => {
      const rect = image.getBoundingClientRect()
      const content = root.getBoundingClientRect()
      if (rect.width < 4 || rect.height < 4) return
      const scale = Math.min(1, BUFFER_MAX_EDGE / Math.max(rect.width, rect.height))
      const width = Math.max(1, Math.round(rect.width * scale))
      const height = Math.max(1, Math.round(rect.height * scale))
      try {
        const canvas = document.createElement('canvas')
        canvas.width = width
        canvas.height = height
        const context = canvas.getContext('2d')
        if (context === null) return
        context.drawImage(image, 0, 0, width, height)
        const url = canvas.toDataURL('image/webp', 0.86)
        if (!url.startsWith('data:image/')) return
        const next: Snapshot = {
          url,
          left: rect.left - content.left,
          top: rect.top - content.top,
          width: rect.width,
          height: rect.height,
          borderRadius: getComputedStyle(image).borderRadius,
        }
        const previous = keepRef.current
        keepRef.current = next
        setSnapshot(next)
        sourceRef.current = image.currentSrc || image.src
        if (previous !== null && previous.url.startsWith('blob:')) URL.revokeObjectURL(previous.url)
      } catch {
        /* a canvas/CSP failure only loses the buffer, never the host preview */
      }
    }

    const sync = (): void => {
      if (disposed) return
      const image = readyImageOf(root)
      if (image !== null) {
        const url = image.currentSrc || image.src
        if (url !== sourceRef.current || keepRef.current === null) capture(image)
        pendingSince = 0
        setBuffering(false)
        root.removeAttribute('data-ilp-buffer')
      } else if (keepRef.current !== null) {
        const now = performance.now()
        if (pendingSince === 0) pendingSince = now
        const show = now - pendingSince < BUFFER_MAX_WAIT_MS
        setBuffering(show)
        if (show) root.setAttribute('data-ilp-buffer', '1')
        else root.removeAttribute('data-ilp-buffer')
      }
    }

    const schedule = (): void => {
      if (disposed) return
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(sync)
    }
    const observer = new MutationObserver(schedule)
    observer.observe(root, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['hidden', 'src', 'style', 'data-document-zoom-mode'],
    })
    // Catch `img.complete` flipping without a DOM attribute mutation.
    const poll = window.setInterval(() => {
      if (root.hasAttribute('data-ilp-buffer')) schedule()
    }, 30)
    schedule()
    return () => {
      disposed = true
      observer.disconnect()
      cancelAnimationFrame(raf)
      window.clearInterval(poll)
      root.removeAttribute('data-ilp-buffer')
      const kept = keepRef.current
      if (kept !== null && kept.url.startsWith('blob:')) URL.revokeObjectURL(kept.url)
    }
  }, [root])

  if (!buffering || snapshot === null) return null
  return createElement('img', {
    className: 'dsh-ilp-rp-buffer',
    src: snapshot.url,
    alt: '',
    'aria-hidden': 'true',
    style: {
      left: `${snapshot.left}px`,
      top: `${snapshot.top}px`,
      width: `${snapshot.width}px`,
      height: `${snapshot.height}px`,
      borderRadius: snapshot.borderRadius,
    },
  })
}

/** The floating pill rendered into one image preview content root. */
function RightPaneCapsule({ root, env }: { readonly root: HTMLElement; readonly env: ViewerEnv }): JSX.Element {
  const { t, notify, getFileActions } = env
  const [scale, setScale] = useState<number>(() => currentScaleOf(frameOf(root), paneOf(frameOf(root) ?? root)))
  /** True while the pill is holding a fit-to-pane state (re-applied on resize). */
  const fitIntent = useRef(false)

  const ensureFit = useCallback((): void => {
    const frame = frameOf(root)
    if (frame === null) return
    if (frame.getAttribute('data-document-zoom-mode') !== 'fit-width') {
      frame.setAttribute('data-document-zoom-mode', 'fit-width')
      frame.style.removeProperty('--document-zoom')
    }
  }, [root])
  const sync = useCallback((): void => {
    const frame = frameOf(root)
    const pane = frame === null ? null : paneOf(frame)
    if (fitIntent.current && frame !== null) {
      ensureFit()
      setScale(fitScaleOf(frame, pane))
      return
    }
    setScale(currentScaleOf(frame, pane))
  }, [ensureFit, root])

  useEffect(() => {
    let boundScrollport: HTMLElement | null = null
    let resize: ResizeObserver | undefined

    const onWheel = (event: WheelEvent): void => {
      if (event.ctrlKey) return
      const frame = frameOf(root)
      const pane = frame === null ? null : paneOf(frame)
      const scrollport = frame === null ? null : scrollportOf(frame)
      if (scrollport === null || frame === null) return
      fitIntent.current = false
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? scrollport.clientHeight : 1
      // Host maps deltaY through exp(-delta * 0.01); a raw wheel notch (100px) would jump
      // ~50% in one go, so scale it down to a gentle per-notch step (~12%).
      const delta = Math.max(-12, Math.min(12, event.deltaY * unit * WHEEL_SENSITIVITY))
      if (delta === 0) return
      event.preventDefault()
      const rect = scrollport.getBoundingClientRect()
      scrollport.dispatchEvent(new WheelEvent('wheel', {
        ctrlKey: true,
        deltaY: delta,
        bubbles: true,
        cancelable: true,
        clientX: event.clientX || rect.left + rect.width / 2,
        clientY: event.clientY || rect.top + rect.height / 2,
      }))
    }

    const bind = (): void => {
      const frame = frameOf(root)
      const scrollport = frame === null ? null : scrollportOf(frame)
      if (scrollport !== boundScrollport) {
        boundScrollport?.removeEventListener('wheel', onWheel)
        boundScrollport = scrollport
        resize?.disconnect()
        resize = undefined
        if (scrollport !== null) {
          scrollport.addEventListener('wheel', onWheel, { passive: false })
          if (typeof ResizeObserver !== 'undefined') {
            resize = new ResizeObserver(sync)
            resize.observe(scrollport)
          }
        }
      }
      sync()
    }
    const observer = new MutationObserver(bind)
    observer.observe(root, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['style', 'data-document-zoom-mode'],
    })
    bind()
    return () => {
      observer.disconnect()
      boundScrollport?.removeEventListener('wheel', onWheel)
      resize?.disconnect()
    }
  }, [root, sync])

  /** Any manual zoom drops the fit-intent so resize no longer overrides it. */
  const applyZoom = (target: number): void => {
    fitIntent.current = false
    const frame = frameOf(root)
    setScale(zoomTo(frame, frame === null ? null : paneOf(frame), target))
  }

  /** Fit the image to the pane width directly, without opening the host's menu. */
  const fit = (): void => {
    fitIntent.current = true
    ensureFit()
    const frame = frameOf(root)
    setScale(frame === null ? 1 : fitScaleOf(frame, frame === null ? null : paneOf(frame)))
  }

  const fileActions = getFileActions?.()
  const canAct = fileActions !== undefined
  const doCopy = async (): Promise<void> => {
    if (fileActions === undefined) return
    try {
      const source = await imageSourceOf(root)
      if (source === null) return
      await fileActions.copyImage(source)
      notify?.(t('copied'), true)
    } catch { notify?.(t('copyFailed'), false) }
  }
  const doDownload = async (): Promise<void> => {
    if (fileActions === undefined) return
    try {
      const source = await imageSourceOf(root)
      if (source === null) return
      const result = await fileActions.save(source, 'download')
      if (result.status !== 'cancelled') notify?.(t('downloadStarted'), true)
    } catch { notify?.(t('downloadFailed'), false) }
  }

  const pct = `${String(Math.round(scale * 100))}%`
  return createElement(
    'div',
    { className: 'dsh-ilp-rp', role: 'toolbar', 'aria-label': t('image') },
    createElement(
      'div',
      { className: 'dsh-ilp-toolbar' },
      createElement('button', {
        type: 'button', className: 'dsh-ilp-btn', title: t('zoomOut'), 'aria-label': t('zoomOut'),
        onClick: () => {
          const frame = frameOf(root)
          applyZoom(renderedScaleOf(frame, frame === null ? null : paneOf(frame)) / STEP)
        },
      }, createElement(ZoomOutGlyph, { size: 18 })),
      createElement('button', {
        type: 'button', className: 'dsh-ilp-pct', title: t('reset100'), 'aria-label': t('reset100'),
        onClick: () => { applyZoom(1) },
      }, pct),
      createElement('button', {
        type: 'button', className: 'dsh-ilp-btn', title: t('zoomIn'), 'aria-label': t('zoomIn'),
        onClick: () => {
          const frame = frameOf(root)
          applyZoom(renderedScaleOf(frame, frame === null ? null : paneOf(frame)) * STEP)
        },
      }, createElement(ZoomInGlyph, { size: 18 })),
      createElement('span', { className: 'dsh-ilp-div', 'aria-hidden': 'true' }),
      createElement('button', {
        type: 'button', className: 'dsh-ilp-btn', title: t('fit'), 'aria-label': t('fit'), onClick: fit,
      }, createElement(IconFullscreenOutlineRegular, { size: 17 })),
      createElement('span', { className: 'dsh-ilp-div', 'aria-hidden': 'true' }),
      createElement('button', {
        type: 'button', className: 'dsh-ilp-btn', title: t('copy'), 'aria-label': t('copy'),
        disabled: !canAct, onClick: () => { void doCopy() },
      }, createElement(IconCopyOutlineRegular, { size: 17 })),
      createElement('button', {
        type: 'button', className: 'dsh-ilp-btn', title: t('download'), 'aria-label': t('download'),
        disabled: !canAct, onClick: () => { void doDownload() },
      }, createElement(IconDownloadOutlineRegular, { size: 17 })),
    ),
  )
}

/** Bottom stack: same-folder filmstrip above the action pill, plus the buffer layer. */
function RightPaneEnhancement({ root, env, services }: {
  readonly root: HTMLElement
  readonly env: ViewerEnv
  readonly services: RightPaneServices
}): JSX.Element {
  // Re-read the feature switch when cockpit settings change.
  const [, setRevision] = useState(0)
  useEffect(() => services.subscribe?.(() => setRevision(value => value + 1)), [services])
  return createElement(
    'div',
    { className: 'dsh-ilp-rp-layer', style: { display: 'contents' } },
    createElement(DoubleBuffer, { root }),
    createElement(
      'div',
      { className: 'dsh-ilp-rp-bottom' },
      services.showFolderStrip?.() === false ? null : createElement(FolderStrip, { root, services, t: env.t }),
      createElement(RightPaneCapsule, { root, env }),
    ),
  )
}

interface Mounted {
  readonly root: Root
  readonly host: HTMLElement
  readonly pane: HTMLElement
  /** Last known image identity, used only when the loading header has no path yet. */
  lastImage: string | undefined
}

/** Basename of either a `dsh-resource://file/session/...` address or a display path. */
function basenameOf(value: string): string {
  return value.slice(value.lastIndexOf('/') + 1)
}

/**
 * Identify the image tab a preview content root belongs to, or `undefined` when
 * it is not an image. The host omits `data-textpreview-url` while the next image
 * is loading (`data-textpreview-state="loading"`), so fall back to the header's
 * `data-textpreview-path` (present in every state) rather than unmounting the
 * enhancement — that would destroy the double buffer and the bottom strip.
 * @param pane - the `[data-textpreview-content]` root.
 * @param remembered - last known image identity for this pane.
 * @returns the current image address/path while the pane is an image tab.
 */
function imageIdentityOf(pane: HTMLElement, remembered: string | undefined): string | undefined {
  if (pane.querySelector('[data-textpreview-unsupported]') !== null) return undefined
  const address = pane.closest<HTMLElement>('[data-textpreview-url]')?.getAttribute('data-textpreview-url')
  if (address !== null && address !== undefined) {
    const parsed = parseSessionFileAddress(address)
    if (parsed === undefined) return undefined
    return imageMediaTypeOf(basenameOf(parsed.path)) !== undefined ? address : undefined
  }
  const frame = pane.closest<HTMLElement>('[data-textpreview-state]')
  if (frame?.getAttribute('data-textpreview-state') !== 'loading') return undefined
  const shownPath = frame.querySelector<HTMLElement>('[data-textpreview-path]')?.getAttribute('data-textpreview-path') ?? ''
  const shownName = basenameOf(shownPath)
  if (shownName !== '') return imageMediaTypeOf(shownName) !== undefined ? shownPath : undefined
  return remembered !== undefined && imageMediaTypeOf(basenameOf(remembered)) !== undefined ? remembered : undefined
}

/**
 * Watch the document for image preview panes and mirror the enhancement into
 * each one.
 * @param env - shared viewer environment (translator, file actions, toasts).
 * @param services - optional host services for the same-folder filmstrip.
 * @returns a disposer that unmounts every root and stops observing.
 */
export function startRightPane(env: ViewerEnv, services: RightPaneServices = {}): () => void {
  if (typeof document === 'undefined') return () => { /* nothing to observe */ }
  const mounted = new Map<HTMLElement, Mounted>()

  const unmount = (host: HTMLElement): void => {
    const entry = mounted.get(host)
    if (entry === undefined) return
    mounted.delete(host)
    try { entry.root.unmount() } catch { /* already gone */ }
    if (host.parentNode !== null) host.parentNode.removeChild(host)
  }

  const scan = (): void => {
    const panes = new Set<HTMLElement>()
    for (const entry of mounted.values()) panes.add(entry.pane)
    for (const pane of Array.from(document.querySelectorAll<HTMLElement>('[data-textpreview-content]'))) {
      if (panes.has(pane) || !pane.isConnected) continue
      const identity = imageIdentityOf(pane, undefined)
      if (identity === undefined) continue
      const host = document.createElement('div')
      host.className = 'dsh-ilp-rp-host'
      pane.appendChild(host)
      const root = createRoot(host)
      mounted.set(host, { root, host, pane, lastImage: identity })
      panes.add(pane)
      root.render(createElement(RightPaneEnhancement, { root: pane, env, services }))
    }
    for (const [host, entry] of Array.from(mounted.entries())) {
      const identity = entry.pane.isConnected ? imageIdentityOf(entry.pane, entry.lastImage) : undefined
      if (identity === undefined) unmount(host)
      else entry.lastImage = identity
    }
  }

  let scheduled = false
  const schedule = (): void => {
    if (scheduled) return
    scheduled = true
    queueMicrotask(() => { scheduled = false; scan() })
  }

  const observer = new MutationObserver(schedule)
  observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-textpreview-url'] })
  scan()

  return () => {
    observer.disconnect()
    for (const host of Array.from(mounted.keys())) unmount(host)
  }
}
