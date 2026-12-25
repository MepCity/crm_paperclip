"use client";

import { isMadeModule } from "@crm/core/records/made-modules";
import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useSyncExternalStore,
} from "react";
import { createPortal } from "react-dom";
import { APP_NAME } from "@/app-info";
import { english, type MessageKey } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";

type SetTitle = (title: string) => void;
type Title = { text: string; loading: boolean };
export const PageTitleContext = createContext<SetTitle | null>(null);

const titlesByShell = new WeakMap<SetTitle, Set<Title>>();
function activeTitle(registered: ReadonlySet<Title>) {
  const titles = [...registered];
  return titles.findLast((title) => !title.loading) ?? titles.at(-1);
}

/**
 * Where the header leaves room beside the title. The place itself is not the context value: a value
 * that changes once the header is there makes React drop the page the server sent and draw it again.
 */
export function createPageTitleSlot() {
  let place: HTMLElement | null = null;
  const listeners = new Set<() => void>();
  return {
    get: () => place,
    set(next: HTMLElement | null) {
      place = next;
      for (const listener of listeners) listener();
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}
/** Null outside the shell. */
export const PageTitleSlotContext = createContext<ReturnType<typeof createPageTitleSlot> | null>(
  null,
);

const nowhere = () => null;
const never = () => () => {};

/** Draws controls of a page beside its title in the header. */
export function BesidePageTitle({ children }: { children: ReactNode }) {
  const slot = useContext(PageTitleSlotContext);
  const place = useSyncExternalStore(slot?.subscribe ?? never, slot?.get ?? nowhere, nowhere);
  if (!slot) return children;
  return place ? createPortal(children, place) : null;
}

/** Declare once per page, including error and loading fallbacks. */
export function PageTitle({ title }: { title: string }) {
  const t = useUiTranslations();
  const adapter = useMetadataDisplayAdapter();
  const made = title.replace(/s$/, "");
  const module = isMadeModule(made)
    ? [made]
    : Object.entries(english.metadata.modules).find(([, labels]) => labels.plural === title);
  const shellKey = Object.entries(english.shell).find(([, label]) => label === title)?.[0];
  const displayTitle = module
    ? adapter.getModulePlural(module[0] ?? title, title)
    : shellKey
      ? t(`shell.${shellKey}` as MessageKey)
      : title;
  const setTitle = useContext(PageTitleContext);
  if (!setTitle) throw new Error("PageTitle must be rendered inside AppShell.");
  const loading = title === english.shell.loading || title === t("shell.loading");
  const entry = useMemo(() => ({ text: displayTitle, loading }), [displayTitle, loading]);
  useLayoutEffect(() => {
    const registered = titlesByShell.get(setTitle) ?? new Set<Title>();
    titlesByShell.set(setTitle, registered);
    registered.add(entry);
    if (activeTitle(registered) === entry) setTitle(entry.text);
    return () => {
      const wasActive = activeTitle(registered) === entry;
      registered.delete(entry);
      const next = wasActive ? activeTitle(registered) : undefined;
      if (next) {
        setTitle(next.text);
        document.title = `${next.text} | ${APP_NAME}`;
      }
    };
  }, [entry, setTitle]);
  // The framework may apply route metadata before this effect. Only the current title can replace it.
  useEffect(() => {
    const registered = titlesByShell.get(setTitle);
    if (registered && activeTitle(registered) === entry)
      document.title = `${entry.text} | ${APP_NAME}`;
  }, [entry, setTitle]);
  return null;
}
