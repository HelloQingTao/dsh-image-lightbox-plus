# 更新日志 · Changelog

遵循 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/) 与 [语义化版本](https://semver.org/lang/zh-CN/)。

## [0.1.14] - 2026-12-10

### Fixed

- **Zoom no longer jitters** — the floating toolbar's frosted-glass blur is painted on its own layer, so the buttons stay steady while a large image zooms underneath.
- **Download works again** — the image is downloaded in the renderer with a proper file name, instead of being handed to the desktop downloader that could not follow the image's temporary `blob:` URL.

---

### 修复

- **放大不再抖动** — 浮动工具栏的毛玻璃模糊改到独立图层绘制，大图在其下方放大时按钮不再来回抖动。
- **下载恢复正常** — 图片改为在渲染层直接下载并带正确文件名，不再交给无法读取临时 `blob:` 地址的桌面下载器。

## [0.1.13] - 2026-12-09

### Added

- **Image lightbox** — click any conversation image to open a full viewer with zoom in / out, fit-to-window, and 100% reset.
- **Multi-image browsing** — switch between images with a bottom filmstrip.
- **Copy & download** — copy or save the image from the floating toolbar.
- **Pin to conversation** — pin an image onto the conversation as a reference: drag it, zoom with the wheel, crop by the frame, pin several at once, and it stays after refresh.
- **Pin clipboard** — right-click on empty conversation space to pin the clipboard image directly.
- **Attachment images** — the same viewer works for images attached to the input box.
- **Settings section** — a dedicated "Image preview enhancement" section in Settings.

---

### 新增

- **图片灯箱** — 点击会话图片打开完整查看器，支持放大 / 缩小、适应窗口、100% 还原。
- **多图浏览** — 底部胶片条快速切换多张图片。
- **复制与下载** — 浮动工具栏一键复制或保存图片。
- **钉在会话上** — 把图片固定到会话表面当参考：可拖动、滚轮缩放、拖边框等比裁剪、支持多张、刷新后仍在。
- **钉剪贴板** — 会话空白处右键可直接把剪贴板图片钉上去。
- **输入框附件** — 输入框里的图片附件同样支持查看。
- **独立设置分区** — 设置页新增「图片预览增强」分区。
