"use client";

import {
  parseQuery,
  QUERY_LIMITS,
  type QueryInput,
  type StoredQuery,
} from "@crm/core/queries/model";
import type { FieldDefinition } from "@crm/core/records";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Link } from "@/components/ui/link";
import { useUiTranslations } from "@/i18n/client-provider";
import { controlClass, Labeled } from "@/modules/automation-rules/controls";
import type { Named } from "@/modules/automation-rules/types";
import { apiNameOf } from "@/modules/functions/details-dialog";
import type { Result } from "@/modules/functions/result";
import { NO_ANSWER, panelClass, Refusal } from "@/modules/functions/shared";
import { loadModuleFields, loadQueryUses, saveQuery, testQuery } from "./query-actions";
import { QueryBuilder } from "./query-builder";
import { formOf, formText, type QueryForm } from "./query-form";
import { kindOfField } from "./query-kinds";
import { QueryResultTable, type TestResult } from "./query-result";
import { Uses } from "./uses";

const START: QueryForm = {
  module: "Leads",
  fields: ["id"],
  match: "all",
  conditions: [],
  sort: null,
  limit: "",
};
const askedIn = (text: string): readonly string[] | null => {
  try {
    return parseQuery(text).params;
  } catch {
    return null;
  }
};

export function QueryEditor({
  orgSlug,
  stored,
  users,
  modules,
  names,
}: {
  orgSlug: string;
  stored: StoredQuery | null;
  users: readonly Named[];
  modules: readonly string[];
  /** Chosen before a new query is opened. */
  names?: { name: string; apiName: string };
}) {
  const t = useUiTranslations();
  const router = useRouter();
  const [current, setCurrent] = useState(stored);
  const [draft, setDraft] = useState<Required<QueryInput>>({
    name: stored?.name ?? names?.name ?? "",
    apiName: stored?.apiName ?? names?.apiName ?? "",
    description: stored?.description ?? "",
    text: stored?.text ?? formText(START, new Map()),
  });
  const [named, setNamed] = useState(stored !== null || Boolean(names?.apiName));
  const [byForm, setByForm] = useState(() => !stored || formOf(stored.text) !== null);
  const [fields, setFields] = useState<Record<string, readonly FieldDefinition[]>>({});
  const [values, setValues] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<"save" | "test" | null>(null);
  const [saved, setSaved] = useState<Result<StoredQuery> | null>(null);
  const [tested, setTested] = useState<Result<TestResult> | null>(null);
  const form = formOf(draft.text);
  const module = form?.module;
  const known = module ? fields[module] : undefined;
  const params = askedIn(draft.text);
  const change = (next: Partial<QueryInput>) => {
    setDraft((now) => ({ ...now, ...next }));
    setSaved(null);
  };

  useEffect(() => {
    if (!module || known) return;
    let live = true;
    loadModuleFields(orgSlug, module).then(
      (result) => live && result.ok && setFields((now) => ({ ...now, [module]: result.value })),
      () => {},
    );
    return () => {
      live = false;
    };
  }, [orgSlug, module, known]);

  const save = async () => {
    setBusy("save");
    const result = await saveQuery(orgSlug, draft, current ?? undefined).catch(() => NO_ANSWER);
    setBusy(null);
    setSaved(result);
    if (!result.ok) return;
    setCurrent(result.value);
    if (current) router.refresh();
    else router.replace(`/crm/${orgSlug}/settings/queries/${result.value.id}`);
  };
  const test = async () => {
    setBusy("test");
    const asked = Object.fromEntries((params ?? []).map((name) => [name, values[name] ?? ""]));
    setTested(await testQuery(orgSlug, draft.text, asked).catch(() => NO_ANSWER));
    setBusy(null);
  };
  const place = (path: string) =>
    path === "name" || path === "apiName" || path === "description"
      ? t(`developer.common.${path}`)
      : t("developer.queries.text");

  return (
    <section aria-label={t("developer.queries.editor")} className={panelClass}>
      <Link href={`/crm/${orgSlug}/settings/queries`}>{t("developer.queries.back")}</Link>
      <h2 className="text-xl font-semibold text-text">
        {current?.name ?? t("developer.queries.create")}
      </h2>
      <Refusal result={saved} place={place} />
      <div className="grid gap-4 md:grid-cols-2">
        <Labeled label={t("developer.common.name")}>
          <input
            className={controlClass}
            maxLength={100}
            value={draft.name}
            onChange={({ target: { value } }) =>
              change({ name: value, ...(named ? {} : { apiName: apiNameOf(value) }) })
            }
          />
        </Labeled>
        <Labeled label={t("developer.common.apiName")}>
          <input
            className={`${controlClass} font-mono`}
            maxLength={50}
            value={draft.apiName}
            onChange={(event) => {
              setNamed(true);
              change({ apiName: event.target.value });
            }}
          />
        </Labeled>
      </div>
      <Labeled label={t("developer.common.description")}>
        <input
          className={controlClass}
          maxLength={1000}
          value={draft.description}
          onChange={(event) => change({ description: event.target.value })}
        />
      </Labeled>
      {current && <Uses orgSlug={orgSlug} load={() => loadQueryUses(orgSlug, current.id)} />}
      <fieldset className="flex flex-wrap items-center gap-4 text-sm text-text">
        <legend className="sr-only">{t("developer.queries.mode")}</legend>
        {(["form", "text"] as const).map((mode) => (
          <label key={mode} className="flex items-center gap-2">
            <input
              type="radio"
              name="query-mode"
              checked={(mode === "form") === byForm}
              disabled={mode === "form" && !form}
              onChange={() => setByForm(mode === "form")}
            />
            {t(`developer.queries.modes.${mode}`)}
          </label>
        ))}
        {!form && <span className="text-text-muted">{t("developer.queries.textOnly")}</span>}
      </fieldset>
      {byForm && form ? (
        <>
          <QueryBuilder
            form={form}
            modules={modules}
            fields={known}
            onChange={(next) =>
              change({
                text: formText(
                  next,
                  new Map((known ?? []).map((field) => [field.apiName, kindOfField(field)])),
                ),
              })
            }
          />
          <pre
            data-testid="query-text"
            className="overflow-x-auto rounded-md bg-surface-hover p-3 font-mono text-sm text-text"
          >
            {draft.text}
          </pre>
        </>
      ) : (
        <Labeled label={t("developer.queries.text")}>
          <textarea
            className={`${controlClass} font-mono`}
            rows={10}
            spellCheck={false}
            maxLength={QUERY_LIMITS.text}
            value={draft.text}
            onChange={(event) => change({ text: event.target.value })}
          />
        </Labeled>
      )}
      <p className="max-w-3xl text-sm text-text-muted">{t("developer.queries.help")}</p>
      {params && params.length > 0 && (
        <fieldset className="space-y-2">
          <legend className="text-md font-semibold text-text">
            {t("developer.queries.params")}
          </legend>
          <p className="text-sm text-text-muted">{t("developer.queries.paramsHint")}</p>
          <div className="flex flex-wrap gap-3">
            {params.map((name) => (
              <Labeled key={name} label={name}>
                <input
                  className={controlClass}
                  value={values[name] ?? ""}
                  onChange={(event) => setValues((now) => ({ ...now, [name]: event.target.value }))}
                />
              </Labeled>
            ))}
          </div>
        </fieldset>
      )}
      <div className="flex gap-3">
        <Button variant="secondary" isPending={busy === "test"} onPress={test}>
          {t("developer.queries.test")}
        </Button>
        <Button isPending={busy === "save"} onPress={save}>
          {t("developer.common.save")}
        </Button>
        {saved?.ok && (
          <span role="status" className="self-center text-sm text-text-muted">
            {t("developer.variables.saved")}
          </span>
        )}
      </div>
      <section aria-label={t("developer.queries.result")} className="space-y-2">
        <h3 className="text-lg font-semibold text-text">{t("developer.queries.result")}</h3>
        <Refusal result={tested} />
        {tested?.ok ? (
          <QueryResultTable result={tested.value} users={users} />
        ) : (
          !tested && <p className="text-sm text-text-muted">{t("developer.queries.resultEmpty")}</p>
        )}
      </section>
      <section aria-label={t("developer.queries.limits")} className="space-y-2 text-sm">
        <h3 className="text-lg font-semibold text-text">{t("developer.queries.limits")}</h3>
        <p className="font-mono text-text">
          {`crm.query("${draft.apiName || "Api_Name"}"${
            params?.length ? `, { ${params.map((name) => `${name}: …`).join(", ")} }` : ""
          })`}
        </p>
        <p className="max-w-3xl text-text-muted">
          {t("developer.queries.limitsText", {
            fields: QUERY_LIMITS.fields,
            relations: QUERY_LIMITS.relations,
            criteria: QUERY_LIMITS.criteria,
            rows: QUERY_LIMITS.rows,
            standard: QUERY_LIMITS.defaultRows,
            seconds: QUERY_LIMITS.milliseconds / 1000,
          })}
        </p>
        <p className="max-w-3xl text-text-muted">{t("developer.queries.rights")}</p>
      </section>
    </section>
  );
}
