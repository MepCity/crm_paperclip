"use client";

import type { FieldDefinition, FieldValue } from "@crm/core/records";
import { FieldValueView } from "@/components/records/detail/field-value";
import { Link } from "@/components/ui/link";
import { useUiTranslations } from "@/i18n/client-provider";
import { useMetadataDisplayAdapter } from "@/i18n/metadata-adapter";
import { useUserNames } from "@/lib/api/client/hooks";
import { useFormat } from "@/lib/format-context";
import type { RequestModule } from "@/server/team-modules/requests";

/** One request of the person, as the team keeps it. */
export function RequestScreen({
  orgSlug,
  module,
  fields,
  values,
}: {
  orgSlug: string;
  module: RequestModule;
  fields: readonly FieldDefinition[];
  values: Readonly<Record<string, FieldValue>>;
}) {
  const t = useUiTranslations();
  const format = useFormat();
  const display = useMetadataDisplayAdapter();
  const ownerNames = useUserNames();
  return (
    <div className="space-y-4 p-6" data-request>
      <Link href={`/crm/${orgSlug}/my-requests`}>{t("teamModules.requests.back")}</Link>
      <section className="rounded-lg border border-border bg-surface p-6 shadow-xs">
        <h2 className="pb-4 text-lg font-semibold text-text">
          {module.singular}: {String(values.Name ?? "")}
        </h2>
        <dl className="grid max-w-4xl gap-x-10 gap-y-3 sm:grid-cols-2">
          {fields.map((stored) => {
            const field = display.adaptField(module.module, stored);
            return (
              <div key={field.apiName}>
                <dt className="text-sm text-text-muted">{field.label}</dt>
                <dd className="text-text">
                  <FieldValueView
                    field={field}
                    value={values[field.apiName] ?? null}
                    ownerNames={ownerNames}
                    format={format}
                    orgSlug={orgSlug}
                  />
                </dd>
              </div>
            );
          })}
        </dl>
      </section>
    </div>
  );
}
