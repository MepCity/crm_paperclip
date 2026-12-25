"use client";

import dynamic from "next/dynamic";
import { useParams } from "next/navigation";
import { useEffect } from "react";
import { moduleEntryByTab } from "./directory";
import { orTryAgain } from "./page-definition";
import { fetchRecordPage } from "./record-pages";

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

/** The page itself and its requests come first on a slow connection. */
const AHEAD_AFTER_MS = 1500;

/**
 * From a list people open records and forms, from a record its form and the list. The code of
 * those comes while they read, so the click does not wait for it. A failure is told by the page.
 */
export function PagesAhead() {
  const tab = String(useParams<{ moduleTab?: string }>()?.moduleTab ?? "");
  const module = moduleEntryByTab(tab)?.apiName;
  useEffect(() => {
    const line = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
    if (!module || line?.saveData) return;
    let timer: ReturnType<typeof setTimeout>;
    const later = () => {
      timer = setTimeout(() => {
        for (const fetchCode of [
          () => fetchRecordPage(module),
          () => import("./pages/form"),
          () => import("./pages/list"),
        ])
          fetchCode().catch(() => {});
      }, AHEAD_AFTER_MS);
    };
    if (document.readyState === "complete") later();
    else window.addEventListener("load", later, { once: true });
    return () => {
      clearTimeout(timer);
      window.removeEventListener("load", later);
    };
  }, [module]);
  return null;
}
