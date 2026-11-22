/**
 * The plugin's own settings page: one switch per capability, mirrored into
 * cockpit's "enhancement plugins" page through the `cockpitExtensions` service.
 * @module
 */
import { createElement, useEffect, useState } from 'react'
import { FEATURE_ITEMS, pickText, type FeatureKey, type SettingsStore } from './settings.ts'
import type { ViewerEnv } from './Viewer.tsx'

/** Re-render whenever any switch changes. */
function useStoreVersion(store: SettingsStore): number {
  const [version, setVersion] = useState(0)
  useEffect(() => store.subscribe(() => setVersion((value) => value + 1)), [store])
  return version
}

/** A single switch row; child rows are indented and disabled while the parent is off. */
function Row({ item, store }: { item: (typeof FEATURE_ITEMS)[number]; store: SettingsStore }): JSX.Element {
  const parentOn = item.parent === undefined ? true : store.get(item.parent)
  const checked = store.get(item.key)
  const disabled = !parentOn
  return (
    <div
      className={`dsh-ilp-set-row${item.parent !== undefined ? ' dsh-ilp-set-row-child' : ''}${disabled ? ' dsh-ilp-set-row-off' : ''}`}
    >
      <div className="dsh-ilp-set-copy">
        <div className="dsh-ilp-set-name">{pickText(item.title)}</div>
        <div className="dsh-ilp-set-desc">{pickText(item.description)}</div>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={pickText(item.title)}
        disabled={disabled}
        className="dsh-ilp-switch"
        data-on={checked ? '1' : undefined}
        onClick={() => store.set(item.key, !checked)}
      >
        <span className="dsh-ilp-switch-knob" />
      </button>
    </div>
  )
}

/** Settings page body; owner props (close, etc.) are not needed here. */
export function SettingsPanel({ store, env }: { store: SettingsStore; env: ViewerEnv }): JSX.Element {
  useStoreVersion(store)
  return (
    <div className="dsh-ilp-set">
      <h2 className="dsh-ilp-set-title">{env.t('settingsTitle')}</h2>
      <p className="dsh-ilp-set-lead">{env.t('settingsDesc')}</p>
      <div className="dsh-ilp-set-list">
        {FEATURE_ITEMS.map((item) => <Row key={item.key} item={item} store={store} />)}
      </div>
      <p className="dsh-ilp-set-foot">{env.t('settingsNote')}</p>
    </div>
  )
}

export type { FeatureKey }
