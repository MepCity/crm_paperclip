"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { useUiTranslations } from "@/i18n/client-provider";
import "./print-page.css";

/** Lets the page paint once before the print window freezes it. */
const PRINT_DELAY_MS = 300;

export function PrintToolbar({ title, moduleLabel }: { title: string; moduleLabel: string }) {
  const router = useRouter();
  const t = useUiTranslations();
  const [pdf, setPdf] = useState(false);
  // Export to PDF opens this page with `?pdf=1`: the browser's print window writes the file and
  // proposes the page title as its name.
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("pdf") !== "1") return;
    setPdf(true);
    const timer = setTimeout(() => {
      document.title = `${moduleLabel} - ${title}`;
      window.print();
    }, PRINT_DELAY_MS);
    return () => clearTimeout(timer);
  }, [moduleLabel, title]);
  return (
    <header className="print-page__toolbar">
      <div>
        <div className="print-page__module">{moduleLabel}</div>
        <h1 className="print-page__title">{title}</h1>
        {pdf ? <p className="print-page__pdf-hint">{t("records.print.pdfHint")}</p> : null}
      </div>
      <div className="print-page__actions">
        <Button variant="primary" onPress={() => window.print()}>
          {t("recordUi.print.print")}
        </Button>
        <Button variant="secondary" onPress={() => router.back()}>
          {t("common.actions.close")}
        </Button>
      </div>
    </header>
  );
}
