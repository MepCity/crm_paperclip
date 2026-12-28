"use client";

import {
  createContext,
  createElement,
  type ReactNode,
  useCallback,
  useContext,
  useMemo,
  useSyncExternalStore,
} from "react";

export type PreferenceValue = string | number | boolean;

/**
 * A new value, or what makes it from the stored one. The stored one may be newer than the value
 * on screen, because another browser tab writes to the same storage.
 */
export type PreferenceUpdate<T extends PreferenceValue> = T | ((stored: T) => T);

export type PreferenceScope = {
  orgSlug: string;
  userId: string;
};

const PreferenceContext = createContext<PreferenceScope | null>(null);

/** Choices that the server knows too, so that its page is drawn with them. */
const KnownPreferences = createContext<Readonly<Record<string, PreferenceValue>>>({});

export type PreferenceProviderProps = PreferenceScope & {
  known?: Readonly<Record<string, PreferenceValue>>;
  children: ReactNode;
};

export function PreferenceProvider({ orgSlug, userId, known, children }: PreferenceProviderProps) {
  const scope = useMemo(() => ({ orgSlug, userId }), [orgSlug, userId]);
  const inner = createElement(PreferenceContext.Provider, { value: scope }, children);
  return known ? createElement(KnownPreferences.Provider, { value: known }, inner) : inner;
}

export function buildStorageKey(scope: PreferenceScope | null, preferenceKey: string): string {
  if (!scope) {
    return `crm:pref:__memory__:${preferenceKey}`;
  }
  return `crm:pref:${scope.orgSlug}:${scope.userId}:${preferenceKey}`;
}

function matchesPreferenceType(value: unknown, defaultValue: PreferenceValue): boolean {
  return typeof value === typeof defaultValue;
}

function parseStoredValue<T extends PreferenceValue>(raw: string, defaultValue: T): T | null {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!matchesPreferenceType(parsed, defaultValue)) {
      return null;
    }
    return parsed as T;
  } catch {
    return null;
  }
}

function safeGetItem(storageKey: string): string | null {
  try {
    return localStorage.getItem(storageKey);
  } catch {
    return null;
  }
}

function safeSetItem(storageKey: string, value: PreferenceValue): void {
  try {
    localStorage.setItem(storageKey, JSON.stringify(value));
  } catch {
    // Quota, private mode, or disabled storage — memory-only fallback.
  }
}

const memoryValues = new Map<string, PreferenceValue>();
const phoneListValues = new Map<string, string>();
let phoneLayoutListener: (() => void) | undefined;
export const PHONE_LAYOUT = "(width < 48rem)";

/** Use in event handlers when a change must stay in the phone layout. */
export function isPhoneLayout() {
  return window.matchMedia?.(PHONE_LAYOUT).matches === true;
}
/** Keys read from storage with no valid persisted value (per-consumer defaults apply). */
const storageReadWithoutValue = new Set<string>();
const listeners = new Map<string, Set<() => void>>();

function subscribe(storageKey: string, listener: () => void): () => void {
  let set = listeners.get(storageKey);
  if (!set) {
    set = new Set();
    listeners.set(storageKey, set);
  }
  set.add(listener);
  return () => {
    set?.delete(listener);
    if (set?.size === 0) {
      listeners.delete(storageKey);
    }
  };
}

function notify(storageKey: string): void {
  for (const listener of listeners.get(storageKey) ?? []) {
    listener();
  }
}

function readSnapshot<T extends PreferenceValue>(
  storageKey: string,
  defaultValue: T,
  canPersist: boolean,
): T {
  if (memoryValues.has(storageKey)) {
    const stored = memoryValues.get(storageKey);
    if (stored !== undefined && matchesPreferenceType(stored, defaultValue)) {
      return stored as T;
    }
    return defaultValue;
  }
  if (storageReadWithoutValue.has(storageKey)) {
    return defaultValue;
  }
  if (canPersist) {
    const raw = safeGetItem(storageKey);
    if (raw === null) {
      storageReadWithoutValue.add(storageKey);
      return defaultValue;
    }
    const parsed = parseStoredValue(raw, defaultValue);
    if (parsed === null) {
      storageReadWithoutValue.add(storageKey);
      return defaultValue;
    }
    memoryValues.set(storageKey, parsed);
    return parsed;
  }
  return defaultValue;
}

/** A choice an older version stored in this browser, or null when it holds none. */
export function readStoredPreference<T extends PreferenceValue>(
  scope: PreferenceScope,
  key: string,
  kind: T,
): T | null {
  const raw = safeGetItem(buildStorageKey(scope, key));
  return raw === null ? null : parseStoredValue(raw, kind);
}

/** Takes choices that live with the account now out of this browser. */
export function forgetStoredPreferences(scope: PreferenceScope, keys: readonly string[]): void {
  for (const key of keys) {
    const storageKey = buildStorageKey(scope, key);
    memoryValues.delete(storageKey);
    try {
      localStorage.removeItem(storageKey);
    } catch {
      // Storage that cannot be written holds nothing to forget either.
    }
  }
}

/** Clears in-memory preference state between tests. */
export function resetPreferenceStoreForTests(): void {
  memoryValues.clear();
  phoneListValues.clear();
  phoneLayoutListener?.();
  phoneLayoutListener = undefined;
  storageReadWithoutValue.clear();
  listeners.clear();
}

export function usePreference(
  key: string,
  defaultValue: boolean,
): readonly [value: boolean, setValue: (next: PreferenceUpdate<boolean>) => void];
export function usePreference(
  key: string,
  defaultValue: number,
): readonly [value: number, setValue: (next: PreferenceUpdate<number>) => void];
export function usePreference(
  key: string,
  defaultValue: string,
): readonly [value: string, setValue: (next: PreferenceUpdate<string>) => void];
export function usePreference<T extends PreferenceValue>(
  key: string,
  defaultValue: T,
): readonly [value: T, setValue: (next: PreferenceUpdate<T>) => void];
export function usePreference<T extends PreferenceValue>(
  key: string,
  defaultValue: T,
): readonly [value: T, setValue: (next: PreferenceUpdate<T>) => void] {
  const scope = useContext(PreferenceContext);
  const storageKey = buildStorageKey(scope, key);
  const canPersist = scope !== null;
  const known = useContext(KnownPreferences)[key];

  const subscribeToStore = useCallback(
    (onStoreChange: () => void) => subscribe(storageKey, onStoreChange),
    [storageKey],
  );

  const value = useSyncExternalStore(
    subscribeToStore,
    () => readSnapshot(storageKey, defaultValue, canPersist),
    () => (matchesPreferenceType(known, defaultValue) ? (known as T) : defaultValue),
  );

  const setValue = useCallback(
    (update: PreferenceUpdate<T>) => {
      let next = update as T;
      if (typeof update === "function") {
        const raw = canPersist ? safeGetItem(storageKey) : null;
        const stored = raw === null ? null : parseStoredValue(raw, defaultValue);
        next = update(stored ?? readSnapshot(storageKey, defaultValue, canPersist));
      }
      storageReadWithoutValue.delete(storageKey);
      memoryValues.set(storageKey, next);
      if (canPersist) {
        safeSetItem(storageKey, next);
      }
      notify(storageKey);
    },
    [storageKey, canPersist, defaultValue],
  );

  return [value, setValue];
}

/** List layout changes made on a phone are shared by readers until the wide layout returns. */
export function useListLayoutPreference(
  key: string,
  defaultValue: string,
): readonly [value: string, setValue: (next: PreferenceUpdate<string>) => void] {
  const scope = useContext(PreferenceContext);
  const storageKey = buildStorageKey(scope, key);
  const [wide, setWide] = usePreference(key, defaultValue);
  const subscribeToStore = useCallback(
    (onStoreChange: () => void) => subscribe(storageKey, onStoreChange),
    [storageKey],
  );
  const phone = useSyncExternalStore(
    subscribeToStore,
    () => phoneListValues.get(storageKey),
    () => undefined,
  );

  function setValue(update: PreferenceUpdate<string>) {
    const layout = window.matchMedia?.(PHONE_LAYOUT);
    if (!layout?.matches) {
      setWide(update);
      return;
    }
    if (!phoneLayoutListener) {
      const clear = () => {
        const keys = [...phoneListValues.keys()];
        phoneListValues.clear();
        phoneLayoutListener?.();
        phoneLayoutListener = undefined;
        for (const key of keys) notify(key);
      };
      layout.addEventListener?.("change", clear);
      phoneLayoutListener = () => layout.removeEventListener?.("change", clear);
    }

    const current = phoneListValues.get(storageKey) ?? wide;
    phoneListValues.set(storageKey, typeof update === "function" ? update(current) : update);
    notify(storageKey);
  }

  return [phone ?? wide, setValue];
}

/** The signed-in user of the surrounding preference scope, or null outside the app shell. */
export function useCurrentUserId(): string | null {
  return useContext(PreferenceContext)?.userId ?? null;
}
