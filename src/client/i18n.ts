/**
 * Zero-dependency zh/en copy. The viewer follows the host locale by reading
 * `<html lang>` (falling back to `navigator.language`), so it needs no locale
 * service and degrades gracefully on a shell that ships none.
 * @module
 */
export type MessageKey =
  | 'close'
  | 'zoomIn'
  | 'zoomOut'
  | 'reset100'
  | 'fit'
  | 'copy'
  | 'download'
  | 'copied'
  | 'copyFailed'
  | 'downloadStarted'
  | 'downloadFailed'
  | 'loading'
  | 'loadFailed'
  | 'retry'
  | 'open'
  | 'openNamed'
  | 'image'
  | 'folderImages'
  | 'pinToChat'
  | 'unpin'
  | 'pinFromClipboard'
  | 'clipboardNoImage'
  | 'clipboardDenied'
  | 'settingsTitle'
  | 'settingsDesc'
  | 'settingsNote'
  | 'set_viewer'
  | 'set_viewer_desc'
  | 'set_filmstrip'
  | 'set_filmstrip_desc'
  | 'set_rightPane'
  | 'set_rightPane_desc'
  | 'set_folderStrip'
  | 'set_folderStrip_desc'
  | 'set_pin'
  | 'set_pin_desc'
  | 'set_clipboardPin'
  | 'set_clipboardPin_desc'

type Dict = Record<MessageKey, string>

const zh: Dict = {
  close: '关闭',
  zoomIn: '放大',
  zoomOut: '缩小',
  reset100: '恢复 100%',
  fit: '适应窗口',
  copy: '复制图片',
  download: '下载图片',
  copied: '已复制图片',
  copyFailed: '复制失败',
  downloadStarted: '已开始下载',
  downloadFailed: '下载失败',
  loading: '加载中',
  loadFailed: '加载失败',
  retry: '重试',
  open: '查看大图',
  openNamed: '查看大图：{name}',
  image: '图片',
  folderImages: '同文件夹图片',
  pinToChat: '钉在会话上',
  unpin: '取消钉住',
  pinFromClipboard: '从剪贴板钉到会话',
  clipboardNoImage: '剪贴板里没有图片',
  clipboardDenied: '无法读取剪贴板，请允许剪贴板权限后重试',
  settingsTitle: '图片预览增强',
  settingsDesc: '按需开启各项能力。改动即时生效，无需重启。',
  settingsNote: '配置保存在当前账号，跨设备同步。',
  set_viewer: '会话图片预览增强',
  set_viewer_desc: '替换原生大图查看：缩放、平移、100%、复制、下载，覆盖会话内图片、Markdown 图与 genui 图。',
  set_filmstrip: '多图胶片条',
  set_filmstrip_desc: '同一条回复有多张图时，底部显示缩略图条并可 ← / → 循环切换。',
  set_rightPane: '右侧预览工具条',
  set_rightPane_desc: '右侧栏图片底部显示操作胶囊：缩放、100%、适应、复制、下载、滚轮缩放。',
  set_folderStrip: '同文件夹缩略图条',
  set_folderStrip_desc: '右侧栏打开图片时，底部显示同文件夹所有图片的缩略图，点击即可原地切换并消除切换闪烁。',
  set_pin: '钉在会话上',
  set_pin_desc: '右键图片钉住到会话表面；可拖动、等比缩放、滚轮缩放、拖到边缘裁剪，刷新后保留。',
  set_clipboardPin: '从剪贴板钉图',
  set_clipboardPin_desc: '在会话空白处右键，把剪贴板里的图片钉到会话上。',
}

const en: Dict = {
  close: 'Close',
  zoomIn: 'Zoom in',
  zoomOut: 'Zoom out',
  reset100: 'Reset to 100%',
  fit: 'Fit to window',
  copy: 'Copy image',
  download: 'Download image',
  copied: 'Image copied',
  copyFailed: 'Copy failed',
  downloadStarted: 'Download started',
  downloadFailed: 'Download failed',
  loading: 'Loading',
  loadFailed: 'Failed to load',
  retry: 'Retry',
  open: 'Open larger',
  openNamed: 'Open larger: {name}',
  image: 'Image',
  folderImages: 'Images in this folder',
  pinToChat: 'Pin to chat',
  unpin: 'Unpin',
  pinFromClipboard: 'Pin clipboard image',
  clipboardNoImage: 'No image in the clipboard',
  clipboardDenied: 'Cannot read the clipboard — allow clipboard access and try again',
  settingsTitle: 'Image Lightbox+',
  settingsDesc: 'Turn each capability on or off. Changes apply instantly, no restart needed.',
  settingsNote: 'Settings are stored with your account and sync across devices.',
  set_viewer: 'In-conversation image viewer',
  set_viewer_desc: 'Replaces the native preview with zoom, pan, 100%, copy and download for chat, Markdown and genui images.',
  set_filmstrip: 'Multi-image filmstrip',
  set_filmstrip_desc: 'Shows a thumbnail strip with ← / → cycling when one reply has several images.',
  set_rightPane: 'Right-pane image toolbar',
  set_rightPane_desc: 'Shows the action pill on right-pane images: zoom, 100%, fit, copy, download and wheel zoom.',
  set_folderStrip: 'Same-folder thumbnail strip',
  set_folderStrip_desc: 'Shows thumbnails of every image in the same folder at the bottom of the right pane, with flicker-free in-place switching.',
  set_pin: 'Pin image to chat',
  set_pin_desc: 'Right-click an image to pin it to the chat; drag, resize proportionally, wheel zoom, edge clipping and persistence.',
  set_clipboardPin: 'Pin clipboard image',
  set_clipboardPin_desc: 'Right-click empty chat space to pin the clipboard image onto the conversation.',
}

/** Resolve the active locale from the document, defaulting to English. */
function isChinese(): boolean {
  const lang = (typeof document !== 'undefined' && document.documentElement.lang)
    || (typeof navigator !== 'undefined' && navigator.language)
    || 'en'
  return /^zh/i.test(lang)
}

/** A translator bound to the current document locale. */
export type Translator = (key: MessageKey, vars?: Record<string, string>) => string

/** Build a translator once per mount. */
export function createTranslator(): Translator {
  const dict = isChinese() ? zh : en
  return (key, vars) => {
    let text = dict[key] ?? en[key] ?? key
    if (vars !== undefined) {
      for (const [name, value] of Object.entries(vars)) text = text.replace(`{${name}}`, value)
    }
    return text
  }
}
