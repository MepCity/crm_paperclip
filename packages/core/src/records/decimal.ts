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

  /** `units` of the last of `scale` decimals. */
  static ofUnits(units: number, scale: number): Decimal {
    return new Decimal(BigInt(units), scale);
  }
  parts(): { units: bigint; scale: number } {
    return { units: this.units, scale: this.scale };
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

/** Whole numbers below this divide into the one number nearest to the decimal they stand for. */
const EXACT = 1e15;
/** The value as a whole number of units of `1 / unit`; undefined when it has more decimals. */
function inUnits(value: number, unit: number): number | undefined {
  const units = Math.round(value * unit);
  return Math.abs(units) < EXACT && units / unit === value ? units : undefined;
}

/**
 * The exact decimal result of a calculation with amounts of few decimals, without big integers;
 * undefined when it needs them.
 */
export const quick = {
  plus(a: number, b: number): number | undefined {
    const [x, y] = [inUnits(a, 1e6), inUnits(b, 1e6)];
    if (x === undefined || y === undefined) return undefined;
    return Math.abs(x + y) < EXACT ? (x + y) / 1e6 || 0 : undefined;
  },
  times(a: number, b: number): number | undefined {
    for (const unit of [1e2, 1e4]) {
      const [x, y] = [inUnits(a, unit), inUnits(b, unit)];
      if (x === undefined || y === undefined) continue;
      return Math.abs(x * y) < EXACT ? (x * y) / (unit * unit) || 0 : undefined;
    }
    return undefined;
  },
  over(a: number, b: number): number | undefined {
    const [x, y] = [inUnits(a, 1e4), inUnits(b, 1e4)];
    if (x === undefined || !y || Math.abs(x) * 1e4 >= EXACT) return undefined;
    // Only when a quotient of four decimals gives the dividend back is it the whole answer.
    const units = Math.round((x / y) * 1e4);
    return units * y === x * 1e4 ? units / 1e4 || 0 : undefined;
  },
};

/** Beyond this many digits a value is no amount any more; it goes on as a plain number. */
const LONGEST = 10n ** 400n;
const LARGEST = 10n ** 308n;
const decimalsOf = (value: bigint) => value.toString().length;

/**
 * A number a calculation goes on with: `1 / 3 * 3` is 1 and `0.1 + 0.2` is 0.3. Whole numbers stay
 * numbers, so most calculations never make one of these.
 */
export class Fraction {
  private constructor(
    private readonly top: bigint,
    /** Above zero. */
    private readonly bottom: bigint,
  ) {}

  static of(value: number | Fraction): Fraction {
    if (value instanceof Fraction) return value;
    const { units, scale } = Decimal.of(value).parts();
    return new Fraction(units, 10n ** BigInt(scale));
  }
  private static made(top: bigint, bottom: bigint): number | Fraction {
    const value = bottom < 0n ? new Fraction(-top, -bottom) : new Fraction(top, bottom);
    const size = value.top < 0n ? -value.top : value.top;
    if (value.bottom === 1n && size <= BigInt(Number.MAX_SAFE_INTEGER)) return Number(value.top);
    return size > LARGEST || value.bottom > LONGEST ? value.toNumber() : value;
  }

  plus(value: number | Fraction): number | Fraction {
    const other = Fraction.of(value);
    return this.bottom === other.bottom
      ? Fraction.made(this.top + other.top, this.bottom)
      : Fraction.made(
          this.top * other.bottom + other.top * this.bottom,
          this.bottom * other.bottom,
        );
  }
  times(value: number | Fraction): number | Fraction {
    const other = Fraction.of(value);
    return Fraction.made(this.top * other.top, this.bottom * other.bottom);
  }
  /** Null for a division by zero. */
  over(value: number | Fraction): number | Fraction | null {
    const other = Fraction.of(value);
    if (other.top === 0n) return null;
    return Fraction.made(this.top * other.bottom, this.bottom * other.top);
  }
  /** What a division leaves, with the sign of this number; null for a division by zero. */
  rest(value: number | Fraction): number | Fraction | null {
    const other = Fraction.of(value);
    if (other.top === 0n) return null;
    return Fraction.made(
      (this.top * other.bottom) % (other.top * this.bottom),
      this.bottom * other.bottom,
    );
  }
  /** Below zero when this is the smaller one, 0 when both are equal. */
  compare(value: number | Fraction): number {
    const other = Fraction.of(value);
    const [left, right] = [this.top * other.bottom, other.top * this.bottom];
    return left < right ? -1 : left > right ? 1 : 0;
  }
  /** Half away from zero, as `roundAmount`. */
  round(places: number): number {
    return rounded(this.top * 10n ** BigInt(places), this.bottom, places);
  }
  /** The whole number that is not above this one. */
  floor(): number | Fraction {
    const whole = this.top / this.bottom;
    return Fraction.made(this.top % this.bottom < 0n ? whole - 1n : whole, 1n);
  }
  /** Halves go up, also below zero: -3.5 becomes -3. */
  roundUp(places: number): number | Fraction {
    const unit = 10n ** BigInt(places);
    const units = Fraction.of(
      new Fraction(this.top * unit * 2n + this.bottom, this.bottom * 2n).floor(),
    );
    return Fraction.made(units.top, units.bottom * unit);
  }
  /** The nearest number there is. */
  toNumber(): number {
    if (this.top === 0n) return 0;
    const whole = decimalsOf(this.top < 0n ? -this.top : this.top) - decimalsOf(this.bottom);
    const places = Math.max(0, 20 - whole);
    const units = (this.top * 10n ** BigInt(places)) / this.bottom;
    return Number(`${units}e-${places}`);
  }
}

/** Adds up many amounts exactly, as fast as plain numbers as long as they have few decimals. */
export class AmountSum {
  private units = 0;
  private rest = Decimal.of(0);

  add(value: number | Decimal): void {
    if (value instanceof Decimal) {
      this.rest = this.rest.plus(value);
      return;
    }
    const units = inUnits(value, 1e6);
    if (units === undefined) this.rest = this.rest.plus(value);
    else {
      this.units += units;
      if (Math.abs(this.units) > EXACT) this.settle();
    }
  }
  private settle(): void {
    this.rest = this.rest.plus(Decimal.ofUnits(this.units, 6));
    this.units = 0;
  }
  total(): Decimal {
    this.settle();
    return this.rest;
  }
}

/** Finer than any amount that is entered; only what a sum of odd values has beyond it goes. */
export const SUM_PLACES = 10;
const sumOf = (values: Iterable<number | Decimal>) => {
  const sum = new AmountSum();
  for (const value of values) sum.add(value);
  return sum.total();
};
/** The sum of amounts, rounded once: 0.1 and 0.2 are 0.3. */
export const sumAmounts = (values: Iterable<number | Decimal>, places = SUM_PLACES): number =>
  sumOf(values).round(places);
/** The average of amounts, rounded once, from their exact sum; null without any amount. */
export const averageAmount = (values: readonly number[], places = SUM_PLACES): number | null =>
  values.length ? sumOf(values).dividedBy(values.length, places) : null;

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
export function roundAmount(value: number, places: number): number {
  // A whole number is its own amount; adding nothing takes the sign off a zero.
  if (!Number.isFinite(value) || Number.isSafeInteger(value)) return value + 0;
  const units = places <= 6 ? inUnits(value, 1e6) : undefined;
  if (units === undefined) return Decimal.of(value).round(places);
  const step = 10 ** (6 - places);
  const kept = Math.floor((Math.abs(units) * 2 + step) / (step * 2)) / 10 ** places;
  return units < 0 ? -kept + 0 : kept;
}

/** As `roundAmount`, but halves go up, also below zero; every digit of a large number is kept. */
export function roundAmountUp(value: number | Fraction, places: number): number | Fraction {
  if (typeof value === "number") {
    if (Number.isSafeInteger(value)) return value + 0;
    const units = inUnits(value, 1e6);
    if (units !== undefined) {
      if (places >= 6) return value;
      const step = 10 ** (6 - places);
      return Math.floor((units * 2 + step) / (step * 2)) / 10 ** places + 0;
    }
  }
  return Fraction.of(value).roundUp(places);
}

/** `percent` hundredths of an amount, rounded; NaN when one of them is not a number. */
export const percentOf = (amount: number, percent: number, places: number): number =>
  Number.isFinite(amount) && Number.isFinite(percent)
    ? Decimal.of(amount).percent(percent).round(places)
    : Number.NaN;
