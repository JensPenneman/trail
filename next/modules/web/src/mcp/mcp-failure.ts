/** A call that cannot be answered: its message is one of the fixed answers, never the caller's words. */
export class McpFailure extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'McpFailure';
  }
}
