/**
 * Type-only view of the browser-half context: importing these modules merges
 * the `ctx.slots` (ui-slots) declarations so the compiler knows `slots`.
 * No value import of a `@deepseek-ai/*` package appears here — the client
 * bundle may only take react / cordis / ui-primitives from the loader.
 * @module
 */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-ui-slots'

/** The browser-half root context. */
export type ClientContext = Context
