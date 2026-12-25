/** Thrown by an edit op that cannot apply. The message is shown to the user and the AI. */
export class EditError extends Error {}

export class NotImplementedError extends EditError {
  constructor(op: string) {
    super(`'${op}' is not implemented yet`)
  }
}
