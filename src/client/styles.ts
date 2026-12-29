/**
 * Viewer stylesheet. One namespaced `<style>` node (`.dsh-ilp-`), reusing host
 * theme tokens only — never hard-coded colours — so the viewer follows every
 * light/dark/brand theme. Installed once per page.
 * @module
 */

/** Marker attribute so a re-applied bundle reuses the existing node. */
export const STYLE_ATTR = 'data-dsh-ilp-style'

const CSS = `
.dsh-ilp-gallery{display:flex;flex-wrap:wrap;gap:10px;max-width:100%;min-width:0}
.dsh-ilp-gallery[data-align=end]{justify-content:flex-end;align-self:flex-end}
.dsh-ilp-gallery[data-align=start]{justify-content:flex-start;align-self:flex-start}
.dsh-ilp-frame{display:grid;place-items:center;min-width:44px;min-height:44px;padding:0;margin:0;overflow:hidden;border:.5px solid var(--dsw-alias-border-l2-darkmode-thin);border-radius:var(--dsw-radius-xl);background:var(--dsw-alias-interactive-bg-hover);cursor:zoom-in;-webkit-user-drag:none}
.dsh-ilp-frame[data-variant=tile]{width:64px;height:64px}
.dsh-ilp-frame[data-variant=thumbnail]{width:48px;height:48px}
.dsh-ilp-frame:focus-visible{outline:2px solid var(--dsw-alias-brand-primary,var(--dsw-alias-label-primary));outline-offset:2px}
.dsh-ilp-frame img{display:block;width:100%;height:100%;object-fit:cover;-webkit-user-drag:none}
.dsh-ilp-frame[data-variant=thumbnail] img{object-fit:contain}
.dsh-ilp-state{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;color:var(--dsw-alias-label-tertiary);font-size:12px;line-height:1.1}
.dsh-ilp-error{color:var(--dsw-alias-label-tertiary);background:var(--dsw-alias-interactive-bg-hover-danger)}
.dsh-ilp-retry{display:inline-flex;align-items:center;gap:2px;border:0;background:transparent;color:inherit;font-size:12px;cursor:pointer;padding:2px}
.dsh-ilp-spin{animation:dsh-ilp-spin 1s linear infinite}
@keyframes dsh-ilp-spin{to{transform:rotate(360deg)}}

.dsh-ilp-backdrop{position:fixed;inset:0;z-index:1000}
.dsh-ilp-stage{position:absolute;inset:var(--dsh-frame-chrome-top,0px) 0 0;display:flex;align-items:center;justify-content:center;padding:40px;overflow:hidden;touch-action:none}
.dsh-ilp-stage:focus{outline:none}
.dsh-ilp-mask{position:absolute;inset:0;background:var(--dsw-alias-bg-mask-1);backdrop-filter:var(--dsw-mask-blur)}
.dsh-ilp-canvas{position:relative;display:flex;align-items:center;justify-content:center;width:100%;height:100%;overflow:hidden}
.dsh-ilp-img{display:block;max-width:none;max-height:none;border-radius:var(--dsw-radius-lg);background:var(--dsw-specific-input-major);box-shadow:var(--dsw-elevation-prominent);transform-origin:center center;user-select:none;-webkit-user-drag:none;will-change:transform}
.dsh-ilp-buffer{position:absolute;inset:0;z-index:0;display:flex;align-items:center;justify-content:center;pointer-events:none}
.dsh-ilp-stage>.dsh-ilp-img{position:relative;z-index:1}
.dsh-ilp-img[data-mode=grab]{cursor:grab}
.dsh-ilp-img[data-mode=grabbing]{cursor:grabbing}
/* Bottom stack: optional thumbnail strip above the floating pill. */
.dsh-ilp-bottom{position:absolute;left:50%;bottom:24px;transform:translateX(-50%);z-index:3;display:flex;flex-direction:column;align-items:center;gap:8px;max-width:calc(100% - 32px)}
.dsh-ilp-strip{position:relative;isolation:isolate;transform:translateZ(0);display:flex;align-items:center;gap:8px;padding:6px;max-width:min(78vw,720px);overflow-x:auto;scroll-padding:6px;scrollbar-width:none;border:.5px solid var(--dsw-alias-border-l3,var(--dsw-alias-border-l2-darkmode-thin));border-radius:14px;background:transparent;box-shadow:var(--dsw-elevation-panel)}
.dsh-ilp-strip::-webkit-scrollbar{display:none}
.dsh-ilp-strip::after{content:"";flex:0 0 6px}
/* Opaque overlays follow the host theme polarity (body[data-ds-dark-theme]),
 * not cockpit-suite's [data-cx-rb] wall-contrast guard. That guard makes
 * transparent rightbar text readable against the wallpaper; pairing our opaque
 * strip/pill with it produced a white bar and dark buttons in dark theme. */
.dsh-ilp-strip-wrap,.dsh-ilp-strip,.dsh-ilp-toolbar{--dsh-ilp-surface:rgba(248,249,250,.94);--dsh-ilp-ink:#0f1115}
body[data-ds-dark-theme] .dsh-ilp-strip-wrap,body[data-ds-dark-theme] .dsh-ilp-strip,body[data-ds-dark-theme] .dsh-ilp-toolbar{--dsh-ilp-surface:rgba(32,33,39,.94);--dsh-ilp-ink:#f9fafb}
.dsh-ilp-strip::before,.dsh-ilp-toolbar::before{content:"";position:absolute;inset:0;border-radius:inherit;background:var(--dsh-ilp-surface);z-index:-1;pointer-events:none}
/* Right-edge fade only while the filmstrip has more items to scroll to. */
.dsh-ilp-strip-wrap{position:relative;display:flex;justify-content:center;max-width:100%}
.dsh-ilp-strip-wrap::after{content:"";position:absolute;top:0;right:.5px;bottom:0;width:22px;border-radius:0 14px 14px 0;background:linear-gradient(90deg,transparent,var(--dsh-ilp-surface));pointer-events:none;opacity:0;z-index:2;transition:opacity .12s}
.dsh-ilp-strip-wrap[data-more-right]::after{opacity:1}
/* Each thumbnail carries its own frame so pale screenshots stay distinct from
 * the strip surface and from each other (in both light and dark polarity). */
.dsh-ilp-thumb{flex:0 0 auto;box-sizing:border-box;width:46px;height:34px;padding:0;margin:0;border:1px solid var(--dsw-alias-border-l3,var(--dsw-alias-border-l2-darkmode-thin));border-radius:7px;overflow:hidden;background:var(--dsw-alias-interactive-bg-hover);box-shadow:0 1px 2px rgba(0,0,0,.12);cursor:pointer;opacity:.72;transition:opacity .12s}
.dsh-ilp-thumb img{display:block;width:100%;height:100%;object-fit:cover}
.dsh-ilp-thumb:hover{opacity:.92}
.dsh-ilp-thumb[data-on]{opacity:1;box-shadow:0 0 0 2px var(--dsw-alias-brand-primary,var(--dsw-alias-label-primary))}
.dsh-ilp-thumb:focus-visible{outline:2px solid var(--dsw-alias-brand-primary,var(--dsw-alias-label-primary));outline-offset:2px}
.dsh-ilp-toolbar{position:relative;isolation:isolate;transform:translateZ(0);display:flex;align-items:center;gap:2px;padding:4px;border:.5px solid var(--dsw-alias-border-l3,var(--dsw-alias-border-l2-darkmode-thin));border-radius:999px;background:transparent;box-shadow:var(--dsw-elevation-panel)}
.dsh-ilp-btn{display:grid;place-items:center;width:30px;height:30px;padding:0;border:0;border-radius:999px;background:transparent;color:var(--dsh-ilp-ink);cursor:pointer;transition:background .12s,color .12s}
.dsh-ilp-btn:hover{background:var(--dsw-alias-interactive-bg-hover)}
.dsh-ilp-btn:disabled{opacity:.35;cursor:default;background:transparent}
.dsh-ilp-btn:focus-visible{outline:2px solid var(--dsw-alias-brand-primary,var(--dsw-alias-label-primary));outline-offset:1px}
.dsh-ilp-pct{min-width:46px;height:30px;padding:0 8px;border:0;border-radius:999px;background:transparent;color:var(--dsh-ilp-ink);font-size:12px;font-weight:500;font-variant-numeric:tabular-nums;cursor:pointer}
.dsh-ilp-pct:hover{background:var(--dsw-alias-interactive-bg-hover)}
.dsh-ilp-pct:focus-visible{outline:2px solid var(--dsw-alias-brand-primary,var(--dsw-alias-label-primary));outline-offset:1px}
.dsh-ilp-div{width:1px;height:16px;margin:0 2px;background:var(--dsw-alias-border-l2-darkmode-thin)}

/* Right document pane: double buffer + filmstrip + pill inside the stable content root. */
.dsh-ilp-rp-host,.dsh-ilp-rp-layer{display:contents}
.dsh-ilp-rp-buffer{position:absolute;z-index:35;pointer-events:none;display:block;object-fit:fill}
.dsh-ilp-rp-bottom{position:absolute;left:50%;bottom:16px;transform:translateX(-50%);z-index:40;display:flex;flex-direction:column;align-items:center;gap:8px;max-width:calc(100% - 24px)}
.dsh-ilp-rp-bottom .dsh-ilp-strip{max-width:100%}
.dsh-ilp-rp-bottom .dsh-ilp-strip-wrap{max-width:100%}
.dsh-ilp-rp{display:flex;justify-content:center;max-width:100%}
/* Our pill replaces the host's hover zoom controls while it is mounted. */
[data-textpreview-content]:has(> .dsh-ilp-rp-host) [data-document-zoom-controls]{display:none!important}
/* While the previous frame is held, the host's loading indicator must not flash over it. */
[data-textpreview-content][data-ilp-buffer="1"] [data-document-loading]{visibility:hidden!important}
/* Pinned images on the conversation surface. */
.dsh-ilp-pin-root{display:contents}
.dsh-ilp-pins{position:fixed;pointer-events:none;z-index:45;overflow:hidden}
.dsh-ilp-pin{position:absolute;border-radius:10px;box-shadow:0 12px 32px rgba(0,0,0,.28);background:var(--dsw-specific-input-major);pointer-events:auto;cursor:move;border:1.5px solid transparent;touch-action:none}
.dsh-ilp-pin:hover,.dsh-ilp-pin[data-active]{border-color:var(--dsw-alias-brand-primary,#2f6d4f)}
.dsh-ilp-pin img{display:block;width:100%;height:100%;object-fit:cover;border-radius:8px;user-select:none;-webkit-user-drag:none;pointer-events:none}
.dsh-ilp-pin-close{position:absolute;top:4px;right:4px;width:20px;height:20px;padding:0;border:0;border-radius:999px;background:rgba(0,0,0,.5);color:#fff;font-size:13px;line-height:1;display:grid;place-items:center;cursor:pointer;opacity:0;transition:opacity .12s;z-index:2}
.dsh-ilp-pin:hover .dsh-ilp-pin-close{opacity:1}
.dsh-ilp-pin-h{position:absolute;width:9px;height:9px;border-radius:2px;background:var(--dsw-specific-menu,#fff);border:1.5px solid var(--dsw-alias-brand-primary,#2f6d4f);box-shadow:0 1px 2px rgba(0,0,0,.25);opacity:0;transition:opacity .12s;z-index:2}
.dsh-ilp-pin:hover .dsh-ilp-pin-h,.dsh-ilp-pin[data-active] .dsh-ilp-pin-h{opacity:1}
.dsh-ilp-pin-h-nw{left:-5px;top:-5px;cursor:nwse-resize}
.dsh-ilp-pin-h-n{left:50%;top:-5px;transform:translateX(-50%);cursor:ns-resize}
.dsh-ilp-pin-h-ne{right:-5px;top:-5px;cursor:nesw-resize}
.dsh-ilp-pin-h-w{left:-5px;top:50%;transform:translateY(-50%);cursor:ew-resize}
.dsh-ilp-pin-h-e{right:-5px;top:50%;transform:translateY(-50%);cursor:ew-resize}
.dsh-ilp-pin-h-sw{left:-5px;bottom:-5px;cursor:nesw-resize}
.dsh-ilp-pin-h-s{left:50%;bottom:-5px;transform:translateX(-50%);cursor:ns-resize}
.dsh-ilp-pin-h-se{right:-5px;bottom:-5px;cursor:nwse-resize}

/* Plugin settings page. */
.dsh-ilp-set{max-width:720px;padding:22px 24px;color:var(--dsw-alias-label-primary)}
.dsh-ilp-set-title{margin:0 0 4px;font-size:18px;font-weight:600;line-height:1.3}
.dsh-ilp-set-lead{margin:0 0 16px;font-size:12.5px;color:var(--dsw-alias-label-secondary)}
.dsh-ilp-set-list{display:flex;flex-direction:column;border-top:1px solid var(--dsw-alias-border-l2-darkmode-thin)}
.dsh-ilp-set-row{display:flex;align-items:center;justify-content:space-between;gap:20px;padding:14px 2px;border-bottom:1px solid var(--dsw-alias-border-l2-darkmode-thin)}
.dsh-ilp-set-row-child{margin-left:18px;padding-left:14px;border-left:2px solid var(--dsw-alias-border-l2-darkmode-thin);border-bottom:none}
.dsh-ilp-set-row-off{opacity:.45}
.dsh-ilp-set-copy{min-width:0}
.dsh-ilp-set-name{font-size:13.5px;font-weight:500;line-height:1.4}
.dsh-ilp-set-desc{margin-top:2px;font-size:12px;line-height:1.45;color:var(--dsw-alias-label-secondary)}
.dsh-ilp-set-foot{margin:16px 0 0;font-size:12px;color:var(--dsw-alias-label-tertiary)}
.dsh-ilp-switch{position:relative;flex:0 0 auto;width:38px;height:22px;padding:0;border:0;border-radius:999px;background:var(--dsw-alias-border-l2-darkmode-thin);cursor:pointer;transition:background .15s}
.dsh-ilp-switch[data-on]{background:var(--dsw-alias-brand-primary,#2f6d4f)}
.dsh-ilp-switch:disabled{cursor:default}
.dsh-ilp-switch:focus-visible{outline:2px solid var(--dsw-alias-brand-primary,var(--dsw-alias-label-primary));outline-offset:2px}
.dsh-ilp-switch-knob{position:absolute;top:3px;left:3px;width:16px;height:16px;border-radius:999px;background:#fff;box-shadow:0 1px 2px rgba(0,0,0,.3);transition:transform .15s}
.dsh-ilp-switch[data-on] .dsh-ilp-switch-knob{transform:translateX(16px)}

`

/** Inject the stylesheet unless a previous mount already did. */
export function installStyles(): void {
  if (typeof document === 'undefined') return
  if (document.head.querySelector(`style[${STYLE_ATTR}]`) !== null) return
  const style = document.createElement('style')
  style.setAttribute(STYLE_ATTR, '')
  style.textContent = CSS
  document.head.appendChild(style)
}
