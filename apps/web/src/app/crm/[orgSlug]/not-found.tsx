import { NotFoundMessage } from "@/components/shell/not-found-message";
import { PageTitle } from "@/components/shell/page-title";
import { titleMetadata } from "@/lib/page-language";
import { shellPageTitle } from "@/lib/shell-page-title";

export const generateMetadata = titleMetadata("shell.pageNotFound");

export default function OrganizationNotFound() {
  return (
    <div className="p-6">
      <PageTitle title={shellPageTitle.pageNotFound} />
      <NotFoundMessage />
    </div>
  );
}
