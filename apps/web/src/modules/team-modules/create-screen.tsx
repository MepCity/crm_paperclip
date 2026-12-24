"use client";

import { MAX_MODULE_NAME, moduleNameProblem } from "@crm/core/records/made-modules";
import { DEFAULT_TEAMSPACE, type TeamspaceMenu } from "@crm/core/teamspaces/model";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { shellNav } from "@/components/shell/nav";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import type { MessageKey } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";
import { useShellLabel } from "@/i18n/shell-labels";
import { controlClass, Labeled } from "@/modules/automation-rules/controls";
import {
  draftError,
  type FieldDraft,
  type FieldKind,
  fieldOf,
  newDraft,
  newOption,
  withKind,
} from "@/modules/settings-modules/field-draft";
import { teamspaceName } from "@/modules/teamspaces/switcher";
import { createTeamModule } from "./actions";
import { STARTING_KINDS, TEAM_TEMPLATES, type TeamTemplate, WITH_OPTIONS } from "./templates";

/** The API names every made module has already. */
const TAKEN = [
  ...["Record_Image", "Name", "Owner", "Email", "Secondary_Email", "Created_By", "Modified_By"],
  ...["Created_Time", "Modified_Time", "Last_Activity_Time", "Email_Opt_Out", "Tag", "id"],
  ...["Locked__s"],
];
const MAX_FIELDS = 50;

interface Row {
  id: number;
  draft: FieldDraft;
  /** Options as they are typed, one per line. */
  options: string;
}
let rows = 0;
const row = (kind: FieldKind, label = "", required = false, options = ""): Row => ({
  id: ++rows,
  draft: { ...withKind(newDraft("", ""), kind), label, required },
  options,
});
/** The draft with the typed options in it. */
const complete = ({ draft, options }: Row): FieldDraft =>
  WITH_OPTIONS.has(draft.kind)
    ? {
        ...draft,
        options: options
          .split("\n")
          .filter((line) => line.trim())
          .map((line) => newOption(line.trim())),
      }
    : draft;

export function CreateTeamModuleScreen({
  orgSlug,
  spaces,
  teamspaceId,
  folderId,
}: {
  orgSlug: string;
  /** The teamspaces of the person. */
  spaces: readonly TeamspaceMenu[];
  teamspaceId: string;
  folderId: string | null;
}) {
  const t = useUiTranslations();
  const label = useShellLabel();
  const router = useRouter();
  const [template, setTemplate] = useState<TeamTemplate>("scratch");
  const [step, setStep] = useState<"template" | "module">("template");
  const [names, setNames] = useState({ singular: "", plural: "" });
  const [fields, setFields] = useState<readonly Row[]>([]);
  const [place, setPlace] = useState({ teamspaceId, folderId });
  const [problems, setProblems] = useState<readonly string[]>([]);
  const [busy, setBusy] = useState(false);
  const text = (key: string) => t(`teamModules.${key}` as MessageKey);
  const templates = Object.keys(TEAM_TEMPLATES) as TeamTemplate[];

  function begin() {
    if (template === "scratch") {
      setNames({ singular: "", plural: "" });
      setFields([]);
    } else {
      const own = (key: string) => text(`templates.${template}.${key}`);
      setNames({ singular: own("singular"), plural: own("plural") });
      setFields(
        TEAM_TEMPLATES[template].map((field) =>
          row(
            field.kind,
            own(`fields.${field.key}`),
            "required" in field,
            WITH_OPTIONS.has(field.kind) ? own(`options.${field.key}`).split(" | ").join("\n") : "",
          ),
        ),
      );
    }
    setProblems([]);
    setStep("module");
  }

  const nameOf = ({ draft }: Row, index: number) =>
    draft.label.trim() || t("teamModules.fieldList.untitled", { number: index + 1 });
  const change = (id: number, next: Partial<Row>) =>
    setFields(fields.map((one) => (one.id === id ? { ...one, ...next } : one)));

  async function create() {
    const found: string[] = [];
    for (const key of ["singular", "plural"] as const) {
      const problem = moduleNameProblem(names[key]);
      if (problem)
        found.push(
          `${t(`settings.createModule.${key}`)}: ${t(`serverErrors.messages.${problem}` as MessageKey, { max: MAX_MODULE_NAME })}`,
        );
    }
    const drafts = fields.map(complete);
    const labels = new Set<string>();
    for (const [index, draft] of drafts.entries()) {
      const name = nameOf({ id: 0, draft, options: "" }, index);
      const error = draftError(draft, []);
      if (error) found.push(`${name}: ${t(error.key, error.values)}`);
      const folded = draft.label.trim().toLocaleLowerCase("tr");
      if (folded && labels.has(folded))
        found.push(`${name}: ${t("settings.fieldEditor.errors.labelExists")}`);
      labels.add(folded);
    }
    setProblems(found);
    if (found.length) return;
    setBusy(true);
    const taken = [...TAKEN];
    const result = await createTeamModule(orgSlug, {
      ...names,
      ...place,
      fields: drafts.map((draft) => {
        const field = fieldOf(draft, taken);
        taken.push(field.apiName);
        return field;
      }),
    }).catch(() => null);
    if (!result?.ok) {
      setBusy(false);
      const error = result?.error;
      const sentences =
        error?.status === "error" ? Object.values(error.fieldErrors ?? {}).flat() : [];
      setProblems(
        sentences.length
          ? [...new Set(sentences)]
          : [error?.status === "error" ? error.message : text("failed")],
      );
      return;
    }
    // The menu takes the new module from the organization layout.
    router.push(`/crm/${orgSlug}/settings/modules/${result.value}/users`);
    router.refresh();
  }

  const space = spaces.find(({ id }) => id === place.teamspaceId);
  const folders = (space?.items ?? []).filter((item) => item.kind === "folder");
  const readyName = (id: string) => {
    const group = shellNav.sections[0]?.groups.find((one) => one.id === id);
    return space?.id === DEFAULT_TEAMSPACE && group ? label(id, group.label) : id;
  };
  const panel = "space-y-4 rounded-lg border border-border bg-surface p-6 shadow-xs";
  return (
    <div className="space-y-4" data-team-module-create={step}>
      <header className={panel}>
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="grow text-xl font-semibold text-text">{text("title")}</h2>
          <Button
            variant="secondary"
            isDisabled={busy}
            onPress={() => router.push(`/crm/${orgSlug}/settings/modules`)}
          >
            {t("common.actions.cancel")}
          </Button>
          {step === "template" ? (
            <Button onPress={begin}>{text("next")}</Button>
          ) : (
            <>
              <Button variant="secondary" isDisabled={busy} onPress={() => setStep("template")}>
                {text("back")}
              </Button>
              <Button isDisabled={busy} onPress={() => void create()}>
                {text(busy ? "creating" : "create")}
              </Button>
            </>
          )}
        </div>
        <p className="text-sm text-text-muted">{text("intro")}</p>
        {problems.length > 0 && (
          <ul role="alert" className="text-sm text-danger">
            {problems.map((problem) => (
              <li key={problem}>{problem}</li>
            ))}
          </ul>
        )}
      </header>
      {step === "template" ? (
        <fieldset className={panel}>
          <legend className="sr-only">{text("templates.title")}</legend>
          <h3 className="text-lg font-semibold text-text">{text("templates.title")}</h3>
          <p className="text-sm text-text-muted">{text("templates.help")}</p>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {templates.map((id) => (
              <label
                key={id}
                className="flex cursor-pointer gap-2 rounded-md border border-border p-3 text-sm"
              >
                <input
                  type="radio"
                  name="team-module-template"
                  checked={template === id}
                  onChange={() => setTemplate(id)}
                />
                <span>
                  <span className="block font-semibold text-text">
                    {text(`templates.${id}.name`)}
                  </span>
                  <span className="text-text-muted">{text(`templates.${id}.description`)}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
      ) : (
        <>
          <section aria-label={text("names")} className={panel}>
            <div className="grid max-w-3xl gap-4 sm:grid-cols-2">
              {(["singular", "plural"] as const).map((key) => (
                <Labeled key={key} label={t(`settings.createModule.${key}`)}>
                  <input
                    className={controlClass}
                    value={names[key]}
                    maxLength={MAX_MODULE_NAME}
                    required
                    onChange={(event) => setNames({ ...names, [key]: event.target.value })}
                  />
                </Labeled>
              ))}
            </div>
          </section>
          <section aria-label={text("fieldList.title")} className={panel}>
            <h3 className="text-lg font-semibold text-text">{text("fieldList.title")}</h3>
            <p className="text-sm text-text-muted">{text("fieldList.help")}</p>
            {!fields.length && <p className="text-text-muted">{text("fieldList.none")}</p>}
            <ul className="space-y-2">
              {fields.map((one, index) => {
                const name = nameOf(one, index);
                return (
                  <li key={one.id} className="space-y-2 rounded-md border border-border p-3">
                    <div className="flex flex-wrap items-center gap-3">
                      <input
                        className={`${controlClass} w-64`}
                        aria-label={t("teamModules.fieldList.name", { number: index + 1 })}
                        value={one.draft.label}
                        maxLength={100}
                        onChange={(event) =>
                          change(one.id, { draft: { ...one.draft, label: event.target.value } })
                        }
                      />
                      <select
                        className={controlClass}
                        aria-label={t("teamModules.fieldList.kind", { name })}
                        value={one.draft.kind}
                        onChange={(event) =>
                          change(one.id, {
                            draft: withKind(one.draft, event.target.value as FieldKind),
                          })
                        }
                      >
                        {STARTING_KINDS.map((kind) => (
                          <option key={kind} value={kind}>
                            {t(`settings.fieldEditor.kinds.${kind}` as MessageKey)}
                          </option>
                        ))}
                      </select>
                      {one.draft.kind !== "autonumber" && (
                        <label className="flex items-center gap-2 text-sm text-text">
                          <input
                            type="checkbox"
                            checked={one.draft.required}
                            onChange={(event) =>
                              change(one.id, {
                                draft: { ...one.draft, required: event.target.checked },
                              })
                            }
                          />
                          {text("fieldList.required")}
                        </label>
                      )}
                      <span className="grow" />
                      <Button
                        variant="icon"
                        aria-label={t("teamModules.fieldList.remove", { name })}
                        onPress={() => setFields(fields.filter(({ id }) => id !== one.id))}
                      >
                        <Icons.close className="size-4" aria-hidden />
                      </Button>
                    </div>
                    {WITH_OPTIONS.has(one.draft.kind) && (
                      <Labeled label={t("teamModules.fieldList.options", { name })}>
                        <textarea
                          className={`${controlClass} max-w-md`}
                          rows={4}
                          value={one.options}
                          onChange={(event) => change(one.id, { options: event.target.value })}
                        />
                      </Labeled>
                    )}
                  </li>
                );
              })}
            </ul>
            <Button
              variant="secondary"
              isDisabled={fields.length >= MAX_FIELDS}
              onPress={() => setFields([...fields, row("text")])}
            >
              {text("fieldList.add")}
            </Button>
            {fields.length >= MAX_FIELDS && (
              <p className="text-sm text-text-muted">
                {t("teamModules.fieldList.full", { max: MAX_FIELDS })}
              </p>
            )}
          </section>
          <section aria-label={text("place.title")} className={panel}>
            <h3 className="text-lg font-semibold text-text">{text("place.title")}</h3>
            <p className="text-sm text-text-muted">{text("place.help")}</p>
            <div className="grid max-w-3xl gap-4 sm:grid-cols-2">
              <Labeled label={text("place.teamspace")}>
                <select
                  className={controlClass}
                  value={place.teamspaceId}
                  onChange={(event) =>
                    setPlace({ teamspaceId: event.target.value, folderId: null })
                  }
                >
                  {spaces.map((one) => (
                    <option key={one.id} value={one.id}>
                      {teamspaceName(one, t)}
                    </option>
                  ))}
                </select>
              </Labeled>
              {folders.length > 0 && (
                <Labeled label={text("place.folder")}>
                  <select
                    className={controlClass}
                    value={place.folderId ?? ""}
                    onChange={(event) =>
                      setPlace({ ...place, folderId: event.target.value || null })
                    }
                  >
                    <option value="">{text("place.noFolder")}</option>
                    {folders.map(({ id, name }) => (
                      <option key={id} value={id}>
                        {name || readyName(id)}
                      </option>
                    ))}
                  </select>
                </Labeled>
              )}
            </div>
          </section>
        </>
      )}
    </div>
  );
}
