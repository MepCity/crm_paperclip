"use client";

import {
  type Criteria,
  criteriaFromPattern,
  type FieldDefinition,
  MAX_VIEW_CRITERIA,
  patternWithoutRow,
  patternWithRow,
} from "@crm/core/records";
import { DEAL_TEAM_FIELD } from "@crm/core/records/deal-team";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { controlClass } from "@/components/records/criteria/control-class";
import {
  isRowComplete,
  leafFromRow,
  newRow,
  type PatternDraft,
} from "@/components/records/criteria/criteria-draft";
import { AccessDenied } from "@/components/shell/access-denied";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Icons } from "@/components/ui/icon";
import { Link } from "@/components/ui/link";
import { Menu, MenuItem, MenuTrigger } from "@/components/ui/menu";
import type { MessageKey } from "@/i18n/catalogs";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useAdminPermission, usePermissions } from "@/lib/access";
import {
  useModule,
  useRecordCount,
  useRecordList,
  useUserNames,
  useUsers,
  useViews,
} from "@/lib/api/client/hooks";
import { moduleListDefaultPath, moduleRecordPath } from "@/lib/crm-paths";
import { useFormat } from "@/lib/format-context";
import { combineCriteriaAnd } from "@/lib/records/filter-criteria";
import { recordFormat } from "@/lib/records/record-format";
import { CellValue } from "../list/cell-value";
import { ChangeOwnerDialog } from "../list/change-owner-dialog";
import { DeleteRecordsDialog } from "../list/delete-records-dialog";
import { MassConvertDialog } from "../list/mass-convert-dialog";
import { type MassTool, massToolAllowed } from "../list/mass-tools";
import { MassUpdateDialog } from "../list/mass-update-dialog";
import { massUpdateFieldsInLayoutOrder } from "../list/mass-update-fields";
import { EditorError, EditorPage } from "../views/editor-page";
import { PatternEditor } from "../views/pattern-editor";

const PER_PAGE = 10;
const TITLES = {
  mass_transfer: "records.chrome.massTransfer",
  mass_delete: "records.actions.massDelete",
  mass_update: "records.actions.massUpdate",
  mass_convert: "records.chrome.massConvert",
} as const satisfies Record<MassTool, MessageKey>;

interface Search {
  criteria: Criteria | null;
  /** Of a transfer: whose records, and who gets them. */
  from: string;
  to: string;
}

const emptyDraft = (): PatternDraft => ({
  rows: [newRow({ join: "and", rows: [] })],
  pattern: patternWithRow("", 1),
});
/** The conditions somebody began; a row without a field asks for nothing. */
function begun(draft: PatternDraft): PatternDraft {
  let { rows, pattern } = draft;
  for (let at = rows.length; at > 0; at--) {
    if (rows[at - 1]?.field) continue;
    pattern = patternWithoutRow(pattern, rows.length, at);
    rows = rows.filter((_, index) => index !== at - 1);
  }
  return { rows, pattern };
}

/** Searches records of a module by conditions and carries one mass action out on the ticked ones. */
export function MassToolsPage({
  type,
  orgSlug,
  module,
  singular,
  plural,
  allView,
  linkField,
  linkFieldLabel,
}: {
  type: MassTool;
  orgSlug: string;
  module: string;
  singular: string;
  plural: string;
  /** English name of the ready-made view with every record. */
  allView: string | undefined;
  linkField: string;
  /** English name of that column. */
  linkFieldLabel: string;
}) {
  const t = useUiTranslations();
  const router = useRouter();
  const adapter = useMetadataDisplayAdapter();
  const format = useFormat();
  const permissions = usePermissions();
  const mayMapFields = useAdminPermission("moduleCustomization");
  const metadata = useModule(module);
  const views = useViews(module);
  const users = useUsers();
  const userNames = useUserNames();
  const [draft, setDraft] = useState(emptyDraft);
  const [patternOpen, setPatternOpen] = useState(false);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [search, setSearch] = useState<Search | null>(null);
  const [folded, setFolded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [ticked, setTicked] = useState<readonly string[]>([]);
  // The records chosen when the window was opened: a converted one leaves the list during the run.
  const [acting, setActing] = useState<readonly string[] | null>(null);

  const fields = useMemo(
    () => (metadata.data?.fields ?? []).map((field) => adapter.adaptField(module, field)),
    [adapter, module, metadata.data?.fields],
  );
  const ownerField = fields.find((field) => field.dataType === "ownerlookup");
  const transfers = type === "mass_transfer";
  const columns = resultColumns(fields, linkField, ownerField);
  const everything =
    views.data?.find((view) => view.systemDefined && view.name === allView) ??
    views.data?.find((view) => view.systemDefined && view.isDefault);
  const criteria = combineCriteriaAnd([
    search?.criteria ?? undefined,
    transfers && search && ownerField
      ? { field: ownerField.apiName, comparator: "equal", value: search.from }
      : undefined,
  ]);
  const scope = { viewId: everything?.id ?? "", ...(criteria ? { filters: criteria } : {}) };
  const ready = { enabled: search !== null && everything !== undefined };
  const parents = metadata.data?.fieldDependencies?.map(({ parent }) => parent) ?? [];
  const list = useRecordList(
    module,
    {
      ...scope,
      page,
      perPage: PER_PAGE,
      fields: [
        ...new Set([
          linkField,
          ...columns.map(({ apiName }) => apiName),
          // What the mass update may offer depends on these.
          ...(type === "mass_update"
            ? parents.filter((name) => fields.some(({ apiName }) => apiName === name))
            : []),
        ]),
      ],
    },
    ready,
  );
  const count = useRecordCount(module, scope, ready);

  if (metadata.isError) throw metadata.error;
  if (views.isError) throw views.error;
  if (!massToolAllowed(type, module, permissions?.modules[module])) return <AccessDenied />;
  if (!metadata.data || !views.data) return null;

  const title = t(TITLES[type]);
  const used = begun(draft);
  const asked: Search = {
    criteria: used.rows.length
      ? criteriaFromPattern(used.rows.map(leafFromRow), used.pattern)
      : null,
    from: transfers ? from : "",
    to: transfers ? to : "",
  };
  const unchanged = search !== null && JSON.stringify(asked) === JSON.stringify(search);
  function find() {
    if (!used.rows.every((row) => isRowComplete(row, fields)))
      return setError(t("criteria.incomplete"));
    setError(null);
    setSearch(asked);
    setPage(1);
    setTicked([]);
  }
  const records = search ? (list.data?.records ?? []) : [];
  // The records of the last page may all be gone after the action.
  if (search && page > 1 && list.data?.page === page && records.length === 0) setPage(page - 1);
  const here = records.map(({ id }) => id);
  const chosen = here.filter((id) => ticked.includes(id));
  const nameOf = (value: unknown, id: string) => (typeof value === "string" && value.trim()) || id;
  const turn = (next: number) => {
    setPage(next);
    setTicked([]);
  };
  const people = (users.data ?? []).map((user) => ({
    id: user.userId,
    name: user.name,
    email: user.email,
  }));
  // An action that was refused may have met a record that has changed or gone since.
  const close = () => {
    setActing(null);
    void list.refetch();
    void count.refetch();
  };
  const done = () => {
    setActing(null);
    setTicked([]);
  };
  // Somebody who has left may still own records, but gets none.
  const owners = Object.entries(userNames)
    .map(([id, name]) => ({ id, name }))
    .sort((a, b) => a.name.localeCompare(b.name, adapter.language));
  const userPicker = (
    label: string,
    choices: readonly { id: string; name: string }[],
    value: string,
    onChange: (id: string) => void,
  ) => (
    <label className="flex flex-col gap-1 text-md">
      {label}
      <select
        className={`${controlClass} w-64`}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      >
        <option value="">{t("records.massTools.chooseUser")}</option>
        {choices.map((user) => (
          <option key={user.id} value={user.id}>
            {user.name}
          </option>
        ))}
      </select>
    </label>
  );
  return (
    <EditorPage
      label={title}
      onBack={() => router.push(moduleListDefaultPath(orgSlug, module))}
      note={t("records.massTools.info")}
      actions={
        <>
          {type === "mass_convert" && mayMapFields ? (
            <Link
              href={`/crm/${encodeURIComponent(orgSlug)}/settings/modules/Leads/conversion-mapping`}
            >
              {t("records.massTools.mapping")}
            </Link>
          ) : null}
          <Link href="#" isDisabled aria-label={t("shell.help")}>
            {t("shell.help")}
          </Link>
        </>
      }
    >
      <EditorError>{error}</EditorError>
      <section aria-label={t("records.massTools.criteria")} className="view-editor-card">
        <div hidden={folded} className="space-y-3">
          {transfers ? (
            <fieldset className="space-y-2">
              <legend className="custom-view-section-title">{t("records.massTools.owner")}</legend>
              <div className="flex flex-wrap gap-4">
                {userPicker(t("records.massTools.from"), owners, from, setFrom)}
                {userPicker(t("records.massTools.to"), people, to, setTo)}
              </div>
            </fieldset>
          ) : null}
          <span className="custom-view-section-title">{t("records.massTools.criteria")}</span>
          <PatternEditor
            module={module}
            fields={fields}
            users={people}
            draft={draft}
            maxRows={MAX_VIEW_CRITERIA}
            onChange={setDraft}
            onEditingPattern={setPatternOpen}
          />
        </div>
        <div className="flex items-center gap-3">
          {folded ? (
            <span>
              {t("records.massTools.criteria")}{" "}
              <span className="rounded-full bg-surface-selected px-2 text-sm">
                {used.rows.length}
              </span>
            </span>
          ) : (
            <Button
              isDisabled={patternOpen || unchanged || (transfers && !(from && to && from !== to))}
              onPress={find}
            >
              {t("records.massTools.search")}
            </Button>
          )}
          <Button
            variant="ghost"
            isDisabled={!search}
            aria-expanded={!folded}
            onPress={() => setFolded(!folded)}
          >
            {t(folded ? "records.utilities.show" : "records.utilities.hide")}
          </Button>
        </div>
      </section>
      {search ? (
        <section aria-label={t("records.massTools.results")} className="view-editor-card">
          <div className="flex min-h-9 items-center gap-3">
            {chosen.length ? (
              <>
                <span className="text-md">
                  {t("records.list.selectedCount", { count: chosen.length })}
                </span>
                <Button variant="ghost" onPress={() => setTicked([])}>
                  {t("records.list.clear")}
                </Button>
                <Button onPress={() => setActing(chosen)}>{title}</Button>
              </>
            ) : null}
            <span className="ml-auto" />
            <MenuTrigger>
              <Button variant="ghost" size="listIcon" aria-label={t("records.chrome.viewSettings")}>
                <Icons.settings aria-hidden className="size-4" />
              </Button>
              <Menu aria-label={t("records.chrome.viewSettings")} placement="bottom end">
                <MenuItem id="per-page">
                  {t("records.chrome.recordsPerPage")} {PER_PAGE}
                </MenuItem>
              </Menu>
            </MenuTrigger>
          </div>
          {list.isError ? (
            <p role="alert" className="text-sm text-danger">
              {t("records.massTools.loadFailed")}
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table
                aria-label={adapter.getModulePlural(module, plural)}
                className="w-full border-collapse text-left text-sm"
              >
                <thead className="border-b border-panel-border">
                  <tr>
                    <th className="w-8 px-3 py-2">
                      <Checkbox
                        hideLabel
                        label={t("records.massTools.selectPage")}
                        isSelected={here.length > 0 && chosen.length === here.length}
                        isDisabled={here.length === 0 || list.isPlaceholderData}
                        onChange={(on) => setTicked(on ? here : [])}
                      />
                    </th>
                    {columns.map((field) => (
                      <th key={field.apiName} className="whitespace-nowrap px-3 py-2 font-semibold">
                        {field.apiName === linkField
                          ? adapter.getFieldLabel(module, {
                              apiName: linkField,
                              label: linkFieldLabel,
                            })
                          : field.label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {records.map((record) => (
                    <tr key={record.id} className="border-b border-row-separator">
                      <td className="px-3 py-2 align-top">
                        <Checkbox
                          hideLabel
                          label={t("records.list.selectRow", {
                            text: nameOf(record.fields[linkField], record.id),
                          })}
                          isSelected={ticked.includes(record.id)}
                          // Until the answer to a new search is there, these are the old rows.
                          isDisabled={list.isPlaceholderData}
                          onChange={(on) =>
                            setTicked(
                              on ? [...ticked, record.id] : ticked.filter((id) => id !== record.id),
                            )
                          }
                        />
                      </td>
                      {columns.map((field) => (
                        <td key={field.apiName} className="min-w-32 px-3 py-2 align-top">
                          <CellValue
                            field={field}
                            value={record.fields[field.apiName] ?? null}
                            {...(field.apiName === linkField
                              ? { href: moduleRecordPath(orgSlug, module, record.id) }
                              : {})}
                            ownerNames={userNames}
                            format={recordFormat(format, record.fields)}
                          />
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
              {list.data && records.length === 0 ? (
                <p className="p-4 text-center text-sm text-text-empty">{t("common.empty")}</p>
              ) : null}
            </div>
          )}
          <footer className="flex items-center justify-between text-sm">
            <span>
              {t("records.list.totalRecords")} <strong>{count.data ?? ""}</strong>
            </span>
            <span className="flex items-center gap-2">
              <Button variant="ghost" isDisabled={page === 1} onPress={() => turn(page - 1)}>
                {t("records.list.previous")}
              </Button>
              <Button
                variant="ghost"
                isDisabled={!list.data?.moreRecords}
                onPress={() => turn(page + 1)}
              >
                {t("records.list.next")}
              </Button>
            </span>
          </footer>
        </section>
      ) : null}
      {acting && transfers && ownerField ? (
        <ChangeOwnerDialog
          isOpen
          onOpenChange={close}
          module={module}
          recordIds={acting}
          ownerField={ownerField}
          users={people}
          initialOwnerId={search?.to}
          asksForTeam={
            fields.some(({ apiName }) => apiName === DEAL_TEAM_FIELD) &&
            (permissions?.tools.manageDealTeam ?? true)
          }
          onSuccess={done}
        />
      ) : null}
      {acting && type === "mass_update" ? (
        <MassUpdateDialog
          isOpen
          onOpenChange={close}
          module={module}
          recordIds={acting}
          fields={massUpdateFieldsInLayoutOrder(metadata.data).map((field) =>
            adapter.adaptField(module, field),
          )}
          records={records.filter(({ id }) => acting.includes(id))}
          dependencies={metadata.data.fieldDependencies?.filter(({ parent }) =>
            fields.some(({ apiName }) => apiName === parent),
          )}
          users={people}
          onSuccess={done}
        />
      ) : null}
      {acting && type === "mass_convert" ? (
        <MassConvertDialog leadIds={acting} onClose={close} onDone={done} />
      ) : null}
      {acting && type === "mass_delete" ? (
        <DeleteRecordsDialog
          module={module}
          ids={acting}
          records={records}
          linkField={linkField}
          singular={adapter.getModuleSingular(module, singular)}
          plural={adapter.getModulePlural(module, plural)}
          onClose={close}
          onDone={done}
        />
      ) : null}
    </EditorPage>
  );
}

/** Name, e-mail, phone, when it was made and whose it is: as many of them as the module has. */
function resultColumns(
  fields: readonly FieldDefinition[],
  linkField: string,
  owner: FieldDefinition | undefined,
): FieldDefinition[] {
  const seen = fields.filter((field) => field.views.view);
  const chosen = [
    fields.find(({ apiName }) => apiName === linkField),
    seen.find(({ dataType }) => dataType === "email"),
    seen.find(({ dataType }) => dataType === "phone"),
    seen.find(({ apiName }) => apiName === "Created_Time"),
    owner,
  ];
  return chosen.flatMap((field) => field ?? []);
}
