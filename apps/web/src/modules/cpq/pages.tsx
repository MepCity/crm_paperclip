import { isAppError } from "@crm/core/errors";
import {
  type CpqKind,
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
import { cpqPath } from "./kinds";
import { PriceRuleForm } from "./price-rule-form";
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
  const rule = creating ? undefined : await service.get(ruleId).catch(orNotFound);
  const module = rule?.module ?? one(query.module);
  const type = one(query.type);
  const field = one(query.field);
  if (!isCpqModule(module)) redirect(cpqPath(orgSlug, kind));
  if (!rule && (!isPriceField(field) || (type !== "direct" && type !== "volume")))
    redirect(cpqPath(orgSlug, kind));
  const records = getRecordService(ctx);
  const ids = rule?.products.flatMap(({ productId }) => productId ?? []) ?? [];
  const [document, products, names, users] = await Promise.all([
    records.getModule(module),
    records.getModule("Products"),
    service.productNames(ids).catch(orNotFound),
    loadUsers(ctx),
  ]);
  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <ApiProvider orgSlug={orgSlug}>
        <PriceRuleForm
          // A saved change hands out a new revision; what the form holds stays.
          key={ruleId}
          orgSlug={orgSlug}
          rule={rule}
          start={{
            name: one(query.name),
            description: one(query.description),
            active: true,
            module,
            type: type === "volume" ? "volume" : "direct",
            field: isPriceField(field) ? field : "List_Price",
            condition: null,
            products: [],
          }}
          documentFields={documentCriteriaFields(document.fields)}
          productFields={products.fields}
          productNames={Object.fromEntries(names)}
          users={users}
          readOnly={!creating && !rights.edit}
        />
      </ApiProvider>
    </>
  );
}
