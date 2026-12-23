/** Splits a total in cents evenly. Leftover cents go to the first people, one each. */
export function splitTotal(total: number, parts: number): number[] {
  const share = Math.floor(total / parts);
  const leftover = total % parts;
  return Array.from({ length: parts }, (_, person) => (person < leftover ? share + 1 : share));
}
