/**
 * Exact decimal arithmetic for amounts. Client-safe.
 *
 * `0.1 + 0.2` and `1.005 * 100` are not what they look like in binary numbers. Every amount is
 * therefore read by its shortest decimal text, worked with as a whole number of its smallest
 * units, and rounded once, where the rules say so.
 */
export class Decimal {
  private constructor(
    private readonly units: bigint,
    private readonly scale: number,
  ) {}

  static of(value: number): Decimal {
    if (Number.isSafeInteger(value)) return new Decimal(BigInt(value), 0);
    if (!Number.isFinite(value)) throw new RangeError("Not a finite number.");
    const [digits = "0", exponent = "0"] = value.toString().split("e");
    const [whole = "0", part = ""] = digits.split(".");
    const scale = part.length - Number(exponent);
    const units = BigInt(whole + part);
    return scale >= 0 ? new Decimal(units, scale) : new Decimal(units * 10n ** BigInt(-scale), 0);
  }

  static sum(values: Iterable<number>): Decimal {
    let total = Decimal.of(0);
    for (const value of values) total = total.plus(value);
    return total;
  }

  private static from(value: Decimal | number): Decimal {
    return typeof value === "number" ? Decimal.of(value) : value;
  }

  private at(scale: number): bigint {
    return this.units * 10n ** BigInt(scale - this.scale);
  }

  plus(value: Decimal | number): Decimal {
    const other = Decimal.from(value);
    const scale = Math.max(this.scale, other.scale);
    return new Decimal(this.at(scale) + other.at(scale), scale);
  }

  minus(value: Decimal | number): Decimal {
    return this.plus(Decimal.from(value).times(-1));
  }

  times(value: Decimal | number): Decimal {
    const other = Decimal.from(value);
    return new Decimal(this.units * other.units, this.scale + other.scale);
  }

  /** `percent` hundredths of this value. */
  percent(percent: number): Decimal {
    const share = this.times(percent);
    return new Decimal(share.units, share.scale + 2);
  }

  /** The quotient, rounded half away from zero; most quotients have no last decimal. */
  dividedBy(value: Decimal | number, places: number): number {
    const other = Decimal.from(value);
    if (other.units === 0n) throw new RangeError("Division by zero.");
    const scale = Math.max(this.scale, other.scale);
    return rounded(this.at(scale) * 10n ** BigInt(places), other.at(scale), places);
  }

  /** Half away from zero, the same for amounts above and below it. */
  round(places: number): number {
    return rounded(this.units * 10n ** BigInt(places), 10n ** BigInt(this.scale), places);
  }

  /** Below zero when this is the smaller one, 0 when both are equal. */
  compare(value: Decimal | number): number {
    const { units } = this.minus(value);
    return units < 0n ? -1 : units > 0n ? 1 : 0;
  }
}

function rounded(dividend: bigint, divisor: bigint, places: number): number {
  const negative = dividend < 0n !== divisor < 0n;
  const top = dividend < 0n ? -dividend : dividend;
  const bottom = divisor < 0n ? -divisor : divisor;
  const units = (top * 2n + bottom) / (bottom * 2n);
  if (units === 0n) return 0;
  const text = units.toString().padStart(places + 1, "0");
  const cut = text.length - places;
  return Number(`${negative ? "-" : ""}${text.slice(0, cut)}.${text.slice(cut) || "0"}`);
}

/** Rounds one amount; anything that is not a number stays what it is. */
export const roundAmount = (value: number, places: number): number =>
  Number.isFinite(value) ? Decimal.of(value).round(places) : value;

/** `percent` hundredths of an amount, rounded; NaN when one of them is not a number. */
export const percentOf = (amount: number, percent: number, places: number): number =>
  Number.isFinite(amount) && Number.isFinite(percent)
    ? Decimal.of(amount).percent(percent).round(places)
    : Number.NaN;
