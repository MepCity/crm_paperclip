/** The path of a request with the names of its parameters instead of their values. */
export function routeOf(pathname: string, params: Readonly<Record<string, unknown>>): string {
  const open = Object.entries(params).flatMap(([name, value]) =>
    (Array.isArray(value) ? value : [value]).map((one) => ({ name, value: String(one) })),
  );
  return pathname
    .split("/")
    .map((segment, index) => {
      // `/crm/v2.2` comes first and is never a parameter.
      if (index < 3) return segment;
      const at = open.findIndex(({ value }) => value === segment || value === decoded(segment));
      return at < 0 ? segment : `{${open.splice(at, 1)[0]?.name}}`;
    })
    .join("/");
}
const decoded = (segment: string) => {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
};
