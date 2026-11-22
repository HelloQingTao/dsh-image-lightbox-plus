/**
 * dsh-image-lightbox-plus, host half (`package.json#main` → `lib/index.js`).
 *
 * The host loader mounts this module's export surface as a cordis plugin. This
 * plugin is client-only: the host half is inert and owns no services.
 * @module
 */

/** Plugin id the composition mounts this module as (`cordis.patch.yml`). */
export const name = 'dsh-image-lightbox-plus'

/** No host-side service requirements. */
export const inject: string[] = []

/** No host-side behaviour; the viewer lives entirely in the browser half. */
export function apply(): void {}
