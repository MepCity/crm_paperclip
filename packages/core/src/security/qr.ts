/**
 * A QR code (ISO/IEC 18004) for one text: bytes, error correction level M, versions 1 to 20. Small
 * enough to own, and the secret in it never meets somebody else's code or server.
 */

const ECC_PER_BLOCK = [
  10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26,
];
const BLOCKS = [1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16];

function multiply(x: number, y: number): number {
  let product = 0;
  for (let bit = 7; bit >= 0; bit--) {
    product = (product << 1) ^ ((product >>> 7) * 0x11d);
    product ^= ((y >>> bit) & 1) * x;
  }
  return product;
}

function correction(data: readonly number[], degree: number): number[] {
  const divisor = Array<number>(degree).fill(0);
  divisor[degree - 1] = 1;
  let root = 1;
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < degree; j++)
      divisor[j] = multiply(divisor[j] ?? 0, root) ^ (divisor[j + 1] ?? 0);
    root = multiply(root, 2);
  }
  const rest = Array<number>(degree).fill(0);
  for (const byte of data) {
    const factor = byte ^ (rest.shift() ?? 0);
    rest.push(0);
    for (let i = 0; i < degree; i++) rest[i] = (rest[i] ?? 0) ^ multiply(divisor[i] ?? 0, factor);
  }
  return rest;
}

/** Bytes a version holds, error correction included. */
function capacity(version: number): number {
  let modules = (16 * version + 128) * version + 64;
  if (version >= 2) {
    const marks = Math.floor(version / 7) + 2;
    modules -= (25 * marks - 10) * marks - 55;
    if (version >= 7) modules -= 36;
  }
  return modules >>> 3;
}

function codewords(bytes: Uint8Array): { version: number; all: number[] } {
  for (let version = 1; version <= BLOCKS.length; version++) {
    const blocks = BLOCKS[version - 1] ?? 1;
    const ecc = ECC_PER_BLOCK[version - 1] ?? 0;
    const total = capacity(version);
    const room = total - blocks * ecc;
    const countBits = version < 10 ? 8 : 16;
    if (4 + countBits + bytes.length * 8 > room * 8) continue;
    const bits = `0100${bytes.length.toString(2).padStart(countBits, "0")}${Array.from(bytes, (byte) => byte.toString(2).padStart(8, "0")).join("")}`;
    const closed = bits.padEnd(Math.min(room * 8, bits.length + 4), "0");
    const data = (closed.padEnd(Math.ceil(closed.length / 8) * 8, "0").match(/.{8}/g) ?? []).map(
      (byte) => Number.parseInt(byte, 2),
    );
    for (let pad = 0xec; data.length < room; pad ^= 0xec ^ 0x11) data.push(pad);
    // Short blocks come first; the long ones hold one byte more.
    const short = blocks - (total % blocks);
    const size = Math.floor(total / blocks) - ecc;
    const parts: { data: number[]; ecc: number[] }[] = [];
    for (let block = 0, at = 0; block < blocks; block++) {
      const part = data.slice(at, at + size + (block < short ? 0 : 1));
      at += part.length;
      parts.push({ data: part, ecc: correction(part, ecc) });
    }
    const all: number[] = [];
    for (const kind of ["data", "ecc"] as const)
      for (let i = 0; i <= size + ecc; i++)
        for (const part of parts) {
          const byte = part[kind][i];
          if (byte !== undefined) all.push(byte);
        }
    return { version, all };
  }
  throw new RangeError("The text is too long for a QR code.");
}

const MASKS: ((x: number, y: number) => boolean)[] = [
  (x, y) => (x + y) % 2 === 0,
  (_, y) => y % 2 === 0,
  (x) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];

type Grid = boolean[][];
const at = (grid: Grid, x: number, y: number) => grid[y]?.[x] ?? false;

/** Lower is easier to read for a camera. */
function penalty(grid: Grid): number {
  const size = grid.length;
  let score = 0;
  let dark = 0;
  for (const turned of [false, true])
    for (let line = 0; line < size; line++) {
      const text = Array.from({ length: size }, (_, i) =>
        (turned ? at(grid, line, i) : at(grid, i, line)) ? "1" : "0",
      ).join("");
      for (const run of text.match(/0{5,}|1{5,}/g) ?? []) score += run.length - 2;
      score += (`0000${text}0000`.match(/(?=00001011101|10111010000)/g)?.length ?? 0) * 40;
    }
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const own = at(grid, x, y);
      if (own) dark++;
      if (x && y && own === at(grid, x - 1, y) && own === at(grid, x, y - 1))
        if (own === at(grid, x - 1, y - 1)) score += 3;
    }
  return score + Math.floor(Math.abs((dark * 20) / (size * size) - 10)) * 10;
}

/** Rows of modules, true for dark. The quiet zone around it is up to whoever draws it. */
export function qrCode(text: string): Grid {
  const { version, all } = codewords(new TextEncoder().encode(text));
  const size = version * 4 + 17;
  const grid: Grid = Array.from({ length: size }, () => Array<boolean>(size).fill(false));
  const fixed: Grid = Array.from({ length: size }, () => Array<boolean>(size).fill(false));
  const set = (x: number, y: number, dark: boolean) => {
    if (x < 0 || y < 0 || x >= size || y >= size) return;
    (grid[y] as boolean[])[x] = dark;
    (fixed[y] as boolean[])[x] = true;
  };

  for (let i = 0; i < size; i++) {
    set(6, i, i % 2 === 0);
    set(i, 6, i % 2 === 0);
  }
  for (const [cx, cy] of [
    [3, 3],
    [size - 4, 3],
    [3, size - 4],
  ] as const)
    for (let dy = -4; dy <= 4; dy++)
      for (let dx = -4; dx <= 4; dx++) {
        const ring = Math.max(Math.abs(dx), Math.abs(dy));
        set(cx + dx, cy + dy, ring !== 2 && ring !== 4);
      }
  if (version > 1) {
    const marks = Math.floor(version / 7) + 2;
    const step = Math.floor((version * 8 + marks * 3 + 5) / (marks * 4 - 4)) * 2;
    const places = [6];
    for (let i = marks - 2; i >= 0; i--) places.push(size - 7 - i * step);
    for (const [i, cx] of places.entries())
      for (const [j, cy] of places.entries()) {
        const corner =
          (i === 0 && j === 0) || (i === 0 && j === marks - 1) || (i === marks - 1 && j === 0);
        if (corner) continue;
        for (let dy = -2; dy <= 2; dy++)
          for (let dx = -2; dx <= 2; dx++)
            set(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
      }
  }
  if (version >= 7) {
    let rest = version;
    for (let i = 0; i < 12; i++) rest = (rest << 1) ^ ((rest >>> 11) * 0x1f25);
    const bits = (version << 12) | rest;
    for (let i = 0; i < 18; i++) {
      const dark = ((bits >>> i) & 1) === 1;
      const [a, b] = [size - 11 + (i % 3), Math.floor(i / 3)];
      set(a, b, dark);
      set(b, a, dark);
    }
  }
  const drawFormat = (mask: number) => {
    // Level M is 00, so the data is the mask alone.
    let rest = mask;
    for (let i = 0; i < 10; i++) rest = (rest << 1) ^ ((rest >>> 9) * 0x537);
    const bits = ((mask << 10) | rest) ^ 0x5412;
    const bit = (i: number) => ((bits >>> i) & 1) === 1;
    for (let i = 0; i <= 5; i++) set(8, i, bit(i));
    set(8, 7, bit(6));
    set(8, 8, bit(7));
    set(7, 8, bit(8));
    for (let i = 9; i < 15; i++) set(14 - i, 8, bit(i));
    for (let i = 0; i < 8; i++) set(size - 1 - i, 8, bit(i));
    for (let i = 8; i < 15; i++) set(8, size - 15 + i, bit(i));
    set(8, size - 8, true);
  };
  drawFormat(0);

  let index = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let step = 0; step < size; step++)
      for (const x of [right, right - 1]) {
        const y = ((right + 1) & 2) === 0 ? size - 1 - step : step;
        if (at(fixed, x, y)) continue;
        (grid[y] as boolean[])[x] = (((all[index >>> 3] ?? 0) >>> (7 - (index & 7))) & 1) === 1;
        index++;
      }
  }

  const flip = (mask: number) => {
    const invert = MASKS[mask] as (x: number, y: number) => boolean;
    for (let y = 0; y < size; y++)
      for (let x = 0; x < size; x++)
        if (!at(fixed, x, y) && invert(x, y)) (grid[y] as boolean[])[x] = !at(grid, x, y);
  };
  const scores = MASKS.map((_, mask) => {
    flip(mask);
    drawFormat(mask);
    const score = penalty(grid);
    flip(mask);
    return score;
  });
  const best = scores.indexOf(Math.min(...scores));
  flip(best);
  drawFormat(best);
  return grid;
}
