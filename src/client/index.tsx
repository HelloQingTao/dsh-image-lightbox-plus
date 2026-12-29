/**
 * dsh-image-lightbox-plus, browser half.
 *
 * Re-registers the four shipped image gallery single-slots at a lower priority
 * (`50` vs the shipped `100`), so the viewer below shadows them without
 * disabling the host plugin or editing host source. The host's thumbnails,
 * right-click menu and drag-out keep working; only the lightbox is upgraded.
 * @module
 */
import { createElement, useEffect, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import type { ClientContext } from './ctx.ts'
import { createTranslator } from './i18n.ts'
import { installStyles } from './styles.ts'
import { startRightPane, type RightPaneServices } from './rightPane.tsx'
import { addClipboardPin, addPin, paneScopeOf, startPins, type PinInput } from './pins.tsx'
import { ImageGallery, Viewer, type FileActions, type GalleryItem, type GalleryProps, type ViewerEnv } from './Viewer.tsx'
import { createSettingsStore, type ExtensionService } from './settings.ts'
import { SettingsPanel } from './SettingsPanel.tsx'

/** Plugin id (also the composition row id). */
export const name = 'dsh-image-lightbox-plus'

/** The browser half cannot work without the slot registry. Every other host
 * service is resolved through `optional()`, which uses `ctx.reflect.get` so
 * neither old nor new namespace spellings (`remote.workspaceFiles` vs
 * `remote:workspaceFiles`) have to be declared as required inject keys. */
export const inject = ['slots']

/** Every slot that renders a group of message / tool / trajectory images. */
const SLOTS = [
  'conversation.chat.message.images',
  'conversation.chat.user.images',
  'conversation.trajectory.images',
  'tool.call.images',
] as const

/** Priority below the shipped `100` so ours is the cell winner ("lowest renders"). */
const PRIORITY = 50

/** Read an optional cordis service without parking the fiber on absence.
 * `ctx.get('remote')` returns a proxy whose property access looks up associated
 * keys like `remote:workspaceFiles` in the inject whitelist, so prefer the
 * reflection API (which reads the service store directly, no inject required).
 * Multiple names cover the dot/colon spelling change across host versions. */
function optional<T>(ctx: ClientContext, ...names: string[]): T | undefined {
  const reflect = (ctx as unknown as {
    reflect?: { get(name: string, strict?: boolean): unknown }
  }).reflect
  for (const name of names) {
    if (reflect !== undefined) {
      try {
        const value = reflect.get(name, false)
        if (value !== undefined) return value as T
      } catch {
        /* not registered on this host, try the next spelling */
      }
    }
    try {
      const value = ctx.get(name) as T | undefined
      if (value !== undefined) return value
    } catch {
      /* optional service absent, try the next spelling */
    }
  }
  return undefined
}

/** Monochrome pin glyph for the host context menu (emoji does not match its icon set). */
function PinMenuIcon(): JSX.Element {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M9.6 2.2 13.8 6.4l-1.9.5-2.7 2.7-.5 1.9-4.2-4.2 1.9-.5 2.7-2.7.5-1.9Z" stroke="currentColor" strokeWidth="1.15" strokeLinejoin="round" />
      <path d="M6.4 9.6 2.8 13.2" stroke="currentColor" strokeWidth="1.15" strokeLinecap="round" />
    </svg>
  )
}

/**
 * Cross-instance guard. Two composition rows can point at this same package
 * (cockpit's built-in row plus a standalone install), which loads the module
 * twice; keeping the active disposer on `globalThis` lets the newer mount
 * retire the older one instead of double-registering slots and double-binding
 * the document listener. It also covers plain HMR re-applies.
 */
const GUARD_KEY = '__dshImageLightboxPlusDispose__'
interface GuardHost { [GUARD_KEY]?: (() => void) | undefined }
const guardHost = globalThis as unknown as GuardHost

/**
 * Mount the plugin.
 * @param ctx - the browser-half root context.
 * @returns the disposer that unregisters every slot this plugin filled.
 */
export function apply(ctx: ClientContext): () => void {
  guardHost[GUARD_KEY]?.()
  guardHost[GUARD_KEY] = undefined
  installStyles()

  // Resolve the locale on every lookup so a language switch takes effect
  // without remounting the plugin.
  const t: ViewerEnv['t'] = (key, vars) => createTranslator()(key, vars)
  const env: ViewerEnv = {
    get fileDrag(): any {
      return optional<{ actions?: unknown }>(ctx, 'fileDrag')?.actions
    },
    getFileActions: () => optional<FileActions>(ctx, 'fileActions'),
    notify: (text: string, success?: boolean): void => {
      try {
        optional<{ notify?: (text: string, success?: boolean) => void }>(ctx, 'contextMenus')?.notify?.(text, success)
      } catch {
        /* a missing toast service must never break a copy/download */
      }
    },
    t,
  }

  // Feature switches. Cockpit's profile (via `cockpitExtensions`) is the single
  // source of truth — no second store. The store starts empty; the inject
  // fiber below binds/unbinds the service as cockpit appears or disappears
  // (disabled / uninstalled), so the switches fall back to defaults meanwhile.
  const settings = createSettingsStore(undefined)

  // Optional host services for the right-pane same-folder filmstrip, resolved
  // lazily so both older (dot) and newer (colon) namespace spellings work.
  // Keep the object identity stable: FolderStrip uses `services.remote` as an
  // effect dependency, so a fresh wrapper on every read would re-run its
  // thumbnail fetch loop indefinitely.
  const remoteHolder = {
    get workspaceFiles() {
      return optional<unknown>(ctx, 'remote:workspaceFiles', 'remote.workspaceFiles')
    },
  }
  const rightPaneServices: RightPaneServices = {
    remote: remoteHolder,
    get sidebarRight() { return optional(ctx, 'sidebarRight') },
    showFolderStrip: () => settings.get('folderStrip'),
    subscribe: (listener) => settings.subscribe(listener),
  }

  // Mirror the floating pill + double buffer + filmstrip into the right-hand
  // document image preview, starting and stopping it as the feature flips.
  let stopRightPane: (() => void) | undefined
  const syncRightPane = (): void => {
    if (settings.get('rightPane')) {
      if (stopRightPane === undefined) stopRightPane = startRightPane(env, rightPaneServices)
    } else if (stopRightPane !== undefined) {
      stopRightPane()
      stopRightPane = undefined
    }
  }
  syncRightPane()

  // Mirror pinned images onto the conversation surface, likewise gated.
  let stopPins: (() => void) | undefined
  const syncPins = (): void => {
    if (settings.get('pin')) {
      if (stopPins === undefined) stopPins = startPins(env)
    } else if (stopPins !== undefined) {
      stopPins()
      stopPins = undefined
    }
  }
  syncPins()
  const unsubscribeSettings = settings.subscribe(() => { syncRightPane(); syncPins() })

  // Remember which in-chat image the user right-clicked so the "Pin to chat"
  // menu contribution (registered below) can capture its source and geometry.
  const lastMenuHit: { hit: PinInput | null } = { hit: null }
  const blankHit: { hit: { session: string; paneKey: string; pane: HTMLElement; x: number; y: number } | null } = { hit: null }
  const onContextMenu = (event: MouseEvent): void => {
    lastMenuHit.hit = null
    const element = event.target as Element | null
    if (element === null || typeof element.closest !== 'function') return
    // Right-click on empty conversation space: offer pinning a clipboard image.
    const paneElement = element.closest('[data-conversation-scroll]')
    const interactive = element.closest('.dsh-ilp-backdrop, .dsh-ilp-portal, .dsh-ilp-pins, [data-document-zoom-frame], button, a, img, input, textarea, select, [contenteditable="true"], [data-presented-file], [data-context-menu], p, span, code, pre, h1, h2, h3, h4, h5, h6, li, td, th, blockquote')
    if (paneElement !== null && interactive === null && menus?.open !== undefined) {
      // Resolve the pane under the pointer, not the first one on the page:
      // mirrored sessions put several chat panes side by side.
      const scope = paneScopeOf(paneElement)
      if (scope !== null) {
        blankHit.hit = { session: scope.session, paneKey: scope.key, pane: scope.pane, x: event.clientX, y: event.clientY }
        menus.open({ kind: 'dsh-ilp-blank', value: {} } as never, { x: event.clientX, y: event.clientY })
        event.preventDefault()
        event.stopPropagation()
      }
      return
    }
    const image = element instanceof HTMLImageElement
      ? element
      : element.closest('button')?.querySelector('img') ?? element.closest('img')
    if (!(image instanceof HTMLImageElement)) return
    if (image.closest('.dsh-ilp-backdrop, .dsh-ilp-portal, .dsh-ilp-pins, [data-document-zoom-frame]') !== null) return
    const scope = paneScopeOf(image)
    if (scope === null) return
    const rect = image.getBoundingClientRect()
    if (rect.width < 8 || rect.height < 8) return
    lastMenuHit.hit = {
      session: scope.session,
      paneKey: scope.key,
      pane: scope.pane,
      url: image.currentSrc || image.src,
      name: image.getAttribute('alt') ?? undefined,
      left: rect.left,
      top: rect.top,
      width: rect.width,
      height: rect.height,
    }
  }
  document.addEventListener('contextmenu', onContextMenu, true)

  // Register the matching monochrome glyph for our menu row.
  try {
    ctx.slots.inject('contextMenu.icon', function* () {
      yield ctx.slots.register({ name: 'contextMenu.icon', key: 'dsh-ilp.pin' }, PinMenuIcon)
    })
  } catch (error) {
    console.warn('[dsh-image-lightbox-plus] cannot register the pin menu icon', error)
  }

  // Add one extra entry to the host's own image context menu.
  let disposePinMenu: (() => void) | undefined
  type MenusApi = { register: (contribution: unknown) => () => void; open?: (target: unknown, point: { x: number; y: number }) => void }
  const menus = ((ctx as unknown as { contextMenus?: MenusApi }).contextMenus) ?? optional<MenusApi>(ctx, 'contextMenus')
  if (menus !== undefined) {
    try {
      disposePinMenu = menus.register({
        id: 'dsh-ilp-pin', target: 'image', order: 150,
        resolve: () => {
          if (!settings.get('pin')) return []
          const hit = lastMenuHit.hit
          if (hit === null) return []
          return [{ id: 'pin', label: t('pinToChat'), icon: { key: 'dsh-ilp.pin' }, run: () => { addPin(hit) } }]
        },
      })
    } catch (error) {
      console.warn('[dsh-image-lightbox-plus] cannot add the pin menu entry', error)
    }
    }

  let disposeClipMenu: (() => void) | undefined
  const pinFromClipboard = async (): Promise<void> => {
    const hit = blankHit.hit
    if (hit === null) return
    try {
      const clipboardItems = await navigator.clipboard.read()
      let blob: Blob | undefined
      for (const item of clipboardItems) {
        const type = item.types.find((candidate) => candidate.startsWith('image/'))
        if (type !== undefined) { blob = await item.getType(type); break }
      }
      if (blob === undefined) { env.notify(t('clipboardNoImage'), false); return }
      let naturalW = 0
      let naturalH = 0
      try {
        const bitmap = await createImageBitmap(blob)
        naturalW = bitmap.width
        naturalH = bitmap.height
        bitmap.close()
      } catch { /* fall back below */ }
      if (naturalW <= 0 || naturalH <= 0) { naturalW = 800; naturalH = 600 }
      const pane = hit.pane
      const rect = pane.getBoundingClientRect()
      const width = Math.min(rect.width * 0.5, naturalW)
      const height = width / (naturalW / naturalH)
      await addClipboardPin({
        session: hit.session,
        paneKey: hit.paneKey,
        pane,
        left: hit.x - width / 2, top: hit.y - height / 2, width, height,
        blob, name: 'clipboard.png',
      })
    } catch {
      env.notify(t('clipboardDenied'), false)
    }
  }
  if (menus !== undefined) {
    try {
      disposeClipMenu = menus.register({
        id: 'dsh-ilp-clip', target: 'dsh-ilp-blank', order: 150,
        resolve: () => (settings.get('clipboardPin') ? [{ id: 'clip-pin', label: t('pinFromClipboard'), run: () => { void pinFromClipboard() } }] : []),
      })
    } catch (error) {
      console.warn('[dsh-image-lightbox-plus] cannot add the clipboard pin entry', error)
    }
  }

  // --- Markdown / tool-result images -------------------------------------
  // Conversation text images (inline screenshots in a reply, tool-result
  // pictures, etc.) are rendered by the host's markdown pipeline, not by the
  // image slots above. They open the shipped lightbox, which only closes. We
  // intercept those buttons in the capture phase and open our own viewer
  // instead, so zoom / reset / fit / copy / download work for every in-chat
  // image, not just attachments.
  const standalone: { root: Root | null; host: HTMLElement | null } = { root: null, host: null }

  const closeStandalone = (): void => {
    const root = standalone.root
    const host = standalone.host
    standalone.root = null
    standalone.host = null
    if (root !== null) {
      try { root.unmount() } catch { /* already gone */ }
    }
    if (host !== null && host.parentNode !== null) host.parentNode.removeChild(host)
  }

  const openStandalone = (items: GalleryItem[], index: number): void => {
    closeStandalone()
    const host = document.createElement('div')
    host.className = 'dsh-ilp-portal'
    document.body.appendChild(host)
    const root = createRoot(host)
    standalone.root = root
    standalone.host = host
    root.render(createElement(Viewer, { items, startIndex: index, env, showStrip: settings.get('filmstrip'), onClose: closeStandalone }))
  }

  // Two different host surfaces render images, and neither exposes a stable id
  // or a language-independent label, so we identify them structurally.
  //  1) markdown image: <button> wrapping an <img> inside the markdown surface.
  //  2) genui image tile: <button> wrapping an <img> inside a genui surface
  //     (the @changfenhuang/dsh-genui `image` block renders a *_thumbnail button
  //     that opens its own dialog; we take it over so zoom/copy/download work).
  // Class *prefixes* (`_imageButton_`, `_markdown_`, `_thumbnail`) survive the
  // content hash, unlike the full class name.
  type ImageKind = 'markdown' | 'genui'
  const classifyImageButton = (button: HTMLElement): ImageKind | null => {
    if (button.closest('.dsh-ilp-gallery, .dsh-ilp-backdrop, .dsh-ilp-portal') !== null) return null
    if (button.querySelector('img') === null) return null
    const cls = typeof button.className === 'string' ? button.className : ''
    // genui image blocks come in several shapes: the gallery uses `_<hash>_thumbnail`
    // buttons, the compare block uses `iAWbrq_hit`, and both open a built-in <dialog>.
    // The surface attribute is not always present on the ancestor chain, so match the
    // trigger shape as well instead of relying on `[data-genui-surface]` alone.
    const genuiHost = button.closest('[data-genui-surface], [class*="_493Dka_"], [class*="iAWbrq_"]') !== null
    if (
      button.getAttribute('aria-haspopup') === 'dialog' &&
      (genuiHost || /thumbnail/i.test(cls) || /(^|\s)[\w-]*_hit(\s|$)/.test(cls))
    ) {
      return 'genui'
    }
    if (button.matches('[class*="imageButton"]') || button.closest('[class*="markdown"]') !== null) {
      return 'markdown'
    }
    if (genuiHost && button.matches('[class*="thumbnail"]')) return 'genui'
    return null
  }
  const itemOf = (button: HTMLElement): GalleryItem | null => {
    const image = button.querySelector('img') as HTMLImageElement | null
    if (image === null) return null
    const url = image.currentSrc || image.src
    if (url === '') return null
    const alt = image.getAttribute('alt') ?? ''
    const rawLabel = button.getAttribute('aria-label') ?? ''
    const label = alt !== ''
      ? alt
      : rawLabel.replace(/^(View full image|Open image|打开图片|查看图片)[:：]?\s*/i, '')
    return { url, label }
  }
  const onDocumentClick = (event: MouseEvent): void => {
    if (!settings.get('viewer')) return
    const target = event.target as Element | null
    if (target === null || typeof target.closest !== 'function') return

    // Composer (input box) attachments: the pending attachment thumbnail is a
    // plain <img> inside a <button>, and it sits outside the conversation
    // scroll, so the in-chat path never sees it. Take it over here as well so
    // pasting an image and clicking the thumbnail opens the same viewer before
    // sending. `conversation.input.attachments` is a stable host slot name.
    const composerSlot = target.closest('[data-slot="conversation.input.attachments"]') as HTMLElement | null
    if (composerSlot !== null) {
      const thumb = (target.closest('img') as HTMLImageElement | null)
        ?? (target.closest('button')?.querySelector('img') as HTMLImageElement | null)
      const thumbUrl = thumb === null ? '' : (thumb.currentSrc || thumb.src)
      if (thumb !== null && thumbUrl !== '') {
        event.preventDefault()
        event.stopPropagation()
        ;(event as unknown as { stopImmediatePropagation?: () => void }).stopImmediatePropagation?.()
        const items: GalleryItem[] = []
        let index = 0
        for (const img of Array.from(composerSlot.querySelectorAll<HTMLImageElement>('img'))) {
          const url = img.currentSrc || img.src
          if (url === '') continue
          if (img === thumb) index = items.length
          items.push({ url, label: img.getAttribute('alt') ?? '' })
        }
        if (items.length === 0) items.push({ url: thumbUrl, label: thumb.getAttribute('alt') ?? '' })
        openStandalone(items, index)
        return
      }
    }

    // Queue-row thumbnails (the composer queue dock) are plain <img>, not
    // <button>. Take them over too, so queued image attachments open the same
    // zoom / pan / copy / download viewer as in-chat images. `data-queue-dock`
    // is a stable host attribute; the thumbnail itself is `img[class*=thumb]`.
    const queueImg = target.closest('[data-queue-dock]') !== null
      ? (target.closest('img') as HTMLImageElement | null)
      : null
    if (queueImg !== null) {
      const queueCls = typeof queueImg.className === 'string' ? queueImg.className : ''
      const looksThumb = /thumb/i.test(queueCls) || queueImg.closest('[class*="attachments"]') !== null
      const firstUrl = queueImg.currentSrc || queueImg.src
      if (looksThumb && firstUrl !== '') {
        event.preventDefault()
        event.stopPropagation()
        ;(event as unknown as { stopImmediatePropagation?: () => void }).stopImmediatePropagation?.()
        const dock = queueImg.closest('[data-queue-dock]') as HTMLElement
        const items: GalleryItem[] = []
        let index = 0
        for (const img of Array.from(dock.querySelectorAll<HTMLImageElement>('img'))) {
          const cls = typeof img.className === 'string' ? img.className : ''
          if (!/thumb/i.test(cls) && img.closest('[class*="attachments"]') === null) continue
          const url = img.currentSrc || img.src
          if (url === '') continue
          if (img === queueImg) index = items.length
          items.push({ url, label: img.getAttribute('alt') ?? '' })
        }
        if (items.length === 0) items.push({ url: firstUrl, label: queueImg.getAttribute('alt') ?? '' })
        openStandalone(items, index)
        return
      }
    }

    // Bare <img> inside a rendered Markdown surface. The ```markdown fence
    // preview (dsh-markdown-fence) and the right-hand .md document preview
    // render their Markdown with the host renderer but *without* a
    // MarkdownDelegateProvider, so an image there is a plain <img> with no
    // wrapping <button> — the button-based paths above never see it and a click
    // does nothing. Take it over here so zoom / pan / copy / download work in
    // those surfaces too. Skip images that are buttons (handled above), are
    // links, live in the viewer itself, or are the right-pane image preview
    // (that pane has its own floating pill).
    if (target.closest('button') === null) {
      const bareImg = (target instanceof HTMLImageElement ? target : target.closest('img')) as HTMLImageElement | null
      if (bareImg !== null && bareImg.closest('.dsh-ilp-backdrop, .dsh-ilp-portal, .dsh-ilp-pins, [data-image-preview]') === null) {
        const rect = bareImg.getBoundingClientRect()
        const firstUrl = bareImg.currentSrc || bareImg.src
        const surface = bareImg.closest('.dsh-mf-body, [class*="markdown"], [data-markdown-variant]') as HTMLElement | null
        if (surface !== null && firstUrl !== '' && bareImg.closest('a') === null && rect.width >= 16 && rect.height >= 16) {
          event.preventDefault()
          event.stopPropagation()
          ;(event as unknown as { stopImmediatePropagation?: () => void }).stopImmediatePropagation?.()
          // Collect the other plain images of the same Markdown block so the
          // filmstrip and ←/→ cycle across them.
          const items: GalleryItem[] = []
          let index = 0
          for (const img of Array.from(surface.querySelectorAll<HTMLImageElement>('img'))) {
            const url = img.currentSrc || img.src
            if (url === '') continue
            if (img !== bareImg && (img.closest('button') !== null || img.closest('a') !== null)) continue
            if (img === bareImg) index = items.length
            items.push({ url, label: img.getAttribute('alt') ?? '' })
          }
          if (items.length === 0) items.push({ url: firstUrl, label: bareImg.getAttribute('alt') ?? '' })
          openStandalone(items, index)
          return
        }
      }
    }

    const button = target.closest('button') as HTMLElement | null
    if (button === null) return
    const kind = classifyImageButton(button)
    if (kind === null) return
    const clicked = itemOf(button)
    if (clicked === null) return
    event.preventDefault()
    event.stopPropagation()
    ;(event as unknown as { stopImmediatePropagation?: () => void }).stopImmediatePropagation?.()

    // Collect the other images of the same kind that sit in the same message,
    // in DOM order, so ←/→ and the strip move across the whole set.
    //  - markdown: the flow item carries `data-chat-anchor-key`.
    //  - genui: one dsh-ui fence renders into one `[data-genui-surface]`.
    const scope = kind === 'genui'
      ? (button.closest('[data-genui-surface]') ?? button.closest('section') ?? button.closest('[data-chat-anchor-key]') ?? document.body)
      : (button.closest('[data-chat-anchor-key]') ?? document.body)
    const buttons = Array.from(scope.querySelectorAll<HTMLElement>('button'))
      .filter((candidate) => classifyImageButton(candidate) === kind)
    const items: GalleryItem[] = []
    let index = 0
    for (const candidate of buttons) {
      const item = itemOf(candidate)
      if (item === null) continue
      if (candidate === button) index = items.length
      items.push(item)
    }
    if (items.length === 0) items.push(clicked)
    openStandalone(items, index)
  }
  document.addEventListener('click', onDocumentClick, true)

  // Re-render the slot gallery when a switch changes so "viewer" / "filmstrip"
  // take effect without a page reload.
  const Component = (props: GalleryProps): JSX.Element => {
    const [, setVersion] = useState(0)
    useEffect(() => settings.subscribe(() => setVersion((v) => v + 1)), [])
    if (!settings.get('viewer')) return <></>
    return <ImageGallery {...props} {...env} showStrip={settings.get('filmstrip')} />
  }

  // This plugin's own settings section is the fallback entry shown only while
  // cockpit is absent. Once cockpit provides `cockpitExtensions`, the switches
  // live in cockpit's enhancement card and this standalone section is removed.
  const SettingsSection = (): JSX.Element => createElement(SettingsPanel, { store: settings, env })
  let disposeSettings: (() => void) | undefined
  const mountSettingsSection = (): void => {
    if (disposeSettings !== undefined) return
    try {
      disposeSettings = (ctx.slots as any).inject('settings.section', () =>
        (ctx.slots as any).register(
          { name: 'settings.section', id: 'dsh-image-lightbox-plus', order: 60, label: () => t('settingsTitle') },
          SettingsSection,
        ),
      )
    } catch (error) {
      console.warn('[dsh-image-lightbox-plus] cannot add its settings section', error)
    }
  }
  const unmountSettingsSection = (): void => {
    disposeSettings?.()
    disposeSettings = undefined
  }

  // Mount the standalone section up front so a cockpit-free install still has
  // its settings entry. The fiber below retracts it while cockpit is present.
  mountSettingsSection()

  // `inject` runs its callback as a fiber while `cockpitExtensions` is present
  // and unloads it (running the returned cleanup) when cockpit is stopped or
  // uninstalled. So: cockpit present → bind profile + hide standalone entry;
  // cockpit gone → detach + restore the standalone entry. On reinstall the
  // callback re-runs and it is collected again. `tornDown` stops that cleanup
  // from remounting the section during this plugin's own teardown.
  let tornDown = false
  let disposeExtFiber: (() => void) | undefined
  try {
    const extFiber = (ctx as unknown as {
      inject?: (names: string[], fn: (scope: ClientContext) => (() => void) | void) => { dispose?: () => unknown }
    }).inject?.(['cockpitExtensions'], (scope) => {
      const ext = optional<ExtensionService>(scope, 'cockpitExtensions')
      if (ext === undefined) return
      settings.attachExt(ext)
      unmountSettingsSection()
      return () => {
        unmountSettingsSection()
        settings.detachExt()
        if (!tornDown) mountSettingsSection()
      }
    })
    disposeExtFiber = () => {
      if (typeof extFiber?.dispose === 'function') extFiber.dispose()
    }
  } catch { /* a host without dynamic inject keeps the standalone entry */ }

  const disposers: Array<() => void> = []
  for (const slotName of SLOTS) {
    try {
      const dispose = (ctx.slots as any).inject(slotName, () =>
        (ctx.slots as any).register({ name: slotName, priority: PRIORITY }, Component),
      )
      if (typeof dispose === 'function') disposers.push(dispose)
    } catch (error) {
      // A host without this slot must not take the whole plugin down.
      console.warn(`[dsh-image-lightbox-plus] cannot fill ${slotName}`, error)
    }
  }

  const disposeAll = (): void => {
    document.removeEventListener('click', onDocumentClick, true)
    document.removeEventListener('contextmenu', onContextMenu, true)
    disposePinMenu?.()
    disposeClipMenu?.()
    // Disposing the fiber runs its cleanup (which may remount the standalone
    // section), so tear down the standalone entry after it. `tornDown` gates
    // that async cleanup so it cannot remount during our own teardown.
    tornDown = true
    disposeExtFiber?.()
    disposeSettings?.()
    unsubscribeSettings()
    settings.dispose()
    stopPins?.()
    stopRightPane?.()
    closeStandalone()
    for (const dispose of disposers) {
      try { dispose() } catch { /* already retired */ }
    }
  }
  guardHost[GUARD_KEY] = disposeAll
  return () => {
    if (guardHost[GUARD_KEY] === disposeAll) guardHost[GUARD_KEY] = undefined
    disposeAll()
  }
}
