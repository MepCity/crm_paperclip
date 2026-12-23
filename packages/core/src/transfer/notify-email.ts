import { ValidationError } from "../errors";
import { type FormatOptions, formatDateTime } from "../format";
import type { ImportJob, TransferLocale } from "./types";

const ENGLISH = {
  subject: {
    completed: "Import completed",
    completed_with_warnings: "Import completed with warnings",
    completed_with_errors: "Import completed with errors",
    failed: "Import failed",
  },
  greeting: (name?: string) => (name ? `Hello ${name},` : "Hello,"),
  intro: "Your CSV import has finished.",
  module: "Module",
  file: "File",
  started: "Started",
  created: "Created",
  updated: "Updated",
  skipped: "Skipped",
  errors: "Errors",
  link: "View import history",
};
export const IMPORT_NOTIFY_TEXT: Readonly<Record<TransferLocale["language"], typeof ENGLISH>> = {
  en: ENGLISH,
  tr: {
    subject: {
      completed: "İçe aktarma tamamlandı",
      completed_with_warnings: "İçe aktarma tamamlandı (uyarılarla)",
      completed_with_errors: "İçe aktarma hatalarla tamamlandı",
      failed: "İçe aktarma başarısız oldu",
    },
    greeting: (name) => (name ? `Merhaba ${name},` : "Merhaba,"),
    intro: "CSV içe aktarma işleminiz bitti.",
    module: "Modül",
    file: "Dosya",
    started: "Başlangıç",
    created: "Eklenen",
    updated: "Güncellenen",
    skipped: "Atlanan",
    errors: "Hatalı",
    link: "İçe aktarma geçmişini görüntüle",
  },
};

export interface ImportNotifyEmail {
  to: { address: string; name?: string }[];
  subject: string;
  text: string;
}

/** `reader` is the recipient: their language, the module names in it and how they write a date. */
export function buildImportNotifyEmail(
  job: ImportJob,
  recipient: { address: string; name?: string },
  links: { historyUrl: string },
  reader: {
    locale?: Pick<TransferLocale, "language" | "moduleLabel">;
    format?: FormatOptions;
  } = {},
): ImportNotifyEmail {
  if (job.status === "undone" || job.status === "running") {
    throw new ValidationError({}, "No notification mail is sent for this import.");
  }
  const t = IMPORT_NOTIFY_TEXT[reader.locale?.language ?? "en"];
  const kind =
    job.status === "completed_with_errors" &&
    job.counts.errors === 0 &&
    (job.counts.warnings ?? 0) > 0
      ? "completed_with_warnings"
      : job.status;
  const started = reader.format
    ? formatDateTime(job.createdAt, reader.format)
    : new Date(job.createdAt).toISOString();
  const text = [
    t.greeting(recipient.name),
    "",
    t.intro,
    "",
    `${t.module}: ${reader.locale?.moduleLabel?.(job.module) ?? job.module}`,
    `${t.file}: ${job.fileName}`,
    `${t.started}: ${started}`,
    "",
    `${t.created}: ${job.counts.created}`,
    `${t.updated}: ${job.counts.updated}`,
    `${t.skipped}: ${job.counts.skipped}`,
    `${t.errors}: ${job.counts.errors}`,
    "",
    `${t.link}: ${links.historyUrl}`,
    "",
  ].join("\n");
  return {
    to: [recipient],
    subject: `${t.subject[kind]}: ${job.fileName}`,
    text,
  };
}
