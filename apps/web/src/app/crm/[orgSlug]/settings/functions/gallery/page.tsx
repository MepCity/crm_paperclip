import { PageTitle } from "@/components/shell/page-title";
import { requireFunctionOrg } from "@/lib/access/function-gate";
import { getFunctions } from "@/lib/functions";
import { titleMetadata } from "@/lib/page-language";
import { shellPageTitle } from "@/lib/shell-page-title";
import { FunctionGallery } from "@/modules/functions/function-gallery";

export const generateMetadata = titleMetadata("shell.settings");

export default async function FunctionGalleryPage({
  params,
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  const { orgSlug } = await params;
  const functions = await getFunctions().list(await requireFunctionOrg(orgSlug));
  return (
    <>
      <PageTitle title={shellPageTitle.settings} />
      <FunctionGallery orgSlug={orgSlug} taken={functions.map(({ apiName }) => apiName)} />
    </>
  );
}
