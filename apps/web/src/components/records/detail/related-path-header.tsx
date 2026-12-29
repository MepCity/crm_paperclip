"use client";

import type { ModuleApiName } from "@crm/core/records";
import { useModule } from "@/lib/api/client/hooks";
import { RelatedColumnHeader, type RelatedListOrder } from "./related-list-sort";

/** The heading of a column that shows a field of the row or, as `Lookup.Field`, of what it names. */
export function RelatedPathHeader({
  module,
  path,
  label,
  order,
  className,
}: {
  module: ModuleApiName;
  path: string;
  label: string;
  order: RelatedListOrder;
  className: string;
}) {
  const [name, joined] = path.split(".");
  const own = useModule(module).data?.fields.find(({ apiName }) => apiName === name);
  const target = joined ? own?.lookup?.module : undefined;
  const reached = useModule(target ?? module).data?.fields;
  const field = joined ? target && reached?.find(({ apiName }) => apiName === joined) : own;
  return field ? (
    <RelatedColumnHeader
      field={{ ...field, apiName: path }}
      label={label}
      order={order}
      className={className}
    />
  ) : (
    <th className={className}>{label}</th>
  );
}
