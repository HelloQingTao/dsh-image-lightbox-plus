# DSH Image Lightbox+

**English** | [中文](#中文)

---

## English

A real image viewer for DSH conversations: zoom in to read small screenshots, flip through images in one place, and pin them as context references while you chat.

### Preview

![Image viewer: zoom, bottom filmstrip and toolbar](docs/images/lightbox.webp)

*Image viewer: zoom, bottom filmstrip and toolbar*

### The problem it solves

Viewing a conversation image in DSH used to be painful:

- **No zoom** — conversation images couldn't be enlarged, so small or detailed screenshots were hard to make out.
- **One at a time** — you had to open an image, close it, then open the next; there was no quick way to flip through them.
- **Right-panel images couldn't zoom** — opening one from the right sidebar only gave you the full view, with no zoom.

This plugin fixes all three, and adds pinning: any image opens into a full viewer with zoom / fit / 100%; a bottom filmstrip flips through every image of a message; and you can pin an image onto the conversation as a reference to compare against while you keep chatting.

### Install

```bash
dsh plugin --profile <profile> add dsh-image-lightbox-plus
```

### Features

- Open any image into a zoomable viewer — zoom in/out, fit to window, reset to 100%
- Flip through all images of a message with the bottom filmstrip — no more opening and closing one by one
- Copy or download the current image
- Right-pane image preview: flicker-free switching with a same-folder thumbnail strip and zoom/copy/download pill
- Pin an image onto the conversation as a reference, for side-by-side comparison
- Works for input-box attachments and images opened from the right panel too

### Pin on the conversation

Right-click any image in a conversation and choose "Pin on conversation"; the image is then fixed onto the conversation surface as a reference. You can drag it, zoom it with the wheel, and crop it proportionally by dragging the edges. It stays after a refresh, and you can pin several at once. Handy when you want to keep a screenshot in sight while you keep chatting — comparing it against the conversation as you go.

Right-click an empty area of the conversation to pin an image straight from the clipboard.

![The "Pin on conversation" item in the right-click menu](docs/images/pin-menu.webp)

### Settings

The settings sidebar section **"Image preview enhancements"** (its own section; if Cockpit is installed, it is grouped under "Enhancements").

### Compatibility

- DSH: `>=0.2.0-rc.2`
- Node: `^22.19.0 || >=24.0.0`
- Platform: Web

### License

This project uses **MIT + Commons Clause**: you may use, modify and distribute it for free, including internal company use; but you **may not resell** this software or a modified version, nor provide it as a paid product or service.

For resale licensing or commercial cooperation, contact the author at hellocta@foxmail.com. See [LICENSE](./LICENSE).

---

## 中文

给 DSH 会话的图片一个真正的查看器：小图能放大看清、多图一处连翻、还能把图钉在会话上随时对照上下文。

### 功能预览

![图片查看器：缩放、底部胶片条与工具栏](docs/images/lightbox.webp)

*图片查看器：缩放、底部胶片条与工具栏*

### 解决的痛点

在 DSH 里看会话图片，以前挺难受的：

- **不能缩放** —— 会话里的图片放不大，小图、细节截图看不清。
- **只能一张一张看** —— 看一张得点开、再关掉，才能看下一张，没法快速连翻。
- **右侧栏的图也放不大** —— 从右侧栏点开图片只有全图，不能缩放。

本插件把这三件事都解决了，还多了「钉图」：点开任意图片就是完整查看器，可缩放、适应窗口、100%；底部胶片条一屏连着切换同一消息里的多张图；还能把图片钉在会话上当参考，边聊边对照。

### 安装

```bash
dsh plugin --profile <profile> add dsh-image-lightbox-plus
```

### 功能

- 点开任意图片即是可缩放查看器 —— 放大/缩小、适应窗口、100%
- 底部胶片条连着切换同一消息的多张图，不用再一张张开、关
- 复制、下载当前图片
- 右侧栏图片预览：切换不闪烁，底部带同文件夹缩略图条与缩放/复制/下载胶囊
- 把图片钉在会话上当参考，随时对照对比
- 输入框附件、右侧栏打开的图片同样支持

### 钉在会话上

在会话里右键任意图片，菜单里选「钉在会话上」，这张图就会固定到会话表面当参考：
可以拖动、滚轮缩放、拖边框等比裁剪，刷新后仍在，还支持同时钉多张。钉住的图会一直留在会话里，方便一边看一边对照上下文（比如对着截图里的报错继续追问）。

会话空白处右键，则可以把剪贴板里的图片直接钉到会话上。

![右键菜单中的「钉在会话上」](docs/images/pin-menu.webp)

### 设置

设置页左侧分区 **「图片预览增强」**（自带独立分区；若装了 Cockpit，则归入「增强插件」分组）。

### 兼容性

- DSH: `>=0.2.0-rc.2`
- Node: `^22.19.0 || >=24.0.0`
- 平台: Web

### 许可证

本项目采用 **MIT + Commons Clause**：可以免费使用、修改、分发，包括在公司内部使用；
但**不得转售**本软件或其修改版，也不得将其作为收费产品/服务提供。

如需转售授权或商业合作，请通过邮件 hellocta@foxmail.com 联系作者。
详见 [LICENSE](./LICENSE)。
