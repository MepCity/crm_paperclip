"use client";

import { useRouter } from "next/navigation";
import { type ReactNode, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { useUiTranslations } from "@/i18n/client-provider";
import "@/components/parts.css";

/** Lets the page paint once before the print window freezes it. */
const PRINT_DELAY_MS = 300;

export function PrintToolbar({
  title,
  moduleLabel,
  file,
  onClose,
  preview = false,
  children,
  disabled = false,
  problem,
}: {
  title: string;
  moduleLabel: string;
  /** For documents the server writes as a file: `?pdf=1` downloads it and Print prints it. */
  file?: { download: () => void; print: () => void };
  /** For a page with a tab of its own, which has nothing to go back to. */
  onClose?: () => void;
  preview?: boolean;
  /** More actions, before Print. */
  children?: ReactNode;
  disabled?: boolean;
  /** Why there is nothing whole to print. */
  problem?: string;
}) {
  const router = useRouter();
  const t = useUiTranslations();
  const [pdf, setPdf] = useState(false);
  // Export to PDF opens this page with `?pdf=1`: the browser's print window writes the file and
  // proposes the page title as its name.
  const isFile = file !== undefined;
  useEffect(() => {
    if (isFile || disabled) return;
    if (new URLSearchParams(window.location.search).get("pdf") !== "1") return;
    setPdf(true);
    const timer = setTimeout(() => {
      document.title = `${moduleLabel} - ${title}`;
      window.print();
    }, PRINT_DELAY_MS);
    return () => clearTimeout(timer);
  }, [moduleLabel, title, isFile, disabled]);
  return (
    <header className="print-page__toolbar">
      <div>
        {preview ? (
          <h1 className="print-page__title">{t("records.actions.printPreview")}</h1>
        ) : (
          <>
            <div className="print-page__module">{moduleLabel}</div>
            <h1 className="print-page__title">{title}</h1>
          </>
        )}
        {problem ? (
          <p role="alert" className="print-page__error text-danger">
            {problem}
          </p>
        ) : null}
        {pdf ? <p className="print-page__pdf-hint">{t("records.print.pdfHint")}</p> : null}
      </div>
      <div className="print-page__actions">
        {children}
        <Button
          variant="primary"
          isDisabled={disabled}
          onPress={() => (file ? file.print() : window.print())}
        >
          {t("recordUi.print.print")}
        </Button>
        <Button variant="secondary" onPress={() => (onClose ? onClose() : router.back())}>
          {t(preview ? "common.actions.cancel" : "common.actions.close")}
        </Button>
      </div>
    </header>
  );
}
