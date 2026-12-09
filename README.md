# DSH Image Lightbox+

会话图片灯箱：缩放、切换、复制、下载与钉图。

## 功能预览

![图片查看器：缩放、底部胶片条与工具栏](docs/images/lightbox.webp)

*图片查看器：缩放、底部胶片条与工具栏*

## 安装

```bash
dsh plugin --profile <profile> add dsh-image-lightbox-plus
```

## 功能

- 点击会话图片打开灯箱
- 缩放、适应窗口、100%
- 多图切换与底部胶片条
- 复制、下载、钉图/钉剪贴板
- 输入框附件同样支持

## 钉在会话上

在会话里右键任意图片，菜单里选「钉在会话上」，这张图就会固定到会话表面当参考：
可以拖动、滚轮缩放、拖边框等比裁剪，刷新后仍在，还支持同时钉多张。

会话空白处右键，则可以把剪贴板里的图片直接钉到会话上。

![右键菜单中的「钉在会话上」](docs/images/pin-menu.webp)

## 设置

Settings → Cockpit → **More plugins**（或独立分组）。

## 兼容性

- DSH: `>=0.2.0-rc.2 <0.3.0`
- Node: `>=20`
- 平台: Web

## 许可证

本项目采用 **MIT + Commons Clause**：可以免费使用、修改、分发，包括在公司内部使用；
但**不得转售**本软件或其修改版，也不得将其作为收费产品/服务提供。

如需转售授权或商业合作，请通过邮件 hellocta@foxmail.com 联系作者。
详见 [LICENSE](./LICENSE)。
