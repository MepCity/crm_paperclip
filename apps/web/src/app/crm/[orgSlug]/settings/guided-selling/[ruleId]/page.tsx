import { titleMetadata } from "@/lib/page-language";
import { CpqRulePage } from "@/modules/cpq/pages";

export const generateMetadata = titleMetadata("shell.settings");

export default async function GuidedFlowPage({
  params,
  searchParams,
}: {
  params: Promise<{ orgSlug: string; ruleId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { orgSlug, ruleId } = await params;
  return <CpqRulePage orgSlug={orgSlug} kind="guided" ruleId={ruleId} query={await searchParams} />;
}
