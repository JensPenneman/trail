/** A stream or a state the import refuses: a code, the kind of line and its number, never a value (the export holds personal data). */
export class Refusal extends Error {
  readonly code: string;
  readonly kind: string | undefined;
  readonly lineNumber: number | undefined;

  constructor(code: string, at?: { readonly kind: string; readonly number: number }) {
    super(code);
    this.code = code;
    this.kind = at?.kind;
    this.lineNumber = at?.number;
  }
}
