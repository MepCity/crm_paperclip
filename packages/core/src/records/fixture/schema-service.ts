import type { InMemorySchemaCoordinator } from "../../customization/coordinator";
import type { OrgContext } from "../../tenancy/types";
import type {
  ModuleMetadataReader,
  RecordReader,
  RecordScanner,
  RecordService,
  RecordViewReader,
  RecordWriteOptions,
} from "../contract";

/** Every caller (inline editing and imports included) enters the same service boundary. */
export function schemaRecordService<
  T extends RecordService & RecordReader & RecordScanner & RecordViewReader & ModuleMetadataReader,
>(ctx: OrgContext, service: T, schema: InMemorySchemaCoordinator): T {
  const revisionOf = (options: RecordWriteOptions | undefined) =>
    options?.expectedRevision === undefined
      ? undefined
      : { expectedRevision: options.expectedRevision };
  const run = async <R>(
    modules: readonly string[],
    options: Parameters<typeof schema.run>[2],
    work: () => Promise<R>,
  ) => {
    const controlled = modules.filter((module) => schema.metadata.hasModule(module));
    return controlled.length ? schema.run(ctx, controlled, options, work) : work();
  };
  return {
    ...service,
    list: (module, query) => schema.readConsistently(ctx.orgId, () => service.list(module, query)),
    readAll: (module, query) =>
      schema.readConsistently(ctx.orgId, () => service.readAll(module, query)),
    openView: (module, query) =>
      schema.readConsistently(ctx.orgId, () => service.openView(module, query)),
    scan: (module, query) => schema.readConsistently(ctx.orgId, () => service.scan(module, query)),
    count: (module, query) =>
      schema.readConsistently(ctx.orgId, () => service.count(module, query)),
    search: (query) => schema.readConsistently(ctx.orgId, () => service.search(query)),
    summarize: (module, query) =>
      schema.readConsistently(ctx.orgId, () => service.summarize(module, query)),
    findDuplicateGroups: (module, fields) =>
      schema.readConsistently(ctx.orgId, () => service.findDuplicateGroups(module, fields)),
    getModuleProjection: (module) =>
      schema.readConsistently(ctx.orgId, () => service.getModuleProjection(module)),
    create: (module, input, options) =>
      run([module], revisionOf(options), () => service.create(module, input, options)),
    update: (module, id, input, options) =>
      run([module], revisionOf(options), () => service.update(module, id, input, options)),
    massUpdate: (module, ids, input, options) =>
      run([module], options, () => service.massUpdate(module, ids, input)),
    changeOwner: (module, ids, ownerId, options) =>
      run([module], options, () => service.changeOwner(module, ids, ownerId, options)),
    delete: (module, ids, options) =>
      run([module], revisionOf(options), () => service.delete(module, ids, options)),
    merge: (module, input, options) => run([module], options, () => service.merge(module, input)),
    deduplicate: (module, fields, options) =>
      run([module], options, () => service.deduplicate(module, fields)),
    convertQuoteToInvoice: (id, options) =>
      run(["Quotes", "Invoices"], options, () => {
        if (!service.convertQuoteToInvoice) throw new Error("Quote conversion is not supported.");
        return service.convertQuoteToInvoice(id);
      }),
    convertDocument: (source, id, target, options) =>
      run([source, target], options, () => {
        if (!service.convertDocument) throw new Error("Document conversion is not supported.");
        return service.convertDocument(source, id, target);
      }),
    decideRegistration: (id, verdict) =>
      run(["Deal_Registrations", "Accounts", "Deals"], undefined, () => {
        if (!service.decideRegistration) throw new Error("Registrations are not supported.");
        return service.decideRegistration(id, verdict);
      }),
    convertLead: (id, original, options) => {
      const input = structuredClone(original);
      return run(
        [
          "Leads",
          ...(input.account ? ["Accounts"] : []),
          ...(input.contact ? ["Contacts"] : []),
          ...(input.deal ? ["Deals"] : []),
        ],
        options,
        () => service.convertLead(id, input),
      );
    },
  };
}
