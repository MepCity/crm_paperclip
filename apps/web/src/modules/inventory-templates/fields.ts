import {
  type DesignDefinition,
  fieldsOf,
  fieldsOfBlock,
  isDocumentModule,
  PAGE_SOURCE,
  PRODUCT_SOURCE,
  type TemplateBlock,
  type TemplateDefinition,
} from "@crm/core/inventory-templates/model";
import type { TemplateField } from "./port";

export const ZONES = ["body", "header", "footer"] as const;
export type Zone = (typeof ZONES)[number];

/** The fields that can stand in a part of the template: page numbers only where pages repeat it. */
export function fieldsFor(
  fields: readonly TemplateField[],
  kind: TemplateDefinition["kind"],
  zone: Zone,
  /** The module of the template: only a quote, order or invoice has product lines. */
  owner: string,
): readonly TemplateField[] {
  return fields.filter(({ module }) =>
    module === PAGE_SOURCE
      ? zone !== "body"
      : module === PRODUCT_SOURCE && isDocumentModule(owner)
        ? kind !== "design"
        : true,
  );
}

export interface UnknownField {
  path: string;
  zone: Zone;
  /** The block it stands in; null in a template of one text. */
  blockId: string | null;
}

/** Fields of a template that do not exist, were deleted, or cannot stand where they are. */
export function unknownFields(
  definition: TemplateDefinition,
  fields: readonly TemplateField[],
  owner: string,
): UnknownField[] {
  const missing = (paths: Iterable<string>, zone: Zone, blockId: string | null) => {
    const known = new Set(
      fieldsFor(fields, definition.kind, zone, owner).map(
        ({ module, name }) => `${module}.${name}`,
      ),
    );
    return [...paths].flatMap((path) => (known.has(path) ? [] : [{ path, zone, blockId }]));
  };
  if (definition.kind !== "design") return missing(fieldsOf(definition), "body", null);
  return ZONES.flatMap((zone) =>
    leavesOf(definition, zone).flatMap((block) => missing(fieldsOfBlock(block), zone, block.id)),
  );
}

const leavesOf = (definition: DesignDefinition, zone: Zone): readonly TemplateBlock[] =>
  definition[zone].flatMap((block: TemplateBlock) =>
    block.type === "columns" ? block.columns.flat() : [block],
  );
