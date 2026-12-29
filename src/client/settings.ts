/**
 * Feature switches for dsh-image-lightbox-plus.
 *
 * Values live in the Host profile when cockpit is present: the plugin
 * registers a descriptor with cockpit's `cockpitExtensions` service and reads
 * and writes through it, so every browser sees the same configuration. Cockpit
 * is the only source of truth: without it the switches stay at their defaults
 * for the session and no second store is kept.
 * @module
 */
import type { MessageKey } from './i18n.ts'

/** Stable plugin id used for both the descriptor and its storage namespace. */
export const SETTINGS_ID = 'dsh-image-lightbox-plus'

/** Feature keys, ordered as they appear in the settings page. */
export type FeatureKey = 'viewer' | 'filmstrip' | 'rightPane' | 'folderStrip' | 'pin' | 'clipboardPin'

/** Feature switch values. */
export type FeatureSettings = Record<FeatureKey, boolean>

/** All features default to on. */
export const FEATURE_DEFAULTS: FeatureSettings = {
  viewer: true,
  filmstrip: true,
  rightPane: true,
  folderStrip: true,
  pin: true,
  clipboardPin: true,
}

/** One row of the extension settings form (mirrors the cockpit contract). */
export interface FeatureItem {
  key: FeatureKey
  type: 'switch'
  title: { zh: string; en: string }
  description: { zh: string; en: string }
  default: boolean
  /** Child rows are indented and disabled while their parent is off. */
  parent?: FeatureKey
}

/** Descriptor consumed by cockpit's settings page. */
export interface ExtensionDescriptor {
  id: string
  title: { zh: string; en: string }
  order: number
  items: FeatureItem[]
}

/** The slice of cockpit's `cockpitExtensions` service this plugin uses. */
export interface ExtensionService {
  register(descriptor: ExtensionDescriptor): () => void
  get(id: string, key: string, fallback: unknown): unknown
  set(id: string, key: string, value: unknown): void
  subscribe(listener: () => void): () => void
}

/** Settings rows, in display order. */
export const FEATURE_ITEMS: FeatureItem[] = [
  {
    key: 'viewer',
    type: 'switch',
    default: true,
    title: { zh: '会话图片预览增强', en: 'In-conversation image viewer' },
    description: {
      zh: '替换宿主原生大图查看：缩放、平移、100%、复制、下载，覆盖会话内图片、Markdown 图与 genui 图。',
      en: 'Replaces the host image preview with zoom, pan, 100%, copy and download for chat, Markdown and genui images.',
    },
  },
  {
    key: 'filmstrip',
    type: 'switch',
    default: true,
    parent: 'viewer',
    title: { zh: '多图胶片条', en: 'Multi-image filmstrip' },
    description: {
      zh: '同一条回复有多张图时，底部显示缩略图条并可 ← / → 循环切换。',
      en: 'Shows a thumbnail strip and ← / → cycling when one reply has several images.',
    },
  },
  {
    key: 'rightPane',
    type: 'switch',
    default: true,
    title: { zh: '右侧预览工具条', en: 'Right-pane image toolbar' },
    description: {
      zh: '右侧栏图片底部显示操作胶囊：缩放、100%、适应、复制、下载、滚轮缩放。',
      en: 'Shows the action pill on right-pane images: zoom, 100%, fit, copy, download and wheel zoom.',
    },
  },
  {
    key: 'folderStrip',
    type: 'switch',
    default: true,
    parent: 'rightPane',
    title: { zh: '同文件夹缩略图条', en: 'Same-folder thumbnail strip' },
    description: {
      zh: '右侧栏打开图片时，底部显示同文件夹所有图片的缩略图，点击即可原地切换并消除切换闪烁。',
      en: 'Shows thumbnails of every image in the same folder at the bottom of the right pane, with flicker-free in-place switching.',
    },
  },
  {
    key: 'pin',
    type: 'switch',
    default: true,
    title: { zh: '钉在会话上', en: 'Pin image to chat' },
    description: {
      zh: '右键图片钉住到会话表面；可拖动、等比缩放、滚轮缩放、拖到边缘裁剪，刷新后保留、支持多张。',
      en: 'Right-click an image to pin it to the chat; drag, resize proportionally, wheel zoom, edge clipping, persists and supports multiple.',
    },
  },
  {
    key: 'clipboardPin',
    type: 'switch',
    default: true,
    title: { zh: '从剪贴板钉图', en: 'Pin clipboard image' },
    description: {
      zh: '在会话空白处右键，把剪贴板里的图片钉到会话上。',
      en: 'Right-click empty chat space to pin the clipboard image onto the conversation.',
    },
  },
]

/** Reactive feature switch store shared by the runtime gate and the settings page. */
export class SettingsStore {
  private readonly listeners = new Set<() => void>()
  private readonly extDisposers: Array<() => void> = []
  private ext: ExtensionService | undefined
  private values: FeatureSettings

  /** @param ext - cockpit's extension service when it is already available. */
  constructor(ext: ExtensionService | undefined) {
    this.values = { ...FEATURE_DEFAULTS }
    if (ext !== undefined) this.attachExt(ext)
  }

  /**
   * Bind to cockpit's extension service. The plugin injects it dynamically, so
   * cockpit may come up after this store is created; this can be called later.
   * Without the service the switches stay at their in-memory defaults.
   * @param ext - cockpit's `cockpitExtensions` service.
   */
  attachExt(ext: ExtensionService): void {
    if (this.ext !== undefined || ext === undefined) return
    this.ext = ext
    this.values = this.readFromExt()
    this.extDisposers.push(ext.register({
      id: SETTINGS_ID,
      title: { zh: '图片预览增强', en: 'Image Lightbox+' },
      order: 30,
      items: FEATURE_ITEMS,
    }))
    this.extDisposers.push(ext.subscribe(() => {
      this.values = this.readFromExt()
      this.emit()
    }))
    this.emit()
  }

  /**
   * Unbind from cockpit's extension service when cockpit goes away. Drops the
   * descriptor/listener and resets switches to defaults; a later `attachExt`
   * re-reads the authoritative values from the profile.
   */
  detachExt(): void {
    for (const dispose of this.extDisposers) {
      try { dispose() } catch { /* service already torn down */ }
    }
    this.extDisposers.length = 0
    this.ext = undefined
    this.values = { ...FEATURE_DEFAULTS }
    this.emit()
  }

  private readFromExt(): FeatureSettings {
    const next = { ...FEATURE_DEFAULTS }
    const ext = this.ext
    if (ext === undefined) return next
    for (const key of Object.keys(FEATURE_DEFAULTS) as FeatureKey[]) {
      const value = ext.get(SETTINGS_ID, key, FEATURE_DEFAULTS[key])
      next[key] = typeof value === 'boolean' ? value : FEATURE_DEFAULTS[key]
    }
    return next
  }

  /** @param key - feature key. @returns whether the feature is enabled. */
  get(key: FeatureKey): boolean {
    return this.values[key]
  }

  /**
   * Persist one switch and notify every subscriber. With cockpit present the
   * write goes to the profile; without it the change is in-memory only.
   * @param key - feature key.
   * @param value - next enabled state.
   */
  set(key: FeatureKey, value: boolean): void {
    this.values = { ...this.values, [key]: value }
    if (this.ext !== undefined) this.ext.set(SETTINGS_ID, key, value)
    this.emit()
  }

  /** @param listener - called after any switch changes. @returns the disposer. */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  private emit(): void {
    for (const listener of this.listeners) {
      try { listener() } catch { /* one bad listener must not break the page */ }
    }
  }

  /** Release the cockpit descriptor and listeners. */
  dispose(): void {
    for (const dispose of this.extDisposers) {
      try { dispose() } catch { /* already gone */ }
    }
    this.extDisposers.length = 0
    this.ext = undefined
    this.listeners.clear()
  }
}

/** @param ext - cockpit's service when available. @returns the live store. */
export function createSettingsStore(ext: ExtensionService | undefined): SettingsStore {
  return new SettingsStore(ext)
}

/** Localized text for a descriptor field. */
export function pickText(text: { zh: string; en: string }): string {
  try {
    const lang = (document.documentElement.getAttribute('lang') ?? navigator.language ?? '').toLowerCase()
    return lang.startsWith('zh') ? text.zh : text.en
  } catch {
    return text.zh
  }
}

/** i18n key backing one settings row title. */
export function titleKeyOf(key: FeatureKey): MessageKey {
  return (`set_${key}`) as MessageKey
}

/** i18n key backing one settings row description. */
export function descKeyOf(key: FeatureKey): MessageKey {
  return (`set_${key}_desc`) as MessageKey
}
