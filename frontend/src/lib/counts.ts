/** "2,000": thousands grouped with commas, the same on every phone (no Intl needed). */
export const groupDigits = (n: number) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ",");

/** "1 reel", "3 reels": a count with its noun, singular for exactly one. */
export function countOf(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}
