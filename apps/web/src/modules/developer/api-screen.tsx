"use client";

import type { ApiUsage, UsageRow } from "@crm/core/api-usage";
import { CONNECTION_LIMITS } from "@crm/core/connections/model";
import { formatDate, formatDateTime, formatNumber } from "@crm/core/format";
import { FUNCTION_LIMITS } from "@crm/core/functions/limits";
import { QUERY_LIMITS } from "@crm/core/queries/model";
import { type FieldDefinition, MAX_SELECTED_RECORDS, RECORD_PAGE_SIZES } from "@crm/core/records";
import { VARIABLE_LIMITS } from "@crm/core/variables/model";
import { useRouter } from "next/navigation";
import { Link } from "@/components/ui/link";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { MAX_RECORDS_PER_REQUEST, MAX_SEARCH_LENGTH } from "@/lib/api/wire/limits";
import { useFormat } from "@/lib/format-context";
import { controlClass, Labeled } from "@/modules/automation-rules/controls";
import type { Named } from "@/modules/automation-rules/types";
import { panelClass } from "@/modules/functions/shared";
import type { ApiCallEntry } from "./api-catalog";
import { type ApiTab, apiTabs } from "./api-tabs";

const SPANS = ["day", "week"] as const;
/** Lines of one table of the usage tab. */
const TOP = 20;

export function ApiScreen({
  orgSlug,
  tab,
  span,
  usage,
  days,
  users,
  modules,
  module,
  fields,
  calls,
}: {
  orgSlug: string;
  tab: ApiTab;
  span: (typeof SPANS)[number];
  usage: ApiUsage | null;
  /** Days the counts are kept. */
  days: number;
  users: readonly Named[];
  modules: readonly string[];
  module: string;
  fields: readonly FieldDefinition[];
  calls: readonly ApiCallEntry[];
}) {
  const t = useUiTranslations();
  const base = `/crm/${orgSlug}/settings/api`;
  return (
    <section aria-label={t("developer.api.title")} className={panelClass}>
      <h2 className="text-xl font-semibold text-text">{t("developer.api.title")}</h2>
      <p className="max-w-3xl text-md text-text-muted">{t("developer.api.intro")}</p>
      <nav aria-label={t("developer.api.title")} className="flex flex-wrap border-b border-border">
        {apiTabs.map((id) => (
          <Link
            key={id}
            href={`${base}?tab=${id}`}
            aria-current={id === tab ? "page" : undefined}
            className={`border-b-2 px-4 py-2 text-sm font-semibold ${
              id === tab ? "border-primary text-primary" : "border-transparent text-text-muted"
            }`}
          >
            {t(`developer.api.tabs.${id}`)}
          </Link>
        ))}
      </nav>
      {tab === "usage" && usage && (
        <Usage base={base} span={span} days={days} usage={usage} users={users} />
      )}
      {tab === "limits" && <Limits />}
      {tab === "names" && <Names base={base} modules={modules} module={module} fields={fields} />}
      {tab === "calls" && <Calls calls={calls} />}
      {tab === "sdks" && <Sdks orgSlug={orgSlug} />}
    </section>
  );
}

interface Line {
  id: string;
  label: string;
  done: number;
  failed: number;
}
function linesOf<Item extends { done: number; failed: number }>(
  items: readonly Item[],
  keyOf: (item: Item) => { id: string; label: string },
): Line[] {
  const lines = new Map<string, Line>();
  for (const item of items) {
    const key = keyOf(item);
    const line = lines.get(key.id) ?? { ...key, done: 0, failed: 0 };
    line.done += item.done;
    line.failed += item.failed;
    lines.set(key.id, line);
  }
  return [...lines.values()];
}
const calledMost = (a: Line, b: Line) => b.done + b.failed - (a.done + a.failed);

function Usage({
  base,
  span,
  usage,
  days,
  users,
}: {
  base: string;
  span: (typeof SPANS)[number];
  usage: ApiUsage;
  /** Days the counts are kept. */
  days: number;
  users: readonly Named[];
}) {
  const t = useUiTranslations();
  const router = useRouter();
  const format = useFormat();
  const display = useMetadataDisplayAdapter();
  const names = new Map(users.map(({ id, name }) => [id, name]));
  const by = (keyOf: (row: UsageRow) => { id: string; label: string }) =>
    linesOf(usage.rows, keyOf).sort(calledMost);
  const [all = { done: 0, failed: 0 }] = linesOf(usage.rows, () => ({ id: "", label: "" }));
  return (
    <div className="space-y-6">
      <Labeled label={t("developer.api.span")}>
        <select
          className={controlClass}
          value={span}
          onChange={(event) => router.push(`${base}?tab=usage&span=${event.target.value}`)}
        >
          {SPANS.map((id) => (
            <option key={id} value={id}>
              {t(`developer.api.spans.${id}`)}
            </option>
          ))}
        </select>
      </Labeled>
      <p className="max-w-3xl text-sm text-text-muted">{t("developer.api.counted", { days })}</p>
      <dl className="flex flex-wrap gap-8">
        {(
          [
            ["total", all.done + all.failed],
            ["done", all.done],
            ["failed", all.failed],
          ] as const
        ).map(([id, amount]) => (
          <div key={id}>
            <dt className="text-sm text-text-muted">{t(`developer.api.${id}`)}</dt>
            <dd className="text-xl font-semibold text-text">{formatNumber(amount, format)}</dd>
          </div>
        ))}
      </dl>
      <UsageTable
        title={t("developer.api.byHour")}
        head={t("developer.api.hour")}
        lines={linesOf(usage.hours, ({ hour }) => {
          const label = span === "week" ? formatDate(hour, format) : formatDateTime(hour, format);
          return { id: label, label };
        })
          .filter(({ done, failed }) => done + failed > 0)
          .reverse()}
        limit={24}
      />
      <UsageTable
        title={t("developer.api.byVersion")}
        head={t("developer.api.version")}
        lines={by(({ route }) => {
          const version = route.split("/")[2] ?? "";
          return { id: version, label: version };
        })}
      />
      <UsageTable
        mono
        title={t("developer.api.byRoute")}
        head={t("developer.api.route")}
        lines={by(({ method, route }) => ({
          id: `${method} ${route}`,
          label: `${method} ${route}`,
        }))}
      />
      <UsageTable
        title={t("developer.api.byModule")}
        head={t("developer.api.module")}
        lines={by(({ module }) => ({
          id: module,
          label: module ? display.getModulePlural(module) : t("developer.api.noModule"),
        }))}
      />
      <UsageTable
        title={t("developer.api.byUser")}
        head={t("developer.api.user")}
        lines={by(({ userId }) => ({
          id: userId,
          label: names.get(userId) ?? t("developer.common.unknown"),
        }))}
      />
    </div>
  );
}

function UsageTable({
  title,
  head,
  lines,
  limit = TOP,
  mono,
}: {
  title: string;
  head: string;
  lines: readonly Line[];
  limit?: number;
  mono?: boolean;
}) {
  const t = useUiTranslations();
  const format = useFormat();
  return (
    <section aria-label={title} className="space-y-2">
      <h3 className="text-lg font-semibold text-text">{title}</h3>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{head}</TableHead>
            <TableHead>{t("developer.api.total")}</TableHead>
            <TableHead>{t("developer.api.done")}</TableHead>
            <TableHead>{t("developer.api.failed")}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody columnCount={4} emptyMessage={t("developer.api.noCalls")}>
          {lines.slice(0, limit).map((line) => (
            <TableRow key={line.id}>
              <TableCell>
                <span className={mono ? "font-mono text-sm" : undefined}>{line.label}</span>
              </TableCell>
              <TableCell>{formatNumber(line.done + line.failed, format)}</TableCell>
              <TableCell>{formatNumber(line.done, format)}</TableCell>
              <TableCell>{formatNumber(line.failed, format)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {lines.length > limit && (
        <p className="text-sm text-text-muted">{t("developer.api.top", { count: limit })}</p>
      )}
    </section>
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
    functionCalls: FUNCTION_LIMITS.calls,
    functionWrites: FUNCTION_LIMITS.writes,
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
  base,
  modules,
  module,
  fields,
}: {
  base: string;
  modules: readonly string[];
  module: string;
  fields: readonly FieldDefinition[];
}) {
  const t = useUiTranslations();
  const router = useRouter();
  const display = useMetadataDisplayAdapter();
  return (
    <div className="space-y-4">
      <p className="text-sm text-text-muted">{t("developer.api.namesText")}</p>
      <Labeled label={t("developer.api.chooseModule")}>
        <select
          className={controlClass}
          value={module}
          onChange={(event) =>
            router.push(`${base}?tab=names&module=${encodeURIComponent(event.target.value)}`)
          }
        >
          {modules.map((name) => (
            <option key={name} value={name}>
              {display.getModulePlural(name)} ({name})
            </option>
          ))}
        </select>
      </Labeled>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t("developer.api.field")}</TableHead>
            <TableHead>{t("developer.common.apiName")}</TableHead>
            <TableHead>{t("developer.api.type")}</TableHead>
            <TableHead>{t("developer.api.required")}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody columnCount={4}>
          {fields.map((field) => (
            <TableRow key={field.apiName}>
              <TableCell>{display.getFieldLabel(module, field)}</TableCell>
              <TableCell>
                <span className="font-mono text-sm">{field.apiName}</span>
              </TableCell>
              <TableCell>
                <span className="font-mono text-sm">{field.dataType}</span>
              </TableCell>
              <TableCell>{field.required ? t("developer.api.yes") : ""}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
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
      <p>{t("developer.api.noSdks")}</p>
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
