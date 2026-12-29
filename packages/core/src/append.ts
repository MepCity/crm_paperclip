/** `push` for a list without a limit: a call takes only so many arguments. */
export function append<T>(target: T[], items: Iterable<T>): void {
  for (const item of items) target.push(item);
}
