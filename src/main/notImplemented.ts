/** Placeholder used by stubs so the app runs end to end before each workstream lands. */
export const notImplemented = (what: string, owner: string): never => {
  throw new Error(`${what} is not built yet (${owner})`)
}
