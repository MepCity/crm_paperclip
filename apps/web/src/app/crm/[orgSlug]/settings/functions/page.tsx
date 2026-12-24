import { PageTitle } from "@/components/shell/page-title";
import { requireFunctionOrg } from "@/lib/access/function-gate";
import { getFunctions } from "@/lib/functions";
import { titleMetadata } from "@/lib/page-language";
import { shellPageTitle } from "@/lib/shell-page-title";
import { loadUsers } from "@/modules/automation-rules/load";
import { FunctionList } from "@/modules/functions/function-list";

export const generateMetadata = titleMetadata("shell.settings");

export default async function FunctionsPage({ params }: { params: Promise<{ orgSlug: string }> }) {
  const { orgSlug } = await params;
  const ctx = await requireFunctionOrg(orgSlug);
  const [functions, users] = await Promise.all([getFunctions().list(ctx), loadUsers(ctx)]);
  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <FunctionList orgSlug={orgSlug} functions={functions} users={users} userId={ctx.userId} />
    </>
  );
}
