import { isAppError } from "@crm/core/errors";
import {
  type CpqKind,
  type CpqRule,
  documentCriteriaFields,
  isCpqModule,
  isPriceField,
} from "@crm/core/records/cpq";
import { notFound, redirect } from "next/navigation";
import { PageTitle } from "@/components/shell/page-title";
import { ApiProvider } from "@/lib/api/client/provider";
import { cpqRights, cpqRules } from "@/lib/cpq";
import { getRecordService } from "@/lib/records";
import { requireOrgContext } from "@/lib/session";
import { shellPageTitle } from "@/lib/shell-page-title";
import { loadUsers } from "@/modules/automation-rules/load";
import { GuidedForm } from "./guided-form";
import { cpqPath } from "./kinds";
import { PriceRuleForm } from "./price-rule-form";
import { NEW_PRODUCT_RULE } from "./product-draft";
import { ProductRuleForm } from "./product-rule-form";
import { CpqRuleList } from "./rule-list";

/** A page somebody may not see does not exist for them, like the other settings. */
function orNotFound(error: unknown): never {
  if (isAppError(error) && (error.code === "not_found" || error.code === "permission_denied"))
    notFound();
  throw error;
}

export async function CpqListPage({ orgSlug, kind }: { orgSlug: string; kind: CpqKind }) {
  const ctx = await requireOrgContext(orgSlug);
  const rules = await cpqRules(ctx, kind).list().catch(orNotFound);
  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <CpqRuleList
        orgSlug={orgSlug}
        kind={kind}
        rules={rules}
        rights={await cpqRights(ctx, kind)}
      />
    </>
  );
}

const one = (value: string | string[] | undefined) =>
  (Array.isArray(value) ? value[0] : value)?.trim() ?? "";

/** What the popup asked, for a new rule, or null when somebody came here without it. */
function startOf(kind: CpqKind, query: Record<string, string | string[] | undefined>) {
  const module = one(query.module);
  if (!isCpqModule(module)) return null;
  const common = {
    name: one(query.name),
    description: one(query.description),
    active: true,
    module,
    condition: null,
    products: [],
  };
  if (kind === "guided") return { kind, draft: { ...common, questions: [] } } as const;
  if (kind === "product") return { kind, draft: { ...NEW_PRODUCT_RULE, ...common } } as const;
  const type = one(query.type);
  const field = one(query.field);
  if (!isPriceField(field) || (type !== "direct" && type !== "volume")) return null;
  return { kind, draft: { ...common, type, field } } as const;
}

/** Every product a rule names, for their names. */
const productsOf = (rule: CpqRule | undefined): string[] => {
  if (!rule || rule.kind === "guided") return [];
  const own = rule.products.flatMap(({ productId }) => productId ?? []);
  return rule.kind === "price"
    ? own
    : [
        ...own,
        ...rule.required.map(({ productId }) => productId),
        ...rule.suggested.map(({ productId }) => productId),
        ...rule.excluded,
      ];
};

export async function CpqRulePage({
  orgSlug,
  kind,
  ruleId,
  query,
}: {
  orgSlug: string;
  kind: CpqKind;
  ruleId: string;
  query: Record<string, string | string[] | undefined>;
}) {
  const ctx = await requireOrgContext(orgSlug);
  const service = cpqRules(ctx, kind);
  const rights = await cpqRights(ctx, kind);
  const creating = ruleId === "create";
  if (creating && !rights.create) notFound();
  const rule: CpqRule | undefined = creating
    ? undefined
    : await service.get(ruleId).catch(orNotFound);
  const start = rule ? null : startOf(kind, query);
  const module = rule?.module ?? start?.draft.module;
  if (!module) redirect(cpqPath(orgSlug, kind));
  const records = getRecordService(ctx);
  const [document, products, vendors, names, users] = await Promise.all([
    records.getModule(module),
    records.getModule("Products"),
    records.getModule("Vendors"),
    service.productNames(productsOf(rule)).catch(orNotFound),
    loadUsers(ctx),
  ]);
  const shared = {
    orgSlug,
    documentFields: documentCriteriaFields(document.fields),
    productFields: products.fields,
    productNames: Object.fromEntries(names),
    users,
    readOnly: !creating && !rights.edit,
  };
  const guided = {
    orgSlug,
    fields: { Products: products.fields, Vendors: vendors.fields },
    readOnly: shared.readOnly,
  };
  // A saved change hands out a new revision; what the form holds stays.
  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <ApiProvider orgSlug={orgSlug}>
        {rule?.kind === "price" ? (
          <PriceRuleForm key={ruleId} {...shared} rule={rule} />
        ) : rule?.kind === "guided" ? (
          <GuidedForm key={ruleId} {...guided} rule={rule} />
        ) : rule ? (
          <ProductRuleForm key={ruleId} {...shared} rule={rule} />
        ) : start?.kind === "price" ? (
          <PriceRuleForm key={ruleId} {...shared} start={start.draft} />
        ) : start?.kind === "guided" ? (
          <GuidedForm key={ruleId} {...guided} start={start.draft} />
        ) : start ? (
          <ProductRuleForm key={ruleId} {...shared} start={start.draft} />
        ) : null}
      </ApiProvider>
    </>
  );
}
