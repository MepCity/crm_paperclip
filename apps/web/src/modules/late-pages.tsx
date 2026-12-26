"use client";

import { notifyManager, useIsFetching, useQueryClient } from "@tanstack/react-query";
import dynamic from "next/dynamic";
import { useParams } from "next/navigation";
import {
  Suspense,
  startTransition,
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { useOptionalOrgSlug } from "@/lib/api/client/provider";
import { apiKeys } from "@/lib/api/client/query-keys";
import { moduleEntryByTab } from "./directory";
import { ScreensOf } from "./module-pages";
import { orTryAgain } from "./page-definition";
import { RecordPageAhead } from "./record-pages";

/*
 * The large kinds of page. The layout and the pages both reach this file: only then does the
 * bundler name the same files for the page and for what is fetched ahead.
 */
export const ListPage = dynamic(() =>
  orTryAgain(() => import("./pages/list").then((code) => code.ListPage)),
);
export const FormPage = dynamic(() =>
  orTryAgain(() => import("./pages/form").then((code) => code.FormPage)),
);

/** A page that asks for nothing, or one that never stops asking, is taken for ready after this. */
const READY_AFTER_MS = 1500;
/** Between two rounds of requests a page is quiet for a moment and not ready yet. */
const QUIET_MS = 150;

type Line = { saveData?: boolean; effectiveType?: string };
/** Who saves data, or has next to no connection, gets the code of a page when it opens. */
function mayFetchAhead(): boolean {
  const line = (navigator as Navigator & { connection?: Line }).connection;
  return !line?.saveData && !line?.effectiveType?.endsWith("2g");
}

/** Code that pages share or have of their own: `list`, `form`, `screens Contacts`, `record Contacts`. */
type Code = "list" | "form" | `screens ${string}` | `record ${string}`;

/** The code of the page that a link of this organization leads to, where a module has it. */
export function codeOf(href: string): Code[] {
  const [, tab, first, second, third] =
    /^\/crm\/[^/]+\/tab\/([^/?#]+)(?:\/([^/?#]+))?(?:\/([^/?#]+))?(?:\/([^/?#]+))?/.exec(href) ??
    [];
  const module = tab && moduleEntryByTab(tab)?.apiName;
  if (!module) return [];
  if (!first || first === "list" || (first === "custom-view" && third === "list"))
    return [`screens ${module}`, "list"];
  if (first === "create" || second === "edit" || second === "clone")
    return [`screens ${module}`, "form"];
  return /^\d+$/.test(first) && !second ? [`screens ${module}`, `record ${module}`] : [];
}

const withMore = (known: readonly Code[], codes: readonly Code[]): readonly Code[] => {
  const more = codes.filter((code) => !known.includes(code));
  return more.length && mayFetchAhead() ? [...known, ...more] : known;
};

/**
 * Drawn ahead of its time, a page gives nothing but fetches its code. `import()` beside the
 * `dynamic()` of the page would fetch other files: the bundler makes those of `dynamic()` apart.
 */
function CodeAhead({ code }: { code: Code }) {
  if (code === "list") return <ListPage ahead />;
  if (code === "form") return <FormPage ahead />;
  const [kind, module = ""] = code.split(" ");
  return kind === "screens" ? (
    <ScreensOf ahead module={module} />
  ) : (
    <RecordPageAhead module={module} />
  );
}

const noPageData = () => false;

/**
 * From a list people open records and forms, from a record its form and the list. The code of
 * those comes once the page has its data, so the click does not wait for it. That of another
 * module comes at the first sign that somebody wants it: the pointer or the focus on its link.
 */
export function PagesAhead() {
  const tab = String(useParams<{ moduleTab?: string }>()?.moduleTab ?? "");
  const module = moduleEntryByTab(tab)?.apiName;
  const orgSlug = useOptionalOrgSlug();
  const cache = useQueryClient().getQueryCache();
  // The cache also tells while a page is being drawn, when nothing else may be updated.
  const subscribe = useCallback(
    (changed: () => void) => cache.subscribe(notifyManager.batchCalls(changed)),
    [cache],
  );
  const hasPageData = useSyncExternalStore(
    subscribe,
    () =>
      Boolean(
        orgSlug &&
          module &&
          cache.findAll({
            queryKey: apiKeys.module(orgSlug, module),
            type: "active",
            predicate: ({ queryKey, state }) =>
              (queryKey[4] === "list" || queryKey[4] === "record") && state.status === "success",
          }).length,
      ),
    noPageData,
  );
  const [loaded, setLoaded] = useState(false);
  const [wanted, setWanted] = useState<readonly Code[]>([]);
  const quiet = useIsFetching() === 0;
  /** Before the first request it is quiet too, with nothing to see yet. */
  const asked = useRef(false);

  useEffect(() => {
    const done = () => setLoaded(true);
    if (document.readyState === "complete") return done();
    window.addEventListener("load", done, { once: true });
    return () => window.removeEventListener("load", done);
  }, []);

  useEffect(() => {
    if (!quiet) asked.current = true;
    if (!module || !loaded) return;
    const timer = setTimeout(
      () =>
        startTransition(() =>
          setWanted((known) =>
            withMore(known, [`screens ${module}`, `record ${module}`, "form", "list"]),
          ),
        ),
      hasPageData || (quiet && asked.current) ? QUIET_MS : READY_AFTER_MS,
    );
    return () => clearTimeout(timer);
  }, [module, loaded, quiet, hasPageData]);

  useEffect(() => {
    const signed = ({ target }: Event) => {
      const link = target instanceof Element ? target.closest("a[href]") : null;
      const codes = codeOf(link?.getAttribute("href") ?? "");
      if (codes.length) startTransition(() => setWanted((known) => withMore(known, codes)));
    };
    const signs = ["pointerover", "focusin"] as const;
    for (const sign of signs) document.addEventListener(sign, signed, { passive: true });
    return () => {
      for (const sign of signs) document.removeEventListener(sign, signed);
    };
  }, []);

  return wanted.map((code) => (
    <Suspense key={code} fallback={null}>
      <CodeAhead code={code} />
    </Suspense>
  ));
}
