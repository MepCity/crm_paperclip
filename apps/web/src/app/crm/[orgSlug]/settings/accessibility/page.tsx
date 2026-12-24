import { PageTitle } from "@/components/shell/page-title";
import { titleMetadata } from "@/lib/page-language";
import { requireOrgContext } from "@/lib/session";
import { shellPageTitle } from "@/lib/shell-page-title";
import { AccessibilityScreen } from "@/modules/accessibility/accessibility-screen";

export const generateMetadata = titleMetadata("shell.accessibility");

export default async function AccessibilityPage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  await requireOrgContext((await params).orgSlug);
  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <AccessibilityScreen />
    </>
  );
}
