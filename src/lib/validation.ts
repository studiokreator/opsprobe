/**
 * Returns true when the value contains ASCII control characters.
 *
 * Written as a loop instead of a regex so the intent stays explicit and lint
 * rules that forbid control characters in regular expressions do not fire.
 */
export function hasControlCharacters(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code <= 0x1f || code === 0x7f) {
      return true;
    }
  }
  return false;
}
