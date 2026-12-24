import { getAccessSnapshot } from "@crm/core/access";
import { english } from "@/i18n/catalogs";
import { titleMetadata } from "@/lib/page-language";
import { requireOrgContext } from "@/lib/session";
import { moduleIndexPage, modulePageMetadata, moduleTitleKey } from "@/modules/module-route";
import { ProjectsIntro } from "@/modules/projects/projects-intro";

const moduleTab = "Projects";
type Props = { params: Promise<{ orgSlug: string }> };
const asModule = ({ params }: Props) => ({
  params: params.then(({ orgSlug }) => ({ orgSlug, moduleTab })),
});

const isInstalled = async (props: Props) => {
  const ctx = await requireOrgContext((await props.params).orgSlug);
  return !(await getAccessSnapshot(ctx)).closedApps?.has("projects");
};

export const generateMetadata = async (props: Props) =>
  (await isInstalled(props))
    ? modulePageMetadata(asModule(props))
    : titleMetadata(moduleTitleKey(moduleTab), english.metadata.modules.Projects.plural)();

/** The module, or what introduces it while the organization did not install it (ADR 0059). */
export default async function ProjectsPage(props: Props) {
  if (await isInstalled(props)) return moduleIndexPage(asModule(props));
  const { orgSlug } = await props.params;
  const ctx = await requireOrgContext(orgSlug);
  return <ProjectsIntro orgSlug={orgSlug} canStart={ctx.role === "admin"} />;
}
