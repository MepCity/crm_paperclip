"use client";

import { formatDateTime } from "@crm/core/format";
import type { RecordData } from "@crm/core/records";
import { Link } from "@/components/ui/link";
import { useUiTranslations } from "@/i18n/client-provider";
import { moduleListDefaultPath, moduleRecordPath } from "@/lib/crm-paths";
import { useFormat } from "@/lib/format-context";

/** Stands in for a converted lead: its details are closed, so it only says where they went. */
export function ConvertedLeadNotice({ orgSlug, lead }: { orgSlug: string; lead: RecordData }) {
  const t = useUiTranslations();
  const format = useFormat();
  const { fields } = lead;
  const targets = [
    ["Accounts", t("records.convert.account"), fields.Converted_Account],
    ["Contacts", t("records.convert.contact"), fields.Converted_Contact],
    ["Deals", t("records.convert.deal"), fields.Converted_Deal],
  ] as const;
  const at = fields.Converted_Date_Time;
  return (
    <section data-lead-converted className="flex flex-col gap-4 bg-surface p-8 text-md text-text">
      <h1 className="text-xl font-bold">
        {String(fields.Full_Name ?? "")}
        {fields.Company ? ` - ${String(fields.Company)}` : ""}
      </h1>
      <p role="status">
        {t("records.convert.alreadyConverted")}
        {typeof at === "string"
          ? ` ${t("records.convert.convertedOn", { date: formatDateTime(at, format) })}`
          : ""}
      </p>
      <p>{t("records.convert.convertedInto")}</p>
      <dl className="grid w-fit grid-cols-[auto_1fr] gap-x-6 gap-y-2">
        {targets.map(([module, label, value]) =>
          value && typeof value === "object" && "id" in value ? (
            <div key={module} className="contents">
              <dt className="text-text-muted">{label}</dt>
              <dd>
                <Link href={moduleRecordPath(orgSlug, module, String(value.id))}>
                  {("name" in value && String(value.name)) ||
                    t("records.convert.recordUnavailable")}
                </Link>
              </dd>
            </div>
          ) : null,
        )}
      </dl>
      <Link href={moduleListDefaultPath(orgSlug, "Leads")}>{t("records.convert.backToLeads")}</Link>
    </section>
  );
}
