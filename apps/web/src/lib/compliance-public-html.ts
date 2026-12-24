import type { PublicPage } from "@crm/core/compliance";
import { translator } from "@/i18n/catalogs";
import type { UiLanguage } from "@/i18n/resolve-language";
import { escapeHtml } from "./webform-public-html";

const STYLE = `
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: #f8fafc; color: #1e293b; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; padding: 1rem; box-sizing: border-box; }
  main { background: #fff; border: 1px solid #e2e8f0; border-radius: 8px; padding: 2rem; max-width: 560px; width: 100%; box-sizing: border-box; box-shadow: 0 1px 3px rgba(0,0,0,.05); line-height: 1.5; }
  h1 { font-size: 1.25rem; font-weight: 600; margin: 0 0 .75rem; color: #0f172a; }
  p { margin: 0 0 1rem; white-space: pre-line; overflow-wrap: anywhere; }
  .quiet { color: #475569; font-size: .9rem; }
  .error { color: #b91c1c; }
  fieldset { border: 0; padding: 0; margin: 0 0 1rem; }
  legend { font-weight: 600; margin-bottom: .5rem; padding: 0; }
  label { display: flex; gap: .5rem; align-items: flex-start; padding: .25rem 0; }
  input { margin-top: .3rem; }
  textarea { width: 100%; box-sizing: border-box; min-height: 6rem; border: 1px solid #94a3b8; border-radius: 6px; padding: .5rem; font: inherit; }
  .buttons { display: flex; flex-wrap: wrap; gap: .75rem; }
  button { font: inherit; font-weight: 500; border-radius: 6px; padding: .55rem 1.1rem; border: 1px solid #1d4ed8; background: #1d4ed8; color: #fff; cursor: pointer; }
  button.second { background: #fff; color: #1e293b; border-color: #64748b; }
`;

/** The page of a visitor without an account. */
export const frame = (language: UiLanguage, title: string, body: string) => `<!DOCTYPE html>
<html lang="${language}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex, nofollow">
  <meta name="referrer" content="same-origin">
  <title>${escapeHtml(title)}</title>
  <style>${STYLE}</style>
</head>
<body>
  <main>
    <h1>${escapeHtml(title)}</h1>
    ${body}
  </main>
</body>
</html>`;

/** What the page says once there is nothing to answer (any more). */
export function complianceMessage(
  language: UiLanguage,
  kind: "closed" | "failed" | "agreed" | "refused" | "sent",
): string {
  const t = translator(language);
  return frame(
    language,
    t(`publicPages.compliance.${kind}Title`),
    `<p>${escapeHtml(t(`publicPages.compliance.${kind}Text`))}</p>`,
  );
}

/** The question for the person. The page never says a name, an address or that a record exists. */
export function compliancePage(open: PublicPage, problem?: "choose"): string {
  const { language, organization, form } = open;
  const t = translator(language);
  const paragraph = (text: string, quiet = false) =>
    text ? `<p${quiet ? ' class="quiet"' : ""}>${escapeHtml(text)}</p>` : "";
  const box = (name: string, value: string, label: string) =>
    `<label><input type="checkbox" name="${name}" value="${value}"><span>${escapeHtml(label)}</span></label>`;
  const error = problem
    ? `<p class="error" role="alert">${escapeHtml(t("publicPages.compliance.choose"))}</p>`
    : "";
  if (open.purpose === "request")
    return frame(
      language,
      t("publicPages.compliance.requestTitle", { organization }),
      `${error}${paragraph(t("publicPages.compliance.requestText"))}
    <form method="post">
      <fieldset>
        <legend>${escapeHtml(t("publicPages.compliance.requestKinds"))}</legend>
        ${open.types.map((type) => box("type", type, t(`publicPages.compliance.types.${type}`))).join("\n        ")}
      </fieldset>
      <p><label for="note">${escapeHtml(t("publicPages.compliance.note"))}</label>
      <textarea id="note" name="note" maxlength="2000"></textarea></p>
      <div class="buttons"><button type="submit">${escapeHtml(t("publicPages.compliance.send"))}</button></div>
    </form>`,
    );
  return frame(
    language,
    t("publicPages.compliance.consentTitle", { organization }),
    `${error}${paragraph(form.purpose)}${paragraph(form.extra)}
    <form method="post">
      ${
        form.channels.length
          ? `<fieldset>
        <legend>${escapeHtml(t("publicPages.compliance.channelsTitle"))}</legend>
        ${form.channels.map((channel) => box("channel", channel, t(`publicPages.compliance.channels.${channel}`))).join("\n        ")}
      </fieldset>`
          : ""
      }
      ${paragraph(form.statement)}
      <div class="buttons">
        <button type="submit" name="answer" value="agree">${escapeHtml(t("publicPages.compliance.agree"))}</button>
        <button type="submit" class="second" name="answer" value="refuse">${escapeHtml(t("publicPages.compliance.refuse"))}</button>
      </div>
    </form>
    ${paragraph(form.privacy, true)}`,
  );
}
