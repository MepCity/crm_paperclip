/**
 * An exact fraction. Client-safe.
 *
 * A slice of a tier can be a third of an amount, which has no last decimal. Every step of an
 * incentive therefore stays a fraction of whole numbers and is rounded once, at the very end.
 */
export class Ratio {
  private constructor(
    private readonly top: bigint,
    /** Always above zero. */
    private readonly bottom: bigint,
  ) {}

  /** A number by its shortest decimal text, so 0.1 is a tenth; or a decimal text itself. */
  static of(value: number | string | Ratio): Ratio {
    if (value instanceof Ratio) return value;
    const match = /^(-?)(\d+)(?:\.(\d+))?(?:e([+-]\d+))?$/.exec(String(value));
    if (!match) throw new RangeError("Not a decimal number.");
    const [, sign, whole = "", part = "", exponent = "0"] = match;
    const scale = part.length - Number(exponent);
    const units = BigInt(`${sign}${whole}${part}`);
    return scale >= 0
      ? new Ratio(units, 10n ** BigInt(scale))
      : new Ratio(units * 10n ** BigInt(-scale), 1n);
  }

  static sum(values: Iterable<number | string | Ratio>): Ratio {
    let total = Ratio.of(0);
    for (const value of values) total = total.plus(value);
    return total;
  }

  plus(value: number | string | Ratio): Ratio {
    const other = Ratio.of(value);
    return this.bottom === other.bottom
      ? new Ratio(this.top + other.top, this.bottom)
      : new Ratio(this.top * other.bottom + other.top * this.bottom, this.bottom * other.bottom);
  }
  minus(value: number | string | Ratio): Ratio {
    return this.plus(Ratio.of(value).times(-1));
  }
  times(value: number | string | Ratio): Ratio {
    const other = Ratio.of(value);
    return new Ratio(this.top * other.top, this.bottom * other.bottom);
  }
  over(value: number | string | Ratio): Ratio {
    const other = Ratio.of(value);
    if (other.top === 0n) throw new RangeError("Division by zero.");
    const sign = other.top < 0n ? -1n : 1n;
    return new Ratio(this.top * other.bottom * sign, this.bottom * other.top * sign);
  }
  /** `percent` hundredths of this value. */
  percent(percent: number | Ratio): Ratio {
    return this.times(percent).over(100);
  }

  /** Below zero when this is the smaller one, 0 when both are equal. */
  compare(value: number | string | Ratio): number {
    const { top } = this.minus(value);
    return top < 0n ? -1 : top > 0n ? 1 : 0;
  }

  /** Half away from zero, the same for amounts above and below it. */
  round(places: number): number {
    const size = (this.top < 0n ? -this.top : this.top) * 10n ** BigInt(places);
    const units = (size * 2n + this.bottom) / (this.bottom * 2n);
    if (units === 0n) return 0;
    const text = units.toString().padStart(places + 1, "0");
    const cut = text.length - places;
    return Number(`${this.top < 0n ? "-" : ""}${text.slice(0, cut)}.${text.slice(cut) || "0"}`);
  }
}
