/** One line of plain text without anything invisible in it. Null when it is not text or too long. */
export function line(v: unknown, max: number): string | null {
  if (typeof v !== 'string' || v.length > max * 8) return null;
  const s = v
    .normalize('NFC')
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\s]+/gu, ' ')
    // no towers of accents
    .replace(/(\p{M}{2})\p{M}+/gu, '$1')
    .trim();
  return [...s].length <= max ? s : null;
}
export const linked = (s: string) => /https?:|www\.|\b[a-z0-9-]+\.(com|net|org|io|ru|xyz|me|co|app|link|shop|top|in)\b/i.test(s);

/** Names go on the board without being read first, so the worst words are kept out. The owner can remove the rest. */
const ROOTS = [
  'fuck',
  'shit',
  'cunt',
  'nigg',
  'fagg',
  'bitch',
  'whore',
  'slut',
  'rapist',
  'penis',
  'vagina',
  'porn',
  'hitler',
  'nazi',
];
const SWAP: Record<string, string> = { '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '@': 'a', $: 's', '!': 'i' };
export const rude = (s: string) => {
  const t = s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[013457@$!]/g, (c) => SWAP[c] ?? c)
    .replace(/[^a-z]/g, '');
  const two = t.replace(/(.)\1{2,}/g, '$1$1'),
    one = t.replace(/(.)\1+/g, '$1');
  // a root with a double letter must keep it, or "night" would be refused
  return ROOTS.some((w) => two.includes(w) || (!/(.)\1/.test(w) && one.includes(w)));
};
