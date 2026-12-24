import { ValidationError } from "@crm/core/errors";
import type { Criteria, ModuleMetadata } from "@crm/core/records";
import { lookupTargetModules } from "@crm/core/records";
import { linkRelation, RECORD_LINK_RELATIONS } from "@crm/core/records/record-links";
import { z } from "zod";
import { getRecordLinks } from "@/lib/records";
import { defineTool, type ToolContext } from "../tool";
import { compactRecord } from "../values";
import { moduleInput, readModule, visibleModules } from "./modules";
import { checkFields, pageAnswer, pageInput, perPageInput, viewOf } from "./records";

/** One way from a record to others: by a lookup of theirs, or by a list that joins two modules. */
interface Relation {
  /** `Contacts.Account_Name`, or `Products` for a list that joins. */
  name: string;
  module: ModuleMetadata;
  field: string | null;
  label: string;
}

async function relationsOf(tools: ToolContext, module: string): Promise<Relation[]> {
  const modules = await visibleModules(tools);
  const byLookup = modules.flatMap((other) =>
    other.fields
      .filter((field) => field.dataType === "lookup" && lookupTargetModules(field).includes(module))
      .map((field) => ({
        name: `${other.apiName}.${field.apiName}`,
        module: other,
        field: field.apiName,
        label: `${other.pluralLabel} (${field.label})`,
      })),
  );
  const joined = RECORD_LINK_RELATIONS.flatMap(({ holder, item }) =>
    holder === module ? [item] : item === module ? [holder] : [],
  ).flatMap((name) => {
    const other = modules.find(({ apiName }) => apiName === name);
    return other ? [{ name, module: other, field: null, label: other.pluralLabel }] : [];
  });
  return [...byLookup, ...joined];
}

const leadsTo = (field: string, module: string, id: string): Criteria => ({
  field,
  comparator: "equal",
  value: { module, id },
});

/**
 * The view that shows the related records. The usual one of leads leaves out converted leads, and
 * only those name the records that they became.
 */
async function relatedView(tools: ToolContext, module: string, field: string | null) {
  if (module === "Leads" && field?.startsWith("Converted_")) {
    const views = await tools.records.listViews(module);
    const converted = views.find(({ id }) => id === "converted-leads");
    if (converted) return converted;
  }
  return viewOf(tools, module);
}

const AT_ONCE = 4;

const recordInput = {
  module: moduleInput,
  id: z.string().min(1).max(60).describe("Id of the record whose related records you want."),
};

export const getRelatedRecordsCount = defineTool({
  name: "getRelatedRecordsCount",
  title: "Count related records",
  description:
    "What belongs to one record and how many of each: the contacts and deals of an account, the tasks of a deal, the products of a lead. Gives the names of the relations for getRelatedRecords.",
  access: "read",
  input: z.strictObject(recordInput),
  module: ({ module }) => module,
  async run(tools, input) {
    const { apiName } = await readModule(tools, input.module);
    // A record the person may not open has no related records to count.
    await tools.records.get(apiName, input.id);
    const countOne = async ({ name, label, module, field }: Relation) => {
      const count = field
        ? await tools.records.count(module.apiName, {
            viewId: (await relatedView(tools, module.apiName, field)).id,
            filters: leadsTo(field, apiName, input.id),
          })
        : (
            await getRecordLinks(tools.ctx).list(apiName, input.id, module.apiName, {
              page: 1,
              perPage: 10,
            })
          ).total;
      return { relation: name, label, count };
    };
    const relations = await relationsOf(tools, apiName);
    const counted: Awaited<ReturnType<typeof countOne>>[] = [];
    // A few at a time: one call must not take every connection of the database.
    for (let index = 0; index < relations.length; index += AT_ONCE)
      counted.push(...(await Promise.all(relations.slice(index, index + AT_ONCE).map(countOne))));
    return {
      related: counted.filter(({ count }) => count > 0),
      empty: counted.filter(({ count }) => count === 0).map(({ relation }) => relation),
    };
  },
});

export const getRelatedRecords = defineTool({
  name: "getRelatedRecords",
  title: "List related records",
  description:
    'The records that belong to one record by one relation, page by page. Relations look like "Contacts.Account_Name" (module and lookup field) or "Products"; getRelatedRecordsCount gives those of a record.',
  access: "read",
  input: z.strictObject({
    ...recordInput,
    relation: z.string().min(1).max(200),
    fields: z
      .array(z.string().max(100))
      .max(50)
      .optional()
      .describe("API names of fields of the related module. Without it: the columns of its list."),
    page: pageInput,
    per_page: perPageInput,
  }),
  module: ({ module }) => module,
  async run(tools, input) {
    const { apiName } = await readModule(tools, input.module);
    await tools.records.get(apiName, input.id);
    const relations = await relationsOf(tools, apiName);
    const relation = relations.find(({ name }) => name === input.relation);
    if (!relation)
      throw new ValidationError({
        relation: [`Choose one of: ${relations.map(({ name }) => name).join(", ")}.`],
      });
    const { module, field } = relation;
    if (input.fields) checkFields(module, input.fields);
    const view = await relatedView(tools, module.apiName, field);
    const fields = input.fields ?? view.columns;
    const paging = { page: input.page, perPage: input.per_page };
    const found =
      field || !linkRelation(apiName, module.apiName)
        ? await tools.records.list(module.apiName, {
            ...paging,
            viewId: view.id,
            fields: fields.filter((name) => module.fields.some((one) => one.apiName === name)),
            filters: leadsTo(field ?? "", apiName, input.id),
          })
        : await getRecordLinks(tools.ctx).list(apiName, input.id, module.apiName, paging);
    const records = found.records.map((record) => ({
      ...record,
      fields: Object.fromEntries(
        Object.entries(record.fields).filter(([name]) => fields.includes(name)),
      ),
    }));
    return pageAnswer(
      input.page,
      found.moreRecords,
      await Promise.all(records.map((record) => compactRecord(tools, module, record))),
    );
  },
});
