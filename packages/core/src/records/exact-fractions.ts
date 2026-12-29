/**
 * Fractions of whole numbers for tests, written without the arithmetic they check. A number is
 * read by its shortest decimal text.
 */
export type Exact = readonly [top: bigint, bottom: bigint];

export function exactOf(value: number): Exact {
  const [digits = "0", exponent = "0"] = value.toString().split("e");
  const [whole = "0", part = ""] = digits.split(".");
  const scale = part.length - Number(exponent);
  const units = BigInt(whole + part);
  return scale >= 0 ? [units, 10n ** BigInt(scale)] : [units * 10n ** BigInt(-scale), 1n];
}
export const exactSum = (values: readonly number[]): Exact =>
  values
    .map(exactOf)
    .reduce(([a, b], [c, d]) => (b === d ? [a + c, b] : [a * d + c * b, b * d]), [0n, 1n]);
export const exactOver = ([a, b]: Exact, [c, d]: Exact): Exact =>
  c < 0n ? [-a * d, -b * c] : [a * d, b * c];

/** The largest whole number that is not above the fraction. */
export const exactFloor = ([a, b]: Exact): bigint => (a % b < 0n ? a / b - 1n : a / b);
/** Halves go away from zero, or up. */
export function exactRound([a, b]: Exact, places: number, half: "away" | "up" = "away"): number {
  const scaled: Exact = [2n * a * 10n ** BigInt(places) + b, 2n * b];
  const units =
    a < 0n && half === "away"
      ? -exactFloor([-2n * a * 10n ** BigInt(places) + b, 2n * b])
      : exactFloor(scaled);
  return Number(`${units}e-${places}`) + 0;
}

/** The same digits in every run. */
export function digitsFrom(seed: number) {
  let state = seed;
  const digits = (below: number) => {
    state = (state * 48271) % 2147483647;
    return state % below;
  };
  /** An amount of up to eight whole digits and `places` decimals. */
  const amount = (places = 7) => {
    const whole = digits(10 ** (1 + digits(8)));
    const value = Number(`${whole}.${String(digits(10 ** 9)).slice(0, digits(places + 1)) || 0}`);
    return (digits(2) ? value : -value) + 0;
  };
  return { digits, amount };
}
