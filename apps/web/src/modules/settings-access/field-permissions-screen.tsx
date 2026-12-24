"use client";

import type { FieldPermissionRow, ProfileSummary } from "@crm/core/access";
import { MANAGED_SYSTEM_FIELDS, OWNED_MODULES } from "@crm/core/access/catalogue";
import { foldCase } from "@crm/core/text";
import { useEffect, useMemo, useState } from "react";
import { leaveOpenForms, useUnsavedChanges } from "@/components/records/form/use-unsaved-changes";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Icons } from "@/components/ui/icon";
import { Link } from "@/components/ui/link";
import { Select, SelectItem } from "@/components/ui/select";
import { accessName } from "@/i18n/access-names";
import type { MessageKey } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useMadeModules, useOpenModules } from "@/lib/made-modules-context";
import { settingsModuleOf } from "@/modules/settings-modules/fields-model";
import { createAccessClient } from "./api";
import { errorText, HelpText, Screen, useLoad, useModuleName } from "./shared";

export type FieldInfo = { apiName: string; label: string; required: boolean };
type Mode = "read_write" | "read_only" | "hidden";

const MODES: { id: Mode; labelKey: MessageKey }[] = [
  { id: "read_write", labelKey: "access.fieldPermissions.modes.read_write" },
  { id: "read_only", labelKey: "access.fieldPermissions.modes.read_only" },
  { id: "hidden", labelKey: "access.fieldPermissions.modes.hidden" },
];

export function FieldPermissionsScreen({
  orgSlug,
  fieldsByModule,
  initialModule,
}: {
  orgSlug: string;
  fieldsByModule: Record<string, FieldInfo[]>;
  /** The module whose fields the settings were showing. */
  initialModule?: string;
}) {
  const t = useUiTranslations();
  const moduleName = useModuleName();
  const adapter = useMetadataDisplayAdapter();
  const api = useMemo(() => createAccessClient(orgSlug), [orgSlug]);
  const [state] = useLoad(api.listProfiles);
  const modules: string[] = [
    ...useOpenModules(OWNED_MODULES),
    ...useMadeModules().map(({ apiName }) => apiName),
  ];
  const [module, setModule] = useState<string>(
    modules.find((name) => name === initialModule) ?? OWNED_MODULES[0],
  );
  const [profileId, setProfileId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const fieldsHref = `/crm/${orgSlug}/settings/modules/${settingsModuleOf(module) ?? module}/fields`;

  return (
    <Screen state={state} title={t("access.fieldPermissions.title")}>
      {(profiles) => {
        const profile: ProfileSummary | undefined =
          profiles.find((p) => p.id === profileId) ?? profiles[0];
        const q = foldCase(query.trim());
        const fields = (fieldsByModule[module] ?? [])
          .map((f) => ({ ...f, label: adapter.getFieldLabel(module, f) }))
          .filter((f) => !q || foldCase(f.label).includes(q));
        return (
          <div className="flex min-h-[32rem] flex-col rounded-lg border border-border bg-surface md:flex-row">
            <aside className="w-full shrink-0 border-b border-border p-4 md:w-60 md:border-r md:border-b-0">
              <h2 className="px-2 pb-3 text-md font-semibold text-text">
                {t("access.fieldPermissions.modules")}
              </h2>
              <nav aria-label={t("access.fieldPermissions.modules")}>
                <ul className="flex flex-col gap-0.5">
                  {modules.map((m) => (
                    <li key={m}>
                      <button
                        type="button"
                        aria-current={m === module ? "true" : undefined}
                        onClick={() => m !== module && leaveOpenForms(() => setModule(m))}
                        className={`block w-full rounded-md px-3 py-2 text-left text-md outline-none focus-visible:ring-2 focus-visible:ring-focus-ring ${
                          m === module
                            ? "bg-primary-subtle font-semibold text-text"
                            : "text-text hover:bg-surface-hover"
                        }`}
                      >
                        {moduleName(m)}
                      </button>
                    </li>
                  ))}
                </ul>
              </nav>
            </aside>
            <div className="flex min-w-0 flex-1 flex-col gap-4 p-6">
              <h2 className="text-xl font-semibold text-text">{moduleName(module)}</h2>
              <nav
                aria-label={t("access.fieldPermissions.fieldView")}
                className="inline-flex w-fit rounded-full border border-border p-1"
              >
                <Link
                  href={fieldsHref}
                  className="rounded-full px-5 py-1.5 text-md text-text no-underline"
                >
                  {t("access.fieldPermissions.fieldListing")}
                </Link>
                <span
                  aria-current="page"
                  className="rounded-full border border-primary bg-primary-subtle px-5 py-1.5 text-md text-text"
                >
                  {t("access.fieldPermissions.title")}
                </span>
              </nav>
              <HelpText>{t("access.fieldPermissions.help")}</HelpText>
              <div className="flex flex-wrap items-center gap-3">
                <Select
                  label={t("access.common.profile")}
                  hideLabel
                  items={profiles}
                  selectedKey={profile?.id ?? null}
                  onSelectionChange={(key) => leaveOpenForms(() => setProfileId(String(key)))}
                >
                  {(item) => <SelectItem id={item.id}>{accessName(item.name, t)}</SelectItem>}
                </Select>
                <div className="relative">
                  <Icons.filterSearch
                    aria-hidden="true"
                    className="pointer-events-none absolute top-2.5 left-2.5 h-4 w-4 text-text-muted"
                  />
                  <input
                    type="search"
                    aria-label={t("access.fieldPermissions.searchFields")}
                    placeholder={t("access.fieldPermissions.searchFields")}
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    className="w-full max-w-72 rounded-md border border-border bg-surface py-2 pr-3 pl-8 text-md focus:border-primary focus:outline-hidden"
                  />
                </div>
                <Link variant="primary" href={fieldsHref} className="ml-auto">
                  {t("access.fieldPermissions.createEditFields")}
                </Link>
              </div>
              {profile ? (
                <ProfileFields
                  key={`${profile.id}:${module}`}
                  api={api}
                  profile={profile}
                  module={module}
                  fields={fields}
                />
              ) : null}
            </div>
          </div>
        );
      }}
    </Screen>
  );
}

/** Stable text of the non-default entries, to tell whether anything changed. */
function restrictedKey(rows: Record<string, Mode>): string {
  return Object.entries(rows)
    .filter(([, mode]) => mode !== "read_write")
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([field, mode]) => `${field}=${mode}`)
    .join("&");
}

function ProfileFields({
  api,
  profile,
  module,
  fields,
}: {
  api: ReturnType<typeof createAccessClient>;
  profile: ProfileSummary;
  module: string;
  fields: FieldInfo[];
}) {
  const t = useUiTranslations();
  const [rows, setRows] = useState<Record<string, Mode> | null>(null);
  const [initial, setInitial] = useState<Record<string, Mode>>({});
  const [error, setError] = useState<string | null>(null);
  const [loadFailure, setLoadFailure] = useState<{ cause: unknown } | null>(null);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const fixed = profile.kind === "administrator";
  const dirty = rows !== null && restrictedKey(rows) !== restrictedKey(initial);
  const unsaved = useUnsavedChanges(dirty);

  useEffect(() => {
    let live = true;
    api
      .getFieldPermissions(profile.id, module)
      .then((list) => {
        if (!live) return;
        const loaded = Object.fromEntries(list.map((r) => [r.field, r.access])) as Record<
          string,
          Mode
        >;
        setRows(loaded);
        setInitial(loaded);
      })
      .catch((e: unknown) => live && setLoadFailure({ cause: e }));
    return () => {
      live = false;
    };
  }, [api, profile.id, module]);

  if (rows === null) {
    return loadFailure ? (
      <Alert variant="danger">{errorText(loadFailure.cause, t)}</Alert>
    ) : (
      <p role="status" className="text-sm text-text-muted">
        {t("access.common.loading")}
      </p>
    );
  }
  const current = rows;

  async function save() {
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      const payload: FieldPermissionRow[] = Object.entries(current)
        .filter(([, mode]) => mode !== "read_write")
        .map(([field, mode]) => ({ field, access: mode as "read_only" | "hidden" }));
      await api.putFieldPermissions(profile.id, module, payload);
      setInitial(current);
      setSaved(true);
    } catch (e) {
      setError(errorText(e, t));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-3">
      {unsaved.dialog}
      {error ? <Alert variant="danger">{error}</Alert> : null}
      {saved && !dirty ? (
        <Alert variant="success">{t("access.fieldPermissions.saved")}</Alert>
      ) : null}
      {fixed ? <Alert variant="info">{t("access.fieldPermissions.adminFull")}</Alert> : null}
      <section
        aria-label={t("access.fieldPermissions.table")}
        // A scrollable region must be reachable from the keyboard (axe scrollable-region-focusable).
        // biome-ignore lint/a11y/noNoninteractiveTabindex: the region scrolls sideways on narrow screens.
        tabIndex={0}
        className="overflow-x-auto rounded-lg border border-border focus-visible:outline-2 focus-visible:outline-focus-ring"
      >
        <table className="w-full min-w-[40rem] text-md" data-testid="field-permissions">
          <thead>
            <tr className="border-b-2 border-border text-left">
              <th className="px-6 py-3 font-semibold">{t("access.fieldPermissions.fields")}</th>
              {MODES.map((m) => (
                <th key={m.id} className="w-40 px-4 py-3 text-center font-semibold">
                  {t(m.labelKey)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {fields.map((field) => {
              const locked =
                fixed || field.required || MANAGED_SYSTEM_FIELDS.includes(field.apiName);
              const value: Mode = locked ? "read_write" : (current[field.apiName] ?? "read_write");
              return (
                <tr key={field.apiName} className="border-b border-border last:border-b-0">
                  <td className="px-6 py-3">
                    {field.label}
                    {field.required ? (
                      <span className="text-text-muted">
                        {" "}
                        {t("access.fieldPermissions.required")}
                      </span>
                    ) : null}
                  </td>
                  {MODES.map((m) => (
                    <td key={m.id} className="px-4 py-3 text-center">
                      <input
                        className="h-5 w-5 accent-(--color-primary) disabled:opacity-40"
                        type="radio"
                        name={`${profile.id}:${field.apiName}`}
                        aria-label={`${field.label}: ${t(m.labelKey)}`}
                        checked={value === m.id}
                        disabled={locked}
                        onChange={() => setRows({ ...current, [field.apiName]: m.id })}
                      />
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>
      {fixed ? null : (
        <div className="sticky bottom-0 flex gap-2 border-t border-border bg-surface py-3">
          <Button onPress={save} isPending={busy} isDisabled={!dirty}>
            {t("common.actions.save")}
          </Button>
          <Button
            variant="secondary"
            isDisabled={!dirty || busy}
            onPress={() => {
              setRows(initial);
              setError(null);
            }}
          >
            {t("common.actions.cancel")}
          </Button>
        </div>
      )}
    </div>
  );
}
