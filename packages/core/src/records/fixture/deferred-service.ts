type Shape<T> = { readonly [Key in keyof T]-?: "call" | "sync" | readonly string[] };

/**
 * Stands in for a service whose state is still loading: every call waits for `open` first.
 * `sync` members answer without a promise, so they cannot wait; callers of those open the
 * store beforehand.
 */
export function deferredService<T extends object>(shape: Shape<T>, open: () => Promise<T>): T {
  let opened: Promise<T> | undefined;
  const service = () => {
    opened ??= open().catch((error) => {
      opened = undefined;
      throw error;
    });
    return opened;
  };
  const call = async (path: readonly string[], args: unknown[]) => {
    let owner: unknown;
    let target: unknown = await service();
    for (const name of path) {
      owner = target;
      target = (target as Record<string, unknown>)[name];
    }
    if (typeof target !== "function") throw new Error("Unknown record service operation.");
    return target.apply(owner, args);
  };
  const stand: Record<string, unknown> = {};
  for (const [name, kind] of Object.entries<"call" | "sync" | readonly string[]>(shape)) {
    if (kind === "sync")
      Object.defineProperty(stand, name, {
        get() {
          throw new Error(`Open the record store before using "${name}".`);
        },
      });
    else if (kind === "call") stand[name] = (...args: unknown[]) => call([name], args);
    else
      stand[name] = Object.fromEntries(
        kind.map((member) => [member, (...args: unknown[]) => call([name, member], args)]),
      );
  }
  return stand as T;
}
