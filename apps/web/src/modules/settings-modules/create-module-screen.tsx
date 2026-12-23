"use client";

import { MAX_MODULE_NAME, moduleNameProblem } from "@crm/core/records/made-modules";
import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import { accessName } from "@/i18n/access-names";
import type { MessageKey, MessageValues } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";
import { createModule } from "./modules-api";

const input =
  "mt-1 w-full rounded-md border border-border bg-surface px-2 py-1.5 text-sm aria-invalid:border-danger";
const button =
  "rounded-md border border-border px-4 py-1.5 text-sm hover:bg-surface-muted disabled:opacity-60";
/** The fields every new module has; the first one is named after the module. */
const LEFT = ["name", "email", "createdBy", "emailOptOut"] as const;
const RIGHT = ["owner", "secondaryEmail", "modifiedBy"] as const;

type Names = { plural: string; singular: string };
type Errors = Partial<Record<keyof Names | "profileIds" | "form", string>>;

/** Names a module, chooses who may use it and shows what it starts with; Save creates it. */
export function CreateModuleScreen({
  orgSlug,
  profiles,
}: {
  orgSlug: string;
  profiles: readonly { id: string; name: string; kind: string }[];
}) {
  const t = useUiTranslations();
  const router = useRouter();
  const helpId = useId();
  const [names, setNames] = useState<Names>({ plural: "", singular: "" });
  const [chosen, setChosen] = useState<readonly string[]>(
    profiles.filter(({ kind }) => kind !== "custom").map(({ id }) => id),
  );
  const [errors, setErrors] = useState<Errors>({});
  const [busy, setBusy] = useState(false);
  const text = (key: string, values?: MessageValues) =>
    t(`settings.createModule.${key}` as MessageKey, values);
  const singular = names.singular.trim() || text("untitled");

  async function save(next: "list" | "layout") {
    const problems: Errors = {};
    for (const key of ["plural", "singular"] as const) {
      const problem = moduleNameProblem(names[key]);
      if (problem)
        problems[key] = t(`serverErrors.messages.${problem}` as MessageKey, {
          max: MAX_MODULE_NAME,
        });
    }
    setErrors(problems);
    if (Object.keys(problems).length) return;
    setBusy(true);
    const result = await createModule(orgSlug, { ...names, profileIds: chosen });
    if (!result.ok) {
      setBusy(false);
      const { plural, singular: one, profileIds } = result.fields;
      const known = {
        ...(plural ? { plural } : {}),
        ...(one ? { singular: one } : {}),
        ...(profileIds ? { profileIds } : {}),
      };
      setErrors(Object.keys(known).length ? known : { form: result.message || text("failed") });
      return;
    }
    // The menu takes the new module from the organization layout.
    router.push(
      next === "list"
        ? `/crm/${orgSlug}/settings/modules`
        : `/crm/${orgSlug}/settings/modules/${result.module}/layouts?edit=1`,
    );
    router.refresh();
  }

  const nameField = (key: keyof Names) => (
    <label className="block text-sm text-text">
      {text(key)}
      <span aria-hidden="true" className="text-danger">
        {" *"}
      </span>
      <input
        className={input}
        value={names[key]}
        maxLength={MAX_MODULE_NAME}
        required
        aria-invalid={errors[key] ? true : undefined}
        aria-describedby={errors[key] ? `${helpId}-${key}` : undefined}
        onChange={(event) => {
          setNames({ ...names, [key]: event.target.value });
          setErrors({ ...errors, [key]: undefined, form: undefined });
        }}
      />
      {errors[key] ? (
        <span id={`${helpId}-${key}`} role="alert" className="mt-1 block text-danger">
          {errors[key]}
        </span>
      ) : null}
    </label>
  );
  const column = (fields: readonly string[]) => (
    <ul className="flex flex-col gap-2">
      {fields.map((field) => (
        <li key={field} className="rounded-md border border-border px-3 py-2 text-sm text-text">
          {text(`fields.${field}`, { module: singular })}
          {field === "name" ? <span className="text-text-muted"> ({text("required")})</span> : null}
        </li>
      ))}
    </ul>
  );

  return (
    <form
      className="rounded-lg border border-border bg-surface shadow-xs"
      data-settings-create-module
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        if (!busy) void save("layout");
      }}
    >
      <div className="flex flex-wrap items-center gap-2 border-b border-border px-6 py-4">
        <h1 className="mr-auto text-xl font-semibold text-text">
          {names.plural.trim() || text("untitled")}
        </h1>
        <button
          type="button"
          className={button}
          disabled={busy}
          onClick={() => router.push(`/crm/${orgSlug}/settings/modules`)}
        >
          {t("common.actions.cancel")}
        </button>
        <button type="button" className={button} disabled={busy} onClick={() => save("list")}>
          {text("saveAndClose")}
        </button>
        <button
          type="submit"
          disabled={busy}
          className="rounded-md bg-primary px-4 py-1.5 text-sm font-semibold text-primary-text disabled:opacity-60"
        >
          {t("common.actions.save")}
        </button>
      </div>
      <div className="flex flex-col gap-6 p-6">
        {errors.form ? (
          <p role="alert" className="text-sm text-danger">
            {errors.form}
          </p>
        ) : null}
        <section className="grid max-w-3xl gap-4 sm:grid-cols-2">
          {nameField("plural")}
          {nameField("singular")}
          <p className="text-sm text-text-muted sm:col-span-2">{t("settings.moduleNames.help")}</p>
        </section>
        <fieldset className="max-w-3xl">
          <legend className="text-sm font-semibold text-text">{text("profiles")}</legend>
          <p className="mb-2 text-sm text-text-muted">{text("profilesHelp")}</p>
          <div className="grid gap-2 sm:grid-cols-2">
            {profiles.map(({ id, name, kind }) => (
              <label key={id} className="flex items-center gap-2 text-sm text-text">
                <input
                  type="checkbox"
                  // Administrators have every right in every module.
                  disabled={kind === "administrator"}
                  checked={kind === "administrator" || chosen.includes(id)}
                  onChange={(event) =>
                    setChosen(
                      event.target.checked ? [...chosen, id] : chosen.filter((one) => one !== id),
                    )
                  }
                />
                {accessName(name, t)}
              </label>
            ))}
          </div>
          {errors.profileIds ? (
            <p role="alert" className="mt-1 text-sm text-danger">
              {errors.profileIds}
            </p>
          ) : null}
        </fieldset>
        <section className="max-w-3xl">
          <h2 className="text-sm font-semibold text-text">
            {text("information", { module: singular })}
          </h2>
          <p className="mb-2 text-sm text-text-muted">{text("fieldsHelp")}</p>
          <div className="grid gap-2 sm:grid-cols-2">
            {column(LEFT)}
            {column(RIGHT)}
          </div>
        </section>
      </div>
    </form>
  );
}
