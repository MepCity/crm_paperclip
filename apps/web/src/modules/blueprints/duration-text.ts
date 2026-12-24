const UNITS = [
  ["day", 86_400],
  ["hour", 3600],
  ["minute", 60],
  ["second", 1],
] as const;

/** The two largest units that matter: "3 days 4 hr", "12 min". */
export function durationText(seconds: number, language: string): string {
  const first = Math.max(
    0,
    UNITS.findIndex(([, size]) => seconds >= size),
  );
  const start = seconds < 1 ? UNITS.length - 1 : first;
  let rest = seconds;
  return UNITS.slice(start, start + 2)
    .flatMap(([unit, size], index) => {
      const count = Math.floor(rest / size);
      rest -= count * size;
      return count || !index
        ? [new Intl.NumberFormat(language, { style: "unit", unit }).format(count)]
        : [];
    })
    .join(" ");
}
