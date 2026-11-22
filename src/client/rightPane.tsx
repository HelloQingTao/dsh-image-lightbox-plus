/**
 * Right-hand document pane enhancement.
 *
 * The host opens a presented/workspace image in the right sidebar by mounting
 * its document preview (`[data-document-zoom-frame]` containing an
 * `[data-image-preview]` frame). That preview has zoom/pinch/pan and a
 * right-click copy/download menu, but no visible copy / download / reset-to-100%
 * controls. We attach the same floating pill used by the in-chat viewer to the
 * top of that pane, driving the host's own `--document-zoom` variable so its
 * fit/scale layout keeps working, and hide the host's now-redundant zoom
 * controls while our pill is present.
 *
 * The pill is a separate React root appended to the zoom frame. Mount/unmount
 * is driven by a MutationObserver over the document, so opening or closing a
 * tab needs no code on the host side.
 * @module
 */
import { createElement } from 'react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import {
  IconCopyOutlineRegular,
  IconDownloadOutlineRegular,
  IconFullscreenOutlineRegular,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { FileActionSource, ViewerEnv } from './Viewer.tsx'
import { ZoomInGlyph, ZoomOutGlyph } from './icons.tsx'

/** Zoom step applied by the pill; the host clamps the actual range. */
const STEP = 1.25
/** Host document zoom range (DOCUMENT_ZOOM in the UI primitives). */
const HOST_MIN_ZOOM = 0.25
const HOST_MAX_ZOOM = 4
/** Wheel sensitivity: keeps a normal mouse notch to a small, predictable zoom step. */
const WHEEL_SENSITIVITY = 0.12

/** Locate the zoom frame that owns an image preview pane. */
function frameOf(pane: HTMLElement): HTMLElement | null {
  return pane.closest('[data-document-zoom-frame]')
}

/** The scrollport whose width drives fit-to-pane. */
function scrollportOf(frame: HTMLElement): HTMLElement | null {
  return frame.querySelector<HTMLElement>('[data-document-zoom-scrollport]')
}

/** Intrinsic pixel width the host records on the zoom surface. */
function intrinsicWidthOf(frame: HTMLElement, pane: HTMLElement): number {
  const surface = pane.querySelector<HTMLElement>('[data-document-zoom-surface]') ?? pane
  const declared = Number.parseFloat(surface.style.getPropertyValue('--document-zoom-width'))
  if (Number.isFinite(declared) && declared > 0) return declared
  const image = pane.querySelector('img')
  return image?.naturalWidth ?? 0
}

/** Fit-to-pane scale the host's CSS would use (never upscales past 100%). */
function fitScaleOf(frame: HTMLElement, pane: HTMLElement): number {
  const scrollport = scrollportOf(frame)
  const intrinsic = intrinsicWidthOf(frame, pane)
  if (scrollport === null || intrinsic <= 0) return 1
  return Math.min(1, Math.max(1, scrollport.clientWidth - 24) / intrinsic)
}

/** The scale currently rendered, derived from the host's own attributes. */
function currentScaleOf(frame: HTMLElement, pane: HTMLElement): number {
  if (frame.getAttribute('data-document-zoom-mode') === 'fit-width') return fitScaleOf(frame, pane)
  const raw = Number.parseFloat(frame.style.getPropertyValue('--document-zoom'))
  return Number.isFinite(raw) && raw > 0 ? raw : 1
}

/** Scale the host is currently rendering (its inline --document-zoom wins for both modes). */
function renderedScaleOf(frame: HTMLElement, pane: HTMLElement): number {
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
function zoomTo(frame: HTMLElement, pane: HTMLElement, target: number): number {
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
async function imageSourceOf(pane: HTMLElement): Promise<FileActionSource | null> {
  const image = pane.querySelector('img')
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

/** The floating pill rendered into one image pane. */
function RightPaneCapsule({ frame, pane, env }: { frame: HTMLElement; pane: HTMLElement; env: ViewerEnv }): JSX.Element {
  const { t, notify, getFileActions } = env
  const [scale, setScale] = useState<number>(() => currentScaleOf(frame, pane))
  /** True while the pill is holding a fit-to-pane state (re-applied on resize). */
  const fitIntent = useRef(false)

  const ensureFit = useCallback((): void => {
    if (frame.getAttribute('data-document-zoom-mode') !== 'fit-width') {
      frame.setAttribute('data-document-zoom-mode', 'fit-width')
      frame.style.removeProperty('--document-zoom')
    }
  }, [frame])
  const sync = useCallback((): void => {
    if (fitIntent.current) { ensureFit(); setScale(fitScaleOf(frame, pane)); return }
    setScale(currentScaleOf(frame, pane))
  }, [ensureFit, frame, pane])

  useEffect(() => {
    const observer = new MutationObserver(sync)
    observer.observe(frame, { attributes: true, attributeFilter: ['style', 'data-document-zoom-mode'] })
    const scrollport = scrollportOf(frame)
    const onResize = (): void => {
      if (fitIntent.current) { ensureFit(); setScale(fitScaleOf(frame, pane)); return }
      sync()
    }
    const resize = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(onResize)
    if (scrollport !== null) resize?.observe(scrollport)
    sync()
    return () => { observer.disconnect(); resize?.disconnect() }
  }, [ensureFit, frame, pane, sync])

  /** Any manual zoom drops the fit-intent so resize no longer overrides it. */
  const applyZoom = (target: number): void => {
    fitIntent.current = false
    setScale(zoomTo(frame, pane, target))
  }

  /** Fit the image to the pane width directly, without opening the host's menu. */
  const fit = (): void => {
    fitIntent.current = true
    ensureFit()
    setScale(fitScaleOf(frame, pane))
  }

  useEffect(() => {
    const scrollport = scrollportOf(frame)
    if (scrollport === null) return
    const onWheel = (event: WheelEvent): void => {
      if (event.ctrlKey) return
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
    scrollport.addEventListener('wheel', onWheel, { passive: false })
    return () => { scrollport.removeEventListener('wheel', onWheel) }
  }, [frame])

  const fileActions = getFileActions?.()
  const canAct = fileActions !== undefined
  const doCopy = async (): Promise<void> => {
    if (fileActions === undefined) return
    try {
      const source = await imageSourceOf(pane)
      if (source === null) return
      await fileActions.copyImage(source)
      notify?.(t('copied'), true)
    } catch { notify?.(t('copyFailed'), false) }
  }
  const doDownload = async (): Promise<void> => {
    if (fileActions === undefined) return
    try {
      const source = await imageSourceOf(pane)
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
        onClick: () => { applyZoom(renderedScaleOf(frame, pane) / STEP) },
      }, createElement(ZoomOutGlyph, { size: 18 })),
      createElement('button', {
        type: 'button', className: 'dsh-ilp-pct', title: t('reset100'), 'aria-label': t('reset100'),
        onClick: () => { applyZoom(1) },
      }, pct),
      createElement('button', {
        type: 'button', className: 'dsh-ilp-btn', title: t('zoomIn'), 'aria-label': t('zoomIn'),
        onClick: () => { applyZoom(renderedScaleOf(frame, pane) * STEP) },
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

interface Mounted {
  readonly root: Root
  readonly host: HTMLElement
  readonly frame: HTMLElement
}

/**
 * Watch the document for image panes and mirror the pill into each one.
 * @param env - shared viewer environment (translator, file actions, toasts).
 * @returns a disposer that unmounts every pill and stops observing.
 */
export function startRightPane(env: ViewerEnv): () => void {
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
    const frames = new Set<HTMLElement>()
    for (const entry of mounted.values()) frames.add(entry.frame)
    for (const pane of Array.from(document.querySelectorAll<HTMLElement>('[data-image-preview]'))) {
      const frame = frameOf(pane)
      if (frame === null || frames.has(frame) || !frame.isConnected) continue
      const host = document.createElement('div')
      host.className = 'dsh-ilp-rp-host'
      frame.appendChild(host)
      const root = createRoot(host)
      mounted.set(host, { root, host, frame })
      frames.add(frame)
      root.render(createElement(RightPaneCapsule, { frame, pane, env }))
    }
    for (const [host, entry] of Array.from(mounted.entries())) {
      const live = entry.frame.isConnected && entry.frame.querySelector('[data-image-preview]') !== null
      if (!live) unmount(host)
    }
  }

  let scheduled = false
  const schedule = (): void => {
    if (scheduled) return
    scheduled = true
    queueMicrotask(() => { scheduled = false; scan() })
  }

  const observer = new MutationObserver(schedule)
  observer.observe(document.body, { childList: true, subtree: true })
  scan()

  return () => {
    observer.disconnect()
    for (const host of Array.from(mounted.keys())) unmount(host)
  }
}
