import type { Api } from '@shared/ipc'

/** The preload bridge. In unit tests (jsdom) there is no window.api; tests should mock this module. */
export const api: Api = (globalThis as unknown as { api: Api }).api
