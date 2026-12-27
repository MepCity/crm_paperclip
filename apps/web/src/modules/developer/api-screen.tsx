"use client";

import type { ApiUsage, ApiUsageNoticeSettings, UsageRow } from "@crm/core/api-usage";
import { CONNECTION_LIMITS } from "@crm/core/connections/model";
import { formatDate, formatDateTime, formatNumber, formatPercent } from "@crm/core/format";
import { FUNCTION_LIMITS, SCHEDULE_FUNCTION_LIMITS } from "@crm/core/functions/limits";
import { QUERY_LIMITS } from "@crm/core/queries/model";
import {
  addressPartName,
  type FieldDefinition,
  isAddress,
  MAX_SELECTED_RECORDS,
  RECORD_PAGE_SIZES,
} from "@crm/core/records";
import { isMadeModule } from "@crm/core/records/made-modules";
import { VARIABLE_LIMITS } from "@crm/core/variables/model";
import { ChartColumn, Check, Table2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { type CSSProperties, useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Link } from "@/components/ui/link";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { UserAvatarPlaceholder } from "@/components/ui/user-avatar-placeholder";
import { useUiLanguage, useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useSettingsLabel } from "@/i18n/settings-labels";
import { MAX_RECORDS_PER_REQUEST, MAX_SEARCH_LENGTH } from "@/lib/api/wire/limits";
import { useFormat } from "@/lib/format-context";
import { controlClass } from "@/modules/automation-rules/controls";
import { PageHead, PageLinks } from "@/modules/automation-rules/list-parts";
import type { Named } from "@/modules/automation-rules/types";
import { panelClass } from "@/modules/functions/shared";
import { typeLabel } from "@/modules/settings-modules/fields-model";
import type { ApiCallEntry } from "./api-catalog";
import { renameApiField } from "./api-name-actions";
import { ApiNameCell } from "./api-name-cell";
import { ApiNoticeDialog } from "./api-notice-dialog";
import type { ApiTab } from "./api-tabs";

const SPANS = ["day", "week"] as const;
/** Lines a card shows at first. */
const TOP = 5;
const usageCardClass =
  "min-w-0 space-y-3 rounded-(--radius-settings-card) border border-border p-(--size-settings-page-inset)";
const usageSelectClass =
  "max-w-full rounded-sm bg-transparent text-text outline-none focus-visible:ring-2 focus-visible:ring-focus-ring";

export function ApiScreen({
  orgSlug,
  tab,
  span,
  usage,
  credits,
  dailyCreditLimit = null,
  notices,
  days,
  users,
  modules,
  module,
  fields,
  fieldRevision,
  calls,
}: {
  orgSlug: string;
  tab: ApiTab;
  span: (typeof SPANS)[number];
  usage: ApiUsage | null;
  credits: { used: number; limit: number } | null;
  dailyCreditLimit?: number | null;
  notices: { settings: ApiUsageNoticeSettings; userId: string } | null;
  /** Days the counts are kept. */
  days: number;
  users: readonly Named[];
  modules: readonly string[];
  /** Empty: the list of the modules. */
  module: string;
  fields: readonly (FieldDefinition & { id?: string })[];
  fieldRevision?: string | undefined;
  calls: readonly ApiCallEntry[];
}) {
  const t = useUiTranslations();
  const base = `/crm/${orgSlug}/settings/api`;
  return (
    <section aria-label={t("developer.api.title")} className={panelClass}>
      <PageLinks
        label={t("developer.api.title")}
        current={tab === "sdks" ? "sdks" : "api"}
        atCardEdge
        pages={[
          { id: "api", label: t("developer.api.tabs.api"), href: base },
          { id: "sdks", label: t("developer.api.tabs.sdks"), href: `${base}?tab=sdks` },
        ]}
      />
      {tab !== "sdks" && (
        <PageLinks
          look="bordered-pills"
          label={t("developer.api.tabs.api")}
          current={tab}
          pages={(["usage", "credits", "names"] as const).map((id) => ({
            id,
            label: t(`developer.api.tabs.${id}`),
            href: `${base}?tab=${id}`,
          }))}
        />
      )}
      {tab === "usage" && usage && (
        <Usage
          base={base}
          orgSlug={orgSlug}
          span={span}
          days={days}
          usage={usage}
          limit={dailyCreditLimit === null ? null : dailyCreditLimit * (span === "week" ? days : 1)}
          users={users}
          notices={notices}
        />
      )}
      {tab === "credits" && credits && <Credits {...credits} />}
      {tab === "limits" && <Limits />}
      {tab === "names" && (
        <Names
          key={module}
          orgSlug={orgSlug}
          base={base}
          modules={modules}
          module={module}
          fields={fields}
          revision={fieldRevision}
        />
      )}
      {tab === "calls" && <Calls calls={calls} />}
      {tab === "sdks" && <Sdks orgSlug={orgSlug} />}
    </section>
  );
}

/** Parts of the application that are listed with the modules but hold no records of their own. */
const PLACES = [
  { name: "Workqueue", text: "shell.workqueue" },
  { name: "Reports", text: "shell.reports" },
  { name: "Analytics", text: "modules.analytics.analytics" },
] as const;

interface Line {
  id: string;
  label: string;
  used: number;
}
/** "v2.2" of a data route, and "mcp" for the tools of the MCP servers, which have no version. */
const versionOf = (route: string) => {
  const [, root, version] = route.split("/");
  return (root === "mcp" ? root : version) ?? "";
};
/** Every finished call costs one credit, as in the function credits. */
function linesOf<Item extends { done: number; failed: number }>(
  items: readonly Item[],
  keyOf: (item: Item) => { id: string; label: string },
): Line[] {
  const lines = new Map<string, Line>();
  for (const item of items) {
    const key = keyOf(item);
    const line = lines.get(key.id) ?? { ...key, used: 0 };
    line.used += item.done + item.failed;
    lines.set(key.id, line);
  }
  return [...lines.values()];
}
const total = (items: readonly { done: number; failed: number }[]) =>
  items.reduce((sum, { done, failed }) => sum + done + failed, 0);

function Usage({
  base,
  orgSlug,
  notices,
  span,
  usage,
  limit,
  days,
  users,
}: {
  base: string;
  orgSlug: string;
  notices: { settings: ApiUsageNoticeSettings; userId: string } | null;
  span: (typeof SPANS)[number];
  usage: ApiUsage;
  limit: number | null;
  /** Days the counts are kept. */
  days: number;
  users: readonly Named[];
}) {
  const t = useUiTranslations();
  const router = useRouter();
  const format = useFormat();
  const display = useMetadataDisplayAdapter();
  const [selectedVersion, setVersion] = useState("");
  const [configuring, setConfiguring] = useState(false);
  const [noticeUpdate, setNoticeUpdate] = useState<{
    previous: ApiUsageNoticeSettings;
    saved: ApiUsageNoticeSettings;
  }>();
  const [look, setLook] = useState<"cards" | "table">("cards");
  const names = new Map(users.map(({ id, name }) => [id, name]));
  const versions = [...new Set(usage.rows.map(({ route }) => versionOf(route)))]
    .filter((id) => id !== "internal")
    .sort();
  const version = versions.includes(selectedVersion) ? selectedVersion : "";
  const versionName = (id: string) => (id === "internal" ? t("developer.api.internalVersion") : id);
  const rows = usage.rows.filter(({ route }) => !version || versionOf(route) === version);
  const by = (keyOf: (row: UsageRow) => { id: string; label: string }) =>
    linesOf(rows, keyOf).sort((a, b) => b.used - a.used);
  const applicationOf = ({ applicationId: id, applicationName }: UsageRow) => ({
    id,
    label:
      id === "crm"
        ? t("developer.api.crmApplication")
        : applicationName || t("developer.api.unknownApplication"),
  });
  const applicationLines = by(applicationOf);
  const functionLines = applicationLines.filter(({ id }) => id.startsWith("function:"));
  const moduleName = (module: string) =>
    module ? display.getModulePlural(module) : t("developer.api.noModule");
  const userName = (id: string) => names.get(id) ?? t("developer.common.unknown");
  return (
    <div className="space-y-6">
      <div className="sticky top-0 z-10 -mx-(--size-settings-content-inset) flex flex-wrap items-start justify-between gap-3 bg-(--color-settings-api-band) px-(--size-settings-content-inset) py-3">
        <div className="min-w-0 flex-1 basis-72">
          <div className="flex flex-wrap items-center gap-1 font-semibold text-text">
            <span>{t("developer.api.usageHeading")}</span>
            <select
              aria-label={t("developer.api.span")}
              className={usageSelectClass}
              value={span}
              onChange={(event) => router.push(`${base}?tab=usage&span=${event.target.value}`)}
            >
              {SPANS.map((id) => (
                <option key={id} value={id} className="bg-surface">
                  {t(`developer.api.spans.${id}`)}
                </option>
              ))}
            </select>
          </div>
          <p className="mt-1 text-sm text-text-muted">{t("developer.api.counted", { days })}</p>
        </div>
        <div className="ms-auto flex flex-col items-end gap-1">
          <div className="flex flex-wrap items-center justify-end gap-3">
            <select
              aria-label={t("developer.api.version")}
              className={usageSelectClass}
              value={version}
              onChange={(event) => setVersion(event.target.value)}
            >
              <option value="" className="bg-surface">
                {t("developer.api.allVersions")}
              </option>
              {versions.map((id) => (
                <option key={id} value={id} className="bg-surface">
                  {versionName(id)}
                </option>
              ))}
            </select>
            <fieldset
              aria-label={t("developer.api.look")}
              className="flex divide-x divide-border rounded-md border border-border bg-surface"
            >
              {(
                [
                  ["cards", ChartColumn],
                  ["table", Table2],
                ] as const
              ).map(([id, Icon]) => (
                <Button
                  key={id}
                  variant="icon"
                  size="compact"
                  aria-label={t(`developer.api.looks.${id}`)}
                  aria-pressed={look === id}
                  className="relative h-(--size-settings-action-height) w-(--size-settings-api-view-width) rounded-none! aria-pressed:text-danger data-focus-visible:z-10"
                  onPress={() => setLook(id)}
                >
                  <Icon className="size-4" aria-hidden />
                </Button>
              ))}
            </fieldset>
          </div>
          {notices && (
            <Button
              variant="ghost"
              size="compact"
              className="text-sm font-normal text-primary! hover:underline"
              onPress={() => setConfiguring(true)}
            >
              {t("developer.api.notices")}
            </Button>
          )}
        </div>
      </div>
      <UsageTotal used={total(rows)} limit={limit} />
      {look === "table" && (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t("developer.api.user")}</TableHead>
              <TableHead>{t("developer.api.module")}</TableHead>
              <TableHead>{t("developer.api.credits")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody columnCount={3} emptyMessage={t("developer.api.noCalls")}>
            {by(({ userId, module }) => ({ id: `${userId} ${module}`, label: "" })).map(
              ({ id, used }) => {
                const [userId = "", module = ""] = id.split(" ");
                return (
                  <TableRow key={id}>
                    <TableCell>{userName(userId)}</TableCell>
                    <TableCell>{moduleName(module)}</TableCell>
                    <TableCell>{formatNumber(used, format)}</TableCell>
                  </TableRow>
                );
              },
            )}
          </TableBody>
        </Table>
      )}
      <div className="grid gap-4 lg:grid-cols-2">
        {look === "cards" && (
          <>
            <UsageCard
              title={t("developer.api.byVersion")}
              lines={by(({ route }) => ({
                id: versionOf(route),
                label: versionName(versionOf(route)),
              }))}
            />
            <UsageCard
              title={t("developer.api.byRoute")}
              lines={by(({ method, route }) => ({
                id: `${method} ${route}`,
                label: `${method} ${route}`,
              }))}
            />
            <UsageCard
              title={t("developer.api.byModule")}
              lines={by(({ module }) => ({ id: module, label: moduleName(module) }))}
            />
            <UsageCard
              title={t("developer.api.byUser")}
              lines={by(({ userId }) => ({ id: userId, label: userName(userId) }))}
              avatars
            />
            {/* The hours are kept without the version. */}
            {!version && (
              <UsageCard
                title={t("developer.api.byHour")}
                lines={linesOf(usage.hours, ({ hour }) => {
                  const label =
                    span === "week" ? formatDate(hour, format) : formatDateTime(hour, format);
                  return { id: label, label };
                })
                  .filter(({ used }) => used > 0)
                  .reverse()}
              />
            )}
          </>
        )}
        <UsageCard
          title={t("developer.api.byApplication")}
          lines={applicationLines}
          column={look === "table" ? t("developer.api.application") : undefined}
        />
        <UsageCard
          title={t("developer.api.byFunction")}
          lines={functionLines}
          column={look === "table" ? t("developer.api.function") : undefined}
        />
      </div>
      {configuring && notices && (
        <ApiNoticeDialog
          orgSlug={orgSlug}
          settings={
            noticeUpdate?.previous === notices.settings ? noticeUpdate.saved : notices.settings
          }
          userId={notices.userId}
          users={users}
          onClose={() => setConfiguring(false)}
          onSaved={(saved) => {
            setNoticeUpdate({ previous: notices.settings, saved });
            setConfiguring(false);
            router.refresh();
          }}
        />
      )}
    </div>
  );
}

function UsageTotal({ used, limit }: { used: number; limit: number | null }) {
  const t = useUiTranslations();
  const format = useFormat();
  const ratio = limit && limit > 0 ? used / limit : null;
  const percent = formatPercent(ratio, format);
  const position = `${Math.min(1, ratio ?? 0) * 100}%`;
  return (
    <div className={usageCardClass}>
      {ratio !== null && limit !== null && (
        <div style={{ "--usage-position": position } as CSSProperties}>
          <div aria-hidden className="flex justify-between pb-1 text-sm text-text-muted">
            <span>{formatNumber(0, format)}</span>
            <span>{formatNumber(limit, format)}</span>
          </div>
          <div
            role="progressbar"
            aria-label={t("developer.api.total")}
            aria-valuemin={0}
            aria-valuenow={Math.min(used, limit)}
            aria-valuemax={limit}
            aria-valuetext={percent}
            className="h-(--size-settings-api-meter-height) overflow-hidden rounded-sm bg-(--color-settings-api-meter)"
          >
            <div className="h-full w-(--usage-position) bg-(--color-settings-api-used)" />
          </div>
          <div aria-hidden className="relative pt-2 text-sm text-text-muted">
            <span className="absolute top-0 left-(--usage-position) h-1 border-s border-text-muted" />
            <span className="relative left-[clamp(3ch,var(--usage-position),calc(100%_-_3ch))] inline-block -translate-x-1/2">
              {percent}
            </span>
          </div>
        </div>
      )}
      <dl>
        <dt className="text-sm text-text-muted">{t("developer.api.total")}</dt>
        <dd className="text-(length:--text-settings-api-total) font-semibold text-text">
          {formatNumber(used, format)}
        </dd>
      </dl>
    </div>
  );
}

function UsageCard({
  title,
  lines,
  column,
  avatars,
}: {
  title: string;
  lines: readonly Line[];
  column?: string | undefined;
  avatars?: boolean;
}) {
  const t = useUiTranslations();
  const format = useFormat();
  const [all, setAll] = useState(false);
  const visible = all ? lines : lines.slice(0, TOP);
  return (
    <section aria-label={title} className={usageCardClass}>
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h3 className="text-(length:--text-settings-api-card-heading) font-semibold text-text">
          {title}
        </h3>
        {lines.length > TOP && !all && (
          <Button
            variant="ghost"
            size="compact"
            className="text-sm font-normal text-primary! hover:underline"
            onPress={() => setAll(true)}
          >
            {t("developer.api.showAll")}
          </Button>
        )}
      </div>
      {column ? (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{column}</TableHead>
              <TableHead>{t("developer.api.credits")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody columnCount={2} emptyMessage={t("developer.api.noCalls")}>
            {visible.map(({ id, label, used }) => (
              <TableRow key={id}>
                <TableCell>{label}</TableCell>
                <TableCell>{formatNumber(used, format)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      ) : (
        <>
          {lines.length === 0 && (
            <p className="text-sm text-text-muted">{t("developer.api.noCalls")}</p>
          )}
          <ul className={avatars ? "flex flex-wrap gap-4" : "space-y-2"}>
            {visible.map(({ id, label, used }) =>
              avatars ? (
                <li
                  key={id}
                  className="flex min-w-0 flex-col items-center gap-1 text-center text-sm"
                >
                  <UserAvatarPlaceholder size="var(--size-settings-api-avatar)" />
                  <span className="wrap-anywhere text-text-muted">{label}</span>
                  <span className="font-semibold text-text">{formatNumber(used, format)}</span>
                </li>
              ) : (
                <li key={id} className="flex items-baseline gap-2 text-sm">
                  <span className="min-w-0 wrap-anywhere text-text">{label}</span>
                  <span
                    aria-hidden
                    className="min-w-4 flex-1 border-b border-dotted border-border"
                  />
                  <span className="font-semibold text-text">{formatNumber(used, format)}</span>
                </li>
              ),
            )}
          </ul>
        </>
      )}
    </section>
  );
}

function Credits({ used, limit }: { used: number; limit: number }) {
  const t = useUiTranslations();
  const format = useFormat();
  return (
    <div className="space-y-4">
      <PageHead title={t("developer.api.creditDetails")} intro={t("developer.api.creditsText")} />
      <dl className="max-w-xl divide-y divide-border rounded-md border border-border text-md">
        {(
          [
            ["creditLimit", formatNumber(limit, format)],
            ["creditsUsed", formatNumber(used, format)],
            ["creditsLeft", formatNumber(Math.max(0, limit - used), format)],
          ] as const
        ).map(([id, value]) => (
          <div key={id} className="flex justify-between gap-4 p-4">
            <dt className="text-text">{t(`developer.api.${id}`)}</dt>
            <dd className="font-semibold text-text">{value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function Limits() {
  const t = useUiTranslations();
  const format = useFormat();
  const rows = {
    pageSizes: RECORD_PAGE_SIZES.join(", "),
    selected: MAX_SELECTED_RECORDS,
    written: MAX_RECORDS_PER_REQUEST,
    search: MAX_SEARCH_LENGTH,
    functionTime: FUNCTION_LIMITS.totalMs / 1000,
    functionCompute: FUNCTION_LIMITS.computeMs / 1000,
    functionMemory: FUNCTION_LIMITS.memoryBytes / 1024 ** 2,
    functionCalls: FUNCTION_LIMITS.calls,
    functionScheduleTime: SCHEDULE_FUNCTION_LIMITS.totalMs / 60_000,
    functionScheduleCompute: SCHEDULE_FUNCTION_LIMITS.computeMs / 1000,
    functionScheduleMemory: SCHEDULE_FUNCTION_LIMITS.memoryBytes / 1024 ** 2,
    functionScheduleCalls: SCHEDULE_FUNCTION_LIMITS.calls,
    functionPageSize: FUNCTION_LIMITS.maxPerPage,
    functionCallDepth: FUNCTION_LIMITS.callDepth,
    queryRows: QUERY_LIMITS.rows,
    queryTime: QUERY_LIMITS.milliseconds / 1000,
    connectionRequests: CONNECTION_LIMITS.requestsPerRun,
    connectionTime: CONNECTION_LIMITS.milliseconds / 1000,
    connectionSize: CONNECTION_LIMITS.answerBytes / 1024,
    variables: VARIABLE_LIMITS.perGroup,
  } as const;
  return (
    <div className="space-y-4">
      <p className="max-w-3xl text-sm text-text-muted">{t("developer.api.noCredits")}</p>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t("developer.api.limit")}</TableHead>
            <TableHead>{t("developer.api.amount")}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody columnCount={2}>
          {(Object.keys(rows) as (keyof typeof rows)[]).map((id) => {
            const amount = rows[id];
            return (
              <TableRow key={id}>
                <TableCell>{t(`developer.api.limits.${id}`)}</TableCell>
                <TableCell>
                  {typeof amount === "string" ? amount : formatNumber(amount, format)}
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
}

function Names({
  orgSlug,
  base,
  modules,
  module,
  fields,
  revision,
}: {
  orgSlug: string;
  base: string;
  modules: readonly string[];
  module: string;
  fields: readonly (FieldDefinition & { id?: string })[];
  revision: string | undefined;
}) {
  const t = useUiTranslations();
  const router = useRouter();
  const display = useMetadataDisplayAdapter();
  const [search, setSearch] = useState("");
  const searchInput = useRef<HTMLInputElement>(null);
  const language = useUiLanguage();
  const settingsLabel = useSettingsLabel();
  const [saved, setSaved] = useState<{
    base: string;
    revision: string;
    names: Record<string, string>;
  }>();
  const local = saved?.base === revision ? saved : undefined;
  const searchLabel = module ? t("developer.api.searchFields") : t("developer.api.search");
  const wanted = search.trim().toLocaleLowerCase(language);
  const fits = (...texts: string[]) =>
    texts.some((text) => text.toLocaleLowerCase(language).includes(wanted));
  return (
    <div className="space-y-4">
      <p className="text-md text-text-muted">{t("developer.api.namesText")}</p>
      <div className="flex flex-wrap items-center gap-3">
        <input
          ref={searchInput}
          type="search"
          aria-label={searchLabel}
          placeholder={searchLabel}
          className={`${controlClass} max-w-xs`}
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
        <label className="flex items-center gap-2 text-sm text-text-muted">
          {t("developer.api.filterBy")}
          <select
            className={controlClass}
            value={module}
            onChange={(event) =>
              router.push(
                `${base}?tab=names${event.target.value && `&module=${encodeURIComponent(event.target.value)}`}`,
              )
            }
          >
            <option value="">{t("developer.api.modules")}</option>
            {modules.map((name) => (
              <option key={name} value={name}>
                {t("developer.api.fieldsOf", { module: display.getModulePlural(name) })}
              </option>
            ))}
          </select>
        </label>
      </div>
      {!module && (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t("developer.api.shownAs")}</TableHead>
              <TableHead>{t("developer.common.apiName")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody columnCount={2} emptyMessage={t("developer.api.noNames")}>
            {modules
              .filter((name) => fits(name, display.getModulePlural(name)))
              .map((name) => (
                <TableRow key={name}>
                  <TableCell>
                    <Link href={`${base}?tab=names&module=${encodeURIComponent(name)}`}>
                      {display.getModulePlural(name)}
                    </Link>
                    {isMadeModule(name) && (
                      <Badge className="ml-2">{t("developer.api.custom")}</Badge>
                    )}
                  </TableCell>
                  <TableCell>
                    <ApiNameCell name={name} />
                  </TableCell>
                </TableRow>
              ))
              .concat(
                PLACES.map(({ name, text }) => ({ name, label: t(text) }))
                  .filter(({ name, label }) => fits(name, label))
                  .map(({ name, label }) => (
                    <TableRow key={name}>
                      <TableCell>{label}</TableCell>
                      <TableCell>
                        <ApiNameCell name={name} />
                      </TableCell>
                    </TableRow>
                  )),
              )}
          </TableBody>
        </Table>
      )}
      {module && (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t("developer.api.field")}</TableHead>
              <TableHead>{t("developer.common.apiName")}</TableHead>
              <TableHead>{t("developer.api.type")}</TableHead>
              <TableHead>{t("developer.api.customField")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody columnCount={4} emptyMessage={t("developer.api.noNames")}>
            {fields.map((field) => {
              const { id } = field;
              const name = (id && local?.names[id]) || field.apiName;
              const label = display.getFieldLabel(module, field);
              const type = settingsLabel(typeLabel(field));
              const shownType = field.unique ? `${type} ${t("developer.api.unique")}` : type;
              if (!fits(name, label, shownType)) return null;
              return (
                <TableRow key={id ?? field.apiName}>
                  <TableCell>{label}</TableCell>
                  <TableCell>
                    <ApiNameCell
                      name={name}
                      rename={
                        field.custom && !field.addressPart && id && revision
                          ? async (apiName) => {
                              const result = await renameApiField(
                                orgSlug,
                                module,
                                local?.revision ?? revision,
                                id,
                                apiName,
                              );
                              if (result.ok) {
                                const names = { ...local?.names, [id]: apiName };
                                if (isAddress(field)) {
                                  for (const part of fields) {
                                    if (part.id && part.addressPart?.parent === field.apiName)
                                      names[part.id] = addressPartName(
                                        apiName,
                                        part.addressPart.suffix,
                                      );
                                  }
                                }
                                setSaved({
                                  base: revision,
                                  revision: result.value.revision,
                                  names,
                                });
                                if (!fits(apiName, label, shownType)) searchInput.current?.focus();
                                router.refresh();
                              }
                              return result;
                            }
                          : undefined
                      }
                    />
                  </TableCell>
                  <TableCell>{shownType}</TableCell>
                  <TableCell>
                    {field.custom && (
                      <>
                        <Check className="size-4 text-text" aria-hidden />
                        <span className="sr-only">{t("developer.api.yes")}</span>
                      </>
                    )}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}
    </div>
  );
}

function Calls({ calls }: { calls: readonly ApiCallEntry[] }) {
  const t = useUiTranslations();
  return (
    <div className="space-y-4">
      <p className="max-w-3xl text-sm text-text-muted">{t("developer.api.callsText")}</p>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t("developer.api.method")}</TableHead>
            <TableHead>{t("developer.api.route")}</TableHead>
            <TableHead>{t("developer.api.purpose")}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody columnCount={3}>
          {calls.map(({ id, method, path }) => (
            <TableRow key={id}>
              <TableCell>
                <span className="font-mono text-sm">{method}</span>
              </TableCell>
              <TableCell>
                <span className="font-mono text-sm">{path}</span>
              </TableCell>
              <TableCell>{t(`developer.api.calls.${id}`)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

function Sdks({ orgSlug }: { orgSlug: string }) {
  const t = useUiTranslations();
  return (
    <div className="max-w-3xl space-y-4 text-sm text-text">
      {(["serverSdks", "mobileSdks"] as const).map((id) => (
        <section key={id} className="rounded-md border border-border p-4">
          <h3 className="text-lg font-semibold">{t(`developer.api.${id}`)}</h3>
          <p className="text-text-muted">{t("developer.api.noSdks")}</p>
        </section>
      ))}
      <h3 className="text-lg font-semibold">{t("developer.api.how")}</h3>
      <ul className="list-disc space-y-1 pl-5">
        <li>{t("developer.api.how1")}</li>
        <li>{t("developer.api.how2", { org: orgSlug })}</li>
        <li>{t("developer.api.how3")}</li>
      </ul>
      <h3 className="text-lg font-semibold">{t("developer.api.example")}</h3>
      <pre className="overflow-x-auto rounded-md bg-surface-hover p-3 font-mono">
        {`const answer = await fetch("/crm/v2.2/settings/fields?module=Leads", {
  headers: { "X-CRM-ORG": "${orgSlug}" },
});
const { fields } = await answer.json();`}
      </pre>
    </div>
  );
}
