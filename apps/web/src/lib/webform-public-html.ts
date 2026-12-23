import { formatNumberInput } from "@crm/core/format";
import type { EligibleField, SubmissionIssue, WebformField } from "@crm/core/webforms";
import { english, translator, turkish } from "@/i18n/catalogs";
import type { UiLanguage } from "@/i18n/resolve-language";
import { isDefaultText, publicFieldLabel } from "./public-language";

/** Every text of a public web form page comes from this one language. */
type Translate = ReturnType<typeof translator>;

export function escapeHtml(str: unknown): string {
  if (str === null || str === undefined) return "";
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

const SUBMIT_DEFAULTS = [english.publicPages.webform.submit, turkish.publicPages.webform.submit];
const THANK_YOU_DEFAULTS = [
  english.publicPages.webform.thankYouMessage,
  turkish.publicPages.webform.thankYouMessage,
];

function messageCard(language: UiLanguage, title: string, body: string, color: string) {
  return `<!DOCTYPE html>
<html lang="${language}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(title)}</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background-color: #f8fafc; color: #1e293b; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; padding: 1rem; }
    .card { background: white; border: 1px solid #e2e8f0; border-radius: 8px; padding: 2.5rem; max-width: 480px; width: 100%; text-align: center; box-shadow: 0 1px 3px rgba(0,0,0,0.05); }
    h1 { font-size: 1.25rem; font-weight: 600; margin-bottom: 0.5rem; color: ${color}; }
    p { color: #64748b; font-size: 0.95rem; margin: 0; line-height: 1.5; }
  </style>
</head>
<body>
  <div class="card">
    <h1>${escapeHtml(title)}</h1>
    <p>${escapeHtml(body)}</p>
  </div>
</body>
</html>`;
}

export function renderNotFoundHtml(language: UiLanguage): string {
  const t = translator(language);
  return messageCard(
    language,
    t("publicPages.webform.unavailableTitle"),
    t("publicPages.webform.unavailableBody"),
    "#0f172a",
  );
}

export function renderRateLimitHtml(language: UiLanguage): string {
  const t = translator(language);
  return messageCard(
    language,
    t("publicPages.webform.rateLimitTitle"),
    t("publicPages.webform.rateLimitBody"),
    "#ef4444",
  );
}

/** The admin's own thank-you text stays as typed; the stock one follows the visitor. */
export function renderThankYouHtml(message: string | undefined, language: UiLanguage): string {
  const t = translator(language);
  const displayMessage = isDefaultText(message, THANK_YOU_DEFAULTS)
    ? t("publicPages.webform.thankYouMessage")
    : (message ?? "");

  return `<!DOCTYPE html>
<html lang="${language}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(t("publicPages.webform.thankYouDocumentTitle"))}</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background-color: #f8fafc; color: #1e293b; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; padding: 1rem; }
    .card { background: white; border: 1px solid #e2e8f0; border-radius: 8px; padding: 2.5rem; max-width: 480px; width: 100%; text-align: center; box-shadow: 0 1px 3px rgba(0,0,0,0.05); }
    .icon { width: 48px; height: 48px; border-radius: 50%; background: #ecfdf5; color: #10b981; display: inline-flex; align-items: center; justify-content: center; margin-bottom: 1rem; font-size: 24px; font-weight: bold; }
    h1 { font-size: 1.25rem; font-weight: 600; margin-bottom: 0.5rem; color: #0f172a; }
    p { color: #64748b; font-size: 0.95rem; margin: 0; line-height: 1.5; }
  </style>
</head>
<body>
  <div class="card">
    <div class="icon">✓</div>
    <h1>${escapeHtml(t("publicPages.webform.thankYouTitle"))}</h1>
    <p id="thank-you-message">${escapeHtml(displayMessage)}</p>
  </div>
</body>
</html>`;
}

/** Field errors worded in the visitor's language, keyed like the core `errors` map. */
export function localizeIssues(
  issues: readonly SubmissionIssue[],
  language: UiLanguage,
): Record<string, string[]> {
  const t = translator(language);
  const errors: Record<string, string[]> = {};
  for (const issue of issues) {
    const label =
      issue.code === "unexpected" || !issue.stockLabel
        ? (issue.label ?? issue.field)
        : publicFieldLabel(
            language,
            { fieldApiName: issue.field, label: issue.label },
            issue.stockLabel,
          );
    const message = t(`publicPages.webform.issues.${issue.code}`, { label });
    errors[issue.field] = [...(errors[issue.field] ?? []), message];
  }
  return errors;
}

export function renderValidationErrorHtml(
  errors: Record<string, string[]> | undefined,
  language: UiLanguage,
): string {
  const t = translator(language);
  const errorItems = errors
    ? Object.entries(errors)
        .flatMap(([_field, msgs]) => msgs)
        .map((m) => `<li style="margin-bottom: 0.25rem;">${escapeHtml(m)}</li>`)
        .join("\n")
    : `<li>${escapeHtml(t("publicPages.webform.validationFailed"))}</li>`;

  return `<!DOCTYPE html>
<html lang="${language}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(t("publicPages.webform.errorDocumentTitle"))}</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background-color: #f8fafc; color: #1e293b; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; padding: 1rem; }
    .card { background: white; border: 1px solid #fecaca; border-radius: 8px; padding: 2.5rem; max-width: 480px; width: 100%; text-align: center; box-shadow: 0 1px 3px rgba(0,0,0,0.05); }
    h1 { font-size: 1.25rem; font-weight: 600; margin-bottom: 0.75rem; color: #dc2626; }
    ul { color: #991b1b; font-size: 0.875rem; padding-left: 1.25rem; margin: 0 0 1.5rem 0; line-height: 1.5; }
    .btn { display: inline-block; background: #f1f5f9; color: #334155; text-decoration: none; border: 1px solid #cbd5e1; border-radius: 6px; padding: 0.5rem 1rem; font-size: 0.875rem; font-weight: 500; cursor: pointer; }
    .btn:hover { background: #e2e8f0; }
  </style>
</head>
<body>
  <div class="card">
    <h1>${escapeHtml(t("publicPages.webform.errorTitle"))}</h1>
    <ul>
      ${errorItems}
    </ul>
    <button type="button" class="btn" onclick="history.back()">${escapeHtml(t("publicPages.webform.goBack"))}</button>
  </div>
</body>
</html>`;
}

const INPUT_STYLE =
  "width: 100%; box-sizing: border-box; padding: 0.5rem 0.75rem; font-size: 0.875rem; border: 1px solid #cbd5e1; border-radius: 6px; outline: none;";

function fieldInputHtml(
  field: WebformField,
  fieldDef: EligibleField | undefined,
  numberFormat: Parameters<typeof formatNumberInput>[1],
  t: Translate,
): string {
  const id = `field-${escapeHtml(field.fieldApiName)}`;
  const name = escapeHtml(field.fieldApiName);
  const requiredAttr = field.required ? ' required aria-required="true"' : "";
  const textValue = escapeHtml(field.defaultValue ?? "");

  if (fieldDef?.picklistOptions && fieldDef.picklistOptions.length > 0) {
    const several = fieldDef.dataType === "multiselectpicklist";
    const optionsHtml = [
      ...(several
        ? []
        : [`<option value="">${escapeHtml(t("publicPages.webform.selectPlaceholder"))}</option>`]),
      ...fieldDef.picklistOptions.map((opt) => {
        const isSelected = field.defaultValue === opt.storedValue ? " selected" : "";
        return `<option value="${escapeHtml(opt.storedValue)}"${isSelected}>${escapeHtml(opt.displayValue)}</option>`;
      }),
    ].join("\n            ");

    return `
          <select
            id="${id}"
            name="${name}"
            ${several ? "multiple" : ""}${requiredAttr}
            style="${INPUT_STYLE} background: white;"
          >
            ${optionsHtml}
          </select>`;
  }
  const type = fieldDef?.dataType;
  if (type === "textarea") {
    return `
          <textarea
            id="${id}"
            name="${name}"
            ${requiredAttr}
            rows="4"
            style="${INPUT_STYLE} resize: vertical;"
          >${escapeHtml(field.defaultValue || "")}</textarea>`;
  }
  if (type === "number" || type === "integer" || type === "double" || type === "currency") {
    // A text input: number inputs drop or reinterpret what a visitor pastes ("2.500,50").
    const number =
      field.defaultValue == null || field.defaultValue === ""
        ? Number.NaN
        : Number(field.defaultValue);
    const shown = Number.isFinite(number)
      ? formatNumberInput(number, numberFormat)
      : (field.defaultValue ?? "");
    return `
          <input
            type="text" inputmode="decimal" autocomplete="off"
            id="${id}"
            name="${name}"
            value="${escapeHtml(shown)}"
            ${requiredAttr}
            style="${INPUT_STYLE}"
          />`;
  }
  if (type === "boolean") {
    const isChecked = String(field.defaultValue) === "true" ? " checked" : "";
    return `
          <input
            type="checkbox"
            id="${id}"
            name="${name}"
            value="true"${isChecked}
            style="size: 1rem; margin-top: 0.25rem;"
          />`;
  }
  const inputType =
    type === "date"
      ? "date"
      : type === "datetime"
        ? "datetime-local"
        : type === "email"
          ? "email"
          : type === "phone"
            ? "tel"
            : type === "url" || type === "website"
              ? "url"
              : "text";
  const extraStyle = inputType === "text" ? " transition: border-color 0.15s ease;" : "";
  return `
          <input
            type="${inputType}"
            id="${id}"
            name="${name}"
            value="${textValue}"
            ${requiredAttr}
            style="${INPUT_STYLE}${extraStyle}"
          />`;
}

export interface WebformPageInput {
  language: UiLanguage;
  publicKey: string;
  formName: string;
  token: string;
  fields: readonly WebformField[];
  eligibleFields: readonly EligibleField[];
  buttonLabel?: string;
  captureAttribution?: boolean;
  challengeSvg?: string | null;
  numberFormat: Parameters<typeof formatNumberInput>[1];
}

export function renderWebformHtml(input: WebformPageInput): string {
  const { language } = input;
  const t = translator(language);
  const fieldDefMap = new Map(input.eligibleFields.map((f) => [f.apiName, f]));

  const formFieldsHtml = input.fields
    // A field deleted after the form was published is no longer asked for.
    .filter((f) => !f.hidden && fieldDefMap.has(f.fieldApiName))
    .map((field) => {
      const requiredBadge = field.required
        ? ' <span class="required" aria-hidden="true" style="color: #ef4444;">*</span>'
        : "";
      const helpHtml = field.helpText
        ? `<div class="field-help" style="font-size: 0.75rem; color: #64748b; margin-top: 0.25rem;">${escapeHtml(field.helpText)}</div>`
        : "";
      const fieldDef = fieldDefMap.get(field.fieldApiName);
      const label = publicFieldLabel(language, field, fieldDef?.label);

      return `
        <div class="field-group" style="margin-bottom: 1.25rem;">
          <label for="field-${escapeHtml(field.fieldApiName)}" style="display: block; font-size: 0.875rem; font-weight: 500; color: #334155; margin-bottom: 0.375rem;">
            ${escapeHtml(label)}${requiredBadge}
          </label>
          ${fieldInputHtml(field, fieldDef, input.numberFormat, t)}
          ${helpHtml}
        </div>`;
    })
    .join("\n");

  const challengeHtml = input.challengeSvg
    ? `
      <div class="field-group challenge-group" style="margin-bottom: 1.25rem;">
        <label for="field-_challenge" style="display: block; font-size: 0.875rem; font-weight: 500; color: #334155; margin-bottom: 0.375rem;">
          ${escapeHtml(t("publicPages.webform.verificationCode"))} <span class="required" aria-hidden="true" style="color: #ef4444;">*</span>
        </label>
        <div style="margin-bottom: 0.5rem; display: inline-block;">
          ${input.challengeSvg}
        </div>
        <input
          type="text"
          id="field-_challenge"
          name="_challenge"
          required
          aria-required="true"
          autocomplete="off"
          placeholder="${escapeHtml(t("publicPages.webform.verificationPlaceholder"))}"
          style="${INPUT_STYLE}"
        />
      </div>`
    : "";

  const attributionHtml = input.captureAttribution
    ? `
      <input type="hidden" name="gclid" id="mep-attr-gclid" />
      <input type="hidden" name="utm_source" id="mep-attr-utm-source" />
      <input type="hidden" name="utm_medium" id="mep-attr-utm-medium" />
      <input type="hidden" name="utm_campaign" id="mep-attr-utm-campaign" />
      <input type="hidden" name="utm_term" id="mep-attr-utm-term" />
      <input type="hidden" name="utm_content" id="mep-attr-utm-content" />
      <script>
        (function() {
          try {
            var params = new URLSearchParams(window.location.search);
            var keys = ["gclid", "utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content"];
            for (var i = 0; i < keys.length; i++) {
              var val = params.get(keys[i]);
              if (val) {
                var el = document.getElementById("mep-attr-" + keys[i].replace("_", "-"));
                if (el) el.value = val;
              }
            }
          } catch (e) {}
        })();
      </script>`
    : "";

  // A stock button label (English or Turkish default) follows the visitor; a typed one stays.
  const submitBtnLabel = isDefaultText(input.buttonLabel, SUBMIT_DEFAULTS)
    ? t("publicPages.webform.submit")
    : (input.buttonLabel ?? "");

  // Browser-side messages carry a "{label}" slot filled with the field's visible label.
  const labelSlot = "{label}";
  const slot = { label: labelSlot };
  const clientMessages = {
    fallback: t("publicPages.webform.fieldFallback"),
    required: t("publicPages.webform.issues.required", slot),
    email: t("publicPages.webform.issues.email", slot),
    url: t("publicPages.webform.issues.url", slot),
    number: t("publicPages.webform.issues.number", slot),
    tooLong: t("publicPages.webform.issues.tooLong", slot),
    invalid: t("publicPages.webform.issues.invalid", slot),
  };
  const scriptJson = JSON.stringify(clientMessages).replace(/</g, "\\u003c");

  const validationScriptHtml = `
      <script>
        (function() {
          var form = document.getElementById("mep-webform");
          if (!form) return;
          var messages = ${scriptJson};
          var inputs = form.querySelectorAll("input, select, textarea");
          for (var i = 0; i < inputs.length; i++) {
            var el = inputs[i];
            el.addEventListener("input", function() { this.setCustomValidity(""); });
            el.addEventListener("change", function() { this.setCustomValidity(""); });
            el.addEventListener("invalid", function() {
              var group = this.closest(".field-group");
              var labelEl = group ? group.querySelector("label") : null;
              var labelText = labelEl ? labelEl.innerText.replace("*", "").trim() : (this.name || messages.fallback);
              var say = function(template) { return template.split("{label}").join(labelText); };
              if (this.validity.valueMissing) {
                this.setCustomValidity(say(messages.required));
              } else if (this.validity.typeMismatch && this.type === "email") {
                this.setCustomValidity(say(messages.email));
              } else if (this.validity.typeMismatch && this.type === "url") {
                this.setCustomValidity(say(messages.url));
              } else if (this.validity.badInput || this.validity.rangeUnderflow || this.validity.rangeOverflow) {
                this.setCustomValidity(say(messages.number));
              } else if (this.validity.tooLong) {
                this.setCustomValidity(say(messages.tooLong));
              } else {
                this.setCustomValidity(say(messages.invalid));
              }
            });
          }
        })();
      </script>`;

  // Lists whose options follow another list of this form.
  const asked = new Set(
    input.fields.filter((field) => !field.hidden).map((field) => field.fieldApiName),
  );
  const mappings = input.eligibleFields.flatMap((field) =>
    field.dependsOn && asked.has(field.apiName) && asked.has(field.dependsOn.parent)
      ? [{ child: field.apiName, parent: field.dependsOn.parent, values: field.dependsOn.values }]
      : [],
  );
  const mappingScriptHtml = mappings.length
    ? `
      <script>
        (function() {
          var form = document.getElementById("mep-webform");
          if (!form) return;
          var mappings = ${JSON.stringify(mappings).replace(/</g, "\\u003c")};
          mappings.forEach(function(mapping) {
            var parent = form.elements.namedItem(mapping.parent);
            var child = form.elements.namedItem(mapping.child);
            if (!parent || !child || !child.options) return;
            var all = Array.prototype.slice.call(child.options);
            var follow = function() {
              var key = parent.value || "-None-";
              var mapped = Object.prototype.hasOwnProperty.call(mapping.values, key)
                ? mapping.values[key]
                : [];
              var before = child.value;
              all.forEach(function(option) {
                var fits =
                  !mapped.length ||
                  option.value === "" ||
                  option.value === "-None-" ||
                  mapped.indexOf(option.value) !== -1;
                if (fits) child.appendChild(option);
                else {
                  option.selected = false;
                  if (option.parentNode) child.removeChild(option);
                }
              });
              if (child.value !== before) {
                if (!child.multiple) child.selectedIndex = 0;
                child.dispatchEvent(new Event("change"));
              }
            };
            parent.addEventListener("change", follow);
            follow();
          });
        })();
      </script>`
    : "";

  return `<!DOCTYPE html>
<html lang="${language}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(input.formName)}</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background-color: #f8fafc; color: #1e293b; margin: 0; padding: 1.5rem 1rem; display: flex; justify-content: center; }
    .form-container { background: white; border: 1px solid #e2e8f0; border-radius: 8px; padding: 2rem; max-width: 540px; width: 100%; box-shadow: 0 1px 3px rgba(0,0,0,0.05); }
    h1 { font-size: 1.25rem; font-weight: 600; margin: 0 0 1.5rem 0; color: #0f172a; }
    .submit-btn { width: 100%; background: #2563eb; color: white; border: none; border-radius: 6px; padding: 0.625rem 1rem; font-size: 0.875rem; font-weight: 500; cursor: pointer; transition: background-color 0.15s ease; }
    .submit-btn:hover { background: #1d4ed8; }
  </style>
</head>
<body>
  <div class="form-container">
    <h1>${escapeHtml(input.formName)}</h1>
    <form method="POST" action="/api/public/webforms/${encodeURIComponent(input.publicKey)}/submissions" id="mep-webform">
      <input type="hidden" name="_token" value="${escapeHtml(input.token)}" />
      <div style="display:none !important; opacity:0; position:absolute; left:-9999px;">
        <input type="text" name="_hp" tabindex="-1" autocomplete="off" />
      </div>
      ${attributionHtml}
      ${formFieldsHtml}
      ${challengeHtml}
      <button type="submit" class="submit-btn">${escapeHtml(submitBtnLabel)}</button>
    </form>
  </div>
  ${validationScriptHtml}${mappingScriptHtml}
</body>
</html>`;
}
