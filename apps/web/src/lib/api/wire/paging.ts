/** A page number from the query string; the service refuses what is not a positive integer. */
export function pagingNumber(value: string | undefined, fallback: number): number {
  return value === undefined || value === "" ? fallback : Number(value);
}
