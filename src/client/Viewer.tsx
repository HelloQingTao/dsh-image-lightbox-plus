/**
 * The enhanced image gallery + viewer.
 *
 * `ImageGallery` is the slot component: it renders the same thumbnails the
 * shipped gallery does (single / cropped tile / contained thumbnail) and opens
 * our own lightbox, which adds zoom, reset-to-100%, fit-to-window, copy,
 * download and a left/right multi-image switcher (thumbnail strip) in a bottom
 * floating pill. Right-click still delegates to the host's file-action menu
 * through `getTriggerProps`.
 *
 * Multi-image behaviour: every image that shares the same message is collected
 * into one gallery — clicking any of them opens that message's whole set, with
 * a thumbnail strip to jump between them (wraps around; each switch resets the
 * zoom to fit). Single images show no switcher at all.
 * @module
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  DraggableImage as MaybeDraggable,
  IconCloseOutlineRegular,
  IconCopyOutlineRegular,
  IconDownloadOutlineRegular,
  IconFullscreenOutlineRegular,
  IconLoadingOutlineRegular,
  IconRefreshOutlineRegular,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { MessageKey, Translator } from './i18n.ts'
import { ZoomInGlyph, ZoomOutGlyph } from './icons.tsx'

/* eslint-disable @typescript-eslint/no-explicit-any */

/** A durable attachment reference or a submission-echo preview. */
export interface ImageSource {
  attachment?: any
  label?: string
  preview?: { url: string; name?: string; width?: number; height?: number }
}

/** One resolved frame of a gallery (a loaded URL + its caption). */
export interface GalleryItem {
  url: string
  label: string
  name?: string
  mediaType?: string
}

/** Authorized loader for a durable attachment; `peek` reads a cached URL. */
export interface ImageLoader {
  (attachment: any): Promise<string>
  peek?: (attachment: any) => string | null | undefined
}

/** Original-byte operation source (mirrors the host FileActionSource). */
export interface FileActionSource {
  url: string
  read?: (signal: AbortSignal) => Promise<Blob>
  name?: string
  mediaType?: string
}

/** The slice of `ctx.fileActions` the toolbar uses. */
export interface FileActions {
  copyImage(source: FileActionSource): Promise<void>
  save(source: FileActionSource, mode: 'download' | 'saveAs'): Promise<{ status: 'requested' | 'cancelled' | 'saved' }>
  canSaveAs: boolean
}

/** Collaborators the plugin closure injects into the slot component. */
export interface ViewerEnv {
  /** The host `fileDrag.actions` service (thumbnails stay drag-out-able). */
  fileDrag?: any
  /** Lazily resolve the file-action owner; absent on a shell without it. */
  getFileActions?: () => FileActions | undefined
  /** Host toast helper (`ctx.contextMenus.notify`). */
  notify?: (text: string, success?: boolean) => void
  /** Localized copy. */
  t: Translator
}

/** Full props of the slot component (owner props + injected env). */
export interface GalleryProps extends ViewerEnv {
  images: readonly ImageSource[]
  loadImage: ImageLoader
  align?: 'start' | 'end'
  compact?: boolean
  thumbnail?: boolean
  /** Whether the multi-image filmstrip (and ←/→ cycling) is enabled. */
  showStrip?: boolean
  useContextMenu?: () => { getTriggerProps: (target: unknown) => Record<string, unknown> }
}

const Draggable: any = MaybeDraggable

/** Resolve a source's display label the way the shipped gallery does. */
function labelOf(image: ImageSource, t: Translator): string {
  return image.label ?? image.preview?.name ?? image.attachment?.name ?? t('image')
}

/** Intrinsic size of an entry; a preview's size is known once intake probed it. */
function dimensionsOf(image: ImageSource): { width: number; height: number } | undefined {
  const att = image.attachment as { width?: number; height?: number } | undefined
  if (att !== undefined && typeof att.width === 'number' && typeof att.height === 'number') {
    return { width: att.width, height: att.height }
  }
  const preview = image.preview
  return preview?.width !== undefined && preview.height !== undefined
    ? { width: preview.width, height: preview.height }
    : undefined
}

/** Bounded display box for a lone image: 240px longest edge, aspect clamped to 1:4. */
function singleFit(dim: { width: number; height: number }): { width: number; height: number; objectPosition: string } {
  const natural = dim.width / dim.height
  const ratio = Math.min(4, Math.max(0.25, natural))
  const box = ratio >= 1 ? { width: 240, height: 240 / ratio } : { width: 240 * ratio, height: 240 }
  const scale = Math.min(1, dim.width / box.width, dim.height / box.height)
  return {
    width: Math.max(1, Math.round(box.width * scale)),
    height: Math.max(1, Math.round(box.height * scale)),
    objectPosition: natural < 0.25 ? 'center top' : natural > 4 ? 'left center' : 'center',
  }
}

/**
 * Build the original-byte source for copy (and as a download fallback).
 *
 * The display URL of a conversation image is a renderer-scoped `blob:` URL.
 * We fetch the bytes once so callers get a stable Blob plus a `read()` callback
 * (the host's copy path reads through it), and `blob.type` recovers the correct
 * media type when the item carried no explicit one. Download itself runs in the
 * renderer (see doDownload) because a desktop download in the main process
 * cannot follow a renderer-scoped `blob:` URL.
 */
async function actionSource(item: GalleryItem): Promise<FileActionSource> {
  let blob: Blob | undefined
  try { blob = await (await fetch(item.url)).blob() } catch { blob = undefined }
  const mediaType = item.mediaType ?? (blob?.type !== undefined && blob.type !== '' ? blob.type : undefined)
  return {
    url: item.url,
    ...(item.name !== undefined || item.label ? { name: item.name ?? item.label } : {}),
    ...(mediaType !== undefined ? { mediaType } : {}),
    ...(blob !== undefined ? { read: () => Promise.resolve(blob as Blob) } : {}),
  }
}

/** Map a media type to a file extension for the download filename. */
const EXT_BY_TYPE: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/avif': 'avif',
  'image/svg+xml': 'svg',
  'image/bmp': 'bmp',
  'image/tiff': 'tiff',
}
function extensionFor(mediaType: string, fallbackType: string): string {
  const type = (mediaType || fallbackType || '').toLowerCase()
  if (EXT_BY_TYPE[type] !== undefined) return EXT_BY_TYPE[type]
  const slash = type.indexOf('/')
  if (slash >= 0) {
    const sub = type.slice(slash + 1).split('+')[0].split(';')[0].trim()
    if (/^[a-z0-9]{1,6}$/.test(sub)) return sub === 'jpeg' ? 'jpg' : sub
  }
  return 'png'
}

/** One thumbnail: loads its URL, keeps the host right-click menu and drag-out. */
function Thumb({ image, index, loadImage, variant, env, getTriggerProps, onOpen }: {
  image: ImageSource
  index: number
  loadImage: ImageLoader
  variant: 'single' | 'tile' | 'thumbnail'
  env: ViewerEnv
  getTriggerProps?: (target: unknown) => Record<string, unknown>
  onOpen: (index: number, el: HTMLElement) => void
}): JSX.Element {
  const { t, fileDrag } = env
  const [src, setSrc] = useState<string | null>(image.preview?.url ?? null)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const loadRef = useRef(loadImage)
  loadRef.current = loadImage

  useEffect(() => {
    if (image.preview?.url !== undefined) { setSrc(image.preview.url); setFailed(false); return }
    const loader = loadRef.current
    const peeked = loader.peek?.(image.attachment)
    if (peeked) { setSrc(peeked); setFailed(false); return }
    let alive = true
    setFailed(false)
    loader(image.attachment).then((url) => { if (alive) setSrc(url) })
      .catch(() => { if (alive) { setFailed(true); setSrc(null) } })
    return () => { alive = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [image, attempt])

  const label = labelOf(image, t)
  const dims = useMemo(() => dimensionsOf(image), [image])
  const fit = variant === 'single'
    ? (dims === undefined ? { width: 240, height: 240, objectPosition: 'center' } : singleFit(dims))
    : undefined
  const frameStyle = fit === undefined ? undefined : { width: fit.width, height: fit.height }
  const imgStyle = fit === undefined ? undefined : { objectPosition: fit.objectPosition }
  const cmProps = useMemo(() => {
    if (src === null || getTriggerProps === undefined) return {}
    const mediaType = image.attachment?.mediaType as string | undefined
    return getTriggerProps({ kind: 'image', value: { url: src, name: label, ...(mediaType ? { mediaType } : {}) } })
  }, [src, getTriggerProps, label, image])

  if (src === null && !failed) {
    return (
      <div className="dsh-ilp-frame dsh-ilp-state" data-variant={variant} style={frameStyle} role="img" aria-label={t('loading')}>
        {variant === 'thumbnail'
          ? <IconLoadingOutlineRegular size={16} className="dsh-ilp-spin" />
          : <IconLoadingOutlineRegular size={14} className="dsh-ilp-spin" />}
      </div>
    )
  }
  if (failed) {
    return (
      <button
        type="button"
        className="dsh-ilp-frame dsh-ilp-state dsh-ilp-error"
        data-variant={variant}
        style={frameStyle}
        title={t('loadFailed')}
        aria-label={`${t('loadFailed')} — ${t('retry')}`}
        onClick={() => { setAttempt((n) => n + 1) }}
      >
        <IconRefreshOutlineRegular size={14} />
        {variant !== 'thumbnail' && <span className="dsh-ilp-retry">{t('retry')}</span>}
      </button>
    )
  }

  const dragName = image.preview?.name ?? image.attachment?.name ?? 'image'
  return (
    <button
      type="button"
      className="dsh-ilp-frame"
      data-variant={variant}
      style={frameStyle}
      aria-label={t('openNamed', { name: label })}
      title={t('open')}
      onClick={(event) => { onOpen(index, event.currentTarget) }}
      {...cmProps}
    >
      {Draggable
        ? <Draggable fileDrag={fileDrag} src={src} alt={label} name={dragName} style={imgStyle} />
        : <img src={src} alt={label} style={imgStyle} draggable={false} />}
    </button>
  )
}

const MIN_SCALE = 0.05
const MAX_SCALE = 8
const ZOOM_STEP = 1.25
/** Wheel sensitivity, matched to the right-hand preview: a 100px notch zooms ~12%. */
const WHEEL_SENSITIVITY = 0.12
const clampDelta = (v: number): number => Math.max(-12, Math.min(12, v))
const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v))

/** The lightbox with zoom, pan, reset, fit, copy, download and multi-image nav. */
export function Viewer({ items, startIndex = 0, env, onClose, showStrip = true }: {
  items: readonly GalleryItem[]
  startIndex?: number
  env: ViewerEnv
  onClose: () => void
  showStrip?: boolean
}): JSX.Element {
  const { t, getFileActions, notify } = env
  const stageRef = useRef<HTMLDivElement>(null)
  const imgRef = useRef<HTMLImageElement>(null)
  const restoreFocusRef = useRef<Element | null>(null)

  const [idx, setIdx] = useState(() => clamp(startIndex, 0, Math.max(0, items.length - 1)))
  const item = items[idx] ?? items[0]
  const url = item?.url ?? ''
  const label = item?.label ?? ''

  // Keep the last decoded frame/size until the next image loads, so switching
  // never blanks the stage or flashes a loading spinner.
  const [loaded, setLoaded] = useState<{ url: string; w: number; h: number } | null>(null)
  const current = loaded !== null && loaded.url === url ? loaded : null
  const nat = current ?? (loaded !== null ? { w: loaded.w, h: loaded.h } : null)
  const bufferUrl = loaded !== null && loaded.url !== url ? loaded.url : null
  const [box, setBox] = useState<{ w: number; h: number }>({ w: 0, h: 0 })
  const [scale, setScale] = useState(1)
  const [userScaled, setUserScaled] = useState(false)
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 })
  const [dragMode, setDragMode] = useState<'none' | 'grab' | 'grabbing'>('none')
  const dragStart = useRef<{ x: number; y: number; px: number; py: number } | null>(null)

  const fitScale = useMemo(() => {
    if (nat === null || box.w <= 0 || box.h <= 0) return 1
    return Math.min(box.w / nat.w, box.h / nat.h, 1)
  }, [nat, box])

  // Follow the fit scale until the user takes over.
  useEffect(() => { if (!userScaled) setScale(fitScale) }, [fitScale, userScaled])

  // Switching images resets the view (fit) so the next picture is fully visible;
  // dimensions intentionally stay at the previous frame until the new one loads.
  useEffect(() => {
    setUserScaled(false)
    setPan({ x: 0, y: 0 })
  }, [url])

  // A cached image may already be complete before React attaches onLoad.
  useEffect(() => {
    const el = imgRef.current
    if (el === null || (loaded !== null && loaded.url === url)) return
    if (el.complete && el.naturalWidth > 0 && el.naturalHeight > 0) {
      setLoaded({ url, w: el.naturalWidth, h: el.naturalHeight })
    }
  }, [loaded, url])

  // Measure the stage's usable box.
  useEffect(() => {
    const stage = stageRef.current
    if (stage === null) return
    const measure = (): void => {
      const rect = stage.getBoundingClientRect()
      setBox({ w: Math.max(0, rect.width - 80), h: Math.max(0, rect.height - 80) })
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(stage)
    return () => { ro.disconnect() }
  }, [])

  // Remember and restore focus. Focus the stage container (not the × button):
  // a focused button would suddenly show its theme-colored :focus-visible ring
  // as soon as the user presses an arrow key to switch images.
  useEffect(() => {
    restoreFocusRef.current = document.activeElement
    stageRef.current?.focus()
    return () => {
      const el = restoreFocusRef.current as HTMLElement | null
      el?.focus?.()
    }
  }, [])

  const hasMany = items.length > 1 && showStrip
  const goTo = useCallback((next: number) => {
    if (items.length === 0) return
    setIdx(((next % items.length) + items.length) % items.length)
  }, [items.length])
  const step = useCallback((delta: number) => {
    if (items.length <= 1) return
    setIdx((i) => ((i + delta) % items.length + items.length) % items.length)
  }, [items.length])

  // Warm the neighbour frames so a switch is instant.
  useEffect(() => {
    if (!hasMany) return
    for (const d of [1, -1]) {
      const n = items[(idx + d + items.length) % items.length]
      if (n?.url) { const im = new Image(); im.src = n.url }
    }
  }, [idx, items, hasMany])

  const resetView = useCallback(() => { setUserScaled(false); setPan({ x: 0, y: 0 }) }, [])
  const toHundred = useCallback(() => { setUserScaled(true); setScale(1); setPan({ x: 0, y: 0 }) }, [])
  const zoomBy = useCallback((factor: number) => {
    setUserScaled(true)
    setScale((s) => clamp(s * factor, MIN_SCALE, MAX_SCALE))
  }, [])

  const displayW = nat === null ? 0 : nat.w * scale
  const displayH = nat === null ? 0 : nat.h * scale
  const canPan = box.w > 0 && (displayW > box.w + 0.5 || displayH > box.h + 0.5)

  // Clamp pan so the image cannot be dragged fully out of view.
  useEffect(() => {
    if (!canPan) { if (pan.x !== 0 || pan.y !== 0) setPan({ x: 0, y: 0 }); return }
    const maxX = Math.max(0, (displayW - box.w) / 2 + 40)
    const maxY = Math.max(0, (displayH - box.h) / 2 + 40)
    if (Math.abs(pan.x) > maxX || Math.abs(pan.y) > maxY) {
      setPan({ x: clamp(pan.x, -maxX, maxX), y: clamp(pan.y, -maxY, maxY) })
    }
  }, [canPan, displayW, displayH, box, pan])

  // Wheel zoom (non-passive so we can preventDefault).
  useEffect(() => {
    const stage = stageRef.current
    if (stage === null) return
    const onWheel = (event: WheelEvent): void => {
      event.preventDefault()
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? window.innerHeight : 1
      const delta = clampDelta(event.deltaY * unit * WHEEL_SENSITIVITY)
      if (delta === 0) return
      const factor = Math.exp(-delta * 0.01)
      setUserScaled(true)
      setScale((s) => clamp(s * factor, MIN_SCALE, MAX_SCALE))
    }
    stage.addEventListener('wheel', onWheel, { passive: false })
    return () => { stage.removeEventListener('wheel', onWheel) }
  }, [])

  // Keyboard shortcuts.
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') { event.preventDefault(); onClose(); return }
      if (event.key === '+' || event.key === '=') { event.preventDefault(); zoomBy(ZOOM_STEP); return }
      if (event.key === '-' || event.key === '_') { event.preventDefault(); zoomBy(1 / ZOOM_STEP); return }
      if (event.key === '0') { event.preventDefault(); toHundred(); return }
      if (event.key === 'f' || event.key === 'F') { event.preventDefault(); resetView(); return }
      if (hasMany && event.key === 'ArrowRight') { event.preventDefault(); step(1); return }
      if (hasMany && event.key === 'ArrowLeft') { event.preventDefault(); step(-1); return }
      if (event.key === 'Tab') {
        // Keep focus within the dialog: only the close button and the toolbar are focusable.
        const focusables = stageRef.current?.querySelectorAll<HTMLElement>('button:not([disabled])')
        if (focusables === undefined || focusables.length === 0) return
        const list = Array.from(focusables)
        const first = list[0]
        const last = list[list.length - 1]
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus() }
        else if (event.shiftKey && document.activeElement === stageRef.current) { event.preventDefault(); last.focus() }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus() }
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => { window.removeEventListener('keydown', onKey, true) }
  }, [onClose, zoomBy, toHundred, resetView, hasMany, step])

  const onPointerDown = (event: React.PointerEvent<HTMLImageElement>): void => {
    if (!canPan || event.button !== 0) return
    event.preventDefault()
    dragStart.current = { x: event.clientX, y: event.clientY, px: pan.x, py: pan.y }
    setDragMode('grabbing')
    event.currentTarget.setPointerCapture(event.pointerId)
  }
  const onPointerMove = (event: React.PointerEvent<HTMLImageElement>): void => {
    const start = dragStart.current
    if (start === null) return
    setPan({ x: start.px + (event.clientX - start.x), y: start.py + (event.clientY - start.y) })
  }
  const endPan = (event: React.PointerEvent<HTMLImageElement>): void => {
    if (dragStart.current === null) return
    dragStart.current = null
    setDragMode('none')
    try { event.currentTarget.releasePointerCapture(event.pointerId) } catch { /* ignore */ }
  }

  const fileActions = getFileActions?.()
  const canCopy = fileActions !== undefined
  const doCopy = async (): Promise<void> => {
    if (fileActions === undefined || item === undefined) return
    try { await fileActions.copyImage(await actionSource(item)); notify?.(t('copied'), true) }
    catch { notify?.(t('copyFailed'), false) }
  }
  const doDownload = async (): Promise<void> => {
    if (item === undefined) return
    try {
      let blob: Blob | undefined
      try { blob = await (await fetch(item.url)).blob() } catch { blob = undefined }
      const mediaType = item.mediaType ?? (blob !== undefined && blob.type !== '' ? blob.type : '')
      const baseName = item.name ?? (label || t('image'))
      const fileName = /\.[a-z0-9]{1,6}$/i.test(baseName)
        ? baseName
        : `${baseName}.${extensionFor(mediaType, blob?.type ?? '')}`
      if (blob !== undefined) {
        // The display URL of a conversation image is a renderer-scoped `blob:`.
        // A desktop download runs in the main process and cannot follow that
        // blob URL (the native `#dsh-download` correlation breaks), so trigger
        // the download here in the renderer instead — same bytes, guaranteed path.
        const url = URL.createObjectURL(blob)
        const anchor = document.createElement('a')
        anchor.href = url
        anchor.download = fileName
        anchor.rel = 'noopener'
        document.body.append(anchor)
        anchor.click()
        anchor.remove()
        window.setTimeout(() => { URL.revokeObjectURL(url) }, 60000)
        notify?.(t('downloadStarted'), true)
        return
      }
      if (fileActions === undefined) { notify?.(t('downloadFailed'), false); return }
      const result = await fileActions.save({ url: item.url, name: fileName, ...(mediaType !== '' ? { mediaType } : {}) }, 'download')
      if (result.status !== 'cancelled') notify?.(t('downloadStarted'), true)
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error)
      notify?.(`${t('downloadFailed')}${detail !== '' ? `: ${detail.slice(0, 100)}` : ''}`, false)
    }
  }

  const percent = Math.round(scale * 100)
  const pctLabel = `${percent}%`
  const imgMode = dragMode === 'grabbing' ? 'grabbing' : canPan ? 'grab' : undefined

  return createPortal(
    <div className="dsh-ilp-backdrop" role="dialog" aria-modal="true" aria-label={label}>
      <div className="dsh-ilp-stage" ref={stageRef} tabIndex={-1}>
        <div className="dsh-ilp-mask" onMouseDown={onClose} />
        {nat === null && bufferUrl === null && (
          <div className="dsh-ilp-state" style={{ position: 'absolute', inset: 0, zIndex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--dsw-alias-label-primary)' }}>
            <IconLoadingOutlineRegular size={22} className="dsh-ilp-spin" />
          </div>
        )}
        {bufferUrl !== null && (
          <div className="dsh-ilp-buffer" aria-hidden="true">
            <img
              className="dsh-ilp-img"
              src={bufferUrl}
              alt=""
              draggable={false}
              style={{
                width: nat === null ? 'auto' : `${nat.w}px`,
                height: nat === null ? 'auto' : `${nat.h}px`,
                transform: `translate(${pan.x}px, ${pan.y}px) scale(${scale})`,
              }}
            />
          </div>
        )}
        <img
          ref={imgRef}
          className="dsh-ilp-img"
          data-mode={imgMode}
          src={url}
          alt={label}
          draggable={false}
          style={{
            width: nat === null ? 'auto' : `${nat.w}px`,
            height: nat === null ? 'auto' : `${nat.h}px`,
            transform: `translate(${pan.x}px, ${pan.y}px) scale(${scale})`,
            opacity: current === null ? 0 : 1,
            pointerEvents: current === null ? 'none' : undefined,
          }}
          onLoad={(event) => {
            const el = event.currentTarget
            if (el.naturalWidth > 0 && el.naturalHeight > 0) setLoaded({ url, w: el.naturalWidth, h: el.naturalHeight })
          }}
          onError={() => { /* keep spinner-free; the image simply stays sized */ }}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={endPan}
          onPointerCancel={endPan}
          onDoubleClick={() => { if (userScaled) resetView(); else toHundred() }}
        />
        <div className="dsh-ilp-bottom">
          {hasMany && (
            <div className="dsh-ilp-strip" role="tablist" aria-label={label}>
              {items.map((it, i) => (
                <button
                  key={`${it.url}-${i}`}
                  type="button"
                  role="tab"
                  className="dsh-ilp-thumb"
                  data-on={i === idx ? '1' : undefined}
                  aria-selected={i === idx}
                  aria-label={it.label}
                  title={it.label}
                  onClick={() => { goTo(i) }}
                >
                  <img src={it.url} alt="" draggable={false} />
                </button>
              ))}
            </div>
          )}
          <div className="dsh-ilp-toolbar" role="toolbar" aria-label={label}>
            <button type="button" className="dsh-ilp-btn" title={t('zoomOut')} aria-label={t('zoomOut')} onClick={() => { zoomBy(1 / ZOOM_STEP) }}>
              <ZoomOutGlyph size={18} />
            </button>
            <button type="button" className="dsh-ilp-pct" title={t('reset100')} aria-label={t('reset100')} onClick={toHundred}>
              {pctLabel}
            </button>
            <button type="button" className="dsh-ilp-btn" title={t('zoomIn')} aria-label={t('zoomIn')} onClick={() => { zoomBy(ZOOM_STEP) }}>
              <ZoomInGlyph size={18} />
            </button>
            <span className="dsh-ilp-div" aria-hidden="true" />
            <button type="button" className="dsh-ilp-btn" title={t('fit')} aria-label={t('fit')} onClick={resetView}>
              <IconFullscreenOutlineRegular size={17} />
            </button>
            <span className="dsh-ilp-div" aria-hidden="true" />
            <button type="button" className="dsh-ilp-btn" title={t('copy')} aria-label={t('copy')} disabled={!canCopy} onClick={() => { void doCopy() }}>
              <IconCopyOutlineRegular size={17} />
            </button>
            <button type="button" className="dsh-ilp-btn" title={t('download')} aria-label={t('download')} disabled={!canCopy} onClick={() => { void doDownload() }}>
              <IconDownloadOutlineRegular size={17} />
            </button>
            <span className="dsh-ilp-div" aria-hidden="true" />
            <button
              type="button"
              className="dsh-ilp-btn"
              title={t('close')}
              aria-label={t('close')}
              onClick={onClose}
            >
              <IconCloseOutlineRegular size={17} />
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  )
}

/** The slot component: a gallery of thumbnails that open the enhanced viewer. */
export function ImageGallery(props: GalleryProps): JSX.Element {
  const { images, loadImage, align = 'start', compact = false, thumbnail = false, showStrip = true, useContextMenu } = props
  const env: ViewerEnv = { fileDrag: props.fileDrag, getFileActions: props.getFileActions, notify: props.notify, t: props.t }
  const variant: 'single' | 'tile' | 'thumbnail' = thumbnail ? 'thumbnail' : compact || images.length > 1 ? 'tile' : 'single'
  const getTriggerProps = useContextMenu?.().getTriggerProps
  const [viewer, setViewer] = useState<{ items: GalleryItem[]; index: number } | null>(null)

  const openAt = useCallback((index: number, el: HTMLElement) => {
    const loader = loadImage
    const resolveOne = (image: ImageSource): Promise<GalleryItem | null> => {
      const label = labelOf(image, env.t)
      const mediaType = image.attachment?.mediaType as string | undefined
      const name = image.preview?.name ?? (image.attachment?.name as string | undefined)
      const previewUrl = image.preview?.url
      if (previewUrl !== undefined) return Promise.resolve({ url: previewUrl, label, ...(name ? { name } : {}), ...(mediaType ? { mediaType } : {}) })
      const peeked = loader.peek?.(image.attachment)
      if (peeked) return Promise.resolve({ url: peeked, label, ...(name ? { name } : {}), ...(mediaType ? { mediaType } : {}) })
      return loader(image.attachment)
        .then((u) => ({ url: u, label, ...(name ? { name } : {}), ...(mediaType ? { mediaType } : {}) }))
        .catch(() => null)
    }
    // 宿主对部分图片槽是「一张图一次」渲染（如 conversation.chat.user.images 传
    // images:[attachment.image]），于是同一条消息的多张图会落成多个并列的兄弟 gallery，
    // 每个实例的 props.images 只有 1 张 → hasMany 恒 false → 没有底部切换条。
    // 这种情况下从 DOM 把整条消息的所有 frame 聚合起来，作为查看器的 items。
    const scope = el.closest('[data-chat-flow-kind]') ?? el.closest('.dsh-ilp-gallery')
    const frameEls = scope === null ? [] : Array.from(scope.querySelectorAll<HTMLElement>('.dsh-ilp-frame'))
    if (frameEls.length > images.length) {
      const domItems: { item: GalleryItem; el: HTMLElement }[] = []
      for (const frameEl of frameEls) {
        const im = frameEl.querySelector('img')
        const src = im?.getAttribute('src')
        if (im !== null && src) {
          const alt = im.getAttribute('alt') || env.t('image')
          domItems.push({ item: { url: src, label: alt, ...(alt !== env.t('image') ? { name: alt } : {}) }, el: frameEl })
        }
      }
      if (domItems.length > 1) {
        const startIndex = Math.max(0, domItems.findIndex((d) => d.el === el))
        setViewer({ items: domItems.map((d) => d.item), index: startIndex })
        return
      }
    }
    void Promise.all(images.map(resolveOne)).then((resolved) => {
      const items = resolved.filter((x): x is GalleryItem => x !== null)
      if (items.length === 0) return
      const safeIndex = Math.min(index, items.length - 1)
      setViewer({ items, index: safeIndex })
    })
  }, [images, loadImage, env.t])

  return (
    <>
      <div className="dsh-ilp-gallery" data-align={align}>
        {images.map((image, index) => (
          <Thumb
            key={index}
            index={index}
            image={image}
            loadImage={loadImage}
            variant={variant}
            env={env}
            getTriggerProps={getTriggerProps}
            onOpen={openAt}
          />
        ))}
      </div>
      {viewer !== null && (
        <Viewer
          items={viewer.items}
          startIndex={viewer.index}
          env={env}
          showStrip={showStrip}
          onClose={() => { setViewer(null) }}
        />
      )}
    </>
  )
}
