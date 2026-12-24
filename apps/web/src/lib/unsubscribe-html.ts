import { mergeToken } from "@crm/core/mail/merge";
import { translator } from "@/i18n/catalogs";
import type { UiLanguage } from "@/i18n/resolve-language";
import { frame } from "./compliance-public-html";
import { escapeHtml } from "./webform-public-html";

type Kind = "ask" | "done" | "closed" | "failed";

const paragraph = (text: string) => `<p>${escapeHtml(text)}</p>`;

/**
 * The page behind an unsubscribe link. It never says a name, an address or that a record exists.
 * `text` replaces the ready text; the name of the organization is its only merge field.
 */
export function unsubscribePage(
  language: UiLanguage,
  kind: Kind,
  { organization = "", text = "" }: { organization?: string; text?: string } = {},
): string {
  const t = translator(language);
  const own = text.replaceAll(mergeToken("Organization", "Name"), organization);
  if (kind === "ask")
    return frame(
      language,
      t("publicPages.unsubscribe.title", { organization }),
      `${paragraph(own || t("publicPages.unsubscribe.text", { organization }))}
    <form method="post">
      <div class="buttons"><button type="submit">${escapeHtml(t("publicPages.unsubscribe.confirm"))}</button></div>
    </form>`,
    );
  return frame(
    language,
    t(`publicPages.unsubscribe.${kind}Title`),
    paragraph(own || t(`publicPages.unsubscribe.${kind}Text`, { organization })),
  );
}
