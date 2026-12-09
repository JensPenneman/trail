/**
 * Whether an argument list holds a word that is neither one of the program's switches nor a flag
 * with its value: a misspelled switch, a switch written with `=value`, or a stray word. A flag that
 * takes a value is followed by it; a missing value is left to the program's own refusal.
 */
export function unknownArgument(
  argv: readonly string[],
  switches: readonly string[],
  valued: readonly string[],
): boolean {
  for (let at = 0; at < argv.length; at += 1) {
    const word = argv[at];
    if (valued.includes(word ?? '')) {
      at += 1;
    } else if (!switches.includes(word ?? '')) {
      return true;
    }
  }
  return false;
}
