import type { FormatOptions } from "@crm/core/format";
import {
  type FieldDefinition,
  type FieldValue,
  isMultiLookup,
  linkedRefs,
} from "@crm/core/records";
import { Fragment } from "react";
import { Link } from "@/components/ui/link";
import { formatFieldValue } from "./field-format";

/** The records of a multi-select lookup, each with its own link; undefined for other values. */
export function linkedNames(
  field: FieldDefinition,
  value: FieldValue,
  format: FormatOptions,
  orgSlug: string | undefined,
) {
  if (!isMultiLookup(field)) return undefined;
  const refs = linkedRefs(value);
  if (!refs.length) return undefined;
  const single: FieldDefinition = { ...field, dataType: "lookup" };
  return refs.map((ref, index) => {
    const shown = formatFieldValue(single, ref, {}, format, { orgSlug });
    return (
      <Fragment key={ref.id}>
        {index ? ", " : null}
        {shown.kind === "link" ? (
          <Link
            href={shown.link.href ?? "#"}
            variant="body"
            prefetch={false}
            laterModule={shown.link.laterModule}
            className="break-words"
          >
            {shown.link.text}
          </Link>
        ) : shown.kind === "text" ? (
          shown.text
        ) : (
          ref.id
        )}
      </Fragment>
    );
  });
}
