/**
 * Inline SVG glyphs the host's icon set does not provide (zoom in / zoom out).
 * Drawn in the same 24px outline style and `currentColor` stroke as the host
 * icons so they inherit theme tokens naturally.
 * @module
 */
import type { JSX } from 'react'

/** Shared props: the host icon components accept `size` and `className`. */
export interface GlyphProps {
  size?: number
  className?: string
}

function Frame({ size = 18, className, children }: GlyphProps & { children: JSX.Element[] }): JSX.Element {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  )
}

/** Magnifier with a plus — zoom in. */
export function ZoomInGlyph(props: GlyphProps): JSX.Element {
  return (
    <Frame {...props}>
      <circle cx={11} cy={11} r={7} />
      <line x1={20} y1={20} x2={16.2} y2={16.2} />
      <line x1={11} y1={8} x2={11} y2={14} />
      <line x1={8} y1={11} x2={14} y2={11} />
    </Frame>
  )
}

/** Magnifier with a minus — zoom out. */
export function ZoomOutGlyph(props: GlyphProps): JSX.Element {
  return (
    <Frame {...props}>
      <circle cx={11} cy={11} r={7} />
      <line x1={20} y1={20} x2={16.2} y2={16.2} />
      <line x1={8} y1={11} x2={14} y2={11} />
    </Frame>
  )
}
