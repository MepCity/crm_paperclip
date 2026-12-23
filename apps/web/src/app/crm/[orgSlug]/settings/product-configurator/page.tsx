import { titleMetadata } from "@/lib/page-language";
import { CpqListPage } from "@/modules/cpq/pages";

export const generateMetadata = titleMetadata("shell.settings");

export default async function ProductConfiguratorPage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  return <CpqListPage orgSlug={(await params).orgSlug} kind="product" />;
}
