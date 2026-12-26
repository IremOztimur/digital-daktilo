/** The Turkish F layout, as found on daktilos made for Turkey since 1955. */
export const KEY_ROWS = [
  [...'+1234567890/-'],
  [...'fgğıodrnhpqw'],
  [...'uieaütkmlyşx'],
  [...'jövcçzsb.,'],
];

const SHIFTED: Record<string, string> = {
  '*': '+', '!': '1', '"': '2', '^': '3', $: '4', '%': '5', '&': '6',
  "'": '7', '(': '8', ')': '9', '=': '0', '?': '/', _: '-', ':': '.', ';': ',',
};

const ALL_KEYS = KEY_ROWS.flat();

/** The key that goes down for a character. Anything not on the machine borrows a stable stand-in. */
export function keyFor(char: string): string {
  if (/\s/.test(char)) return ' ';
  const lower = char.toLocaleLowerCase('tr');
  const key = SHIFTED[lower] ?? lower;
  if (ALL_KEYS.includes(key)) return key;
  return ALL_KEYS[(key.codePointAt(0) ?? 0) % ALL_KEYS.length];
}

/** Where a key sits, from -1 (far left) to 1 (far right). */
export function keyPosition(key: string): number {
  for (const row of KEY_ROWS) {
    const i = row.indexOf(key);
    if (i >= 0) return (i / (row.length - 1)) * 2 - 1;
  }
  return 0;
}
