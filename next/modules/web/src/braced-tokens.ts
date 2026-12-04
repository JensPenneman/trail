/** The `{…}` tokens of a text, each from a `{` to the next `}`: one pass, every character read once. */
export function bracedTokens(text: string): string[] {
  const tokens: string[] = [];
  let open = text.indexOf('{');
  while (open !== -1) {
    const close = text.indexOf('}', open + 1);
    if (close === -1) break;
    tokens.push(text.slice(open, close + 1));
    open = text.indexOf('{', close + 1);
  }
  return tokens;
}
