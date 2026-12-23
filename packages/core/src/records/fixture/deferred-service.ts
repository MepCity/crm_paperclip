type Shape<T> = { readonly [Key in keyof T]-?: "call" | "sync" | readonly string[] };

/** Where the calls of a deferred service go. */
export interface ServiceAccess<T> {
  /** Runs one operation on the service, once its state may be read. */
  call(name: string, work: (service: T) => unknown): Promise<unknown>;
  /** The service itself when its state is loaded, for members that answer without a promise. */
  direct(): T | undefined;
}

/**
 * Stands in for a service whose state has to be made current first: every call waits for that.
 * `sync` members answer without a promise, so they cannot wait; callers of those open the store
 * beforehand.
 */
export function deferredService<T extends object>(shape: Shape<T>, access: ServiceAccess<T>): T {
  const call = (path: readonly string[], args: unknown[]) =>
    access.call(path.join("."), async (service) => {
      let owner: unknown;
      let target: unknown = service;
      for (const name of path) {
        owner = target;
        target = (target as Record<string, unknown>)[name];
      }
      if (typeof target !== "function") throw new Error("Unknown record service operation.");
      return target.apply(owner, args);
    });
  const stand: Record<string, unknown> = {};
  for (const [name, kind] of Object.entries<"call" | "sync" | readonly string[]>(shape)) {
    if (kind === "sync")
      Object.defineProperty(stand, name, {
        get() {
          const service = access.direct();
          if (!service) throw new Error(`Open the record store before using "${name}".`);
          return (service as Record<string, unknown>)[name];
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
